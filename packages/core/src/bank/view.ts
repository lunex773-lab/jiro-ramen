// JIRO BANK（docs/BANK_PLAN.md 9 章）: 銀行の画面に渡す形。ほかの人の口座の額は渡さない（合計だけ）。

import type { Id } from '../types';
import type { MarketState } from '../market';
import type { BankGame, BankRatePoint, BankTotals, BankTx } from './model';
import { BANK } from './config';
import { interest24h, settleInterest } from './interest';
import { bankOf, depositable } from './ops';
import { nextRate, payableRate } from './rate';

export interface BankAccountView {
  no: string;
  openedAt: number;
  /** 本人がまだ開いていない（送金を受け取ってできた）口座 */
  auto?: boolean;
  bal: number;
  /** 発生したが、まだ残高に入れていない利息（now の時点）と、その端数（分母 INTEREST_DIV） */
  due: number;
  rem: number;
  /** 直近 24 時間に獲得した利息・獲得した利息の累計 */
  day: number;
  cum: number;
  /** 取引の記録（新しい順。利息の付与を含む） */
  tx: BankTx[];
}

export interface BankView {
  now: number;
  openedAt: number;
  /** 今の年利（bp）・表の年利（bp）・準備金で払える上限（bp。預金がなければ null） */
  bp: number;
  tb: number;
  payable: number | null;
  /** 直近 7 日間のカジノの純利益 */
  sum: number;
  next: { bp: number; need: number } | null;
  funds: { house: number; retained: number; reserve: number; owed: number; dep: number; debtOwn: number; debtReserve: number };
  totals: BankTotals;
  /** 1 時間ごとの純利益 [時の番号, 純利益, 決済の数] */
  hours: [number, number, number][];
  rates: BankRatePoint[];
  games: Partial<Record<BankGame, [number, number, number]>>;
  /** 口座の数 */
  accounts: number;
  me: BankAccountView | null;
  /** 今預けられる額の上限（サーバーが確かめたお金。営業中は今日の売上を含まない） */
  cash: number;
  /** 送金できる相手 */
  to: { id: Id; name: string }[];
}

/** 銀行の様子（自分の会社の口座の中身つき）。時計は進むが、保存しなくても次に同じ結果になる */
export function bankView(m: MarketState, companyId: Id | null, now: number): BankView {
  const { b, log } = bankOf(m, now);
  const a = companyId ? b.accounts[companyId] : undefined;
  if (a) settleInterest(b, a);
  const pay = payableRate(b.reserve, b.dep);
  const mine = companyId ? m.companies.find((c) => c.id === companyId) : undefined;
  const own = a && companyId ? [...(log.tx[companyId] ?? []), ...(log.interest[companyId] ?? [])] : [];
  return {
    now,
    openedAt: b.openedAt,
    bp: b.bp,
    tb: b.tb,
    payable: Number.isFinite(pay) ? pay : null,
    sum: b.sum,
    next: nextRate(b.sum),
    funds: { house: b.house, retained: b.retained, reserve: b.reserve, owed: b.owed, dep: b.dep, debtOwn: b.debtOwn, debtReserve: b.debtReserve },
    totals: { ...b.totals },
    hours: b.hours.map((h) => [...h]),
    rates: b.rates.map((r) => ({ ...r })),
    games: JSON.parse(JSON.stringify(b.games)) as BankView['games'],
    accounts: Object.keys(b.accounts).length,
    me: a
      ? {
          no: a.no,
          openedAt: a.openedAt,
          ...(a.joined === null ? { auto: true } : {}),
          bal: a.bal,
          due: a.due,
          rem: a.rem,
          day: interest24h(b, a, now),
          cum: a.cum,
          tx: own.sort((x, y) => y.at - x.at || parseInt(y.id, 36) - parseInt(x.id, 36)).slice(0, BANK.keepTx + BANK.keepInterest),
        }
      : null,
    cash: mine ? depositable(m, mine) : 0,
    to: m.companies.filter((c) => c.kind === 'player' && c.status === 'active' && c.id !== companyId).map((c) => ({ id: c.id, name: c.name })),
  };
}

/** 金利が変わったときに、銀行の画面を開いている人へ送る差分 */
export interface BankRatePush {
  t: 'rate';
  at: number;
  bp: number;
  tb: number;
  sum: number;
  reserve: number;
  dep: number;
}

export function bankRatePush(m: MarketState): BankRatePush | null {
  const b = m.bank;
  return b ? { t: 'rate', at: b.at, bp: b.bp, tb: b.tb, sum: b.sum, reserve: b.reserve, dep: b.dep } : null;
}
