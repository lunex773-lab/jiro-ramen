// 高級カジノのルーレット（統合カジノ G5 2026-12-11）: 置いたチップをまとめて送ると、足した分を 1 回だけ払う（鍵はサーバーが作る）。
// 数字は締め切りで決まり、配当は 1 人 1 回にまとめて入れる。取り消し・立つと返す。締め切りに間に合わない賭けは返す。
// 締め切りの前に止まったら全額返し、玉が回っている間に止まったら、決まった数字のまま精算する（二重に払わない）。収支・大当たりにも数える
import { RL, type BigWin, type RlTable } from '@jiro/core';
import { describe, expect, it } from 'vitest';
import { UgCasino } from '../src/ug-casino';

/* eslint-disable @typescript-eslint/no-explicit-any */
function fakeStorage() {
  const data = new Map<string, unknown>();
  const s = {
    data,
    puts: 0,
    async get(k: string) {
      return data.get(k);
    },
    async put(k: string | Record<string, unknown>, v?: unknown) {
      s.puts += 1;
      if (typeof k === 'string') data.set(k, JSON.parse(JSON.stringify(v)));
      else for (const [kk, vv] of Object.entries(k)) data.set(kk, JSON.parse(JSON.stringify(vv)));
    },
    async list(o: { prefix: string }) {
      return new Map([...data].filter(([k]) => k.startsWith(o.prefix)));
    },
  };
  return s;
}

