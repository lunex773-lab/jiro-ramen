// クラップスのサイコロ（統合カジノ G8 2026-12-15）: 止まったときの上の面はサーバーの出目と同じ。2 つとも奥の壁に当たり、
// 台の桶の中で平らに重ならず止まる。同じ種なら同じ動き。止まるのはサーバーの rollMs の中。
// 席の位置は地図（UG_MAP の gcr1）と同じで、左の 2 席は右の端へ、右の 2 席は左の端へ投げる
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CR, UG_MAP } from '@jiro/core';
import { topFace } from '../src/underground/chinchiro-physics';
import { CR_PICK, DIE, crLastTries, crReleaseAt, crRestAt, crRollDice, crSeed } from '../src/underground/craps-physics';
import { CR_SEAT_A, CR_TUB, crFlick, crThrowDir } from '../src/underground/craps-layout';

describe('クラップスのサイコロ', () => {
  it('どの席・どのはじき方でも、止まった上の面は出目と同じで、2 つとも奥の壁に当たり、桶の中に平らに重ならず止まる', () => {
    for (const seat of [0, 1, 2, 3]) {
      const dir = crThrowDir(seat);
      let tries = 0;
      let maxDur = 0;
      const N = 30;
      for (let s = 1; s <= N; s++) {
        const dice = [1 + (s % 6), 1 + ((s * 7) % 6)];
        const fx = s % 3 === 0 ? null : { p: (s % 5) / 4, a: ((s % 7) - 3) / 3 };
        const r = crRollDice({ dice, seat, fx, seed: crSeed('gcr1', s, fx) });
        tries += crLastTries;
        const last = r.frames[r.frames.length - 1]!;
        expect(last.q.map((q) => topFace(q)), `seat ${seat} seed ${s}`).toEqual(dice);
        for (const p of last.p) {
          expect(p.y).toBeLessThan(DIE * 0.75);
          expect(Math.abs(p.x)).toBeLessThan(CR_TUB.a);
          expect(Math.abs(p.z)).toBeLessThan(CR_TUB.b);
          // 投げた側と反対の端のほうに止まる（真ん中より向こう）
          expect(dir * p.x).toBeGreaterThan(0);
        }
        expect(last.p[0]!.distanceTo(last.p[1]!)).toBeGreaterThanOrEqual(DIE * 0.98);
        // どのフレームでも台の外へ出ない（壁の高さより上へ飛ばない）
        for (const f of r.frames)
          for (const p of f.p) {
            expect(Math.abs(p.x)).toBeLessThan(CR_TUB.a + 0.004);
            expect(Math.abs(p.z)).toBeLessThan(CR_TUB.b + 0.004);
            expect(p.y).toBeLessThan(CR_TUB.h + 0.5);
          }
        // 奥の壁に当たった（当たった音がある）。手を離してから当たる
        expect(r.wallAt).toBeGreaterThan(CR_PICK);
        expect(r.impacts.some((i) => i.on === 'wall')).toBe(true);
        // 最初の 1 枚目は手を離す所
        expect(r.frames[0]!.p[0]!.distanceTo(crReleaseAt(seat))).toBeLessThan(0.04);
        maxDur = Math.max(maxDur, r.duration);
      }
      // 投げてから rollMs のうち、出目を読んで見せる時間を残して止まる
      expect(maxDur).toBeLessThanOrEqual(CR.rollMs / 1000 - 1);
      expect(tries / N).toBeLessThan(4);
    }
  });

  it('同じ種なら同じ動き（同じ台を見ている全員に同じ転がり方が見える）。はじき方が違えば違う動き', () => {
    const spec = { dice: [6, 1], seat: 2, fx: { p: 0.6, a: -0.2 }, seed: crSeed('gcr1', 9, { p: 0.6, a: -0.2 }) };
    const a = crRollDice(spec);
    const b = crRollDice(spec);
    expect(a.frames.length).toBe(b.frames.length);
    const la = a.frames[a.frames.length - 1]!;
    const lb = b.frames[b.frames.length - 1]!;
    la.p.forEach((p, i) => expect(p.distanceTo(lb.p[i]!)).toBe(0));
    expect(crSeed('gcr1', 9, { p: 0.6, a: -0.2 })).not.toBe(crSeed('gcr1', 9, { p: 0.61, a: -0.2 }));
    expect(crSeed('gcr1', 9, null)).not.toBe(crSeed('gcr1', 10, null));
  });

  it('席の位置は地図の席と同じ（部屋の台は地図の向きに置く）。止まっている所はシューターの前', () => {
    const t = UG_MAP.tables.find((x) => x.id === 'gcr1')!;
    expect(t.game).toBe('craps');
    // craps-corner.ts と同じ置き方: 羅紗の面の高さ、yaw + π
    const g = new THREE.Group();
    g.position.set(t.pos.x, 0, t.pos.z);
    g.rotation.y = t.yaw + Math.PI;
    g.updateMatrixWorld();
    CR_SEAT_A.forEach((a, i) => {
      // 席は台の手前（+z）の外。地図の b = −1.05
      const w = new THREE.Vector3(a, 0, 1.05).applyMatrix4(g.matrixWorld);
      expect(w.x).toBeCloseTo(t.seats[i]!.x, 5);
      expect(w.z).toBeCloseTo(t.seats[i]!.z, 5);
      const rest = crRestAt(i);
      expect(rest[0]!.x).toBeLessThan(a);
      expect(rest[1]!.x).toBeGreaterThan(a);
      expect(rest[0]!.z).toBeGreaterThan(0);
    });
    // ディーラー（スティックマン）は奥の真ん中
    const d = new THREE.Vector3(0, 0, -1.1).applyMatrix4(g.matrixWorld);
    expect(d.x).toBeCloseTo(t.dealer!.x, 5);
    expect(d.z).toBeCloseTo(t.dealer!.z, 5);
    expect(crThrowDir(0)).toBe(1);
    expect(crThrowDir(1)).toBe(1);
    expect(crThrowDir(2)).toBe(-1);
    expect(crThrowDir(3)).toBe(-1);
  });
});

