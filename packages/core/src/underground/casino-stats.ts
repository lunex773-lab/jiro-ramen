// 統合カジノ G2（2026-12-11。設計書 11 章・計画 docs/GRAND_CASINO_PLAN.md 3-6）: カジノの収支の記録・ランキング・履歴。
//
// ■ 決まり（設計書 11 章・オーナーの回答 Q8・Q12・Q14・Q15）
//   ・純収支 = 確定した勝負で受け取った額 − 本人が出した賭け金。ポーカー・麻雀は本人の出した額と受け取った額の差
//   ・確定した勝負だけを数える（途中の持ち込み・中止して返したお金は数えない）。1 つの勝負は 1 回だけ数える
//   ・集計の鍵は変わらないプレイヤー ID。名前は最後に遊んだときの会社名
//   ・週間は日本時間の月曜 0:00 で切り替わる。生涯はこの機能を始めた日からの累計
//   ・地下 1 階・高級カジノ・VIP のすべてのゲーム（チンチロも）。VIP の入場料はゲームの収支に入れず、別に持つ
//   ・ランキングはこの市場の中。全国（全部の市場）は G10 で足した（下の CSNAT。D1 に 1 日 1 回書く）
// ■ 数える時（ゲームの進行は変えない。地下のサーバーが確定した様子を読む）
//   ブラックジャック・チンチロ: 1 勝負の精算。ポーカー: 1 手の終わり。スロット: 精算して立つとき（座ってから立つまで）。麻雀: 終局の精算

import { DAY_MS, JST_OFFSET_MS, jstDateKey, previousScopeKey, scopeKey } from '../jst';
import { handValue, type BjTable } from './blackjack';
import type { ChTable } from './chinchiro';
import type { HeTable } from './holdem';
import type { UgGame } from './map';
import type { NzStatResult } from './nim';

export const CSTAT = {
  /** 履歴に残す件数（1 件は同じ台で続けて遊んだひとまとまり） */
  hist: 30,
  /** 同じ台の結果をひとまとまりにする間（最後の結果からこの時間のうちなら同じまとまり） */
  mergeMs: 10 * 60_000,
  /** ランキングに出す人数（自分が入っていなければ、自分の順位を別に出す） */
  rankTop: 50,
  /** 記録をまとめて保存する間隔（遊んでいる間。席を立った・勝負がなくなったときはすぐ保存する） */
  flushMs: 30_000,
  /** 記録を始めた日（生涯の収支はこの日から） */
  since: '2026-12-11',
} as const;

/** ゲームの名前（履歴・案内に出す） */
export const UG_GAME_NAME: Record<UgGame, string> = {
  blackjack: 'ブラックジャック',
  holdem: 'ポーカー',
  mahjong: '麻雀',
  slot: 'スロット',
  chinchiro: 'チンチロ',
  roulette: 'ルーレット',
  baccarat: 'バカラ',
  sicbo: 'シックボー',
  craps: 'クラップス',
  pitfall: 'ピットフォール',
  selection: 'SELECTION POKER',
  nimzero: 'ニム零式',
};

/** 履歴の 1 件（同じ台で続けて遊んだひとまとまり） */
export interface CasinoHist {
  g: UgGame;
  /** 台の ID（名前は端末が地図から出す） */
  tb: string;
  /** 最初と最後の結果の時刻 */
  at: number;
  end: number;
  /** ゲームの数（ブラックジャック・チンチロは勝負、ポーカーは手、スロットは回した数、麻雀は対局） */
  n: number;
  /** 純収支（円） */
  net: number;
}

