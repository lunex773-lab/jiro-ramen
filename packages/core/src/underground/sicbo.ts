// 高級カジノのシックボー（統合カジノ G7 2026-12-15。計画 docs/GRAND_CASINO_PLAN.md 8 章・15 章）。
//
// ■ 決まり（オーナーの回答 Q9・Q10 と 2026-12-15 の回答）
//   ・サイコロ 3 個。出目はサーバーの暗号の乱数で、締め切ったときに決める（端末は電動シェーカーの中でその目に止まる動きを見せるだけ）
//   ・配当はマカオの代表的な表＋奇数・偶数（賭け金を含めて戻る額）:
//       大・小・奇数・偶数 2 倍（ゾロ目は負け）／合計 4・17 は 61 倍、5・16 は 31 倍、6・15 は 18 倍、7・14 は 13 倍、8・13 は 9 倍、9〜12 は 7 倍／
//       ゾロ目の指定 181 倍・どれかのゾロ目 31 倍・ペアの指定（2 個以上）11 倍・2 つの目の組み合わせ 6 倍／
//       1 つの目は、その目が 1 個なら 2 倍・2 個なら 3 倍・3 個なら 4 倍
//   ・期待値は 216 通りで確かめる（test/sicbo.test.ts）。胴元の取り分は大小・奇偶 2.78%、1 つの目 7.87%、ほかは 9.72〜18.98%
//   ・最低額: **どの賭けも 1 か所 ¥100万 から**（台の最低額。オーナーの回答）。上限はない（通信の決まりの 1 か所 ¥10兆 まで）
//   ・4 席。賭けは最初の賭けが届いてから 20 秒（席の全員が賭けたらすぐ）締め切る。サイコロが振られて止まるまで 5 秒、結果と配当を見せるのは 7 秒
//   ・端末は置いたチップをまとめて送る（1 回の賭けで 1 回の支払い。押すたびには送らない: 無料枠の通信を抑える）。
//     締め切りの前なら足して送れる・取り消せる（取り消すと払った分を全部返す）
//   ・切れた人の賭けもそのまま勝負する（払い戻しは会社に入る）。60 秒戻らない人は勝負の終わりで席を立つ
// この決まりは純粋な関数で、お金は「払う・戻す」の指示（BjMoney）として返し、地下のサーバーが市場の会社のお金を動かしてから当てる（二重にしない鍵つき）

import type { BjMoney, Rand } from './blackjack';

export const SB = {
  minBetDefault: 1_000_000,
  seats: 4,
  /** 最初の賭けが届いてから締め切るまで */
  betSec: 20,
  /** サイコロを振って止まるまで（締め切りから結果まで。電動シェーカーが揺れて止まり、出目を読む） */
  rollMs: 5000,
  /** 結果と配当を見せる時間（次の賭けまで） */
  showSec: 7,
  /** 切れたまま席を立たせるまで */
  awaySec: 60,
  /** 出目の履歴の数（電光掲示板に出す） */
  history: 24,
  /** 1 か所の上限（通信の決まりの上限。1 回の出目で戻る倍率の合計〔最大 245 倍: 2 か 5 のゾロ目〕を掛けても安全な整数に収まる） */
  maxSpot: 1e13,
} as const;

/** サイコロ 3 個の出目（1〜6。振られた順） */
export type SbDice = [number, number, number];

export type SbKind = 'bigsmall' | 'oddeven' | 'total' | 'triple' | 'anytriple' | 'double' | 'combo' | 'single';

/** 合計の賭けの戻る倍率（賭け金を含む。マカオの代表的な表） */
export const SB_TOTAL_MULT: Readonly<Record<number, number>> = { 4: 61, 5: 31, 6: 18, 7: 13, 8: 9, 9: 7, 10: 7, 11: 7, 12: 7, 13: 9, 14: 13, 15: 18, 16: 31, 17: 61 };

/** 賭ける所 */
export interface SbSpot {
  /** big・small・odd・even・t4〜t17・tr1〜tr6（ゾロ目の指定）・tra（どれかのゾロ目）・d1〜d6（ペアの指定）・c12〜c56（組み合わせ）・s1〜s6（1 つの目） */
  id: string;
  kind: SbKind;
  /** 当たったときに戻る倍率（賭け金を含む。1 つの目は 1 個のときの倍率で、2 個・3 個は sbReturn で） */
  mult: number;
  /** 名前（画面に出す） */
  label: string;
  /** 目（合計の賭けは合計。組み合わせは 2 つ） */
  nums: readonly number[];
}

