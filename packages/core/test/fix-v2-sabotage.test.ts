// 統合修正 v2.0 PHASE 6（VIP-005・006。オーナーの判断 Q12〜Q24）: 緑色の魔人の工作
//   料金と成功率・依頼の決まり（秘匿中の店は選べない・1 店 1 件・実行のあと 3 営業日）・依頼者を伏せる・
//   L1 営業妨害（来客 ×0.7 を 7 営業日・評判 −0.3）・L2 強盗（直近の売上を奪い依頼者へ・従業員がけが）・
//   L3 店舗破壊（設備が壊れ在庫が燃え、再建費を払うまで休業・払うと 7 営業日の工事）・失敗の知らせ・自動営業の朝・確かめ
//   選べる店は、頼んだ会社が探偵の LEVEL 3・4 の報告（残っている 10 件）で知った店だけ（オーナーの判断 2026-12-16）
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyAutoSabotage,
  autoPlayDay,
  commitDay,
  createMarket,
  demonPose,
  diff,
  applyPatch,
  syncView,
  hideEnds,
  INTEL,
  intelOp,
  intelView,
  joinMarket,
  jstMidnight,
  makeCtx,
  nextDay,
  parseSabotageOp,
  playerCompany,
  rebuildCost,
  rebuildStore,
  robInjuredCount,
  SABOTAGE,
  feeLevel,
  sabotageOp,
  sabotageRate,
  sabotageStoreToken,
  startDay,
  step,
  takeStore,
  ugEnter,
  ugGateCheck,
  verifyCommit,
  type GameState,
  type MarketCompany,
  type MarketState,
  type SabotageResult,
  type StoreEntry,
} from '../src';
import { addBot, clone } from './helpers';

const at = (day: string, h = 10) => jstMidnight(day) + h * 3_600_000;
const T0 = at('2026-12-16');

function addStore(c: MarketCompany, id: string, location: string, propertyId = 'station'): StoreEntry {
  const first = c.state.company.stores[0]!;
  const e: StoreEntry = { ...clone(first), id, name: id, propertyId, location, openedDay: 0, managerId: null, snapshot: clone(takeStore(c.state)) };
  delete e.shelter;
  c.state.company.stores.push(e);
  return e;
}

/** u1 = 頼む会社（VIP に入ってある）、u2 = 狙われる会社。scout: u1 が探偵の LEVEL 3 で u2 の店を調べておく */
function setup(opts: { scout?: boolean } = {}) {
  const m: MarketState = createMarket({ id: 'm', name: '魔人の市場', seed: 7, now: T0, settings: { aiFill: false, maxCompanies: 3, cityCode: '13101' }, creator: { ownerId: 'u1', companyName: '依頼亭' } });
  expect(joinMarket(m, 'u2', '標的亭', T0).ok).toBe(true);
  const a = playerCompany(m, 'u1')!;
  const b = playerCompany(m, 'u2')!;
  a.state.money = 2_000_000_000_000;
  b.state.money = 50_000_000;
  vipAt(m, 'u1', T0);
  if (opts.scout !== false) scout(m, b);
  return { m, a, b };
}

let scoutN = 0;
/** u1 が探偵に u2 を調べてもらう（LEVEL 3・4 なら店ごとに分かり、魔人に頼めるようになる） */
function scout(m: MarketState, b: MarketCompany, level: 1 | 2 | 3 | 4 = 3, now = T0): void {
  const r = intelOp(m, 'u1', { k: 'probe', target: b.id, fee: INTEL.defaultFees[level - 1]! }, `scout${++scoutN}`, now);
  if (!r.ok) throw new Error(r.reason);
}

function vipAt(m: MarketState, owner: string, t: number): void {
  expect(ugEnter(m, owner, t).ok).toBe(true);
  expect(ugGateCheck(m, owner, 'vip', true, t).ok).toBe(true);
}

const ok = (r: SabotageResult) => {
  if (!r.ok) throw new Error(r.reason);
  return r;
};

/** その工作が始まる額の mult 倍（境目の額は既定のもの） */
const feeOf = (level: 1 | 2 | 3, mult = 1) => SABOTAGE.defaultFees[level - 1]! * mult;

