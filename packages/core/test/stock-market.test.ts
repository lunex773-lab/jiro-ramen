// 株式（docs/STOCK_PLAN.md）段階 3: 注文・預かり・板寄せ・約定・届け物・期限・値幅・経営権の移り変わり・お金と株の保存
import { describe, expect, it } from 'vitest';
import {
  STOCK,
  auditStocks,
  cash,
  createMarket,
  dueAuction,
  feeFor,
  freeShares,
  jstMidnight,
  latestAuctionAt,
  marketCreditAck,
  marketCreditInbox,
  nextAuctionAt,
  orderUntil,
  placeStockOrder,
  playerCompany,
  priceBand,
  runAuction,
  stockDetail,
  stockOp,
  stockView,
  verifyCommit,
  type GameState,
  type HolderId,
  type Listing,
  type MarketCompany,
  type MarketState,
} from '../src';
import { clone } from './helpers';

const P0 = '2026-11-04';
const at = (day: string, h: number, min = 0) => jstMidnight(day) + h * 3_600_000 + min * 60_000;
const T0 = at(P0, 8);
const D1 = '2026-11-05';

function setup(money = 5_000_000) {
  const m = createMarket({ id: 'm', name: '取引所', seed: 11, now: T0, creator: { ownerId: 'u1', companyName: '買い亭' } });
  const me = playerCompany(m, 'u1')!;
  me.state.money = money;
  const sm = m.stocks!;
  const l = Object.values(sm.listings)[0]!;
  // 値幅を分かりやすく（基準 100 円 → 85〜115 円）
  l.lastPrice = l.prevClose = l.theoretical = 100;
  sm.closeDay = P0;
  const inv = (Object.keys(l.holdings).filter((h) => h.startsWith('i:')) as HolderId[]).sort((a, b) => (l.holdings[b] ?? 0) - (l.holdings[a] ?? 0));
  return { m, me, sm, l, inv, my: `c:${me.id}` as HolderId };
}

const order = (m: MarketState, h: HolderId, l: Listing, side: 'buy' | 'sell', limit: number | null, qty: number, now = T0, days = 1) => {
  const r = placeStockOrder(m, h, { companyId: l.companyId, side, limit, qty, days }, now);
  if (!r.ok) throw new Error(r.reason);
  return r.order;
};

const busy = (c: MarketCompany) => {
  c.openDay = { token: 'tk', gameDate: 1, periodId: P0, startedAt: T0, baseVersion: c.progress.stateVersion, demand: {} };
};

describe('時刻', () => {
  it('成立の時刻と、注文の期限', () => {
    expect(latestAuctionAt(at(P0, 8, 59))).toBe(at('2026-11-03', 21));
    expect(latestAuctionAt(at(P0, 12))).toBe(at(P0, 12));
    expect(nextAuctionAt(at(P0, 12))).toBe(at(P0, 15));
    // 指値 1 日: 今日の 21 時まで。21 時を過ぎていれば明日の 21 時まで。5 日まで
    expect(orderUntil(at(P0, 10), 1)).toBe(at(P0, 21));
    expect(orderUntil(at(P0, 22), 1)).toBe(at(D1, 21));
    expect(orderUntil(at(P0, 10), 5)).toBe(at('2026-11-08', 21));
    expect(orderUntil(at(P0, 10), 9)).toBe(at('2026-11-08', 21));
    // 成行: 次の成立だけ
    expect(orderUntil(at(P0, 10), null)).toBe(at(P0, 12));
  });
});

