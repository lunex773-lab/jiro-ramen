// チンチロのサイコロの動き（オーナーの指示 2026-12-08: 3D で丼に投げ込む。ションベンはサイコロが丼の外へ飛び出す）。
// 出目はサーバーが決める（演出の側で結果を決めない）。ここでは、立方体の剛体として丼（ラーメン丼の形）と卓の上で転がす動きを前もって計算し、
// 止まったときに上を向いた面へ、サーバーの出目の面を当てはめる（立方体の向きの入れ替え。形は同じなので動きは変わらない）。
// 動きの種は台と振った番号から作るので、同じ卓の全員に同じ転がり方が見える。
// 思った形で止まらない（丼の外へ出た・重なった・角で立った）ときは、種を変えて計算し直す

import * as THREE from 'three';

/** 丼の大きさ（店のラーメン丼の形を 1.25 倍にした。直径 約 30cm） */
export const DICE_BOWL_SCALE = 1.25;
/** サイコロの 1 辺（m） */
export const DIE = 0.019;

const S = DICE_BOWL_SCALE;
/** 丼の内側の断面（中心からの距離 → 高さ）。render/models/bowl.ts の内側の形と同じ（中心から口縁へ） */
const INNER: [number, number][] = [
  [0.0, 0.013],
  [0.024, 0.0138],
  [0.048, 0.0175],
  [0.069, 0.026],
  [0.0858, 0.0375],
  [0.0978, 0.051],
  [0.1062, 0.066],
  [0.1112, 0.081],
  [0.1136, 0.0908],
  [0.1148, 0.0945],
].map(([r, y]) => [r! * S, y! * S] as [number, number]);
/** 外側の断面（高さ → 中心からの距離） */
const OUTER: [number, number][] = [
  [0.0, 0.0505],
  [0.0075, 0.0525],
  [0.0135, 0.068],
  [0.021, 0.08],
  [0.0315, 0.092],
  [0.045, 0.1025],
  [0.06, 0.1105],
  [0.0745, 0.1158],
  [0.086, 0.1188],
  [0.0925, 0.1203],
].map(([y, r]) => [y! * S, r! * S] as [number, number]);
export const BOWL_RIM_TOP = 0.0958 * S;
const RIM_IN = 0.1148 * S;
const RIM_OUT = 0.1203 * S;

/** 面の目と、サイコロの中での向き（BoxGeometry の面の順: +x, -x, +y, -y, +z, -z。向かい合う面の和は 7） */
export const FACE_AXES: Record<number, THREE.Vector3> = {
  3: new THREE.Vector3(1, 0, 0),
  4: new THREE.Vector3(-1, 0, 0),
  1: new THREE.Vector3(0, 1, 0),
  6: new THREE.Vector3(0, -1, 0),
  2: new THREE.Vector3(0, 0, 1),
  5: new THREE.Vector3(0, 0, -1),
};
/** BoxGeometry の面の順（材質の番号）の目 */
export const FACE_ORDER = [3, 4, 1, 6, 2, 5];

/** 内側の高さ（中心からの距離 r の所）と傾き */
function innerAt(r: number): { y: number; dy: number } {
  for (let i = 1; i < INNER.length; i++) {
    const [r0, y0] = INNER[i - 1]!;
    const [r1, y1] = INNER[i]!;
    if (r <= r1) {
      const k = (y1 - y0) / (r1 - r0);
      return { y: y0 + (r - r0) * k, dy: k };
    }
  }
  return { y: BOWL_RIM_TOP, dy: 50 };
}

function outerAt(y: number): number {
  if (y <= OUTER[0]![0]) return OUTER[0]![1];
  for (let i = 1; i < OUTER.length; i++) {
    const [y0, r0] = OUTER[i - 1]!;
    const [y1, r1] = OUTER[i]!;
    if (y <= y1) return r0 + ((y - y0) / (y1 - y0)) * (r1 - r0);
  }
  return RIM_OUT;
}

