// 統合修正 v2.0 PHASE 5（VIP-001〜003。オーナーの判断 Q11・Q13・Q15）:
//   探偵の調査（LEVEL 1 ¥1億・2 ¥5億・3 ¥20億・4 ¥100億。安いほど粗く、高いほど正確）・報告の保存と鮮度・
//   店の秘匿（1 店 × 1 日 ¥5,000万・1〜90 日・延長・期限で自動で外れる。LEVEL 1〜3 と公開の情報から消え、LEVEL 4 は「秘匿中」の印つき）
import { describe, expect, it } from 'vitest';
import {
  bankOp,
  createMarket,
  hiddenStoreIds,
  INTEL,
  intelBand,
  intelCountBand,
  intelCountSpread,
  intelOp,
  intelSpread,
  joinMarket,
  jstMidnight,
  marketView,
  parseIntelOp,
  playerCompany,
  refreshIntel,
  takeStore,
  ugEnter,
  ugGateCheck,
  verifyCommit,
  type IntelResult,
  type MarketCompany,
  type MarketState,
  type StoreEntry,
} from '../src';
import { clone } from './helpers';

const DAY = 86_400_000;
const at = (day: string, h = 10) => jstMidnight(day) + h * 3_600_000;
const T0 = at('2026-12-16');

function addStore(c: MarketCompany, id: string, location: string, propertyId = 'station', name = id): StoreEntry {
  const first = c.state.company.stores[0]!;
  const e: StoreEntry = { ...clone(first), id, name, propertyId, location, openedDay: 3, managerId: null, snapshot: clone(takeStore(c.state)) };
  delete e.shelter;
  c.state.company.stores.push(e);
  return e;
}

/** u1 = 頼む会社（VIP に入ってある）、u2 = 調べられる会社（東京・大阪・札幌に店） */
function setup() {
  const m: MarketState = createMarket({ id: 'm', name: '探偵の市場', seed: 5, now: T0, settings: { aiFill: false, maxCompanies: 3, cityCode: '13101' }, creator: { ownerId: 'u1', companyName: '依頼亭' } });
  expect(joinMarket(m, 'u2', '標的亭', T0).ok).toBe(true);
  const a = playerCompany(m, 'u1')!;
  const b = playerCompany(m, 'u2')!;
  a.state.money = 300_000_000_000;
  b.state.money = 7_654_321_000;
  addStore(b, 'b-osaka', '27100', 'station', '大阪店');
  addStore(b, 'b-sapporo', '01100', 'roadside', '札幌店');
  expect(ugEnter(m, 'u1', T0).ok).toBe(true);
  expect(ugGateCheck(m, 'u1', 'vip', true, T0).ok).toBe(true);
  return { m, a, b };
}

/** 地下の札（90 秒ごとに延びる）と VIP の入場（日本時間の 1 日ごと）を、その時刻に入り直す */
function vipAt(m: MarketState, owner: string, t: number): void {
  expect(ugEnter(m, owner, t).ok).toBe(true);
  expect(ugGateCheck(m, owner, 'vip', true, t).ok).toBe(true);
}

/** その LEVEL が始まる額（既定の境目） */
const FEE = { 1: INTEL.defaultFees[0]!, 2: INTEL.defaultFees[1]!, 3: INTEL.defaultFees[2]!, 4: INTEL.defaultFees[3]! } as const;

const ok = (r: IntelResult) => {
  if (!r.ok) throw new Error(r.reason);
  return r;
};

