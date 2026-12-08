// 地下のカジノのお金の鍵（2026-12-08 に見つけた抜け穴）: 端末の依頼番号を鍵にしていたので、同じ番号を送り直すと
// 「もう払った」扱いになり、払わずに座れた・賭けられた。ブラックジャックは配る前に席を立つと賭け金が消えていた。
// 鍵はサーバーが毎回新しく作り、同じ鍵が来たら払ったことにしない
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
        if (seen.has(key)) return { ok: true, money: money[pid], duplicate: true };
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


async function setup(money: Record<string, number>) {
  const b = bank(money);
  const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
  const now = 1_000_000;
  await casino.load(now);
  const op = (pid: string, rid: string, table: string, o: any) => casino.op(pid, pid.toUpperCase(), `c-${pid}`, rid, table, o, () => now, true);
  return { casino, op, b };
}

describe('地下のカジノのお金の鍵', () => {
  it('ブラックジャック: 賭けたあと配る前に席を立つと、賭け金が返る。座り直して賭けると、もう一度払う', async () => {
    const money: Record<string, number> = { a: 1_000_000, z: 1_000_000 };
    const { op, casino } = await setup(money);
    // もう 1 人座っている（賭けていない）ので、a が賭けてもすぐには配らない
    expect((await op('z', 'r0', 'bj1', { k: 'sit' })).ok).toBe(true);
    expect((await op('a', 'r1', 'bj1', { k: 'sit' })).ok).toBe(true);
    expect((await op('a', 'r2', 'bj1', { k: 'bet', amount: 1000 })).ok).toBe(true);
    expect(money.a).toBe(999_000);
    expect((await op('a', 'r3', 'bj1', { k: 'leave' })).ok).toBe(true);
    await casino.tick(1_000_000);
    expect(money.a).toBe(1_000_000);
    expect((await op('a', 'r4', 'bj1', { k: 'sit' })).ok).toBe(true);
    expect((await op('a', 'r5', 'bj1', { k: 'bet', amount: 1000 })).ok).toBe(true);
    expect(money.a).toBe(999_000);
  });

  it('ポーカー: 同じ依頼番号で座り直しても、持ち込みをもう一度払う（払わずにチップを得られない）。2 度目に立ってもチップは戻る', async () => {
    const money: Record<string, number> = { a: 1_000_000 };
    const { op, casino } = await setup(money);
    expect((await op('a', 'R', 'pk1', { k: 'sit', amount: 40_000 })).ok).toBe(true);
    expect(money.a).toBe(960_000);
    expect((await op('a', 'L1', 'pk1', { k: 'leave' })).ok).toBe(true);
    await casino.tick(1_000_000);
    expect(money.a).toBe(1_000_000);
    // 同じ番号で座り直す: もう一度払う
    expect((await op('a', 'R', 'pk1', { k: 'sit', amount: 40_000 })).ok).toBe(true);
    expect(money.a).toBe(960_000);
    // 同じ手の番号のあいだに同じ席で 2 度目に立っても、チップは戻る（戻す鍵が重ならない）
    expect((await op('a', 'L2', 'pk1', { k: 'leave' })).ok).toBe(true);
    await casino.tick(1_000_000);
    expect(money.a).toBe(1_000_000);
  });

  it('スロット: 同じ依頼番号で座り直しても、コインをもう一度買う', async () => {
    const money: Record<string, number> = { a: 1_000_000 };
    const { op, casino } = await setup(money);
    expect((await op('a', 'R', 'sl1', { k: 'sit', amount: 10_000 })).ok).toBe(true);
    expect(money.a).toBe(990_000);
    expect((await op('a', 'L1', 'sl1', { k: 'leave' })).ok).toBe(true);
    await casino.tick(1_000_000);
    expect(money.a).toBe(1_000_000);
    expect((await op('a', 'R', 'sl1', { k: 'sit', amount: 10_000 })).ok).toBe(true);
    expect(money.a).toBe(990_000);
    await op('a', 'L2', 'sl1', { k: 'leave' });
    await casino.tick(1_000_000);
    expect(money.a).toBe(1_000_000);
  });

  it('麻雀: 同じ依頼番号で座り直しても、預かり金をもう一度払う', async () => {
    const money: Record<string, number> = { a: 1_000_000 };
    const { op, casino } = await setup(money);
    expect((await op('a', 'R', 'mj1', { k: 'sit' })).ok).toBe(true);
    expect(money.a).toBe(900_000);
    expect((await op('a', 'L1', 'mj1', { k: 'leave' })).ok).toBe(true);
    await casino.tick(1_000_000);
    expect(money.a).toBe(1_000_000);
    expect((await op('a', 'R', 'mj1', { k: 'sit' })).ok).toBe(true);
    expect(money.a).toBe(900_000);
    await op('a', 'L2', 'mj1', { k: 'leave' });
    await casino.tick(1_000_000);
    expect(money.a).toBe(1_000_000);
  });
});
