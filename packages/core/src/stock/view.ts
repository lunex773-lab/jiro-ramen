// 株式（docs/STOCK_PLAN.md 12 章）: 端末に渡す株式市場の様子。証券の画面を開いたときだけ取りに来る（市場の画面の本文には入れない）。
// 注文の板は個々の注文を出さず、値段ごとの合計だけ（ほかの会社の注文を見せない）。

import type { MarketState } from '../market';
import { STOCK, holdingOf, parentOf, ratioOf, votingShares, type Candle, type HolderId, type InvestorKind, type StockEvent } from './model';
import { companyValue, earningsConfidence, valuation } from './value';
import { freeShares, priceBand } from './orders';
import { buybackLimit, dividendDecider, parentInfo } from './corp';
import type { MarketCompany } from '../market';
import { nextAuctionAt } from './clock';
import { jstDateKey } from '../jst';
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
  /** 直近 30 日の終値（一覧の小さなグラフ）と、今日の出来高 */
  spark: number[];
  volume: number;
  /** 子会社なら親の名前と、AI 企業の戦略 */
  strategy: string | null;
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
  /** 差し戻した自分の注文と理由（新しい順。会社ごとに STOCK.keepRejects 件まで） */
  rejected: MyRejectView[];
  trades: MyTradeView[];
  /** 自分の会社が端末で営業中（買い注文のお金は届け物で預かる） */
  busy: boolean;
  /** 経営権・配当・新株・自社株買い・子会社・公開買付け（自分の会社から見た） */
  corp: CorpView | null;
  /** 競争期間が終わって株式市場を閉じた */
  closed: boolean;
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

export interface CorpView {
  /** 自分の会社の株（株式会社なら） */
  mine: {
    dividendRate: number;
    /** 配当の割合を自分で決められる（独立なら自分、子会社なら親が決める） */
    canSetDividend: boolean;
    /** 新株: 1 回に出せる株数・次に出せる時刻（すぐ出せれば null）・親の承認が要る・承認待ち */
    issueMax: number;
    issueReadyAt: number | null;
    needApproval: boolean;
    pendingIssue: { qty: number; minPrice: number } | null;
    /** 自社株買いに使えるお金 */
    buybackLimit: number;
    treasury: number;
    /** 新株・自社株買いの注文が出ている */
    corpOrder: boolean;
  } | null;
  /** 自分の会社が親の会社（子会社） */
  subsidiaries: { companyId: string; name: string; kind: 'player' | 'ai'; ratio: number; dividendRate: number; strategy: string | null }[];
  /** 子会社からの新株の承認待ち */
  approvals: { id: string; companyId: string; name: string; qty: number; minPrice: number; at: number; theoretical: number }[];
  /** 出ている公開買付け */
  tobs: { id: string; bidder: string; mine: boolean; companyId: string; name: string; price: number; qty: number; until: number; state: 'pending' | 'open'; myTender: number; myFree: number }[];
  /** 経営権の移り変わり（新しい順） */
  control: StockEvent[];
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

/** 差し戻した自分の注文（断られた・期限が来た・一部だけ成立した・売買が止まった）と理由（統合修正 v2.0 FIX-003） */
export interface MyRejectView {
  at: number;
  companyId: string;
  name: string;
  side: 'buy' | 'sell';
  limit: number | null;
  qty: number;
  filled: number;
  reason: string;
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
      spark: (sm!.candles[c.id] ?? []).slice(-30).map((x) => x[4]),
      volume: (() => {
        const last = (sm!.candles[c.id] ?? []).at(-1);
        return last && last[0] === jstDateKey(now) ? last[5] : 0;
      })(),
      strategy: c.kind === 'ai' ? (c.strategy ?? null) : null,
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
    rejected: (sm?.rejected ?? [])
      .filter((x) => x.holder === myHolder)
      .slice(-STOCK.keepRejects)
      .reverse()
      .map((x) => ({ at: x.at, companyId: x.companyId, name: nameOf(x.companyId), side: x.side, limit: x.limit, qty: x.qty, filled: x.filled, reason: x.reason })),
    trades: (sm?.trades ?? [])
      .filter((t) => myHolder && (t.buyer === myHolder || t.seller === myHolder))
      .slice(-20)
      .reverse()
      .map((t) => ({ at: t.at, companyId: t.companyId, name: nameOf(t.companyId), side: t.buyer === myHolder ? ('buy' as const) : ('sell' as const), price: t.price, qty: t.qty })),
    busy: !!me && me.openDay !== null,
    corp: me && sm ? corpOf(m, me, now) : null,
    closed: !!sm?.closed,
    nextAuctionAt: nextAuctionAt(now),
    lastAuctionAt: sm?.lastAuctionAt ?? 0,
    serverNow: now,
  };
}

/** 経営権・配当・新株・自社株買い・子会社・公開買付け（自分の会社から見た） */
export function corpOf(m: MarketState, me: MarketCompany, now: number): CorpView {
  const sm = m.stocks!;
  const my: HolderId = `c:${me.id}`;
  const l = sm.listings[me.id];
  const nameOf = (id: string) => m.companies.find((c) => c.id === id)?.name ?? '';
  const mine =
    l && !l.delisted
      ? {
          dividendRate: l.dividendRate,
          canSetDividend: dividendDecider(m, l) === me.id,
          issueMax: Math.floor(l.shares * STOCK.issueMaxRatio),
          issueReadyAt: l.lastIssueAt !== null && now - l.lastIssueAt < STOCK.issueCooldownMs ? l.lastIssueAt + STOCK.issueCooldownMs : null,
          needApproval: !!parentInfo(m, l)?.player,
          pendingIssue: (() => {
            const a = sm.approvals.find((x) => x.companyId === me.id);
            return a ? { qty: a.qty, minPrice: a.minPrice } : null;
          })(),
          buybackLimit: buybackLimit(me),
          treasury: l.treasury,
          corpOrder: sm.orders.some((o) => o.companyId === me.id && !!o.purpose),
        }
      : null;
  const subsidiaries = Object.values(sm.listings)
    .filter((x) => !x.delisted && parentOf(x) === my)
    .map((x) => {
      const c = m.companies.find((y) => y.id === x.companyId)!;
      return { companyId: x.companyId, name: c.name, kind: c.kind, ratio: ratioOf(x, my), dividendRate: x.dividendRate, strategy: c.kind === 'ai' ? (c.strategy ?? null) : null };
    });
  const approvals = sm.approvals
    .filter((a) => parentOf(sm.listings[a.companyId]!) === my)
    .map((a) => ({ id: a.id, companyId: a.companyId, name: nameOf(a.companyId), qty: a.qty, minPrice: a.minPrice, at: a.at, theoretical: sm.listings[a.companyId]!.theoretical }));
  const tobs = sm.tobs.map((t) => {
    const tl = sm.listings[t.companyId]!;
    return {
      id: t.id,
      bidder: nameOf(t.bidder),
      mine: t.bidder === me.id,
      companyId: t.companyId,
      name: nameOf(t.companyId),
      price: t.price,
      qty: t.qty,
      until: t.until,
      state: t.state,
      myTender: t.tenders[my] ?? 0,
      myFree: t.bidder === me.id ? 0 : Math.max(0, freeShares(sm, tl, my)),
    };
  });
  return { mine, subsidiaries, approvals, tobs, control: sm.events.filter((e) => e.kind === 'control').slice(-20).reverse() };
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
