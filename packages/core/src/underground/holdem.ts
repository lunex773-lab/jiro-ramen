// 地下のテキサスホールデム（地下の計画 2026-12-01。オーナーの判断「ポットリミット」。docs/UNDERGROUND_PLAN.md 4 章）。
// 決まり:
//   ・最大 6 人（オーナーの指示 2026-12-02。前は 4 人）・キャッシュゲーム・CPU なし。卓ごとの固定のブラインド（3 卓: ¥1,000/2,000・¥10,000/20,000・¥100,000/200,000）
//   ・持ち込みは最低 20BB・上限なし（会社のお金からチップにする）。足しチップと退出は手の合間だけ。席を立つとチップは会社のお金に戻る
//   ・2 人そろえば始まる。ベット・レイズの上限はその時のポットの額まで（ポットリミット）。最低レイズは直前のベット・レイズの額（最初は BB）
//   ・オールインは上限・最低にかかわらずできる。最低に足りないオールインのレイズでは、もう動いた人のレイズは開き直さない
//   ・サイドポットあり。端数のチップはボタンの左から近い勝者へ。場代なし
//   ・1 手 30 秒。時間切れはチェック（できなければフォールド）。切れている人も同じ。60 秒戻らない人は、その手の終わりで席を立つ
// 山はサーバーだけが持ち、混ぜるのは暗号の乱数。ホールカードは本人と、ショーダウンで見せるときだけ送る

import type { Rand } from './blackjack';

export const HOLDEM = {
  /** 持ち込みの最低（BB の何倍） */
  minBuyInBB: 20,
  actSec: 30,
  /** 手の終わりを見せる時間 */
  showSec: 6,
  /** 手と手の間 */
  gapSec: 2,
  awaySec: 60,
} as const;

export type HePhase = 'waiting' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';

export interface HeSeat {
  pid: string;
  name: string;
  /** 手元のチップ（この手で出した分は含まない） */
  stack: number;
  /** この手に参加している */
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  /** この回（ストリート）に出した額 */
  bet: number;
  /** この手で出した合計 */
  committed: number;
  hole: number[];
  /** このストリートで動いた（全額のレイズで消える） */
  acted: boolean;
  /** レイズできない（最低に足りないオールインのあと、もう動いていた人） */
  noRaise: boolean;
  awaySince: number | null;
  leaving: boolean;
  /** ショーダウンで見せる */
  shown: boolean;
  /** この手の結果（画面に出す） */
  won: number;
  handName: string | null;
  /** この回の最後の操作（画面の吹き出し。降りた・オールインは手の終わりまで残す） */
  lastAct?: HeActLabel | null;
}

/** 画面に出す操作の名前 */
export type HeActLabel = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';

/** 卓の席の数（オーナーの指示 2026-12-02: 最大 6 人） */
export const HE_SEATS = 6;

/** 会社のお金（席を立つ・中止のときにチップを戻す） */
export interface HeMoney {
  key: string;
  pid: string;
  amount: number;
  memo: string;
}

export interface HeTable {
  id: string;
  /** 席を立ってチップを戻す鍵の通し番号（前の保存にはない） */
  outSeq?: number;
  sb: number;
  bb: number;
  phase: HePhase;
  seats: (HeSeat | null)[];
  button: number;
  board: number[];
  /** 山（サーバーだけ。端末に送らない） */
  deck: number[];
  toAct: number | null;
  /** 今の回で一番大きい出した額 */
  currentBet: number;
  /** 最低のレイズの幅 */
  minRaise: number;
  deadline: number;
  hand: number;
  /** 席を立った人に戻すチップ（地下のサーバーが会社のお金に入れる） */
  cashouts: HeMoney[];
  log: string[];
  /** この手でブラインドを出した席（画面の SB・BB の印） */
  sbSeat?: number;
  bbSeat?: number;
}

// ───────────────────────── カードと役 ─────────────────────────

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['♠', '♥', '♦', '♣'];

