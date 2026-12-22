// 会社のゲーム内の暦をずらす（育てた会社で別の市場に入るとき。オーナーの判断 15「入る市場の日付に合わせる」。
// 店だけを別の会社へ移すときも使う。store-move.ts）。
// お金・店・従業員・在庫・評判・日報はそのままで、日付を表す値（キーが day または …Day のもの）を同じ日数だけずらす。
// 0以下の値（「まだない」を表す印・練習の日）はずらさない。日にちごとのシフト（dateShifts）はキーの日付をずらす。
// 日付ではない …Day の値（1日の最高の杯数・利益、その日の始めの現金）はずらさない。
// 名前が …Day でない日付（出勤できる日・けがの療養とシェルターの最後の日・シフトの変更の記録の対象の日）もずらす。

/** 名前は …Day だが日付ではない値 */
const NOT_DATES = new Set(['bestDayServed', 'bestDayProfit', 'cashAtDayStart']);

/** until は秒のものが多い（吹き出し・サボり）。日付なのは、けが（injury）とシェルター（shelter）だけ。target はシフトの変更の記録だけ */
const isDayKey = (k: string, parent: string) =>
  ((k === 'day' || /[a-z]Day$/.test(k)) && !NOT_DATES.has(k)) || k === 'availableFrom' || (k === 'until' && (parent === 'injury' || parent === 'shelter')) || (k === 'target' && parent === 'shiftLog');

function walk(v: unknown, delta: number, parent = ''): void {
  if (Array.isArray(v)) {
    for (const x of v) walk(x, delta, parent);
    return;
  }
  if (!v || typeof v !== 'object') return;
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    const x = o[k];
    if (typeof x === 'number') {
      if (isDayKey(k, parent) && Number.isFinite(x) && x >= 1) o[k] = x + delta;
      continue;
    }
    if (k === 'dateShifts' && x && typeof x === 'object' && !Array.isArray(x)) {
      const map = x as Record<string, unknown>;
      const next: Record<string, unknown> = {};
      for (const [day, sh] of Object.entries(map)) next[String(Number(day) + delta)] = sh;
      o[k] = next;
      continue;
    }
    walk(x, delta, k);
  }
}

/** 会社（または店）の暦を delta 日ずらす（渡したものを書き換える） */
export function shiftGameDays(s: object, delta: number): void {
  if (!Number.isInteger(delta) || delta === 0) return;
  walk(s, delta);
}
