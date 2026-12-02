// 株式（docs/STOCK_PLAN.md 4 章 H・I）: 理論株価と、会社が持つ他社株の値打ち。
//
// 株式価値 = max(年間の利益の見込み × PER, 0) × 確かさ ＋ 純現金（現金 − 借金）＋ 持っている他社株
//   年間の利益の見込み = 直近 28 日（ゲーム内の確定した日）の最終利益の平均 × 365
//   確かさ = 確定した日の数 ÷ 28（28 日以上は 1。始めたばかりの数日の利益で値段が何十倍にも跳ねないように）
//   PER = 10 を基準に、売上の伸び（直近 14 日 ÷ その前の 14 日 − 1）× 25 を足す（5〜20）
// 下限: （純資産 ＋ 持っている他社株）× 0.8。理論株価 = 株式価値 ÷（発行済み − 自己株式）。1 円未満は 1 円。
// 持っている他社株は、最後の値段と理論株価の低い方で数える（薄い取引で値段をつり上げて水増しされないため）。
// 理論株価は毎日0時の同期で計算し直す（売買の値段とは別のデータ。設計書 5 章）。

import type { MarketCompany, MarketState } from '../market';
import type { GameState } from '../types';
import { enterpriseValue } from '../sim/metrics';
import { totalDebt } from '../sim/economy';
import { STOCK, holdingOf, type Listing, type StockMarket } from './model';

export interface Valuation {
  /** 年間の利益の見込み（円） */
  annual: number;
  per: number;
  /** 純現金（現金 ＋ 貸したお金 − 借金） */
  netCash: number;
  /** 持っている他社株の値打ち */
  holdings: number;
  /** 下限（純資産 ＋ 他社株 の 0.8 倍） */
  floor: number;
  /** 株式価値（円） */
  value: number;
}

export function netCash(s: GameState): number {
  return s.money + (s.companyCredit?.lent ?? 0) - totalDebt(s);
}

/** 直近の確定した日の記録（新しい順に n 日） */
function recentDays(c: MarketCompany, n: number) {
  return c.days.slice(-n);
}

export function annualProfit(c: MarketCompany): number {
  const ds = recentDays(c, STOCK.profitWindowDays);
  if (ds.length === 0) return 0;
  return Math.round((ds.reduce((a, d) => a + d.finalProfit, 0) / ds.length) * 365);
}

/** 売上の伸び（直近 14 日 ÷ その前の 14 日 − 1。日が足りなければ 0） */
export function salesGrowth(c: MarketCompany): number {
  const half = STOCK.profitWindowDays / 2;
  const ds = recentDays(c, STOCK.profitWindowDays);
  if (ds.length < STOCK.profitWindowDays) return 0;
  const prior = ds.slice(0, half).reduce((a, d) => a + d.netSales, 0);
  const recent = ds.slice(half).reduce((a, d) => a + d.netSales, 0);
  return prior > 0 ? recent / prior - 1 : 0;
}

export function perOf(c: MarketCompany): number {
  const p = STOCK.per;
  return Math.min(p.max, Math.max(p.min, p.base + p.growthK * salesGrowth(c)));
}

/** 1 株の値打ちとして数える値段（最後の値段と理論株価の低い方） */
export function prudentPrice(l: Listing): number {
  return l.delisted === 'bankrupt' ? 0 : Math.min(l.lastPrice, l.theoretical);
}

/** 会社が持っている他社株の値打ち（円） */
export function holdingsValue(sm: StockMarket | undefined, companyId: string): number {
  if (!sm) return 0;
  let v = 0;
  for (const l of Object.values(sm.listings)) {
    if (l.companyId === companyId) continue;
    const n = holdingOf(l, `c:${companyId}`);
    if (n > 0) v += n * prudentPrice(l);
  }
  return v;
}

/** 企業価値（純資産 ＋ 持っている他社株。株式会社化の条件にも使う） */
export function companyValue(m: MarketState, c: MarketCompany): number {
  return enterpriseValue(c.state) + holdingsValue(m.stocks, c.id);
}

/** 利益の評価の確かさ（確定した日が 28 日に満たないうちは、その割合だけ利益を評価に入れる。始めたばかりの数日で値段が跳ねないように） */
export function earningsConfidence(c: MarketCompany): number {
  return Math.min(1, c.days.length / STOCK.profitWindowDays);
}

export function valuation(m: MarketState, c: MarketCompany): Valuation {
  const annual = annualProfit(c);
  const per = perOf(c);
  const cash = netCash(c.state);
  const holdings = holdingsValue(m.stocks, c.id);
  const floor = Math.round((enterpriseValue(c.state) + holdings) * STOCK.valueFloorRatio);
  const earn = Math.max(0, annual * per) * earningsConfidence(c) + cash + holdings;
  return { annual, per, netCash: cash, holdings, floor, value: Math.round(Math.max(earn, floor)) };
}

/** 理論株価（円/株。1 円以上の整数） */
export function priceFromValue(value: number, l: Pick<Listing, 'shares' | 'treasury'>): number {
  const n = l.shares - l.treasury;
  return Math.max(1, Math.round(value / Math.max(1, n)));
}

/** 銘柄の理論株価を計算し直す（会社がもういなければ何もしない） */
export function revalueListing(m: MarketState, l: Listing): void {
  if (l.delisted) return;
  const c = m.companies.find((x) => x.id === l.companyId);
  if (!c) return;
  const v = valuation(m, c);
  l.value = v.value;
  l.per = Math.round(v.per * 10) / 10;
  l.theoretical = priceFromValue(v.value, l);
}
