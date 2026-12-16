// 株式（docs/STOCK_PLAN.md。オーナーの承認 2026-12-02）: 株主・株数・持ち株の割合・経営権・希薄化の計算と、データの形。
//
// 共通市場ごとに 1 つの株式市場（StockMarket）がある。株数はすべて整数。株を持つのは次の 4 種類（HolderId の頭の文字）:
//   c:<会社>  会社（プレイヤー企業・AI 企業）。会社のお金で他社の株を持つ（投資・子会社）
//   f:<会社>  プレイヤーの会社の創業者（プレイヤー本人）。創業時の株を持つ。売れない（お金を持たないため）。配当は払わず会社に残す
//   h:<会社>  AI 企業の創業家（AI）。最初に 35% を持ち、高い値段の公開買付けにだけ応じる
//   i:<番号>  AI の投資家（7 種類）。自分のお金（有限）で売買する
// 会社が自社株買いで買った株は「自己株式」（treasury）で、議決権も配当もない。
// 経営権: 議決権のある株（発行済み − 自己株式）の、整数で「持つ株 × 2 > 合計」を満たす者（50% ちょうどは持たない）。
// 創業者・創業家が経営権を持つか、誰も持たなければ独立した会社。会社か AI の投資家が持てば子会社（持つ側が親）。

import type { Id } from '../types';

export const STOCK = {
  /** 株式会社にしたとき・AI 企業の発行済み株式数（承認のあとの判断 2026-12-02: 10,000 株） */
  shares: 10_000,
  /** 株式会社にできる企業価値（オーナーの判断: 1,000 万円以上） */
  incorporateValue: 10_000_000,
  /** AI 企業の創業家の持ち分（オーナーの判断: 35%。残りは AI の投資家） */
  aiFounderShare: 0.35,
  /** 売買をまとめて成立させる時刻（日本時間。オーナーの判断: 1 日 5 回） */
  auctionHoursJst: [9, 12, 15, 18, 21] as readonly number[],
  /** 値幅の制限（前の日の最後の値段から ±15%） */
  priceBand: 0.15,
  /** 売買手数料（約定代金の 0.5%・最低 100 円。売り手と買い手の両方） */
  feeRate: 0.005,
  feeMin: 100,
  /** 注文の期限の最長（日本時間の日） */
  orderMaxDays: 5,
  /** 1 社が出しておける注文の数 */
  maxOpenOrders: 20,
  /** 差し戻した注文（断られた・期限が来た・一部だけ成立した）の理由を残す件数（プレイヤーの会社ごと。統合修正 v2.0 FIX-003） */
  keepRejects: 10,
  /** 新株: 1 回に発行済みの 20% まで・次まで 7 日・最低価格の既定は最後の値段の 90% */
  issueMaxRatio: 0.2,
  issueCooldownMs: 7 * 24 * 3_600_000,
  issueMinPriceRatio: 0.9,
  /** 自社株買いに使えるお金（現金 − 借金 の 50% まで） */
  buybackCashRatio: 0.5,
  /** 配当の割合の選択肢と、払ったあとに残す現金 */
  dividendRates: [0, 0.1, 0.3, 0.5, 0.7] as readonly number[],
  dividendReserve: 1_000_000,
  /** 経営指導料（オーナーの判断: 子会社の 1 週間の営業利益の 10%。固定） */
  mgmtFeeRate: 0.1,
  /** 理論株価: 直近 28 日（ゲーム内）の最終利益 × 365 × PER（5〜20。基準 10、売上の伸びで上下）＋ 純現金。下限は純資産の 0.8 倍 */
  profitWindowDays: 28,
  per: { base: 10, min: 5, max: 20, growthK: 25 },
  valueFloorRatio: 0.8,
  /** 公開買付け（TOB）: 最後の値段の 1.1 倍以上・期間 1〜3 日。創業家は理論株価の 1.3 倍以上で応じる */
  tobMinPremium: 1.1,
  tobMaxDays: 3,
  tobFamilyPremium: 1.3,
  /**
   * AI の投資家の最初の現金: AI 企業 1 社あたり 1,000 万円を、その会社の株を持つ投資家に持ち分で分ける（オーナーの判断 2026-12-02。
   * 案の「持っている株の値打ちの 50%」では、市場を作ったときの株価が実績のない値段のため、合わせて約 100 万円しかなかった）。
   * お金は増やさない（配当と売却代金だけ）
   */
  investorCashPerAi: 10_000_000,
  /** 残す記録 */
  keepTrades: 500,
  keepEvents: 300,
  keepCandleDays: 90,
} as const;

export type HolderId = `c:${string}` | `f:${string}` | `h:${string}` | `i:${string}`;

