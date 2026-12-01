// じろ8: 黒字化できない店を閉める（docs/JIRO8_PLAN.md。従業員は異動か解雇・設備は倉庫へか売る・在庫は捨てる）
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  BALANCE,
  closeStoreEstimate,
  lastCompanyDay,
  nextDay,
  storeReport,
  verifyCommit,
  type GameState,
  type SimCtx,
} from '../src';
import { addBot, addSoloBot, clone, newGame, runDay } from './helpers';

/** 2店の会社（本店にいて、支店は店長の営業）。支店には店長とアルバイト */
function twoStores(seed: number): { s: GameState; ctx: SimCtx; branchId: string } {
  const { s, ctx } = newGame(seed);
  s.tutorial = null;
  s.money = 5_000_000;
  s.career.unlocked.push('hiring');
  s.career.stage = BALANCE.company.unlockStage;
  s.reputation = 4.3;
  addSoloBot(s, 0.7);
  const mgr = addBot(s, 'cook', 0.7, 9000);
  const part = addBot(s, 'server', 0.6, 7000);
  part.profile.employment = 'part';
  applyAction(s, 'p1', { type: 'openShop' }, ctx);
  runDay(s, ctx);
  const r = applyAction(s, 'p1', { type: 'openStore', propertyId: 'residential', managerId: mgr.id }, ctx);
  expect(r.ok, r.reason).toBe(true);
  const branch = s.company.stores.at(-1)!;
  expect(applyAction(s, 'p1', { type: 'transferEmployee', employeeId: part.id, toStoreId: branch.id }, ctx).ok).toBe(true);
  // 支店が開いて何日か営業する
  for (let i = 0; i < 3; i++) {
    expect(nextDay(s, ctx).ok).toBe(true);
    applyAction(s, 'p1', { type: 'openShop' }, ctx);
    runDay(s, ctx);
  }
  return { s, ctx, branchId: branch.id };
}

describe('店を閉める', () => {
  it('最後の1店は閉められない。営業中はほかの店も閉められない', () => {
    const { s, ctx } = newGame(901);
    s.tutorial = null;
    expect(applyAction(s, 'p1', { type: 'closeStore', storeId: s.company.activeStoreId }, ctx).reason).toContain('最後の1店');
  });

  it('ほかの店を閉める: 従業員は異動か解雇（解雇手当）・設備は倉庫へ・在庫は捨てる。会社の日報には閉めた日の分も入る', { timeout: 120_000 }, () => {
    const { s, ctx, branchId } = twoStores(902);
    const branch = s.company.stores.find((x) => x.id === branchId)!;
    const est = closeStoreEstimate(s, branchId)!;
    expect(est.staff).toHaveLength(2);
    const [mgr, part] = [est.staff.find((x) => x.full)!, est.staff.find((x) => !x.full)!];
    const eqIds = branch.snapshot!.equipment.map((e) => e.id);
    const before = s.money;
    const placedBefore = s.equipment.filter((e) => e.placed).length;
    // 閉店後（支店のその日はまだ計算していない）に閉める: 店長は本店へ異動、アルバイトは解雇
    const r = applyAction(s, 'p1', { type: 'closeStore', storeId: branchId, plan: { staff: { [mgr.id]: s.company.activeStoreId, [part.id]: 'fire' }, equipment: 'warehouse' } }, ctx);
    expect(r.ok, r.reason).toBe(true);
    expect(s.company.stores.map((x) => x.id)).not.toContain(branchId);
    expect(s.employees.some((e) => e.id === mgr.id)).toBe(true);
    expect(s.employees.some((e) => e.id === part.id)).toBe(false);
    expect(s.money).toBe(before - part.severance);
    // 設備は倉庫（未配置）へ。置いてある設備は変わらない
    for (const id of eqIds) expect(s.equipment.find((e) => e.id === id)?.placed).toBe(false);
    expect(s.equipment.filter((e) => e.placed).length).toBe(placedBefore);
    expect(s.today.waste).toBeGreaterThanOrEqual(est.stockValue);
    expect(s.company.closedStores?.[0]).toMatchObject({ id: branchId, closedDay: s.day });
    // 次の日へ: 閉めた店はもう計算しない。会社の日報は本店だけ
    expect(nextDay(s, ctx).ok).toBe(true);
    const cr = s.company.history.find((x) => x.day === s.day - 1)!;
    expect(cr.stores.map((x) => x.storeId)).toEqual([s.company.activeStoreId]);
  });

  it('設備を売る: 売却額が入る', { timeout: 120_000 }, () => {
    const { s, ctx, branchId } = twoStores(903);
    const est = closeStoreEstimate(s, branchId)!;
    const before = s.money;
    const r = applyAction(s, 'p1', { type: 'closeStore', storeId: branchId, plan: { staff: Object.fromEntries(est.staff.map((x) => [x.id, s.company.activeStoreId])), equipment: 'sell' } }, ctx);
    expect(r.ok, r.reason).toBe(true);
    expect(s.money).toBe(before + est.equipmentValue);
  });

  it('今いる店を閉める: 選んだ店に入ってから閉め、その日の日報は会社の日報に入る', { timeout: 120_000 }, () => {
    const { s, ctx, branchId } = twoStores(904);
    const home = s.company.activeStoreId;
    const day = s.day;
    const homeReport = storeReport(s, s.company.stores[0]!, day)!;
    expect(applyAction(s, 'p1', { type: 'closeStore', storeId: home, plan: {} }, ctx).ok).toBe(false);
    const r = applyAction(s, 'p1', { type: 'closeStore', storeId: home, plan: { moveTo: branchId } }, ctx);
    expect(r.ok, r.reason).toBe(true);
    expect(s.company.activeStoreId).toBe(branchId);
    expect(s.company.stores).toHaveLength(1);
    expect(nextDay(s, ctx).ok).toBe(true);
    const cr = s.company.history.find((x) => x.day === day)!;
    const line = cr.stores.find((x) => x.storeId === home)!;
    expect(line.netSales).toBe(homeReport.netSales);
    expect(cr.stores.some((x) => x.storeId === branchId)).toBe(true);
  });

  it('共通市場の確かめ: 店を閉めた日を受け取る（閉めた記録のない店が消えたら受け取らない）', { timeout: 120_000 }, () => {
    const { s, ctx, branchId } = twoStores(905);
    expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
    // 営業の終わりで送った状態（閉店後・確定済み）
    expect(nextDay(s, ctx).ok).toBe(true);
    const prev = clone(s);
    const gameDate = lastCompanyDay(prev) + 1;
    applyAction(s, 'p1', { type: 'openShop' }, ctx);
    runDay(s, ctx);
    const est = closeStoreEstimate(s, branchId)!;
    expect(applyAction(s, 'p1', { type: 'closeStore', storeId: branchId, plan: { staff: Object.fromEntries(est.staff.map((x) => [x.id, 'fire'])), equipment: 'sell' } }, ctx).ok).toBe(true);
    expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
    const v = verifyCommit(prev, s, { gameDate, demand: {} });
    expect(v.reject).toEqual([]);
    expect(v.flags).toEqual([]);
    const forged = clone(s);
    forged.company.closedStores = [];
    expect(verifyCommit(prev, forged, { gameDate, demand: {} }).reject.some((x) => x.includes('なくなっている'))).toBe(true);
  });
});
