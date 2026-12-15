// クラップスの 2 つのサイコロ（統合カジノ G8 2026-12-15）: カジノの赤い透きとおったサイコロに白い目。
// 台の上（craps-table.ts の座標）に置き、投げる前はシューターの前に止まっている（スティックマンがスティックで押して渡す）。
// 投げると手で拾い上げて離し、台を転がって奥の壁に当たって止まる。動きは craps-physics.ts で前もって計算し、ここでは再生するだけ。
// 座った人の近くの眺め（craps-stage.ts）と部屋の台（craps-corner.ts）で同じ物を使う

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { cached } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';
import { FACE_ORDER } from './chinchiro-physics';
import { CR_PIPS } from './craps-layout';
import { CR_PICK, DIE, crRestAt, crRestQuat, crRollDice, type CrImpact, type CrRollAnim, type CrThrowSpec } from './craps-physics';

/** サイコロの面の絵（赤に白い目。角はつやで明るく） */
function faceTexture(n: number): THREE.CanvasTexture {
  return cached(`cr:face${n}`, () =>
    canvasTexture(128, 128, (c, w, h) => {
      const g = c.createRadialGradient(w * 0.4, h * 0.35, w * 0.05, w / 2, h / 2, w * 0.75);
      g.addColorStop(0, '#f0303a');
      g.addColorStop(0.6, '#c3101c');
      g.addColorStop(1, '#7c0610');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      const a = w * 0.26;
      const m = w / 2;
      for (const [x, y] of CR_PIPS[n] ?? []) {
        const px = m + x * a;
        const py = m + y * a;
        const r = w * 0.085;
        const pg = c.createRadialGradient(px - r * 0.3, py - r * 0.3, r * 0.1, px, py, r);
        pg.addColorStop(0, '#ffffff');
        pg.addColorStop(1, '#ddd6cc');
        c.fillStyle = pg;
        c.beginPath();
        c.arc(px, py, r, 0, Math.PI * 2);
        c.fill();
      }
    }),
  );
}

