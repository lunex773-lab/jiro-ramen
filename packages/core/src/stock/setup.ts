// 株式（docs/STOCK_PLAN.md 3-1・3-2・4 章 J）: 株式市場を作る・AI 企業の上場・AI の投資家・株式会社化・0時の同期のあと。
//
// AI 企業は市場を作ったときから上場していて、創業家（AI）が 35%、AI の投資家 7 人が 65% を持つ（オーナーの判断）。
// AI の投資家の最初のお金は、持っている株の値打ちの 50%。お金は増やさない（配当と売却代金だけ。承認のあとの判断 2026-12-02）。
// 古い市場（株式がない）は、最初に読み込んだときにここで足す。プレイヤーの会社は株式会社ではない状態から始まる。

import type { MarketCompany, MarketState } from '../market';
import { hashString } from '../util';
import { STOCK, STOCK_SCHEMA, controllerOf, stockEvent, type AiInvestor, type HolderId, type InvestorKind, type Listing, type StockMarket } from './model';
import { companyValue, priceFromValue, revalueListing, valuation } from './value';
import { rollStockDay } from './auction';
import { weeklyPayouts } from './corp';
import { closeStockMarket, stockExit } from './exit';

interface InvestorDef {
  kind: InvestorKind;
  name: string;
  risk: number;
  horizonDays: number;
  stopLoss: number;
  takeProfit: number;
  growthPref: number;
  dividendPref: number;
  /** AI 企業の株を最初に持つ重み */
  weight: number;
}

/** AI の投資家 7 人（設計書 6-1。名前は架空） */
export const INVESTOR_DEFS: readonly InvestorDef[] = [
  { kind: 'stable', name: '堅実アセット', risk: 0.3, horizonDays: 60, stopLoss: -0.15, takeProfit: 0.25, growthPref: 0.3, dividendPref: 0.8, weight: 1.2 },
  { kind: 'growth', name: 'グロース麺業ファンド', risk: 0.6, horizonDays: 45, stopLoss: -0.2, takeProfit: 0.5, growthPref: 1, dividendPref: 0.2, weight: 1 },
  { kind: 'short', name: '速攻トレーディング', risk: 0.7, horizonDays: 3, stopLoss: -0.06, takeProfit: 0.08, growthPref: 0.4, dividendPref: 0, weight: 0.6 },
  { kind: 'value', name: 'バリュー麺投資', risk: 0.4, horizonDays: 90, stopLoss: -0.25, takeProfit: 0.4, growthPref: 0.3, dividendPref: 0.5, weight: 1 },
  { kind: 'whale', name: '豚山ホールディングス', risk: 0.6, horizonDays: 120, stopLoss: -0.3, takeProfit: 0.6, growthPref: 0.5, dividendPref: 0.3, weight: 1.4 },
  { kind: 'risky', name: '一攫千金ベンチャーズ', risk: 0.95, horizonDays: 20, stopLoss: -0.35, takeProfit: 1, growthPref: 0.9, dividendPref: 0, weight: 0.6 },
  { kind: 'long', name: '百年投資組合', risk: 0.25, horizonDays: 365, stopLoss: -0.4, takeProfit: 1.5, growthPref: 0.5, dividendPref: 0.7, weight: 1.2 },
];

export const INVESTOR_KIND_LABEL: Record<InvestorKind, string> = {
  stable: '安定型',
  growth: '成長型',
  short: '短期型',
  value: '割安株型',
  whale: '大口投資家',
  risky: 'ハイリスク型',
  long: '長期保有型',
};

/** AI 企業（独立）と、AI が親の会社の配当の割合 */
export const AI_DIVIDEND = 0.3;

function newInvestor(d: InvestorDef, i: number): AiInvestor {
  return {
    id: `i${i + 1}`,
    kind: d.kind,
    name: d.name,
    cash: 0,
    reserved: 0,
    startCash: 0,
    risk: d.risk,
    horizonDays: d.horizonDays,
    stopLoss: d.stopLoss,
    takeProfit: d.takeProfit,
    growthPref: d.growthPref,
    dividendPref: d.dividendPref,
    avgCost: {},
    realized: 0,
    dividends: 0,
    trades: 0,
    log: [],
  };
}

/** 株式市場の項目を決まった順に並べ直す（別々の塊から読み直したときに、作ったときと同じ形にする） */
export function orderStockKeys(sm: StockMarket): StockMarket {
  const base = newStockMarket() as unknown as Record<string, unknown>;
  const src = sm as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(base)) if (k in src) out[k] = src[k];
  for (const k of Object.keys(src)) if (!(k in out)) out[k] = src[k];
  return out as unknown as StockMarket;
}

