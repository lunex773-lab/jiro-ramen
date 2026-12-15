// 高級カジノのクラップス（統合カジノ G8 2026-12-15。計画 docs/GRAND_CASINO_PLAN.md 8 章・16 章）。
//
// ■ 決まり（オーナーの回答 Q9・Q10 と 2026-12-15 の回答）
//   ・サイコロ 2 個。出目はサーバーの暗号の乱数で、投げたときに決める（端末は台を転がって奥の壁に当たり、その目に止まる動きを見せるだけ）
//   ・賭けは **パスライン・ドントパス・カム・ドントカム・オッズ（元の賭けの 2 倍まで）・フィールド・プレイス**（ハードウェイ・1 回きりの賭けはない）
//   ・カムアウト（ポイントがないときの投げ）: パスは 7・11 で勝ち、2・3・12 で負け。ドントパスは 2・3 で勝ち、12 は引き分け（バー 12。賭けは残る）、7・11 で負け。
//     4・5・6・8・9・10 はポイントになる。ポイントのあとは、パスはポイントが 7 より先に出たら勝ち、ドントパスは 7 が先なら勝ち
//   ・カム・ドントカム（ポイントのあとに置ける）は、次の投げをその人だけのカムアウトとして同じ決まり。数が出たらその数に動き、その数と 7 のどちらが先かで決まる
//   ・オッズは本当の確率どおり払う（胴元の取り分 0）。パス・カム: 4・10 は 2:1、5・9 は 3:2、6・8 は 6:5。ドント: 4・10 は 1:2、5・9 は 2:3、6・8 は 5:6。
//     カムのオッズはカムアウトの投げでは休み（決まったら返す）。ドントのオッズはいつも働く
//   ・フィールド（1 回きり）: 3・4・9・10・11 は 2 倍、2・12 は 3 倍（賭け金を含めて戻る額）。5・6・7・8 は負け
//   ・プレイス: 4・10 は 2.8 倍（9:5）、5・9 は 2.4 倍（7:5）、6・8 は 7:6 で約 2.17 倍。当たっても賭けは台に残る。カムアウトの投げでは休み（7 でも負けない）
//   ・端数の円は切り捨てる（オッズ・プレイスの 7:6 など）
//   ・最低額: **どの賭けも 1 か所 ¥100万 から**（オッズも。オーナーの回答）。オッズは元の賭けの 2 倍まで。上限はない（通信の決まりの 1 か所 ¥10兆 まで）
//   ・4 席。**シューター（投げる人）は席の人が順番に**: 自分の番に画面をはじく（「投げる」）。台に賭けがあれば 10 秒で自動で投げる。
//     7 アウト（ポイントのあとの 7）で次の席の人に回る。投げるまでは全員が賭けられる。切れているシューターは次の人に回す
//   ・決まった賭けは戻る額を 1 投ごとに 1 人 1 回にまとめて払い、台から下げる（プレイスだけは当たっても残る）
//   ・下げる: プレイス・オッズ・フィールド・数に動く前の賭け（カムアウトのパス・ドントパス、動く前のカム・ドントカム）は、投げる前ならいつでも下げられる（全額返す）。
//     数に動いた賭け（ポイントのあとのパスライン・ドントパス、数に動いたカム・ドントカム）は決まるまで下げられない。席を立っても、その賭けは決まるまで勝負が続く
//   ・切れた人の賭けもそのまま勝負する。60 秒戻らない人は下げられる賭けを返して席を立つ（決まっていない賭けは続く）
//   ・期待値は 36 通りの確率で確かめる（test/craps.test.ts）。胴元の取り分: パス・カム 1.41%、ドントパス・ドントカム 1.40%（12 の引き分けを 1 回の勝負と数えると 1.36%）、
//     フィールド 5.56%、プレイス 4・10 6.67%・5・9 4.00%・6・8 1.52%、オッズ 0
// この決まりは純粋な関数で、お金は「払う・戻す」の指示（BjMoney）として返し、地下のサーバーが市場の会社のお金を動かしてから当てる（二重にしない鍵つき）

import type { BjMoney, Rand } from './blackjack';

export const CR = {
  minBetDefault: 1_000_000,
  seats: 4,
  /** シューターが投げるまで（台に賭けがあるとき。過ぎたら自動で投げる。オーナーの回答） */
  throwSec: 10,
  /** 投げてから止まるまで（台を転がって奥の壁に当たり、止まって目を読む） */
  rollMs: 3600,
  /** 結果と配当を見せる時間（次の賭けまで） */
  showSec: 3.5,
  /** 切れたまま席を立たせるまで */
  awaySec: 60,
  /** 出目の履歴の数 */
  history: 24,
  /** 1 か所の上限（通信の決まりの上限。1 投で戻る額の合計を足しても安全な整数に収まる） */
  maxSpot: 1e13,
  /** オッズは元の賭けの何倍まで（オーナーの回答: 2 倍） */
  oddsMax: 2,
} as const;

