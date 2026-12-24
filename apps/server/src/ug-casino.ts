// 地下のカジノ（地下の計画 2026-12-01）: 地下の DO の中のゲーム台。決まりは core（underground/blackjack.ts・holdem.ts）、ここは
//   ・台の状態を DO のストレージに保存する（カードの山もここだけ。端末に送らない。混ぜるのは暗号の乱数）
//   ・賭け金・配当・持ち込み・チップの戻しは市場の DO の会社のお金で動かす（鍵つきで一度だけ）。払う前に「払う途中」を保存し、
//     DO が途中で止まったら、勝負を中止して賭けた分・チップを返し、払う途中だったものは「本当に払っていたら戻す」で取り消す
//   ・時間切れの自動の操作（切れている人も）・配当とチップの戻し
//   ・麻雀: 座るときに預かり金（¥100,000）を払い、終局で精算する。負けが預かり金を超えた分は会社のお金から払える分だけ取り、
//     集まった分を勝った人に分ける（オーナーの判断）。精算は「集める」→「払う」の順に保存しながら進める（止まっても続きから）。
//     対局の途中で止まったら、対局は中止して預かり金を全員に返す
//   ・スロット（オーナーの指示 2026-12-02）: 座るときに会社のお金でコインを買い（追加もできる）、立つときに残りを円に戻す。
//     1 ゲームごとに市場の DO は呼ばない（無料枠を使わない）。保存は大事なとき（買う・精算・当たり・ボーナス・JP）と 10 ゲームごと。
//     ジャックポットの基金はこの地下（市場ごと）に 1 つ。切れて 5 分・放置 10 分で精算して席を空ける（当たりは台に残る）
//   ・チンチロ（オーナーの指示 2026-12-08）: 賭けるときに賭け金の 5 倍を預かり（親のピンゾロで 5 倍払うため）、精算で残りと勝ち分を返す。
//     預かり金の鍵はサーバーの通し番号で作る（端末の送る番号を使い回して払わずに賭けることができないように）。途中で止まったら預かり金を全額返す
//   ・カジノの収支（統合カジノ G2 2026-12-11。core の casino-stats.ts）: 確定した勝負だけを、プレイヤーごとのキー `cs:<ID>` に記録する。
//     BJ・チンチロは精算、ポーカーは手の終わり、スロットは精算して立つとき、麻雀は終局の精算。一度数えた勝負は台の印（mark）で覚え、
//     台の保存と一緒に書く（止まって戻っても二重に数えない）。記録は遊んでいる間はまとめて 30 秒ごと、席を立ったら・勝負がなくなったらすぐ書く。
//     読むのは要るとき（記録する・☰ メニューを開く）に一度だけ（無料枠の読み取りを使わない）
//   ・ルーレット（統合カジノ G5 2026-12-11）: 端末は置いたチップをまとめて送り、1 回の賭けで 1 回だけ会社のお金を払う（鍵はサーバーの通し番号）。
//     数字は締め切ったときに暗号の乱数で決め、玉が回っている間に止まっても数字は保存してあるので、戻ったらそのまま精算する。
//     締め切りの前に止まったら賭け金を全額返す。配当は 1 人 1 回にまとめて入れる
//   ・バカラ（統合カジノ G6 2026-12-11）: ルーレットと同じく、置いたチップをまとめて 1 回で払う。カードは締め切ったときにシューから全部配り、
//     台と一緒に保存する（絞っている間に止まっても、戻ったらそのカードで精算する）。絞りは端末だけの演出で、開け終わった合図だけ届く
//     （賭けた人が全員開けたら次へ）。シューは 8 デッキで、サーバーだけが持つ（端末には段階ごとに見せてよいカードだけ送る）
//   ・SELECTION POKER（2026-12-22。docs/SELECTION_POKER_PLAN.md）: 賭けている間は額だけを持ち、締めで全員分を市場の会社から 1 回で引く
//     （足りない分はツケ）。勝った人に総取りで払う。締めの前に止まったら中止（お金は動いていない）、締めのあとは同じ手札で続ける。対戦履歴は D1
//   ・ニム零式（2026-12-23。docs/NIM_ZERO_PLAN.md）: 4 人・3 ラウンド。ラウンドの前に上限を調べ、賭け金の確定で全員分を市場の会社から 1 回で引き、
//     引けたことを受け取ってから札の番へ進む。決済はラウンドごと（払い終わるまで次に進まない）。札は 1 枚ごとに保存し、止まって戻ったら続きから
//   ・ピットフォール（2026-12-15。docs/PITFALL_PLAN.md）: 2 人が同じ額を座るときに払い（もう一度も払う）、勝った人に 2 人分・引き分けは返す。
//     罠の場所はサーバーだけが持ち、結果が出るまで様子に入れない。1 歩ごとの様子は動いた本人にだけ送り、保存もしない
//     （止まって戻ったら、途中の勝負は中止して払った賭け金を返す）。保存するのは座る・払う・始まり・結果・立つときだけ

import {
  NZ,
  nzAgain,
  nzAway,
  nzBet,
  nzCharged,
  nzCharges,
  nzGameRecord,
  nzKey,
  nzLocked,
  nzNewTable,
  nzPayoutsDone,
  nzPlay,
  nzPlaying,
  nzPrepReady,
  nzPrepared,
  nzProof,
  nzRestore,
  nzRoundResults,
  nzSeatOf,
  nzSit,
  nzSitProblem,
  nzStand,
  nzTick,
  nzUpgrade,
  nzView,
  type NzGameRecord,
  type NzProof,
  type NzStatResult,
  type NzTable,
  BIGWIN,
  BJ,
  CH,
  CSTAT,
  CSNAT,
  csNatPushAt,
  type CsNatState,
  bigWinFor,
  bigWinList,
  bigWinPush,
  ugLevelOf,
  ugIsVipTable,
  bjRoundResults,
  chRoundResults,
  csFee,
  csMe,
  csNewRow,
  csRanking,
  csRecord,
  heHandResults,
  BC,
  bcAway,
  bcBetProblem,
  bcBetsTotal,
  bcClearBets,
  bcKey,
  bcNewTable,
  bcOpen,
  bcPayoutsDone,
  bcPlaceBets,
  bcRefundBetting,
  bcRoundResults,
  bcHouse,
  bjHouse,
  chHouse,
  crHouse,
  slotHouse,
  stakeHouse,
  bankCarry,
  newOutbox,
  outboxAck,
  outboxPush,
  OUTBOX,
  type BankGame,
  type BankOutbox,
  type CasinoSettle,
  type HouseRound,
  bcSeatOf,
  bcSit,
  bcStand,
  bcTick,
  bcView,
  type BcTable,
  RL,
  rlAway,
  rlBetProblem,
  rlBetsTotal,
  rlClearBets,
  rlKey,
  rlNewTable,
  rlPayoutsDone,
  rlPlaceBets,
  rlRefundBetting,
  rlRoundResults,
  rlSeatOf,
  rlSit,
  rlStand,
  rlTick,
  rlView,
  type RlTable,
  SB,
  sbAway,
  sbBetProblem,
  sbBetsTotal,
  sbClearBets,
  sbKey,
  sbNewTable,
  sbPayoutsDone,
  sbPlaceBets,
  sbRefundBetting,
  sbRoundResults,
  sbSeatOf,
  sbSit,
  sbStand,
  sbTick,
  sbView,
  type SbTable,
  CR,
  crAway,
  crBetProblem,
  crBetsTotal,
  crClearBets,
  crDown,
  crDownProblem,
  crKey,
  crNewTable,
  crPayoutsDone,
  crPlaceBets,
  crRefundBetting,
  crRoundResults,
  crSeatOf,
  crSit,
  crStand,
  crThrow,
  crThrowProblem,
  crTick,
  crView,
  type CrTable,
  PF,
  pfAgain,
  pfAgainProblem,
  pfAway,
  pfConfirm,
  pfDraft,
  pfMove,
  pfNewTable,
  pfPayoutsDone,
  pfRefundAll,
  pfRoundResults,
  pfSeatOf,
  pfSit,
  pfSitProblem,
  pfStand,
  pfTick,
  pfView,
  type PfTable,
  spAway,
  spBid,
  spCharged,
  spCharges,
  spChoose,
  spEnd,
  spExchange,
  spGameRecord,
  spLocked,
  spNewTable,
  spPayoutsDone,
  spConsent,
  spMoveDone,
  spReady,
  spReadyProblem,
  spRestore,
  spRoundResults,
  spSeatOf,
  spSit,
  spSetLots,
  spStand,
  spTick,
  spUnready,
  spUpgrade,
  spView,
  SP,
  type SpChargeRow,
  type SpGameRecord,
  type SpLimitResult,
  type SpMoveOrder,
  type SpMoveResult,
  type SpStoresResult,
  type SpTable,
  type CasinoResult,
  type CasinoStatRow,
  type CsMe,
  type CsPeriod,
  type CsRanking,
  type UgGame,
  chAway,
  chBetKey,
  chBetProblem,
  chNewTable,
  chNoteTsuke,
  chPayoutsDone,
  chPlaceBet,
  chRefundAll,
  chSeatOf,
  chSit,
  chStand,
  chThrow,
  chThrowProblem,
  chTick,
  chView,
  bjActionCost,
  bjApply,
  bjAway,
  bjBetProblem,
  bjKey,
  bjNewTable,
  bjPayoutsDone,
  bjPlaceBet,
  bjRefundAll,
  bjSeatOf,
  bjSit,
  bjStand,
  bjTick,
  bjView,
  heAct,
  heAdd,
  heAddProblem,
  heAway,
  heCashoutsDone,
  heCloseAll,
  heKey,
  heLeave,
  heNewTable,
  heSeatOf,
  heSit,
  heSitProblem,
  heTick,
  heView,
  HE_SEATS,
  mjAbortGame,
  mjDeposit,
  mjRate,
  mjNewTable,
  mjAct,
  mjAway,
  mjKey,
  mjLeave,
  mjReset,
  mjSeatOf,
  mjSit,
  mjSitProblem,
  mjTick,
  mjView,
  UG_GRAND_SLOT_COIN,
  UG_MAP,
  ugTable,
  SLOT,
  SLOT_MODELS,
  slotAddCoins,
  slotCoin,
  slotFinish,
  slotLeave,
  slotNewJackpot,
  slotNewMachine,
  slotRotate,
  slotSig,
  slotSit,
  slotSpin,
  slotStop,
  slotTick,
  slotView,
  type SlotGameEnd,
  type SlotJackpot,
  type SlotMachine,
  type BjAction,
  type BjMoney,
  type BjTable,
  type ChMoney,
  type ChTable,
  type HeAction,
  type HeTable,
  type MjTable,
  type Rand,
  type UgTableOp,
  type UgTableView,
  type BigWin,
  type UgVipResult,
} from '@jiro/core';
import { log } from './util';
import { writeCasinoAgg } from './casino-rank';

/** 暗号の乱数で 0〜n-1（偏りが出ないよう棄却する） */
export const cryptoRand: Rand = (n) => {
  if (n <= 1) return 0;
  const lim = Math.floor(0x1_0000_0000 / n) * n;
  const a = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(a);
    if (a[0]! < lim) return a[0]! % n;
  }
};

interface PendingDebit {
  key: string;
  pid: string;
  amount: number;
}

/** 麻雀の精算の 1 人分（yen は順位とウマ・オカで決まった額。collected は負けた人から実際に集めた額、share は勝った人に払う額） */
interface MjSettleRow {
  pid: string;
  name: string;
  yen: number;
  deposit: number;
  depositKey: string;
  collected?: number;
  share?: number;
  done?: boolean;
}

interface MjSettle {
  stage: 'collect' | 'pay';
  rows: MjSettleRow[];
}

type MjRec = {
  kind: 'mj';
  t: MjTable;
  pending: PendingDebit[];
  /** 預かり金（人 → 鍵と額） */
  deposits: Record<string, { key: string; amount: number }>;
  /** 返すお金（席を立った人の預かり金・中止の返金。入れられたものから消す） */
  payouts: BjMoney[];
  settle: MjSettle | null;
};

type SlotRec = {
  kind: 'slot';
  t: SlotMachine;
  pending: PendingDebit[];
  /** 精算（コインを円に戻す）。入れられたものから消す */
  payouts: BjMoney[];
  /** 精算の鍵の通し番号 */
  seq: number;
};

/** mark: 収支に数えた最後の勝負（BJ・チンチロは勝負の番号、ポーカーは手の番号。統合カジノ G2）。台と一緒に保存して二重に数えない */
type ChRec = { kind: 'ch'; t: ChTable; pending: PendingDebit[]; mark?: string };

/** ルーレット（統合カジノ G5）。mark は収支に数えた最後の勝負 */
type RlRec = { kind: 'rl'; t: RlTable; pending: PendingDebit[]; mark?: string };

/** バカラ（統合カジノ G6）。mark は収支に数えた最後の勝負 */
type BcRec = { kind: 'bc'; t: BcTable; pending: PendingDebit[]; mark?: string };

/** シックボー（統合カジノ G7）。mark は収支に数えた最後の勝負 */
type SbRec = { kind: 'sb'; t: SbTable; pending: PendingDebit[]; mark?: string };

/** クラップス（統合カジノ G8）。mark は収支に数えた最後の投げ */
type CrRec = { kind: 'cr'; t: CrTable; pending: PendingDebit[]; mark?: string };

/** ピットフォール（2026-12-15）。mark は収支に数えた最後の勝負 */
type PfRec = { kind: 'pf'; t: PfTable; pending: PendingDebit[]; mark?: string };

/** SELECTION POKER（2026-12-22）。mark は収支に数えた最後の勝負、hist は D1 にまだ書いていない対戦履歴 */
type SpRec = { kind: 'sp'; t: SpTable; pending: PendingDebit[]; mark?: string; hist: SpGameRecord[] };

/** ニム零式（2026-12-23）。mark は収支に数えた最後のラウンド、done は記録を作った最後の対局、hist は D1 にまだ書いていない対局の記録 */
type NzRec = { kind: 'nz'; t: NzTable; pending: PendingDebit[]; mark?: string; done?: string; hist: NzGameRecord[] };

type TableRec = { kind: 'bj'; t: BjTable; pending: PendingDebit[]; mark?: string } | { kind: 'he'; t: HeTable; pending: PendingDebit[]; mark?: string } | MjRec | SlotRec | ChRec | RlRec | BcRec | SbRec | CrRec | PfRec | SpRec | NzRec;

/** 対局の前に座ったまま切れた人を立たせる（預かり金を返す）までの時間 */
const MJ_WAIT_AWAY_MS = 60_000;

interface Saved {
  tables: Record<string, TableRec>;
  /** 席にいる人の会社（切れても札を延ばし続ける） */
  companies: Record<string, string>;
  /** スロットのジャックポットの基金（この市場の地下 1 階で 1 つ） */
  jp?: SlotJackpot;
  /** 地下 2 階の高額スロットの基金（統合カジノ G4。地下 1 階とは別。初期 1 万コイン = ¥1億） */
  jp2?: SlotJackpot;
  /** JIRO BANK へまだ届けていない決済（docs/BANK_PLAN.md 6 章。台と同じ書き込みに入れるので、保存の回数は増えない） */
  bank?: BankOutbox;
}

/** 銀行へ送る決済のまとまり（e = 一覧の印）と、銀行の返事（ここまで受け取った） */
export interface BankBatch {
  e: string;
  ev: CasinoSettle[];
}
export type BankAck = { e: string; n: number };

/** 相乗りできなかった決済を、これだけまとめてから単独で送る（台が動いている間）・この数になったらすぐ送る */
const BANK_FLUSH_MS = 5_000;
const BANK_FLUSH_MAX = 50;

