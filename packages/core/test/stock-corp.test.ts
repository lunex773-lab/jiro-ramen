// 株式（docs/STOCK_PLAN.md）段階 5〜7: 経営権・配当・経営指導料・新株（親の承認）・自社株買い（取り戻す）・公開買付け・退場の精算・期間の終了
import { describe, expect, it } from 'vitest';
import {
  addDays,
  auditStocks,
  controllerOf,
  createMarket,
  holdingOf,
  joinMarket,
  jstMidnight,
  parentOf,
  placeStockOrder,
  playerCompany,
  retireCompany,
  runAuction,
  stockOp,
  stockView,
  stocksAfterSync,
  weekStartKey,
  type HolderId,
  type Listing,
  type MarketCompany,
  type MarketState,
} from '../src';

// 2026-11-09 は月曜日
const MON = '2026-11-09';
const at = (day: string, h: number, min = 0) => jstMidnight(day) + h * 3_600_000 + min * 60_000;
const T0 = at('2026-11-04', 10);

function mk(maxCompanies = 6) {
  const m = createMarket({ id: 'm', name: '会社の市場', seed: 31, now: T0, settings: { maxCompanies }, creator: { ownerId: 'u1', companyName: '親亭' } });
  const me = playerCompany(m, 'u1')!;
  me.state.money = 30_000_000;
  expect(stockOp(m, 'u1', { kind: 'incorporate' }, T0, false).ok).toBe(true);
  const ml = m.stocks!.listings[me.id]!;
  ml.lastPrice = ml.prevClose = ml.theoretical = 1000;
  m.stocks!.closeDay = '2026-11-04';
  return { m, me, ml, my: `c:${me.id}` as HolderId };
}

const ai = (m: MarketState) => m.companies.filter((c) => c.kind === 'ai' && c.status === 'active')[0]!;
const inv = (l: Listing) => (Object.keys(l.holdings).filter((h) => h.startsWith('i:')) as HolderId[]).sort((a, b) => (l.holdings[b] ?? 0) - (l.holdings[a] ?? 0));
const ok = (r: { ok: boolean; reason?: string }) => {
  if (!r.ok) throw new Error(r.reason);
};
const rec = (period: string, profit: number, sales = profit * 4) => ({ gameDate: 1, periodId: period, source: 'manual' as const, flags: null, netSales: sales, operatingProfit: profit, finalProfit: profit, served: 0, customers: 0, satisfactionSum: 0, satisfactionCount: 0, money: 0, debt: 0, stores: 1 });

/** 前の週（MON の前の月〜日）に毎日 profit の利益があった */
function lastWeek(c: MarketCompany, profit: number, sales = profit + 50_000) {
  for (let i = 1; i <= 7; i++) c.days.push(rec(addDays(MON, -i), profit, sales));
}

describe('経営権と配当の決め方', () => {
  it('独立したプレイヤーの会社は自分で配当を決め、子会社は親が決める（子会社は決められない）', () => {
    const { m, me, ml, my } = mk(7);
    expect(stockView(m, 'u1', T0).corp!.mine!.canSetDividend).toBe(true);
    ok(stockOp(m, 'u1', { kind: 'dividend', companyId: me.id, rate: 0.3 }, T0, false));
    expect(ml.dividendRate).toBe(0.3);
    expect(stockOp(m, 'u1', { kind: 'dividend', companyId: me.id, rate: 0.25 }, T0, false).ok).toBe(false);
    // もう 1 社のプレイヤー（u2）が、自分の会社の株の過半を持つ
    ok(joinMarket(m, 'u2', '大株主亭', T0));
    const p2 = playerCompany(m, 'u2')!;
    ml.holdings = { [`f:${me.id}`]: 4000, [`c:${p2.id}`]: 6000 };
    ml.controller = controllerOf(ml);
    expect(parentOf(ml)).toBe(`c:${p2.id}`);
    expect(stockOp(m, 'u1', { kind: 'dividend', companyId: me.id, rate: 0.5 }, T0, false).ok).toBe(false);
    ok(stockOp(m, 'u2', { kind: 'dividend', companyId: me.id, rate: 0.5 }, T0, false));
    expect(ml.dividendRate).toBe(0.5);
    expect(stockView(m, 'u2', T0).corp!.subsidiaries.map((x) => x.companyId)).toEqual([me.id]);
    void my;
  });

  it('AI の子会社の戦略は親だけが決められる。AI 企業（独立）の配当は 30%', () => {
    const { m, my } = mk();
    const a = ai(m);
    const l = m.stocks!.listings[a.id]!;
    expect(l.dividendRate).toBe(0.3);
    expect(stockOp(m, 'u1', { kind: 'strategy', companyId: a.id, strategy: 'premium' }, T0, false).ok).toBe(false);
    l.holdings = { [`h:${a.id}`]: 3500, [my]: 6500 };
    l.controller = controllerOf(l);
    ok(stockOp(m, 'u1', { kind: 'strategy', companyId: a.id, strategy: 'premium' }, T0, false));
    expect(a.strategy).toBe('premium');
  });
});