describe('板寄せ', () => {
  it('指値どうし: いちばん多く成立する値段のうち、前の値段に近い値段で成立。株とお金が動き、手数料を引く', () => {
    const { m, me, l, inv, my } = setup();
    const s = order(m, inv[0]!, l, 'sell', 98, 100);
    const b = order(m, my, l, 'buy', 105, 100);
    expect(b.escrow).toBe(105 * 100 + feeFor(10_500));
    expect(me.state.money).toBe(5_000_000 - b.escrow);
    const iv = m.stocks!.investors.find((x) => `i:${x.id}` === inv[0])!;
    const cash0 = iv.cash;
    const r = runAuction(m, at(P0, 9), { investors: false });
    expect(r!.prints).toEqual([{ companyId: l.companyId, price: 100, qty: 100 }]);
    expect(l.holdings[my]).toBe(100);
    expect(l.lastPrice).toBe(100);
    // 買い手: 代金 10,000 ＋ 手数料 100。残りの預かりは返す
    expect(me.state.money).toBe(5_000_000 - 10_000 - feeFor(10_000));
    // 売り手（AI の投資家）: 代金 − 手数料
    expect(iv.cash).toBe(cash0 + 10_000 - feeFor(10_000));
    expect(m.stocks!.orders).toHaveLength(0);
    expect(m.stocks!.trades.at(-1)).toMatchObject({ price: 100, qty: 100, buyer: my, seller: inv[0] });
    expect(m.stocks!.candles[l.companyId]!.at(-1)).toEqual([P0, 100, 100, 100, 100, 100]);
    expect(auditStocks(m.stocks!)).toEqual([]);
    // ポートフォリオ: 平均取得価格は手数料を含む
    const pf = stockView(m, 'u1', at(P0, 10)).portfolio!;
    expect(pf.lines).toHaveLength(1);
    expect(pf.lines[0]).toMatchObject({ companyId: l.companyId, shares: 100, avgCost: 101, price: 100, value: 10_000, unrealized: -100 });
    void s;
  });

  it('同じ値段は先に受け付けた方から。部分約定は残りが次の成立まで残る', () => {
    const { m, l, inv, my } = setup();
    const s1 = order(m, inv[0]!, l, 'sell', 100, 60);
    const s2 = order(m, inv[1]!, l, 'sell', 100, 60);
    const b = order(m, my, l, 'buy', 100, 80);
    runAuction(m, at(P0, 9), { investors: false });
    expect(s1.filled).toBe(60);
    expect(s2.filled).toBe(20);
    expect(b.filled).toBe(80);
    expect(m.stocks!.orders).toEqual([s2]);
    expect(freeShares(m.stocks!, l, inv[1]!)).toBe((l.holdings[inv[1]!] ?? 0) - 40);
  });

  it('成行は値幅の中で成立し、次の成立だけで閉じる（残りの預かりは返す）', () => {
    const { m, me, l, inv, my } = setup();
    order(m, inv[0]!, l, 'sell', 90, 50);
    const b = order(m, my, l, 'buy', null, 80);
    expect(b.until).toBe(at(P0, 9));
    expect(b.escrow).toBe(80 * priceBand(l)[1] + feeFor(80 * priceBand(l)[1]));
    runAuction(m, at(P0, 9), { investors: false });
    expect(l.lastPrice).toBe(100);
    expect(l.holdings[my]).toBe(50);
    expect(m.stocks!.orders.some((o) => o.id === b.id)).toBe(false);
    expect(me.state.money).toBe(5_000_000 - 50 * 100 - feeFor(5000));
  });

  it('値幅の外では成立しない。外の指値は値幅の端で成立する', () => {
    const { m, l, inv, my } = setup();
    order(m, inv[0]!, l, 'sell', 120, 50);
    order(m, my, l, 'buy', 130, 50);
    expect(runAuction(m, at(P0, 9), { investors: false })!.prints).toEqual([]);
    const { m: m2, l: l2, inv: inv2, my: my2 } = setup();
    order(m2, inv2[0]!, l2, 'sell', 110, 50);
    order(m2, my2, l2, 'buy', 130, 50);
    expect(runAuction(m2, at(P0, 9), { investors: false })!.prints[0]!.price).toBe(110);
  });

  it('前の時刻の成立をあとで行っても、その時刻より後に出した注文は出さない（次の成立に出る）', () => {
    const { m, l, inv, my } = setup();
    order(m, inv[0]!, l, 'sell', 100, 50, at(P0, 10));
    order(m, my, l, 'buy', 100, 50, at(P0, 10));
    // 10 時に出した注文を、11 時に（9 時の成立として）処理しても約定しない
    expect(runAuction(m, at(P0, 11), { investors: false })!.prints).toEqual([]);
    expect(m.stocks!.orders).toHaveLength(2);
    expect(runAuction(m, at(P0, 12), { investors: false })!.prints[0]!.qty).toBe(50);
  });

  it('同じ成立の時刻は二度しない。時刻が来るまで成立しない', () => {
    const { m, l, inv, my } = setup();
    order(m, inv[0]!, l, 'sell', 100, 50);
    order(m, my, l, 'buy', 100, 50);
    expect(dueAuction(m.stocks, at(P0, 8, 59))).toBe(at('2026-11-03', 21));
    runAuction(m, at(P0, 9, 5), { investors: false });
    const n = m.stocks!.trades.length;
    expect(runAuction(m, at(P0, 9, 30), { investors: false })).toBeNull();
    expect(m.stocks!.trades.length).toBe(n);
  });

  it('期限: 1 日の指値はその日の 21 時の成立まで出て、そのあと閉じて預かりを返す。5 日の指値は次の日も残る。新しい日は値幅の基準が変わる', () => {
    const { m, me, l, my } = setup();
    const b = order(m, my, l, 'buy', 90, 10, at(P0, 10));
    const b5 = order(m, my, l, 'buy', 90, 10, at(P0, 10), 5);
    runAuction(m, at(P0, 18), { investors: false });
    expect(m.stocks!.orders).toEqual([b, b5]);
    runAuction(m, at(P0, 21), { investors: false });
    expect(m.stocks!.orders).toEqual([b5]);
    expect(me.state.money).toBe(5_000_000 - b5.escrow);
    l.lastPrice = 120;
    runAuction(m, at(D1, 9), { investors: false });
    expect(m.stocks!.orders).toEqual([b5]);
    expect(l.prevClose).toBe(120);
    expect(m.stocks!.closeDay).toBe(D1);
  });
});

