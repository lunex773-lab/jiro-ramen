// 払う額だけを決めるバー（探偵・緑色の魔人）の目盛り
import { describe, expect, it } from 'vitest';
import { payStops } from '../src/underground/pay-bar';

const OKU = 100_000_000;

describe('払う額のバー', () => {
  it('左端は最低額、右端は所持金と上限の小さい方まで。上 2 桁ずつ、重ならずに増える', () => {
    const s = payStops(OKU, 1_000 * OKU);
    expect(s[0]).toBe(OKU);
    expect(s.at(-1)).toBe(1_000 * OKU);
    expect(s).toHaveLength(271);
    for (let i = 1; i < s.length; i++) {
      expect(s[i]!).toBeGreaterThan(s[i - 1]!);
      expect(s[i]! / s[i - 1]!).toBeLessThanOrEqual(1.1 + 1e-9);
      expect(Number.isInteger(s[i]!)).toBe(true);
      // 上 2 桁より下は 0
      expect(Number(String(s[i]!).slice(0, 2)) * 10 ** (String(s[i]!).length - 2)).toBe(s[i]!);
    }
  });
  it('所持金より高い額は選べない。最低額に足りなければ空', () => {
    expect(payStops(10 * OKU, 2_374_000_000).at(-1)).toBe(23 * OKU);
    expect(payStops(10 * OKU, 10 * OKU)).toEqual([10 * OKU]);
    expect(payStops(10 * OKU, 10 * OKU - 1)).toEqual([]);
    expect(payStops(0, OKU)).toEqual([]);
  });
  it('最低額が切りのよい数でなくても、最低額から始まる', () => {
    const s = payStops(125_000_000, 200_000_000);
    expect(s.slice(0, 3)).toEqual([125_000_000, 130_000_000, 140_000_000]);
  });
});
