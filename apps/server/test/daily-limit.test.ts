// 無料枠の 1 日の上限に達しているとき（2026-12-23 オーナーの報告: 上限のあいだに作った市場が、開けないまま一覧に残っていた）。
// 市場を作る・入る・消す処理が途中で失敗しても、半端なものを残さないこと・いつ戻るかを知らせることを確かめる
import { playerCompany } from '@jiro/core';
import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMarketApi } from '../src/api/market';
import type { Env } from '../src/env';
import { dailyLimitError, HttpError } from '../src/http';
import { MarketRoom } from '../src/market';
import { callJson, newPlayer, type TestPlayer } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const LIMIT = 'Exceeded allowed rows written in Durable Objects free tier.';
const proto = MarketRoom.prototype as any;

afterEach(() => vi.restoreAllMocks());

/** 市場の Durable Object の書き込みが、上限のときと同じエラーで失敗するようにする */
const overLimit = () =>
  vi.spyOn(proto, 'exec').mockImplementation(() => {
    throw new Error(LIMIT);
  });

const create = (p: TestPlayer, name = 'テストの市場') => callJson<{ marketId: string; code: string; error?: string }>('/api/v1/market/create', { token: p.token, body: { name, companyName: `${p.name}亭` } });
const list = async (p: TestPlayer) => (await callJson<{ markets: { marketId: string }[] }>('/api/v1/markets', { token: p.token })).body.markets.map((m) => m.marketId);
const view = (p: TestPlayer, id: string) => callJson<any>(`/api/v1/market/${id}`, { token: p.token });
const myName = (v: { body: any }) => v.body.companies.find((c: any) => c.mine)?.name;
const TABLES = ['market_members', 'communities', 'community_cities', 'market_companies'];
/** その市場の行が D1 のどこかに残っていないか */
async function rowsOf(marketId: string): Promise<number> {
  let n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM markets WHERE id = ?').bind(marketId).first<{ n: number }>())!.n;
  for (const t of TABLES) n += (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE market_id = ?`).bind(marketId).first<{ n: number }>())!.n;
  return n;
}
const owned = async (p: TestPlayer) => (await env.DB.prepare('SELECT COUNT(*) AS n FROM markets WHERE owner_id = ?').bind(p.playerId).first<{ n: number }>())!.n;
const roomOf = <T>(id: string, fn: (r: any) => T | Promise<T>) => runInDurableObject(env.MARKETS.get(env.MARKETS.idFromName(id)), (x: MarketRoom) => fn(x as any)) as Promise<T>;

/** D1 のまとめ書きだけを差し替えて、市場を作る処理を直接呼ぶ。作ろうとした市場の id を順に集める */
async function createWith(p: TestPlayer, batch: (real: (s: D1PreparedStatement[]) => Promise<unknown>, s: D1PreparedStatement[], n: number) => Promise<unknown>) {
  const ids: string[] = [];
  let n = 0;
  const DB = new Proxy(env.DB, {
    get: (t, k) => (k === 'batch' ? (s: D1PreparedStatement[]) => batch((x) => t.batch(x), s, n++) : typeof (t as any)[k] === 'function' ? (t as any)[k].bind(t) : (t as any)[k]),
  });
  const MARKETS = { idFromName: (x: string) => (ids.includes(x) || ids.push(x), env.MARKETS.idFromName(x)), get: (id: DurableObjectId) => env.MARKETS.get(id) };
  const ctx = createExecutionContext();
  const req = new Request('https://jiro.test/api/v1/market/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '途中で失敗', companyName: '途中亭' }) });
  const res = await createMarketApi(req, { ...env, DB, MARKETS } as unknown as Env, ctx, { id: p.playerId, name: p.name } as never).catch((e: unknown) => e as Error);
  await waitOnExecutionContext(ctx);
  return { res, ids };
}

describe('上限に達しているときに市場を作る', () => {
  it('作れなければ一覧に何も残さず、朝9時に戻ることを知らせる。続けて押しても増えない。戻ったら普通に作れる', async () => {
    const p = await newPlayer('上限');
    const spy = overLimit();
    for (let i = 0; i < 3; i++) {
      const r = await create(p);
      expect(r.status).toBe(503);
      expect((r.body as any).code).toBe('daily_limit');
      expect(r.body.error).toContain('朝9時');
    }
    expect(spy).toHaveBeenCalled();
    expect(await owned(p)).toBe(0);
    expect(await list(p)).toEqual([]);
    vi.restoreAllMocks();
    const ok = await create(p);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(await list(p)).toEqual([ok.body.marketId]);
    expect((await view(p, ok.body.marketId)).body.mine).toBeTruthy();
  });

  it('一覧（D1）に書けなければ、市場の本体も残さない', async () => {
    const p = await newPlayer('一覧の失敗');
    const { res, ids } = await createWith(p, (real, s, n) => (n === 0 ? Promise.reject(new Error('D1_ERROR: Network connection lost.')) : real(s)));
    expect(String(res)).toContain('Network connection lost');
    expect(ids.length).toBe(1);
    expect(await rowsOf(ids[0]!)).toBe(0);
    await roomOf(ids[0]!, (r) => expect([r.meta, r.market]).toEqual([null, null]));
  });

  it('一覧に書けたのに失敗と言われたときは、行も本体も片付ける。片付けられなければ、開ける市場のまま残す', async () => {
    const p = await newPlayer('返事だけ失敗');
    const a = await createWith(p, async (real, s, n) => {
      const r = await real(s);
      if (n === 0) throw new Error('D1_ERROR: storage operation exceeded timeout');
      return r;
    });
    expect(a.res).toBeInstanceOf(Error);
    expect(await rowsOf(a.ids[0]!)).toBe(0);
    await roomOf(a.ids[0]!, (r) => expect(r.meta).toBeNull());
    // 後始末の D1 も失敗する: 本体を残すので、一覧から開ける
    const b = await createWith(p, async (real, s, n) => {
      if (n === 0) await real(s);
      throw new Error('D1_ERROR: storage operation exceeded timeout');
    });
    expect(b.res).toBeInstanceOf(Error);
    expect(await list(p)).toEqual([b.ids[0]]);
    expect(myName(await view(p, b.ids[0]!))).toBe('途中亭');
  });

  it('招待コードがほかの市場と重なったら、別のコードで作り直す（作りかけは残さない）', async () => {
    const p = await newPlayer('重なり');
    const { res, ids } = await createWith(p, (real, s, n) => (n === 0 ? Promise.reject(new Error('D1_ERROR: UNIQUE constraint failed: markets.code: SQLITE_CONSTRAINT')) : real(s)));
    expect((res as Response).status).toBe(201);
    const made = (await (res as Response).json()) as { marketId: string };
    expect(ids).toEqual([ids[0], made.marketId]);
    expect(await list(p)).toEqual([made.marketId]);
    expect(await rowsOf(ids[0]!)).toBe(0);
  });
});

describe('上限に達しているときの市場', () => {
  it('保存できなかった操作は、メモリにも残さない（入る・日を始める）。戻ったらやり直せる', async () => {
    const owner = await newPlayer('持ち主');
    const m = (await create(owner)).body;
    await view(owner, m.marketId);
    const guest = await newPlayer('客');
    const join = () => callJson<any>('/api/v1/market/join', { token: guest.token, body: { code: m.code, companyName: '客の店' } });
    const version = (await view(owner, m.marketId)).body.mine.progress.stateVersion as number;
    const start = (token: string) => callJson<any>(`/api/v1/market/${m.marketId}/day/start`, { token: owner.token, body: { token, baseVersion: version } });
    overLimit();
    expect((await join()).status).toBe(503);
    expect((await start('tok-limit-1')).status).toBe(503);
    vi.restoreAllMocks();
    const v = (await view(owner, m.marketId)).body;
    expect(v.companies.some((c: any) => c.name === '客の店')).toBe(false);
    await roomOf(m.marketId, (r) => {
      expect(playerCompany(r.market, owner.playerId)!.openDay).toBeNull();
      expect(r.stale).toBe(false);
    });
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM market_companies WHERE market_id = ?').bind(m.marketId).first('n')).toBe(1);
    expect((await join()).status).toBe(200);
    expect((await start('tok-limit-2')).status).toBe(200);
    expect(myName(await view(guest, m.marketId))).toBe('客の店');
  });

  it('消せなかった市場は、そのまま使える（見つからないことにしない）', async () => {
    const p = await newPlayer('消せない');
    const m = (await create(p)).body;
    await roomOf(m.marketId, async (r) => {
      const real = r.ctx.storage.deleteAll;
      r.ctx.storage.deleteAll = () => Promise.reject(new Error(LIMIT));
      try {
        await expect(r.fetch(new Request('https://market/internal/destroy', { method: 'POST' }))).rejects.toThrow('free tier');
      } finally {
        if (real) r.ctx.storage.deleteAll = real;
      }
    });
    expect((await view(p, m.marketId)).body.mine).toBeTruthy();
    const del = await callJson(`/api/v1/market/${m.marketId}`, { method: 'DELETE', token: p.token });
    expect(del.status).toBe(200);
    expect(await rowsOf(m.marketId)).toBe(0);
  });

  it('上限のエラーだけを見分ける', () => {
    for (const s of [LIMIT, "D1_ERROR: Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."]) {
      expect(dailyLimitError(new Error(s))?.code).toBe('daily_limit');
    }
    for (const e of [new Error('Durable Object exceeded its CPU time limit and was reset.'), new Error('D1 DB exceeded its CPU time limit and was reset.'), new HttpError(409, 'x', 'exceeded free tier'), null]) {
      expect(dailyLimitError(e)).toBeNull();
    }
  });
});