/** 種から作る乱数（mulberry32） */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export interface Body {
  x: THREE.Vector3;
  v: THREE.Vector3;
  q: THREE.Quaternion;
  w: THREE.Vector3;
  sleep: number;
  asleep: boolean;
}

export interface DiceImpact {
  /** 何秒目 */
  t: number;
  /** 強さ（0〜1） */
  s: number;
  /** 当たった物 */
  on: 'bowl' | 'table' | 'die';
}

export interface DiceRoll {
  /** 1/60 秒ごとの、サイコロの位置と向き（向きは出目の面を当てはめたあと） */
  frames: { p: THREE.Vector3[]; q: THREE.Quaternion[] }[];
  /** 当たった音を鳴らす時刻 */
  impacts: DiceImpact[];
  /** 止まるまでの秒数 */
  duration: number;
}

const DT = 1 / 240;
const G = 9.8;
const HALF = DIE / 2;
const CORNERS = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => new THREE.Vector3(x * HALF, y * HALF, z * HALF))));
const INV_I = 6 / (DIE * DIE);
const MAX_T = 2.4;
/** 丼から出たサイコロが止まってよい所（画面に入る卓の上） */
export const OUT_ZONE = { x: 0.36, z: 0.27 };
/** ションベンのサイコロの速さ（横・上・奥） */
export const OUT_V = { x: 0.8, y: 0.4, z: 1.0 };
const OUT_X = OUT_V.x;
const OUT_Y = OUT_V.y;
const OUT_Z = OUT_V.z;
const UP = new THREE.Vector3(0, 1, 0);

const tmpR = new THREE.Vector3();
const tmpP = new THREE.Vector3();
const tmpV = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

/** サイコロの角が当たっているか（当たっていれば内向きの法線・めり込み・跳ね返り・摩擦） */
function contact(center: THREE.Vector3, p: THREE.Vector3, out: { n: THREE.Vector3; d: number; e: number; mu: number; on: DiceImpact['on'] }): boolean {
  const rc = Math.hypot(center.x, center.z);
  const r = Math.hypot(p.x, p.z);
  const inside = rc < RIM_IN && center.y < BOWL_RIM_TOP + HALF;
  if (inside) {
    if (r < RIM_IN) {
      const f = innerAt(r);
      if (p.y >= f.y) return false;
      // 内側の面の法線（中心と上を向く）
      const len = Math.hypot(f.dy, 1);
      const rx = r > 1e-6 ? p.x / r : 0;
      const rz = r > 1e-6 ? p.z / r : 0;
      out.n.set((-f.dy * rx) / len, 1 / len, (-f.dy * rz) / len);
      out.d = (f.y - p.y) / len;
    } else {
      if (p.y >= BOWL_RIM_TOP) return false;
      // 口縁の内側の壁
      out.n.set(-p.x / r, 0, -p.z / r);
      out.d = r - RIM_IN;
    }
    out.e = 0.5;
    out.mu = 0.16;
    out.on = 'bowl';
    return true;
  }
  if (center.y > BOWL_RIM_TOP - HALF && r >= RIM_IN - 0.002 && r <= RIM_OUT + 0.002 && p.y < BOWL_RIM_TOP) {
    // 口縁の上
    out.n.set(0, 1, 0);
    out.d = BOWL_RIM_TOP - p.y;
    out.e = 0.45;
    out.mu = 0.2;
    out.on = 'bowl';
    return true;
  }
  if (p.y < BOWL_RIM_TOP && r < outerAt(Math.max(0, p.y)) && rc >= RIM_IN) {
    // 外側の壁（外から当たる）
    out.n.set(p.x / Math.max(r, 1e-6), 0.15, p.z / Math.max(r, 1e-6)).normalize();
    out.d = outerAt(Math.max(0, p.y)) - r;
    out.e = 0.4;
    out.mu = 0.25;
    out.on = 'bowl';
    return true;
  }
  if (p.y < 0) {
    // 卓（木）
    out.n.set(0, 1, 0);
    out.d = -p.y;
    out.e = 0.25;
    out.mu = 0.8;
    out.on = 'table';
    return true;
  }
  return false;
}

