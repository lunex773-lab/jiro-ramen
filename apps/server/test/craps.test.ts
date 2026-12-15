// 高級カジノのクラップス（統合カジノ G8 2026-12-15）: 置いたチップをまとめて送ると、足した分を 1 回だけ払う（鍵はサーバーが作る）。
// シューターが投げる（投げる直前に置いたチップは払ってから投げる）。出目は投げたときに決まり、戻る額は 1 投ごとに 1 人 1 回にまとめて入れる。
// 取り消し・下げる・立つと返す（数に動いた賭けは決まるまで続く）。投げるのに間に合わない賭けは返す。
// 投げる前に止まったら、その投げの前に足した分を返し、転がっている間に止まったら決まった出目のまま精算する（二重に払わない）。収支・大当たりにも数える
import { CR, type BigWin, type CrDice, type CrTable } from '@jiro/core';
import { describe, expect, it } from 'vitest';
import { UgCasino } from '../src/ug-casino';
import { parseTableOp } from '../src/underground';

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

function tableOf(casino: UgCasino): CrTable {
  return (casino as any).recs.get('gcr1').t as CrTable;
}

const op = (casino: UgCasino, pid: string, o: any, now: () => number) => casino.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random().toString(36).slice(2)}`, 'gcr1', o, now, true);
const bet = (casino: UgCasino, pid: string, bets: Record<string, number>, now: () => number) => op(casino, pid, { k: 'craps', action: { k: 'bet', bets } }, now);
const throwOp = (casino: UgCasino, pid: string, now: () => number, bets?: Record<string, number>) => op(casino, pid, { k: 'craps', action: { k: 'throw', fx: { p: 0.7, a: 0.1 }, ...(bets ? { bets } : {}) } }, now);

/** 投げたあと（転がっている間）に出目を決め、止まって精算し、次の賭けまで進める（サーバーは暗号の乱数なので、投げた直後に書き換える） */
async function landTo(casino: UgCasino, clock: { now: number }, d: CrDice): Promise<void> {
  const t = tableOf(casino);
  expect(t.phase).toBe('rolling');
  t.dice = d;
  for (let i = 0; i < 100 && t.phase !== 'betting' && t.phase !== 'idle'; i++) {
    clock.now += 250;
    await casino.tick(clock.now);
  }
  expect(['betting', 'idle']).toContain(t.phase);
}

describe('高級カジノのクラップス（サーバー）', () => {
  it('置いたチップをまとめて送ると 1 回だけ払う。シューターが投げ、戻る額は 1 人 1 回にまとめて入れる。動いたお金は台の勝ち負けと同じ', async () => {
    const money: Record<string, number> = { a: 50 * M, b: 50 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    for (const pid of ['a', 'b']) expect((await op(casino, pid, { k: 'sit' }, now)).ok).toBe(true);
    const t = tableOf(casino);
    expect(t.shooter).toBe(0);
    const ra = await bet(casino, 'a', { pass: 2 * M, field: M, p6: 6 * M }, now);
    expect(ra.ok, ra.reason).toBe(true);
    expect(ra.money).toBe(41 * M);
    expect(b.moves.filter((m) => m.pid === 'a')).toHaveLength(1);
    // 台に賭けが乗ったので、自動で投げる時計が動く
    expect(t.deadline).toBe(clock.now + CR.throwSec * 1000);
    expect((await bet(casino, 'b', { dpass: 3 * M }, now)).ok).toBe(true);
    // シューターでない人は投げられない
    expect((await throwOp(casino, 'b', now)).reason).toContain('あなたの番ではありません');
    expect((await throwOp(casino, 'a', now)).ok).toBe(true);
    expect(t).toMatchObject({ phase: 'rolling', thrower: 0, fx: { p: 0.7, a: 0.1 } });
    await landTo(casino, clock, [4, 4]);
    // 8: ポイント。フィールドは負け、プレイス 6 は休み。お金は動かない
    expect(t.point).toBe(8);
    expect(money.a).toBe(41 * M);
    expect((await bet(casino, 'a', { po: 4 * M, come: M }, now)).ok).toBe(true);
    expect((await throwOp(casino, 'a', now)).ok).toBe(true);
    await landTo(casino, clock, [3, 3]);
    // 6: プレイス 6 が当たる（7:6 で 7M。賭けは残る）、カムは 6 に動く
    expect(money.a).toBe(36 * M + 7 * M);
    expect(t.seats[0]!.bets).toEqual({ pass: 2 * M, p6: 6 * M, po: 4 * M, c6: M });
    expect((await throwOp(casino, 'a', now)).ok).toBe(true);
    await landTo(casino, clock, [2, 6]);
    // 8: ポイント成功。パス 2+2・オッズ 4+4.8 が戻る。ドントパスは負け
    expect(money.a).toBe(43 * M + 4 * M + 8.8 * M);
    expect(money.b).toBe(47 * M);
    expect(b.moves.filter((m) => m.pid === 'a' && m.delta > 0).map((m) => [m.key, m.delta])).toEqual([
      ['cr:gcr1:2:a:pay', 7 * M],
      ['cr:gcr1:3:a:pay', 12.8 * M],
    ]);
    expect(t.history).toEqual([
      [2, 6],
      [3, 3],
      [4, 4],
    ]);
    expect([t.point, t.shooter]).toEqual([null, 0]);
  });

  it('決まりに合わない賭け（1 か所 ¥100万 未満・カムアウトのカム・知らない所）とお金が足りない賭けは、払わずに断る。賭けがなければ投げられない', async () => {
    const money: Record<string, number> = { a: 5 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const now = () => 1_000_000;
    await casino.load(now());
    expect((await bet(casino, 'a', { pass: M }, now)).reason).toBe('席に座っていません');
    await op(casino, 'a', { k: 'sit' }, now);
    expect((await bet(casino, 'a', { pass: 500_000 }, now)).reason).toContain('パスラインは ¥1,000,000 から');
    expect((await bet(casino, 'a', { come: M }, now)).reason).toContain('ポイントが決まってから');
    expect((await bet(casino, 'a', { pass: 6 * M }, now)).reason).toBe('お金が足りません');
    expect((await throwOp(casino, 'a', now)).reason).toBe('だれかが賭けると投げられます');
    expect(b.moves).toEqual([]);
    expect(tableOf(casino).seats[0]!.bets).toEqual({});
    expect(tableOf(casino).deadline).toBe(0);
    // ほかのゲームの操作は断る
    expect((await op(casino, 'a', { k: 'sicbo', action: { k: 'clear' } }, now)).reason).toBe('クラップスにはありません');
  });

  it('投げる直前に置いたチップは、払ってから 1 回の操作で投げる。払えなければ投げない', async () => {
    const money: Record<string, number> = { a: 3 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    await casino.load(clock.now);
    await op(casino, 'a', { k: 'sit' }, () => clock.now);
    const bad = await throwOp(casino, 'a', () => clock.now, { pass: 4 * M });
    expect(bad.reason).toBe('お金が足りません');
    expect(tableOf(casino).phase).toBe('betting');
    const r = await throwOp(casino, 'a', () => clock.now, { pass: 2 * M });
    expect(r.ok, r.reason).toBe(true);
    expect(r.money).toBe(M);
    expect(tableOf(casino).phase).toBe('rolling');
    await landTo(casino, clock, [5, 6]);
    expect(money.a).toBe(5 * M);
  });

  it('取り消すと足した分を全部返し、下げるとプレイス・オッズを返す。立つと下げられる賭けを返し、決まっていない賭けは決まるまで続いて戻る額も入る', async () => {
    const money: Record<string, number> = { a: 20 * M, b: 20 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    await casino.load(clock.now);
    for (const pid of ['a', 'b']) await op(casino, pid, { k: 'sit' }, now);
    expect((await bet(casino, 'a', { pass: M, field: M }, now)).ok).toBe(true);
    expect((await op(casino, 'a', { k: 'craps', action: { k: 'clear' } }, now)).ok).toBe(true);
    expect(money.a).toBe(20 * M);
    expect(tableOf(casino).deadline).toBe(0);
    expect((await op(casino, 'a', { k: 'craps', action: { k: 'clear' } }, now)).reason).toBe('取り消す賭けがありません');
    await bet(casino, 'a', { pass: M }, now);
    await bet(casino, 'b', { pass: 2 * M }, now);
    await throwOp(casino, 'a', now);
    await landTo(casino, clock, [2, 3]);
    expect(tableOf(casino).point).toBe(5);
    await bet(casino, 'a', { p8: 2 * M, po: 2 * M }, now);
    expect(money.a).toBe(15 * M);
    expect((await op(casino, 'a', { k: 'craps', action: { k: 'down', spots: ['pass'] } }, now)).reason).toContain('決まるまで下げられません');
    expect((await op(casino, 'a', { k: 'craps', action: { k: 'down', spots: ['p8'] } }, now)).ok).toBe(true);
    expect(money.a).toBe(17 * M);
    // a が立つ: オッズは返し、パスライン（ポイント 5）は決まるまで続く。シューターは b に回る
    expect((await op(casino, 'a', { k: 'leave' }, now)).ok).toBe(true);
    expect(money.a).toBe(19 * M);
    const t = tableOf(casino);
    expect(t.seats[0]).toMatchObject({ leaving: true, bets: { pass: M } });
    expect(t.shooter).toBe(1);
    expect(casino.isSeated('a')).toBe(true);
    await throwOp(casino, 'b', now);
    await landTo(casino, clock, [1, 4]);
    expect(money.a).toBe(21 * M);
    expect(money.b).toBe(22 * M);
    expect(t.seats[0]).toBeNull();
    expect(casino.isSeated('a')).toBe(false);
  });

  it('払っている間に自動で投げた賭けは、置かずに返す。払っている間に同じ人が送った操作は断る', async () => {
    const money: Record<string, number> = { a: 10 * M, late: 10 * M };
    const clock = { now: 1_000_000 };
    let casino: UgCasino | null = null;
    let second: Promise<{ ok: boolean; reason?: string }> | null = null;
    const b = bank(money, async (pid) => {
      if (pid !== 'late' || !casino) return;
      second = op(casino, 'late', { k: 'craps', action: { k: 'clear' } }, () => clock.now);
      clock.now += CR.throwSec * 1000;
      await casino.tick(clock.now);
    });
    casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (const pid of ['a', 'late']) await op(casino, pid, { k: 'sit' }, () => clock.now);
    expect((await bet(casino, 'a', { pass: M }, () => clock.now)).ok).toBe(true);
    const r = await bet(casino, 'late', { dpass: M }, () => clock.now);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('投げるのに間に合いませんでした');
    expect((await second!).reason).toBe('前の操作を処理しています');
    const t = tableOf(casino);
    expect(t.phase).toBe('rolling');
    expect(t.seats[1]!.bets).toEqual({});
    expect(money.late).toBe(10 * M);
  });

  it('投げる前にサーバーが止まったら、その投げの前に足した分を返す（台に残る賭けは続く）。転がっている間に止まったら、決まった出目のまま一度だけ精算する', async () => {
    const storage = fakeStorage();
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    let casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (const pid of ['a', 'b']) await op(casino, pid, { k: 'sit' }, now);
    await bet(casino, 'a', { pass: 2 * M }, now);
    await throwOp(casino, 'a', now);
    await landTo(casino, clock, [2, 2]);
    await bet(casino, 'a', { po: 4 * M }, now);
    expect(money.a).toBe(4 * M);
    await casino.save();
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    // オッズは返し、パスライン（ポイント 4）は残る
    expect(money.a).toBe(8 * M);
    expect(tableOf(casino).seats[0]!.bets).toEqual({ pass: 2 * M });
    expect(tableOf(casino).point).toBe(4);
    casino.away('a', false, clock.now);
    casino.away('b', false, clock.now);
    await bet(casino, 'b', { field: M }, now);
    clock.now += 250;
    await casino.tick(clock.now);
    // 投げただけでは書かない（お金はまだ動いていない）。止まって戻ったら、投げる前に戻ってフィールドを返す
    const puts = storage.puts;
    await throwOp(casino, 'a', now);
    clock.now += 250;
    await casino.tick(clock.now);
    expect(storage.puts).toBe(puts);
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    expect(money.b).toBe(10 * M);
    expect(tableOf(casino).phase).toBe('betting');
    casino.away('a', false, clock.now);
    casino.away('b', false, clock.now);
    // 転がっている間に保存されていた（席を立つ人がいた など）: 戻ったら決まった出目で精算する
    await bet(casino, 'b', { field: M }, now);
    await throwOp(casino, 'a', now);
    const t = tableOf(casino);
    t.dice = [2, 2];
    (casino as any).dirty = true;
    (casino as any).lastSig = '';
    await casino.save();
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    expect(tableOf(casino).phase).toBe('rolling');
    for (let i = 0; i < 80; i++) {
      clock.now += 250;
      await casino.tick(clock.now);
    }
    // 4: ポイント成功（パス 2+2）、フィールド 2 倍
    expect(money.a).toBe(12 * M);
    expect(money.b).toBe(11 * M);
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (let i = 0; i < 40; i++) {
      clock.now += 250;
      await casino.tick(clock.now);
    }
    expect(money.a).toBe(12 * M);
    expect(b.moves.filter((m) => m.key.endsWith(':pay') && m.pid === 'a')).toHaveLength(1);
  });

  it('収支は 1 投ごとに決まった分だけ数え、地下 2 階の ¥10億 以上の勝ちは大当たり（MEGA WIN）として一度だけ知らせる', async () => {
    const storage = fakeStorage();
    const money: Record<string, number> = { a: 2000 * M };
    const wins: BigWin[] = [];
    const b = bank(money);
    const casino = new UgCasino(storage as unknown as DurableObjectStorage, { ...b.hooks, onBigWin: (w) => wins.push(w) });
    const clock = { now: Date.now() };
    const now = () => clock.now;
    await casino.load(clock.now);
    await op(casino, 'a', { k: 'sit' }, now);
    await bet(casino, 'a', { pass: 500 * M }, now);
    await throwOp(casino, 'a', now);
    await landTo(casino, clock, [2, 2]);
    await bet(casino, 'a', { po: 1000 * M }, now);
    await throwOp(casino, 'a', now);
    await landTo(casino, clock, [1, 3]);
    await Promise.resolve();
    // ポイント 4 の成功: パス +500M・オッズ 2:1 で +2,000M
    expect(money.a).toBe(2000 * M + 2500 * M);
    expect(wins).toHaveLength(1);
    expect(wins[0]).toMatchObject({ k: 'mega', pid: 'a', game: 'craps', tb: 'gcr1', yen: 2500 * M, lv: 2 });
    await op(casino, 'a', { k: 'leave' }, now);
    await casino.tick(clock.now + 250);
    const row = storage.data.get('cs:a') as { net: number; games: number; bestG: string };
    expect(row.net).toBe(2500 * M);
    expect(row.games).toBe(2);
    expect(row.bestG).toBe('craps');
  });

  it('通信の形（ここで確かめる）: 知らない所・正しくない額・重なった所・投げ方の数でないものは断る。投げ方は null（自動と同じ）でもよい', () => {
    expect(parseTableOp({ k: 'craps', action: { k: 'bet', bets: { pass: M, p6: 2 * M } } })).toEqual({ k: 'craps', action: { k: 'bet', bets: { pass: M, p6: 2 * M } } });
    expect(parseTableOp({ k: 'craps', action: { k: 'bet', bets: { hard8: M } } })).toBeNull();
    expect(parseTableOp({ k: 'craps', action: { k: 'bet', bets: { pass: 1.5 } } })).toBeNull();
    expect(parseTableOp({ k: 'craps', action: { k: 'bet', bets: {} } })).toBeNull();
    expect(parseTableOp({ k: 'craps', action: { k: 'clear' } })).toEqual({ k: 'craps', action: { k: 'clear' } });
    expect(parseTableOp({ k: 'craps', action: { k: 'down', spots: ['p6', 'po'] } })).toEqual({ k: 'craps', action: { k: 'down', spots: ['p6', 'po'] } });
    expect(parseTableOp({ k: 'craps', action: { k: 'down', spots: ['p6', 'p6'] } })).toBeNull();
    expect(parseTableOp({ k: 'craps', action: { k: 'down', spots: [] } })).toBeNull();
    expect(parseTableOp({ k: 'craps', action: { k: 'down', spots: ['x'] } })).toBeNull();
    expect(parseTableOp({ k: 'craps', action: { k: 'throw', fx: { p: 0.5, a: -0.2 } } })).toEqual({ k: 'craps', action: { k: 'throw', fx: { p: 0.5, a: -0.2 } } });
    expect(parseTableOp({ k: 'craps', action: { k: 'throw', fx: null } })).toEqual({ k: 'craps', action: { k: 'throw', fx: null } });
    expect(parseTableOp({ k: 'craps', action: { k: 'throw', fx: { p: 'x', a: 0 } } })).toBeNull();
    expect(parseTableOp({ k: 'craps', action: { k: 'throw', fx: { p: Number.NaN, a: 0 } } })).toBeNull();
    expect(parseTableOp({ k: 'craps', action: { k: 'throw', fx: null, bets: { field: M } } })).toEqual({ k: 'craps', action: { k: 'throw', fx: null, bets: { field: M } } });
    expect(parseTableOp({ k: 'craps', action: { k: 'throw', fx: null, bets: { field: -1 } } })).toBeNull();
    expect(parseTableOp({ k: 'craps', action: { k: 'roll' } })).toBeNull();
    expect(parseTableOp({ k: 'craps' })).toBeNull();
  });
});