/** カード: 0〜51。rank = c % 13（0 = 2 … 12 = A）、suit = c / 13 */
export function heCardLabel(c: number): string {
  return `${SUITS[Math.floor(c / 13)]}${RANKS[c % 13]}`;
}

const HAND_NAMES = ['ハイカード', 'ワンペア', 'ツーペア', 'スリーカード', 'ストレート', 'フラッシュ', 'フルハウス', 'フォーカード', 'ストレートフラッシュ'];

/** 5 枚の強さ（大きいほど強い）。役の種類 × 15^5 + 比べる順のランク */
function score5(cards: number[]): number {
  const ranks = cards.map((c) => c % 13).sort((a, b) => b - a);
  const suits = cards.map((c) => Math.floor(c / 13));
  const flush = suits.every((s) => s === suits[0]);
  const uniq = [...new Set(ranks)];
  let straightHigh = -1;
  if (uniq.length === 5) {
    if (ranks[0]! - ranks[4]! === 4) straightHigh = ranks[0]!;
    // A 2 3 4 5（ホイール）
    else if (ranks[0] === 12 && ranks[1] === 3 && ranks[4] === 0) straightHigh = 3;
  }
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  // 数の多い順、同じならランクの高い順
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const order = groups.map((g) => g[0]);
  const pack = (cat: number, ks: number[]) => {
    let v = cat;
    for (let i = 0; i < 5; i++) v = v * 15 + (ks[i] ?? 0);
    return v;
  };
  if (straightHigh >= 0 && flush) return pack(8, [straightHigh]);
  if (groups[0]![1] === 4) return pack(7, order);
  if (groups[0]![1] === 3 && groups[1]![1] === 2) return pack(6, order);
  if (flush) return pack(5, ranks);
  if (straightHigh >= 0) return pack(4, [straightHigh]);
  if (groups[0]![1] === 3) return pack(3, order);
  if (groups[0]![1] === 2 && groups[1]![1] === 2) return pack(2, order);
  if (groups[0]![1] === 2) return pack(1, order);
  return pack(0, ranks);
}

/** 7 枚（または 5〜7 枚）から一番強い 5 枚の強さと役の名前 */
export function heBest(cards: readonly number[]): { score: number; name: string } {
  let best = -1;
  const n = cards.length;
  const pick: number[] = [];
  const rec = (start: number, k: number) => {
    if (k === 5) {
      const s = score5(pick);
      if (s > best) best = s;
      return;
    }
    for (let i = start; i <= n - (5 - k); i++) {
      pick[k] = cards[i]!;
      rec(i + 1, k + 1);
    }
  };
  rec(0, 0);
  const cat = Math.floor(best / 15 ** 5);
  return { score: best, name: HAND_NAMES[cat] ?? '' };
}

function newDeck(rand: Rand): number[] {
  const d = Array.from({ length: 52 }, (_, i) => i);
  for (let i = d.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    const t = d[i]!;
    d[i] = d[j]!;
    d[j] = t;
  }
  return d;
}

// ───────────────────────── 卓 ─────────────────────────

export function heNewTable(id: string, sb: number, bb: number): HeTable {
  return { id, sb, bb, phase: 'waiting', seats: Array.from({ length: HE_SEATS }, () => null), button: -1, board: [], deck: [], toAct: null, currentBet: 0, minRaise: bb, deadline: 0, hand: 0, cashouts: [], log: [] };
}

