// 統合修正 v2.0 PHASE 4（WAR-001〜003。オーナーの判断 Q8・Q9）:
//   シェルター ¥20億・弾道ミサイルZ ¥100億（都道府県。今までの核ミサイルの置き換え）・核ミサイル超 ¥1兆（地方）
//   Z はシェルターが 1 発防ぐ。超はシェルターがあっても当たり、休業の日数と壊れる設備が半分（シェルターは使い切る）
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyStrike,
  armorySummary,
  BALANCE,
  blackMarketBuy,
  blackMarketItems,
  buyShelter,
  commitDay,
  createMarket,
  joinMarket,
  jstMidnight,
  launchMissile,
  launchProblem,
  makeCtx,
  nextDay,
  ownStoresInPref,
  playerCompany,
  REGION_PREFS,
  regionLabel,
  shelterProblem,
  startDay,
  step,
  strikeAlertsFor,
  strikeAreaPrefs,
  strikeOrderFor,
  strikeView,
  strikeWeaponName,
  STRIKE_WEAPONS,
  ugEnter,
  verifyCommit,
  type GameState,
  type MarketState,
  type StrikeOrder,
} from '../src';
import { clone } from './helpers';

const X = BALANCE.missile;
const at = (day: string, h = 10) => jstMidnight(day) + h * 3_600_000;
const T0 = at('2026-12-16');
const mk = (aiFill = true): MarketState =>
  createMarket({ id: 'm', name: '兵器の市場', seed: 9, now: T0, settings: { aiFill, maxCompanies: 3, cityCode: '13101' }, creator: { ownerId: 'u1', companyName: '撃つ亭' } });

function setup() {
  const m = mk();
  expect(joinMarket(m, 'u2', '狙われ亭', T0).ok).toBe(true);
  const a = playerCompany(m, 'u1')!;
  const b = playerCompany(m, 'u2')!;
  a.state.armory = { doorOpen: false, bombs: [], missiles: 1, superNukes: 1 };
  return { m, a, b };
}

let tok = 0;
/** 端末で1日を営業する。play は開店前に呼ぶ */
function deviceDay(m: MarketState, owner: string, now: number, play?: (s: GameState) => void) {
  const c = playerCompany(m, owner)!;
  const t = startDay(m, owner, now, `w${++tok}`, c.progress.stateVersion);
  if (!t.ok) throw new Error(t.reason);
  const s = clone(c.state);
  const ctx = makeCtx();
  if (s.phase === 'closed') expect(nextDay(s, ctx).ok).toBe(true);
  s.marketDemand = { ...t.ticket.demand };
  s.strikeOrder = t.ticket.strike ?? null;
  s.tutorial = null;
  play?.(s);
  expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
  for (let i = 0; i < 40000 && (s.phase as string) !== 'closed'; i++) step(s, 0.25, ctx);
  expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
  return { ticket: t.ticket, state: s, result: commitDay(m, owner, now + 60_000, t.ticket.token, s) };
}

/** 店の状態だけを使う着弾の試験用（開店前・チュートリアルなし） */
function storeState(): { s: GameState; sid: string } {
  const m = mk(false);
  const s = clone(playerCompany(m, 'u1')!.state);
  s.tutorial = null;
  if (s.phase === 'closed') expect(nextDay(s, makeCtx()).ok).toBe(true);
  s.money = 10_000_000_000;
  return { s, sid: s.company.stores[0]!.id };
}

