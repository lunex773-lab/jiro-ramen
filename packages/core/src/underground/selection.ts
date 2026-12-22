// 地下 2 階の SELECTION POKER（2026-12-22。計画 docs/SELECTION_POKER_PLAN.md。オーナーの指示書と質問への回答）。
//
// ■ 決まり
//   ・2〜6 人の対人戦。52 枚（ジョーカーなし）・5 枚ずつ・交換は 1 回だけ（0〜5 枚）。フォールドもコールもない（全員が最後まで勝敗に残る）
//   ・いちばん多く賭けた人（チョイス権）が、強い手が勝つ STRONGER か、弱い手が勝つ WEAKER を決める。勝った人が全員の賭け金をもらう（総取り）
//   ・参加費 ¥10,000,000 を全員が最初に賭ける（フォールドがないので、賭けずに勝って総取りするのを防ぐ）
//   ・ベットは全員同時（オークション式）: 30 秒。最高額が変わると、残りが 10 秒より短ければ 10 秒に戻す（全体で 120 秒まで）。
//     BET は自分の額を積む（最高額まで）、RAISE は今の最高額を超える。「終了」のあとは積めない（追加入札だけが例外）
//   ・最高額が並んだら、その人たちだけで追加入札（15 秒・3 回まで）。だれも積まない・積めない・3 回で決まらないときは暗号の乱数で抽選
//   ・1 勝負に出せる上限は max(使える所持金, 純資産)。所持金が足りない分は会社の未払金（ツケ）になる（market-link.ts spCompanyLimit）
//   ・WEAKER は役の順位と、同じ役の中の数字の比べ方をどちらも逆にする（＝強さの数の小さい方が勝ち）。A は強い札のまま数える
//   ・山が足りなくなったら（6 人が 5 枚ずつ替えると 60 枚）、捨て札から配る。自分が捨てた札は自分に戻らない
//   ・同じ強さなら共同勝利（等分。端数は席の順に 1 円ずつ）
//   ・切れた人・途中で席を立った人は、ベット終了の扱いで最後まで勝敗に残る（席は結果で空ける）
// ■ お金
//   賭けている間は額だけを持ち、締め（closing）で市場の会社から全員分を 1 回で引く（地下のサーバー）。引けた額が賭け金になる（途中で資産が
//   減っていたら、引けた分だけ。参加費に足りなければ失格で、引けた分は場に残る＝手が悪いときに資産を逃がして降りることはできない）。勝った人への支払いは payouts（鍵つきで一度だけ）
// ■ 店舗の卓（2026-12-22。最初に座った人が選ぶ）
//   ・参加費 ¥10,000,000（お金）は同じ。積むのは店だけで、チョイス権は賭けた店の「数」で競う（bid ＝ 店の数。単位は 1 店）
//   ・参加するときに、賭けてもよい店を選んで持ち込む（1 店以上。賭けるのは評価額の低い順）。全員がおたがいの店と評価額を見て
//     承諾したら（consent）配る。断った人・時間切れの人は参加を取り消して、待つ段階に戻る
//   ・勝った人は、負けた人が賭けた店を全部もらう（従業員も設備も一緒に）。自分の賭けた店は自分のまま。
//     共同勝利なら店は動かさず、お金だけ山分け
//   ・店は締めで市場がもう一度確かめ、結果で 1 回で移す（地下のサーバー → 市場。selection-market.ts）
// ■ 秘密
//   手札・上限・所持金は本人の様子にだけ入れる（spView）。手札は公開（reveal）からみんなに見せる
// この決まりは純粋な関数（乱数は引数）。

import type { BjMoney, Rand } from './blackjack';
import { heBest } from './holdem';
import type { SpMoveOrder, SpStoreBlocked, SpStoreLot } from './selection-market';

export const SP = {
  seats: 6,
  minPlayers: 2,
  hand: 5,
  /** 参加費 */
  ante: 10_000_000,
  /** 積む単位 */
  unit: 1_000_000,
  /** 2 人が「参加」を押してから始まるまで（全員が押したらすぐ） */
  readyMs: 20_000,
  /** 店舗の卓: おたがいの店と評価額を見て承諾する時間 */
  consentMs: 60_000,
  /** 交換（配る演出の時間を含む） */
  exchangeMs: 35_000,
  betMs: 30_000,
  /** 最高額が変わったときに残す時間 */
  betExtendMs: 10_000,
  /** ベットの全体の上限 */
  betCapMs: 120_000,
  tieMs: 15_000,
  tieExtendMs: 8_000,
  tieCapMs: 60_000,
  tieRounds: 3,
  choiceMs: 15_000,
  /** 抽選でチョイス権が決まったときに足す時間（抽選の演出） */
  lotteryMs: 4_000,
  /** 席を立った人・切れた人がチョイス権を持つときの時間 */
  choiceAwayMs: 3_000,
  /** 公開: 前置き＋ 1 人ずつ */
  revealBaseMs: 3_600,
  revealEachMs: 1_500,
  resultMs: 12_000,
  /** 勝負の合間に切れたままの人が席を立つまで */
  awayMs: 60_000,
  /** 賭け金の上限（通信の決まりの上限） */
  maxBid: 1e13,
} as const;

/** 賭けるもの（最初に座った人が選ぶ。全員が席を立つまで変わらない） */
export type SpMode = 'money' | 'store';
export type SpChoice = 'strong' | 'weak';
/**
 * idle: だれもいない / lobby: 次の勝負の参加を待つ / consent: 店舗の卓で、おたがいの店の数と評価額の合計を見て承諾する / exchange: 配って交換 / bet: 同時のベット / tie: 並んだ人の追加入札 /
 * closing: 市場からお金を引く / choice: チョイス / reveal: 手札の公開 / result: 結果
 */
export type SpPhase = 'idle' | 'lobby' | 'consent' | 'exchange' | 'bet' | 'tie' | 'closing' | 'choice' | 'reveal' | 'result';
export type SpAct = 'bet' | 'raise' | 'end';

// ───────────────────────── 役 ─────────────────────────

/** 役の 10 段階（強い順ではなく弱い順。0 = 役なし 〜 9 = ロイヤルフラッシュ） */
export const SP_HAND_NAMES = ['役なし', 'ワンペア', 'ツーペア', 'スリーカード', 'ストレート', 'フラッシュ', 'フルハウス', 'フォーカード', 'ストレートフラッシュ', 'ロイヤルフラッシュ'] as const;

const CAT = 15 ** 5;

/** 5 枚の強さ（大きいほど強い。同じ強さなら同じ数）と役（0〜9） */
export function spScore(cards: readonly number[]): { score: number; cat: number; name: string } {
  const { score } = heBest(cards);
  let cat = Math.floor(score / CAT);
  // A が頭のストレートフラッシュ（10-J-Q-K-A）はロイヤルフラッシュ（強さの数は、もとから一番大きい）
  if (cat === 8 && Math.floor((score % CAT) / 15 ** 4) === 12) cat = 9;
  return { score, cat, name: SP_HAND_NAMES[cat]! };
}

