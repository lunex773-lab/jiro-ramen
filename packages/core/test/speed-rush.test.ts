// 倍速の解放（実績。オーナーの判断 2026-12-08 案B）と、10倍速の間に知らせるトラブル（設備の故障・在庫切れ・お客さんのトラブル・従業員のトラブル）
import { describe, expect, it } from 'vitest';
import { allowedSpeed, GOALS, nextDay, notify, troubleMark, troubleSince, unlockedSpeeds, UNLOCK_NAMES } from '../src';
import { newGame } from './helpers';

describe('倍速の解放', () => {
  it('はじめは ×1 だけ。黒字で ×2、★3.0 で ×3、累計300杯で ×5、★4.0・1日70杯で ×10', () => {
    const { s } = newGame(1);
    expect(unlockedSpeeds(s)).toEqual([1]);
    s.career.goalsDone.push('black_day');
    expect(unlockedSpeeds(s)).toEqual([1, 2]);
    s.career.goalsDone.push('rep3');
    expect(unlockedSpeeds(s)).toEqual([1, 2, 3]);
    s.career.goalsDone.push('served300');
    expect(unlockedSpeeds(s)).toEqual([1, 2, 3, 5]);
    s.career.goalsDone.push('rep4');
    expect(unlockedSpeeds(s)).toEqual([1, 2, 3, 5, 10]);
  });

  it('前から実績を持っている人はすぐ使える（解放の一覧に入っていなくても実績で決める）', () => {
    const { s } = newGame(2);
    s.career.goalsDone = ['first_bowl', 'ten_bowls', 'black_day', 'rep3'];
    s.career.unlocked = s.career.unlocked.filter((u) => !u.startsWith('speed'));
    expect(unlockedSpeeds(s)).toEqual([1, 2, 3]);
    // 前に ×5 で遊んでいても、使える速さ（×3）にする
    expect(allowedSpeed(s, 5)).toBe(3);
    expect(allowedSpeed(s, 2)).toBe(2);
  });

  it('実績の画面に、解放される速さが出る', () => {
    for (const [goal, u] of [['black_day', 'speed2'], ['rep3', 'speed3'], ['served300', 'speed5'], ['rep4', 'speed10']] as const) {
      expect(GOALS.find((g) => g.id === goal)!.unlocks).toContain(u);
      expect(UNLOCK_NAMES[u]).toMatch(/ゲーム速度 ×\d+/);
    }
  });
});

describe('10倍速の間に知らせるトラブル（2026-12-09 から速さは変えず知らせるだけ）', () => {
  it('設備の故障・在庫切れ', () => {
    const { s } = newGame(3);
    let m = troubleMark(s);
    expect(troubleSince(s, m)).toBeNull();
    s.today.breakdowns += 1;
    expect(troubleSince(s, m)).toBe('breakdown');
    m = troubleMark(s);
    expect(troubleSince(s, m)).toBeNull();
    s.today.stockouts += 1;
    expect(troubleSince(s, m)).toBe('stockout');
  });

  it('従業員のトラブル（注意・危険の知らせ）。お客さんのトラブル・よい知らせ・ただの知らせでは知らせない（2026-12-11）', () => {
    const { s, ctx } = newGame(4);
    let m = troubleMark(s);
    notify(s, ctx, 'chaos:x1', 'good', '🧸 クマが来店した！');
    notify(s, ctx, 'conduct:e1', 'info', '持ち場を離れました');
    notify(s, ctx, 'broken:eq1', 'good', '修理が完了しました');
    expect(troubleSince(s, m)).toBeNull();
    notify(s, ctx, 'complaint:seat-1', 'danger', '1番席でクレーム');
    notify(s, ctx, 'linger:c3', 'warn', '長居しています');
    expect(troubleSince(s, m)).toBeNull();
    // お客さんのトラブルのあとに出た従業員のトラブルは知らせる（その前のお客さんのトラブルは飛ばす）
    notify(s, ctx, 'absent:e2', 'warn', '今日は休みます');
    expect(troubleSince(s, m)).toBe('staff');
    m = troubleMark(s);
    notify(s, ctx, 'stock:noodle', 'danger', '麺が足りません');
    expect(troubleSince(s, m)).toBe('stockout');
  });

  it('日が変わったら、その日の数字で見る（前の日の故障では戻さない）', () => {
    const { s, ctx } = newGame(5);
    s.tutorial = null;
    s.today.breakdowns = 2;
    s.phase = 'closed';
    const m = troubleMark(s);
    expect(nextDay(s, ctx).ok).toBe(true);
    expect(s.today.breakdowns).toBe(0);
    expect(troubleSince(s, { ...m, noticeId: s.notices.at(-1)?.id ?? null })).toBeNull();
  });
});
