// 高級カジノのルーレットのホイールと玉（統合カジノ G5 2026-12-11）。
// ホイールは本物の寸法（直径 約 90cm）: 木の鉢（外の縁・玉の走る溝・斜面・8 つのダイヤ）と、回る中心（数字の輪・37 のポケット・
// 金属の仕切り・木のドーム・金のタレット）。数字の並びはヨーロピアン（0 から時計回り。core の RL_WHEEL）。
// 玉の動き: 出る数字はサーバーが締め切りで決める。端末は「最後にその数字のポケットに止まる」ように、回転の中心に対する玉の角度を
// 終わりから逆に決める（始めの位置は自由なので、速さは毎回自然なまま）。溝を回る → 斜面を落ちる → ダイヤに当たる → ポケットで跳ねる → 止まる。
// 地下の部屋（見ている人）と、座った人の近くの画面（roulette-stage.ts）の両方で使う

import * as THREE from 'three';
import { RL_WHEEL, rlColor } from '@jiro/core';
import { cached } from '../render/models/common';
import { canvasTexture } from '../render/models/textures';

/** ホイールの寸法（m。中心が原点、台の上面が y = 0） */
export const RLW = {
  rim: 0.45,
  /** 玉が走る溝（玉の中心） */
  track: 0.3955,
  trackY: 0.084,
  /** 斜面（外 → 内） */
  apronOut: 0.4,
  apronIn: 0.318,
  apronYOut: 0.083,
  apronYIn: 0.038,
  /** 回る中心の外の半径（数字の輪の外） */
  rotor: 0.312,
  numIn: 0.272,
  numY: 0.034,
  pocketIn: 0.212,
  pocketY: 0.02,
  /** 止まった玉の半径（ポケットのまん中） */
  pocketMid: 0.245,
  ball: 0.0095,
  /** ダイヤ（玉をはじく金具）の半径 */
  diamond: 0.358,
} as const;

/** ポケット 1 つの角度 */
export const POCKET = (Math.PI * 2) / 37;

/** 数字のポケットの、回る中心の上での角度（0 から時計回り。上から見て時計回りは角度が減る向き） */
export function pocketAngle(n: number): number {
  const i = RL_WHEEL.indexOf(n);
  return -Math.max(0, i) * POCKET;
}

/** 斜面の高さ（半径 r で） */
function apronY(r: number): number {
  const k = (r - RLW.apronIn) / (RLW.apronOut - RLW.apronIn);
  return RLW.apronYIn + (RLW.apronYOut - RLW.apronYIn) * Math.min(1, Math.max(0, k));
}

// ───────────────────────── 玉の動き（前もって決める） ─────────────────────────

/** 玉の段階の時刻（回し始めからの秒）。玉が止まってから結果が出るまで（サーバーの 10 秒）に、ディーラーが数字を読み上げる */
export const BALL_T = { drop: 5.6, diamond: 6.25, pocket: 7.0, settle: 8.4 } as const;

export type BallEventKind = 'launch' | 'drop' | 'diamond' | 'clack' | 'settle';
export interface BallEvent {
  t: number;
  kind: BallEventKind;
  /** 強さ 0〜1（音の大きさ） */
  s: number;
}

/** 決まった種の乱数 */
function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 文字列から種を作る */
export function rlSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 回る中心に対する玉の速さの形（始め 1 → 止まると 0） */
function speedShape(t: number): number {
  const { drop, pocket, settle } = BALL_T;
  if (t <= 0) return 1;
  if (t < drop) return 1 - 0.55 * (t / drop) ** 1.15;
  if (t < pocket) return 0.45 + (0.22 - 0.45) * ((t - drop) / (pocket - drop));
  if (t < settle) return 0.22 * (1 - (t - pocket) / (settle - pocket)) ** 2;
  return 0;
}

const STEP = 1 / 240;
/** 速さの形を積んだ表（Φ(t)。回る中心に対して回った角度の割合） */
const PHI_TABLE: Float64Array = (() => {
  const n = Math.ceil(BALL_T.settle / STEP) + 2;
  const a = new Float64Array(n);
  for (let i = 1; i < n; i++) a[i] = a[i - 1]! + ((speedShape((i - 1) * STEP) + speedShape(i * STEP)) / 2) * STEP;
  return a;
})();

