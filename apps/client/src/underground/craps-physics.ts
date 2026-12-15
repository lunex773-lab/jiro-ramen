// クラップスのサイコロの動き（統合カジノ G8 2026-12-15。オーナーの回答「席の人が順番に。自分の番に画面をはじくとサイコロが台を転がって奥の壁に当たる」）。
// シューターの席の前から台の反対の端へ 2 つのサイコロを投げ、羅紗の上を跳ねて転がり、端のゴムのピラミッド（ダイヤ）の壁に当たって跳ね返り、止まる。
// 出目はサーバーが投げたときに決める（演出の側で結果を決めない）。チンチロ・シックボーと同じく、立方体の剛体の動きを前もって計算し、
// 止まったときに上を向いた面へサーバーの出目の面を当てはめる（投げた瞬間から当てはめた向きで回るので、見ても分からない）。
// 動きの種は台と投げた番号、はじいた強さ・向き（サーバーが丸めて全員に配る）から作るので、同じ台を見ている全員に同じ転がり方が見える。
// 決まり: 2 つとも奥の壁に当たる・平らに止まる・重ならない。合わないときは種を変えて計算し直す。
// 座標: x = 台の a（席から見て右）、y = 羅紗の面から上、z = −b（ディーラーの側が −z）

import * as THREE from 'three';
import type { CrFx } from '@jiro/core';
import { DIE, FACE_AXES, hashSeed, remapFor, seeded, type Body } from './chinchiro-physics';
import { CR_SEAT_A, CR_TUB, crThrowDir } from './craps-layout';

export { DIE };

/** 投げる前に手で拾い上げる時間（秒）。この間に止まっていた所から手を離す所へ動く */
export const CR_PICK = 0.3;
/** 計算の上限（秒。拾い上げは含まない） */
const MAX_T = 3.1;

export interface CrImpact {
  /** 何秒目（拾い上げを含む、投げたときから） */
  t: number;
  /** 強さ（0〜1） */
  s: number;
  /** 当たった物: 羅紗・端のピラミッドの壁・横の壁・ほかのサイコロ */
  on: 'felt' | 'wall' | 'side' | 'die';
}

export interface CrRollAnim {
  /** 1/60 秒ごとの、サイコロの位置と向き（手を離してから。向きは出目の面を当てはめたあと） */
  frames: { p: THREE.Vector3[]; q: THREE.Quaternion[] }[];
  impacts: CrImpact[];
  /** 止まるまでの秒数（拾い上げを含む） */
  duration: number;
  /** 端の壁に初めて当たった時刻（拾い上げを含む。BGM・カメラ） */
  wallAt: number;
}

export interface CrThrowSpec {
  /** 出目（サーバーが決めた 2 つ） */
  dice: readonly number[];
  /** 投げた席（いなければ −1） */
  seat: number;
  /** はじいた強さと向き（自動で投げたときは null） */
  fx: CrFx | null;
  seed: number;
}

const DT = 1 / 240;
const G = 9.8;
const HALF = DIE / 2;
const CORNERS = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => new THREE.Vector3(x * HALF, y * HALF, z * HALF))));
const INV_I = 6 / (DIE * DIE);
const UP = new THREE.Vector3(0, 1, 0);
/** ピラミッドの大きさ（m）と面の傾き */
const PYR = 0.03;
const PYR_TILT = 0.6;

const tmpR = new THREE.Vector3();
const tmpP = new THREE.Vector3();
const tmpV = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

interface Hit {
  n: THREE.Vector3;
  d: number;
  e: number;
  mu: number;
  on: CrImpact['on'];
}

/** ピラミッドの面の向き（壁の向き n に、当たった所の面の傾きを足す。u は壁に沿った位置） */
function pyramid(n: THREE.Vector3, u: number, uAxis: THREE.Vector3, y: number): void {
  const fu = u / PYR - Math.floor(u / PYR) - 0.5;
  const fv = y / PYR - Math.floor(y / PYR) - 0.5;
  if (Math.abs(fu) > Math.abs(fv)) n.addScaledVector(uAxis, Math.sign(fu) * PYR_TILT);
  else n.y += Math.sign(fv) * PYR_TILT;
  n.normalize();
}

