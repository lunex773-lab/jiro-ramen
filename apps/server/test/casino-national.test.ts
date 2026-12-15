// 統合カジノ G10（2026-12-15）: 全国のカジノ収支ランキング（D1 の casino_agg）。
// - 地下のサーバーは 1 日 1 回（次の日本時間 0:05〜0:25）、前に書いたあとに遊んだ人の今週・先週・生涯の合計を書く
// - 同じ値を何度書いても同じ（合計を INSERT OR REPLACE）。書けなければ少しあとにやり直す
// - 市場の種類（新規 fresh・育成 grown）ごとに分ける。同じ純収支は同じ順位
import { CSNAT, csNatPushAt, csNewRow, csWeek, type CasinoStatRow } from '@jiro/core';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { readNatBoard, readNatMine, writeCasinoAgg } from '../src/casino-rank';
import { UgCasino } from '../src/ug-casino';
import { callJson, newPlayer } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
function fakeStorage() {
  const data = new Map<string, unknown>();
  return {
    data,
    async get(k: string) {
      return data.get(k);
    },
    async put(k: string | Record<string, unknown>, v?: unknown) {
      if (typeof k === 'string') data.set(k, JSON.parse(JSON.stringify(v)));
      else for (const [kk, vv] of Object.entries(k)) data.set(kk, JSON.parse(JSON.stringify(vv)));
    },
    async list(o: { prefix: string; limit?: number }) {
      const all = [...data].filter(([k]) => k.startsWith(o.prefix));
      return new Map(o.limit ? all.slice(0, o.limit) : all);
    },
  };
}

function casinoWith(storage: ReturnType<typeof fakeStorage>, due: number[] = []) {
  return new UgCasino(storage as unknown as DurableObjectStorage, {
    money: async () => ({ ok: true, money: 0 }),
    onTable() {},
    onMoney() {},
    onUnseat() {},
    onNatDue: (at) => due.push(at),
  });
}

/** 遊んだ記録（今週 wNet・生涯 net） */
function stat(pid: string, name: string, now: number, wNet: number, wGames: number, net = wNet, games = wGames): CasinoStatRow {
  return { ...csNewRow(pid, name, now), wNet, wGames, net, games, at: now };
}

async function market(entry?: 'fresh') {
  const p = await newPlayer('全国');
  const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: p.token, body: { name: '全国の市場', companyName: '本店', ...(entry ? { settings: { entry } } : {}) } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.marketId;
}

const aggOf = (marketId: string) =>
  env.DB.prepare('SELECT scope_key, player_id, entry, name, net, games FROM casino_agg WHERE market_id = ? ORDER BY player_id, scope_key').bind(marketId).all<{ scope_key: string; player_id: string; entry: string; name: string; net: number; games: number }>();

