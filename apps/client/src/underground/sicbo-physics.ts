// シックボーの電動シェーカーの中のサイコロの動き（統合カジノ G7 2026-12-15。オーナーの回答「電動シェーカー」）。
// ガラスのドーム（半球）の中の平らな床で、締め切ると床が震えてサイコロを跳ね上げ、ドームに当たって転がり、震えが止まると床に落ちて止まる。
// 出目はサーバーが決める（演出の側で結果を決めない）。チンチロ（chinchiro-physics.ts）と同じく、立方体の剛体の動きを前もって計算し、
// 止まったときに上を向いた面へサーバーの出目の面を当てはめる。当てはめは、サイコロが宙で回っている間に切り替える（見ても分からない）。
// 動きの種は台と勝負の番号から作るので、同じ台を見ている全員に同じ跳ね方が見える。
// 振る前のサイコロは、前の出目を上にして床の決まった所（三角）に並ぶ（前の出目は履歴にあるので、だれが見ても同じ形）

import * as THREE from 'three';
import { DIE, FACE_AXES, hashSeed, remapFor, seeded, type Body } from './chinchiro-physics';

export { DIE };

/** ドーム（ガラスの半球）の内側の半径と、床の高さ（0） */
export const SB_DOME_R = 0.085;
/** 時間（秒。締め切ったときから）: 震え始め・震えの終わり・計算の上限 */
export const SB_SHAKE = { start: 0.3, end: 2.5, maxT: 4.4 } as const;

export interface SbImpact {
  /** 何秒目 */
  t: number;
  /** 強さ（0〜1） */
  s: number;
  /** 当たった物 */
  on: 'glass' | 'floor' | 'die';
}

export interface SbRoll {
  /** 1/60 秒ごとの、サイコロの位置と向き（向きは出目の面を当てはめたあと） */
  frames: { p: THREE.Vector3[]; q: THREE.Quaternion[] }[];
  impacts: SbImpact[];
  /** 止まるまでの秒数（締め切ったときから） */
  duration: number;
}

const DT = 1 / 240;
const G = 9.8;
const HALF = DIE / 2;
const R = SB_DOME_R;
const CORNERS = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => new THREE.Vector3(x * HALF, y * HALF, z * HALF))));
const INV_I = 6 / (DIE * DIE);
const UP = new THREE.Vector3(0, 1, 0);

/** 振る前に並ぶ所（床の上の三角。手前の 2 つと奥の 1 つ） */
export const SB_REST: readonly THREE.Vector3[] = [new THREE.Vector3(-0.024, HALF, 0.016), new THREE.Vector3(0.024, HALF, 0.016), new THREE.Vector3(0, HALF, -0.024)];
/** 並んだサイコロの向き（上の面のまわりの回し方） */
const REST_YAW = [0.35, -0.5, 0.15];

/** 前の出目を上にして並んだ向き */
export function restQuat(i: number, face: number): THREE.Quaternion {
  const base = new THREE.Quaternion().setFromAxisAngle(UP, REST_YAW[i] ?? 0);
  return base.clone().multiply(remapFor(base, face));
}

const tmpR = new THREE.Vector3();
const tmpP = new THREE.Vector3();
const tmpV = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

/** 角が床かドームに当たっているか（当たっていれば内向きの法線・めり込み・跳ね返り・摩擦） */
function contact(p: THREE.Vector3, out: { n: THREE.Vector3; d: number; e: number; mu: number; on: SbImpact['on'] }): boolean {
  if (p.y < 0) {
    // 床（羅紗を張った台座）
    out.n.set(0, 1, 0);
    out.d = -p.y;
    out.e = 0.3;
    out.mu = 0.55;
    out.on = 'floor';
    return true;
  }
  const r = p.length();
  if (r > R) {
    // ガラスのドーム（よく跳ね、よく滑る）
    out.n.set(-p.x / r, -p.y / r, -p.z / r);
    out.d = r - R;
    out.e = 0.62;
    out.mu = 0.1;
    out.on = 'glass';
    return true;
  }
  return false;
}

