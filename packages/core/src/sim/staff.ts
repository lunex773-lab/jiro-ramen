// 従業員の雇用形態・シフト・勤怠・辛抱・成長・履歴（第2版の 3〜5）。
// - 採用はアルバイトから（時給・曜日ごとのシフト）。プレイヤーが社員（日給・毎日・仕込みから閉店まで）に昇格させる
// - 隠しパラメータ「勤怠」（遅刻・当日欠勤・サボり・後回し・私的な休憩）と「辛抱」（クレーム対応での口論）。数値は画面に出さない
// - 抽選は 毎朝の出勤確認（遅刻・欠勤）・営業中の一定間隔（サボり・私的な休憩）・仕事を選ぶとき（後回し）・クレーム対応のとき（口論）だけ
// - 抽選はイベント専用の乱数（events.rng）で行い、既存の乱数（s.rng）の並びを変えない
// - 履歴には実際に起きた出来事だけを残す
// - 古いセーブの従業員（雇用形態がない）は社員として扱う（毎日・仕込みから閉店まで・日給。今までの経済と同じ）
//
// 注意: 読むだけの関数（*Of / staffSummary / promotionInfo / attendanceText など）は状態を変えない。client の共同経営の複製からも呼べる。

import { clockMinuteAt, clockMinuteAtEnd, clockText, DEFAULT_HOURS, SEC_PER_MIN, isClosedDay, lateNightShare, openDurationOf, openMinutesOf, paidHoursWithPremium, sessionIndex, storeHours, todayHours } from './hours';
import { BALANCE } from '../data/balance';
import { stageOf } from '../geometry';
import type { StoreHours, Attendance, AttendanceRecord, Employee, EmployeeRole, EmployeeSkills, Employment, GameState, ShiftChange, ShiftDay, StaffLogEntry, StaffLogKind, StaffRecord } from '../types';
import { clamp01, hashString } from '../util';
import { startArrive, startLeave } from './commute';
import { dropHand } from './interact';
import { evRand } from './events';
import { emit, notify, type SimCtx } from './notices';

const ST = BALANCE.staff;
const MIN_PER_DAY = (BALANCE.closeHour - BALANCE.openHour) * 60;
/**
 * 「仕込みから閉店まで」の予定の退勤（店の営業時間に合わせて閉店まで。どの店の営業の分の合計より大きい）。
 * 前は 11〜15時の 240分で表していて、営業時間の長い店で「仕込み〜19:30」のように出ていた（オーナーの指示 2026-11-13）
 */
export const SHIFT_TO_CLOSE = 48 * 60;
/** 古いデータの「仕込みから閉店まで」の退勤 */
const LEGACY_FULL_END = MIN_PER_DAY;
/** 退勤が閉店（15:00）のときの退勤時刻。閉店作業まで残る */
const UNTIL_CLOSE = 1e9;

export const WEEKDAY_LABEL = ['月', '火', '水', '木', '金', '土', '日'] as const;
export const EMPLOYMENT_LABEL: Record<Employment, string> = { part: 'アルバイト', full: '社員' };

/** その日の曜日（1日目 = 月曜 = 0） */
export function weekdayOf(day: number): number {
  return (((day - 1) % 7) + 7) % 7;
}

/**
 * 開店からの分 → 時刻の文字列（0 → 11:00）。asEnd = 終わりの時刻（退勤・休憩の終わり）として読む:
 * 営業の枠の終わりちょうどは、次の枠の開店ではなくその枠の閉店の時刻（11〜14時と18時〜の店で 180分 → 「14:00」）
 */
export function shiftTimeText(min: number, hours?: StoreHours, asEnd = false): string {
  const h = hours ?? DEFAULT_HOURS;
  return clockText((asEnd ? clockMinuteAtEnd : clockMinuteAt)(h, min * SEC_PER_MIN));
}

// ───────────────────────── 読むだけ ─────────────────────────

export function employmentOf(e: Employee): Employment {
  return e.profile.employment ?? 'full';
}

export function isPartTime(e: Employee): boolean {
  return employmentOf(e) === 'part';
}

/** 勤怠（社員は安定する）。古いセーブは「信頼性」を初期値として読む */
export function diligenceOf(e: Employee): number {
  const base = e.profile.diligence ?? e.profile.skills.reliability ?? 0.7;
  return clamp01(base + (isPartTime(e) ? 0 : ST.employment.fullTimeDiligenceBonus));
}

/** 辛抱。古いセーブにはないので、ID から決まった値を使う（乱数を使わない・何度読んでも同じ） */
export function patienceOf(e: Employee): number {
  if (e.profile.patience !== undefined) return clamp01(e.profile.patience);
  const h = (hashString(`patience:${e.id}`) % 1000) / 1000;
  return clamp01(ST.patience.mean - ST.patience.spread + 2 * ST.patience.spread * h);
}

/** 毎日・仕込みから閉店まで・休憩なし（閉店の時刻は、その日の店の営業時間） */
export function fullDayShift(): ShiftDay {
  return { start: 0, end: SHIFT_TO_CLOSE, breakAt: 0, breakLen: 0, fromPrep: true };
}

/** 予定の退勤（開店からの分）。「仕込みから閉店まで」と、営業の終わりより後の予定は、その日の営業の終わり */
export function shiftEndOf(sh: ShiftDay, openMin: number): number {
  return isFullShift(sh) ? openMin : Math.min(sh.end, openMin);
}

/** 曜日ごとのシフト（7日分）。古いセーブは毎日・全時間。社員は休みの曜日以外は毎日・仕込みから閉店まで */
export function shiftsOf(e: Employee): (ShiftDay | null)[] {
  if (!e.shifts) return Array.from({ length: 7 }, () => fullDayShift());
  if (!isPartTime(e)) return Array.from({ length: 7 }, (_, i) => (e.shifts![i] ? fullDayShift() : null));
  return Array.from({ length: 7 }, (_, i) => e.shifts![i] ?? null);
}

/** 社員の休みの曜日（月=0 … 日=6） */
export function restDaysOf(e: Employee): number[] {
  if (isPartTime(e) || !e.shifts) return [];
  return e.shifts.map((x, i) => (x ? -1 : i)).filter((i) => i >= 0);
}

/** その曜日が希望の日か（アルバイトの希望シフト。社員・古いデータはいつでも） */
export function isWishDay(e: Employee, weekday: number): boolean {
  if (!isPartTime(e) || !e.profile.wishDays) return true;
  return e.profile.wishDays[weekday] !== false;
}

/** 疲れ（0〜1） */
export function fatigueOf(e: Employee): number {
  return clamp01(e.fatigue ?? 0);
}

/** 満足度（0〜1） */
export function moraleOf(e: Employee): number {
  return clamp01(e.morale ?? ST.morale.base);
}

/** 疲れの言葉（画面に出す） */
export function fatigueText(e: Employee): string {
  const f = fatigueOf(e);
  return f < 0.2 ? '元気' : f < 0.4 ? '少し疲れている' : f < 0.6 ? '疲れている' : 'とても疲れている';
}

/** 満足度の言葉（画面に出す。数値は出さない） */
export function moraleText(e: Employee): string {
  const m = moraleOf(e);
  return m >= 0.7 ? '満足' : m >= 0.55 ? 'ふつう' : m >= ST.morale.quitBelow ? '不満がある' : '辞めたがっている';
}

/** 疲れによる作業の速さの倍率 */
export function fatigueSpeed(e: Employee): number {
  return 1 - ST.fatigue.speedPenalty * fatigueOf(e);
}

/** 社員の休みの曜日を決める（その曜日は来ない・日給もかからない）。週に6日以下にはできない（毎日休みはできない） */
export function setRestDays(s: GameState, ctx: SimCtx, employeeId: string, days: unknown, by = '店主'): { ok: boolean; reason?: string } {
  const e = s.employees.find((x) => x.id === employeeId);
  if (!e) return { ok: false, reason: '従業員が見つかりません' };
  if (isPartTime(e)) return { ok: false, reason: 'アルバイトはシフトで休みを決めます' };
  if (!Array.isArray(days) || days.length > 6 || !days.every((d) => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6)) return { ok: false, reason: '休みの曜日が正しくありません（週に1日は出勤）' };
  const rest = new Set(days as number[]);
  const before = shiftFor(e, s.day);
  const weekBefore = shiftsOf(e);
  e.shifts = Array.from({ length: 7 }, (_, i) => (rest.has(i) ? null : fullDayShift()));
  if (rest.size === 0) delete e.shifts;
  const weekAfter = shiftsOf(e);
  for (let i = 0; i < 7; i++) {
    if (!sameShift(weekBefore[i] ?? null, weekAfter[i] ?? null)) logShiftChange(s, e, { by, kind: 'rest', weekday: i, before: weekBefore[i] ?? null, after: weekAfter[i] ?? null });
  }
  if (!sameShift(before, shiftFor(e, s.day))) reapplyToday(s, e, ctx);
  return { ok: true };
}

