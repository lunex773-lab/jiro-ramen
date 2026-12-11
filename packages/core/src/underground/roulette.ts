// 高級カジノのルーレット（統合カジノ G5 2026-12-11。計画 docs/GRAND_CASINO_PLAN.md 8 章・13 章）。
//
// ■ 決まり（オーナーの回答 Q9・Q10 と 2026-12-11 の指示）
//   ・ヨーロピアン（0 が 1 つ・37 の穴）。抽選はサーバーの暗号の乱数で、締め切ったときに決める（端末は玉をその穴に落とす動きを見せるだけ）
//   ・配当（賭け金を含めて戻る額）: 1 目 36 倍・2 目 18 倍・3 目 12 倍・4 目 9 倍・6 目 6 倍・ダズン/カラム 3 倍・赤黒/奇数偶数/前半後半 2 倍。
//     どの賭けも「36 ÷ 賭けた数の個数」倍が戻る（0 に止まると外側の賭けは負け。ラ・パルタージュはない）。胴元の取り分はどれも 1/37（2.7%）
//   ・0 にかかる賭け: 0-1・0-2・0-3 は 2 目、0-1-2・0-2-3 は 3 目（12 倍）、0-1-2-3 は 4 目（9 倍）。コール・ベット（ヴォアザンなど）はない
//   ・最低額は本物のカジノと同じ数え方（オーナーの指示）: 内側（数字の賭け）は合計が台の最低額以上で、1 か所は最低額の 1/10 から。
//     外側（赤黒・奇数偶数・前半後半・ダズン・カラム）は 1 か所ごとに最低額以上。上限はない（通信の決まりの 1 か所 ¥10兆 まで）
//   ・4 席。賭けは最初の賭けが届いてから 20 秒（席の全員が賭けたらすぐ）締め切る。玉が回るのは 10 秒、結果と配当を見せるのは 6 秒
//   ・端末は置いたチップをまとめて送る（1 回の賭けで 1 回の支払い。押すたびには送らない: 無料枠の通信を抑える）。
//     締め切りの前なら足して送れる・取り消せる（取り消すと払った分を全部返す）
//   ・切れた人の賭けもそのまま勝負する（払い戻しは会社に入る）。60 秒戻らない人は勝負の終わりで席を立つ
// この決まりは純粋な関数で、お金は「払う・戻す」の指示（BjMoney）として返し、地下のサーバーが市場の会社のお金を動かしてから当てる（二重にしない鍵つき）

import type { BjMoney, Rand } from './blackjack';

export const RL = {
  minBetDefault: 1_000_000,
  seats: 4,
  /** 最初の賭けが届いてから締め切るまで */
  betSec: 20,
  /** 玉が回る時間（締め切りから結果まで） */
  spinMs: 10_000,
  /** 結果と配当を見せる時間（次の賭けまで） */
  showSec: 6,
  /** 切れたまま席を立たせるまで */
  awaySec: 60,
  /** 出た数字の履歴の数 */
  history: 18,
  /** 1 か所の上限（通信の決まりの上限。配当の 36 倍でも安全な整数に収まる） */
  maxSpot: 1e13,
} as const;

/** ホイールの数字の並び（ヨーロピアン。0 から時計回り） */
export const RL_WHEEL: readonly number[] = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];

const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

/** 数字の色 */
export function rlColor(n: number): 'red' | 'black' | 'green' {
  return n === 0 ? 'green' : REDS.has(n) ? 'red' : 'black';
}

export type RlSpotKind = 'straight' | 'split' | 'street' | 'corner' | 'line' | 'trio' | 'four' | 'dozen' | 'column' | 'even';

/** 賭ける所（ID は内側なら数字を小さい順に - でつないだもの。外側は名前） */
export interface RlSpot {
  id: string;
  kind: RlSpotKind;
  nums: readonly number[];
  /** 内側（数字の賭け） */
  inside: boolean;
  /** 当たったときに戻る倍率（賭け金を含む） */
  mult: number;
  /** 名前（画面に出す） */
  label: string;
}

