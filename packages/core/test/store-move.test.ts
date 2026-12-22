// 店を会社から会社へ移す（SELECTION POKER の店舗の卓。計画 docs/SELECTION_POKER_PLAN.md 5）:
// 評価額・賭けられない店・id と日付の付け直し・両方の会社の差分・端末の追いつき・次の日の受け取り（verify.ts）・営業中の会社の待ち
import { describe, expect, it } from 'vitest';
import {
  adoptStore,
  applyServerOp,
  autoPlayDay,
  BALANCE,
  changedStores,
  checkMoney,
  commitDay,
  createMarket,
  enterStore,
  finishSync,
  jstMidnight,
  joinMarket,
  makeCtx,
  marketCatchUp,
  openStore,
  playerCompany,
  runSync,
  serverOpConflict,
  spMarketCharge,
  spMarketMove,
  spMarketStores,
  stakeProblem,
  STAKE_MIN_VALUE,
  startDay,
  storeDigests,
  storeReport,
  storeValue,
  ugEnter,
  ugLeave,
  type GameState,
  type MarketCompany,
  type MarketState,
  type StoreEntry,
} from '../src';
import { addBot, clone } from './helpers';

const M = 1_000_000;
const T0 = jstMidnight('2026-12-22') + 10 * 3_600_000;
const ctx = makeCtx();

