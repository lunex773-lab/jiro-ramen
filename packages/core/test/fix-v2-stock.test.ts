// 統合修正 v2.0 FIX-003（株式購入の差し戻し。docs/INTEGRATED_FIX_V2_PLAN.md）:
// 端末で営業中の会社の買い注文は、サーバーがお金を確かめずに受け付け（「出しました」）、端末の手元のお金が足りないと
// 黙って消えていた（理由が画面に出ない）。注文のときに端末の手元のお金で確かめて理由つきで断り、あとで断られた・期限が来た・
// 一部だけ成立した・売買が止まった注文は、理由つきで履歴に残して画面に出すことを確かめる
import { describe, expect, it } from 'vitest';
import {
  applyDeliveries,
  createMarket,
  feeFor,
  jstMidnight,
  marketCreditAck,
  marketCreditInbox,
  placeStockOrder,
  playerCompany,
  runAuction,
  stockOp,
  stockView,
  type GameState,
  type HolderId,
  type Listing,
  type MarketCompany,
  type MarketState,
} from '../src';
import { clone } from './helpers';

const P0 = '2026-11-04';
const at = (day: string, h: number, min = 0) => jstMidnight(day) + h * 3_600_000 + min * 60_000;
const T0 = at(P0, 8);

function setup(money = 5_000_000) {
  const m = createMarket({ id: 'm', name: '取引所', seed: 11, now: T0, creator: { ownerId: 'u1', companyName: '買い亭' } });
  const me = playerCompany(m, 'u1')!;
  me.state.money = money;
  const sm = m.stocks!;
  const l = Object.values(sm.listings)[0]!;
  // 値幅を分かりやすく（基準 100 円 → 85〜115 円）
  l.lastPrice = l.prevClose = l.theoretical = 100;
  sm.closeDay = P0;
  const inv = (Object.keys(l.holdings).filter((h) => h.startsWith('i:')) as HolderId[]).sort((a, b) => (l.holdings[b] ?? 0) - (l.holdings[a] ?? 0));
  return { m, me, sm, l, inv, my: `c:${me.id}` as HolderId };
}

const busy = (c: MarketCompany) => {
  c.openDay = { token: 'tk', gameDate: 1, periodId: P0, startedAt: T0, baseVersion: c.progress.stateVersion, demand: {} };
};

const buy = (l: Listing, limit: number | null, qty: number, deviceMoney?: number) =>
  ({ kind: 'order', companyId: l.companyId, side: 'buy', limit, qty, days: 1, ...(deviceMoney !== undefined ? { deviceMoney } : {}) }) as const;

const sell = (m: MarketState, h: HolderId, l: Listing, limit: number, qty: number) => {
  const r = placeStockOrder(m, h, { companyId: l.companyId, side: 'sell', limit, qty, days: 1 }, T0);
  if (!r.ok) throw new Error(r.reason);
  return r.order;
};

/** 端末（営業中の会社の手元の状態）が届け物を受け取り、返事をする */
function deviceSync(m: MarketState, device: GameState, now: number) {
  const acks = applyDeliveries(device, marketCreditInbox(m, 'u1'));
  marketCreditAck(m, 'u1', acks.map((a) => ({ id: a.id, applied: a.applied })), now);
  return acks;
}

