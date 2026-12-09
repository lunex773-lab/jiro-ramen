// 地下のチンチロ（オーナーの指示 2026-12-08: 「チンチロも作りたい。アニメーションも」）。決まり（オーナーの判断）:
//   ・親はいつもカジノ（ディーラー）。席の人（最大 4 人）は子で、それぞれ親と勝負する
//   ・役（よくある標準）: ピンゾロ（1・1・1）5 倍、ゾロ目 3 倍、シゴロ（4・5・6）2 倍、目（2 つそろって残りの 1 つ。1〜6 の数で勝負）、
//     ヒフミ（1・2・3）は 2 倍払い、3 回振って目が出なければ目なし、丼から出たらションベン
//   ・全員が振ってから勝ち負けを決める（オーナーの指示 2026-12-09。前は親が先に振り、強い役なら子は振らずに決着していた）。
//     子が席の順に全員振り、親（ディーラー）が最後に振る（オーナーの判断 2026-12-09。最後の親の 1 投で全員の勝ち負けが決まる）
//   ・強さ: ピンゾロ ＞ ゾロ目（6〜2）＞ シゴロ ＞ 目（6〜1）＞ 目なし ＞ ションベン ＞ ヒフミ。同じ強さは引き分け
//   ・倍率は掛け算（オーナーの判断 2026-12-09）: 勝った方の役の倍率（ピンゾロ 5・ゾロ目 3・シゴロ 2・ほか 1）× 負けた方がヒフミなら 2。
//     いちばん大きいのはピンゾロ対ヒフミの 10 倍
//   ・寺銭: 子が勝った額の 5%（場代。カジノの取り分）
//   ・最低の賭け金は卓ごと（¥1,000・¥10,000・¥100,000）
// お金（オーナーの指示 2026-12-09「前金として金を取るのではなく、不足分は次の日の支払いにツケられ、払えない場合破産扱いにする」）:
//   賭けるときに払うのは賭け金だけ（前は 5 倍を預かっていた）。2 倍以上の負けは、精算で残りを所持金から払い、足りない分はツケ
//   （会社の未払金。次の日の支払いで払い、払えなければ破産）。ツケにするのは市場のサーバー（market-link.ts casinoMoney の tsuke）。
// サイコロはサーバーの暗号の乱数で振る（端末は出た目に向かって転がす動きを見せるだけ）。この決まりは純粋な関数で、お金は
// 「払う・返す・取り立てる」の指示（BjMoney）として返し、地下のサーバーが市場の会社のお金を動かしてから当てる（二重にしない鍵つき）

import type { BjMoney, Rand } from './blackjack';

export const CH = {
  seats: 4,
  minBetDefault: 1000,
  /** いちばん大きい倍率（ピンゾロ対ヒフミ） */
  maxMult: 10,
  /** 負けた方がヒフミのときに掛ける倍率 */
  hifumiMult: 2,
  /** 寺銭（子が勝った額にかける割合） */
  tera: 0.05,
  /** 1 回振るとサイコロが丼から出る（ションベン）割合（百分率） */
  shonbenPct: 3,
  /** 1 人が振れる回数（目が出るまで） */
  maxThrows: 3,
  betSec: 20,
  /** 子が振るまでの時間（過ぎたら自動で振る。切れている人も） */
  throwSec: 15,
  /** 1 回振ってから次へ進むまで（端末でサイコロが転がって止まり、役を大きく見せる時間） */
  rollMs: 2600,
  /** 子が全員振り終わってから親が振り始めるまで（親の番を知らせる間） */
  dealerStartMs: 1500,
  /** 精算を見せる時間（次の賭けまで） */
  showSec: 6,
  /** 切れたまま席を立たせるまで */
  awaySec: 60,
  /** 切れている人・席を立つと決めた人の番は、待たずにすぐ自動で振る（ほかの人を待たせない） */
  autoMs: 1500,
} as const;

/** 役の種類 */
export type ChKind = 'pinzoro' | 'zorome' | 'shigoro' | 'me' | 'menashi' | 'hifumi' | 'shonben';

export interface ChHand {
  kind: ChKind;
  /** ゾロ目の数・目の数（ほかは 0） */
  n: number;
}

