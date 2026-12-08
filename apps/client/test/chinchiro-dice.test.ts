// チンチロのサイコロの動き（オーナーの指示 2026-12-08: 3D で丼に投げ込む。ションベンは丼の外へ）:
// 止まったときの上の面はサーバーの出目と同じ。ションベンのサイコロだけが丼の外（画面に入る卓の上）で止まる。同じ種なら同じ動き
import { describe, expect, it } from 'vitest';
import { lastTries, rollDice, topFace, inBowl, OUT_ZONE } from '../src/underground/chinchiro-physics';

describe('チンチロのサイコロ', () => {
  it('どの出目・投げる側でも、止まった上の面は出目と同じで、丼の中（ションベンは外）で止まる', () => {
    let tries = 0;
    const N = 90;
    for (let s = 1; s <= N; s++) {
      const out = s % 4 === 0 ? s % 3 : -1;
      const dice: [number, number, number] = [1 + (s % 6), 1 + ((s * 7) % 6), 1 + ((s * 13) % 6)];
      const r = rollDice({ dice, out, from: s % 2 ? 'near' : 'far', lane: ((s % 5) - 2) / 2, seed: s * 7919 });
      tries += lastTries;
      const last = r.frames[r.frames.length - 1]!;
      expect(last.q.map((q) => topFace(q)), `seed ${s}`).toEqual(dice);
      last.p.forEach((p, i) => {
        expect(inBowl(p), `seed ${s} die ${i}`).toBe(i !== out);
        if (i === out) {
          expect(Math.abs(p.x)).toBeLessThanOrEqual(OUT_ZONE.x);
          expect(Math.abs(p.z)).toBeLessThanOrEqual(OUT_ZONE.z);
        }
      });
      // サイコロが止まって役を見せるまでの時間に収まる（サーバーは 2.6 秒で次へ進む）
      expect(r.duration).toBeLessThanOrEqual(2.4);
      expect(r.frames.length).toBeGreaterThan(20);
      expect(r.impacts.length).toBeGreaterThan(0);
    }
    // 計算のやり直しは少ない（端末で重くならない）
    expect(tries / N).toBeLessThan(5);
  });

  it('同じ種なら同じ動き（同じ卓の全員に同じ転がり方が見える）', () => {
    const spec = { dice: [6, 6, 2] as [number, number, number], out: -1, from: 'far' as const, lane: 0, seed: 4242 };
    const a = rollDice(spec);
    const b = rollDice(spec);
    expect(a.frames.length).toBe(b.frames.length);
    const la = a.frames[a.frames.length - 1]!;
    const lb = b.frames[b.frames.length - 1]!;
    la.p.forEach((p, i) => expect(p.distanceTo(lb.p[i]!)).toBe(0));
  });
});
