// 洗い場・食洗機が複数あるときの片付け（オーナーの報告 2026-12-08）。
// 以前は「最初の洗い場」「最初の空いている食洗機」だけを見ていたため、
//   - 洗い場が 2 つあっても 1 つ目にしか丼を置かない（2 つ目は使われない）
//   - 食洗機が回っている間に丼を持って着いた店員は、片付け先を最初の洗い場だけから探し、
//     洗い場がない・いっぱいだと、洗浄が終わっても丼を持ったまま食洗機に入れない
// という不具合があった
import { describe, expect, it } from 'vitest';
import { addLot, applyAction, bestDishDrop, dishRoom, nextDay, step, type Equipment, type GameState, type SimCtx } from '../src';
import { addBot, newGame, runDay } from './helpers';

function buy(s: GameState, ctx: SimCtx, type: string): Equipment {
  const before = new Set(s.equipment.map((e) => e.id));
  const r = applyAction(s, 'p1', { type: 'buyEquipment', equipType: type, autoPlace: true }, ctx);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  const e = s.equipment.find((x) => !before.has(x.id) && x.type === type);
  expect(e?.placed).toBe(true);
  return e!;
}

function shop(seed: number) {
  const { s, ctx } = newGame(seed);
  s.tutorial = null;
  s.money = 10_000_000;
  s.reputation = 4.3;
  if (!s.career.unlocked.includes('dishwasher')) s.career.unlocked.push('dishwasher');
  return { s, ctx };
}

/** 何日か営業して、洗い場ごとの洗った枚数・食洗機ごとの回した回数を数える */
function playDays(s: GameState, ctx: SimCtx, days: number) {
  const washed = new Map<string, number>();
  const cycles = new Map<string, number>();
  let served = 0;
  for (let d = 0; d < days; d++) {
    if (s.phase === 'closed') nextDay(s, ctx);
    for (const [id, q] of [['buta', 300], ['yasai', 40000], ['garlic', 4000], ['abura', 4000], ['tare', 20000]] as const) addLot(s, id, q, 1);
    applyAction(s, 'p1', { type: 'openShop' }, ctx);
    runDay(s, ctx, 3000);
    for (const ev of ctx.events) {
      if (ev.type === 'served') served++;
      if (ev.type === 'wash' && ev.targetId) washed.set(ev.targetId, (washed.get(ev.targetId) ?? 0) + 1);
      if (ev.type === 'dishwasher' && ev.targetId) cycles.set(ev.targetId, (cycles.get(ev.targetId) ?? 0) + 1);
    }
    ctx.events.length = 0;
  }
  return { washed, cycles, served };
}

