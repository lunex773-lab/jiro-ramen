// 地下カジノの保存と再試行（2026-12-02: Cloudflare の無料枠の上限に達した）。
// - 勝負の途中の様子（打った牌・番）が変わっただけでは保存しない。お金・席・勝負の区切りが変わったときだけ保存する
// - お金を動かせない（市場につながらない）ときは、0.25 秒ごとに試し続けず、間を空けて試す
import type { MjTable } from '@jiro/core';
import { describe, expect, it } from 'vitest';
import { UgCasino } from '../src/ug-casino';

/* eslint-disable @typescript-eslint/no-explicit-any */
function fakeStorage() {
  const data = new Map<string, unknown>();
  const s = {
    puts: 0,
    async get(k: string) {
      return data.get(k);
    },
    async put(k: string, v: unknown) {
      s.puts += 1;
      data.set(k, JSON.parse(JSON.stringify(v)));
    },
  };
  return s;
}

describe('地下カジノの保存', () => {
  it('麻雀: 打っている間は保存しない。精算でつながらないときは間を空けて試し、つながれば払い終える', async () => {
    const storage = fakeStorage();
    let down = false;
    let calls = 0;
    const paid: Record<string, number> = {};
    const casino = new UgCasino(storage as unknown as DurableObjectStorage, {
      money: async (pid, delta) => {
        calls += 1;
        if (down) throw new Error('市場につながらない');
        paid[pid] = (paid[pid] ?? 0) + delta;
        return { ok: true, money: 1_000_000_000 };
      },
      onTable() {},
      onMoney() {},
      onUnseat() {},
    });
    let now = 1_000_000;
    await casino.load(now);
    for (let i = 0; i < 4; i++) {
      const r = await casino.op(`p${i}`, `P${i}`, `c${i}`, `r${i}`, 'mj1', { k: 'sit' }, () => now, true);
      expect(r.ok, r.reason).toBe(true);
    }
    // 4 人とも自動（切れた扱い）で打つ
    for (let i = 0; i < 4; i++) casino.away(`p${i}`, true, now);
    await casino.tick(now);
    const t = (casino as any).recs.get('mj1').t as MjTable;
    expect(t.phase).not.toBe('waiting');
    const before = storage.puts;
    // 50 秒（200 回の tick）打つ: 牌は何十枚も切られるが、保存は増えない（局が変わっても、お金・席は変わらない）
    const rivers = () => t.seats.reduce((a, s) => a + (s?.river.length ?? 0), 0);
    for (let i = 0; i < 200; i++) {
      now += 250;
      await casino.tick(now);
    }
    expect(rivers() + t.hand).toBeGreaterThan(20);
    expect(storage.puts - before).toBeLessThanOrEqual(1);

    // 終局にする。市場につながらない: 30 秒の間（120 回の tick）に試すのは数回だけ
    t.seats.forEach((s, i) => (s!.points = [52_000, 25_000, 15_000, 8_000][i]!));
    t.riichiSticks = 0;
    t.phase = 'result';
    t.nextHand = null;
    t.deadline = 0;
    down = true;
    calls = 0;
    for (let i = 0; i < 120; i++) {
      now += 250;
      await casino.tick(now);
    }
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(6);
    // つながったら、少しあとで払い終え、席が空く（勝ちと預かり金の合計は、預けた額の合計と同じ）
    down = false;
    for (let i = 0; i < 400 && t.seats.some((s) => s); i++) {
      now += 250;
      await casino.tick(now);
    }
    expect(t.seats.every((s) => !s)).toBe(true);
    expect(Object.values(paid).reduce((a, x) => a + x, 0)).toBe(0);
    // 精算が済んだ形が保存されている
    const saved = (await storage.get('casino')) as { tables: Record<string, { t: MjTable; deposits: object }> };
    expect(saved.tables.mj1!.t.seats.every((s) => !s)).toBe(true);
    expect(saved.tables.mj1!.deposits).toEqual({});
  });
});