/** 1 回振った結果 */
export interface ChThrow {
  /** 3 つのサイコロの目（1〜6）。ションベンでも、丼の中に残ったサイコロの目を見せるために入れる */
  dice: [number, number, number];
  /** 丼から出たサイコロ（ションベン。出なければ -1） */
  out: number;
  /** この 1 回で決まった役（目なしの途中は menashi） */
  hand: ChHand;
  /** 台の中の通し番号（端末が「新しく振った」を見分けて動きを付ける） */
  seq: number;
}

export type ChResult = 'win' | 'lose' | 'push';

export interface ChSeat {
  pid: string;
  name: string;
  /** その勝負の賭け金（まだ賭けていなければ 0） */
  bet: number;
  /**
   * 賭けたときに払った額（賭け金と同じ。2026-12-09 までは賭け金の 5 倍の預かり金。古い台の精算・返金のために、払った額として持つ）
   */
  deposit: number;
  /** 賭け金を払ったときの鍵（返す・精算の鍵はこれから作る。賭けごとに違う） */
  betKey: string;
  throws: ChThrow[];
  /** 決まった役（振り終わったら） */
  hand: ChHand | null;
  /** 精算の結果 */
  result: ChResult | null;
  /** 勝ち負けの倍率（勝ち: 子がもらう倍率、負け: 子が払う倍率） */
  mult: number;
  /** 寺銭を引いたあとの増減（円。負は負け） */
  net: number;
  /** 寺銭 */
  fee: number;
  /** 精算で払いきれずツケ（会社の未払金）になった額（市場のサーバーの返事で入れる。なければ 0） */
  tsuke?: number;
  /** 切れた時刻（つながっていれば null） */
  awaySince: number | null;
  /** 勝負の終わりで席を立つ */
  leaving: boolean;
}

/** 段階: 賭け → 子が順に振る（players）→ 親が振る（dealer）→ 精算（2026-12-09 から子が先） */
export type ChPhase = 'idle' | 'betting' | 'players' | 'dealer' | 'settle';

export interface ChTable {
  id: string;
  minBet: number;
  phase: ChPhase;
  seats: (ChSeat | null)[];
  /** 親（ディーラー）の振った結果と、決まった役 */
  dealer: { throws: ChThrow[]; hand: ChHand | null };
  /** 子の番（席） */
  turn: number | null;
  /** 今の段階の締め切り（ms）。親の番・振ったあとの見せる時間は「次に進む時刻」 */
  deadline: number;
  /** 振ったばかりで、サイコロが止まるのを待っている（この時刻まで次を振れない） */
  rollingUntil: number;
  round: number;
  seq: number;
  /** 賭けの鍵の通し番号（サーバーが決める。端末の送る番号は使わない: 同じ番号を送り直して払わずに賭けることができないように） */
  nonce: number;
  /** 精算で戻す・取り立てるお金（地下のサーバーが当てて、済んだら空にする。tsuke つきは負の額で、払えない分はツケ） */
  payouts: ChMoney[];
  /** 最後の勝負の知らせ（画面に出す） */
  log: string[];
}

/** お金の指示（BjMoney に「払えない分はツケにする」を足したもの） */
export interface ChMoney extends BjMoney {
  /** 負の額（取り立て）で、払えない分を会社の未払金（ツケ）にする */
  tsuke?: boolean;
}

// ───────────────────────── 役 ─────────────────────────

/** 3 つの目から役を決める（目なしは menashi。ションベンはここでは見ない） */
export function chHandOf(dice: readonly number[]): ChHand {
  const [a, b, c] = [...dice].sort((x, y) => x - y) as [number, number, number];
  if (a === b && b === c) return a === 1 ? { kind: 'pinzoro', n: 1 } : { kind: 'zorome', n: a };
  if (a === 4 && b === 5 && c === 6) return { kind: 'shigoro', n: 0 };
  if (a === 1 && b === 2 && c === 3) return { kind: 'hifumi', n: 0 };
  if (a === b) return { kind: 'me', n: c };
  if (b === c) return { kind: 'me', n: a };
  return { kind: 'menashi', n: 0 };
}

/** 役の名前（大きく出す文字） */
export function chHandLabel(h: ChHand): string {
  switch (h.kind) {
    case 'pinzoro':
      return 'ピンゾロ';
    case 'zorome':
      return `${'二三四五六'[h.n - 2]}ゾロ`;
    case 'shigoro':
      return 'シゴロ';
    case 'hifumi':
      return 'ヒフミ';
    case 'me':
      return `${h.n}の目`;
    case 'menashi':
      return '目なし';
    case 'shonben':
      return 'ションベン';
  }
}

