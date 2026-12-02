// 株式（docs/STOCK_PLAN.md）段階 4: AI の投資家と経済の試験（設計書 16 章のいくつかの場合 × 1・7・30・90 日）。
// 会社の営業は計算せず、会社ごとに決めた利益の推移を日の記録として足していく（株式の経済だけを速く確かめる）。
// 毎日: 0時の同期のあとと同じく理論株価を計算し直し、9〜21 時の 5 回、AI の投資家が注文して成立させる。
import { describe, expect, it } from 'vitest';
import {
  auditStocks,
  createMarket,
  holdingOf,
  jstDateKey,
  jstMidnight,
  placeStockOrder,
  playerCompany,
  runAuction,
  stocksAfterSync,
  stockOp,
  STOCK,
  type HolderId,
  type MarketCompany,
  type MarketState,
} from '../src';

const DAY = 86_400_000;
const START = jstMidnight('2026-11-04');

type Profile = (day: number) => { profit: number; sales: number };
const PROFILES: Record<string, Profile> = {
  都市部の小規模: () => ({ profit: 12_000, sales: 50_000 }),
  地方の小規模: () => ({ profit: 6_000, sales: 28_000 }),
  急成長: (d) => ({ profit: 4_000 + d * 450, sales: 30_000 + d * 1_500 }),
  赤字: () => ({ profit: -8_000, sales: 20_000 }),
  多店舗: () => ({ profit: 60_000, sales: 260_000 }),
};

interface Run {
  m: MarketState;
  names: Record<string, string>;
  /** 成立 1 回ごとの記録 */
  auctions: { day: number; trades: number; buyers: Record<string, Set<string>> }[];
  money: () => number;
}

function setup(): Run {
  const m = createMarket({ id: 'm', name: '経済', seed: 2026, now: START, creator: { ownerId: 'u1', companyName: 'プレイヤー亭' } });
  const ais = m.companies.filter((c) => c.kind === 'ai');
  const names: Record<string, string> = {};
  Object.keys(PROFILES).forEach((k, i) => (names[ais[i]!.id] = k));
  const money = () => m.companies.reduce((a, c) => a + c.state.money, 0) + m.stocks!.investors.reduce((a, iv) => a + iv.cash + iv.reserved, 0) + m.stocks!.orders.filter((o) => o.holder.startsWith('c:') && o.side === 'buy').reduce((a, o) => a + o.escrow, 0);
  return { m, names, auctions: [], money };
}

/** 1 日分の営業の代わり（日の記録を足し、お金を利益の分だけ動かす） */
function businessDay(r: Run, d: number): void {
  const period = jstDateKey(START + d * DAY);
  for (const c of r.m.companies) {
    const p = c.kind === 'player' ? { profit: 15_000, sales: 60_000 } : PROFILES[r.names[c.id]!]!(d);
    c.state.money = Math.max(0, c.state.money + p.profit);
    c.days.push({ gameDate: d, periodId: period, source: c.kind === 'player' ? 'manual' : 'auto', flags: null, netSales: p.sales, operatingProfit: p.profit, finalProfit: p.profit, served: 0, customers: 0, satisfactionSum: 0, satisfactionCount: 0, money: c.state.money, debt: 0, stores: 1 });
    if (c.days.length > 60) c.days.shift();
  }
}

function simulate(r: Run, days: number, from = 0, each?: (d: number) => void): void {
  for (let d = from; d < from + days; d++) {
    businessDay(r, d);
    const t0 = START + (d + 1) * DAY;
    stocksAfterSync(r.m, jstDateKey(t0 - DAY), t0 + 60_000);
    each?.(d);
    for (const h of STOCK.auctionHoursJst) {
      const at = t0 + h * 3_600_000;
      const before = r.money();
      const tradesBefore = r.m.stocks!.trades.length;
      const rep = runAuction(r.m, at)!;
      // 成立の前後で、お金はちょうど手数料の分だけ減る（AI の投資家が新しく出した注文の手数料も含む）
      expect(before - r.money()).toBe(rep.fees);
      const newTrades = r.m.stocks!.trades.slice(tradesBefore);
      const buyers: Record<string, Set<string>> = {};
      for (const t of newTrades) (buyers[t.companyId] ??= new Set()).add(t.buyer);
      r.auctions.push({ day: d, trades: newTrades.length, buyers });
    }
    const problems = auditStocks(r.m.stocks!);
    expect(problems).toEqual([]);
    for (const iv of r.m.stocks!.investors) {
      expect(iv.cash).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(iv.cash)).toBe(true);
    }
  }
}