function step(bodies: Body[], t: number, impacts: DiceImpact[]): void {
  const c = { n: new THREE.Vector3(), d: 0, e: 0, mu: 0, on: 'bowl' as DiceImpact['on'] };
  for (const b of bodies) {
    if (b.asleep) continue;
    b.v.y -= G * DT;
    b.v.multiplyScalar(1 - 0.25 * DT);
    b.w.multiplyScalar(1 - 1.2 * DT);
    b.x.addScaledVector(b.v, DT);
    // 向きを進める（dq = 0.5 * w * q * dt）
    const wq = new THREE.Quaternion(b.w.x, b.w.y, b.w.z, 0).multiply(b.q);
    b.q.set(b.q.x + 0.5 * wq.x * DT, b.q.y + 0.5 * wq.y * DT, b.q.z + 0.5 * wq.z * DT, b.q.w + 0.5 * wq.w * DT).normalize();
    let hit = 0;
    let hitOn: DiceImpact['on'] = 'bowl';
    let touching = false;
    let onTable = false;
    for (const corner of CORNERS) {
      tmpR.copy(corner).applyQuaternion(b.q);
      tmpP.copy(b.x).add(tmpR);
      if (!contact(b.x, tmpP, c)) continue;
      touching = true;
      if (c.on === 'table') onTable = true;
      // 角の速さ
      tmpV.copy(b.w).cross(tmpR).add(b.v);
      const vn = tmpV.dot(c.n);
      if (vn < 0) {
        tmpA.copy(tmpR).cross(c.n);
        const k = 1 + tmpA.lengthSq() * INV_I;
        const e = vn < -0.25 ? c.e : 0;
        const jn = (-(1 + e) * vn) / k;
        b.v.addScaledVector(c.n, jn);
        b.w.addScaledVector(tmpA, jn * INV_I);
        if (-vn > hit) {
          hit = -vn;
          hitOn = c.on;
        }
        // 摩擦
        tmpV.copy(b.w).cross(tmpR).add(b.v);
        tmpN.copy(c.n).multiplyScalar(tmpV.dot(c.n));
        tmpB.copy(tmpV).sub(tmpN);
        const vt = tmpB.length();
        if (vt > 1e-6) {
          tmpB.divideScalar(vt);
          tmpA.copy(tmpR).cross(tmpB);
          const kt = 1 + tmpA.lengthSq() * INV_I;
          const jt = Math.min(vt / kt, c.mu * jn);
          b.v.addScaledVector(tmpB, -jt);
          b.w.addScaledVector(tmpA, -jt * INV_I);
        }
      }
      // めり込みを戻す（少しの重なりは残して震えないように）
      if (c.d > 0.0004) b.x.addScaledVector(c.n, (c.d - 0.0004) * 0.5);
    }
    if (hit > 0.18) impacts.push({ t, s: Math.min(1, hit / 1.6), on: hitOn });
    // 転がりの抵抗: 面に触れてゆっくりになったら、早く止める（止まりかけで震え続けないように）
    // 卓（木）の上はよく止まる（丼から出たサイコロが遠くまで転がらない）
    if (onTable) {
      b.v.multiplyScalar(0.975);
      b.w.multiplyScalar(0.975);
    }
    // 投げてすぐは軽く（丼の中をしばらく転がる）、1 秒を過ぎたら強く
    if (touching && b.v.length() < 0.08) {
      const late = t > 1.2;
      b.v.multiplyScalar(late ? 0.93 : 0.985);
      b.w.multiplyScalar(late ? 0.84 : 0.97);
    }
  }
  // サイコロどうし（球として）
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i]!;
      const b = bodies[j]!;
      tmpN.copy(b.x).sub(a.x);
      const dist = tmpN.length();
      const min = DIE * 1.05;
      if (dist >= min || dist < 1e-6) continue;
      tmpN.divideScalar(dist);
      const rel = tmpV.copy(b.v).sub(a.v).dot(tmpN);
      if (rel < 0) {
        const j2 = (-(1 + 0.4) * rel) / 2;
        if (!a.asleep) a.v.addScaledVector(tmpN, -j2);
        if (!b.asleep) b.v.addScaledVector(tmpN, j2);
        if (-rel > 0.2) impacts.push({ t, s: Math.min(1, -rel / 1.4), on: 'die' });
        // 強く当たったときだけ、止まっていたサイコロも動き出す（寄り添って止まったサイコロが押し合って震え続けないように）
        if (-rel > 0.08) {
          a.asleep = b.asleep = false;
          a.sleep = b.sleep = 0;
        }
      }
      const push = (min - dist) / (a.asleep || b.asleep ? 1 : 2);
      if (!a.asleep) a.x.addScaledVector(tmpN, -push);
      if (!b.asleep) b.x.addScaledVector(tmpN, push);
      // 寄り添ったまま押し合うときは、こすれて止まる
      if (rel > -0.08) {
        if (!a.asleep) a.v.multiplyScalar(0.9);
        if (!b.asleep) b.v.multiplyScalar(0.9);
      }
    }
  }
  for (const b of bodies) {
    if (b.asleep) continue;
    if (b.v.length() < 0.03 && b.w.length() < 2.5) {
      b.sleep += DT;
      if (b.sleep > 0.12) {
        b.asleep = true;
        b.v.set(0, 0, 0);
        b.w.set(0, 0, 0);
      }
    } else b.sleep = 0;
  }
}

