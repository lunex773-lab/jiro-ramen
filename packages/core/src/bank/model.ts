// JIRO BANK（docs/BANK_PLAN.md 3 章）: 銀行の状態の形と、数字が合っているかの確かめ。
//
// 銀行は市場ごとに 1 つ（市場のサーバーの MarketState.bank）。口座は会社ごとに 1 つ（1 人がその市場で持てる会社は 1 つ）。
// お金の区分は混ぜない:
//   house    カジノ運営資金（純利益の 50%）
//   retained 銀行内部留保（純利益の 30%）
//   reserve  利息還元準備金（純利益の 20%。利息だけに使う。0 円より下がらない）
//   owed     未払い利息（発生したが口座に入れていない利息。準備金から取り分けてある）
//   dep      預金債務（全口座の残高の合計。銀行の利益ではない）
// カジノの負けで足りなくなった分は、区分を 0 円より下げずに「繰り越した損」（debtOwn・debtReserve）に残し、次の利益で先に埋める

import type { Id } from '../types';
import { BANK } from './config';

/** 胴元のゲーム（純利益に数える。プレイヤー同士の卓は手数料がないので入らない） */
export type BankGame =
  | 'blackjack'
  | 'slot'
  | 'chinchiro'
  | 'roulette'
  | 'baccarat'
  | 'sicbo'
  | 'craps'
  /** 銀行の開業のときに引き継いだ、ゲームの分からない今週の実績 */
  | 'carry';
export const BANK_GAMES: readonly BankGame[] = ['blackjack', 'slot', 'chinchiro', 'roulette', 'baccarat', 'sicbo', 'craps', 'carry'];

/** カジノの 1 勝負の決済（地下のサーバーが作る。確定したものだけ） */
export interface CasinoSettle {
  /** 送り元の通し番号（1 から。順番に届ける） */
  n: number;
  /** 決済の id（台:勝負の印:確定した時刻）。同じ id は二度数えない */
  id: string;
  g: BankGame;
  /** 台 */
  tb: string;
  /** 確定した時刻（サーバー。ミリ秒） */
  at: number;
  /** 賭け金の合計 */
  bet: number;
  /** 払戻金（勝った人に払った額。賭け金の戻りを含む） */
  pay: number;
  /** 返金（引き分けで返した賭け金） */
  ref: number;
  /** カジノの純利益 = bet − pay − ref（赤字は負） */
  net: number;
}

export type BankTxKind =
  /** 口座開設 */
  | 'open'
  | 'deposit'
  | 'withdraw'
  /** 期限を過ぎた支払いのための自動の引き出し */
  | 'cover'
  /** 利息の付与 */
  | 'interest'
  /** 送金した */
  | 'send'
  /** 送金を受け取った */
  | 'recv';

export interface BankTx {
  id: string;
  at: number;
  k: BankTxKind;
  /** 残高の増減（円。出金・送金は負） */
  amt: number;
  /** この取引のあとの残高 */
  bal: number;
  /** 送金の相手の名前 */
  who?: string;
}

export interface BankAccount {
  /** 持ち主の会社 */
  id: Id;
  /** 口座番号（表示用） */
  no: string;
  openedAt: number;
  /** 自分で開いた時刻（null = 送金を受け取って自動でできた。まだ本人は開いていない） */
  joined: number | null;
  /** 預金残高 */
  bal: number;
  /** 前に利息を数えたときの指数（BankState.idx） */
  idx: number;
  /** 利息の 1 円未満の端数（分母 INTEREST_DIV） */
  rem: number;
  /** 発生したが、まだ残高に入れていない利息（円） */
  due: number;
  /** 獲得した利息の累計（発生した分。due を含む） */
  cum: number;
  /** 受け取った送金 − 送った送金 の累計（ランキングの企業価値から除く） */
  x: number;
  /** 毎時 0 分の cum（古い順。最後が BankState.hour の時刻。直近 24 時間の利息を出すため 26 個まで） */
  h: number[];
}

export interface BankRatePoint {
  at: number;
  /** 実際の年利（bp） */
  bp: number;
  /** 表の年利（bp。準備金が足りていればこの金利） */
  tb: number;
  /** そのときの直近 7 日間の純利益 */
  sum: number;
}

export interface BankTotals {
  /** 決済の数と、賭け金・払戻金・返金・純利益の合計 */
  n: number;
  bet: number;
  pay: number;
  ref: number;
  net: number;
  /** 会社のお金から預かった額・会社のお金へ返した額 */
  in: number;
  out: number;
  /** 発生した利息・口座に入れた利息 */
  accrued: number;
  paid: number;
  /** 送金の額と回数 */
  sent: number;
  sends: number;
  /** 集計の期間より古くて金利の計算に入れなかった決済の数（資金の区分には入れる） */
  late: number;
}