function phiAt(t: number): number {
  const f = Math.min(PHI_TABLE.length - 1.001, Math.max(0, t / STEP));
  const i = Math.floor(f);
  return PHI_TABLE[i]! + (PHI_TABLE[i + 1]! - PHI_TABLE[i]!) * (f - i);
}

/** 回し始めの、回る中心に対する玉の速さ（rad/s。玉は回る中心と逆向き） */
const REL_SPEED = 15;

export interface BallState {
  /** 回る中心に対する角度 */
  phi: number;
  r: number;
  y: number;
}

/**
 * 1 回の玉の動き。result のポケットに BALL_T.settle で止まる（回る中心に対する角度が終わりでちょうどその数字）。
 * 跳ねるところは種で少しずつ変える
 */
export class BallPlan {
  readonly events: BallEvent[] = [];
  private end: number;
  private bumps: { t0: number; t1: number; a: number }[] = [];
  private hops: { t0: number; t1: number; h: number; out: number }[] = [];

  constructor(
    readonly result: number,
    seed: number,
  ) {
    const r = rng(seed);
    this.end = pocketAngle(result);
    const { drop, diamond, pocket, settle } = BALL_T;
    this.events.push({ t: 0, kind: 'launch', s: 1 }, { t: drop, kind: 'drop', s: 0.6 }, { t: diamond + (r() - 0.5) * 0.12, kind: 'diamond', s: 0.85 });
    // ポケットで跳ねる（だんだん低く・短く）。跳ねるたびに前後のポケットへ少し動く（行って戻る形なので、止まる所は変わらない）
    let t: number = pocket;
    const heights = [0.016 + r() * 0.006, 0.009 + r() * 0.004, 0.0045 + r() * 0.002, 0.0018];
    for (let k = 0; k < heights.length; k++) {
      const len = 0.42 - k * 0.08 + (r() - 0.5) * 0.06;
      const t1 = Math.min(settle - 0.12, t + len);
      if (t1 <= t + 0.05) break;
      this.hops.push({ t0: t, t1, h: heights[k]!, out: 0.022 - k * 0.005 });
      this.events.push({ t, kind: 'clack', s: 1 - k * 0.22 });
      const sign = k % 2 === 0 ? 1 : -1;
      this.bumps.push({ t0: t, t1, a: sign * POCKET * (1.6 - k * 0.45) * (0.7 + r() * 0.6) });
      t = t1;
    }
    this.events.push({ t: settle, kind: 'settle', s: 1 });
  }

  /** t 秒の玉の様子（回る中心に対する角度・半径・高さ） */
  at(t: number): BallState {
    const { drop, diamond, pocket, settle } = BALL_T;
    let phi = this.end + REL_SPEED * (phiAt(settle) - phiAt(Math.min(t, settle)));
    for (const b of this.bumps) {
      if (t <= b.t0 || t >= b.t1) continue;
      const u = (t - b.t0) / (b.t1 - b.t0);
      phi += b.a * Math.sin(Math.PI * u) ** 2;
    }
    if (t < drop) {
      // 溝を回る（少しだけ揺れる）
      return { phi, r: RLW.track - 0.0008 * (1 + Math.sin(t * 23)) * 0.5, y: RLW.trackY + RLW.ball };
    }
    if (t < pocket) {
      // 斜面を落ちる（だんだん速く）。ダイヤに当たって少し跳ねる
      const u = (t - drop) / (pocket - drop);
      const r = RLW.track + (RLW.pocketMid + 0.03 - RLW.track) * u ** 1.6;
      let y = (r >= RLW.apronIn ? apronY(r) : RLW.numY) + RLW.ball;
      const dk = (t - diamond) / 0.22;
      if (dk > 0 && dk < 1) y += 0.012 * Math.sin(Math.PI * dk);
      return { phi, r, y };
    }
    if (t < settle) {
      for (const hp of this.hops) {
        if (t < hp.t0 || t >= hp.t1) continue;
        const u = (t - hp.t0) / (hp.t1 - hp.t0);
        const s = Math.sin(Math.PI * u);
        const base = RLW.pocketMid + 0.03 * (1 - Math.min(1, (t - pocket) / 0.25));
        const rr = base + hp.out * s;
        // 数字の輪の上（外）にいる間はその高さ、内に入ればポケットの底
        const floor = rr > RLW.numIn ? RLW.numY : RLW.pocketY;
        return { phi, r: rr, y: floor + RLW.ball + hp.h * s };
      }
    }
    return { phi, r: RLW.pocketMid, y: RLW.pocketY + RLW.ball };
  }
}

