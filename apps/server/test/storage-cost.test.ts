// 市場の Durable Object の保存（形 v2。docs/CLOUDFLARE_OPTIMIZATION_PLAN.md）。
// 2026-12-02 と 12-11〜12-16 に、書き込み行数が Cloudflare の無料枠の上限（アカウント全体で 1 日 10 万行）に達し、市場が止まった。
// 変わった行だけを書くこと・読み直して同じ状態になること・古い形（v1）から移せること・壊れた行を見つけることを確かめる
import { checksum, playerCompany, type MarketState } from '@jiro/core';
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { MARKET_IDENTITY, type MarketRoom } from '../src/market';
import { callJson, newPlayer } from './helpers';
import { toV1, v1Blob, type V1Room } from './v1-format';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Room = Omit<V1Room, 'market'> & {
  rowsWritten: number;
  corrupt: boolean;
  fromV1: boolean;
  market: MarketState;
  dirtyCompanies: Set<string>;
  save(extra?: () => void): void;
  put(k: string, h: string, d: string): void;
  sql: SqlStorage;
  fetch(req: Request): Promise<Response>;
};

/** 読み直しで同じかを見る形（会社の中の state の位置と、探偵などの位置は読み直すと最後になるので、分けて比べる） */
const snap = (m: MarketState) => {
  const { intel, sabotage, ...rest } = m;
  return JSON.stringify([m.companies.map((c) => c.state), { ...rest, companies: m.companies.map(({ state: _s, ...r }) => r) }, intel ?? null, sabotage ?? null]);
};

