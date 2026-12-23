// 地下 2 階のニム零式（2026-12-23。計画 docs/NIM_ZERO_PLAN.md。オーナーの設計書と質問への回答）。
//
// ■ 決まり
//   ・4 人固定・3 ラウンド固定。0・1・2・3 が 10 枚ずつの 40 枚を毎ラウンド切り直し、4 枚ずつ配る（残りの 24 枚は使わない）
//   ・1 ラウンドは「配る → 賭ける → 額が決まる（全員分を 1 回で引く）→ 1 枚ずつ出す → 決済」。場の合計を 10 以上にした人が負け
//   ・参加費 ¥10,000,000 を全員が最初に出す。最初の人から時計回りに RAISE（上乗せ。¥1,000,000 単位）・CALL（同意）・FOLD（降りる）。
//     RAISE は 1 ラウンドに全員合わせて 4 回まで、額は残っている人の中でいちばん低い上限まで
//   ・FOLD した人は出した分を失い（賞金に入る）、札は出さず、手札は伏せたまま。残りが 1 人になったらその人の勝ち
//   ・出し切っても 10 に届かなければ引き分け（残った人に返し、FOLD した人の分は残った人で等分）
//   ・1 ラウンド目の最初の人は抽選、次のラウンドから時計回りに 1 人ずつ移る。賭けも札も同じ人から（FOLD していれば次の残っている人）
//   ・持ち時間は 30 秒。賭けの時間切れは FOLD、札の時間切れはサーバーが手札から無作為に 1 枚
//   ・切れた人は 30 秒待つ。戻らない人・席を立った人は、残りのラウンドも参加費を払って自動で FOLD（札の番なら自動で 1 枚）。
//     途中で戻れば続きから。席は対局が終わるまで残る
// ■ お金
//   賭けている間は額だけを持ち、締め（closing）で市場の会社から全員分を 1 回で引く（地下のサーバー）。引けたことを受け取ってから札の番に進む
//   （ロックと対戦の開始が 1 つの処理）。払いは payouts（鍵つきで一度だけ）。払い終わるまで次のラウンドに進まない（prep で待つ）
// ■ 秘密
//   手札・上限・所持金・ツケは本人の様子にだけ入れる（nzView）。山と封印の種はだれにも送らない
// ■ 封印（シャッフルの証明）
//   配る前に 40 枚を 1 枚ずつ封印し、まとめたハッシュ（root）を見せる。終わったら、場に出た札と自分の手札の鍵だけを渡す（nzProof・nzVerify）
// この決まりは純粋な関数（乱数・対局の番号は引数）。

import { sha256 } from '../sha256';
import type { BjMoney, Rand } from './blackjack';

export const NZ = {
  seats: 4,
  rounds: 3,
  /** 札の数字は 0〜3、それぞれ 10 枚 */
  values: 4,
  copies: 10,
  deck: 40,
  hand: 4,
  /** 合計がこの数以上になったら負け */
  bust: 10,
  /** 参加費（1 ラウンド） */
  ante: 10_000_000,
  /** 上乗せの単位 */
  unit: 1_000_000,
  /** RAISE の回数（1 ラウンドに全員合わせて） */
  raises: 4,
  /** 4 人そろってから始まるまで */
  matchedMs: 8_000,
  /** 手札を確かめる時間（1 ラウンド目は最初の人の抽選を足す） */
  dealMs: 7_000,
  lotteryMs: 3_000,
  turnMs: 30_000,
  /** 切れた人を待つ時間 */
  graceMs: 30_000,
  /** 切れて戻った人に残す時間（1 回の番に 1 度だけ） */
  backMs: 10_000,
  /** いない人の番を自動で進めるまで */
  autoMs: 1_500,
  /** 賭け金が決まってから最初の札までの演出 */
  introMs: 3_000,
  /** 合計が 10 以上になったあとの演出 */
  fallMs: 4_500,
  resultMs: 12_000,
  finalMs: 60_000,
  /** 待っている間に切れた人を立たせるまで */
  awayMs: 60_000,
} as const;

/**
 * idle: だれもいない、lobby: 4 人そろうのを待つ（deadline があれば数えている）、prep: 上限を調べる（市場へ）、deal: 手札を確かめる、
 * bet: 賭ける、closing: 全員分を引く（市場へ）、play: 札を出す、fall: 決着の演出、result: ラウンドの結果、final: 総合結果
 */
export type NzPhase = 'idle' | 'lobby' | 'prep' | 'deal' | 'bet' | 'closing' | 'play' | 'fall' | 'result' | 'final';

/** p は山の位置（封印の番号。札 1 枚ごとに違う）、v は数字 */
export interface NzCard {
  p: number;
  v: number;
}

export type NzAct = 'raise' | 'call' | 'fold';

export interface NzSeat {
  pid: string;
  name: string;
  awaySince: number | null;
  /** 席を立った（地下から出た）。対局が終わるまで席は残り、座り直せば続きから */
  leaving: boolean;
  /** 総合結果で「もう一度」を押した */
  again: boolean;
  /** このラウンドに入っている（参加費を出せない人は休み） */
  inRound: boolean;
  hand: NzCard[];
  /** 出すと決めた額（参加費を含む） */
  bet: number;
  /** 市場で実際に引けた額と、そのうちツケ */
  paid: number;
  owed: number;
  fold: boolean;
  /** 締めで足りずに失格（FOLD と同じ扱い） */
  out: boolean;
  /** いまの最高額に答えた */
  acted: boolean;
  act: NzAct | null;
  /** 1 ラウンドに出せる上限と、そのうち使える所持金（ラウンドの前に市場で調べる） */
  limit: number;
  cash: number;
}

export interface NzPlay {
  s: number;
  p: number;
  v: number;
  /** サーバーが代わりに出した */
  auto: boolean;
}

