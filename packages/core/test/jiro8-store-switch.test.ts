// 前の日の閉店後に店を移った日（オーナーの報告 2026-12-01「バグが起こりがち」の調査で見つかった）:
// サーバーが来客の見込みの上限を、移る前の店の中身で出していたため、人通りの多い店へ移った日が「来客が上限を超える」で順位から外れていた
import { expect, it } from 'vitest';
import { applyAction, arrivalBound, BALANCE, lastCompanyDay, nextDay, step, verifyCommit } from '../src';
import { addBot, addSoloBot, autoRepair, clone, newGame } from './helpers';

it('人通りの多い店へ移った日も、来客の見込みの上限で順位から外さない', { timeout: 180_000 }, () => {
  const { s, ctx } = newGame(1301);
  s.tutorial = null;
  s.money = 20_000_000;
  s.career.unlocked.push('hiring');
  s.career.stage = BALANCE.company.unlockStage;
  s.reputation = 4.6;
  addSoloBot(s, 0.85);
  const mgr = addBot(s, 'cook', 0.8, 9000);
  applyAction(s, 'p1', { type: 'openShop' }, ctx);
  for (let i = 0; i < 30000 && s.phase !== 'closed'; i++) step(s, 0.1, ctx);
  // 駅前（人通りが多い）に出店して、何日か店長に任せる
  expect(applyAction(s, 'p1', { type: 'openStore', propertyId: 'station', managerId: mgr.id }, ctx).ok).toBe(true);
  const branch = s.company.stores.at(-1)!;
  branch.snapshot!.reputation = 4.8;
  for (let d = 0; d < 3; d++) {
    expect(nextDay(s, ctx).ok).toBe(true);
    applyAction(s, 'p1', { type: 'openShop' }, ctx);
    for (let i = 0; i < 30000 && (s.phase as string) !== 'closed'; i++) step(s, 0.1, ctx);
  }
  // 営業の終わりで送った状態（閉店後・確定）→ 閉店後に駅前の店へ移る → 次の日を駅前で営業
  expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
  // 本店は評判が低く来客が少ない（移った先の駅前の店とは見込みが大きく違う）
  s.reputation = 1;
  s.regulars = [];
  const prev = clone(s);
  const gameDate = lastCompanyDay(prev) + 1;
  // ボットも駅前へ（店長と一緒に働く）
  const bot = s.employees.find((e) => e.profile.name === 'bot-cook')!;
  expect(applyAction(s, 'p1', { type: 'transferEmployee', employeeId: bot.id, toStoreId: branch.id }, ctx).ok).toBe(true);
  expect(applyAction(s, 'p1', { type: 'enterStore', storeId: branch.id }, ctx).ok).toBe(true);
  expect(nextDay(s, ctx).ok).toBe(true);
  s.marketDemand = {};
  applyAction(s, 'p1', { type: 'openShop' }, ctx);
  for (let i = 0; i < 40000 && (s.phase as string) !== 'closed'; i++) {
    step(s, 0.1, ctx);
    autoRepair(s, ctx);
  }
  expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
  // 移る前の店の中身で出した見込みは、実際の来客よりずっと少ない（これで外していた）
  const r = s.history.find((x) => x.day === gameDate)!;
  expect(r.customers + r.balked).toBeGreaterThan(arrivalBound(prev, s, 1, r.ads ?? 0, gameDate));
  const v = verifyCommit(prev, s, { gameDate, demand: {} });
  expect(v.reject).toEqual([]);
  expect(v.flags.filter((x) => x.includes('来客'))).toEqual([]);
});
