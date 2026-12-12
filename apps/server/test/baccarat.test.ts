// 高級カジノのバカラ（統合カジノ G6 2026-12-11）: 置いたチップをまとめて送ると 1 回だけ払う（鍵はサーバーが作る）。
// カードは締め切りで配って保存し、賭けた人が全員「開けた」と送れば時間を待たずに次へ。配当は 1 人 1 回。取り消し・立つと返す。
// 締め切りの前に止まったら全額返し、配ったあとに止まったら、そのカードのまま一度だけ精算する。収支・大当たりにも数える
import { BC, newShoe, type BcTable, type BigWin } from '@jiro/core';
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

function tableOf(casino: UgCasino): BcTable {
  return (casino as any).recs.get('gbc1').t as BcTable;
}

const op = (casino: UgCasino, pid: string, o: any, now: () => number) => casino.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random().toString(36).slice(2)}`, 'gbc1', o, now, true);
const bet = (casino: UgCasino, pid: string, bets: Record<string, number>, now: () => number) => op(casino, pid, { k: 'baccarat', action: { k: 'bet', bets } }, now);

/** 点 v のカード（♠。0 は 10） */
const card = (v: number) => (v === 0 ? 9 : v - 1);

/** 次に配るカードを点で決める（P1・B1・P2・B2・P3・B3 の順） */
function stack(t: BcTable, values: number[]): void {
  t.shoe = [...newShoe(() => 0, BC.decks).slice(0, 300), ...values.map(card).reverse()];
}

async function run(casino: UgCasino, clock: { now: number }, until: (t: BcTable) => boolean, max = 400): Promise<void> {
  const t = tableOf(casino);
  for (let i = 0; i < max && !until(t); i++) {
    clock.now += 250;
    await casino.tick(clock.now);
  }
  expect(until(t)).toBe(true);
}

describe('高級カジノのバカラ（サーバー）', () => {
  it('置いたチップをまとめて送ると 1 回だけ払う。全員が開けたら時間を待たずに次へ。配当は 1 人 1 回で、動いたお金は台の勝ち負けと同じ', async () => {
    const money: Record<string, number> = { a: 50 * M, b: 50 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const clock = { now: 1_000_000 };
    await casino.load(clock.now);
    for (const pid of ['a', 'b']) expect((await op(casino, pid, { k: 'sit' }, () => clock.now)).ok).toBe(true);
    const t = tableOf(casino);
    // P 2+3=5 は引く（6）、B 3+3=6 は 6 なので引く（1）→ P 1・B 7: バンカーの勝ち
    stack(t, [2, 3, 3, 3, 6, 1]);
    const ra = await bet(casino, 'a', { banker: 4 * M, tie: 500_000 }, () => clock.now);
    expect(ra.ok, ra.reason).toBe(true);
    expect(ra.money).toBe(50 * M - 4_500_000);
    expect(b.moves.filter((m) => m.pid === 'a')).toHaveLength(1);
    expect(t.deadline).toBe(clock.now + BC.betSec * 1000);
    expect((await bet(casino, 'b', { player: 2 * M }, () => clock.now)).ok).toBe(true);
    // 全員が賭けたので締め切って配る
    await run(casino, clock, (x) => x.phase === 'deal');
    const dealAt = clock.now;
    // 開けた合図（段階 1）。両方開けても、配る動きの間は進まない
    expect((await op(casino, 'a', { k: 'baccarat', action: { k: 'open', stage: 1 } }, () => clock.now)).ok).toBe(true);
    expect((await op(casino, 'b', { k: 'baccarat', action: { k: 'open', stage: 1 } }, () => clock.now)).ok).toBe(true);
    await run(casino, clock, (x) => x.phase === 'third');
    expect(clock.now - dealAt).toBeLessThan(BC.dealMs + 500);
    for (const pid of ['a', 'b']) await op(casino, pid, { k: 'baccarat', action: { k: 'open', stage: 2 } }, () => clock.now);
    await run(casino, clock, (x) => x.phase === 'settle');
    clock.now += 250;
    await casino.tick(clock.now);
    // バンカー 1.95 倍（タイは負け）。b はプレイヤーで負け
    expect(money.a).toBe(50 * M - 4_500_000 + 7_800_000);
    expect(money.b).toBe(48 * M);
    expect(b.moves.filter((m) => m.delta > 0)).toEqual([{ pid: 'a', delta: 7_800_000, key: 'bc:gbc1:1:a:pay' }]);
    expect(t.roads).toBe('B17');
  });

  it('決まりに合わない賭け（最低額・両賭け・知らない所）とお金が足りない賭けは、払わずに断る', async () => {
    const money: Record<string, number> = { a: 5 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const now = 1_000_000;
    await casino.load(now);
    expect((await bet(casino, 'a', { player: M }, () => now)).reason).toBe('席に座っていません');
    await op(casino, 'a', { k: 'sit' }, () => now);
    expect((await bet(casino, 'a', { player: 900_000 }, () => now)).reason).toBe('プレイヤーは ¥1,000,000 からです');
    expect((await bet(casino, 'a', { tie: 50_000 }, () => now)).reason).toBe('タイは ¥100,000 からです');
    expect((await bet(casino, 'a', { player: M, banker: M }, () => now)).reason).toBe('プレイヤーとバンカーの両方には賭けられません');
    expect((await bet(casino, 'a', { banker: 6 * M }, () => now)).reason).toBe('お金が足りません');
    expect(b.moves).toEqual([]);
    expect(tableOf(casino).deadline).toBe(0);
    // 開けた合図は、賭けていない・配っていないときは何もしない（お金も動かない）
    expect((await op(casino, 'a', { k: 'baccarat', action: { k: 'open', stage: 1 } }, () => now)).ok).toBe(true);
    expect(tableOf(casino).seats[0]!.opened).toBe(0);
  });

  it('足して送れる（両賭けになる足し方は断る）・締め切りの前なら取り消して全部返す。賭けの段階で立つと返す', async () => {
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    const now = 1_000_000;
    await casino.load(now);
    for (const pid of ['a', 'b']) await op(casino, pid, { k: 'sit' }, () => now);
    expect((await bet(casino, 'a', { player: M }, () => now)).ok).toBe(true);
    expect((await bet(casino, 'a', { player: M, tie: 100_000 }, () => now)).ok).toBe(true);
    expect((await bet(casino, 'a', { banker: M }, () => now)).reason).toBe('プレイヤーとバンカーの両方には賭けられません');
    expect(money.a).toBe(7_900_000);
    expect(tableOf(casino).seats[0]!.bets).toEqual({ player: 2 * M, tie: 100_000 });
    expect((await op(casino, 'a', { k: 'baccarat', action: { k: 'clear' } }, () => now)).ok).toBe(true);
    expect(money.a).toBe(10 * M);
    expect(tableOf(casino).deadline).toBe(0);
    expect((await op(casino, 'a', { k: 'baccarat', action: { k: 'clear' } }, () => now)).reason).toBe('取り消す賭けがありません');
    expect((await bet(casino, 'b', { banker: 2 * M }, () => now)).ok).toBe(true);
    expect((await op(casino, 'b', { k: 'leave' }, () => now)).ok).toBe(true);
    expect(money.b).toBe(10 * M);
    expect(tableOf(casino).seats[1]).toBeNull();
  });

  it('払っている間に締め切った賭けは、置かずに返す。払っている間に同じ人が送った取り消しは断る', async () => {
    const money: Record<string, number> = { a: 10 * M, late: 10 * M };
    const clock = { now: 1_000_000 };
    let casino: UgCasino | null = null;
    let second: Promise<{ ok: boolean; reason?: string }> | null = null;
    const b = bank(money, async (pid) => {
      if (pid !== 'late' || !casino) return;
      second = op(casino, 'late', { k: 'baccarat', action: { k: 'clear' } }, () => clock.now);
      clock.now += BC.betSec * 1000;
      await casino.tick(clock.now);
    });
    casino = new UgCasino(fakeStorage() as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (const pid of ['a', 'late']) await op(casino, pid, { k: 'sit' }, () => clock.now);
    expect((await bet(casino, 'a', { banker: M }, () => clock.now)).ok).toBe(true);
    const r = await bet(casino, 'late', { player: M }, () => clock.now);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('締め切りに間に合いませんでした');
    expect((await second!).reason).toBe('前の賭けを処理しています');
    const t = tableOf(casino);
    expect(t.phase).toBe('deal');
    expect(t.seats[1]!.staked).toBe(0);
    expect(money.late).toBe(10 * M);
  });

  it('締め切りの前にサーバーが止まったら全額返す。配ったあと（絞っている間）に止まったら、決まったカードのまま一度だけ精算する', async () => {
    const storage = fakeStorage();
    const money: Record<string, number> = { a: 10 * M, b: 10 * M };
    const b = bank(money);
    const clock = { now: 1_000_000 };
    let casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (const pid of ['a', 'b']) await op(casino, pid, { k: 'sit' }, () => clock.now);
    await bet(casino, 'a', { player: 2 * M }, () => clock.now);
    expect(money.a).toBe(8 * M);
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    expect(money.a).toBe(10 * M);
    expect(tableOf(casino).seats[0]!.staked).toBe(0);
    casino.away('a', false, clock.now);
    casino.away('b', false, clock.now);
    // P 4+4=8 のナチュラル・B 0: プレイヤーの勝ち
    stack(tableOf(casino), [4, 5, 4, 5]);
    await bet(casino, 'a', { player: M }, () => clock.now);
    await bet(casino, 'b', { banker: M }, () => clock.now);
    clock.now += 250;
    await casino.tick(clock.now);
    expect(tableOf(casino).phase).toBe('deal');
    // 配ったカードは保存してある（締め切りで書く）
    const saved = storage.data.get('casino') as { tables: Record<string, { t: BcTable }> };
    expect(saved.tables.gbc1!.t.player).toEqual([card(4), card(4)]);
    // 絞っている間に止まって戻る: 返さずに、そのカードで精算する
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    expect(money.a).toBe(9 * M);
    expect(tableOf(casino).phase).toBe('deal');
    await run(casino, clock, (x) => x.phase !== 'deal' && x.payouts.length === 0);
    expect(money.a).toBe(9 * M + 2 * M);
    expect(money.b).toBe(9 * M);
    expect(tableOf(casino).roads).toBe('P80');
    // もう一度止まって戻っても、二重に払わない
    casino = new UgCasino(storage as unknown as DurableObjectStorage, b.hooks);
    await casino.load(clock.now);
    for (let i = 0; i < 40; i++) {
      clock.now += 250;
      await casino.tick(clock.now);
    }
    expect(money.a).toBe(11 * M);
    expect(b.moves.filter((m) => m.key.endsWith(':pay'))).toHaveLength(1);
  });

  it('収支に 1 勝負ずつ数え、地下 2 階の ¥10億 以上の勝ちは大当たり（MEGA WIN）として一度だけ知らせる', async () => {
    const storage = fakeStorage();
    const money: Record<string, number> = { a: 300 * M };
    const wins: BigWin[] = [];
    const b = bank(money);
    const casino = new UgCasino(storage as unknown as DurableObjectStorage, { ...b.hooks, onBigWin: (w) => wins.push(w) });
    const clock = { now: Date.now() };
    await casino.load(clock.now);
    await op(casino, 'a', { k: 'sit' }, () => clock.now);
    // P 0+0=0 は引く（4）、B 2+3=5 は 4 なので引く（9）→ 4 対 4 のタイ
    stack(tableOf(casino), [0, 2, 0, 3, 4, 9]);
    await bet(casino, 'a', { tie: 200 * M }, () => clock.now);
    await run(casino, clock, (x) => x.phase === 'settle');
    clock.now += 250;
    await casino.tick(clock.now);
    await Promise.resolve();
    expect(money.a).toBe(100 * M + 1800 * M);
    expect(wins).toHaveLength(1);
    expect(wins[0]).toMatchObject({ k: 'mega', pid: 'a', game: 'baccarat', tb: 'gbc1', yen: 1600 * M, lv: 2 });
    await op(casino, 'a', { k: 'leave' }, () => clock.now);
    await casino.tick(clock.now + 250);
    const row = storage.data.get('cs:a') as { net: number; games: number; bestG: string };
    expect(row.net).toBe(1600 * M);
    expect(row.games).toBe(1);
    expect(row.bestG).toBe('baccarat');
  });
});