describe('毎週の配当と経営指導料（月曜0時）', () => {
  it('配当: 前の週の最終利益 × 割合を株主に。創業者の分は会社に残す。同じ週は二度払わない', () => {
    const { m, me, ml } = mk();
    const [i1] = inv(m.stocks!.listings[ai(m).id]!);
    // 創業者 8,000・投資家 2,000
    ml.holdings = { [`f:${me.id}`]: 8000, [i1!]: 2000 };
    ml.controller = controllerOf(ml);
    ml.dividendRate = 0.5;
    lastWeek(me, 200_000);
    m.stocks!.paidWeek = addDays(weekStartKey(at(MON, 0, 5)), -14);
    const iv = m.stocks!.investors.find((x) => `i:${x.id}` === i1)!;
    const cash0 = iv.cash;
    const money0 = me.state.money;
    stocksAfterSync(m, addDays(MON, -1), at(MON, 0, 5));
    // 週の最終利益 140 万円 × 50% = 70 万円 → 1株 70 円。投資家 2,000株 = 14 万円。創業者の分は払わない
    expect(iv.cash - cash0).toBe(140_000);
    expect(money0 - me.state.money).toBe(140_000);
    const ev = m.stocks!.events.find((e) => e.kind === 'dividend')!;
    expect(ev.text).toContain('創業者の分');
    // 同じ週は二度払わない
    m.stocks!.valuedPeriod = null;
    stocksAfterSync(m, addDays(MON, -1), at(MON, 0, 30));
    expect(iv.cash - cash0).toBe(140_000);
  });

  it('現金が少なければ、払ったあとに 100 万円残る分までに減らす。赤字の週は払わない', () => {
    const { m, me, ml } = mk();
    const [i1] = inv(m.stocks!.listings[ai(m).id]!);
    ml.holdings = { [`f:${me.id}`]: 5000, [i1!]: 5000 };
    ml.controller = controllerOf(ml);
    ml.dividendRate = 0.7;
    lastWeek(me, 1_000_000);
    me.state.money = 1_300_000;
    m.stocks!.paidWeek = addDays(weekStartKey(at(MON, 0, 5)), -14);
    stocksAfterSync(m, addDays(MON, -1), at(MON, 0, 5));
    // 払えるのは 30 万円 → 1株 30 円 → 投資家に 15 万円
    expect(me.state.money).toBe(1_150_000);
  });

  it('経営指導料: 子会社は週の営業利益の 10% を親へ（配当の前）', () => {
    const { m, me, ml } = mk(7);
    ok(joinMarket(m, 'u2', '親会社', T0));
    const p2 = playerCompany(m, 'u2')!;
    ml.holdings = { [`f:${me.id}`]: 4000, [`c:${p2.id}`]: 6000 };
    ml.controller = controllerOf(ml);
    ml.dividendRate = 0;
    lastWeek(me, 100_000);
    m.stocks!.paidWeek = addDays(weekStartKey(at(MON, 0, 5)), -14);
    const a0 = me.state.money;
    const b0 = p2.state.money;
    stocksAfterSync(m, addDays(MON, -1), at(MON, 0, 5));
    expect(a0 - me.state.money).toBe(70_000);
    expect(p2.state.money - b0).toBe(70_000);
    expect(m.stocks!.events.some((e) => e.kind === 'mgmtFee')).toBe(true);
  });
});

