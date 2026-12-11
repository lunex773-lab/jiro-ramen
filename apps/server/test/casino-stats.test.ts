// 統合カジノ G2（2026-12-11）: カジノの収支の記録（地下の DO）。
// - 確定した勝負だけを数える（ポーカーの持ち込み・スロットのコインの購入は負けに数えない。立つときの戻しも二重に数えない）
// - 地下のサーバーが止まって戻っても、数えた勝負をもう一度数えない（台の印を台と一緒に保存する）
// - 記録の書き込みは遊んでいる間 30 秒ごとにまとめ、席を立ったらすぐ書く（無料枠）。読むのは最初の 1 回だけ
import { CSTAT, SLOT, type BjTable, type HeTable, type SlotMachine } from '@jiro/core';
import { describe, expect, it } from 'vitest';
import { UgCasino } from '../src/ug-casino';

/* eslint-disable @typescript-eslint/no-explicit-any */
function fakeStorage() {
  const data = new Map<string, unknown>();
  const s = {
    data,
    statWrites: 0,
    lists: 0,
    async get(k: string) {
      return data.get(k);
    },
    async put(k: string | Record<string, unknown>, v?: unknown) {
      if (typeof k === 'string') data.set(k, JSON.parse(JSON.stringify(v)));
      else
        for (const [kk, vv] of Object.entries(k)) {
          if (kk.startsWith('cs:')) s.statWrites += 1;
          data.set(kk, JSON.parse(JSON.stringify(vv)));
        }
    },
    async list(o: { prefix: string }) {
      s.lists += 1;
      return new Map([...data].filter(([k]) => k.startsWith(o.prefix)));
    },
  };
  return s;
}

function casinoWith(storage: ReturnType<typeof fakeStorage>, wallet: Record<string, number>) {
  return new UgCasino(storage as unknown as DurableObjectStorage, {
    money: async (pid, delta) => {
      wallet[pid] = (wallet[pid] ?? 0) + delta;
      return { ok: true, money: wallet[pid] };
    },
    onTable() {},
    onMoney() {},
    onUnseat() {},
  });
}