export interface NzBet {
  s: number;
  a: NzAct;
  /** その人の額（操作のあと） */
  to: number;
  auto: boolean;
}

/** bust: 10 以上にした人の負け、draw: 出し切って引き分け、sole: 残り 1 人になった、void: 全員が失格（返した） */
export type NzEnd = 'bust' | 'draw' | 'sole' | 'void';

export interface NzRow {
  seat: number;
  pid: string;
  name: string;
  /** このラウンドを休んだ（参加費を出せなかった） */
  sat: boolean;
  paid: number;
  owed: number;
  fold: boolean;
  out: boolean;
  /** 勝ち（引き分けで残った人は false） */
  win: boolean;
  /** 戻った額（自分の分 ＋ 賞金の分け前） */
  won: number;
  net: number;
}

/** 1 ラウンドの記録（操作の順番も残す） */
export interface NzRound {
  n: number;
  first: number;
  root: string;
  end: NzEnd;
  loser: number;
  total: number;
  /** 全員の拠出金の合計と、そのうち賞金（負けた人と FOLD した人の分） */
  pot: number;
  prize: number;
  bets: NzBet[];
  plays: NzPlay[];
  rows: NzRow[];
}

/** 検証のために覚えておくもの（サーバーの中だけ） */
export interface NzSeal {
  n: number;
  root: string;
  deck: number[];
  seed: string;
  /** 配った人（位置 p の札は dealt[p % 人数]。人数 × 4 枚まで） */
  dealt: string[];
}

export interface NzTable {
  id: string;
  ante: number;
  phase: NzPhase;
  /** 対局の ID（始まったときに決まる）と、この台で何回目の対局か */
  match: string | null;
  no: number;
  /** 1〜3 */
  round: number;
  /** 操作の通し番号（番が変わるたびに増える。違う番号の操作は断る） */
  seq: number;
  seats: (NzSeat | null)[];
  /** この対局の 4 人（席の順。途中でいなくなっても残す） */
  players: { pid: string; name: string }[];
  /** 山と封印の種（済んだラウンドの分も。検証に使う） */
  seals: NzSeal[];
  root: string;
  /** 1 ラウンド目の最初の人と、このラウンドの最初の人 */
  lead: number;
  first: number;
  turn: number;
  /** この番で切断のために時間を延ばした: 0 まだ・1 切れている・2 戻った */
  grace: 0 | 1 | 2;
  raises: number;
  top: number;
  total: number;
  bets: NzBet[];
  plays: NzPlay[];
  loser: number;
  startAt: number;
  deadline: number;
  chargeKey: string | null;
  charged: boolean;
  rounds: NzRound[];
  /** 残りのラウンドを中止した理由 */
  cancelled: string | null;
  payouts: BjMoney[];
  log: string[];
}

export function nzNewTable(id: string, ante: number = NZ.ante): NzTable {
  return {
    id,
    ante,
    phase: 'idle',
    match: null,
    no: 0,
    round: 0,
    seq: 0,
    seats: Array.from({ length: NZ.seats }, () => null),
    players: [],
    seals: [],
    root: '',
    lead: 0,
    first: 0,
    turn: -1,
    grace: 0,
    raises: 0,
    top: 0,
    total: 0,
    bets: [],
    plays: [],
    loser: -1,
    startAt: 0,
    deadline: 0,
    chargeKey: null,
    charged: false,
    rounds: [],
    cancelled: null,
    payouts: [],
    log: [],
  };
}

const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

function push(t: NzTable, line: string): void {
  t.log = [...t.log, line].slice(-8);
}