/** 市場の DO と同じ: 同じ鍵は一度だけ・足りなければ断る */
function bank(money: Record<string, number>, onDebit?: (pid: string, key: string) => Promise<void>) {
  const seen = new Set<string>();
  const moves: { pid: string; delta: number; key: string }[] = [];
  return {
    moves,
    hooks: {
      money: async (pid: string, delta: number, key: string) => {
        if (seen.has(key)) return { ok: true, money: money[pid], duplicate: true };
        if (delta < 0 && (money[pid] ?? 0) + delta < 0) return { ok: false, reason: 'お金が足りません' };
        if (delta < 0) await onDebit?.(pid, key);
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

const M = 1_000_000;

function tableOf(casino: UgCasino): RlTable {
  return (casino as any).recs.get('grl1').t as RlTable;
}

const op = (casino: UgCasino, pid: string, o: any, now: () => number) => casino.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random().toString(36).slice(2)}`, 'grl1', o, now, true);

/** 締め切りまで進めて、出る数字を決める（サーバーは暗号の乱数なので、締め切った直後に書き換える） */
async function spinTo(casino: UgCasino, clock: { now: number }, n: number): Promise<void> {
  const t = tableOf(casino);
  for (let i = 0; i < 200 && t.phase === 'betting'; i++) {
    clock.now += 250;
    await casino.tick(clock.now);
  }
  expect(t.phase).toBe('spinning');
  t.result = n;
  for (let i = 0; i < 100 && t.phase === 'spinning'; i++) {
    clock.now += 250;
    await casino.tick(clock.now);
  }
  expect(t.phase).toBe('settle');
  clock.now += 250;
  await casino.tick(clock.now);
}

describe('高級カジノのルーレット（サーバー）', () => {
  it('置いたチップをまとめて送ると 1 回だけ払う。配当は 1 人 1 回にまとめて入れ、動いたお金は台の勝ち負けと同じ', async () => {
    const money: Record<string, number> = { a: 50 * M, b: 50 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    await casino.load(clock.now);
    for (const pid of ['a', 'b']) expect((await op(casino, pid, { k: 'sit' }, () => clock.now)).ok).toBe(true);
    const ra = await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { '17': 500_000, '17-20': 500_000, red: M, d2: 2 * M } } }, () => clock.now);
    expect(ra.ok, ra.reason).toBe(true);
    expect(ra.money).toBe(46 * M);
    expect(b.moves.filter((m) => m.pid === 'a')).toHaveLength(1);
    const t = tableOf(casino);
    // 最初の賭けで締め切りの時計が動く
    expect(t.deadline).toBe(clock.now + RL.betSec * 1000);
    const rb = await op(casino, 'b', { k: 'roulette', action: { k: 'bet', bets: { black: 3 * M } } }, () => clock.now);
    expect(rb.ok, rb.reason).toBe(true);
    // 全員が賭けたので、次の見回りで締め切る
    await spinTo(casino, clock, 17);
    // 17（黒）: a は 1 目 36 倍・2 目 18 倍・2nd 12 の 3 倍、赤は負け。b は黒の 2 倍
    const payA = 500_000 * 36 + 500_000 * 18 + 2 * M * 3;
    expect(money.a).toBe(50 * M - 4 * M + payA);
    expect(money.b).toBe(50 * M - 3 * M + 6 * M);
    expect(b.moves.filter((m) => m.pid === 'a' && m.delta > 0)).toEqual([{ pid: 'a', delta: payA, key: 'rl:grl1:1:a:pay' }]);
    expect(t.history).toEqual([17]);
  });

  it('決まりに合わない賭け（最低額・知らない所）とお金が足りない賭けは、払わずに断る', async () => {
    const money: Record<string, number> = { a: 5 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const now = 1_000_000;
    await casino.load(now);
    // 座る前は賭けられない
    expect((await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { red: M } } }, () => now)).reason).toBe('席に座っていません');
    await op(casino, 'a', { k: 'sit' }, () => now);
    const r1 = await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { '17': 500_000 } } }, () => now);
    expect(r1.ok).toBe(false);
    expect(r1.reason).toContain('合計 ¥1,000,000');
    const r2 = await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { odd: 900_000 } } }, () => now);
    expect(r2.reason).toContain('奇数は ¥1,000,000');
    const r3 = await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { red: 6 * M } } }, () => now);
    expect(r3.reason).toBe('お金が足りません');
    expect(b.moves).toEqual([]);
    expect(tableOf(casino).seats[0]!.staked).toBe(0);
    expect(tableOf(casino).deadline).toBe(0);
  });

  it('足して送れる・締め切りの前なら取り消して全部返す。賭けの段階で立つと返す', async () => {
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const now = 1_000_000;
    await casino.load(now);
    for (const pid of ['a', 'b']) await op(casino, pid, { k: 'sit' }, () => now);
    expect((await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { red: M } } }, () => now)).ok).toBe(true);
    expect((await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { '7': 100_000, '8': 900_000 } } }, () => now)).ok).toBe(true);
    expect(money.a).toBe(8 * M);
    expect(tableOf(casino).seats[0]!.bets).toEqual({ red: M, '7': 100_000, '8': 900_000 });
    expect((await op(casino, 'a', { k: 'roulette', action: { k: 'clear' } }, () => now)).ok).toBe(true);
    expect(money.a).toBe(10 * M);
    expect(tableOf(casino).deadline).toBe(0);
    expect((await op(casino, 'a', { k: 'roulette', action: { k: 'clear' } }, () => now)).reason).toBe('取り消す賭けがありません');
    // b が賭けて立つ: 返す
    expect((await op(casino, 'b', { k: 'roulette', action: { k: 'bet', bets: { black: 2 * M } } }, () => now)).ok).toBe(true);
    expect(money.b).toBe(8 * M);
    expect((await op(casino, 'b', { k: 'leave' }, () => now)).ok).toBe(true);
    expect(money.b).toBe(10 * M);
    expect(tableOf(casino).seats[1]).toBeNull();
  });

  it('払っている間に締め切った賭けは、置かずに返す。払っている間に同じ人が送った賭け・取り消しは断る', async () => {
    const money: Record<string, number> = { a: 10 * M, late: 10 * M };
    const clock = { now: 1_000_000 };
    let casino: UgCasino | null = null;
    let second: Promise<{ ok: boolean; reason?: string }> | null = null;
    const b = bank(money, async (pid) => {
      if (pid !== 'late' || !casino) return;
      second = op(casino, 'late', { k: 'roulette', action: { k: 'clear' } }, () => clock.now);
      // 払っている間に締め切りが過ぎた
      clock.now += RL.betSec * 1000;
      await casino.tick(clock.now);
    });
    casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (const pid of ['a', 'late']) await op(casino, pid, { k: 'sit' }, () => clock.now);
    expect((await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { red: M } } }, () => clock.now)).ok).toBe(true);
    const r = await op(casino, 'late', { k: 'roulette', action: { k: 'bet', bets: { black: M } } }, () => clock.now);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('締め切りに間に合いませんでした');
    expect((await second!).reason).toBe('前の賭けを処理しています');
    const t = tableOf(casino);
    expect(t.phase).toBe('spinning');
    expect(t.seats[1]!.staked).toBe(0);
    expect(money.late).toBe(10 * M);
  });

  it('締め切りの前にサーバーが止まったら賭け金を全額返す。玉が回っている間に止まったら、決まった数字のまま一度だけ精算する', async () => {
    const storage = fakeStorage();
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const clock = { now: 1_000_000 };
    let casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (const pid of ['a', 'b']) await op(casino, pid, { k: 'sit' }, () => clock.now);
    await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { red: 2 * M } } }, () => clock.now);
    expect(money.a).toBe(8 * M);
    // 止まって戻る（締め切りの前）: 返す
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    expect(money.a).toBe(10 * M);
    expect(tableOf(casino).seats[0]!.staked).toBe(0);
    // 戻ってきた人
    casino.away('a', false, clock.now);
    casino.away('b', false, clock.now);
    await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { '5': M } } }, () => clock.now);
    await op(casino, 'b', { k: 'roulette', action: { k: 'bet', bets: { black: M } } }, () => clock.now);
    clock.now += 250;
    await casino.tick(clock.now);
    const t = tableOf(casino);
    expect(t.phase).toBe('spinning');
    t.result = 5;
    // 数字を決めた形を保存してある（書き換えたので、もう一度保存させる）
    (casino as any).dirty = true;
    (casino as any).lastSig = '';
    await casino.save();
    // 回っている間に止まって戻る: 返さずに、決まった数字（5）で精算する
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    expect(money.a).toBe(9 * M);
    expect(tableOf(casino).phase).toBe('spinning');
    for (let i = 0; i < 80; i++) {
      clock.now += 250;
      await casino.tick(clock.now);
    }
    expect(money.a).toBe(9 * M + 36 * M);
    expect(money.b).toBe(9 * M);
    expect(tableOf(casino).history).toEqual([5]);
    // もう一度止まって戻っても、二重に払わない
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (let i = 0; i < 40; i++) {
      clock.now += 250;
      await casino.tick(clock.now);
    }
    expect(money.a).toBe(45 * M);
    expect(b.moves.filter((m) => m.key.endsWith(':pay'))).toHaveLength(1);
  });

  it('収支に 1 勝負ずつ数え、地下 2 階の ¥10億 以上の勝ちは大当たり（MEGA WIN）として一度だけ知らせる', async () => {
    const storage = fakeStorage();
    const money: Record<string, number> = { a: 100 * M };
    const wins: BigWin[] = [];
    const b = bank(money);
    const casino = new UgCasino(storage as unknown as DurableObjectStorage, { ...b.hooks, onBigWin: (w) => wins.push(w) });
    const clock = { now: Date.now() };
    await casino.load(clock.now);
    await op(casino, 'a', { k: 'sit' }, () => clock.now);
    await op(casino, 'a', { k: 'roulette', action: { k: 'bet', bets: { '0': 30 * M } } }, () => clock.now);
    await spinTo(casino, clock, 0);
    await Promise.resolve();
    expect(money.a).toBe(70 * M + 1080 * M);
    expect(wins).toHaveLength(1);
    expect(wins[0]).toMatchObject({ k: 'mega', pid: 'a', game: 'roulette', tb: 'grl1', yen: 1050 * M, lv: 2 });
    // 立つと収支をすぐ書く
    await op(casino, 'a', { k: 'leave' }, () => clock.now);
    await casino.tick(clock.now + 250);
    const row = storage.data.get('cs:a') as { net: number; games: number; bestG: string };
    expect(row.net).toBe(1050 * M);
    expect(row.games).toBe(1);
    expect(row.bestG).toBe('roulette');
  });
});