/** その日のシフト（日にちごとの予定があればそれ、なければ曜日ごとのくりかえし） */
export function shiftFor(e: Employee, day: number): ShiftDay | null {
  // 通常の採用は、採用の2日後から出勤できる（それまでは手続き・研修で来ない）
  if (e.availableFrom !== undefined && day < e.availableFrom) return null;
  // けがの療養中は出勤しない（武器で襲われた日の翌日から1週間。オーナーの指示 2026-11-11）
  if (injuredOn(e, day)) return null;
  // 日にちごとの予定（アルバイト・社員とも。社員の単日出勤・その日だけ休み。じろ7 2-2）
  if (e.dateShifts && Object.prototype.hasOwnProperty.call(e.dateShifts, String(day))) return e.dateShifts[String(day)] ?? null;
  return shiftsOf(e)[weekdayOf(day)] ?? null;
}

/** その日はけがの療養中か（けがをした日も含む。その日は店を出たあと戻らない） */
export function injuredOn(e: Employee, day: number): boolean {
  return !!e.injury && day >= e.injury.day && day <= e.injury.until;
}

/** その日が日にちごとの予定か（くりかえしと違う予定を入れた日） */
export function hasDateShift(e: Employee, day: number): boolean {
  return !!e.dateShifts && Object.prototype.hasOwnProperty.call(e.dateShifts, String(day));
}

