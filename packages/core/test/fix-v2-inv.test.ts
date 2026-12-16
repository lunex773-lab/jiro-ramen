// 統合修正 v2.0 INV-001（発注の取り消し）・INV-002（在庫の処分）。docs/INTEGRATED_FIX_V2_PLAN.md
// 届く前の発注は全額を返して取り消せる（オーナーの判断 Q10）。届いた食材は在庫の処分（回収 0 円・損失は仕入れ値）。
// どちらも記録を残し、在庫の式（最終 = 初期 + 納品 − 使用 − 処分）と市場の確かめ（verify）が合うことを確かめる
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  BALANCE,
  cash,
  companyStaffView,
  disposePreview,
  INGREDIENTS,
  lastCompanyDay,
  nextDay,
  pendingDeliveries,
  stockOf,
  step,
  transferProblem,
  verifyCommit,
  type GameState,
  type SimCtx,
} from '../src';
import { addBot, addSoloBot, autoRepair, clone, newGame, runDay } from './helpers';

function setup(seed = 611) {
  const { s, ctx } = newGame(seed);
  s.tutorial = null;
  addSoloBot(s, 0.65);
  return { s, ctx };
}

/** 端末の1日（仕込み → 営業 → 閉店後 → 次の日へ）と、その日の確かめ */
function deviceDay(s: GameState, ctx: SimCtx, opts: { prep?: () => void; open?: () => void; evening?: () => void } = {}) {
  const prev = clone(s);
  const gameDate = lastCompanyDay(prev) + 1;
  if (s.phase === 'prep') {
    opts.prep?.();
    for (let i = 0; i < 300 && s.phase === 'prep'; i++) step(s, 0.1, ctx);
    applyAction(s, 'p1', { type: 'openShop' }, ctx);
    let opened = false;
    let guard = 0;
    while ((s.phase as string) !== 'closed' && (s.phase as string) !== 'bankrupt' && guard++ < 30000) {
      step(s, 0.1, ctx);
      autoRepair(s, ctx);
      if (!opened && (s.phase as string) === 'open') {
        opened = true;
        opts.open?.();
      }
    }
  }
  opts.evening?.();
  const r = nextDay(s, ctx);
  expect(r.ok, r.reason).toBe(true);
  return verifyCommit(prev, s, { gameDate, demand: {} });
}

const act = (s: GameState, ctx: SimCtx, a: Parameters<typeof applyAction>[2]) => applyAction(s, 'p1', a, ctx);

describe('INV-001 発注の取り消し', () => {
  it('届く前の発注を 1 件ずつ取り消せ、払った額を全額返す。取り消しの記録が残り、届かない。市場の確かめも通る', () => {
    const { s, ctx } = setup();
    // 自動発注で醤油を頼まない（届いた量を数えやすく）
    s.autoOrder.soy = 0;
    let refunded = 0;
    const v = deviceDay(s, ctx, {
      prep: () => {
        const m0 = s.money;
        const p0 = s.today.purchases;
        expect(act(s, ctx, { type: 'orderStock', itemId: 'soy', packs: 2, express: false }).ok).toBe(true);
        expect(act(s, ctx, { type: 'orderStock', itemId: 'soy', packs: 1, express: false }).ok).toBe(true);
        const list = pendingDeliveries(s).filter((d) => d.itemId === 'soy');
        expect(list).toHaveLength(2);
        expect(list.every((d) => d.cancellable && d.reason === null)).toBe(true);
        const first = list[0]!;
        const paid = m0 - s.money;
        const r = act(s, ctx, { type: 'cancelDelivery', deliveryId: first.id });
        expect(r.ok, r.reason).toBe(true);
        refunded = r.data as number;
        expect(refunded).toBe(first.refund);
        // 2 パックの分が全額戻る。残りは 1 パックの分だけ
        expect(m0 - s.money).toBe(paid - refunded);
        expect(s.today.purchases - p0).toBe(paid - refunded);
        expect(pendingDeliveries(s).filter((d) => d.itemId === 'soy')).toHaveLength(1);
        expect(s.inventoryLog!.at(-1)).toMatchObject({ kind: 'cancel', itemId: 'soy', qty: first.qty, amount: refunded });
        // 同じ発注をもう一度は取り消せない
        const again = act(s, ctx, { type: 'cancelDelivery', deliveryId: first.id });
        expect(again.ok).toBe(false);
        expect(again.reason).toContain('もうありません');
      },
    });
    expect(refunded).toBeGreaterThan(0);
    expect(v.reject).toEqual([]);
    // 取り消した分は届かない（次の日の朝に届いたのは残した 1 パックだけ）
    expect(s.today.receivedItems?.soy ?? 0).toBe(INGREDIENTS.soy!.packQty);
    expect(s.deliveries.filter((d) => d.itemId === 'soy')).toHaveLength(0);
  });

  it('当日便は届く前なら取り消せ、届いたあとは取り消せない（処分で対応）', () => {
    const { s, ctx } = setup(612);
    let tried = false;
    deviceDay(s, ctx, {
      open: () => {
        tried = true;
        expect(act(s, ctx, { type: 'orderStock', itemId: 'soy', packs: 1, express: true }).ok).toBe(true);
        const d = pendingDeliveries(s).find((x) => x.itemId === 'soy' && x.express)!;
        expect(d.arrive).toContain('今日');
        expect(act(s, ctx, { type: 'cancelDelivery', deliveryId: d.id }).ok).toBe(true);
        expect(act(s, ctx, { type: 'orderStock', itemId: 'soy', packs: 1, express: true }).ok).toBe(true);
        const d2 = pendingDeliveries(s).find((x) => x.itemId === 'soy' && x.express)!;
        // 届く時刻を過ぎた（まだ在庫に入れる前の一瞬）
        const raw = s.deliveries.find((x) => x.id === d2.id)!;
        s.t = raw.arriveAt!;
        expect(pendingDeliveries(s).find((x) => x.id === d2.id)!.cancellable).toBe(false);
        const r = act(s, ctx, { type: 'cancelDelivery', deliveryId: d2.id });
        expect(r.ok).toBe(false);
        expect(r.reason).toContain('在庫の処分');
      },
    });
    expect(tried).toBe(true);
  });

  it('発注のない返金（仕入れの入金）は市場の確かめで断る', () => {
    const { s, ctx } = setup(613);
    const v = deviceDay(s, ctx, { evening: () => void cash(s, 'purchase', 80_000, '作った返金') });
    expect(v.reject.join(' ')).toContain('取り消せる発注より多い返金');
  });
});