describe('注文の決まり', () => {
  it('同じ銘柄に買いと売りを同時に出せない・持っていない株は売れない・お金が足りなければ買えない・自分の会社の株は買えない', () => {
    const { m, me, l, inv, my } = setup(50_000);
    order(m, inv[0]!, l, 'sell', 100, 10);
    const both = placeStockOrder(m, inv[0]!, { companyId: l.companyId, side: 'buy', limit: 90, qty: 1 }, T0);
    expect(both.ok).toBe(false);
    const over = placeStockOrder(m, inv[0]!, { companyId: l.companyId, side: 'sell', limit: 90, qty: l.holdings[inv[0]!]! }, T0);
    expect(over.ok).toBe(false);
    const poor = placeStockOrder(m, my, { companyId: l.companyId, side: 'buy', limit: 1000, qty: 100 }, T0);
    expect(poor.ok && 'x').toBe(false);
    expect(me.state.money).toBe(50_000);
    const sell = placeStockOrder(m, my, { companyId: l.companyId, side: 'sell', limit: 100, qty: 1 }, T0);
    expect(sell.ok).toBe(false);
    // 自分の会社の株（株式会社にしてから）
    me.state.money = 20_000_000;
    expect(stockOp(m, 'u1', { kind: 'incorporate' }, T0, false).ok).toBe(true);
    const own = placeStockOrder(m, my, { companyId: me.id, side: 'buy', limit: 100, qty: 1 }, T0);
    expect(own.ok).toBe(false);
  });

  it('子会社は親会社の株を買えない', () => {
    const { m, me, l, inv, my } = setup(20_000_000);
    expect(stockOp(m, 'u1', { kind: 'incorporate' }, T0, false).ok).toBe(true);
    // AI 企業 l が自分の会社の株の過半を持つ（子会社にされた）
    const mine = m.stocks!.listings[me.id]!;
    mine.holdings = { [`f:${me.id}`]: 4000, [`c:${l.companyId}`]: 6000 };
    mine.controller = `c:${l.companyId}`;
    const r = placeStockOrder(m, my, { companyId: l.companyId, side: 'buy', limit: 100, qty: 1 }, T0);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain('親会社');
    void inv;
  });

  it('注文は 20 件まで。取り消すと預かりを返す', () => {
    const { m, me, l, my } = setup();
    for (let i = 0; i < 20; i++) order(m, my, l, 'buy', 90, 1);
    expect(placeStockOrder(m, my, { companyId: l.companyId, side: 'buy', limit: 90, qty: 1 }, T0).ok).toBe(false);
    const o = m.stocks!.orders[0]!;
    const before = me.state.money;
    const escrow = o.escrow;
    expect(stockOp(m, 'u1', { kind: 'cancel', orderId: o.id }, T0, false).ok).toBe(true);
    expect(me.state.money).toBe(before + escrow);
    expect(stockOp(m, 'u1', { kind: 'cancel', orderId: o.id }, T0, false).ok).toBe(false);
  });

  it('0時の計算中は断る', () => {
    const { m, l } = setup();
    expect(stockOp(m, 'u1', { kind: 'order', companyId: l.companyId, side: 'buy', limit: 100, qty: 1, days: 1 }, T0, true).ok).toBe(false);
  });
});