/** ポイントになる数 */
export const CR_POINTS = [4, 5, 6, 8, 9, 10] as const;

/** サイコロ 2 個の出目（1〜6） */
export type CrDice = [number, number];

/**
 * 賭けの種類: pass・dpass（ドントパス）・come・dcome（動く前のカム・ドントカム）・field・place・
 * passOdds・dpassOdds（パスライン・ドントパスのオッズ）・comePt・dcomePt（数に動いたカム・ドントカム）・comeOdds・dcomeOdds
 */
export type CrKind = 'pass' | 'dpass' | 'come' | 'dcome' | 'field' | 'place' | 'passOdds' | 'dpassOdds' | 'comePt' | 'dcomePt' | 'comeOdds' | 'dcomeOdds';

/** 賭ける所 */
export interface CrSpot {
  /** pass・dpass・come・dcome・field・po・dpo・p4〜p10・c4〜c10・dc4〜dc10・co4〜co10・dco4〜dco10 */
  id: string;
  kind: CrKind;
  /** 名前（画面に出す） */
  label: string;
  /** 数（プレイス・数に動いたカム・そのオッズ） */
  num: number | null;
  /** オッズが乗る元の賭け（オッズだけ） */
  base: string | null;
  /** 自分で置ける（数に動いたカム・ドントカムは、カムが動いてできる） */
  addable: boolean;
}

function makeSpots(): Map<string, CrSpot> {
  const m = new Map<string, CrSpot>();
  const add = (id: string, kind: CrKind, label: string, num: number | null = null, base: string | null = null, addable = true) => m.set(id, { id, kind, label, num, base, addable });
  add('pass', 'pass', 'パスライン');
  add('dpass', 'dpass', 'ドントパス');
  add('come', 'come', 'カム');
  add('dcome', 'dcome', 'ドントカム');
  add('field', 'field', 'フィールド');
  add('po', 'passOdds', 'パスラインのオッズ', null, 'pass');
  add('dpo', 'dpassOdds', 'ドントパスのオッズ', null, 'dpass');
  for (const n of CR_POINTS) {
    add(`p${n}`, 'place', `プレイス ${n}`, n);
    add(`c${n}`, 'comePt', `カム ${n}`, n, null, false);
    add(`dc${n}`, 'dcomePt', `ドントカム ${n}`, n, null, false);
    add(`co${n}`, 'comeOdds', `カム ${n} のオッズ`, n, `c${n}`);
    add(`dco${n}`, 'dcomeOdds', `ドントカム ${n} のオッズ`, n, `dc${n}`);
  }
  return m;
}

/** 賭けられる所のすべて（線の賭け 4・フィールド 1・線のオッズ 2・数ごと 6 × 5 = 37） */
export const CR_SPOTS: ReadonlyMap<string, CrSpot> = makeSpots();

export function crSpot(id: string): CrSpot | undefined {
  return CR_SPOTS.get(id);
}

/** 合計 s が出る組み合わせの数（36 通りのうち） */
export function crWays(s: number): number {
  return s < 2 || s > 12 ? 0 : 6 - Math.abs(s - 7);
}

export function crSum(d: readonly number[]): number {
  return d[0]! + d[1]!;
}

/** オッズ（パス・カム）の儲けの比（儲け:賭け金） */
const ODDS: Readonly<Record<number, readonly [number, number]>> = { 4: [2, 1], 10: [2, 1], 5: [3, 2], 9: [3, 2], 6: [6, 5], 8: [6, 5] };
/** オッズ（ドント）の儲けの比 */
const LAY: Readonly<Record<number, readonly [number, number]>> = { 4: [1, 2], 10: [1, 2], 5: [2, 3], 9: [2, 3], 6: [5, 6], 8: [5, 6] };
/** プレイスの儲けの比 */
const PLACE: Readonly<Record<number, readonly [number, number]>> = { 4: [9, 5], 10: [9, 5], 5: [7, 5], 9: [7, 5], 6: [7, 6], 8: [7, 6] };

/** 儲け（賭け金は含まない。端数の円は切り捨て） */
export function crProfit(kind: 'odds' | 'lay' | 'place', n: number, bet: number): number {
  const r = (kind === 'odds' ? ODDS : kind === 'lay' ? LAY : PLACE)[n];
  return r ? Math.floor((bet * r[0]) / r[1]) : 0;
}

/** 賭け（所の ID → 円） */
export type CrBets = Record<string, number>;

export function crBetsTotal(b: CrBets): number {
  let t = 0;
  for (const v of Object.values(b)) t += v;
  return t;
}

/** 賭けを合わせる（足した新しい形） */
export function crMerge(a: CrBets, b: CrBets): CrBets {
  const out: CrBets = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
  return out;
}