describe('カジノの収支の記録（地下の DO）', () => {
  it('ブラックジャック: 精算で数える。止まって戻っても同じ勝負は数えない。立つとすぐ書く', async () => {
    const storage = fakeStorage();
    const wallet: Record<string, number> = { a: 0 };
    let casino = casinoWith(storage, wallet);
    let now = Date.now();
    await casino.load(now);
    const op = (c: UgCasino, o: any) => c.op('a', 'A社', 'c-a', `r${Math.random()}`, 'bj1', o, () => now, true);
    expect((await op(casino, { k: 'sit' })).ok).toBe(true);
    expect((await op(casino, { k: 'bet', amount: 1000 })).ok).toBe(true);
    const t = (casino as any).recs.get('bj1').t as BjTable;
    // あなた 10 9（19）・ディーラー 10 7（17）
    t.shoe = [...new Array(100).fill(6), 6, 8, 9, 9];
    for (let i = 0; i < 8 && t.phase !== 'playing'; i++) {
      now += 250;
      await casino.tick(now);
    }
    expect((await op(casino, { k: 'act', action: 'stand' })).ok).toBe(true);
    for (let i = 0; i < 60 && t.phase !== 'settle'; i++) {
      now += 250;
      await casino.tick(now);
    }
    expect(t.phase).toBe('settle');
    now += 250;
    await casino.tick(now);
    expect(wallet.a).toBe(1000);
    // 遊んでいる間はまだ書かない（30 秒ごと）
    expect(storage.statWrites).toBe(0);
    expect((await casino.rank('week', 'a', now)).rows).toEqual([{ rank: 1, name: 'A社', net: 1000, games: 1, me: true }]);
    // 精算を見せている間にサーバーが止まった → 戻っても同じ勝負は数えない（台の印が保存されている）
    casino = casinoWith(storage, wallet);
    await casino.load(now);
    for (let i = 0; i < 4; i++) {
      now += 250;
      await casino.tick(now);
    }
    // 前のサーバーのメモリにあった記録は消えた（書く前だった）が、二重には数えない
    expect((await casino.me('a', 'A社', now)).games).toBe(0);
    // 次の勝負（負け: あなた 10 7・ディーラー 10 9）
    const t2 = (casino as any).recs.get('bj1').t as BjTable;
    for (let i = 0; i < 40 && t2.phase !== 'betting'; i++) {
      now += 250;
      await casino.tick(now);
    }
    expect((await op(casino, { k: 'bet', amount: 3000 })).ok).toBe(true);
    t2.shoe = [...new Array(100).fill(6), 8, 6, 9, 9];
    for (let i = 0; i < 8 && t2.phase !== 'playing'; i++) {
      now += 250;
      await casino.tick(now);
    }
    expect((await op(casino, { k: 'act', action: 'stand' })).ok).toBe(true);
    for (let i = 0; i < 60 && t2.phase !== 'settle'; i++) {
      now += 250;
      await casino.tick(now);
    }
    // 席を立つ（勝負の終わりで立つ）→ 勝負がなくなったらすぐ書く
    expect((await op(casino, { k: 'leave' })).ok).toBe(true);
    for (let i = 0; i < 40 && (i < 2 || t2.seats.some((s) => s)); i++) {
      now += 250;
      await casino.tick(now);
    }
    expect(t2.seats.every((s) => !s)).toBe(true);
    expect(storage.statWrites).toBe(1);
    expect(storage.data.get('cs:a')).toMatchObject({ pid: 'a', name: 'A社', net: -3000, games: 1, wNet: -3000 });
    expect(wallet.a).toBe(-2000);
    // 記録を読むのはサーバーが起きるごとに 1 回だけ（2 回起きた）
    expect(storage.lists).toBe(2);
  });

  it('ポーカー: 持ち込みは負けに数えない。手の終わりごとに出した額と取った額の差。立つときのチップの戻しは数えない', async () => {
    const storage = fakeStorage();
    const wallet: Record<string, number> = {};
    const casino = casinoWith(storage, wallet);
    let now = Date.now();
    await casino.load(now);
    const op = (pid: string, o: any) => casino.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random()}`, 'pk1', o, () => now, true);
    const t = (casino as any).recs.get('pk1').t as HeTable;
    const buyIn = t.bb * 50;
    expect((await op('a', { k: 'sit', amount: buyIn })).ok).toBe(true);
    expect((await op('b', { k: 'sit', amount: buyIn })).ok).toBe(true);
    await casino.flushStats(now, true);
    expect((await casino.rank('life', 'a', now)).total).toBe(0);
    for (let i = 0; i < 40 && t.phase === 'waiting'; i++) {
      now += 250;
      await casino.tick(now);
    }
    // 先に動く人が降りる
    const first = t.seats[t.toAct!]!.pid;
    expect((await op(first, { k: 'act', action: 'fold' })).ok).toBe(true);
    const r = await casino.rank('week', 'a', now);
    expect(r.rows.map((x) => x.net).sort((x, y) => x - y)).toEqual([-t.sb, t.sb]);
    // 2 人とも立つ（チップは会社に戻る）→ 収支は変わらない
    expect((await op('a', { k: 'leave' })).ok).toBe(true);
    expect((await op('b', { k: 'leave' })).ok).toBe(true);
    for (let i = 0; i < 60 && t.seats.some((s) => s); i++) {
      now += 250;
      await casino.tick(now);
    }
    expect(wallet.a! + wallet.b!).toBe(0);
    const life = await casino.rank('life', 'a', now);
    expect(life.rows.map((x) => [x.name, x.net])).toEqual(
      expect.arrayContaining([
        [first.toUpperCase(), -t.sb],
        [first === 'a' ? 'B' : 'A', t.sb],
      ]),
    );
    expect(life.rows.reduce((a2, x) => a2 + x.games, 0)).toBe(2);
    // 各人の収支 = 会社のお金の増減
    for (const p of ['a', 'b']) expect((await casino.me(p, p.toUpperCase(), now)).net).toBe(wallet[p]);
  });

  it('スロット: 座ってから立つまでを 1 件にし、買ったコインと戻したコインの差（追加で買った分も）。回した数をゲームの数に', async () => {
    const storage = fakeStorage();
    const wallet: Record<string, number> = {};
    const casino = casinoWith(storage, wallet);
    let now = Date.now();
    await casino.load(now);
    const id = 'sl1';
    const op = (o: any) => casino.op('a', 'A', 'c-a', `r${Math.random()}`, id, o, () => now, true);
    expect((await op({ k: 'sit', amount: 10_000 })).ok, 'sit').toBe(true);
    expect((await op({ k: 'add', amount: 3_000 })).ok, 'add').toBe(true);
    const m = (casino as any).recs.get(id).t as SlotMachine;
    let spins = 0;
    for (let g = 0; g < 12; g++) {
      now += 5000;
      const r = await op({ k: 'slot', action: { k: 'spin' } });
      if (!r.ok) continue;
      spins += 1;
      for (let reel = 0; reel < 3; reel++) {
        now += 300;
        await op({ k: 'slot', action: { k: 'stop', reel, press: 0 } });
      }
    }
    expect(spins).toBeGreaterThan(5);
    expect(m.seat!.spins).toBe(spins);
    // まだ立っていないので数えない
    expect((await casino.rank('week', 'a', now)).total).toBe(0);
    expect((await op({ k: 'leave' })).ok).toBe(true);
    for (let i = 0; i < 8; i++) {
      now += 250;
      await casino.tick(now);
    }
    const me = await casino.me('a', 'A', now);
    expect(me.net).toBe(wallet.a);
    expect(me.games).toBe(spins);
    expect(me.hist).toEqual([expect.objectContaining({ g: 'slot', tb: id, n: spins, net: wallet.a })]);
    expect(Math.abs(wallet.a!) % SLOT.coinYen).toBe(0);
    expect(storage.statWrites).toBe(1);
  });

  it('VIP の入場料・地下 2 階の訪問はすぐ書き、ゲームの収支には入れない。地下 2 階の訪問は初めての 1 回だけ書く', async () => {
    const storage = fakeStorage();
    const casino = casinoWith(storage, {});
    const now = Date.now();
    await casino.load(now);
    await casino.noteVisit('v', 'V社', now);
    await casino.noteVisit('v', 'V社', now + 1000);
    expect(storage.statWrites).toBe(1);
    await casino.noteFee('v', 'V社', 100_000_000, now + 2000);
    expect(storage.statWrites).toBe(2);
    const me = await casino.me('v', 'V社', now + 3000);
    expect([me.fee, me.feeN, me.vipToday, me.b2, me.net]).toEqual([100_000_000, 1, true, true, 0]);
    expect((await casino.rank('life', 'v', now)).total).toBe(0);
    // 名前が変わったら、記録の名前もそろえる（集計はプレイヤー ID のまま）
    await casino.me('v', '新V社', now + 4000);
    expect(storage.data.get('cs:v')).toMatchObject({ name: '新V社', fee: 100_000_000 });
    // 入ったときの知らせ用（統合カジノ G3）: 行ったことがあるか。記録を全部読んでいない別の起動でも、その人の 1 行だけで答える
    expect([await casino.visitedB2('v'), await casino.visitedB2('nobody')]).toEqual([true, false]);
    const fresh = casinoWith(storage, {});
    await fresh.load(now);
    expect([await fresh.visitedB2('v'), await fresh.visitedB2('nobody')]).toEqual([true, false]);
  });

  it('遊び続けている間は、記録の書き込みを 30 秒に 1 回までにまとめる', async () => {
    const storage = fakeStorage();
    const wallet: Record<string, number> = {};
    const casino = casinoWith(storage, wallet);
    let now = Date.now();
    await casino.load(now);
    const op = (o: any) => casino.op('a', 'A', 'c-a', `r${Math.random()}`, 'bj1', o, () => now, true);
    expect((await op({ k: 'sit' })).ok).toBe(true);
    const t = (casino as any).recs.get('bj1').t as BjTable;
    let rounds = 0;
    const start = now;
    let last = -1;
    // 3 分遊ぶ（毎回すぐ賭け、時間切れでスタンド）
    while (now - start < 180_000) {
      if (t.phase === 'betting' && t.seats[0]!.bet === 0) await op({ k: 'bet', amount: 1000 });
      if (t.phase === 'settle' && t.round !== last) {
        last = t.round;
        rounds += 1;
      }
      now += 250;
      await casino.tick(now);
    }
    expect(rounds).toBeGreaterThan(3);
    expect(storage.statWrites).toBeLessThanOrEqual(Math.ceil(180_000 / CSTAT.flushMs) + 1);
    expect(storage.statWrites).toBeGreaterThan(0);
  });
});
