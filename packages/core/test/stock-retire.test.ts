// 株式の廃止（docs/BANK_PLAN.md 8 章・オーナーの判断 2026-12-25）: 預かりの全額返金・最後の株価での精算（足りなければ割合）・1 回だけ・営業中の届け物・古い届け物の続き
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyDeliveries,
  createMarket,
  jstMidnight,
  joinMarket,
  marketCreditAck,
  marketCreditInbox,
  oldStocks,
  payOutCompany,
  playerCompany,
  retireStocks,
  type MarketCompany,
  type MarketState,
  type OldStocks,
} from '../src';
import { clone } from './helpers';

const T0 = jstMidnight('2026-12-25') + 10 * 3_600_000;
const M = 1_000_000;
let m: MarketState;
let me: MarketCompany;
let you: MarketCompany;
let ai: MarketCompany;

beforeEach(() => {
  m = createMarket({ id: 'st', name: 'st', seed: 3, now: T0, creator: { ownerId: 'u1', companyName: '株主亭' } });
  expect(joinMarket(m, 'u2', '上場屋', T0).ok).toBe(true);
  me = playerCompany(m, 'u1')!;
  you = playerCompany(m, 'u2')!;
  ai = m.companies.find((c) => c.kind === 'ai' && c.status === 'active')!;
  me.state.money = 10 * M;
  you.state.money = 10 * M;
  ai.state.money = 10 * M;
});

const listing = (c: MarketCompany, lastPrice: number, holdings: Record<string, number>, extra = {}) => ({ companyId: c.id, shares: 10_000, treasury: 0, holdings, lastPrice, ...extra });
const book = (o: Partial<OldStocks>): OldStocks => oldStocks({ listings: {}, orders: [], tobs: [], ...o })!;

describe('株式の廃止', () => {
  it('買い注文と公開買付けの預かりは全額返す。預かり待ち・売り注文・AI の投資家の注文は動かさない', () => {
    const r = retireStocks(
      m,
      book({
        orders: [
          { id: 'o1', companyId: ai.id, holder: `c:${me.id}`, side: 'buy', escrow: 3 * M, state: 'open' },
          { id: 'o2', companyId: ai.id, holder: `c:${me.id}`, side: 'buy', escrow: 9 * M, state: 'pending' },
          { id: 'o3', companyId: ai.id, holder: `c:${you.id}`, side: 'sell', escrow: 0, state: 'open' },
          { id: 'o4', companyId: ai.id, holder: 'i:1', side: 'buy', escrow: 7 * M, state: 'open' },
        ],
        tobs: [{ id: 'b1', bidder: you.id, escrow: 4 * M, state: 'open' }],
      }),
      T0,
    );
    expect(r).toEqual({ refunded: 7 * M, received: 0, paid: 0 });
    expect([me.state.money, you.state.money, ai.state.money]).toEqual([13 * M, 14 * M, 10 * M]);
    expect(m.decisions.at(-1)!.text).toContain('廃止');
  });

  it('株は最後の株価で発行した会社が買い取る。創業者・創業家の分は払わない。もう一度呼んでも何も起きない', () => {
    const old = book({
      listings: {
        [ai.id]: listing(ai, 500, { [`h:${ai.id}`]: 3_500, [`c:${me.id}`]: 2_000, 'i:1': 4_500 }),
        [you.id]: listing(you, 200, { [`f:${you.id}`]: 9_995, [`c:${me.id}`]: 5 }),
      },
    });
    expect(retireStocks(m, old, T0)).toEqual({ refunded: 0, received: 1_001_000, paid: 3_251_000 });
    expect(me.state.money).toBe(10 * M + 1_000_000 + 1_000);
    expect(ai.state.money).toBe(10 * M - 3_250_000);
    expect(you.state.money).toBe(10 * M - 1_000);
    expect(retireStocks(m, old, T0 + 1)).toBeNull();
    expect(me.state.money).toBe(11_001_000);
    expect(me.state.transactions.at(-1)).toMatchObject({ type: 'stock' });
  });

  it('お金が足りなければ、あるお金を株の割合で分ける。発行した会社のお金は 0 円より下がらない', () => {
    ai.state.money = 1_000_001;
    retireStocks(m, book({ listings: { [ai.id]: listing(ai, 1_000_000_000, { [`c:${me.id}`]: 6_000, [`c:${you.id}`]: 4_000 }) } }), T0);
    expect(me.state.money).toBe(10 * M + 600_000);
    expect(you.state.money).toBe(10 * M + 400_000);
    expect(ai.state.money).toBe(1);
  });

  it('上場をやめた株・もう精算した市場（競争期間の終了）・いなくなった会社は精算しない', () => {
    const l = { [ai.id]: listing(ai, 500, { [`c:${me.id}`]: 100 }) };
    retireStocks(m, book({ closed: true, listings: l }), T0);
    delete m.stocksRetired;
    retireStocks(m, book({ listings: { [ai.id]: { ...l[ai.id]!, delisted: 'bankrupt' } } }), T0);
    delete m.stocksRetired;
    ai.status = 'retired';
    retireStocks(m, book({ listings: l }), T0);
    expect(me.state.money).toBe(10 * M);
  });

  it('営業中の会社には届け物で届き、端末の状態に入る（日の確定でも受け取れる種類）', () => {
    me.openDay = { token: 'tk', gameDate: 1, periodId: '2026-12-25', startedAt: T0, baseVersion: me.progress.stateVersion, demand: {} };
    retireStocks(m, book({ orders: [{ id: 'o1', companyId: ai.id, holder: `c:${me.id}`, side: 'buy', escrow: 3 * M, state: 'open' }] }), T0);
    expect(me.state.money).toBe(10 * M);
    const dev = clone(me.state);
    const box = marketCreditInbox(m, 'u1');
    expect(box.map((d) => d.amount)).toEqual([3 * M]);
    applyDeliveries(dev, box);
    expect(dev.money).toBe(13 * M);
  });

  it('廃止の前に頼んだ預かりのお金を、端末があとから出したら返す', () => {
    me.openDay = { token: 'tk', gameDate: 1, periodId: '2026-12-25', startedAt: T0, baseVersion: me.progress.stateVersion, demand: {} };
    expect(payOutCompany(m, me, 2 * M, 'stock', '株の買い注文の預かり', 'stk:o9:esc', 'stk:o9', T0)).toBe('pending');
    retireStocks(m, book({ orders: [{ id: 'o9', companyId: ai.id, holder: `c:${me.id}`, side: 'buy', escrow: 2 * M, state: 'pending' }] }), T0);
    marketCreditAck(m, 'u1', [{ id: 'stk:o9:esc', applied: true }], T0);
    expect(marketCreditInbox(m, 'u1').map((d) => d.amount)).toEqual([2 * M]);
  });

  it('記録の形が違えば使わない', () => {
    for (const v of [null, 5, [], {}, { listings: [] , orders: [] }, { listings: {} }]) expect(oldStocks(v)).toBeNull();
    expect(oldStocks({ listings: {}, orders: [] })!.tobs).toEqual([]);
  });
});