describe('VIP-002 料金と精度の決まり', () => {
  it('精度は払った額で決まる（境目の額は外から渡せる）。秘匿は 1 店 × 1 日 ¥5,000万（1〜90 日）', () => {
    const { m, b } = setup();
    // 境目の手前・ちょうどで LEVEL が変わる。画面には左端と上限だけを渡し、境目は渡さない
    const own = [100_000_000, 300_000_000, 700_000_000, 1_500_000_000];
    const levels = [100_000_000, 299_999_999, 300_000_000, 699_999_999, 700_000_000, 1_499_999_999, 1_500_000_000, 1_600_000_000].map((fee, i) => {
      const r = ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee }, `own${i}`, T0, own));
      expect([r.view.minFee, r.view.maxFee]).toEqual([own[0], INTEL.maxFee]);
      return r.view.reports[0]!.level;
    });
    expect(levels).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    const view = JSON.stringify(ok(intelOp(m, 'u1', { k: 'view' }, 'own', T0, [100_000_000, 311_000_000, 722_000_000, 1_533_000_000])));
    for (const x of ['311000000', '722000000', '1533000000']) expect(view).not.toContain(x);
    // 足りない額・上限より大きい額は引き受けない（お金も取らない）
    const money = playerCompany(m, 'u1')!.state.money;
    for (const fee of [99_999_999, INTEL.maxFee + 1]) expect(intelOp(m, 'u1', { k: 'probe', target: b.id, fee }, `bad${fee}`, T0, own)).toMatchObject({ ok: false, reason: 'その額では引き受けられません' });
    expect(playerCompany(m, 'u1')!.state.money).toBe(money);
    expect(INTEL.hidePerDay).toBe(50_000_000);
    expect(INTEL.hideMaxDays).toBe(90);
  });

  it('規模の目安（1・3・10 の刻み）と範囲（本当の値は必ず幅の中）', () => {
    expect(intelBand(7_654_321_000)).toEqual([3_000_000_000, 10_000_000_000]);
    expect(intelBand(1_200_000_000)).toEqual([1_000_000_000, 3_000_000_000]);
    expect(intelBand(-25_000_000)).toEqual([-30_000_000, -10_000_000]);
    expect(intelBand(0)).toEqual([0, 0]);
    for (const u of [0, 0.3, 0.77, 0.9999]) {
      for (const v of [7_654_321_000, -123_456_789, 98_765]) {
        const [lo, hi] = intelSpread(v, 0.6, u, 2);
        expect(lo).toBeLessThanOrEqual(v);
        expect(hi).toBeGreaterThanOrEqual(v);
        expect(hi - lo).toBeLessThan(Math.abs(v) * 0.6 * 1.5);
      }
    }
    expect(intelCountBand(1)).toEqual([1, 1]);
    expect(intelCountBand(3)).toEqual([2, 4]);
    expect(intelCountBand(12)).toEqual([10, 19]);
    const [lo, hi] = intelCountSpread(12, 0.4);
    expect(lo).toBeLessThanOrEqual(12);
    expect(hi).toBeGreaterThanOrEqual(12);
    expect(hi - lo).toBe(6);
  });
});

