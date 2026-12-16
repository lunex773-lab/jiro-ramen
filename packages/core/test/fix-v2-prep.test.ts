// 統合修正 v2.0 FIX-002（仕込み台の並列稼働。docs/INTEGRATED_FIX_V2_PLAN.md）:
// 仕込み台が何台あっても1台しか使われなかったのを直し、台ごとに独立して同時に仕込めること・台ごとの状態
// （待機・仕込み中・完了・材料不足・使用不能）・作りすぎない・材料を取り合わない・できた分が在庫に入ることを確かめる
import { describe, expect, it } from 'vitest';
import {
  addLot,
  applyAction,
  PREP_DONE_SHOW_SEC,
  PREP_RECIPES,
  prepStationViews,
  prepTaskPlan,
  step,
  stockOf,
  type Equipment,
  type GameState,
  type SimCtx,
} from '../src';
import { addBot, newGame, run, standAt } from './helpers';

/** 仕込みの目安を決める（ほかの品は 0 にして仕込まない）。寸胴は満タンにする */
function onlyTargets(s: GameState, targets: Record<string, number>): void {
  s.prepTargets = {};
  for (const r of Object.values(PREP_RECIPES)) if (r.restockBelow) s.prepTargets[r.restockBelow.itemId] = 0;
  Object.assign(s.prepTargets, targets);
  for (const e of s.equipment) if (e.type.startsWith('soup')) e.soupL = 30;
}

function setStock(s: GameState, itemId: string, qty: number): void {
  s.inventory = s.inventory.filter((l) => l.itemId !== itemId);
  if (qty > 0) addLot(s, itemId, qty, 10);
}

/** 仕込み台を2台にした店（料理担当2人） */
function twoTables(seed: number, type = 'prep_table'): { s: GameState; ctx: SimCtx; tables: Equipment[] } {
  const { s, ctx } = newGame(seed);
  s.tutorial = null;
  s.money = 50_000_000;
  const have = s.equipment.filter((e) => e.placed && e.type === type).length;
  for (let i = have; i < 2; i++) expect(applyAction(s, 'p1', { type: 'buyEquipment', equipType: type, autoPlace: true }, ctx).ok).toBe(true);
  const tables = s.equipment.filter((e) => e.placed && e.type === type);
  expect(tables.length).toBe(2);
  addBot(s, 'cook', 0.8);
  addBot(s, 'cook', 0.8);
  return { s, ctx, tables };
}

/** 営業の秒を進めながら、仕込み中の台の数の最大と、そのときの台・人を記録する */
function watch(s: GameState, ctx: SimCtx, ids: string[], seconds: number) {
  let maxBusy = 0;
  const actors = new Set<string>();
  const recipes = new Set<string>();
  let together: { recipes: string[]; actors: string[] } | null = null;
  for (let t = 0; t < seconds; t += 0.1) {
    step(s, 0.1, ctx);
    const v = prepStationViews(s).filter((x) => ids.includes(x.id) && x.state === 'PREPARING');
    for (const x of v) {
      if (x.actorId) actors.add(x.actorId);
      if (x.recipeId) recipes.add(x.recipeId);
    }
    if (v.length > maxBusy) {
      maxBusy = v.length;
      together = { recipes: v.map((x) => x.recipeId!), actors: v.map((x) => x.actorId ?? '') };
    }
  }
  return { maxBusy, actors, recipes, together };
}

