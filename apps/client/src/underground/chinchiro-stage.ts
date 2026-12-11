// チンチロの台の 3D（オーナーの指示 2026-12-08: サイコロを 3D で丼に投げ込む。ションベンは丼の外へ飛び出す）。
// 低い座卓の上にラーメン丼（店の丼と同じ形・外に赤い雷紋）を置き、裸電球の暖かい光で照らす。サイコロは角の丸い象牙色の立方体で、
// 1 の目は大きく赤い。転がり方は chinchiro-physics.ts で前もって計算し、ここでは再生するだけ（毎フレームの計算は軽い）。
// 描画は地下の画面と同じ WebGLRenderer を使う（座っている間は地下の部屋を描かず、この台だけを描く。端末を重くしない）

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { bowlShellGeometry } from '../render/models/bowl';
import { MAT } from '../render/models/materials';
import { canvasTexture } from '../render/models/textures';
import { cached } from '../render/models/common';
import { DICE_BOWL_SCALE, DIE, FACE_ORDER, rollDice, surfaceY, type DiceImpact, type DiceRoll, type ThrowSpec } from './chinchiro-physics';

/** サイコロの面の絵（象牙色に黒い目。1 は大きく赤い） */
function faceTexture(n: number): THREE.CanvasTexture {
  return cached(`chin:face${n}`, () =>
    canvasTexture(128, 128, (c, w, h) => {
      const g = c.createRadialGradient(w / 2, h / 2, w * 0.1, w / 2, h / 2, w * 0.75);
      g.addColorStop(0, '#fbf7ec');
      g.addColorStop(1, '#e9e1cc');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      const pip = (x: number, y: number, r: number, color: string) => {
        const pg = c.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
        pg.addColorStop(0, color === 'red' ? '#e0262f' : '#2a2522');
        pg.addColorStop(1, color === 'red' ? '#8e0e15' : '#060505');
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
      for (const [x, y] of P[n]!) n === 1 ? pip(x, y, w * 0.2, 'red') : pip(x, y, w * 0.095, 'black');
    }),
  );
}

/** 丼の外の帯（赤い雷紋）。白地に朱の四角い渦の連続 */
function raimonTexture(): THREE.CanvasTexture {
  return cached('chin:raimon', () => {
    const t = canvasTexture(
      256,
      32,
      (c, w, h) => {
        c.fillStyle = '#f6f2ea';
        c.fillRect(0, 0, w, h);
        c.strokeStyle = '#b3141c';
        c.lineWidth = 2.4;
        c.fillStyle = '#b3141c';
        c.fillRect(0, 1, w, 2.5);
        c.fillRect(0, h - 3.5, w, 2.5);
        // 四角い渦（雷紋）を 8 つ
        const n = 8;
        const s = w / n;
        for (let i = 0; i < n; i++) {
          const x0 = i * s + 3;
          const y0 = 7;
          const sz = h - 14;
          c.beginPath();
          c.moveTo(x0, y0 + sz);
          c.lineTo(x0, y0);
          c.lineTo(x0 + sz, y0);
          c.lineTo(x0 + sz, y0 + sz * 0.78);
          c.lineTo(x0 + sz * 0.24, y0 + sz * 0.78);
          c.lineTo(x0 + sz * 0.24, y0 + sz * 0.24);
          c.lineTo(x0 + sz * 0.62, y0 + sz * 0.24);
          c.lineTo(x0 + sz * 0.62, y0 + sz * 0.52);
          c.stroke();
          c.beginPath();
          c.moveTo(x0 + sz + 2, y0 + sz);
          c.lineTo(x0 + s - 2, y0 + sz);
          c.stroke();
        }
      },
      { repeat: true },
    );
    t.repeat.set(5, 1);
    return t;
  });
}

/** 座卓の木目 */
function tableTexture(): THREE.CanvasTexture {
  return cached('chin:table', () =>
    canvasTexture(
      512,
      512,
      (c, w, h) => {
        c.fillStyle = '#4a2a17';
        c.fillRect(0, 0, w, h);
        for (let i = 0; i < 140; i++) {
          const y = (i * 37) % h;
          c.strokeStyle = `rgba(${20 + (i % 5) * 6},${10 + (i % 3) * 4},4,${0.15 + (i % 4) * 0.05})`;
          c.lineWidth = 1 + (i % 3);
          c.beginPath();
          c.moveTo(0, y);
          for (let x = 0; x <= w; x += 32) c.lineTo(x, y + Math.sin(x * 0.02 + i) * 4);
          c.stroke();
        }
      },
      { repeat: true },
    ),
  );
}

/** 畳（い草の目と縁） */
function tatamiTexture(): THREE.CanvasTexture {
  return cached('chin:tatami', () =>
    canvasTexture(
      256,
      256,
      (c, w, h) => {
        c.fillStyle = '#9c9a5a';
        c.fillRect(0, 0, w, h);
        for (let y = 0; y < h; y += 4) {
          c.fillStyle = y % 8 === 0 ? 'rgba(70,72,30,0.25)' : 'rgba(200,200,140,0.12)';
          c.fillRect(0, y, w, 2);
        }
        c.fillStyle = '#1d2a1c';
        c.fillRect(0, 0, w, 10);
      },
      { repeat: true },
    ),
  );
}

/** やわらかい丸い影 */
function shadowTexture(): THREE.CanvasTexture {
  return cached('chin:shadow', () =>
    canvasTexture(64, 64, (c, w, h) => {
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(0,0,0,0.55)');
      g.addColorStop(0.6, 'rgba(0,0,0,0.25)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }),
  );
}

export class DiceStage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.02, 20);
  private dice: THREE.Mesh[] = [];
  private shadows: THREE.Mesh[] = [];
  private roll: DiceRoll | null = null;
  private t = 0;
  private nextImpact = 0;
  private settled = true;
  private viewW = 0;
  private viewH = 0;
  private owned: { dispose(): void }[] = [];
  /** サイコロが当たった（音を鳴らす） */
  onImpact: ((i: DiceImpact) => void) | null = null;
  /** サイコロが止まった（役を大きく見せる） */
  onSettled: (() => void) | null = null;

  constructor(private renderer: THREE.WebGLRenderer) {
    const sc = this.scene;
    sc.background = new THREE.Color('#130d09');
    sc.fog = new THREE.Fog('#130d09', 1.1, 2.6);
    // 座卓（木）と、その外の畳
    const tex = tableTexture();
    const tableMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.02, color: '#ffffff' });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.04, 1.0), tableMat);
    top.position.y = -0.02;
    sc.add(top);
    const tatamiMat = new THREE.MeshStandardMaterial({ map: tatamiTexture(), roughness: 0.95, color: '#ffffff' });
    const tatami = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), tatamiMat);
    tatami.rotation.x = -Math.PI / 2;
    tatami.position.y = -0.32;
    (tatamiMat.map as THREE.Texture).repeat.set(6, 6);
    sc.add(tatami);
    this.owned.push(top.geometry, tableMat, tatami.geometry, tatamiMat);
    // 丼（店のラーメン丼と同じ形を少し大きく）と、外の赤い雷紋の帯
    const bowl = new THREE.Mesh(bowlShellGeometry('high'), MAT.ceramic());
    bowl.scale.setScalar(DICE_BOWL_SCALE);
    sc.add(bowl);
    const S = DICE_BOWL_SCALE;
    const bandGeo = new THREE.CylinderGeometry(0.1206 * S, 0.1162 * S, 0.0165 * S, 72, 1, true);
    const bandMat = new THREE.MeshStandardMaterial({ map: raimonTexture(), roughness: 0.2, metalness: 0, color: '#ffffff' });
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.y = 0.0835 * S;
    sc.add(band);
    this.owned.push(bandGeo, bandMat);
    // サイコロ（角の丸い立方体。面ごとに目の絵）
    const geo = new RoundedBoxGeometry(DIE, DIE, DIE, 3, DIE * 0.16);
    const mats = FACE_ORDER.map((n) => new THREE.MeshStandardMaterial({ map: faceTexture(n), roughness: 0.32, metalness: 0, color: '#ffffff' }));
    this.owned.push(geo, ...mats);
    const shGeo = new THREE.PlaneGeometry(DIE * 2.1, DIE * 2.1);
    const shMat = new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 1 });
    this.owned.push(shGeo, shMat);
    for (let i = 0; i < 3; i++) {
      const d = new THREE.Mesh(geo, mats);
      d.visible = false;
      sc.add(d);
      this.dice.push(d);
      const s = new THREE.Mesh(shGeo, shMat.clone());
      s.rotation.x = -Math.PI / 2;
      s.visible = false;
      s.renderOrder = 1;
      sc.add(s);
      this.shadows.push(s);
      this.owned.push(s.material as THREE.Material);
    }
    // 明かり: 裸電球（真上より少し奥）と、暖かい周りの明かり
    sc.add(new THREE.HemisphereLight('#ffe7c4', '#3a2616', 1.1));
    const bulb = new THREE.PointLight('#ffcf8c', 2.2, 4, 1.4);
    bulb.position.set(0.04, 0.85, -0.12);
    sc.add(bulb);
    const fill = new THREE.DirectionalLight('#ffe9cc', 0.9);
    fill.position.set(-0.4, 0.9, 0.6);
    sc.add(fill);
    this.camera.position.set(0, 0.5, 0.42);
    this.camera.lookAt(0, 0.015, -0.03);
  }

  /** 画面の大きさに合わせる: 丼と、その周り（ションベンのサイコロが止まる所）が縦でも横でも入るように */
  private fit(): void {
    const el = this.renderer.domElement;
    const w = el.clientWidth || window.innerWidth;
    const h = el.clientHeight || window.innerHeight;
    if (w === this.viewW && h === this.viewH) return;
    this.viewW = w;
    this.viewH = h;
    const aspect = w / Math.max(1, h);
    this.camera.aspect = aspect;
    const dist = this.camera.position.distanceTo(new THREE.Vector3(0, 0.015, -0.03));
    // 見せたい幅（横）と高さ（縦）。縦長の画面（iPhone の縦持ち）では横が足りなくなるので、横で決める
    const halfW = 0.27;
    const halfH = 0.21;
    const v = Math.max(Math.atan(halfH / dist), Math.atan(halfW / (dist * aspect)));
    this.camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(v * 2), 22, 80);
    this.camera.updateProjectionMatrix();
  }

  /** 振る（instant: 動きを見せずに止まった形にする。台の画面を開いたときに、もう止まっていた出目） */
  throwDice(spec: ThrowSpec, instant = false): void {
    this.roll = rollDice(spec);
    this.t = instant ? this.roll.duration : 0;
    this.nextImpact = instant ? this.roll.impacts.length : 0;
    this.settled = instant;
    for (const d of this.dice) d.visible = true;
    this.apply();
  }

  /** サイコロを片付ける（次の勝負の前） */
  clear(): void {
    this.roll = null;
    this.settled = true;
    for (const d of this.dice) d.visible = false;
    for (const s of this.shadows) s.visible = false;
  }

  /** 転がっている途中か */
  rolling(): boolean {
    return !!this.roll && !this.settled;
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
    for (let i = 0; i < 3; i++) {
      const d = this.dice[i]!;
      d.position.lerpVectors(a.p[i]!, b.p[i]!, k);
      d.quaternion.slerpQuaternions(a.q[i]!, b.q[i]!, k);
      // 影: 乗る面の高さに置き、高く跳ねるほど薄く大きく
      const s = this.shadows[i]!;
      const y0 = surfaceY(d.position.x, d.position.z);
      const lift = Math.max(0, d.position.y - y0 - DIE / 2);
      s.visible = true;
      s.position.set(d.position.x, y0 + 0.0006, d.position.z);
      s.scale.setScalar(1 + lift * 8);
      (s.material as THREE.MeshBasicMaterial).opacity = Math.max(0.15, 0.85 - lift * 9);
    }
  }

  update(dt: number): void {
    const r = this.roll;
    if (!r || this.settled) return;
    this.t += dt;
    while (this.nextImpact < r.impacts.length && r.impacts[this.nextImpact]!.t <= this.t) {
      const im = r.impacts[this.nextImpact]!;
      this.nextImpact++;
      this.onImpact?.(im);
    }
    if (this.t >= r.duration) {
      this.t = r.duration;
      this.settled = true;
      this.apply();
      this.onSettled?.();
      return;
    }
    this.apply();
  }

  render(): void {
    this.fit();
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.scene.clear();
  }
}