function shadowTexture(): THREE.CanvasTexture {
  return cached('cr:shadow', () =>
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

export class CrapsDice {
  readonly group = new THREE.Group();
  readonly dice: THREE.Mesh[] = [];
  private shadows: THREE.Mesh[] = [];
  private owned: { dispose(): void }[] = [];
  private mats: THREE.MeshStandardMaterial[] = [];
  private roll: CrRollAnim | null = null;
  private t = 0;
  /** 投げた時刻（performance.now の ms）。重い端末でコマが飛んでも実際の時間に追いつく（同じ台を見ている人とずれない） */
  private wallStart = 0;
  private nextImpact = 0;
  private walled = false;
  private from: { p: THREE.Vector3; q: THREE.Quaternion }[] = [];
  private done = true;
  /** 止まっている所へ滑らせる（スティックで押す） */
  private slide: { from: { p: THREE.Vector3; q: THREE.Quaternion }[]; to: { p: THREE.Vector3; q: THREE.Quaternion }[]; k: number } | null = null;
  private clock = 0;
  private lit = 0;
  onImpact: ((i: CrImpact) => void) | null = null;
  /** 手を離した・奥の壁に当たった・止まった */
  onPhase: ((p: 'release' | 'wall' | 'settled') => void) | null = null;
  private released = false;

  constructor(detail: 'high' | 'low') {
    const geo = new RoundedBoxGeometry(DIE, DIE, DIE, detail === 'high' ? 3 : 1, DIE * 0.1);
    this.mats = FACE_ORDER.map((n) => new THREE.MeshStandardMaterial({ map: faceTexture(n), roughness: 0.16, metalness: 0, color: '#ffffff', emissive: new THREE.Color('#5a0008'), emissiveIntensity: 0.35 }));
    const shGeo = new THREE.PlaneGeometry(DIE * 2.4, DIE * 2.4);
    const shMat = new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false });
    this.owned.push(geo, ...this.mats, shGeo, shMat);
    for (let i = 0; i < 2; i++) {
      const d = new THREE.Mesh(geo, this.mats);
      this.group.add(d);
      this.dice.push(d);
      const s = new THREE.Mesh(shGeo, shMat.clone());
      s.rotation.x = -Math.PI / 2;
      s.renderOrder = 1;
      this.group.add(s);
      this.shadows.push(s);
      this.owned.push(s.material as THREE.Material);
    }
    this.rest(-1, null, false);
  }

  /** シューターの前に置く（faces が上の目。glide ならスティックで押して滑らせる） */
  rest(seat: number, faces: readonly number[] | null, glide: boolean): void {
    this.roll = null;
    this.done = true;
    const f = faces && faces.length === 2 ? faces : [5, 2];
    const at = crRestAt(seat);
    const to = at.map((p, i) => ({ p: p.clone(), q: crRestQuat(i, f[i]!) }));
    if (glide) {
      this.slide = { from: this.dice.map((d) => ({ p: d.position.clone(), q: d.quaternion.clone() })), to, k: 0 };
    } else {
      this.slide = null;
      this.dice.forEach((d, i) => {
        d.position.copy(to[i]!.p);
        d.quaternion.copy(to[i]!.q);
      });
      this.placeShadows();
    }
  }

  /** 投げる（elapsed: 投げてからの秒。途中から見たら残りから。結果を見せる間に開いたら止まった形） */
  start(spec: CrThrowSpec, elapsed: number): void {
    this.roll = crRollDice(spec);
    this.slide = null;
    this.from = this.dice.map((d) => ({ p: d.position.clone(), q: d.quaternion.clone() }));
    this.t = Math.min(elapsed, this.roll.duration);
    this.wallStart = performance.now() - this.t * 1000;
    this.nextImpact = 0;
    while (this.nextImpact < this.roll.impacts.length && this.roll.impacts[this.nextImpact]!.t <= this.t) this.nextImpact++;
    this.walled = this.roll.wallAt >= 0 && this.t >= this.roll.wallAt;
    this.released = this.t >= CR_PICK;
    this.done = this.t >= this.roll.duration;
    this.lit = 0;
    this.apply();
  }

  /** 投げてから止まるまで（BGM を盛り上げる間） */
  busy(): boolean {
    return !!this.roll && !this.done;
  }

  settled(): boolean {
    return !this.roll || this.done;
  }

  /** 止まった出目を光らせる（結果を見せる間） */
  setLit(on: boolean): void {
    this.lit = on ? 1 : 0;
  }

  /** 2 つのサイコロの真ん中（カメラが追う） */
  center(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.dice[0]!.position).add(this.dice[1]!.position).multiplyScalar(0.5);
  }

  /** 投げてからの秒（投げていなければ −1） */
  time(): number {
    return this.roll ? this.t : -1;
  }

  private placeShadows(): void {
    for (let i = 0; i < 2; i++) {
      const d = this.dice[i]!;
      const s = this.shadows[i]!;
      const lift = Math.max(0, d.position.y - DIE / 2);
      s.position.set(d.position.x, 0.0008, d.position.z);
      s.scale.setScalar(1 + lift * 7);
      (s.material as THREE.MeshBasicMaterial).opacity = Math.max(0.1, 0.85 - lift * 6);
    }
  }

  private apply(): void {
    const r = this.roll;
    if (!r) return;
    if (this.t < CR_PICK) {
      // 手で拾い上げて、離す所へ（少し持ち上げて振りかぶる）
      const k = this.t / CR_PICK;
      const e = k * k * (3 - 2 * k);
      const f0 = r.frames[0]!;
      for (let i = 0; i < 2; i++) {
        const d = this.dice[i]!;
        d.position.lerpVectors(this.from[i]!.p, f0.p[i]!, e);
        d.position.y += Math.sin(k * Math.PI) * 0.06;
        d.quaternion.slerpQuaternions(this.from[i]!.q, f0.q[i]!, e);
      }
    } else {
      const f = Math.min(r.frames.length - 1, (this.t - CR_PICK) * 60);
      const i0 = Math.floor(f);
      const i1 = Math.min(r.frames.length - 1, i0 + 1);
      const k = f - i0;
      const a = r.frames[i0]!;
      const b = r.frames[i1]!;
      for (let i = 0; i < 2; i++) {
        const d = this.dice[i]!;
        d.position.lerpVectors(a.p[i]!, b.p[i]!, k);
        d.quaternion.slerpQuaternions(a.q[i]!, b.q[i]!, k);
      }
    }
    this.placeShadows();
  }

  update(dt: number): void {
    this.clock += dt;
    const r = this.roll;
    if (r && !this.done) {
      this.t = Math.max(this.t + dt, (performance.now() - this.wallStart) / 1000);
      // 受け手がなくても次へ進める（?.( ) の中に ++ を書くと、受け手がないとき進まない）
      while (this.nextImpact < r.impacts.length && r.impacts[this.nextImpact]!.t <= this.t) {
        const hit = r.impacts[this.nextImpact]!;
        this.nextImpact++;
        this.onImpact?.(hit);
      }
      if (!this.released && this.t >= CR_PICK) {
        this.released = true;
        this.onPhase?.('release');
      }
      if (!this.walled && r.wallAt >= 0 && this.t >= r.wallAt) {
        this.walled = true;
        this.onPhase?.('wall');
      }
      if (this.t >= r.duration) {
        this.t = r.duration;
        this.done = true;
        this.apply();
        this.onPhase?.('settled');
      } else this.apply();
    } else if (this.slide) {
      const s = this.slide;
      s.k = Math.min(1, s.k + dt / 0.7);
      const e = s.k * s.k * (3 - 2 * s.k);
      this.dice.forEach((d, i) => {
        d.position.lerpVectors(s.from[i]!.p, s.to[i]!.p, e);
        d.position.y = s.to[i]!.p.y;
        d.quaternion.slerpQuaternions(s.from[i]!.q, s.to[i]!.q, e);
      });
      this.placeShadows();
      if (s.k >= 1) this.slide = null;
    }
    // 止まった出目: 結果を見せる間は少し明るく脈打つ
    const glow = this.lit ? 0.55 + 0.25 * Math.sin(this.clock * 5) : 0.35;
    for (const m of this.mats) m.emissiveIntensity = glow;
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.group.clear();
  }
}
