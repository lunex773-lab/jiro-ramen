// 統合修正 v2.0 FIX-001（卵の仕入れ。docs/INTEGRATED_FIX_V2_PLAN.md）:
// 卵が自動で仕入れられない・自動計算のあとに卵の在庫が消える・通常営業でも仕入れられない を直し、
// 卵を含むすべての食材で「最終在庫 = 初期在庫 + 納品 − 使用 − 処分」が、通常営業・自動営業・オフライン進行で成り立つことを確かめる
import { describe, expect, it } from 'vitest';
import {
  activeStore,
  addLot,
  applyAction,
  autoOrderGoal,
  autoPlayDay,
  BALANCE,
  createMarket,
  DEFAULT_AUTO_ORDER,
  INGREDIENTS,
  jstMidnight,
  makeCtx,
  nextDay,
  playerCompany,
  receiveDeliveries,
  runAutoOrder,
  runManagerDay,
  stockOf,
  type DayStats,
  type GameState,
} from '../src';
import { addBot, addSoloBot, newGame, runDay } from './helpers';

const PURCHASABLE = Object.values(INGREDIENTS).filter((d) => d.purchasable).map((d) => d.id);

/** その日の在庫の出入り（入荷 − 使用 − 処分）。処分は在庫から捨てた分（期限切れ・焼失など）。
 * 廃棄（wasteItems）には使ったあとの麺のゆですぎなども入るので、在庫の式には使わない */
function net(t: Pick<DayStats, 'receivedItems' | 'usedItems' | 'disposedItems'>, itemId: string): number {
  return (t.receivedItems?.[itemId] ?? 0) - (t.usedItems?.[itemId] ?? 0) - (t.disposedItems?.[itemId] ?? 0);
}

/** 日報すべてと、まだ日報になっていない今日の出入りの合計（閉店・精算のあとの今日は、その日の日報と同じなので数えない） */
function ledgerTotal(s: GameState, itemId: string): number {
  let sum = 0;
  for (const r of s.history) sum += net(r, itemId);
  if (!s.history.some((r) => r.day === s.day)) sum += net(s.today, itemId);
  return sum;
}

interface Mark {
  stock: Record<string, number>;
  total: Record<string, number>;
}

/** 在庫と、出入りの合計を覚える（あとで式を確かめる） */
function mark(s: GameState): Mark {
  return {
    stock: Object.fromEntries(PURCHASABLE.map((id) => [id, stockOf(s, id)])),
    total: Object.fromEntries(PURCHASABLE.map((id) => [id, ledgerTotal(s, id)])),
  };
}

/** 覚えた時点からの在庫の変化が、出入り（入荷 − 使用 − 処分）の変化と合う（最終在庫 = 初期在庫 + 納品 − 使用 − 処分） */
function expectLedger(s: GameState, from: Mark, items: string[] = PURCHASABLE): void {
  for (const id of items) {
    expect(stockOf(s, id) - from.stock[id]!, `${id} の在庫の式`).toBeCloseTo(ledgerTotal(s, id) - from.total[id]!, 3);
  }
}

/** 生卵のメニューを解放した、前の版の店（自動発注の目安に卵がない） */
function eggStore(seed: number): ReturnType<typeof newGame> {
  const g = newGame(seed);
  const { s } = g;
  s.tutorial = null;
  s.money = 20_000_000;
  s.career.unlocked.push('menu_egg');
  delete (s.autoOrder as Record<string, number>).egg;
  return g;
}