export function nzSeatOf(t: NzTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

/** 対局の途中（席を立っても席が残る段階） */
export function nzPlaying(t: NzTable): boolean {
  return t.phase !== 'idle' && t.phase !== 'lobby' && t.phase !== 'final';
}

/** この人は対局の途中（ほかのお金の使い方・取引を止める） */
export function nzLocked(t: NzTable, pid: string): boolean {
  return nzPlaying(t) && nzSeatOf(t, pid) >= 0;
}

/** このラウンドに残っている席（FOLD・失格・休みでない） */
export function nzLive(t: NzTable): number[] {
  return t.seats.flatMap((s, i) => (s?.inRound && !s.fold ? [i] : []));
}

/** もういない人（席を立った・切れて 30 秒たった） */
export function nzGone(s: NzSeat, now: number): boolean {
  return s.leaving || (s.awaySince !== null && now - s.awaySince >= NZ.graceMs);
}

/** RAISE できる最高の額（残っている人の中でいちばん低い上限。単位で切り捨て） */
export function nzCap(t: NzTable): number {
  const live = nzLive(t);
  if (live.length === 0) return 0;
  const low = Math.min(...live.map((i) => t.seats[i]!.limit));
  return Math.floor(low / NZ.unit) * NZ.unit;
}

/** from の次から時計回りに、ok な席（なければ −1） */
function nextSeat(t: NzTable, from: number, ok: (i: number) => boolean): number {
  for (let k = 1; k <= t.seats.length; k++) {
    const i = (from + k) % t.seats.length;
    if (ok(i)) return i;
  }
  return -1;
}

// ───────────────────────── 席 ─────────────────────────

/** 1 対局に要る額（3 ラウンド分の参加費） */
export const nzNeed = (t: Pick<NzTable, 'ante'>) => t.ante * NZ.rounds;

/** 座れないなら理由（limit は市場で確かめた、1 ラウンドに出せる上限） */
export function nzSitProblem(t: NzTable, pid: string, limit: number): string | null {
  const i = nzSeatOf(t, pid);
  if (i >= 0) return t.seats[i]!.leaving ? null : 'もう座っています';
  if (nzPlaying(t)) return '対局中です。観戦してお待ちください';
  if (t.phase === 'final') return '前の対局の結果を出しています。少しあとでお座りください';
  if (t.seats.every((s) => s)) return '満席です';
  if (limit < nzNeed(t)) return `3 ラウンド分の参加費 ${yen(nzNeed(t))} を出せません（所持金と純資産の範囲を超えます）`;
  return null;
}

/** 座る。対局の途中で席を立った人は、自分の席に戻って続きから */
export function nzSit(t: NzTable, pid: string, name: string, limit: number, now: number): { seat: number; back?: true } | { error: string } {
  const bad = nzSitProblem(t, pid, limit);
  if (bad) return { error: bad };
  const had = nzSeatOf(t, pid);
  if (had >= 0) {
    const s = t.seats[had]!;
    s.leaving = false;
    s.awaySince = null;
    s.name = name;
    if (t.turn === had) giveBack(t, now);
    push(t, `${name} が席に戻りました`);
    return { seat: had, back: true };
  }
  const i = t.seats.findIndex((s) => !s);
  t.seats[i] = {
    pid,
    name,
    awaySince: null,
    leaving: false,
    again: false,
    inRound: false,
    hand: [],
    bet: 0,
    paid: 0,
    owed: 0,
    fold: false,
    out: false,
    acted: false,
    act: null,
    limit,
    cash: 0,
  };
  if (t.phase === 'idle') {
    t.phase = 'lobby';
    t.startAt = now;
    t.deadline = 0;
    t.log = [];
  }
  push(t, `${name} が席に着きました`);
  lobbyClock(t, now);
  return { seat: i };
}

/** 席を立つ（地下から出るときも）。対局の途中なら席は残り、自動で進める */
export function nzStand(t: NzTable, pid: string, now: number): void {
  const i = nzSeatOf(t, pid);
  if (i < 0) return;
  const s = t.seats[i]!;
  if (nzPlaying(t)) {
    if (s.leaving) return;
    s.leaving = true;
    push(t, `${s.name} が席を立ちました（戻るまで自動で進みます）`);
    if (t.turn === i) t.deadline = Math.min(t.deadline, Math.max(now, introEnd(t)) + NZ.autoMs);
    return;
  }
  t.seats[i] = null;
  if (t.seats.every((x) => !x)) return toIdle(t);
  if (t.phase === 'lobby') {
    push(t, `${s.name} が席を立ちました`);
    lobbyClock(t, now);
  } else finalOver(t, now);
}

/** この番の演出が終わる時刻（最初の札の前だけ、賭け金が決まった演出がある） */
const introEnd = (t: NzTable) => t.startAt + (t.phase === 'play' && t.plays.length === 0 ? NZ.introMs : 0);

/** 切れた・戻った */
export function nzAway(t: NzTable, pid: string, away: boolean, now: number): void {
  const i = nzSeatOf(t, pid);
  const s = t.seats[i];
  if (!s) return;
  s.awaySince = away ? (s.awaySince ?? now) : null;
  if (t.phase === 'lobby') lobbyClock(t, now);
  if (t.turn !== i || s.leaving) return;
  if (away && t.grace === 0) {
    // 自分の番で切れた: 30 秒は待つ（1 回の番に 1 度だけ延ばす）
    t.grace = 1;
    t.deadline = Math.max(t.deadline, now + NZ.graceMs);
  } else if (!away) giveBack(t, now);
}

/** 番の途中で戻った人に、考える時間を少し残す（1 回の番に 1 度だけ） */
function giveBack(t: NzTable, now: number): void {
  if (t.grace === 2) return;
  t.grace = 2;
  t.deadline = Math.max(t.deadline, now + NZ.backMs);
}

function toIdle(t: NzTable): void {
  resetRound(t);
  t.phase = 'idle';
  t.deadline = 0;
  t.round = 0;
  t.log = [];
}

/** 4 人そろって、だれも切れていなければ数え始める */
function lobbyClock(t: NzTable, now: number): void {
  const ready = t.seats.every((s) => s && s.awaySince === null);
  if (!ready) t.deadline = 0;
  else if (t.deadline === 0) {
    t.startAt = now;
    t.deadline = now + NZ.matchedMs;
    push(t, '4 人そろいました。まもなく始まります');
  }
}

// ───────────────────────── 対局・ラウンドの始まり ─────────────────────────

function resetRound(t: NzTable): void {
  t.root = '';
  t.turn = -1;
  t.grace = 0;
  t.raises = 0;
  t.top = 0;
  t.total = 0;
  t.bets = [];
  t.plays = [];
  t.loser = -1;
  t.chargeKey = null;
  t.charged = false;
  for (const s of t.seats) {
    if (!s) continue;
    s.inRound = false;
    s.hand = [];
    s.bet = 0;
    s.paid = 0;
    s.owed = 0;
    s.fold = false;
    s.out = false;
    s.acted = false;
    s.act = null;
  }
}

function startMatch(t: NzTable, now: number, rand: Rand, id: string): void {
  t.no += 1;
  t.match = `${t.id}:${id}`;
  t.players = t.seats.map((s) => ({ pid: s!.pid, name: s!.name }));
  t.rounds = [];
  t.seals = [];
  t.cancelled = null;
  t.lead = rand(NZ.seats);
  t.log = ['対局が始まりました（3 ラウンド）'];
  for (const s of t.seats) s!.again = false;
  toPrep(t, 1, now);
}

function toPrep(t: NzTable, round: number, now: number): void {
  resetRound(t);
  t.round = round;
  t.first = (t.lead + round - 1) % NZ.seats;
  t.phase = 'prep';
  t.startAt = now;
  t.deadline = 0;
}

/** 40 枚を切る（Fisher–Yates。乱数は暗号のもの） */
export function nzShuffle(rand: Rand): number[] {
  const deck = Array.from({ length: NZ.deck }, (_, i) => i % NZ.values);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}

/** 前のラウンドの決済が済んで、上限を調べてよい（地下のサーバーが市場に聞く） */
export function nzPrepReady(t: NzTable): boolean {
  return t.phase === 'prep' && t.payouts.length === 0;
}

/** 市場で調べた上限（出せない人は limit 0）を入れて配る。参加費を出せる人が 2 人いない・全員がいなくなったなら、残りのラウンドを中止 */
export function nzPrepared(t: NzTable, rows: readonly { pid: string; limit: number; cash: number }[], now: number, rand: Rand): void {
  if (t.phase !== 'prep') return;
  for (const s of t.seats) {
    if (!s) continue;
    const r = rows.find((x) => x.pid === s.pid);
    s.limit = r?.limit ?? 0;
    s.cash = r?.cash ?? 0;
    s.inRound = s.limit >= t.ante;
  }
  const ins = nzLive(t);
  if (t.seats.every((s) => !s || nzGone(s, now))) return cancel(t, 'だれも席にいないので、残りのラウンドを中止しました', now);
  if (ins.length < 2) return cancel(t, '参加費を出せる人が 2 人いないので、残りのラウンドを中止しました', now);
  if (!t.seats[t.first]?.inRound) t.first = nextSeat(t, t.first, (i) => !!t.seats[i]?.inRound);
  // 封印してから配る
  const deck = nzShuffle(rand);
  const seed = Array.from({ length: 32 }, () => rand(256).toString(16).padStart(2, '0')).join('');
  t.root = nzRoot(nzSeals(t.match ?? '', t.round, deck, seed));
  const order = ins.map((_, k) => ins[(ins.indexOf(t.first) + k) % ins.length]!);
  order.forEach((i, k) => {
    const s = t.seats[i]!;
    s.bet = t.ante;
    s.hand = Array.from({ length: NZ.hand }, (_, c) => ({ p: k + c * order.length, v: deck[k + c * order.length]! }));
  });
  t.seals = [...t.seals.filter((x) => x.n !== t.round), { n: t.round, root: t.root, deck, seed, dealt: order.map((i) => t.seats[i]!.pid) }];
  t.top = t.ante;
  t.phase = 'deal';
  t.startAt = now;
  t.deadline = now + NZ.dealMs + (t.round === 1 ? NZ.lotteryMs : 0);
  push(t, `ラウンド ${t.round}: ${t.seats[t.first]!.name} から`);
  for (const s of t.seats) if (s && !s.inRound) push(t, `${s.name} は参加費を出せないので、このラウンドを休みます`);
}

function cancel(t: NzTable, why: string, now: number): void {
  resetRound(t);
  t.cancelled = why;
  push(t, why);
  toFinal(t, now);
}

function setTurn(t: NzTable, i: number, now: number, extra = 0): void {
  t.turn = i;
  t.grace = 0;
  t.seq += 1;
  t.startAt = now;
  t.deadline = now + extra + (nzGone(t.seats[i]!, now) ? NZ.autoMs : NZ.turnMs);
}

// ───────────────────────── 賭ける ─────────────────────────

/** その操作ができないなら理由（番・通し番号） */
function turnProblem(t: NzTable, pid: string, phase: 'bet' | 'play', seq: number): string | null {
  if (t.phase !== phase) return phase === 'bet' ? '今は賭けられません' : '今は札を出せません';
  if (nzSeatOf(t, pid) !== t.turn) return 'あなたの番ではありません';
  if (seq !== t.seq) return 'もう受け付けた操作です';
  return null;
}

export function nzRaiseProblem(t: NzTable, to: number): string | null {
  if (t.raises >= NZ.raises) return `RAISE は 1 ラウンドに ${NZ.raises} 回までです`;
  if (!Number.isInteger(to) || to % NZ.unit !== 0) return `上乗せは ${yen(NZ.unit)} 単位です`;
  if (to <= t.top) return `今の最高額 ${yen(t.top)} を超える額にしてください`;
  if (to > nzCap(t)) return '残っている全員が払える額を超えています';
  return null;
}

export function nzBet(t: NzTable, pid: string, a: NzAct, to: number | undefined, seq: number, now: number): string | null {
  const bad = turnProblem(t, pid, 'bet', seq);
  if (bad) return bad;
  if (a === 'raise') {
    const why = nzRaiseProblem(t, to ?? 0);
    if (why) return why;
  } else if (a !== 'call' && a !== 'fold') return '操作が不正です';
  putBet(t, t.turn, a, to ?? 0, false, now);
  return null;
}

function putBet(t: NzTable, i: number, a: NzAct, to: number, auto: boolean, now: number): void {
  const s = t.seats[i]!;
  s.act = a;
  s.acted = true;
  if (a === 'raise') {
    t.raises += 1;
    t.top = to;
    s.bet = to;
    // ほかの残っている人は、もう一度答える
    for (const k of nzLive(t)) if (k !== i) t.seats[k]!.acted = false;
  } else if (a === 'call') s.bet = t.top;
  else s.fold = true;
  t.bets.push({ s: i, a, to: s.bet, auto });
  push(t, a === 'raise' ? `${s.name}: RAISE ${yen(to)}` : a === 'call' ? `${s.name}: CALL ${yen(t.top)}` : `${s.name}: FOLD${auto ? '（自動）' : ''}`);
  const next = nzLive(t).length < 2 ? -1 : nextSeat(t, i, (k) => !!t.seats[k]?.inRound && !t.seats[k]!.fold && !t.seats[k]!.acted);
  if (next >= 0) return setTurn(t, next, now);
  t.phase = 'closing';
  t.turn = -1;
  t.seq += 1;
  t.startAt = now;
  t.deadline = 0;
}

// ───────────────────────── 締め（市場からお金を引く） ─────────────────────────

/** 引く額（FOLD した人の分も。拠出金はここで一度だけ動く） */
export function nzCharges(t: NzTable): { pid: string; amount: number }[] {
  return t.seats.flatMap((s) => (s?.inRound ? [{ pid: s.pid, amount: s.bet }] : []));
}

/** 市場が引いた額を入れて、札の番へ進む。途中で資産が減って足りない人は失格（引けた分は賞金に入る） */
export function nzCharged(t: NzTable, rows: readonly { pid: string; paid: number; owed: number }[], now: number): void {
  if (t.phase !== 'closing' || t.charged) return;
  t.charged = true;
  for (const s of t.seats) {
    if (!s?.inRound) continue;
    const r = rows.find((x) => x.pid === s.pid);
    s.paid = r?.paid ?? 0;
    s.owed = r?.owed ?? 0;
    if (s.paid < s.bet && !s.fold) {
      s.fold = true;
      s.out = true;
      push(t, `${s.name} は拠出金が足りず失格`);
    }
  }
  const live = nzLive(t);
  if (live.length < 2) return settle(t, live.length === 1 ? 'sole' : 'void', now);
  t.phase = 'play';
  const start = live.includes(t.first) ? t.first : nextSeat(t, t.first, (i) => live.includes(i));
  setTurn(t, start, now, NZ.introMs);
  push(t, `賭け金が決まりました（${yen(pot(t))}）`);
}

const pot = (t: NzTable) => t.seats.reduce((a, s) => a + (s?.inRound ? (t.charged ? s.paid : s.bet) : 0), 0);

// ───────────────────────── 札を出す ─────────────────────────

/** p は手札の山の位置（札 1 枚ごとに違う） */
export function nzPlay(t: NzTable, pid: string, p: number, seq: number, now: number): string | null {
  const bad = turnProblem(t, pid, 'play', seq);
  if (bad) return bad;
  const k = t.seats[t.turn]!.hand.findIndex((c) => c.p === p);
  if (k < 0) return 'その札は手札にありません';
  putCard(t, t.turn, k, false, now);
  return null;
}

function putCard(t: NzTable, i: number, k: number, auto: boolean, now: number): void {
  const s = t.seats[i]!;
  const c = s.hand[k]!;
  s.hand = s.hand.filter((_, j) => j !== k);
  t.total += c.v;
  t.plays.push({ s: i, p: c.p, v: c.v, auto });
  if (t.total >= NZ.bust) {
    t.loser = i;
    push(t, `${s.name} が ${c.v} を出して合計 ${t.total}: 敗北`);
    return toFall(t, now);
  }
  const next = nextSeat(t, i, (j) => !!t.seats[j]?.inRound && !t.seats[j]!.fold && t.seats[j]!.hand.length > 0);
  if (next >= 0) return setTurn(t, next, now);
  push(t, `全員が出し切って合計 ${t.total}: 引き分け`);
  toFall(t, now);
}

function toFall(t: NzTable, now: number): void {
  t.phase = 'fall';
  t.turn = -1;
  t.seq += 1;
  t.startAt = now;
  t.deadline = now + NZ.fallMs;
}

// ───────────────────────── 決済 ─────────────────────────

/** ラウンドの払いの鍵のもと（対局とラウンドごとに 1 つ） */
export const nzKey = (t: Pick<NzTable, 'match' | 'round'>) => `nz:${t.match}:${t.round}`;

function settle(t: NzTable, end: NzEnd, now: number): void {
  const ins = t.seats.flatMap((s, i) => (s?.inRound ? [i] : []));
  const live = nzLive(t);
  const keep = end === 'void' ? ins : live.filter((i) => i !== t.loser);
  const prize = ins.filter((i) => !keep.includes(i)).reduce((a, i) => a + t.seats[i]!.paid, 0);
  const each = keep.length > 0 ? Math.floor(prize / keep.length) : 0;
  let rest = prize - each * keep.length;
  const won = new Map<number, number>();
  // 割り切れない分は、最初の人から時計回りに 1 円ずつ
  for (let k = 0; k < NZ.seats; k++) {
    const i = (t.first + k) % NZ.seats;
    if (!keep.includes(i)) continue;
    const add = rest > 0 ? 1 : 0;
    rest -= add;
    won.set(i, t.seats[i]!.paid + each + add);
  }
  const why = end === 'void' ? '勝負の中止（拠出金を返す）' : end === 'draw' ? '引き分け（拠出金の返却と FOLD の分配）' : '勝ち（拠出金の返却と賞金）';
  for (const [i, amount] of won) {
    const s = t.seats[i]!;
    if (amount > 0) t.payouts.push({ key: `${nzKey(t)}:pay:${s.pid}`, pid: s.pid, amount, memo: `ニム零式: ラウンド ${t.round} ${why}` });
  }
  t.rounds.push({
    n: t.round,
    first: t.first,
    root: t.root,
    end,
    loser: t.loser,
    total: t.total,
    pot: pot(t),
    prize,
    bets: t.bets,
    plays: t.plays,
    rows: t.seats.flatMap((s, i) => {
      if (!s) return [];
      const back = won.get(i) ?? 0;
      return [{ seat: i, pid: s.pid, name: s.name, sat: !s.inRound, paid: s.paid, owed: s.owed, fold: s.fold && !s.out, out: s.out, win: (end === 'bust' || end === 'sole') && keep.includes(i), won: back, net: back - s.paid }];
    }),
  });
  if (end === 'sole') push(t, `残り 1 人: ${t.seats[keep[0]!]!.name} の勝ち（賞金 ${yen(prize)}）`);
  else if (end === 'bust') push(t, `賞金 ${yen(prize)} を ${keep.length} 人で分けます`);
  t.phase = 'result';
  t.turn = -1;
  t.startAt = now;
  t.deadline = now + NZ.resultMs;
}

/** 今のラウンドの結果（結果の段階だけ） */
export function nzResult(t: NzTable): NzRound | null {
  return t.phase === 'result' ? (t.rounds.find((r) => r.n === t.round) ?? null) : null;
}

function toFinal(t: NzTable, now: number): void {
  t.phase = 'final';
  t.turn = -1;
  t.startAt = now;
  t.deadline = now + NZ.finalMs;
  // 席を立ったままの人は、ここで席を空ける（結果の表には残る）
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (!s) continue;
    s.again = false;
    if (s.leaving) t.seats[i] = null;
  }
  if (t.seats.every((s) => !s)) toIdle(t);
}