function step(bodies: Body[], t: number, impacts: SbImpact[], r: () => number): void {
  const c = { n: new THREE.Vector3(), d: 0, e: 0, mu: 0, on: 'floor' as SbImpact['on'] };
  const shaking = t >= SB_SHAKE.start && t < SB_SHAKE.end;
  for (const b of bodies) {
    if (b.asleep) {
      if (!shaking) continue;
      b.asleep = false;
      b.sleep = 0;
    }
    b.v.y -= G * DT;
    b.v.multiplyScalar(1 - 0.2 * DT);
    b.w.multiplyScalar(1 - 1.0 * DT);
    b.x.addScaledVector(b.v, DT);
    const wq = new THREE.Quaternion(b.w.x, b.w.y, b.w.z, 0).multiply(b.q);
    b.q.set(b.q.x + 0.5 * wq.x * DT, b.q.y + 0.5 * wq.y * DT, b.q.z + 0.5 * wq.z * DT, b.q.w + 0.5 * wq.w * DT).normalize();
    let hit = 0;
    let hitOn: SbImpact['on'] = 'floor';
    let touching = false;
    let onFloor = false;
    for (const corner of CORNERS) {
      tmpR.copy(corner).applyQuaternion(b.q);
      tmpP.copy(b.x).add(tmpR);
      if (!contact(tmpP, c)) continue;
      touching = true;
      if (c.on === 'floor') onFloor = true;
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
    if (hit > 0.15) impacts.push({ t, s: Math.min(1, hit / 1.4), on: hitOn });
    // 震えている床: 床に触れたサイコロを跳ね上げる（強さ・向き・回りはでたらめ。種で決まる）
    if (shaking && onFloor && b.v.y < 0.25) {
      const ramp = Math.min(1, (t - SB_SHAKE.start) / 0.35);
      b.v.y = (0.55 + r() * 0.75) * (0.45 + 0.55 * ramp);
      b.v.x += (r() - 0.5) * 0.6 * ramp;
      b.v.z += (r() - 0.5) * 0.6 * ramp;
      b.w.x += (r() - 0.5) * 90 * ramp;
      b.w.y += (r() - 0.5) * 50 * ramp;
      b.w.z += (r() - 0.5) * 90 * ramp;
    }
    if (!shaking) {
      if (onFloor) {
        b.v.multiplyScalar(0.985);
        b.w.multiplyScalar(0.985);
      }
      if (touching && b.v.length() < 0.08) {
        const late = t > SB_SHAKE.end + 0.6;
        b.v.multiplyScalar(late ? 0.92 : 0.98);
        b.w.multiplyScalar(late ? 0.82 : 0.96);
      }
    }
  }
  // サイコロどうし（球として）
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i]!;
      const b = bodies[j]!;
      tmpN.copy(b.x).sub(a.x);
      const dist = tmpN.length();
      const min = DIE * 1.08;
      if (dist >= min || dist < 1e-6) continue;
      tmpN.divideScalar(dist);
      const rel = tmpV.copy(b.v).sub(a.v).dot(tmpN);
      if (rel < 0) {
        const j2 = (-(1 + 0.45) * rel) / 2;
        if (!a.asleep) a.v.addScaledVector(tmpN, -j2);
        if (!b.asleep) b.v.addScaledVector(tmpN, j2);
        if (-rel > 0.2) impacts.push({ t, s: Math.min(1, -rel / 1.4), on: 'die' });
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
  }
  if (shaking) return;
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

export interface SbSpec {
  /** 出目（サーバーが決めた 3 つ） */
  dice: readonly [number, number, number] | readonly number[];
  /** 振る前に上を向いている目（前の出目。なければ 1・2・3） */
  prev: readonly number[] | null;
  seed: number;
}

interface Cand {
  bodies: Body[];
  frames: { p: THREE.Vector3[]; q: THREE.Quaternion[] }[];
  impacts: SbImpact[];
  duration: number;
  score: number;
  /** サイコロが宙で回っているフレーム（ここで面の当てはめを切り替える） */
  swap: number[];
}

function simulate(spec: SbSpec, seed: number): Cand {
  const r = seeded(seed);
  const prev = spec.prev && spec.prev.length === 3 ? spec.prev : [1, 2, 3];
  const bodies: Body[] = [0, 1, 2].map((i) => ({ x: SB_REST[i]!.clone(), v: new THREE.Vector3(), q: restQuat(i, prev[i]!), w: new THREE.Vector3(), sleep: 0, asleep: true }));
  const frames: Cand['frames'] = [];
  const impacts: SbImpact[] = [];
  const swap = [-1, -1, -1];
  let t = 0;
  let n = 0;
  frames.push({ p: bodies.map((b) => b.x.clone()), q: bodies.map((b) => b.q.clone()) });
  while (t < SB_SHAKE.maxT) {
    step(bodies, t, impacts, r);
    t += DT;
    if (++n % 4 === 0) {
      frames.push({ p: bodies.map((b) => b.x.clone()), q: bodies.map((b) => b.q.clone()) });
      const f = frames.length - 1;
      // 床から十分に浮いて速く回っている所（最初の 1 回）
      bodies.forEach((b, i) => {
        if (swap[i] === -1 && t > SB_SHAKE.start + 0.1 && b.x.y > DIE * 1.6 && b.w.length() > 25) swap[i] = f;
      });
    }
    if (t > SB_SHAKE.end && bodies.every((b) => b.asleep)) break;
  }
  // 良し悪し（0 が理想）: 止まった・宙で回った（切り替えられる）・重ならない・平らに止まる・早く止まる
  let score = 0;
  if (!bodies.every((b) => b.asleep)) score += 10;
  if (swap.some((s) => s < 0)) score += 20;
  bodies.forEach((b) => {
    if (b.x.y > HALF * 1.5) score += 6;
    if (b.x.length() > R + 0.002) score += 20;
    const up = UP.clone().applyQuaternion(b.q.clone().invert());
    const flat = Math.max(...Object.values(FACE_AXES).map((a) => a.dot(up)));
    if (flat < 0.9) score += 3;
  });
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (bodies[i]!.x.distanceTo(bodies[j]!.x) < DIE) score += 3;
  if (t > SB_SHAKE.end + 1.5) score += 1;
  return { bodies, frames, impacts, duration: t, score, swap };
}

/** 試験用: 最後の sbRollDice で計算した数 */
export let sbLastTries = 0;

/** 1 回振った動きを作る（種を変えて何通りか計算し、よく止まるものを使う）。止まった向きに出目の面を当てはめる */
export function sbRollDice(spec: SbSpec): SbRoll {
  let best: Cand | null = null;
  sbLastTries = 0;
  for (let k = 0; k < 16; k++) {
    const c = simulate(spec, (spec.seed + k * 0x9e3779b1) >>> 0);
    sbLastTries = k + 1;
    if (!best || c.score < best.score) best = c;
    if (c.score === 0) break;
  }
  const b = best!;
  const remap = b.bodies.map((body, i) => remapFor(body.q, spec.dice[i]!));
  const frames = b.frames.map((f, fi) => ({ p: f.p, q: f.q.map((q, i) => (b.swap[i]! >= 0 && fi >= b.swap[i]! ? q.clone().multiply(remap[i]!) : q)) }));
  return { frames, impacts: b.impacts, duration: b.duration };
}

/** 台と勝負の番号から作る種（同じ台を見ている全員に同じ動き） */
export function sbSeed(id: string, round: number): number {
  return hashSeed(`sb:${id}:${round}`);
}