function makeSpots(): Map<string, RlSpot> {
  const m = new Map<string, RlSpot>();
  const add = (kind: RlSpotKind, nums: number[], label: string, id?: string) => {
    const sorted = [...nums].sort((a, b) => a - b);
    const sid = id ?? sorted.join('-');
    m.set(sid, { id: sid, kind, nums: sorted, inside: !id, mult: 36 / sorted.length, label });
  };
  for (let n = 0; n <= 36; n++) add('straight', [n], `${n}`);
  // 2 目: 同じ列の隣（1-2・2-3）、隣の列（n と n+3）、0 と 1・2・3
  for (let n = 1; n <= 36; n++) {
    if ((n - 1) % 3 < 2) add('split', [n, n + 1], `${n}-${n + 1}`);
    if (n <= 33) add('split', [n, n + 3], `${n}-${n + 3}`);
  }
  for (const n of [1, 2, 3]) add('split', [0, n], `0-${n}`);
  for (let s = 0; s < 12; s++) add('street', [3 * s + 1, 3 * s + 2, 3 * s + 3], `${3 * s + 1}〜${3 * s + 3}`);
  for (let n = 1; n <= 32; n++) if ((n - 1) % 3 < 2) add('corner', [n, n + 1, n + 3, n + 4], `${n}-${n + 1}-${n + 3}-${n + 4}`);
  for (let s = 0; s < 11; s++) add('line', [3 * s + 1, 3 * s + 2, 3 * s + 3, 3 * s + 4, 3 * s + 5, 3 * s + 6], `${3 * s + 1}〜${3 * s + 6}`);
  add('trio', [0, 1, 2], '0-1-2');
  add('trio', [0, 2, 3], '0-2-3');
  add('four', [0, 1, 2, 3], '0-1-2-3');
  const range = (a: number, b: number, step = 1) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);
  add('dozen', range(1, 12), '1st 12', 'd1');
  add('dozen', range(13, 24), '2nd 12', 'd2');
  add('dozen', range(25, 36), '3rd 12', 'd3');
  add('column', range(1, 34, 3), '2 to 1（下段）', 'c1');
  add('column', range(2, 35, 3), '2 to 1（中段）', 'c2');
  add('column', range(3, 36, 3), '2 to 1（上段）', 'c3');
  add('even', range(1, 36).filter((n) => REDS.has(n)), '赤', 'red');
  add('even', range(1, 36).filter((n) => !REDS.has(n)), '黒', 'black');
  add('even', range(1, 35, 2), '奇数', 'odd');
  add('even', range(2, 36, 2), '偶数', 'even');
  add('even', range(1, 18), '1〜18', 'low');
  add('even', range(19, 36), '19〜36', 'high');
  return m;
}

/** 賭けられる所のすべて（内側 145・外側 12） */
export const RL_SPOTS: ReadonlyMap<string, RlSpot> = makeSpots();

export function rlSpot(id: string): RlSpot | undefined {
  return RL_SPOTS.get(id);
}

/** その所に 1 賭けて、数字 n が出たときに戻る額（倍率。外れは 0） */
export function rlReturn(spotId: string, n: number): number {
  const s = RL_SPOTS.get(spotId);
  return s && s.nums.includes(n) ? s.mult : 0;
}

/** 賭け（所の ID → 円） */
export type RlBets = Record<string, number>;

export function rlBetsTotal(b: RlBets): number {
  let t = 0;
  for (const v of Object.values(b)) t += v;
  return t;
}

/** 賭けを合わせる（足した新しい形） */
export function rlMerge(a: RlBets, b: RlBets): RlBets {
  const out: RlBets = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
  return out;
}

/** 内側の 1 か所の最低（台の最低額の 1/10） */
export function rlInsideMin(minBet: number): number {
  return Math.ceil(minBet / 10);
}

/**
 * 賭けの形が決まりに合うか（合えば null）。本物のカジノと同じ数え方（オーナーの指示 2026-12-11）:
 * 内側は合計が最低額以上で 1 か所は最低額の 1/10 から、外側は 1 か所ごとに最低額以上
 */