describe('洗い場・食洗機が複数あるときの片付け', () => {
  it('置き場所の選び方（食洗機）: 空いている食洗機を優先し、回っている食洗機には置かない', () => {
    const { s, ctx } = shop(3);
    const sink = s.equipment.find((e) => e.placed && e.type === 'sink')!;
    const dw1 = buy(s, ctx, 'dishwasher');
    const dw2 = buy(s, ctx, 'dishwasher');
    expect(bestDishDrop(s, null)!.type).toBe('dishwasher');
    // 1 台が回っていればもう 1 台
    dw1.washElapsed = 5;
    dw1.washing = [s.bowls[0]!.id];
    expect(dishRoom(s, dw1)).toBe(0);
    expect(bestDishDrop(s, null)!.id).toBe(dw2.id);
    // 2 台とも回っていれば洗い場
    dw2.washElapsed = 5;
    dw2.washing = [s.bowls[1]!.id];
    expect(bestDishDrop(s, null)!.id).toBe(sink.id);
    // どこも置けなければ null（空くまで待つ）
    sink.status = 'broken';
    expect(bestDishDrop(s, null)).toBeNull();
  });

  it('置き場所の選び方（洗い場）: 丼のたまっていない方', () => {
    const { s, ctx } = shop(4);
    const sink1 = s.equipment.find((e) => e.placed && e.type === 'sink')!;
    const sink2 = buy(s, ctx, 'sink');
    for (const b of s.bowls.slice(0, 6)) {
      b.state = 'dirty';
      b.loc = { at: 'sink', stationId: sink1.id };
    }
    expect(bestDishDrop(s, null)!.id).toBe(sink2.id);
    for (const b of s.bowls.slice(6, 14)) {
      b.state = 'dirty';
      b.loc = { at: 'sink', stationId: sink2.id };
    }
    expect(bestDishDrop(s, null)!.id).toBe(sink1.id);
  });

  it('食洗機が回っている間に丼を持って待っていた店員は、洗浄が終わったら食洗機に入れる（洗い場が使えなくても）', () => {
    const { s, ctx } = shop(5);
    const sink = s.equipment.find((e) => e.placed && e.type === 'sink')!;
    const dw = buy(s, ctx, 'dishwasher');
    const bot = addBot(s, 'cleaner', 0.8);
    // 洗い場は修理中で使えない。食洗機は回り始めたところ（食洗機が空くのを待つしかない状況）
    const bowls = s.bowls.filter((b) => b.state === 'clean' && b.loc.at === 'rack');
    sink.status = 'repairing';
    dw.washElapsed = 0.5;
    dw.washing = [bowls[0]!.id];
    bowls[0]!.state = 'washing';
    bowls[0]!.loc = { at: 'sink', stationId: dw.id };
    const held = bowls.slice(1, 4);
    for (const b of held) {
      b.state = 'dirty';
      b.loc = { at: 'hand', actorId: bot.id };
    }
    bot.hand = { kind: 'dirty', bowlIds: held.map((b) => b.id) };
    // 30 秒（食洗機の 1 回は 20 秒）
    for (let i = 0; i < 300; i++) step(s, 0.1, ctx);
    expect(bot.hand.kind).toBe('none');
    for (const b of held) expect(['washing', 'clean']).toContain(b.state);
    expect(dw.washing.length + held.filter((b) => b.state === 'clean').length).toBeGreaterThan(0);
  });

  it('洗い場が 2 つあれば両方使う', { timeout: 120_000 }, () => {
    const { s, ctx } = shop(11);
    const sink2 = buy(s, ctx, 'sink');
    const sink1 = s.equipment.find((e) => e.placed && e.type === 'sink' && e.id !== sink2.id)!;
    for (let i = 0; i < 3; i++) addBot(s, 'cook', 0.7);
    addBot(s, 'server', 0.7);
    addBot(s, 'cleaner', 0.7);
    addBot(s, 'cleaner', 0.7);
    const r = playDays(s, ctx, 2);
    expect(r.served).toBeGreaterThan(20);
    expect(r.washed.get(sink1.id) ?? 0).toBeGreaterThan(5);
    expect(r.washed.get(sink2.id) ?? 0).toBeGreaterThan(5);
    // 営業が終わったあと、汚れた丼を持ったままの店員はいない
    for (const e of s.employees) expect(e.hand.kind).not.toBe('dirty');
  });

  it('食洗機が 2 台あれば両方使う', { timeout: 120_000 }, () => {
    const { s, ctx } = shop(13);
    const dw1 = buy(s, ctx, 'dishwasher');
    const dw2 = buy(s, ctx, 'dishwasher');
    for (let i = 0; i < 3; i++) addBot(s, 'cook', 0.7);
    addBot(s, 'server', 0.7);
    addBot(s, 'cleaner', 0.7);
    const r = playDays(s, ctx, 2);
    expect(r.served).toBeGreaterThan(20);
    expect(r.cycles.get(dw1.id) ?? 0).toBeGreaterThan(2);
    expect(r.cycles.get(dw2.id) ?? 0).toBeGreaterThan(2);
    for (const e of s.employees) expect(e.hand.kind).not.toBe('dirty');
  });
});