describe('WAR-001 値段', () => {
  it('シェルター ¥20億・弾道ミサイルZ ¥100億・核ミサイル超 ¥1兆。闇取引所の品物も新しい名前と値段（核ミサイル ¥5億 は売らない）', () => {
    expect(X.shelterPrice).toBe(2_000_000_000);
    expect(X.price).toBe(10_000_000_000);
    expect(X.superPrice).toBe(1_000_000_000_000);
    const items = blackMarketItems();
    expect(items.find((i) => i.id === 'missile')).toMatchObject({ kind: 'missile', name: '弾道ミサイルZ', price: 10_000_000_000 });
    expect(items.find((i) => i.id === 'nuke_super')).toMatchObject({ kind: 'super', name: '核ミサイル超', price: 1_000_000_000_000, maxQty: 1 });
    expect(items.some((i) => i.name === '核ミサイル' || i.price === 500_000_000)).toBe(false);
    expect(STRIKE_WEAPONS.z.scope).toBe('pref');
    expect(STRIKE_WEAPONS.super.scope).toBe('region');
  });

  it('闇取引所で買うと保管庫に入る。同じ鍵は二度払わない。お金が足りなければ買えない', () => {
    const m = mk(false);
    const c = playerCompany(m, 'u1')!;
    c.state.money = X.superPrice + X.price + 5_000_000_000;
    expect(ugEnter(m, 'u1', T0).ok).toBe(true);
    expect(blackMarketBuy(m, 'u1', 'nuke_super', 1, 'k1', T0).ok).toBe(true);
    expect(c.state.armory?.superNukes).toBe(1);
    expect(c.state.money).toBe(X.price + 5_000_000_000);
    const again = blackMarketBuy(m, 'u1', 'nuke_super', 1, 'k1', T0);
    expect(again.ok && again.duplicate).toBe(true);
    expect(c.state.money).toBe(X.price + 5_000_000_000);
    expect(blackMarketBuy(m, 'u1', 'missile', 1, 'k2', T0).ok).toBe(true);
    expect(c.state.armory?.missiles).toBe(1);
    expect(c.state.money).toBe(5_000_000_000);
    // ¥50億では Z（¥100億）も超（¥1兆）も買えない
    expect(blackMarketBuy(m, 'u1', 'missile', 1, 'k3', T0).ok).toBe(false);
    expect(blackMarketBuy(m, 'u1', 'nuke_super', 1, 'k4', T0).ok).toBe(false);
    expect(armorySummary(c.state)).toMatchObject({ missiles: 1, superNukes: 1 });
  });

  it('シェルターは ¥20億（足りなければ買えない）', () => {
    const { s, sid } = storeState();
    s.money = X.shelterPrice - 1;
    expect(shelterProblem(s, sid)).toContain('資金が足りません');
    s.money = X.shelterPrice + 1000;
    expect(buyShelter(s, makeCtx(), sid).ok).toBe(true);
    expect(s.money).toBe(1000);
    expect(s.company.stores[0]!.shelter?.status).toBe('ready');
  });
});