export function rlLayoutProblem(bets: RlBets, minBet: number): string | null {
  const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
  const keys = Object.keys(bets);
  if (keys.length === 0) return '賭けがありません';
  let inside = 0;
  for (const k of keys) {
    const s = RL_SPOTS.get(k);
    const v = bets[k]!;
    if (!s) return '賭けられない所です';
    if (!Number.isInteger(v) || v <= 0 || v > RL.maxSpot) return '賭け金が正しくありません';
    if (s.inside) {
      if (v < rlInsideMin(minBet)) return `数字の賭けは 1 か所 ${yen(rlInsideMin(minBet))} からです`;
      inside += v;
    } else if (v < minBet) return `${s.label}は ${yen(minBet)} からです`;
  }
  if (inside > 0 && inside < minBet) return `数字の賭けは合計 ${yen(minBet)} からです（今 ${yen(inside)}）`;
  return null;
}

/** 賭けた形で数字 n が出たときに戻る額（賭け金を含む） */
export function rlPayout(bets: RlBets, n: number): number {
  let pay = 0;
  for (const [k, v] of Object.entries(bets)) pay += v * rlReturn(k, n);
  return pay;
}

// ───────────────────────── 台 ─────────────────────────

/** 段階: 待つ（だれもいない）→ 賭け → 玉が回る → 結果を見せる → 賭け … */
export type RlPhase = 'idle' | 'betting' | 'spinning' | 'settle';

