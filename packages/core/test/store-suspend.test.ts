// 店ごとの休業（オーナーの判断 2026-12-08: 会社のタブで「自分・店長・休業」を選ぶ。休業は店長がいても営業しない・家賃などはかかる）
import { expect, it } from 'vitest';
import { applyAction, BALANCE, nextDay, runManagerDay, standaloneArrivals, step, storeReport } from '../src';
import { addBot, newGame } from './helpers';

function twoStores() {
  const { s, ctx } = newGame(21);
  s.tutorial = null;
  s.money = 20_000_000;
  s.career.unlocked.push('hiring');
  s.career.stage = BALANCE.company.unlockStage;
  s.reputation = 4.6;
  const mgr = addBot(s, 'cook', 0.8, 9000);
  applyAction(s, 'p1', { type: 'openShop' }, ctx);
  for (let i = 0; i < 30000 && s.phase !== 'closed'; i++) step(s, 0.1, ctx);
  expect(applyAction(s, 'p1', { type: 'openStore', propertyId: 'station', managerId: mgr.id }, ctx).ok).toBe(true);
  const branch = s.company.stores.at(-1)!;
  // 出店の準備（工事）を終わらせる
  branch.snapshot!.closedForConstruction = 0;
  return { s, ctx, branch, mgr };
}

it('休業にした店は店長がいても営業しない（来客0・売上0）。家賃などはかかる。やめると店長が営業する', { timeout: 120_000 }, () => {
  const { s, ctx, branch } = twoStores();
  expect(standaloneArrivals(s, branch)).toBeGreaterThan(0);
  expect(applyAction(s, 'p1', { type: 'setStoreSuspended', storeId: branch.id, suspended: true }, ctx).ok).toBe(true);
  expect(branch.suspended).toBe(true);
  expect(standaloneArrivals(s, branch)).toBe(0);
  const day = s.day + 1;
  const r = runManagerDay(s, branch, day, ctx);
  expect(r.managed).toBe('closed');
  expect(r.sales).toBe(0);
  expect(r.served).toBe(0);
  expect(r.rent).toBeGreaterThan(0);
  expect(storeReport(s, branch, day)).toBe(r);
  // 店長に任せる（休業をやめる）
  expect(applyAction(s, 'p1', { type: 'setStoreSuspended', storeId: branch.id, suspended: false }, ctx).ok).toBe(true);
  expect(branch.suspended).toBeUndefined();
  expect(standaloneArrivals(s, branch)).toBeGreaterThan(0);
});

it('自分が営業している店は休業にできない。休業の店に入ると休業が外れる', { timeout: 120_000 }, () => {
  const { s, ctx, branch } = twoStores();
  const home = s.company.stores[0]!;
  const r = applyAction(s, 'p1', { type: 'setStoreSuspended', storeId: home.id, suspended: true }, ctx);
  expect(r.ok).toBe(false);
  expect(r.reason).toContain('休業にできません');
  expect(applyAction(s, 'p1', { type: 'setStoreSuspended', storeId: branch.id, suspended: true }, ctx).ok).toBe(true);
  expect(applyAction(s, 'p1', { type: 'enterStore', storeId: branch.id }, ctx).ok).toBe(true);
  expect(s.company.activeStoreId).toBe(branch.id);
  expect(branch.suspended).toBeUndefined();
  expect(nextDay(s, ctx).ok).toBe(true);
});