const ratio = (r: Run, c: MarketCompany) => {
  const l = r.m.stocks!.listings[c.id]!;
  return l.lastPrice / l.theoretical;
};

function summary(r: Run, label: string): string {
  const sm = r.m.stocks!;
  const lines = r.m.companies
    .filter((c) => sm.listings[c.id])
    .map((c) => {
      const l = sm.listings[c.id]!;
      const top = Object.entries(l.holdings).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]!;
      return `${(r.names[c.id] ?? c.name).padEnd(8)} 値段 ${String(l.lastPrice).padStart(6)} 理論 ${String(l.theoretical).padStart(6)} 比 ${(l.lastPrice / l.theoretical).toFixed(2)} 最大株主 ${top[0]} ${((top[1]! / (l.shares - l.treasury)) * 100).toFixed(0)}%${l.controller ? ` 親=${l.controller}` : ''}`;
    });
  const trades = r.auctions.reduce((a, x) => a + x.trades, 0);
  const inv = sm.investors.map((iv) => {
    let worth = iv.cash + iv.reserved;
    for (const l of Object.values(sm.listings)) worth += holdingOf(l, `i:${iv.id}`) * l.lastPrice;
    return `${iv.name} ${Math.round((worth / iv.startCash) * 100)}%`;
  });
  return [`【${label}】約定 ${trades} 件（成立 ${r.auctions.length} 回）`, ...lines, `投資家の資産（最初を100%）: ${inv.join('・')}`].join('\n');
}