/** 役の倍率（その役で勝ったときの倍率。ピンゾロ 5・ゾロ目 3・シゴロ 2・ほか 1） */
export function chMult(h: ChHand): number {
  return h.kind === 'pinzoro' ? 5 : h.kind === 'zorome' ? 3 : h.kind === 'shigoro' ? 2 : 1;
}

/** 役の強さ（大きいほど強い。目どうしは数で比べる） */
export function chRank(h: ChHand): number {
  switch (h.kind) {
    case 'pinzoro':
      return 100;
    case 'zorome':
      return 90 + h.n;
    case 'shigoro':
      return 80;
    case 'me':
      return 10 + h.n;
    case 'menashi':
      return 2;
    case 'shonben':
      return 1;
    case 'hifumi':
      return 0;
  }
}

/**
 * 親の役 d と子の役 p の勝負（子から見た結果と倍率。両方が振ったあと。オーナーの判断 2026-12-09）。
 * 強い方の勝ち（同じ強さは引き分け）。倍率 = 勝った方の役の倍率 × 負けた方がヒフミなら 2（最大 10 倍）
 */
export function chVersus(d: ChHand, p: ChHand): { result: ChResult; mult: number } {
  const rd = chRank(d);
  const rp = chRank(p);
  if (rd === rp) return { result: 'push', mult: 0 };
  const win = rp > rd;
  const winner = win ? p : d;
  const loser = win ? d : p;
  return { result: win ? 'win' : 'lose', mult: chMult(winner) * (loser.kind === 'hifumi' ? CH.hifumiMult : 1) };
}

/** 1 回振る（rand はサーバーの暗号の乱数）。ションベンは丼から出たサイコロを 1 つ決める */
export function chRoll(rand: Rand, seq: number): ChThrow {
  const dice: [number, number, number] = [rand(6) + 1, rand(6) + 1, rand(6) + 1];
  if (rand(100) < CH.shonbenPct) return { dice, out: rand(3), hand: { kind: 'shonben', n: 0 }, seq };
  return { dice, out: -1, hand: chHandOf(dice), seq };
}

/** 振った結果のまとめ: 役が決まった（目なしの途中なら null）。3 回目の目なしは目なしで決まり */
function settledHand(throws: readonly ChThrow[]): ChHand | null {
  const last = throws[throws.length - 1];
  if (!last) return null;
  if (last.hand.kind !== 'menashi') return last.hand;
  return throws.length >= CH.maxThrows ? last.hand : null;
}

// ───────────────────────── 台 ─────────────────────────

export function chNewTable(id: string, minBet: number): ChTable {
  return { id, minBet, phase: 'idle', seats: Array.from({ length: CH.seats }, () => null), dealer: { throws: [], hand: null }, turn: null, deadline: 0, rollingUntil: 0, round: 0, seq: 0, nonce: 0, payouts: [], log: [] };
}

