// JIRO BANK（docs/BANK_PLAN.md 4 章）: 金利。
//
// 実際の金利 = min(直近 7 日間の純利益で決まる表の金利, 準備金でこの先 7 日分を払える金利)。
// 準備金を超える金利は出さない。画面に出す金利と、利息の計算に使う金利は同じもの（BankState.bp）

import { BANK, INTEREST_DIV } from './config';
import type { BankState } from './model';

/** 直近 7 日間の純利益 → 表の年利（bp）。境目の額は上の段・負の額は一番下の段 */
export function tableRate(sum: number): number {
  for (const r of BANK.rates) if (sum >= r.from) return r.bp;
  return BANK.rates[BANK.rates.length - 1]!.bp;
}

/** 次の段の年利と、あといくらの純利益で上がるか（一番上なら null） */
export function nextRate(sum: number): { bp: number; need: number } | null {
  let next: { bp: number; need: number } | null = null;
  for (const r of BANK.rates) {
    if (sum >= r.from) return next;
    next = { bp: r.bp, need: r.from - sum };
  }
  return next;
}

/** 準備金で決まる金利を刻みに切り捨てる */
function quantize(bp: number): number {
  return bp >= BANK.fineBelow ? Math.floor(bp / BANK.step) * BANK.step : Math.floor(bp);
}

/** 準備金（円）で、この先 7 日分を払える年利の上限（bp）。預金がなければ上限なし（準備金がなければ 0） */
export function payableRate(reserve: number, dep: number): number {
  if (reserve <= 0) return 0;
  if (dep <= 0) return Number.POSITIVE_INFINITY;
  const bp = (BigInt(Math.floor(reserve)) * BigInt(INTEREST_DIV)) / (BigInt(dep) * BigInt(BANK.horizonMs));
  return bp > 1_000_000n ? 1_000_000 : Number(bp);
}

/** 実際の年利（bp）。画面の「預けたあとの金利」の目安にも使う */
export function appliedRate(sum: number, reserve: number, dep: number): number {
  const table = tableRate(sum);
  const pay = payableRate(reserve, dep);
  return pay >= table ? table : quantize(pay);
}

/** 移り変わりの記録に残すほどの変化か（段が変わった・5 bp かつ 1 割以上動いた・毎時 0 分） */
function notable(b: BankState, bp: number, tb: number, at: number): boolean {
  const last = b.rates[b.rates.length - 1];
  if (!last) return true;
  if (last.bp === bp && last.tb === tb) return false;
  if (last.tb !== tb || last.bp === 0 || bp === 0 || at % 3_600_000 === 0) return true;
  return Math.abs(bp - last.bp) >= Math.max(BANK.step, Math.ceil(last.bp / 10));
}

/** 金利を計算し直す（決済のまとまりが届いた・毎時 0 分・預金の合計が変わったとき）。実際の金利が変わったら true */
export function refreshRate(b: BankState, at: number): boolean {
  const tb = tableRate(b.sum);
  const bp = appliedRate(b.sum, b.reserve, b.dep);
  if (notable(b, bp, tb, at)) {
    b.rates.push({ at, bp, tb, sum: b.sum });
    if (b.rates.length > BANK.keepRates) b.rates.splice(0, b.rates.length - BANK.keepRates);
  }
  const changed = bp !== b.bp;
  b.bp = bp;
  b.tb = tb;
  return changed;
}
