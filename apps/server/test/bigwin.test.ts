// 統合カジノ G3（2026-12-11）: 大当たりの通知（地下の DO）。
// - 地下 1 階のゲームは 1 回の純粋な勝ちが ¥1億 以上で通知する（地下 2 階は ¥10億 以上。core の試験）
// - 地下の全員に一度だけ（サーバーが止まって戻っても、同じ勝負をもう一度知らせない）
// - 最近の大当たりは `bw` に残し、書くのは大当たりの時だけ
// - スロットのジャックポットは今までどおり jackpot で知らせ、最近の大当たりにも残す
import { type BigWin, type BjTable, type SlotMachine } from '@jiro/core';
import { describe, expect, it } from 'vitest';
import { UgCasino } from '../src/ug-casino';

/* eslint-disable @typescript-eslint/no-explicit-any */
function fakeStorage() {
  const data = new Map<string, unknown>();
  const s = {
    data,
    bwWrites: 0,
    async get(k: string) {
      return data.get(k);
    },
    async put(k: string | Record<string, unknown>, v?: unknown) {
      if (typeof k === 'string') {
        if (k === 'bw') s.bwWrites += 1;
        data.set(k, JSON.parse(JSON.stringify(v)));
      } else for (const [kk, vv] of Object.entries(k)) data.set(kk, JSON.parse(JSON.stringify(vv)));
    },
    async list(o: { prefix: string }) {
      return new Map([...data].filter(([k]) => k.startsWith(o.prefix)));
    },
  };
  return s;
}

function casinoWith(storage: ReturnType<typeof fakeStorage>, wallet: Record<string, number>, wins: BigWin[], jps: string[] = []) {
  return new UgCasino(storage as unknown as DurableObjectStorage, {
    money: async (pid, delta) => {
      wallet[pid] = (wallet[pid] ?? 0) + delta;
      return { ok: true, money: wallet[pid] };
    },
    onTable() {},
    onMoney() {},
    onUnseat() {},
    onBigWin: (w) => wins.push(w),
    onJackpot: (name, coins) => jps.push(`${name}:${coins}`),
  });
}

/** ブラックジャックの 1 勝負（あなた 10 9・ディーラー 10 7 なら勝ち。逆なら負け） */
async function bjRound(casino: UgCasino, clock: { now: number }, bet: number, win: boolean): Promise<void> {
  const op = (o: any) => casino.op('a', 'A社', 'c-a', `r${Math.random()}`, 'bj2', o, () => clock.now, true);
  const t = (casino as any).recs.get('bj2').t as BjTable;
  for (let i = 0; i < 60 && t.phase !== 'betting' && t.phase !== 'idle'; i++) {
    clock.now += 250;
    await casino.tick(clock.now);
  }
  expect((await op({ k: 'bet', amount: bet })).ok).toBe(true);
  t.shoe = [...new Array(100).fill(6), ...(win ? [6, 8, 9, 9] : [8, 6, 9, 9])];
  for (let i = 0; i < 8 && t.phase !== 'playing'; i++) {
    clock.now += 250;
    await casino.tick(clock.now);
  }
  expect((await op({ k: 'act', action: 'stand' })).ok).toBe(true);
  for (let i = 0; i < 60 && t.phase !== 'settle'; i++) {
    clock.now += 250;
    await casino.tick(clock.now);
  }
  expect(t.phase).toBe('settle');
  clock.now += 250;
  await casino.tick(clock.now);
}

describe('大当たりの通知（地下の DO）', () => {
  it('地下1階のブラックジャックで 1億勝つと BIG WIN を一度だけ知らせて残す。止まって戻っても知らせ直さない。1億に届かない勝ち・負けは知らせない', async () => {
    const storage = fakeStorage();
    const wallet: Record<string, number> = { a: 0 };
    const wins: BigWin[] = [];
    const clock = { now: Date.now() };
    let casino = casinoWith(storage, wallet, wins);
    await casino.load(clock.now);
    expect((await casino.op('a', 'A社', 'c-a', 's1', 'bj2', { k: 'sit' }, () => clock.now, true)).ok).toBe(true);
    // 9,999万円の勝ち: 知らせない
    await bjRound(casino, clock, 99_990_000, true);
    expect(wins).toEqual([]);
    // 1億円の勝ち: BIG WIN
    await bjRound(casino, clock, 100_000_000, true);
    await Promise.resolve();
    expect(wins).toHaveLength(1);
    expect(wins[0]).toMatchObject({ k: 'big', pid: 'a', name: 'A社', game: 'blackjack', tb: 'bj2', yen: 100_000_000, lv: 1 });
    expect(storage.bwWrites).toBe(1);
    expect((storage.data.get('bw') as BigWin[]).map((w) => w.id)).toEqual([wins[0]!.id]);
    expect(await casino.recentWins()).toEqual([wins[0]]);
    // 精算を見せている間にサーバーが止まった → 戻っても知らせ直さない
    casino = casinoWith(storage, wallet, wins);
    await casino.load(clock.now);
    for (let i = 0; i < 4; i++) {
      clock.now += 250;
      await casino.tick(clock.now);
    }
    expect(wins).toHaveLength(1);
    expect(storage.bwWrites).toBe(1);
    // 新しいサーバーも最近の大当たりを読める（読むのは 1 回）
    expect((await casino.recentWins(5)).map((w) => w.yen)).toEqual([100_000_000]);
    // 負け: 知らせない
    await bjRound(casino, clock, 200_000_000, false);
    expect(wins).toHaveLength(1);
    expect(storage.bwWrites).toBe(1);
  });

  it('スロットのジャックポットは jackpot で知らせ（大当たりの知らせは出さない）、最近の大当たりに JIRO JACKPOT として残す', async () => {
    const storage = fakeStorage();
    const wallet: Record<string, number> = { s: 1_000_000 };
    const wins: BigWin[] = [];
    const jps: string[] = [];
    const casino = casinoWith(storage, wallet, wins, jps);
    const now = Date.now();
    await casino.load(now);
    expect((await casino.op('s', 'S社', 'c-s', 's1', 'sl1', { k: 'sit', amount: 10_000 }, () => now, true)).ok).toBe(true);
    const rec = (casino as any).recs.get('sl1') as { t: SlotMachine };
    (casino as any).jp.last = { name: 'S社', coins: 23_456, at: now, machine: 'sl1' };
    (casino as any).slotEnded(rec, { jp: 23_456 }, now);
    await new Promise((r) => setTimeout(r, 0));
    expect(jps).toEqual(['S社:23456']);
    expect(wins).toEqual([]);
    const list = await casino.recentWins();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ k: 'jp', pid: 's', name: 'S社', game: 'slot', tb: 'sl1', yen: 2_345_600, lv: 1 });
    expect(storage.bwWrites).toBe(1);
  });
});