/** 手札の中での勝ち（同じ強さは全員。返すのは番号） */
export function spWinnersOf(hands: readonly (readonly number[])[], choice: SpChoice): number[] {
  const s = hands.map((h) => spScore(h).score);
  const best = choice === 'strong' ? Math.max(...s) : Math.min(...s);
  return s.flatMap((v, i) => (v === best ? [i] : []));
}

function newDeck(rand: Rand): number[] {
  const d = Array.from({ length: 52 }, (_, i) => i);
  for (let i = d.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    const x = d[i]!;
    d[i] = d[j]!;
    d[j] = x;
  }
  return d;
}

// ───────────────────────── 台 ─────────────────────────

/** 店舗の卓で持ち込んだ店の数と、評価額の合計 */
export interface SpBrought {
  n: number;
  value: number;
}

export interface SpSeat {
  pid: string;
  name: string;
  awaySince: number | null;
  /** 次の勝負に参加する */
  ready: boolean;
  /** 勝負の途中で席を立った（結果で席を空ける） */
  leaving: boolean;
  /** この勝負に出ている */
  inRound: boolean;
  /** この勝負の累計の賭け金（参加費を含む。締めのあとは実際に引けた額）。店舗の卓では賭けた店の数 */
  bid: number;
  /** 店舗の卓: 払った参加費（締めのあと） */
  paid: number;
  /** 店舗の卓: 持ち込んだ店（評価額の低い順。賭けているのは前から bid 店） */
  stake: SpStoreLot[];
  /** 店舗の卓: 持ち込んだ店の数と評価額の合計（ほかの人に見せるのはこれだけ。締めで stake が賭けた店だけになっても変えない） */
  brought: SpBrought;
  /** 店舗の卓: 承諾した */
  consent: boolean;
  /** 店舗の卓: 賭けられる店と賭けられない店（市場で調べたもの。本人にだけ見せる。調べていなければ null） */
  lots: SpStoreLot[] | null;
  blocked: SpStoreBlocked[];
  /** もう積めない */
  done: boolean;
  /** 締めで参加費に足りなかった（勝てない） */
  out: boolean;
  act: SpAct | null;
  hand: number[];
  discards: number[];
  /** 取り替えた枚数（決めていなければ null） */
  drew: number | null;
  /** 取り替えて来た札の位置（本人の画面の演出） */
  fresh: number[];
  /** 交換で捨てる位置（決めたもの。配るまでの間だけ） */
  swap: number[] | null;
  /** 1 勝負に出せる上限と、使える所持金（参加のときに市場から。本人にだけ見せる） */
  limit: number;
  cash: number;
  /** 締めでツケになった額（本人にだけ見せる） */
  owed: number;
  /** この勝負で受け取った額 */
  won: number;
}

export interface SpTie {
  /** 何回目か（1〜3） */
  n: number;
  /** 追加入札をしている席 */
  seats: number[];
  /** 始まったときの額（だれかが積んだかを見る） */
  from: number;
}

export interface SpResult {
  winners: number[];
  pot: number;
  /** 席ごとの受け取り（端数を含む） */
  shares: Record<number, number>;
  choice: SpChoice;
  chooser: number;
  /** stores: 店舗の卓で賭けた店（本人にだけ送る） */
  rows: { seat: number; pid: string; name: string; bid: number; won: number; net: number; hand: number[]; handName: string; out: boolean; stores?: { name: string; value: number }[] }[];
  /** 店舗の卓: 勝った人に移る店（共同勝利なら空。中身は勝った本人にだけ送る）と、その評価額の合計 */
  stores?: (SpStoreLot & { from: number })[];
  storesValue?: number;
}

export interface SpTable {
  id: string;
  mode: SpMode | null;
  ante: number;
  phase: SpPhase;
  round: number;
  seats: (SpSeat | null)[];
  deck: number[];
  /** 段階の始まりと締め切り（lobby で数えていなければ 0） */
  startAt: number;
  deadline: number;
  /** ベット・追加入札の、これより延ばさない時刻 */
  capAt: number;
  tie: SpTie | null;
  /** チョイス権の席（決まっていなければ −1）と、抽選で決めたときの候補 */
  chooser: number;
  lottery: number[] | null;
  choice: SpChoice | null;
  /** 締めの引き落としの鍵（勝負ごとに 1 つ。地下のサーバーが付ける） */
  chargeKey: string | null;
  /** 引き終わった */
  charged: boolean;
  /** 公開の順（席） */
  order: number[];
  result: SpResult | null;
  payouts: BjMoney[];
  /** 店舗の卓: 市場に頼む店の移動（済んだら消す） */
  moves: SpMoveOrder[];
  log: string[];
}

export function spNewTable(id: string, ante: number = SP.ante): SpTable {
  return {
    id,
    mode: null,
    ante,
    phase: 'idle',
    round: 0,
    seats: Array.from({ length: SP.seats }, () => null),
    deck: [],
    startAt: 0,
    deadline: 0,
    capAt: 0,
    tie: null,
    chooser: -1,
    lottery: null,
    choice: null,
    chargeKey: null,
    charged: false,
    order: [],
    result: null,
    payouts: [],
    moves: [],
    log: [],
  };
}

const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

/** 賭けの量の書き方（お金の卓は円、店舗の卓は店の数） */
const amt = (t: SpTable, n: number) => (t.mode === 'store' ? `${n}店` : yen(n));

function push(t: SpTable, line: string): void {
  t.log = [...t.log, line].slice(-6);
}