// ───────────────────────── 形と素材 ─────────────────────────

function mat(key: string, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('rlw:' + key, () => new THREE.MeshStandardMaterial(p));
}

/** 数字の輪とポケットの絵（上から見た形。キャンバスの右が +x、下が +z） */
function rotorTexture(): THREE.CanvasTexture {
  return cached('rlw:rotorTex', () =>
    canvasTexture(
      1024,
      1024,
      (c, S) => {
        const cx = S / 2;
        const k = S / 2 / RLW.rotor;
        c.fillStyle = '#20120a';
        c.fillRect(0, 0, S, S);
        const col = (n: number, dark = 1) => {
          const cc = rlColor(n);
          const base = cc === 'red' ? [168, 18, 28] : cc === 'black' ? [18, 16, 16] : [10, 110, 50];
          return `rgb(${Math.round(base[0]! * dark)},${Math.round(base[1]! * dark)},${Math.round(base[2]! * dark)})`;
        };
        const sector = (a: number, r0: number, r1: number, fill: string | CanvasGradient) => {
          // 角度 a（回る中心の上。x = sin a, z = cos a）→ キャンバスの角度 π/2 − a
          const b0 = Math.PI / 2 - a - POCKET / 2;
          const b1 = Math.PI / 2 - a + POCKET / 2;
          c.beginPath();
          c.arc(cx, cx, r1 * k, b0, b1);
          c.arc(cx, cx, r0 * k, b1, b0, true);
          c.closePath();
          c.fillStyle = fill;
          c.fill();
        };
        for (const n of RL_WHEEL) {
          const a = pocketAngle(n);
          // 数字の輪
          sector(a, RLW.numIn, RLW.rotor, col(n));
          // ポケットの底（奥ほど暗い）
          const g = c.createRadialGradient(cx, cx, RLW.pocketIn * k, cx, cx, RLW.numIn * k);
          g.addColorStop(0, col(n, 0.45));
          g.addColorStop(0.5, col(n, 0.85));
          g.addColorStop(1, col(n, 0.55));
          sector(a, RLW.pocketIn, RLW.numIn, g);
          // 数字（外を上にして読む）
          const rr = ((RLW.numIn + RLW.rotor) / 2) * k;
          c.save();
          c.translate(cx + Math.sin(a) * rr, cx + Math.cos(a) * rr);
          c.rotate(Math.PI - a);
          c.fillStyle = '#f6ead0';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.font = `700 ${n >= 10 ? 30 : 34}px Georgia, 'Times New Roman', serif`;
          c.fillText(String(n), 0, 2);
          c.restore();
        }
        // 金の線（数字の輪の内と外・ポケットの区切り）
        c.strokeStyle = '#d9b45a';
        for (const [r, w] of [
          [RLW.rotor - 0.002, 5],
          [RLW.numIn, 4],
          [RLW.pocketIn + 0.002, 4],
        ] as const) {
          c.lineWidth = w;
          c.beginPath();
          c.arc(cx, cx, r * k, 0, Math.PI * 2);
          c.stroke();
        }
        c.lineWidth = 2.5;
        for (let i = 0; i < 37; i++) {
          const b = Math.PI / 2 - (-i * POCKET) - POCKET / 2;
          c.beginPath();
          c.moveTo(cx + Math.cos(b) * RLW.numIn * k, cx + Math.sin(b) * RLW.numIn * k);
          c.lineTo(cx + Math.cos(b) * RLW.rotor * k, cx + Math.sin(b) * RLW.rotor * k);
          c.stroke();
        }
      },
      { mipmaps: true, aniso: 8 },
    ),
  );
}