let keyN = 0;
/** 頼む（rand で成功を決める。0 なら必ず成功、0.99 なら必ず失敗） */
function order(m: MarketState, b: MarketCompany, level: 1 | 2 | 3, rand: number, opts: { mult?: number; store?: string; now?: number } = {}): SabotageResult {
  const now = opts.now ?? T0;
  const a = playerCompany(m, 'u1')!;
  if (now !== T0) vipAt(m, 'u1', now);
  const view = ok(sabotageOp(m, 'u1', { k: 'view' }, 'v', now, 0)).view;
  const t = view.targets.find((x) => x.id === b.id)!;
  const store = opts.store ?? t.stores[0]!.token;
  void a;
  return sabotageOp(m, 'u1', { k: 'order', target: b.id, store, fee: feeOf(level, opts.mult) }, `k${++keyN}`, now, rand);
}

let tok = 0;
/** 端末で 1 日を営業する（日の条件の工作を入れる） */
function deviceDay(m: MarketState, owner: string, now: number, opts: { drop?: boolean; before?: (s: GameState) => void; after?: (s: GameState) => void } = {}) {
  const c = playerCompany(m, owner)!;
  const t = startDay(m, owner, now, `t${++tok}`, c.progress.stateVersion);
  if (!t.ok) throw new Error(t.reason);
  const s = clone(c.state);
  const ctx = makeCtx();
  if (s.phase === 'closed') expect(nextDay(s, ctx).ok).toBe(true);
  s.marketDemand = { ...t.ticket.demand };
  s.strikeOrder = t.ticket.strike ?? null;
  if (!opts.drop && t.ticket.sabotage) s.sabotageOrders = t.ticket.sabotage.map((x) => ({ ...x }));
  s.tutorial = null;
  opts.before?.(s);
  const fxSeen: string[] = [];
  if (s.phase === 'prep') {
    expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
    for (let i = 0; i < 40000 && (s.phase as string) !== 'closed'; i++) {
      step(s, 0.25, ctx);
      if (s.sabotageFx && !fxSeen.includes(s.sabotageFx.id)) fxSeen.push(s.sabotageFx.id);
    }
  }
  opts.after?.(s);
  expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
  return { ticket: t.ticket, state: s, fxSeen, ctx, result: commitDay(m, owner, now + 60_000, t.ticket.token, s) };
}

describe('VIP-005 料金・成功率・再建費の決まり', () => {
  it('工作は払った額で決まり、同じ工作の中では額が大きいほど成功しやすい（30%〜85%）。境目の額は外から渡せる', () => {
    const [l1, l2, l3] = SABOTAGE.defaultFees as [number, number, number];
    expect([l1 - 1, l1, l2 - 1, l2, l3 - 1, l3, SABOTAGE.maxFee].map((x) => feeLevel(x, SABOTAGE.defaultFees))).toEqual([0, 1, 1, 2, 2, 3, 3]);
    expect(sabotageRate(l1 - 1)).toBe(0);
    for (const x of [l1, l2, l3]) expect(sabotageRate(x)).toBeCloseTo(0.3, 10);
    // 次の工作の手前・L3 は始まる額の 10 倍で、いちばん高い
    expect(sabotageRate(l2 - 1)).toBeCloseTo(0.85, 6);
    expect(sabotageRate(l3 - 1)).toBeCloseTo(0.85, 6);
    expect(sabotageRate(l3 * SABOTAGE.topMult)).toBeCloseTo(0.85, 10);
    expect(sabotageRate(SABOTAGE.maxFee)).toBeCloseTo(0.85, 10);
    expect(sabotageRate((l1 + l2) / 2)).toBeCloseTo(0.575, 10);
    const own = [100, 200, 300];
    expect([99, 100, 199, 200, 300].map((x) => feeLevel(x, own))).toEqual([0, 1, 1, 2, 3]);
    expect(sabotageRate(150, own)).toBeCloseTo(0.575, 10);
  });

  it('再建費 = 物件の初期費用＋その広さまでの改装費の合計（小さな店は下限 ¥50万）', () => {
    expect(rebuildCost('home', 0)).toBe(SABOTAGE.wreck.minCost);
    expect(rebuildCost('home', 2)).toBe(300_000 + 1_400_000);
    expect(rebuildCost('station', 0)).toBe(700_000);
    expect(rebuildCost('roadside', 3)).toBe(1_000_000 + 300_000 + 1_400_000 + 2_800_000);
  });

  it('強盗のけが人は従業員の 1/4〜1/2（最低 1 人）', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      expect(robInjuredCount(1, id)).toBe(1);
      const k = robInjuredCount(8, id);
      expect(k).toBeGreaterThanOrEqual(2);
      expect(k).toBeLessThanOrEqual(4);
    }
    expect(robInjuredCount(0, 'x')).toBe(0);
  });

  it('依頼の形を確かめる', () => {
    expect(parseSabotageOp({ k: 'view' })).toEqual({ k: 'view' });
    expect(parseSabotageOp({ k: 'order', target: 'c1', store: 'abc', fee: 5 })).toEqual({ k: 'order', target: 'c1', store: 'abc', fee: 5 });
    // LEVEL を選んで頼む古い形・小数・負・上限より大きい額は受けない
    expect(parseSabotageOp({ k: 'order', target: 'c1', store: 'abc', level: 1, mult: 1 })).toBeNull();
    for (const fee of [0, -1, 1.5, Number.NaN, '5', SABOTAGE.maxFee + 1]) expect(parseSabotageOp({ k: 'order', target: 'c1', store: 'abc', fee })).toBeNull();
    expect(parseSabotageOp({ k: 'order', target: 'c1', store: 'a b', fee: 5 })).toBeNull();
  });
});