describe('VIP-001 探偵への依頼', () => {
  it('VIP HIGH ROLLER の中（今日の入場料を払ってある）だけ頼める。地下の外・入場料を払っていない日は頼めない', () => {
    const m: MarketState = createMarket({ id: 'm', name: '探偵の市場', seed: 5, now: T0, settings: { aiFill: true, maxCompanies: 3, cityCode: '13101' }, creator: { ownerId: 'u1', companyName: '依頼亭' } });
    const a = playerCompany(m, 'u1')!;
    a.state.money = 30_000_000_000;
    const out = intelOp(m, 'u1', { k: 'view' }, 'r0', T0);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toContain('地下にいるとき');
    expect(ugEnter(m, 'u1', T0).ok).toBe(true);
    const noVip = intelOp(m, 'u1', { k: 'view' }, 'r1', T0);
    expect(noVip.ok).toBe(false);
    if (!noVip.ok) expect(noVip.reason).toContain('VIP HIGH ROLLER');
    expect(ugGateCheck(m, 'u1', 'vip', true, T0).ok).toBe(true);
    const v = ok(intelOp(m, 'u1', { k: 'view' }, 'r2', T0));
    expect([v.view.minFee, v.view.maxFee]).toEqual([INTEL.defaultFees[0], INTEL.maxFee]);
    expect(v.view.targets.map((t) => t.id)).not.toContain(a.id);
    expect(v.view.targets.length).toBeGreaterThan(0);
    // 次の日（入場料を払っていない）は頼めない
    const next = at('2026-12-17');
    expect(ugEnter(m, 'u1', next).ok).toBe(true);
    expect(intelOp(m, 'u1', { k: 'view' }, 'r3', next).ok).toBe(false);
  });

  it('依頼の形を確かめる（額は正の整数で上限まで・日数は 1〜90 の整数・id の形）', () => {
    expect(parseIntelOp({ k: 'probe', target: 'c2', fee: 3 })).toEqual({ k: 'probe', target: 'c2', fee: 3 });
    // LEVEL を選んで頼む古い形は受けない
    expect(parseIntelOp({ k: 'probe', target: 'c2', level: 1 })).toBeNull();
    for (const fee of [0, -1, 0.5, Number.NaN, '1', INTEL.maxFee + 1]) expect(parseIntelOp({ k: 'probe', target: 'c2', fee })).toBeNull();
    expect(parseIntelOp({ k: 'probe', target: '../x', fee: 1 })).toBeNull();
    expect(parseIntelOp({ k: 'hide', store: 's1', days: 90 })).toEqual({ k: 'hide', store: 's1', days: 90 });
    expect(parseIntelOp({ k: 'hide', store: 's1', days: 91 })).toBeNull();
    expect(parseIntelOp({ k: 'hide', store: 's1', days: 1.5 })).toBeNull();
    expect(parseIntelOp({ k: 'nope' })).toBeNull();
    expect(parseIntelOp(null)).toBeNull();
  });

  it('料金を払うと報告が届く。同じ鍵は二度払わない。お金が足りなければ頼めない。自分・いない会社は調べられない', () => {
    const { m, a, b } = setup();
    const before = a.state.money;
    const r = ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[2] }, 'k1', T0));
    expect(a.state.money).toBe(before - 500_000_000);
    expect(r.report).toBeDefined();
    expect(r.view.reports).toHaveLength(1);
    expect(a.state.transactions.filter((t) => t.key === 'intel:k1')).toHaveLength(1);
    expect(a.state.transactions.find((t) => t.key === 'intel:k1')?.type).toBe('intel');
    const dup = ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[2] }, 'k1', T0));
    expect(dup.duplicate).toBe(true);
    expect(a.state.money).toBe(before - 500_000_000);
    expect(m.intel!.reports).toHaveLength(1);
    expect(intelOp(m, 'u1', { k: 'probe', target: a.id, fee: FEE[1] }, 'k2', T0).ok).toBe(false);
    expect(intelOp(m, 'u1', { k: 'probe', target: 'c99', fee: FEE[1] }, 'k3', T0).ok).toBe(false);
    a.state.money = 9_999_999_999;
    const poor = intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[4] }, 'k4', T0);
    expect(poor.ok).toBe(false);
    if (!poor.ok) expect(poor.reason).toContain('お金が足りません');
    expect(a.state.money).toBe(9_999_999_999);
  });

  it('調査・秘匿の料金はサーバーだけが動かす（端末の 1 日に入っていたら受け取らない）', () => {
    const { m, a } = setup();
    const prev = clone(a.state);
    const next = clone(a.state);
    next.money -= 100_000_000;
    next.transactions.push({ id: 'x', day: next.day, type: 'intel', amount: -100_000_000, memo: '探偵', key: null } as unknown as (typeof next.transactions)[number]);
    next.ledger = { ...(next.ledger ?? {}), intel: [0, -100_000_000, 1] };
    const v = verifyCommit(prev, next, { gameDate: next.day, demand: {}, credits: [] } as never);
    expect(v.reject.join('\n')).toContain('探偵');
    expect(m.intel).toBeUndefined();
  });
});