/** 1 投の結果（1 人分） */
export interface CrRollOut {
  /** 戻る額（勝った賭けの賭け金＋儲け・プレイスの儲け・休みで返すオッズ） */
  back: number;
  /** 決まった分の収支（勝ちは儲け、負けは賭け金のマイナス。残る賭け・引き分けは 0） */
  net: number;
  /** 投げたあとに台に残る賭け（カムは数に動く） */
  bets: CrBets;
  /** 勝った所（プレイスは当たった所。賭けは残る） */
  won: string[];
  /** 負けた所 */
  lost: string[];
  /** 休みで返した所（カムアウトの投げで決まったカムのオッズ） */
  off: string[];
}

/**
 * 1 人の賭け bets を、ポイント point（null はカムアウト）の台で出目 d を投げたときの結果（純粋な関数。期待値の検算もこれで）。
 * 数に動く前のカム・ドントカムは、同じ投げで決まった数の賭けと重ならないように、決まった後に動かす
 */
export function crRoll(bets: CrBets, point: number | null, d: readonly number[]): CrRollOut {
  const s = crSum(d);
  const out: CrBets = {};
  const o: CrRollOut = { back: 0, net: 0, bets: out, won: [], lost: [], off: [] };
  const keep = (k: string, v: number) => {
    out[k] = (out[k] ?? 0) + v;
  };
  const win = (k: string, v: number, profit: number) => {
    o.back += v + profit;
    o.net += profit;
    o.won.push(k);
  };
  const lose = (k: string, v: number) => {
    o.net -= v;
    o.lost.push(k);
  };
  const off = (k: string, v: number) => {
    o.back += v;
    o.off.push(k);
  };
  const moves: [string, number][] = [];
  for (const [k, v] of Object.entries(bets)) {
    const sp = CR_SPOTS.get(k);
    if (!sp || !(v > 0)) continue;
    const n = sp.num;
    switch (sp.kind) {
      case 'field':
        if (s === 2 || s === 12) win(k, v, 2 * v);
        else if (s === 3 || s === 4 || s === 9 || s === 10 || s === 11) win(k, v, v);
        else lose(k, v);
        break;
      case 'pass':
        if (point === null) {
          if (s === 7 || s === 11) win(k, v, v);
          else if (s === 2 || s === 3 || s === 12) lose(k, v);
          else keep(k, v);
        } else if (s === point) win(k, v, v);
        else if (s === 7) lose(k, v);
        else keep(k, v);
        break;
      case 'dpass':
        if (point === null) {
          if (s === 2 || s === 3) win(k, v, v);
          else if (s === 7 || s === 11) lose(k, v);
          // 12 は引き分け（賭けは残る）・数はポイントになる
          else keep(k, v);
        } else if (s === 7) win(k, v, v);
        else if (s === point) lose(k, v);
        else keep(k, v);
        break;
      case 'passOdds':
        // ポイントがないときにはない（あれば返す）
        if (point === null) off(k, v);
        else if (s === point) win(k, v, crProfit('odds', point, v));
        else if (s === 7) lose(k, v);
        else keep(k, v);
        break;
      case 'dpassOdds':
        if (point === null) off(k, v);
        else if (s === 7) win(k, v, crProfit('lay', point, v));
        else if (s === point) lose(k, v);
        else keep(k, v);
        break;
      case 'come':
        if (s === 7 || s === 11) win(k, v, v);
        else if (s === 2 || s === 3 || s === 12) lose(k, v);
        else moves.push([`c${s}`, v]);
        break;
      case 'dcome':
        if (s === 2 || s === 3) win(k, v, v);
        else if (s === 7 || s === 11) lose(k, v);
        else if (s === 12) keep(k, v);
        else moves.push([`dc${s}`, v]);
        break;
      case 'comePt':
        if (s === n) win(k, v, v);
        else if (s === 7) lose(k, v);
        else keep(k, v);
        break;
      case 'comeOdds':
        // カムアウトの投げでは休み: 決まったら返す
        if (s === n) {
          if (point === null) off(k, v);
          else win(k, v, crProfit('odds', n, v));
        } else if (s === 7) {
          if (point === null) off(k, v);
          else lose(k, v);
        } else keep(k, v);
        break;
      case 'dcomePt':
        if (s === 7) win(k, v, v);
        else if (s === n) lose(k, v);
        else keep(k, v);
        break;
      case 'dcomeOdds':
        if (s === 7) win(k, v, crProfit('lay', n!, v));
        else if (s === n) lose(k, v);
        else keep(k, v);
        break;
      case 'place':
        // カムアウトの投げでは休み。当たったら儲けだけ払い、賭けは残る
        if (point !== null && s === n) {
          const p = crProfit('place', n, v);
          o.back += p;
          o.net += p;
          o.won.push(k);
          keep(k, v);
        } else if (point !== null && s === 7) lose(k, v);
        else keep(k, v);
        break;
    }
  }
  for (const [k, v] of moves) keep(k, v);
  return o;
}

