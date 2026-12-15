// シックボーの電動シェーカー（統合カジノ G7 2026-12-15）: 止まったときの上の面はサーバーの出目と同じ。ドームの中の床で、重ならず平らに止まる。
// 振る前は前の出目が上（切り替えは宙で回っている間）。同じ種なら同じ動き。止まるのはサーバーの 5 秒の中
import { describe, expect, it } from 'vitest';
import { topFace } from '../src/underground/chinchiro-physics';
import { DIE, SB_DOME_R, SB_SHAKE, sbLastTries, sbRollDice, sbSeed } from '../src/underground/sicbo-physics';
import { SB } from '@jiro/core';

describe('シックボーのサイコロ', () => {
  it('どの出目でも、止まった上の面は出目と同じで、ドームの中の床に重ならずに止まる。振る前は前の出目が上', () => {
    let tries = 0;
    const N = 60;
    let maxDur = 0;
    for (let s = 1; s <= N; s++) {
      const dice: [number, number, number] = [1 + (s % 6), 1 + ((s * 7) % 6), 1 + ((s * 13) % 6)];
      const prev = [1 + ((s * 5) % 6), 1 + ((s * 11) % 6), 1 + (s % 3)];
      const r = sbRollDice({ dice, prev, seed: sbSeed('gsb1', s) });
      tries += sbLastTries;
      const first = r.frames[0]!;
      expect(first.q.map((q) => topFace(q)), `seed ${s} first`).toEqual(prev);
      const last = r.frames[r.frames.length - 1]!;
      expect(last.q.map((q) => topFace(q)), `seed ${s}`).toEqual(dice);
      for (const p of last.p) {
        expect(p.y).toBeLessThan(DIE * 0.75);
        expect(Math.hypot(p.x, p.z)).toBeLessThan(SB_DOME_R);
      }
      for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(last.p[i]!.distanceTo(last.p[j]!)).toBeGreaterThanOrEqual(DIE * 0.98);
      // どのフレームでもドームの外へ出ない
      for (const f of r.frames) for (const p of f.p) expect(p.length()).toBeLessThan(SB_DOME_R + 0.004);
      // 震えている間は跳ねている（ガラスに当たる音がある）
      expect(r.impacts.some((i) => i.on === 'glass' && i.t > SB_SHAKE.start && i.t < SB_SHAKE.end)).toBe(true);
      maxDur = Math.max(maxDur, r.duration);
    }
    // 締め切りから 5 秒（サーバーの rollMs）のうち、出目を読んで見せる時間を残して止まる
    expect(maxDur).toBeLessThanOrEqual(SB.rollMs / 1000 - 0.8);
    expect(tries / N).toBeLessThan(4);
  });

  it('同じ種なら同じ動き（同じ台を見ている全員に同じ跳ね方が見える）', () => {
    const spec = { dice: [4, 4, 1] as [number, number, number], prev: [2, 5, 6], seed: sbSeed('gsb1', 77) };
    const a = sbRollDice(spec);
    const b = sbRollDice(spec);
    expect(a.frames.length).toBe(b.frames.length);
    const la = a.frames[a.frames.length - 1]!;
    const lb = b.frames[b.frames.length - 1]!;
    la.p.forEach((p, i) => expect(p.distanceTo(lb.p[i]!)).toBe(0));
  });
});

describe('シックボーの電動シェーカー（3D）', () => {
  it('部屋の台（音の受け手がない）でも止まるまで進み、止まった上の面は出目と同じ（以前、受け手がないと当たりの順番が進まず画面が固まった）', async () => {
    // テストは画面が無いので、絵を描くキャンバスだけ用意する（描かない）
    (globalThis as { document?: unknown }).document ??= {
      createElement: () => ({ width: 0, height: 0, getContext: () => null }),
    };
    const { SicboShaker } = await import('../src/underground/sicbo-shaker');
    const sh = new SicboShaker({ detail: 'low' });
    const phases: string[] = [];
    sh.onPhase = (p) => phases.push(p);
    sh.start({ dice: [2, 5, 5], prev: null, seed: sbSeed('gsb1', 1) }, 0);
    expect(sh.busy()).toBe(true);
    for (let t = 0; t < 5 && !sh.settled(); t += 1 / 60) sh.update(1 / 60);
    expect(sh.settled()).toBe(true);
    expect(phases).toEqual(['shake', 'stop', 'settled']);
    expect(sh.dice.map((d) => topFace(d.quaternion))).toEqual([2, 5, 5]);
    // 途中から開いた（締め切りから 1.5 秒）: 残りから進み、震え始めの合図は出さない
    const sh2 = new SicboShaker({ detail: 'low' });
    const p2: string[] = [];
    sh2.onPhase = (p) => p2.push(p);
    sh2.start({ dice: [6, 6, 6], prev: [2, 5, 5], seed: sbSeed('gsb1', 2) }, 1.5);
    for (let t = 0; t < 5 && !sh2.settled(); t += 1 / 60) sh2.update(1 / 60);
    expect(p2).toEqual(['stop', 'settled']);
    expect(sh2.dice.map((d) => topFace(d.quaternion))).toEqual([6, 6, 6]);
  });
});
