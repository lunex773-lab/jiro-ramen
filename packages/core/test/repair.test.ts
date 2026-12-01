// 設備の修理（オーナーの報告 2026-12-01「修理が反映されず、お金だけ取られる」「複数同時に修理するとバグる」）
import { describe, expect, it } from 'vitest';
import { applyAction, EQUIPMENT, nextDay, step, useEquipment } from '../src';
import { newGame, run } from './helpers';

const repair = (s: Parameters<typeof applyAction>[0], ctx: Parameters<typeof applyAction>[3], id: string) => applyAction(s, 'p1', { type: 'repair', equipmentId: id }, ctx);

describe('設備の修理', () => {
  it('修理すると状態が100%に戻る（前は85%までで、85〜94%の設備は払っても何も変わらなかった）', () => {
    const { s, ctx } = newGame(1201);
    s.tutorial = null;
    s.money = 1_000_000;
    const e = s.equipment.find((x) => x.type === 'noodle_boiler')!;
    e.condition = 90;
    const before = s.money;
    expect(repair(s, ctx, e.id).ok).toBe(true);
    expect(s.money).toBeLessThan(before);
    run(s, ctx, EQUIPMENT.noodle_boiler!.repairTime + 2);
    expect(e.status).toBe('normal');
    expect(e.condition).toBe(100);
    // 直ったあとは修理できない（お金を取らない）
    const after = s.money;
    expect(repair(s, ctx, e.id).ok).toBe(false);
    expect(s.money).toBe(after);
  });

  it('閉店後に頼んだ修理は、その場で直る（前は次の朝まで「修理中」のままだった）', () => {
    const { s, ctx } = newGame(1202);
    s.tutorial = null;
    s.money = 1_000_000;
    s.phase = 'closed';
    const e = s.equipment.find((x) => x.type === 'soup_pot')!;
    e.condition = 0;
    e.status = 'broken';
    expect(repair(s, ctx, e.id).ok).toBe(true);
    expect(e.status).toBe('normal');
    expect(e.condition).toBe(100);
  });

  it('複数の設備を同時に修理しても、すべて直り、それぞれ1回分だけ払う', () => {
    const { s, ctx } = newGame(1203);
    s.tutorial = null;
    s.money = 1_000_000;
    const broken = s.equipment.filter((x) => EQUIPMENT[x.type]!.repairCost > 0 && x.placed).slice(0, 5);
    expect(broken.length).toBeGreaterThanOrEqual(4);
    for (const e of broken) {
      e.condition = 10;
      e.status = 'broken';
    }
    const before = s.money;
    for (const e of broken) expect(repair(s, ctx, e.id).ok).toBe(true);
    // 同じ設備をもう一度押しても二重に払わない
    for (const e of broken) expect(repair(s, ctx, e.id).ok).toBe(false);
    const paid = broken.reduce((a, e) => a + EQUIPMENT[e.type]!.repairCost, 0);
    expect(before - s.money).toBe(paid);
    expect(s.today.repairs).toBe(paid);
    const longest = Math.max(...broken.map((e) => EQUIPMENT[e.type]!.repairTime));
    for (let t = 0; t < longest + 2; t += 0.1) step(s, 0.1, ctx);
    for (const e of broken) {
      expect(e.status, e.type).toBe('normal');
      expect(e.condition, e.type).toBe(100);
    }
  });

  it('営業中に頼んで、修理が終わる前に閉店しても直る。次の日へ進んでも直ったまま', () => {
    const { s, ctx } = newGame(1204);
    s.tutorial = null;
    s.money = 1_000_000;
    const e = s.equipment.find((x) => x.type === 'assembly')!;
    e.condition = 0;
    e.status = 'broken';
    expect(repair(s, ctx, e.id).ok).toBe(true);
    expect(e.status).toBe('repairing');
    s.phase = 'closed';
    expect(nextDay(s, ctx).ok).toBe(true);
    expect(e.status).toBe('normal');
    expect(e.condition).toBe(100);
  });

  it('故障した設備は、修理するまで故障のまま（使っても勝手に直らない）', () => {
    const { s, ctx } = newGame(1205);
    const f = s.equipment.find((x) => x.type === 'fridge')!;
    f.condition = 50;
    f.status = 'broken';
    useEquipment(s, ctx, f, 3);
    expect(f.status).toBe('broken');
  });
});