export interface RlSeat {
  pid: string;
  name: string;
  /** この勝負の賭け（払い済み） */
  bets: RlBets;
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

export interface RlTable {
  id: string;
  minBet: number;
  phase: RlPhase;
  seats: (RlSeat | null)[];
  /** 締め切り・結果・次の賭けの時刻（ms）。賭けの段階でまだだれも賭けていなければ 0（締め切りなし） */
  deadline: number;
  round: number;
  /** 出た数字（締め切ったときに決める。回っている間・結果を見せる間だけ） */
  result: number | null;
  /** 出た数字の履歴（新しい順） */
  history: number[];
  /** 精算で戻すお金（地下のサーバーが当てて、済んだら空にする） */
  payouts: BjMoney[];
  /** 最後の勝負の知らせ（画面に出す） */
  log: string[];
}

export function rlNewTable(id: string, minBet: number): RlTable {
  return { id, minBet, phase: 'idle', seats: Array.from({ length: RL.seats }, () => null), deadline: 0, round: 0, result: null, history: [], payouts: [], log: [] };
}

export function rlSeatOf(t: RlTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

function openBetting(t: RlTable): void {
  t.phase = 'betting';
  t.deadline = 0;
  t.result = null;
  for (const s of t.seats) {
    if (!s) continue;
    s.bets = {};
    s.staked = 0;
    s.done = false;
    s.payout = null;
  }
}

/** 座る（空いている席。すでに座っていればその席） */
export function rlSit(t: RlTable, pid: string, name: string): { seat: number } | { error: string } {
  const cur = rlSeatOf(t, pid);
  if (cur >= 0) return { seat: cur };
  const seat = t.seats.findIndex((s) => s === null);
  if (seat < 0) return { error: `満席です（${RL.seats}人まで）` };
  t.seats[seat] = { pid, name, bets: {}, staked: 0, done: false, payout: null, awaySince: null, leaving: false };
  if (t.phase === 'idle') openBetting(t);
  return { seat };
}

/** 賭けの鍵（勝負ごと・人ごと） */
export function rlKey(t: RlTable, pid: string, what: string): string {
  return `rl:${t.id}:${t.round}:${pid}:${what}`;
}

/**
 * 賭けを足せるか（足せるなら null）。今の賭けと合わせた形で決まりを確かめる
 */
export function rlBetProblem(t: RlTable, pid: string, add: RlBets): string | null {
  const s = t.seats[rlSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'betting') return '今は賭けられません（次の勝負を待ってください）';
  if (s.leaving) return '席を立つところです';
  for (const [k, v] of Object.entries(add)) {
    if (!RL_SPOTS.has(k)) return '賭けられない所です';
    if (!Number.isInteger(v) || v <= 0 || v > RL.maxSpot) return '賭け金が正しくありません';
  }
  if (Object.keys(add).length === 0) return '賭けがありません';
  const merged = rlMerge(s.bets, add);
  for (const v of Object.values(merged)) if (v > RL.maxSpot) return '1 か所に賭けられる額を超えています';
  return rlLayoutProblem(merged, t.minBet);
}

/** 賭けを足す（お金を払ってから呼ぶ）。最初の賭けで締め切りの時計が動き出す */
export function rlPlaceBets(t: RlTable, pid: string, add: RlBets, now: number): void {
  const s = t.seats[rlSeatOf(t, pid)];
  if (!s) return;
  s.bets = rlMerge(s.bets, add);
  s.staked += rlBetsTotal(add);
  s.done = true;
  if (t.deadline === 0) t.deadline = now + RL.betSec * 1000;
}

/** 締め切りの前に賭けを取り消す（払った分をすべて戻す指示を返す。返す指示は payouts にも積む） */
export function rlClearBets(t: RlTable, pid: string, uid: string): BjMoney | null {
  const s = t.seats[rlSeatOf(t, pid)];
  if (!s || t.phase !== 'betting' || s.staked <= 0) return null;
  const m: BjMoney = { key: rlKey(t, pid, `back:${uid}`), pid, amount: s.staked, memo: 'ルーレット: 締め切りの前に取り消した賭け金を返す' };
  t.payouts.push(m);
  s.bets = {};
  s.staked = 0;
  s.done = false;
  // だれも賭けていなくなったら、締め切りの時計を止める
  if (!t.seats.some((x) => x && x.staked > 0)) t.deadline = 0;
  return m;
}

/** 席を立つ。玉が回っている間はその勝負の終わりで立つ。賭けの段階で賭けていたら返す（返す指示は payouts に積む） */
export function rlStand(t: RlTable, pid: string, uid: string): void {
  const i = rlSeatOf(t, pid);
  if (i < 0) return;
  const s = t.seats[i]!;
  if (t.phase === 'spinning' && s.staked > 0) {
    s.leaving = true;
    return;
  }
  if (t.phase === 'betting' && s.staked > 0) rlClearBets(t, pid, uid);
  t.seats[i] = null;
  if (t.seats.every((x) => x === null)) {
    t.phase = 'idle';
    t.deadline = 0;
  } else if (t.phase === 'betting' && !t.seats.some((x) => x && x.staked > 0)) t.deadline = 0;
}

/** 切れた・戻った */
export function rlAway(t: RlTable, pid: string, away: boolean, now: number): void {
  const s = t.seats[rlSeatOf(t, pid)];
  if (s) s.awaySince = away ? (s.awaySince ?? now) : null;
}

function betting(t: RlTable): RlSeat[] {
  return t.seats.filter((s): s is RlSeat => !!s && s.staked > 0);
}

/** 締め切って玉を回す（数字はここで決める） */
function close(t: RlTable, now: number, rand: Rand): void {
  t.round += 1;
  t.phase = 'spinning';
  t.result = rand(37);
  t.deadline = now + RL.spinMs;
  t.log = [];
}

/** 精算（配当を payouts に入れる。地下のサーバーが会社のお金に入れる） */
function settle(t: RlTable, now: number): void {
  const n = t.result!;
  t.history = [n, ...t.history].slice(0, RL.history);
  t.log = [];
  for (const s of betting(t)) {
    const pay = rlPayout(s.bets, n);
    s.payout = pay;
    // 鍵は締め切ったときの勝負の番号（round は締め切りで進めた）。1 人 1 回にまとめて入れる
    if (pay > 0) t.payouts.push({ key: rlKey(t, s.pid, 'pay'), pid: s.pid, amount: pay, memo: `ルーレット: ${n}（${RL_COLOR_LABEL[rlColor(n)]}）の配当` });
    const net = pay - s.staked;
    t.log.push(`${s.name}: ${net > 0 ? `+¥${net.toLocaleString('ja-JP')}` : net < 0 ? `−¥${(-net).toLocaleString('ja-JP')}` : '±0'}${pay > 0 ? `（戻り ¥${pay.toLocaleString('ja-JP')}）` : ''}`);
  }
  t.phase = 'settle';
  t.deadline = now + RL.showSec * 1000;
}

export const RL_COLOR_LABEL: Record<'red' | 'black' | 'green', string> = { red: '赤', black: '黒', green: '緑' };

function dropAway(t: RlTable, now: number): void {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (s && s.awaySince !== null && now - s.awaySince >= RL.awaySec * 1000) t.seats[i] = null;
  }
}

/**
 * 時間を進める（地下のサーバーが 0.25 秒ごとに呼ぶ）。締め切り・結果・次の勝負。戻り値は「変わった」
 */
export function rlTick(t: RlTable, now: number, rand: Rand): boolean {
  switch (t.phase) {
    case 'idle':
      if (t.seats.some((s) => s)) {
        openBetting(t);
        return true;
      }
      return false;
    case 'betting': {
      const seated = t.seats.filter((s): s is RlSeat => !!s);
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
    case 'spinning':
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
          t.result = null;
        } else openBetting(t);
        return true;
      }
      return false;
  }
}