describe('新株の発行', () => {
  it('独立: 20% まで・売れた分だけ株を作り、代金は会社へ。7 日に 1 回', () => {
    const { m, me, ml } = mk();
    expect(stockOp(m, 'u1', { kind: 'issue', qty: 2001, minPrice: null, days: 1 }, T0, false).ok).toBe(false);
    ok(stockOp(m, 'u1', { kind: 'issue', qty: 1000, minPrice: 950, days: 1 }, T0, false));
    expect(stockOp(m, 'u1', { kind: 'issue', qty: 10, minPrice: null, days: 1 }, T0, false).ok).toBe(false);
    // AI の投資家が 600 株を買う
    const [i1] = inv(m.stocks!.listings[ai(m).id]!);
    ok(placeStockOrder(m, i1!, { companyId: me.id, side: 'buy', limit: 1000, qty: 600 }, T0));
    const money0 = me.state.money;
    runAuction(m, at('2026-11-04', 12), { investors: false });
    expect(ml.shares).toBe(10_600);
    expect(ml.holdings[i1!]).toBe(600);
    // 650 円〜1,000 円のどれかで成立し、代金 − 手数料が会社へ
    const tr = m.stocks!.trades.at(-1)!;
    expect(me.state.money - money0).toBe(600 * tr.price - Math.max(100, Math.ceil(600 * tr.price * 0.005)));
    // 期限（その日の 21 時）で残りは発行しない
    runAuction(m, at('2026-11-04', 21), { investors: false });
    expect(ml.shares).toBe(10_600);
    expect(m.stocks!.events.some((e) => e.kind === 'issue' && e.text.includes('600株'))).toBe(true);
    expect(auditStocks(m.stocks!)).toEqual([]);
    // 7 日たつまで次は出せない
    expect(stockOp(m, 'u1', { kind: 'issue', qty: 10, minPrice: null, days: 1 }, at('2026-11-10', 10), false).ok).toBe(false);
    ok(stockOp(m, 'u1', { kind: 'issue', qty: 10, minPrice: null, days: 1 }, at('2026-11-11', 11), false));
  });

  it('子会社: 親がプレイヤーなら承認待ち（承認・断る）。AI の親は理論株価の 90% 以上なら承認', () => {
    const { m, me, ml } = mk(7);
    ok(joinMarket(m, 'u2', '親会社', T0));
    const p2 = playerCompany(m, 'u2')!;
    ml.holdings = { [`f:${me.id}`]: 4000, [`c:${p2.id}`]: 6000 };
    ml.controller = controllerOf(ml);
    ok(stockOp(m, 'u1', { kind: 'issue', qty: 500, minPrice: 1000, days: 2 }, T0, false));
    expect(m.stocks!.orders.some((o) => o.purpose === 'issue')).toBe(false);
    const req = stockView(m, 'u2', T0).corp!.approvals[0]!;
    expect(req.qty).toBe(500);
    // 子会社自身は承認できない
    expect(stockOp(m, 'u1', { kind: 'approveIssue', requestId: req.id, approve: true }, T0, false).ok).toBe(false);
    ok(stockOp(m, 'u2', { kind: 'approveIssue', requestId: req.id, approve: true }, T0, false));
    expect(m.stocks!.orders.some((o) => o.purpose === 'issue' && o.companyId === me.id)).toBe(true);
    // AI の親（大口投資家）
    const { m: m2, me: me2, ml: ml2 } = mk();
    ml2.holdings = { [`f:${me2.id}`]: 4000, 'i:i5': 6000 };
    ml2.controller = controllerOf(ml2);
    expect(stockOp(m2, 'u1', { kind: 'issue', qty: 500, minPrice: 800, days: 1 }, T0, false).ok).toBe(false);
    ok(stockOp(m2, 'u1', { kind: 'issue', qty: 500, minPrice: 950, days: 1 }, T0, false));
  });
});

