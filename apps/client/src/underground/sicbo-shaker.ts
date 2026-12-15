// シックボーの電動シェーカー（統合カジノ G7 2026-12-15。オーナーの回答「電動シェーカー」）: 黒い漆と金の台座、光る輪、ガラスのドーム、中に 3 つのサイコロ。
// 台に座った人の近くの眺め（sicbo-stage.ts）と、部屋の台の上（sicbo-corner.ts）で同じ物を使う。
// 締め切ると輪が光って台座が震え、サイコロがドームの中で跳ねて止まる。動きは sicbo-physics.ts で前もって計算し、ここでは再生するだけ。
// 振る前のサイコロは前の出目を上にして床に並ぶ（震え始めの 0.3 秒で、止まっていた所からそこへ滑る）

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { cached } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';
import { FACE_ORDER } from './chinchiro-physics';
import { DIE, SB_DOME_R, SB_REST, SB_SHAKE, restQuat, sbRollDice, type SbImpact, type SbRoll, type SbSpec } from './sicbo-physics';
import { pipRed, SB_BASE_R } from './sicbo-layout';

/** サイコロの面の絵（白に近い象牙色。1 と 4 は赤い目、1 は大きい） */
function faceTexture(n: number): THREE.CanvasTexture {
  return cached(`sb:face${n}`, () =>
    canvasTexture(128, 128, (c, w, h) => {
      const g = c.createRadialGradient(w / 2, h / 2, w * 0.1, w / 2, h / 2, w * 0.75);
      g.addColorStop(0, '#fffdf6');
      g.addColorStop(1, '#ece4d0');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      const red = pipRed(n);
      const pip = (x: number, y: number, r: number) => {
        const pg = c.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
        pg.addColorStop(0, red ? '#e3313a' : '#2a2522');
        pg.addColorStop(1, red ? '#8c0d16' : '#060505');
        c.fillStyle = pg;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      };
      const a = w * 0.26;
      const m = w / 2;
      const P: Record<number, [number, number][]> = {
        1: [[m, m]],
        2: [[m - a, m - a], [m + a, m + a]],
        3: [[m - a, m - a], [m, m], [m + a, m + a]],
        4: [[m - a, m - a], [m + a, m - a], [m - a, m + a], [m + a, m + a]],
        5: [[m - a, m - a], [m + a, m - a], [m, m], [m - a, m + a], [m + a, m + a]],
        6: [[m - a, m - a], [m + a, m - a], [m - a, m], [m + a, m], [m - a, m + a], [m + a, m + a]],
      };
      for (const [x, y] of P[n]!) pip(x, y, n === 1 ? w * 0.18 : w * 0.095);
    }),
  );
}

/** 台座の床（深い赤のビロード） */
function floorTexture(): THREE.CanvasTexture {
  return cached('sb:floor', () =>
    canvasTexture(128, 128, (c, w, h) => {
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, '#8a1a22');
      g.addColorStop(0.85, '#5a0c13');
      g.addColorStop(1, '#2a0408');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }),
  );
}

/** やわらかい丸い影 */
function shadowTexture(): THREE.CanvasTexture {
  return cached('sb:shadow', () =>
    canvasTexture(64, 64, (c, w, h) => {
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(0,0,0,0.6)');
      g.addColorStop(0.6, 'rgba(0,0,0,0.25)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }),
  );
}

/** ガラス（縁ほど明るく映る。重い屈折の計算はしない） */
function glassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { tint: { value: new THREE.Color('#e8f2ff') }, glow: { value: 0 } },
    vertexShader: `
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vP = position;
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform vec3 tint; uniform float glow;
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        float fres = pow(f, 2.6);
        // 上の明かりの映り込み（ドームの上の方に細い帯）
        vec3 n = normalize(vN);
        float spec = pow(max(0.0, dot(n, normalize(vec3(-0.35, 0.9, 0.3)))), 90.0) * 0.55 + pow(max(0.0, dot(n, normalize(vec3(0.5, 0.7, -0.4)))), 120.0) * 0.6;
        float a = 0.05 + fres * 0.55 + spec + glow * 0.08;
        vec3 col = tint * (0.7 + fres * 0.6) + vec3(1.0) * spec + vec3(1.0, 0.78, 0.35) * glow * fres * 0.6;
        gl_FragColor = vec4(col, clamp(a, 0.0, 0.92));
      }`,
    transparent: true,
    depthWrite: false,
  });
}