export function spSeatOf(t: SpTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

/** 勝負の途中（参加した人が席を立てない段階） */
export function spPlaying(t: SpTable): boolean {
  return t.phase !== 'idle' && t.phase !== 'lobby' && t.phase !== 'consent' && t.phase !== 'result';
}

function players(t: SpTable): number[] {
  return t.seats.flatMap((s, i) => (s?.inRound ? [i] : []));
}

/** 今の最高額と、その額の席 */
export function spTop(t: SpTable): { top: number; seats: number[] } {
  const ps = players(t).filter((i) => !t.seats[i]!.out);
  const top = ps.reduce((a, i) => Math.max(a, t.seats[i]!.bid), 0);
  return { top, seats: ps.filter((i) => t.seats[i]!.bid === top) };
}

/** 場のお金（店舗の卓は参加費だけ。締めの前は、これから払う額） */
export function spPot(t: SpTable): number {
  if (t.mode === 'store') return players(t).reduce((a, i) => a + (t.charged ? t.seats[i]!.paid : t.ante), 0);
  return players(t).reduce((a, i) => a + t.seats[i]!.bid, 0);
}

/** 店舗の卓: その席が今賭けている店（評価額の低い順に bid 店） */
export function spStaked(s: SpSeat): SpStoreLot[] {
  return s.stake.slice(0, s.bid);
}

// ───────────────────────── 席 ─────────────────────────

export function spSit(t: SpTable, pid: string, name: string, mode: SpMode, now: number): { seat: number } | { error: string } {
  if (spSeatOf(t, pid) >= 0) return { error: 'もう座っています' };
  if (t.phase !== 'idle' && t.mode !== mode) return { error: `この台は「${t.mode === 'store' ? '店舗' : 'お金'}」を賭ける卓です（変わりました）` };
  const i = t.seats.findIndex((s) => !s);
  if (i < 0) return { error: '満席です' };
  t.seats[i] = {
    pid,
    name,
    awaySince: null,
    ready: false,
    leaving: false,
    inRound: false,
    bid: 0,
    paid: 0,
    stake: [],
    brought: { n: 0, value: 0 },
    consent: false,
    lots: null,
    blocked: [],
    done: false,
    out: false,
    act: null,
    hand: [],
    discards: [],
    drew: null,
    fresh: [],
    swap: null,
    limit: 0,
    cash: 0,
    owed: 0,
    won: 0,
  };
  if (t.phase === 'idle') {
    t.mode = mode;
    t.phase = 'lobby';
    t.startAt = now;
    t.deadline = 0;
    t.log = [`${name} が「${mode === 'store' ? '店舗' : 'お金'}」を賭ける卓を開きました`];
  } else {
    push(t, `${name} が席に着きました`);
    lobbyClock(t, now);
  }
  return { seat: i };
}

/** 席を立つ（地下から出るときも）。勝負の途中なら、ベット終了の扱いで最後まで残り、結果で席を空ける */
export function spStand(t: SpTable, pid: string, now: number, rand: Rand): void {
  const i = spSeatOf(t, pid);
  if (i < 0) return;
  const s = t.seats[i]!;
  if (spPlaying(t) && s.inRound) {
    if (s.leaving) return;
    s.leaving = true;
    push(t, `${s.name} が席を立ちました（勝敗には最後まで残ります）`);
    if (t.phase === 'exchange' && s.swap === null) s.swap = [];
    if (!s.done) {
      s.done = true;
      s.act = 'end';
    }
    if (t.phase === 'choice' && t.chooser === i) t.deadline = Math.min(t.deadline, now + SP.choiceAwayMs);
    advance(t, now, rand);
    return;
  }
  t.seats[i] = null;
  if (t.seats.every((x) => !x)) {
    if (t.phase === 'lobby' || t.phase === 'consent' || t.phase === 'result') toIdle(t);
    return;
  }
  if (t.phase === 'consent' && s.ready) backToLobby(t, now, `${s.name} が席を立ったので、参加を待つ段階に戻ります`);
  else if (t.phase === 'lobby') lobbyClock(t, now);
}

function toIdle(t: SpTable): void {
  t.phase = 'idle';
  t.mode = null;
  t.deadline = 0;
  t.deck = [];
  t.tie = null;
  t.chooser = -1;
  t.lottery = null;
  t.choice = null;
  t.order = [];
  t.log = [];
}

/** 切れた・戻った */
export function spAway(t: SpTable, pid: string, away: boolean, now: number): void {
  const i = spSeatOf(t, pid);
  const s = t.seats[i];
  if (!s) return;
  s.awaySince = away ? (s.awaySince ?? now) : null;
  // 切れた人の参加は取り消す（戻らないまま参加費だけ払わせない）
  if (away && s.ready && !spPlaying(t)) {
    s.ready = false;
    if (t.phase === 'consent') backToLobby(t, now, `${s.name} の通信が切れたので、参加を待つ段階に戻ります`);
    else lobbyClock(t, now);
  }
  if (away && t.phase === 'choice' && t.chooser === i) t.deadline = Math.min(t.deadline, now + SP.choiceMs / 2);
}

// ───────────────────────── 参加 ─────────────────────────

/** 参加できないなら理由（limit は市場で確かめた、1 勝負に出せる上限） */
export function spReadyProblem(t: SpTable, pid: string, limit: number): string | null {
  const s = t.seats[spSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'lobby' && t.phase !== 'result') return '勝負中です（次の勝負からお入りください）';
  if (s.ready) return 'もう参加しています';
  if (limit < t.ante) return `参加費 ${yen(t.ante)} を出せません（所持金と純資産の範囲を超えます）`;
  return null;
}

/** 店舗の卓: 市場で調べた、賭けられる店・賭けられない店を入れる（評価額の低い順） */
export function spSetLots(t: SpTable, pid: string, lots: readonly SpStoreLot[], blocked: readonly SpStoreBlocked[]): void {
  const s = t.seats[spSeatOf(t, pid)];
  if (!s) return;
  s.lots = [...lots].sort((a, b) => a.value - b.value || (a.id < b.id ? -1 : 1));
  s.blocked = [...blocked];
}

/** 店舗の卓で持ち込む店が正しいか（spSetLots で調べたもののうち、1 店以上） */
export function spStakeProblem(t: SpTable, pid: string, stores: readonly string[] | undefined): string | null {
  const s = t.seats[spSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.mode !== 'store') return null;
  if (!s.lots || s.lots.length === 0) return '賭けられる店がありません';
  if (!stores || stores.length === 0) return '賭ける店を 1 つ以上選んでください';
  if (new Set(stores).size !== stores.length || !stores.every((id) => s.lots!.some((x) => x.id === id))) return '選んだ店が賭けられなくなっています。もう一度選んでください';
  return null;
}

const broughtOf = (lots: readonly SpStoreLot[]): SpBrought => ({ n: lots.length, value: lots.reduce((a, x) => a + x.value, 0) });

/** 参加する（stores: 店舗の卓で持ち込む店の id） */
export function spReady(t: SpTable, pid: string, limit: number, cash: number, now: number, rand: Rand, stores?: readonly string[]): string | null {
  const bad = spReadyProblem(t, pid, limit) ?? spStakeProblem(t, pid, stores);
  if (bad) return bad;
  const s = t.seats[spSeatOf(t, pid)]!;
  s.ready = true;
  s.stake = t.mode === 'store' ? s.lots!.filter((x) => stores!.includes(x.id)) : [];
  s.brought = broughtOf(s.stake);
  // 店舗の卓で積めるのは、持ち込んだ店の数まで
  s.limit = t.mode === 'store' ? s.stake.length : Math.min(SP.maxBid, Math.floor(limit));
  s.cash = Math.max(0, Math.floor(cash));
  if (t.phase === 'lobby') {
    lobbyClock(t, now);
    advance(t, now, rand);
  }
  return null;
}

export function spUnready(t: SpTable, pid: string, now: number): string | null {
  const s = t.seats[spSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'lobby' && t.phase !== 'consent' && t.phase !== 'result') return 'もう始まっています';
  const was = s.ready;
  s.ready = false;
  if (t.phase === 'lobby') lobbyClock(t, now);
  else if (t.phase === 'consent' && was) backToLobby(t, now, `${s.name} が参加を取り消しました`);
  return null;
}

// ───────────────────────── 承諾（店舗の卓） ─────────────────────────

function startConsent(t: SpTable, now: number): void {
  t.phase = 'consent';
  t.startAt = now;
  t.deadline = now + SP.consentMs;
  for (const s of t.seats) if (s) s.consent = false;
  push(t, '賭ける店がそろいました。おたがいの店の数と評価額の合計を見て、承諾してください');
}

/** 待つ段階に戻る（参加したままの人は、参加したまま） */
function backToLobby(t: SpTable, now: number, why: string): void {
  t.phase = 'lobby';
  t.startAt = now;
  t.deadline = 0;
  for (const s of t.seats) if (s) s.consent = false;
  push(t, why);
  lobbyClock(t, now);
}

/** おたがいの店の数と評価額の合計を見て、承諾する・断る（断ると参加を取り消す）。全員が承諾したら配る */
export function spConsent(t: SpTable, pid: string, yes: boolean, now: number, rand: Rand): string | null {
  const s = t.seats[spSeatOf(t, pid)];
  if (!s?.ready || t.phase !== 'consent') return '今は承諾できません';
  if (!yes) {
    s.ready = false;
    backToLobby(t, now, `${s.name} が承諾しなかったので、参加を待つ段階に戻ります`);
    return null;
  }
  if (s.consent) return 'もう承諾しています';
  s.consent = true;
  advance(t, now, rand);
  return null;
}

/** 参加を待つ時計: 2 人以上が押したら数え始め、2 人を割ったら止める */
function lobbyClock(t: SpTable, now: number): void {
  if (t.phase !== 'lobby') return;
  const n = t.seats.filter((s) => s?.ready).length;
  if (n < SP.minPlayers) t.deadline = 0;
  else if (t.deadline === 0) {
    t.startAt = now;
    t.deadline = now + SP.readyMs;
  }
}

function startRound(t: SpTable, now: number, rand: Rand): void {
  t.round += 1;
  t.phase = 'exchange';
  t.startAt = now;
  t.deadline = now + SP.exchangeMs;
  t.capAt = 0;
  t.tie = null;
  t.chooser = -1;
  t.lottery = null;
  t.choice = null;
  t.chargeKey = null;
  t.charged = false;
  t.order = [];
  t.result = null;
  t.deck = newDeck(rand);
  for (const s of t.seats) {
    if (!s) continue;
    s.inRound = s.ready;
    s.ready = false;
    s.bid = s.inRound && t.mode !== 'store' ? t.ante : 0;
    s.paid = 0;
    s.consent = false;
    s.done = false;
    s.out = false;
    s.act = null;
    s.hand = [];
    s.discards = [];
    s.drew = null;
    s.fresh = [];
    s.swap = null;
    s.owed = 0;
    s.won = 0;
  }
  const ps = players(t);
  for (let k = 0; k < SP.hand; k++) for (const i of ps) t.seats[i]!.hand.push(t.deck.pop()!);
  t.log = [`第 ${t.round} 戦: ${ps.length} 人・参加費 ${yen(t.ante)}`];
}

// ───────────────────────── 交換 ─────────────────────────

/** 取り替える札の位置を決める（1 回だけ。0 枚でもよい）。全員が決めたら配る */
export function spExchange(t: SpTable, pid: string, idx: readonly number[], now: number, rand: Rand): string | null {
  const s = t.seats[spSeatOf(t, pid)];
  if (!s?.inRound) return 'この勝負には出ていません';
  if (t.phase !== 'exchange') return '今は交換できません';
  if (s.swap !== null) return 'もう決めています';
  if (!Array.isArray(idx) || idx.length > SP.hand || !idx.every((k) => Number.isInteger(k) && k >= 0 && k < SP.hand) || new Set(idx).size !== idx.length) return '取り替える札が不正です';
  s.swap = [...idx].sort((a, b) => a - b);
  advance(t, now, rand);
  return null;
}

/** 決めた札を配り直す。始める席は勝負ごとにずらす（山が足りないときに、いつも同じ人が捨て札から引かないように） */
function dealSwaps(t: SpTable, rand: Rand): void {
  const ps = players(t);
  for (const i of ps) {
    const s = t.seats[i]!;
    const swap = s.swap ?? [];
    s.discards = swap.map((k) => s.hand[k]!);
    s.drew = swap.length;
    s.fresh = [...swap];
  }
  /** 捨て札のうち、まだ配り直していないもの（だれが捨てたか） */
  const pile = ps.flatMap((i) => t.seats[i]!.discards.map((c) => ({ c, by: i })));
  const from = t.round % ps.length;
  for (let n = 0; n < ps.length; n++) {
    const i = ps[(from + n) % ps.length]!;
    const s = t.seats[i]!;
    for (const k of s.swap ?? []) {
      let c = t.deck.pop();
      if (c === undefined) {
        const other = pile.filter((x) => x.by !== i);
        const pick = other[rand(other.length)]!;
        pile.splice(pile.indexOf(pick), 1);
        c = pick.c;
      }
      s.hand[k] = c;
    }
    s.swap = null;
  }
}

function startBet(t: SpTable, now: number, rand: Rand): void {
  dealSwaps(t, rand);
  t.phase = 'bet';
  t.startAt = now;
  t.deadline = now + SP.betMs;
  t.capAt = now + SP.betCapMs;
  for (const i of players(t)) {
    const s = t.seats[i]!;
    s.act = null;
    // 席を立った人・もう積めない人は、はじめから終了
    s.done = s.leaving || s.bid >= s.limit;
    if (s.done) s.act = 'end';
  }
  push(t, `ベット開始（${t.mode === 'store' ? '賭けた店がいちばん多い人' : '最高額の人'}が STRONGER か WEAKER を選びます）`);
}

// ───────────────────────── ベット ─────────────────────────

/** 累計 to まで積めないなら理由 */
export function spBidProblem(t: SpTable, pid: string, kind: 'bet' | 'raise', to: number): string | null {
  const i = spSeatOf(t, pid);
  const s = t.seats[i];
  if (!s?.inRound) return 'この勝負には出ていません';
  if (t.phase !== 'bet' && t.phase !== 'tie') return '今は賭けられません';
  const store = t.mode === 'store';
  if (t.phase === 'tie' && !t.tie!.seats.includes(i)) return '追加入札は、最高額が同じ人だけです';
  if (s.done) return 'ベットを終了しています';
  if (!Number.isInteger(to) || to <= 0 || to > SP.maxBid) return '金額が不正です';
  if (to <= s.bid) return store ? 'もうその数まで賭けています' : 'もうその額まで賭けています';
  if (to > s.limit) return store ? `持ち込んだ店は ${s.limit}店です` : `この勝負に出せるのは ${yen(s.limit)} までです`;
  // 単位は 100 万円（上限ちょうどまで積むときだけ、端数でもよい）
  if (!store && to % SP.unit !== 0 && to !== s.limit) return `${yen(SP.unit)} 単位で賭けてください`;
  const { top } = spTop(t);
  if (kind === 'raise' && to <= top) return `${store ? '最高' : '最高額'}が ${amt(t, top)} に上がっています`;
  if (kind === 'bet' && to > top) return `${store ? '最高の数' : '最高額'}を超えるときは RAISE です`;
  return null;
}

/** 積む（to は累計。同じ額の送り直しは断るので、二重に積まれない） */
export function spBid(t: SpTable, pid: string, kind: 'bet' | 'raise', to: number, now: number, rand: Rand): string | null {
  const bad = spBidProblem(t, pid, kind, to);
  if (bad) return bad;
  const s = t.seats[spSeatOf(t, pid)]!;
  s.bid = to;
  s.act = kind;
  if (kind === 'raise') {
    const ext = t.phase === 'tie' ? SP.tieExtendMs : SP.betExtendMs;
    t.deadline = Math.min(t.capAt, Math.max(t.deadline, now + ext));
    // 誰がいくら賭けたかは結果まで伏せる（2026-12-22 オーナーの指示）。出すのは最高額だけで、BET は途中経過にも出さない
    push(t, `${t.mode === 'store' ? '最高の数' : '最高額'}が ${amt(t, to)} に上がりました`);
  }
  if (s.bid >= s.limit) s.done = true;
  advance(t, now, rand);
  return null;
}

export function spEnd(t: SpTable, pid: string, now: number, rand: Rand): string | null {
  const i = spSeatOf(t, pid);
  const s = t.seats[i];
  if (!s?.inRound) return 'この勝負には出ていません';
  if (t.phase !== 'bet' && t.phase !== 'tie') return '今は終了できません';
  if (t.phase === 'tie' && !t.tie!.seats.includes(i)) return '追加入札は、最高額が同じ人だけです';
  if (s.done) return 'もう終了しています';
  s.done = true;
  s.act = 'end';
  // 追加入札の間は出さない（だれが最高額で並んでいるかが分かってしまう）
  if (t.phase === 'bet') push(t, `${s.name} がベットを終了`);
  advance(t, now, rand);
  return null;
}

/** ベット（追加入札）を締めてよいか: 全員が終わった、または最高額の 1 人だけがまだ積める */
function betOver(t: SpTable): boolean {
  const open = (t.phase === 'tie' ? t.tie!.seats : players(t)).filter((i) => !t.seats[i]!.done);
  if (open.length === 0) return true;
  if (open.length > 1) return false;
  const top = spTop(t).seats;
  return top.length === 1 && top[0] === open[0];
}

function closeBet(t: SpTable, now: number, rand: Rand): void {
  const { top, seats } = spTop(t);
  if (seats.length === 1) return toClosing(t, seats[0]!, null, now);
  const n = t.phase === 'tie' ? t.tie!.n + 1 : 1;
  // 追加入札でだれも積まなかった・もう積める人がいない・3 回やった: 抽選
  const can = seats.filter((i) => !t.seats[i]!.leaving && t.seats[i]!.limit > t.seats[i]!.bid);
  const quiet = t.phase === 'tie' && top === t.tie!.from;
  if (n > SP.tieRounds || can.length === 0 || quiet) return toClosing(t, seats[rand(seats.length)]!, seats, now);
  t.phase = 'tie';
  t.tie = { n, seats, from: top };
  t.startAt = now;
  t.deadline = now + SP.tieMs;
  t.capAt = now + SP.tieCapMs;
  for (const i of seats) {
    const s = t.seats[i]!;
    s.done = !can.includes(i);
    s.act = s.done ? 'end' : null;
  }
  push(t, `${t.mode === 'store' ? '最高' : '最高額'} ${amt(t, top)} が ${seats.length} 人: 追加入札 ${n} 回目`);
}

function toClosing(t: SpTable, chooser: number, lottery: number[] | null, now: number): void {
  t.phase = 'closing';
  t.startAt = now;
  t.deadline = 0;
  t.chooser = chooser;
  t.lottery = lottery;
}

// ───────────────────────── 締め（市場からお金を引く） ─────────────────────────

/** 引く額（人ごとの累計）。店舗の卓は参加費と、賭けた店（市場がもう一度確かめる） */
export function spCharges(t: SpTable): { pid: string; amount: number; stores?: string[] }[] {
  return players(t).map((i) => {
    const s = t.seats[i]!;
    return t.mode === 'store' ? { pid: s.pid, amount: t.ante, stores: spStaked(s).map((x) => x.id) } : { pid: s.pid, amount: s.bid };
  });
}

/**
 * 市場が引いた額（paid: 現金＋ツケの合計、owed: そのうちツケ）を入れて、チョイスへ進む。
 * 途中で資産が減っていて引けた額が違えば、その額で最高額を決め直す。参加費に足りない人は失格（勝てない）。
 * 店舗の卓は、市場が確かめた店（stores）だけが賭けた店になる（0時の計算で店がなくなった・壊れたなど）
 */
export function spCharged(t: SpTable, rows: readonly { pid: string; paid: number; owed: number; stores?: readonly string[] }[], now: number, rand: Rand): void {
  if (t.phase !== 'closing' || t.charged) return;
  t.charged = true;
  for (const i of players(t)) {
    const s = t.seats[i]!;
    const r = rows.find((x) => x.pid === s.pid);
    s.paid = r?.paid ?? 0;
    s.owed = r?.owed ?? 0;
    s.out = s.paid < t.ante;
    if (t.mode === 'store') {
      const n = s.bid;
      s.stake = spStaked(s).filter((x) => r?.stores?.includes(x.id));
      s.bid = s.stake.length;
      if (s.bid < n) push(t, `賭けた店のうち ${n - s.bid}店が賭けられなくなりました`);
    } else s.bid = s.paid;
    if (s.out) push(t, `${s.name} は参加費を払えず失格`);
  }
  const { seats } = spTop(t);
  if (seats.length === 0) {
    // 全員が失格（ふつうは起きない）: 引けた分を返して終わる
    refund(t, '勝負の中止');
    return toLobby(t, now);
  }
  if (!seats.includes(t.chooser)) {
    t.lottery = seats.length > 1 ? seats : null;
    t.chooser = seats[rand(seats.length)]!;
  } else if (seats.length > 1 && !t.lottery) t.lottery = seats;
  const c = t.seats[t.chooser]!;
  t.phase = 'choice';
  t.startAt = now;
  t.deadline = now + (c.leaving ? SP.choiceAwayMs : SP.choiceMs) + (t.lottery ? SP.lotteryMs : 0);
  push(t, `${c.name} がチョイス権を獲得${t.lottery ? '（抽選）' : ''}`);
}

function refund(t: SpTable, why: string): void {
  for (const i of players(t)) {
    const s = t.seats[i]!;
    if (s.paid > 0) t.payouts.push({ key: `${t.chargeKey ?? `sp:${t.id}:${t.round}`}:back:${s.pid}`, pid: s.pid, amount: s.paid, memo: `SELECTION POKER: ${why}（賭け金を返す）` });
    s.bid = 0;
    s.paid = 0;
  }
}

// ───────────────────────── チョイス・公開・精算 ─────────────────────────

export function spChoose(t: SpTable, pid: string, choice: SpChoice, now: number): string | null {
  if (t.phase !== 'choice') return '今は選べません';
  if (spSeatOf(t, pid) !== t.chooser) return 'チョイス権がありません';
  if (choice !== 'strong' && choice !== 'weak') return '選び方が不正です';
  setChoice(t, choice, now, false);
  return null;
}

function setChoice(t: SpTable, choice: SpChoice, now: number, auto: boolean): void {
  t.choice = choice;
  push(t, `${t.seats[t.chooser]!.name} の選択: ${choice === 'strong' ? 'STRONGER' : 'WEAKER'}${auto ? '（時間切れ）' : ''}`);
  // 公開はチョイスの次の席から順に、最後にチョイスした人
  const ps = players(t);
  const at = ps.indexOf(t.chooser);
  t.order = ps.map((_, k) => ps[(at + 1 + k) % ps.length]!);
  t.phase = 'reveal';
  t.startAt = now;
  t.deadline = now + SP.revealBaseMs + SP.revealEachMs * ps.length;
}

/** 勝ちを決めて、払うお金を積む */
function settle(t: SpTable, now: number): void {
  const ps = players(t);
  const live = ps.filter((i) => !t.seats[i]!.out);
  const choice = t.choice ?? 'strong';
  const winners = spWinnersOf(live.map((i) => t.seats[i]!.hand), choice).map((k) => live[k]!);
  const pot = spPot(t);
  const each = Math.floor(pot / winners.length);
  let rest = pot - each * winners.length;
  const shares: Record<number, number> = {};
  for (const i of winners) {
    const add = rest > 0 ? 1 : 0;
    rest -= add;
    shares[i] = each + add;
    const s = t.seats[i]!;
    s.won = shares[i]!;
    if (s.won > 0) t.payouts.push({ key: `${t.chargeKey ?? `sp:${t.id}:${t.round}`}:win:${s.pid}`, pid: s.pid, amount: s.won, memo: `SELECTION POKER: ${winners.length > 1 ? `共同勝利（${winners.length} 人で等分）` : '勝ち（総取り）'}` });
  }
  // 店舗の卓: 勝ちが 1 人なら、負けた人の賭けた店が全部その人のもの（失格の人の店も）。共同勝利なら店は動かない
  const taken = t.mode === 'store' && winners.length === 1 ? ps.filter((i) => i !== winners[0]).flatMap((i) => spStaked(t.seats[i]!).map((x) => ({ from: i, lot: x }))) : [];
  if (taken.length > 0) {
    t.moves.push({
      key: `${t.chargeKey ?? `sp:${t.id}:${t.round}`}`,
      to: t.seats[winners[0]!]!.pid,
      from: ps.filter((i) => i !== winners[0] && t.seats[i]!.bid > 0).map((i) => ({ pid: t.seats[i]!.pid, stores: spStaked(t.seats[i]!).map((x) => x.id) })),
    });
  }
  t.result = {
    winners,
    pot,
    shares,
    choice,
    chooser: t.chooser,
    ...(t.mode === 'store' ? { stores: taken.map((x) => ({ ...x.lot, from: x.from })), storesValue: taken.reduce((a, x) => a + x.lot.value, 0) } : {}),
    rows: ps.map((i) => {
      const s = t.seats[i]!;
      return { seat: i, pid: s.pid, name: s.name, bid: s.bid, won: s.won, net: s.won - s.paid, hand: [...s.hand], handName: spScore(s.hand).name, out: s.out, ...(t.mode === 'store' ? { stores: spStaked(s).map((x) => ({ name: x.name, value: x.value })) } : {}) };
    }),
  };
  const joint = `共同勝利: ${winners.map((i) => t.seats[i]!.name).join('・')}（${yen(each)} ずつ${t.mode === 'store' ? '・店は元の持ち主へ' : ''}）`;
  push(t, winners.length > 1 ? joint : `${t.seats[winners[0]!]!.name} の勝ち（${yen(pot)}${taken.length > 0 ? ` ＋ ${taken.length}店` : ''}）`);
  t.phase = 'result';
  t.startAt = now;
  t.deadline = now + SP.resultMs;
  // 途中で席を立った人は、ここで席を空ける（結果の表には残る）
  for (let i = 0; i < t.seats.length; i++) if (t.seats[i]?.leaving) t.seats[i] = null;
  if (t.seats.every((s) => !s)) toIdle(t);
}

function toLobby(t: SpTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (!s) continue;
    if (s.leaving) {
      t.seats[i] = null;
      continue;
    }
    s.inRound = false;
    s.bid = 0;
    s.paid = 0;
    s.consent = false;
    // 店の持ち主が変わったかもしれない: 賭けられる店は、参加するときにもう一度調べる
    if (!s.ready) {
      s.stake = [];
      s.brought = broughtOf([]);
      s.lots = null;
      s.blocked = [];
    }
    s.done = false;
    s.out = false;
    s.act = null;
    s.hand = [];
    s.discards = [];
    s.drew = null;
    s.fresh = [];
    s.swap = null;
  }
  t.phase = 'lobby';
  t.startAt = now;
  t.deadline = 0;
  t.deck = [];
  t.tie = null;
  t.chooser = -1;
  t.lottery = null;
  t.choice = null;
  t.order = [];
  if (t.seats.every((s) => !s)) return toIdle(t);
  lobbyClock(t, now);
}