let tok = 0;
/** 端末で 1 日を営業して送る（自動営業の計算で代わりにする） */
function day(m: MarketState, owner: string, dev: GameState, now = T0) {
  const c = playerCompany(m, owner)!;
  const token = `t${++tok}`;
  const t = startDay(m, owner, now, token, c.progress.stateVersion);
  if (!t.ok) throw new Error(`${t.code}: ${t.reason}`);
  autoPlayDay(dev, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
  const r = commitDay(m, owner, now + 1000, token, clone(dev));
  if (!r.ok) throw new Error(`${r.reason}\n${(r as { detail?: string[] }).detail?.join('\n') ?? ''}`);
  return r;
}

/** 支店を n 店出す（サーバーの状態に直接。設備を足して評価額を最低より上にする） */
function branches(c: MarketCompany, props: string[], rich = true): StoreEntry[] {
  const s = c.state;
  const phase = s.phase;
  s.phase = 'closed';
  s.tutorial = null;
  s.money += 2_000 * M;
  s.career.stage = Math.max(s.career.stage, BALANCE.company.unlockStage);
  s.reputation = 4.5;
  const out: StoreEntry[] = [];
  for (const p of props) {
    const mgr = addBot(s, 'cook', 0.7, 9000);
    const part = addBot(s, 'server', 0.6, 7000);
    const r = openStore(s, ctx, p, mgr.id);
    if (!r.ok) throw new Error(r.reason);
    const e = s.company.stores.find((x) => x.id === r.storeId)!;
    s.employees = s.employees.filter((x) => x.id !== part.id);
    e.snapshot!.employees.push(part);
    e.snapshot!.closedForConstruction = 0;
    if (rich) {
      for (let i = 0; i < 30; i++) e.snapshot!.equipment.push({ ...clone(e.snapshot!.equipment.find((x) => x.type === 'soup_pot') ?? e.snapshot!.equipment[0]!), id: `e${s.nextId++}`, placed: false });
      e.snapshot!.inventory.push({ id: `lot${s.nextId++}`, itemId: 'bones', qty: 200_000, unitCost: 100, quality: 1, createdDay: s.day, expiresDay: s.day + 90 });
    }
    out.push(e);
  }
  // 出店のお金の取引は、元手の確かめ（checkMoney）に入らないよう、台帳の外で足した分をそのまま基準にする
  s.phase = phase;
  c.progress.stateVersion += 1;
  checkMoney(c);
  return out;
}

/** 2 社の市場。それぞれ days 日営業して、支店を持って地下にいる */
function mk(days: [number, number] = [2, 2], props: [string[], string[]] = [['residential', 'station'], ['residential']]) {
  const m = createMarket({ id: 'm', name: '店の市場', seed: 21, now: T0, settings: { aiFill: false }, creator: { ownerId: 'u1', companyName: '一号屋' } });
  joinMarket(m, 'u2', '二号屋', T0);
  const dev: Record<string, GameState> = {};
  const all: Record<string, string[]> = {};
  (['u1', 'u2'] as const).forEach((u, k) => {
    const c = playerCompany(m, u)!;
    all[u] = branches(c, props[k]!).map((e) => e.id);
    dev[u] = clone(c.state);
    for (let i = 0; i < days[k]!; i++) day(m, u, dev[u]!);
  });
  const enter = () => {
    for (const u of ['u1', 'u2']) expect(ugEnter(m, u, T0 + 3000, dev[u]!.money, storeDigests(dev[u]!)).ok).toBe(true);
  };
  enter();
  return { m, dev, all, enter, c1: playerCompany(m, 'u1')!, c2: playerCompany(m, 'u2')! };
}
const NOW = T0 + 3100;

/** 端末: 差分を受け取って追いつく（app の catchUp と同じ） */
function catchUp(m: MarketState, owner: string, dev: GameState, since: number): number {
  const r = marketCatchUp(m, owner, since);
  if (!r || !('ops' in r)) throw new Error('reload');
  // 通信と同じく JSON で渡す
  for (const op of clone(r.ops)) {
    expect(serverOpConflict(dev, op)).toBe(false);
    applyServerOp(dev, op);
  }
  return r.version;
}

const ids = (s: GameState) => s.company.stores.map((e) => e.id);
function allIds(s: GameState): string[] {
  const out: string[] = [];
  for (const e of s.company.stores) {
    const p = e.snapshot ?? s;
    out.push(...p.employees.map((x) => x.id), ...p.equipment.map((x) => x.id), ...p.inventory.map((x) => x.id), ...p.bowls.map((x) => x.id));
  }
  return out;
}

describe('店の評価額と、賭けられない店', () => {
  it('評価額 ＝ 設備の売値 ＋ 在庫と届く予定 ＋ 直近 7 日の利益の平均 × 30（赤字は 0）', () => {
    const { c1, all } = mk();
    const s = c1.state;
    const e = s.company.stores.find((x) => x.id === all.u1![0])!;
    const v = storeValue(s, e);
    const p = e.snapshot!;
    p.history = [1, 2, 3, 4, 5, 6, 7, 8].map((d) => ({ ...clone(p.history[0]!), day: d, operatingProfit: d === 1 ? 99 * M : 700_000 }));
    expect(storeValue(s, e)).toEqual({ equipment: v.equipment, stock: v.stock, profit: 700_000, total: v.equipment + v.stock + 21 * M });
    for (const r of p.history) r.operatingProfit = -50_000;
    expect(storeValue(s, e)).toEqual({ equipment: v.equipment, stock: v.stock, profit: -50_000, total: v.equipment + v.stock });
    p.deliveries.push({ id: 'dlx', itemId: 'bones', qty: 1000, unitCost: 3, arriveDay: s.day + 1, arriveAt: null });
    expect(storeValue(s, e).stock).toBe(v.stock + 3000);
  });

  it('本店・今入っている店・壊れた店・工事中・閉店後に手を加えた店・評価額 1,000 万円未満は賭けられない', () => {
    const { m, c1, all } = mk();
    const s = c1.state;
    const [a, b] = all.u1!.map((id) => s.company.stores.find((x) => x.id === id)!) as [StoreEntry, StoreEntry];
    expect(stakeProblem(s, a)).toBeNull();
    expect(stakeProblem(s, s.company.stores[0]!)).toBe('home');
    expect(stakeProblem(s, a, [a.id])).toBe('changed');
    a.wreck = { id: 'j1', day: s.day, cost: 1 };
    expect(stakeProblem(s, a)).toBe('broken');
    delete a.wreck;
    a.strikeHit = { strikeId: 'st1', day: s.day };
    expect(stakeProblem(s, a)).toBe('broken');
    delete a.strikeHit;
    a.snapshot!.closedForConstruction = 2;
    expect(stakeProblem(s, a)).toBe('works');
    a.snapshot!.closedForConstruction = 0;
    b.snapshot!.equipment = [];
    b.snapshot!.inventory = [];
    b.snapshot!.deliveries = [];
    for (const r of b.snapshot!.history) r.operatingProfit = 0;
    expect(storeValue(s, b).total).toBeLessThan(STAKE_MIN_VALUE);
    expect(stakeProblem(s, b)).toBe('low');
    const r = spMarketStores(m, 'u1', NOW);
    expect(r).toMatchObject({ ok: true, lots: [{ id: a.id, value: storeValue(s, a).total, staff: 2 }], blocked: [{ why: 'home' }, { id: b.id, why: 'low' }] });
  });

  it('店に入った（本店を離れた）人は、入っている店も本店も賭けられない', () => {
    const { c1, all } = mk();
    const s = c1.state;
    s.phase = 'closed';
    expect(enterStore(s, ctx, all.u1![0]!).ok).toBe(true);
    expect(s.company.stores.map((e) => stakeProblem(s, e))).toEqual(['home', 'active', null]);
  });

  it('端末と中身が違う店だけを見つける（方針・店名は違ってもよい）。印が届いていない前の端末は全部', () => {
    const { m, c1, dev, all } = mk();
    expect(changedStores(c1.state, storeDigests(dev.u1!))).toEqual([]);
    const d = clone(dev.u1!);
    const [a, b] = all.u1!.map((id) => d.company.stores.find((x) => x.id === id)!) as [StoreEntry, StoreEntry];
    a.policy.priceMult = 1.2;
    a.name = '新しい名前';
    expect(changedStores(c1.state, storeDigests(d))).toEqual([]);
    b.snapshot!.employees.pop();
    expect(changedStores(c1.state, storeDigests(d))).toEqual([b.id]);
    a.snapshot!.equipment.pop();
    d.company.stores = d.company.stores.filter((x) => x.id !== b.id);
    expect(changedStores(c1.state, storeDigests(d))).toEqual([a.id, b.id]);
    ugLeave(m, c1.id);
    expect(ugEnter(m, 'u1', NOW, d.money, storeDigests(d)).ok).toBe(true);
    expect(spMarketStores(m, 'u1', NOW)).toMatchObject({ ok: true, lots: [], blocked: [{ why: 'home' }, { why: 'changed' }, { why: 'changed' }] });
    ugLeave(m, c1.id);
    expect(ugEnter(m, 'u1', NOW, d.money).ok).toBe(true);
    expect(spMarketStores(m, 'u1', NOW)).toMatchObject({ ok: true, lots: [] });
    ugLeave(m, c1.id);
    expect(spMarketStores(m, 'u1', NOW).ok).toBe(false);
    expect(spMarketStores(m, 'zz', NOW).ok).toBe(false);
  });
});

describe('id と日付の付け直し', () => {
  it('店の中の id は全部新しくなり、つながり（店長・席の丼・台の丼・投稿した動画）は切れない。元の店は変わらない', () => {
    const { c1, all } = mk();
    const e = c1.state.company.stores.find((x) => x.id === all.u1![0])!;
    const p = e.snapshot!;
    p.seats[0]!.bowlId = p.bowls[0]!.id;
    p.employees[0]!.injury = { day: 2, until: 9 };
    p.employees[0]!.availableFrom = 3;
    p.employees[1]!.dateShifts = { '5': null };
    e.shelter = { status: 'active', until: 12, strikeId: 'st3' };
    e.deputies = [{ day: 3, employeeId: p.employees[1]!.id, by: 'x', atDay: 2, atT: 0 }];
    const before = JSON.stringify(e);
    const r = adoptStore(e, { tag: 'k7', dayShift: 10, fromShop: c1.state.shopName, toShop: '二号屋' });
    expect(JSON.stringify(e)).toBe(before);
    const q = r.snapshot!;
    expect(r.id).toBe('store1~k7');
    const olds = new Set([...p.employees, ...p.equipment, ...p.inventory, ...p.bowls].map((x) => x.id));
    const news = [...q.employees, ...q.equipment, ...q.inventory, ...q.bowls].map((x) => x.id);
    expect(new Set(news).size).toBe(news.length);
    expect(news.every((id) => id.endsWith('~k7') && !olds.has(id))).toBe(true);
    expect(q.employees.map((x) => x.profile.name)).toEqual(p.employees.map((x) => x.profile.name));
    expect(r.managerId).toBe(q.employees[p.employees.findIndex((x) => x.id === e.managerId)]!.id);
    expect(q.seats[0]!.bowlId).toBe(q.bowls[0]!.id);
    expect(q.seats.map((x) => x.id)).toEqual(p.seats.map((x) => x.id));
    expect(r.deputies![0]).toMatchObject({ day: 13, atDay: 12, employeeId: q.employees[1]!.id });
    // 日付: 日報・在庫の期限・採用日・けが・シフト・シェルター
    expect(q.history.map((x) => x.day)).toEqual(p.history.map((x) => x.day + 10));
    expect(q.inventory.map((x) => x.expiresDay)).toEqual(p.inventory.map((x) => x.expiresDay + 10));
    expect(q.employees[0]).toMatchObject({ injury: { day: 12, until: 19 }, availableFrom: 13 });
    expect(Object.keys(q.employees[1]!.dateShifts!)).toEqual(['15']);
    expect(r.shelter).toEqual({ status: 'active', until: 22, strikeId: 'st3' });
    expect(r.openedDay).toBe(e.openedDay + 10);
    // 自動で付いた店名は、受け取る会社の屋号に
    expect(r.name).toBe(e.name.replace(c1.state.shopName, '二号屋'));
    // 評価額は変わらない
    expect(q.equipment.length).toBe(p.equipment.length);
    // もう一度移しても、印は 1 つだけ
    const r2 = adoptStore(r, { tag: 'k8', dayShift: -40, fromShop: '二号屋', toShop: '三号屋' });
    expect(r2.id).toBe('store1~k8');
    expect(r2.snapshot!.employees.every((x) => /^[a-z]+\d+~k8$/.test(x.id))).toBe(true);
    expect(r2.openedDay).toBe(0);
    expect(r2.snapshot!.history).toEqual([]);
  });

  it('前の版の従業員（見た目の番号がない）は、id が変わっても顔が変わらない。自分で付けた店名は残る', () => {
    const { c1, all } = mk();
    const e = c1.state.company.stores.find((x) => x.id === all.u1![0])!;
    delete e.snapshot!.employees[0]!.profile.look;
    e.snapshot!.employees[1]!.profile.look = 77;
    e.name = '伝説の店';
    const r = adoptStore(e, { tag: '1', dayShift: 0, fromShop: c1.state.shopName, toShop: '二号屋' });
    expect(r.snapshot!.employees[0]!.profile.look).toBeGreaterThanOrEqual(0);
    expect(r.snapshot!.employees[1]!.profile.look).toBe(77);
    expect(r.name).toBe('伝説の店');
  });
});

describe('会社から会社へ', () => {
  it('負けた会社から消え、勝った会社に入る。端末は差分で追いつき、サーバーと同じ中身になる。お金は変わらない。同じ鍵では一度だけ', () => {
    const { m, dev, all, c1, c2 } = mk();
    const v1 = c1.progress.stateVersion;
    const v2 = c2.progress.stateVersion;
    const money = [c1.state.money, c2.state.money];
    const value = storeValue(c1.state, c1.state.company.stores.find((e) => e.id === all.u1![1])!).total;
    const order = { key: 'sp:g:1', to: 'u2', from: [{ pid: 'u1', stores: [all.u1![1]!] }] };
    expect(spMarketMove(m, order, NOW)).toEqual({ ok: true, queued: false, moved: 1 });
    expect(ids(c1.state)).not.toContain(all.u1![1]);
    const got = c2.state.company.stores.at(-1)!;
    expect(got.id).toBe('store1~1');
    expect(storeValue(c2.state, got).total).toBe(value);
    expect([c1.state.money, c2.state.money]).toEqual(money);
    expect([checkMoney(c1), checkMoney(c2)]).toEqual([0, 0]);
    expect([c1.progress.stateVersion, c2.progress.stateVersion]).toEqual([v1 + 1, v2 + 1]);
    // 差分の記録には店の中身を残さない（大きくしない）
    expect(JSON.stringify(m.journals).length).toBeLessThan(2000);
    expect(spMarketMove(m, order, NOW)).toEqual({ ok: true, queued: false, moved: 0 });
    expect(c2.state.company.stores.length).toBe(3);
    // もらった店はすぐ次の勝負に賭けられる
    expect(spMarketStores(m, 'u2', NOW)).toMatchObject({ ok: true, lots: expect.arrayContaining([expect.objectContaining({ id: got.id })]) });
    catchUp(m, 'u1', dev.u1!, v1);
    catchUp(m, 'u2', dev.u2!, v2);
    expect(clone(dev.u1!.company.stores)).toEqual(clone(c1.state.company.stores));
    expect(clone(dev.u2!.company.stores)).toEqual(clone(c2.state.company.stores));
    expect(m.decisions.at(-1)!.text).toContain('二号屋に渡しました');
  });

  it('次の日も受け取られる（verify）: 日付が違う会社どうし（勝った会社が 3 日先・3 日前）でも、もらった店が営業して日報に入る', () => {
    for (const days of [
      [2, 5],
      [5, 2],
    ] as [number, number][]) {
      const { m, dev, all, c1, c2 } = mk(days);
      const v = [c1.progress.stateVersion, c2.progress.stateVersion];
      expect(spMarketMove(m, { key: 'k', to: 'u2', from: [{ pid: 'u1', stores: all.u1! }] }, NOW)).toMatchObject({ moved: 2 });
      catchUp(m, 'u1', dev.u1!, v[0]!);
      catchUp(m, 'u2', dev.u2!, v[1]!);
      ugLeave(m, c1.id);
      ugLeave(m, c2.id);
      const all2 = allIds(c2.state);
      expect(new Set(all2).size).toBe(all2.length);
      for (let i = 0; i < 2; i++) {
        const r1 = day(m, 'u1', dev.u1!);
        const r2 = day(m, 'u2', dev.u2!);
        expect([r1.flags, r2.flags]).toEqual([undefined, undefined]);
      }
      const last = c2.progress.lastProcessedGameDate;
      expect(last).toBe(days[1] + 2);
      const cr = c2.state.company.history.at(-1)!;
      expect(cr.stores.map((x) => x.storeId).sort()).toEqual(ids(c2.state).sort());
      for (const e of c2.state.company.stores.slice(1)) expect(storeReport(c2.state, e, last)?.served ?? 0).toBeGreaterThan(0);
      expect(c1.state.company.stores.length).toBe(1);
    }
  });

  it('もらった店に入って営業しても受け取られる', () => {
    const { m, dev, all, c1, c2 } = mk();
    const v = c2.progress.stateVersion;
    spMarketMove(m, { key: 'k', to: 'u2', from: [{ pid: 'u1', stores: [all.u1![0]!] }] }, NOW);
    catchUp(m, 'u2', dev.u2!, v);
    ugLeave(m, c1.id);
    ugLeave(m, c2.id);
    const d = dev.u2!;
    const id = d.company.stores.at(-1)!.id;
    const phase = d.phase;
    d.phase = 'closed';
    expect(enterStore(d, ctx, id).ok).toBe(true);
    d.phase = phase;
    const r = day(m, 'u2', d);
    expect(r.flags).toBeUndefined();
    expect(c2.state.company.activeStoreId).toBe(id);
  });

  it('行ったり来たりしても id はぶつからない。もらってすぐ失った店も、端末は 2 つの差分で追いつく', () => {
    const { m, dev, all, c1, c2 } = mk();
    const v = [c1.progress.stateVersion, c2.progress.stateVersion];
    spMarketMove(m, { key: 'a', to: 'u2', from: [{ pid: 'u1', stores: all.u1! }] }, NOW);
    const back = c2.state.company.stores.slice(-2).map((e) => e.id);
    spMarketMove(m, { key: 'b', to: 'u1', from: [{ pid: 'u2', stores: [...back, all.u2![0]!] }] }, NOW);
    expect([c1.state.company.stores.length, c2.state.company.stores.length]).toEqual([4, 1]);
    const a = allIds(c1.state);
    expect(new Set(a).size).toBe(a.length);
    catchUp(m, 'u1', dev.u1!, v[0]!);
    catchUp(m, 'u2', dev.u2!, v[1]!);
    expect(clone(dev.u1!.company.stores)).toEqual(clone(c1.state.company.stores));
    expect(clone(dev.u2!.company.stores)).toEqual(clone(c2.state.company.stores));
  });

  it('端末で手を加えた・入っている店を失う差分は、入れずにまるごと読み直す', () => {
    const { m, dev, all, c1 } = mk();
    const v = c1.progress.stateVersion;
    spMarketMove(m, { key: 'a', to: 'u2', from: [{ pid: 'u1', stores: [all.u1![0]!] }] }, NOW);
    const r = marketCatchUp(m, 'u1', v)!;
    if (!('ops' in r)) throw new Error('reload');
    const op = r.ops[0]!;
    const same = clone(dev.u1!);
    expect(serverOpConflict(same, op)).toBe(false);
    const moved = clone(dev.u1!);
    moved.company.stores.find((e) => e.id === all.u1![0])!.snapshot!.employees.pop();
    expect(serverOpConflict(moved, op)).toBe(true);
    const inside = clone(dev.u1!);
    inside.phase = 'closed';
    enterStore(inside, ctx, all.u1![0]!);
    expect(serverOpConflict(inside, op)).toBe(true);
    // もう手元にない店は、そのまま
    const gone = clone(dev.u1!);
    gone.company.stores = gone.company.stores.filter((e) => e.id !== all.u1![0]);
    expect(serverOpConflict(gone, op)).toBe(false);
  });

  it('端末で営業中の会社があれば待ち、その日が終わったら動かす（端末は次の差分で追いつく）', () => {
    const { m, dev, all, c1, c2 } = mk();
    ugLeave(m, c1.id);
    const t = startDay(m, 'u1', NOW, 'open1', c1.progress.stateVersion);
    if (!t.ok) throw new Error(t.reason);
    const o = { key: 'q', to: 'u2', from: [{ pid: 'u1', stores: [all.u1![0]!] }] };
    expect(spMarketMove(m, o, NOW)).toEqual({ ok: true, queued: true, moved: 0 });
    expect(spMarketMove(m, o, NOW)).toEqual({ ok: true, queued: true, moved: 0 });
    expect(m.storeMoves).toHaveLength(1);
    expect(ids(c1.state)).toContain(all.u1![0]);
    autoPlayDay(dev.u1!, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
    const r = commitDay(m, 'u1', NOW + 1000, 'open1', clone(dev.u1!));
    if (!r.ok) throw new Error(r.reason);
    expect(m.storeMoves).toBeUndefined();
    expect(ids(c1.state)).not.toContain(all.u1![0]);
    expect(c2.state.company.stores.length).toBe(3);
    // 答えの版は店を動かす前のもの: 端末は差分で追いつく
    expect(r.stateVersion).toBe(c1.progress.stateVersion - 1);
    catchUp(m, 'u1', dev.u1!, r.stateVersion!);
    expect(clone(dev.u1!.company.stores)).toEqual(clone(c1.state.company.stores));
    day(m, 'u1', dev.u1!);
  });

  it('勝った会社が営業中なら、負けた会社からはすぐ出して（閉めて売れないように）預かり、営業が終わったら入れる', () => {
    const { m, dev, all, c1, c2 } = mk([4, 2]);
    ugLeave(m, c2.id);
    const t = startDay(m, 'u2', NOW, 'open3', c2.progress.stateVersion);
    if (!t.ok) throw new Error(t.reason);
    const v = c1.progress.stateVersion;
    expect(spMarketMove(m, { key: 'w', to: 'u2', from: [{ pid: 'u1', stores: all.u1! }] }, NOW)).toMatchObject({ queued: true });
    expect(c1.state.company.stores.length).toBe(1);
    expect(m.storeMoves![0]!.held.length).toBe(2);
    expect(spMarketStores(m, 'u1', NOW)).toMatchObject({ ok: true, lots: [] });
    catchUp(m, 'u1', dev.u1!, v);
    // 保存して読み直しても続く
    const m2 = clone(m) as MarketState;
    autoPlayDay(dev.u2!, t.ticket.gameDate, t.ticket.demand, { allowLoan: false });
    const r = commitDay(m2, 'u2', NOW + 1000, 'open3', clone(dev.u2!));
    if (!r.ok) throw new Error(r.reason);
    const c = playerCompany(m2, 'u2')!;
    expect(m2.storeMoves).toBeUndefined();
    expect(c.state.company.stores.length).toBe(4);
    catchUp(m2, 'u2', dev.u2!, r.stateVersion!);
    // 日付は、入れるときの会社の日付に合う（1 日進んでいる）
    const e = c.state.company.stores.at(-1)!;
    expect(e.snapshot!.history.at(-1)!.day).toBe(c.progress.lastProcessedGameDate);
    day(m2, 'u2', dev.u2!);
  });

  it('待っている間に 0 時になったら、計算のあとで動かす', () => {
    const { m, all, c1, c2 } = mk();
    ugLeave(m, c1.id);
    expect(startDay(m, 'u1', NOW, 'open2', c1.progress.stateVersion).ok).toBe(true);
    spMarketMove(m, { key: 'q', to: 'u2', from: [{ pid: 'u1', stores: [all.u1![0]!] }] }, NOW);
    const now = jstMidnight('2026-12-23') + 31 * 60_000;
    for (let i = 0; i < 50; i++) {
      const r = runSync(m, now, 4);
      if (r.status === 'more') continue;
      if (r.status === 'ranking') finishSync(m, now);
      break;
    }
    expect(m.storeMoves).toBeUndefined();
    expect(ids(c1.state)).not.toContain(all.u1![0]);
    expect(c2.state.company.stores.length).toBe(3);
  });

  it('破産した会社へは渡さない・破産した会社からは取らない・本店と入っている店は取れない', () => {
    const { m, all, c1, c2 } = mk();
    const home = c1.state.company.stores[0]!.id;
    expect(spMarketMove(m, { key: 'h', to: 'u2', from: [{ pid: 'u1', stores: [home, 'nope'] }] }, NOW)).toMatchObject({ moved: 0 });
    c2.status = 'bankrupt';
    expect(spMarketMove(m, { key: 'x', to: 'u2', from: [{ pid: 'u1', stores: all.u1! }] }, NOW)).toMatchObject({ moved: 0, queued: false });
    expect(ids(c1.state)).toEqual([home, ...all.u1!]);
    c2.status = 'active';
    c1.status = 'bankrupt';
    expect(spMarketMove(m, { key: 'y', to: 'u2', from: [{ pid: 'u1', stores: all.u1! }] }, NOW)).toMatchObject({ moved: 0 });
  });

  it('締め: 参加費だけを引き、今も賭けられる店を返す（同じ鍵でも同じ答え）', () => {
    const { m, all, c1 } = mk();
    const rows = [{ ownerId: 'u1', amount: 10 * M, stores: [...all.u1!, 'nope', c1.state.company.stores[0]!.id] }];
    const a = spMarketCharge(m, 'c1', rows, NOW);
    expect(a.rows[0]).toMatchObject({ pid: 'u1', paid: 10 * M, owed: 0, stores: all.u1! });
    expect(spMarketCharge(m, 'c1', rows, NOW).rows).toEqual(a.rows);
    c1.state.company.stores.find((e) => e.id === all.u1![0])!.wreck = { id: 'j', day: 1, cost: 1 };
    expect(spMarketCharge(m, 'c2', rows, NOW).rows[0]!.stores).toEqual([all.u1![1]]);
  });
});