export interface ShakerOpts {
  /** 部屋に置く物は粗く（三角形を減らす） */
  detail: 'high' | 'low';
}

export class SicboShaker {
  readonly group = new THREE.Group();
  /** 台座（震える。ドームとサイコロも入る） */
  private body = new THREE.Group();
  readonly dice: THREE.Mesh[] = [];
  private shadows: THREE.Mesh[] = [];
  private ledMat: THREE.MeshStandardMaterial;
  private glass: THREE.ShaderMaterial;
  private owned: { dispose(): void }[] = [];
  private roll: SbRoll | null = null;
  private t = 0;
  /** 振り始めた時刻（performance.now の ms）。重い端末でコマが飛んでも実際の時間に追いつく（同じ台を見ている人とずれない） */
  private wallStart = 0;
  private nextImpact = 0;
  /** 振り始めの形（止まっていた所。震え始めに床の決まった所へ滑る） */
  private from: { p: THREE.Vector3; q: THREE.Quaternion }[] | null = null;
  private done = true;
  private clock = 0;
  /** 当たりの光（結果を見せる間） */
  private lit = 0;
  onImpact: ((i: SbImpact) => void) | null = null;
  /** 震え始め・震え終わり・止まった */
  onPhase: ((p: 'shake' | 'stop' | 'settled') => void) | null = null;
  private phase: 'idle' | 'pre' | 'shake' | 'fall' = 'idle';