describe('AI の投資家と株式の経済（会社の利益の推移を決めて回す）', () => {
  it('1・7・30・90 日: 壊れない（株数・お金・預かり）。値段は理論株価についていき、赤字は下がり、急成長は上がる', () => {
    const r = setup();
    const out: string[] = [];
    let day = 0;
    for (const [n, label] of [
      [1, '1日'],
      [6, '7日'],
      [23, '30日'],
      [60, '90日'],
    ] as const) {
      simulate(r, n, day);
      day += n;
      out.push(summary(r, label));
    }
    console.log(out.join('\n\n'));
    const byName = (k: string) => r.m.companies.find((c) => r.names[c.id] === k)!;
    // 30 日を過ぎると、値段は理論株価の 1/3〜3 倍に収まる
    for (const c of r.m.companies.filter((x) => r.m.stocks!.listings[x.id])) {
      const x = ratio(r, c);
      expect(x).toBeGreaterThan(1 / 3);
      expect(x).toBeLessThan(3);
    }
    // 急成長は多店舗に次いで高く、赤字はいちばん安い
    const price = (k: string) => r.m.stocks!.listings[byName(k).id]!.lastPrice;
    expect(price('急成長')).toBeGreaterThan(price('地方の小規模'));
    expect(price('赤字')).toBeLessThan(price('地方の小規模'));
    expect(price('多店舗')).toBeGreaterThan(price('都市部の小規模'));
    // 市場は動いている（約定がある）が、毎回全員が同じ株を買うことはない
    const trades = r.auctions.reduce((a, x) => a + x.trades, 0);
    expect(trades).toBeGreaterThan(50);
    const crowd = r.auctions.flatMap((a) => Object.values(a.buyers)).filter((s) => s.size >= 6).length;
    expect(crowd).toBeLessThan(r.auctions.length * 0.05);
    // AI の投資家のお金は増やしていない: 全員の資産の合計は、最初の合計を大きく超えない（値上がりの分だけ）
    const sm = r.m.stocks!;
    const start = sm.investors.reduce((a, iv) => a + iv.startCash, 0);
    const cashNow = sm.investors.reduce((a, iv) => a + iv.cash + iv.reserved, 0);
    expect(cashNow).toBeLessThan(start);
  }, 120_000);

  it('市場が動いていない（プレイヤーが 7 日営業していない・注文もない）と、AI の投資家は売買しない', () => {
    const r = setup();
    simulate(r, 3);
    const n = r.m.stocks!.trades.length;
    // プレイヤーの記録を古くする
    const me = playerCompany(r.m, 'u1')!;
    me.days = [];
    const t = START + 40 * DAY;
    for (const h of STOCK.auctionHoursJst) runAuction(r.m, t + h * 3_600_000);
    expect(r.m.stocks!.trades.length).toBe(n);
    expect(r.m.stocks!.orders.filter((o) => o.holder.startsWith('i:'))).toHaveLength(r.m.stocks!.orders.length);
  });

  it('AI の集中投資: 大口投資家は割安な黒字企業を買い集め、50% を超えると子会社にすることがある。高すぎると売る', () => {
    const r = setup();
    simulate(r, 60);
    const sm = r.m.stocks!;
    const whale = sm.investors.find((iv) => iv.kind === 'whale')!;
    const top = Math.max(...Object.values(sm.listings).map((l) => holdingOf(l, `i:${whale.id}`) / (l.shares - l.treasury)));
    console.log(`大口投資家のいちばん大きな持ち分: ${(top * 100).toFixed(1)}%・子会社: ${Object.values(sm.listings).filter((l) => l.controller === `i:${whale.id}`).length}社`);
    expect(top).toBeGreaterThan(0.15);
    expect(whale.log.length).toBeGreaterThan(0);
  }, 120_000);

  it('プレイヤーとの買収競争: プレイヤーが買い集めると、AI の投資家の売りと大口の買いがぶつかる。経営権を持つ者はいつも 1 人まで', () => {
    const r = setup();
    simulate(r, 10);
    const me = playerCompany(r.m, 'u1')!;
    me.state.money = 50_000_000;
    const target = r.m.companies.find((c) => r.names[c.id] === '都市部の小規模')!;
    const my: HolderId = `c:${me.id}`;
    simulate(r, 20, 10, (d) => {
      const l = r.m.stocks!.listings[target.id]!;
      if (r.m.stocks!.orders.some((o) => o.holder === my)) return;
      const t = START + (d + 1) * DAY + 8 * 3_600_000;
      placeStockOrder(r.m, my, { companyId: target.id, side: 'buy', limit: Math.round(l.prevClose * 1.12), qty: 400, days: 1 }, t);
    });
    const l = r.m.stocks!.listings[target.id]!;
    console.log(`プレイヤーの持ち分 ${((holdingOf(l, my) / (l.shares - l.treasury)) * 100).toFixed(1)}%・親 ${l.controller}・値段 ${l.lastPrice}（理論 ${l.theoretical}）`);
    expect(holdingOf(l, my)).toBeGreaterThan(0);
    const over = Object.values(l.holdings).filter((n) => (n ?? 0) * 2 > l.shares - l.treasury);
    expect(over.length).toBeLessThanOrEqual(1);
    expect(auditStocks(r.m.stocks!)).toEqual([]);
  }, 120_000);

  it('大量増資企業: プレイヤーの会社が毎週 20% の新株を出し続けても、株数・お金は合い、AI の投資家のお金は尽きても負にならない。配当も毎週出る', () => {
    const r = setup();
    const me = playerCompany(r.m, 'u1')!;
    me.state.money = 20_000_000;
    simulate(r, 7);
    expect(stockOp(r.m, 'u1', { kind: 'incorporate' }, START + 7 * DAY + 3_600_000, false).ok).toBe(true);
    stockOp(r.m, 'u1', { kind: 'dividend', companyId: me.id, rate: 0.3 }, START + 7 * DAY + 3_600_000, false);
    const l = r.m.stocks!.listings[me.id]!;
    let issued = 0;
    const money0 = me.state.money;
    simulate(r, 56, 7, (d) => {
      const t = START + (d + 1) * DAY + 8 * 3_600_000;
      const res = stockOp(r.m, 'u1', { kind: 'issue', qty: Math.floor(l.shares * 0.2), minPrice: null, days: 3 }, t, false);
      if (res.ok) issued++;
    });
    const sm = r.m.stocks!;
    console.log(`増資 ${issued} 回・発行済み ${l.shares}株・創業者 ${(((l.holdings[`f:${me.id}`] ?? 0) / l.shares) * 100).toFixed(0)}%・値段 ${l.lastPrice}（理論 ${l.theoretical}）・会社のお金 ${money0} → ${me.state.money}・AI の現金 ${sm.investors.map((iv) => Math.round(iv.cash / 10_000)).join(',')}万・配当 ${sm.events.filter((e) => e.kind === 'dividend').length} 回`);
    expect(issued).toBeGreaterThanOrEqual(6);
    expect(l.shares).toBeGreaterThan(10_000);
    expect(auditStocks(sm)).toEqual([]);
    for (const iv of sm.investors) expect(iv.cash).toBeGreaterThanOrEqual(0);
    expect(sm.events.filter((e) => e.kind === 'dividend').length).toBeGreaterThan(5);
  }, 120_000);
});
