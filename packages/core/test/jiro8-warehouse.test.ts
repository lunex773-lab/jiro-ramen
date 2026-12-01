// じろ8: 設備倉庫の店舗間共有（docs/JIRO8_PLAN.md。倉庫は何台でも・店に置ける同じ設備の数を制限・出し入れはすぐ送料なし）
import { describe, expect, it } from 'vitest';
import { applyAction, BALANCE, countPlaced, EQUIPMENT, lastCompanyDay, nextDay, placeLimit, verifyCommit, warehouseItems } from '../src';
import { addBot, addSoloBot, clone, newGame, runDay } from './helpers';

describe('会社の倉庫', () => {
  it('買った設備は倉庫に入り、店に置ける数を超えても買える（置けるのは上限まで）', () => {
    const { s, ctx } = newGame(951);
    s.tutorial = null;
    s.money = 5_000_000;
    const limit = placeLimit('sink');
    expect(limit).toBe(EQUIPMENT.sink!.maxCount);
    for (let i = 0; i < limit + 2; i++) expect(applyAction(s, 'p1', { type: 'buyEquipment', equipType: 'sink', autoPlace: true }, ctx).ok).toBe(true);
    expect(countPlaced(s, 'sink')).toBeLessThanOrEqual(limit);
    const stored = warehouseItems(s).filter((x) => x.e.type === 'sink');
    expect(stored.length).toBeGreaterThanOrEqual(2);
    // 倉庫から置こうとしても上限を超えて置けない
    const r = applyAction(s, 'p1', { type: 'place', equipmentId: stored[0]!.e.id, gx: 1, gz: 1, rot: 0 }, ctx);
    if (countPlaced(s, 'sink') >= limit) {
      expect(r.ok).toBe(false);
      expect(r.reason ?? '').toContain('台までです');
    }
  });

  it('ほかの店の倉庫の設備を、今いる店へすぐ出せる（置く・売る）。共通市場の確かめも受け取る', { timeout: 120_000 }, () => {
    const { s, ctx } = newGame(952);
    s.tutorial = null;
    s.money = 5_000_000;
    s.career.unlocked.push('hiring');
    s.career.stage = BALANCE.company.unlockStage;
    s.reputation = 4.3;
    addSoloBot(s, 0.7);
    const mgr = addBot(s, 'cook', 0.7, 9000);
    applyAction(s, 'p1', { type: 'openShop' }, ctx);
    runDay(s, ctx);
    expect(applyAction(s, 'p1', { type: 'openStore', propertyId: 'residential', managerId: mgr.id }, ctx).ok).toBe(true);
    const branch = s.company.stores[1]!;
    // 支店の倉庫に設備を2台（支店の店の中身の未配置）
    const fridge = branch.snapshot!.equipment.find((e) => e.type === 'fridge')!;
    fridge.placed = false;
    const sink = branch.snapshot!.equipment.find((e) => e.type === 'sink')!;
    sink.placed = false;
    expect(warehouseItems(s).map((x) => x.e.id)).toEqual(expect.arrayContaining([fridge.id, sink.id]));
    expect(nextDay(s, ctx).ok).toBe(true);
    const prev = clone(s);
    const gameDate = lastCompanyDay(prev) + 1;
    // 開店前: 支店の倉庫の冷蔵庫を本店に置く・流しを売る
    const before = s.money;
    const t = applyAction(s, 'p1', { type: 'takeFromWarehouse', equipmentId: fridge.id }, ctx);
    expect(s.equipment.some((e) => e.id === fridge.id)).toBe(true);
    expect(s.company.stores[1]!.snapshot!.equipment.some((e) => e.id === fridge.id)).toBe(false);
    if (t.ok) expect(s.equipment.find((e) => e.id === fridge.id)!.placed).toBe(true);
    expect(applyAction(s, 'p1', { type: 'sellEquipment', equipmentId: sink.id }, ctx).ok).toBe(true);
    expect(s.money).toBeGreaterThan(before);
    expect(warehouseItems(s).some((x) => x.e.id === sink.id)).toBe(false);
    // 営業中は出し入れできない
    applyAction(s, 'p1', { type: 'openShop' }, ctx);
    expect(applyAction(s, 'p1', { type: 'takeFromWarehouse', equipmentId: fridge.id }, ctx).ok).toBe(false);
    runDay(s, ctx);
    expect(nextDay(s, ctx).ok).toBe(true);
    const v = verifyCommit(prev, s, { gameDate, demand: {} });
    expect(v.reject).toEqual([]);
  });
});