/** 精算の配当を当て終わった（地下のサーバーが会社のお金に入れたあと） */
export function rlPayoutsDone(t: RlTable, keys: readonly string[]): void {
  t.payouts = t.payouts.filter((p) => !keys.includes(p.key));
}

/**
 * 締め切りの前にサーバーが止まったとき: 賭けた分をすべて返す（返す指示を返す）。台は賭けの前に戻す。
 * 玉が回っている・結果を見せている勝負は、数字が決まっているのでそのまま続ける（止まって戻ったら精算する）
 */
export function rlRefundBetting(t: RlTable, uid: string): BjMoney[] {
  if (t.phase !== 'betting') return [];
  const out: BjMoney[] = [];
  for (const s of betting(t)) out.push({ key: rlKey(t, s.pid, `refund:${uid}`), pid: s.pid, amount: s.staked, memo: 'ルーレット: 勝負の中止（賭け金を返す）' });
  openBetting(t);
  return out;
}

/** 1 勝負の精算（phase が settle のとき）。戻った額 − 賭けた額（統合カジノ G2 の収支・G3 の大当たり） */
export function rlRoundResults(t: RlTable): { pid: string; name: string; net: number }[] {
  if (t.phase !== 'settle') return [];
  return betting(t).map((s) => ({ pid: s.pid, name: s.name, net: (s.payout ?? 0) - s.staked }));
}

/** 画面に出す形 */
export interface RlView {
  id: string;
  game: 'roulette';
  minBet: number;
  phase: RlPhase;
  deadline: number;
  round: number;
  /** 出た数字（回っている間・結果を見せる間。締め切ったあとなので、見えても賭けには使えない） */
  result: number | null;
  history: number[];
  seats: ({ pid: string; name: string; bets: RlBets; staked: number; done: boolean; payout: number | null; away: boolean; leaving: boolean } | null)[];
  log: string[];
}

export function rlView(t: RlTable): RlView {
  return {
    id: t.id,
    game: 'roulette',
    minBet: t.minBet,
    phase: t.phase,
    deadline: t.deadline,
    round: t.round,
    result: t.phase === 'spinning' || t.phase === 'settle' ? t.result : null,
    history: [...t.history],
    seats: t.seats.map((s) => (s ? { pid: s.pid, name: s.name, bets: { ...s.bets }, staked: s.staked, done: s.done, payout: s.payout, away: s.awaySince !== null, leaving: s.leaving } : null)),
    log: [...t.log],
  };
}
