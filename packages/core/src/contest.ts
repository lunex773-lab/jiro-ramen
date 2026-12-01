// 月間ラーメン大賞（じろ8。docs/JIRO8_PLAN.md。オーナーの判断: 出品して投票・現実の月・市場の中・AI も出品・投票はプレイヤーだけ）。
// 共通市場の中で、日本時間の毎月1〜24日に「メニューの設定」（メニュー・値段・おすすめのコール・ひとこと）を出品し（1社1杯）、
// 25日〜月末にプレイヤーが投票する（1人1票・自分の会社には入れられない・変えられる）。翌月1日に発表し、大賞の会社はその月の間、
// 全店の来客 +5%（客の取り合いの倍率に掛ける。端末の日の条件と0時の自動営業の両方）。同票は先に出品した方。票が0なら大賞なし。

import { CALL_KEYS, CALLS, MENU } from './data/menu';
import { jstDateKey, type DateKey } from './jst';
import type { MarketCompany, MarketState } from './market';
import type { CallLevels } from './types';
import { hashString } from './util';

export const CONTEST = {
  /** 出品できる最後の日（日本時間の日。この日まで出品、次の日から投票） */
  entryUntilDay: 24,
  /** 大賞の来客の増え方 */
  bonus: 0.05,
  /** ひとことの最大の文字数 */
  commentMax: 30,
  /** 残す月の数 */
  keepMonths: 12,
} as const;

export interface ContestEntry {
  companyId: string;
  companyName: string;
  /** AI 企業の出品 */
  ai?: boolean;
  menuId: string;
  price: number;
  call: CallLevels;
  comment: string;
  /** 出品した時刻（同票のときは先に出品した方） */
  at: number;
}

export interface RamenContest {
  /** 'YYYY-MM'（日本時間） */
  month: string;
  entries: ContestEntry[];
  /** プレイヤーの id → 入れた会社の id */
  votes: Record<string, string>;
  /** 発表（翌月1日に決まる） */
  result?: { winnerId: string | null; winnerName: string | null; tally: Record<string, number>; decidedAt: number };
}

export type ContestPhase = 'entry' | 'vote';

/** その時刻の月（'YYYY-MM'。日本時間） */
export function monthOf(now: number): string {
  return jstDateKey(now).slice(0, 7);
}

/** 日付の月（'YYYY-MM'） */
export function monthOfKey(key: DateKey): string {
  return key.slice(0, 7);
}

/** 前の月（'YYYY-MM'） */
export function prevMonth(month: string): string {
  const [y, mo] = month.split('-').map(Number) as [number, number];
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
}

/** 出品の期間か投票の期間か（日本時間の日で決める） */
export function contestPhase(now: number): ContestPhase {
  return Number(jstDateKey(now).slice(8, 10)) <= CONTEST.entryUntilDay ? 'entry' : 'vote';
}

const AI_COMMENTS = [
  '豚の厚みには自信あり', 'ヤサイの山を見てほしい', '乳化スープを毎日炊いてます', '背脂の甘みが自慢です', 'カラメで締まる一杯',
  'ニンニクで元気が出る', '麺の太さにこだわりました', '常連さんに鍛えられた味', '朝から仕込んだ豚です', '初めての方にも食べやすく',
];

function cleanComment(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, CONTEST.commentMax);
}

function cleanCall(v: unknown): CallLevels | null {
  if (!v || typeof v !== 'object') return null;
  const out = {} as CallLevels;
  for (const k of CALL_KEYS) {
    const x = (v as Record<string, unknown>)[k];
    const allowed = CALLS[k].levels.map((l) => l.value);
    if (typeof x !== 'number' || !allowed.includes(x)) return null;
    out[k] = x;
  }
  return out;
}

/** その月の大賞の記録（なければ作る） */
function contestOf(m: MarketState, month: string): RamenContest {
  const list = (m.contests ??= []);
  let c = list.find((x) => x.month === month);
  if (!c) {
    c = { month, entries: [], votes: {} };
    list.push(c);
    list.sort((a, b) => a.month.localeCompare(b.month));
    if (list.length > CONTEST.keepMonths) list.splice(0, list.length - CONTEST.keepMonths);
  }
  return c;
}

/** 票を数えて大賞を決める（同票は先に出品した方。票が0なら大賞なし） */
export function decideContest(c: RamenContest, now: number): void {
  const tally: Record<string, number> = {};
  for (const companyId of Object.values(c.votes)) if (c.entries.some((e) => e.companyId === companyId)) tally[companyId] = (tally[companyId] ?? 0) + 1;
  let best: ContestEntry | null = null;
  let bestVotes = 0;
  for (const e of [...c.entries].sort((a, b) => a.at - b.at)) {
    const v = tally[e.companyId] ?? 0;
    if (v > bestVotes) {
      best = e;
      bestVotes = v;
    }
  }
  c.result = { winnerId: best?.companyId ?? null, winnerName: best?.companyName ?? null, tally, decidedAt: now };
}

/** AI 企業の出品（今の値段から、決まった組み合わせで） */
function aiEntry(m: MarketState, co: MarketCompany, month: string, now: number): ContestEntry {
  const h = (k: string) => hashString(`${m.seed}:${co.id}:${month}:${k}`);
  const menus = Object.keys(co.state.prices).filter((id) => MENU[id] && !co.state.pausedMenu.includes(id));
  const menuId = menus[h('menu') % Math.max(1, menus.length)] ?? 'small';
  const call = {} as CallLevels;
  for (const k of CALL_KEYS) {
    const levels = CALLS[k].levels.map((l) => l.value);
    call[k] = levels[h(k) % levels.length]!;
  }
  return { companyId: co.id, companyName: co.name, ai: true, menuId, price: co.state.prices[menuId] ?? MENU[menuId]?.defaultPrice ?? 0, call, comment: AI_COMMENTS[h('c') % AI_COMMENTS.length]!, at: now };
}

