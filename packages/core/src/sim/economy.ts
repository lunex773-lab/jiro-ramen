// 経済（設計書 14）。
// 現金の動き（キャッシュフロー）と損益（P/L）を分けて記録する。
//  - 食材の購入: 現金だけ減る（在庫という資産に変わる）
//  - 食材の使用: 提供時に売上原価、廃棄時に廃棄損として P/L に計上
//  - 設備購入: 現金だけ減る（投資）
// 同じ key の現金取引は一度しか適用しない（二重計上・二重支払いの防止）。

import type { DayReport, DayStats, GameState, Txn, TxnType } from '../types';
import { newId, yen } from '../util';

export function emptyDayStats(): DayStats {
  return {
    sales: 0, refunds: 0, cogs: 0, waste: 0, wages: 0, rent: 0, upkeep: 0, utilities: 0, repairs: 0,
    hiring: 0, ads: 0, interest: 0, purchases: 0, capex: 0,
    served: 0, customers: 0, lost: 0, balked: 0, totalSeatWait: 0, totalQueueWait: 0,
    satisfactionSum: 0, satisfactionCount: 0, mistakes: 0, stockouts: 0, complaints: 0, breakdowns: 0, remakes: 0,
    wasteItems: {},
    stockoutItems: {},
    usedItems: {},
  };
}

/** 品切れを数える（内訳つき） */
export function noteStockout(s: GameState, what: string): void {
  s.today.stockouts += 1;
  const m = (s.today.stockoutItems ??= {});
  m[what] = (m[what] ?? 0) + 1;
}

/** 純売上 = 売上 − 返金（統合進化設計書 v2.1 §4.2） */
export function netSales(d: DayStats): number {
  return d.sales - d.refunds;
}

/**
 * 営業利益 = 純売上 − 原価 − 廃棄 − 人件費 − 家賃 − 維持費 − 光熱費 − 修理費 − 採用費（設計書 v2.1 §4.2）。
 * 利息は営業外なので含めない（以前は含めていた。古い日報の operatingProfit は利息を引いた値）
 */
export function operatingProfit(d: DayStats): number {
  return netSales(d) - d.cogs - d.waste - d.wages - d.rent - d.upkeep - d.utilities - d.repairs - d.hiring - (d.ads ?? 0);
}

/** 最終利益 = 営業利益 − 利息 */
export function finalProfit(d: DayStats): number {
  return operatingProfit(d) - d.interest;
}

/**
 * 日報の最終利益（古い日報は operatingProfit が利息込みの値だったので、それをそのまま最終利益とみなす）
 */
export function reportFinalProfit(r: { finalProfit?: number; operatingProfit: number }): number {
  return r.finalProfit ?? r.operatingProfit;
}

/** 損益と現金の項目（閉店後の支払いを日報に足すときに使う） */
export const STAT_MONEY: readonly (keyof DayStats)[] = ['sales', 'refunds', 'cogs', 'waste', 'wages', 'rent', 'upkeep', 'utilities', 'repairs', 'hiring', 'ads', 'interest', 'purchases', 'capex'];

/**
 * 閉店の精算のあとに動いたお金（夜の自動発注・閉店後の採用・設備・拡張・椅子・仕入れなど）を、その日の日報に足す。
 * 翌日へ進む直前に呼ぶ（日報の期末の現金 = 翌日の期首の現金になる）
 */
export function foldIntoLastReport(s: GameState): void {
  const r = s.history[s.history.length - 1];
  if (!r || r.day !== s.day) return;
  for (const k of STAT_MONEY) {
    const delta = ((s.today[k] as number | undefined) ?? 0) - ((r[k] as number | undefined) ?? 0);
    if (delta !== 0) (r as unknown as Record<string, number>)[k] = ((r[k] as number | undefined) ?? 0) + delta;
  }
  r.operatingProfit = operatingProfit(r);
  r.finalProfit = finalProfit(r);
  r.netSales = netSales(r);
  r.cashEnd = s.money;
}

/** 店の日報を残す日数 */
export const HISTORY_KEEP = 60;
/** 食材ごとの内訳（使用量・品切れ・廃棄）と店長の予測の中身を残す、最近の日報の数（発注・仕込みの目安は最近7営業日を見る） */
export const HISTORY_DETAIL_DAYS = 14;
/** 内訳を残す、1杯以上出した最近の日報の数（休みが続いても、目安に使う営業日の内訳は残す） */
export const HISTORY_DETAIL_OPEN_DAYS = 10;

/**
 * 店の日報に1日分を足し、古い日報を整える（日報の数は HISTORY_KEEP まで）。
 * 最近の日報（HISTORY_DETAIL_DAYS 件と、1杯以上出した HISTORY_DETAIL_OPEN_DAYS 件）以外は、食材ごとの内訳と予測の中身を省く。
 * 店が多い会社では日報が状態の大半を占め、共通市場でサーバーへ送るデータが大きくなりすぎていた（金額・杯数などの数字は残す）
 */