function makeSpots(): Map<string, SbSpot> {
  const m = new Map<string, SbSpot>();
  const add = (id: string, kind: SbKind, mult: number, label: string, nums: number[]) => m.set(id, { id, kind, mult, label, nums });
  add('small', 'bigsmall', 2, '小（4〜10）', []);
  add('big', 'bigsmall', 2, '大（11〜17）', []);
  add('odd', 'oddeven', 2, '奇数', []);
  add('even', 'oddeven', 2, '偶数', []);
  for (let n = 4; n <= 17; n++) add(`t${n}`, 'total', SB_TOTAL_MULT[n]!, `合計 ${n}`, [n]);
  for (let n = 1; n <= 6; n++) add(`tr${n}`, 'triple', 181, `${n} のゾロ目`, [n, n, n]);
  add('tra', 'anytriple', 31, 'どれかのゾロ目', []);
  for (let n = 1; n <= 6; n++) add(`d${n}`, 'double', 11, `${n} のペア`, [n, n]);
  for (let a = 1; a <= 6; a++) for (let b = a + 1; b <= 6; b++) add(`c${a}${b}`, 'combo', 6, `${a}・${b}`, [a, b]);
  for (let n = 1; n <= 6; n++) add(`s${n}`, 'single', 2, `${n}`, [n]);
  return m;
}

/** 賭けられる所のすべて（大小・奇偶 4・合計 14・ゾロ目の指定 6・どれかのゾロ目 1・ペア 6・組み合わせ 15・1 つの目 6 = 52） */
export const SB_SPOTS: ReadonlyMap<string, SbSpot> = makeSpots();

export function sbSpot(id: string): SbSpot | undefined {
  return SB_SPOTS.get(id);
}

export function sbSum(d: readonly number[]): number {
  return d[0]! + d[1]! + d[2]!;
}

export function sbIsTriple(d: readonly number[]): boolean {
  return d[0] === d[1] && d[1] === d[2];
}

function count(d: readonly number[], n: number): number {
  return (d[0] === n ? 1 : 0) + (d[1] === n ? 1 : 0) + (d[2] === n ? 1 : 0);
}

/** その所に 1 賭けて、出目 d のときに戻る額（倍率。外れは 0） */
export function sbReturn(spotId: string, d: readonly number[]): number {
  const s = SB_SPOTS.get(spotId);
  if (!s) return 0;
  const sum = sbSum(d);
  const triple = sbIsTriple(d);
  switch (s.kind) {
    case 'bigsmall':
      if (triple) return 0;
      return (s.id === 'big' ? sum >= 11 : sum <= 10) ? s.mult : 0;
    case 'oddeven':
      if (triple) return 0;
      return (s.id === 'odd') === (sum % 2 === 1) ? s.mult : 0;
    case 'total':
      return sum === s.nums[0] ? s.mult : 0;
    case 'triple':
      return triple && d[0] === s.nums[0] ? s.mult : 0;
    case 'anytriple':
      return triple ? s.mult : 0;
    case 'double':
      return count(d, s.nums[0]!) >= 2 ? s.mult : 0;
    case 'combo':
      return count(d, s.nums[0]!) >= 1 && count(d, s.nums[1]!) >= 1 ? s.mult : 0;
    case 'single': {
      const k = count(d, s.nums[0]!);
      return k > 0 ? 1 + k : 0;
    }
  }
}

/** 出目で当たる所（電光の盤で光らせる・結果の知らせ） */
export function sbWinningSpots(d: readonly number[]): string[] {
  return [...SB_SPOTS.keys()].filter((k) => sbReturn(k, d) > 0);
}

/** 賭け（所の ID → 円） */
export type SbBets = Record<string, number>;

export function sbBetsTotal(b: SbBets): number {
  let t = 0;
  for (const v of Object.values(b)) t += v;
  return t;
}

/** 賭けを合わせる（足した新しい形） */
export function sbMerge(a: SbBets, b: SbBets): SbBets {
  const out: SbBets = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
  return out;
}