/** 1 人分の記録（地下のサーバーが `cs:<プレイヤー ID>` に保存する） */
export interface CasinoStatRow {
  pid: string;
  /** 最後に遊んだときの会社名 */
  name: string;
  /** 週間（wk の週の分） */
  wk: string;
  wNet: number;
  wGames: number;
  /** wk の前の週の分（週が替わったときに移す。先週のランキングに使う） */
  pwk: string | null;
  pwNet: number;
  pwGames: number;
  /** 生涯 */
  net: number;
  games: number;
  /** 1 回の最大の勝ち（ひとつの勝負・手・スロットの 1 回の座り・麻雀の 1 対局） */
  best: number;
  bestG: UgGame | null;
  bestAt: number;
  /** VIP の入場料（ゲームの収支と分ける）: 払った合計・回数・最後に払った日（日本時間） */
  fee: number;
  feeN: number;
  vipDay: string | null;
  /** 地下 2 階（高級カジノ）に行ったことがある（施設案内・VIP の案内はその人だけに出す） */
  b2: boolean;
  /** 最初に記録した時刻と最後に記録した時刻 */
  first: number;
  at: number;
  /** 履歴（新しい順） */
  hist: CasinoHist[];
  /** ニム零式の成績（遊んだ人だけ。2026-12-23） */
  nz?: NzStat;
}

/** ニム零式の成績（参加は対局の数、ほかはラウンドの数。純損益 = 獲得 − 賭け金） */
export interface NzStat {
  /** 参加した対局・ラウンド */
  m: number;
  r: number;
  w: number;
  l: number;
  /** 引き分け・FOLD（失格も） */
  d: number;
  f: number;
  bet: number;
  got: number;
  /** 週間（wk の週の分） */
  wk: string;
  wr: number;
  wNet: number;
}

/** 確定した勝負の 1 人分の結果 */
export interface CasinoResult {
  pid: string;
  name: string;
  game: UgGame;
  table: string;
  net: number;
  /** ゲームの数 */
  n: number;
  at: number;
  /** ニム零式だけ: 成績に入れる中身 */
  nz?: NzStatResult;
}

/** その時刻の週のキー（日本時間の月曜日。例 'W2026-12-07'） */
export function csWeek(now: number): string {
  return scopeKey('week', jstDateKey(now));
}

export function csNewRow(pid: string, name: string, now: number): CasinoStatRow {
  return { pid, name, wk: csWeek(now), wNet: 0, wGames: 0, pwk: null, pwNet: 0, pwGames: 0, net: 0, games: 0, best: 0, bestG: null, bestAt: 0, fee: 0, feeN: 0, vipDay: null, b2: false, first: now, at: now, hist: [] };
}

/** 週が替わっていたら、今週の分を先週へ移して 0 から（2 週以上たっていれば先週は 0） */
export function csRoll(row: CasinoStatRow, now: number): void {
  const wk = csWeek(now);
  if (row.wk === wk) return;
  if (row.wk === previousScopeKey(wk)) {
    row.pwk = row.wk;
    row.pwNet = row.wNet;
    row.pwGames = row.wGames;
  } else {
    row.pwk = null;
    row.pwNet = 0;
    row.pwGames = 0;
  }
  row.wk = wk;
  row.wNet = 0;
  row.wGames = 0;
}

/** 確定した結果を記録に入れる（週・生涯・最大の勝ち・履歴） */
export function csRecord(row: CasinoStatRow, r: CasinoResult): void {
  csRoll(row, r.at);
  if (r.name) row.name = r.name;
  const net = Math.round(r.net);
  const n = Math.max(1, Math.round(r.n));
  row.wNet += net;
  row.wGames += n;
  row.net += net;
  row.games += n;
  if (net > row.best) {
    row.best = net;
    row.bestG = r.game;
    row.bestAt = r.at;
  }
  const last = row.hist[0];
  if (last && last.tb === r.table && r.at >= last.end && r.at - last.end <= CSTAT.mergeMs) {
    last.n += n;
    last.net += net;
    last.end = r.at;
  } else {
    row.hist.unshift({ g: r.game, tb: r.table, at: r.at, end: r.at, n, net });
    if (row.hist.length > CSTAT.hist) row.hist.length = CSTAT.hist;
  }
  row.at = r.at;
  if (r.nz) nzStatAdd(row, r.nz, net);
}