const internal = (room: Room, path: string, body: unknown, playerId = 'underground') =>
  room.fetch(new Request(`https://market${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: playerId }, body: JSON.stringify(body) }));
const get = async (room: Room, path: string, playerId: string) => (await (await room.fetch(new Request(`https://market${path}`, { headers: { [MARKET_IDENTITY.playerId]: playerId } }))).json()) as any;

async function inNewMarket(name: string, fn: (room: Room, playerId: string) => Promise<void>) {
  const a = await newPlayer(name);
  const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: a.token, body: { name: `${name}の市場`, companyName: `${name}亭` } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await runInDurableObject(env.MARKETS.get(env.MARKETS.idFromName(r.body.marketId)), (x: MarketRoom) => fn(x as unknown as Room, a.playerId));
}

/** 何日も営業した会社くらいの大きさにする（日報 約 600KB・取引 400 件） */
function grow(room: Room, playerId: string) {
  const c = playerCompany(room.market, playerId)!;
  const st = c.state as any;
  st.history = Array.from({ length: 400 }, (_, i) => ({ day: i + 1, note: `日報${i}🍜`.padEnd(1500, '・') }));
  st.transactions = Array.from({ length: 399 }, (_, i) => ({ id: `T${i}`, day: 1, t: 0, type: 'sale', amount: 1000, memo: '売上', key: `k${i}` }));
  room.dirtyCompanies.add(c.id);
  return c;
}

/** 日を始めて、途中のセーブを送る */
async function startAndSave(room: Room, playerId: string, rev: number, token = 'tok-1') {
  const c = playerCompany(room.market, playerId)!;
  const st = (await (await internal(room, '/internal/day/start', { token, baseVersion: c.progress.stateVersion }, playerId)).json()) as any;
  expect(st.ok, JSON.stringify(st)).toBe(true);
  return sendCheckpoint(room, playerId, rev, token);
}
async function sendCheckpoint(room: Room, playerId: string, rev: number, token = 'tok-1') {
  const c = playerCompany(room.market, playerId)!;
  const stateText = JSON.stringify({ ...c.state, t: rev * 10 });
  const r = (await (await internal(room, '/internal/checkpoint', { rev, baseVersion: c.progress.stateVersion, token, sum: checksum(stateText), stateText }, playerId)).json()) as any;
  return { r, stateText };
}

describe('市場の保存の書き込み行数', () => {
  it('変わった行だけを書く（札の延長・カジノのお金・日の始め・途中のセーブ）。変わっていなければ書かない。読み直すと同じ状態', async () => {
    await inNewMarket('書き込み', async (room, playerId) => {
      const c = grow(room, playerId);
      c.underground = { until: Date.now() + 60_000 };
      // 最初の要求で、月間ラーメン大賞の枠が作られる（月に 1 回だけの書き込み。ここでは数えない）
      await internal(room, '/internal/underground/renew', { companyIds: [c.id] });
      const rows = async (fn: () => unknown) => {
        const w = room.rowsWritten;
        await fn();
        return room.rowsWritten - w;
      };
      // 何も変わっていなければ書かない
      expect(await rows(() => room.save())).toBe(0);
      // 地下の札の延長（30 秒ごと）: その会社の記録の 1 行だけ
      expect(await rows(() => internal(room, '/internal/underground/renew', { companyIds: [c.id] }))).toBe(1);
      // カジノの配当: 会社の記録・会社の状態の短い項目・お金の動きの記録
      const money = await rows(async () => {
        const r = (await (await internal(room, '/internal/underground/money', { ownerId: playerId, delta: 1000, key: 'cost:1', memo: 'テスト' })).json()) as any;
        expect(r.ok).toBe(true);
      });
      expect(money).toBeLessThanOrEqual(4);
      c.underground = null;
      room.save();
      // 日の始め: 会社の記録の 1 行（と市場の短い項目）
      const start = await rows(async () => {
        const r = (await (await internal(room, '/internal/day/start', { token: 'tok-1', baseVersion: c.progress.stateVersion }, playerId)).json()) as any;
        expect(r.ok, JSON.stringify(r)).toBe(true);
      });
      expect(start).toBeLessThanOrEqual(2);
      // 途中のセーブ（約 650K 文字 = 断片 2 つ）: 断片と会社の記録
      for (const rev of [1, 2, 3]) {
        const cp = await rows(async () => expect((await sendCheckpoint(room, playerId, rev)).r.ok).toBe(true));
        expect(cp).toBeLessThanOrEqual(3);
      }
      const before = snap(room.market);
      room.load();
      expect(room.corrupt).toBe(false);
      expect(snap(room.market)).toBe(before);
      // 読み直したあとも、変わっていなければ書かない（全社を書き直す印を付けても）
      for (const x of room.market.companies) room.dirtyCompanies.add(x.id);
      expect(await rows(() => room.save())).toBe(0);
    });
  });

  it('長い項目が短くなる・なくなる、断片が減る: 余った行は残らず、読み直すと同じ', async () => {
    await inNewMarket('縮む', async (room, playerId) => {
      const c = playerCompany(room.market, playerId)!;
      const st = c.state as any;
      const keys = () => room.sql.exec<{ k: string }>('SELECT k FROM store2 WHERE k >= ? AND k < ? ORDER BY k', `s:${c.id}:zz`, `s:${c.id}:zz~`).toArray().map((r) => r.k.replace(`s:${c.id}:`, ''));
      const put = (v: unknown) => {
        if (v === undefined) delete st.zzNote;
        else st.zzNote = v;
        room.dirtyCompanies.add(c.id);
        room.save();
        const before = snap(room.market);
        room.load();
        expect(room.corrupt).toBe(false);
        expect(snap(room.market)).toBe(before);
      };
      const run = (n: number) => ((playerCompany(room.market, playerId)!.state as any).zzNote as string).length === n;
      put('🍜'.repeat(700_000));
      expect(keys()).toEqual(['zzNote', 'zzNote\u00011', 'zzNote\u00012']);
      expect(run(1_400_000)).toBe(true);
    });
    await inNewMarket('縮む2', async (room, playerId) => {
      const id = playerCompany(room.market, playerId)!.id;
      const keys = () => room.sql.exec<{ k: string }>('SELECT k FROM store2 WHERE k >= ? AND k < ? ORDER BY k', `s:${id}:zz`, `s:${id}:zz~`).toArray().length;
      const step = (v: string | undefined, want: number, reload: boolean) => {
        const st = playerCompany(room.market, playerId)!.state as any;
        if (v === undefined) delete st.zzNote;
        else st.zzNote = v;
        room.dirtyCompanies.add(id);
        room.save();
        expect(keys()).toBe(want);
        const before = snap(room.market);
        if (reload) room.load();
        expect(room.corrupt).toBe(false);
        expect(snap(room.market)).toBe(before);
      };
      for (const reload of [false, true]) {
        step('x'.repeat(1_400_000), 3, reload);
        step(`y${'x'.repeat(600_000)}`, 2, reload);
        step('x'.repeat(100_000), 1, reload);
        step('短い', 0, reload);
        step('x'.repeat(600_000), 2, reload);
        step(undefined, 0, reload);
      }
    });
  });

  it('保存の途中で失敗したら何も書かれず（途中のセーブの中身も目印も前のまま）、次の保存で全部がそろう', async () => {
    await inNewMarket('失敗', async (room, playerId) => {
      grow(room, playerId);
      const first = await startAndSave(room, playerId, 1);
      expect(first.r.ok).toBe(true);
      // 途中のセーブの中身を書くところで止まる
      const put = room.put;
      room.put = function (this: Room, k: string, h: string, d: string) {
        if (k.startsWith('cp:')) throw new Error('書けません');
        put.call(this, k, h, d);
      };
      await expect(sendCheckpoint(room, playerId, 2)).rejects.toThrow('書けません');
      room.put = put;
      const kept = await get(room, '/internal/checkpoint', playerId);
      expect([kept.ok, kept.meta.rev, kept.stateText === first.stateText]).toEqual([true, 1, true]);
      const second = await sendCheckpoint(room, playerId, 2);
      expect(second.r.ok).toBe(true);
      const before = snap(room.market);
      room.load();
      expect(snap(room.market)).toBe(before);
      const got = await get(room, '/internal/checkpoint', playerId);
      expect([got.meta.rev, got.stateText === second.stateText]).toEqual([2, true]);
    });
  });

  it('壊れた行（中身が違う・続きの断片がない）は見つけて、開かない', async () => {
    await inNewMarket('壊れた', async (room, playerId) => {
      const c = playerCompany(room.market, playerId)!;
      (c.state as any).zzNote = 'z'.repeat(1_200_000);
      room.dirtyCompanies.add(c.id);
      room.save();
      for (const key of [`s:${c.id}:zzNote`, `s:${c.id}:zzNote\u00012`, `s:${c.id}:`, `c:${c.id}`, 'm:']) {
        const old = room.sql.exec<{ h: string; d: string }>('SELECT h, d FROM store2 WHERE k = ?', key).toArray()[0]!;
        const bad: [string, ...SqlStorageValue[]][] = [
          ['UPDATE store2 SET d = ? WHERE k = ?', `${old.d.slice(0, -2)}#${old.d.slice(-1)}`, key],
          ['DELETE FROM store2 WHERE k = ?', key],
        ];
        for (const [q, ...args] of bad) {
          room.sql.exec(q, ...args);
          room.load();
          expect(room.corrupt, `${key} ${q}`).toBe(true);
          room.sql.exec('INSERT OR REPLACE INTO store2 (k, h, d) VALUES (?, ?, ?)', key, old.h, old.d);
        }
      }
      room.load();
      expect(room.corrupt).toBe(false);
    });
  });
});

describe('市場の画面の様子: 会社の状態は変わったときだけ送る（C1）', () => {
  it('同じ目印を送ると状態を省き、ほかの項目は同じ。操作・お金の動き・日の確定で変われば、まるごと送る。読み直しても目印は同じ', async () => {
    const a = await newPlayer('省く');
    const cr = await callJson<{ marketId: string }>('/api/v1/market/create', { token: a.token, body: { name: '省く市場', companyName: '省く亭' } });
    const path = `/api/v1/market/${cr.body.marketId}`;
    const view = async (have?: string) => (await callJson<any>(`${path}${have ? `?have=${have}` : ''}`, { token: a.token })).body;
    const inRoom = <R>(fn: (r: Room) => R | Promise<R>) => runInDurableObject(env.MARKETS.get(env.MARKETS.idFromName(cr.body.marketId)), (x: MarketRoom) => fn(x as unknown as Room));
    const v1 = await view();
    expect(v1.mine.stateTag).toMatch(/^[0-9a-f]{16}$/);
    expect(v1.mine.state.money).toBe(300_000);
    const v2 = await view(v1.mine.stateTag);
    expect('state' in v2.mine).toBe(false);
    const { state: _s, ...rest } = v1.mine;
    expect(v2.mine).toEqual(rest);
    expect(Object.keys(v2)).toEqual(Object.keys(v1));
    // 違う目印・形のおかしい目印なら、まるごと
    expect((await view('0123456789abcdef')).mine.state).toBeTruthy();
    expect((await view('x')).mine.state).toBeTruthy();
    // 起き直しても同じ目印
    await inRoom((r) => r.load());
    expect('state' in (await view(v1.mine.stateTag)).mine).toBe(false);
    // 操作で変わる
    const act = await callJson<any>(`${path}/act`, { token: a.token, body: { cid: 'c-1', action: { type: 'rename', name: '省く亭 本舗' } } });
    expect(act.body.ok, JSON.stringify(act.body)).toBe(true);
    const v3 = await view(v1.mine.stateTag);
    expect(v3.mine.state).toBeTruthy();
    expect(v3.mine.stateTag).not.toBe(v1.mine.stateTag);
    // サーバーがお金を動かしても変わる
    await inRoom(async (r) => {
      const c = playerCompany(r.market, a.playerId)!;
      c.underground = { until: Date.now() + 60_000 };
      expect(((await (await internal(r, '/internal/underground/money', { ownerId: a.playerId, delta: 500, key: 'k:1', memo: '配当' })).json()) as any).ok).toBe(true);
    });
    const v4 = await view(v3.mine.stateTag);
    expect(v4.mine.state.money).toBe(v3.mine.state.money + 500);
    // まだ保存していない変更があるときは、目印を付けずまるごと
    await inRoom((r) => void r.dirtyCompanies.add(playerCompany(r.market, a.playerId)!.id));
    const v5 = await view(v4.mine.stateTag);
    expect([v5.mine.stateTag, v5.mine.state.money]).toEqual([undefined, v4.mine.state.money]);
  });
});

describe('古い保存の形（v1）からの移行', () => {
  it('読むと新しい形に書き写し、市場・会社の状態・廃止した株式の記録・操作の記録・途中のセーブがそのまま。古い表は残る。次からは新しい形を読む', async () => {
    await inNewMarket('移行', async (room, playerId) => {
      const c = grow(room, playerId);
      // 重複を防ぐ記録（操作を 1 つ）
      const act = async () => (await (await internal(room, '/internal/act', { cid: 'cid-1', action: { type: 'なし' } }, playerId)).json()) as any;
      await act();
      const { stateText } = await startAndSave(room, playerId, 5);
      c.checkpoint!.slot = 1;
      const stocks = { listings: {}, orders: [], tobs: [], trades: [[1, 2]], events: [], candles: { c1: [] } };
      const before = snap(room.market);
      // もっと古い形（状態をまるごと 1 つ）の会社も混ぜる
      toV1(room, { checkpoints: new Map([[c.id, stateText]]), whole: new Set([room.market.companies[2]!.id]), stocks });
      const v1 = () => JSON.stringify([room.sql.exec('SELECT * FROM kv ORDER BY k').toArray(), room.sql.exec('SELECT * FROM chunks ORDER BY key, idx').toArray()]);
      const old = v1();
      room.load();
      expect([room.corrupt, room.fromV1]).toEqual([false, false]);
      expect(snap(room.market)).toBe(before);
      expect(v1()).toBe(old);
      // 新しい形だけで読める（古い表がなくても）
      room.sql.exec('DROP TABLE kv');
      room.sql.exec('DROP TABLE chunks');
      room.load();
      expect(room.corrupt).toBe(false);
      expect(snap(room.market)).toBe(before);
      expect((await act()).duplicate).toBe(true);
      const cp = await get(room, '/internal/checkpoint', playerId);
      expect([cp.ok, cp.meta?.rev, cp.stateText === stateText]).toEqual([true, 5, true]);
    });
  });

  it('書き写せないとき（無料枠の上限など）も、読んだまま動き、途中のセーブも読める。書けるようになった次の保存で移る', async () => {
    await inNewMarket('上限', async (room, playerId) => {
      const c = grow(room, playerId);
      const { stateText } = await startAndSave(room, playerId, 1);
      const before = snap(room.market);
      toV1(room, { checkpoints: new Map([[c.id, stateText]]) });
      const put = room.put;
      room.put = () => {
        throw new Error('Exceeded allowed rows written in Durable Objects free tier.');
      };
      room.load();
      expect([room.corrupt, room.fromV1]).toEqual([false, true]);
      expect(snap(room.market)).toBe(before);
      expect((await get(room, '/internal/view', playerId)).mine.companyId).toBe(c.id);
      expect((await get(room, '/internal/checkpoint', playerId)).stateText === stateText).toBe(true);
      // まだ古い形のままなので、読み直しても古い形から読める
      room.load();
      expect(snap(room.market)).toBe(before);
      room.put = put;
      room.save();
      expect(room.fromV1).toBe(false);
      room.sql.exec('DROP TABLE kv');
      room.sql.exec('DROP TABLE chunks');
      room.load();
      expect(snap(room.market)).toBe(before);
      expect((await get(room, '/internal/checkpoint', playerId)).stateText === stateText).toBe(true);
    });
  });

  it('古い形が壊れていれば開かず、新しい形にも書かない（古い表はそのまま）', async () => {
    await inNewMarket('古くて壊れた', async (room, playerId) => {
      const c = playerCompany(room.market, playerId)!;
      toV1(room);
      v1Blob(room.sql, `cs:${c.id}:`, '{"money":1}');
      room.sql.exec("UPDATE chunks SET data = '{\"money\":2}' WHERE key = ?", `cs:${c.id}:`);
      room.load();
      expect(room.corrupt).toBe(true);
      expect(room.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'store2'").toArray()).toEqual([]);
    });
  });
});