/** 参加がそろった: お金の卓はすぐ配る。店舗の卓は、おたがいの店を見て承諾してから */
function begin(t: SpTable, now: number, rand: Rand): void {
  if (t.mode === 'store') startConsent(t, now);
  else startRound(t, now, rand);
}

/** 締め切りを待たずに進められるなら進める（全員が参加・承諾・交換を決めた・ベットが終わった） */
function advance(t: SpTable, now: number, rand: Rand): void {
  if (t.phase === 'lobby') {
    const seated = t.seats.filter((s): s is SpSeat => !!s);
    const ready = seated.filter((s) => s.ready);
    if (ready.length >= SP.minPlayers && ready.length === seated.length) begin(t, now, rand);
  } else if (t.phase === 'consent') {
    if (t.seats.every((s) => !s?.ready || s.consent)) startRound(t, now, rand);
  } else if (t.phase === 'exchange') {
    if (players(t).every((i) => t.seats[i]!.swap !== null)) startBet(t, now, rand);
  }
  if ((t.phase === 'bet' || t.phase === 'tie') && betOver(t)) closeBet(t, now, rand);
}

/** 時間で進める。変わったら true（closing は地下のサーバーが市場の返事で進める） */
export function spTick(t: SpTable, now: number, rand: Rand): boolean {
  let changed = false;
  if (t.phase === 'lobby') {
    for (const s of [...t.seats]) {
      if (s && s.awaySince !== null && now - s.awaySince >= SP.awayMs) {
        spStand(t, s.pid, now, rand);
        changed = true;
      }
    }
    if ((t.phase as SpPhase) !== 'lobby') return changed;
  }
  if (t.phase === 'idle' || t.phase === 'closing' || t.deadline === 0 || now < t.deadline) return changed;
  switch (t.phase) {
    case 'lobby':
      begin(t, now, rand);
      break;
    case 'consent': {
      // 時間切れ: 承諾しなかった人の参加を取り消す（全員の承諾がそろってから配る）
      const late = t.seats.filter((s) => s?.ready && !s.consent).map((s) => s!);
      for (const s of late) s.ready = false;
      backToLobby(t, now, `${late.map((s) => s.name).join('・')} の承諾がなかったので、参加を待つ段階に戻ります`);
      break;
    }
    case 'exchange':
      for (const i of players(t)) t.seats[i]!.swap ??= [];
      startBet(t, now, rand);
      advance(t, now, rand);
      break;
    case 'bet':
    case 'tie':
      closeBet(t, now, rand);
      advance(t, now, rand);
      break;
    case 'choice':
      setChoice(t, 'strong', now, true);
      break;
    case 'reveal':
      settle(t, now);
      break;
    case 'result':
      toLobby(t, now);
      advance(t, now, rand);
      break;
  }
  return true;
}

