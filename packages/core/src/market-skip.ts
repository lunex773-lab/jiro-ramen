// 特例の一括の自動営業（オーナーの指示 2026-12-23「無人で1000日進める機能を作ってくれ。この機能は今回のみの特例機能だ」・
// 2026-12-30「今回も特例だ。…3000日自動計算を回せ」。条件は 1 回目と同じ）。
// 0時の同期（market.ts の runSync）と同じ仕組みで、いちばん進んだ会社の日付からさらに days 日先まで、全社を自動営業する。
// 0時の同期と違うところ（オーナーの判断）:
//   ・順位に数えない: いちばん進んだ会社の日付までの遅れは普段どおり数え、その先の日の記録は残さない。企業価値の伸びも成長率から除く
//   ・破産・緊急融資・拡張は普段の0時と同じ（会社ごとの方針）
//   ・始まりと終わりを「市場の出来事」に残す
// 株価の計算と、日本時間の1日の終わりの処理はしない（その日の0時の同期が行う）。

import { creditOpen, creditsOf } from './credit';
import { activeCompanies, log, syncPending, type MarketState, type SkipRun, type SyncRun } from './market';
import { jstDateKey } from './jst';
import { BALANCE } from './data/balance';

/** 一度に全社をそろえる日数の上限（途中の記録がたまりすぎないように） */
const LEG_DAYS = 50;

/**
 * 特例を始める。同じ id では 1 度しか動かない（始まっていれば 'running'、終わっていれば 'done'）。
 * 0時の計算が残っている間は始めない（'busy'。あとでもう一度呼ぶ）
 */
export function startSkip(m: MarketState, id: string, days: number, now: number): 'started' | 'running' | 'done' | 'busy' {
  if (m.syncLog.some((r) => r.skip?.id === id)) return 'done';
  if (m.sync?.skip?.id === id) return m.sync.status === 'done' ? 'done' : 'running';
  if (syncPending(m, now)) return 'busy';
  const periodId = jstDateKey(now);
  m.sync = { periodId, status: 'closing', targetDate: null, startedAt: now, closeDeadline: now + BALANCE.market.closeGraceMs, finishedAt: null, autoDays: 0, expiredDays: 0, skip: { id, days, base: null } };
  // その日の0時の同期を必ず行う（遅れを取り戻した日の集計・株価・破産した会社の株）
  if (!m.pendingPeriods.includes(periodId)) {
    m.pendingPeriods.push(periodId);
    m.pendingPeriods.sort();
  }
  log(m, '', `特例で、市場を${days}日先へ進め始めました（全社の自動営業。順位には数えません）`);
  return 'started';
}

/** 次に全社をそろえる日付: まず始めたときのいちばん進んだ日付、そのあとは貸し借りの期限の日か LEG_DAYS 日先 */
export function skipLeg(m: MarketState, skip: SkipRun, goal: number): number {
  const base = skip.base ?? goal;
  if (m.commonMarketDate < base) return Math.min(base, goal);
  const next = m.commonMarketDate + 1;
  let to = Math.min(goal, m.commonMarketDate + LEG_DAYS);
  // 返す日が来た契約は、その日に自動で返す。延滞の間は毎日
  for (const cr of creditsOf(m)) if (creditOpen(cr) && cr.status !== 'defaulted' && cr.dueDay !== null) to = Math.min(to, Math.max(next, cr.dueDay));
  return Math.max(m.commonMarketDate, to);
}

/** 順位に数えない日の記録を捨て、その間に増えた企業価値を控える */
export function dropSkipped(m: MarketState, skip: SkipRun): void {
  const base = skip.base;
  if (base === null) return;
  for (const c of m.companies) {
    const past = c.days.filter((r) => r.gameDate > base);
    if (past.length === 0) continue;
    const first = past[0]!;
    const last = past[past.length - 1]!;
    let v = c.valueSkip;
    if (!v || v.run !== skip.id) {
      // 前の特例の控えがまだ残っている会社（そのあと順位に数える日がない）は、2 回分を別々に除く
      const before = v ? { day: v.day, amount: v.amount + (v.before?.amount ?? 0) } : null;
      v = c.valueSkip = { day: base, from: first.valueStart ?? first.money - first.debt, amount: 0, run: skip.id, ...(before ? { before } : {}) };
    }
    v.amount = (last.value ?? last.money - last.debt) - v.from;
    c.days = c.days.filter((r) => r.gameDate <= base);
  }
}

/** 特例を終える（0時の同期の終わりの処理はしない） */
export function finishSkip(m: MarketState, run: SyncRun, now: number): void {
  for (const c of activeCompanies(m)) c.progress.synchronizationStatus = 'synced';
  run.status = 'done';
  run.finishedAt = now;
  m.syncLog.push({ ...run });
  if (m.syncLog.length > 60) m.syncLog.splice(0, m.syncLog.length - 60);
  log(m, '', `特例で、市場を${run.skip!.days}日先へ進め終わりました（全社 ${m.commonMarketDate}日目まで。順位には数えていません）`);
}