export interface BankState {
  v: 1;
  openedAt: number;
  /** id の番号 */
  seq: number;
  /** 利息を数え終わった時刻 */
  at: number;
  /** 指数: Σ 年利（bp）× 時間（ミリ秒） */
  idx: number;
  /** 銀行全体の利息の 1 円未満の端数 */
  rem: number;
  house: number;
  retained: number;
  reserve: number;
  owed: number;
  dep: number;
  /** 繰り越した損（運営資金と内部留保の側・準備金の側） */
  debtOwn: number;
  debtReserve: number;
  /** 1 時間ごとの純利益 [時の番号（時刻 ÷ 1 時間）, 純利益, 決済の数]。古い順。純利益のあった時間だけ */
  hours: [number, number, number][];
  /** hours の純利益の合計（直近 7 日間の純利益） */
  sum: number;
  /** 今の年利（bp）と、表の年利 */
  bp: number;
  tb: number;
  rates: BankRatePoint[];
  accounts: Record<Id, BankAccount>;
  /** 決済の送り元の印と、受け取り終わった通し番号 */
  src: { e: string; n: number } | null;
  /** 最近受け取った決済の id */
  ids: string[];
  totals: BankTotals;
  /** ゲームごとの [決済の数, 賭け金, 純利益] */
  games: Partial<Record<BankGame, [number, number, number]>>;
}

/** 口座ごとの取引と利息の記録（残高の計算には使わない。別の塊で保存する） */
export interface BankLog {
  tx: Record<Id, BankTx[]>;
  interest: Record<Id, BankTx[]>;
}

export function newBank(now: number): BankState {
  return {
    v: 1,
    openedAt: now,
    seq: 0,
    at: now,
    idx: 0,
    rem: 0,
    house: 0,
    retained: 0,
    reserve: 0,
    owed: 0,
    dep: 0,
    debtOwn: 0,
    debtReserve: 0,
    hours: [],
    sum: 0,
    bp: 0,
    tb: BANK.rates[BANK.rates.length - 1]!.bp,
    rates: [],
    accounts: {},
    src: null,
    ids: [],
    totals: { n: 0, bet: 0, pay: 0, ref: 0, net: 0, in: 0, out: 0, accrued: 0, paid: 0, sent: 0, sends: 0, late: 0 },
    games: {},
  };
}

export function newBankLog(): BankLog {
  return { tx: {}, interest: {} };
}

/** 銀行の数字が合っているかを確かめる（問題の一覧。空なら正しい） */
export function auditBank(b: BankState): string[] {
  const out: string[] = [];
  const int = (k: string, v: number, min = 0) => {
    if (!Number.isSafeInteger(v) || v < min) out.push(`${k} が不正（${v}）`);
  };
  for (const k of ['house', 'retained', 'reserve', 'owed', 'dep', 'debtOwn', 'debtReserve', 'idx', 'rem'] as const) int(k, b[k]);
  if (b.house + b.retained > 0 && b.debtOwn > 0) out.push('運営資金があるのに繰り越した損が残っている');
  if (b.reserve > 0 && b.debtReserve > 0) out.push('準備金があるのに繰り越した損が残っている');
  let bal = 0;
  let due = 0;
  for (const a of Object.values(b.accounts)) {
    int(`${a.id} の残高`, a.bal);
    int(`${a.id} の利息`, a.due);
    int(`${a.id} の端数`, a.rem);
    if (a.idx > b.idx) out.push(`${a.id} の指数が進みすぎている`);
    bal += a.bal;
    due += a.due;
  }
  if (bal !== b.dep) out.push(`預金の合計が合わない（${bal} ≠ ${b.dep}）`);
  if (due > b.owed) out.push(`未払い利息が足りない（${due} > ${b.owed}）`);
  const sum = b.hours.reduce((a, h) => a + h[1], 0);
  if (sum !== b.sum) out.push(`直近 7 日間の合計が合わない（${sum} ≠ ${b.sum}）`);
  // お金は作られも消えもしない: 区分の合計 = 純利益 ＋ 預かった額 − 返した額
  const have = b.house + b.retained + b.reserve + b.owed + b.dep - b.debtOwn - b.debtReserve;
  const from = b.totals.net + b.totals.in - b.totals.out;
  if (have !== from) out.push(`お金の合計が合わない（${have} ≠ ${from}）`);
  return out;
}