/** 投げの区切り: natural（カムアウトの 7・11）・craps（カムアウトの 2・3・12）・point（ポイントが決まった）・made（ポイント成功）・sevenOut（7 アウト）・roll（それ以外） */
export type CrEvent = 'natural' | 'craps' | 'point' | 'made' | 'sevenOut' | 'roll';

/** 投げたあとのポイントと区切り */
export function crAfter(point: number | null, s: number): { point: number | null; event: CrEvent } {
  if (point === null) {
    if (s === 7 || s === 11) return { point: null, event: 'natural' };
    if (s === 2 || s === 3 || s === 12) return { point: null, event: 'craps' };
    return { point: s, event: 'point' };
  }
  if (s === point) return { point: null, event: 'made' };
  if (s === 7) return { point: null, event: 'sevenOut' };
  return { point, event: 'roll' };
}

/** 区切りの短い説明（画面・知らせ） */
export function crEventText(event: CrEvent, s: number): string {
  switch (event) {
    case 'natural':
      return `${s}（ナチュラル）: パスラインの勝ち`;
    case 'craps':
      return `${s}（クラップス）: パスラインの負け${s === 12 ? '・ドントパスは引き分け' : ''}`;
    case 'point':
      return `ポイントは ${s}`;
    case 'made':
      return `${s}: ポイント成功（パスラインの勝ち）`;
    case 'sevenOut':
      return '7 アウト（ドントパスの勝ち・シューター交代）';
    case 'roll':
      return `${s}`;
  }
}

// ───────────────────────── 台 ─────────────────────────

/** 段階: 待つ（だれもいない）→ 賭け（シューターが投げるまで）→ サイコロが転がる → 結果を見せる → 賭け … */
export type CrPhase = 'idle' | 'betting' | 'rolling' | 'settle';

/** 投げ方（端末がはじいた強さ 0〜1 と向き −1〜1。全員が同じ転がりを見る。自動で投げたときは null） */
export interface CrFx {
  p: number;
  a: number;
}

/** 1 投の結果（席ごと。結果を見せる間に光らせる） */
export interface CrLast {
  back: number;
  net: number;
  won: string[];
  lost: string[];
  off: string[];
}

export interface CrSeat {
  pid: string;
  name: string;
  /** 台にある賭け（払い済み） */
  bets: CrBets;
  /** この投げの前に足した分（取り消せる） */
  fresh: CrBets;
  /** 最後の投げの結果（その投げに賭けがなければ null。次の賭けで消す） */
  last: CrLast | null;
  /** 切れた時刻（つながっていれば null） */
  awaySince: number | null;
  /** 席を立つ（決まっていない賭けが決まったら席が空く） */
  leaving: boolean;
}

export interface CrTable {
  id: string;
  minBet: number;
  phase: CrPhase;
  seats: (CrSeat | null)[];
  /** 自動で投げる・結果・次の賭けの時刻（ms）。賭けの段階で台に賭けがなければ 0 */
  deadline: number;
  /** 投げた数（精算の鍵） */
  round: number;
  /** ポイント（null はカムアウト） */
  point: number | null;
  /** シューターの席（いなければ −1） */
  shooter: number;
  /** この投げを投げた席（自動で投げたときもシューターの席。いなければ −1） */
  thrower: number;
  /** 投げ方（自動は null） */
  fx: CrFx | null;
  /** 出目（投げたときに決める。転がっている間・結果を見せる間だけ） */
  dice: CrDice | null;
  /** 最後の投げの区切り */
  event: CrEvent | null;
  /** 出目の履歴（新しい順） */
  history: CrDice[];
  /** 精算・返す賭け金（地下のサーバーが当てて、済んだら消す） */
  payouts: BjMoney[];
  /** 返す指示の通し番号（席を立たせたときの鍵） */
  seq: number;
  /** 最後の投げの知らせ（画面に出す） */
  log: string[];
}

export function crNewTable(id: string, minBet: number): CrTable {
  return { id, minBet, phase: 'idle', seats: Array.from({ length: CR.seats }, () => null), deadline: 0, round: 0, point: null, shooter: -1, thrower: -1, fx: null, dice: null, event: null, history: [], payouts: [], seq: 0, log: [] };
}

