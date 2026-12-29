// 特例の一括の自動営業（2026-12-30 の 1 回だけ。src/special-skip.ts・market.ts の skip・core の market-skip.ts）
import { addDays, autoPlayDay, jstDateKey, jstMidnight, scopeKey, type GameState } from '@jiro/core';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { MarketRoom } from '../src/market';
import { runSpecialSkip, SPECIAL_SKIP } from '../src/special-skip';
import { callJson, newPlayer, settleMarketSync, type TestPlayer } from './helpers';
import { toV1 } from './v1-format';

/* eslint-disable @typescript-eslint/no-explicit-any */
afterEach(() => vi.restoreAllMocks());

const stub = (id: string) => env.MARKETS.get(env.MARKETS.idFromName(id));
const inMarket = <R>(id: string, fn: (m: any) => R | Promise<R>) => runInDurableObject(stub(id), (x: MarketRoom) => fn(x as any)) as Promise<R>;
const today = jstDateKey(Date.now());
const clock = (id: string, target: number) => inMarket(id, (x) => void (x.skewMs = target - Date.now()));
const cfg = (marketIds: string[], days = 60) => ({ date: today, fromMs: 0, id: 'test', days, marketIds });
const view = (p: TestPlayer, id: string) => callJson<any>(`/api/v1/market/${id}`, { token: p.token });

async function market(): Promise<{ a: TestPlayer; b: TestPlayer; id: string }> {
  const a = await newPlayer('先');
  const b = await newPlayer('後');
  const r = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: a.token, body: { name: '特例の市場', companyName: '先の店', settings: { aiFill: false } } });
  expect(r.status).toBe(201);
  const j = await callJson('/api/v1/market/join', { token: b.token, body: { code: r.body.code, companyName: '後の店' } });
  expect(j.status).toBe(200);
  await clock(r.body.marketId, jstMidnight(today) + 7 * 3_600_000);
  await inMarket(r.body.marketId, (x) => {
    for (const c of x.market.companies) {
      c.state.money += 50_000_000;
      delete c.moneyBase;
      x.dirtyCompanies.add(c.id);
    }
    x.save();
  });
  return { a, b, id: r.body.marketId };
}
let seq = 0;
async function playDay(p: TestPlayer, id: string) {
  const v = await view(p, id);
  const token = `sk-${++seq}-${Math.random().toString(36).slice(2, 10)}`;
  const st = await callJson<any>(`/api/v1/market/${id}/day/start`, { token: p.token, body: { token, baseVersion: v.body.mine.progress.stateVersion } });
  expect(st.status, JSON.stringify(st.body)).toBe(200);
  const s = v.body.mine.state as GameState;
  autoPlayDay(s, st.body.ticket.gameDate, st.body.ticket.demand, { allowLoan: false });
  const c = await callJson<{ ok: boolean }>(`/api/v1/market/${id}/day/commit`, { token: p.token, body: { token, state: s } });
  expect(c.body.ok, JSON.stringify(c.body)).toBe(true);
}
const days = (id: string) => inMarket(id, (x) => x.market.companies.map((c: any) => c.progress.lastProcessedGameDate) as number[]);

