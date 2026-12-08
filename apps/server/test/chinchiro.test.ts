// 地下のチンチロ（オーナーの指示 2026-12-08）: 預かり金（賭け金の 5 倍）を払い、精算で残りと勝ち分を返す。
// 動いたお金の合計は、台の上の勝ち負け（寺銭を引いた額）と同じ。途中で止まったら預かり金を全額返す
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
  return {
    moves,
    hooks: {
      money: async (pid: string, delta: number, key: string) => {
        // 市場の DO と同じ: 同じ鍵は一度だけ
        if (seen.has(key)) return { ok: true, money: money[pid] };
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
  it('賭けると 5 倍を預かり、精算で残りと勝ち分を返す。動いたお金は台の勝ち負けと同じ', async () => {
    const money: Record<string, number> = { a: 1_000_000, b: 1_000_000 };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    let now = 1_000_000;
    await casino.load(now);
    for (const pid of ['a', 'b']) expect((await casino.op(pid, pid.toUpperCase(), `c-${pid}`, `r-${pid}`, 'ch1', { k: 'sit' }, () => now, true)).ok).toBe(true);
    const ra = await casino.op('a', 'A', 'c-a', 'x1', 'ch1', { k: 'bet', amount: 1000 }, () => now, true);
    expect(ra.ok, ra.reason).toBe(true);
    expect(money.a).toBe(995_000);
    const rb = await casino.op('b', 'B', 'c-b', 'x1', 'ch1', { k: 'bet', amount: 3000 }, () => now, true);
    expect(rb.ok, rb.reason).toBe(true);
    expect(money.b).toBe(985_000);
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
  });

  it('預かり金が払えないときは、5 倍が要ることを知らせる', async () => {
    const money: Record<string, number> = { a: 4_000 };
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, bank(money).hooks);
    const now = 1_000_000;
    await casino.load(now);
    await casino.op('a', 'A', 'c-a', 'r1', 'ch1', { k: 'sit' }, () => now, true);
    const r = await casino.op('a', 'A', 'c-a', 'r2', 'ch1', { k: 'bet', amount: 1000 }, () => now, true);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('5倍');
    expect(money.a).toBe(4_000);
  });

  it('同じ番号で賭けを送り直しても、払わずに賭けることはできない（鍵はサーバーが作る）', async () => {
    const money: Record<string, number> = { a: 100_000 };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const now = 1_000_000;
    await casino.load(now);
    await casino.op('a', 'A', 'c-a', 'r1', 'ch1', { k: 'sit' }, () => now, true);
    expect((await casino.op('a', 'A', 'c-a', 'same', 'ch1', { k: 'bet', amount: 1000 }, () => now, true)).ok).toBe(true);
    // 立つ（勝負の前: 預かり金は返る）→ 座り直して同じ番号で賭ける
    await casino.op('a', 'A', 'c-a', 'r2', 'ch1', { k: 'leave' }, () => now, true);
    expect(money.a).toBe(100_000);
    await casino.op('a', 'A', 'c-a', 'r3', 'ch1', { k: 'sit' }, () => now, true);
    expect((await casino.op('a', 'A', 'c-a', 'same', 'ch1', { k: 'bet', amount: 1000 }, () => now, true)).ok).toBe(true);
    expect(money.a).toBe(95_000);
  });

  it('勝負の途中でサーバーが止まったら、預かり金を全額返す', async () => {
    const storage = fakeStorage();
    const money: Record<string, number> = { a: 1_000_000 };
    const b = bank(money);
    const casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    let now = 1_000_000;
    await casino.load(now);
    await casino.op('a', 'A', 'c-a', 'r1', 'ch1', { k: 'sit' }, () => now, true);
    await casino.op('a', 'A', 'c-a', 'r2', 'ch1', { k: 'bet', amount: 10_000 }, () => now, true);
    expect(money.a).toBe(950_000);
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