export function chSeatOf(t: ChTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

/** 座る（空いている席。すでに座っていればその席） */
export function chSit(t: ChTable, pid: string, name: string, now: number): { seat: number } | { error: string } {
  const cur = chSeatOf(t, pid);
  if (cur >= 0) return { seat: cur };
  const seat = t.seats.findIndex((s) => s === null);
  if (seat < 0) return { error: `満席です（${CH.seats}人まで）` };
  t.seats[seat] = blankSeat(pid, name);
  if (t.phase === 'idle') startBetting(t, now);
  return { seat };
}

function blankSeat(pid: string, name: string): ChSeat {
  return { pid, name, bet: 0, deposit: 0, betKey: '', throws: [], hand: null, result: null, mult: 0, net: 0, fee: 0, awaySince: null, leaving: false };
}

/** 勝負に加わっている（賭けた）か */
function inRound(t: ChTable, s: ChSeat): boolean {
  return s.bet > 0 && (t.phase === 'dealer' || t.phase === 'players');
}

/** 席を立つ。勝負の途中なら、その勝負の終わりで立つ（自分の番なら自動で振る） */
export function chStand(t: ChTable, pid: string, now: number): void {
  const i = chSeatOf(t, pid);
  if (i < 0) return;
  const s = t.seats[i]!;
  if (inRound(t, s)) {
    s.leaving = true;
    hurry(t, i, now);
    return;
  }
  // 賭けの途中で賭けていれば、賭け金は返す（勝負の前なので）
  if (t.phase === 'betting' && s.deposit > 0) t.payouts.push({ key: `${s.betKey}:back`, pid, amount: s.deposit, memo: 'チンチロ: 勝負の前に席を立ったので賭け金を返す' });
  t.seats[i] = null;
  if (t.seats.every((x) => x === null) && t.phase !== 'settle') t.phase = 'idle';
}

/** 切れた・戻った */
export function chAway(t: ChTable, pid: string, away: boolean, now: number): void {
  const i = chSeatOf(t, pid);
  const s = t.seats[i];
  if (!s) return;
  s.awaySince = away ? (s.awaySince ?? now) : null;
  if (away) hurry(t, i, now);
}

/** 番の人が切れた・立つと決めた: 待たずに自動で振る */
function hurry(t: ChTable, i: number, now: number): void {
  if (t.phase === 'players' && t.turn === i && !t.seats[i]?.hand) t.deadline = Math.min(t.deadline, Math.max(now, t.rollingUntil) + CH.autoMs);
}

function startBetting(t: ChTable, now: number): void {
  t.phase = 'betting';
  t.deadline = now + CH.betSec * 1000;
  t.dealer = { throws: [], hand: null };
  t.turn = null;
  t.rollingUntil = 0;
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (s) t.seats[i] = { ...blankSeat(s.pid, s.name), awaySince: s.awaySince };
  }
}

/** 賭け金を払う鍵（賭けごとに新しく作る。サーバーの通し番号なので、同じ鍵で二度払わずに賭けることはできない） */
export function chBetKey(t: ChTable, pid: string): string {
  t.nonce += 1;
  return `ch:${t.id}:${t.round + 1}:${pid}:bet${t.nonce}`;
}

/** 賭けられるか（賭けられるなら null）。money は会社の今の所持金（賭け金を払えるか） */
export function chBetProblem(t: ChTable, pid: string, amount: number, money: number): string | null {
  const s = t.seats[chSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'betting') return '今は賭けられません（次の勝負を待ってください）';
  if (s.bet > 0) return 'もう賭けています';
  if (!Number.isInteger(amount) || amount < t.minBet) return `賭け金は ¥${t.minBet.toLocaleString('ja-JP')} 以上です`;
  if (amount > money) return 'お金が足りません';
  return null;
}

/** 賭けを置く（賭け金を払ってから呼ぶ。key は払ったときの鍵） */
export function chPlaceBet(t: ChTable, pid: string, amount: number, key: string): void {
  const s = t.seats[chSeatOf(t, pid)];
  if (!s) return;
  s.bet = amount;
  s.deposit = amount;
  s.betKey = key;
}

function betting(t: ChTable): ChSeat[] {
  return t.seats.filter((s): s is ChSeat => !!s && s.bet > 0);
}

/** 賭けを締めて、子が席の順に振り始める */
function closeBets(t: ChTable, now: number): void {
  t.round += 1;
  t.turn = null;
  nextTurn(t, now);
}

/** 親が 1 回振る */
function dealerThrow(t: ChTable, now: number, rand: Rand): void {
  t.seq += 1;
  t.dealer.throws.push(chRoll(rand, t.seq));
  t.dealer.hand = settledHand(t.dealer.throws);
  t.rollingUntil = now + CH.rollMs;
  t.deadline = now + CH.rollMs;
}

/** 子が振れるか（振れるなら null） */
export function chThrowProblem(t: ChTable, pid: string, now: number): string | null {
  const i = chSeatOf(t, pid);
  if (i < 0) return '席に座っていません';
  if (t.phase !== 'players' || t.turn !== i) return 'あなたの番ではありません';
  if (now < t.rollingUntil) return 'サイコロが止まるのを待ってください';
  if (t.seats[i]!.hand) return 'もう振り終わりました';
  return null;
}

/** 子が 1 回振る（chThrowProblem が null のときだけ） */
export function chThrow(t: ChTable, pid: string, now: number, rand: Rand): void {
  const s = t.seats[chSeatOf(t, pid)]!;
  t.seq += 1;
  s.throws.push(chRoll(rand, t.seq));
  s.hand = settledHand(s.throws);
  t.rollingUntil = now + CH.rollMs;
  // 振り終わったら、サイコロが止まって役を見せてから次の人へ。まだ振れるなら、止まってから次を振る時間
  t.deadline = s.hand ? now + CH.rollMs : now + CH.rollMs + throwWait(s);
}