describe('VIP-005 依頼', () => {
  it('VIP の中でだけ頼める。料金はサーバーが引き（種類 sabotage）、同じ鍵は一度だけ。相手の次の営業日に実行する', () => {
    const { m, a, b } = setup();
    const money = a.state.money;
    const own = [feeOf(1), 5_371_000_000, 31_719_000_000];
    const r = ok(sabotageOp(m, 'u1', { k: 'order', target: b.id, store: ok(sabotageOp(m, 'u1', { k: 'view' }, 'v', T0, 0)).view.targets[0]!.stores[0]!.token, fee: feeOf(1, 2) }, 'same', T0, 0.1, own));
    expect(r.text).toContain('引き受けました');
    expect(a.state.money).toBe(money - feeOf(1, 2));
    expect(a.state.transactions.at(-1)).toMatchObject({ type: 'sabotage', amount: -feeOf(1, 2) });
    const again = ok(sabotageOp(m, 'u1', { k: 'order', target: b.id, store: r.view.targets[0]!.stores[0]!.token, fee: feeOf(1, 2) }, 'same', T0, 0.1, own));
    expect(again.duplicate).toBe(true);
    expect(a.state.money).toBe(money - feeOf(1, 2));
    const job = m.sabotage!.jobs[0]!;
    expect(job).toMatchObject({ level: 1, fee: feeOf(1, 2), status: 'pending', day: b.progress.lastProcessedGameDate + 1, success: true });
    expect(job.at).toBeGreaterThanOrEqual(SABOTAGE.atFrom);
    expect(job.at).toBeLessThanOrEqual(SABOTAGE.atTo);
    // 自分の依頼の画面: 成功するかは実行のあとまで見せない
    expect(r.view.jobs[0]).toMatchObject({ status: 'pending', daysLeft: 0 });
    expect(r.view.jobs[0]!.success).toBeUndefined();
    // どの工作か・成功率・境目の額は、実行の前の画面・知らせ・取引のどこにも出ない（左端の額だけ）
    expect(r.view.jobs[0]!.level).toBeUndefined();
    expect([r.view.minFee, r.view.maxFee]).toEqual([feeOf(1), SABOTAGE.maxFee]);
    const seen = JSON.stringify([r, a.state.transactions.at(-1)]);
    for (const word of ['rate', 'level', 'success', '営業妨害', '成功率', '5371000000', '31719000000']) expect(seen).not.toContain(word);
    // VIP の外では頼めない
    const out = sabotageOp(m, 'u2', { k: 'view' }, 'v', T0, 0);
    expect(out.ok).toBe(false);
  });

  it('成功は依頼のときの乱数で決まる（最低料金 30%）', () => {
    const { m, b } = setup();
    ok(order(m, b, 1, 0.29));
    expect(m.sabotage!.jobs[0]!.success).toBe(true);
    m.sabotage!.jobs = [];
    ok(order(m, b, 1, 0.31));
    expect(m.sabotage!.jobs[0]!.success).toBe(false);
    m.sabotage!.jobs = [];
    ok(order(m, b, 1, 0.84, { mult: 4.99 }));
    expect(m.sabotage!.jobs[0]!.success).toBe(true);
  });

  it('選べるのは探偵の LEVEL 3・4 の報告で知った店だけ（報告のあとに出した店は調べ直すまで選べない。報告が 10 件から押し出されたら選べない）', () => {
    const { m, b } = setup({ scout: false });
    const storesOf = () => ok(sabotageOp(m, 'u1', { k: 'view' }, 'v', T0, 0)).view.targets.find((x) => x.id === b.id)!.stores;
    const home = sabotageStoreToken(m, b.id, b.state.company.stores[0]!.id);
    // 調べていない: 会社は出るが、店は出ない。印を知っていても頼めない
    expect(storesOf()).toEqual([]);
    const blind = sabotageOp(m, 'u1', { k: 'order', target: b.id, store: home, fee: feeOf(1) }, 'blind', T0, 0);
    expect(blind.ok).toBe(false);
    if (!blind.ok) expect(blind.reason).toContain('探偵の LEVEL 3・4');
    // LEVEL 1・2（地方・都道府県まで）では店は分からない
    scout(m, b, 1);
    scout(m, b, 2);
    expect(storesOf()).toEqual([]);
    // LEVEL 3: 店ごとの場所が分かり、頼めるようになる（場所も出す）
    scout(m, b, 3);
    expect(storesOf().map((x) => x.label)).toEqual(['本店']);
    expect(storesOf()[0]!.place).toContain('千代田区');
    // 店の id はサーバーだけが持つ（探偵の画面には出さない）
    expect(m.intel!.reports.at(-1)!.seen).toEqual([b.state.company.stores[0]!.id]);
    expect(JSON.stringify(intelView(m, playerCompany(m, 'u1')!, T0).reports)).not.toContain('"seen"');
    // 報告のあとに出した店は、調べ直すまで選べない
    addStore(b, 'b2', '13101');
    expect(storesOf().map((x) => x.label)).toEqual(['本店']);
    const fresh = sabotageOp(m, 'u1', { k: 'order', target: b.id, store: sabotageStoreToken(m, b.id, 'b2'), fee: feeOf(1) }, 'fresh', T0, 0);
    expect(fresh.ok).toBe(false);
    scout(m, b, 3);
    expect(storesOf().map((x) => x.label)).toEqual(['本店', '2号店']);
    // 店の id を持たない古い報告（この決まりの前）も、店の行の場所で今の店と突き合わせる
    for (const r of m.intel!.reports) delete r.seen;
    expect(storesOf().map((x) => x.label)).toEqual(['本店', '2号店']);
    // 新しい報告（LEVEL 1）で 10 件から押し出されると、選べなくなる
    for (let i = 0; i < 10; i++) scout(m, b, 1);
    expect(m.intel!.reports.filter((r) => r.by === playerCompany(m, 'u1')!.id)).toHaveLength(10);
    expect(storesOf()).toEqual([]);
  });

  it('秘匿中の店は選べない。1 店につき実行待ちは 1 件まで。お金が足りなければ頼めない', () => {
    const { m, a, b } = setup();
    addStore(b, 'b2', '13101');
    b.state.money = 10_000_000_000;
    vipAt(m, 'u2', T0);
    expect(intelOp(m, 'u2', { k: 'hide', store: 'b2', days: 3 }, 'h', T0).ok).toBe(true);
    expect(Object.keys(hideEnds(m, b.id, T0))).toEqual(['b2']);
    const view = ok(sabotageOp(m, 'u1', { k: 'view' }, 'v', T0, 0)).view;
    const t = view.targets.find((x) => x.id === b.id)!;
    expect(t.stores.map((x) => x.label)).toEqual(['本店']);
    // LEVEL 4 で「秘匿中」と分かっても、秘匿している間は選べない
    scout(m, b, 4);
    expect(m.intel!.reports.at(-1)!.facts.stores!.some((x) => x.hidden)).toBe(true);
    expect(ok(sabotageOp(m, 'u1', { k: 'view' }, 'v', T0, 0)).view.targets.find((x) => x.id === b.id)!.stores.map((x) => x.label)).toEqual(['本店']);
    const hiddenTry = sabotageOp(m, 'u1', { k: 'order', target: b.id, store: sabotageStoreToken(m, b.id, 'b2'), fee: feeOf(1) }, 'hid', T0, 0);
    expect(hiddenTry.ok).toBe(false);
    ok(order(m, b, 1, 0));
    const second = order(m, b, 2, 0);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toContain('1店につき1件');
    a.state.money = 1;
    m.sabotage!.jobs = [];
    const poor = order(m, b, 1, 0);
    expect(poor.ok).toBe(false);
    if (!poor.ok) expect(poor.reason).toContain('お金が足りません');
  });
});

