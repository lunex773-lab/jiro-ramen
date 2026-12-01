// じろ8: 店の周りの集客施設（駐車場・屋根・看板など。docs/JIRO8_PLAN.md）
import { describe, expect, it } from 'vitest';
import {
  AMENITIES,
  amenityDemandMult,
  amenityEffect,
  amenitySurroundings,
  amenityUpkeep,
  applyAction,
  arrivalRate,
  lastCompanyDay,
  nextDay,
  surroundingsOf,
  upkeepTotal,
  verifyCommit,
  type StoreEntry,
} from '../src';
import { addSoloBot, clone, newGame, run, runDay } from './helpers';

const entryOf = (propertyId: string, amenities: StoreEntry['amenities'] = [], location?: string): StoreEntry =>
  ({ id: 'st', name: 'テスト店', propertyId, ...(location ? { location } : {}), openedDay: 1, managerId: null, policy: {} as StoreEntry['policy'], snapshot: null, amenities }) as StoreEntry;

describe('集客施設の効き目', () => {
  it('駐車場は郊外 +10%・住宅街 +8%・駅前 +2%。300万円・1日6,000円', () => {
    expect(AMENITIES.parking.price).toBe(3_000_000);
    expect(AMENITIES.parking.upkeep).toBe(6_000);
    expect(amenityEffect(entryOf('roadside'), 'parking')).toBeCloseTo(0.1);
    expect(amenityEffect(entryOf('residential'), 'parking')).toBeCloseTo(0.08);
    expect(amenityEffect(entryOf('station'), 'parking')).toBeCloseTo(0.02);
    expect(amenitySurroundings(entryOf('roadside'))).toBe('suburb');
    expect(amenitySurroundings(entryOf('home'))).toBe('town');
    void surroundingsOf;
  });

  it('建てた次の営業日から効き、維持費も次の日から。合計の倍率は施設の足し算', () => {
    const e = entryOf('roadside', [
      { id: 'parking', builtDay: 3 },
      { id: 'awning', builtDay: 3 },
      { id: 'banner', builtDay: 4 },
    ]);
    expect(amenityDemandMult(e, 3)).toBe(1);
    expect(amenityDemandMult(e, 4)).toBeCloseTo(1.12);
    expect(amenityDemandMult(e, 5)).toBeCloseTo(1.135);
    expect(amenityUpkeep(e, 4)).toBe(6_000 + 500);
    expect(amenityUpkeep(e, 5)).toBe(6_000 + 500 + 100);
  });
});

describe('集客施設を建てる', () => {
  it('開店前・閉店後に建てられ、お金を払う。同じ店に同じ施設は1つ。営業中は建てられない。取り壊すと効かない', () => {
    const { s, ctx } = newGame(801);
    s.tutorial = null;
    s.money = 10_000_000;
    const store = s.company.activeStoreId;
    const before = s.money;
    const r = applyAction(s, 'p1', { type: 'buildAmenity', storeId: store, amenityId: 'parking' }, ctx);
    expect(r.ok, r.reason).toBe(true);
    expect(s.money).toBe(before - 3_000_000);
    expect(s.transactions.at(-1)?.type).toBe('amenity');
    expect(applyAction(s, 'p1', { type: 'buildAmenity', storeId: store, amenityId: 'parking' }, ctx).ok).toBe(false);
    expect(applyAction(s, 'p1', { type: 'buildAmenity', storeId: store, amenityId: 'nope' }, ctx).ok).toBe(false);
    // 今日はまだ効かない → 次の日から来客と維持費
    s.phase = 'open';
    s.openT = 100;
    const today = arrivalRate(s);
    const upToday = upkeepTotal(s);
    expect(applyAction(s, 'p1', { type: 'buildAmenity', storeId: store, amenityId: 'bench' }, ctx).ok).toBe(false);
    s.day += 1;
    const tomorrow = arrivalRate(s);
    const eff = amenityEffect(s.company.stores[0], 'parking');
    const keep = s.company.stores[0]!.amenities;
    s.company.stores[0]!.amenities = [];
    const without = arrivalRate(s);
    s.company.stores[0]!.amenities = keep;
    expect(tomorrow / without).toBeCloseTo(1 + eff, 6);
    void today;
    expect(upkeepTotal(s) - upToday).toBe(6_000);
    s.phase = 'closed';
    expect(applyAction(s, 'p1', { type: 'removeAmenity', storeId: store, amenityId: 'parking' }, ctx).ok).toBe(true);
    s.phase = 'open';
    expect(arrivalRate(s)).toBeCloseTo(without, 6);
  });

  it('共通市場の確かめ: 施設を建てた日・効いている日も受け取る', { timeout: 120_000 }, () => {
    const { s, ctx } = newGame(802);
    s.tutorial = null;
    s.money = 10_000_000;
    addSoloBot(s, 0.7);
    // 1日目: 閉店後に建てる
    const prev1 = clone(s);
    const d1 = lastCompanyDay(prev1) + 1;
    expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
    runDay(s, ctx);
    expect(applyAction(s, 'p1', { type: 'buildAmenity', storeId: s.company.activeStoreId, amenityId: 'parking' }, ctx).ok).toBe(true);
    expect(applyAction(s, 'p1', { type: 'buildAmenity', storeId: s.company.activeStoreId, amenityId: 'signboard' }, ctx).ok).toBe(true);
    expect(nextDay(s, ctx).ok).toBe(true);
    const v1 = verifyCommit(prev1, s, { gameDate: d1, demand: {} });
    expect(v1.reject).toEqual([]);
    // 2日目: 効いている日
    const prev2 = clone(s);
    const d2 = lastCompanyDay(prev2) + 1;
    run(s, ctx, 2);
    expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
    runDay(s, ctx);
    expect(nextDay(s, ctx).ok).toBe(true);
    const v2 = verifyCommit(prev2, s, { gameDate: d2, demand: {} });
    expect(v2.reject).toEqual([]);
    expect(v2.flags).toEqual([]);
  });
});