export function heSeatOf(t: HeTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

export function heMinBuyIn(t: HeTable): number {
  return t.bb * HOLDEM.minBuyInBB;
}

/** 座る（持ち込みのチップ。会社のお金から払ってから呼ぶ） */
export function heSitProblem(t: HeTable, pid: string, buyIn: number): string | null {
  if (heSeatOf(t, pid) >= 0) return 'もう座っています';
  if (!t.seats.some((s) => s === null)) return `満席です（${t.seats.length}人まで）`;
  if (!Number.isInteger(buyIn) || buyIn < heMinBuyIn(t)) return `持ち込みは ¥${heMinBuyIn(t).toLocaleString('ja-JP')}（20BB）以上です`;
  return null;
}

export function heSit(t: HeTable, pid: string, name: string, buyIn: number): number {
  const seat = t.seats.findIndex((s) => s === null);
  t.seats[seat] = { pid, name, stack: buyIn, inHand: false, folded: false, allIn: false, bet: 0, committed: 0, hole: [], acted: false, noRaise: false, awaySince: null, leaving: false, shown: false, won: 0, handName: null };
  return seat;
}

/** 足しチップ（手の合間だけ。会社のお金から払ってから呼ぶ） */
export function heAddProblem(t: HeTable, pid: string, amount: number): string | null {
  const s = t.seats[heSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (s.inHand && t.phase !== 'waiting' && t.phase !== 'showdown') return '足しチップは手の合間だけです';
  if (!Number.isInteger(amount) || amount < 1) return '金額が不正です';
  return null;
}

export function heAdd(t: HeTable, pid: string, amount: number): void {
  const s = t.seats[heSeatOf(t, pid)];
  if (s) s.stack += amount;
}

/** チップの鍵（手ごと・人ごと） */
export function heKey(t: HeTable, pid: string, what: string): string {
  return `he:${t.id}:${t.hand}:${pid}:${what}`;
}

/** 席を立つ（手の途中ならその手の終わりで）。立ったらチップを会社に戻す指示を cashouts に入れる */
export function heLeave(t: HeTable, pid: string): void {
  const i = heSeatOf(t, pid);
  const s = t.seats[i];
  if (!s) return;
  // 手の途中（降りた人も。出したチップはポットに残る）なら、その手の終わりで立つ
  if (s.inHand && t.phase !== 'waiting' && t.phase !== 'showdown') s.leaving = true;
  else standUp(t, i, 'leave');
}

function standUp(t: HeTable, i: number, why: string): void {
  const s = t.seats[i];
  if (!s) return;
  // 同じ手の番号のあいだに同じ席で座り直して立っても、鍵が重ならないように通し番号を付ける
  t.outSeq = (t.outSeq ?? 0) + 1;
  if (s.stack > 0) t.cashouts.push({ key: heKey(t, s.pid, `out:${why}:${i}:${t.outSeq}`), pid: s.pid, amount: s.stack, memo: `ポーカー: 席を立ってチップを戻す` });
  t.seats[i] = null;
}

export function heAway(t: HeTable, pid: string, away: boolean, now: number): void {
  const s = t.seats[heSeatOf(t, pid)];
  if (s) s.awaySince = away ? (s.awaySince ?? now) : null;
}

function ready(t: HeTable): number[] {
  const out: number[] = [];
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (s && s.stack > 0 && !s.leaving && s.awaySince === null) out.push(i);
  }
  return out;
}

/** 次の席（いる人） */
function nextSeat(t: HeTable, from: number, ok: (s: HeSeat) => boolean): number {
  for (let k = 1; k <= t.seats.length; k++) {
    const i = (from + k) % t.seats.length;
    const s = t.seats[i];
    if (s && ok(s)) return i;
  }
  return -1;
}

const inHand = (s: HeSeat) => s.inHand && !s.folded;
const canAct = (s: HeSeat) => s.inHand && !s.folded && !s.allIn;

function post(t: HeTable, i: number, amount: number): void {
  const s = t.seats[i]!;
  const a = Math.min(amount, s.stack);
  s.stack -= a;
  s.bet += a;
  s.committed += a;
  if (s.stack === 0) s.allIn = true;
}

/** 手を始める（2 人以上そろったら） */
function startHand(t: HeTable, now: number, rand: Rand): void {
  const players = ready(t);
  t.hand += 1;
  t.deck = newDeck(rand);
  t.board = [];
  t.log = [];
  for (const s of t.seats) {
    if (!s) continue;
    Object.assign(s, { inHand: false, folded: false, allIn: false, bet: 0, committed: 0, hole: [], acted: false, noRaise: false, shown: false, won: 0, handName: null, lastAct: null });
  }
  for (const i of players) t.seats[i]!.inHand = true;
  t.button = nextSeat(t, t.button < 0 ? -1 : t.button, (s) => s.inHand);
  const heads = players.length === 2;
  const sbSeat = heads ? t.button : nextSeat(t, t.button, (s) => s.inHand);
  const bbSeat = nextSeat(t, sbSeat, (s) => s.inHand);
  post(t, sbSeat, t.sb);
  post(t, bbSeat, t.bb);
  t.sbSeat = sbSeat;
  t.bbSeat = bbSeat;
  for (let k = 0; k < 2; k++) for (const i of players) t.seats[i]!.hole.push(t.deck.pop()!);
  t.currentBet = t.bb;
  t.minRaise = t.bb;
  t.phase = 'preflop';
  t.toAct = nextSeat(t, bbSeat, canAct);
  t.deadline = now + HOLDEM.actSec * 1000;
  if (t.toAct < 0 || onlyOneCanAct(t)) {
    t.toAct = null;
    runOut(t, now);
  }
}

function pot(t: HeTable): number {
  return t.seats.reduce((a, s) => a + (s?.committed ?? 0), 0);
}

function onlyOneCanAct(t: HeTable): boolean {
  const live = t.seats.filter((s): s is HeSeat => !!s && inHand(s));
  const actors = live.filter((s) => !s.allIn);
  return actors.length === 0 || (actors.length === 1 && actors[0]!.bet >= t.currentBet);
}

export type HeAction = 'fold' | 'check' | 'call' | 'raise' | 'allin';

/** その人ができる操作と、レイズの範囲（レイズ後の合計の額） */
export function heOptions(t: HeTable, pid: string): { canCheck: boolean; toCall: number; canRaise: boolean; minTo: number; maxTo: number } | null {
  const i = heSeatOf(t, pid);
  const s = t.seats[i];
  if (!s || t.toAct !== i || !canAct(s)) return null;
  const toCall = Math.min(s.stack, t.currentBet - s.bet);
  // ポットリミット: コールしたあとのポットの額まで上乗せできる
  const potAfterCall = pot(t) + (t.currentBet - s.bet);
  const maxTo = Math.min(s.bet + s.stack, t.currentBet + potAfterCall);
  const minTo = Math.min(s.bet + s.stack, t.currentBet + t.minRaise);
  const others = t.seats.some((x, k) => k !== i && !!x && canAct(x));
  const canRaise = !s.noRaise && s.stack > toCall && others;
  return { canCheck: t.currentBet === s.bet, toCall, canRaise, minTo, maxTo };
}

/** 操作する（amount はレイズのときのレイズ後の合計の額）。できなければ理由 */
export function heAct(t: HeTable, pid: string, a: HeAction, now: number, amount = 0): string | null {
  const i = heSeatOf(t, pid);
  const s = t.seats[i];
  const o = heOptions(t, pid);
  if (!s || !o) return 'あなたの番ではありません';
  const betBefore = t.currentBet;
  switch (a) {
    case 'fold':
      s.folded = true;
      break;
    case 'check':
      if (!o.canCheck) return 'チェックできません（コールかフォールド）';
      break;
    case 'call':
      if (o.canCheck) return 'コールする額がありません（チェック）';
      post(t, i, o.toCall);
      break;
    case 'raise':
    case 'allin': {
      const to = a === 'allin' ? s.bet + s.stack : amount;
      if (a === 'raise') {
        if (!o.canRaise) return 'レイズできません';
        if (!Number.isInteger(to) || to < o.minTo || to > o.maxTo) return `レイズは合計 ¥${o.minTo.toLocaleString('ja-JP')}〜¥${o.maxTo.toLocaleString('ja-JP')} です（ポットリミット）`;
      } else if (to > o.maxTo) {
        // ポットリミットの上限を超えるオールインはできない（上限までのレイズ）
        return `ポットリミットのため、上限は合計 ¥${o.maxTo.toLocaleString('ja-JP')} です`;
      }
      if (to <= t.currentBet) {
        // 足りないオールイン（コールにもならない）: コール扱い
        post(t, i, to - s.bet);
        break;
      }
      const inc = to - t.currentBet;
      post(t, i, to - s.bet);
      if (inc >= t.minRaise) {
        // 全額のレイズ: みんなもう一度動ける
        t.minRaise = inc;
        for (const x of t.seats) if (x && x !== s) {
          x.acted = false;
          x.noRaise = false;
        }
      } else {
        // 足りないオールイン: もう動いた人はレイズできない
        for (const x of t.seats) if (x && x !== s && x.acted) {
          x.acted = false;
          x.noRaise = true;
        }
      }
      t.currentBet = to;
      break;
    }
  }
  s.acted = true;
  s.lastAct = s.allIn ? 'allin' : a === 'raise' ? (betBefore === 0 ? 'bet' : 'raise') : a === 'allin' ? 'call' : a;
  advance(t, now);
  return null;
}

/** 次の人へ。回が終われば次の回、手が終われば精算 */
function advance(t: HeTable, now: number): void {
  const live = t.seats.filter((s): s is HeSeat => !!s && inHand(s));
  if (live.length === 1) {
    // ほかが全員降りた: 残った人が取る
    award(t, now, false);
    return;
  }
  const pending = t.seats.some((s) => !!s && canAct(s) && (!s.acted || s.bet < t.currentBet));
  if (pending) {
    t.toAct = nextSeat(t, t.toAct ?? t.button, (s) => canAct(s) && (!s.acted || s.bet < t.currentBet));
    t.deadline = now + HOLDEM.actSec * 1000;
    return;
  }
  nextStreet(t, now);
}

function nextStreet(t: HeTable, now: number): void {
  for (const s of t.seats) {
    if (!s) continue;
    s.bet = 0;
    s.acted = false;
    s.noRaise = false;
    // 降りた・オールインの印は残し、ほかは次の回で消す
    if (s.lastAct !== 'fold' && s.lastAct !== 'allin') s.lastAct = null;
  }
  t.currentBet = 0;
  t.minRaise = t.bb;
  if (t.phase === 'river') {
    award(t, now, true);
    return;
  }
  dealStreet(t);
  if (onlyOneCanAct(t)) {
    runOut(t, now);
    return;
  }
  t.toAct = nextSeat(t, t.button, canAct);
  t.deadline = now + HOLDEM.actSec * 1000;
}

function dealStreet(t: HeTable): void {
  if (t.phase === 'preflop') {
    t.board.push(t.deck.pop()!, t.deck.pop()!, t.deck.pop()!);
    t.phase = 'flop';
  } else if (t.phase === 'flop') {
    t.board.push(t.deck.pop()!);
    t.phase = 'turn';
  } else if (t.phase === 'turn') {
    t.board.push(t.deck.pop()!);
    t.phase = 'river';
  }
}

/** 全員オールイン（か 1 人を除いて）: 最後まで配ってショーダウン */
function runOut(t: HeTable, now: number): void {
  t.toAct = null;
  while (t.board.length < 5) {
    if (t.phase === 'preflop' || t.phase === 'flop' || t.phase === 'turn') dealStreet(t);
    else break;
  }
  for (const s of t.seats) if (s) s.bet = 0;
  award(t, now, true);
}

/** 精算（サイドポットごとに勝者へ）。showdown: 役を比べる */
function award(t: HeTable, now: number, showdown: boolean): void {
  t.toAct = null;
  const players = t.seats.map((s, i) => ({ s, i })).filter((x): x is { s: HeSeat; i: number } => !!x.s && x.s.committed > 0);
  const contenders = players.filter((x) => inHand(x.s));
  const scores = new Map<number, number>();
  if (showdown && contenders.length > 1) {
    for (const x of contenders) {
      const b = heBest([...x.s.hole, ...t.board]);
      scores.set(x.i, b.score);
      x.s.handName = b.name;
      x.s.shown = true;
    }
  }
  // 出した額の段ごとにポットを作る
  const levels = [...new Set(players.map((x) => x.s.committed))].sort((a, b) => a - b);
  let prev = 0;
  const wonBy = new Map<number, number>();
  for (const lv of levels) {
    const share = players.filter((x) => x.s.committed >= lv).length;
    const amount = (lv - prev) * share;
    prev = lv;
    if (amount <= 0) continue;
    let eligible = contenders.filter((x) => x.s.committed >= lv);
    // 残った人がだれもこの段まで出していない（降りた人の分だけ）: 一番多く出した残った人へ
    if (eligible.length === 0) {
      const top = Math.max(...contenders.map((x) => x.s.committed));
      eligible = contenders.filter((x) => x.s.committed === top);
    }
    if (eligible.length === 0) continue;
    let winners = eligible;
    if (scores.size > 0) {
      const top = Math.max(...eligible.map((x) => scores.get(x.i) ?? -1));
      winners = eligible.filter((x) => (scores.get(x.i) ?? -1) === top);
    }
    // 端数はボタンの左から近い勝者へ
    const n = t.seats.length;
    const ordered = [...winners].sort((a, b) => ((a.i - t.button + n) % n || n) - ((b.i - t.button + n) % n || n));
    const each = Math.floor(amount / winners.length);
    let rest = amount - each * winners.length;
    for (const w of ordered) {
      const got = each + (rest > 0 ? 1 : 0);
      if (rest > 0) rest--;
      wonBy.set(w.i, (wonBy.get(w.i) ?? 0) + got);
    }
  }
  for (const [i, amt] of wonBy) {
    const s = t.seats[i]!;
    s.stack += amt;
    s.won = amt;
    t.log.push(`${s.name}: ${amt.toLocaleString('ja-JP')} 円分のチップを取った${s.handName ? `（${s.handName}）` : ''}`);
  }
  for (const s of t.seats) if (s) s.bet = 0;
  t.phase = 'showdown';
  t.deadline = now + HOLDEM.showSec * 1000;
}

/**
 * 時間を進める（地下のサーバーが 0.25 秒ごとに呼ぶ）。時間切れはチェック（できなければフォールド）。
 * 手の終わりのあと、席を立つ人・戻らない人・チップのない人を立たせ、2 人以上いれば次の手
 */
export function heTick(t: HeTable, now: number, rand: Rand): boolean {
  switch (t.phase) {
    case 'waiting': {
      dropAway(t, now);
      if (now >= t.deadline && ready(t).length >= 2) {
        startHand(t, now, rand);
        return true;
      }
      return false;
    }
    case 'showdown':
      if (now >= t.deadline) {
        for (let i = 0; i < t.seats.length; i++) {
          const s = t.seats[i];
          if (!s) continue;
          s.inHand = false;
          if (s.leaving) standUp(t, i, `leave${t.hand}`);
        }
        dropAway(t, now);
        t.phase = 'waiting';
        t.deadline = now + HOLDEM.gapSec * 1000;
        return true;
      }
      return false;
    default:
      if (t.toAct !== null && now >= t.deadline) {
        const s = t.seats[t.toAct]!;
        const o = heOptions(t, s.pid);
        heAct(t, s.pid, o?.canCheck ? 'check' : 'fold', now);
        return true;
      }
      return false;
  }
}

function dropAway(t: HeTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (s && !s.inHand && s.awaySince !== null && now - s.awaySince >= HOLDEM.awaySec * 1000) standUp(t, i, `away${t.hand}`);
  }
}

