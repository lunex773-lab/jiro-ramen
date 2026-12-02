// 株式（docs/STOCK_PLAN.md）段階 2: 株主・株数・経営権・希薄化・株式会社化・AI 企業の上場・理論株価・古い市場への追加
import { describe, expect, it } from 'vitest';
import {
  STOCK,
  auditListing,
  auditStocks,
  autoPlayDay,
  commitDay,
  controllerOf,
  createMarket,
  dilution,
  enterpriseValue,
  ensureStocks,
  finishSync,
  holdingsValue,
  incorporate,
  incorporateProblem,
  issueTo,
  jstMidnight,
  moveShares,
  nextAuctionAt,
  parentOf,
  perOf,
  playerCompany,
  priceFromValue,
  ratioOf,
  runSync,
  startDay,
  stockView,
  stocksAfterSync,
  toTreasury,
  valuation,
  votingShares,
  type GameState,
  type HolderId,
  type Listing,
  type MarketState,
} from '../src';
import { clone } from './helpers';

const P0 = '2026-11-04';
const at = (day: string, h: number, min = 0) => jstMidnight(day) + h * 3_600_000 + min * 60_000;
const T0 = at(P0, 10);
const mk = (settings = {}): MarketState => createMarket({ id: 'm', name: '株の市場', seed: 7, now: T0, settings, creator: { ownerId: 'u1', companyName: '株式亭' } });

const listing = (holdings: Partial<Record<HolderId, number>>, treasury = 0): Listing => {
  const shares = Object.values(holdings).reduce<number>((a, b) => a + (b ?? 0), 0) + treasury;
  const l: Listing = { companyId: 'x', shares, treasury, holdings, lastPrice: 100, prevClose: 100, theoretical: 100, value: 0, per: 10, dividendRate: 0, controller: null, listedAt: 0, lastIssueAt: null };
  l.controller = controllerOf(l);
  return l;
};

let tok = 0;
function fastDay(m: MarketState, owner: string, now: number, tamper?: (s: GameState) => void) {
  const c = playerCompany(m, owner)!;
  const t = startDay(m, owner, now, `t${++tok}`, c.progress.stateVersion);
  if (!t.ok) throw new Error(t.reason);
  const s = clone(c.state);
  autoPlayDay(s, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
  tamper?.(s);
  return commitDay(m, owner, now + 60_000, t.ticket.token, s);
}

function syncAll(m: MarketState, now: number) {
  for (;;) {
    const r = runSync(m, now);
    if (r.status === 'more') continue;
    if (r.status === 'ranking') {
      finishSync(m, now);
      return r.periodId;
    }
    return null;
  }
}

describe('経営権（50% 超・整数で判定）', () => {
  it('49% と 50% ちょうどでは持たず、50% を 1 株でも超えると持つ', () => {
    expect(controllerOf(listing({ 'c:a': 4900, 'i:i1': 5100 }))).toBe('i:i1');
    expect(controllerOf(listing({ 'c:a': 4900, 'i:i1': 4900, 'i:i2': 200 }))).toBeNull();
    expect(controllerOf(listing({ 'c:a': 5000, 'i:i1': 5000 }))).toBeNull();
    expect(controllerOf(listing({ 'c:a': 5001, 'i:i1': 4999 }))).toBe('c:a');
  });
  it('自己株式は議決権に数えない（自社株買いで割合が上がる）', () => {
    const l = listing({ 'c:a': 4900, 'i:i1': 4800 }, 300);
    expect(votingShares(l)).toBe(9700);
    expect(controllerOf(l)).toBe('c:a');
    expect(ratioOf(l, 'c:a')).toBeCloseTo(4900 / 9700);
  });
  it('どんな持ち方でも、経営権を持つ者は 1 人まで', () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let k = 0; k < 2000; k++) {
      const h: Partial<Record<HolderId, number>> = {};
      for (let i = 0; i < 1 + Math.floor(rnd() * 6); i++) h[`i:i${i}`] = 1 + Math.floor(rnd() * 5000);
      const l = listing(h, Math.floor(rnd() * 300));
      const total = votingShares(l);
      const over = Object.values(h).filter((n) => (n ?? 0) * 2 > total);
      expect(over.length).toBeLessThanOrEqual(1);
      expect(controllerOf(l) !== null).toBe(over.length === 1);
    }
  });
  it('創業者・創業家が持てば独立、会社・投資家が持てば子会社（親）', () => {
    const own = listing({ 'f:x': 6000, 'i:i1': 4000 });
    expect(parentOf(own)).toBeNull();
    const fam = listing({ 'h:x': 6000, 'i:i1': 4000 });
    expect(parentOf(fam)).toBeNull();
    const sub = listing({ 'f:x': 4000, 'c:p': 6000 });
    expect(parentOf(sub)).toBe('c:p');
  });
});