/**
 * 月の区切りの処理（何度呼んでも同じ）: 過ぎた月の発表をし、今の月の記録を作り、AI 企業が出品する（出品の期間だけ）
 */
export function ensureContests(m: MarketState, now: number): boolean {
  const month = monthOf(now);
  let changed = false;
  for (const c of m.contests ?? []) {
    if (c.month < month && !c.result) {
      decideContest(c, now);
      changed = true;
    }
  }
  if (!(m.contests ?? []).some((x) => x.month === month)) changed = true;
  const cur = contestOf(m, month);
  if (contestPhase(now) !== 'entry') return changed;
  for (const co of m.companies) {
    if (co.kind !== 'ai' || co.status !== 'active') continue;
    if (cur.entries.some((e) => e.companyId === co.id)) continue;
    cur.entries.push(aiEntry(m, co, month, now));
    changed = true;
  }
  return changed;
}

/** 出品する（出品の期間だけ。1社1杯で、出し直すと入れ替わる） */
export function contestEnter(
  m: MarketState,
  co: MarketCompany,
  req: { menuId?: unknown; call?: unknown; comment?: unknown },
  now: number,
): { ok: true } | { ok: false; reason: string } {
  ensureContests(m, now);
  if (contestPhase(now) !== 'entry') return { ok: false, reason: `出品は毎月${CONTEST.entryUntilDay}日までです（今は投票の期間です）` };
  if (co.status !== 'active') return { ok: false, reason: '営業している会社だけ出品できます' };
  const menuId = typeof req.menuId === 'string' && Object.hasOwn(MENU, req.menuId) ? req.menuId : null;
  if (!menuId || co.state.prices[menuId] === undefined) return { ok: false, reason: 'メニューを選んでください' };
  const call = cleanCall(req.call);
  if (!call) return { ok: false, reason: 'おすすめのコールが正しくありません' };
  const cur = contestOf(m, monthOf(now));
  const entry: ContestEntry = { companyId: co.id, companyName: co.name, menuId, price: co.state.prices[menuId]!, call, comment: cleanComment(req.comment), at: now };
  const i = cur.entries.findIndex((e) => e.companyId === co.id);
  if (i >= 0) {
    // 出し直しても、同票の順番は最初に出品した時刻のまま
    entry.at = cur.entries[i]!.at;
    cur.entries[i] = entry;
  } else cur.entries.push(entry);
  return { ok: true };
}

/** 投票する（投票の期間だけ。プレイヤー1人1票・自分の会社には入れられない・変えられる） */
export function contestVote(m: MarketState, voterId: string, myCompanyId: string | null, companyId: unknown, now: number): { ok: true } | { ok: false; reason: string } {
  ensureContests(m, now);
  if (contestPhase(now) !== 'vote') return { ok: false, reason: `投票は毎月${CONTEST.entryUntilDay + 1}日から月末までです` };
  const cur = contestOf(m, monthOf(now));
  if (typeof companyId !== 'string' || !cur.entries.some((e) => e.companyId === companyId)) return { ok: false, reason: '出品が見つかりません' };
  if (companyId === myCompanyId) return { ok: false, reason: '自分の会社には投票できません' };
  cur.votes[voterId] = companyId;
  return { ok: true };
}

/** その日付（日本時間）に、その会社が大賞の効果を受けているか（前の月の大賞） */
export function awardActive(m: MarketState, companyId: string, periodId: DateKey): boolean {
  const prev = prevMonth(monthOfKey(periodId));
  const c = (m.contests ?? []).find((x) => x.month === prev);
  return !!c?.result && c.result.winnerId === companyId;
}

/** 客の取り合いの倍率に大賞の効果を掛ける（大賞の会社の全店 +5%） */
export function withAward(m: MarketState, companyId: string, demand: Record<string, number>, periodId: DateKey): Record<string, number> {
  if (!awardActive(m, companyId, periodId)) return demand;
  return Object.fromEntries(Object.entries(demand).map(([k, v]) => [k, v * (1 + CONTEST.bonus)]));
}

/** 画面に出す大賞の様子（今の月・前の月の発表・自分の出品と票） */
export interface ContestView {
  month: string;
  phase: ContestPhase;
  entryUntilDay: number;
  bonus: number;
  entries: ContestEntry[];
  /** 自分の会社の出品（なければ null） */
  mine: ContestEntry | null;
  /** 自分が入れた会社（なければ null） */
  myVote: string | null;
  /** 前の月の発表（まだなければ null） */
  last: { month: string; winnerId: string | null; winnerName: string | null; tally: Record<string, number>; entries: ContestEntry[] } | null;
  /** 自分の会社が今の月に大賞の効果を受けている */
  awardNow: boolean;
}

export function contestView(m: MarketState, voterId: string | null, myCompanyId: string | null, now: number): ContestView {
  const month = monthOf(now);
  const cur = (m.contests ?? []).find((x) => x.month === month) ?? { month, entries: [], votes: {} };
  const prev = (m.contests ?? []).find((x) => x.month === prevMonth(month)) ?? null;
  return {
    month,
    phase: contestPhase(now),
    entryUntilDay: CONTEST.entryUntilDay,
    bonus: CONTEST.bonus,
    entries: cur.entries,
    mine: cur.entries.find((e) => e.companyId === myCompanyId) ?? null,
    myVote: voterId ? (cur.votes[voterId] ?? null) : null,
    last: prev?.result ? { month: prev.month, ...prev.result, entries: prev.entries } : null,
    awardNow: !!myCompanyId && awardActive(m, myCompanyId, jstDateKey(now)),
  };
}