describe('VIP-005・006 被害（端末の営業日）', () => {
  it('L1 営業妨害: 魔人が店に現れ、来客 ×0.7 を 7 営業日・評判 −0.3。次の日の条件にも入る。依頼者は伏せる', () => {
    const { m, b } = setup();
    ok(order(m, b, 1, 0));
    const rep0 = b.state.reputation;
    // 端末で知らせのカードを閉じる（見た）: 状態に印が残り、日を確定するとサーバーの会社にも届く（ほかの端末で二度出さない）
    const d = deviceDay(m, 'u2', T0 + 3_600_000, {
      after: (s) => {
        const id = s.sabotageLog!.at(-1)!.id;
        expect(applyAction(s, 'p1', { type: 'sabotageSeen', id }, makeCtx()).ok).toBe(true);
        expect(applyAction(s, 'p1', { type: 'sabotageSeen', id: 'nope' }, makeCtx()).ok).toBe(false);
      },
    });
    expect(d.result.ok, JSON.stringify(d.result)).toBe(true);
    expect(b.state.sabotageLog!.at(-1)!.seen).toBe(true);
    expect(d.ticket.sabotage).toHaveLength(1);
    expect(JSON.stringify(d.ticket.sabotage)).not.toContain('依頼亭');
    expect(d.fxSeen).toHaveLength(1);
    const card = b.state.sabotageLog!.at(-1)!;
    expect(card).toMatchObject({ level: 1, success: true });
    const entry = b.state.company.stores[0]!;
    expect(entry.harass).toMatchObject({ fromDay: d.ticket.gameDate, untilDay: d.ticket.gameDate + 6, mult: SABOTAGE.harass.mult });
    expect(b.state.reputation).toBeLessThanOrEqual(rep0 - SABOTAGE.harass.reputation + 0.2);
    expect(d.state.notices.some((n) => n.text.includes('緑色の魔人') && !n.text.includes('依頼亭'))).toBe(true);
    // 次の日の条件の倍率は ×0.7（ほかの会社と取り合わない店は 1 → 0.7）
    const t2 = startDay(m, 'u2', T0 + 7_200_000, 'tt', b.progress.stateVersion);
    expect(t2.ok).toBe(true);
    if (t2.ok) expect(t2.ticket.demand[entry.id]! / d.ticket.demand[entry.id]!).toBeCloseTo(SABOTAGE.harass.mult, 1);
    expect(m.sabotage!.jobs[0]!.status).toBe('done');
  });

  it('L2 強盗: 直近に確定した営業日の売上を奪い、依頼者の会社に入る。従業員がけがをする。同じ日は二度奪えない', () => {
    const { m, a, b } = setup();
    addBot(b.state, 'cook', 0.7, 9000);
    addBot(b.state, 'server', 0.7, 9000);
    // 1 日目（売上を作る）
    const d0 = deviceDay(m, 'u2', T0 + 3_600_000);
    expect(d0.result.ok).toBe(true);
    const entry = b.state.company.stores[0]!;
    const r0 = b.state.history.find((x) => x.day === d0.ticket.gameDate)!;
    if ((r0.netSales ?? 0) <= 0) {
      r0.sales = 123_456;
      r0.netSales = 123_456;
    }
    const loot = r0.netSales!;
    b.state.money = Math.max(b.state.money, loot + 1_000_000);
    ok(order(m, b, 2, 0, { now: T0 + 2 * 3_600_000 }));
    const moneyA = a.state.money;
    const d = deviceDay(m, 'u2', T0 + 3 * 3_600_000);
    expect(d.result.ok, JSON.stringify(d.result)).toBe(true);
    expect(d.ticket.sabotage![0]!.loot).toEqual({ day: d0.ticket.gameDate, amount: loot });
    const card = b.state.sabotageLog!.at(-1)!;
    expect(card).toMatchObject({ level: 2, success: true, robbed: loot });
    expect(card.injured).toBeGreaterThanOrEqual(1);
    expect(b.state.transactions.some((t) => t.type === 'robbery' && t.amount === -loot)).toBe(true);
    expect(b.state.employees.filter((e) => e.injury?.day === d.ticket.gameDate).length).toBe(card.injured);
    // 依頼者に入る（営業していないのですぐ）
    expect(a.state.money).toBe(moneyA + loot);
    expect(a.state.transactions.at(-1)).toMatchObject({ type: 'sabotage', amount: loot, key: `loot:${m.sabotage!.jobs[0]!.id}` });
    expect(m.sabotage!.robbed[`${b.id}:${entry.id}`]).toContain(d0.ticket.gameDate);
    // 実行のあと 3 営業日はその店への依頼を受けない
    const cool = order(m, b, 2, 0, { now: T0 + 4 * 3_600_000 });
    expect(cool.ok).toBe(false);
    if (!cool.ok) expect(cool.reason).toContain('警戒');
  });

  it('L3 店舗破壊: 設備が壊れ在庫が燃え、その日の営業が終わる。再建費を払うまで休業し、払うと 7 営業日の工事のあと再開', () => {
    const { m, b } = setup();
    b.state.money = 10_000_000;
    ok(order(m, b, 3, 0));
    // 壊されたあと: 冷蔵庫も壊れているが、在庫は燃えて冷蔵の食材がないので「食材が傷み始めています」は出さない
    let fridgeNotice: boolean | null = null;
    const d = deviceDay(m, 'u2', T0 + 3_600_000, {
      after: (s) => {
        const c2 = makeCtx();
        for (let i = 0; i < 20; i++) step(s, 0.5, c2);
        fridgeNotice = s.notices.some((n) => n.code === 'fridge:down');
      },
    });
    expect(d.result.ok, JSON.stringify(d.result)).toBe(true);
    expect(fridgeNotice).toBe(false);
    const entry = b.state.company.stores[0]!;
    const cost = rebuildCost(entry.propertyId, b.state.career.stage);
    expect(entry.wreck).toMatchObject({ cost, day: d.ticket.gameDate });
    expect(entry.wreck!.paidDay).toBeUndefined();
    expect(b.state.equipment.every((e) => e.status === 'broken')).toBe(true);
    expect(b.state.inventory).toEqual([]);
    // 次の日: 営業できない（端末でも休業）
    const d2 = deviceDay(m, 'u2', T0 + 2 * 3_600_000);
    expect(d2.result.ok, JSON.stringify(d2.result)).toBe(true);
    expect(b.state.history.find((x) => x.day === d2.ticket.gameDate)?.served ?? 0).toBe(0);
    expect(b.state.company.stores[0]!.wreck?.paidDay).toBeUndefined();
    // 閉店後に再建費を払う（端末の日の中で）
    const d3 = deviceDay(m, 'u2', T0 + 3 * 3_600_000, {
      after: (s) => {
        const r = rebuildStore(s, makeCtx(), s.company.stores[0]!.id);
        expect(r.ok, r.reason).toBe(true);
      },
    });
    expect(d3.result.ok, JSON.stringify(d3.result)).toBe(true);
    expect(b.state.company.stores[0]!.wreck?.paidDay).toBe(d3.ticket.gameDate);
    expect(b.state.transactions.some((t) => t.type === 'rebuild' && t.amount === -cost)).toBe(true);
    // 7 営業日の工事のあと再開
    let now = T0 + 4 * 3_600_000;
    for (let i = 0; i < SABOTAGE.wreck.rebuildDays; i++) {
      const dd = deviceDay(m, 'u2', (now += 3_600_000));
      expect(dd.result.ok, JSON.stringify(dd.result)).toBe(true);
      expect(b.state.history.find((x) => x.day === dd.ticket.gameDate)?.served ?? 0).toBe(0);
    }
    const open = deviceDay(m, 'u2', (now += 3_600_000));
    expect(open.result.ok, JSON.stringify(open.result)).toBe(true);
    expect(b.state.company.stores[0]!.wreck).toBeUndefined();
  });

  it('共同経営のゲストにも見える（残りの課題 g）: 魔人の演出は状態（sabotageFx）にあり、差分の配信でゲストの端末にも同じ姿で届く', () => {
    // 共同経営（GameRoom）は共通市場に入らないので、今は魔人が来ることはない。来ても状態の差分で同じ演出が届くことを確かめる
    const { m, b } = setup();
    ok(order(m, b, 1, 0));
    const t = startDay(m, 'u2', T0 + 3_600_000, 'coop', b.progress.stateVersion);
    if (!t.ok) throw new Error(t.reason);
    const host = clone(b.state);
    const ctx = makeCtx();
    if (host.phase === 'closed') expect(nextDay(host, ctx).ok).toBe(true);
    host.marketDemand = { ...t.ticket.demand };
    host.sabotageOrders = t.ticket.sabotage!.map((x) => ({ ...x }));
    host.tutorial = null;
    expect(applyAction(host, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
    const guest = clone(syncView(host));
    for (let i = 0; i < 40000 && !host.sabotageFx; i++) step(host, 0.25, ctx);
    expect(host.sabotageFx).toBeTruthy();
    for (let i = 0; i < 12; i++) step(host, 0.25, ctx);
    const before = clone(guest);
    applyPatch(guest, diff(before as never, clone(syncView(host)) as never));
    expect(guest.sabotageFx).toEqual(host.sabotageFx);
    expect(demonPose(guest.sabotageFx!, guest.t)).toEqual(demonPose(host.sabotageFx!, host.t));
    expect(demonPose(guest.sabotageFx!, guest.t)).not.toBeNull();
  });

  it('今いない店: 演出は出ず、その日を確定するときに同じ被害が入る（店舗破壊はその店の休業。依頼者には結果が出る）', () => {
    const { m, b } = setup();
    const e2 = addStore(b, 'b2', '13101');
    scout(m, b);
    const view = ok(sabotageOp(m, 'u1', { k: 'view' }, 'v', T0, 0)).view;
    const st = view.targets.find((x) => x.id === b.id)!.stores.find((x) => x.label === '2号店')!;
    ok(order(m, b, 3, 0, { store: st.token }));
    const d = deviceDay(m, 'u2', T0 + 3_600_000);
    expect(d.result.ok, JSON.stringify(d.result)).toBe(true);
    expect(d.ticket.sabotage).toHaveLength(1);
    expect(d.fxSeen).toHaveLength(0);
    const entry = b.state.company.stores.find((x) => x.id === e2.id)!;
    expect(b.state.sabotageLog!.at(-1)).toMatchObject({ storeId: e2.id, level: 3, success: true, rebuild: entry.wreck!.cost });
    expect(entry.wreck!.paidDay).toBeUndefined();
    expect(entry.snapshot!.closedForConstruction).toBe(SABOTAGE.wreckHold);
    expect(entry.snapshot!.equipment.every((x) => x.status === 'broken')).toBe(true);
    expect(entry.snapshot!.inventory).toEqual([]);
    // 今いる本店は無事
    expect(b.state.company.stores[0]!.wreck).toBeUndefined();
    expect(m.sabotage!.jobs[0]).toMatchObject({ status: 'done', result: { rebuild: entry.wreck!.cost } });
    vipAt(m, 'u1', T0 + 7_200_000);
    const mine = ok(sabotageOp(m, 'u1', { k: 'view' }, 'v2', T0 + 7_200_000, 0)).view;
    expect(mine.jobs[0]).toMatchObject({ status: 'done', level: 3, success: true, rebuild: entry.wreck!.cost, storeLabel: '2号店' });
  });

  it('失敗: 魔人は追い返され、被害はないが狙われた会社には知らせる（料金は戻らない）', () => {
    const { m, a, b } = setup();
    ok(order(m, b, 3, 0.99));
    const after = a.state.money;
    const d = deviceDay(m, 'u2', T0 + 3_600_000);
    expect(d.result.ok, JSON.stringify(d.result)).toBe(true);
    expect(b.state.sabotageLog!.at(-1)).toMatchObject({ level: 3, success: false });
    expect(b.state.company.stores[0]!.wreck).toBeUndefined();
    expect(d.state.notices.some((n) => n.text.includes('被害はありませんでした'))).toBe(true);
    expect(a.state.money).toBe(after);
    vipAt(m, 'u1', T0 + 7_200_000);
    const view = ok(sabotageOp(m, 'u1', { k: 'view' }, 'v', T0 + 7_200_000, 0)).view;
    expect(view.jobs[0]).toMatchObject({ status: 'done', success: false });
  });

  it('魔人の演出: 入口から歩いて来て、ローブを脱ぎ、工作をして去る（時刻から決まる）', () => {
    const { m, b } = setup();
    ok(order(m, b, 2, 0));
    let fx: GameState['sabotageFx'] = null;
    deviceDay(m, 'u2', T0 + 3_600_000, {
      after: (s) => {
        fx = s.sabotageFx ?? null;
      },
    });
    expect(fx).not.toBeNull();
    const f = fx!;
    const p0 = demonPose(f, f.t0 + 0.1)!;
    expect(p0.act).toBe('walk');
    expect(p0.robe).toBe(0);
    expect(p0.pos.z).toBeLessThan(0);
    const p1 = demonPose(f, f.t0 + f.arriveSec + 0.5)!;
    expect(p1.act).toBe('disrobe');
    expect(p1.robe).toBeGreaterThan(0);
    const p2 = demonPose(f, f.t0 + f.impactSec + 0.5)!;
    expect(p2.act).toBe('grab');
    expect(p2.robe).toBe(1);
    expect(p2.say).toBeTruthy();
    expect(demonPose(f, f.t0 + 999)).toBeNull();
  });
});

describe('VIP-006 自動営業と確かめ', () => {
  it('0時の自動営業の朝に入る（破壊はその日から休業）。AI 企業はお金が足りれば再建する', () => {
    const { m, b } = setup();
    ok(order(m, b, 3, 0));
    const s = clone(b.state);
    const day = b.progress.lastProcessedGameDate + 1;
    const r = autoPlayDay(s, day, {}, { allowLoan: false, morning: (st) => applyAutoSabotage(m, b, st, day, T0) });
    expect(r.bankrupt).toBe(false);
    expect(s.company.stores[0]!.wreck?.day).toBe(day);
    expect(s.history.find((x) => x.day === day)?.served ?? 0).toBe(0);
    expect(m.sabotage!.jobs[0]!.status).toBe('done');
    // AI 企業の再建
    const ai = clone(s);
    ai.money = 100_000_000;
    const fake = { ...b, kind: 'ai' as const, state: ai };
    applyAutoSabotage(m, fake as MarketCompany, ai, day + 1, T0);
    expect(ai.company.stores[0]!.wreck?.paidDay).toBe(ai.day);
  });

  it('工作を入れない・壊れた店を払わずに直す・奪われた額を変えると受け取らない', () => {
    const { m, b } = setup();
    ok(order(m, b, 1, 0));
    // 工作を入れない
    const drop = deviceDay(m, 'u2', T0 + 3_600_000, { drop: true });
    expect(drop.result.ok).toBe(false);
    expect(drop.result.reject).toContain('緑色の魔人の工作が入っていない');
    // 壊れた店を払わずに直す
    const prev = clone(b.state);
    prev.company.stores[0]!.wreck = { id: 'sbX', day: prev.day - 1, cost: 1_000_000 };
    const next = clone(prev);
    delete next.company.stores[0]!.wreck;
    const v = verifyCommit(prev, next, { gameDate: prev.day, demand: {}, sabotage: [] });
    expect(v.reject).toContain('再建費を払わずに直った店がある');
    // 奪われた額が日の条件より多い
    const p2 = clone(b.state);
    const n2 = clone(p2);
    n2.sabotageLog = [{ id: 'sbY', day: p2.day, storeId: p2.company.stores[0]!.id, storeName: '本店', level: 2, success: true, robbed: 500 }];
    const v2 = verifyCommit(p2, n2, { gameDate: p2.day, demand: {}, sabotage: [{ id: 'sbY', gameDate: p2.day, at: 0.5, storeId: p2.company.stores[0]!.id, level: 2, success: true, loot: { day: 1, amount: 100 } }] });
    expect(v2.reject).toContain('緑色の魔人に奪われた額が合わない');
  });
});
