// 地下のチンチロ（オーナーの指示 2026-12-08、2026-12-09 に変更）: 賭け金だけを払い、精算で勝ち分を返す・2 倍以上の負けの残りを取り立てる
// （払えない分はツケ）。動いたお金とツケの合計は、台の上の勝ち負け（寺銭を引いた額）と同じ。途中で止まったら賭け金を全額返す
import type { ChTable } from '@jiro/core';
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

function bank(money: Record<string, number>) {
  const seen = new Set<string>();
  const moves: { pid: string; delta: number; key: string }[] = [];
  const owed: Record<string, number> = {};
  return {
    moves,
    owed,
    hooks: {
      money: async (pid: string, delta: number, key: string, _memo: string, _ifKey?: string, _partial?: boolean, tsuke?: boolean) => {
        // 市場の DO と同じ: 同じ鍵は一度だけ
        if (seen.has(key)) return { ok: true, money: money[pid], duplicate: true };
        // ツケ: 払えるだけ払い、残りは未払金
        if (tsuke && delta < 0) {
          seen.add(key);
          const pay = Math.min(-delta, Math.max(0, money[pid] ?? 0));
          money[pid] = (money[pid] ?? 0) - pay;
          // 払いきれた分は未払金にしない（0 の記録を残さない）
          if (-delta - pay > 0) owed[pid] = (owed[pid] ?? 0) + (-delta - pay);
          moves.push({ pid, delta: -pay, key });
          return { ok: true, money: money[pid], paid: pay, owed: -delta - pay };
        }
        if (delta < 0 && (money[pid] ?? 0) + delta < 0) return { ok: false, reason: 'お金が足りません' };
        seen.add(key);
        money[pid] = (money[pid] ?? 0) + delta;
        moves.push({ pid, delta, key });
        return { ok: true, money: money[pid] };
      },
      onTable() {},
      onMoney() {},
      onUnseat() {},
    },
  };
}

