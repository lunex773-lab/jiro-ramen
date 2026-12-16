// 統合修正 v2.0 PHASE 1a（オーナーの報告 2026-12-16 の修正点4つ。docs/INTEGRATED_FIX_V2_PLAN.md）:
// 核ミサイルの知らせが消えない・冷蔵庫の数・資金があるのに拡張できない・条件を満たしているのに出店できない
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  BALANCE,
  closeStoreEstimate,
  commitDay,
  createMarket,
  EQUIPMENT,
  expand,
  expansionInfo,
  joinMarket,
  jstMidnight,
  launchMissile,
  makeCtx,
  nextDay,
  openStoreProblem,
  playerCompany,
  reputationReaches,
  startDay,
  step,
  strikeLanded,
  strikeView,
  type GameState,
  type MarketState,
} from '../src';
import { addBot, clone, newGame } from './helpers';

/** 本店が 12 席・評判 ★4.5 で、出店も拡張もできる会社（閉店後） */
function company(seed: number): { s: GameState; ctx: ReturnType<typeof makeCtx>; mgr: ReturnType<typeof addBot> } {
  const { s, ctx } = newGame(seed);
  s.tutorial = null;
  s.money = 50_000_000;
  s.career.unlocked.push('hiring', 'stage2', 'stage3', 'stage4');
  s.career.stage = BALANCE.company.unlockStage;
  s.reputation = 4.5;
  const mgr = addBot(s, 'cook', 0.7, 9000);
  s.phase = 'closed';
  return { s, ctx, mgr };
}

describe('冷蔵庫の数', () => {
  it('冷蔵庫・大型冷蔵庫はそれぞれ 6 台まで置ける（オーナーの判断 2026-12-16）', () => {
    expect(EQUIPMENT.fridge!.maxCount).toBe(6);
    expect(EQUIPMENT.fridge_l!.maxCount).toBe(6);
  });
});

describe('店舗の拡張', () => {
  it('必要な資金は 工事費＋移設費＋工事のあとに残す運転資金。足りないときは内訳を出す', () => {
    const { s } = company(4401);
    const info = expansionInfo(s);
    expect(info.next).not.toBeNull();
    expect(info.need).toBe(info.cost + info.next!.minFundsAfter);
    expect(info.minFundsAfter).toBe(info.next!.minFundsAfter);
    s.money = info.need - 1;
    const short = expansionInfo(s);
    expect(short.canExpand).toBe(false);
    expect(short.reason).toContain('工事費');
    expect(short.reason).toContain('運転資金');
    expect(short.reason).toContain('あと ¥1');
    s.money = info.need;
    expect(expansionInfo(s).canExpand).toBe(true);
  });

  it('A店を拡張した同じ日に、B店を同じ広さへ拡張できる（前は取引の鍵が会社で共通で「資金が足りません」になった）', () => {
    const { s, ctx, mgr } = company(4402);
    // 郊外（最初から 12 席）に出店する
    const r = applyAction(s, 'p1', { type: 'openStore', propertyId: 'roadside', managerId: mgr.id }, ctx);
    expect(r.ok, r.reason).toBe(true);
    const branch = s.company.stores.at(-1)!;
    // 本店を 16 席へ
    const before = s.money;
    const a = expand(s, ctx);
    expect(a.ok, a.reason).toBe(true);
    expect(s.money).toBeLessThan(before);
    expect(s.career.stage).toBe(2);
    // 支店に入って、同じ 16 席へ
    expect(applyAction(s, 'p1', { type: 'enterStore', storeId: branch.id }, ctx).ok).toBe(true);
    expect(s.career.stage).toBe(1);
    const mid = s.money;
    const info = expansionInfo(s);
    expect(info.canExpand, info.reason ?? '').toBe(true);
    const b = expand(s, makeCtx());
    expect(b.ok, b.reason).toBe(true);
    expect(s.career.stage).toBe(2);
    expect(s.money).toBe(mid - info.cost);
  });
});

describe('出店の条件', () => {
  it('評判は画面と同じ小数第1位で判定する（★3.95 は ★4.0 として出店できる。★3.94 は ★3.9）', () => {
    expect(reputationReaches(3.95, 4)).toBe(true);
    expect(reputationReaches(3.949, 4)).toBe(false);
    expect(reputationReaches(4, 4)).toBe(true);
    const { s, mgr } = company(4403);
    s.reputation = 3.96;
    expect(openStoreProblem(s, 'station', mgr.id)).toBeNull();
    s.reputation = 3.94;
    expect(openStoreProblem(s, 'station', mgr.id)).toContain('評判');
  });

  it('同じ日に閉めた店と同じ物件に出し直せる（前は取引の鍵が重なって「資金が足りません」になった）', () => {
    const { s, ctx, mgr } = company(4404);
    const r1 = applyAction(s, 'p1', { type: 'openStore', propertyId: 'station', managerId: mgr.id }, ctx);
    expect(r1.ok, r1.reason).toBe(true);
    const branch = s.company.stores.at(-1)!;
    const est = closeStoreEstimate(s, branch.id)!;
    const c = applyAction(s, 'p1', { type: 'closeStore', storeId: branch.id, plan: { staff: Object.fromEntries(est.staff.map((x) => [x.id, s.company.activeStoreId])), equipment: 'sell' } }, ctx);
    expect(c.ok, c.reason).toBe(true);
    expect(s.company.stores.length).toBe(1);
    const r2 = applyAction(s, 'p1', { type: 'openStore', propertyId: 'station', managerId: mgr.id }, ctx);
    expect(r2.ok, r2.reason).toBe(true);
    expect(s.company.stores.length).toBe(2);
  });
});