/** 2つの予定が同じか */
export function sameShift(a: ShiftDay | null | undefined, b: ShiftDay | null | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** シフトの変更の記録を残し、版を1つ進める（じろ7 3-4） */
export function logShiftChange(s: GameState, e: Employee, c: Omit<ShiftChange, 'day' | 't'>): void {
  const log = (e.shiftLog ??= []);
  log.push({ day: s.day, t: Math.round(s.t), ...c });
  if (log.length > ST.shiftLogMax) log.splice(0, log.length - ST.shiftLogMax);
  e.shiftRev = (e.shiftRev ?? 0) + 1;
}

/**
 * くりかえしの予定を書き換えたとき（自動で組む・営業時間の変更）、今日の予定は変えずに「あすから」にする（じろ7 B2）。
 * 今日の予定が変わってしまう人は、前の予定を今日だけの予定として残す（画面・人件費の見込みと、実際の勤務が食い違わない）。
 * before は書き換える前の今日の予定。営業日の途中（仕込み・営業・閉店作業）だけ
 */
export function keepTodayPlan(s: GameState, e: Employee, before: ShiftDay | null, by: string): void {
  if (s.phase !== 'prep' && s.phase !== 'open' && s.phase !== 'closing') return;
  if (hasDateShift(e, s.day)) return;
  const after = shiftFor(e, s.day);
  if (sameShift(before, after)) return;
  (e.dateShifts ??= {})[String(s.day)] = before ? { ...before } : null;
  logShiftChange(s, e, { by, kind: 'keep', target: s.day, before: after, after: before });
}

/** その日の担当（日にちごとの予定でその日だけの担当を決めていればそれ。じろ7 2-2） */
export function roleOn(e: Employee, day: number): EmployeeRole {
  if (e.att && e.att.day === day && e.att.shift?.role) return e.att.shift.role;
  return e.profile.role;
}

/** 過ぎた日の日にちごとの予定を消す */
export function pruneDateShifts(e: Employee, today: number): void {
  if (!e.dateShifts) return;
  for (const k of Object.keys(e.dateShifts)) if (Number(k) < today) delete e.dateShifts[k];
  if (Object.keys(e.dateShifts).length === 0) delete e.dateShifts;
}

/** シフトの形を確かめる（正しければ null）。openMin = 店の営業の分の合計（ない → 11:00〜15:00 の4時間） */
export function shiftProblem(sh: ShiftDay, openMin = MIN_PER_DAY): string | null {
  const step = ST.shiftStepMin;
  const ok = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v % step === 0;
  if (!ok(sh.start) || !ok(sh.end) || !ok(sh.breakAt) || !ok(sh.breakLen)) return `時刻は${step}分刻みで指定してください`;
  if (typeof sh.fromPrep !== 'boolean') return 'シフトの形が正しくありません';
  if (sh.start < 0 || (sh.end > openMin && !isFullShift(sh)) || shiftEndOf(sh, openMin) - sh.start < step) return '出勤から退勤まで30分以上、営業時間の中で指定してください';
  if (sh.fromPrep && sh.start !== 0) return '仕込みから出勤するときは、開店から働きます';
  if (sh.breakLen < 0 || sh.breakLen > 60) return '休憩は60分までです';
  if (sh.breakLen > 0 && (sh.breakAt <= sh.start || sh.breakAt + sh.breakLen >= shiftEndOf(sh, openMin))) return '休憩は勤務の途中に入れてください';
  if (sh.midRest !== undefined && typeof sh.midRest !== 'boolean') return 'シフトの形が正しくありません';
  if (sh.exact !== undefined && sh.exact !== true) return 'シフトの形が正しくありません';
  return null;
}

/** シフトの給与の対象時間（時間） */
export function shiftPaidHours(sh: ShiftDay | null, openMin = MIN_PER_DAY): number {
  if (!sh) return 0;
  const end = shiftEndOf(sh, openMin);
  return Math.max(0, end - sh.start - (sh.breakLen > 0 ? sh.breakLen : 0)) / 60 + (sh.fromPrep ? ST.employment.prepPaidHours : 0);
}

/**
 * 「仕込みから最後まで」のシフト（営業時間が変わっても閉店まで働く）。
 * 古いデータの 240分（11〜15時の閉店）も「閉店まで」（退勤の時刻どおりの印 exact があるものは除く）
 */
export function isFullShift(sh: ShiftDay): boolean {
  return sh.fromPrep && sh.start === 0 && !sh.exact && (sh.end >= SHIFT_TO_CLOSE || sh.end === LEGACY_FULL_END);
}

/** 時刻を決めた予定を残すときの形（「仕込みから・開店から240分」は古いデータの「閉店まで」と区別する印を付ける） */
export function withExactEnd(sh: ShiftDay): ShiftDay {
  const out = { ...sh };
  delete out.exact;
  if (out.fromPrep && out.start === 0 && out.end === LEGACY_FULL_END) out.exact = true;
  return out;
}

/** 時給（アルバイト）。古いデータは日給から換算 */
export function hourlyOf(e: Employee): number {
  return e.profile.hourly ?? Math.round(e.profile.wage / ST.employment.fullShiftHours / 10) * 10;
}

/** その日の給与の見込み（予定どおりに働いた場合） */
export function expectedPay(e: Employee, day: number, hours: StoreHours = DEFAULT_HOURS): number {
  const sh = shiftFor(e, day);
  if (!sh || isClosedDay(hours, day)) return 0;
  if (!isPartTime(e)) return fullTimePayFor(e, hours);
  // 長い勤務の残業・深夜の割り増しと休憩（11〜15時の店では今までと同じ）
  const h = shiftPaidHours(sh, openMinutesOf(hours));
  return Math.round((hourlyOf(e) * paidHoursWithPremium(h, h * lateNightShare(hours))) / 10) * 10;
}

/** 1日分の給与の目安（解雇手当・一覧の表示）。アルバイトは仕込みから閉店まで働いた額 */
export function dailyWageOf(e: Employee): number {
  if (!isPartTime(e)) return e.profile.wage;
  return Math.round((hourlyOf(e) * ST.employment.fullShiftHours) / 10) * 10;
}

/** 社員にしたときの日給 */
export function fullTimeWageFor(e: Employee): number {
  return Math.round((hourlyOf(e) * ST.employment.fullShiftHours * ST.employment.fullTimeRaise) / 500) * 500;
}

/** 実際に働いた分の給与（閉店後の精算） */
export function payDue(e: Employee, s: GameState): number {
  const a = e.att;
  if (!isPartTime(e)) {
    // 社員は休まなければ日給（遅刻しても減らさない）。このバージョンより前の状態（出勤の記録がない）は出勤していれば払う
    if (!a || a.day !== s.day) return e.presentToday ? fullTimeDayPay(e, s) : 0;
    // 休みの曜日（今日の予定がない日）は日給なし。工事の休業日は出勤するので払う。休みの日に呼び出したら払う
    // 工事・準備の休業日は給与なし（オーナーの指示 2026-11-12。前は社員の日給を払っていた）
    // 核ミサイルの被害の休業日は、社員の日給を払う（オーナーの判断: 休業でも家賃・社員の給料はかかる。じろ8）
    if (a.status === 'closed') return a.paidClosure && a.shift !== null ? fullTimeDayPay(e, s) : 0;
    if (!a.calledIn && a.shift === null) return 0;
    if (a.absent) return 0;
    // 予定を変えて一度も来なかった日（単日の予定を過ぎた時刻にずらしたなど）は払わない（じろ7）
    if (!a.arrived && a.arrivedAt === undefined && !a.prepWorked && a.workedSec <= 0) return 0;
    return fullTimeDayPay(e, s);
  }
  if (!a || a.day !== s.day) return 0;
  const hours = a.workedSec / (60 * SEC_PER_MIN) + (a.prepWorked ? ST.employment.prepPaidHours : 0);
  // 長く働いた日の残業・深夜の割り増しと休憩（じろ1 5.1・5.7。11〜15時の店では今までと同じ）
  const paid = paidHoursWithPremium(hours, hours * lateNightShare(todayHours(s)));
  return Math.round((hourlyOf(e) * paid) / 10) * 10;
}

/**
 * 社員の1日の給料。日給は11〜15時の店（仕込みから閉店まで4.5時間）の額なので、営業時間が長い日は時間に合わせて増やし、
 * 残業・深夜の割り増しを足す（じろ1 5.1）。11〜15時の店では日給のまま
 */
export function fullTimeDayPay(e: Employee, s: GameState): number {
  return fullTimePayFor(e, todayHours(s));
}

/** その営業時間の日の、社員の1日の給料 */
export function fullTimePayFor(e: Employee, h: StoreHours): number {
  const std = ST.employment.fullShiftHours;
  const hours = openMinutesOf(h) / 60 + ST.employment.prepPaidHours;
  if (Math.abs(hours - std) < 1e-6) return e.profile.wage;
  const paid = paidHoursWithPremium(hours, (openMinutesOf(h) / 60) * lateNightShare(h));
  return Math.round(((e.profile.wage / std) * paid) / 10) * 10;
}

const EMPTY_RECORD: StaffRecord = { daysWorked: 0, daysScheduled: 0, late: 0, absent: 0, slack: 0, postpone: 0, argue: 0, rude: 0, abandon: 0, calm: 0, complaintsSettled: 0, served: 0, log: [] };

export function recordOf(e: Employee): StaffRecord {
  return e.record ?? EMPTY_RECORD;
}

function countRecent(e: Employee, s: GameState, kinds: StaffLogKind[], days: number): number {
  return recordOf(e).log.filter((l) => kinds.includes(l.kind) && l.day > s.day - days).length;
}

/**
 * 勤務の様子（履歴から作る文。数値の勤怠・辛抱は出さない）。実際に起きた出来事だけから作る
 */
export function staffSummary(e: Employee, s: GameState): string[] {
  const r = recordOf(e);
  const out: string[] = [];
  if (r.daysWorked === 0 && r.log.length === 0) return ['まだ勤務の記録がありません'];
  out.push(`勤務 ${r.daysWorked}日`);
  const recentAbsent = countRecent(e, s, ['absent'], 7);
  if (r.absent === 0) out.push('これまで欠勤はありません');
  else if (recentAbsent >= 2) out.push(`最近、欠勤が続いています（直近7日で${recentAbsent}回）`);
  else out.push(`欠勤 ${r.absent}回`);
  if (r.late === 0) out.push('これまで遅刻はありません');
  else out.push(`遅刻 ${r.late}回${countRecent(e, s, ['late'], 7) >= 2 ? '（最近多い）' : ''}`);
  if (r.slack > 0) out.push(`勤務中にサボっていたことが ${r.slack}回あります`);
  if (r.postpone > 0) out.push('仕事を後回しにすることがあります');
  if (r.calm > 0) out.push(`クレーム対応を冷静にこなしました（${r.calm}回）`);
  if (r.argue > 0) out.push(`客との口論が発生しました（${r.argue}回）`);
  if ((r.rude ?? 0) > 0) out.push(`クレーム対応で客への態度が悪いことがありました（${r.rude}回）`);
  if ((r.abandon ?? 0) > 0) out.push(`クレーム対応を途中で放棄したことがあります（${r.abandon}回）`);
  if (r.served > 0) out.push(`提供 ${r.served}杯`);
  return out;
}

/** 新しい順の履歴 */
export function staffLog(e: Employee, n = 8): StaffLogEntry[] {
  return [...recordOf(e).log].reverse().slice(0, n);
}

/** 担当の仕事の能力 */
export function roleSkill(e: Employee): number {
  const sk = e.profile.skills;
  if (e.profile.role === 'leader') return (sk.cooking + sk.service + sk.hygiene) / 3;
  return e.profile.role === 'cook' ? sk.cooking : e.profile.role === 'server' ? sk.service : sk.hygiene;
}

export interface PromotionCheck {
  label: string;
  ok: boolean;
}

/** 昇格の参考情報（目安を満たしているか。昇格を決めるのはプレイヤー） */
export function promotionInfo(e: Employee, s: GameState): { checks: PromotionCheck[]; newWage: number; canPromote: string | null } {
  const g = ST.promotionGuide;
  const r = recordOf(e);
  const lateAbsent = countRecent(e, s, ['late', 'absent'], g.recentDays);
  const trouble = r.argue + (r.rude ?? 0) + (r.abandon ?? 0);
  const checks: PromotionCheck[] = [
    { label: `勤務 ${g.minDaysWorked}日以上（${r.daysWorked}日）`, ok: r.daysWorked >= g.minDaysWorked },
    { label: `直近${g.recentDays}日の遅刻・欠勤が${g.maxLateAbsent}回以下（${lateAbsent}回）`, ok: lateAbsent <= g.maxLateAbsent },
    { label: g.maxSlack > 0 ? `サボりが${g.maxSlack}回以下（${r.slack}回）` : `サボりがない（${r.slack}回）`, ok: r.slack <= g.maxSlack },
    { label: g.maxArgue > 0 ? `客との口論・態度の問題が${g.maxArgue}回以下（${trouble}回）` : `客との口論・態度の問題がない（${trouble}回）`, ok: trouble <= g.maxArgue },
    { label: `担当の仕事の能力が ${Math.round(g.minRoleSkill * 100)} 以上（${Math.round(roleSkill(e) * 100)}）`, ok: roleSkill(e) >= g.minRoleSkill },
  ];
  return { checks, newWage: fullTimeWageFor(e), canPromote: promoteProblem(s, e) };
}

function promoteProblem(s: GameState, e: Employee): string | null {
  if (!isPartTime(e)) return 'すでに社員です';
  if (e.profile.temp) return '短期バイトは社員にできません（今日だけ来る人です）';
  if (s.phase === 'open' || s.phase === 'closing') return '営業中は昇格できません';
  return null;
}

export const ATTENDANCE_LABEL: Record<Attendance['status'], string> = {
  off: '休み',
  scheduled: '出勤前',
  late: '遅刻',
  working: '勤務中',
  break: '休憩中',
  left: '退勤',
  absent: '欠勤',
  closed: '休業',
};

/** 当日の出勤の状況（画面の表示） */
export function attendanceText(e: Employee, s: GameState): string {
  const a = e.att;
  if (!a || a.day !== s.day) return e.presentToday ? '勤務中' : '休み';
  const sh = a.shift;
  const th = todayHours(s);
  const hours = sh ? `${sh.fromPrep ? '仕込み' : shiftTimeText(sh.start, th)}〜${shiftTimeText(shiftEndOf(sh, openMinutesOf(th)), th, true)}` : '';
  switch (a.status) {
    case 'off':
      if (injuredOn(e, s.day)) return `けがの療養中（${e.injury!.until + 1}日目から出勤）`;
      return e.availableFrom !== undefined && s.day < e.availableFrom ? `${e.availableFrom}日目から出勤（採用の手続き中）` : '今日は休み';
    case 'absent':
      return '当日欠勤';
    case 'closed':
      return '休業日';
    case 'late':
      return `遅刻（${shiftTimeText(Math.round((a.arriveAt < 0 ? 0 : a.arriveAt) / SEC_PER_MIN), th)}ごろ到着の見込み）`;
    case 'scheduled':
      return `${hours} の予定`;
    case 'break':
      return `休憩中（${shiftTimeText(Math.round(a.breakTo / SEC_PER_MIN), th, true)}まで）`;
    case 'left':
      if (e.injury?.day === s.day) return `けがをして帰った（${e.injury.until + 1}日目から出勤）`;
      return '退勤済み';
    case 'working':
      if (e.conduct?.kind && e.conduct.until > s.openT) return e.conduct.kind === 'private' ? '持ち場を離れている' : '手が止まっている';
      return `勤務中（${hours}）`;
  }
}

// ───────────────────────── 状態を変える（シミュレーションの中だけ） ─────────────────────────

function ensureRecord(e: Employee): StaffRecord {
  if (!e.record) e.record = { ...EMPTY_RECORD, log: [] };
  return e.record;
}

/** 出来事を記録する（実際に起きたことだけ） */
export function logStaff(s: GameState, e: Employee, kind: StaffLogKind, text: string): void {
  const r = ensureRecord(e);
  switch (kind) {
    case 'late':
    case 'absent':
    case 'slack':
    case 'postpone':
    case 'argue':
    case 'calm':
      r[kind] += 1;
      break;
    case 'rude':
    case 'abandon':
      r[kind] = (r[kind] ?? 0) + 1;
      break;
    case 'private':
      r.slack += 1;
      break;
    default:
      break;
  }
  r.log.push({ day: s.day, kind, text });
  if (r.log.length > ST.logMax) r.log.splice(0, r.log.length - ST.logMax);
}

/** 新しく採用した人の初期値（雇用形態・シフト・時給・隠しパラメータ） */
export function initNewHire(e: Employee): void {
  const p = e.profile;
  p.employment = ST.employment.hireAs;
  p.hourly = p.hourly ?? Math.round(p.wage / ST.employment.fullShiftHours / 10) * 10;
  // 初めのシフトは、希望の曜日だけ・仕込みから閉店まで（希望のない人は毎日）
  e.shifts = Array.from({ length: 7 }, (_, i) => (isWishDay(e, i) ? fullDayShift() : null));
}

/**
 * 勤務を離れる（作業中なら終わるまで待つ）。離れられたら true。
 * あいさつ（退勤・休憩）をしてから歩いて店の外へ出る（commute.ts）。もう店の外にいる人はそのまま
 */
function leaveFloor(s: GameState, e: Employee, ctx: SimCtx, kind: 'leave' | 'break' | 'away'): boolean {
  if (e.work) return false;
  e.ai.taskId = null;
  e.ai.steps = [];
  e.ai.path = [];
  if (e.hand.kind !== 'none') dropHand(s, e, ctx);
  e.hand = { kind: 'none' };
  if (!e.presentToday) {
    e.commute = null;
    return true;
  }
  // すでに同じ向きで出ていく途中なら、そのまま
  if (e.commute && (e.commute.kind === 'leave' || e.commute.kind === 'break' || e.commute.kind === 'away') && e.commute.kind === kind) return true;
  // 退勤の実績の時刻（最後に退勤した時刻。開店からの sim 秒）
  if (kind === 'leave' && e.att && e.att.day === s.day) e.att.leftAt = s.phase === 'prep' ? -1 : s.openT;
  startLeave(s, e, kind);
  return true;
}

/** 店に入る（出勤・休憩から戻る・持ち場に戻る）。歩道から歩いて来て、あいさつと手洗いをしてから働き始める */
function arriveFloor(s: GameState, e: Employee, kind: 'arrive' | 'return' | 'back', order = 0): void {
  // 出勤の実績の時刻（その日に最初に着いた時刻。仕込みの時間は -1。あとで予定を変えても変えない）
  if (kind === 'arrive' && e.att && e.att.day === s.day && e.att.arrivedAt === undefined) e.att.arrivedAt = s.phase === 'prep' ? -1 : s.openT;
  startArrive(s, e, kind, order);
}

/** その日の予定から時刻を決める（引いた結果 absent / lateMin はそのまま使う） */
function planTimes(a: Attendance, sh: ShiftDay | null, openMin: number): void {
  a.shift = sh;
  if (!sh) {
    a.arriveAt = a.leaveAt = a.breakFrom = a.breakTo = -1;
    return;
  }
  const late = Math.min(a.lateMin, Math.max(0, sh.end - sh.start - 15));
  a.arriveAt = sh.fromPrep && late === 0 ? -1 : (sh.start + late) * SEC_PER_MIN;
  // 「仕込みから最後まで」のシフト（社員・初めのシフト）と、今日の営業の終わりまでのシフトは閉店まで（営業時間が長い店でも。じろ1 5.1）
  a.leaveAt = isFullShift(sh) || sh.end >= openMin ? UNTIL_CLOSE : sh.end * SEC_PER_MIN;
  if (sh.breakLen > 0) {
    a.breakFrom = sh.breakAt * SEC_PER_MIN;
    a.breakTo = (sh.breakAt + sh.breakLen) * SEC_PER_MIN;
  } else {
    a.breakFrom = a.breakTo = -1;
  }
}

function lastLogDay(e: Employee, kind: StaffLogKind): number {
  const log = recordOf(e).log;
  for (let i = log.length - 1; i >= 0; i--) if (log[i]!.kind === kind) return log[i]!.day;
  return -1e9;
}

/** 遅刻・欠勤の確率（勤怠から） */
export function attendanceChances(e: Employee): { absent: number; late: number } {
  const A = ST.attendance;
  const d = diligenceOf(e);
  // 疲れ・不満で増える（オーナーの判断 12・13）
  const M = ST.morale;
  const tired = 1 + ST.fatigue.absentMult * fatigueOf(e);
  const unhappy = 1 + M.attendanceMult * Math.max(0, (M.base - moraleOf(e)) / M.base);
  const k = tired * unhappy;
  return { absent: clamp01(A.absentMax * Math.pow(1 - d, A.exponent) * k), late: clamp01(A.lateMax * Math.pow(1 - d, A.exponent) * k) };
}

/** サボり・私的な休憩の確率（1回の抽選） */
export function conductChance(e: Employee): number {
  return ST.conduct.chanceMax * Math.pow(1 - diligenceOf(e), ST.attendance.exponent + 0.5);
}

/** 後回しの確率（仕事を選ぶとき1回） */
export function postponeChance(e: Employee): number {
  return ST.conduct.postponeMax * Math.pow(1 - diligenceOf(e), ST.attendance.exponent + 0.5);
}

/** 口論の確率（クレーム対応のとき1回） */
export function argueChance(e: Employee, unreasonable: boolean, complaintPropensity: number): number {
  const T = ST.temper;
  const prop = T.propensityFrom + (T.propensityTo - T.propensityFrom) * clamp01(complaintPropensity);
  return clamp01(T.argueMax * Math.pow(1 - patienceOf(e), T.exponent) * (unreasonable ? T.unreasonableMult : 1) * prop);
}

/**
 * 毎朝の出勤確認（翌日へ進んで仕込みが始まるとき）。予定のある人だけ、欠勤 → 遅刻 の順に1回だけ引く。
 * 同じ人が続けて欠勤・遅刻しないよう、前に起きた日から一定の日数は引かない
 */
export function rollCall(s: GameState, ctx: SimCtx): void {
  const st = stageOf(s);
  const A = ST.attendance;
  const construction = s.closedForConstruction > 0;
  const strikeClosure = construction && !!s.company?.stores.find((x) => x.id === s.company.activeStoreId)?.strikeHit;
  // 仕込みから来る人は、歩道から順に歩いて来る（遠くから来る人ほど遅れて着く）
  let order = 0;
  for (const e of s.employees) {
    pruneDateShifts(e, s.day);
    // 療養が終わった人は今日から出勤できる
    if (e.injury && s.day > e.injury.until) delete e.injury;
    // 前の日に撃たれて倒れていた人（療養中で今日は来ない）
    delete e.down;
    e.pos = { x: st.staffSpawn.x + 0.2, z: st.staffSpawn.z + 0.2 };
    e.hand = { kind: 'none' };
    e.work = null;
    e.commute = null;
    e.ai.taskId = null;
    e.ai.steps = [];
    e.ai.path = [];
    e.ai.stuckTime = 0;
    delete e.ai.failed;
    e.say = null;
    // 定休日はみんな休み（じろ1 5.1）
    const sh = isClosedDay(todayHours(s), s.day) && !s.tutorial ? null : shiftFor(e, s.day);
    const a: Attendance = {
      day: s.day,
      shift: null,
      absent: false,
      lateMin: 0,
      status: 'off',
      arriveAt: -1,
      leaveAt: -1,
      breakFrom: -1,
      breakTo: -1,
      arrived: false,
      workedSec: 0,
      prepWorked: false,
      calledIn: false,
      lateNoted: false,
    };
    e.att = a;
    e.conduct = { nextCheck: ST.conduct.checkEvery * (0.5 + evRand(s)), until: -1, kind: null, lastAt: -1e9, today: 0, day: s.day };
    if (construction) {
      // 工事（拡張）・出店の準備の休業日: 社員もアルバイトも来ない。給与は払わない（オーナーの指示 2026-11-12）
      // 核ミサイルの被害の復旧工事の休業日は、社員の日給だけ払う（じろ8）
      a.status = 'closed';
      if (strikeClosure && !isPartTime(e)) a.paidClosure = true;
      e.presentToday = false;
      e.ai.state = 'off';
      continue;
    }
    if (!sh) {
      a.status = 'off';
      e.presentToday = false;
      e.ai.state = 'off';
      continue;
    }
    ensureRecord(e).daysScheduled += 1;
    const ch = attendanceChances(e);
    const tutorial = !!s.tutorial;
    if (!tutorial && s.day - lastLogDay(e, 'absent') > A.absentGapDays && evRand(s) < ch.absent) {
      a.absent = true;
      a.status = 'absent';
      planTimes(a, sh, openMinutesOf(todayHours(s)));
      e.presentToday = false;
      e.ai.state = 'absent';
      logStaff(s, e, 'absent', '当日になって欠勤の連絡があった');
      notify(s, ctx, `absent:${e.id}`, 'warn', `${e.profile.name}さんから連絡: 今日は休みます（当日欠勤）`);
      continue;
    }
    if (!tutorial && s.day - lastLogDay(e, 'late') > A.lateGapDays && evRand(s) < ch.late) {
      a.lateMin = Math.round((A.lateMinFrom + (A.lateMinTo - A.lateMinFrom) * evRand(s)) / 5) * 5;
    }
    planTimes(a, sh, openMinutesOf(todayHours(s)));
    if (a.arriveAt < 0) {
      // 仕込みから出勤
      a.arrived = true;
      a.prepWorked = true;
      a.status = 'working';
      e.presentToday = false;
      arriveFloor(s, e, 'arrive', order++);
    } else {
      a.status = a.lateMin > 0 ? 'late' : 'scheduled';
      e.presentToday = false;
      e.ai.state = 'off';
    }
  }
}

/**
 * 閉店してお客さんがいなくなったら、店に残っている全員が「お疲れ様でした！」と言って歩いて帰る。
 * 全員が店の外へ出たら（詰まっても打ち切りの秒数を過ぎたら）true（このあと精算する）
 */
export function sendStaffHome(s: GameState, ctx: SimCtx): boolean {
  s.closeWaitSince ??= s.t;
  let staying = 0;
  for (const e of s.employees) {
    if (!e.presentToday) continue;
    // 撃たれて倒れている店員は、営業が終わったら運ばれていく（歩いて帰らない）
    if (e.down) {
      e.presentToday = false;
      e.commute = null;
      continue;
    }
    if (!(e.commute && e.commute.kind === 'leave')) {
      if (e.conduct?.kind) e.conduct.kind = null;
      leaveFloor(s, e, ctx, 'leave');
    }
    if (e.presentToday) staying += 1;
  }
  if (staying === 0 || s.t - s.closeWaitSince > BALANCE.commute.closeWaitMax) {
    delete s.closeWaitSince;
    for (const e of s.employees) {
      e.commute = null;
      e.presentToday = false;
    }
    return true;
  }
  return false;
}

/** このバージョンより前の状態（出勤の記録がない）で始まった日の従業員に、出勤の記録を補う（出勤していれば一日中いる扱い） */
export function ensureAttendance(s: GameState, e: Employee): Attendance {
  if (e.att && e.att.day === s.day) return e.att;
  const sh = e.presentToday ? (shiftFor(e, s.day) ?? fullDayShift()) : null;
  const a: Attendance = {
    day: s.day,
    shift: null,
    absent: !e.presentToday,
    lateMin: 0,
    status: e.presentToday ? 'working' : 'absent',
    arriveAt: -1,
    leaveAt: -1,
    breakFrom: -1,
    breakTo: -1,
    arrived: e.presentToday,
    workedSec: 0,
    prepWorked: e.presentToday,
    calledIn: false,
    lateNoted: false,
  };
  planTimes(a, sh, openMinutesOf(todayHours(s)));
  e.att = a;
  return a;
}

/** 採用した日（仕込み中）の出勤の記録 */
export function attendHireDay(s: GameState, e: Employee): void {
  const a: Attendance = {
    day: s.day,
    shift: null,
    absent: false,
    lateMin: 0,
    status: 'off',
    arriveAt: -1,
    leaveAt: -1,
    breakFrom: -1,
    breakTo: -1,
    arrived: false,
    workedSec: 0,
    prepWorked: false,
    calledIn: false,
    lateNoted: false,
  };
  e.att = a;
  e.conduct = { nextCheck: ST.conduct.checkEvery, until: -1, kind: null, lastAt: -1e9, today: 0, day: s.day };
  if (s.phase !== 'prep') {
    e.presentToday = false;
    e.ai.state = 'off';
    return;
  }
  const sh = shiftFor(e, s.day);
  planTimes(a, sh, openMinutesOf(todayHours(s)));
  if (!sh) {
    e.presentToday = false;
    e.ai.state = 'off';
    return;
  }
  ensureRecord(e).daysScheduled += 1;
  if (a.arriveAt < 0) {
    a.arrived = true;
    a.prepWorked = true;
    a.status = 'working';
    e.presentToday = false;
    arriveFloor(s, e, 'arrive');
  } else {
    a.status = 'scheduled';
    e.presentToday = false;
    e.ai.state = 'off';
  }
}

/**
 * 出勤・退勤・休憩・サボり（step から毎回呼ぶ。抽選は一定間隔だけ）。presentToday を「今、店で働いている」に保つ
 */
/** 閉店の時刻のあと、まだ提供を待っている客がいるか（店の外の列・店内の待ち・席で丼を待つ客） */
export function afterHoursService(s: GameState): boolean {
  return s.phase === 'closing' && s.customers.some((c) => c.state === 'queue' || c.state === 'ticket' || c.state === 'waitingSeat' || c.state === 'toSeat' || c.state === 'seated');
}

export function updateAttendance(s: GameState, dt: number, ctx: SimCtx): void {
  if (s.employees.length === 0) return;
  const t = s.openT;
  const overtime = afterHoursService(s);
  for (const e of s.employees) {
    // 撃たれて倒れている店員は、その日の営業が終わるまでそのまま
    if (e.down) continue;
    const a = ensureAttendance(s, e);
    if (a.status === 'off' || a.status === 'absent' || a.status === 'closed') continue;
    // 中休み（2つ目以降の枠の前の仕込みの時間）: 「中休みは休む」の人は、次の枠の開店まで店を出る（オーナーの指示 2026-11-11）。
    // 開店すると、下の休憩の終わりと同じように戻ってくる
    if (s.phase === 'prep' && sessionIndex(s) > 0 && a.shift?.midRest && a.arrived && a.status === 'working' && a.leaveAt > t) {
      if (e.conduct?.kind) e.conduct.kind = null;
      if (leaveFloor(s, e, ctx, 'break')) a.status = 'break';
      continue;
    }
    // 仕込みの時間に今日の予定を消された人が、作業を終えたら上がる（作業の途中は終わるまで待つ）
    if (s.phase === 'prep' && !a.shift && a.status === 'working' && e.presentToday && e.commute?.kind !== 'leave') {
      if (leaveFloor(s, e, ctx, 'leave')) a.status = 'left';
      continue;
    }
    if (s.phase === 'prep') continue;
    if (s.phase === 'open') {
      if (!a.arrived) {
        if (a.arriveAt >= 0 && t >= a.arriveAt && t < a.leaveAt) {
          a.arrived = true;
          a.status = 'working';
          arriveFloor(s, e, 'arrive');
          if (a.lateMin > 0 && !a.lateNoted) {
            a.lateNoted = true;
            logStaff(s, e, 'late', `${a.lateMin}分遅刻して出勤した`);
            notify(s, ctx, `late:${e.id}`, 'info', `${e.profile.name}さんが${a.lateMin}分遅れて出勤しました`);
          }
          emit(ctx, { type: 'staffArrive', actorId: e.id });
        } else {
          if (a.lateMin > 0 && !a.lateNoted && a.shift && t >= (a.shift.fromPrep ? 0 : a.shift.start * SEC_PER_MIN)) {
            // 出勤の時刻になっても来ていない
            notify(s, ctx, `late:${e.id}`, 'warn', `${e.profile.name}さんがまだ来ていません（遅刻）`);
          }
          continue;
        }
      }
      if (a.status === 'left') continue;
      // 給与の対象の時間: 出勤〜退勤の予定のうち、休憩を除いた部分（時間の刻みに左右されないよう、区間の重なりで数える）
      a.workedSec += paidOverlap(a, t - dt, t);
      // 退勤（「お疲れ様でした！」と言って歩いて帰る）
      if (t >= a.leaveAt) {
        if (e.conduct?.kind) e.conduct.kind = null;
        if (leaveFloor(s, e, ctx, 'leave')) {
          a.status = 'left';
          emit(ctx, { type: 'staffLeave', actorId: e.id });
        }
        continue;
      }
      // 休憩（「休憩いただきます！」で外へ。終わったら「戻りました！」で戻って手を洗う）
      const inBreak = a.breakFrom >= 0 && t >= a.breakFrom && t < a.breakTo;
      if (inBreak && a.status !== 'break') {
        if (e.conduct?.kind) e.conduct.kind = null;
        if (leaveFloor(s, e, ctx, 'break')) a.status = 'break';
      } else if (!inBreak && a.status === 'break') {
        a.status = 'working';
        arriveFloor(s, e, 'return');
      }
      if (a.status === 'break') continue;
      updateConduct(s, e, ctx);
    } else if (s.phase === 'closing') {
      // 閉店作業: 閉店まで働く人だけ残る。休憩中の人は戻る
      if (a.status === 'break') {
        a.status = 'working';
        arriveFloor(s, e, 'return');
      }
      if (e.conduct?.kind) endConduct(s, e);
      // 中休みの前（あとに営業の枠が残っている）は、退勤の時刻を過ぎた人だけ帰る。最後の閉店では、閉店まで働く人だけ残る
      const done = s.breakPending ? t >= a.leaveAt : a.leaveAt < UNTIL_CLOSE;
      if (a.arrived && a.status !== 'left' && done && leaveFloor(s, e, ctx, 'leave')) a.status = 'left';
      // 閉店の時刻のあと、並んだ客に提供している間は働いた時間に数える（じろ1 5.3）
      else if (overtime && a.arrived && a.status === 'working') a.workedSec += dt;
    }
  }
}

function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/** [from, to) のうち、出勤してから退勤の予定まで・休憩を除いた時間 */
function paidOverlap(a: Attendance, from: number, to: number): number {
  const inAt = Math.max(0, a.arriveAt);
  const outAt = a.leaveAt;
  let sec = overlap(from, to, inAt, outAt);
  if (a.breakFrom >= 0) sec -= overlap(from, to, Math.max(inAt, a.breakFrom), Math.min(outAt, a.breakTo));
  return Math.max(0, sec);
}

function endConduct(s: GameState, e: Employee): void {
  const c = e.conduct!;
  const wasPrivate = c.kind === 'private';
  c.kind = null;
  c.until = -1;
  e.ai.state = 'idle';
  // 勝手に持ち場を離れていた人は歩いて戻り、手を洗ってから働く
  if (wasPrivate) arriveFloor(s, e, 'back');
}

/** サボり・私的な休憩（一定間隔で抽選。作業の途中・手に物を持っているときは始めない） */
function updateConduct(s: GameState, e: Employee, ctx: SimCtx): void {
  const C = ST.conduct;
  const c = (e.conduct ??= { nextCheck: s.openT + C.checkEvery, until: -1, kind: null, lastAt: -1e9, today: 0, day: s.day });
  if (c.day !== s.day) {
    c.day = s.day;
    c.today = 0;
  }
  if (c.kind) {
    if (s.openT >= c.until) endConduct(s, e);
    return;
  }
  if (e.commute) return;
  if (s.openT < c.nextCheck) return;
  c.nextCheck = s.openT + C.checkEvery;
  if (s.tutorial || c.today >= C.maxPerDay || s.openT - c.lastAt < C.gap) return;
  if (e.work || e.hand.kind !== 'none' || e.ai.steps.length > 0) return;
  if (evRand(s) >= conductChance(e)) return;
  const kind = evRand(s) < C.privateShare ? 'private' : 'slack';
  c.kind = kind;
  c.until = s.openT + C.durationFrom + (C.durationTo - C.durationFrom) * evRand(s);
  c.lastAt = s.openT;
  c.today += 1;
  e.ai.taskId = null;
  e.ai.steps = [];
  e.ai.path = [];
  e.ai.state = 'slacking';
  if (kind === 'private') {
    // 何も言わずに歩いて店の外へ
    startLeave(s, e, 'away');
    e.ai.note = '持ち場を離れている';
    logStaff(s, e, 'private', '勤務中に勝手に休憩に行った');
    notify(s, ctx, `conduct:${e.id}`, 'info', `${e.profile.name}さんが持ち場を離れました`);
  } else {
    e.ai.note = 'スマホを見ている';
    logStaff(s, e, 'slack', '勤務中にスマホを見てサボっていた');
    notify(s, ctx, `conduct:${e.id}`, 'info', `${e.profile.name}さんの手が止まっています`);
  }
}

/** サボっている間は仕事を選ばない（updateEmployees から） */
export function isSlacking(e: Employee, s: GameState): boolean {
  return !!e.conduct?.kind && e.conduct.until > s.openT && s.phase === 'open';
}

/** 仕事を選ぶときの後回し（当たれば少し待つ）。当たったら true */
export function rollPostpone(s: GameState, e: Employee): boolean {
  if (s.phase !== 'open' || s.tutorial) return false;
  if (evRand(s) >= postponeChance(e)) return false;
  const C = ST.conduct;
  e.ai.cooldown = C.postponeDelayFrom + (C.postponeDelayTo - C.postponeDelayFrom) * evRand(s);
  e.ai.note = '仕事を後回しにしている';
  e.ai.state = 'idle';
  const today = recordOf(e).log.filter((l) => l.kind === 'postpone' && l.day === s.day).length;
  if (today < C.postponeLogPerDay) logStaff(s, e, 'postpone', '指示された仕事を後回しにしていた');
  else ensureRecord(e).postpone += 1;
  return true;
}

/** 残す実際の勤務の日数 */
const ATT_LOG_DAYS = 35;

/** その日の実際の勤務を記録する（予定があった日・呼び出した日。じろ2: 勤務のカレンダーの「実際」） */
function recordAttendance(s: GameState, e: Employee): void {
  const a = e.att;
  if (!a || a.day !== s.day || (a.shift === null && !a.calledIn) || a.status === 'closed') return;
  const openMin = openMinutesOf(todayHours(s));
  const plannedMin = a.shift ? Math.round(shiftPaidHours({ ...a.shift, fromPrep: false }, openMin) * 60) : 0;
  const workedMin = a.absent ? 0 : Math.round(a.workedSec / SEC_PER_MIN);
  const rec = {
    day: s.day,
    plannedMin,
    workedMin,
    lateMin: a.absent ? 0 : a.lateMin,
    absent: a.absent,
    overtimeMin: Math.max(0, workedMin - plannedMin),
    calledIn: a.calledIn,
    ...(e.injury?.day === s.day ? { injured: true } : {}),
  };
  const log = (e.attLog ??= []).filter((r) => r.day !== s.day);
  log.push(rec);
  e.attLog = log.slice(-ATT_LOG_DAYS);
}

/** 閉店後の精算のときの記録（勤務日数・経験） */
export function closeStaffDay(s: GameState): void {
  for (const e of s.employees) {
    recordAttendance(s, e);
    const a = e.att;
    const worked = a && a.day === s.day ? !a.absent && a.status !== 'closed' && (a.workedSec > 0 || a.prepWorked) : e.presentToday;
    const share = a && a.day === s.day ? clamp01((a.workedSec + (a.prepWorked ? openDurationOf(s) * 0.1 : 0)) / openDurationOf(s)) : worked ? 1 : 0;
    endOfDayWellbeing(s, e, worked, share);
    if (!worked) continue;
    ensureRecord(e).daysWorked += 1;
    e.profile.experience = Math.min(1, e.profile.experience + ST.experiencePerDay);
  }
}

/**
 * 1日の終わりの疲れと満足度（細かいシミュレーションの精算と、店長の営業の両方から呼ぶ。同じ規則）。
 * worked: その日に働いたか、share: 働いた割合（0〜1）
 */
export function endOfDayWellbeing(s: GameState, e: Employee, worked: boolean, share: number): void {
  const F = ST.fatigue;
  const M = ST.morale;
  const f = fatigueOf(e);
  e.fatigue = clamp01(worked ? f * F.keepWorking + F.gainPerDay * clamp01(share) : f * F.keepResting);
  let m = moraleOf(e);
  m += (M.base - m) * M.approach;
  if (worked && !isWishDay(e, weekdayOf(s.day))) {
    m -= M.offWishPenalty;
    logStaff(s, e, 'offWish', '希望していない曜日に働いた');
  }
  if (worked) m -= M.fatiguePenalty * e.fatigue;
  e.morale = clamp01(m);
}

/**
 * 不満がたまった人が辞める（毎朝、出勤の確認の前に1回だけ引く）。辞めた人の名前を返す。
 * 解雇ではないので解雇手当はない。辞めた人のその日の給与はない
 */
export function checkQuits(s: GameState, ctx: SimCtx | null): string[] {
  const M = ST.morale;
  const out: string[] = [];
  if (s.tutorial) return out;
  s.employees = s.employees.filter((e) => {
    const m = moraleOf(e);
    if (m >= M.quitBelow) return true;
    if (evRand(s) >= (M.quitBelow - m) * M.quitPerDay) return true;
    out.push(e.profile.name);
    if (ctx) notify(s, ctx, `quit:${e.id}`, 'danger', `${e.profile.name}さんが辞めました（不満がたまっていました。希望していない曜日の勤務や疲れが続くと辞めやすくなります）`);
    return false;
  });
  // 辞めた人が店長だった店は、店長がいなくなる
  if (out.length > 0) {
    const ids = new Set(s.employees.map((e) => e.id));
    for (const st of s.company?.stores ?? []) if (st.managerId && st.snapshot === null && !ids.has(st.managerId)) st.managerId = null;
  }
  return out;
}

/** 給与の合計（閉店後の精算） */
export function wagesDueToday(s: GameState): number {
  return s.employees.reduce((sum, e) => sum + payDue(e, s), 0);
}

/** 当日（または翌日）の給与の見込み */
export function expectedWages(s: GameState, day: number): number {
  // 工事・準備の休業日は給与なし（翌日が休業なら、閉店後の見込みも0）
  if ((day === s.day && s.closedForConstruction > 0 && s.phase !== 'closed') || (day === s.day + 1 && s.phase === 'closed' && s.closedForConstruction > 0)) return 0;
  // 今日の分は今日の営業時間、明日からの分は店の設定の営業時間
  const hours = day === s.day ? todayHours(s) : storeHours(s);
  return s.employees.reduce((sum, e) => sum + expectedPay(e, day, hours), 0);
}

/** 仕事の経験による成長（作業1回ごと。1日の上限あり） */
export function growFromWork(s: GameState, e: Employee, kind: 'cook' | 'clean' | 'service' | 'general', verb: string): void {
  const per = ST.growth.perUnit;
  const targets: (keyof typeof per)[] = kind === 'cook' ? ['cooking'] : kind === 'clean' ? ['hygiene'] : kind === 'service' ? ['service'] : [];
  // 配膳・運ぶ仕事は速さと移動
  if (verb === 'serve' || verb === 'collect' || verb === 'bowls_take' || verb === 'bowls_return' || kind === 'general') targets.push('speed', 'movement');
  if (targets.length === 0) return;
  const g = (e.growth && e.growth.day === s.day ? e.growth : (e.growth = { day: s.day, gained: {} })).gained;
  for (const k of targets) {
    const sk = e.profile.skills as EmployeeSkills;
    const cur = sk[k];
    const room = ST.growth.dailyCap - (g[k] ?? 0);
    if (room <= 0) continue;
    const inc = Math.min(room, per[k] * (1 - cur));
    if (inc <= 0) continue;
    sk[k] = clamp01(cur + inc);
    g[k] = (g[k] ?? 0) + inc;
  }
}

/** 社員にする */
export function promote(s: GameState, ctx: SimCtx, employeeId: string): { ok: boolean; reason?: string } {
  const e = s.employees.find((x) => x.id === employeeId);
  if (!e) return { ok: false, reason: '従業員が見つかりません' };
  const p = promoteProblem(s, e);
  if (p) return { ok: false, reason: p };
  e.profile.wage = fullTimeWageFor(e);
  e.profile.employment = 'full';
  // 社員は毎日・仕込みから閉店まで（休みの曜日はあとで決める）
  delete e.shifts;
  delete e.dateShifts;
  logStaff(s, e, 'promoted', `社員になった（日給 ¥${e.profile.wage.toLocaleString('ja-JP')}）`);
  // 今日の予定は社員の勤務（毎日・仕込みから閉店まで）に変える。仕込み中なら今から出勤
  if (s.phase === 'prep') reapplyToday(s, e, ctx);
  emit(ctx, { type: 'promote', text: e.profile.name });
  notify(s, ctx, `promote:${e.id}`, 'good', `${e.profile.name}さんを社員にしました（日給 ¥${e.profile.wage.toLocaleString('ja-JP')}）`);
  return { ok: true };
}

/** シフトリーダーにできない理由（なれるなら null。じろ1 5.8） */
export function promoteLeaderProblem(e: Employee): string | null {
  if (e.profile.role === 'leader') return 'すでにシフトリーダーです';
  if (e.profile.employment !== 'full') return '社員だけがシフトリーダーになれます（先に社員にしてください）';
  const L = ST.leader;
  if (roleSkill(e) < L.minSkill) return `担当の仕事の能力が ${Math.round(L.minSkill * 100)} 以上の社員がなれます（今 ${Math.round(roleSkill(e) * 100)}）`;
  return null;
}

/** シフトリーダーの日給（社員の日給 × leaderRaise。下がらない） */
export function leaderWageFor(e: Employee): number {
  return Math.max(e.profile.wage, Math.round((e.profile.wage * ST.leader.leaderRaise) / 500) * 500);
}

/** 社員をシフトリーダーにする（仕入れ・仕込み・調理・接客・清掃を全部する上位の役職） */
export function promoteLeader(s: GameState, ctx: SimCtx, employeeId: string): { ok: boolean; reason?: string } {
  const e = s.employees.find((x) => x.id === employeeId);
  if (!e) return { ok: false, reason: '従業員が見つかりません' };
  const p = promoteLeaderProblem(e);
  if (p) return { ok: false, reason: p };
  e.profile.role = 'leader';
  e.profile.wage = leaderWageFor(e);
  logStaff(s, e, 'promoted', `シフトリーダーになった（日給 ¥${e.profile.wage.toLocaleString('ja-JP')}）`);
  emit(ctx, { type: 'promote', text: e.profile.name });
  notify(s, ctx, `leader:${e.id}`, 'good', `${e.profile.name}さんをシフトリーダーにしました（日給 ¥${e.profile.wage.toLocaleString('ja-JP')}。全部の仕事をします）`);
  return { ok: true };
}

/** シフトの形を受け取った値から作る（余計な値は捨てる。その日だけの担当は日にちごとの予定だけ） */
function cleanShift(shift: ShiftDay, withRole: boolean): ShiftDay {
  // 画面から来る予定は退勤の時刻どおり（「閉店まで」の印 SHIFT_TO_CLOSE はそのまま。240分は古いデータの「閉店まで」と区別する印を付ける）
  const full = shift.fromPrep === true && shift.start === 0 && shift.end >= SHIFT_TO_CLOSE;
  return withExactEnd({
    start: shift.start,
    end: full ? SHIFT_TO_CLOSE : shift.end,
    breakAt: shift.breakLen > 0 ? shift.breakAt : 0,
    breakLen: shift.breakLen,
    fromPrep: shift.fromPrep,
    ...(shift.midRest ? { midRest: true } : {}),
    ...(withRole && shift.role ? { role: shift.role } : {}),
  });
}

/** その日だけの担当に選べるか（シフトリーダーは昇格でなる役職なので、その日だけにはしない） */
function dayRoleProblem(role: unknown): string | null {
  if (role === undefined) return null;
  return role === 'cook' || role === 'server' || role === 'cleaner' ? null : 'その日の担当が正しくありません';
}

/** シフトを設定する（null で削除＝その曜日は休み）。アルバイトだけ */
export function setShift(s: GameState, ctx: SimCtx, employeeId: string, weekday: number, shift: ShiftDay | null, by = '店主'): { ok: boolean; reason?: string } {
  const e = s.employees.find((x) => x.id === employeeId);
  if (!e) return { ok: false, reason: '従業員が見つかりません' };
  if (!isPartTime(e)) return { ok: false, reason: '社員は毎日、仕込みから閉店まで勤務します' };
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return { ok: false, reason: '曜日が正しくありません' };
  let sh: ShiftDay | null = null;
  if (shift) {
    sh = cleanShift(shift, false);
    const bad = shiftProblem(sh, openMinutesOf(storeHours(s)));
    if (bad) return { ok: false, reason: bad };
  }
  const before = shiftFor(e, s.day);
  const list = shiftsOf(e);
  const prev = list[weekday] ?? null;
  list[weekday] = sh;
  e.shifts = list;
  if (!sameShift(prev, sh)) logShiftChange(s, e, { by, kind: 'weekly', weekday, before: prev, after: sh });
  if (!sameShift(before, shiftFor(e, s.day))) reapplyToday(s, e, ctx);
  return { ok: true };
}

export type DateShiftMode = 'once' | 'weekly' | 'reset';

/**
 * 日にちを選んでシフトを決める（カレンダー。オーナー回答「日にちごと＋くりかえしも使える」）。
 *   once:   選んだ日だけ（shift が null なら休み）。曜日ごとのくりかえしより優先する
 *   weekly: 選んだ日の曜日のくりかえしにする（選んだ日の「その日だけ」の予定は消して、くりかえしに合わせる）
 *   reset:  選んだ日を、くりかえしの予定に戻す
 * 選べるのは今日から calendarDays 日先まで（過ぎた日は変えられない）。
 * 社員も日にちごとの予定（単日出勤・その日だけ休み）を入れられる（じろ7 2-2）。社員のくりかえしは「仕込みから閉店まで」か「休み」だけ。
 * baseRev: 画面が見ていた予定の版（違えば、ほかで変わったので断る。じろ7 3-4）
 */
export function setDateShift(
  s: GameState,
  ctx: SimCtx,
  employeeId: string,
  days: unknown,
  shift: ShiftDay | null,
  mode: DateShiftMode,
  by = '店主',
  baseRev?: number,
): { ok: boolean; reason?: string } {
  const e = s.employees.find((x) => x.id === employeeId);
  if (!e) return { ok: false, reason: '従業員が見つかりません' };
  if (mode !== 'once' && mode !== 'weekly' && mode !== 'reset') return { ok: false, reason: '保存のしかたが正しくありません' };
  if (baseRev !== undefined && baseRev !== (e.shiftRev ?? 0)) return { ok: false, reason: 'ほかの操作で予定が変わっています。予定を見直してから、もう一度保存してください' };
  const last = s.day + ST.calendarDays - 1;
  if (!Array.isArray(days) || days.length === 0 || days.length > ST.calendarDays) return { ok: false, reason: '日にちを選んでください' };
  const list = [...new Set(days as unknown[])];
  if (!list.every((d) => typeof d === 'number' && Number.isInteger(d))) return { ok: false, reason: '日にちが正しくありません' };
  const nums = list as number[];
  if (nums.some((d) => d < s.day)) return { ok: false, reason: '過ぎた日のシフトは変えられません' };
  if (nums.some((d) => d > last)) return { ok: false, reason: `シフトは${ST.calendarDays}日先まで決められます` };
  if (e.availableFrom !== undefined && nums.some((d) => d < e.availableFrom!)) return { ok: false, reason: `${e.availableFrom}日目から出勤できます（採用の手続き中）` };
  const part = isPartTime(e);
  let sh: ShiftDay | null = null;
  if (mode !== 'reset' && shift) {
    const roleBad = dayRoleProblem(shift.role);
    if (roleBad) return { ok: false, reason: roleBad };
    sh = cleanShift(shift, mode === 'once');
    // 時刻はその日の営業時間で確かめる（今日は朝に決まった営業時間。あすからは店の営業時間）
    for (const d of nums) {
      const hours = d === s.day && s.phase !== 'closed' ? todayHours(s) : storeHours(s);
      const bad = shiftProblem(sh, openMinutesOf(hours));
      if (bad) return { ok: false, reason: nums.length > 1 ? `${d}日目: ${bad}` : bad };
    }
    if (!part && mode === 'weekly' && !(sh.fromPrep && sh.end >= openMinutesOf(storeHours(s)))) {
      return { ok: false, reason: '社員の毎週のくりかえしは「仕込みから閉店まで」か「休み」です（時間を変えるのは「この日だけ」）' };
    }
  }
  pruneDateShifts(e, s.day);
  const before = shiftFor(e, s.day);
  const beforeOf = new Map(nums.map((d) => [d, shiftFor(e, d)]));
  const map = (e.dateShifts ??= {});
  if (mode === 'once') {
    for (const d of nums) map[String(d)] = sh ? { ...sh } : null;
  } else {
    if (mode === 'weekly') {
      const week = shiftsOf(e);
      const wds = new Set(nums.map(weekdayOf));
      for (const wd of wds) week[wd] = sh ? (part ? { ...sh } : fullDayShift()) : null;
      // 社員は週に1日は出勤（休みの曜日だけにはできない）
      if (!part && week.every((x) => x === null)) return { ok: false, reason: '週に1日は出勤の曜日が要ります' };
      e.shifts = part ? week : week.map((x) => (x ? fullDayShift() : null));
    }
    for (const d of nums) delete map[String(d)];
  }
  if (Object.keys(map).length === 0) delete e.dateShifts;
  for (const d of nums) {
    const after = shiftFor(e, d);
    if (!sameShift(beforeOf.get(d), after)) logShiftChange(s, e, { by, kind: mode, target: d, before: beforeOf.get(d) ?? null, after });
  }
  // 今日の予定が変わったら、すぐに反映する
  if (!sameShift(before, shiftFor(e, s.day))) reapplyToday(s, e, ctx);
  return { ok: true };
}

/**
 * 今日の予定が変わったときに、その人の今日の勤怠を作り直す（じろ7 3-3）。
 * - 朝に引いた欠勤・遅刻は引き直さない。すでに起きた実績（出勤した時刻・仕込みで働いた・働いた時間）は消さない
 * - 「予定」と「今の状態」（来ていない・勤務中・休憩中・帰る途中・退勤済み）を分けて、新しい予定で
 *   「今いるべき」「あとで来る」「もう終わった」のどれかを決め、どの組み合わせでも同じ規則で動かす
 *   （前は仕込みの時間に「退勤済み」の人へ予定を戻すと、どの分岐にも入らず一日中来なかった。じろ7 B1）
 */
function reapplyToday(s: GameState, e: Employee, ctx: SimCtx): void {
  if (s.phase !== 'prep' && s.phase !== 'open') return;
  const a = ensureAttendance(s, e);
  if (a.absent || a.status === 'closed') return;
  const sh = shiftFor(e, s.day);
  const wasOff = a.status === 'off' && !a.arrived;
  planTimes(a, sh, openMinutesOf(todayHours(s)));
  const leaving = e.commute?.kind === 'leave';
  // 今日の勤務の途中（店で働いている・休憩で外に出ている）。帰る途中の人は含めない
  const onShift = (a.status === 'working' || a.status === 'break') && !leaving;
  if (!sh) {
    // 今日の予定を消した: 店にいれば上がる（作業の途中なら終わってから。営業中・仕込み中の出勤の処理が続きを見る）
    if (e.presentToday && !leaving) leaveFloor(s, e, ctx, 'leave');
    if (!e.work) {
      a.status = a.arrived ? 'left' : 'off';
      if (!e.presentToday) e.ai.state = 'off';
    }
    return;
  }
  if (wasOff) {
    // 休みの人を呼び出した
    a.calledIn = true;
    ensureRecord(e).daysScheduled += 1;
    logStaff(s, e, 'calledIn', '休みの日に呼び出されて出勤した');
    if (s.phase === 'open') a.arriveAt = Math.max(a.arriveAt < 0 ? 0 : a.arriveAt, s.openT + ST.attendance.callInMin * SEC_PER_MIN);
  }
  const prep = s.phase === 'prep';
  const now = s.openT;
  // 新しい予定で、今いるべきか（仕込みの時間は「仕込みから」の人だけ）・もう終わったか
  const due = prep ? a.arriveAt < 0 : now >= Math.max(0, a.arriveAt);
  const over = !prep && now >= a.leaveAt;
  if (onShift) {
    if (over) {
      // 新しい退勤の時刻をもう過ぎている: 上がる
      if (e.conduct?.kind) e.conduct.kind = null;
      if (leaveFloor(s, e, ctx, 'leave')) a.status = 'left';
      return;
    }
    if (prep && !due) {
      // 仕込みから来ていた人の出勤を遅らせた: いったん上がり、出勤の時刻に来る（仕込みで働いた実績は残す）
      leaveFloor(s, e, ctx, 'leave');
      a.arrived = false;
      a.status = a.lateMin > 0 ? 'late' : 'scheduled';
      return;
    }
    // そのまま勤務を続ける。予定の出勤を今より後にずらしても、出勤してから働いた分は給与に数える
    if (!prep && !due) a.arriveAt = a.arrivedAt !== undefined ? a.arrivedAt : now;
    return;
  }
  // 今は店にいない（まだ来ていない・退勤した・帰る途中）
  if (over) {
    if (!a.arrived) a.status = 'off';
    return;
  }
  if (prep && due) {
    // 仕込みから: 今来る（退勤したあとに予定を戻した人も来る）
    a.arrived = true;
    a.prepWorked = true;
    a.status = 'working';
    arriveFloor(s, e, 'arrive');
    return;
  }
  // 営業中の今・あとで来る: 出勤の時刻に、営業中の出勤の処理（updateAttendance）が呼ぶ
  a.arrived = false;
  a.status = a.lateMin > 0 ? 'late' : 'scheduled';
  if (!e.presentToday) e.ai.state = 'off';
}

/** 共通の出来事の文（口論・冷静な対応） */
export function noteComplaintHandled(s: GameState, e: Employee, calm: boolean): void {
  if (calm) {
    ensureRecord(e).complaintsSettled += 1;
    logStaff(s, e, 'calm', 'クレーム対応を冷静にこなした');
  } else {
    logStaff(s, e, 'argue', '客との口論になった');
  }
}

/** 辛抱が切れて態度が悪かった・対応を放棄した */
export function noteTemper(s: GameState, e: Employee, kind: 'rude' | 'abandon'): void {
  logStaff(s, e, kind, kind === 'rude' ? 'クレーム対応で客への態度が悪かった' : 'クレーム対応を途中で放棄した');
}

export function noteServed(e: Employee): void {
  ensureRecord(e).served += 1;
}

// ───────────────────────── 勤務の予定のおかしさ（じろ2: 改修設計書02） ─────────────────────────

export interface ShiftIssue {
  employeeId: string;
  day: number;
  level: 'warn' | 'bad';
  text: string;
}

/** 7日続けて働くと注意する */
const MAX_STREAK = 7;

/**
 * 勤務の予定のおかしさを見つける（from から days 日）: 6時間を超えるのに休憩が45分ない・8時間を超えるのに60分ない、
 * 休憩が勤務の外、営業時間の外まで、定休日の予定（アルバイト）、7日以上続けて勤務。
 * 1人の1日の予定は1つ（くりかえしと日にちごとの予定は同じデータ）なので、同じ人の予定が重なることはない
 */
export function shiftIssues(s: GameState, from: number, days: number): ShiftIssue[] {
  const out: ShiftIssue[] = [];
  const hours = storeHours(s);
  const openMin = openMinutesOf(hours);
  for (const e of s.employees) {
    if (e.profile.temp) continue;
    let streak = 0;
    // 続けて働いた日数は、少し前の日から数える
    for (let d = from - (MAX_STREAK - 1); d < from + days; d++) {
      const sh = shiftFor(e, d);
      const closed = isClosedDay(hours, d);
      const works = !!sh && !closed;
      streak = works ? streak + 1 : 0;
      if (d < from) continue;
      if (works && streak === MAX_STREAK) out.push({ employeeId: e.id, day: d, level: 'warn', text: `${MAX_STREAK}日続けて勤務の予定です` });
      if (!sh) continue;
      if (closed) {
        if (isPartTime(e) && hasDateShift(e, d)) out.push({ employeeId: e.id, day: d, level: 'warn', text: '定休日に予定が入っています（出勤しません）' });
        continue;
      }
      if (isFullShift(sh)) continue;
      const span = Math.min(sh.end, openMin) - sh.start;
      const work = span - (sh.breakLen > 0 ? sh.breakLen : 0);
      if (sh.end > openMin) out.push({ employeeId: e.id, day: d, level: 'bad', text: '営業時間の外まで予定が入っています' });
      if (sh.breakLen > 0 && (sh.breakAt <= sh.start || sh.breakAt + sh.breakLen >= sh.end)) out.push({ employeeId: e.id, day: d, level: 'bad', text: '休憩が勤務の外にあります' });
      if (work > 8 * 60 && sh.breakLen < 60) out.push({ employeeId: e.id, day: d, level: 'bad', text: '8時間を超える勤務なのに休憩が60分ありません' });
      else if (work > 6 * 60 && sh.breakLen < 45) out.push({ employeeId: e.id, day: d, level: 'bad', text: '6時間を超える勤務なのに休憩が45分ありません' });
    }
  }
  return out;
}

/** 過ぎた日の実際の勤務 */
export function attendanceOn(e: Employee, day: number): AttendanceRecord | null {
  return e.attLog?.find((r) => r.day === day) ?? null;
}