describe('INV-002 在庫の処分', () => {
  it('処分の前に在庫・処分後・回収 0 円・損失を出し、期限の近い分から処分する。記録が残り、在庫の式と確かめが合う', () => {
    const { s, ctx } = setup(614);
    let preview: ReturnType<typeof disposePreview> = null;
    const v = deviceDay(s, ctx, {
      evening: () => {
        const ids = [...new Set(s.inventory.map((l) => l.itemId))].filter((id) => stockOf(s, id) > 2);
        expect(ids.length).toBeGreaterThanOrEqual(2);
        const [a, b] = ids as [string, string];
        const haveA = stockOf(s, a);
        const haveB = stockOf(s, b);
        preview = disposePreview(s, a, haveA / 2);
        expect(preview).toMatchObject({ itemId: a, have: haveA, qty: haveA / 2, after: haveA - haveA / 2, recovery: 0 });
        expect(preview!.loss).toBeGreaterThan(0);
        const m0 = s.money;
        const w0 = s.today.waste;
        const lotsA = s.inventory.filter((l) => l.itemId === a).sort((x, y) => x.expiresDay - y.expiresDay);
        const lastExpiry = lotsA.at(-1)!.expiresDay;
        // まとめて処分（a は半分、b は全部）
        const r = act(s, ctx, { type: 'disposeStock', items: [{ itemId: a, qty: haveA / 2 }, { itemId: b, qty: haveB }] });
        expect(r.ok, r.reason).toBe(true);
        expect(stockOf(s, a)).toBeCloseTo(haveA / 2, 6);
        expect(stockOf(s, b)).toBe(0);
        // 回収は 0 円（お金は変わらない）。損失は廃棄に入る
        expect(s.money).toBe(m0);
        expect(s.today.waste - w0).toBeGreaterThanOrEqual(preview!.loss - 1);
        expect(s.today.disposedItems?.[a]).toBeCloseTo(haveA / 2, 6);
        expect(s.today.disposedItems?.[b]).toBeCloseTo(haveB, 6);
        // 期限の遠い分が残る
        expect(s.inventory.filter((l) => l.itemId === a).some((l) => l.expiresDay === lastExpiry)).toBe(true);
        const log = s.inventoryLog!.slice(-2);
        expect(log.map((x) => [x.kind, x.itemId])).toEqual([['dispose', a], ['dispose', b]]);
      },
    });
    expect(preview).not.toBeNull();
    expect(v.reject).toEqual([]);
  });

  it('在庫より多い量・在庫のない食材は断り、まとめての処分は 1 つでも不正なら何もしない', () => {
    const { s, ctx } = setup(615);
    const id = s.inventory[0]!.itemId;
    const have = stockOf(s, id);
    const before = clone(s.inventory);
    const r1 = act(s, ctx, { type: 'disposeStock', items: [{ itemId: id, qty: have + 1 }] });
    expect(r1.ok).toBe(false);
    expect(r1.reason).toContain('より多くは処分できません');
    const r2 = act(s, ctx, { type: 'disposeStock', items: [{ itemId: id, qty: 1 }, { itemId: 'no_such_item', qty: 1 }] });
    expect(r2.ok).toBe(false);
    expect(r2.reason).toContain('在庫がありません');
    expect(s.inventory).toEqual(before);
    expect(act(s, ctx, { type: 'disposeStock', items: [] }).ok).toBe(false);
    expect(s.inventoryLog ?? []).toHaveLength(0);
  });
});

