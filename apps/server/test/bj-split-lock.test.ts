// ブラックジャックのスプリット（オーナーの報告 2026-12-09「スプリット後にヒットなどをする前に勝手に決着になる場合がある」）:
// スプリットの支払い（市場の DO へ）を待つ間に押したスタンドが、分ける前の手に当たって勝負が進んでいた。
// 同じ人の操作は 1 つずつにし、払っている間に届いた操作は断る。分けたあとは自分で操作するまで待つ（A を分けた手は 1 枚ずつで終わり。2026-12-15）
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

async function setup(shoeTail: number[]) {
  const money: Record<string, number> = { a: 1_000_000 };
  // 市場の DO の返事を、こちらで決めたときまで待たせる
  const ctl: { hold: (() => void) | null; now: number } = { hold: null, now: 1_000_000 };
  const hooks = {
    money: async (pid: string, delta: number) => {
      if (delta < 0 && ctl.hold === null) await new Promise<void>((res) => (ctl.hold = res));
      money[pid] = (money[pid] ?? 0) + delta;
      return { ok: true, money: money[pid] };
    },
    onTable() {},
    onMoney() {},
    onUnseat() {},
  };
  const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, hooks);
  await casino.load(ctl.now);
  const op = (o: any) => casino.op('a', 'A', 'c-a', `r${Math.random()}`, 'bj1', o, () => ctl.now, true);
  expect((await op({ k: 'sit' })).ok).toBe(true);
  // 賭け金の払いは待たせない
  ctl.hold = () => {};
  expect((await op({ k: 'bet', amount: 1000 })).ok).toBe(true);
  const t = (casino as any).recs.get('bj1').t as BjTable;
  t.shoe = [...new Array(100).fill(6), ...shoeTail];
  ctl.now += 250;
  await casino.tick(ctl.now);
  expect(t.phase).toBe('playing');
  return { money, ctl, casino, op, t };
}

describe('ブラックジャック: スプリットの支払い中の操作', () => {
  it('A を分けたら 1 枚ずつで終わり（2026-12-15 からネットの一般的な決まり）。払っている間の操作は断り、払い終わったらディーラーの番', async () => {
    // 山（後ろから配る）: 1 枚目 A・ディーラー 9・2 枚目 A・ディーラー 7・そのあと 5, 6
    const { money, ctl, casino, op, t } = await setup([5, 4, 6, 0, 8, 0]);
    expect(t.seats[0]!.hands[0]!.cards).toEqual([0, 0]);
    ctl.hold = null;
    const split = op({ k: 'act', action: 'split' });
    await Promise.resolve();
    expect(await op({ k: 'act', action: 'stand' })).toEqual({ ok: false, reason: '前の操作を処理しています' });
    expect(t.phase).toBe('playing');
    ctl.hold!();
    expect((await split).ok).toBe(true);
    // 分けた 2 手は 1 枚ずつ配られて終わり。もう引けない
    expect(t.seats[0]!.hands.map((h) => [h.cards.length, h.done])).toEqual([
      [2, true],
      [2, true],
    ]);
    expect(t.phase).not.toBe('playing');
    ctl.hold = () => {};
    expect((await op({ k: 'act', action: 'hit' })).ok).toBe(false);
    for (let i = 0; i < 40 && t.phase !== 'idle' && t.phase !== 'betting'; i++) {
      ctl.now += 250;
      await casino.tick(ctl.now);
    }
    expect(money.a).toBeGreaterThanOrEqual(998_000);
  });

  it('払っている間に押したスタンドは断り、分けた手はそれぞれ自分で操作するまで待つ（8 のペア）', async () => {
    // 山（後ろから配る）: 1 枚目 8・ディーラー 9・2 枚目 8・ディーラー 7・そのあと 5, 6
    const { money, ctl, casino, op, t } = await setup([5, 4, 6, 7, 8, 7]);
    expect(t.seats[0]!.hands[0]!.cards).toEqual([7, 7]);
    // スプリット（払いを待たせる）→ 待っている間にスタンドを押す
    ctl.hold = null;
    const split = op({ k: 'act', action: 'split' });
    await Promise.resolve();
    const stand = await op({ k: 'act', action: 'stand' });
    expect(stand).toEqual({ ok: false, reason: '前の操作を処理しています' });
    expect(t.phase).toBe('playing');
    ctl.hold!();
    expect((await split).ok).toBe(true);
    // 分けた 2 手は、どちらもまだ終わっていない（自分で操作するまで待つ）
    expect(t.seats[0]!.hands.map((h) => [h.cards.length, h.done])).toEqual([
      [2, false],
      [2, false],
    ]);
    expect(t.phase).toBe('playing');
    for (let i = 0; i < 20; i++) {
      ctl.now += 250;
      await casino.tick(ctl.now);
    }
    expect(t.phase).toBe('playing');
    ctl.hold = () => {};
    expect((await op({ k: 'act', action: 'hit' })).ok).toBe(true);
    expect(t.seats[0]!.hands[0]!.cards).toHaveLength(3);
    expect(money.a).toBe(998_000);
  });
});