/** この人は勝負の途中（ほかのお金の使い方・取引を止める） */
export function spLocked(t: SpTable, pid: string): boolean {
  return spPlaying(t) && !!t.seats[spSeatOf(t, pid)]?.inRound;
}

/** 入れ終わったお金を消す */
export function spPayoutsDone(t: SpTable, keys: readonly string[]): void {
  t.payouts = t.payouts.filter((p) => !keys.includes(p.key));
}

/** 移し終わった店を消す */
export function spMoveDone(t: SpTable, key: string): void {
  t.moves = t.moves.filter((x) => x.key !== key);
}

/** 前の版で保存した台に、あとから増えた項目を足す（読んだらすぐ、ほかの何よりも先に呼ぶ） */
export function spUpgrade(t: SpTable): void {
  // 店舗の卓（2026-12-22）
  t.moves ??= [];
  for (const s of t.seats) {
    if (!s) continue;
    s.paid ??= t.charged ? s.bid : 0;
    s.stake ??= [];
    s.brought ??= broughtOf(s.stake);
    s.consent ??= false;
    s.lots ??= null;
    s.blocked ??= [];
  }
}

/**
 * 地下のサーバーが止まって戻った: 締めの前なら何も引いていないので中止して待つ段階に戻す。締めのあと（保存してある）は、時計を今に合わせて続ける。
 * 座っていた人は、戻るまで切れている扱い
 */