describe('VIP-002 精度（LEVEL ごとの中身）', () => {
  it('LEVEL 1: 地方・店の数の目安・お金の規模（桁）・口座の有無だけ', () => {
    const { m, b } = setup();
    const r = ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[1] }, 'l1', T0));
    const f = r.view.reports[0]!.facts;
    expect(f.regions?.sort()).toEqual(['北海道', '関東', '近畿'].sort());
    expect(f.prefs).toBeUndefined();
    expect(f.stores).toBeUndefined();
    expect(f.storeCount).toEqual([2, 4]);
    expect(f.money).toEqual([3_000_000_000, 10_000_000_000]);
    expect(f.netAssets).toBeUndefined();
    expect(f.bank).toEqual({ open: false });
    expect(r.view.reports[0]!.level).toBe(1);
  });

  it('LEVEL 2: 都道府県と店の数・お金は範囲（本当の値は幅の中）', () => {
    const { m, b } = setup();
    const r = ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[2] }, 'l2', T0));
    const f = r.view.reports[0]!.facts;
    expect(Object.fromEntries(f.prefs!)).toEqual({ 東京都: 1, 大阪府: 1, 北海道: 1 });
    expect(f.stores).toBeUndefined();
    expect(f.storeCount).toEqual([3, 3]);
    const [lo, hi] = f.money;
    expect(lo).toBeLessThanOrEqual(b.state.money);
    expect(hi).toBeGreaterThanOrEqual(b.state.money);
    expect(hi - lo).toBeGreaterThan(b.state.money * 0.4);
  });

  it('JIRO BANK の預金: LEVEL 1 は口座の有無だけ、2 は ±30%、3 は ±5% の範囲、4 は正確な額。口座がなければどの LEVEL でも額はない', () => {
    const { m, b } = setup();
    const DEP = 1_234_567_890;
    const probe = (lv: 1 | 2 | 3 | 4, key: string) => ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[lv] }, key, T0)).view.reports[0]!.facts.bank!;
    expect(probe(4, 'none')).toEqual({ open: false });
    b.state.money = DEP + 5_000_000_000;
    expect(bankOp(m, b, { k: 'open' }, T0).ok).toBe(true);
    expect(bankOp(m, b, { k: 'deposit', amount: DEP }, T0).ok).toBe(true);
    expect(probe(1, 'd1')).toEqual({ open: true });
    for (const [lv, w] of [[2, 0.6], [3, 0.1]] as const) {
      const [lo, hi] = probe(lv, `d${lv}`).dep!;
      expect(lo).toBeLessThanOrEqual(DEP);
      expect(hi).toBeGreaterThanOrEqual(DEP);
      expect(hi - lo).toBeGreaterThanOrEqual(DEP * w);
      expect(hi - lo).toBeLessThan(DEP * w * 1.4);
    }
    expect(probe(4, 'd4')).toEqual({ open: true, dep: [DEP, DEP] });
  });

  it('LEVEL 3: 店ごとの市区町村と場所・細かい範囲（±5%）・純資産。店名やシェルターは出ない', () => {
    const { m, b } = setup();
    const r = ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[3] }, 'l3', T0));
    const f = r.view.reports[0]!.facts;
    expect(f.stores).toHaveLength(3);
    expect(f.stores!.map((x) => x.city).sort()).toEqual(['千代田区', '大阪市', '札幌市'].sort());
    expect(f.stores!.find((x) => x.city === '大阪市')).toMatchObject({ pref: '大阪府', site: '駅前' });
    expect(f.stores!.every((x) => x.name === undefined && x.shelter === undefined)).toBe(true);
    const [lo, hi] = f.money;
    expect(lo).toBeLessThanOrEqual(b.state.money);
    expect(hi).toBeGreaterThanOrEqual(b.state.money);
    expect(hi - lo).toBeLessThan(b.state.money * 0.12);
    expect(f.netAssets).toBeDefined();
  });

  it('LEVEL 4: 正確な値と店名・従業員・シェルター', () => {
    const { m, b } = setup();
    b.state.company.stores[1]!.shelter = { status: 'ready', boughtDay: 1 } as never;
    const r = ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[4] }, 'l4', T0));
    const f = r.view.reports[0]!.facts;
    expect(f.money).toEqual([b.state.money, b.state.money]);
    expect(f.storeCount).toEqual([3, 3]);
    expect(f.hiddenCount).toBe(0);
    expect(f.stores!.map((x) => x.name)).toEqual(['標的亭', '大阪店', '札幌店']);
    expect(f.stores![1]!.shelter).toBe(true);
    expect(f.stores![2]!.shelter).toBe(false);
    expect(typeof f.stores![0]!.staff).toBe('number');
  });

  it('報告は調べた時点の情報のまま残り、鮮度（時刻・相手がその後に進んだ営業日）は別に見える。会社ごとに新しい 10 件まで', () => {
    const { m, b } = setup();
    ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[4] }, 'f1', T0));
    const old = b.state.money;
    b.state.money += 5_000_000_000;
    b.progress.lastProcessedGameDate += 4;
    vipAt(m, 'u1', T0 + 2 * DAY + 3_600_000);
    const v = ok(intelOp(m, 'u1', { k: 'view' }, 'f2', T0 + 2 * DAY + 3_600_000));
    const rep = v.view.reports[0]!;
    expect(rep.facts.money).toEqual([old, old]);
    expect(rep.at).toBe(T0);
    expect(rep.later).toBe(4);
    expect(v.view.now - rep.at).toBeGreaterThan(2 * DAY);
    expect(v.view.staleMs).toBe(INTEL.staleMs);
    const t2 = T0 + 2 * DAY + 3_600_000;
    for (let i = 0; i < 12; i++) ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[1] }, `n${i}`, t2 + 1000 + i));
    const all = ok(intelOp(m, 'u1', { k: 'view' }, 'f3', t2 + 2000)).view.reports;
    expect(all).toHaveLength(10);
    expect(all[0]!.at).toBeGreaterThan(all[9]!.at);
  });
});

