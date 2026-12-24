// JIRO BANK（docs/BANK_PLAN.md 5 章）: 利息。
//
// 利息 = 預金残高 × 年利 × 経過時間 ÷ 1 年 × 速さ（10 倍）。1 円未満は切り捨て、端数は次に持ち越す。
// 毎秒は計算しない。銀行は「指数」（Σ 年利 × 時間）を 1 つだけ進め、口座は前に数えたときの指数を覚える:
//   利息 = 残高 × (今の指数 − 前の指数) ÷ 分母
// 残高が変わる前に必ず数えるので、残高や金利が何回変わっても、前後の期間を分けて足したものと 1 円も違わない。
//
// 時刻はサーバーが渡したものだけを使う。だれも見ていない間は止まっていて、次に動かすときに 1 時間ごとに順に進める
// （集計から外れる時間・準備金で決まる金利・日本時間 0 時の利息の付与を、起きた順に）。いつ動かしても同じ結果になる

import { DAY_MS } from '../jst';
import { BANK, HOUR_MS, INTEREST_DIV } from './config';
import type { BankAccount, BankLog, BankState, BankTx } from './model';
import { refreshRate } from './rate';

const DIV = BigInt(INTEREST_DIV);
/** 日本時間の 0 時までのずれ */
const JST_MS = 9 * HOUR_MS;

export function nextBankId(b: BankState): string {
  b.seq += 1;
  return b.seq.toString(36);
}

/** 口座の利息を、銀行が数え終わった時刻まで数える（残高には入れない） */
export function settleInterest(b: BankState, a: BankAccount): void {
  const d = b.idx - a.idx;
  if (d <= 0) return;
  a.idx = b.idx;
  if (a.bal <= 0) return;
  const num = BigInt(a.bal) * BigInt(d) + BigInt(a.rem);
  const yen = Number(num / DIV);
  a.rem = Number(num % DIV);
  a.due += yen;
  a.cum += yen;
}

/** 発生した利息を残高に入れる（利息の付与）。入れた額を返す */
export function creditInterest(b: BankState, log: BankLog, a: BankAccount, at: number): number {
  settleInterest(b, a);
  const amt = a.due;
  if (amt <= 0) return 0;
  a.due = 0;
  a.bal += amt;
  b.dep += amt;
  b.owed -= amt;
  b.totals.paid += amt;
  pushLog(log.interest, a.id, { id: nextBankId(b), at, k: 'interest', amt, bal: a.bal }, BANK.keepInterest);
  return amt;
}

export function pushLog(to: Record<string, BankTx[]>, id: string, tx: BankTx, keep: number): void {
  const list = (to[id] ??= []);
  list.push(tx);
  if (list.length > keep) list.splice(0, list.length - keep);
}

/** 銀行全体の利息を to まで数える（準備金から未払い利息へ移す）。間に金利・預金は変わらないこと */
function accrue(b: BankState, to: number): void {
  const d = b.bp * (to - b.at);
  b.at = to;
  if (d <= 0) return;
  b.idx += d;
  if (b.dep <= 0) return;
  const num = BigInt(b.dep) * BigInt(d) + BigInt(b.rem);
  const yen = Number(num / DIV);
  b.rem = Number(num % DIV);
  b.reserve -= yen;
  b.owed += yen;
  b.totals.accrued += yen;
}

/** 毎時 0 分: 7 日より古い時間を外す・日本時間 0 時なら利息を口座に入れる・金利を計算し直す */
function onHour(b: BankState, log: BankLog, at: number, now: number): void {
  const first = at / HOUR_MS - (BANK.windowHours - 1);
  while (b.hours.length > 0 && b.hours[0]![0] < first) b.sum -= b.hours.shift()![1];
  if ((at + JST_MS) % DAY_MS === 0) for (const a of Object.values(b.accounts)) creditInterest(b, log, a, at);
  // 直近 24 時間の利息を出すための、毎時 0 分の累計
  if (now - at <= 26 * HOUR_MS) {
    for (const a of Object.values(b.accounts)) {
      settleInterest(b, a);
      a.h.push(a.cum);
      if (a.h.length > 26) a.h.splice(0, a.h.length - 26);
    }
  } else for (const a of Object.values(b.accounts)) if (a.h.length > 0) a.h = [];
  refreshRate(b, at);
}

/** 銀行の時計を now まで進める。実際の金利が変わったら true */
export function bankAdvance(b: BankState, log: BankLog, now: number): boolean {
  const was = b.bp;
  while (b.at < now) {
    const hour = (Math.floor(b.at / HOUR_MS) + 1) * HOUR_MS;
    if (hour > now) {
      accrue(b, now);
      break;
    }
    accrue(b, hour);
    onHour(b, log, hour, now);
  }
  return b.bp !== was;
}

/** 直近 24 時間に獲得した利息（settleInterest のあとで。1 時間の間は比例で分ける） */
export function interest24h(b: BankState, a: BankAccount, now: number): number {
  const from = now - DAY_MS;
  if (a.openedAt >= from) return a.cum;
  // h の最後は「今の時間のはじめ」の累計
  const last = Math.floor(b.at / HOUR_MS);
  const at = from / HOUR_MS;
  const i = a.h.length - 1 - (last - Math.floor(at));
  const lo = a.h[i];
  if (lo === undefined) return a.h.length > 0 ? a.cum - a.h[0]! : 0;
  const hi = a.h[i + 1] ?? a.cum;
  return a.cum - Math.round(lo + (hi - lo) * (at - Math.floor(at)));
}