/** 立方体の向きの入れ替え（24 通り） */
const CUBE_ROTS: THREE.Quaternion[] = (() => {
  const out: THREE.Quaternion[] = [];
  const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
  const m = new THREE.Matrix4();
  for (const a of axes) {
    for (const b of axes) {
      if (Math.abs(a.dot(b)) > 0.5) continue;
      const c = new THREE.Vector3().crossVectors(a, b);
      m.makeBasis(a, b, c);
      out.push(new THREE.Quaternion().setFromRotationMatrix(m));
    }
  }
  return out;
})();

/** 止まったときに上を向いた面に、出目の面を当てはめる入れ替え */
export function remapFor(q: THREE.Quaternion, value: number): THREE.Quaternion {
  const inv = q.clone().invert();
  const upLocal = UP.clone().applyQuaternion(inv);
  // いちばん上を向いている面の軸
  let best = FACE_AXES[1]!;
  let bd = -2;
  for (const a of Object.values(FACE_AXES)) {
    const d = a.dot(upLocal);
    if (d > bd) {
      bd = d;
      best = a;
    }
  }
  const want = FACE_AXES[value]!;
  for (const c of CUBE_ROTS) if (want.clone().applyQuaternion(c).distanceTo(best) < 1e-6) return c;
  return new THREE.Quaternion();
}

export interface ThrowSpec {
  /** 出目（3 つ） */
  dice: [number, number, number];
  /** 丼から出るサイコロ（ションベン。出なければ -1） */
  out: number;
  /** 投げる側: near は手前（子）、far は奥（親） */
  from: 'near' | 'far';
  /** 手前から投げるときの左右（-1〜1） */
  lane: number;
  seed: number;
}

export interface Candidate {
  bodies: Body[];
  frames: { p: THREE.Vector3[]; q: THREE.Quaternion[] }[];
  impacts: DiceImpact[];
  duration: number;
  score: number;
}