/** 上から見た絵を貼る輪（UV は回る中心の外の半径に合わせる） */
function flatRing(r0: number, r1: number, seg: number): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(r0, r1, seg, 2);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) / RLW.rotor + 1) / 2, (pos.getY(i) / RLW.rotor + 1) / 2);
  g.rotateX(-Math.PI / 2);
  return g;
}

function lathe(points: [number, number][], seg: number): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    seg,
  );
}

export interface WheelOpts {
  /** 細かさ（見ている人の部屋は少し粗く） */
  seg?: number;
}

/**
 * ホイール 1 台（鉢は動かず、回る中心と玉が動く）。update で回し、玉を動かす。
 * 回る中心は止まらずにゆっくり回り続け、回すときに速くなる（本物と同じ）
 */
export class RouletteWheel {
  readonly group = new THREE.Group();
  private rotor = new THREE.Group();
  readonly ball: THREE.Mesh;
  private owned: { dispose(): void }[] = [];
  private angle = Math.random() * Math.PI * 2;
  private speed = 0.35;
  private plan: BallPlan | null = null;
  private t = 0;
  /** 回し始めた時刻（performance.now の ms）。重い端末でコマが飛んでも実際の時間に追いつく（前は遅れて、精算のあとに数字が出た） */
  private wallStart = 0;
  private nextEvent = 0;
  /** 止まっている数字（玉がポケットにある）。null は玉を出さない */
  private restN: number | null = null;
  /** 玉の動きの知らせ（音・数字の読み上げ） */
  onEvent: ((e: BallEvent, plan: BallPlan) => void) | null = null;

