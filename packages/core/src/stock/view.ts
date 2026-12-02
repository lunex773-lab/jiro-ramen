// 株式（docs/STOCK_PLAN.md 12 章）: 端末に渡す株式市場の様子。証券の画面を開いたときだけ取りに来る（市場の画面の本文には入れない）。
// 注文の板は個々の注文を出さず、値段ごとの合計だけ（ほかの会社の注文を見せない）。

import type { MarketState } from '../market';
import { STOCK, holdingOf, parentOf, ratioOf, votingShares, type Candle, type HolderId, type InvestorKind, type StockEvent } from './model';
import { companyValue, earningsConfidence, valuation } from './value';
import { priceBand } from './orders';
import { nextAuctionAt } from './clock';
import { holderName, incorporateProblem, INVESTOR_KIND_LABEL } from './setup';

export interface HolderLine {
  name: string;
  shares: number;
  ratio: number;
  /** 自分の会社 */
  mine?: boolean;
}

export interface StockLineView {
  id: string;
  name: string;
  kind: 'player' | 'ai';
  /** 自分の会社の銘柄 */
  mine: boolean;
  price: number;
  prevClose: number;
  theoretical: number;
  value: number;
  per: number;
  shares: number;
  treasury: number;
  /** 時価総額（最後の値段 × 議決権のある株） */
  cap: number;
  dividendRate: number;
  /** 経営権を持つ者の名前（誰もいなければ null）・親会社（子会社なら） */
  controller: string | null;
  parent: string | null;
  /** 自分の会社が親 */
  parentMine: boolean;
  /** 自分の会社が持っている株 */
  myShares: number;
  myRatio: number;
  /** 大株主（上位 5） */
  top: HolderLine[];
  delisted: 'bankrupt' | 'settled' | null;
}

export interface StockView {
  lines: StockLineView[];
  me: {
    companyId: string;
    listed: boolean;
    /** 企業価値（純資産 ＋ 他社株）と、株式会社化に要る額 */
    value: number;
    need: number;
    canIncorporate: boolean;
    reason: string | null;
    /** 子会社なら親の名前 */
    parent: string | null;
  } | null;
  investors: { name: string; kind: string; cash: number; worth: number }[];
  events: StockEvent[];
  /** 自分の会社のポートフォリオ（他社株。設計書 7 章） */
  portfolio: PortfolioView | null;
  /** 自分の会社の注文と、最近の約定 */
  orders: MyOrderView[];
  trades: MyTradeView[];
  /** 自分の会社が端末で営業中（買い注文のお金は届け物で預かる） */
  busy: boolean;
  nextAuctionAt: number;
  lastAuctionAt: number;
  serverNow: number;
}

export interface PortfolioView {
  lines: {
    companyId: string;
    name: string;
    shares: number;
    /** 平均取得価格（手数料を含む） */
    avgCost: number;
    price: number;
    /** 評価額・含み損益 */
    value: number;
    unrealized: number;
    ratio: number;
    /** 自分の会社が親（50% 超） */
    control: boolean;
  }[];
  /** 評価額の合計・含み損益の合計・実現損益・受け取った配当 */
  value: number;
  unrealized: number;
  realized: number;
  dividends: number;
  /** 投資に使える会社のお金（買い注文で預けている分を除く） */
  cash: number;
}

export interface MyOrderView {
  id: string;
  companyId: string;
  name: string;
  side: 'buy' | 'sell';
  limit: number | null;
  qty: number;
  filled: number;
  escrow: number;
  until: number;
  state: 'pending' | 'open';
}

export interface MyTradeView {
  at: number;
  companyId: string;
  name: string;
  side: 'buy' | 'sell';
  price: number;
  qty: number;
}