/** 賭けの形が決まりに合うか（合えば null）。どの賭けも 1 か所ごとに台の最低額以上（オーナーの回答 2026-12-15） */
export function sbLayoutProblem(bets: SbBets, minBet: number): string | null {
  const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
  const keys = Object.keys(bets);
  if (keys.length === 0) return '賭けがありません';
  for (const k of keys) {
    const s = SB_SPOTS.get(k);
    const v = bets[k]!;
    if (!s) return '賭けられない所です';
    if (!Number.isInteger(v) || v <= 0 || v > SB.maxSpot) return '賭け金が正しくありません';
    if (v < minBet) return `${s.label}は ${yen(minBet)} からです`;
  }
  return null;
}

/** 賭けた形で出目 d のときに戻る額（賭け金を含む） */
export function sbPayout(bets: SbBets, d: readonly number[]): number {
  let pay = 0;
  for (const [k, v] of Object.entries(bets)) pay += v * sbReturn(k, d);
  return pay;
}

/** 出目の短い説明（大・小・ゾロ目と合計） */
export function sbDescribe(d: readonly number[]): string {
  const sum = sbSum(d);
  if (sbIsTriple(d)) return `${d[0]} のゾロ目（合計 ${sum}）`;
  return `${sum >= 11 ? '大' : '小'}・${sum % 2 === 1 ? '奇数' : '偶数'}（合計 ${sum}）`;
}

// ───────────────────────── 台 ─────────────────────────

/** 段階: 待つ（だれもいない）→ 賭け → サイコロを振る → 結果を見せる → 賭け … */
export type SbPhase = 'idle' | 'betting' | 'rolling' | 'settle';

export interface SbSeat {
  pid: string;
  name: string;
  /** この勝負の賭け（払い済み） */
  bets: SbBets;
  /** この勝負で払った合計 */
  staked: number;
  /** 賭けを送った（席の全員が送ったら締め切る） */
  done: boolean;
  /** 精算で戻った額（settle のあと。賭けていなければ null） */
  payout: number | null;
  /** 切れた時刻（つながっていれば null） */
  awaySince: number | null;
  /** 勝負の終わりで席を立つ */
  leaving: boolean;
}

export interface SbTable {
  id: string;
  minBet: number;
  phase: SbPhase;
  seats: (SbSeat | null)[];
  /** 締め切り・結果・次の賭けの時刻（ms）。賭けの段階でまだだれも賭けていなければ 0（締め切りなし） */
  deadline: number;
  round: number;
  /** 出目（締め切ったときに決める。振っている間・結果を見せる間だけ） */
  dice: SbDice | null;
  /** 出目の履歴（新しい順） */
  history: SbDice[];
  /** 精算で戻すお金（地下のサーバーが当てて、済んだら空にする） */
  payouts: BjMoney[];
  /** 最後の勝負の知らせ（画面に出す） */
  log: string[];
}

export function sbNewTable(id: string, minBet: number): SbTable {
  return { id, minBet, phase: 'idle', seats: Array.from({ length: SB.seats }, () => null), deadline: 0, round: 0, dice: null, history: [], payouts: [], log: [] };
}