/** ニム零式の成績に 1 ラウンドを足す（csRecord から。週は csRoll のあとの row.wk） */
function nzStatAdd(row: CasinoStatRow, x: NzStatResult, net: number): void {
  const s = (row.nz ??= { m: 0, r: 0, w: 0, l: 0, d: 0, f: 0, bet: 0, got: 0, wk: row.wk, wr: 0, wNet: 0 });
  if (s.wk !== row.wk) {
    s.wk = row.wk;
    s.wr = 0;
    s.wNet = 0;
  }
  if (x.match) s.m += 1;
  s.r += 1;
  if (x.out === 'win') s.w += 1;
  else if (x.out === 'lose') s.l += 1;
  else if (x.out === 'draw') s.d += 1;
  else s.f += 1;
  s.bet += x.bet;
  s.got += x.got;
  s.wr += 1;
  s.wNet += net;
}

/** VIP の入場料を払った（ゲームの収支とは別） */
export function csFee(row: CasinoStatRow, amount: number, now: number): void {
  row.fee += amount;
  row.feeN += 1;
  row.vipDay = jstDateKey(now);
  row.b2 = true;
}

// ───────────────────────── 各ゲームの確定した結果 ─────────────────────────

/** ブラックジャックの 1 勝負の精算（phase が settle のとき）。賭けた人ごとの純収支（ダブル・スプリット・インシュランスを含む。前の決まりのサレンダーも） */
export function bjRoundResults(t: BjTable): { pid: string; name: string; net: number }[] {
  if (t.phase !== 'settle') return [];
  const dealerBJ = t.dealer.length === 2 && handValue(t.dealer).total === 21;
  const out: { pid: string; name: string; net: number }[] = [];
  for (const s of t.seats) {
    if (!s || s.bet <= 0 || s.hands.length === 0) continue;
    let staked = s.insurance;
    let back = dealerBJ && s.insurance > 0 ? s.insurance * 3 : 0;
    for (const h of s.hands) {
      staked += h.bet;
      back += h.payout ?? 0;
    }
    out.push({ pid: s.pid, name: s.name, net: back - staked });
  }
  return out;
}

/** チンチロの 1 勝負の精算（phase が settle のとき）。寺銭を引いたあとの増減（払えずツケになった分も負けに数える） */
export function chRoundResults(t: ChTable): { pid: string; name: string; net: number }[] {
  if (t.phase !== 'settle') return [];
  const out: { pid: string; name: string; net: number }[] = [];
  for (const s of t.seats) if (s && s.bet > 0 && s.result) out.push({ pid: s.pid, name: s.name, net: s.net });
  return out;
}

/** ポーカーの 1 手の終わり（phase が showdown のとき）。この手で出した額と取った額の差（降りた人は出した分の負け） */
export function heHandResults(t: HeTable): { pid: string; name: string; net: number }[] {
  if (t.phase !== 'showdown') return [];
  const out: { pid: string; name: string; net: number }[] = [];
  for (const s of t.seats) if (s && s.committed > 0) out.push({ pid: s.pid, name: s.name, net: s.won - s.committed });
  return out;
}

// ───────────────────────── 画面に出す形 ─────────────────────────

/** ランキングの期間（今週・先週・生涯） */
export type CsPeriod = 'week' | 'last' | 'life';

export interface CsRankRow {
  rank: number;
  name: string;
  net: number;
  games: number;
  /** 見ている本人 */
  me?: true;
}

export interface CsRanking {
  period: CsPeriod;
  /** 週のキー（生涯は今週のキー） */
  week: string;
  rows: CsRankRow[];
  /** 本人が上位に入っていないときの本人の行（遊んでいなければ null） */
  mine: CsRankRow | null;
  /** 載っている人数 */
  total: number;
}

/** その期間の純収支とゲームの数（その期間に遊んでいなければ null） */
function periodOf(row: CasinoStatRow, period: CsPeriod, wk: string): { net: number; games: number } | null {
  if (period === 'life') return row.games > 0 ? { net: row.net, games: row.games } : null;
  if (period === 'week') return row.wk === wk && row.wGames > 0 ? { net: row.wNet, games: row.wGames } : null;
  const prev = previousScopeKey(wk);
  if (row.wk === prev && row.wGames > 0) return { net: row.wNet, games: row.wGames };
  if (row.pwk === prev && row.pwGames > 0) return { net: row.pwNet, games: row.pwGames };
  return null;
}