/** 1 つの銘柄の詳しい様子（銘柄を開いたときだけ取りに来る） */
export interface StockDetailView {
  line: StockLineView;
  /** 日足 [日, 始値, 高値, 安値, 終値, 出来高] */
  candles: Candle[];
  /** 板（値段ごとの合計。だれの注文かは出さない）。成行は別 */
  bids: [number, number][];
  asks: [number, number][];
  mktBuy: number;
  mktSell: number;
  /** 値幅の制限 */
  band: [number, number];
  /** 最近の約定（値段・株数・時刻） */
  prints: { at: number; price: number; qty: number }[];
  /** 株主（上位 10） */
  holders: HolderLine[];
  /** 理論株価の内訳 */
  valuation: { annual: number; per: number; netCash: number; holdings: number; floor: number; value: number; confidence: number } | null;
}

export function stockView(m: MarketState, ownerId: string | null, now: number): StockView {
  const sm = m.stocks;
  const me = ownerId ? (m.companies.find((c) => c.kind === 'player' && c.ownerId === ownerId && c.status === 'active') ?? null) : null;
  const myHolder: HolderId | null = me ? `c:${me.id}` : null;
  const nameOf = (id: string) => m.companies.find((c) => c.id === id)?.name ?? '';
  const lines: StockLineView[] = [];
  for (const l of Object.values(sm?.listings ?? {})) {
    const c = m.companies.find((x) => x.id === l.companyId);
    if (!c) continue;
    const ctrl = l.controller;
    const parent = parentOf(l);
    const top = (Object.entries(l.holdings) as [HolderId, number][])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([h, n]) => ({ name: holderName(m, h), shares: n, ratio: ratioOf(l, h), ...(h === myHolder || h === `f:${me?.id}` ? { mine: true } : {}) }));
    lines.push({
      id: c.id,
      name: c.name,
      kind: c.kind,
      mine: c.id === me?.id,
      price: l.delisted === 'bankrupt' ? 0 : l.lastPrice,
      prevClose: l.prevClose,
      theoretical: l.theoretical,
      value: l.value,
      per: l.per,
      shares: l.shares,
      treasury: l.treasury,
      cap: l.delisted === 'bankrupt' ? 0 : l.lastPrice * votingShares(l),
      dividendRate: l.dividendRate,
      controller: ctrl ? holderName(m, ctrl) : null,
      parent: parent ? holderName(m, parent) : null,
      parentMine: !!myHolder && parent === myHolder,
      myShares: myHolder ? holdingOf(l, myHolder) : 0,
      myRatio: myHolder ? ratioOf(l, myHolder) : 0,
      top,
      delisted: l.delisted ?? null,
    });
  }
  lines.sort((a, b) => Number(!!a.delisted) - Number(!!b.delisted) || b.cap - a.cap);
  const myListing = me ? sm?.listings[me.id] : undefined;
  const problem = me ? incorporateProblem(m, me) : null;
  const myParent = myListing ? parentOf(myListing) : null;
  return {
    lines,
    me: me
      ? {
          companyId: me.id,
          listed: !!myListing,
          value: companyValue(m, me),
          need: STOCK.incorporateValue,
          canIncorporate: !myListing && problem === null,
          reason: myListing ? null : problem,
          parent: myParent ? holderName(m, myParent) : null,
        }
      : null,
    investors: (sm?.investors ?? []).map((iv) => {
      let worth = iv.cash + iv.reserved;
      for (const l of Object.values(sm!.listings)) worth += holdingOf(l, `i:${iv.id}`) * (l.delisted === 'bankrupt' ? 0 : l.lastPrice);
      return { name: iv.name, kind: INVESTOR_KIND_LABEL[iv.kind as InvestorKind], cash: iv.cash, worth };
    }),
    events: (sm?.events ?? []).slice(-15).reverse(),
    portfolio: me && sm ? portfolioOf(m, me.id) : null,
    orders: (sm?.orders ?? [])
      .filter((o) => o.holder === myHolder)
      .map((o) => ({ id: o.id, companyId: o.companyId, name: nameOf(o.companyId), side: o.side, limit: o.limit, qty: o.qty, filled: o.filled, escrow: o.escrow, until: o.until, state: o.state })),
    trades: (sm?.trades ?? [])
      .filter((t) => myHolder && (t.buyer === myHolder || t.seller === myHolder))
      .slice(-20)
      .reverse()
      .map((t) => ({ at: t.at, companyId: t.companyId, name: nameOf(t.companyId), side: t.buyer === myHolder ? ('buy' as const) : ('sell' as const), price: t.price, qty: t.qty })),
    busy: !!me && me.openDay !== null,
    nextAuctionAt: nextAuctionAt(now),
    lastAuctionAt: sm?.lastAuctionAt ?? 0,
    serverNow: now,
  };
}