const AX_X = new THREE.Vector3(1, 0, 0);
const AX_Z = new THREE.Vector3(0, 0, 1);

/** 角が羅紗か壁に当たっているか（当たっていれば内向きの法線・めり込み・跳ね返り・摩擦） */
function contact(p: THREE.Vector3, out: Hit): boolean {
  if (p.y < 0) {
    out.n.set(0, 1, 0);
    out.d = -p.y;
    out.e = 0.34;
    out.mu = 0.42;
    out.on = 'felt';
    return true;
  }
  const A = CR_TUB.a;
  const B = CR_TUB.b;
  const R = CR_TUB.r;
  const ax = Math.abs(p.x);
  const bz = Math.abs(p.z);
  const qx = ax - (A - R);
  const qz = bz - (B - R);
  if (qx > 0 && qz > 0) {
    // 角の丸い所（端の壁と同じゴムのピラミッド）
    const dist = Math.hypot(qx, qz);
    if (dist <= R) return false;
    out.n.set((-Math.sign(p.x) * qx) / dist, 0, (-Math.sign(p.z) * qz) / dist);
    out.d = dist - R;
    tmpA.set(-out.n.z, 0, out.n.x);
    pyramid(out.n, p.x * 0.7 + p.z * 0.7, tmpA, p.y);
    out.e = 0.5;
    out.mu = 0.5;
    out.on = 'wall';
    return true;
  }
  if (ax > A) {
    // 端の壁（ゴムのピラミッド。よく跳ね、当たった面で向きが散る）
    out.n.set(-Math.sign(p.x), 0, 0);
    out.d = ax - A;
    pyramid(out.n, p.z, AX_Z, p.y);
    out.e = 0.5;
    out.mu = 0.5;
    out.on = 'wall';
    return true;
  }
  if (bz > B) {
    // 横の壁（布を張った板）
    out.n.set(0, 0, -Math.sign(p.z));
    out.d = bz - B;
    void AX_X;
    out.e = 0.3;
    out.mu = 0.4;
    out.on = 'side';
    return true;
  }
  return false;
}

interface Sim {
  bodies: Body[];
  /** 端の壁に当たった */
  walled: boolean[];
  wallAt: number;
}