/** 総合結果: もう一度（limit は市場で確かめた上限）・取り消す */
export function nzAgain(t: NzTable, pid: string, on: boolean, limit: number, now: number): string | null {
  const s = t.seats[nzSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'final') return '今は選べません';
  if (on && limit < nzNeed(t)) return `3 ラウンド分の参加費 ${yen(nzNeed(t))} を出せません（所持金と純資産の範囲を超えます）`;
  s.again = on;
  if (on) s.limit = limit;
  finalOver(t, now);
  return null;
}

/** 総合結果: 残っている全員が「もう一度」なら、すぐ次の待つ段階へ */
function finalOver(t: NzTable, now: number): void {
  if (t.phase === 'final' && t.seats.every((s) => !s || s.again)) toLobby(t, now);
}

function toLobby(t: NzTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) if (t.seats[i] && !t.seats[i]!.again) t.seats[i] = null;
  if (t.seats.every((s) => !s)) return toIdle(t);
  resetRound(t);
  t.phase = 'lobby';
  t.round = 0;
  t.startAt = now;
  t.deadline = 0;
  t.log = [];
  for (const s of t.seats) if (s) s.again = false;
  lobbyClock(t, now);
}

// ───────────────────────── 時間で進める ─────────────────────────

/** 時間で進める。変わったら true（prep と closing は地下のサーバーが市場の返事で進める）。uid は対局の ID に使う二度と出ない文字列 */
export function nzTick(t: NzTable, now: number, rand: Rand, uid: () => string): boolean {
  let changed = false;
  if (t.phase === 'lobby') {
    for (const s of [...t.seats]) {
      if (s && s.awaySince !== null && now - s.awaySince >= NZ.awayMs) {
        nzStand(t, s.pid, now);
        changed = true;
      }
    }
    if ((t.phase as NzPhase) !== 'lobby') return changed;
  }
  if (t.phase === 'idle' || t.phase === 'prep' || t.phase === 'closing' || t.deadline === 0) return changed;
  const who = t.seats[t.turn];
  // 番の人が切れて 30 秒たった・席を立っていれば、持ち時間を待たずに自動で進める（賭け金が決まった演出の間は待つ）
  const auto = !!who && nzGone(who, now) && now >= introEnd(t) + NZ.autoMs;
  if (now < t.deadline && !auto) return changed;
  switch (t.phase) {
    case 'lobby':
      startMatch(t, now, rand, uid());
      break;
    case 'deal':
      t.phase = 'bet';
      setTurn(t, t.first, now);
      break;
    case 'bet':
      putBet(t, t.turn, 'fold', 0, true, now);
      break;
    case 'play':
      putCard(t, t.turn, rand(t.seats[t.turn]!.hand.length), true, now);
      break;
    case 'fall':
      settle(t, t.loser >= 0 ? 'bust' : 'draw', now);
      break;
    case 'result':
      if (t.round < NZ.rounds) toPrep(t, t.round + 1, now);
      else toFinal(t, now);
      break;
    case 'final':
      toLobby(t, now);
      break;
  }
  return true;
}