export interface CasinoHooks {
  /** JIRO BANK: 決済のまとまりを市場のサーバーへ送る（返事がなければ null。同じものをもう一度送る） */
  bank?(batch: BankBatch): Promise<BankAck | null>;
  /** SELECTION POKER: 1 勝負に出せる上限を市場で確かめる（読むだけ） */
  spLimit?(pid: string): Promise<SpLimitResult>;
  /** SELECTION POKER: 締め。全員の賭け金を市場の会社から 1 回で引く（同じ鍵では一度だけ） */
  spCharge?(key: string, rows: { ownerId: string; amount: number; stores?: string[] }[]): Promise<SpChargeRow[]>;
  /** SELECTION POKER の店舗の卓: 賭けられる店（と上限）を市場で調べる（読むだけ） */
  spStores?(pid: string): Promise<SpStoresResult>;
  /** SELECTION POKER の店舗の卓: 負けた人の店を勝った人へ移す（同じ鍵では一度だけ） */
  spMove?(o: SpMoveOrder): Promise<SpMoveResult>;
  /** SELECTION POKER: 1 勝負の記録を D1 に残す（書けたら true。同じ記録は何度書いても 1 件） */
  spRecord?(g: SpGameRecord): Promise<boolean>;
  /** ニム零式: ラウンドの前に、4 人の上限を市場でまとめて調べる（読むだけ。出せない人は 0） */
  nzLimits?(pids: string[]): Promise<{ pid: string; limit: number; cash: number }[]>;
  /** ニム零式: 賭け金の確定。4 人の拠出金を市場の会社から 1 回で引く（同じ鍵では一度だけ） */
  nzCharge?(key: string, rows: { ownerId: string; amount: number }[]): Promise<SpChargeRow[]>;
  /** ニム零式: 1 対局の記録を D1 に残す（書けたら true。同じ記録は何度書いても 1 件） */
  nzRecord?(g: NzGameRecord): Promise<boolean>;
  /** 会社のお金を動かす（市場の DO。負は払う。tsuke は払えない分を会社の未払金にする: チンチロ） */
  money(pid: string, delta: number, key: string, memo: string, ifKey?: string, partial?: boolean, tsuke?: boolean): Promise<{ ok: boolean; reason?: string; money?: number; paid?: number; owed?: number; duplicate?: boolean }>;
  /** 台の様子が変わった（見る人ごとの形は viewFor で作る） */
  onTable(id: string): void;
  /** 台の様子が、その人たちの分だけ変わった（ピットフォールの 1 歩: 動いた本人の様子だけが変わる。通信を増やさない） */
  onTableFor?(id: string, pids: string[]): void;
  /** その人の所持金が変わった */
  onMoney(pid: string, money: number): void;
  /** 席を立った（勝負の終わりで立った人・戻らない人も） */
  onUnseat(pid: string, companyId: string): void;
  /** スロットのジャックポット（地下の全員と地上の市場に知らせる。coins はその台のコイン、yen は円） */
  onJackpot?(name: string, coins: number, machine: string, at: number, yen: number): void;
  /** 大当たり（統合カジノ G3。地下の全員に一度だけ。MEGA WIN 以上は地上の市場にも） */
  onBigWin?(w: BigWin): void;
  /** VIP の台の 1 回の勝負の結果（統合カジノ G9。専属ディーラーの拍手の合図。記録と同じく確定した時に 1 回だけ） */
  onVipResult?(table: string, results: UgVipResult[]): void;
  /** 全国の集計を書く時刻が決まった（統合カジノ G10。地下のサーバーがその時刻にアラームをかける） */
  onNatDue?(at: number): void;
}

export type TableOpResult = { ok: boolean; reason?: string; money?: number; seat?: number };

// サレンダーはない（2026-12-15 からネットの一般的な決まり）
const BJ_ACTIONS: readonly string[] = ['hit', 'stand', 'double', 'split', 'insurance', 'noInsurance'];
const HE_ACTIONS: readonly string[] = ['fold', 'check', 'call', 'raise', 'allin'];
const yenStr = (n: number) => `¥${Math.abs(n).toLocaleString('ja-JP')}`;

/** お金を動かせなかったときに、もう一度試すまでの時間（失敗が続くほど長く。前は 0.25 秒ごとに試し続けていた） */
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 60_000;
/** 入れても無駄な断り（会社がもうない など）。やり直さずに捨てて記録だけ残す */
const PERMANENT_REFUSALS: readonly string[] = ['この市場に会社がありません', '金額が不正です'];

/**
 * 保存が要る中身（お金・席・勝負の区切り）だけを並べたもの。これが変わったときだけ保存する（無料枠の書き込みを抑える）。
 * 勝負の途中の様子（配った札・打った牌・番）は保存しない: 地下のサーバーが止まって戻ったときは、途中の勝負を中止して返金する決まりなので要らない
 */
function tableSig(r: TableRec): unknown {
  if (r.kind === 'bj') {
    const t = r.t;
    return ['bj', t.phase === 'idle' ? 0 : 1, t.round, t.seats.map((s) => s && [s.pid, s.bet, s.insurance, s.leaving, s.hands.map((h) => [h.bet, h.surrendered, h.result ?? null, h.payout ?? 0])]), t.payouts.map((p) => p.key), r.pending, r.mark ?? null];
  }
  if (r.kind === 'he') {
    const t = r.t;
    // 手の途中は、賭けたチップが手元から場へ動くだけ（合わせた額は変わらない）。手の終わり・持ち込み・戻しで変わる
    return ['he', t.seats.map((s) => s && [s.pid, s.stack + s.committed, s.leaving]), t.cashouts.map((p) => p.key), r.pending, r.mark ?? null];
  }
  if (r.kind === 'slot') return ['slot', slotSig(r.t), r.payouts.map((p) => p.key), r.pending];
  if (r.kind === 'rl') {
    const t = r.t;
    // 賭け（払った分）・締め切り（数字が決まる）・精算の払い戻しが変わったときだけ。回っている間の数字は、止まって戻ったときに精算するので保存する
    return ['rl', t.phase, t.round, t.result, t.seats.map((s) => s && [s.pid, s.staked, s.leaving]), t.payouts.map((p) => p.key), r.pending, r.mark ?? null];
  }
  if (r.kind === 'sb') {
    const t = r.t;
    // ルーレットと同じ: 賭け（払った分）・締め切り（出目が決まる）・精算の払い戻しが変わったときだけ。振っている間の出目は、止まって戻ったときに精算するので保存する
    return ['sb', t.phase, t.round, t.dice, t.seats.map((s) => s && [s.pid, s.staked, s.leaving]), t.payouts.map((p) => p.key), r.pending, r.mark ?? null];
  }
  if (r.kind === 'cr') {
    const t = r.t;
    // 台にある賭け（払った分・数に動いたカム）・ポイント・精算の払い戻しが変わったときだけ。投げた（出目が決まった）だけでは書かない:
    // 転がっている間に止まったら、投げる前に戻って足した分を返す（お金はまだ動いていない）。収支の印も書く理由にしない（1 投ごとに書かないように）
    return ['cr', t.point, t.seats.map((s) => s && [s.pid, s.bets, s.leaving]), t.payouts.map((p) => p.key), r.pending];
  }
  if (r.kind === 'pf') {
    const t = r.t;
    // 座る・払う（鍵）・始まり・結果・立つときだけ。置いている間・攻略の 1 歩ごとには書かない（止まって戻ったら中止して返す）
    const g = t.phase === 'placing' || t.phase === 'countdown' || t.phase === 'attack' ? 'play' : t.phase;
    return ['pf', g, t.round, t.stake, t.seats.map((s) => s && [s.pid, s.paidKey, s.again, s.leaving]), t.payouts.map((p) => p.key), r.pending, r.mark ?? null];
  }
  if (r.kind === 'sp') {
    const t = r.t;
    // 締めの前は、席と賭けるものだけ（お金は動いていない。止まって戻ったら中止）。締め（引く前）・引いたあと・チョイス・配当の区切りで書く
    const late = t.phase === 'closing' || t.phase === 'choice' || t.phase === 'reveal';
    return ['sp', t.mode, late ? [t.phase, t.chargeKey, t.charged, t.choice] : 0, t.seats.map((s) => s && [s.pid, s.leaving]), t.payouts.map((p) => p.key), t.moves.map((x) => x.key), r.pending, r.mark ?? null];
  }
  if (r.kind === 'nz') {
    const t = r.t;
    // 配った（封印と手札）・締め・札 1 枚ごと・決済で書く。賭けの途中は書かない（止まって戻ったら、同じ手札で賭けをやり直す。お金は動いていない）
    const g = t.phase === 'idle' || t.phase === 'lobby' ? 0 : t.phase === 'bet' ? 'deal' : t.phase === 'fall' ? 'play' : t.phase;
    return ['nz', g, t.match, t.round, t.root, t.charged, t.plays.length, t.seats.map((s) => s && [s.pid, s.leaving]), t.payouts.map((p) => p.key), r.pending, r.mark ?? null, r.done ?? null];
  }
  if (r.kind === 'bc') {
    const t = r.t;
    // 賭け（払った分）・締め切り（カードが決まる）・精算・シューの入れ替えのときだけ。絞りの段階（最初の 2 枚・3 枚目）の切り替えでは書かない
    return ['bc', t.phase === 'third' ? 'deal' : t.phase, t.round, t.shoeNo, t.seats.map((s) => s && [s.pid, s.staked, s.leaving]), t.payouts.map((p) => p.key), r.pending, r.mark ?? null];
  }
  if (r.kind === 'ch') {
    const t = r.t;
    // 勝負の途中の出目は保存しない（止まったら中止して預かり金を返す）。賭け・預かり金の鍵・精算の払い戻しが変わったときだけ
    return ['ch', t.phase === 'idle' ? 0 : 1, t.round, t.nonce, t.seats.map((s) => s && [s.pid, s.bet, s.betKey, s.leaving]), t.payouts.map((p) => p.key), r.pending, r.mark ?? null];
  }
  const t = r.t;
  return ['mj', t.phase === 'waiting' ? 0 : t.phase === 'ended' ? 2 : 1, t.game, t.seats.map((s) => s?.pid ?? null), r.deposits, r.payouts.map((p) => p.key), r.settle, t.final, r.pending];
}

export class UgCasino {
  private recs = new Map<string, TableRec>();
  private companies = new Map<string, string>();
  private paying = new Set<string>();
  private dirty = false;
  /** 最後に保存した中身（tableSig）。同じなら書かない */
  private lastSig = '';
  /** お金を動かせなかった台: 次に試す時刻と、続けて失敗した回数 */
  private retry = new Map<string, { at: number; n: number }>();
  /** スロットのジャックポット（この市場の地下 1 階で 1 つ） */
  jp: SlotJackpot = slotNewJackpot();
  /** 地下 2 階の高額スロットのジャックポット（統合カジノ G4。オーナーの決定: 地下 1 階とは別の基金） */
  jp2: SlotJackpot = slotNewJackpot(UG_GRAND_SLOT_COIN);
  /** お金の鍵の通し番号（鍵はサーバーが毎回新しく作る。端末の依頼番号は使わない: 同じ番号を送り直すと「もう払った」扱いになり、払わずに座れた） */
  private keySeq = 0;
  /** カジノの収支（プレイヤー ID → 記録）。null はまだ読んでいない（読むのは要るときだけ） */
  private stats: Map<string, CasinoStatRow> | null = null;
  private statsLoading: Promise<Map<string, CasinoStatRow>> | null = null;
  /** 確定したが、まだ記録に入れていない結果（記録を読む前に出た分） */
  private statQueue: CasinoResult[] = [];
  /** 保存していない記録の人と、最初に保存しなくなった時刻 */
  private statDirty = new Set<string>();
  private statDirtyAt = 0;
  /** 次の保存ですぐ書く（入場料・地下 2 階の初めての訪問） */
  private statForce = false;
  private statFlushing = false;
  /** 全国のカジノ収支ランキング（統合カジノ G10）: 書いた様子（`csn`。null はまだ読んでいない）・書く時刻をずらす種（市場の ID）・前の保存のあとに遊んだ人がいる */
  private nat: CsNatState | null = null;
  private natSeed = '';
  private natFresh = false;
  /** JIRO BANK へまだ届けていない決済と、保存し終わった番号（保存したものだけを送る）・たまり始めた時刻・送っている途中 */
  private bank: BankOutbox = newOutbox('');
  private bankSaved = 0;
  private bankAt = 0;
  private bankFlying = false;
  /** 最近の大当たり（統合カジノ G3。`bw` に残す。null はまだ読んでいない） */
  private wins: BigWin[] | null = null;
  private winsLoading: Promise<BigWin[]> | null = null;

  constructor(
    private storage: DurableObjectStorage,
    private hooks: CasinoHooks,
  ) {}