describe('FIX-001 卵の仕入れ', () => {
  it('自動発注の目安に卵が入る（前の版の店で目安に卵がなくても、初期値の量で仕入れる。「なし」にしたら仕入れない）', () => {
    expect(DEFAULT_AUTO_ORDER.egg).toBe(30);
    const { s } = eggStore(7101);
    expect(s.autoOrder.egg).toBeUndefined();
    expect(autoOrderGoal(s, 'egg')).toBe(30);
    expect(applyAction(s, 'p1', { type: 'setAutoOrder', itemId: 'egg', qty: 0 }, makeCtx()).ok).toBe(true);
    expect(autoOrderGoal(s, 'egg')).toBe(0);
    const ctx = makeCtx();
    s.phase = 'closed';
    runAutoOrder(s, ctx);
    expect(s.deliveries.some((d) => d.itemId === 'egg')).toBe(false);
  });

  it('解放していなければ卵は自動で仕入れない', () => {
    const { s } = newGame(7102);
    s.tutorial = null;
    s.phase = 'closed';
    runAutoOrder(s, makeCtx());
    expect(s.deliveries.some((d) => d.itemId === 'egg')).toBe(false);
  });

  it('通常営業: 閉店後の自動発注で卵を頼み、翌朝に届き、生卵のメニューで使う。在庫の式が毎日合う', { timeout: 180_000 }, () => {
    const { s, ctx } = eggStore(7103);
    addSoloBot(s, 0.8);
    // 手動の発注もできる
    s.phase = 'prep';
    expect(applyAction(s, 'p1', { type: 'orderStock', itemId: 'egg', packs: 1, express: false }, ctx).ok).toBe(true);
    const m0 = mark(s);
    let used = 0;
    let ordered = 0;
    for (let d = 0; d < 4; d++) {
      if (d > 0) expect(nextDay(s, ctx).ok).toBe(true);
      expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
      runDay(s, ctx);
      expect(s.phase).toBe('closed');
      used += s.history.at(-1)?.usedItems?.egg ?? 0;
      ordered += s.deliveries.filter((x) => x.itemId === 'egg').reduce((a, x) => a + x.qty, 0);
      expectLedger(s, m0);
    }
    expect(ordered).toBeGreaterThan(0);
    expect(used).toBeGreaterThan(0);
    expect(nextDay(s, ctx).ok).toBe(true);
    expectLedger(s, m0);
  });

  it('自動営業（店長の営業）: 卵を仕入れて使い、在庫の式が合う。使用量は1回だけ数える', () => {
    const { s, ctx } = eggStore(7104);
    const mgr = addBot(s, 'cook', 0.8, 9000);
    activeStore(s).managerId = mgr.id;
    s.phase = 'closed';
    const m0 = mark(s);
    const r = runManagerDay(s, activeStore(s), s.day, ctx);
    expect(r.served).toBeGreaterThan(0);
    expect(r.receivedItems?.egg ?? 0).toBeGreaterThan(0);
    // 卵の使用量は 杯数 × 生卵のメニューの割合（前は使用量を2回以上数えていた）
    expect(r.usedItems?.egg ?? 0).toBeCloseTo(r.served * BALANCE.company.model.usePerBowl.egg!, 6);
    const noodle = r.usedItems?.noodle ?? 0;
    expect(noodle).toBeCloseTo(r.served * BALANCE.company.model.usePerBowl.noodle! * (1 + BALANCE.company.model.wasteShare), 0);
    // 卵が足りない日も、出せる杯数は減らない（卵は生卵のメニューにだけ使う）
    expectLedger(s, m0);
    runAutoOrder(s, ctx);
    expect(s.deliveries.some((d) => d.itemId === 'egg') || stockOf(s, 'egg') >= 15).toBe(true);
  });

  it('期限: その日に切れる卵は、通常営業でも自動営業でもその日の営業中は使え、営業のあとで捨てる', () => {
    for (const mode of ['auto', 'device'] as const) {
      const { s, ctx } = eggStore(7105);
      const mgr = addBot(s, 'cook', 0.8, 9000);
      activeStore(s).managerId = mgr.id;
      s.inventory = s.inventory.filter((l) => l.itemId !== 'egg');
      // 今日で切れる卵 30 個（7 日前に仕入れた）
      const day = s.day;
      s.day = day - INGREDIENTS.egg!.shelfLifeDays;
      addLot(s, 'egg', 30, 25, 1);
      s.day = day;
      expect(stockOf(s, 'egg')).toBe(30);
      if (mode === 'auto') {
        s.phase = 'closed';
        const m0 = mark(s);
        const r = runManagerDay(s, activeStore(s), day, ctx);
        const used = r.usedItems?.egg ?? 0;
        expect(used).toBeGreaterThan(0);
        // 使った残りは営業のあとで捨てた（処分に数える）
        expect(r.disposedItems?.egg ?? 0).toBeCloseTo(30 - used, 6);
        expectLedger(s, m0, ['egg']);
      } else {
        addSoloBot(s, 0.8);
        expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
        // 開店のときにはまだある（朝に捨てない）
        expect(stockOf(s, 'egg')).toBeGreaterThan(0);
        runDay(s, ctx);
        const r = s.history.at(-1)!;
        expect((r.usedItems?.egg ?? 0) + (r.disposedItems?.egg ?? 0)).toBeCloseTo(30, 6);
      }
      expect(s.inventory.some((l) => l.itemId === 'egg' && l.expiresDay <= day)).toBe(false);
    }
  });

  it('同じ納品は一度だけ在庫に入る（受け取りを何度呼んでも増えない）', () => {
    const { s, ctx } = eggStore(7106);
    s.phase = 'prep';
    expect(applyAction(s, 'p1', { type: 'orderStock', itemId: 'egg', packs: 2, express: false }, ctx).ok).toBe(true);
    const before = stockOf(s, 'egg');
    s.day += 1;
    receiveDeliveries(s, ctx, true);
    const once = stockOf(s, 'egg');
    expect(once - before).toBe(60);
    receiveDeliveries(s, ctx, true);
    receiveDeliveries(s, ctx, false);
    expect(stockOf(s, 'egg')).toBe(once);
    expect(s.today.receivedItems?.egg).toBe(60);
  });

  it('オフライン進行（共通市場の0時の自動営業）: 卵を頼んで届き、使い、在庫の式が毎日合う', { timeout: 120_000 }, () => {
    const T0 = jstMidnight('2026-12-02') + 10 * 3_600_000;
    const m = createMarket({ id: 'egg', name: '卵', seed: 3, now: T0, settings: { maxCompanies: 2, cityCode: '13101' }, creator: { ownerId: 'u1', companyName: '卵亭' } });
    const c = playerCompany(m, 'u1')!;
    const s = c.state;
    s.money = 20_000_000;
    s.career.unlocked.push('menu_egg');
    delete (s.autoOrder as Record<string, number>).egg;
    const m0 = mark(s);
    let used = 0;
    let received = 0;
    const start = c.progress.lastProcessedGameDate + 1;
    for (let d = start; d < start + 6; d++) {
      const r = autoPlayDay(s, d, {}, { allowLoan: true });
      expect(r.bankrupt).toBe(false);
      const rep = s.history.find((x) => x.day === d);
      used += rep?.usedItems?.egg ?? 0;
      received += rep?.receivedItems?.egg ?? 0;
      expectLedger(s, m0);
    }
    expect(received).toBeGreaterThan(0);
    expect(used).toBeGreaterThan(0);
    // 卵が消えていない（使い切れない分は期限で処分に数える。それ以外では減らない）
    expect(stockOf(s, 'egg') + s.deliveries.filter((x) => x.itemId === 'egg').length).toBeGreaterThan(0);
  });
});