describe('株の移動・新株・自己株式', () => {
  it('株数の合計は発行済みと合い、足りない株は動かせない', () => {
    const l = listing({ 'f:x': 10_000 });
    moveShares(l, 'f:x', 'c:b', 1234);
    issueTo(l, 'i:i1', 500);
    toTreasury(l, 'c:b', 34);
    l.controller = controllerOf(l);
    expect(auditListing(l)).toEqual([]);
    expect(l.shares).toBe(10_500);
    expect(l.treasury).toBe(34);
    expect(() => moveShares(l, 'c:b', 'i:i2', 5000)).toThrow();
    expect(() => moveShares(l, 'c:b', 'i:i2', 1.5)).toThrow();
    expect(() => toTreasury(l, 'i:i9' as HolderId, 1)).toThrow();
    // 全部動かした株主は消える
    moveShares(l, 'c:b', 'i:i2', 1200);
    expect(l.holdings['c:b']).toBeUndefined();
  });
  it('希薄化: 10,000 株に 2,000 株を足すと創業者は約 83%、買った人は約 17%', () => {
    const l = listing({ 'f:x': 10_000 });
    const d = dilution(l, 2000, 'i:i1');
    expect(d.sharesAfter).toBe(12_000);
    const f = d.lines.find((x) => x.holder === 'f:x')!;
    expect(f.before).toBe(1);
    expect(f.after).toBeCloseTo(10_000 / 12_000);
    expect(d.lines.find((x) => x.holder === 'i:i1')!.after).toBeCloseTo(2000 / 12_000);
  });
  it('整合の確認が、合計の食い違い・経営権の記録の食い違いを見つける', () => {
    const l = listing({ 'f:x': 10_000 });
    l.holdings['f:x'] = 9_999;
    expect(auditListing(l).join()).toContain('≠ 発行済み');
    const l2 = listing({ 'f:x': 10_000 });
    l2.controller = null;
    expect(auditListing(l2).join()).toContain('経営権');
  });
});

describe('AI 企業の上場と AI の投資家', () => {
  it('市場を作ると AI 企業は上場し、創業家 35%・投資家 65%。誰も経営権を持たない（独立）', () => {
    const m = mk();
    const sm = m.stocks!;
    const ais = m.companies.filter((c) => c.kind === 'ai');
    expect(Object.keys(sm.listings).sort()).toEqual(ais.map((c) => c.id).sort());
    for (const c of ais) {
      const l = sm.listings[c.id]!;
      expect(l.shares).toBe(STOCK.shares);
      expect(l.holdings[`h:${c.id}`]).toBe(3500);
      const inv = Object.entries(l.holdings).filter(([h]) => h.startsWith('i:')).reduce((a, [, n]) => a + (n ?? 0), 0);
      expect(inv).toBe(6500);
      expect(l.controller).toBeNull();
      expect(l.lastPrice).toBe(l.theoretical);
      expect(l.lastPrice).toBeGreaterThanOrEqual(1);
    }
    expect(auditStocks(sm)).toEqual([]);
    expect(sm.investors).toHaveLength(7);
    expect(new Set(sm.investors.map((i) => i.kind)).size).toBe(7);
  });
  it('投資家の最初のお金は、AI 企業 1 社あたり 1,000 万円を持ち分で分けたもの（増やさない）', () => {
    const m = mk();
    const sm = m.stocks!;
    const total = sm.investors.reduce((a, iv) => a + iv.cash, 0);
    expect(Math.abs(total - 5 * 10_000_000)).toBeLessThanOrEqual(10);
    for (const iv of sm.investors) {
      let expectCash = 0;
      let worth = 0;
      for (const l of Object.values(sm.listings)) {
        const n = l.holdings[`i:${iv.id}`] ?? 0;
        expectCash += (10_000_000 * n) / 6500;
        worth += n * l.lastPrice;
      }
      expect(Math.abs(iv.cash - expectCash)).toBeLessThanOrEqual(5);
      expect(iv.startCash).toBe(iv.cash + worth);
    }
  });

  it('版 1 の市場の投資家には、1,000 万円の分を足す（一度だけ）', () => {
    const m = mk();
    const sm = m.stocks!;
    sm.schema = 1;
    for (const iv of sm.investors) iv.cash = iv.startCash = 1000;
    expect(ensureStocks(m, T0)).toBe(true);
    expect(sm.schema).toBe(3);
    const total = sm.investors.reduce((a, iv) => a + iv.cash, 0);
    expect(Math.abs(total - 7000 - 5 * 10_000_000)).toBeLessThanOrEqual(10);
    expect(ensureStocks(m, T0)).toBe(false);
  });
  it('投資家の持ち分は会社ごとに少しずつ違う（同じ種なら同じ）', () => {
    const a = mk();
    const b = mk();
    const ls = Object.values(a.stocks!.listings);
    expect(JSON.stringify(a.stocks!.listings)).toBe(JSON.stringify(b.stocks!.listings));
    expect(JSON.stringify(ls[0]!.holdings)).not.toBe(JSON.stringify({ ...ls[1]!.holdings }));
  });
  it('古い市場（株式がない）には、読み込んだときに足す。二度目は何もしない', () => {
    const m = mk();
    delete m.stocks;
    expect(ensureStocks(m, T0)).toBe(true);
    expect(Object.keys(m.stocks!.listings)).toHaveLength(5);
    expect(ensureStocks(m, T0)).toBe(false);
  });
  it('AI のない市場では、投資家はいてもお金も株もない', () => {
    const m = mk({ aiFill: false });
    expect(Object.keys(m.stocks!.listings)).toHaveLength(0);
    expect(m.stocks!.investors.every((i) => i.cash === 0)).toBe(true);
  });
});