  /** 起動時: 保存した台を読み、途中だった勝負は中止して返金する（ホールデムは全員のチップを会社に戻す） */
  async load(now: number): Promise<void> {
    const saved = await this.storage.get<Saved>('casino');
    for (const def of UG_MAP.tables) {
      const old = saved?.tables[def.id];
      if (def.game === 'blackjack') this.recs.set(def.id, old?.kind === 'bj' ? old : { kind: 'bj', t: bjNewTable(def.id, def.minBet ?? BJ.minBetDefault, cryptoRand), pending: [] });
      // 古い保存（kind のない形）も読む
      else if (def.game === 'holdem') this.recs.set(def.id, old?.kind === 'he' ? old : { kind: 'he', t: heNewTable(def.id, def.blinds![0], def.blinds![1]), pending: [] });
      else if (def.game === 'mahjong') this.recs.set(def.id, old?.kind === 'mj' ? old : { kind: 'mj', t: mjNewTable(def.id, def.length ?? 'tonpu', def.mjRate ?? 1000), pending: [], deposits: {}, payouts: [], settle: null });
      else if (def.game === 'slot') this.recs.set(def.id, old?.kind === 'slot' ? old : { kind: 'slot', t: slotNewMachine(def.id, def.slotModel ?? 'standard', now, cryptoRand, def.coinYen), pending: [], payouts: [], seq: 0 });
      else if (def.game === 'chinchiro') this.recs.set(def.id, old?.kind === 'ch' ? old : { kind: 'ch', t: chNewTable(def.id, def.minBet ?? CH.minBetDefault), pending: [] });
      else if (def.game === 'roulette') this.recs.set(def.id, old?.kind === 'rl' ? old : { kind: 'rl', t: rlNewTable(def.id, def.minBet ?? RL.minBetDefault), pending: [] });
      else if (def.game === 'baccarat') this.recs.set(def.id, old?.kind === 'bc' ? old : { kind: 'bc', t: bcNewTable(def.id, def.minBet ?? BC.minBetDefault, cryptoRand), pending: [] });
      else if (def.game === 'sicbo') this.recs.set(def.id, old?.kind === 'sb' ? old : { kind: 'sb', t: sbNewTable(def.id, def.minBet ?? SB.minBetDefault), pending: [] });
      else if (def.game === 'craps') this.recs.set(def.id, old?.kind === 'cr' ? old : { kind: 'cr', t: crNewTable(def.id, def.minBet ?? CR.minBetDefault), pending: [] });
      else if (def.game === 'pitfall') this.recs.set(def.id, old?.kind === 'pf' ? old : { kind: 'pf', t: pfNewTable(def.id, def.minBet ?? PF.minBetDefault), pending: [] });
      else if (def.game === 'selection') this.recs.set(def.id, old?.kind === 'sp' ? old : { kind: 'sp', t: spNewTable(def.id, def.minBet ?? SP.ante), pending: [], hist: [] });
      else if (def.game === 'nimzero') this.recs.set(def.id, old?.kind === 'nz' ? old : { kind: 'nz', t: nzNewTable(def.id, def.minBet ?? NZ.ante), pending: [], hist: [] });
    }
    // 前の版で保存した台に、あとから増えた項目を足す（下の sig が読むので、その前に。2026-12-22 の不具合: 足りずに止まり、地下に入れなかった）
    for (const r of this.recs.values()) {
      if (r.kind === 'sp') spUpgrade(r.t);
      else if (r.kind === 'nz') nzUpgrade(r.t);
    }
    if (saved?.jp) this.jp = saved.jp;
    if (saved?.jp2) this.jp2 = saved.jp2;
    // ブラックジャックの掛け金の下限は地図に合わせる（台ごとに 1 桁ずつ上げた。オーナーの指示 2026-12-02）
    for (const def of UG_MAP.tables) {
      const r = this.recs.get(def.id);
      if (r?.kind === 'bj') r.t.minBet = def.minBet ?? BJ.minBetDefault;
      if (r?.kind === 'ch') r.t.minBet = def.minBet ?? CH.minBetDefault;
      if (r?.kind === 'rl' && r.t.phase !== 'spinning') r.t.minBet = def.minBet ?? RL.minBetDefault;
      if (r?.kind === 'sb' && r.t.phase !== 'rolling') r.t.minBet = def.minBet ?? SB.minBetDefault;
      // クラップスの賭けは台に残り続けるので、だれも賭けていないときだけ合わせる
      if (r?.kind === 'cr' && !r.t.seats.some((s) => s && Object.keys(s.bets).length > 0)) r.t.minBet = def.minBet ?? CR.minBetDefault;
      if (r?.kind === 'pf' && r.t.phase === 'idle') r.t.minBet = def.minBet ?? PF.minBetDefault;
      if (r?.kind === 'sp' && r.t.phase === 'idle') r.t.ante = def.minBet ?? SP.ante;
      if (r?.kind === 'nz' && r.t.phase === 'idle') r.t.ante = def.minBet ?? NZ.ante;
      if (r?.kind === 'bc' && (r.t.phase === 'idle' || r.t.phase === 'betting' || r.t.phase === 'shuffle')) r.t.minBet = def.minBet ?? BC.minBetDefault;
      // スロットの 1 コインも地図に合わせる（地下 2 階の高額台は ¥10,000。座っている人がいる間は変えない: 買ったコインの値段が変わらないように）
      if (r?.kind === 'slot' && !r.t.seat) {
        if (def.coinYen && def.coinYen !== SLOT.coinYen) r.t.coin = def.coinYen;
        else delete r.t.coin;
      }
      // 麻雀のレートも地図に合わせる（卓ごとに固定。オーナーの指示 2026-12-02）。精算の途中の卓は、もう円で決まっているので影響しない
      if (r?.kind === 'mj') r.t.rate = def.mjRate ?? 1000;
    }
    // ポーカーは最大 6 人になった（前の保存は 4 席）: 空席を足す
    for (const r of this.recs.values()) if (r.kind === 'he') while (r.t.seats.length < HE_SEATS) r.t.seats.push(null);
    const legacy = saved?.tables as Record<string, { kind?: string; t: BjTable; pending: PendingDebit[] }> | undefined;
    for (const [id, r] of Object.entries(legacy ?? {})) if (!r.kind && this.recs.get(id)?.kind === 'bj') this.recs.set(id, { kind: 'bj', t: r.t, pending: r.pending });
    for (const [pid, cid] of Object.entries(saved?.companies ?? {})) this.companies.set(pid, cid);
    this.bank = saved?.bank ?? newOutbox(crypto.randomUUID());
    this.bankSaved = saved?.bank?.n ?? 0;
    this.bankAt = now;
    if (!saved) return;
    // 読んだままの中身。中止・返金で変わらなければ、書き直さない（休止から戻るたびに書かないように）
    this.lastSig = this.sig();
    // JIRO BANK の開業（この版で初めて起きたとき 1 回だけ）: 今週の実績を引き継ぐ。下の save で台と一緒に残るので、二度は入れない
    if (!saved.bank) {
      this.lastSig = '';
      for (const x of bankCarry([...(await this.loadStats()).values()], now)) outboxPush(this.bank, x.g, x.tb, x.mark, x.at, x.round);
      log('info', 'ug_bank_carry', { n: this.bank.q.length, net: this.bank.q.reduce((a, e) => a + e.net, 0) });
    }
    for (const rec of this.recs.values()) {
      // 払う途中だったもの: 本当に払っていたら戻す
      for (const p of rec.pending) await this.hooks.money(p.pid, p.amount, `undo:${p.key}`, 'カジノ: 取り消し（払う途中で止まった）', p.key);
      rec.pending = [];
      if (rec.kind === 'bj') {
        // 勝負の途中: 中止して、賭けた分をすべて返す
        for (const m of bjRefundAll(rec.t, now)) await this.credit(m);
        // 山は切り直す（勝負の途中は保存していないので、保存した山は配ったあとの札を覚えている人がいるかもしれない）
        const fresh = bjNewTable(rec.t.id, rec.t.minBet, cryptoRand);
        rec.t.shoe = fresh.shoe;
        rec.t.shoeSize = fresh.shoeSize;
      } else if (rec.kind === 'he') {
        // 手を中止し、全員を立たせてチップを会社に戻す
        heCloseAll(rec.t, now);
      } else if (rec.kind === 'ch') {
        // 勝負の途中: 中止して預かり金をすべて返す（返す列に積み、入れられるまで payOut がやり直す）
        rec.t.payouts.push(...chRefundAll(rec.t, now));
      } else if (rec.kind === 'rl') {
        // 締め切りの前: 賭け金をすべて返す。玉が回っていた勝負は数字が決まっているので、そのまま精算する（tick）。
        // 座っていた人は戻るまで切れている扱い（戻らなければ勝負の終わりで席を立つ）
        rec.t.payouts.push(...rlRefundBetting(rec.t, this.uid()));
        for (const s of rec.t.seats) if (s) s.awaySince ??= now;
      } else if (rec.kind === 'sb') {
        // シックボーもルーレットと同じ: 締め切りの前は全額返す。振っていた勝負は出目が決まっているので、そのまま精算する（tick）
        rec.t.payouts.push(...sbRefundBetting(rec.t, this.uid()));
        for (const s of rec.t.seats) if (s) s.awaySince ??= now;
      } else if (rec.kind === 'cr') {
        // クラップス: 投げる前は、その投げの前に足した分だけ返す（台に残っていた賭けは決まるまで続く）。転がっていた投げは出目が決まっているので、そのまま精算する
        rec.t.payouts.push(...crRefundBetting(rec.t, this.uid()));
        for (const s of rec.t.seats) if (s) s.awaySince ??= now;
      } else if (rec.kind === 'pf') {
        // ピットフォール: 罠・攻略の途中は保存していないので、勝負を中止して払った賭け金を全員に返し、台を空ける（結果の配当はそのまま払う）
        pfRefundAll(rec.t, this.uid());
      } else if (rec.kind === 'sp') {
        // SELECTION POKER: 締めの前はお金が動いていないので中止。締めのあとは手札・額を保存してあるので続ける（引いたかどうかは同じ鍵で確かめられる）
        spRestore(rec.t, now);
      } else if (rec.kind === 'nz') {
        // ニム零式: 賭けの途中なら、同じ手札で賭けをやり直す（お金は動いていない）。確定のあとは、保存した札と額で続ける
        nzRestore(rec.t, now);
      } else if (rec.kind === 'bc') {
        // バカラも同じ: 締め切りの前は全額返す。配ったあとの勝負はカードが決まっているので、そのカードで精算する（tick）
        rec.t.payouts.push(...bcRefundBetting(rec.t, this.uid()));
        for (const s of rec.t.seats) if (s) s.awaySince ??= now;
      } else if (rec.kind === 'slot') {
        // 回っていたリールは自動で止めて精算する（7・BAR は狙わない）。座っていた人は戻るまで切れている扱い
        const end = slotFinish(rec.t, now);
        if (end) this.slotEnded(rec, end, now);
        if (rec.t.seat) rec.t.seat.awaySince ??= now;
      } else if (rec.t.phase !== 'ended') {
        // 麻雀: 終局して精算の途中なら続きから（tick）。対局の前・途中なら中止して預かり金を全員に返す
        mjAbortGame(rec.t);
        this.refundDeposits(rec, Object.keys(rec.deposits), '麻雀: 対局の中止で預かり金を返す');
      }
      await this.payOut(rec);
    }
    this.dirty = true;
    await this.save();
  }

  /** 保存が要る中身を 1 つの文字列にする */
  private sig(): string {
    return JSON.stringify([[...this.recs.values()].map(tableSig), [...this.companies.entries()].sort(), this.jp.wins, this.jp2.wins, this.bank.n, this.busy() ? -1 : this.bank.q.length]);
  }

  /** お金・席・勝負の区切りが変わったときだけ保存する（勝負の途中の様子が変わっただけなら書かない） */
  async save(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    const sig = this.sig();
    if (sig === this.lastSig) return;
    const tables: Record<string, TableRec> = {};
    for (const [id, r] of this.recs) tables[id] = r;
    const n = this.bank.n;
    await this.storage.put('casino', { tables, companies: Object.fromEntries(this.companies), jp: this.jp, jp2: this.jp2, bank: this.bank } satisfies Saved);
    this.lastSig = sig;
    this.bankSaved = Math.max(this.bankSaved, n);
  }

  // ───────────────────────── JIRO BANK（docs/BANK_PLAN.md 6 章） ─────────────────────────

  /** 胴元のゲームの 1 勝負の決済を「未送の一覧」に足す（呼ぶのは確定したとき 1 回だけ。台の印と同じ保存に入る） */
  private settled(g: BankGame, tb: string, mark: string, at: number, r: HouseRound): void {
    if (this.bank.q.length === 0) this.bankAt = at;
    const lost = outboxPush(this.bank, g, tb, mark, at, r);
    if (lost > 0) log('error', 'ug_bank_outbox_full', { lost });
    this.dirty = true;
  }

  /** 送る決済のまとまり（保存し終わったものだけ・番号の順。ほかのまとまりを送っている途中・なければ null）。市場への別の通信に相乗りさせる */
  bankTake(): BankBatch | null {
    if (this.bankFlying || !this.bank.e) return null;
    const ev = this.bank.q.filter((x) => x.n <= this.bankSaved).slice(0, OUTBOX.batch);
    if (ev.length === 0) return null;
    this.bankFlying = true;
    return { e: this.bank.e, ev };
  }

  /** 送ったまとまりの返事（届かなかったら null。次にもう一度送る） */
  bankDone(ack: unknown, now = Date.now()): void {
    this.bankFlying = false;
    const n = outboxAck(this.bank, ack);
    if (n > 0) {
      this.retry.delete('bank');
      this.bankAt = now;
      // 消したことは、台が動いている間は次の保存に任せる。止まるなら書く（休止から戻るたびに送り直さないように）
      this.dirty = true;
    } else if (!ack) this.failed('bank', now);
  }

  /** 銀行の開業のとき、市場のサーバーが取りに来る（保存し終わった未送の決済。消すのは、いつもの返事を受けてから） */
  bankPeek(): BankBatch {
    return { e: this.bank.e, ev: this.bank.q.filter((x) => x.n <= this.bankSaved) };
  }

  /** 相乗りできずに残っている決済を送る（最後の決済から数秒まとめて。台が止まるときはすぐ） */
  private async bankFlush(now: number): Promise<void> {
    if (!this.hooks.bank || this.bank.q.length === 0 || this.waiting('bank', now)) return;
    if (this.busy() && now - this.bankAt < BANK_FLUSH_MS && this.bank.q.length < BANK_FLUSH_MAX) return;
    const batch = this.bankTake();
    if (!batch) return;
    let ack: BankAck | null = null;
    try {
      ack = await this.hooks.bank(batch);
    } catch (e) {
      log('warn', 'ug_bank_failed', { error: String(e) });
    }
    this.bankDone(ack, now);
  }

  /** 会社に入れるお金が残っている（入れ終わるまで tick を続ける） */
  owes(): boolean {
    // JIRO BANK へまだ届けていない決済があれば、届くまで休まない（送り先がない試験などでは待たない）
    if (this.hooks.bank && this.bank.q.length > 0) return true;
    return [...this.recs.values()].some((r) =>
      r.kind === 'bj' || r.kind === 'ch' || r.kind === 'rl' || r.kind === 'bc' || r.kind === 'sb' || r.kind === 'cr' || r.kind === 'pf' || r.kind === 'sp' || r.kind === 'nz' ? r.t.payouts.length > 0 || (r.kind === 'sp' && (r.t.phase === 'closing' || r.t.moves.length > 0)) || (r.kind === 'nz' && (r.t.phase === 'closing' || r.t.phase === 'prep')) : r.kind === 'he' ? r.t.cashouts.length > 0 : r.kind === 'slot' ? r.payouts.length > 0 : r.payouts.length > 0 || r.settle !== null || r.t.phase === 'ended',
    );
  }

  /** お金を動かせなかった台は、少し待ってから試す */
  private waiting(id: string, now: number): boolean {
    const r = this.retry.get(id);
    return !!r && now < r.at;
  }