describe('WAR-002 弾道ミサイルZ（都道府県）', () => {
  it('前の保存の核ミサイルは弾道ミサイルZとして 1:1 で撃てる。都道府県に店がある会社すべてが対象で、知らせに兵器・撃った会社・地域・日時が入る', () => {
    const { m, a, b } = setup();
    // 前の保存（核ミサイル 2 発。超の数はない）
    a.state.armory = { doorOpen: false, bombs: [], missiles: 2 };
    const r = launchMissile(m, 'u1', '13', T0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.strike.weapon).toBeUndefined();
    expect(r.strike.prefName).toBe('東京都');
    expect(a.state.armory?.missiles).toBe(1);
    expect(Object.keys(r.strike.schedule)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(m.decisions.at(-1)?.text).toContain('撃つ亭が東京都に弾道ミサイルZを発射しました');
    const v = strikeView(m, 'u2', T0);
    expect(v.news[0]).toMatchObject({ attackerName: '撃つ亭', prefName: '東京都', launchedAt: T0 });
    expect(v.news[0]?.weapon).toBeUndefined();
    expect(v.incoming[0]).toMatchObject({ attackerName: '撃つ亭', prefName: '東京都' });
    expect(strikeWeaponName(v.incoming[0]?.weapon)).toBe('弾道ミサイルZ');
    expect(v).toMatchObject({ price: X.price, superPrice: X.superPrice, shelterPrice: X.shelterPrice, missiles: 0, superNukes: 0 });
    // 保管庫の数は見ている会社のもの
    expect(strikeView(m, 'u1', T0)).toMatchObject({ missiles: 1, superNukes: 0 });
    // 地方の名前では撃てない・超がなければ超は撃てない
    expect(launchProblem(m, 'u1', '関東', T0)).toContain('都道府県');
    expect(launchProblem(m, 'u1', '関東', T0, 'super')).toContain('核ミサイル超がありません');
  });

  it('着弾待ちの前の核ミサイル（兵器の種類がない）はそのまま弾道ミサイルZとして着弾する', () => {
    const { m, a, b } = setup();
    expect(launchMissile(m, 'u1', '13', T0).ok).toBe(true);
    const st = m.strikes!.at(-1)!;
    delete st.weapon;
    const sc = st.schedule[b.id]!;
    const order = strikeOrderFor(m, b, sc.day);
    expect(order).toMatchObject({ id: st.id, attackerName: '撃つ亭', prefName: '東京都' });
    expect(order?.weapon).toBeUndefined();
    expect(strikeAlertsFor(m, b)[0]?.weapon).toBeUndefined();
    void a;
  });

  it('シェルターが 1 発防ぐ（休業も設備の故障もない）', () => {
    const { s, sid } = storeState();
    expect(buyShelter(s, makeCtx(), sid).ok).toBe(true);
    const order: StrikeOrder = { id: 'ms1', gameDate: s.day, at: 0.5, stores: [sid], attackerName: '撃つ亭', prefName: '東京都' };
    const r = applyStrike(s, makeCtx(), order, 'auto');
    expect(r).toEqual({ hit: [], sheltered: [sid] });
    expect(s.company.stores[0]!.shelter).toMatchObject({ status: 'active', strikeId: 'ms1' });
    expect(s.closedForConstruction).toBe(0);
    expect(s.equipment.some((e) => e.status === 'broken')).toBe(false);
    expect(s.notices.at(-1)?.text).toContain('撃つ亭の弾道ミサイルZから守りました');
  });
});

describe('WAR-003 核ミサイル超（地方）', () => {
  it('地方を選んで撃つと、その地方のすべての都道府県に店がある会社が対象。ほかの地方の店には当たらない', () => {
    const { m, a, b } = setup();
    // b の店を神奈川県へ（関東地方・東京都ではない）
    b.state.company.stores[0]!.location = '14100';
    expect(launchProblem(m, 'u1', '火星', T0, 'super')).toContain('地方を選んで');
    const r = launchMissile(m, 'u1', '関東', T0, 'super');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.strike).toMatchObject({ weapon: 'super', region: '関東', prefName: '関東地方', pref: '' });
    expect(Object.keys(r.strike.schedule)).toEqual(expect.arrayContaining([a.id, b.id]));
    // 超を 1 発使い、Z は減らない。もう超はない（二重に撃てない）
    expect(a.state.armory).toMatchObject({ missiles: 1, superNukes: 0 });
    expect(launchMissile(m, 'u1', '関東', T0, 'super')).toMatchObject({ ok: false });
    expect(m.decisions.at(-1)?.text).toContain('撃つ亭が関東地方に核ミサイル超を発射しました');
    // 着弾の指示は地方の店（神奈川の店）を含む
    const order = strikeOrderFor(m, b, r.strike.schedule[b.id]!.day);
    expect(order).toMatchObject({ weapon: 'super', prefName: '関東地方', stores: [b.state.company.stores[0]!.id] });
    const v = strikeView(m, 'u2', T0);
    expect(v.incoming[0]).toMatchObject({ weapon: 'super', prefName: '関東地方', attackerName: '撃つ亭' });
    expect(v.news[0]).toMatchObject({ weapon: 'super', prefName: '関東地方', launchedAt: T0 });
    // 弾道ミサイルZ で東京都を撃っても、神奈川の店には当たらない
    const z = launchMissile(m, 'u1', '13', T0);
    expect(z.ok && Object.keys(z.strike.schedule).includes(b.id)).toBe(false);
    // ほかの地方（近畿）には誰の店もない
    a.state.armory!.superNukes = 1;
    const k = launchMissile(m, 'u1', '近畿', T0, 'super');
    expect(k.ok && Object.keys(k.strike.schedule)).toEqual([]);
    expect(ownStoresInPref(m, 'u1', '関東', 'super').length).toBe(a.state.company.stores.length);
    expect(ownStoresInPref(m, 'u1', '近畿', 'super')).toEqual([]);
  });

  it('地方の区分は出店の範囲と同じ 8 地方で、47 都道府県を重なりなく分ける', () => {
    const all = Object.keys(REGION_PREFS).flatMap((r) => strikeAreaPrefs('super', r));
    expect(Object.keys(REGION_PREFS)).toHaveLength(8);
    expect(all).toHaveLength(47);
    expect(new Set(all).size).toBe(47);
    expect(regionLabel('北海道')).toBe('北海道');
    expect(regionLabel('九州・沖縄')).toBe('九州・沖縄地方');
  });

  it('シェルターがない店: 7 営業日の休業・設備は全部壊れ・在庫は燃える', () => {
    const { s, sid } = storeState();
    const n = s.equipment.length;
    expect(n).toBeGreaterThan(1);
    const order: StrikeOrder = { id: 'ms2', gameDate: s.day, at: 0.5, stores: [sid], attackerName: '撃つ亭', prefName: '関東地方', weapon: 'super' };
    const r = applyStrike(s, makeCtx(), order, 'auto');
    expect(r).toEqual({ hit: [sid], sheltered: [] });
    expect(s.closedForConstruction).toBe(X.closeDays);
    expect(s.equipment.filter((e) => e.status === 'broken')).toHaveLength(n);
    expect(s.inventory).toEqual([]);
    expect(s.company.stores[0]!.strikeHit?.closeDays).toBeUndefined();
    const text = s.notices.at(-1)?.text ?? '';
    expect(text).toContain('撃つ亭の核ミサイル超が関東地方');
    expect(text).toContain(`${X.closeDays}営業日の休業`);
  });

  it('シェルターがある店: 当たるが、休業の日数と壊れる設備が半分。シェルターは使い切る', () => {
    const { s, sid } = storeState();
    const n = s.equipment.length;
    expect(buyShelter(s, makeCtx(), sid).ok).toBe(true);
    const order: StrikeOrder = { id: 'ms3', gameDate: s.day, at: 0.5, stores: [sid], attackerName: '撃つ亭', prefName: '関東地方', weapon: 'super' };
    const r = applyStrike(s, makeCtx(), order, 'auto');
    expect(r).toEqual({ hit: [sid], sheltered: [] });
    const half = Math.ceil(X.closeDays * X.superShelterFactor);
    expect(half).toBe(4);
    expect(s.closedForConstruction).toBe(half);
    expect(s.company.stores[0]!.shelter).toBeUndefined();
    expect(s.company.stores[0]!.strikeHit).toMatchObject({ strikeId: 'ms3', closeDays: half });
    expect(s.equipment.filter((e) => e.status === 'broken')).toHaveLength(Math.ceil(n / 2));
    expect(s.notices.at(-1)?.text).toContain('核シェルターで被害は半分');
  });

  it('営業中に当たる（シェルターあり）: サーバーが受け取り、次の日から 4 営業日休業。シェルターを残したまま送ると受け取らない', { timeout: 180_000 }, () => {
    const { m, b } = setup();
    b.state.money = X.shelterPrice + 300_000_000;
    const sid = b.state.company.stores[0]!.id;
    expect(launchMissile(m, 'u1', '関東', T0, 'super').ok).toBe(true);
    let now = T0;
    for (let i = 0; i < X.delayDays - 1; i++) {
      now += 3_600_000;
      const d = deviceDay(m, 'u2', now, i === 0 ? (s) => expect(applyAction(s, 'p1', { type: 'buyShelter', storeId: sid }, makeCtx()).ok).toBe(true) : undefined);
      expect(d.ticket.strike ?? null).toBeNull();
      expect(d.result.ok, JSON.stringify(d.result)).toBe(true);
    }
    expect(b.state.company.stores[0]!.shelter?.status).toBe('ready');
    const before = clone(b.state);
    now += 3_600_000;
    const d = deviceDay(m, 'u2', now);
    expect(d.ticket.strike).toMatchObject({ weapon: 'super', prefName: '関東地方', stores: [sid] });
    expect(d.result.ok, JSON.stringify(d.result)).toBe(true);
    const s = d.state;
    expect(s.strikeFx?.shelter).toBe(false);
    expect(s.company.stores[0]!.shelter).toBeUndefined();
    expect(s.company.stores[0]!.strikeHit).toMatchObject({ pendingClose: true, closeDays: 4 });
    // 市場の記録に兵器・撃った会社・地域・被害が残る
    expect(m.decisions.map((x) => x.text)).toContain('☢ 撃つ亭の核ミサイル超が狙われ亭の関東地方の店に着弾しました（1店が被害（うち1店はシェルターで半分）・最長4営業日の休業）');
    const s2 = clone(s);
    expect(nextDay(s2, makeCtx()).ok).toBe(true);
    expect(s2.phase).toBe('closed');
    expect(s2.closedForConstruction).toBe(4 - 1);
    // 同じ日を、シェルターが守ったことにして送ると受け取らない（超はシェルターでは防げない）
    const ticket = { gameDate: d.ticket.gameDate, demand: d.ticket.demand, strike: d.ticket.strike };
    expect(verifyCommit(before, s, ticket).reject).toEqual([]);
    const fake = clone(s);
    fake.company.stores[0]!.shelter = { status: 'active', until: fake.day + X.shelterDays, strikeId: d.ticket.strike!.id };
    delete fake.company.stores[0]!.strikeHit;
    expect(verifyCommit(before, fake, ticket).reject).toContain('ミサイルを防いでいないシェルターが起動している');
  });

  it('保管庫の超の数を端末で書き換えた日は受け取らない', () => {
    const m = mk(false);
    const c = playerCompany(m, 'u1')!;
    const t = startDay(m, 'u1', T0, 'tamper', c.progress.stateVersion);
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    const s = clone(c.state);
    s.tutorial = null;
    s.marketDemand = { ...t.ticket.demand };
    const ctx = makeCtx();
    if (s.phase === 'closed') expect(nextDay(s, ctx).ok).toBe(true);
    s.armory = { doorOpen: false, bombs: [], superNukes: 3 };
    expect(applyAction(s, 'p1', { type: 'openShop' }, ctx).ok).toBe(true);
    for (let i = 0; i < 40000 && (s.phase as string) !== 'closed'; i++) step(s, 0.25, ctx);
    expect(applyAction(s, 'p1', { type: 'finalizeDay' }, ctx).ok).toBe(true);
    const v = verifyCommit(c.state, s, { gameDate: t.ticket.gameDate, demand: t.ticket.demand });
    expect(v.reject).toContain('核ミサイル超の数が変わっている');
  });

  it('AI 企業は新しい値段（¥20億）でシェルターを買う（お金が足りないときは買わない）', () => {
    const { m } = setup();
    const ais = m.companies.filter((c) => c.kind === 'ai' && c.status === 'active');
    expect(ais.length).toBeGreaterThan(0);
    const [rich, poor] = [ais[0]!, ais[1]];
    rich.state.money = X.shelterPrice + X.aiReserve + 1;
    if (poor) poor.state.money = X.shelterPrice - 1;
    expect(launchMissile(m, 'u1', '関東', T0, 'super').ok).toBe(true);
    expect(rich.state.company.stores[0]!.shelter?.status).toBe('ready');
    expect(rich.state.money).toBe(X.aiReserve + 1);
    if (poor) expect(poor.state.company.stores[0]!.shelter).toBeUndefined();
  });
});