/** 入れ終わったお金を消す */
export function nzPayoutsDone(t: NzTable, keys: readonly string[]): void {
  t.payouts = t.payouts.filter((p) => !keys.includes(p.key));
}

/** 前の版で保存した台に、あとから増えた項目を足す（読んだらすぐ、ほかの何よりも先に呼ぶ） */
export function nzUpgrade(t: NzTable): void {
  const fresh = nzNewTable(t.id, t.ante ?? NZ.ante);
  for (const k of Object.keys(fresh) as (keyof NzTable)[]) if (t[k] === undefined) Object.assign(t, { [k]: fresh[k] });
}

/**
 * 地下のサーバーが止まって戻った: 賭けの途中なら、まだ何も引いていないので、同じ手札（封印）で賭けをやり直す。
 * 締めのあとは保存した札と額で続ける。座っていた人は、戻るまで切れている扱い
 */
export function nzRestore(t: NzTable, now: number): void {
  nzUpgrade(t);
  for (const s of t.seats) if (s) s.awaySince ??= now;
  if (t.phase === 'lobby') t.deadline = 0;
  if (t.phase === 'deal' || t.phase === 'bet') {
    t.phase = 'deal';
    t.turn = -1;
    t.raises = 0;
    t.top = t.ante;
    t.bets = [];
    for (const s of t.seats) {
      if (!s?.inRound) continue;
      s.bet = t.ante;
      s.fold = false;
      s.acted = false;
      s.act = null;
    }
    t.startAt = now;
    t.deadline = now + NZ.dealMs;
    push(t, '通信の都合で、賭けを最初からやり直します（お金は動いていません）');
  }
  if (t.phase === 'play' && t.turn >= 0) {
    t.startAt = now;
    t.deadline = now + NZ.turnMs;
    t.grace = 1;
  }
}

