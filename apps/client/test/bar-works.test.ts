// 作品の画面と展示の台の、画面に依らない計算（docs/BAR_PLAN.md 2 回目 2026-12-24）

import { describe, expect, it } from 'vitest';
import { BAR_LIQUIDS, BAR_WORK, barClassic, barLiquid, makeWork, perfectRecord, UG_MAP, ugNearBar, ugWalkable, type BarShowItem, type BarWork } from '@jiro/core';
import { partsLine, showBox, showSpots } from '../src/underground/bar-show';
import { SHELF_CATS, shelfOf } from '../src/underground/craft-logic';
import { shelfName } from '../src/underground/craft-ui';
import { pickRecommended, sortWorks } from '../src/underground/works-ui';

const work = (id: string, o: Partial<BarWork> = {}): BarWork => ({ ...makeWork(id, `店${id}`, perfectRecord(barClassic('negroni')!, 7), 1_000).work, ...o });
const item = (w: BarWork): BarShowItem => ({ tag: 'pick', w });

describe('作品の並び', () => {
  const a = work('a', { s: 70, at: 3 });
  const b = work('b', { s: 95, at: 1, st: [3, 1] });
  const c = work('c', { s: 70, at: 2, st: [10, 2] });
  it('新しい順・得点順（同じ点は新しいほうが先）・評価順。元の並びは変えない', () => {
    const l = [a, b, c];
    expect(sortWorks(l, 'new').map((w) => w.id)).toEqual(['a', 'c', 'b']);
    expect(sortWorks(l, 'score').map((w) => w.id)).toEqual(['b', 'a', 'c']);
    expect(sortWorks(l, 'star').map((w) => w.id)).toEqual(['c', 'b', 'a']);
    expect(l).toEqual([a, b, c]);
  });
  it('おすすめ: 自分の作品は出さず、点・評価・頼まれた回数のよい順に 3 つ。同じなら展示の順', () => {
    const list = [work('x', { s: 80 }), work('me', { s: 99, me: true }), work('y', { s: 80 }), work('good', { s: 78, st: [10, 2] }), work('bad', { s: 84, st: [2, 2] })].map(item);
    expect(pickRecommended(list).map((x) => x.w.id)).toEqual(['good', 'x', 'y']);
    expect(pickRecommended([])).toEqual([]);
  });
});

describe('札の文', () => {
  it('棚の名前は種類の言葉を省く。省いても、同じ種類の中で同じ名前にならない', () => {
    for (const c of SHELF_CATS) {
      const names = shelfOf(c).map((id) => shelfName(barLiquid(id)!.name));
      expect(names.length).toBeGreaterThan(0);
      expect(names.every((n) => n.length > 0)).toBe(true);
      expect(new Set(names).size, c).toBe(names.length);
    }
  });
  it('材料は 3 つまで。それより多ければ「ほか」', () => {
    const ids = BAR_LIQUIDS.slice(0, 4);
    expect(partsLine(ids.slice(0, 2).map((l) => [l.id, 0]))).toBe(`${ids[0]!.name}・${ids[1]!.name}`);
    expect(partsLine(ids.map((l) => [l.id, 0]))).toBe(`${ids.slice(0, 3).map((l) => l.name).join('・')} ほか`);
  });
});

describe('展示の台', () => {
  it('展示の数だけあり、カウンターの上に重ならずに並ぶ', () => {
    const spots = showSpots();
    const c = UG_MAP.bar.counter;
    expect(spots).toHaveLength(BAR_WORK.show);
    for (const s of spots) {
      expect(s.x > c.x0 && s.x < c.x1 && s.z > c.z0 && s.z < c.z1).toBe(true);
      expect(Math.min(s.x - c.x0, c.x1 - s.x)).toBeLessThan(UG_MAP.bar.counterT);
    }
    spots.forEach((s, i) => spots.slice(i + 1).forEach((t) => expect(Math.hypot(s.x - t.x, s.z - t.z)).toBeGreaterThan(0.45)));
  });
  it('どの台の前にも立てて、そこから注文もできる', () => {
    for (const s of showSpots()) {
      const c = UG_MAP.bar.counter;
      const at = { x: s.face < 0 ? c.x0 - 0.6 : c.x1 + 0.6, z: s.z };
      expect([-0.3, 0, 0.3].some((d) => ugWalkable({ x: at.x, z: at.z + d }, 0.3)), `${s.x},${s.z}`).toBe(true);
      expect(ugNearBar(at)).toBe(1);
    }
  });
  it('狙う箱は台を含み、となりの箱と重ならない', () => {
    const spots = showSpots();
    spots.forEach((s, i) => {
      const b = showBox(i);
      expect(b.min[0] < s.x && s.x < b.max[0] && b.min[2] < s.z && s.z < b.max[2]).toBe(true);
      const n = spots[i + 1];
      if (n && n.face === s.face) expect(showBox(i + 1).min[2]).toBeGreaterThanOrEqual(b.max[2]);
    });
  });
});