describe('端末で営業中の会社（届け物）', () => {
  it('買い注文のお金は届け物で預かり、届くまで成立に出さない。届けば出し、断られれば消す', () => {
    const { m, me, l, inv, my } = setup();
    busy(me);
    order(m, inv[0]!, l, 'sell', 100, 100);
    const b = order(m, my, l, 'buy', 100, 50);
    expect(b.state).toBe('pending');
    expect(me.state.money).toBe(5_000_000);
    const box = marketCreditInbox(m, 'u1');
    expect(box).toHaveLength(1);
    expect(box[0]).toMatchObject({ amount: -b.escrow, type: 'stock', needsFunds: true });
    // まだ届いていないので、成立に出ない
    runAuction(m, at(P0, 9), { investors: false });
    expect(b.filled).toBe(0);
    // 端末が入れた → 次の成立に出る
    marketCreditAck(m, 'u1', [{ id: box[0]!.id, applied: true }], at(P0, 10));
    expect(b.state).toBe('open');
    runAuction(m, at(P0, 12), { investors: false });
    expect(b.filled).toBe(50);
    // 断られた注文は消える
    const b2 = order(m, my, l, 'buy', 100, 10, at(P0, 13));
    const box2 = marketCreditInbox(m, 'u1').filter((x) => x.id.includes(b2.id));
    marketCreditAck(m, 'u1', [{ id: box2[0]!.id, applied: false }], at(P0, 13));
    expect(m.stocks!.orders.some((o) => o.id === b2.id)).toBe(false);
  });

  it('届く前に取り消し、あとで端末が入れたら返す。売却代金は届け物で届ける', () => {
    const { m, me, l, inv, my } = setup();
    busy(me);
    const b = order(m, my, l, 'buy', 100, 10);
    const id = marketCreditInbox(m, 'u1')[0]!.id;
    expect(stockOp(m, 'u1', { kind: 'cancel', orderId: b.id }, T0, false).ok).toBe(true);
    marketCreditAck(m, 'u1', [{ id, applied: true }], T0);
    const late = marketCreditInbox(m, 'u1').find((x) => x.id === `stk:${b.id}:late`);
    expect(late?.amount).toBe(b.escrow);
    // 売り: 持っている株を売ると、代金は届け物
    me.openDay = null;
    l.holdings[my] = 30;
    l.holdings[inv[0]!]! -= 30;
    busy(me);
    order(m, my, l, 'sell', 100, 30);
    order(m, inv[1]!, l, 'buy', 100, 30);
    runAuction(m, at(P0, 9), { investors: false });
    const pay = marketCreditInbox(m, 'u1').find((x) => x.amount === 3000 - feeFor(3000));
    expect(pay?.type).toBe('stock');
  });

  it('日の確定の確かめ: 届けた株の入金は受け取り、届けていない入金は断る', () => {
    const { me } = setup();
    const prev = clone(me.state);
    const next = clone(prev) as GameState;
    cash(next, 'stock', 3000, '株の売却代金', 'stk:o1:1');
    const ok = verifyCommit(prev, next, { gameDate: prev.day, demand: {}, credits: [{ key: 'stk:o1:1', amount: 3000 }] });
    expect(ok.reject.filter((x) => x.includes('入金'))).toEqual([]);
    const bad = verifyCommit(prev, next, { gameDate: prev.day, demand: {}, credits: [] });
    expect(bad.reject.join()).toContain('届けていない入金');
  });
});