/**
 * ランキング（プラスもマイナスも出す）。純収支の多い順、同じならゲームの多い順・名前の順。
 * 同じ純収支は同じ順位（1, 2, 2, 4）
 */
export function csRanking(rows: Iterable<CasinoStatRow>, period: CsPeriod, now: number, me: string | null, top: number = CSTAT.rankTop): CsRanking {
  const wk = csWeek(now);
  const list: { pid: string; name: string; net: number; games: number }[] = [];
  for (const r of rows) {
    const p = periodOf(r, period, wk);
    if (p) list.push({ pid: r.pid, name: r.name, ...p });
  }
  list.sort((a, b) => b.net - a.net || b.games - a.games || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const ranked: (CsRankRow & { pid: string })[] = [];
  list.forEach((x, i) => {
    const prev = ranked[i - 1];
    const rank = prev && prev.net === x.net ? prev.rank : i + 1;
    ranked.push({ pid: x.pid, rank, name: x.name, net: x.net, games: x.games, ...(x.pid === me ? { me: true as const } : {}) });
  });
  const strip = ({ pid: _p, ...r }: CsRankRow & { pid: string }): CsRankRow => r;
  const shown = ranked.slice(0, Math.max(0, top)).map(strip);
  const mineRow = ranked.find((r) => r.pid === me);
  const mine = mineRow && mineRow.rank > 0 && !shown.some((r) => r.me) ? strip(mineRow) : null;
  return { period, week: period === 'last' ? (previousScopeKey(wk) ?? wk) : wk, rows: shown, mine, total: ranked.length };
}

/** 自分のカジノ収支・履歴・VIP の様子（☰ メニュー） */
export interface CsMe {
  week: string;
  wNet: number;
  wGames: number;
  /** 先週（遊んでいなければ null） */
  last: { net: number; games: number } | null;
  net: number;
  games: number;
  best: number;
  bestG: UgGame | null;
  bestAt: number;
  /** VIP の入場料（ゲームの収支とは別） */
  fee: number;
  feeN: number;
  /** 今日（日本時間）の VIP の入場料を払ってある */
  vipToday: boolean;
  vipDay: string | null;
  /** 地下 2 階に行ったことがある */
  b2: boolean;
  hist: CasinoHist[];
  /** 最初に記録した時刻（まだ遊んでいなければ null） */
  first: number | null;
  since: string;
  /** ニム零式の成績（遊んでいなければ null。週が替わっていれば今週の分は 0） */
  nz: NzStat | null;
}

export function csMe(row: CasinoStatRow | undefined, now: number): CsMe {
  const wk = csWeek(now);
  const week = row && row.wk === wk ? { wNet: row.wNet, wGames: row.wGames } : { wNet: 0, wGames: 0 };
  return {
    week: wk,
    ...week,
    last: row ? periodOf(row, 'last', wk) : null,
    net: row?.net ?? 0,
    games: row?.games ?? 0,
    best: row?.best ?? 0,
    bestG: row?.bestG ?? null,
    bestAt: row?.bestAt ?? 0,
    fee: row?.fee ?? 0,
    feeN: row?.feeN ?? 0,
    vipToday: !!row?.vipDay && row.vipDay === jstDateKey(now),
    vipDay: row?.vipDay ?? null,
    b2: row?.b2 ?? false,
    hist: row?.hist ?? [],
    first: row && row.games > 0 ? row.first : null,
    since: CSTAT.since,
    nz: row?.nz ? { ...row.nz, ...(row.nz.wk === wk ? {} : { wk, wr: 0, wNet: 0 }) } : null,
  };
}

// ───────────────────────── 全国のカジノ収支ランキング（統合カジノ G10 2026-12-15） ─────────────────────────
//
// オーナーの回答: 更新は 1 日 1 回（日本時間 0 時すぎに、その日に遊んだ人の分だけ D1 に書く。今日の分は翌日に載る）・
// 市場の種類（新規の会社だけ fresh・育てた会社 grown）で分ける・称号は渡さない・見せるのはカジノの ☰ メニューだけ。
// 期間はこの地下と同じ（今週・先週・生涯）。上位 100 人と自分の順位。名前は会社名（Q14）。1 つの市場の 1 社が 1 行

export const CSNAT = {
  /** 書き始める時刻（日本時間の 0 時から何分あと） */
  pushMin: 5,
  /** 市場ごとにずらす幅（分。D1 への書き込みが同じ時刻に集まらないように） */
  spreadMin: 20,
  /** 書けなかったときに、もう一度試すまで */
  retryMs: 30 * 60_000,
  /** 出す人数（自分が入っていなければ、自分の順位を別に出す） */
  top: 100,
  /** 読んだ順位を地下のサーバーに置いておく時間（D1 の読み出しを減らす） */
  cacheMs: 5 * 60_000,
} as const;

/** 全国のランキングの種類（市場の種類） */
export type CsBoard = 'fresh' | 'grown';

/** 全国の集計へ書く 1 行（scope は週のキー 'W2026-12-14' か、生涯の 'T'） */
export interface CsNatRow {
  scope: string;
  net: number;
  games: number;
}

/** 全国の集計を書いた様子（地下のサーバーが `csn` に保存する） */
export interface CsNatState {
  /** 最後に書いた時刻（これより後に遊んだ人を次に書く） */
  last: number;
  /** 次に書く時刻（書く人がいなければ null） */
  due: number | null;
}

/** 生涯のキー */
export const CS_NAT_LIFE = 'T';

/** 期間のキー（今週・先週は週のキー、生涯は 'T'） */
export function csNatScope(period: CsPeriod, now: number): string {
  const wk = csWeek(now);
  if (period === 'life') return CS_NAT_LIFE;
  return period === 'last' ? (previousScopeKey(wk) ?? wk) : wk;
}

/**
 * 1 人分の、全国の集計へ書く行: 記録している週（遊んだ週）・その前の週（週が替わった直後に、終わった週の最後の値）・生涯。
 * 遊んでいない期間は書かない。同じ値を何度書いても同じ（INSERT OR REPLACE）
 */
export function csNatRows(row: CasinoStatRow): CsNatRow[] {
  const out: CsNatRow[] = [];
  if (row.wGames > 0) out.push({ scope: row.wk, net: Math.round(row.wNet), games: row.wGames });
  if (row.pwk && row.pwk !== row.wk && row.pwGames > 0) out.push({ scope: row.pwk, net: Math.round(row.pwNet), games: row.pwGames });
  if (row.games > 0) out.push({ scope: CS_NAT_LIFE, net: Math.round(row.net), games: row.games });
  return out;
}

/** 市場ごとのずらし（0〜spreadMin 分。市場の ID から決まる） */
function natSpreadMs(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  return (h % (CSNAT.spreadMin * 60)) * 1000;
}

/** 次に全国の集計を書く時刻: 次の日本時間 0:05（＋市場ごとのずらし） */
export function csNatPushAt(now: number, seed: string): number {
  const nextMidnight = Math.floor((now + JST_OFFSET_MS) / DAY_MS) * DAY_MS + DAY_MS - JST_OFFSET_MS;
  return nextMidnight + CSNAT.pushMin * 60_000 + natSpreadMs(seed);
}

/** 全国のランキング（☰ メニュー） */
export interface CsNatRanking {
  period: CsPeriod;
  /** 市場の種類（この市場と同じ種類の全国） */
  board: CsBoard;
  /** 期間のキー（週のキーか 'T'） */
  scope: string;
  rows: CsRankRow[];
  /** 本人（この市場の会社）が上位に入っていないときの行（載っていなければ null） */
  mine: CsRankRow | null;
  /** 載っている会社の数 */
  total: number;
  /** 読めなかった（D1 の不調など） */
  error?: string;
}