// ───────────────────────── 封印（シャッフルの証明） ─────────────────────────

/** 位置ごとの鍵（種から作る。1 つの鍵を見せても、ほかの鍵は分からない） */
const sealKey = (seed: string, p: number) => sha256(`${seed}:${p}`).slice(0, 32);

/** 札 1 枚の封印 */
export function nzSeal(match: string, round: number, p: number, v: number, key: string): string {
  return sha256(`${match}:${round}:${p}:${v}:${key}`);
}

export function nzSeals(match: string, round: number, deck: readonly number[], seed: string): string[] {
  return deck.map((v, p) => nzSeal(match, round, p, v, sealKey(seed, p)));
}

/** 40 個の封印をまとめたハッシュ（配る前に全員に見せる） */
export const nzRoot = (seals: readonly string[]) => sha256(seals.join(''));

/** 検証に要るもの（open は明かしてよい札だけ: 場に出た札と、見ている本人の手札） */
export interface NzProof {
  match: string;
  round: number;
  root: string;
  seals: string[];
  open: { p: number; v: number; key: string; mine: boolean }[];
}

/** 終わったラウンドの検証のデータ（まだ終わっていない・記録がなければ null） */
export function nzProof(t: NzTable, round: number, pid: string | null): NzProof | null {
  const seal = t.seals.find((x) => x.n === round);
  const r = t.rounds.find((x) => x.n === round);
  if (!seal || !r || !t.match) return null;
  const played = new Set(r.plays.map((x) => x.p));
  const open: NzProof['open'] = [];
  for (let p = 0; p < seal.dealt.length * NZ.hand; p++) {
    const mine = pid !== null && seal.dealt[p % seal.dealt.length] === pid;
    if (mine || played.has(p)) open.push({ p, v: seal.deck[p]!, key: sealKey(seal.seed, p), mine });
  }
  return { match: t.match, round, root: seal.root, seals: nzSeals(t.match, round, seal.deck, seal.seed), open };
}

