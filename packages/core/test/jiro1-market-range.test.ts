// オンライン市場の出店の範囲（じろ1 Q13。オーナーの指示: 市場の街 → 同じ都道府県 → 同じ地方 → 全国。条件はオーナーが承認した案。
// 2026-12-11 からシェアの条件の代わりに直近7日の純売上（全店）: 都道府県 ¥100万・地方 ¥300万・全国 ¥1,000万）
import { describe, expect, it } from 'vitest';
import { createMarket, jstMidnight, marketAction, marketRangeChecks, playerCompany, refreshMarketRange, type CompanyDayReport, type MarketCompany, type MarketState } from '../src';
import { addBot } from './helpers';

const OSAKA = '27100';
const SAKAI = '27140';
const KYOTO = '26100';
const SAPPORO = '01100';
const T0 = jstMidnight('2026-11-04') + 10 * 3_600_000;

function market(): { m: MarketState; me: MarketCompany } {
  const m = createMarket({ id: 'range', name: 'range', seed: 21, now: T0, settings: { cityCode: OSAKA, maxCompanies: 4 }, creator: { ownerId: 'u1', companyName: '一号店' } });
  const me = playerCompany(m, 'u1')!;
  const s = me.state;
  s.money = 50_000_000;
  s.reputation = 4.5;
  s.career.stage = 1;
  return { m, me };
}

/** 会社の日報を days 日分つくる（1日の純売上・営業利益） */
function history(c: MarketCompany, days: number, netSales: number, op: number): void {
  const h: CompanyDayReport[] = [];
  for (let d = 1; d <= days; d++) h.push({ ...(c.state.company.history[0] ?? {}), day: d, netSales, operatingProfit: op } as CompanyDayReport);
  c.state.company.history = h;
}

function open(m: MarketState, me: MarketCompany, propertyId: string, location?: string) {
  const mgr = addBot(me.state, 'cook', 0.6, 9000);
  mgr.profile.employment = 'full';
  return marketAction(m, 'u1', { type: 'openStore', propertyId, managerId: mgr.id, ...(location ? { location } : {}) }, T0);
}

describe('オンライン市場の出店の範囲', () => {
  it('はじめは市場の街の中だけ。同じ都道府県（堺市）には出せない', () => {
    const { m, me } = market();
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange).toEqual({ city: OSAKA, scope: 'city' });
    const r = open(m, me, 'station', SAKAI);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('市場の街');
    expect(open(m, me, 'station', OSAKA).ok).toBe(true);
  });

  it('市場の街に2店以上＋直近7日の純売上が¥100万以上で、同じ都道府県へ広がる（売上が足りなければ広がらない。シェアは見ない）', () => {
    const { m, me } = market();
    expect(open(m, me, 'station').ok).toBe(true);
    m.commonMarketDate = 10;
    // シェアが1位でも、7日で ¥99万8千（1日 ¥142,571）では広がらない
    for (const c of m.companies) history(c, 10, c === me ? 142_571 : 10_000, 1000);
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange!.scope).toBe('city');
    const checks = marketRangeChecks(m, me)!;
    expect(checks.next).toBe('prefecture');
    expect(checks.checks.find((x) => x.key === 'cityStores')!.ok).toBe(true);
    const sales = checks.checks.find((x) => x.key === 'sales')!;
    expect(sales.ok).toBe(false);
    expect(sales.label).toContain('¥1,000,000以上');
    expect(checks.checks.some((x) => (x.key as string) === 'share')).toBe(false);
    // シェアが低くても（ほかの会社がずっと多く売っても）、7日で ¥100万あれば広がる
    for (const c of m.companies) history(c, 10, c === me ? 142_858 : 900_000, 1000);
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange!.scope).toBe('prefecture');
    expect(open(m, me, 'station', SAKAI).ok).toBe(true);
    expect(open(m, me, 'station', KYOTO).ok).toBe(false);
  });

  it('市場の街の物件が満室なら、売上が足りなくても同じ都道府県へ広がる', () => {
    const { m, me } = market();
    // ほかの会社で街の物件を全部埋める
    const others = m.companies.filter((c) => c !== me);
    let i = 0;
    for (const pid of ['station', 'station', 'station', 'residential', 'residential', 'residential', 'roadside', 'roadside']) {
      const c = others[i++ % others.length]!;
      c.state.company.stores.push({ ...c.state.company.stores[0]!, id: `fill${i}`, propertyId: pid, location: OSAKA, snapshot: null });
    }
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange!.scope).toBe('prefecture');
  });

  it('同じ地方は4店以上＋直近7日の純売上¥300万以上＋直近7日が黒字。全国は7店以上＋¥1,000万以上＋直近30日が黒字。一度広がると戻らない', () => {
    const { m, me } = market();
    me.state.company.marketRange = { city: OSAKA, scope: 'prefecture' };
    m.commonMarketDate = 30;
    // 1日 ¥50万 = 7日で ¥350万（地方には足りるが、全国の ¥1,000万には足りない）
    for (const c of m.companies) history(c, 30, c === me ? 500_000 : 10_000, c === me ? 5_000 : -1_000);
    const add = (n: number) => {
      while (me.state.company.stores.length < n) me.state.company.stores.push({ ...me.state.company.stores[0]!, id: `s${me.state.company.stores.length}`, propertyId: 'station', location: SAKAI, snapshot: null });
    };
    add(3);
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange!.scope).toBe('prefecture');
    add(4);
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange!.scope).toBe('region');
    expect(open(m, me, 'roadside', KYOTO).ok).toBe(true);
    expect(open(m, me, 'roadside', SAPPORO).ok).toBe(false);
    add(7);
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange!.scope).toBe('region');
    expect(marketRangeChecks(m, me)!.checks.find((x) => x.key === 'sales')!.ok).toBe(false);
    // 1日 ¥150万 = 7日で ¥1,050万
    for (const c of m.companies) history(c, 30, c === me ? 1_500_000 : 10_000, c === me ? 5_000 : -1_000);
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange!.scope).toBe('national');
    expect(open(m, me, 'roadside', SAPPORO).ok).toBe(true);
    // 売上が下がっても戻らない
    for (const c of m.companies) history(c, 30, c === me ? 1_000 : 90_000, -5_000);
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange!.scope).toBe('national');
  });

  it('赤字のままなら同じ地方へは広がらない', () => {
    const { m, me } = market();
    me.state.company.marketRange = { city: OSAKA, scope: 'prefecture' };
    m.commonMarketDate = 30;
    for (const c of m.companies) history(c, 30, c === me ? 900_000 : 10_000, c === me ? -2_000 : 1_000);
    while (me.state.company.stores.length < 5) me.state.company.stores.push({ ...me.state.company.stores[0]!, id: `s${me.state.company.stores.length}`, propertyId: 'station', location: SAKAI, snapshot: null });
    refreshMarketRange(m, me);
    expect(me.state.company.marketRange!.scope).toBe('prefecture');
    expect(marketRangeChecks(m, me)!.checks.find((x) => x.key === 'profit')!.ok).toBe(false);
  });
});