describe('全国のカジノ収支ランキング（統合カジノ G10）', () => {
  it('前からの記録は次の 0 時すぎにまとめて書く。時刻の前は書かない。書いたら次に遊ぶまで書かない（同じ値を何度書いても同じ）', async () => {
    const fresh = await market('fresh');
    // ほかのテストと週が重ならないように、先の時刻で（2031-01-08 水曜 12 時 JST）
    const now = Date.UTC(2031, 0, 8, 3);
    const wk = csWeek(now);
    const storage = fakeStorage();
    storage.data.set('cs:p1', stat('p1', 'A社', now, 5000, 3, 12_000, 10));
    storage.data.set('cs:p2', stat('p2', 'B社', now, 5000, 2));
    storage.data.set('cs:p3', stat('p3', 'C社', now, -800, 4));
    // VIP の入場料だけの人（ゲームをしていない）は載せない
    storage.data.set('cs:p4', { ...stat('p4', 'D社', now, 0, 0), fee: 1e8, feeN: 1 });
    const casino = casinoWith(storage);
    casino.setNatSeed(fresh);
    await casino.load(now);
    const nat = await casino.loadNat(now);
    // G10 より前からの記録がある: 次の日本時間 0:05〜0:25 に書く
    expect(nat.due).toBe(csNatPushAt(now, fresh));
    expect(storage.data.get('csn')).toEqual({ last: 0, due: nat.due });
    // 時刻の前は書かない
    expect(await casino.pushNational(now + 60_000, env.DB, fresh)).toBeNull();
    expect((await aggOf(fresh)).results).toEqual([]);
    // 時刻が来た: 今週と生涯を書く（市場の種類は D1 の communities から）
    const due = nat.due!;
    expect(await casino.pushNational(due, env.DB, fresh)).toBe(6);
    const rows = (await aggOf(fresh)).results;
    expect(rows.map((r) => [r.player_id, r.scope_key, r.entry, r.name, r.net, r.games])).toEqual([
      ['p1', 'T', 'fresh', 'A社', 12_000, 10],
      ['p1', wk, 'fresh', 'A社', 5000, 3],
      ['p2', 'T', 'fresh', 'B社', 5000, 2],
      ['p2', wk, 'fresh', 'B社', 5000, 2],
      ['p3', 'T', 'fresh', 'C社', -800, 4],
      ['p3', wk, 'fresh', 'C社', -800, 4],
    ]);
    expect(storage.data.get('csn')).toEqual({ last: due, due: null });
    expect(casino.natDue()).toBeNull();
    // 次に遊ぶまで書かない
    expect(await casino.pushNational(due + 3_600_000, env.DB, fresh)).toBeNull();

    // 全国の上位（新規の市場だけ）: 同じ純収支は同じ順位（1, 1, 3）。並びは純収支・ゲームの数・名前
    const board = await readNatBoard(env.DB, wk, 'fresh', due);
    expect(board.lines.map((l) => [l.rank, l.name, l.net, l.games, l.mid, l.pid])).toEqual([
      [1, 'A社', 5000, 3, fresh, 'p1'],
      [1, 'B社', 5000, 2, fresh, 'p2'],
      [3, 'C社', -800, 4, fresh, 'p3'],
    ]);
    expect(board.total).toBe(3);
    // 育成の市場の全国には出ない
    expect((await readNatBoard(env.DB, wk, 'grown', due)).lines.some((l) => l.mid === fresh)).toBe(false);
    // 本人の行と順位
    expect(await readNatMine(env.DB, wk, 'fresh', fresh, 'p3')).toEqual({ rank: 3, name: 'C社', net: -800, games: 4, me: true });
    expect(await readNatMine(env.DB, wk, 'fresh', fresh, 'p4')).toBeNull();
    // 上位の数を絞っても数は全部
    const top1 = await readNatBoard(env.DB, wk, 'fresh', due, 1);
    expect([top1.lines.length, top1.total]).toEqual([1, 3]);
  });

  it('遊んだら次の 0 時すぎの時刻を決めて記録と一緒に残し、アラームを頼む。書けなければ 30 分あとにやり直す', async () => {
    const grown = await market();
    const now = Date.UTC(2031, 1, 4, 3);
    const storage = fakeStorage();
    const asked: number[] = [];
    let casino = casinoWith(storage, asked);
    casino.setNatSeed(grown);
    await casino.load(now);
    // 記録がまだない地下: 書く時刻はない（起きるたびに記録を探さないよう、様子だけ残す）
    expect((await casino.loadNat(now)).due).toBeNull();
    expect(storage.data.get('csn')).toEqual({ last: 0, due: null });
    // 勝負が確定して記録を書く → 時刻が決まり、同じ put で残す
    (casino as any).statQueue.push({ pid: 'q1', name: 'Q社', game: 'bj', table: 'bj1', net: 2500, n: 1, at: now });
    await casino.flushStats(now, true);
    const due = csNatPushAt(now, grown);
    expect(asked).toEqual([due]);
    expect(storage.data.get('csn')).toEqual({ last: 0, due });
    expect((storage.data.get('cs:q1') as CasinoStatRow).net).toBe(2500);
    // 同じ日にもう一度遊んでも、時刻は同じ（アラームも頼み直さない）
    (casino as any).statQueue.push({ pid: 'q1', name: 'Q社', game: 'bj', table: 'bj1', net: -500, n: 1, at: now + 1000 });
    await casino.flushStats(now + 1000, true);
    expect(asked).toEqual([due]);

    // D1 が不調 → 30 分あとにやり直す（記録はそのまま）
    const broken = { batch: async () => Promise.reject(new Error('d1 down')), prepare: env.DB.prepare.bind(env.DB) } as unknown as D1Database;
    expect(await casino.pushNational(due, broken, grown)).toBeNull();
    expect(casino.natDue()).toBe(due + CSNAT.retryMs);
    // 市場がまだわからない（再起動の直後）ときもやり直す
    expect(await casino.pushNational(due + CSNAT.retryMs, env.DB, null)).toBeNull();
    expect(casino.natDue()).toBe(due + 2 * CSNAT.retryMs);
    // 地下のサーバーが止まって戻っても、時刻は残っている → 書ける
    casino = casinoWith(storage, asked);
    await casino.load(due + 2 * CSNAT.retryMs);
    expect((await casino.loadNat(due + 2 * CSNAT.retryMs)).due).toBe(due + 2 * CSNAT.retryMs);
    expect(await casino.pushNational(due + 2 * CSNAT.retryMs, env.DB, grown)).toBe(2);
    expect((await aggOf(grown)).results.map((r) => [r.scope_key, r.entry, r.net, r.games])).toEqual([
      ['T', 'grown', 2000, 2],
      [csWeek(now), 'grown', 2000, 2],
    ]);
    // もう一度書いても同じ行のまま（合計なので増えない）
    await writeCasinoAgg(env.DB, grown, [storage.data.get('cs:q1') as CasinoStatRow], due + 3 * CSNAT.retryMs);
    expect((await aggOf(grown)).results.map((r) => [r.scope_key, r.net, r.games])).toEqual([
      ['T', 2000, 2],
      [csWeek(now), 2000, 2],
    ]);
  });

  it('週が替わった直後に書くと、終わった週の最後の値も書く（先週のランキング）', async () => {
    const grown = await market();
    // 2031-03-09（日）23 時 JST に遊ぶ → 次の日（月曜、新しい週）の 0 時すぎに書く
    const sun = Date.UTC(2031, 2, 9, 14);
    const storage = fakeStorage();
    const casino = casinoWith(storage);
    casino.setNatSeed(grown);
    await casino.load(sun);
    (casino as any).statQueue.push({ pid: 'w1', name: 'W社', game: 'roulette', table: 'rl1', net: 7000, n: 1, at: sun });
    await casino.flushStats(sun, true);
    // 月曜の朝 1 時にまた遊ぶ（週が替わる。前の週は pwk に移る）。0 時すぎの書き込みはまだ（アラームが遅れた）
    const mon = Date.UTC(2031, 2, 9, 16);
    (casino as any).statQueue.push({ pid: 'w1', name: 'W社', game: 'roulette', table: 'rl1', net: -1000, n: 1, at: mon });
    expect(await casino.pushNational(mon, env.DB, grown)).toBe(3);
    expect((await aggOf(grown)).results.map((r) => [r.scope_key, r.net, r.games])).toEqual([
      ['T', 6000, 2],
      [csWeek(sun), 7000, 1],
      [csWeek(mon), -1000, 1],
    ]);
    expect(csWeek(sun)).not.toBe(csWeek(mon));
  });
});