describe('VIP-003 店の秘匿', () => {
  it('期間を選んで払うとすぐ始まり、期限で自動で外れる（1 店 × 1 日 ¥5,000万）', () => {
    const { m, a, b } = setup();
    // b の持ち主として秘匿する（b も VIP に入る）
    b.state.money = 30_000_000_000;
    expect(ugEnter(m, 'u2', T0).ok).toBe(true);
    expect(ugGateCheck(m, 'u2', 'vip', true, T0).ok).toBe(true);
    const before = b.state.money;
    const r = ok(intelOp(m, 'u2', { k: 'hide', store: 'b-osaka', days: 3 }, 'h1', T0));
    expect(b.state.money).toBe(before - 150_000_000);
    expect(r.view.stores.find((x) => x.id === 'b-osaka')!.hideEnd).toBe(T0 + 3 * DAY);
    expect(r.view.hides[0]).toMatchObject({ company: b.id, store: 'b-osaka', storeName: '大阪店', startAt: T0, endAt: T0 + 3 * DAY, days: 3, paid: 150_000_000, status: 'active' });
    expect([...hiddenStoreIds(m, b.id, T0 + DAY)]).toEqual(['b-osaka']);
    // 同じ鍵は二度払わない
    expect(ok(intelOp(m, 'u2', { k: 'hide', store: 'b-osaka', days: 3 }, 'h1', T0)).duplicate).toBe(true);
    expect(b.state.money).toBe(before - 150_000_000);
    // 期限で外れる
    expect(hiddenStoreIds(m, b.id, T0 + 3 * DAY).size).toBe(0);
    expect(refreshIntel(m, T0 + 3 * DAY)).toBe(true);
    expect(m.intel!.hides[0]!.status).toBe('expired');
    void a;
  });

  it('払い足すと延ばせる（残りは 90 日まで）。日数は 1〜90。ほかの会社の店は秘匿できない', () => {
    const { m, a, b } = setup();
    const sid = a.state.company.stores[0]!.id;
    ok(intelOp(m, 'u1', { k: 'hide', store: sid, days: 30 }, 'e1', T0));
    vipAt(m, 'u1', T0 + DAY);
    const ext = ok(intelOp(m, 'u1', { k: 'hide', store: sid, days: 20 }, 'e2', T0 + DAY));
    expect(ext.view.hides).toHaveLength(1);
    expect(ext.view.hides[0]).toMatchObject({ endAt: T0 + 50 * DAY, days: 50, paid: 50 * 50_000_000 });
    const over = intelOp(m, 'u1', { k: 'hide', store: sid, days: 60 }, 'e3', T0 + DAY);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.reason).toContain('90日まで');
    expect(intelOp(m, 'u1', { k: 'hide', store: sid, days: 0 }, 'e4', T0 + DAY)).toMatchObject({ ok: false, reason: '日数は1〜90日で選んでください' });
    expect(intelOp(m, 'u1', { k: 'hide', store: 'b-osaka', days: 1 }, 'e5', T0 + DAY)).toMatchObject({ ok: false, reason: '店が見つかりません' });
    void b;
  });

  it('秘匿した店は、ほかの会社の画面（店の数・本店の地域）と探偵の LEVEL 1〜3 から消え、LEVEL 4 だけ「秘匿中」の印つきで見える。本人の画面では見える', () => {
    const { m, b } = setup();
    b.state.money = 30_000_000_000;
    expect(ugEnter(m, 'u2', T0).ok).toBe(true);
    expect(ugGateCheck(m, 'u2', 'vip', true, T0).ok).toBe(true);
    const home = b.state.company.stores[0]!.id;
    ok(intelOp(m, 'u2', { k: 'hide', store: 'b-osaka', days: 5 }, 'p1', T0));
    ok(intelOp(m, 'u2', { k: 'hide', store: home, days: 5 }, 'p2', T0));
    const other = marketView(m, 'u1', T0 + 1000).companies.find((x) => x.id === b.id)!;
    expect(other.storeCount).toBe(1);
    expect(other.homeArea).toBe('非公開');
    const self = marketView(m, 'u2', T0 + 1000);
    expect(self.companies.find((x) => x.id === b.id)!.storeCount).toBe(3);
    expect(self.mine!.hides).toEqual({ 'b-osaka': T0 + 5 * DAY, [home]: T0 + 5 * DAY });
    expect(marketView(m, 'u1', T0 + 1000).mine!.hides).toBeUndefined();
    for (const level of [1, 2, 3] as const) {
      const f = ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[level] }, `q${level}`, T0 + 2000)).view.reports[0]!.facts;
      if (level === 1) expect(f.regions).toEqual(['北海道']);
      if (level === 2) expect(f.prefs).toEqual([['北海道', 1]]);
      if (level === 3) expect(f.stores!.map((x) => x.city)).toEqual(['札幌市']);
      expect(level === 1 ? f.storeCount : f.storeCount[0]).toEqual(level === 1 ? [1, 1] : 1);
    }
    const f4 = ok(intelOp(m, 'u1', { k: 'probe', target: b.id, fee: FEE[4] }, 'q4', T0 + 3000)).view.reports[0]!.facts;
    expect(f4.storeCount).toEqual([3, 3]);
    expect(f4.hiddenCount).toBe(2);
    expect(f4.stores!.filter((x) => x.hidden).map((x) => x.name).sort()).toEqual(['大阪店', '標的亭'].sort());
    // 期限が切れると、また見える
    const later = marketView(m, 'u1', T0 + 6 * DAY).companies.find((x) => x.id === b.id)!;
    expect(later.storeCount).toBe(3);
    expect(later.homeArea).not.toBe('非公開');
  });

  it('秘匿は見せ方だけ（店・従業員・売上の計算は変えない）。閉めた店の契約は閉じる', () => {
    const { m, a } = setup();
    a.state.company.stores.push({ ...clone(a.state.company.stores[0]!), id: 'a2', propertyId: 'station', location: '14100', name: '横浜店', snapshot: clone(takeStore(a.state)) });
    const stores = clone(a.state.company.stores.map((x) => x.id));
    ok(intelOp(m, 'u1', { k: 'hide', store: 'a2', days: 10 }, 'c1', T0));
    expect(a.state.company.stores.map((x) => x.id)).toEqual(stores);
    a.state.company.stores = a.state.company.stores.filter((x) => x.id !== 'a2');
    expect(refreshIntel(m, T0 + 1000)).toBe(true);
    expect(m.intel!.hides[0]!.status).toBe('closed');
    expect(hiddenStoreIds(m, a.id, T0 + 2000).size).toBe(0);
  });
});