export function newStockMarket(): StockMarket {
  return { schema: STOCK_SCHEMA, seq: 0, listings: {}, investors: INVESTOR_DEFS.map(newInvestor), orders: [], trades: [], closeDay: null, books: {}, approvals: [], tobs: [], paidWeek: null, closed: false, candles: {}, events: [], lastAuctionAt: 0, valuedPeriod: null };
}

function newListing(companyId: string, now: number): Listing {
  return { companyId, shares: STOCK.shares, treasury: 0, holdings: {}, lastPrice: 1, prevClose: 1, theoretical: 1, value: 0, per: STOCK.per.base, dividendRate: 0, controller: null, listedAt: now, lastIssueAt: null };
}

/**
 * AI 企業を上場する: 創業家 35%、残りを AI の投資家に重み（会社ごとに少しばらつかせる）で分ける。
 * 値段は理論株価。投資家は持った株の値打ちの 50% を現金で持つ
 */
function listAi(m: MarketState, sm: StockMarket, c: MarketCompany, now: number): void {
  const l = newListing(c.id, now);
  l.dividendRate = AI_DIVIDEND;
  const family = Math.round(STOCK.shares * STOCK.aiFounderShare);
  l.holdings[`h:${c.id}`] = family;
  const rest = STOCK.shares - family;
  const w = INVESTOR_DEFS.map((d, i) => d.weight * (0.7 + 0.6 * ((hashString(`${m.seed}:${c.id}:${i}`) >>> 0) / 4294967296)));
  const wsum = w.reduce((a, b) => a + b, 0);
  const raw = w.map((x) => (rest * x) / wsum);
  const alloc = raw.map((x) => Math.floor(x));
  // 端数は、切り捨てた分の大きい投資家から 1 株ずつ
  const left = rest - alloc.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < left; k++) alloc[order[k % order.length]![1]]! += 1;
  sm.investors.forEach((iv, i) => {
    if (alloc[i]! > 0) l.holdings[`i:${iv.id}`] = alloc[i]!;
  });
  sm.listings[c.id] = l;
  revalueListing(m, l);
  l.lastPrice = l.prevClose = l.theoretical;
  l.controller = controllerOf(l);
  sm.investors.forEach((iv, i) => {
    const n = alloc[i]!;
    if (n <= 0) return;
    const add = Math.round((STOCK.investorCashPerAi * n) / rest);
    iv.cash += add;
    iv.startCash += add + n * l.lastPrice;
    iv.avgCost[c.id] = l.lastPrice;
  });
  stockEvent(sm, { at: now, companyId: c.id, kind: 'list', text: `${c.name}が上場しました（${STOCK.shares.toLocaleString('ja-JP')}株・1株 ¥${l.lastPrice.toLocaleString('ja-JP')}）`, shares: STOCK.shares });
}

/** 株式市場がなければ作り、まだ上場していない AI 企業を上場する。変えたら true */
export function ensureStocks(m: MarketState, now: number): boolean {
  let changed = false;
  if (!m.stocks) {
    m.stocks = newStockMarket();
    changed = true;
  }
  const sm = m.stocks;
  // 前の版（段階 2）で保存した株式には、注文・約定・値幅の基準の日がない
  sm.orders ??= [];
  sm.trades ??= [];
  sm.candles ??= {};
  sm.events ??= [];
  sm.books ??= {};
  sm.approvals ??= [];
  sm.tobs ??= [];
  if (sm.paidWeek === undefined) sm.paidWeek = null;
  if (sm.closed === undefined) sm.closed = false;
  if (sm.closeDay === undefined) sm.closeDay = null;
  // 版 1 の市場: AI の投資家の最初のお金を「AI 企業 1 社あたり 1,000 万円」にそろえて足す（オーナーの判断 2026-12-02）
  if (sm.schema < 2) {
    for (const l of Object.values(sm.listings)) {
      if (!l.holdings[`h:${l.companyId}`]) continue;
      const inv = sm.investors.map((iv) => l.holdings[`i:${iv.id}`] ?? 0);
      const total = inv.reduce((a, b) => a + b, 0);
      if (total <= 0) continue;
      sm.investors.forEach((iv, i) => {
        const add = Math.round((STOCK.investorCashPerAi * inv[i]!) / total);
        iv.cash += add;
        iv.startCash += add;
      });
    }
    sm.schema = 2;
    changed = true;
  }
  // 版 2 の市場: 独立した AI 企業の配当を 30% に
  if (sm.schema < 3) {
    for (const l of Object.values(sm.listings)) if (l.holdings[`h:${l.companyId}`] && l.dividendRate === 0) l.dividendRate = AI_DIVIDEND;
    sm.schema = STOCK_SCHEMA;
    changed = true;
  }
  for (const c of m.companies) {
    if (c.kind !== 'ai' || c.status !== 'active' || sm.listings[c.id]) continue;
    listAi(m, sm, c, now);
    changed = true;
  }
  return changed;
}