export function spRestore(t: SpTable, now: number): void {
  spUpgrade(t);
  for (const s of t.seats) if (s) s.awaySince ??= now;
  if (t.phase === 'consent') backToLobby(t, now, '通信の都合で、参加を待つ段階に戻りました');
  if (t.phase === 'exchange' || t.phase === 'bet' || t.phase === 'tie') {
    toLobby(t, now);
    if ((t.phase as SpPhase) === 'lobby') t.log = ['通信の都合で勝負を中止しました（お金は動いていません）'];
  }
  if (t.phase === 'lobby') {
    for (const s of t.seats) if (s) s.ready = false;
    t.deadline = 0;
  }
  if (t.phase === 'choice') t.deadline = now + SP.choiceMs;
}

/** 収支に入れる 1 勝負の結果（ツケになった分も賭け金に数える） */
export function spRoundResults(t: SpTable): { pid: string; name: string; net: number }[] {
  return (t.result?.rows ?? []).map((r) => ({ pid: r.pid, name: r.name, net: r.net }));
}

// ───────────────────────── 画面に出す形 ─────────────────────────

export interface SpSeatView {
  pid: string;
  name: string;
  away: boolean;
  ready: boolean;
  leaving: boolean;
  inRound: boolean;
  /** 賭けた累計。ほかの人の額は、ベットから公開の間は null（結果で明かす） */
  bid: number | null;
  /**
   * もう積めない。ほかの人は、自分で「終了」にしたときだけ（上限まで積んで自動で終わったのを出すと、最高額が上がったのと同時に分かり、だれが積んだかが分かる）。
   * 追加入札の間は、ほかの人はいつも false（だれが並んでいるかを出さない）
   */
  done: boolean;
  out: boolean;
  /** 本人だけ（BET か RAISE かで、ほかの人の額が分からないように） */
  act: SpAct | null;
  /** 交換を決めた（枚数は配ってから出す） */
  decided: boolean;
  drew: number | null;
  /** 公開した手札（公開・結果の段階だけ） */
  hand: number[] | null;
  handName: string | null;
  /** 店舗の卓: 本人だけ。持ち込んだ店（評価額の低い順。前から bid 店を賭けている） */
  stake: SpStoreLot[];
  /** 店舗の卓: 持ち込んだ店の数と評価額の合計（ほかの人の店について分かるのはこれだけ） */
  brought: SpBrought | null;
  consent: boolean;
}