  constructor(o: WheelOpts = {}) {
    const seg = o.seg ?? 96;
    const wood = mat('wood', { color: '#4a2210', roughness: 0.32, metalness: 0.05 });
    const apron = mat('apron', { color: '#1b0d06', roughness: 0.22, metalness: 0.08 });
    const gold = mat('gold', { color: '#d4ad55', roughness: 0.25, metalness: 0.95 });
    const chrome = mat('chrome', { color: '#e8e2d4', roughness: 0.18, metalness: 1 });
    const dome = mat('dome', { color: '#6a3414', roughness: 0.28, metalness: 0.06 });
    const top = mat('rotorTop', { map: rotorTexture(), roughness: 0.35, metalness: 0.05 });
    const side = THREE.DoubleSide;
    for (const m of [wood, apron]) m.side = side;
    // 鉢: 外の壁 → 縁 → 溝の壁 → 溝 → 斜面
    const bowl = lathe(
      [
        [RLW.rim, -0.02],
        [RLW.rim, 0.1],
        [RLW.rim - 0.012, 0.112],
        [0.418, 0.112],
        [0.407, 0.106],
        [0.4055, RLW.trackY],
      ],
      seg,
    );
    const slope = lathe(
      [
        [0.4055, RLW.trackY],
        [RLW.apronOut, RLW.apronYOut],
        [RLW.apronIn, RLW.apronYIn],
        [RLW.rotor + 0.003, RLW.apronYIn - 0.004],
        [RLW.rotor + 0.003, -0.01],
      ],
      seg,
    );
    this.add(new THREE.Mesh(bowl, wood), bowl);
    this.add(new THREE.Mesh(slope, apron), slope);
    // 縁の金の輪
    const trim = new THREE.TorusGeometry(RLW.rim - 0.006, 0.006, 6, seg);
    trim.rotateX(Math.PI / 2);
    trim.translate(0, 0.108, 0);
    this.add(new THREE.Mesh(trim, gold), trim);
    // ダイヤ 8 つ（縦と横を交互に）
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + POCKET / 2;
      const g = new THREE.OctahedronGeometry(0.012, 0);
      g.scale(i % 2 === 0 ? 0.6 : 1.6, 0.45, i % 2 === 0 ? 1.6 : 0.6);
      g.rotateY(a);
      const r = RLW.diamond;
      g.translate(Math.sin(a) * r, apronY(r) + 0.004, Math.cos(a) * r);
      this.add(new THREE.Mesh(g, chrome), g);
    }
    // 回る中心: 数字の輪（少し高く）・ポケットの底・仕切り・ドーム・タレット
    const numRing = flatRing(RLW.numIn, RLW.rotor, seg);
    numRing.translate(0, RLW.numY, 0);
    const pocketRing = flatRing(RLW.pocketIn, RLW.numIn, seg);
    pocketRing.translate(0, RLW.pocketY, 0);
    const wall = new THREE.CylinderGeometry(RLW.numIn, RLW.numIn, RLW.numY - RLW.pocketY, seg, 1, true);
    wall.translate(0, (RLW.numY + RLW.pocketY) / 2, 0);
    const outer = new THREE.CylinderGeometry(RLW.rotor, RLW.rotor - 0.004, RLW.numY + 0.01, seg, 1, true);
    outer.translate(0, (RLW.numY - 0.01) / 2, 0);
    this.addR(new THREE.Mesh(numRing, top), numRing);
    this.addR(new THREE.Mesh(pocketRing, top), pocketRing);
    this.addR(new THREE.Mesh(wall, gold), wall);
    this.addR(new THREE.Mesh(outer, gold), outer);
    // 仕切り（金属）: ポケットの境目ごと
    const frets: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 37; i++) {
      const a = -i * POCKET + POCKET / 2;
      const g = new THREE.BoxGeometry(0.0035, RLW.numY - RLW.pocketY + 0.004, RLW.numIn - RLW.pocketIn);
      g.rotateY(a);
      const rm = (RLW.numIn + RLW.pocketIn) / 2;
      g.translate(Math.sin(a) * rm, (RLW.numY + RLW.pocketY) / 2 + 0.002, Math.cos(a) * rm);
      frets.push(g);
    }
    const fretGeo = mergeAll(frets);
    this.addR(new THREE.Mesh(fretGeo, chrome), fretGeo);
    const domeGeo = lathe(
      [
        [RLW.pocketIn + 0.002, RLW.pocketY],
        [RLW.pocketIn, RLW.numY + 0.004],
        [0.16, 0.05],
        [0.08, 0.066],
        [0.03, 0.072],
        [0.0, 0.074],
      ],
      seg,
    );
    this.addR(new THREE.Mesh(domeGeo, dome), domeGeo);
    const ringGeo = new THREE.TorusGeometry(0.15, 0.004, 6, seg);
    ringGeo.rotateX(Math.PI / 2);
    ringGeo.translate(0, 0.053, 0);
    this.addR(new THREE.Mesh(ringGeo, gold), ringGeo);
    // タレット（金の柱と十字の腕・先の玉）
    const turret: THREE.BufferGeometry[] = [];
    const post = new THREE.CylinderGeometry(0.012, 0.022, 0.07, 16);
    post.translate(0, 0.074 + 0.035, 0);
    turret.push(post);
    const cap = new THREE.SphereGeometry(0.016, 16, 10);
    cap.translate(0, 0.15, 0);
    turret.push(cap);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const arm = new THREE.CylinderGeometry(0.005, 0.005, 0.075, 8);
      arm.rotateZ(Math.PI / 2);
      arm.translate(0.0375, 0, 0);
      arm.rotateY(a);
      arm.translate(0, 0.128, 0);
      turret.push(arm);
      const knob = new THREE.SphereGeometry(0.01, 12, 8);
      knob.translate(Math.cos(a) * 0.077, 0.128, -Math.sin(a) * 0.077);
      turret.push(knob);
    }
    const turretGeo = mergeAll(turret);
    this.addR(new THREE.Mesh(turretGeo, gold), turretGeo);
    this.group.add(this.rotor);
    // 玉（象牙色。少し光らせて小さくても見えるように）
    const ballGeo = new THREE.SphereGeometry(RLW.ball, 20, 14);
    const ballMat = new THREE.MeshStandardMaterial({ color: '#fbf8f0', roughness: 0.12, metalness: 0.0, emissive: '#3a3630', emissiveIntensity: 0.6 });
    this.ball = new THREE.Mesh(ballGeo, ballMat);
    this.ball.visible = false;
    this.group.add(this.ball);
    this.owned.push(ballGeo, ballMat);
  }

  private add(m: THREE.Mesh, g: THREE.BufferGeometry): void {
    this.group.add(m);
    this.owned.push(g);
  }

  private addR(m: THREE.Mesh, g: THREE.BufferGeometry): void {
    this.rotor.add(m);
    this.owned.push(g);
  }

  /**
   * 玉を回す（elapsed: 回し始めてからの秒。途中から見るとき）。すでに止まっている時刻なら、止まった形にする
   */
  spin(result: number, seed: number, elapsed = 0): void {
    if (elapsed >= BALL_T.settle) {
      this.rest(result);
      return;
    }
    this.plan = new BallPlan(result, seed);
    this.t = Math.max(0, elapsed);
    this.wallStart = performance.now() - this.t * 1000;
    this.nextEvent = this.plan.events.findIndex((e) => e.t >= this.t);
    if (this.nextEvent < 0) this.nextEvent = this.plan.events.length;
    this.restN = null;
    this.ball.visible = true;
    // 回す人が中心を強く回す
    if (this.t < 1) this.speed = Math.max(this.speed, 1.2);
  }

  /** 玉をそのポケットに置く（null: 玉を出さない） */
  rest(n: number | null): void {
    this.plan = null;
    this.restN = n;
    this.ball.visible = n !== null;
  }

  /** 玉が回っている（まだ止まっていない） */
  spinning(): boolean {
    return !!this.plan && this.t < BALL_T.settle;
  }

  /** 止まっている（または止まった）数字 */
  restingNumber(): number | null {
    return this.plan ? (this.t >= BALL_T.settle ? this.plan.result : null) : this.restN;
  }

  /** 今の回る中心の角度 */
  rotorAngle(): number {
    return this.angle;
  }

  update(dt: number): void {
    const d = Math.min(0.1, Math.max(0, dt));
    // 回る中心の速さ: 回している間は速く（だんだん落ちる）、止まってからはゆっくりに戻る
    const target = this.plan && this.t < BALL_T.settle ? 1.15 + 0.7 * Math.max(0, 1 - this.t / 10) : 0.35;
    const rate = this.plan && this.t < 0.8 ? 3 : 0.35;
    this.speed += (target - this.speed) * Math.min(1, d * rate);
    this.angle = (this.angle + this.speed * d) % (Math.PI * 2);
    this.rotor.rotation.y = this.angle;
    if (this.plan) {
      this.t = Math.max(this.t + d, (performance.now() - this.wallStart) / 1000);
      // 進める処理は呼び出しの外で（`onEvent?.(x++)` は onEvent が無いと引数ごと飛ばされ、終わらなくなる）
      while (this.nextEvent < this.plan.events.length && this.plan.events[this.nextEvent]!.t <= this.t) {
        const ev = this.plan.events[this.nextEvent]!;
        this.nextEvent++;
        this.onEvent?.(ev, this.plan);
      }
      const s = this.plan.at(this.t);
      const a = this.angle + s.phi;
      this.ball.position.set(Math.sin(a) * s.r, s.y, Math.cos(a) * s.r);
    } else if (this.restN !== null) {
      const a = this.angle + pocketAngle(this.restN);
      this.ball.position.set(Math.sin(a) * RLW.pocketMid, RLW.pocketY + RLW.ball, Math.cos(a) * RLW.pocketMid);
    }
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.group.clear();
  }
}

/** 形を 1 つにまとめる（index の有無をそろえる） */
function mergeAll(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const norm = list.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of norm) for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  let count = 0;
  for (const g of norm) count += g.getAttribute('position').count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let o = 0;
  for (const g of norm) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    const u = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    pos.set(p.array as Float32Array, o * 3);
    nor.set(n.array as Float32Array, o * 3);
    if (u) uv.set(u.array as Float32Array, o * 2);
    o += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  for (const g of list) g.dispose();
  for (const g of norm) g.dispose();
  return out;
}