describe('株式会社化（企業価値 1,000 万円以上）', () => {
  it('届かなければ断り、届けば創業者が 10,000 株をすべて持つ。二度はできない', () => {
    const m = mk();
    const me = playerCompany(m, 'u1')!;
    expect(incorporateProblem(m, me)).toContain('企業価値');
    expect(incorporate(m, me, T0).ok).toBe(false);
    me.state.money = 12_000_000;
    expect(incorporateProblem(m, me)).toBeNull();
    const r = incorporate(m, me, T0);
    expect(r.ok).toBe(true);
    const l = m.stocks!.listings[me.id]!;
    expect(l.holdings).toEqual({ [`f:${me.id}`]: 10_000 });
    expect(l.controller).toBe(`f:${me.id}`);
    expect(parentOf(l)).toBeNull();
    // 純資産 1,200 万円超なので、1 株は 960 円以上（下限は純資産の 0.8 倍）
    expect(l.lastPrice).toBeGreaterThanOrEqual(Math.round((enterpriseValue(me.state) * 0.8) / 10_000));
    expect(incorporate(m, me, T0).ok).toBe(false);
    expect(m.stocks!.events.at(-1)!.kind).toBe('incorporate');
    expect(auditStocks(m.stocks!)).toEqual([]);
  });
});

