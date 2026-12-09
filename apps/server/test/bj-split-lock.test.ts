// ブラックジャックのスプリット（オーナーの報告 2026-12-09「スプリット後にヒットなどをする前に勝手に決着になる場合がある」）:
// スプリットの支払い（市場の DO へ）を待つ間に押したスタンドが、分ける前の手に当たって勝負が進んでいた。
// 同じ人の操作は 1 つずつにし、払っている間に届いた操作は断る。分けたあとは自分で操作するまで待つ
import type { BjTable } from '@jiro/core';
import { describe, expect, it } from 'vitest';
import { UgCasino } from '../src/ug-casino';

/* eslint-disable @typescript-eslint/no-explicit-any */
function fakeStorage() {
  const data = new Map<string, unknown>();
  return {
    async get(k: string) {
      return data.get(k);
    },
    async put(k: string, v: unknown) {
      data.set(k, JSON.parse(JSON.stringify(v)));
    },
  };
}

describe('ブラックジャック: スプリットの支払い中の操作', () => {
  it('払っている間に押したスタンドは断り、分けた手はそれぞれ自分で操作するまで待つ（A を分けた手も）', async () => {
    const money: Record<string, number> = { a: 1_000_000 };
    // 市場の DO の返事を、こちらで決めたときまで待たせる
    let hold: (() => void) | null = null;
    const hooks = {
      money: async (pid: string, delta: number) => {
        if (delta < 0 && hold === null) await new Promise<void>((res) => (hold = res));
        money[pid] = (money[pid] ?? 0) + delta;
        return { ok: true, money: money[pid] };
      },
      onTable() {},
      onMoney() {},
      onUnseat() {},
    };
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, hooks);
    let now = 1_000_000;
    await casino.load(now);
    const op = (o: any) => casino.op('a', 'A', 'c-a', `r${Math.random()}`, 'bj1', o, () => now, true);
    expect((await op({ k: 'sit' })).ok).toBe(true);
    // 賭け金の払いは待たせない
    hold = () => {};
    expect((await op({ k: 'bet', amount: 1000 })).ok).toBe(true);
    const t = (casino as any).recs.get('bj1').t as BjTable;
    // A A を配る（山を決める: 1 枚目 A・ディーラー 9・2 枚目 A・ディーラー 7・そのあと 5, 6）
    t.shoe = [...new Array(100).fill(6), 5, 4, 6, 0, 8, 0];
    now += 250;
    await casino.tick(now);
    expect(t.phase).toBe('playing');
    expect(t.seats[0]!.hands[0]!.cards).toEqual([0, 0]);
    // スプリット（払いを待たせる）→ 待っている間にスタンドを押す
    hold = null;
    const split = op({ k: 'act', action: 'split' });
    await Promise.resolve();
    const stand = await op({ k: 'act', action: 'stand' });
    expect(stand).toEqual({ ok: false, reason: '前の操作を処理しています' });
    expect(t.phase).toBe('playing');
    hold!();
    expect((await split).ok).toBe(true);
    // 分けた 2 手は、どちらもまだ終わっていない（自分で操作するまで待つ）
    expect(t.seats[0]!.hands.map((h) => [h.cards.length, h.done])).toEqual([
      [2, false],
      [2, false],
    ]);
    expect(t.phase).toBe('playing');
    for (let i = 0; i < 20; i++) {
      now += 250;
      await casino.tick(now);
    }
    expect(t.phase).toBe('playing');
    hold = () => {};
    expect((await op({ k: 'act', action: 'hit' })).ok).toBe(true);
    expect(t.seats[0]!.hands[0]!.cards).toHaveLength(3);
    expect(money.a).toBe(998_000);
  });
});