/** 戻し終わった（地下のサーバーが会社のお金に入れたあと） */
export function heCashoutsDone(t: HeTable, keys: readonly string[]): void {
  t.cashouts = t.cashouts.filter((c) => !keys.includes(c.key));
}

/**
 * 手の途中でサーバーが止まったとき: 手を中止し、出したチップを持ち主に戻す（手の前の状態に戻す）。席はそのまま
 */
export function heAbort(t: HeTable, now: number): void {
  if (t.phase === 'waiting' || t.phase === 'showdown') return;
  for (const s of t.seats) {
    if (!s) continue;
    s.stack += s.committed;
    Object.assign(s, { inHand: false, folded: false, allIn: false, bet: 0, committed: 0, hole: [], acted: false, noRaise: false });
  }
  t.board = [];
  t.toAct = null;
  t.phase = 'waiting';
  t.deadline = now;
  t.log = ['この手は中止になりました（出したチップは戻しました）'];
}

/** すべての席を立たせる（サーバーを閉じるとき）。チップを戻す指示を cashouts に入れる */
export function heCloseAll(t: HeTable, now: number): void {
  heAbort(t, now);
  for (let i = 0; i < t.seats.length; i++) standUp(t, i, `close${t.hand}`);
}

/** 画面に出す形（その人のホールカードと、ショーダウンで見せたものだけ） */
export interface HeView {
  id: string;
  game: 'holdem';
  sb: number;
  bb: number;
  minBuyIn: number;
  phase: HePhase;
  deadline: number;
  board: number[];
  pot: number;
  button: number;
  toAct: number | null;
  currentBet: number;
  seats: ({ pid: string; name: string; stack: number; inHand: boolean; folded: boolean; allIn: boolean; bet: number; committed: number; hole: (number | null)[]; away: boolean; leaving: boolean; won: number; handName: string | null; act: HeActLabel | null; blind: 'sb' | 'bb' | null } | null)[];
  /** 見ている人の操作の範囲（その人の番のとき） */
  options: ReturnType<typeof heOptions>;
  /** 見ている人の今の役（ホールカードとボード。手に入っていなければ null） */
  myHand: string | null;
  log: string[];
  hand: number;
}