describe('FIX-003 株式購入の差し戻し', () => {
  it('営業中の会社: 端末の手元のお金が預けるお金より少なければ、注文のときに理由つきで断る（前は受け付けてから黙って消えた）', () => {
    const { m, me, l } = setup();
    busy(me);
    const need = 105 * 100 + feeFor(10_500);
    const r = stockOp(m, 'u1', buy(l, 105, 100, 5_000), T0, false);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain('お金が足りません');
    expect(!r.ok && r.reason).toContain(`¥${need.toLocaleString('ja-JP')}`);
    expect(!r.ok && r.reason).toContain('¥5,000');
    expect(m.stocks!.orders).toHaveLength(0);
    expect(marketCreditInbox(m, 'u1')).toHaveLength(0);
  });

  it('営業中の会社: 手元のお金が足りれば受け付け、端末が預かると成立に出す（差し戻しの履歴は残らない）', () => {
    const { m, me, l, inv } = setup();
    busy(me);
    const device = clone(me.state) as GameState;
    device.money = 50_000;
    sell(m, inv[0]!, l, 100, 100);
    const r = stockOp(m, 'u1', buy(l, 105, 100, device.money), T0, false);
    expect(r.ok).toBe(true);
    const acks = deviceSync(m, device, at(P0, 8, 1));
    expect(acks[0]!.applied).toBe(true);
    expect(device.money).toBe(50_000 - (105 * 100 + feeFor(10_500)));
    expect(m.stocks!.orders[m.stocks!.orders.length - 1]!.state).toBe('open');
    runAuction(m, at(P0, 9), { investors: false });
    expect(l.holdings[`c:${me.id}`]).toBe(100);
    expect(stockView(m, 'u1', at(P0, 10)).rejected).toEqual([]);
  });

  it('端末で断られた買い注文（前の版の端末・手元のお金が減った）は、理由つきで履歴に残り、画面に出る', () => {
    const { m, me, l } = setup();
    busy(me);
    // 前の版の端末は手元のお金を送らない（サーバーは受け付ける）
    const r = stockOp(m, 'u1', buy(l, 105, 100), T0, false);
    expect(r.ok).toBe(true);
    const device = clone(me.state) as GameState;
    device.money = 1_000;
    const acks = deviceSync(m, device, at(P0, 8, 1));
    expect(acks[0]!.applied).toBe(false);
    expect(m.stocks!.orders).toHaveLength(0);
    const v = stockView(m, 'u1', at(P0, 8, 2));
    expect(v.rejected).toHaveLength(1);
    expect(v.rejected[0]).toMatchObject({ side: 'buy', qty: 100, limit: 105 });
    expect(v.rejected[0]!.reason).toContain('お金が足りず');
    expect(v.rejected[0]!.name.length).toBeGreaterThan(0);
  });

  it('同時に出した買い注文: 手元のお金で1件分しか預かれないとき、2件目は注文のときに断る（同時注文による競合）', () => {
    const { m, me, l } = setup();
    busy(me);
    const r1 = stockOp(m, 'u1', buy(l, 105, 100, 15_000), T0, false);
    expect(r1.ok).toBe(true);
    // 端末がまだ1件目を預かっていない（手元のお金は 15,000 のまま）
    const r2 = stockOp(m, 'u1', buy(l, 105, 100, 15_000), T0, false);
    expect(r2.ok).toBe(false);
    expect(!r2.ok && r2.reason).toContain('預かり待ちの注文');
    expect(m.stocks!.orders).toHaveLength(1);
  });

  it('期限までに成立しなかった注文は、理由つきで履歴に残り、預けたお金は戻る', () => {
    const { m, me, l } = setup();
    // 値幅の下（85 円より安い指値）では成立しない
    expect(stockOp(m, 'u1', buy(l, 80, 100), T0, false).ok).toBe(true);
    expect(me.state.money).toBe(5_000_000 - (80 * 100 + feeFor(8_000)));
    runAuction(m, at(P0, 21), { investors: false });
    expect(m.stocks!.orders).toHaveLength(0);
    expect(me.state.money).toBe(5_000_000);
    const v = stockView(m, 'u1', at(P0, 22));
    expect(v.rejected).toHaveLength(1);
    expect(v.rejected[0]!.reason).toContain('期限');
    expect(v.rejected[0]!.reason).toContain('成立しませんでした');
  });

  it('売りが足りず一部だけ成立した注文は、成立した株数と理由が残る（残りは取り消して返す）', () => {
    const { m, me, l, inv } = setup();
    sell(m, inv[0]!, l, 100, 60);
    expect(stockOp(m, 'u1', buy(l, 100, 100), T0, false).ok).toBe(true);
    runAuction(m, at(P0, 9), { investors: false });
    expect(l.holdings[`c:${me.id}`]).toBe(60);
    runAuction(m, at(P0, 21), { investors: false });
    const v = stockView(m, 'u1', at(P0, 22));
    expect(v.rejected).toHaveLength(1);
    expect(v.rejected[0]!.filled).toBe(60);
    expect(v.rejected[0]!.reason).toContain('60株');
    // お金: 60 株の代金と手数料だけ減っている
    expect(me.state.money).toBe(5_000_000 - 6_000 - feeFor(6_000));
  });

  it('成行で相手がいなかった注文・売買が止まった銘柄の注文も、理由が残る', () => {
    const { m, l } = setup();
    expect(stockOp(m, 'u1', buy(l, null, 10), T0, false).ok).toBe(true);
    runAuction(m, at(P0, 9), { investors: false });
    let v = stockView(m, 'u1', at(P0, 9, 1));
    expect(v.rejected[0]!.reason).toContain('成行');
    expect(stockOp(m, 'u1', buy(l, 100, 10), at(P0, 10), false).ok).toBe(true);
    l.delisted = 'bankrupt';
    runAuction(m, at(P0, 12), { investors: false });
    v = stockView(m, 'u1', at(P0, 12, 1));
    // 新しい順
    expect(v.rejected).toHaveLength(2);
    expect(v.rejected[0]!.reason).toContain('売買が止まりました');
  });

  it('発行済みより多い株数は、理由（発行済みの株数）をつけて断る', () => {
    const { m, l } = setup();
    const r = stockOp(m, 'u1', buy(l, 100, l.shares + 1), T0, false);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain('発行済み');
  });

  it('履歴はプレイヤーの会社の注文だけ・最大の件数まで（AI の投資家の注文は残さない。保存を大きくしない）', () => {
    const { m, l } = setup(100_000_000);
    for (let i = 0; i < 40; i++) {
      const now = at(P0, 8, i);
      expect(stockOp(m, 'u1', buy(l, 80, 1), now, false).ok).toBe(true);
      expect(stockOp(m, 'u1', { kind: 'cancel', orderId: m.stocks!.orders.find((o) => o.holder.startsWith('c:'))!.id }, now, false).ok).toBe(true);
    }
    // 注文は同時に 20 件まで。期限切れを 2 回に分けて 30 件出す（残すのは会社ごとに 10 件まで）
    for (let i = 0; i < 15; i++) expect(stockOp(m, 'u1', buy(l, 80, 1), at(P0, 9, i), false).ok).toBe(true);
    runAuction(m, at(P0, 21), { investors: true });
    expect(m.stocks!.rejected ?? []).toHaveLength(10);
    for (let i = 0; i < 15; i++) expect(stockOp(m, 'u1', buy(l, 80, 1), at(P0, 21, 10 + i), false).ok).toBe(true);
    runAuction(m, at('2026-11-05', 21), { investors: true });
    const all = m.stocks!.rejected ?? [];
    expect(all).toHaveLength(10);
    // 新しいものが残る（2 回目の注文）
    expect(all.every((x) => x.at >= at(P0, 21, 10))).toBe(true);
    expect(all.every((x) => x.holder.startsWith('c:'))).toBe(true);
    // 取り消しは履歴に残さない（自分で取り消した）
    expect(all.every((x) => !x.reason.includes('取り消しました'))).toBe(true);
  });
});