export function pushHistory(hist: DayReport[], report: DayReport): void {
  hist.push(report);
  if (hist.length > HISTORY_KEEP) hist.splice(0, hist.length - HISTORY_KEEP);
  let open = 0;
  for (let i = hist.length - 1; i >= 0; i--) {
    const r = hist[i]!;
    const recent = hist.length - 1 - i < HISTORY_DETAIL_DAYS || (r.served > 0 && open < HISTORY_DETAIL_OPEN_DAYS);
    if (r.served > 0) open += 1;
    if (!recent) compactReport(r);
  }
}

/** 日報から食材ごとの内訳と予測の中身を省く（何度呼んでも同じ） */
export function compactReport(r: DayReport): void {
  if (r.usedItems !== undefined) delete r.usedItems;
  if (r.receivedItems !== undefined) delete r.receivedItems;
  if (r.disposedItems !== undefined) delete r.disposedItems;
  if (r.stockoutItems !== undefined) delete r.stockoutItems;
  if (r.wasteItems && Object.keys(r.wasteItems).length > 0) r.wasteItems = {};
  if (r.managerOrder?.forecast) delete r.managerOrder.forecast;
  if (r.managerExpress && Object.keys(r.managerExpress.items).length > 0) r.managerExpress.items = {};
}

const TXN_KEEP_DAYS = 2;
/** 取引の一覧に残す最大の件数（画面に出す最近の取引。お金の確かめは台帳で行うので、捨ててもよい） */
export const TXN_KEEP_MAX = 400;

export function hasTxn(s: GameState, key: string): boolean {
  return s.transactions.some((t) => t.key === key);
}

/**
 * 現金を動かす。amount は増加なら正、支出なら負。
 * 残高不足の支出は allowNegative=false なら失敗（false を返し何も変えない）。
 */
export function cash(
  s: GameState,
  type: TxnType,
  amount: number,
  memo: string,
  key: string | null = null,
  allowNegative = false,
): boolean {
  const amt = yen(amount);
  const k = key ?? newId(s, 'tx');
  if (key !== null && hasTxn(s, key)) return false;
  if (amt < 0 && !allowNegative && s.money + amt < 0) return false;
  appendTxn(s, { id: newId(s, 'T'), day: s.day, t: Math.round(s.t * 10) / 10, type, amount: amt, memo, key: k });
  return true;
}

/**
 * 取引を1つ入れる（お金・取引の一覧・台帳を一緒に動かす。cash とサーバーの差分（company-money.ts）が使う。
 * 同じ id・同じ key の取引がもうあれば何もしない（false）
 */
export function pushTxn(s: GameState, tx: Txn): boolean {
  if (s.transactions.some((t) => t.id === tx.id || t.key === tx.key)) return false;
  appendTxn(s, { ...tx });
  return true;
}

function appendTxn(s: GameState, tx: Txn): void {
  s.money += tx.amount;
  s.transactions.push(tx);
  // 台帳（種類ごとの累計）は捨てない。取引の一覧を捨てても、お金の動きを確かめられる（共通市場の確かめ。verify.ts）
  const row = ((s.ledger ??= {})[tx.type] ??= [0, 0, 0]);
  if (tx.amount >= 0) row[0] += tx.amount;
  else row[1] += tx.amount;
  row[2] += 1;
  // 古い取引は日次レポートに集計済みなので捨てる
  const minDay = s.day - TXN_KEEP_DAYS;
  if (s.transactions.length > TXN_KEEP_MAX || (s.transactions[0] && s.transactions[0].day < minDay)) {
    s.transactions = s.transactions.filter((t) => t.day >= minDay).slice(-TXN_KEEP_MAX);
  }
}

export type PLField = 'sales' | 'refunds' | 'cogs' | 'waste' | 'wages' | 'rent' | 'upkeep' | 'utilities' | 'repairs' | 'hiring' | 'ads' | 'interest' | 'purchases' | 'capex';

/** 損益に計上する（現金は動かさない） */
export function recordPL(s: GameState, field: PLField, amount: number): void {
  s.today[field] = yen((s.today[field] ?? 0) + amount);
}

/** 支払い（現金・P/L 両方）。資金不足なら false */
export function spend(s: GameState, type: TxnType, field: PLField, amount: number, memo: string, key: string | null = null): boolean {
  if (amount <= 0) return true;
  if (!cash(s, type, -amount, memo, key)) return false;
  recordPL(s, field, amount);
  return true;
}

export function totalDebt(s: GameState): number {
  return s.arrears.reduce((a, b) => a + b.amount, 0) + s.loans.reduce((a, b) => a + b.remaining, 0) + (s.companyCredit?.owed ?? 0);
}