describe('特例の一括の自動営業（サーバー）', () => {
  it('定時の処理で 1 度だけ動き、順位に数えず、始める前の中身を控える。その日の 0 時の集計には普段の日だけが入る', async () => {
    const { a, b, id } = await market();
    await playDay(a, id);
    await playDay(a, id);
    // 違う日には動かない
    await runSpecialSkip(env, Date.now(), { ...cfg([id]), date: '2000-01-01' });
    expect(await inMarket(id, (x) => x.market.sync)).toBeNull();

    // ない市場が混ざっていても、もう片方は動く
    await runSpecialSkip(env, Date.now(), cfg(['ない市場', id]));
    expect(await inMarket(id, (x) => x.market.sync.skip.id)).toBe('test');
    await settleMarketSync(id);
    expect(await days(id)).toEqual([62, 62]);

    // 期間の集計はまだ書かない
    const periods = () => env.DB.prepare('SELECT company_id, period, days, manual_days, auto_days FROM company_periods WHERE market_id = ? ORDER BY company_id, period').bind(id).all<any>();
    expect((await periods()).results).toHaveLength(0);
    const audits = await env.DB.prepare("SELECT kind, detail FROM audit_log WHERE kind LIKE 'market_skip%' AND detail LIKE ? ORDER BY ts").bind(`%${id.slice(0, 8)}%`).all<{ kind: string; detail: string }>();
    expect(audits.results.map((x) => x.kind)).toEqual(['market_skip_start', 'market_skip_done']);
    expect(JSON.parse(audits.results[1]!.detail).c.map((c: any[]) => c.slice(1, 3))).toEqual([['a', 62], ['a', 62]]);

    // もう一度呼ばれても動かない
    await runSpecialSkip(env, Date.now(), cfg([id]));
    await settleMarketSync(id);
    expect(await days(id)).toEqual([62, 62]);

    // 終わったら普通に営業できる。画面に記録が残る
    await playDay(b, id);
    const v = await view(b, id);
    expect(v.body.decisions.filter((d: any) => d.text.includes('60日先')).length).toBe(2);
    const skip = await inMarket(id, (x) => x.market.companies.map((c: any) => c.valueSkip.amount) as number[]);
    expect(Math.min(...skip.map(Math.abs))).toBeGreaterThan(1000);

    // その日の 0 時の集計: 先の店 2＋1 日・後の店 2＋1 日。成長率に 60 日分の伸びが入らない
    await clock(id, jstMidnight(addDays(today, 1)) + 60_000);
    await runDurableObjectAlarm(stub(id));
    await settleMarketSync(id);
    expect((await periods()).results).toEqual([
      { company_id: 'c1', period: today, days: 3, manual_days: 2, auto_days: 1 },
      { company_id: 'c2', period: today, days: 3, manual_days: 1, auto_days: 2 },
    ]);
    const ext = await env.DB.prepare('SELECT company_id, value_start, value_end, value_skip FROM company_period_ext WHERE market_id = ? ORDER BY company_id').bind(id).all<any>();
    const agg = await env.DB.prepare('SELECT company_id, days, value_start, value_end FROM rank_agg WHERE market_id = ? AND scope_key = ? ORDER BY company_id').bind(id, scopeKey('week', today)).all<any>();
    for (let i = 0; i < 2; i++) {
      const e = ext.results[i]!;
      const r = agg.results[i]!;
      expect(e.value_skip).toBe(Math.round(skip[i]!));
      expect(r.days).toBe(3);
      expect(r.value_end - r.value_start).toBe(e.value_end - e.value_start - e.value_skip);
      expect(Math.abs(r.value_end - r.value_start)).toBeLessThan(Math.abs(e.value_skip) / 3);
    }
    expect(await inMarket(id, (x) => x.market.companies.some((c: any) => c.valueSkip))).toBe(false);

    // 控えに戻すと、1 日も進めていない中身（先の店 2 日目・後の店 0 日目）で開ける
    const back = await inMarket(id, (x) => {
      x.sql.exec('DELETE FROM store2');
      x.sql.exec("INSERT INTO store2 SELECT k, h, d FROM store2_before_skip WHERE k NOT LIKE 'skip:%'");
      x.load();
      return { corrupt: x.corrupt, days: x.market.companies.map((c: any) => c.progress.lastProcessedGameDate), money: x.market.companies.map((c: any) => c.state.money > 40_000_000), auto: x.market.sync.autoDays };
    });
    expect(back).toEqual({ corrupt: false, days: [2, 0], money: [true, true], auto: 0 });
  });

  it('進めている間は、新しい日を始められない（営業中の日が届くのを待っている間も）', async () => {
    const { a, b, id } = await market();
    const v0 = await view(a, id);
    const st = await callJson<any>(`/api/v1/market/${id}/day/start`, { token: a.token, body: { token: 'open-token-1', baseVersion: v0.body.mine.progress.stateVersion } });
    expect(st.status).toBe(200);
    await runSpecialSkip(env, Date.now(), cfg([id]));
    const v1 = await view(b, id);
    expect(v1.body.sync.status).toBe('closing');
    const ng = await callJson<any>(`/api/v1/market/${id}/day/start`, { token: b.token, body: { token: 'ng-token-1', baseVersion: v1.body.mine.progress.stateVersion } });
    expect(ng.status).toBe(409);
    expect(JSON.stringify(ng.body)).toContain('60日先');
    // 30 分たっても届かなければ、進め始める
    await clock(id, jstMidnight(today) + 7.6 * 3_600_000);
    await settleMarketSync(id);
    expect(await days(id)).toEqual([60, 60]);
  });

  it('途中で書き込みの上限に達しても、次の定時の処理で続きから進み、同じ結果になる', async () => {
    const x1 = await market();
    const x2 = await market();
    // 同じ種・同じ会社にそろえる（結果を比べるため）
    const src = await inMarket(x1.id, (x) => JSON.stringify({ seed: x.market.seed, companies: x.market.companies.map((c: any) => c.state) }));
    await inMarket(x2.id, (x) => {
      const s = JSON.parse(src);
      x.market.seed = s.seed;
      x.market.companies.forEach((c: any, i: number) => (c.state = s.companies[i]));
      x.markAll();
      x.save();
    });
    // もう片方は、130 社日ぶん進んだ所から保存ができなくなる
    const real = (MarketRoom.prototype as any).exec;
    let over = true;
    const spy = vi.spyOn(MarketRoom.prototype as any, 'exec').mockImplementation(function (this: any, ...args: any[]) {
      if (over && this.meta?.marketId === x2.id && (this.market?.sync?.autoDays ?? 0) >= 130) throw new Error('Exceeded allowed rows written in Durable Objects free tier.');
      return real.apply(this, args);
    } as never);
    await runSpecialSkip(env, Date.now(), cfg([x1.id, x2.id], 150));
    await settleMarketSync(x1.id);
    await inMarket(x2.id, async (x) => {
      for (let i = 0; i < 120; i++) await x.alarm().catch(() => undefined);
    });
    const mid = Math.max(...(await days(x2.id)));
    expect(mid).toBeGreaterThan(20);
    expect(mid).toBeLessThan(150);
    over = false;
    spy.mockRestore();
    await inMarket(x2.id, (x) => x.ctx.storage.deleteAlarm());
    // 次の定時の処理が起こす
    await runSpecialSkip(env, Date.now(), cfg([x1.id, x2.id], 150));
    await settleMarketSync(x2.id);
    expect(await days(x2.id)).toEqual([150, 150]);
    const states = (id: string) => inMarket(id, (x) => JSON.stringify(x.market.companies.map((c: any) => [c.state.money, c.state.day, c.state.company.stores.length, c.state.reputation, c.valueSkip.amount])));
    expect(await states(x2.id)).toBe(await states(x1.id));
    // 読み直しても同じ
    await inMarket(x2.id, (x) => x.load());
    expect(await states(x2.id)).toBe(await states(x1.id));
  });

  it('長く動いていない市場（古い保存の形のまま）でも、同じように進み、控えに戻せる', async () => {
    const { a, id } = await market();
    await playDay(a, id);
    const money = await inMarket(id, (x) => {
      toV1(x);
      const v1 = !x.tableExists('store2');
      x.load();
      return { v1, money: x.market.companies.map((c: any) => c.state.money) };
    });
    expect(money.v1).toBe(true);
    await runSpecialSkip(env, Date.now(), cfg([id]));
    await settleMarketSync(id);
    expect(await days(id)).toEqual([61, 61]);
    const back = await inMarket(id, (x) => {
      x.load();
      const now = { corrupt: x.corrupt, days: x.market.companies.map((c: any) => c.progress.lastProcessedGameDate) };
      x.sql.exec('DELETE FROM store2');
      x.sql.exec("INSERT INTO store2 SELECT k, h, d FROM store2_before_skip WHERE k NOT LIKE 'skip:%'");
      x.load();
      return { now, corrupt: x.corrupt, days: x.market.companies.map((c: any) => c.progress.lastProcessedGameDate), money: x.market.companies.map((c: any) => c.state.money) };
    });
    expect(back).toEqual({ now: { corrupt: false, days: [61, 61] }, corrupt: false, days: [1, 0], money: money.money });
  });

  it('株の精算と銀行の開業がまだの市場は、進める前に済ませる（控えにも済んだあとの中身が入る）', async () => {
    const { id } = await market();
    const money = await inMarket(id, (x) => {
      delete x.market.stocksRetired;
      delete x.meta.bank;
      delete x.market.bank;
      x.markAll();
      x.save();
      const [a, b] = x.market.companies;
      x.oldStocks = { listings: {}, orders: [{ id: 'o1', companyId: b.id, holder: `c:${a.id}`, side: 'buy', escrow: 3_000_000, state: 'open' }], tobs: [] };
      return a.state.money as number;
    });
    await runSpecialSkip(env, Date.now(), cfg([id]));
    const st = await inMarket(id, (x) => ({ retired: x.market.stocksRetired !== undefined, bank: x.meta.bank, left: x.oldStocks, day: x.market.commonMarketDate, skip: x.market.sync.skip.id, money: x.market.companies[0].state.money }));
    expect(st).toEqual({ retired: true, bank: 1, left: null, day: 0, skip: 'test', money: money + 3_000_000 });
    await settleMarketSync(id);
    expect(await days(id)).toEqual([60, 60]);
    const back = await inMarket(id, (x) => {
      x.sql.exec('DELETE FROM store2');
      x.sql.exec("INSERT INTO store2 SELECT k, h, d FROM store2_before_skip WHERE k NOT LIKE 'skip:%'");
      x.load();
      return { corrupt: x.corrupt, money: x.market.companies[0].state.money, days: x.market.companies.map((c: any) => c.progress.lastProcessedGameDate) };
    });
    expect(back).toEqual({ corrupt: false, money: money + 3_000_000, days: [0, 0] });
  });

  it('普段の定時の処理（称号）は、これまでどおり別の時刻に動く', async () => {
    const waits: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
    const calls: string[] = [];
    const MARKETS = { idFromName: (x: string) => x, get: (x: string) => ({ fetch: async () => (calls.push(x), new Response('{}')) }) };
    const e = { ...env, DB: env.DB, MARKETS } as never;
    vi.useFakeTimers({ now: jstMidnight('2026-12-30') + 7.5 * 3_600_000, toFake: ['Date'] });
    try {
      await worker.scheduled!({ cron: '30 16 * * *', scheduledTime: 0, noRetry() {} } as never, e, ctx);
      await Promise.all(waits);
      expect(calls).toEqual([]);
      // 7:30 より前の回では始めない
      const kick = () => worker.scheduled!({ cron: SPECIAL_SKIP.cron, scheduledTime: 0, noRetry() {} } as never, e, ctx);
      for (const min of [0, 10, 20]) {
        vi.setSystemTime(jstMidnight('2026-12-30') + (7 * 60 + min) * 60_000);
        await kick();
      }
      await Promise.all(waits);
      expect(calls).toEqual([]);
      vi.setSystemTime(jstMidnight('2026-12-30') + 7.5 * 3_600_000 - 50);
      await kick();
      await Promise.all(waits);
      expect(calls).toEqual(SPECIAL_SKIP.marketIds);
      expect(SPECIAL_SKIP).toMatchObject({ days: 3000, id: '2026-12-30' });
      // 次の日・次の年には動かない
      vi.setSystemTime(jstMidnight('2026-12-31') + 7.5 * 3_600_000);
      await worker.scheduled!({ cron: SPECIAL_SKIP.cron, scheduledTime: 0, noRetry() {} } as never, e, ctx);
      await Promise.all(waits);
      expect(calls).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