describe('自社株買いで経営権を取り戻す', () => {
  it('親が売りに出した株を自社株買いで買うと、親が 50% 以下になり独立に戻る', () => {
    const { m, me, ml, my } = mk();
    const [i1, i2] = inv(m.stocks!.listings[ai(m).id]!);
    // 大口投資家（AI）が 5,100 株を持つ子会社
    ml.holdings = { [`f:${me.id}`]: 4000, [i1!]: 5100, [i2!]: 900 };
    ml.controller = controllerOf(ml);
    expect(stockView(m, 'u1', T0).corp!.mine!.needApproval).toBe(false);
    expect(parentOf(ml)).toBe(i1);
    // 使えるお金の上限（現金 − 借金 の 50%）
    expect(stockOp(m, 'u1', { kind: 'buyback', qty: 30_000, limit: 1000, days: 1 }, T0, false).ok).toBe(false);
    ok(placeStockOrder(m, i1!, { companyId: me.id, side: 'sell', limit: 1000, qty: 300 }, T0));
    ok(stockOp(m, 'u1', { kind: 'buyback', qty: 300, limit: 1000, days: 1 }, T0, false));
    const r = runAuction(m, at('2026-11-04', 12), { investors: false })!;
    expect(ml.treasury).toBe(300);
    expect(holdingOf(ml, my)).toBe(0);
    expect(ml.holdings[i1!]).toBe(4800);
    // 4,800 × 2 = 9,600 < 9,700（議決権のある株）→ 誰も 50% を超えない → 独立
    expect(ml.controller).toBeNull();
    expect(r.controlChanges[0]).toMatchObject({ companyId: me.id, from: i1, to: null });
    expect(m.stocks!.events.some((e) => e.kind === 'control' && e.text.includes('独立'))).toBe(true);
    expect(auditStocks(m.stocks!)).toEqual([]);
  });
});

describe('公開買付け（TOB）', () => {
  it('1.1 倍以上で出し、AI の投資家・創業家が応募し、多ければ按分。過半を取れば子会社。預かりの残りは返す', () => {
    const { m, me, my } = mk();
    const a = ai(m);
    const l = m.stocks!.listings[a.id]!;
    l.lastPrice = l.prevClose = 100;
    l.theoretical = 100;
    expect(stockOp(m, 'u1', { kind: 'tob', companyId: a.id, price: 109, qty: 6000, days: 1 }, T0, false).ok).toBe(false);
    const money0 = me.state.money;
    ok(stockOp(m, 'u1', { kind: 'tob', companyId: a.id, price: 140, qty: 6000, days: 1 }, T0, false));
    expect(me.state.money).toBeLessThan(money0);
    expect(stockOp(m, 'u1', { kind: 'tob', companyId: a.id, price: 150, qty: 1, days: 1 }, T0, false).ok).toBe(false);
    // 140 円 ≥ 理論株価 100 × 1.3 → 創業家も応募。全部で 10,000 株の応募 → 6,000 株に按分
    runAuction(m, at('2026-11-04', 21), { investors: false });
    expect(holdingOf(l, my)).toBe(6000);
    expect(parentOf(l)).toBe(my);
    expect(m.stocks!.tobs).toHaveLength(0);
    expect(auditStocks(m.stocks!)).toEqual([]);
    const cost = 6000 * 140 + Math.ceil(6000 * 140 * 0.005);
    expect(money0 - me.state.money).toBe(cost);
    expect(m.stocks!.events.some((e) => e.kind === 'tob' && e.text.includes('6,000株'))).toBe(true);
  });

  it('プレイヤーの会社は画面で応募する。子会社は親に TOB を出せない', () => {
    const { m, me, my } = mk(7);
    ok(joinMarket(m, 'u2', '買い手', T0));
    const p2 = playerCompany(m, 'u2')!;
    p2.state.money = 30_000_000;
    const a = ai(m);
    const l = m.stocks!.listings[a.id]!;
    l.lastPrice = l.prevClose = l.theoretical = 100;
    // 自分の会社（u1）が AI 企業の株を 500 株持つ
    const [i1] = inv(l);
    l.holdings[i1!]! -= 500;
    l.holdings[my] = 500;
    ok(stockOp(m, 'u2', { kind: 'tob', companyId: a.id, price: 115, qty: 400, days: 2 }, T0, false));
    const tob = stockView(m, 'u1', T0).corp!.tobs[0]!;
    expect(tob.myFree).toBe(500);
    ok(stockOp(m, 'u1', { kind: 'tender', tobId: tob.id, qty: 500 }, T0, false));
    runAuction(m, at('2026-11-05', 21), { investors: false });
    // 理論株価 100 < 115 なので AI の投資家も応募 → 按分。自分の会社の 500 株のうち一部が売れた
    expect(holdingOf(l, my)).toBeLessThan(500);
    expect(holdingOf(l, `c:${p2.id}`)).toBe(400);
    // 子会社 → 親への TOB は断る
    const ml = m.stocks!.listings[me.id]!;
    ml.holdings = { [`f:${me.id}`]: 4000, [`c:${p2.id}`]: 6000 };
    ml.controller = controllerOf(ml);
    expect(stockOp(m, 'u1', { kind: 'tob', companyId: p2.id, price: 1000, qty: 1, days: 1 }, T0, false).ok).toBe(false);
  });
});

