// 高級カジノのシックボー（統合カジノ G7 2026-12-15）: 置いたチップをまとめて送ると、足した分を 1 回だけ払う（鍵はサーバーが作る）。
// 出目は締め切りで決まり、配当は 1 人 1 回にまとめて入れる。取り消し・立つと返す。締め切りに間に合わない賭けは返す。
// 締め切りの前に止まったら全額返し、振っている間に止まったら、決まった出目のまま精算する（二重に払わない）。収支・大当たりにも数える
import { SB, type BigWin, type SbDice, type SbTable } from '@jiro/core';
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

function tableOf(casino: UgCasino): SbTable {
  return (casino as any).recs.get('gsb1').t as SbTable;
}

const op = (casino: UgCasino, pid: string, o: any, now: () => number) => casino.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random().toString(36).slice(2)}`, 'gsb1', o, now, true);
const bet = (casino: UgCasino, pid: string, bets: Record<string, number>, now: () => number) => op(casino, pid, { k: 'sicbo', action: { k: 'bet', bets } }, now);

/** 締め切りまで進めて、出目を決める（サーバーは暗号の乱数なので、締め切った直後に書き換える） */
async function rollTo(casino: UgCasino, clock: { now: number }, d: SbDice): Promise<void> {
  const t = tableOf(casino);
  for (let i = 0; i < 200 && t.phase === 'betting'; i++) {
    clock.now += 250;
    await casino.tick(clock.now);
  }
  expect(t.phase).toBe('rolling');
  t.dice = d;
  for (let i = 0; i < 100 && t.phase === 'rolling'; i++) {
    clock.now += 250;
    await casino.tick(clock.now);
  }
  expect(t.phase).toBe('settle');
  clock.now += 250;
  await casino.tick(clock.now);
}

describe('高級カジノのシックボー（サーバー）', () => {
  it('置いたチップをまとめて送ると 1 回だけ払う。配当は 1 人 1 回にまとめて入れ、動いたお金は台の勝ち負けと同じ', async () => {
    const money: Record<string, number> = { a: 50 * M, b: 50 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    await casino.load(clock.now);
    for (const pid of ['a', 'b']) expect((await op(casino, pid, { k: 'sit' }, () => clock.now)).ok).toBe(true);
    const ra = await bet(casino, 'a', { big: M, t12: M, d4: M, s4: 2 * M, tr4: M }, () => clock.now);
    expect(ra.ok, ra.reason).toBe(true);
    expect(ra.money).toBe(44 * M);
    expect(b.moves.filter((m) => m.pid === 'a')).toHaveLength(1);
    const t = tableOf(casino);
    // 最初の賭けで締め切りの時計が動く
    expect(t.deadline).toBe(clock.now + SB.betSec * 1000);
    const rb = await bet(casino, 'b', { small: 3 * M }, () => clock.now);
    expect(rb.ok, rb.reason).toBe(true);
    // 全員が賭けたので、次の見回りで締め切る
    await rollTo(casino, clock, [4, 4, 4]);
    // 4 のゾロ目: a は大（ゾロ目で負け）・合計 12 の 7 倍・4 のペア 11 倍・4 が 3 個で 4 倍・4 のゾロ目 181 倍。b の小はゾロ目で負け
    const payA = M * 7 + M * 11 + 2 * M * 4 + M * 181;
    expect(money.a).toBe(50 * M - 6 * M + payA);
    expect(money.b).toBe(50 * M - 3 * M);
    expect(b.moves.filter((m) => m.pid === 'a' && m.delta > 0)).toEqual([{ pid: 'a', delta: payA, key: 'sb:gsb1:1:a:pay' }]);
    expect(b.moves.filter((m) => m.pid === 'b' && m.delta > 0)).toEqual([]);
    expect(t.history).toEqual([[4, 4, 4]]);
  });

  it('決まりに合わない賭け（1 か所 ¥100万 未満・知らない所）とお金が足りない賭けは、払わずに断る', async () => {
    const money: Record<string, number> = { a: 5 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const now = 1_000_000;
    await casino.load(now);
    expect((await bet(casino, 'a', { big: M }, () => now)).reason).toBe('席に座っていません');
    await op(casino, 'a', { k: 'sit' }, () => now);
    const r1 = await bet(casino, 'a', { tr1: 500_000 }, () => now);
    expect(r1.ok).toBe(false);
    expect(r1.reason).toContain('1 のゾロ目は ¥1,000,000 から');
    const r2 = await bet(casino, 'a', { big: M, c12: 900_000 }, () => now);
    expect(r2.reason).toContain('1・2は ¥1,000,000 から');
    const r3 = await bet(casino, 'a', { big: 6 * M }, () => now);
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
    expect((await bet(casino, 'a', { odd: M }, () => now)).ok).toBe(true);
    expect((await bet(casino, 'a', { odd: 500_000, s6: M }, () => now)).ok).toBe(true);
    expect(money.a).toBe(7.5 * M);
    expect(tableOf(casino).seats[0]!.bets).toEqual({ odd: 1.5 * M, s6: M });
    expect((await op(casino, 'a', { k: 'sicbo', action: { k: 'clear' } }, () => now)).ok).toBe(true);
    expect(money.a).toBe(10 * M);
    expect(tableOf(casino).deadline).toBe(0);
    expect((await op(casino, 'a', { k: 'sicbo', action: { k: 'clear' } }, () => now)).reason).toBe('取り消す賭けがありません');
    expect((await bet(casino, 'b', { even: 2 * M }, () => now)).ok).toBe(true);
    expect(money.b).toBe(8 * M);
    expect((await op(casino, 'b', { k: 'leave' }, () => now)).ok).toBe(true);
    expect(money.b).toBe(10 * M);
    expect(tableOf(casino).seats[1]).toBeNull();
    // ほかのゲームの操作は断る
    expect((await op(casino, 'a', { k: 'roulette', action: { k: 'clear' } }, () => now)).reason).toBe('シックボーにはありません');
  });

  it('払っている間に締め切った賭けは、置かずに返す。払っている間に同じ人が送った賭け・取り消しは断る', async () => {
    const money: Record<string, number> = { a: 10 * M, late: 10 * M };
    const clock = { now: 1_000_000 };
    let casino: UgCasino | null = null;
    let second: Promise<{ ok: boolean; reason?: string }> | null = null;
    const b = bank(money, async (pid) => {
      if (pid !== 'late' || !casino) return;
      second = op(casino, 'late', { k: 'sicbo', action: { k: 'clear' } }, () => clock.now);
      clock.now += SB.betSec * 1000;
      await casino.tick(clock.now);
    });
    casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (const pid of ['a', 'late']) await op(casino, pid, { k: 'sit' }, () => clock.now);
    expect((await bet(casino, 'a', { big: M }, () => clock.now)).ok).toBe(true);
    const r = await bet(casino, 'late', { small: M }, () => clock.now);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('締め切りに間に合いませんでした');
    expect((await second!).reason).toBe('前の賭けを処理しています');
    const t = tableOf(casino);
    expect(t.phase).toBe('rolling');
    expect(t.seats[1]!.staked).toBe(0);
    expect(money.late).toBe(10 * M);
  });

  it('締め切りの前にサーバーが止まったら賭け金を全額返す。振っている間に止まったら、決まった出目のまま一度だけ精算する', async () => {
    const storage = fakeStorage();
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const clock = { now: 1_000_000 };
    let casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (const pid of ['a', 'b']) await op(casino, pid, { k: 'sit' }, () => clock.now);
    await bet(casino, 'a', { big: 2 * M }, () => clock.now);
    expect(money.a).toBe(8 * M);
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    expect(money.a).toBe(10 * M);
    expect(tableOf(casino).seats[0]!.staked).toBe(0);
    casino.away('a', false, clock.now);
    casino.away('b', false, clock.now);
    await bet(casino, 'a', { t17: M }, () => clock.now);
    await bet(casino, 'b', { small: M }, () => clock.now);
    clock.now += 250;
    await casino.tick(clock.now);
    const t = tableOf(casino);
    expect(t.phase).toBe('rolling');
    t.dice = [6, 6, 5];
    (casino as any).dirty = true;
    (casino as any).lastSig = '';
    await casino.save();
    // 振っている間に止まって戻る: 返さずに、決まった出目（6・6・5 = 17）で精算する
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    expect(money.a).toBe(9 * M);
    expect(tableOf(casino).phase).toBe('rolling');
    for (let i = 0; i < 80; i++) {
      clock.now += 250;
      await casino.tick(clock.now);
    }
    expect(money.a).toBe(9 * M + 61 * M);
    expect(money.b).toBe(9 * M);
    expect(tableOf(casino).history).toEqual([[6, 6, 5]]);
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (let i = 0; i < 40; i++) {
      clock.now += 250;
      await casino.tick(clock.now);
    }
    expect(money.a).toBe(70 * M);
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
    await bet(casino, 'a', { tr2: 10 * M }, () => clock.now);
    await rollTo(casino, clock, [2, 2, 2]);
    await Promise.resolve();
    expect(money.a).toBe(90 * M + 1810 * M);
    expect(wins).toHaveLength(1);
    expect(wins[0]).toMatchObject({ k: 'mega', pid: 'a', game: 'sicbo', tb: 'gsb1', yen: 1800 * M, lv: 2 });
    await op(casino, 'a', { k: 'leave' }, () => clock.now);
    await casino.tick(clock.now + 250);
    const row = storage.data.get('cs:a') as { net: number; games: number; bestG: string };
    expect(row.net).toBe(1800 * M);
    expect(row.games).toBe(1);
    expect(row.bestG).toBe('sicbo');
  });
});