describe('はじいて投げる', () => {
  const line = (dx: number, dy: number, n: number, ms: number) => Array.from({ length: n + 1 }, (_, i) => ({ x: 100 + (dx * i) / n, y: 300 + (dy * i) / n, t: 1000 + (ms * i) / n }));
  it('右へ投げる席で右上へ速くはじくと、奥の壁の真ん中へ強く。上へ立てると奥、横へ寝かせると手前', () => {
    const r = crFlick(line(180, -180, 6, 60), 1);
    if (typeof r === 'string') throw new Error(r);
    expect(r.p).toBe(1);
    expect(r.a).toBe(0);
    const up = crFlick(line(40, -200, 6, 120), 1);
    const side = crFlick(line(200, -30, 6, 120), 1);
    if (typeof up === 'string' || typeof side === 'string') throw new Error('投げない');
    expect(up.a).toBeGreaterThan(0.5);
    expect(side.a).toBeLessThan(-0.5);
    // 左へ投げる席は左右が逆
    const left = crFlick(line(-180, -180, 6, 60), -1);
    expect(left).toEqual({ p: 1, a: 0 });
  });
  it('ゆっくり動かしても投げる（弱く）。押しただけ・反対向きは投げない。描くのが遅くて点が少なくても速さを測れる', () => {
    const slow = crFlick(line(120, -120, 12, 900), 1);
    if (typeof slow === 'string') throw new Error(slow);
    expect(slow.p).toBe(0);
    expect(crFlick(line(10, -12, 3, 50), 1)).toBe('tap');
    expect(crFlick(line(-150, 40, 6, 60), 1)).toBe('back');
    expect(crFlick(line(150, 60, 6, 60), -1)).toBe('back');
    // 0.1 秒おきにしか点が届かない（重い端末）: 最後の 3 点で測る
    const coarse = crFlick(line(150, -150, 6, 600), 1);
    if (typeof coarse === 'string') throw new Error(coarse);
    expect(coarse.a).toBe(0);
    // 離す前に指を止めた（最後の点が同じ所）: 全体の向き
    const pts = [...line(150, -150, 6, 120), { x: 250, y: 150, t: 1400 }, { x: 250, y: 150, t: 1500 }];
    const stop = crFlick(pts, 1);
    if (typeof stop === 'string') throw new Error(stop);
    expect(stop.a).toBe(0);
  });
});

describe('クラップスのサイコロ（3D）', () => {
  it('部屋の台（音の受け手がない）でも止まるまで進み、止まった上の面は出目と同じ。途中から開くと残りから', async () => {
    (globalThis as { document?: unknown }).document ??= {
      createElement: () => ({ width: 0, height: 0, getContext: () => null }),
    };
    const { CrapsDice } = await import('../src/underground/craps-dice');
    const d = new CrapsDice('low');
    const phases: string[] = [];
    d.onPhase = (p) => phases.push(p);
    d.start({ dice: [3, 4], seat: 0, fx: { p: 0.5, a: 0 }, seed: crSeed('gcr1', 1, { p: 0.5, a: 0 }) }, 0);
    expect(d.busy()).toBe(true);
    for (let t = 0; t < 5 && !d.settled(); t += 1 / 60) d.update(1 / 60);
    expect(d.settled()).toBe(true);
    expect(d.busy()).toBe(false);
    expect(phases).toEqual(['release', 'wall', 'settled']);
    expect(d.dice.map((m) => topFace(m.quaternion))).toEqual([3, 4]);
    // 途中から開いた（投げて 1.5 秒）: 手を離した合図・壁の合図は出さない
    const d2 = new CrapsDice('low');
    const p2: string[] = [];
    d2.onPhase = (p) => p2.push(p);
    const spec = { dice: [6, 6], seat: 3, fx: null, seed: crSeed('gcr1', 2, null) };
    const r = crRollDice(spec);
    d2.start(spec, r.wallAt + 0.05);
    for (let t = 0; t < 5 && !d2.settled(); t += 1 / 60) d2.update(1 / 60);
    expect(p2).toEqual(['settled']);
    expect(d2.dice.map((m) => topFace(m.quaternion))).toEqual([6, 6]);
    // 次の番: シューターの前へ戻す（上の目はそのまま）
    d2.rest(1, [6, 6], false);
    expect(d2.settled()).toBe(true);
    expect(d2.dice.map((m) => topFace(m.quaternion))).toEqual([6, 6]);
    expect(d2.dice[0]!.position.distanceTo(crRestAt(1)[0]!)).toBeLessThan(1e-6);
    d.dispose();
    d2.dispose();
  });
});
