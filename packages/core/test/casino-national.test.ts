// 統合カジノ G10（2026-12-15）: 全国のカジノ収支ランキングへ書く行・書く時刻（日本時間 0:05 ＋市場ごとのずらし）・期間のキー
import { describe, expect, it } from 'vitest';
import { CSNAT, CS_NAT_LIFE, csNatPushAt, csNatRows, csNatScope, csNewRow, csRecord, csWeek, jstDateKey, previousScopeKey } from '../src';

const JST = (s: string) => Date.parse(`${s}+09:00`);

describe('全国の集計へ書く行', () => {
  it('遊んだ週と生涯だけを書く（遊んでいなければ何も書かない）', () => {
    const now = JST('2026-12-16T21:00:00');
    const row = csNewRow('p1', '大富豪亭', now);
    expect(csNatRows(row)).toEqual([]);
    csRecord(row, { pid: 'p1', name: '大富豪亭', game: 'roulette', table: 'grl1', net: 3_000_000, n: 1, at: now });
    csRecord(row, { pid: 'p1', name: '大富豪亭', game: 'blackjack', table: 'gbj1', net: -1_000_000, n: 2, at: now + 1000 });
    expect(csNatRows(row)).toEqual([
      { scope: csWeek(now), net: 2_000_000, games: 3 },
      { scope: CS_NAT_LIFE, net: 2_000_000, games: 3 },
    ]);
  });
  it('週が替わったあとに遊ぶと、終わった週の最後の値も書く（日曜の夜に遊んだ分が先週に載る）', () => {
    const sun = JST('2026-12-20T23:50:00');
    const mon = JST('2026-12-21T00:01:00');
    const row = csNewRow('p1', '大富豪亭', sun);
    csRecord(row, { pid: 'p1', name: '大富豪亭', game: 'sicbo', table: 'gsb1', net: 5_000_000, n: 1, at: sun });
    csRecord(row, { pid: 'p1', name: '大富豪亭', game: 'sicbo', table: 'gsb1', net: -2_000_000, n: 1, at: mon });
    expect(csWeek(mon)).not.toBe(csWeek(sun));
    expect(csNatRows(row)).toEqual([
      { scope: csWeek(mon), net: -2_000_000, games: 1 },
      { scope: csWeek(sun), net: 5_000_000, games: 1 },
      { scope: CS_NAT_LIFE, net: 3_000_000, games: 2 },
    ]);
  });
  it('VIP の入場料だけの人（ゲームをしていない）は書かない', () => {
    const now = JST('2026-12-16T21:00:00');
    const row = csNewRow('p1', '大富豪亭', now);
    row.fee = 100_000_000;
    row.feeN = 1;
    expect(csNatRows(row)).toEqual([]);
  });
});

describe('書く時刻（1 日 1 回）', () => {
  it('次の日本時間 0:05 から 20 分の間。市場ごとに決まった時刻にずれる', () => {
    const now = JST('2026-12-16T21:00:00');
    const seen = new Set<number>();
    for (let i = 0; i < 50; i++) {
      const at = csNatPushAt(now, `market-${i}`);
      expect(jstDateKey(at)).toBe('2026-12-17');
      expect(at).toBeGreaterThanOrEqual(JST('2026-12-17T00:05:00'));
      expect(at).toBeLessThan(JST('2026-12-17T00:25:00'));
      expect(csNatPushAt(now + 60_000, `market-${i}`)).toBe(at);
      seen.add(at);
    }
    expect(seen.size).toBeGreaterThan(20);
  });
  it('0 時すぎに遊んだ分は、次の日の 0 時すぎに書く（同じ日のうちに書き直さない）', () => {
    const at = csNatPushAt(JST('2026-12-17T00:03:00'), 'm');
    expect(jstDateKey(at)).toBe('2026-12-18');
    expect(CSNAT.retryMs).toBeGreaterThan(0);
  });
});

describe('期間のキー', () => {
  it('今週・先週は週のキー、生涯は T', () => {
    const now = JST('2026-12-16T21:00:00');
    expect(csNatScope('week', now)).toBe(csWeek(now));
    expect(csNatScope('last', now)).toBe(previousScopeKey(csWeek(now)));
    expect(csNatScope('life', now)).toBe('T');
  });
});