/** 端末で確かめる: 配る前に見せられた root と、受け取った封印・札が合っているか（合わないものを言葉で返す。空なら正しい） */
export function nzVerify(x: NzProof, root: string, plays: readonly Pick<NzPlay, 'p' | 'v'>[], hand: readonly NzCard[]): string[] {
  const bad: string[] = [];
  if (x.root !== root) bad.push('配る前に見せたハッシュと違います');
  if (x.seals.length !== NZ.deck || nzRoot(x.seals) !== root) bad.push('40 枚の封印をまとめたハッシュが合いません');
  for (const o of x.open) if (nzSeal(x.match, x.round, o.p, o.v, o.key) !== x.seals[o.p]) bad.push(`${o.p + 1} 枚目の札の封印が合いません`);
  const has = (c: { p: number; v: number }) => x.open.some((o) => o.p === c.p && o.v === c.v);
  if (!plays.every(has)) bad.push('場に出た札が封印と違います');
  if (!hand.every(has)) bad.push('自分の手札が封印と違います');
  return bad;
}

// ───────────────────────── 画面に出す形 ─────────────────────────

export interface NzSeatView {
  pid: string;
  name: string;
  away: boolean;
  leaving: boolean;
  again: boolean;
  inRound: boolean;
  bet: number;
  fold: boolean;
  out: boolean;
  act: NzAct | null;
  /** 残りの枚数 */
  n: number;
}

/** 総合結果の 1 人分（net は 3 ラウンドの実際の増減） */
export interface NzTotal {
  seat: number;
  pid: string;
  name: string;
  /** ラウンドごとの増減（やっていないラウンドは null） */
  nets: (number | null)[];
  paid: number;
  won: number;
  net: number;
}

/** ほかの人に見せるラウンドの結果（ツケは本人のだけ） */
export type NzRoundView = Omit<NzRound, 'rows'> & { rows: (Omit<NzRow, 'owed'> & { owed?: number })[] };

export interface NzView {
  id: string;
  game: 'nimzero';
  phase: NzPhase;
  ante: number;
  unit: number;
  no: number;
  round: number;
  seq: number;
  startAt: number;
  deadline: number;
  /** この様子を作ったサーバーの時刻（端末の時計とのずれを直す） */
  now: number;
  seats: (NzSeatView | null)[];
  /** 見ている人の席（座っていなければ −1 ＝ 観戦） */
  me: number;
  first: number;
  turn: number;
  /** 残りの RAISE の回数 */
  raises: number;
  top: number;
  pot: number;
  total: number;
  bets: NzBet[];
  plays: NzPlay[];
  loser: number;
  /** 配る前に決めた、40 枚の封印のハッシュ */
  root: string;
  /** 本人だけ: 手札・上限・使える所持金・今のラウンドのツケ・自分の番の RAISE の上限（自分の番でなければ 0） */
  hand: NzCard[] | null;
  limit: number;
  cash: number;
  owed: number;
  cap: number;
  /** 結果の段階だけ: このラウンドの結果 */
  result: NzRoundView | null;
  /** 済んだラウンド（途中の成績表） */
  totals: NzTotal[];
  /** 総合結果: 自分の現金と借金（ツケ）の増減 */
  mine: { cash: number; debt: number } | null;
  cancelled: string | null;
  /** 払いがまだ済んでいない（市場につながるのを待っている） */
  settling: boolean;
  watchers: number;
  log: string[];
}

/** ここまでのラウンドの、人ごとの増減 */
export function nzTotals(t: Pick<NzTable, 'players' | 'rounds'>): NzTotal[] {
  return t.players.map((p, seat) => {
    const rows = Array.from({ length: NZ.rounds }, (_, k) => t.rounds.find((r) => r.n === k + 1)?.rows.find((x) => x.pid === p.pid));
    const paid = rows.reduce((a, r) => a + (r?.paid ?? 0), 0);
    const won = rows.reduce((a, r) => a + (r?.won ?? 0), 0);
    return { seat, pid: p.pid, name: p.name, nets: rows.map((r) => (r && !r.sat ? r.net : null)), paid, won, net: won - paid };
  });
}