describe('理論株価', () => {
  it('まだ営業していない会社は、純資産の 0.8 倍と純現金の大きい方', () => {
    const m = mk();
    const c = m.companies.find((x) => x.kind === 'ai')!;
    const v = valuation(m, c);
    expect(v.annual).toBe(0);
    expect(v.value).toBe(Math.max(v.floor, v.netCash));
    expect(v.value).toBeGreaterThan(0);
  });
  it('黒字が続くと利益で決まり、売上が伸びると PER が上がる（5〜20）', () => {
    const m = mk();
    const c = m.companies.find((x) => x.kind === 'ai')!;
    const rec = (i: number, sales: number, profit: number) => ({ gameDate: i, periodId: P0, source: 'auto' as const, flags: null, netSales: sales, operatingProfit: profit, finalProfit: profit, served: 0, customers: 0, satisfactionSum: 0, satisfactionCount: 0, money: 0, debt: 0, stores: 1 });
    c.days = Array.from({ length: 28 }, (_, i) => rec(i + 1, 40_000, 10_000));
    expect(perOf(c)).toBe(10);
    const v = valuation(m, c);
    expect(v.annual).toBe(3_650_000);
    expect(v.value).toBe(Math.max(v.floor, 36_500_000 + v.netCash));
    c.days = Array.from({ length: 28 }, (_, i) => rec(i + 1, i < 14 ? 40_000 : 60_000, 10_000));
    expect(perOf(c)).toBe(20);
    c.days = Array.from({ length: 28 }, (_, i) => rec(i + 1, i < 14 ? 60_000 : 20_000, 10_000));
    expect(perOf(c)).toBe(5);
  });
  it('赤字・借金の多い会社でも 0 除算や負の値段にならない（最低 1 円）', () => {
    const m = mk();
    const c = m.companies.find((x) => x.kind === 'ai')!;
    c.days = Array.from({ length: 28 }, (_, i) => ({ gameDate: i, periodId: P0, source: 'auto' as const, flags: null, netSales: 10_000, operatingProfit: -50_000, finalProfit: -50_000, served: 0, customers: 0, satisfactionSum: 0, satisfactionCount: 0, money: 0, debt: 0, stores: 1 }));
    c.state.loans.push({ id: 'L', principal: 9_000_000, remaining: 9_000_000, rate: 0, dailyPayment: 0, takenDay: 1 } as unknown as GameState['loans'][number]);
    const v = valuation(m, c);
    expect(Number.isFinite(v.value)).toBe(true);
    expect(priceFromValue(v.value, { shares: 10_000, treasury: 0 })).toBe(1);
    expect(priceFromValue(5_000, { shares: 10_000, treasury: 10_000 - 1 })).toBe(5000);
  });
  it('持っている他社株は、最後の値段と理論株価の低い方で数える', () => {
    const m = mk();
    const me = playerCompany(m, 'u1')!;
    const ai = Object.values(m.stocks!.listings)[0]!;
    moveShares(ai, Object.keys(ai.holdings).find((h) => h.startsWith('i:')) as HolderId, `c:${me.id}`, 100);
    ai.lastPrice = 500;
    ai.theoretical = 300;
    expect(holdingsValue(m.stocks, me.id)).toBe(30_000);
    ai.lastPrice = 200;
    expect(holdingsValue(m.stocks, me.id)).toBe(20_000);
  });
  it('0時の同期のあと、理論株価を計算し直し、値段を次の日の基準にする。同じ期間で二度しない', () => {
    const m = mk();
    fastDay(m, 'u1', T0);
    const l = Object.values(m.stocks!.listings)[0]!;
    l.lastPrice = 777;
    const period = syncAll(m, at('2026-11-05', 0, 1));
    expect(period).toBe(P0);
    expect(m.stocks!.valuedPeriod).toBe(P0);
    expect(l.prevClose).toBe(777);
    l.lastPrice = 888;
    expect(stocksAfterSync(m, P0, at('2026-11-05', 0, 2))).toBe(false);
    expect(l.prevClose).toBe(777);
  });
  it('破産した会社の株は紙くず（記録は残る）', () => {
    const m = mk();
    const c = m.companies.find((x) => x.kind === 'ai')!;
    c.status = 'bankrupt';
    stocksAfterSync(m, P0, T0);
    const l = m.stocks!.listings[c.id]!;
    expect(l.delisted).toBe('bankrupt');
    expect(m.stocks!.events.at(-1)!.kind).toBe('delist');
    const v = stockView(m, 'u1', T0).lines.find((x) => x.id === c.id)!;
    expect(v.price).toBe(0);
    expect(v.cap).toBe(0);
  });
});

describe('売買の時刻と、端末に渡す様子', () => {
  it('次の成立の時刻は日本時間の 9・12・15・18・21 時', () => {
    expect(nextAuctionAt(at(P0, 8, 59))).toBe(at(P0, 9));
    expect(nextAuctionAt(at(P0, 9))).toBe(at(P0, 12));
    expect(nextAuctionAt(at(P0, 20, 30))).toBe(at(P0, 21));
    expect(nextAuctionAt(at(P0, 21))).toBe(at('2026-11-05', 9));
    expect(nextAuctionAt(at(P0, 23, 59))).toBe(at('2026-11-05', 9));
    expect(nextAuctionAt(at(P0, 0, 0))).toBe(at(P0, 9));
  });
  it('自分の会社の株式会社化の条件と、銘柄の一覧（時価総額の順）', () => {
    const m = mk();
    const v = stockView(m, 'u1', T0);
    expect(v.me!.listed).toBe(false);
    expect(v.me!.canIncorporate).toBe(false);
    expect(v.me!.need).toBe(10_000_000);
    expect(v.lines).toHaveLength(5);
    for (let i = 1; i < v.lines.length; i++) expect(v.lines[i - 1]!.cap).toBeGreaterThanOrEqual(v.lines[i]!.cap);
    expect(v.lines[0]!.top[0]!.name).toContain('創業家');
    expect(v.investors).toHaveLength(7);
    // 本文は小さい（無料枠・通信量）
    expect(JSON.stringify(v).length).toBeLessThan(8000);
  });
});
