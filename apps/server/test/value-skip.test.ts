// 順位に数えない日（2026-12-24 に 1 回だけ、2 つの市場を無人で 1000 日先へ進めた）の企業価値の伸びが、D1 の成長率に入らない
import { addDays, autoPlayDay, jstDateKey, jstMidnight, scopeKey, type GameState } from '@jiro/core';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { MarketRoom } from '../src/market';
import { callJson, newPlayer, settleMarketSync } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const stub = (id: string) => env.MARKETS.get(env.MARKETS.idFromName(id));
const inMarket = <R>(id: string, fn: (m: any) => R | Promise<R>) => runInDurableObject(stub(id), (x: MarketRoom) => fn(x as any)) as Promise<R>;
const today = jstDateKey(Date.now());

it('その日の 0 時の集計に控えが書かれ、週の成長率はその分を除いた伸びになる', async () => {
  const GAP = 90_000_000;
  const p = await newPlayer('先');
  const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: p.token, body: { name: '数えない日の市場', companyName: '先の店', settings: { aiFill: false } } });
  expect(r.status).toBe(201);
  const id = r.body.marketId;
  await inMarket(id, (x) => {
    x.skewMs = jstMidnight(today) + 9 * 3_600_000 - Date.now();
    const c = x.market.companies[0];
    c.valueSkip = { day: c.progress.lastProcessedGameDate, from: c.state.money, amount: GAP };
    c.state.money += GAP;
    delete c.moneyBase;
    x.dirtyCompanies.add(c.id);
    x.save();
    x.load(); // 保存して読み直しても、控えは残る
    expect(x.market.companies[0].valueSkip.amount).toBe(GAP);
  });
  const v = await callJson<any>(`/api/v1/market/${id}`, { token: p.token });
  const token = `vs-${Math.random().toString(36).slice(2, 10)}`;
  const st = await callJson<any>(`/api/v1/market/${id}/day/start`, { token: p.token, body: { token, baseVersion: v.body.mine.progress.stateVersion } });
  expect(st.status, JSON.stringify(st.body)).toBe(200);
  const s = v.body.mine.state as GameState;
  autoPlayDay(s, st.body.ticket.gameDate, st.body.ticket.demand, { allowLoan: false });
  const c = await callJson<{ ok: boolean }>(`/api/v1/market/${id}/day/commit`, { token: p.token, body: { token, state: s } });
  expect(c.body.ok, JSON.stringify(c.body)).toBe(true);

  await inMarket(id, (x) => void (x.skewMs = jstMidnight(addDays(today, 1)) + 60_000 - Date.now()));
  await runDurableObjectAlarm(stub(id));
  await settleMarketSync(id);
  const e = (await env.DB.prepare('SELECT value_start, value_end, value_skip FROM company_period_ext WHERE market_id = ?').bind(id).first<any>())!;
  const a = (await env.DB.prepare('SELECT days, value_start, value_end FROM rank_agg WHERE market_id = ? AND scope_key = ?').bind(id, scopeKey('week', today)).first<any>())!;
  expect(e.value_skip).toBe(GAP);
  expect(a.days).toBe(1);
  expect(a.value_end - a.value_start).toBe(e.value_end - e.value_start - GAP);
  expect(Math.abs(a.value_end - a.value_start)).toBeLessThan(GAP / 10);
  expect(await inMarket(id, (x) => x.market.companies.some((k: any) => k.valueSkip))).toBe(false);
});