export function crSeatOf(t: CrTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

function hasBets(s: CrSeat | null): boolean {
  return !!s && Object.keys(s.bets).length > 0;
}

/** 台に賭けがある（だれかの） */
export function crTableHasBets(t: CrTable): boolean {
  return t.seats.some(hasBets);
}

/** 席を立つ人・切れた人を外して、次のシューター（from の次の席から。つながっている人を先に。いなければ −1） */
function nextShooter(t: CrTable, from: number): number {
  const n = t.seats.length;
  let away = -1;
  for (let k = 1; k <= n; k++) {
    const i = (((from + k) % n) + n) % n;
    const s = t.seats[i];
    if (!s || s.leaving) continue;
    if (s.awaySince === null) return i;
    if (away < 0) away = i;
  }
  return away;
}

/** シューターが席を立った・切れたら次の人へ（切れた人しかいなければ、その人のまま自動で投げる） */
function fixShooter(t: CrTable): void {
  const cur = t.shooter >= 0 ? t.seats[t.shooter] : null;
  if (cur && !cur.leaving && cur.awaySince === null) return;
  const next = nextShooter(t, t.shooter);
  if (next >= 0 && t.seats[next]!.awaySince === null) t.shooter = next;
  else if (!cur || cur.leaving) t.shooter = next;
}

function openBetting(t: CrTable, now: number): void {
  t.phase = 'betting';
  t.dice = null;
  t.fx = null;
  for (const s of t.seats) {
    if (!s) continue;
    s.fresh = {};
    s.last = null;
  }
  fixShooter(t);
  t.deadline = crTableHasBets(t) ? now + CR.throwSec * 1000 : 0;
}

/** 座る（空いている席。すでに座っていればその席。席を立つところだった人は戻る） */
export function crSit(t: CrTable, pid: string, name: string): { seat: number } | { error: string } {
  const cur = crSeatOf(t, pid);
  if (cur >= 0) {
    const s = t.seats[cur]!;
    s.leaving = false;
    s.awaySince = null;
    if (t.shooter < 0) t.shooter = cur;
    if (t.phase === 'betting') fixShooter(t);
    return { seat: cur };
  }
  const seat = t.seats.findIndex((s) => s === null);
  if (seat < 0) return { error: `満席です（${CR.seats}人まで）` };
  t.seats[seat] = { pid, name, bets: {}, fresh: {}, last: null, awaySince: null, leaving: false };
  if (t.phase === 'idle') {
    t.shooter = seat;
    openBetting(t, 0);
  } else {
    if (t.shooter < 0 || !t.seats[t.shooter] || t.seats[t.shooter]!.leaving) t.shooter = seat;
    // 切れたシューターしかいなかった: 座った人に回す
    if (t.phase === 'betting') fixShooter(t);
  }
  return { seat };
}

/** 鍵（投げごと・人ごと） */
export function crKey(t: CrTable, pid: string, what: string): string {
  return `cr:${t.id}:${t.round}:${pid}:${what}`;
}

const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

/** 賭けを足せるか（足せるなら null）。今の賭けと合わせた形で決まりを確かめる */
export function crBetProblem(t: CrTable, pid: string, add: CrBets): string | null {
  const s = t.seats[crSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'betting') return '今は賭けられません（サイコロが止まるのを待ってください）';
  if (s.leaving) return '席を立つところです';
  const keys = Object.keys(add);
  if (keys.length === 0) return '賭けがありません';
  for (const k of keys) {
    const sp = CR_SPOTS.get(k);
    const v = add[k]!;
    if (!sp || !sp.addable) return '賭けられない所です';
    if (!Number.isInteger(v) || v <= 0 || v > CR.maxSpot) return '賭け金が正しくありません';
    if ((sp.kind === 'pass' || sp.kind === 'dpass') && t.point !== null) return 'パスライン・ドントパスはカムアウト（ポイントがないとき）だけです';
    if ((sp.kind === 'come' || sp.kind === 'dcome') && t.point === null) return 'カム・ドントカムはポイントが決まってからです';
    if ((sp.kind === 'passOdds' || sp.kind === 'dpassOdds') && t.point === null) return 'オッズはポイントが決まってからです';
  }
  const merged = crMerge(s.bets, add);
  for (const k of keys) {
    const sp = CR_SPOTS.get(k)!;
    const v = merged[k]!;
    if (v > CR.maxSpot) return '1 か所に賭けられる額を超えています';
    if (v < t.minBet) return `${sp.label}は ${yen(t.minBet)} からです`;
    if (sp.base) {
      const base = merged[sp.base] ?? 0;
      if (base <= 0) return `${CR_SPOTS.get(sp.base)!.label}がないとオッズは賭けられません`;
      if (v > CR.oddsMax * base) return `オッズは元の賭けの ${CR.oddsMax} 倍（${yen(CR.oddsMax * base)}）までです`;
    }
  }
  return null;
}

/** 賭けを足す（お金を払ってから呼ぶ）。台に初めて賭けが乗ったら自動で投げる時計が動き出す */
export function crPlaceBets(t: CrTable, pid: string, add: CrBets, now: number): void {
  const s = t.seats[crSeatOf(t, pid)];
  if (!s) return;
  s.bets = crMerge(s.bets, add);
  s.fresh = crMerge(s.fresh, add);
  if (t.deadline === 0 && t.phase === 'betting') t.deadline = now + CR.throwSec * 1000;
}

/** 投げる前なら下げられる所か（プレイス・オッズ・フィールド・数に動く前の賭け。この投げの前に置いた分は全部） */
export function crCanDown(t: CrTable, s: CrSeat, k: string): boolean {
  const sp = CR_SPOTS.get(k);
  if (!sp || !(s.bets[k]! > 0)) return false;
  if ((s.fresh[k] ?? 0) >= s.bets[k]!) return true;
  switch (sp.kind) {
    case 'place':
    case 'passOdds':
    case 'dpassOdds':
    case 'comeOdds':
    case 'dcomeOdds':
    case 'field':
    case 'come':
    case 'dcome':
      return true;
    case 'pass':
    case 'dpass':
      return t.point === null;
    default:
      return false;
  }
}

/** 下げて返す（下げた額の合計。賭けとこの投げの前に足した分から消す） */
function takeDown(s: CrSeat, spots: readonly string[]): number {
  let sum = 0;
  for (const k of spots) {
    const v = s.bets[k] ?? 0;
    if (v <= 0) continue;
    sum += v;
    delete s.bets[k];
    delete s.fresh[k];
  }
  return sum;
}

function refund(t: CrTable, s: CrSeat, amount: number, what: string, memo: string): BjMoney | null {
  if (amount <= 0) return null;
  const m: BjMoney = { key: crKey(t, s.pid, what), pid: s.pid, amount, memo };
  t.payouts.push(m);
  return m;
}

/** 投げる前に、この投げの前に足した分を取り消す（全部返す指示を返す。返す指示は payouts にも積む） */
export function crClearBets(t: CrTable, pid: string, uid: string): BjMoney | null {
  const s = t.seats[crSeatOf(t, pid)];
  if (!s || t.phase !== 'betting') return null;
  let sum = 0;
  for (const [k, v] of Object.entries(s.fresh)) {
    const left = (s.bets[k] ?? 0) - v;
    if (left > 0) s.bets[k] = left;
    else delete s.bets[k];
    sum += v;
  }
  s.fresh = {};
  // オッズの元の賭けを取り消したら、オッズも下げる（今の決まりでは起きない: 元の賭けはオッズより前の投げで置く）
  const orphan = Object.keys(s.bets).filter((k) => {
    const b = CR_SPOTS.get(k)?.base;
    return !!b && !(s.bets[b]! > 0);
  });
  sum += takeDown(s, orphan);
  const m = refund(t, s, sum, `back:${uid}`, 'クラップス: 投げる前に取り消した賭け金を返す');
  if (!crTableHasBets(t)) t.deadline = 0;
  return m;
}

/** 下げる所の問題（下げられるなら null） */
export function crDownProblem(t: CrTable, pid: string, spots: readonly string[]): string | null {
  const s = t.seats[crSeatOf(t, pid)];
  if (!s) return '席に座っていません';
  if (t.phase !== 'betting') return '今は下げられません（サイコロが止まるのを待ってください）';
  if (spots.length === 0) return '下げる賭けがありません';
  for (const k of spots) {
    if (!(s.bets[k]! > 0)) return '下げる賭けがありません';
    if (!crCanDown(t, s, k)) return `${CR_SPOTS.get(k)?.label ?? 'その賭け'}は決まるまで下げられません`;
  }
  return null;
}

/** 投げる前に賭けを下げる（プレイス・オッズなど。全額返す指示を返す。オッズの元の賭けを下げたらオッズも下げる） */
export function crDown(t: CrTable, pid: string, spots: readonly string[], uid: string): BjMoney | null {
  const s = t.seats[crSeatOf(t, pid)];
  if (!s || crDownProblem(t, pid, spots)) return null;
  const all = new Set(spots);
  for (const k of spots) for (const [o, sp] of CR_SPOTS) if (sp.base === k && s.bets[o]! > 0) all.add(o);
  const m = refund(t, s, takeDown(s, [...all]), `down:${uid}`, 'クラップス: 下げた賭け金を返す');
  if (!crTableHasBets(t)) t.deadline = 0;
  return m;
}

/** 席を立つ（下げられる賭けを返し、決まっていない賭けが残れば決まるまで席を立つところ） */
function leave(t: CrTable, i: number, what: string): void {
  const s = t.seats[i]!;
  s.leaving = true;
  const downs = Object.keys(s.bets).filter((k) => crCanDown(t, s, k));
  refund(t, s, takeDown(s, downs), what, 'クラップス: 席を立ったので下げた賭け金を返す');
  if (!hasBets(s)) t.seats[i] = null;
}

/** 席を立つ。転がっている間はその投げの終わりで。下げられる賭けは返す（返す指示は payouts に積む）。決まっていない賭けは決まるまで続く */
export function crStand(t: CrTable, pid: string, uid: string): void {
  const i = crSeatOf(t, pid);
  if (i < 0) return;
  const s = t.seats[i]!;
  if (t.phase === 'rolling') {
    if (hasBets(s)) s.leaving = true;
    else t.seats[i] = null;
  } else leave(t, i, `leave:${uid}`);
  afterSeatChange(t);
}

function afterSeatChange(t: CrTable): void {
  if (t.seats.every((x) => x === null)) {
    t.phase = 'idle';
    t.deadline = 0;
    t.point = null;
    t.shooter = -1;
    t.dice = null;
    return;
  }
  if (t.phase === 'betting') {
    fixShooter(t);
    if (!crTableHasBets(t)) t.deadline = 0;
  }
}

/** 切れた・戻った（切れたシューターは、賭けの段階なら次の人に回す） */
export function crAway(t: CrTable, pid: string, away: boolean, now: number): void {
  const s = t.seats[crSeatOf(t, pid)];
  if (!s) return;
  s.awaySince = away ? (s.awaySince ?? now) : null;
  if (t.phase === 'betting') fixShooter(t);
}

/** 投げられるか（投げられるなら null） */
export function crThrowProblem(t: CrTable, pid: string): string | null {
  const i = crSeatOf(t, pid);
  if (i < 0) return '席に座っていません';
  if (t.phase !== 'betting') return '今は投げられません';
  if (t.shooter !== i) return 'あなたの番ではありません（シューターが投げます）';
  if (!crTableHasBets(t)) return 'だれかが賭けると投げられます';
  return null;
}

function clampFx(fx: CrFx | null): CrFx | null {
  if (!fx || !Number.isFinite(fx.p) || !Number.isFinite(fx.a)) return null;
  return { p: Math.round(Math.min(1, Math.max(0, fx.p)) * 1000) / 1000, a: Math.round(Math.min(1, Math.max(-1, fx.a)) * 1000) / 1000 };
}

/** 投げる（出目はここで決める） */
function close(t: CrTable, now: number, rand: Rand, fx: CrFx | null): void {
  t.round += 1;
  t.phase = 'rolling';
  t.dice = [rand(6) + 1, rand(6) + 1];
  t.thrower = t.shooter;
  t.fx = clampFx(fx);
  t.deadline = now + CR.rollMs;
  t.event = null;
  t.log = [];
  for (const s of t.seats) if (s) s.fresh = {};
}

/** シューターが投げる（crThrowProblem で確かめてから） */
export function crThrow(t: CrTable, pid: string, fx: CrFx | null, now: number, rand: Rand): boolean {
  if (crThrowProblem(t, pid)) return false;
  close(t, now, rand, fx);
  return true;
}

/** 精算（戻る額を payouts に入れる。ポイント・シューターを進める） */
function settle(t: CrTable, now: number): void {
  const d = t.dice!;
  const s = crSum(d);
  t.history = [[d[0], d[1]] as CrDice, ...t.history].slice(0, CR.history);
  t.log = [];
  for (const seat of t.seats) {
    if (!seat) continue;
    if (!hasBets(seat)) {
      seat.last = null;
      continue;
    }
    const r = crRoll(seat.bets, t.point, d);
    seat.bets = r.bets;
    seat.last = { back: r.back, net: r.net, won: r.won, lost: r.lost, off: r.off };
    // 鍵は投げた番号（round は投げたときに進めた）。1 人 1 回にまとめて入れる
    if (r.back > 0) t.payouts.push({ key: crKey(t, seat.pid, 'pay'), pid: seat.pid, amount: r.back, memo: `クラップス: ${d[0]}・${d[1]}（${s}）の配当` });
    if (r.won.length + r.lost.length + r.off.length > 0) {
      const net = r.net;
      t.log.push(`${seat.name}: ${net > 0 ? `+${yen(net)}` : net < 0 ? `−${yen(-net)}` : '±0'}${r.back > 0 ? `（戻り ${yen(r.back)}）` : ''}`);
    }
  }
  const a = crAfter(t.point, s);
  t.point = a.point;
  t.event = a.event;
  t.log.unshift(crEventText(a.event, s));
  // 7 アウト: 次の席の人がシューター
  if (a.event === 'sevenOut') t.shooter = nextShooter(t, t.shooter);
  t.phase = 'settle';
  t.deadline = now + CR.showSec * 1000;
}

/** 切れたまま戻らない人を立たせる（下げられる賭けを返す。決まっていない賭けは続く） */
function dropAway(t: CrTable, now: number): boolean {
  let changed = false;
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (!s || s.awaySince === null || now - s.awaySince < CR.awaySec * 1000) continue;
    if (s.leaving && !Object.keys(s.bets).some((k) => crCanDown(t, s, k))) continue;
    t.seq += 1;
    leave(t, i, `drop${t.seq}`);
    changed = true;
  }
  return changed;
}