export function simulate(spec: ThrowSpec, seed: number): Candidate {
  const r = seeded(seed);
  const dir = spec.from === 'near' ? -1 : 1;
  const bodies: Body[] = [0, 1, 2].map((i) => {
    const out = i === spec.out;
    const x = new THREE.Vector3(spec.lane * 0.05 + (i - 1) * 0.022 + (r() - 0.5) * 0.01, 0.17 + r() * 0.04 + i * 0.006, -dir * (0.15 + r() * 0.03));
    // ションベンのサイコロは、斜め奥の口縁へ強く当たって外へ跳ねる
    const side = r() < 0.5 ? -1 : 1;
    const v = out
      ? new THREE.Vector3(side * (OUT_X + r() * 0.4), OUT_Y + r() * 0.25, dir * (OUT_Z + r() * 0.4))
      : new THREE.Vector3((r() - 0.5) * 0.4 - spec.lane * 0.12, -0.1 - r() * 0.3, dir * (0.95 + r() * 0.45));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6.28, r() * 6.28, r() * 6.28));
    const w = new THREE.Vector3((r() - 0.5) * 70, (r() - 0.5) * 50, (r() - 0.5) * 70);
    return { x, v, q, w, sleep: 0, asleep: false };
  });
  const frames: Candidate['frames'] = [];
  const impacts: DiceImpact[] = [];
  let t = 0;
  let n = 0;
  frames.push({ p: bodies.map((b) => b.x.clone()), q: bodies.map((b) => b.q.clone()) });
  while (t < MAX_T) {
    step(bodies, t, impacts);
    t += DT;
    if (++n % 4 === 0) frames.push({ p: bodies.map((b) => b.x.clone()), q: bodies.map((b) => b.q.clone()) });
    if (bodies.every((b) => b.asleep)) break;
  }
  // 良し悪し（0 が理想）: 止まった・入る/出る・重ならない・平らに止まる
  let score = 0;
  if (!bodies.every((b) => b.asleep)) score += 10;
  bodies.forEach((b, i) => {
    const rc = Math.hypot(b.x.x, b.x.z);
    if (i === spec.out) {
      if (rc < RIM_OUT + DIE) score += 20;
      if (b.x.y > DIE) score += 5;
      // 画面に入る所（卓の上）
      if (Math.abs(b.x.x) > OUT_ZONE.x || Math.abs(b.x.z) > OUT_ZONE.z) score += 4;
    } else {
      if (rc > RIM_IN - DIE * 0.6) score += 20;
      if (b.x.y > innerAt(rc).y + DIE) score += 6;
    }
    const up = UP.clone().applyQuaternion(b.q.clone().invert());
    const flat = Math.max(...Object.values(FACE_AXES).map((a) => a.dot(up)));
    if (flat < 0.82) score += 3;
  });
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (bodies[i]!.x.distanceTo(bodies[j]!.x) < DIE) score += 3;
  return { bodies, frames, impacts, duration: t, score };
}

/**
 * 1 回振った動きを作る。種を変えて何通りか計算し、決まりに合う（ションベンのサイコロだけが丼の外で止まる）ものを使う。
 * 止まった向きに出目の面を当てはめる
 */
/** 試験用: 最後の rollDice で計算した数 */
export let lastTries = 0;

export function rollDice(spec: ThrowSpec): DiceRoll {
  let best: Candidate | null = null;
  lastTries = 0;
  for (let k = 0; k < 24; k++) {
    const c = simulate(spec, (spec.seed + k * 0x9e3779b1) >>> 0);
    lastTries = k + 1;
    if (!best || c.score < best.score) best = c;
    if (c.score === 0) break;
  }
  const b = best!;
  const remap = b.bodies.map((body, i) => remapFor(body.q, spec.dice[i]!));
  const frames = b.frames.map((f) => ({ p: f.p, q: f.q.map((q, i) => q.clone().multiply(remap[i]!)) }));
  return { frames, impacts: b.impacts, duration: b.duration };
}

/** 止まった形で、上を向いている目（試験用） */
export function topFace(q: THREE.Quaternion): number {
  const up = UP.clone().applyQuaternion(q.clone().invert());
  let best = 1;
  let bd = -2;
  for (const [v, a] of Object.entries(FACE_AXES)) {
    const d = a.dot(up);
    if (d > bd) {
      bd = d;
      best = Number(v);
    }
  }
  return best;
}

/** その場所の、サイコロが乗る面の高さ（丼の中は内側の面、外は卓。影を置く所） */
export function surfaceY(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r < RIM_IN) return innerAt(r).y;
  if (r <= RIM_OUT) return BOWL_RIM_TOP;
  return 0;
}

/** 丼の中か（試験用） */
export function inBowl(p: THREE.Vector3): boolean {
  return Math.hypot(p.x, p.z) < RIM_IN;
}
