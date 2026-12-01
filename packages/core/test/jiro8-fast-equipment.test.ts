// じろ8: 豚・野菜の2倍速の設備（高速煮込み鍋・高速野菜ゆで釜。docs/JIRO8_PLAN.md）
import { describe, expect, it } from 'vitest';
import { applyAction, buyEquipment, EQUIPMENT, listVerbs, PREP_RECIPES, type GameState, type SimCtx } from '../src';
import { addLot } from '../src/sim/inventory';
import { eqByType, newGame, run, standAt } from './helpers';

const act = (s: GameState, ctx: SimCtx, targetId: string, verb: string) => applyAction(s, 'p1', { type: 'interact', targetId, verb }, ctx);

describe('2倍速の設備', () => {
  it('高速煮込み鍋・高速野菜ゆで釜は、同じ役割で速さ2倍・値段は約2.5倍', () => {
    const pot = EQUIPMENT.braise_pot_fast!;
    const veg = EQUIPMENT.veg_boiler_fast!;
    expect(pot.role).toBe(EQUIPMENT.braise_pot!.role);
    expect(veg.role).toBe(EQUIPMENT.veg_boiler!.role);
    expect(pot.speed).toBe(2);
    expect(veg.speed).toBe(2);
    expect(pot.price).toBe(220_000);
    expect(veg.price).toBe(250_000);
    expect(pot.upkeep).toBeGreaterThan(EQUIPMENT.braise_pot!.upkeep);
    expect(veg.upkeep).toBeGreaterThan(EQUIPMENT.veg_boiler!.upkeep);
  });

  it('豚を煮込む・ヤサイをゆでる時間が半分になる（表示の秒も半分）', () => {
    for (const [type, fast, recipe, inputs] of [
      ['braise_pot', 'braise_pot_fast', 'braise_pork', [['pork_raw', 10], ['soy', 5000]]],
      ['veg_boiler', 'veg_boiler_fast', 'boil_veg', [['moyashi', 20_000], ['cabbage', 5000]]],
    ] as const) {
      const { s, ctx } = newGame(81);
      for (const [id, q] of inputs) addLot(s, id, q, 1);
      const e = eqByType(s, type);
      e.type = fast;
      standAt(s, 'p1', e.id);
      const time = PREP_RECIPES[recipe]!.time;
      const v = listVerbs(s, 'p1', e.id).find((x) => x.verb === `prep:${recipe}`);
      expect(v?.label).toContain(`${Math.round(time / 2)}秒`);
      expect(act(s, ctx, e.id, `prep:${recipe}`).ok).toBe(true);
      run(s, ctx, 1.5);
      expect(e.process?.recipeId).toBe(recipe);
      run(s, ctx, time / 2 + 1);
      expect(e.process).toBeNull();
    }
  });

  it('買える（配置するまで倉庫に入る）', () => {
    const { s, ctx } = newGame(82);
    s.money = 1_000_000;
    const r = buyEquipment(s, ctx, 'braise_pot_fast');
    expect(r.ok, r.reason).toBe(true);
    expect(s.equipment.find((e) => e.id === r.id)?.placed).toBe(false);
  });
});