  constructor(o: ShakerOpts) {
    const seg = o.detail === 'high' ? 64 : 28;
    const R = SB_DOME_R;
    const BR = SB_BASE_R;
    // 台座: 黒い漆の円柱と金の縁（床の高さが 0）
    const baseGeo = new THREE.CylinderGeometry(BR, BR + 0.008, 0.05, seg);
    baseGeo.translate(0, -0.025, 0);
    const lacquer = new THREE.MeshStandardMaterial({ color: '#120a08', roughness: 0.25, metalness: 0.15 });
    const gold = new THREE.MeshStandardMaterial({ color: '#d4ad55', roughness: 0.25, metalness: 0.95 });
    const rimGeo = new THREE.TorusGeometry(BR, 0.0055, 8, seg);
    rimGeo.rotateX(Math.PI / 2);
    const rim2Geo = new THREE.TorusGeometry(R + 0.004, 0.004, 8, seg);
    rim2Geo.rotateX(Math.PI / 2);
    // 光る輪（台座の横の帯）
    const ledGeo = new THREE.CylinderGeometry(BR + 0.0045, BR + 0.0058, 0.012, seg, 1, true);
    ledGeo.translate(0, -0.026, 0);
    this.ledMat = new THREE.MeshStandardMaterial({ color: '#2a0a05', emissive: new THREE.Color('#ff9a2a'), emissiveIntensity: 0.4, roughness: 0.4 });
    // 床（ビロード）
    const floorGeo = new THREE.CircleGeometry(R + 0.002, seg);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.translate(0, 0.0004, 0);
    const floorMat = new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.95, color: '#ffffff' });
    // 床と台座の上面のあいだ（黒い輪）
    const topGeo = new THREE.RingGeometry(R, BR, seg);
    topGeo.rotateX(-Math.PI / 2);
    // ガラスのドーム（半球）
    const domeGeo = new THREE.SphereGeometry(R + 0.0015, seg, Math.round(seg / 3), 0, Math.PI * 2, 0, Math.PI / 2);
    this.glass = glassMaterial();
    const dome = new THREE.Mesh(domeGeo, this.glass);
    dome.renderOrder = 3;
    this.body.add(
      new THREE.Mesh(baseGeo, lacquer),
      new THREE.Mesh(rimGeo, gold).translateY(0.0005),
      new THREE.Mesh(rim2Geo, gold).translateY(0.001),
      new THREE.Mesh(ledGeo, this.ledMat),
      new THREE.Mesh(floorGeo, floorMat),
      new THREE.Mesh(topGeo, lacquer).translateY(0.0003),
    );
    this.owned.push(baseGeo, lacquer, gold, rimGeo, rim2Geo, ledGeo, this.ledMat, floorGeo, floorMat, topGeo, domeGeo, this.glass);
    // サイコロと影
    const geo = new RoundedBoxGeometry(DIE, DIE, DIE, o.detail === 'high' ? 3 : 1, DIE * 0.16);
    const mats = FACE_ORDER.map((n) => new THREE.MeshStandardMaterial({ map: faceTexture(n), roughness: 0.3, metalness: 0, color: '#ffffff' }));
    const shGeo = new THREE.PlaneGeometry(DIE * 2.2, DIE * 2.2);
    const shMat = new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false });
    this.owned.push(geo, ...mats, shGeo, shMat);
    for (let i = 0; i < 3; i++) {
      const d = new THREE.Mesh(geo, mats);
      this.body.add(d);
      this.dice.push(d);
      const s = new THREE.Mesh(shGeo, shMat.clone());
      s.rotation.x = -Math.PI / 2;
      s.renderOrder = 1;
      this.body.add(s);
      this.shadows.push(s);
      this.owned.push(s.material as THREE.Material);
    }
    this.body.add(dome);
    this.group.add(this.body);
    this.rest(null);
  }

  /** 止まった形で並べる（前の出目を上に。なければ 1・2・3） */
  rest(faces: readonly number[] | null): void {
    this.roll = null;
    this.done = true;
    this.phase = 'idle';
    const f = faces && faces.length === 3 ? faces : [1, 2, 3];
    for (let i = 0; i < 3; i++) {
      this.dice[i]!.position.copy(SB_REST[i]!);
      this.dice[i]!.quaternion.copy(restQuat(i, f[i]!));
    }
    this.placeShadows();
  }

  /** 振る（elapsed: 締め切ってからの秒。途中から見たら残りから。結果を見せる間に開いたら止まった形） */
  start(spec: SbSpec, elapsed: number): void {
    this.roll = sbRollDice(spec);
    this.from = this.dice.map((d) => ({ p: d.position.clone(), q: d.quaternion.clone() }));
    this.t = Math.min(elapsed, this.roll.duration);
    this.wallStart = performance.now() - this.t * 1000;
    this.nextImpact = 0;
    while (this.nextImpact < this.roll.impacts.length && this.roll.impacts[this.nextImpact]!.t <= this.t) this.nextImpact++;
    this.done = this.t >= this.roll.duration;
    this.phase = this.done ? 'idle' : this.t < SB_SHAKE.start ? 'pre' : this.t < SB_SHAKE.end ? 'shake' : 'fall';
    this.lit = 0;
    this.apply();
  }

  /** 震えている・跳ねている（BGM を盛り上げる間） */
  busy(): boolean {
    return !!this.roll && !this.done;
  }

  /** 止まった（結果を見せてよい） */
  settled(): boolean {
    return !this.roll || this.done;
  }

  /** 当たりの光（結果を見せる間 1、次の賭けで 0） */
  setLit(on: boolean): void {
    this.lit = on ? 1 : 0;
  }

  private placeShadows(): void {
    for (let i = 0; i < 3; i++) {
      const d = this.dice[i]!;
      const s = this.shadows[i]!;
      const lift = Math.max(0, d.position.y - DIE / 2);
      s.position.set(d.position.x, 0.0008, d.position.z);
      s.scale.setScalar(1 + lift * 9);
      (s.material as THREE.MeshBasicMaterial).opacity = Math.max(0.12, 0.85 - lift * 10);
    }
  }

  private apply(): void {
    const r = this.roll;
    if (!r) return;
    const f = Math.min(r.frames.length - 1, this.t * 60);
    const i0 = Math.floor(f);
    const i1 = Math.min(r.frames.length - 1, i0 + 1);
    const k = f - i0;
    const a = r.frames[i0]!;
    const b = r.frames[i1]!;
    // 震え始めまでに、止まっていた所から並ぶ所へ滑る
    const glide = this.from ? Math.min(1, this.t / SB_SHAKE.start) : 1;
    const e = glide * glide * (3 - 2 * glide);
    for (let i = 0; i < 3; i++) {
      const d = this.dice[i]!;
      d.position.lerpVectors(a.p[i]!, b.p[i]!, k);
      d.quaternion.slerpQuaternions(a.q[i]!, b.q[i]!, k);
      if (this.from && e < 1) {
        d.position.lerpVectors(this.from[i]!.p, d.position.clone(), e);
        d.quaternion.slerpQuaternions(this.from[i]!.q, d.quaternion.clone(), e);
      }
    }
    this.placeShadows();
  }

  update(dt: number): void {
    this.clock += dt;
    const r = this.roll;
    let shake = 0;
    if (r && !this.done) {
      this.t = Math.max(this.t + dt, (performance.now() - this.wallStart) / 1000);
      // 受け手がなくても次へ進める（?.( ) の中に ++ を書くと、受け手がないとき進まない）
      while (this.nextImpact < r.impacts.length && r.impacts[this.nextImpact]!.t <= this.t) {
        const hit = r.impacts[this.nextImpact]!;
        this.nextImpact++;
        this.onImpact?.(hit);
      }
      const ph = this.t < SB_SHAKE.start ? 'pre' : this.t < SB_SHAKE.end ? 'shake' : 'fall';
      if (ph !== this.phase) {
        if (ph === 'shake') this.onPhase?.('shake');
        if (ph === 'fall') this.onPhase?.('stop');
        this.phase = ph;
      }
      if (this.t >= r.duration) {
        this.t = r.duration;
        this.done = true;
        this.phase = 'idle';
        this.apply();
        this.onPhase?.('settled');
      } else this.apply();
      if (this.phase === 'shake') shake = Math.min(1, (this.t - SB_SHAKE.start) / 0.3) * Math.min(1, (SB_SHAKE.end - this.t) / 0.2);
    }
    // 台座の震え（細かく上下・左右に。ドームとサイコロも一緒に動く）
    this.body.position.set(Math.sin(this.clock * 173) * 0.0006 * shake, Math.sin(this.clock * 211) * 0.0009 * shake, Math.cos(this.clock * 157) * 0.0006 * shake);
    // 光る輪: ふだんは弱く、震える間は速く明滅、結果を見せる間は金に明るく
    const pre = this.phase === 'pre' ? 1 : 0;
    const led = shake > 0 ? 1.2 + 0.9 * Math.abs(Math.sin(this.clock * 18)) : pre ? 1.0 : this.lit ? 1.4 + 0.3 * Math.sin(this.clock * 4) : 0.4 + 0.12 * Math.sin(this.clock * 1.3);
    this.ledMat.emissiveIntensity = led;
    this.ledMat.emissive.set(shake > 0 || pre ? '#ff4a2a' : '#ffb03a');
    this.glass.uniforms.glow!.value = shake > 0 ? 0.6 + 0.4 * Math.abs(Math.sin(this.clock * 18)) : this.lit ? 0.4 : 0.15;
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.group.clear();
  }
}
