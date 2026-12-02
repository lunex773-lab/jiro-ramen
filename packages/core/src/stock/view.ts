// 株式（docs/STOCK_PLAN.md 12 章）: 端末に渡す株式市場の様子。証券の画面を開いたときだけ取りに来る（市場の画面の本文には入れない）。
// 注文の板は個々の注文を出さず、値段ごとの合計だけ（ほかの会社の注文を見せない）。

import type { MarketState } from '../market';
import { STOCK, holdingOf, parentOf, ratioOf, votingShares, type HolderId, type InvestorKind, type StockEvent } from './model';
import { companyValue } from './value';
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
  nextAuctionAt: number;
  serverNow: number;
}

const JST = 9 * 3_600_000;

/** 次に売買をまとめて成立させる時刻（日本時間の 9・12・15・18・21 時） */
export function nextAuctionAt(now: number): number {
  const day = Math.floor((now + JST) / 86_400_000) * 86_400_000 - JST;
  for (let d = 0; d < 2; d++) {
    for (const h of STOCK.auctionHoursJst) {
      const t = day + d * 86_400_000 + h * 3_600_000;
      if (t > now) return t;
    }
  }
  return day + 2 * 86_400_000 + STOCK.auctionHoursJst[0]! * 3_600_000;
}

export function stockView(m: MarketState, ownerId: string | null, now: number): StockView {
  const sm = m.stocks;
  const me = ownerId ? (m.companies.find((c) => c.kind === 'player' && c.ownerId === ownerId && c.status === 'active') ?? null) : null;
  const myHolder: HolderId | null = me ? `c:${me.id}` : null;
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
    nextAuctionAt: nextAuctionAt(now),
    serverNow: now,
  };
}