describe('FIX-002 仕込み台の並列稼働', () => {
  it('2台の仕込み台で、豚を切る・ニンニクを刻むを別々の人が同時に進める', () => {
    const { s, ctx, tables } = twoTables(8201);
    onlyTargets(s, { buta: 40, garlic: 400 });
    setStock(s, 'buta', 0);
    setStock(s, 'garlic', 0);
    setStock(s, 'pork_block', 10);
    setStock(s, 'garlic_raw', 5000);
    const plan = prepTaskPlan(s).filter((p) => p.step.verb === 'prep:slice_pork' || p.step.verb === 'prep:chop_garlic');
    // 台ごとに別の仕事（前はどちらも1台目の台だった）
    expect(new Set(plan.map((p) => p.step.targetId))).toEqual(new Set(tables.map((t) => t.id)));
    expect(plan.map((p) => p.step.verb).sort()).toEqual(['prep:chop_garlic', 'prep:slice_pork']);
    const w = watch(s, ctx, tables.map((t) => t.id), 25);
    expect(w.maxBusy).toBe(2);
    expect(new Set(w.together!.recipes)).toEqual(new Set(['slice_pork', 'chop_garlic']));
    expect(new Set(w.together!.actors).size).toBe(2);
    // できた分は在庫に入る
    expect(stockOf(s, 'buta')).toBeGreaterThanOrEqual(40);
    expect(stockOf(s, 'garlic')).toBeGreaterThanOrEqual(400);
  });

  it('同じレシピも、足りない量が多ければ2台で同時に仕込み、できた分だけ在庫が増える（材料は使った分だけ減る）', () => {
    const { s, ctx, tables } = twoTables(8202);
    onlyTargets(s, { buta: 100 });
    setStock(s, 'buta', 0);
    setStock(s, 'pork_block', 10);
    const plan = prepTaskPlan(s).filter((p) => tables.some((t) => t.id === p.step.targetId));
    expect(plan.length).toBe(2);
    expect(plan.every((p) => p.step.verb === 'prep:slice_pork')).toBe(true);
    // 仕事の鍵は台ごと（同じレシピでも別の人が取れる）
    expect(new Set(plan.map((p) => p.key)).size).toBe(2);
    const w = watch(s, ctx, tables.map((t) => t.id), 40);
    expect(w.maxBusy).toBe(2);
    expect(w.actors.size).toBe(2);
    // 1台目は 3 本（54 枚）、2台目は残りの 46 枚に合う 3 本（54 枚）
    expect(stockOf(s, 'buta')).toBe(108);
    expect(stockOf(s, 'pork_block')).toBe(4);
  });

  it('1回で足りる量なら、台と人が空いていても2台目では作らない（作りすぎない）', () => {
    const { s, ctx, tables } = twoTables(8203);
    onlyTargets(s, { buta: 30 });
    setStock(s, 'buta', 0);
    setStock(s, 'pork_block', 10);
    expect(prepTaskPlan(s).filter((p) => tables.some((t) => t.id === p.step.targetId)).length).toBe(1);
    const w = watch(s, ctx, tables.map((t) => t.id), 30);
    expect(w.maxBusy).toBe(1);
    expect(stockOf(s, 'buta')).toBe(36);
    expect(stockOf(s, 'pork_block')).toBe(8);
  });

  it('材料が1回分しかなければ、2台目の仕事は作らない（材料を取り合って失敗しない）', () => {
    const { s, ctx, tables } = twoTables(8204);
    onlyTargets(s, { buta: 100 });
    setStock(s, 'buta', 0);
    setStock(s, 'pork_block', 1);
    // 仕込み台の仕事は1つ（煮込み鍋で豚を煮込む仕事は別の設備）
    expect(prepTaskPlan(s).filter((p) => tables.some((t) => t.id === p.step.targetId)).length).toBe(1);
    const w = watch(s, ctx, tables.map((t) => t.id), 20);
    expect(w.maxBusy).toBe(1);
    expect(stockOf(s, 'pork_block')).toBe(0);
    expect(stockOf(s, 'buta')).toBe(18);
    expect(s.notices.some((n) => n.text.includes('足りません') && n.text.includes('豚'))).toBe(false);
  });

  it('台ごとの状態: 待機・仕込み中（担当と進み具合）・完了・材料不足・使用不能', () => {
    const { s, ctx, tables } = twoTables(8205);
    s.employees = [];
    onlyTargets(s, {});
    setStock(s, 'pork_block', 3);
    const [a, b] = tables as [Equipment, Equipment];
    const view = (id: string) => prepStationViews(s).find((x) => x.id === id)!;
    expect(view(a.id).state).toBe('IDLE');
    expect(view(a.id).name).toBe('仕込み台 1');
    expect(view(b.id).name).toBe('仕込み台 2');
    // 使用不能
    b.status = 'broken';
    expect(view(b.id).state).toBe('OUT_OF_SERVICE');
    expect(view(b.id).reason).toContain('故障');
    // 仕込み中（プレイヤーが豚を切る）: 担当・進み具合・残りの秒
    standAt(s, 'p1', a.id);
    expect(applyAction(s, 'p1', { type: 'interact', targetId: a.id, verb: 'prep:slice_pork' }, ctx).ok).toBe(true);
    run(s, ctx, 2);
    const v = view(a.id);
    expect(v.state).toBe('PREPARING');
    expect(v.recipeName).toBe('豚を切る');
    expect(v.actorName).toBe(s.players[0]!.name);
    expect(v.progress!).toBeGreaterThan(0);
    expect(v.progress!).toBeLessThan(1);
    expect(v.remainSec!).toBeGreaterThan(0);
    // 完了 → しばらくすると待機
    run(s, ctx, 6);
    expect(view(a.id).state).toBe('COMPLETED');
    run(s, ctx, PREP_DONE_SHOW_SEC + 1);
    expect(view(a.id).state).toBe('IDLE');
    // 材料不足: 豚が求められているのに、豚ブロックがない
    onlyTargets(s, { buta: 200 });
    setStock(s, 'pork_block', 0);
    setStock(s, 'buta', 0);
    expect(view(a.id).state).toBe('BLOCKED');
    expect(view(a.id).reason).toContain('豚');
    // 修理が終われば使える（使用不能から戻る）
    b.status = 'normal';
    expect(view(b.id).state).toBe('BLOCKED');
  });

  it('従業員は、ほかの人が作業中の仕込み台では始めない（1台に1人）', () => {
    const { s, ctx, tables } = twoTables(8206);
    onlyTargets(s, {});
    setStock(s, 'pork_block', 5);
    const [a] = tables as [Equipment, Equipment];
    standAt(s, 'p1', a.id);
    expect(applyAction(s, 'p1', { type: 'interact', targetId: a.id, verb: 'prep:slice_pork' }, ctx).ok).toBe(true);
    const bot = s.employees[0]!;
    bot.pos = { ...s.players[0]!.pos };
    expect(applyAction(s, bot.id, { type: 'interact', targetId: a.id, verb: 'prep:slice_pork' }, ctx).ok).toBe(false);
  });

  it('野菜ゆで釜が2台なら、2台で同時にゆでる（工程の設備も台ごとに独立）', () => {
    const { s, ctx, tables } = twoTables(8207, 'veg_boiler');
    onlyTargets(s, { yasai: 12000 });
    setStock(s, 'yasai', 0);
    setStock(s, 'moyashi', 40000);
    setStock(s, 'cabbage', 10000);
    const plan = prepTaskPlan(s);
    expect(new Set(plan.map((p) => p.step.targetId)).size).toBe(2);
    let both = false;
    for (let t = 0; t < 30 && !both; t += 0.1) {
      step(s, 0.1, ctx);
      both = tables.every((e) => e.process !== null);
    }
    expect(both).toBe(true);
    const v = prepStationViews(s).filter((x) => tables.some((e) => e.id === x.id));
    expect(v.every((x) => x.state === 'PREPARING')).toBe(true);
  });
});
