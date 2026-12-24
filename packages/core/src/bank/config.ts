// JIRO BANK（docs/BANK_PLAN.md。オーナーの指示書 2026-12-25）: 銀行の数字の設定。金利の表・割合・速さはここだけを変えれば変わる。
//
// 金利は整数の「bp」（1 bp = 年利 0.01%。5% = 500）で持つ。金額は円の整数。割合は 1 万分率。
// 小数のまま足し引きすると誤差がたまるので、利息の計算は整数（interest.ts）だけで行う

import { DAY_MS } from '../jst';

/** 1 年（ミリ秒。365 日） */
export const YEAR_MS = 365 * DAY_MS;
export const HOUR_MS = 3_600_000;

export interface BankRateRow {
  /** 直近 7 日間の純利益がこの額以上（境目の額はこの段に入る） */
  from: number;
  /** 年利（bp） */
  bp: number;
}

export const BANK = {
  /** 直近 7 日間 = 1 時間ごとの区切り 168 個（今の時間を含む） */
  windowHours: 168,
  /**
   * 直近 7 日間のカジノの純利益 → 年利（上から見て、最初に「以上」になる段。境目の額は上の段。負の額は一番下の段）。
   * 1 億円未満 0.5%・1 億 1%・5 億 2%・10 億 3%・50 億 4%・100 億 5%
   */
  rates: [
    { from: 10_000_000_000, bp: 500 },
    { from: 5_000_000_000, bp: 400 },
    { from: 1_000_000_000, bp: 300 },
    { from: 500_000_000, bp: 200 },
    { from: 100_000_000, bp: 100 },
    { from: Number.NEGATIVE_INFINITY, bp: 50 },
  ] as readonly BankRateRow[],
  /** 利息の速さ（10 倍。ゲームの 1 年 = 現実の 36.5 日。オーナーの判断 2026-12-25） */
  speed: 10,
  /** カジノの純利益の分け方（1 万分率。合計 10,000）: 利息還元準備金 20%・銀行内部留保 30%・カジノ運営資金 50% */
  share: { reserve: 2_000, retained: 3_000, house: 5_000 },
  /** 準備金で、この先これだけの間の利息を払える金利を上限にする（7 日。オーナーの判断 2026-12-25） */
  horizonMs: 7 * DAY_MS,
  /** 準備金で決まる金利の刻み: fineBelow 以上は step、それより下は 1 bp */
  step: 5,
  fineBelow: 50,
  /** 1 回の操作で動かせる額の上限（計算が狂わないための歯止め。遊びの上限ではない） */
  maxAmount: 1_000_000_000_000_000,
  /** 残す記録の数: 金利の移り変わり・口座ごとの取引・口座ごとの利息・二重に数えないための決済の id */
  keepRates: 400,
  keepTx: 100,
  keepInterest: 40,
  keepIds: 64,
} as const;

/** 利息の分母: 預金（円）× 金利（bp）× 時間（ミリ秒）÷ これ = 利息（円）。速さを入れてある */
export const INTEREST_DIV = (10_000 * YEAR_MS) / BANK.speed;