describe('HR-001 店舗間の異動', () => {
  /** 2店の会社（本店にいて、支店は店長の営業）。本店に社員 1・アルバイト 1 */
  function twoStores(seed: number) {
    const { s, ctx } = newGame(seed);
    s.tutorial = null;
    s.money = 5_000_000;
    s.career.unlocked.push('hiring');
    s.career.stage = BALANCE.company.unlockStage;
    s.reputation = 4.3;
    addSoloBot(s, 0.7);
    const mgr = addBot(s, 'cook', 0.7, 9000);
    const full = addBot(s, 'cook', 0.6, 9000);
    const part = addBot(s, 'server', 0.6, 7000);
    part.profile.employment = 'part';
    applyAction(s, 'p1', { type: 'openShop' }, ctx);
    runDay(s, ctx);
    const r = applyAction(s, 'p1', { type: 'openStore', propertyId: 'residential', managerId: mgr.id }, ctx);
    expect(r.ok, r.reason).toBe(true);
    return { s, ctx, branch: s.company.stores.at(-1)!, home: s.company.stores[0]!, full, part, mgr };
  }

  it('店ごとに社員・アルバイトの数と従業員（勤務の状態・シフト）を出し、異動すると両方の店が正しく変わり、履歴が残る', () => {
    const { s, ctx, branch, home, full, part, mgr } = twoStores(621);
    const before = companyStaffView(s);
    const h0 = before.find((x) => x.storeId === home.id)!;
    const b0 = before.find((x) => x.storeId === branch.id)!;
    expect(b0.employees.map((e) => e.id)).toEqual([mgr.id]);
    expect(b0.employees[0]!.manager).toBe(true);
    expect(h0.employees.some((e) => e.id === part.id && e.employment === 'part')).toBe(true);
    expect(h0.employees.every((e) => e.week.length === 7 && typeof e.status === 'string' && e.status.length > 0)).toBe(true);
    // 異動の前の確認と同じ決まり
    expect(transferProblem(s, part.id, branch.id)).toBeNull();
    expect(transferProblem(s, part.id, branch.id, true)).toContain('店長は社員');
    expect(transferProblem(s, part.id, home.id)).toContain('すでにその店');
    expect(applyAction(s, 'p1', { type: 'transferEmployee', employeeId: part.id, toStoreId: branch.id }, ctx).ok).toBe(true);
    expect(applyAction(s, 'p1', { type: 'transferEmployee', employeeId: full.id, toStoreId: branch.id }, ctx).ok).toBe(true);
    const after = companyStaffView(s);
    const h1 = after.find((x) => x.storeId === home.id)!;
    const b1 = after.find((x) => x.storeId === branch.id)!;
    expect(b1.full).toBe(b0.full + 1);
    expect(b1.part).toBe(b0.part + 1);
    expect(h1.full).toBe(h0.full - 1);
    expect(h1.part).toBe(h0.part - 1);
    // 同じ人が 2 つの店にいない
    const all = after.flatMap((x) => x.employees.map((e) => e.id));
    expect(new Set(all).size).toBe(all.length);
    // 履歴（元の店・異動先・雇用の形）
    const log = s.company.transferLog!;
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ employeeId: part.id, employment: 'part', fromStoreId: home.id, toStoreId: branch.id, day: s.day });
    expect(log[1]).toMatchObject({ employeeId: full.id, employment: 'full', toStoreId: branch.id });
    // 戻すと逆向きの記録が増える。店長だった人を動かすと、その記録に残る
    expect(applyAction(s, 'p1', { type: 'transferEmployee', employeeId: mgr.id, toStoreId: home.id }, ctx).ok).toBe(true);
    expect(log.at(-1)).toMatchObject({ employeeId: mgr.id, fromStoreId: branch.id, toStoreId: home.id, wasManager: true });
    expect(branch.managerId).toBeNull();
  });

  it('営業中（勤務中）は異動できない（シフトと食い違わない）', () => {
    const { s, ctx, branch, part } = twoStores(622);
    expect(nextDay(s, ctx).ok).toBe(true);
    applyAction(s, 'p1', { type: 'openShop' }, ctx);
    expect(transferProblem(s, part.id, branch.id)).toContain('閉店後');
    const r = applyAction(s, 'p1', { type: 'transferEmployee', employeeId: part.id, toStoreId: branch.id }, ctx);
    expect(r.ok).toBe(false);
    expect(s.company.transferLog ?? []).toHaveLength(0);
  });
});