describe('核ミサイルの知らせ', () => {
  const T0 = jstMidnight('2026-12-02') + 10 * 3_600_000;
  const mk = (): MarketState => createMarket({ id: 'm', name: '核の市場', seed: 9, now: T0, settings: { maxCompanies: 3, cityCode: '13101' }, creator: { ownerId: 'u1', companyName: '撃つ亭' } });

  it('着弾が済んだ発射は市場の画面の知らせから消える（向かっている間は警報も知らせも出る）', () => {
    const m = mk();
    expect(joinMarket(m, 'u2', '狙われ亭', T0).ok).toBe(true);
    const a = playerCompany(m, 'u1')!;
    a.state.armory = { doorOpen: false, bombs: [], missiles: 1 };
    const r = launchMissile(m, 'u1', '13', T0);
    expect(r.ok).toBe(true);
    const v1 = strikeView(m, 'u2', T0 + 1000);
    expect(v1.news.length).toBe(1);
    expect(v1.incoming.length).toBe(1);
    // 対象の会社すべてで着弾が済んだ
    const st = m.strikes!.at(-1)!;
    for (const sc of Object.values(st.schedule)) sc.status = 'done';
    const v2 = strikeView(m, 'u2', T0 + 2000);
    expect(v2.news.length).toBe(0);
    expect(v2.incoming.length).toBe(0);
  });

  it('済んだかの判定: 破産した会社の予定は待たない・誰にも当たらない発射は着弾の日数がたてば済み・日数が大きく過ぎたら済み', () => {
    const m = mk();
    expect(joinMarket(m, 'u2', '狙われ亭', T0).ok).toBe(true);
    const a = playerCompany(m, 'u1')!;
    const b = playerCompany(m, 'u2')!;
    const day = 86_400_000;
    const strike = { id: 'ms1', attackerId: a.id, attackerName: a.name, pref: '13', prefName: '東京都', targetCompanyId: '', targetStoreName: '', launchedAt: T0, schedule: { [a.id]: { day: 6, at: 0.5, status: 'done' as const }, [b.id]: { day: 6, at: 0.5, status: 'pending' as const } } };
    expect(strikeLanded(m, strike, T0 + day)).toBe(false);
    b.status = 'bankrupt';
    expect(strikeLanded(m, strike, T0 + day)).toBe(true);
    b.status = 'active';
    expect(strikeLanded(m, strike, T0 + (BALANCE.missile.delayDays + 2) * day)).toBe(true);
    const nobody = { ...strike, schedule: {} };
    expect(strikeLanded(m, nobody, T0 + day)).toBe(false);
    expect(strikeLanded(m, nobody, T0 + BALANCE.missile.delayDays * day)).toBe(true);
  });
});

describe('出店の範囲の同期', () => {
  it('日の確定の返事に、サーバーが決めた出店の範囲が入る（端末はこれを入れる。前は届かず、店内の画面が古い範囲で判定していた）', { timeout: 180_000 }, () => {
    const T0 = jstMidnight('2026-12-02') + 10 * 3_600_000;
    const m = createMarket({ id: 'rg', name: '範囲', seed: 5, now: T0, settings: { maxCompanies: 2, cityCode: '13101' }, creator: { ownerId: 'u1', companyName: '一号店' } });
    const c = playerCompany(m, 'u1')!;
    const t = startDay(m, 'u1', T0, 'tok-range', c.progress.stateVersion);
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    const s = clone(c.state);
    const ctx = makeCtx();
    if (s.phase === 'closed') expect(nextDay(s, ctx).ok).toBe(true);
    s.marketDemand = { ...t.ticket.demand };
    s.tutorial = null;
    // 端末が持っている範囲が古い（または壊れている）ことにする。サーバーは端末の値を使わず、自分の値を返す
    s.company.marketRange = { city: '13101', scope: 'national' };
    expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
    for (let i = 0; i < 40000 && (s.phase as string) !== 'closed'; i++) step(s, 0.25, ctx);
    expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
    const r = commitDay(m, 'u1', T0 + 60_000, t.ticket.token, s);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.range).toEqual(c.state.company.marketRange);
    expect(r.range?.scope).toBe('city');
  });
});