/** プレイヤーの会社が株式会社になれるか（なれなければ理由） */
export function incorporateProblem(m: MarketState, c: MarketCompany | null): string | null {
  if (!c) return 'この市場に会社がありません';
  if (c.status !== 'active') return '営業していない会社です';
  if (c.kind !== 'player') return 'プレイヤーの会社だけです';
  if (m.stocks?.listings[c.id]) return 'もう株式会社です';
  const v = companyValue(m, c);
  if (v < STOCK.incorporateValue) return `企業価値が ¥${STOCK.incorporateValue.toLocaleString('ja-JP')} に届いていません（今 ¥${v.toLocaleString('ja-JP')}）`;
  return null;
}

/**
 * 株式会社にする（設計書 3-2）: 発行済み 10,000 株を創業者（プレイヤー本人）がすべて持つ。値段は理論株価。
 * この時点では市場に株は出ない（新株を発行すると出る）
 */
export function incorporate(m: MarketState, c: MarketCompany | null, now: number): { ok: true; listing: Listing } | { ok: false; reason: string } {
  const problem = incorporateProblem(m, c);
  if (problem) return { ok: false, reason: problem };
  ensureStocks(m, now);
  const sm = m.stocks!;
  const l = newListing(c!.id, now);
  l.holdings[`f:${c!.id}`] = STOCK.shares;
  sm.listings[c!.id] = l;
  revalueListing(m, l);
  l.lastPrice = l.prevClose = l.theoretical;
  l.controller = controllerOf(l);
  stockEvent(sm, { at: now, companyId: c!.id, kind: 'incorporate', text: `${c!.name}が株式会社になりました（${STOCK.shares.toLocaleString('ja-JP')}株・1株 ¥${l.lastPrice.toLocaleString('ja-JP')}）`, shares: STOCK.shares });
  return { ok: true, listing: l };
}

/**
 * 0時の同期のあと: 理論株価を計算し直し、今の値段を前の日の最後の値段（その日の値幅の基準）にする。
 * 破産した会社の株は紙くずにする（記録は残す）。同じ期間で二度呼んでも同じ
 */
export function stocksAfterSync(m: MarketState, periodId: string, now: number): boolean {
  const sm = m.stocks;
  if (!sm || sm.valuedPeriod === periodId) return false;
  // 破産した会社（株は紙くず・持っていた他社株は発行した会社の自己株式に）
  for (const c of m.companies) {
    if (c.status !== 'bankrupt') continue;
    const l = sm.listings[c.id];
    const holds = Object.values(sm.listings).some((x) => !x.delisted && (x.holdings[`c:${c.id}`] ?? 0) > 0);
    if ((l && !l.delisted) || holds || sm.orders.some((o) => o.holder === `c:${c.id}`)) stockExit(m, c, now, 'bankrupt');
  }
  for (const l of Object.values(sm.listings)) revalueListing(m, l);
  // 新しい日の値幅の基準（その日のはじめの成立でも同じことをする。二度目は何もしない）
  rollStockDay(sm, now);
  // 月曜0時: 前の週の配当と経営指導料
  weeklyPayouts(m, now);
  // 競争期間が終わった: すべて精算して株式市場を閉じる
  if (m.settings.endsAt !== null && now >= m.settings.endsAt) closeStockMarket(m, now);
  sm.valuedPeriod = periodId;
  return true;
}

/** 理論株価の計算（画面で内訳を見せる） */
export function valuationOf(m: MarketState, companyId: string) {
  const c = m.companies.find((x) => x.id === companyId);
  const l = m.stocks?.listings[companyId];
  if (!c || !l) return null;
  const v = valuation(m, c);
  return { ...v, price: priceFromValue(v.value, l) };
}

/** 株主の名前（画面に出す） */
export function holderName(m: MarketState, h: HolderId): string {
  const id = h.slice(2);
  const name = () => m.companies.find((c) => c.id === id)?.name ?? '（いない会社）';
  switch (h[0]) {
    case 'c':
      return name();
    case 'f':
      return `${name()}の創業者`;
    case 'h':
      return `${name()}の創業家`;
    default:
      return m.stocks?.investors.find((iv) => iv.id === id)?.name ?? 'AI の投資家';
  }
}