describe('会社が市場からいなくなるとき', () => {
  it('引退: その会社の株は時価で精算し、持っていた他社株は発行した会社が買い取る', () => {
    const { m, me, ml, my } = mk();
    const a = ai(m);
    const l = m.stocks!.listings[a.id]!;
    l.lastPrice = 100;
    const [i1] = inv(l);
    l.holdings[i1!]! -= 1000;
    l.holdings[my] = 1000;
    ml.holdings = { [`f:${me.id}`]: 9000, [i1!]: 1000 };
    ml.controller = controllerOf(ml);
    const iv = m.stocks!.investors.find((x) => `i:${x.id}` === i1)!;
    const ivCash = iv.cash;
    const aiMoney = a.state.money;
    ok(retireCompany(m, 'u1', T0));
    // 自分の会社の株: 投資家の 1,000 株を 1,000 円で → 100 万円
    expect(iv.cash - ivCash).toBe(1_000_000);
    expect(ml.delisted).toBe('settled');
    // 持っていた AI 企業の株 1,000 株は、AI 企業が 100 円で買い取り自己株式に
    expect(l.treasury).toBe(1000);
    expect(holdingOf(l, my)).toBe(0);
    expect(aiMoney - a.state.money).toBe(100_000);
    expect(auditStocks(m.stocks!)).toEqual([]);
  });

  it('破産: 株は紙くず、持っていた他社株はお金なしで自己株式に', () => {
    const { m, me, my } = mk();
    const a = ai(m);
    const l = m.stocks!.listings[a.id]!;
    const [i1] = inv(l);
    l.holdings[i1!]! -= 1000;
    l.holdings[my] = 1000;
    const aiMoney = a.state.money;
    me.status = 'bankrupt';
    stocksAfterSync(m, '2026-11-04', at('2026-11-05', 0, 5));
    expect(m.stocks!.listings[me.id]!.delisted).toBe('bankrupt');
    expect(l.treasury).toBe(1000);
    expect(a.state.money).toBe(aiMoney);
  });

  it('AI 企業の入れ替えは、ほかの会社が株を持っていない AI 企業から', () => {
    const { m, my } = mk(6);
    const ais = m.companies.filter((c) => c.kind === 'ai');
    // いちばんシェアが小さい会社にも株主（自分の会社）を付ける → それ以外が入れ替わる
    for (const c of ais.slice(0, 4)) {
      const l = m.stocks!.listings[c.id]!;
      const [i1] = inv(l);
      l.holdings[i1!]! -= 10;
      l.holdings[my] = 10;
    }
    ok(joinMarket(m, 'u2', '新しい会社', T0));
    const gone = m.companies.filter((c) => c.kind === 'ai' && c.status === 'retired');
    expect(gone.map((c) => c.id)).toEqual([ais[4]!.id]);
  });

  it('競争期間が終わると、すべて精算して株式市場を閉じる（もう注文できない）', () => {
    const { m } = mk();
    m.settings.endsAt = at('2026-11-05', 0);
    stocksAfterSync(m, '2026-11-04', at('2026-11-05', 0, 5));
    expect(m.stocks!.closed).toBe(true);
    for (const l of Object.values(m.stocks!.listings)) expect(l.delisted).toBeTruthy();
    expect(auditStocks(m.stocks!)).toEqual([]);
    const a = ai(m);
    expect(stockOp(m, 'u1', { kind: 'order', companyId: a.id, side: 'buy', limit: 100, qty: 1, days: 1 }, at('2026-11-05', 10), false).ok).toBe(false);
  });
});