/** 子が振るまで待つ時間（切れている人・立つ人は待たない） */
function throwWait(s: ChSeat): number {
  return s.awaySince !== null || s.leaving ? CH.autoMs : CH.throwSec * 1000;
}

/** 次の子の番へ（振り終わっていない人の最初）。いなければ親の番 */
function nextTurn(t: ChTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (!s || s.bet <= 0 || s.hand) continue;
    t.phase = 'players';
    t.turn = i;
    t.deadline = now + throwWait(s);
    return;
  }
  // 子が全員振り終わった: 親の番（少し間をあけて親が振る）
  t.phase = 'dealer';
  t.turn = null;
  t.deadline = now + CH.dealerStartMs;
}

/**
 * 精算: 子ごとに勝ち負けを決め、payouts に入れる。勝ちは賭け金と勝ち分（寺銭を引く）を返す。引き分けは賭け金を返す。
 * 負けは賭け金を取られ、2 倍以上の負けの残りは取り立てる（tsuke: 払えない分は会社の未払金。市場のサーバーが決める）
 */
function settle(t: ChTable, now: number): void {
  const d = t.dealer.hand!;
  t.log = [`親（ディーラー）: ${chHandLabel(d)}`];
  for (const s of betting(t)) {
    // 振っていない（ふつうは起きない）: 目なしとして比べる
    const r = chVersus(d, s.hand ?? { kind: 'menashi', n: 0 });
    s.result = r.result;
    s.mult = r.mult;
    if (r.result === 'win') {
      const gross = s.bet * r.mult;
      s.fee = Math.floor(gross * CH.tera);
      s.net = gross - s.fee;
    } else if (r.result === 'lose') s.net = -s.bet * r.mult;
    else s.net = 0;
    // 払った額（賭け金）との差: 正は返す、負は取り立てる（払えない分はツケ）
    const back = s.deposit + s.net;
    const fee = s.fee > 0 ? `・寺銭 ¥${s.fee.toLocaleString('ja-JP')}` : '';
    if (back > 0) t.payouts.push({ key: `${s.betKey}:pay`, pid: s.pid, amount: back, memo: `チンチロ: ${RESULT_MEMO[r.result]}${r.result === 'win' ? `（${r.mult}倍${fee}）` : ''}` });
    else if (back < 0) t.payouts.push({ key: `${s.betKey}:owe`, pid: s.pid, amount: back, memo: `チンチロ: ${r.mult}倍の負けの残り`, tsuke: true });
    const yen = `¥${Math.abs(s.net).toLocaleString('ja-JP')}`;
    t.log.push(`${s.name}${s.hand ? `（${chHandLabel(s.hand)}）` : ''}: ${r.result === 'win' ? `勝ち ${r.mult}倍 +${yen}` : r.result === 'lose' ? `負け ${r.mult}倍 −${yen}` : '引き分け'}`);
  }
  t.phase = 'settle';
  t.turn = null;
  t.deadline = now + CH.showSec * 1000;
}

/** 取り立てのうち、払えずツケになった額を席に書く（地下のサーバーが市場の返事を受けて呼ぶ。精算の画面と知らせに出す） */
export function chNoteTsuke(t: ChTable, key: string, owed: number): void {
  if (!(owed > 0)) return;
  const s = t.seats.find((x) => x && x.betKey && key === `${x.betKey}:owe`);
  if (!s) return;
  s.tsuke = owed;
  t.log.push(`${s.name}: ¥${owed.toLocaleString('ja-JP')} はツケ（次の日の支払い。払えなければ破産）`);
}

const RESULT_MEMO: Record<ChResult, string> = { win: '勝ち', lose: '負け', push: '引き分け' };

/**
 * 時間を進める（地下のサーバーが 0.25 秒ごとに呼ぶ）。賭けの締め切り・親が振る・子の時間切れ（自動で振る）・精算。戻り値は「変わった」
 */