export interface SpView {
  id: string;
  game: 'selection';
  mode: SpMode | null;
  ante: number;
  unit: number;
  phase: SpPhase;
  round: number;
  startAt: number;
  deadline: number;
  /** この様子を作ったサーバーの時刻（端末の時計とのずれを直す） */
  now: number;
  seats: (SpSeatView | null)[];
  /** 見ている人の席（座っていなければ −1 ＝ 観戦） */
  me: number;
  /** 本人だけ: 手札・来た札の位置・1 勝負に出せる上限・使える所持金・締めでツケになった額 */
  hole: number[] | null;
  fresh: number[];
  limit: number;
  cash: number;
  owed: number;
  /** 本人だけ（店舗の卓）: 賭けられる店（調べていなければ null）・賭けられない店 */
  lots: SpStoreLot[] | null;
  blocked: SpStoreBlocked[];
  /** 今の最高額（誰の額かは出さない）。チョイスと公開の間は 0 */
  top: number;
  /** 場の合計。お金の卓は、ベットから公開の間は null（額の動きから、だれかの額が計算できてしまう）。antes は参加費の合計 */
  pot: number | null;
  antes: number;
  /** 追加入札: 何回目か・並んでいる人数・自分が入っているか（だれが並んでいるかは出さない） */
  tie: { n: number; count: number; mine: boolean } | null;
  chooser: number;
  /** 抽選で決まった: 並んでいた人数 */
  lottery: number | null;
  choice: SpChoice | null;
  order: number[];
  /** 結果（結果の段階だけ） */
  result: SpResult | null;
  log: string[];
}