describe('地下のチンチロ（サーバー）', () => {
  it('賭けると賭け金だけを払い、精算で勝ち分を返す・負けの残りを取り立てる。動いたお金は台の勝ち負けと同じ', async () => {
    const money: Record<string, number> = { a: 1_000_000, b: 1_000_000 };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    let now = 1_000_000;
    await casino.load(now);
    for (const pid of ['a', 'b']) expect((await casino.op(pid, pid.toUpperCase(), `c-${pid}`, `r-${pid}`, 'ch1', { k: 'sit' }, () => now, true)).ok).toBe(true);
    const ra = await casino.op('a', 'A', 'c-a', 'x1', 'ch1', { k: 'bet', amount: 1000 }, () => now, true);
    expect(ra.ok, ra.reason).toBe(true);
    expect(money.a).toBe(999_000);
    const rb = await casino.op('b', 'B', 'c-b', 'x1', 'ch1', { k: 'bet', amount: 3000 }, () => now, true);
    expect(rb.ok, rb.reason).toBe(true);
    expect(money.b).toBe(997_000);
    const t = (casino as any).recs.get('ch1').t as ChTable;
    // 振る: 番が来たら振る（勝ち負けは暗号の乱数）
    let nets: Record<string, number> | null = null;
    for (let i = 0; i < 2000 && !nets; i++) {
      now += 250;
      if (t.phase === 'players' && t.turn !== null) {
        const pid = t.seats[t.turn]!.pid;
        await casino.op(pid, pid, `c-${pid}`, `roll${i}`, 'ch1', { k: 'roll' }, () => now, true);
      }
      await casino.tick(now);
      if (t.phase === 'settle' && t.payouts.length === 0) nets = Object.fromEntries(t.seats.filter((s) => s).map((s) => [s!.pid, s!.net]));
    }
    expect(nets).not.toBeNull();
    expect(money.a! - 1_000_000).toBe(nets!.a);
    expect(money.b! - 1_000_000).toBe(nets!.b);
    expect(b.owed).toEqual({});
  });

  it('賭け金が払えないときは賭けられない（前金は要らない: 所持金ちょうどまで賭けられる）', async () => {
    const money: Record<string, number> = { a: 999 };
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, bank(money).hooks);
    const now = 1_000_000;
    await casino.load(now);
    await casino.op('a', 'A', 'c-a', 'r1', 'ch1', { k: 'sit' }, () => now, true);
    const r = await casino.op('a', 'A', 'c-a', 'r2', 'ch1', { k: 'bet', amount: 1000 }, () => now, true);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('お金が足りません');
    money.a = 1000;
    expect((await casino.op('a', 'A', 'c-a', 'r3', 'ch1', { k: 'bet', amount: 1000 }, () => now, true)).ok).toBe(true);
    expect(money.a).toBe(0);
  });

  it('親のピンゾロに子のヒフミ（10 倍の負け）: 賭け金のほか、払えるだけ払い、足りない分はツケ。精算の画面に出す', async () => {
    const money: Record<string, number> = { a: 5_000 };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    let now = 1_000_000;
    await casino.load(now);
    await casino.op('a', 'A', 'c-a', 'r1', 'ch1', { k: 'sit' }, () => now, true);
    expect((await casino.op('a', 'A', 'c-a', 'r2', 'ch1', { k: 'bet', amount: 1000 }, () => now, true)).ok).toBe(true);
    expect(money.a).toBe(4_000);
    const t = (casino as any).recs.get('ch1').t as ChTable;
    now += 250;
    await casino.tick(now);
    expect(t.phase).toBe('players');
    // 出目を決める（サーバーは暗号の乱数なので、振ったあとの役を書き換える）
    await casino.op('a', 'A', 'c-a', 'r3', 'ch1', { k: 'roll' }, () => now, true);
    const s = t.seats[0]!;
    s.throws = [{ dice: [1, 2, 3], out: -1, hand: { kind: 'hifumi', n: 0 }, seq: s.throws[0]!.seq }];
    s.hand = { kind: 'hifumi', n: 0 };
    for (let i = 0; i < 100 && t.phase !== 'dealer'; i++) {
      now += 250;
      await casino.tick(now);
    }
    expect(t.phase).toBe('dealer');
    t.dealer.throws = [{ dice: [1, 1, 1], out: -1, hand: { kind: 'pinzoro', n: 1 }, seq: 99 }];
    t.dealer.hand = { kind: 'pinzoro', n: 1 };
    for (let i = 0; i < 100 && !(t.phase === 'settle' && t.payouts.length === 0); i++) {
      now += 250;
      await casino.tick(now);
    }
    // 10 倍の負け ¥10,000: 賭け金 1,000 は払った。残り 9,000 のうち、所持金の 4,000 を払い、5,000 はツケ
    expect([s.result, s.mult, s.net]).toEqual(['lose', 10, -10_000]);
    expect(money.a).toBe(0);
    expect(b.owed).toEqual({ a: 5_000 });
    expect(s.tsuke).toBe(5_000);
    expect(t.log.join('\n')).toContain('¥5,000 はツケ');
  });

  it('同じ番号で賭けを送り直しても、払わずに賭けることはできない（鍵はサーバーが作る）', async () => {
    const money: Record<string, number> = { a: 100_000 };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const now = 1_000_000;
    await casino.load(now);
    await casino.op('a', 'A', 'c-a', 'r1', 'ch1', { k: 'sit' }, () => now, true);
    expect((await casino.op('a', 'A', 'c-a', 'same', 'ch1', { k: 'bet', amount: 1000 }, () => now, true)).ok).toBe(true);
    // 立つ（勝負の前: 賭け金は返る）→ 座り直して同じ番号で賭ける
    await casino.op('a', 'A', 'c-a', 'r2', 'ch1', { k: 'leave' }, () => now, true);
    expect(money.a).toBe(100_000);
    await casino.op('a', 'A', 'c-a', 'r3', 'ch1', { k: 'sit' }, () => now, true);
    expect((await casino.op('a', 'A', 'c-a', 'same', 'ch1', { k: 'bet', amount: 1000 }, () => now, true)).ok).toBe(true);
    expect(money.a).toBe(99_000);
  });

  it('勝負の途中でサーバーが止まったら、賭け金を全額返す', async () => {
    const storage = fakeStorage();
    const money: Record<string, number> = { a: 1_000_000 };
    const b = bank(money);
    const casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    let now = 1_000_000;
    await casino.load(now);
    await casino.op('a', 'A', 'c-a', 'r1', 'ch1', { k: 'sit' }, () => now, true);
    await casino.op('a', 'A', 'c-a', 'r2', 'ch1', { k: 'bet', amount: 10_000 }, () => now, true);
    expect(money.a).toBe(990_000);
    for (let i = 0; i < 8; i++) {
      now += 250;
      await casino.tick(now);
    }
    const t = (casino as any).recs.get('ch1').t as ChTable;
    expect(['dealer', 'players']).toContain(t.phase);
    // 止まって、起き直す
    const again = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await again.load(now + 5000);
    expect(money.a).toBe(1_000_000);
    const u = (again as any).recs.get('ch1').t as ChTable;
    expect(u.phase).toBe('betting');
    expect(u.payouts).toEqual([]);
  });
});