export function chTick(t: ChTable, now: number, rand: Rand): boolean {
  switch (t.phase) {
    case 'idle':
      if (t.seats.some((s) => s)) {
        startBetting(t, now);
        return true;
      }
      return false;
    case 'betting': {
      const seated = t.seats.filter((s): s is ChSeat => !!s);
      if (seated.length === 0) {
        t.phase = 'idle';
        return true;
      }
      const allIn = seated.filter((s) => s.awaySince === null).every((s) => s.bet > 0);
      if (betting(t).length > 0 && (allIn || now >= t.deadline)) {
        closeBets(t, now);
        return true;
      }
      if (now >= t.deadline) {
        // 誰も賭けなかった: 続けて待つ（切れたままの人は席を立たせる）
        dropAway(t, now);
        startBetting(t, now);
        return true;
      }
      return false;
    }
    case 'dealer':
      if (now < t.deadline) return false;
      if (!t.dealer.hand) {
        dealerThrow(t, now, rand);
        return true;
      }
      // 親の役が決まり、見せ終わった: 精算
      settle(t, now);
      return true;
    case 'players': {
      if (t.turn === null) {
        nextTurn(t, now);
        return true;
      }
      if (now < t.deadline) return false;
      const s = t.seats[t.turn];
      if (!s || s.hand || s.bet <= 0) {
        // 振り終わって見せ終わった（席を立った）: 次の人
        nextTurn(t, now);
        return true;
      }
      // 時間切れ（切れている人・立つ人も）: 自動で振る
      chThrow(t, s.pid, now, rand);
      return true;
    }
    case 'settle':
      if (now >= t.deadline && t.payouts.length === 0) {
        for (let i = 0; i < t.seats.length; i++) if (t.seats[i]?.leaving) t.seats[i] = null;
        dropAway(t, now);
        if (t.seats.every((s) => s === null)) t.phase = 'idle';
        else startBetting(t, now);
        return true;
      }
      return false;
  }
}

function dropAway(t: ChTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (s && s.awaySince !== null && now - s.awaySince >= CH.awaySec * 1000) t.seats[i] = null;
  }
}

/** 精算の払い戻しを当て終わった（地下のサーバーが会社のお金に入れたあと） */
export function chPayoutsDone(t: ChTable, keys: readonly string[]): void {
  t.payouts = t.payouts.filter((p) => !keys.includes(p.key));
}

/** 勝負の途中でサーバーが止まったとき: 払った賭け金をすべて返し、台は賭けの前に戻す */
export function chRefundAll(t: ChTable, now: number): BjMoney[] {
  const out: BjMoney[] = [];
  if (t.phase === 'betting' || t.phase === 'dealer' || t.phase === 'players') {
    for (const s of betting(t)) out.push({ key: `${s.betKey}:refund`, pid: s.pid, amount: s.deposit, memo: 'チンチロ: 勝負の中止（賭け金を返す）' });
    for (let i = 0; i < t.seats.length; i++) if (t.seats[i]?.leaving) t.seats[i] = null;
    if (t.seats.some((s) => s)) startBetting(t, now);
    else t.phase = 'idle';
  }
  return out;
}

/** 画面に出す形 */
export interface ChView {
  id: string;
  game: 'chinchiro';
  minBet: number;
  phase: ChPhase;
  deadline: number;
  rollingUntil: number;
  dealer: { throws: ChThrow[]; hand: ChHand | null };
  turn: number | null;
  seats: ({ pid: string; name: string; bet: number; deposit: number; throws: ChThrow[]; hand: ChHand | null; result: ChResult | null; mult: number; net: number; fee: number; tsuke: number; away: boolean; leaving: boolean } | null)[];
  log: string[];
  round: number;
}

export function chView(t: ChTable): ChView {
  return {
    id: t.id,
    game: 'chinchiro',
    minBet: t.minBet,
    phase: t.phase,
    deadline: t.deadline,
    rollingUntil: t.rollingUntil,
    dealer: { throws: t.dealer.throws.map((x) => ({ ...x, dice: [...x.dice] as ChThrow['dice'] })), hand: t.dealer.hand },
    turn: t.turn,
    seats: t.seats.map((s) =>
      s
        ? {
            pid: s.pid,
            name: s.name,
            bet: s.bet,
            deposit: s.deposit,
            throws: s.throws.map((x) => ({ ...x, dice: [...x.dice] as ChThrow['dice'] })),
            hand: s.hand,
            result: s.result,
            mult: s.mult,
            net: s.net,
            fee: s.fee,
            tsuke: s.tsuke ?? 0,
            away: s.awaySince !== null,
            leaving: s.leaving,
          }
        : null,
    ),
    log: [...t.log],
    round: t.round,
  };
}