export type InvestorKind = 'stable' | 'growth' | 'short' | 'value' | 'whale' | 'risky' | 'long';

/** AI の投資家（設計書 6-2。種類ごとの性格は数値で持つ。判断は決まった計算で、LLM は使わない） */
export interface AiInvestor {
  id: string;
  kind: InvestorKind;
  name: string;
  /** 使えるお金（円。注文で預けている分は含まない） */
  cash: number;
  /** 注文で預けているお金 */
  reserved: number;
  /** 最初のお金（成績の基準） */
  startCash: number;
  /** リスク許容度（0〜1）・投資期間（日）・損切り（−の割合）・利益確定（＋の割合）・成長期待度・配当重視度（0〜1） */
  risk: number;
  horizonDays: number;
  stopLoss: number;
  takeProfit: number;
  growthPref: number;
  dividendPref: number;
  /** 銘柄ごとの平均取得価格（円/株） */
  avgCost: Record<string, number>;
  /** 成績（実現損益・受け取った配当・約定の数） */
  realized: number;
  dividends: number;
  trades: number;
  /** 投資判断の履歴（新しいものが後ろ。最大 20 件） */
  log: { at: number; text: string }[];
}

/** 1 つの会社の株（上場している銘柄） */
export interface Listing {
  companyId: Id;
  /** 発行済み株式数（自己株式を含む） */
  shares: number;
  /** 自己株式（議決権・配当なし） */
  treasury: number;
  /** 株主ごとの株数（自己株式を除く。合計 + treasury = shares） */
  holdings: Partial<Record<HolderId, number>>;
  /** 最後に成立した値段（円/株。まだ成立していなければ上場したときの理論株価） */
  lastPrice: number;
  /** 前の日本時間の日の最後の値段（値幅の制限の基準） */
  prevClose: number;
  /** 理論株価（円/株。毎日0時の同期で計算し直す） */
  theoretical: number;
  /** 理論株価のもとの株式価値（円）と PER（画面に出す） */
  value: number;
  per: number;
  /** 配当の割合（0・0.1・0.3・0.5・0.7） */
  dividendRate: number;
  /** 経営権を持つ者（議決権の 50% 超。誰もいなければ null） */
  controller: HolderId | null;
  /** 上場した時刻・最後に新株を発行した時刻 */
  listedAt: number;
  lastIssueAt: number | null;
  /** 会社が市場からいなくなった（破産 = 紙くず・精算した）。売買しない */
  delisted?: 'bankrupt' | 'settled';
}

/** 日足（日本時間の日ごと）: [日, 始値, 高値, 安値, 終値, 出来高] */
export type Candle = [day: string, open: number, high: number, low: number, close: number, volume: number];

/** 株式の出来事（発行・配当・自社株買い・経営権の移り変わり・上場など。画面の履歴と監査） */
export interface StockEvent {
  id: string;
  at: number;
  companyId: Id;
  kind: 'list' | 'incorporate' | 'issue' | 'dividend' | 'mgmtFee' | 'buyback' | 'control' | 'tob' | 'delist' | 'settle' | 'policy' | 'audit';
  text: string;
  amount?: number;
  shares?: number;
}

/** 注文（設計書 4-2）。買いのお金と売りの株は、注文したときに預かる */
export interface StockOrder {
  id: string;
  /** 受け付けた順（同じ値段なら先に受け付けた方から） */
  seq: number;
  /** 銘柄（会社） */
  companyId: Id;
  holder: HolderId;
  side: 'buy' | 'sell';
  /** 指値（円/株）。成行は null（次の成立の時刻だけ出す） */
  limit: number | null;
  qty: number;
  filled: number;
  /** 預かっているお金（買い。残りの数量 × 値段 ＋ 手数料の見込み） */
  escrow: number;
  /** これまでに約定した代金と、払った手数料（手数料は注文ごとに「代金の 0.5%・最低 100 円」を足しながら取る） */
  amount: number;
  fee: number;
  /** この時刻の成立まで出す */
  until: number;
  at: number;
  /** pending: 営業中の端末でお金を預かるのを待っている（成立には出さない） */
  state: 'pending' | 'open';
  /** 新株の発行（会社の売り。約定した分だけ株を作り、代金は会社に入る）・自社株買い（会社の買い。買った株は自己株式） */
  purpose?: 'issue' | 'buyback';
}

/**
 * 差し戻した注文（統合修正 v2.0 FIX-003）: 端末でお金を預かれなかった・期限までに成立しなかった・一部だけ成立した・
 * 売買が止まった注文。理由を画面に出す。プレイヤーの会社の注文だけ、会社ごとに STOCK.keepRejects 件まで（保存を大きくしない）
 */