/** 時間を進める（地下のサーバーが 0.25 秒ごとに呼ぶ）。自動で投げる・結果・次の投げ。戻り値は「変わった」 */
export function crTick(t: CrTable, now: number, rand: Rand): boolean {
  switch (t.phase) {
    case 'idle':
      if (t.seats.some((s) => s)) {
        openBetting(t, now);
        return true;
      }
      return false;
    case 'betting': {
      if (t.seats.every((s) => s === null)) {
        afterSeatChange(t);
        return true;
      }
      if (!crTableHasBets(t)) {
        // 台に賭けがない: 投げずに待つ。切れたままの人は席を立たせる
        if (t.deadline !== 0) {
          t.deadline = 0;
          return true;
        }
        if (dropAway(t, now)) {
          afterSeatChange(t);
          return true;
        }
        return false;
      }
      if (t.deadline === 0) {
        t.deadline = now + CR.throwSec * 1000;
        return true;
      }
      if (now >= t.deadline) {
        // シューターが投げないまま時間が来た: 自動で投げる
        close(t, now, rand, null);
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
        // 席を立つ人: 下げられる賭けを返し、決まっていない賭けがなければ席を空ける
        for (let i = 0; i < t.seats.length; i++) {
          if (!t.seats[i]?.leaving) continue;
          t.seq += 1;
          leave(t, i, `leave${t.seq}`);
        }
        dropAway(t, now);
        if (t.seats.every((s) => s === null)) afterSeatChange(t);
        else openBetting(t, now);
        return true;
      }
      return false;
  }
}

/** 精算・返す賭け金を当て終わった（地下のサーバーが会社のお金に入れたあと） */
export function crPayoutsDone(t: CrTable, keys: readonly string[]): void {
  t.payouts = t.payouts.filter((p) => !keys.includes(p.key));
}

/**
 * 投げる前にサーバーが止まったとき: この投げの前に足した分を返す（返す指示を返す）。台に残っていた賭けはそのまま（決まるまで続く）。
 * 転がっている・結果を見せている投げは、出目が決まっているのでそのまま続ける（止まって戻ったら精算する）
 */
export function crRefundBetting(t: CrTable, uid: string): BjMoney[] {
  if (t.phase !== 'betting') return [];
  const out: BjMoney[] = [];
  for (const s of t.seats) {
    if (!s) continue;
    const sum = crBetsTotal(s.fresh);
    if (sum <= 0) continue;
    for (const [k, v] of Object.entries(s.fresh)) {
      const left = (s.bets[k] ?? 0) - v;
      if (left > 0) s.bets[k] = left;
      else delete s.bets[k];
    }
    s.fresh = {};
    out.push({ key: crKey(t, s.pid, `refund:${uid}`), pid: s.pid, amount: sum, memo: 'クラップス: 投げる前の中止（賭け金を返す）' });
  }
  t.deadline = 0;
  return out;
}

/** 1 投の精算（phase が settle のとき）。その投げで決まった分の収支（統合カジノ G2 の収支・G3 の大当たり） */
export function crRoundResults(t: CrTable): { pid: string; name: string; net: number }[] {
  if (t.phase !== 'settle') return [];
  return t.seats.filter((s): s is CrSeat => !!s && !!s.last).map((s) => ({ pid: s.pid, name: s.name, net: s.last!.net }));
}

/** 画面に出す形 */
export interface CrView {
  id: string;
  game: 'craps';
  minBet: number;
  phase: CrPhase;
  deadline: number;
  round: number;
  point: number | null;
  shooter: number;
  thrower: number;
  fx: CrFx | null;
  /** 出目（転がっている間・結果を見せる間。投げたあとなので、見えても賭けには使えない） */
  dice: CrDice | null;
  event: CrEvent | null;
  history: CrDice[];
  seats: ({ pid: string; name: string; bets: CrBets; fresh: CrBets; last: CrLast | null; away: boolean; leaving: boolean } | null)[];
  log: string[];
}

export function crView(t: CrTable): CrView {
  const showDice = t.phase === 'rolling' || t.phase === 'settle';
  return {
    id: t.id,
    game: 'craps',
    minBet: t.minBet,
    phase: t.phase,
    deadline: t.deadline,
    round: t.round,
    point: t.point,
    shooter: t.shooter,
    thrower: t.thrower,
    fx: t.fx ? { ...t.fx } : null,
    dice: showDice && t.dice ? [t.dice[0], t.dice[1]] : null,
    event: t.phase === 'settle' ? t.event : null,
    history: t.history.map((d) => [d[0], d[1]] as CrDice),
    seats: t.seats.map((s) =>
      s ? { pid: s.pid, name: s.name, bets: { ...s.bets }, fresh: { ...s.fresh }, last: s.last ? { ...s.last, won: [...s.last.won], lost: [...s.last.lost], off: [...s.last.off] } : null, away: s.awaySince !== null, leaving: s.leaving } : null,
    ),
    log: [...t.log],
  };
}