function step(sim: Sim, t: number, impacts: CrImpact[]): void {
  const c: Hit = { n: new THREE.Vector3(), d: 0, e: 0, mu: 0, on: 'felt' };
  const bodies = sim.bodies;
  bodies.forEach((b, bi) => {
    if (b.asleep) return;
    b.v.y -= G * DT;
    b.v.multiplyScalar(1 - 0.12 * DT);
    b.w.multiplyScalar(1 - 0.8 * DT);
    b.x.addScaledVector(b.v, DT);
    const wq = new THREE.Quaternion(b.w.x, b.w.y, b.w.z, 0).multiply(b.q);
    b.q.set(b.q.x + 0.5 * wq.x * DT, b.q.y + 0.5 * wq.y * DT, b.q.z + 0.5 * wq.z * DT, b.q.w + 0.5 * wq.w * DT).normalize();
    let hit = 0;
    let hitOn: CrImpact['on'] = 'felt';
    let touching = false;
    let onFelt = false;
    for (const corner of CORNERS) {
      tmpR.copy(corner).applyQuaternion(b.q);
      tmpP.copy(b.x).add(tmpR);
      if (!contact(tmpP, c)) continue;
      touching = true;
      if (c.on === 'felt') onFelt = true;
      if (c.on === 'wall' && !sim.walled[bi]) {
        sim.walled[bi] = true;
        if (sim.wallAt < 0) sim.wallAt = t;
      }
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
      if (c.d > 0.0004) b.x.addScaledVector(c.n, (c.d - 0.0004) * 0.5);
    }
    if (hit > 0.2) impacts.push({ t, s: Math.min(1, hit / 2.2), on: hitOn });
    // 羅紗の上の転がりの抵抗（布でよく止まる）。ゆっくりになったら早く止める（止まりかけで震え続けないように）
    if (onFelt) {
      b.v.multiplyScalar(0.998);
      b.w.multiplyScalar(0.9975);
    }
    if (touching && b.v.length() < 0.1) {
      const late = t > 1.6;
      b.v.multiplyScalar(late ? 0.93 : 0.985);
      b.w.multiplyScalar(late ? 0.84 : 0.97);
    }
  });
  // サイコロどうし（球として）
  const a = bodies[0]!;
  const b = bodies[1]!;
  tmpN.copy(b.x).sub(a.x);
  const dist = tmpN.length();
  const min = DIE * 1.06;
  if (dist < min && dist > 1e-6) {
    tmpN.divideScalar(dist);
    const rel = tmpV.copy(b.v).sub(a.v).dot(tmpN);
    if (rel < 0) {
      const j2 = (-(1 + 0.45) * rel) / 2;
      if (!a.asleep) a.v.addScaledVector(tmpN, -j2);
      if (!b.asleep) b.v.addScaledVector(tmpN, j2);
      if (-rel > 0.2) impacts.push({ t, s: Math.min(1, -rel / 1.6), on: 'die' });
      if (-rel > 0.08) {
        a.asleep = b.asleep = false;
        a.sleep = b.sleep = 0;
      }
    }
    const push = (min - dist) / (a.asleep || b.asleep ? 1 : 2);
    if (!a.asleep) a.x.addScaledVector(tmpN, -push);
    if (!b.asleep) b.x.addScaledVector(tmpN, push);
    if (rel > -0.08) {
      if (!a.asleep) a.v.multiplyScalar(0.9);
      if (!b.asleep) b.v.multiplyScalar(0.9);
    }
  }
  for (const body of bodies) {
    if (body.asleep) continue;
    if (body.v.length() < 0.03 && body.w.length() < 2.5) {
      body.sleep += DT;
      if (body.sleep > 0.12) {
        body.asleep = true;
        body.v.set(0, 0, 0);
        body.w.set(0, 0, 0);
      }
    } else body.sleep = 0;
  }
}

/** 手を離す所（席の前の、羅紗の少し上） */
export function crReleaseAt(seat: number): THREE.Vector3 {
  const a = CR_SEAT_A[seat] ?? 0;
  return new THREE.Vector3(a + crThrowDir(seat) * 0.12, 0.24, 0.4);
}

interface Cand {
  bodies: Body[];
  frames: CrRollAnim['frames'];
  impacts: CrImpact[];
  duration: number;
  wallAt: number;
  score: number;
}