/** 見る人ごとの様子。手札・上限・所持金・ツケは本人だけ。山と封印の種はだれにも送らない */
export function nzView(t: NzTable, pid: string | null, now: number, watchers = 0): NzView {
  const me = pid ? nzSeatOf(t, pid) : -1;
  const mine = me >= 0 ? t.seats[me]! : null;
  const r = nzResult(t);
  const ended = t.phase === 'result' || t.phase === 'final';
  const own = pid && ended ? t.rounds.flatMap((x) => x.rows.filter((y) => y.pid === pid)) : [];
  return {
    id: t.id,
    game: 'nimzero',
    phase: t.phase,
    ante: t.ante,
    unit: NZ.unit,
    no: t.no,
    round: t.round,
    seq: t.seq,
    startAt: t.startAt,
    deadline: t.deadline,
    now,
    seats: t.seats.map((s) =>
      s
        ? { pid: s.pid, name: s.name, away: s.awaySince !== null, leaving: s.leaving, again: s.again, inRound: s.inRound, bet: s.bet, fold: s.fold && !s.out, out: s.out, act: s.act, n: s.hand.length }
        : null,
    ),
    me,
    first: t.first,
    turn: t.turn,
    raises: NZ.raises - t.raises,
    top: t.top,
    pot: pot(t),
    total: t.total,
    bets: t.bets.map((x) => ({ ...x })),
    plays: t.plays.map((x) => ({ ...x })),
    loser: t.loser,
    root: t.root,
    hand: mine?.inRound ? mine.hand.map((c) => ({ ...c })) : null,
    limit: mine?.limit ?? 0,
    cash: mine?.cash ?? 0,
    owed: mine?.owed ?? 0,
    cap: mine && t.phase === 'bet' && t.turn === me && t.raises < NZ.raises ? nzCap(t) : 0,
    result: r ? { ...r, bets: [], plays: [], rows: r.rows.map(({ owed, ...x }) => (x.pid === pid ? { ...x, owed } : x)) } : null,
    totals: nzPlaying(t) || t.phase === 'final' ? nzTotals(t) : [],
    mine: own.length > 0 ? { cash: own.reduce((a, x) => a + x.won - (x.paid - x.owed), 0), debt: own.reduce((a, x) => a + x.owed, 0) } : null,
    cancelled: t.cancelled,
    settling: t.payouts.length > 0 || t.phase === 'closing' || t.phase === 'prep',
    watchers,
    log: [...t.log],
  };
}

// ───────────────────────── 記録 ─────────────────────────

/** 収支に入れる 1 ラウンドの結果（ツケになった分も賭け金に数える）。nz はニム零式の成績 */
export interface NzStatResult {
  /** 対局の 1 ラウンド目（参加した対局の数に入れる） */
  match: boolean;
  out: 'win' | 'lose' | 'draw' | 'fold';
  bet: number;
  got: number;
}

export function nzRoundResults(t: NzTable): { pid: string; name: string; net: number; nz: NzStatResult }[] {
  const r = t.rounds.at(-1);
  if (!r || r.end === 'void') return [];
  return r.rows
    .filter((x) => !x.sat)
    .map((x) => ({ pid: x.pid, name: x.name, net: x.net, nz: { match: !t.rounds.some((y) => y.n < r.n && y.rows.some((z) => z.pid === x.pid && !z.sat)), out: x.win ? 'win' : x.fold || x.out ? 'fold' : r.end === 'draw' ? 'draw' : 'lose', bet: x.paid, got: x.won } }));
}

/** 1 対局の記録（D1 の nim_games の 1 行。画面の「対戦履歴」にも使う） */
export interface NzGameRecord {
  id: string;
  at: number;
  /** 席の順。pid は D1 にだけ残す（画面には送らない） */
  players: { name: string; pid?: string }[];
  rounds: {
    n: number;
    first: number;
    root: string;
    end: NzEnd;
    loser: number;
    total: number;
    prize: number;
    /** 操作の順: [席, r(raise)・c(call)・f(fold), 額, 自動なら 1] */
    bets: [number, string, number, 0 | 1][];
    /** 出した札の順: [席, 数字, 自動なら 1] */
    plays: [number, number, 0 | 1][];
    /** 席ごと: 拠出した額・ツケ（D1 だけ）・戻った額・様子 */
    rows: { s: number; paid: number; owed?: number; won: number; o: 'win' | 'lose' | 'draw' | 'fold' | 'out' | 'sat' }[];
  }[];
  cancelled?: string;
}

/** 対局の記録を作る（1 ラウンドもやっていなければ null） */
export function nzGameRecord(t: NzTable, at: number): NzGameRecord | null {
  if (!t.match || t.rounds.length === 0) return null;
  return {
    id: t.match,
    at,
    players: t.players.map((p) => ({ name: p.name, pid: p.pid })),
    rounds: t.rounds.map((r) => ({
      n: r.n,
      first: r.first,
      root: r.root,
      end: r.end,
      loser: r.loser,
      total: r.total,
      prize: r.prize,
      bets: r.bets.map((b) => [b.s, b.a[0]!, b.to, b.auto ? 1 : 0]),
      plays: r.plays.map((x) => [x.s, x.v, x.auto ? 1 : 0]),
      rows: r.rows.map((x) => ({ s: x.seat, paid: x.paid, owed: x.owed, won: x.won, o: x.sat ? 'sat' : x.out ? 'out' : x.fold ? 'fold' : x.win ? 'win' : r.end === 'bust' ? 'lose' : 'draw' })),
    })),
    ...(t.cancelled ? { cancelled: t.cancelled } : {}),
  };
}

/** 対戦履歴として画面に送る形（pid とツケは送らない。me は見ている本人の席） */
export function nzGameView(g: NzGameRecord, pid: string | null): NzGameRecord & { me: number } {
  return {
    ...g,
    me: pid ? g.players.findIndex((p) => p.pid === pid) : -1,
    players: g.players.map((p) => ({ name: p.name })),
    rounds: g.rounds.map((r) => ({ ...r, rows: r.rows.map(({ owed: _, ...x }) => x) })),
  };
}