export function sbSeatOf(t: SbTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

function openBetting(t: SbTable): void {
  t.phase = 'betting';
  t.deadline = 0;
  t.dice = null;
  for (const s of t.seats) {
    if (!s) continue;
    s.bets = {};
    s.staked = 0;
    s.done = false;
    s.payout = null;
  }
}

/** 座る（空いている席。すでに座っていればその席） */
export function sbSit(t: SbTable, pid: string, name: string): { seat: number } | { error: string } {
  const cur = sbSeatOf(t, pid);
  if (cur >= 0) return { seat: cur };
  const seat = t.seats.findIndex((s) => s === null);
  if (seat < 0) return { error: `満席です（${SB.seats}人まで）` };
  t.seats[seat] = { pid, name, bets: {}, staked: 0, done: false, payout: null, awaySince: null, leaving: false };
  if (t.phase === 'idle') openBetting(t);
  return { seat };
}

/** 賭けの鍵（勝負ごと・人ごと） */
export function sbKey(t: SbTable, pid: string, what: string): string {
  return `sb:${t.id}:${t.round}:${pid}:${what}`;
}

/** 賭けを足せるか（足せるなら null）。今の賭けと合わせた形で決まりを確かめる */
export function sbBetProblem(t: SbTable, pid: string, add: SbBets): string | null {
  const s = t.seats[sbSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'betting') return '今は賭けられません（次の勝負を待ってください）';
  if (s.leaving) return '席を立つところです';
  for (const [k, v] of Object.entries(add)) {
    if (!SB_SPOTS.has(k)) return '賭けられない所です';
    if (!Number.isInteger(v) || v <= 0 || v > SB.maxSpot) return '賭け金が正しくありません';
  }
  if (Object.keys(add).length === 0) return '賭けがありません';
  const merged = sbMerge(s.bets, add);
  for (const v of Object.values(merged)) if (v > SB.maxSpot) return '1 か所に賭けられる額を超えています';
  return sbLayoutProblem(merged, t.minBet);
}

/** 賭けを足す（お金を払ってから呼ぶ）。最初の賭けで締め切りの時計が動き出す */
export function sbPlaceBets(t: SbTable, pid: string, add: SbBets, now: number): void {
  const s = t.seats[sbSeatOf(t, pid)];
  if (!s) return;
  s.bets = sbMerge(s.bets, add);
  s.staked += sbBetsTotal(add);
  s.done = true;
  if (t.deadline === 0) t.deadline = now + SB.betSec * 1000;
}

/** 締め切りの前に賭けを取り消す（払った分をすべて戻す指示を返す。返す指示は payouts にも積む） */
export function sbClearBets(t: SbTable, pid: string, uid: string): BjMoney | null {
  const s = t.seats[sbSeatOf(t, pid)];
  if (!s || t.phase !== 'betting' || s.staked <= 0) return null;
  const m: BjMoney = { key: sbKey(t, pid, `back:${uid}`), pid, amount: s.staked, memo: 'シックボー: 締め切りの前に取り消した賭け金を返す' };
  t.payouts.push(m);
  s.bets = {};
  s.staked = 0;
  s.done = false;
  // だれも賭けていなくなったら、締め切りの時計を止める
  if (!t.seats.some((x) => x && x.staked > 0)) t.deadline = 0;
  return m;
}

/** 席を立つ。サイコロを振っている間はその勝負の終わりで立つ。賭けの段階で賭けていたら返す（返す指示は payouts に積む） */
export function sbStand(t: SbTable, pid: string, uid: string): void {
  const i = sbSeatOf(t, pid);
  if (i < 0) return;
  const s = t.seats[i]!;
  if (t.phase === 'rolling' && s.staked > 0) {
    s.leaving = true;
    return;
  }
  if (t.phase === 'betting' && s.staked > 0) sbClearBets(t, pid, uid);
  t.seats[i] = null;
  if (t.seats.every((x) => x === null)) {
    t.phase = 'idle';
    t.deadline = 0;
  } else if (t.phase === 'betting' && !t.seats.some((x) => x && x.staked > 0)) t.deadline = 0;
}

/** 切れた・戻った */
export function sbAway(t: SbTable, pid: string, away: boolean, now: number): void {
  const s = t.seats[sbSeatOf(t, pid)];
  if (s) s.awaySince = away ? (s.awaySince ?? now) : null;
}

function betting(t: SbTable): SbSeat[] {
  return t.seats.filter((s): s is SbSeat => !!s && s.staked > 0);
}

/** 締め切ってサイコロを振る（出目はここで決める） */
function close(t: SbTable, now: number, rand: Rand): void {
  t.round += 1;
  t.phase = 'rolling';
  t.dice = [rand(6) + 1, rand(6) + 1, rand(6) + 1];
  t.deadline = now + SB.rollMs;
  t.log = [];
}

/** 精算（配当を payouts に入れる。地下のサーバーが会社のお金に入れる） */
function settle(t: SbTable, now: number): void {
  const d = t.dice!;
  t.history = [[...d] as SbDice, ...t.history].slice(0, SB.history);
  t.log = [];
  for (const s of betting(t)) {
    const pay = sbPayout(s.bets, d);
    s.payout = pay;
    // 鍵は締め切ったときの勝負の番号（round は締め切りで進めた）。1 人 1 回にまとめて入れる
    if (pay > 0) t.payouts.push({ key: sbKey(t, s.pid, 'pay'), pid: s.pid, amount: pay, memo: `シックボー: ${d.join('・')}（${sbDescribe(d)}）の配当` });
    const net = pay - s.staked;
    t.log.push(`${s.name}: ${net > 0 ? `+¥${net.toLocaleString('ja-JP')}` : net < 0 ? `−¥${(-net).toLocaleString('ja-JP')}` : '±0'}${pay > 0 ? `（戻り ¥${pay.toLocaleString('ja-JP')}）` : ''}`);
  }
  t.phase = 'settle';
  t.deadline = now + SB.showSec * 1000;
}

function dropAway(t: SbTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (s && s.awaySince !== null && now - s.awaySince >= SB.awaySec * 1000) t.seats[i] = null;
  }
}