export interface StockReject {
  id: string;
  holder: HolderId;
  companyId: Id;
  side: 'buy' | 'sell';
  limit: number | null;
  qty: number;
  filled: number;
  /** 差し戻した時刻 */
  at: number;
  reason: string;
}

/** 子会社の新株の発行の承認待ち（親がプレイヤーの会社のとき） */
export interface IssueRequest {
  id: string;
  companyId: Id;
  qty: number;
  minPrice: number;
  days: number;
  at: number;
}

/** 公開買付け（TOB。設計書 11-2） */
export interface TakeoverOffer {
  id: string;
  /** 買う会社 */
  bidder: Id;
  /** 対象の会社 */
  companyId: Id;
  price: number;
  qty: number;
  /** この時刻の成立のときに締める */
  until: number;
  at: number;
  /** 預かっているお金（数量 × 値段 ＋ 手数料） */
  escrow: number;
  /** pending: 営業中の端末でお金を預かるのを待っている */
  state: 'pending' | 'open';
  /** 応募（株主 → 株数。プレイヤーの会社が画面で応募する。AI は締めるときに決める） */
  tenders: Partial<Record<HolderId, number>>;
}

/** 約定（設計書 4-3 の記録） */
export interface Trade {
  id: string;
  at: number;
  companyId: Id;
  price: number;
  qty: number;
  buyer: HolderId;
  seller: HolderId;
}

/** 会社の株の成績（ポートフォリオ。平均取得価格・実現損益・受け取った配当） */
export interface StockBook {
  avgCost: Record<string, number>;
  realized: number;
  dividends: number;
  trades: number;
}

export interface StockMarket {
  schema: number;
  /** 通し番号（注文・約定・出来事の一意の ID） */
  seq: number;
  listings: Record<Id, Listing>;
  investors: AiInvestor[];
  /** 生きている注文（受け付けた順） */
  orders: StockOrder[];
  /** 約定（新しいものが後ろ。最大 keepTrades 件） */
  trades: Trade[];
  /** 値幅の基準（prevClose）を決めた日本時間の日 */
  closeDay: string | null;
  /** 会社ごとの株の成績（会社の id） */
  books: Record<string, StockBook>;
  /** 子会社の新株の承認待ち・公開買付け */
  approvals: IssueRequest[];
  tobs: TakeoverOffer[];
  /** 配当・経営指導料を払った週（その週の月曜日の日本時間の日付） */
  paidWeek: string | null;
  /** 競争期間が終わって精算した（もう売買しない） */
  closed: boolean;
  /** 日足（会社ごと。最大 keepCandleDays 日）。売買の成立の時刻だけ書き換わるので、保存は別の塊にする */
  candles: Record<Id, Candle[]>;
  events: StockEvent[];
  /** 最後に売買をまとめて成立させた時刻（その成立の時刻。同じ時刻を二度しない）・理論株価を計算した期間 */
  lastAuctionAt: number;
  valuedPeriod: string | null;
  /** 差し戻した注文と理由（前の版にはない。統合修正 v2.0 FIX-003） */
  rejected?: StockReject[];
}

/** 2: AI の投資家の最初の現金を「AI 企業 1 社あたり 1,000 万円」に（1 の市場には足す） */
/** 3: AI 企業（独立）の配当を 30% に */
export const STOCK_SCHEMA = 3;

export const holderCompany = (h: HolderId): string | null => (h.startsWith('c:') ? h.slice(2) : null);

/** 議決権のある株の合計 */
export function votingShares(l: Listing): number {
  return l.shares - l.treasury;
}

export function holdingOf(l: Listing, h: HolderId): number {
  return l.holdings[h] ?? 0;
}

/** 株主の割合（議決権のある株に対する。0〜1） */
export function ratioOf(l: Listing, h: HolderId): number {
  const v = votingShares(l);
  return v > 0 ? holdingOf(l, h) / v : 0;
}

/** 経営権を持つ者（整数で「持つ株 × 2 > 議決権のある株の合計」。2 者が同時に満たすことはない） */
export function controllerOf(l: Listing): HolderId | null {
  const total = votingShares(l);
  for (const [h, n] of Object.entries(l.holdings) as [HolderId, number][]) if (n * 2 > total) return h;
  return null;
}

/** 親（子会社なら経営権を持つ者。創業者・創業家が持つか、誰も持たなければ独立で null） */
export function parentOf(l: Listing): HolderId | null {
  const c = l.controller;
  if (!c || c === `f:${l.companyId}` || c === `h:${l.companyId}`) return null;
  return c;
}