/** 会社のポートフォリオ（持っている他社株と成績） */
export function portfolioOf(m: MarketState, companyId: string): PortfolioView {
  const sm = m.stocks!;
  const h: HolderId = `c:${companyId}`;
  const bk = sm.books[companyId];
  const lines: PortfolioView['lines'] = [];
  for (const l of Object.values(sm.listings)) {
    const n = holdingOf(l, h);
    if (n <= 0 || l.companyId === companyId) continue;
    const price = l.delisted === 'bankrupt' ? 0 : l.lastPrice;
    const avgCost = bk?.avgCost[l.companyId] ?? price;
    lines.push({
      companyId: l.companyId,
      name: m.companies.find((c) => c.id === l.companyId)?.name ?? '',
      shares: n,
      avgCost,
      price,
      value: n * price,
      unrealized: n * (price - avgCost),
      ratio: ratioOf(l, h),
      control: l.controller === h,
    });
  }
  lines.sort((a, b) => b.value - a.value);
  const c = m.companies.find((x) => x.id === companyId);
  return {
    lines,
    value: lines.reduce((a, x) => a + x.value, 0),
    unrealized: lines.reduce((a, x) => a + x.unrealized, 0),
    realized: bk?.realized ?? 0,
    dividends: bk?.dividends ?? 0,
    cash: c?.state.money ?? 0,
  };
}

/** 1 つの銘柄の詳しい様子 */
export function stockDetail(m: MarketState, ownerId: string | null, companyId: string, now: number): StockDetailView | null {
  const sm = m.stocks;
  const l = sm?.listings[companyId];
  if (!sm || !l) return null;
  const line = stockView(m, ownerId, now).lines.find((x) => x.id === companyId);
  if (!line) return null;
  const me = ownerId ? (m.companies.find((c) => c.kind === 'player' && c.ownerId === ownerId && c.status === 'active') ?? null) : null;
  const levels = (side: 'buy' | 'sell') => {
    const map = new Map<number, number>();
    for (const o of sm.orders) if (o.companyId === companyId && o.side === side && o.limit !== null && o.state === 'open') map.set(o.limit, (map.get(o.limit) ?? 0) + o.qty - o.filled);
    return [...map.entries()].sort((a, b) => (side === 'buy' ? b[0] - a[0] : a[0] - b[0])).slice(0, 8);
  };
  const mkt = (side: 'buy' | 'sell') => sm.orders.filter((o) => o.companyId === companyId && o.side === side && o.limit === null && o.state === 'open').reduce((a, o) => a + o.qty - o.filled, 0);
  const c = m.companies.find((x) => x.id === companyId);
  const v = c && !l.delisted ? valuation(m, c) : null;
  return {
    line,
    candles: sm.candles[companyId] ?? [],
    bids: levels('buy'),
    asks: levels('sell'),
    mktBuy: mkt('buy'),
    mktSell: mkt('sell'),
    band: priceBand(l),
    prints: sm.trades
      .filter((t) => t.companyId === companyId)
      .slice(-30)
      .reverse()
      .map((t) => ({ at: t.at, price: t.price, qty: t.qty })),
    holders: (Object.entries(l.holdings) as [HolderId, number][])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([h, n]) => ({ name: holderName(m, h), shares: n, ratio: ratioOf(l, h), ...(me && (h === `c:${me.id}` || h === `f:${me.id}`) ? { mine: true } : {}) })),
    valuation: v && c ? { ...v, confidence: earningsConfidence(c) } : null,
  };
}
