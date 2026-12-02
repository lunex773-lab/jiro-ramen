// 株式の時刻（日本時間。オーナーの判断: 9・12・15・18・21 時に売買をまとめて成立させる）

import { STOCK } from './model';

const JST = 9 * 3_600_000;
const DAY = 86_400_000;
const HOUR = 3_600_000;

/** 日本時間のその日の 0 時（UTC のミリ秒） */
export function jstDayStart(t: number): number {
  return Math.floor((t + JST) / DAY) * DAY - JST;
}

function slotsOf(dayStart: number): number[] {
  return STOCK.auctionHoursJst.map((h) => dayStart + h * HOUR);
}

/** 次の成立の時刻（今より後） */
export function nextAuctionAt(now: number): number {
  const d0 = jstDayStart(now);
  for (let d = 0; d < 3; d++) for (const t of slotsOf(d0 + d * DAY)) if (t > now) return t;
  return slotsOf(d0 + 3 * DAY)[0]!;
}

/** 今かそれより前の、いちばん新しい成立の時刻（なければ null） */
export function latestAuctionAt(now: number): number | null {
  const d0 = jstDayStart(now);
  for (let d = 0; d < 3; d++) {
    const ts = slotsOf(d0 - d * DAY).filter((t) => t <= now);
    if (ts.length > 0) return ts[ts.length - 1]!;
  }
  return null;
}

/**
 * 指値の注文の期限: 今日を 1 日目として days 日目の最後の成立（21 時）まで。今日の最後の成立が過ぎていれば明日から数える。
 * 成行は次の成立だけ
 */
export function orderUntil(now: number, days: number | null): number {
  if (days === null) return nextAuctionAt(now);
  const d = Math.max(1, Math.min(STOCK.orderMaxDays, Math.floor(days)));
  const today = jstDayStart(now);
  const last = slotsOf(today).at(-1)!;
  const first = last > now ? today : today + DAY;
  return slotsOf(first + (d - 1) * DAY).at(-1)!;
}