/** 時間を進める（地下のサーバーが 0.25 秒ごとに呼ぶ）。締め切り・結果・次の勝負。戻り値は「変わった」 */
export function sbTick(t: SbTable, now: number, rand: Rand): boolean {
  switch (t.phase) {
    case 'idle':
      if (t.seats.some((s) => s)) {
        openBetting(t);
        return true;
      }
      return false;
    case 'betting': {
      const seated = t.seats.filter((s): s is SbSeat => !!s);
      if (seated.length === 0) {
        t.phase = 'idle';
        t.deadline = 0;
        return true;
      }
      if (betting(t).length === 0) {
        // だれも賭けていない: 締め切りなしで待つ。切れたままの人は席を立たせる
        if (t.deadline !== 0) {
          t.deadline = 0;
          return true;
        }
        const before = seated.length;
        dropAway(t, now);
        if (t.seats.filter((s) => s).length !== before) {
          if (t.seats.every((s) => s === null)) t.phase = 'idle';
          return true;
        }
        return false;
      }
      const allIn = seated.filter((s) => s.awaySince === null).every((s) => s.done);
      if (allIn || now >= t.deadline) {
        close(t, now, rand);
        return true;
      }
      return false;
    }
    case 'rolling':
      if (now < t.deadline) return false;
      settle(t, now);
      return true;
    case 'settle':
      if (now >= t.deadline && t.payouts.length === 0) {
        for (let i = 0; i < t.seats.length; i++) if (t.seats[i]?.leaving) t.seats[i] = null;
        dropAway(t, now);
        if (t.seats.every((s) => s === null)) {
          t.phase = 'idle';
          t.deadline = 0;
          t.dice = null;
        } else openBetting(t);
        return true;
      }
      return false;
  }
}

/** 精算の配当を当て終わった（地下のサーバーが会社のお金に入れたあと） */
export function sbPayoutsDone(t: SbTable, keys: readonly string[]): void {
  t.payouts = t.payouts.filter((p) => !keys.includes(p.key));
}

/**
 * 締め切りの前にサーバーが止まったとき: 賭けた分をすべて返す（返す指示を返す）。台は賭けの前に戻す。
 * 振っている・結果を見せている勝負は、出目が決まっているのでそのまま続ける（止まって戻ったら精算する）
 */
export function sbRefundBetting(t: SbTable, uid: string): BjMoney[] {
  if (t.phase !== 'betting') return [];
  const out: BjMoney[] = [];
  for (const s of betting(t)) out.push({ key: sbKey(t, s.pid, `refund:${uid}`), pid: s.pid, amount: s.staked, memo: 'シックボー: 勝負の中止（賭け金を返す）' });
  openBetting(t);
  return out;
}

/** 1 勝負の精算（phase が settle のとき）。戻った額 − 賭けた額（統合カジノ G2 の収支・G3 の大当たり） */
export function sbRoundResults(t: SbTable): { pid: string; name: string; net: number }[] {
  if (t.phase !== 'settle') return [];
  return betting(t).map((s) => ({ pid: s.pid, name: s.name, net: (s.payout ?? 0) - s.staked }));
}

/** 画面に出す形 */
export interface SbView {
  id: string;
  game: 'sicbo';
  minBet: number;
  phase: SbPhase;
  deadline: number;
  round: number;
  /** 出目（振っている間・結果を見せる間。締め切ったあとなので、見えても賭けには使えない） */
  dice: SbDice | null;
  history: SbDice[];
  seats: ({ pid: string; name: string; bets: SbBets; staked: number; done: boolean; payout: number | null; away: boolean; leaving: boolean } | null)[];
  log: string[];
}

export function sbView(t: SbTable): SbView {
  return {
    id: t.id,
    game: 'sicbo',
    minBet: t.minBet,
    phase: t.phase,
    deadline: t.deadline,
    round: t.round,
    dice: t.phase === 'rolling' || t.phase === 'settle' ? (t.dice ? ([...t.dice] as SbDice) : null) : null,
    history: t.history.map((d) => [...d] as SbDice),
    seats: t.seats.map((s) => (s ? { pid: s.pid, name: s.name, bets: { ...s.bets }, staked: s.staked, done: s.done, payout: s.payout, away: s.awaySince !== null, leaving: s.leaving } : null)),
    log: [...t.log],
  };
}