  private failed(id: string, now: number): void {
    const n = (this.retry.get(id)?.n ?? 0) + 1;
    this.retry.set(id, { at: now + Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** (n - 1)), n });
  }

  ids(): string[] {
    return [...this.recs.keys()];
  }

  /** 見る人ごとの形（ホールデムのホールカードは本人だけ） */
  viewFor(id: string, pid: string | null): UgTableView | null {
    const r = this.recs.get(id);
    if (!r) return null;
    return r.kind === 'bj' ? bjView(r.t) : r.kind === 'ch' ? chView(r.t) : r.kind === 'rl' ? rlView(r.t) : r.kind === 'bc' ? bcView(r.t) : r.kind === 'sb' ? sbView(r.t) : r.kind === 'cr' ? crView(r.t) : r.kind === 'pf' ? pfView(r.t, pid, Date.now()) : r.kind === 'sp' ? spView(r.t, pid, Date.now()) : r.kind === 'nz' ? nzView(r.t, pid, Date.now(), this.watching.get(id)?.size ?? 0) : r.kind === 'he' ? heView(r.t, pid) : r.kind === 'slot' ? slotView(r.t, this.jpOf(r.t.id), pid) : mjView(r.t, pid);
  }

  /** その台のジャックポットの基金（地下 2 階の高額台は別の基金。統合カジノ G4） */
  private jpOf(tableId: string): SlotJackpot {
    const def = ugTable(tableId);
    return def && ugLevelOf(def.pos) === 2 ? this.jp2 : this.jp;
  }

  seatedCompanies(): string[] {
    return [...this.companies.values()];
  }

  private seatOf(r: TableRec, pid: string): number {
    return r.kind === 'bj' ? bjSeatOf(r.t, pid) : r.kind === 'ch' ? chSeatOf(r.t, pid) : r.kind === 'rl' ? rlSeatOf(r.t, pid) : r.kind === 'bc' ? bcSeatOf(r.t, pid) : r.kind === 'sb' ? sbSeatOf(r.t, pid) : r.kind === 'cr' ? crSeatOf(r.t, pid) : r.kind === 'pf' ? pfSeatOf(r.t, pid) : r.kind === 'sp' ? spSeatOf(r.t, pid) : r.kind === 'nz' ? nzSeatOf(r.t, pid) : r.kind === 'he' ? heSeatOf(r.t, pid) : r.kind === 'slot' ? (r.t.seat?.pid === pid ? 0 : -1) : mjSeatOf(r.t, pid);
  }

  isSeated(pid: string): boolean {
    return [...this.recs.values()].some((r) => this.seatOf(r, pid) >= 0);
  }

  /** その人が座っている台と席の番号（座っていなければ null） */
  seatPlace(pid: string): { table: string; seat: number } | null {
    for (const [table, r] of this.recs) {
      const seat = this.seatOf(r, pid);
      if (seat >= 0) return { table, seat };
    }
    return null;
  }

  /** 席にいる人（どの台でも） */
  seatedPids(): string[] {
    const out = new Set<string>();
    for (const r of this.recs.values()) {
      if (r.kind === 'slot') {
        if (r.t.seat) out.add(r.t.seat.pid);
      } else for (const s of r.t.seats) if (s) out.add(s.pid);
    }
    return [...out];
  }

  /** その人の会社（席にいる間に覚えている） */
  companyOf(pid: string): string | null {
    return this.companies.get(pid) ?? null;
  }

  /**
   * 地下から出す（オーナーの報告 2026-12-02: 地上に戻ったのに地下にいる扱いのままになった）: すべての台の席を立たせる。
   * 勝負の途中のブラックジャックはその勝負の終わりで、ポーカーはその手の終わりで立つ。麻雀は対局の前なら預かり金を返して立ち、
   * 対局中は終局まで自動で打つ。まだ席にいる台のゲームの名前（なければ null）
   */
  async forceLeave(pid: string, now: number): Promise<string | null> {
    let still: string | null = null;
    for (const rec of this.recs.values()) {
      if (this.seatOf(rec, pid) < 0) continue;
      if (rec.kind === 'bj') bjStand(rec.t, pid, now);
      else if (rec.kind === 'ch') chStand(rec.t, pid, now);
      else if (rec.kind === 'rl') rlStand(rec.t, pid, this.uid());
      else if (rec.kind === 'bc') bcStand(rec.t, pid, this.uid());
      else if (rec.kind === 'sb') sbStand(rec.t, pid, this.uid());
      else if (rec.kind === 'cr') crStand(rec.t, pid, this.uid());
      else if (rec.kind === 'pf') pfStand(rec.t, pid, this.uid(), now);
      else if (rec.kind === 'sp') spStand(rec.t, pid, now, cryptoRand);
      else if (rec.kind === 'nz') nzStand(rec.t, pid, now);
      else if (rec.kind === 'he') heLeave(rec.t, pid);
      else if (rec.kind === 'slot') this.slotCashOut(rec, now, '地下から出た');
      else if (mjLeave(rec.t, pid)) this.refundDeposits(rec, [pid], '麻雀: 席を立ったので預かり金を返す');
      this.changed(rec);
      await this.payOut(rec);
      if (rec.kind === 'sp') await this.spMoves(rec, now);
      if (this.seatOf(rec, pid) >= 0) still = rec.kind === 'bj' ? 'ブラックジャック' : rec.kind === 'ch' ? 'チンチロ' : rec.kind === 'rl' ? 'ルーレット' : rec.kind === 'bc' ? 'バカラ' : rec.kind === 'sb' ? 'シックボー' : rec.kind === 'cr' ? 'クラップス' : rec.kind === 'pf' ? 'ピットフォール' : rec.kind === 'sp' ? 'SELECTION POKER' : rec.kind === 'nz' ? 'ニム零式' : rec.kind === 'he' ? 'ポーカー' : rec.kind === 'slot' ? 'スロット' : '麻雀';
    }
    this.unseatCheck();
    await this.save();
    return still;
  }

  /** 切れた・戻った */
  away(pid: string, away: boolean, now: number): void {
    for (const r of this.recs.values()) {
      const i = this.seatOf(r, pid);
      if (i < 0) continue;
      // もうその状態なら何もしない（地下のサーバーが毎秒確かめるので、様子を配り直さない）
      const seat = (r.kind === 'slot' ? r.t.seat : r.t.seats[i]) as { awaySince: number | null } | null;
      if (seat && (seat.awaySince !== null) === away) continue;
      if (r.kind === 'bj') bjAway(r.t, pid, away, now);
      else if (r.kind === 'ch') chAway(r.t, pid, away, now);
      else if (r.kind === 'rl') rlAway(r.t, pid, away, now);
      else if (r.kind === 'bc') bcAway(r.t, pid, away, now);
      else if (r.kind === 'sb') sbAway(r.t, pid, away, now);
      else if (r.kind === 'cr') crAway(r.t, pid, away, now);
      else if (r.kind === 'pf') pfAway(r.t, pid, away, now);
      else if (r.kind === 'sp') spAway(r.t, pid, away, now);
      else if (r.kind === 'nz') nzAway(r.t, pid, away, now);
      else if (r.kind === 'he') heAway(r.t, pid, away, now);
      else if (r.kind === 'slot') {
        r.t.seat!.awaySince = away ? now : null;
        r.t.seat!.lastAct = now;
      } else mjAway(r.t, pid, away, now);
      this.changed(r);
    }
  }

  /** 台の操作 */
  async op(pid: string, name: string, companyId: string, rid: string, tableId: string, op: UgTableOp, now: () => number, near: boolean): Promise<TableOpResult> {
    const def = ugTable(tableId);
    const rec = this.recs.get(tableId);
    if (!def || !rec) return { ok: false, reason: def ? 'このゲームは準備中です（まもなく遊べるようになります）' : '台が見つかりません' };
    if (op.k === 'sit') {
      // ニム零式: 対局の途中で席を立った人は、離れた所からでも自分の席に戻れる（つなぎ直すとエレベーターの前に出るため）
      if (!near && !(rec.kind === 'nz' && nzSeatOf(rec.t, pid) >= 0)) return { ok: false, reason: '台に近づいてください' };
      const other = [...this.recs.values()].find((r) => r !== rec && this.seatOf(r, pid) >= 0);
      if (other) return { ok: false, reason: other.kind === 'nz' ? 'ニム零式の対局が続いています。席に戻るか、終わるまでお待ちください' : 'ほかの台に座っています' };
    }
    if (rec.kind === 'mj') return this.mjOp(rec, pid, name, companyId, rid, op, now);
    if (rec.kind === 'slot') return this.slotOp(rec, pid, name, companyId, rid, op, now);
    if (rec.kind === 'ch') return this.chOp(rec, pid, name, companyId, def.name, op, now);
    if (rec.kind === 'rl') return this.rlOp(rec, pid, name, companyId, def.name, op, now);
    if (rec.kind === 'bc') return this.bcOp(rec, pid, name, companyId, def.name, op, now);
    if (rec.kind === 'sb') return this.sbOp(rec, pid, name, companyId, def.name, op, now);
    if (rec.kind === 'cr') return this.crOp(rec, pid, name, companyId, def.name, op, now);
    if (rec.kind === 'sp') return this.spOp(rec, pid, name, companyId, op, now);
    if (rec.kind === 'nz') return this.nzOp(rec, pid, name, companyId, op, now);
    if (rec.kind === 'pf') return this.pfOp(rec, pid, name, companyId, def.name, op, now);
    return rec.kind === 'bj' ? this.bjOp(rec, pid, name, companyId, rid, def.name, op, now) : this.heOp(rec, pid, name, companyId, rid, op, now);
  }

  private async bjOp(rec: Extract<TableRec, { kind: 'bj' }>, pid: string, name: string, companyId: string, rid: string, tableName: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const r = bjSit(t, pid, name, now());
        if ('error' in r) return { ok: false, reason: r.error };
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat: r.seat };
      }
      case 'leave': {
        // 配る前に席を立つ: 賭けていたら返す（以前は返さずに消えていた）
        const s = t.seats[bjSeatOf(t, pid)];
        if (s && s.bet > 0 && t.phase === 'betting') t.payouts.push({ key: bjKey(t, pid, `back:${this.uid()}`), pid, amount: s.bet, memo: 'ブラックジャック: 配る前に席を立ったので賭け金を返す' });
        bjStand(t, pid, now());
        this.changed(rec);
        this.unseatCheck();
        await this.payOut(rec);
        return { ok: true };
      }
      case 'bet': {
        const bad = bjBetProblem(t, pid, op.amount, Number.MAX_SAFE_INTEGER);
        if (bad) return { ok: false, reason: bad };
        const key = bjKey(t, pid, `bet:${this.uid()}`);
        const r = await this.debit(rec, pid, op.amount, key, `ブラックジャック: 賭け金（${tableName}）`);
        if (!r.ok) return r;
        // 払っている間に締め切りが過ぎて配った（または席を立った）: 返す
        if (bjBetProblem(t, pid, op.amount, Number.MAX_SAFE_INTEGER)) {
          await this.credit({ key: `late:${key}`, pid, amount: op.amount, memo: 'ブラックジャック: 締め切りに間に合わなかった賭け金を返す' });
          return { ok: false, reason: '締め切りに間に合いませんでした（賭け金は返しました）' };
        }
        bjPlaceBet(t, pid, op.amount);
        this.changed(rec);
        return { ok: true, money: r.money };
      }
      case 'add':
      case 'mj':
      case 'slot':
      case 'roll':
      case 'roulette':
      case 'baccarat':
      case 'sicbo':
      case 'craps':
      case 'pitfall':
      case 'selection':
      case 'nim':
        return { ok: false, reason: 'ブラックジャックにはありません' };
      case 'act': {
        if (!BJ_ACTIONS.includes(op.action)) return { ok: false, reason: 'できない操作です' };
        const action = op.action as BjAction;
        // 同じ人の操作は 1 つずつ（オーナーの報告 2026-12-09「スプリット後にヒットなどをする前に勝手に決着」: スプリットの支払いを
        // 待つ間に押したスタンドが、分ける前の手に当たって勝負が進んでいた。払っている間に届いた操作は断る）
        const lock = `bjact:${t.id}:${pid}`;
        if (this.paying.has(lock)) return { ok: false, reason: '前の操作を処理しています' };
        this.paying.add(lock);
        try {
          const turn = t.turn ? { ...t.turn } : null;
          const c = bjActionCost(t, pid, action, op.amount ?? 0);
          if ('error' in c) return { ok: false, reason: c.error };
          let money: number | undefined;
          if (c.cost > 0) {
            const key = bjKey(t, pid, `${action}:${this.uid()}`);
            const r = await this.debit(rec, pid, c.cost, key, `ブラックジャック: ${action === 'double' ? 'ダブルダウン' : action === 'split' ? 'スプリット' : 'インシュランス'}`);
            if (!r.ok) return r;
            money = r.money;
            // 払っている間に時間切れで番が進んだ（同じ人のほかの手に移った場合も）: 当てずに返す
            const again = bjActionCost(t, pid, action, op.amount ?? 0);
            const moved = turn !== null && (t.turn?.seat !== turn.seat || t.turn?.hand !== turn.hand);
            if ('error' in again || again.cost !== c.cost || moved) {
              await this.credit({ key: `late:${key}`, pid, amount: c.cost, memo: 'ブラックジャック: 間に合わなかった分を返す' });
              return { ok: false, reason: '時間切れでした（払った分は返しました）' };
            }
          }
          const back = bjApply(t, pid, action, now(), op.amount ?? 0);
          for (const m of back) await this.credit(m);
          this.changed(rec);
          await this.payOut(rec);
          return { ok: true, money };
        } finally {
          this.paying.delete(lock);
        }
      }
    }
  }

  /** チンチロの操作: 座る・立つ・賭ける（賭け金を払う。2 倍以上の負けの残りは精算で取り立て、払えない分はツケ）・振る */
  private async chOp(rec: ChRec, pid: string, name: string, companyId: string, tableName: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const r = chSit(t, pid, name, now());
        if ('error' in r) return { ok: false, reason: r.error };
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat: r.seat };
      }
      case 'leave':
        chStand(t, pid, now());
        this.changed(rec);
        await this.payOut(rec);
        this.unseatCheck();
        return { ok: true };
      case 'bet': {
        const bad = chBetProblem(t, pid, op.amount, Number.MAX_SAFE_INTEGER);
        if (bad) return { ok: false, reason: bad };
        // 同じ人の賭けを 2 つ同時に払わない（あとの賭けで前の賭け金を上書きしないように）
        const lock = `chbet:${t.id}:${pid}`;
        if (this.paying.has(lock)) return { ok: false, reason: '前の賭けを処理しています' };
        this.paying.add(lock);
        try {
          const key = chBetKey(t, pid);
          const r = await this.debit(rec, pid, op.amount, key, `チンチロ: 賭け金（${tableName}）`);
          if (!r.ok) return r;
          // 払っている間に締め切りが過ぎた（または席を立った）: 返す（返す列に積む。入れられるまでやり直す）
          if (chBetProblem(t, pid, op.amount, Number.MAX_SAFE_INTEGER)) {
            t.payouts.push({ key: `${key}:late`, pid, amount: op.amount, memo: 'チンチロ: 締め切りに間に合わなかった賭け金を返す' });
            this.changed(rec);
            await this.save();
            await this.payOut(rec);
            return { ok: false, reason: '締め切りに間に合いませんでした（賭け金は返しました）' };
          }
          chPlaceBet(t, pid, op.amount, key);
          this.changed(rec);
          return { ok: true, money: r.money };
        } finally {
          this.paying.delete(lock);
        }
      }
      case 'roll': {
        const bad = chThrowProblem(t, pid, now());
        if (bad) return { ok: false, reason: bad };
        chThrow(t, pid, now(), cryptoRand);
        this.changed(rec);
        return { ok: true };
      }
      default:
        return { ok: false, reason: 'チンチロにはありません' };
    }
  }

  /**
   * ルーレットの操作（統合カジノ G5）: 座る・立つ（賭けの段階なら賭け金を返す）・置いたチップをまとめて賭ける（足した分を 1 回で払う）・
   * 締め切りの前に取り消す（払った分を全部返す）
   */
  private async rlOp(rec: RlRec, pid: string, name: string, companyId: string, tableName: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const r = rlSit(t, pid, name);
        if ('error' in r) return { ok: false, reason: r.error };
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat: r.seat };
      }
      case 'leave': {
        // 賭けの段階なら賭け金を返して立つ（払っている途中の賭けは、払ったあとで「間に合わなかった」として返す）
        rlStand(t, pid, this.uid());
        this.changed(rec);
        await this.save();
        await this.payOut(rec);
        this.unseatCheck();
        return { ok: true };
      }
      case 'roulette': {
        // 同じ人の賭け・取り消しは 1 つずつ（払っている間に取り消して、払った分が宙に浮かないように）
        const lock = `rlbet:${t.id}:${pid}`;
        if (this.paying.has(lock)) return { ok: false, reason: '前の賭けを処理しています' };
        this.paying.add(lock);
        try {
          const a = op.action;
          if (a.k === 'clear') {
            if (rlSeatOf(t, pid) < 0) return { ok: false, reason: '席に座っていません' };
            if (t.phase !== 'betting') return { ok: false, reason: '締め切ったあとは取り消せません' };
            if (!rlClearBets(t, pid, this.uid())) return { ok: false, reason: '取り消す賭けがありません' };
            this.changed(rec);
            await this.save();
            await this.payOut(rec);
            return { ok: true };
          }
          const bad = rlBetProblem(t, pid, a.bets);
          if (bad) return { ok: false, reason: bad };
          const total = rlBetsTotal(a.bets);
          const key = rlKey(t, pid, `bet:${this.uid()}`);
          const r = await this.debit(rec, pid, total, key, `ルーレット: 賭け金（${tableName}）`);
          if (!r.ok) return r;
          // 払っている間に締め切った（または席を立った）: 返す（返す列に積む。入れられるまでやり直す）
          if (rlBetProblem(t, pid, a.bets)) {
            t.payouts.push({ key: `${key}:late`, pid, amount: total, memo: 'ルーレット: 締め切りに間に合わなかった賭け金を返す' });
            this.changed(rec);
            await this.save();
            await this.payOut(rec);
            return { ok: false, reason: '締め切りに間に合いませんでした（賭け金は返しました）' };
          }
          rlPlaceBets(t, pid, a.bets, now());
          this.changed(rec);
          return { ok: true, money: r.money };
        } finally {
          this.paying.delete(lock);
        }
      }
      default:
        return { ok: false, reason: 'ルーレットにはありません' };
    }
  }

  /**
   * シックボーの操作（統合カジノ G7。ルーレットと同じ流れ）: 座る・立つ（賭けの段階なら賭け金を返す）・置いたチップをまとめて賭ける（足した分を 1 回で払う）・
   * 締め切りの前に取り消す（払った分を全部返す）
   */
  private async sbOp(rec: SbRec, pid: string, name: string, companyId: string, tableName: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const r = sbSit(t, pid, name);
        if ('error' in r) return { ok: false, reason: r.error };
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat: r.seat };
      }
      case 'leave': {
        sbStand(t, pid, this.uid());
        this.changed(rec);
        await this.save();
        await this.payOut(rec);
        this.unseatCheck();
        return { ok: true };
      }
      case 'sicbo': {
        // 同じ人の賭け・取り消しは 1 つずつ（払っている間に取り消して、払った分が宙に浮かないように）
        const lock = `sbbet:${t.id}:${pid}`;
        if (this.paying.has(lock)) return { ok: false, reason: '前の賭けを処理しています' };
        this.paying.add(lock);
        try {
          const a = op.action;
          if (a.k === 'clear') {
            if (sbSeatOf(t, pid) < 0) return { ok: false, reason: '席に座っていません' };
            if (t.phase !== 'betting') return { ok: false, reason: '締め切ったあとは取り消せません' };
            if (!sbClearBets(t, pid, this.uid())) return { ok: false, reason: '取り消す賭けがありません' };
            this.changed(rec);
            await this.save();
            await this.payOut(rec);
            return { ok: true };
          }
          const bad = sbBetProblem(t, pid, a.bets);
          if (bad) return { ok: false, reason: bad };
          const total = sbBetsTotal(a.bets);
          const key = sbKey(t, pid, `bet:${this.uid()}`);
          const r = await this.debit(rec, pid, total, key, `シックボー: 賭け金（${tableName}）`);
          if (!r.ok) return r;
          // 払っている間に締め切った（または席を立った）: 返す（返す列に積む。入れられるまでやり直す）
          if (sbBetProblem(t, pid, a.bets)) {
            t.payouts.push({ key: `${key}:late`, pid, amount: total, memo: 'シックボー: 締め切りに間に合わなかった賭け金を返す' });
            this.changed(rec);
            await this.save();
            await this.payOut(rec);
            return { ok: false, reason: '締め切りに間に合いませんでした（賭け金は返しました）' };
          }
          sbPlaceBets(t, pid, a.bets, now());
          this.changed(rec);
          return { ok: true, money: r.money };
        } finally {
          this.paying.delete(lock);
        }
      }
      default:
        return { ok: false, reason: 'シックボーにはありません' };
    }
  }

  /**
   * クラップスの操作（統合カジノ G8）: 座る・立つ（下げられる賭けは返し、決まっていない賭けは決まるまで続く）・置いたチップをまとめて賭ける（足した分を 1 回で払う）・
   * 投げる前に取り消す・プレイスやオッズを下げる・シューターが投げる（投げる直前に置いたチップがあれば、払ってから投げる。1 回の通信で済ませる）
   */
  /**
   * ピットフォール（2026-12-15）: 座る（賭け金を払ってから座る。先に座った人が額を決め、2 人目はその額）・立つ・置く・確定・動く・もう一度。
   * 1 歩は動いた本人の様子だけを送り、保存しない。勝負の区切り（始まり・結果）は全員に送る
   */
  private async pfOp(rec: PfRec, pid: string, name: string, companyId: string, tableName: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    const backOut = async (key: string, amount: number, why: string): Promise<void> => {
      t.payouts.push({ key: `${key}:back`, pid, amount, memo: `ピットフォール: ${why}（賭け金を返す）` });
      this.changed(rec);
      await this.save();
      await this.payOut(rec);
    };
    switch (op.k) {
      case 'sit': {
        const amount = op.amount ?? 0;
        // 座るのは台ごとに 1 人ずつ（2 人が同時に払って、片方が座れずに宙に浮かないように）
        const lock = `pfsit:${t.id}`;
        if (this.paying.has(lock)) return { ok: false, reason: 'ほかの方が座るところです。少しお待ちください' };
        const bad = pfSitProblem(t, pid, amount);
        if (bad) return { ok: false, reason: bad };
        this.paying.add(lock);
        try {
          const key = `pf:${t.id}:sit:${pid}:${this.uid()}`;
          const r = await this.debit(rec, pid, amount, key, `ピットフォール: 賭け金（${tableName}）`);
          if (!r.ok) return r;
          // 払っている間に台が変わった（待っていた人が立った など）: 座れなければ返す
          const s = pfSit(t, pid, name, amount, key, now());
          if ('error' in s) {
            await backOut(key, amount, '座れなかった');
            return { ok: false, reason: `${s.error}（賭け金は返しました）` };
          }
          this.companies.set(pid, companyId);
          this.changed(rec);
          await this.save();
          return { ok: true, seat: s.seat, money: r.money };
        } finally {
          this.paying.delete(lock);
        }
      }
      case 'leave': {
        pfStand(t, pid, this.uid(), now());
        this.changed(rec);
        await this.save();
        await this.payOut(rec);
        this.unseatCheck();
        return { ok: true };
      }
      case 'pitfall': {
        const a = op.action;
        if (a.k === 'move') {
          const before = t.phase;
          const r = pfMove(t, pid, a.dir, a.seq, now());
          if (!r.ok) return { ok: false, reason: r.error };
          if (r.dup) return { ok: true };
          if (t.phase !== before) {
            // ゴールした・2 人とも終わった: 結果を全員に送り、配当を払う
            this.changed(rec);
            await this.save();
            await this.payOut(rec);
            this.unseatCheck();
          } else if (this.hooks.onTableFor) this.hooks.onTableFor(t.id, [pid]);
          else this.hooks.onTable(t.id);
          return { ok: true };
        }
        if (a.k === 'draft') {
          // 置いている途中の形（時間切れのときに残す分）。様子は送らない（端末が持っている）・保存もしない
          const bad = pfDraft(t, pid, a.p);
          return bad ? { ok: false, reason: bad } : { ok: true };
        }
        if (a.k === 'confirm') {
          const bad = pfConfirm(t, pid, a.p, now());
          if (bad) return { ok: false, reason: bad };
          this.changed(rec);
          await this.save();
          return { ok: true };
        }
        // もう一度: 同じ額を払ってから押す（2 人とも押したら次の勝負）
        const lock = `pfagain:${t.id}:${pid}`;
        if (this.paying.has(lock)) return { ok: false, reason: '前の操作を処理しています' };
        const bad = pfAgainProblem(t, pid);
        if (bad) return { ok: false, reason: bad };
        this.paying.add(lock);
        try {
          const amount = t.stake;
          const key = `pf:${t.id}:again:${pid}:${this.uid()}`;
          const r = await this.debit(rec, pid, amount, key, `ピットフォール: 賭け金（${tableName}・もう一度）`);
          if (!r.ok) return r;
          // 払っている間に締め切った・席を立った: 返す
          const err = t.stake === amount ? pfAgain(t, pid, key, now()) : '賭け金が変わりました';
          if (err) {
            await backOut(key, amount, 'もう一度に間に合わなかった');
            return { ok: false, reason: `${err}（賭け金は返しました）` };
          }
          this.changed(rec);
          await this.save();
          return { ok: true, money: r.money };
        } finally {
          this.paying.delete(lock);
        }
      }
      default:
        return { ok: false, reason: 'この台ではできない操作です' };
    }
  }

  /** この人は対人戦の途中（賭けたお金を、締めの前にほかへ逃がせないように、買い物・取引を止める）。止める理由の言葉か null */
  playLock(pid: string): string | null {
    for (const r of this.recs.values()) {
      if (r.kind === 'sp' && spLocked(r.t, pid)) return 'SELECTION POKER の勝負中です。決着のあとにお使いください';
      if (r.kind === 'nz' && nzLocked(r.t, pid)) return 'ニム零式の対局中です。3 ラウンドが終わってからお使いください';
    }
    return null;
  }

  // ───────────────────────── ニム零式（2026-12-23。docs/NIM_ZERO_PLAN.md） ─────────────────────────

  /** 観戦している人（台の ID → プレイヤー ID）。人数を出すだけなので保存しない */
  private watching = new Map<string, Set<string>>();

  /** 観戦の始まりと終わり（変わったときだけ台の様子を配る） */
  private watch(id: string, pid: string, on: boolean): void {
    const set = this.watching.get(id) ?? new Set<string>();
    if (set.has(pid) === on) return;
    if (on) set.add(pid);
    else set.delete(pid);
    this.watching.set(id, set);
    this.hooks.onTable(id);
  }

  /** 地下から出た・切れた人を、観戦の人数から外す */
  unwatch(pid: string): void {
    for (const id of this.watching.keys()) this.watch(id, pid, false);
  }

  /** ニム零式の対局の途中で席を立ったままの人（席は残っているが、座ってはいない） */
  leftSeat(pid: string): boolean {
    return [...this.recs.values()].some((r) => r.kind === 'nz' && r.t.seats.some((s) => s?.pid === pid && s.leaving));
  }

  /** 終わったラウンドのシャッフルの検証（明かすのは、場に出た札と本人の手札だけ） */
  nimProof(id: string, round: number, pid: string): NzProof | null {
    const r = this.recs.get(id);
    return r?.kind === 'nz' ? nzProof(r.t, round, pid) : null;
  }

  /** ニム零式の台の操作: 座る（上限を市場で確かめる）・立つ・賭ける・札を出す・もう一度・観戦 */
  private async nzOp(rec: NzRec, pid: string, name: string, companyId: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    const done = async (bad: string | null): Promise<TableOpResult> => {
      if (bad) return { ok: false, reason: bad };
      this.changed(rec);
      await this.save();
      await this.nzClose(rec, now());
      return { ok: true };
    };
    /** 上限を市場で確かめてから続ける（同じ人の操作は 1 つずつ） */
    const withLimit = async (f: (limit: number) => TableOpResult | Promise<TableOpResult>): Promise<TableOpResult> => {
      const lock = `nzlimit:${t.id}:${pid}`;
      if (this.paying.has(lock)) return { ok: false, reason: '前の操作を処理しています' };
      this.paying.add(lock);
      try {
        const r = (await this.hooks.spLimit?.(pid)) ?? { ok: false as const, reason: '市場につながりません' };
        return r.ok ? await f(r.limit) : { ok: false, reason: r.reason };
      } catch (e) {
        log('warn', 'ug_nim_limit_failed', { error: String(e) });
        return { ok: false, reason: '市場につながりませんでした。もう一度お試しください' };
      } finally {
        this.paying.delete(lock);
      }
    };
    switch (op.k) {
      case 'sit': {
        const sit = async (limit: number): Promise<TableOpResult> => {
          const r = nzSit(t, pid, name, limit, now());
          if ('error' in r) return { ok: false, reason: r.error };
          this.companies.set(pid, companyId);
          this.watching.get(t.id)?.delete(pid);
          this.changed(rec);
          await this.save();
          return { ok: true, seat: r.seat };
        };
        const bad = nzSitProblem(t, pid, Number.MAX_SAFE_INTEGER);
        if (bad) return { ok: false, reason: bad };
        return nzSeatOf(t, pid) >= 0 ? sit(0) : withLimit(sit);
      }
      case 'leave': {
        nzStand(t, pid, now());
        const r = await done(null);
        this.unseatCheck();
        return r;
      }
      case 'nim': {
        const a = op.action;
        if (a.k === 'watch') {
          if (nzSeatOf(t, pid) < 0 || !a.on) this.watch(t.id, pid, a.on);
          return { ok: true };
        }
        // 席を立ったまま（戻っていない）人の操作は受け付けない
        if (this.leftSeat(pid)) return { ok: false, reason: '席に戻ってから操作してください' };
        if (a.k === 'bet') return done(nzBet(t, pid, a.a, a.a === 'raise' ? a.to : undefined, a.seq, now()));
        if (a.k === 'play') return done(nzPlay(t, pid, a.p, a.seq, now()));
        if (!a.on) return done(nzAgain(t, pid, false, 0, now()));
        const bad = nzAgain(t, pid, false, 0, now());
        if (bad) return { ok: false, reason: bad };
        return withLimit((limit) => done(nzAgain(t, pid, true, limit, now())));
      }
      default:
        return { ok: false, reason: 'この台ではできない操作です' };
    }
  }

  /** ニム零式: 前のラウンドの払いが済んだら、4 人の上限を市場で調べて配る（つながらなければ間を空けてやり直す）。封印は、配ったことを知らせる前に保存する */
  private async nzPrep(rec: NzRec, now: number): Promise<void> {
    const t = rec.t;
    const lock = `nzprep:${t.id}`;
    if (!nzPrepReady(t) || this.paying.has(lock) || this.waiting(lock, now)) return;
    this.paying.add(lock);
    try {
      const rows = await this.hooks.nzLimits?.(t.seats.flatMap((s) => (s ? [s.pid] : [])));
      if (!rows) throw new Error('no limits hook');
      this.retry.delete(lock);
      nzPrepared(t, rows, Date.now(), cryptoRand);
      this.dirty = true;
      await this.save();
      this.changed(rec);
      await this.save();
    } catch (e) {
      log('warn', 'ug_nim_limits_failed', { error: String(e) });
      this.failed(lock, now);
    } finally {
      this.paying.delete(lock);
    }
  }

  /**
   * ニム零式の賭け金の確定: 額を保存してから、4 人の拠出金を市場の会社から 1 回で引き、引けたことを受け取って札の番へ進む。
   * つながらなければ間を空けてやり直す（鍵は対局とラウンドごとに 1 つなので、前に引けていても二重に引かない）
   */
  private async nzClose(rec: NzRec, now: number): Promise<void> {
    const t = rec.t;
    const lock = `nzclose:${t.id}`;
    if (t.phase !== 'closing' || t.charged || this.paying.has(lock) || this.waiting(lock, now)) return;
    this.paying.add(lock);
    try {
      this.dirty = true;
      await this.save();
      const rows = await this.hooks.nzCharge?.(nzKey(t), nzCharges(t).map((c) => ({ ownerId: c.pid, amount: c.amount })));
      if (!rows) throw new Error('no charge hook');
      this.retry.delete(lock);
      nzCharged(t, rows, Date.now());
      for (const r of rows) this.hooks.onMoney(r.pid, r.money);
      this.changed(rec);
      await this.save();
    } catch (e) {
      log('warn', 'ug_nim_charge_failed', { error: String(e) });
      this.failed(lock, now);
    } finally {
      this.paying.delete(lock);
    }
  }

  /** ニム零式の対局の記録を D1 に書く（書けなければ間を空けてやり直す。二度書いても 1 件） */
  private async nzHistory(rec: NzRec, now: number): Promise<void> {
    const lock = `nzhist:${rec.t.id}`;
    if (rec.hist.length === 0 || this.paying.has(lock) || this.waiting(lock, now)) return;
    this.paying.add(lock);
    try {
      const g = rec.hist[0]!;
      if (await this.hooks.nzRecord?.(g)) {
        rec.hist = rec.hist.filter((x) => x.id !== g.id);
        this.retry.delete(lock);
      } else this.failed(lock, now);
    } catch (e) {
      log('warn', 'ug_nim_record_failed', { error: String(e) });
      this.failed(lock, now);
    } finally {
      this.paying.delete(lock);
    }
  }

  /**
   * SELECTION POKER（2026-12-22。docs/SELECTION_POKER_PLAN.md）: 座る（最初の人が賭けるものを選ぶ）・立つ・参加（上限を市場で確かめる）・
   * 交換・積む・終了・チョイス。お金は締め（spClose）でまとめて引くので、積むたびに市場へは行かない
   */
  private async spOp(rec: SpRec, pid: string, name: string, companyId: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    const done = async (bad: string | null): Promise<TableOpResult> => {
      if (bad) return { ok: false, reason: bad };
      this.changed(rec);
      await this.save();
      await this.spClose(rec, now());
      return { ok: true };
    };
    switch (op.k) {
      case 'sit': {
        const mode = op.mode ?? t.mode ?? 'money';
        const r = spSit(t, pid, name, mode, now());
        if ('error' in r) return { ok: false, reason: r.error };
        this.companies.set(pid, companyId);
        this.changed(rec);
        await this.save();
        return { ok: true, seat: r.seat };
      }
      case 'leave': {
        spStand(t, pid, now(), cryptoRand);
        const r = await done(null);
        this.unseatCheck();
        return r;
      }
      case 'selection': {
        const a = op.action;
        if (a.k === 'ready') {
          if (!a.on) return done(spUnready(t, pid, now()));
          const lock = `spready:${t.id}:${pid}`;
          if (this.paying.has(lock)) return { ok: false, reason: '前の操作を処理しています' };
          const bad = spReadyProblem(t, pid, Number.MAX_SAFE_INTEGER);
          if (bad) return { ok: false, reason: bad };
          // 前の勝負の店をまだ移していない（市場につながらなかった）: 同じ店をもう一度賭けられないように、済むまで待つ
          if (t.moves.length > 0) return { ok: false, reason: '前の勝負の店の受け渡しをしています。少しあとでもう一度お試しください' };
          this.paying.add(lock);
          try {
            if (t.mode === 'store') {
              const r = await this.spLots(rec, pid);
              if (!r.ok) return { ok: false, reason: r.reason };
              const bad2 = spReady(t, pid, r.limit, r.cash, now(), cryptoRand, a.stores);
              // 選んだ店が賭けられなくなっていた: 新しい一覧を見せる
              if (bad2) this.changed(rec);
              return await done(bad2);
            }
            const r = (await this.hooks.spLimit?.(pid)) ?? { ok: false as const, reason: '市場につながりません' };
            if (!r.ok) return { ok: false, reason: r.reason };
            return await done(spReady(t, pid, r.limit, r.cash, now(), cryptoRand));
          } finally {
            this.paying.delete(lock);
          }
        }
        if (a.k === 'stores') {
          // 店舗の卓: 賭けられる店の一覧（本人の様子に入れて返す。参加するときにもう一度調べる）
          if (t.mode !== 'store' || spSeatOf(t, pid) < 0) return { ok: false, reason: '店舗を賭ける卓に座ってください' };
          const lock = `spready:${t.id}:${pid}`;
          if (this.paying.has(lock)) return { ok: false, reason: '前の操作を処理しています' };
          this.paying.add(lock);
          try {
            const r = await this.spLots(rec, pid);
            if (!r.ok) return { ok: false, reason: r.reason };
            this.dirty = true;
            if (this.hooks.onTableFor) this.hooks.onTableFor(t.id, [pid]);
            else this.hooks.onTable(t.id);
            return { ok: true };
          } finally {
            this.paying.delete(lock);
          }
        }
        if (a.k === 'consent') return done(spConsent(t, pid, a.yes, now(), cryptoRand));
        if (a.k === 'swap') return done(spExchange(t, pid, a.idx, now(), cryptoRand));
        if (a.k === 'bid') return done(spBid(t, pid, a.kind, a.to, now(), cryptoRand));
        if (a.k === 'end') return done(spEnd(t, pid, now(), cryptoRand));
        return done(spChoose(t, pid, a.choice, now()));
      }
      default:
        return { ok: false, reason: 'この台ではできない操作です' };
    }
  }

  /** SELECTION POKER の店舗の卓: 賭けられる店を市場で調べて、席に入れる */
  private async spLots(rec: SpRec, pid: string): Promise<SpStoresResult> {
    const r = (await this.hooks.spStores?.(pid)) ?? { ok: false as const, reason: '市場につながりません' };
    if (r.ok) spSetLots(rec.t, pid, r.lots, r.blocked);
    return r;
  }

  /**
   * SELECTION POKER の店舗の卓: 負けた人の店を勝った人へ移す（市場の DO が 1 回で両方の会社を動かす）。つながらなければ間を空けてやり直す
   * （同じ鍵なので二重に動かない。済むまでは、席を立った人の「地下にいる」札も外さない）
   */
  private async spMoves(rec: SpRec, now: number): Promise<void> {
    const t = rec.t;
    const lock = `spmove:${t.id}`;
    if (t.moves.length === 0 || this.paying.has(lock) || this.waiting(lock, now)) return;
    this.paying.add(lock);
    try {
      for (const o of [...t.moves]) {
        const r = await this.hooks.spMove?.(o);
        if (!r?.ok) throw new Error('move refused');
        spMoveDone(t, o.key);
      }
      this.retry.delete(lock);
      this.dirty = true;
      await this.save();
    } catch (e) {
      log('warn', 'ug_selection_move_failed', { error: String(e) });
      this.failed(lock, now);
    } finally {
      this.paying.delete(lock);
    }
  }

  /**
   * SELECTION POKER の締め: 鍵を付けて保存してから、全員の賭け金を市場の会社から 1 回で引く。つながらなければ間を空けてやり直す
   * （同じ鍵なので、前に引けていても二重に引かない。引けた額を受け取って続ける）
   */
  private async spClose(rec: SpRec, now: number): Promise<void> {
    const t = rec.t;
    const lock = `spclose:${t.id}`;
    if (t.phase !== 'closing' || t.charged || this.paying.has(lock) || this.waiting(lock, now)) return;
    this.paying.add(lock);
    try {
      if (!t.chargeKey) {
        t.chargeKey = `sp:${t.id}:${t.round}:${this.uid()}`;
        this.dirty = true;
        await this.save();
      }
      const rows = await this.hooks.spCharge?.(t.chargeKey, spCharges(t).map((c) => ({ ownerId: c.pid, amount: c.amount, ...(c.stores ? { stores: c.stores } : {}) })));
      if (!rows) throw new Error('no charge hook');
      this.retry.delete(lock);
      spCharged(t, rows, Date.now(), cryptoRand);
      for (const r of rows) this.hooks.onMoney(r.pid, r.money);
      this.changed(rec);
      await this.save();
    } catch (e) {
      log('warn', 'ug_selection_charge_failed', { error: String(e) });
      this.failed(lock, now);
    } finally {
      this.paying.delete(lock);
    }
  }

  /** SELECTION POKER の対戦履歴を D1 に書く（書けなければ間を空けてやり直す。書けたことの保存は次の区切りで: 二度書いても 1 件） */
  private async spHistory(rec: SpRec, now: number): Promise<void> {
    const lock = `sphist:${rec.t.id}`;
    if (rec.hist.length === 0 || this.paying.has(lock) || this.waiting(lock, now)) return;
    this.paying.add(lock);
    try {
      const g = rec.hist[0]!;
      if (await this.hooks.spRecord?.(g)) {
        rec.hist = rec.hist.filter((x) => x.id !== g.id);
        this.retry.delete(lock);
      } else this.failed(lock, now);
    } catch (e) {
      log('warn', 'ug_selection_record_failed', { error: String(e) });
      this.failed(lock, now);
    } finally {
      this.paying.delete(lock);
    }
  }

  private async crOp(rec: CrRec, pid: string, name: string, companyId: string, tableName: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const r = crSit(t, pid, name);
        if ('error' in r) return { ok: false, reason: r.error };
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat: r.seat };
      }
      case 'leave': {
        crStand(t, pid, this.uid());
        this.changed(rec);
        await this.save();
        await this.payOut(rec);
        this.unseatCheck();
        return { ok: true };
      }
      case 'craps': {
        // 同じ人の賭け・取り消し・投げは 1 つずつ（払っている間に取り消して、払った分が宙に浮かないように）
        const lock = `crbet:${t.id}:${pid}`;
        if (this.paying.has(lock)) return { ok: false, reason: '前の操作を処理しています' };
        this.paying.add(lock);
        try {
          const a = op.action;
          if (a.k === 'clear' || a.k === 'down') {
            if (crSeatOf(t, pid) < 0) return { ok: false, reason: '席に座っていません' };
            if (t.phase !== 'betting') return { ok: false, reason: '投げたあとは取り消せません' };
            if (a.k === 'down') {
              const bad = crDownProblem(t, pid, a.spots);
              if (bad) return { ok: false, reason: bad };
              crDown(t, pid, a.spots, this.uid());
            } else if (!crClearBets(t, pid, this.uid())) return { ok: false, reason: '取り消す賭けがありません' };
            this.changed(rec);
            await this.save();
            await this.payOut(rec);
            return { ok: true };
          }
          if (a.k === 'throw') {
            // 投げる人の確かめ（台に賭けがあるかは、置いたチップを払ったあとで）
            const i = crSeatOf(t, pid);
            if (i < 0) return { ok: false, reason: '席に座っていません' };
            if (t.phase !== 'betting') return { ok: false, reason: '今は投げられません' };
            if (t.shooter !== i) return { ok: false, reason: 'あなたの番ではありません（シューターが投げます）' };
          }
          const bets = a.bets;
          let money: number | undefined;
          if (bets && Object.keys(bets).length > 0) {
            const bad = crBetProblem(t, pid, bets);
            if (bad) return { ok: false, reason: bad };
            const total = crBetsTotal(bets);
            const key = crKey(t, pid, `bet:${this.uid()}`);
            const r = await this.debit(rec, pid, total, key, `クラップス: 賭け金（${tableName}）`);
            if (!r.ok) return r;
            // 払っている間に投げた（自動で投げた・席を立った）: 返す（返す列に積む。入れられるまでやり直す）
            if (crBetProblem(t, pid, bets)) {
              t.payouts.push({ key: `${key}:late`, pid, amount: total, memo: 'クラップス: 投げるのに間に合わなかった賭け金を返す' });
              this.changed(rec);
              await this.save();
              await this.payOut(rec);
              return { ok: false, reason: '投げるのに間に合いませんでした（賭け金は返しました）' };
            }
            crPlaceBets(t, pid, bets, now());
            this.changed(rec);
            money = r.money;
          } else if (a.k === 'bet') return { ok: false, reason: '賭けがありません' };
          if (a.k === 'throw') {
            const bad = crThrowProblem(t, pid);
            if (bad) return { ok: false, reason: bad, money };
            crThrow(t, pid, a.fx, now(), cryptoRand);
            this.changed(rec);
          }
          return { ok: true, money };
        } finally {
          this.paying.delete(lock);
        }
      }
      default:
        return { ok: false, reason: 'クラップスにはありません' };
    }
  }

  private async bcOp(rec: BcRec, pid: string, name: string, companyId: string, tableName: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const r = bcSit(t, pid, name);
        if ('error' in r) return { ok: false, reason: r.error };
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat: r.seat };
      }
      case 'leave': {
        // 賭けの段階なら賭け金を返して立つ。配った・絞っている間は、その勝負の終わりで立つ
        bcStand(t, pid, this.uid());
        this.changed(rec);
        await this.save();
        await this.payOut(rec);
        this.unseatCheck();
        return { ok: true };
      }
      case 'baccarat': {
        const a = op.action;
        // 開け終わった合図（絞りは端末だけの演出。賭けた人が全員開けたら tick が次へ進める）。お金は動かない
        if (a.k === 'open') {
          if (bcOpen(t, pid, a.stage)) this.changed(rec);
          return { ok: true };
        }
        // 同じ人の賭け・取り消しは 1 つずつ（払っている間に取り消して、払った分が宙に浮かないように）
        const lock = `bcbet:${t.id}:${pid}`;
        if (this.paying.has(lock)) return { ok: false, reason: '前の賭けを処理しています' };
        this.paying.add(lock);
        try {
          if (a.k === 'clear') {
            if (bcSeatOf(t, pid) < 0) return { ok: false, reason: '席に座っていません' };
            if (t.phase !== 'betting') return { ok: false, reason: '締め切ったあとは取り消せません' };
            if (!bcClearBets(t, pid, this.uid())) return { ok: false, reason: '取り消す賭けがありません' };
            this.changed(rec);
            await this.save();
            await this.payOut(rec);
            return { ok: true };
          }
          const bad = bcBetProblem(t, pid, a.bets);
          if (bad) return { ok: false, reason: bad };
          const total = bcBetsTotal(a.bets);
          const key = bcKey(t, pid, `bet:${this.uid()}`);
          const r = await this.debit(rec, pid, total, key, `バカラ: 賭け金（${tableName}）`);
          if (!r.ok) return r;
          // 払っている間に締め切った（または席を立った・ほかの賭けで形が変わった）: 返す（返す列に積む。入れられるまでやり直す）
          if (bcBetProblem(t, pid, a.bets)) {
            t.payouts.push({ key: `${key}:late`, pid, amount: total, memo: 'バカラ: 締め切りに間に合わなかった賭け金を返す' });
            this.changed(rec);
            await this.save();
            await this.payOut(rec);
            return { ok: false, reason: '締め切りに間に合いませんでした（賭け金は返しました）' };
          }
          bcPlaceBets(t, pid, a.bets, now());
          this.changed(rec);
          return { ok: true, money: r.money };
        } finally {
          this.paying.delete(lock);
        }
      }
      default:
        return { ok: false, reason: 'バカラにはありません' };
    }
  }

  private async heOp(rec: Extract<TableRec, { kind: 'he' }>, pid: string, name: string, companyId: string, rid: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const amount = op.amount ?? 0;
        const bad = heSitProblem(t, pid, amount);
        if (bad) return { ok: false, reason: bad };
        const key = heKey(t, pid, `buyin:${this.uid()}`);
        const r = await this.debit(rec, pid, amount, key, 'ポーカー: 持ち込み（チップにする）');
        if (!r.ok) return r;
        // 払っている間に満席になった: 返す
        if (heSitProblem(t, pid, amount)) {
          await this.credit({ key: `late:${key}`, pid, amount, memo: 'ポーカー: 座れなかったので持ち込みを返す' });
          return { ok: false, reason: '満席になりました（持ち込みは返しました）' };
        }
        const seat = heSit(t, pid, name, amount);
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat, money: r.money };
      }
      case 'add': {
        const bad = heAddProblem(t, pid, op.amount);
        if (bad) return { ok: false, reason: bad };
        const key = heKey(t, pid, `add:${this.uid()}`);
        const r = await this.debit(rec, pid, op.amount, key, 'ポーカー: 足しチップ');
        if (!r.ok) return r;
        if (heAddProblem(t, pid, op.amount)) {
          await this.credit({ key: `late:${key}`, pid, amount: op.amount, memo: 'ポーカー: 足しチップを返す（手が始まった）' });
          return { ok: false, reason: '手が始まりました（足しチップは返しました。手の合間にどうぞ）' };
        }
        heAdd(t, pid, op.amount);
        this.changed(rec);
        return { ok: true, money: r.money };
      }
      case 'leave':
        heLeave(t, pid);
        this.changed(rec);
        await this.payOut(rec);
        this.unseatCheck();
        return { ok: true };
      case 'bet':
      case 'mj':
      case 'slot':
      case 'roll':
      case 'roulette':
      case 'baccarat':
      case 'sicbo':
      case 'craps':
      case 'pitfall':
      case 'selection':
      case 'nim':
        return { ok: false, reason: 'ポーカーにはありません' };
      case 'act': {
        if (!HE_ACTIONS.includes(op.action)) return { ok: false, reason: 'できない操作です' };
        const err = heAct(t, pid, op.action as HeAction, now(), op.amount ?? 0);
        if (err) return { ok: false, reason: err };
        this.changed(rec);
        return { ok: true };
      }
    }
  }

  private async mjOp(rec: MjRec, pid: string, name: string, companyId: string, rid: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const t = rec.t;
    switch (op.k) {
      case 'sit': {
        const bad = mjSitProblem(t, pid);
        if (bad) return { ok: false, reason: bad };
        const key = mjKey(t, pid, `deposit:${this.uid()}`);
        const dep = mjDeposit(t);
        const r = await this.debit(rec, pid, dep, key, `麻雀: 預かり金（${t.length === 'tonpu' ? '東風戦' : '半荘戦'}・1,000点 = ¥${mjRate(t).toLocaleString('ja-JP')}）`);
        if (!r.ok) return r;
        // 払っている間に満席・対局が始まった: 返す
        if (mjSitProblem(t, pid)) {
          await this.credit({ key: `late:${key}`, pid, amount: dep, memo: '麻雀: 座れなかったので預かり金を返す' });
          return { ok: false, reason: '満席になりました（預かり金は返しました）' };
        }
        const seat = mjSit(t, pid, name);
        rec.deposits[pid] = { key, amount: dep };
        this.companies.set(pid, companyId);
        this.changed(rec);
        return { ok: true, seat, money: r.money };
      }
      case 'leave': {
        // 対局の前: 立って預かり金を返す。対局中: 最後まで自動で打つ（精算は終局のとき）
        if (mjLeave(t, pid)) {
          this.refundDeposits(rec, [pid], '麻雀: 席を立ったので預かり金を返す');
          await this.payOut(rec);
        }
        this.changed(rec);
        this.unseatCheck();
        return { ok: true };
      }
      case 'mj': {
        const err = mjAct(t, pid, op.action, now(), cryptoRand);
        if (err) return { ok: false, reason: err };
        this.changed(rec);
        return { ok: true };
      }
      default:
        return { ok: false, reason: '麻雀にはありません' };
    }
  }

  /**
   * スロットの操作。座る（op.amount 円でコインを買う。¥100 で 1 枚・BET の 10 回分から）・足す（追加で買う）・立つ（精算）・
   * レバー・リールを止める。1 ゲームごとに市場の DO は呼ばない（無料枠を使わない）
   */
  private async slotOp(rec: SlotRec, pid: string, name: string, companyId: string, rid: string, op: UgTableOp, now: () => number): Promise<TableOpResult> {
    const m = rec.t;
    const model = SLOT_MODELS[m.model];
    switch (op.k) {
      case 'sit':
      case 'add': {
        const sit = op.k === 'sit';
        if (sit && m.seat) return { ok: false, reason: m.seat.pid === pid ? 'もう座っています' : 'ほかの人が座っています' };
        if (!sit && m.seat?.pid !== pid) return { ok: false, reason: '座っていません' };
        const yen = op.amount ?? 0;
        // 1 コインの値段（地下 2 階の高額台は ¥10,000）。座っている間は変わらない
        const coin = slotCoin(m);
        const min = (sit ? model.bet * SLOT.minBuyBets : model.bet) * coin;
        if (!Number.isInteger(yen) || yen < min || yen % coin !== 0) return { ok: false, reason: `コインは ¥${min.toLocaleString('ja-JP')} から ¥${coin.toLocaleString('ja-JP')} 単位で買えます` };
        const key = `slot:${m.id}:${pid}:buy:${this.uid()}`;
        const r = await this.debit(rec, pid, yen, key, `スロット: コインを買う（${model.name}・${(yen / coin).toLocaleString('ja-JP')}枚）`);
        if (!r.ok) return r;
        // 払っている間にほかの人が座った（立たされた）: 返す
        if (sit ? !!m.seat : m.seat?.pid !== pid) {
          await this.credit({ key: `late:${key}`, pid, amount: yen, memo: 'スロット: コインを渡せなかったので代金を返す' });
          return { ok: false, reason: sit ? 'ほかの人が座りました（代金は返しました）' : '席を立っていました（代金は返しました）' };
        }
        if (sit) {
          slotSit(m, pid, name, yen / coin, now());
          this.companies.set(pid, companyId);
        } else slotAddCoins(m, yen / coin, now());
        this.changed(rec);
        await this.save();
        return { ok: true, seat: 0, money: r.money };
      }
      case 'leave': {
        if (m.seat?.pid !== pid) return { ok: false, reason: '座っていません' };
        this.slotCashOut(rec, now(), '精算');
        this.changed(rec);
        await this.payOut(rec);
        this.unseatCheck();
        await this.save();
        return { ok: true };
      }
      case 'slot': {
        if (m.seat?.pid !== pid) return { ok: false, reason: '座っていません' };
        const a = op.action;
        const t = now();
        if (a.k === 'spin') {
          if (slotRotate(m, t, cryptoRand)) this.changed(rec);
          const r = slotSpin(m, this.jpOf(m.id), t, cryptoRand, a.mult ?? 1);
          if (!r.ok) return { ok: false, reason: r.reason === 'wait' ? '少し待ってください' : r.reason };
        } else {
          const r = slotStop(m, a.reel, a.press, t);
          if (!r.ok) return { ok: false, reason: r.reason };
          if (r.end) this.slotEnded(rec, r.end, t);
        }
        this.changed(rec);
        await this.save();
        return { ok: true };
      }
      default:
        return { ok: false, reason: 'スロットにはありません' };
    }
  }

  /** スロットの精算: 席を立たせ、残りのコインを円にして会社に入れる（入れるのは payOut）。当たり・ボーナスの続きは台に残る */
  private slotCashOut(rec: SlotRec, now: number, why: string): void {
    const seat = rec.t.seat;
    const pid = seat?.pid;
    if (!seat || !pid) return;
    const coin = slotCoin(rec.t);
    const coins = slotLeave(rec.t, now);
    // 収支: 座ってから買ったコインと、立つときのコインの差（前の保存で買った数がわからない座りは数えない）
    if (seat.bought !== undefined && ((seat.spins ?? 0) > 0 || coins !== seat.bought)) {
      this.record('slot', rec.t.id, [{ pid, name: seat.name, net: (coins - seat.bought) * coin, n: Math.max(1, seat.spins ?? 0) }], now);
      this.settled('slot', rec.t.id, `s${rec.seq + 1}`, now, slotHouse(seat.bought, coins, coin));
    }
    rec.seq += 1;
    if (coins > 0) rec.payouts.push({ key: `slot:${rec.t.id}:${pid}:cash:${rec.seq}`, pid, amount: coins * coin, memo: `スロット: ${why}（${coins.toLocaleString('ja-JP')}枚を円に戻す）` });
    this.dirty = true;
  }

  /** スロットの 1 ゲームの終わり: ジャックポットなら地下の全員と地上の市場に知らせる */
  private slotEnded(rec: SlotRec, end: SlotGameEnd, now: number): void {
    if (end.jp <= 0) return;
    const name = this.jpOf(rec.t.id).last?.name ?? '';
    const yen = end.jp * slotCoin(rec.t);
    this.hooks.onJackpot?.(name, end.jp, rec.t.id, now, yen);
    // 最近の大当たりにも残す（知らせるのは上の jackpot。統合カジノ G3）
    void this.bigWin({ id: `jp:${rec.t.id}:${now}`, k: 'jp', pid: rec.t.seat?.pid ?? '', name, game: 'slot', tb: rec.t.id, yen, lv: ugLevelOf(ugTable(rec.t.id)?.pos ?? { x: 0, z: 0 }), at: now }, false);
  }

  /** スロットの見回り（0.25 秒ごと）: 設定の入れ替え・放置の自動停止（30 秒）・切断 5 分・放置 10 分で精算 */
  private slotTick(rec: SlotRec, now: number): void {
    const m = rec.t;
    if (slotRotate(m, now, cryptoRand)) this.changed(rec);
    const end = slotTick(m, now);
    if (end !== false) {
      if (end) this.slotEnded(rec, end, now);
      this.changed(rec);
    }
    const s = m.seat;
    if (!s) return;
    if (s.awaySince !== null && now - s.awaySince >= SLOT.awayMs) {
      this.slotCashOut(rec, now, '切れて 5 分たったので精算');
      this.changed(rec);
    } else if (s.awaySince === null && !m.spin && now - s.lastAct >= SLOT.idleMs) {
      this.slotCashOut(rec, now, '10 分なにもしなかったので精算');
      this.changed(rec);
    }
  }

  /** 預かり金を返す（返すお金の列に積む。入れるのは payOut） */
  private refundDeposits(rec: MjRec, pids: string[], memo: string): void {
    for (const pid of pids) {
      const d = rec.deposits[pid];
      if (!d) continue;
      delete rec.deposits[pid];
      rec.payouts.push({ key: `${d.key}:back`, pid, amount: d.amount, memo });
    }
    this.dirty = true;
  }

  /** 麻雀: 対局の前に座ったまま切れて戻らない人を立たせる */
  private mjWaitAway(rec: MjRec, now: number): void {
    const t = rec.t;
    if (t.phase !== 'waiting') return;
    for (const s of t.seats) {
      if (!s || s.awaySince === null || now - s.awaySince < MJ_WAIT_AWAY_MS) continue;
      mjLeave(t, s.pid);
      this.refundDeposits(rec, [s.pid], '麻雀: 対局の前に戻らなかったので預かり金を返す');
      this.changed(rec);
    }
  }

  /**
   * 麻雀の精算（終局のあと）。集める: 負けた人の預かり金から負け分を取り、残りを返す。超えた分は会社のお金から払える分だけ。
   * 払う: 集まった額が足りなければ、勝った人の取り分を勝ち額の割合で減らす（端数はトップへ）。預かり金と取り分を入れる。
   * 1 人ずつ保存しながら進める（鍵つきなので、止まってやり直しても二重にならない）
   */
  private async mjSettle(rec: MjRec, now = Date.now()): Promise<void> {
    const t = rec.t;
    if (t.phase !== 'ended' || !t.final) return;
    const lock = `settle:${t.id}`;
    if (this.paying.has(lock) || this.waiting(lock, now)) return;
    this.paying.add(lock);
    // つながらずに途中で止めたら、少し待ってから続きを試す
    let stopped = true;
    try {
      if (!rec.settle) {
        rec.settle = {
          stage: 'collect',
          rows: t.final.map((f) => {
            const d = rec.deposits[f.pid] ?? { key: mjKey(t, f.pid, 'deposit:none'), amount: 0 };
            return { pid: f.pid, name: f.name, yen: f.yen, deposit: d.amount, depositKey: d.key };
          }),
        };
        this.dirty = true;
        await this.save();
      }
      const st = rec.settle;
      // 市場の DO に頼む。つながらなければ次の tick でやり直す（null）。断られた（会社がない など）ときは、やり直さずに進める
      const move = async (pid: string, delta: number, key: string, memo: string, partial = false): Promise<number | null> => {
        try {
          const r = await this.hooks.money(pid, delta, key, memo, undefined, partial);
          if (!r.ok) {
            log('warn', 'ug_mj_settle_refused', { key, reason: r.reason ?? '' });
            return 0;
          }
          if (typeof r.money === 'number') this.hooks.onMoney(pid, r.money);
          return partial ? (r.paid ?? 0) : Math.abs(delta);
        } catch (e) {
          log('warn', 'ug_mj_settle_failed', { key, error: String(e) });
          return null;
        }
      };
      if (st.stage === 'collect') {
        for (const row of st.rows) {
          if (row.done || row.yen >= 0) continue;
          const loss = -row.yen;
          const fromDeposit = Math.min(loss, row.deposit);
          const back = row.deposit - fromDeposit;
          if (back > 0 && (await move(row.pid, back, `${row.depositKey}:back`, '麻雀: 預かり金の残りを返す')) === null) return;
          let extra = 0;
          if (loss > fromDeposit) {
            const paid = await move(row.pid, -(loss - fromDeposit), `${row.depositKey}:extra`, '麻雀: 預かり金を超えた負け（払える分だけ）', true);
            if (paid === null) return;
            extra = paid;
          }
          row.collected = fromDeposit + extra;
          row.done = true;
          this.dirty = true;
          await this.save();
        }
        const collected = st.rows.reduce((a, r) => a + (r.collected ?? 0), 0);
        const winners = st.rows.filter((r) => r.yen >= 0);
        const owed = winners.reduce((a, r) => a + r.yen, 0);
        for (const w of winners) w.share = owed <= collected ? w.yen : Math.floor((w.yen * collected) / owed);
        const rest = Math.min(collected, owed) - winners.reduce((a, r) => a + r.share!, 0);
        if (rest > 0 && winners[0]) winners[0].share! += rest;
        st.stage = 'pay';
        this.dirty = true;
        await this.save();
      }
      for (const row of st.rows) {
        if (row.done) continue;
        const amount = row.deposit + (row.share ?? 0);
        if (amount > 0 && (await move(row.pid, amount, `${row.depositKey}:win`, '麻雀: 預かり金と勝ち分')) === null) return;
        row.done = true;
        this.dirty = true;
        await this.save();
      }
      // 精算の記録（実際に動いたお金）を残して、席を空ける
      t.log = [
        ...st.rows.map((r) => {
          const net = r.yen >= 0 ? (r.share ?? 0) : -(r.collected ?? 0);
          const short = r.yen >= 0 ? (r.share ?? 0) < r.yen : (r.collected ?? 0) < -r.yen;
          return `精算 ${r.name}: ${net > 0 ? '+' : net < 0 ? '−' : '±'}${yenStr(net)}${short ? (r.yen >= 0 ? '（負けた人のお金が足りず減額）' : '（払えた分だけ）') : ''}`;
        }),
      ];
      // 収支: 実際に動いたお金（勝った人は受け取った分、負けた人は取られた分）
      this.record(
        'mahjong',
        t.id,
        st.rows.map((r) => ({ pid: r.pid, name: r.name, net: r.yen >= 0 ? (r.share ?? 0) : -(r.collected ?? 0), ev: r.depositKey })),
      );
      rec.deposits = {};
      rec.settle = null;
      mjReset(t);
      this.changed(rec);
      this.unseatCheck();
      await this.save();
      stopped = false;
    } finally {
      this.paying.delete(lock);
      if (stopped) this.failed(lock, now);
      else this.retry.delete(lock);
    }
  }

  /** 0.25 秒ごと: 締め切り・ディーラー・精算・チップの戻し */
  async tick(now: number): Promise<void> {
    for (const rec of this.recs.values()) {
      if (rec.kind === 'slot') {
        this.slotTick(rec, now);
        await this.save();
        await this.payOut(rec, now);
        continue;
      }
      const changed = rec.kind === 'bj' ? bjTick(rec.t, now, cryptoRand) : rec.kind === 'ch' ? chTick(rec.t, now, cryptoRand) : rec.kind === 'rl' ? rlTick(rec.t, now, cryptoRand) : rec.kind === 'bc' ? bcTick(rec.t, now, cryptoRand) : rec.kind === 'sb' ? sbTick(rec.t, now, cryptoRand) : rec.kind === 'cr' ? crTick(rec.t, now, cryptoRand) : rec.kind === 'pf' ? pfTick(rec.t, now, cryptoRand, () => this.uid()) : rec.kind === 'sp' ? spTick(rec.t, now, cryptoRand) : rec.kind === 'nz' ? nzTick(rec.t, now, cryptoRand, () => this.uid()) : rec.kind === 'he' ? heTick(rec.t, now, cryptoRand) : mjTick(rec.t, now, cryptoRand);
      if (changed) this.changed(rec);
      if (rec.kind === 'mj') this.mjWaitAway(rec, now);
      // 払うものができたら、払う前に保存する（払ったあとで止まっても、二重に払わない・消えない）
      await this.save();
      if (rec.kind === 'mj') await this.mjSettle(rec, now);
      if (rec.kind === 'sp') await this.spClose(rec, now);
      await this.payOut(rec, now);
      if (rec.kind === 'sp') await this.spMoves(rec, now);
      if (rec.kind === 'sp') await this.spHistory(rec, now);
      if (rec.kind === 'nz') {
        await this.nzClose(rec, now);
        await this.nzPrep(rec, now);
        await this.nzHistory(rec, now);
      }
    }
    this.unseatCheck();
    await this.save();
    await this.bankFlush(now);
    await this.save();
    // 収支: 勝負をしている台がなくなったら、すぐ書く（休止する前に）
    await this.flushStats(now, !this.busy());
  }

  /** 勝負をしている台がある（DO を起こしておく） */
  busy(): boolean {
    return [...this.recs.values()].some((r) =>
      // SELECTION POKER・ニム零式: 参加を待っているだけ（だれも数えていない・切れた人もいない）なら、地下のサーバーを休ませる（操作が届けば起きる）
      r.kind === 'sp' || r.kind === 'nz' ? (r.t.phase !== 'idle' && r.t.phase !== 'lobby') || r.t.deadline > 0 || r.t.seats.some((s) => s && s.awaySince !== null) : r.kind === 'slot' ? !!r.t.seat || !!r.t.spin : (r.kind === 'bj' || r.kind === 'ch' || r.kind === 'rl' || r.kind === 'bc' || r.kind === 'sb' || r.kind === 'cr' || r.kind === 'pf' ? r.t.phase !== 'idle' : r.t.phase !== 'waiting') || r.t.seats.some((s) => s),
    );
  }

  private changed(rec: TableRec): void {
    this.dirty = true;
    this.observe(rec);
    this.hooks.onTable(rec.t.id);
  }

  // ───────────────────────── カジノの収支（統合カジノ G2） ─────────────────────────

  /** 勝負が確定していたら（まだ数えていなければ）収支に入れる。印は台と一緒に保存する */
  private observe(rec: TableRec): void {
    if (rec.kind === 'bj' && rec.t.phase === 'settle') {
      const m = `r${rec.t.round}`;
      if (rec.mark === m) return;
      rec.mark = m;
      this.record('blackjack', rec.t.id, bjRoundResults(rec.t), Date.now(), m);
      this.settled('blackjack', rec.t.id, m, Date.now(), bjHouse(rec.t));
    } else if (rec.kind === 'ch' && rec.t.phase === 'settle') {
      const m = `r${rec.t.round}`;
      if (rec.mark === m) return;
      rec.mark = m;
      this.record('chinchiro', rec.t.id, chRoundResults(rec.t), Date.now(), m);
      this.settled('chinchiro', rec.t.id, m, Date.now(), chHouse(rec.t));
    } else if (rec.kind === 'rl' && rec.t.phase === 'settle') {
      const m = `r${rec.t.round}`;
      if (rec.mark === m) return;
      rec.mark = m;
      this.record('roulette', rec.t.id, rlRoundResults(rec.t), Date.now(), m);
      this.settled('roulette', rec.t.id, m, Date.now(), stakeHouse(rec.t));
    } else if (rec.kind === 'bc' && rec.t.phase === 'settle') {
      const m = `r${rec.t.round}`;
      if (rec.mark === m) return;
      rec.mark = m;
      this.record('baccarat', rec.t.id, bcRoundResults(rec.t), Date.now(), m);
      this.settled('baccarat', rec.t.id, m, Date.now(), bcHouse(rec.t));
    } else if (rec.kind === 'sb' && rec.t.phase === 'settle') {
      const m = `r${rec.t.round}`;
      if (rec.mark === m) return;
      rec.mark = m;
      this.record('sicbo', rec.t.id, sbRoundResults(rec.t), Date.now(), m);
      this.settled('sicbo', rec.t.id, m, Date.now(), stakeHouse(rec.t));
    } else if (rec.kind === 'cr' && rec.t.phase === 'settle') {
      // クラップスは 1 投ごと（その投げで決まった分の収支。賭けが台に残るだけの人は 0）
      const m = `r${rec.t.round}`;
      if (rec.mark === m) return;
      rec.mark = m;
      this.record('craps', rec.t.id, crRoundResults(rec.t), Date.now(), m);
      this.settled('craps', rec.t.id, m, Date.now(), crHouse(rec.t));
    } else if (rec.kind === 'pf' && rec.t.result) {
      // ピットフォール: 結果が出たら 1 回（2 人とも途中で立ってすぐ空いた台も。結果は次の勝負が始まるまで残る）
      const m = `r${rec.t.round}`;
      if (rec.mark === m) return;
      rec.mark = m;
      this.record('pitfall', rec.t.id, pfRoundResults(rec.t), Date.now(), m);
    } else if (rec.kind === 'sp' && rec.t.result) {
      // SELECTION POKER: 結果が出たら 1 回（全員が途中で立ってすぐ空いた台も）。対戦履歴も積む（D1 に書けるまで台と一緒に残す）
      const m = `r${rec.t.round}`;
      if (rec.mark === m) return;
      rec.mark = m;
      this.record('selection', rec.t.id, spRoundResults(rec.t), Date.now(), m);
      const g = spGameRecord(rec.t, Date.now());
      if (g) rec.hist = [...rec.hist, g].slice(-20);
    } else if (rec.kind === 'nz' && rec.t.match) {
      // ニム零式: 1 ラウンドの決済ごとに 1 回。対局が終わったら（全員が立ってすぐ空いた台も）記録を 1 つ作る
      const last = rec.t.rounds.at(-1);
      const m = last ? `${rec.t.match}:${last.n}` : null;
      if (m && rec.mark !== m) {
        rec.mark = m;
        this.record('nimzero', rec.t.id, nzRoundResults(rec.t), Date.now(), m);
        // ラウンドの間は 30 秒より長いので、まとめても書く回数は減らない: すぐ書く（止まっても消えないように）
        this.statForce = true;
      }
      if (!nzPlaying(rec.t) && rec.done !== rec.t.match) {
        rec.done = rec.t.match;
        const g = nzGameRecord(rec.t, Date.now());
        if (g) rec.hist = [...rec.hist, g].slice(-20);
      }
    } else if (rec.kind === 'he' && rec.t.phase === 'showdown') {
      const m = `h${rec.t.hand}`;
      if (rec.mark === m) return;
      rec.mark = m;
      this.record('holdem', rec.t.id, heHandResults(rec.t), Date.now(), m);
    }
  }

  /**
   * 確定した結果を記録に入れる列に積む（書くのは flushStats）。大きな勝ちは大当たりとして知らせる（統合カジノ G3）。
   * mark は勝負の印（台と一緒に保存してある。大当たりのイベント ID に使う）。ev は人ごとの印（麻雀）
   */
  private record(game: UgGame, table: string, results: { pid: string; name: string; net: number; n?: number; ev?: string; nz?: NzStatResult }[], at = Date.now(), mark?: string): void {
    for (const r of results) this.statQueue.push({ pid: r.pid, name: r.name, game, table, net: r.net, n: r.n ?? 1, at, ...(r.nz ? { nz: r.nz } : {}) });
    if (results.length > 0) this.dirty = true;
    const def = ugTable(table);
    const lv = def ? ugLevelOf(def.pos) : 1;
    if (results.length > 0 && ugIsVipTable(def)) this.hooks.onVipResult?.(table, results.map((r) => ({ pid: r.pid, name: r.name, net: Math.floor(r.net) })));
    for (const r of results) {
      const k = bigWinFor(lv, r.net, game);
      if (!k) continue;
      void this.bigWin({ id: `${table}:${r.ev ?? mark ?? at}:${r.pid}`, k, pid: r.pid, name: r.name, game, tb: table, yen: Math.floor(r.net), lv, at }, true);
    }
  }

  // ───────────────────────── 大当たり（統合カジノ G3） ─────────────────────────

  /** 最近の大当たり（一度だけ読む） */
  private async loadWins(): Promise<BigWin[]> {
    if (this.wins) return this.wins;
    this.winsLoading ??= (async () => {
      const list = bigWinList(await this.storage.get('bw'));
      this.wins ??= list;
      return this.wins;
    })();
    try {
      return await this.winsLoading;
    } finally {
      this.winsLoading = null;
    }
  }

  /** 大当たりを残して（すぐ書く。めったにない）、announce なら地下の全員に知らせる。同じイベントは一度だけ */
  private async bigWin(w: BigWin, announce: boolean): Promise<void> {
    try {
      const list = await this.loadWins();
      if (!bigWinPush(list, w)) return;
      if (announce) this.hooks.onBigWin?.(w);
      await this.storage.put('bw', list);
    } catch (e) {
      log('warn', 'ug_bigwin_failed', { error: String(e) });
    }
  }

  /** ☰ メニュー・大型モニター: 最近の大当たり（新しい順） */
  async recentWins(n: number = BIGWIN.keep): Promise<BigWin[]> {
    return (await this.loadWins()).slice(0, n);
  }

  /** 記録を読む（一度だけ。同時に頼まれても 1 回） */
  private async loadStats(): Promise<Map<string, CasinoStatRow>> {
    if (this.stats) return this.stats;
    this.statsLoading ??= (async () => {
      const got = await this.storage.list<CasinoStatRow>({ prefix: 'cs:' });
      const map = new Map<string, CasinoStatRow>();
      for (const row of got.values()) if (row && typeof row.pid === 'string') map.set(row.pid, { ...csNewRow(row.pid, row.name ?? '', row.first ?? 0), ...row, hist: Array.isArray(row.hist) ? row.hist : [] });
      this.stats = map;
      return map;
    })();
    try {
      return await this.statsLoading;
    } finally {
      this.statsLoading = null;
    }
  }

  private rowOf(map: Map<string, CasinoStatRow>, pid: string, name: string, now: number): CasinoStatRow {
    let row = map.get(pid);
    if (!row) {
      row = csNewRow(pid, name, now);
      map.set(pid, row);
    }
    return row;
  }

  private touch(pid: string, now: number): void {
    if (this.statDirty.size === 0) this.statDirtyAt = now;
    this.statDirty.add(pid);
  }

  /**
   * 積んだ結果を記録に入れ、変わった人の記録を書く（遊んでいる間は CSTAT.flushMs ごとにまとめて。force ならすぐ）。
   * 書くのは変わった人のキーだけ（1 回の put にまとめる）
   */
  async flushStats(now: number, force = false): Promise<void> {
    if (this.statQueue.length === 0 && this.statDirty.size === 0) return;
    if (this.statFlushing) return;
    this.statFlushing = true;
    try {
      const map = await this.loadStats();
      const q = this.statQueue;
      this.statQueue = [];
      for (const r of q) {
        csRecord(this.rowOf(map, r.pid, r.name, r.at), r);
        this.touch(r.pid, now);
      }
      if (q.length > 0) this.natFresh = true;
      if (this.statDirty.size === 0) return;
      if (!force && !this.statForce && now - this.statDirtyAt < CSTAT.flushMs) return;
      const pids = [...this.statDirty];
      this.statDirty.clear();
      this.statForce = false;
      // 全国の集計（統合カジノ G10）: 遊んだ人がいれば、次の日本時間 0 時すぎに書く（時刻は記録と同じ put で残す）
      let natDue: number | null = null;
      if (this.natFresh) {
        this.natFresh = false;
        const nat = await this.loadNat(now);
        if (nat.due === null) {
          nat.due = csNatPushAt(now, this.natSeed);
          natDue = nat.due;
        }
      }
      for (let i = 0; i < pids.length; i += 100) {
        const entries: Record<string, CasinoStatRow | CsNatState> = {};
        for (const pid of pids.slice(i, i + 100)) {
          const row = map.get(pid);
          if (row) entries[`cs:${pid}`] = row;
        }
        if (i === 0 && natDue !== null && this.nat) entries.csn = this.nat;
        await this.storage.put(entries);
      }
      if (natDue !== null) this.hooks.onNatDue?.(natDue);
    } catch (e) {
      log('warn', 'ug_stats_flush_failed', { error: String(e) });
    } finally {
      this.statFlushing = false;
    }
  }

  // ───────────────────────── 全国のカジノ収支ランキング（統合カジノ G10） ─────────────────────────

  /** 書く時刻をずらす種（市場の ID。地下のサーバーが市場を知ったときに渡す） */
  setNatSeed(seed: string): void {
    if (seed) this.natSeed = seed;
  }

  /** 次に全国の集計を書く時刻（書く人がいなければ null。まだ読んでいなければ null） */
  natDue(): number | null {
    return this.nat?.due ?? null;
  }

  /**
   * 書いた様子を読む（一度だけ）。初めて（G10 より前から記録がある地下）なら、記録があれば次の 0 時すぎにまとめて書く。
   * 何も書いていない地下でも一度だけ `csn` を残す（起きるたびに記録を探さないように）
   */
  async loadNat(now: number): Promise<CsNatState> {
    if (this.nat) return this.nat;
    const got = await this.storage.get<CsNatState>('csn');
    if (got && typeof got.last === 'number') {
      this.nat = { last: got.last, due: typeof got.due === 'number' ? got.due : null };
      return this.nat;
    }
    // 記録を読んであればそれで（読み出しを増やさない）。まだなら 1 行だけ探す
    const has = this.stats ? this.stats.size > 0 : (await this.storage.list({ prefix: 'cs:', limit: 1 })).size > 0;
    this.nat = { last: 0, due: has ? csNatPushAt(now, this.natSeed) : null };
    await this.storage.put('csn', this.nat);
    return this.nat;
  }

  /**
   * 時刻が来ていれば全国の集計を書く（前に書いたあとに遊んだ人の今週・先週・生涯）。書けなければ少しあとにやり直す。
   * 書いた行の数（書かなかったら null）
   */
  async pushNational(now: number, db: D1Database | undefined, marketId: string | null): Promise<number | null> {
    const nat = await this.loadNat(now);
    if (nat.due === null || now < nat.due) return null;
    if (!db || !marketId) {
      nat.due = now + CSNAT.retryMs;
      await this.storage.put('csn', nat);
      return null;
    }
    this.setNatSeed(marketId);
    // 記録に入れていない結果を先に入れる（入れきれなかった分は、その時刻の手前までを書いたことにする）
    await this.flushStats(now, true);
    const cutoff = this.statQueue.length > 0 ? Math.min(now, ...this.statQueue.map((r) => r.at - 1)) : now;
    const map = await this.loadStats();
    const rows = [...map.values()].filter((r) => r.at > nat.last);
    let n: number | null = null;
    try {
      n = await writeCasinoAgg(db, marketId, rows, now);
      nat.last = cutoff;
      nat.due = null;
      log('info', 'ug_casino_national', { market: marketId, players: rows.length, rows: n });
    } catch (e) {
      nat.due = now + CSNAT.retryMs;
      log('warn', 'ug_casino_national_failed', { error: String(e) });
    }
    // 書いている間に遊んだ人は、次の 0 時すぎに
    if (nat.due === null && (this.statQueue.length > 0 || [...map.values()].some((r) => r.at > nat.last))) nat.due = csNatPushAt(now, this.natSeed);
    await this.storage.put('csn', nat);
    return n;
  }

  /** 地下 2 階（高級カジノ）に着いた（施設案内・VIP の案内を出す人）。初めてのときだけ書く */
  async noteVisit(pid: string, name: string, now: number): Promise<void> {
    const map = await this.loadStats();
    const row = this.rowOf(map, pid, name, now);
    if (row.b2) return;
    row.b2 = true;
    this.touch(pid, now);
    this.statForce = true;
    await this.flushStats(now, true);
  }

  /** VIP の入場料を払った（ゲームの収支とは別に持つ）。すぐ書く */
  async noteFee(pid: string, name: string, amount: number, now: number): Promise<void> {
    const map = await this.loadStats();
    csFee(this.rowOf(map, pid, name, now), amount, now);
    this.touch(pid, now);
    this.statForce = true;
    await this.flushStats(now, true);
  }

  /** ☰ メニュー: 収支のランキング（この市場の全員） */
  async rank(period: CsPeriod, pid: string, now: number): Promise<CsRanking> {
    await this.flushStats(now);
    const map = await this.loadStats();
    return csRanking(map.values(), period, now, pid);
  }

  /** ☰ メニュー: 自分の収支・履歴・VIP の様子（名前は今の会社名にそろえる。書くのは次の保存のとき） */
  async me(pid: string, name: string, now: number): Promise<CsMe> {
    await this.flushStats(now);
    const map = await this.loadStats();
    const row = map.get(pid);
    if (row && name && row.name !== name) {
      row.name = name;
      this.touch(pid, now);
      await this.flushStats(now, true);
    }
    return csMe(row, now);
  }

  /** 席を立った人（勝負の終わり・戻らない）の会社の札を外せるように知らせる */
  private unseatCheck(): void {
    for (const [pid, cid] of this.companies) {
      if (this.isSeated(pid)) continue;
      // SELECTION POKER の店舗の卓: 店の受け渡しが済むまで、関わる会社の札を外さない（次の日を始めると、その日が終わるまで動かせない）
      if ([...this.recs.values()].some((r) => r.kind === 'sp' && r.t.moves.some((o) => o.to === pid || o.from.some((f) => f.pid === pid)))) continue;
      this.companies.delete(pid);
      this.dirty = true;
      // 席を立った人の収支は、次の見回りですぐ書く
      if (this.statDirty.has(pid) || this.statQueue.some((r) => r.pid === pid)) this.statForce = true;
      this.hooks.onUnseat(pid, cid);
    }
  }

  /** 払いの鍵の終わりに付ける、この地下で二度と出ない印（時刻・通し番号・乱数） */
  private uid(): string {
    this.keySeq += 1;
    return `${Date.now().toString(36)}${this.keySeq.toString(36)}${cryptoRand(1296).toString(36)}`;
  }

  /** 払う（払う途中を保存してから市場の DO に頼む） */
  private async debit(rec: TableRec, pid: string, amount: number, key: string, memo: string): Promise<{ ok: boolean; reason?: string; money?: number }> {
    rec.pending.push({ key, pid, amount });
    this.dirty = true;
    await this.save();
    let r: { ok: boolean; reason?: string; money?: number; duplicate?: boolean };
    try {
      r = await this.hooks.money(pid, -amount, key, memo);
    } catch (e) {
      log('warn', 'ug_debit_failed', { error: String(e) });
      r = { ok: false, reason: '市場につながりませんでした。もう一度お試しください' };
      // 払えたかわからない: 払っていたら戻す
      await this.hooks.money(pid, amount, `undo:${key}`, 'カジノ: 取り消し', key).catch(() => undefined);
    }
    // 同じ鍵がもう使われていた（今は払っていない）: 払ったことにしない（鍵は毎回新しいので、ふつうは起きない）
    if (r.ok && r.duplicate) {
      log('error', 'ug_debit_duplicate', { key, pid, amount });
      r = { ok: false, reason: 'もう一度お試しください' };
    }
    rec.pending = rec.pending.filter((p) => p.key !== key);
    this.dirty = true;
    if (r.ok && typeof r.money === 'number') this.hooks.onMoney(pid, r.money);
    return r;
  }

  /**
   * 会社にお金を入れる（tsuke つきは取り立てる: 払えるだけ払い、足りない分は会社の未払金。チンチロ）。
   * 入れた・入れても無駄（会社がもうない など。記録を残して捨てる）は true。つながらないなどは false（あとで試す）。
   * owed はツケになった額を受け取る（チンチロの精算の画面に出す）
   */
  private async credit(m: ChMoney, owed?: (n: number) => void): Promise<boolean> {
    try {
      const r = m.tsuke ? await this.hooks.money(m.pid, m.amount, m.key, m.memo, undefined, true, true) : await this.hooks.money(m.pid, m.amount, m.key, m.memo);
      if (r.ok && typeof r.money === 'number') this.hooks.onMoney(m.pid, r.money);
      if (r.ok && m.tsuke && (r.owed ?? 0) > 0) owed?.(r.owed!);
      if (!r.ok && PERMANENT_REFUSALS.includes(r.reason ?? '')) {
        log('error', 'ug_credit_dropped', { key: m.key, pid: m.pid, amount: m.amount, reason: r.reason ?? '' });
        return true;
      }
      return r.ok;
    } catch (e) {
      log('warn', 'ug_credit_failed', { error: String(e) });
      return false;
    }
  }

  /** 配当・チップの戻しを会社に入れる（入れられたものから消す。入れられなければ次の tick でもう一度） */
  private async payOut(rec: TableRec, now = Date.now()): Promise<void> {
    const list = rec.kind === 'bj' || rec.kind === 'ch' || rec.kind === 'rl' || rec.kind === 'bc' || rec.kind === 'sb' || rec.kind === 'cr' || rec.kind === 'pf' || rec.kind === 'sp' || rec.kind === 'nz' ? rec.t.payouts : rec.kind === 'he' ? rec.t.cashouts : rec.payouts;
    // （スロット・麻雀は rec.payouts）
    if (list.length === 0 || this.paying.has(rec.t.id) || this.waiting(`pay:${rec.t.id}`, now)) return;
    this.paying.add(rec.t.id);
    try {
      const done: string[] = [];
      for (const p of [...list]) if (await this.credit(p, rec.kind === 'ch' ? (n) => chNoteTsuke(rec.t, p.key, n) : undefined)) done.push(p.key);
      if (done.length < list.length) this.failed(`pay:${rec.t.id}`, now);
      else this.retry.delete(`pay:${rec.t.id}`);
      if (done.length > 0) {
        if (rec.kind === 'bj') bjPayoutsDone(rec.t, done);
        else if (rec.kind === 'ch') chPayoutsDone(rec.t, done);
        else if (rec.kind === 'rl') rlPayoutsDone(rec.t, done);
        else if (rec.kind === 'bc') bcPayoutsDone(rec.t, done);
        else if (rec.kind === 'sb') sbPayoutsDone(rec.t, done);
        else if (rec.kind === 'cr') crPayoutsDone(rec.t, done);
        else if (rec.kind === 'pf') pfPayoutsDone(rec.t, done);
        else if (rec.kind === 'sp') spPayoutsDone(rec.t, done);
        else if (rec.kind === 'nz') nzPayoutsDone(rec.t, done);
        else if (rec.kind === 'he') heCashoutsDone(rec.t, done);
        else rec.payouts = rec.payouts.filter((p) => !done.includes(p.key));
        this.changed(rec);
        await this.save();
      }
    } finally {
      this.paying.delete(rec.t.id);
    }
  }
}