function simulate(spec: CrThrowSpec, seed: number): Cand {
  const r = seeded(seed);
  const seat = spec.seat >= 0 && spec.seat < CR_SEAT_A.length ? spec.seat : 1;
  const dir = crThrowDir(seat);
  const rel = crReleaseAt(seat);
  // 奥の壁までの長さと、はじいた強さ・向き（自動で投げたときは種で決める）
  const D = CR_TUB.a - dir * rel.x;
  const p = spec.fx ? spec.fx.p : 0.35 + r() * 0.35;
  const aim = spec.fx ? spec.fx.a : (r() - 0.5) * 0.7;
  const vx = 2.6 + 0.42 * D + 1.1 * p + r() * 0.3;
  // 壁に当たる所（b）: 向き −1〜1 で手前〜奥。真ん中あたりを狙う
  const zt = -aim * 0.24 + (r() - 0.5) * 0.08;
  const bodies: Body[] = [0, 1].map((i) => {
    const x = rel.clone().add(new THREE.Vector3((i - 0.5) * 0.014 * dir, (r() - 0.5) * 0.01, (i - 0.5) * 0.026));
    const sx = vx * (0.94 + r() * 0.12);
    const v = new THREE.Vector3(dir * sx, 0.55 + r() * 0.5, ((zt - x.z) * sx) / D + (r() - 0.5) * 0.18);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6.28, r() * 6.28, r() * 6.28));
    const w = new THREE.Vector3((r() - 0.5) * 60, (r() - 0.5) * 40, (r() - 0.5) * 60);
    return { x, v, q, w, sleep: 0, asleep: false };
  });
  const sim: Sim = { bodies, walled: [false, false], wallAt: -1 };
  const frames: Cand['frames'] = [];
  const impacts: CrImpact[] = [];
  let t = 0;
  let n = 0;
  frames.push({ p: bodies.map((b) => b.x.clone()), q: bodies.map((b) => b.q.clone()) });
  while (t < MAX_T) {
    step(sim, t, impacts);
    t += DT;
    if (++n % 4 === 0) frames.push({ p: bodies.map((b) => b.x.clone()), q: bodies.map((b) => b.q.clone()) });
    if (bodies.every((b) => b.asleep)) break;
  }
  // 良し悪し（0 が理想）: 止まった・2 つとも奥の壁に当たった・平らに止まった・重ならない・羅紗の上・早く止まる
  let score = 0;
  if (!bodies.every((b) => b.asleep)) score += 10;
  if (!sim.walled.every(Boolean)) score += 20;
  for (const b of bodies) {
    if (b.x.y > HALF * 1.5) score += 6;
    const up = UP.clone().applyQuaternion(b.q.clone().invert());
    const flat = Math.max(...Object.values(FACE_AXES).map((ax) => ax.dot(up)));
    if (flat < 0.92) score += 4;
    if (Math.abs(b.x.x) > CR_TUB.a - HALF * 0.9 || Math.abs(b.x.z) > CR_TUB.b - HALF * 0.9) score += 2;
    // 投げた端から離れすぎない（見ている人のカメラに入る）
    if (dir * b.x.x < CR_TUB.a - 1.1) score += 2;
  }
  if (bodies[0]!.x.distanceTo(bodies[1]!.x) < DIE * 1.05) score += 3;
  if (t > 2.7) score += 1;
  return { bodies, frames, impacts, duration: t, wallAt: sim.wallAt, score };
}

/** 試験用: 最後の crRollDice で計算した数 */
export let crLastTries = 0;

/** 1 回投げた動きを作る（種を変えて何通りか計算し、決まりに合うものを使う）。止まった向きに出目の面を当てはめる */
export function crRollDice(spec: CrThrowSpec): CrRollAnim {
  let best: Cand | null = null;
  crLastTries = 0;
  for (let k = 0; k < 16; k++) {
    const c = simulate(spec, (spec.seed + k * 0x9e3779b1) >>> 0);
    crLastTries = k + 1;
    if (!best || c.score < best.score) best = c;
    if (c.score === 0) break;
  }
  const b = best!;
  const remap = b.bodies.map((body, i) => remapFor(body.q, spec.dice[i]!));
  const frames = b.frames.map((f) => ({ p: f.p, q: f.q.map((q, i) => q.clone().multiply(remap[i]!)) }));
  const impacts = b.impacts.map((i) => ({ ...i, t: i.t + CR_PICK }));
  return { frames, impacts, duration: b.duration + CR_PICK, wallAt: b.wallAt >= 0 ? b.wallAt + CR_PICK : -1 };
}

/** 台と投げた番号、はじいた強さ・向きから作る種（同じ台を見ている全員に同じ動き） */
export function crSeed(id: string, round: number, fx: CrFx | null): number {
  return hashSeed(`cr:${id}:${round}:${fx ? `${fx.p.toFixed(3)},${fx.a.toFixed(3)}` : 'auto'}`);
}

/** 止まっているサイコロの置き場（シューターの前。シューターがいなければスティックマンの前） */
export function crRestAt(seat: number): THREE.Vector3[] {
  if (seat < 0 || seat >= CR_SEAT_A.length) return [new THREE.Vector3(-0.017, HALF, -0.34), new THREE.Vector3(0.017, HALF, -0.34)];
  const a = CR_SEAT_A[seat]!;
  return [new THREE.Vector3(a - 0.017, HALF, 0.36), new THREE.Vector3(a + 0.017, HALF, 0.36)];
}

const REST_YAW = [0.3, -0.45];

/** 止まっているサイコロの向き（上の面が face） */
export function crRestQuat(i: number, face: number): THREE.Quaternion {
  const base = new THREE.Quaternion().setFromAxisAngle(UP, REST_YAW[i] ?? 0);
  return base.clone().multiply(remapFor(base, face));
}