/**
 * 見る人ごとの様子。手札は本人だけ（公開の段階からはみんなに）。
 * ほかの人のベットの額は結果まで、ほかの人の店の中身はずっと送らない（画面で隠すだけでは、通信を見れば分かるため）
 */
export function spView(t: SpTable, pid: string | null, now: number): SpView {
  const me = pid ? spSeatOf(t, pid) : -1;
  const mine = me >= 0 ? t.seats[me]! : null;
  const open = t.phase === 'reveal' || t.phase === 'result';
  // チョイス権の人は、締めで決まってから出す（抽選の結果を先に見せない）
  const showChooser = t.phase === 'choice' || open;
  const sealed = t.phase === 'bet' || t.phase === 'tie' || t.phase === 'closing' || t.phase === 'choice' || t.phase === 'reveal';
  return {
    id: t.id,
    game: 'selection',
    mode: t.mode,
    ante: t.ante,
    unit: t.mode === 'store' ? 1 : SP.unit,
    phase: t.phase,
    round: t.round,
    startAt: t.startAt,
    deadline: t.deadline,
    now,
    seats: t.seats.map((s, i) =>
      s
        ? {
            pid: s.pid,
            name: s.name,
            away: s.awaySince !== null,
            ready: s.ready,
            leaving: s.leaving,
            inRound: s.inRound,
            bid: sealed && i !== me ? null : s.bid,
            done: i === me || !sealed ? s.done : t.phase === 'bet' ? s.done && s.act === 'end' : t.phase !== 'tie' && s.done,
            out: s.out,
            act: i === me ? s.act : null,
            decided: s.swap !== null || s.drew !== null,
            drew: s.drew,
            hand: open && s.inRound ? [...s.hand] : null,
            handName: open && s.inRound ? spScore(s.hand).name : null,
            stake: i === me ? s.stake.map((x) => ({ ...x })) : [],
            brought: t.mode === 'store' && (s.ready || s.inRound) ? { ...s.brought } : null,
            consent: s.consent,
          }
        : null,
    ),
    me,
    hole: mine?.inRound && mine.hand.length > 0 ? [...mine.hand] : null,
    fresh: mine?.inRound && t.phase !== 'exchange' ? [...mine.fresh] : [],
    limit: mine?.limit ?? 0,
    cash: mine?.cash ?? 0,
    owed: mine?.owed ?? 0,
    lots: mine?.lots ? mine.lots.map((x) => ({ ...x })) : null,
    blocked: (mine?.blocked ?? []).map((x) => ({ ...x })),
    top: t.phase === 'choice' || t.phase === 'reveal' ? 0 : spTop(t).top,
    pot: sealed && t.mode !== 'store' ? null : spPot(t),
    antes: players(t).length * t.ante,
    tie: t.tie && t.phase === 'tie' ? { n: t.tie.n, count: t.tie.seats.length, mine: t.tie.seats.includes(me) } : null,
    chooser: showChooser ? t.chooser : -1,
    lottery: showChooser && t.lottery ? t.lottery.length : null,
    choice: open ? t.choice : null,
    order: open ? [...t.order] : [],
    result: t.phase === 'result' && t.result ? resultFor(t.result, pid) : null,
    log: [...t.log],
  };
}

/** 見る人ごとの結果。賭けた店の中身は本人だけ、手に入れた店の中身は勝った本人だけ（席はもう別の人かもしれないので、pid で見る） */
function resultFor(r: SpResult, pid: string | null): SpResult {
  const { stores, ...rest } = r;
  const won = r.winners.length === 1 && r.rows.some((x) => x.seat === r.winners[0] && x.pid === pid);
  return {
    ...rest,
    winners: [...r.winners],
    shares: { ...r.shares },
    rows: r.rows.map(({ stores: own, ...x }) => ({ ...x, hand: [...x.hand], ...(own && x.pid === pid ? { stores: own.map((y) => ({ ...y })) } : {}) })),
    ...(stores && won ? { stores: stores.map((x) => ({ ...x })) } : {}),
  };
}

// ───────────────────────── 対戦履歴（D1） ─────────────────────────

/** 1 勝負の記録（D1 の selection_games の 1 行。画面の「対戦履歴」にも使う） */
export interface SpGameRecord {
  id: string;
  at: number;
  mode: SpMode;
  pot: number;
  choice: SpChoice;
  /** チョイス権を取った人の名前と、抽選で決まったか */
  chooser: string;
  lottery: boolean;
  /** stores: 店舗の卓で賭けた店（記録だけ。画面には送らない） */
  rows: { name: string; bid: number; net: number; hand: number[]; handName: string; win: boolean; stores?: { name: string; value: number }[] }[];
  /** 店舗の卓: 勝った人に移った店の数と評価額の合計（共同勝利は 0） */
  moved?: number;
  movedValue?: number;
}

/** 対戦履歴として画面に送る形。賭けた店の名前と評価額は入れない（だれの店の中身かが、ほかの人に見えないように） */
export function spGameView(g: SpGameRecord): SpGameRecord {
  return { ...g, rows: g.rows.map(({ stores: _, ...r }) => r) };
}

/** 結果から記録を作る（結果が出ていなければ null） */
export function spGameRecord(t: SpTable, at: number): SpGameRecord | null {
  const r = t.result;
  if (!r || !t.mode) return null;
  return {
    id: t.chargeKey ?? `sp:${t.id}:${t.round}`,
    at,
    mode: t.mode,
    pot: r.pot,
    choice: r.choice,
    chooser: r.rows.find((x) => x.seat === r.chooser)?.name ?? '',
    lottery: !!t.lottery,
    rows: r.rows.map((x) => ({ name: x.name, bid: x.bid, net: x.net, hand: [...x.hand], handName: x.handName, win: r.winners.includes(x.seat), ...(x.stores ? { stores: x.stores.map((y) => ({ ...y })) } : {}) })),
    ...(r.stores ? { moved: r.stores.length, movedValue: r.storesValue ?? 0 } : {}),
  };
}