export function heView(t: HeTable, viewer: string | null): HeView {
  return {
    id: t.id,
    game: 'holdem',
    sb: t.sb,
    bb: t.bb,
    minBuyIn: heMinBuyIn(t),
    phase: t.phase,
    deadline: t.deadline,
    board: [...t.board],
    pot: pot(t),
    button: t.button,
    toAct: t.toAct,
    currentBet: t.currentBet,
    seats: t.seats.map((s, i) =>
      s
        ? {
            pid: s.pid,
            name: s.name,
            stack: s.stack,
            inHand: s.inHand,
            folded: s.folded,
            allIn: s.allIn,
            bet: s.bet,
            committed: s.committed,
            hole: s.hole.map((c) => (s.pid === viewer || (s.shown && !s.folded) ? c : null)),
            away: s.awaySince !== null,
            leaving: s.leaving,
            won: s.won,
            handName: s.shown ? s.handName : null,
            act: s.lastAct ?? null,
            blind: t.phase !== 'waiting' && s.inHand ? (i === t.sbSeat ? 'sb' : i === t.bbSeat ? 'bb' : null) : null,
          }
        : null,
    ),
    options: viewer ? heOptions(t, viewer) : null,
    myHand: myHandName(t, viewer),
    log: [...t.log],
    hand: t.hand,
  };
}

/** 見ている人の今の役（プリフロップは 2 枚でペアかどうか） */
function myHandName(t: HeTable, viewer: string | null): string | null {
  const s = viewer ? t.seats[heSeatOf(t, viewer)] : null;
  if (!s || !s.inHand || s.folded || s.hole.length < 2) return null;
  const cards = [...s.hole, ...t.board];
  if (cards.length < 5) return s.hole[0]! % 13 === s.hole[1]! % 13 ? HAND_NAMES[1]! : HAND_NAMES[0]!;
  return heBest(cards).name;
}