describe('経営権の移り変わり', () => {
  it('市場で 50% を超えて買うと子会社になり、記録と知らせが残る', () => {
    const { m, l, inv, my } = setup(20_000_000);
    let need = 5001;
    for (const h of inv) {
      const n = Math.min(need, l.holdings[h] ?? 0);
      if (n > 0) order(m, h, l, 'sell', 100, n);
      need -= n;
      if (need <= 0) break;
    }
    order(m, my, l, 'buy', 100, 5001);
    const r = runAuction(m, at(P0, 9), { investors: false })!;
    expect(l.holdings[my]).toBe(5001);
    expect(l.controller).toBe(my);
    expect(r.controlChanges).toEqual([{ companyId: l.companyId, from: null, to: my }]);
    expect(m.stocks!.events.at(-1)!.kind).toBe('control');
    expect(m.decisions.at(-1)!.text).toContain('子会社');
    const v = stockView(m, 'u1', at(P0, 10)).lines.find((x) => x.id === l.companyId)!;
    expect(v.parentMine).toBe(true);
  });
});

describe('お金と株の保存（ランダムな注文を何回成立させても）', () => {
  it('株数の合計は変わらず、お金は手数料の分だけ減る。預かりの合計も合う', () => {
    const { m, sm } = setup(30_000_000);
    const me = playerCompany(m, 'u1')!;
    const my = `c:${me.id}` as HolderId;
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const ls = Object.values(sm.listings);
    for (const l of ls) l.lastPrice = l.prevClose = l.theoretical = 50 + Math.floor(rnd() * 200);
    const holders: HolderId[] = [my, ...sm.investors.map((iv) => `i:${iv.id}` as HolderId)];
    const total = () => m.companies.reduce((a, c) => a + c.state.money, 0) + sm.investors.reduce((a, iv) => a + iv.cash + iv.reserved, 0) + sm.orders.filter((o) => o.holder.startsWith('c:') && o.side === 'buy').reduce((a, o) => a + o.escrow, 0);
    const shares0 = ls.map((l) => l.shares);
    let t = at(P0, 8);
    for (let round = 0; round < 40; round++) {
      for (let k = 0; k < 15; k++) {
        const l = ls[Math.floor(rnd() * ls.length)]!;
        const h = holders[Math.floor(rnd() * holders.length)]!;
        const side = rnd() < 0.5 ? 'buy' : 'sell';
        const [lo, hi] = priceBand(l);
        const limit = rnd() < 0.2 ? null : lo + Math.floor(rnd() * (hi - lo + 1));
        placeStockOrder(m, h, { companyId: l.companyId, side, limit, qty: 1 + Math.floor(rnd() * 300), days: 1 + Math.floor(rnd() * 3) }, t);
      }
      const before = total();
      t = nextAuctionAt(t);
      const rep = runAuction(m, t, { investors: false })!;
      expect(before - total()).toBe(rep.fees);
      expect(auditStocks(sm)).toEqual([]);
      expect(sm.investors.reduce((a, iv) => a + iv.reserved, 0)).toBe(sm.orders.filter((o) => o.holder.startsWith('i:') && o.side === 'buy').reduce((a, o) => a + o.escrow, 0));
      for (const o of sm.orders) expect(o.escrow).toBeGreaterThanOrEqual(0);
    }
    expect(ls.map((l) => l.shares)).toEqual(shares0);
    expect(sm.trades.length).toBeGreaterThan(20);
    // 詳しい様子（板・約定・日足・内訳）
    const d = stockDetail(m, 'u1', ls[0]!.companyId, t)!;
    expect(d.candles.length).toBeGreaterThan(0);
    expect(d.prints.length).toBeGreaterThan(0);
    expect(d.valuation).not.toBeNull();
    expect(JSON.stringify(d).length).toBeLessThan(12_000);
  });
});