/** 株を動かす（持ち株を減らして足す。足りなければ投げる。0 になった株主は消す） */
export function moveShares(l: Listing, from: HolderId, to: HolderId, n: number): void {
  if (!Number.isInteger(n) || n <= 0) throw new Error(`bad share count ${n}`);
  const have = holdingOf(l, from);
  if (have < n) throw new Error(`not enough shares: ${from} has ${have}, needs ${n}`);
  if (have === n) delete l.holdings[from];
  else l.holdings[from] = have - n;
  l.holdings[to] = holdingOf(l, to) + n;
}

/** 新しい株を発行して渡す */
export function issueTo(l: Listing, to: HolderId, n: number): void {
  if (!Number.isInteger(n) || n <= 0) throw new Error(`bad share count ${n}`);
  l.shares += n;
  l.holdings[to] = holdingOf(l, to) + n;
}

/** 株主の株を自己株式にする（自社株買い） */
export function toTreasury(l: Listing, from: HolderId, n: number): void {
  if (!Number.isInteger(n) || n <= 0) throw new Error(`bad share count ${n}`);
  const have = holdingOf(l, from);
  if (have < n) throw new Error(`not enough shares: ${from} has ${have}, needs ${n}`);
  if (have === n) delete l.holdings[from];
  else l.holdings[from] = have - n;
  l.treasury += n;
}

/** 新株を発行したときの割合の変わり方（発行の前に画面で見せる。設計書 3-4） */
export interface DilutionLine {
  holder: HolderId;
  shares: number;
  before: number;
  after: number;
}

export function dilution(l: Listing, add: number, buyer?: HolderId): { lines: DilutionLine[]; sharesAfter: number } {
  const before = votingShares(l);
  const after = before + add;
  const lines: DilutionLine[] = (Object.entries(l.holdings) as [HolderId, number][])
    .map(([h, n]) => ({ holder: h, shares: n, before: before > 0 ? n / before : 0, after: after > 0 ? (n + (h === buyer ? add : 0)) / after : 0 }))
    .sort((a, b) => b.shares - a.shares);
  if (buyer && !l.holdings[buyer] && add > 0) lines.push({ holder: buyer, shares: 0, before: 0, after: add / after });
  return { lines, sharesAfter: l.shares + add };
}

/**
 * 銘柄の整合を確かめる（問題の一覧。空なら正しい）: 株数は 0 以上の整数、株主の合計 + 自己株式 = 発行済み、
 * 経営権を持つ者が記録と合う、値段は 1 円以上の整数
 */
export function auditListing(l: Listing): string[] {
  const out: string[] = [];
  let sum = 0;
  for (const [h, n] of Object.entries(l.holdings)) {
    if (!Number.isInteger(n) || (n as number) <= 0) out.push(`${l.companyId}: ${h} の株数が不正（${n}）`);
    sum += n as number;
  }
  if (!Number.isInteger(l.shares) || l.shares <= 0) out.push(`${l.companyId}: 発行済み株式数が不正（${l.shares}）`);
  if (!Number.isInteger(l.treasury) || l.treasury < 0 || l.treasury >= l.shares) out.push(`${l.companyId}: 自己株式が不正（${l.treasury}）`);
  if (sum + l.treasury !== l.shares) out.push(`${l.companyId}: 株主の合計 ${sum} + 自己株式 ${l.treasury} ≠ 発行済み ${l.shares}`);
  if (controllerOf(l) !== l.controller) out.push(`${l.companyId}: 経営権の記録が合わない`);
  for (const p of [l.lastPrice, l.prevClose, l.theoretical]) if (!Number.isInteger(p) || p < 1) out.push(`${l.companyId}: 値段が不正（${p}）`);
  return out;
}

/** 株式市場全体の整合（銘柄ごと＋AI の投資家のお金） */
export function auditStocks(sm: StockMarket): string[] {
  const out: string[] = [];
  for (const l of Object.values(sm.listings)) out.push(...auditListing(l));
  for (const iv of sm.investors) {
    if (!Number.isInteger(iv.cash) || iv.cash < 0) out.push(`${iv.name}: お金が不正（${iv.cash}）`);
    if (!Number.isInteger(iv.reserved) || iv.reserved < 0) out.push(`${iv.name}: 預けたお金が不正（${iv.reserved}）`);
  }
  return out;
}

export function nextStockId(sm: StockMarket, prefix: string): string {
  sm.seq += 1;
  return `${prefix}${sm.seq.toString(36)}`;
}

export function stockEvent(sm: StockMarket, e: Omit<StockEvent, 'id'>): StockEvent {
  const ev = { id: nextStockId(sm, 'e'), ...e };
  sm.events.push(ev);
  if (sm.events.length > STOCK.keepEvents) sm.events.splice(0, sm.events.length - STOCK.keepEvents);
  return ev;
}
