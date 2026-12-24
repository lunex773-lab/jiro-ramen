// 特例の入金（special-grant.ts。オーナーの指示 2026-12-24 で 1 回だけ）: 1 回しか入らない・ほかの会社や市場には何もしない・営業中の端末にも届く
import { applyDeliveries, applyServerOp, autoPlayDay, moneyBase, type DeliveryView, type GameState } from '@jiro/core';
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { MarketRoom } from '../src/market';
import { SPECIAL_GRANT, type SpecialGrant } from '../src/special-grant';
import { callJson, newPlayer } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const inMarket = <R>(id: string, fn: (x: any) => R | Promise<R>) => runInDurableObject(env.MARKETS.get(env.MARKETS.idFromName(id)), (x: MarketRoom) => fn(x as any)) as Promise<R>;
const YEN = 10_000_000_000;

async function open(name: string) {
  const p = await newPlayer(name);
  const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: p.token, body: { name: `${name}の市場`, companyName: `${name}の店` } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const id = r.body.marketId;
  const c = await inMarket(id, (x) => ({ id: x.market.companies.find((k: any) => k.kind === 'player').id as string }));
  const g: SpecialGrant = { ...SPECIAL_GRANT, marketId: id, companyId: c.id, companyName: `${name}の店` };
  return { p, id, g };
}

it('額と相手はオーナーの指示のとおり', () => {
  expect(SPECIAL_GRANT).toMatchObject({ companyName: '食欲マシマシ亭', companyId: 'c2', amount: YEN });
});

it('営業していないとき: すぐ 1 回だけ入る。起き直しても・取引の一覧が流れても二度は入らず、ほかの会社は変わらない', async () => {
  const { p, id, g } = await open('特例');
  const view = await callJson<any>(`/api/v1/market/${id}`, { token: p.token });
  const dev = view.body.mine.state as GameState;
  const since = view.body.mine.progress.stateVersion as number;
  const out = await inMarket(id, (x) => {
    x.load(); // 読み直すと項目の並びが変わるので、読み直した後どうしで比べる
    const me = () => x.market.companies.find((k: any) => k.id === g.companyId);
    const rest = () => JSON.stringify(x.market.companies.filter((k: any) => k.id !== g.companyId));
    const [m0, base0, rest0] = [me().state.money, moneyBase(me().state), rest()];
    x.grantOnce({ ...g, companyName: '別の店' }); // 名前が違えば何もしない
    x.grantOnce({ ...g, marketId: 'other' });
    const none = me().state.money - m0;
    x.grantOnce(g);
    const once = me().state.money - m0;
    x.load(); // 起き直した
    const kept = me().state.money - m0;
    me().state.transactions = [];
    x.grantOnce(g);
    x.load();
    x.grantOnce(g);
    return { none, once, kept, twice: me().state.money - m0, base: moneyBase(me().state) - base0, rest: rest() === rest0 };
  });
  expect(out).toEqual({ none: 0, once: YEN, kept: YEN, twice: YEN, base: 0, rest: true });
  // 端末は、読み直さずに差分で追いつく
  const box = await callJson<any>(`/api/v1/market/${id}/credit/inbox?since=${since}`, { token: p.token });
  const m1 = dev.money;
  for (const op of box.body.sync.ops) applyServerOp(dev, op);
  expect(dev.money).toBe(m1 + YEN);
  expect(dev.transactions.at(-1)).toMatchObject({ type: 'grant', amount: YEN, memo: '特例の入金' });
  // 入れる前と後の所持金が監査記録に残る
  const a = await env.DB.prepare("SELECT detail FROM audit_log WHERE kind = 'special_grant' AND detail LIKE ?").bind(`%${id}%`).all<{ detail: string }>();
  expect(a.results.length).toBe(1);
  const d = JSON.parse(a.results[0]!.detail);
  expect(d.after - d.before).toBe(YEN);
});

it.each([true, false])('営業中のとき: 端末へ届け物で届き、その日が受け取られたあとも 1 回分（端末が入れた: %s）', async (applied) => {
  const { p, id, g } = await open('営業');
  const v = await callJson<any>(`/api/v1/market/${id}`, { token: p.token });
  const token = `sg-${Math.random().toString(36).slice(2, 10)}`;
  const st = await callJson<any>(`/api/v1/market/${id}/day/start`, { token: p.token, body: { token, baseVersion: v.body.mine.progress.stateVersion } });
  expect(st.status, JSON.stringify(st.body)).toBe(200);
  await inMarket(id, (x) => (x.grantOnce(g), x.load(), x.grantOnce(g)));
  const inbox = (await callJson<{ inbox: DeliveryView[] }>(`/api/v1/market/${id}/credit/inbox`, { token: p.token })).body.inbox;
  expect(inbox).toEqual([{ id: g.id, amount: YEN, type: 'grant', memo: '特例の入金' }]);
  const s = v.body.mine.state as GameState;
  if (applied) expect(applyDeliveries(s, inbox)).toMatchObject([{ id: g.id, applied: true, amount: YEN }]);
  autoPlayDay(s, st.body.ticket.gameDate, st.body.ticket.demand, { allowLoan: false });
  const before = s.money;
  const c = await callJson<any>(`/api/v1/market/${id}/day/commit`, { token: p.token, body: { token, state: s } });
  expect(c.body.ok, JSON.stringify(c.body)).toBe(true);
  const money = await inMarket(id, (x) => (x.load(), x.grantOnce(g), x.market.companies.find((k: any) => k.id === g.companyId).state.money as number));
  expect(money).toBe(applied ? before : before + YEN);
  expect(money).toBeGreaterThan(YEN);
});

it('書けなかったら何も入れず、市場は使えるまま。次に起きたときに入る', async () => {
  const { id, g } = await open('失敗');
  const out = await inMarket(id, (x) => {
    const money = () => x.market.companies.find((k: any) => k.id === g.companyId).state.money as number;
    const m0 = money();
    const save = x.save;
    x.save = () => {
      throw new Error('Exceeded allowed rows written');
    };
    x.grantOnce(g);
    x.save = save;
    const failed = money() - m0;
    x.grantOnce(g);
    return { failed, corrupt: x.corrupt, then: money() - m0 };
  });
  expect(out).toEqual({ failed: 0, corrupt: false, then: YEN });
});
