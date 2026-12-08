// 1店で雇える従業員の上限を店の広さで（オーナーの判断 2026-12-08: 8席12人・12席16人・16席20人・22席24人。以前はどの店も12人）
import { describe, expect, it } from 'vitest';
import { applyAction, BALANCE, hire, hireTemp, refreshCandidates, STAGES, staffCap, staffCapForStage } from '../src';
import { addBot, newGame } from './helpers';

describe('1店の従業員の上限', () => {
  it('店の広さ（席の数）で決まる', () => {
    expect(STAGES.map((st) => st.seats.length)).toEqual([8, 12, 16, 22]);
    expect(STAGES.map((_, i) => staffCapForStage(i))).toEqual([12, 16, 20, 24]);
  });

  it('上限まで雇え、超えると断られる（広げると増える）。短期バイトも同じ', () => {
    const { s, ctx } = newGame(7);
    s.tutorial = null;
    s.money = 50_000_000;
    s.phase = 'closed';
    s.career.unlocked.push('hiring');
    s.career.stage = 1;
    expect(staffCap(s)).toBe(16);
    while (s.employees.length < 16) addBot(s, 'cook');
    refreshCandidates(s);
    const r = hire(s, ctx, s.candidates[0]!.id);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('16人まで');
    s.career.stage = 2;
    expect(hire(s, ctx, s.candidates[0]!.id).ok).toBe(true);
    expect(s.employees.length).toBe(17);
    // 短期バイト（仕込みの間）: 上限に達していれば呼べない
    s.phase = 'prep';
    while (s.employees.length < 20) addBot(s, 'cook');
    expect(hireTemp(s, ctx, 'cook').reason).toContain('20人まで');
  });

  it('異動先の店がいっぱいなら異動できない', () => {
    const { s, ctx } = newGame(9);
    s.tutorial = null;
    s.money = 50_000_000;
    s.career.unlocked.push('hiring');
    s.career.stage = BALANCE.company.unlockStage;
    s.reputation = 4.6;
    const mgr = addBot(s, 'cook', 0.8, 9000);
    mgr.profile.employment = 'full';
    s.phase = 'closed';
    const opened = applyAction(s, 'p1', { type: 'openStore', propertyId: 'station', managerId: mgr.id }, ctx);
    expect(opened.ok, JSON.stringify(opened)).toBe(true);
    const branch = s.company.stores.at(-1)!;
    const cap = staffCapForStage(branch.snapshot!.stage);
    while (branch.snapshot!.employees.length < cap) branch.snapshot!.employees.push({ ...mgr, id: `x${branch.snapshot!.employees.length}` });
    const bot = addBot(s, 'server');
    const r = applyAction(s, 'p1', { type: 'transferEmployee', employeeId: bot.id, toStoreId: branch.id }, ctx);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain(`${cap}人`);
    branch.snapshot!.employees.pop();
    expect(applyAction(s, 'p1', { type: 'transferEmployee', employeeId: bot.id, toStoreId: branch.id }, ctx).ok).toBe(true);
  });
});
