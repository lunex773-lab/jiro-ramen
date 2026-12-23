// SELECTION POKER の店舗の卓（2026-12-22。docs/SELECTION_POKER_PLAN.md 5）のサーバー: 賭けられる店を市場で調べる → 承諾 → 締めで確かめ直す →
// 負けた人の店を勝った人の会社へ 1 回で移す。つながらない・返事が届かない・止まって戻ったときも二重に動かない・消えない
import {
  BALANCE,
  checkMoney,
  createMarket,
  jstMidnight,
  joinMarket,
  makeCtx,
  makeEmployee,
  openStore,
  playerCompany,
  SP,
  spMarketCharge,
  spMarketLimit,
  spMarketMove,
  spMarketStores,
  storeDigests,
  ugEnter,
  ugTable,
  UG_PROTOCOL,
  type MarketCompany,
  type MarketState,
  type ServerOp,
  type SpGameRecord,
  type SpTable,
  type SpView,
  type UgServerMsg,
} from '@jiro/core';
import { runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { MarketRoom } from '../src/market';
import { UgCasino, type CasinoHooks } from '../src/ug-casino';
import { BASE, callJson, freshIp, newPlayer, sleep, type TestPlayer } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const M = 1_000_000;
const ID = 'gsp1';
const T0 = jstMidnight('2026-12-22') + 10 * 3_600_000;

/** 評価額の高い支店を足す */
function branch(c: MarketCompany, prop: string): string {
  const s = c.state;
  const phase = s.phase;
  s.phase = 'closed';
  s.tutorial = null;
  s.money += 100 * M;
  s.career.stage = Math.max(s.career.stage, BALANCE.company.unlockStage);
  s.reputation = 4.5;
  const e = makeEmployee(s, { id: 'cand-x', profile: { name: '店長', role: 'cook', skills: { speed: 0.6, cooking: 0.6, service: 0.6, hygiene: 0.6, movement: 0.6 }, wage: 9000, hireFee: 0, experience: 0, employment: 'full', diligence: 1, patience: 1 } } as any);
  s.employees.push(e);
  const r = openStore(s, makeCtx(), prop, e.id) as { ok: boolean; storeId?: string; reason?: string };
  if (!r.ok) throw new Error(r.reason);
  const st = s.company.stores.find((x) => x.id === r.storeId)!;
  st.snapshot!.closedForConstruction = 0;
  const lot = { id: `lot${s.nextId++}`, itemId: 'bones', qty: 200_000, unitCost: 100, quality: 1, createdDay: s.day, expiresDay: s.day + 90 };
  st.snapshot!.inventory.push(lot);
  s.phase = phase;
  return st.id;
}

function fakeStorage() {
  const data = new Map<string, unknown>();
  return {
    async get(k: string) {
      const v = data.get(k);
      return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
    },
    async put(k: string | Record<string, unknown>, v?: unknown) {
      if (typeof k === 'string') data.set(k, JSON.parse(JSON.stringify(v)));
      else for (const [kk, vv] of Object.entries(k)) data.set(kk, JSON.parse(JSON.stringify(vv)));
    },
    async list(o: { prefix: string }) {
      return new Map([...data].filter(([k]) => k.startsWith(o.prefix)));
    },
  };
}

/** 本物の市場の決まりにつないだ地下 */
function setup() {
  const m = createMarket({ id: 'm', name: '店の市場', seed: 21, now: T0, settings: { aiFill: false }, creator: { ownerId: 'a', companyName: '一号屋' } });
  joinMarket(m, 'b', '二号屋', T0);
  const [ca, cb] = ['a', 'b'].map((o) => playerCompany(m, o)!) as [MarketCompany, MarketCompany];
  const ids = { a: [branch(ca, 'residential'), branch(ca, 'station')], b: [branch(cb, 'residential')] };
  checkMoney(ca);
  checkMoney(cb);
  const renew = () => {
    for (const c of [ca, cb]) if (c.underground) c.underground.until = Date.now() + 90_000;
  };
  for (const [o, c] of [['a', ca], ['b', cb]] as const) ugEnter(m, o, Date.now(), c.state.money, storeDigests(c.state));
  const ctl = { failMove: 0, dropMove: 0, moves: 0, stores: 0, limits: 0 };
  const recorded: SpGameRecord[] = [];
  const unseated: string[] = [];
  const hooks: CasinoHooks = {
    money: async (pid, delta) => ({ ok: true, money: (playerCompany(m, pid)!.state.money += delta) }),
    spLimit: async (pid) => {
      ctl.limits += 1;
      return spMarketLimit(m, pid, Date.now());
    },
    spStores: async (pid) => {
      ctl.stores += 1;
      return JSON.parse(JSON.stringify(spMarketStores(m, pid, Date.now())));
    },
    spCharge: async (key, rows) => {
      renew();
      return spMarketCharge(m, key, rows, Date.now()).rows;
    },
    spMove: async (o) => {
      ctl.moves += 1;
      if (ctl.failMove > 0) {
        ctl.failMove -= 1;
        throw new Error('down');
      }
      const r = spMarketMove(m, JSON.parse(JSON.stringify(o)), Date.now());
      if (ctl.dropMove > 0) {
        ctl.dropMove -= 1;
        throw new Error('reply lost');
      }
      return r;
    },
    spRecord: async (g) => {
      recorded.push(g);
      return true;
    },
    onTable() {},
    onMoney() {},
    onUnseat: (pid) => void unseated.push(pid),
  };
  return { m, ca, cb, ids, hooks, ctl, recorded, unseated };
}

const recOf = (c: UgCasino) => (c as any).recs.get(ID) as { t: SpTable };
const op = (c: UgCasino, pid: string, o: any) => c.op(pid, pid.toUpperCase(), `c-${pid}`, `r${Math.random().toString(36).slice(2)}`, ID, o, () => Date.now(), true);
const act = (c: UgCasino, pid: string, action: any) => op(c, pid, { k: 'selection', action });
const view = (c: UgCasino, pid: string) => c.viewFor(ID, pid) as SpView;
const hand = (x: string) => x.split(' ').map((k) => 'shdc'.indexOf(k[1]!) * 13 + '23456789TJQKA'.indexOf(k[0]!));

/** a が 2 店、b が 1 店を持ち込み、承諾して、a が 2 店・b が 1 店賭け、b の手が強い勝負の締めまで */
async function toCharge(c: UgCasino, x: ReturnType<typeof setup>) {
  for (const p of ['a', 'b']) expect(await op(c, p, { k: 'sit', mode: 'store' })).toMatchObject({ ok: true });
  for (const p of ['a', 'b'] as const) expect(await act(c, p, { k: 'ready', on: true, stores: x.ids[p] })).toEqual({ ok: true });
  expect(recOf(c).t.phase).toBe('consent');
  for (const p of ['a', 'b']) expect(await act(c, p, { k: 'consent', yes: true })).toEqual({ ok: true });
  for (const p of ['a', 'b']) expect(await act(c, p, { k: 'swap', idx: [] })).toEqual({ ok: true });
  const t = recOf(c).t;
  t.seats[0]!.hand = hand('2s 3h 4d 5c 7s');
  t.seats[1]!.hand = hand('As Ks Qs Js Ts');
  expect(await act(c, 'b', { k: 'bid', kind: 'raise', to: 1 })).toEqual({ ok: true });
  expect(await act(c, 'a', { k: 'bid', kind: 'raise', to: 2 })).toEqual({ ok: true });
  expect(t.phase).toBe('choice');
  return t;
}

describe('店舗の卓のサーバー', () => {
  it('賭けられる店を調べて選び、承諾して勝負し、負けた人の店が 1 回で勝った人の会社へ移る。お金は参加費だけ', async () => {
    const x = setup();
    const c = new UgCasino(fakeStorage() as any, x.hooks);
    await c.load(Date.now());
    expect((await act(c, 'a', { k: 'stores' })).ok).toBe(false);
    await op(c, 'a', { k: 'sit', mode: 'store' });
    expect(view(c, 'a').lots).toBeNull();
    expect(await act(c, 'a', { k: 'stores' })).toEqual({ ok: true });
    expect(view(c, 'a')).toMatchObject({ mode: 'store', lots: expect.any(Array), blocked: [{ why: 'home' }] });
    expect(view(c, 'a').lots!.map((l) => l.id).sort()).toEqual([...x.ids.a].sort());
    expect(view(c, 'b').lots).toBeNull();
    expect((await act(c, 'a', { k: 'ready', on: true })).reason).toContain('1 つ以上');
    expect((await act(c, 'a', { k: 'ready', on: true, stores: x.ids.b.concat('zz') })).reason).toContain('もう一度選んで');
    await op(c, 'a', { k: 'leave' });
    const before = [x.ca.state.money, x.cb.state.money];
    const t = await toCharge(c, x);
    // お金は参加費だけを引く。お金の卓の上限の問い合わせはしない
    expect([x.ca.state.money, x.cb.state.money]).toEqual(before.map((n) => n - SP.ante));
    expect(x.ctl.limits).toBe(0);
    expect(c.playLock('a')).toContain('SELECTION POKER');
    expect(await act(c, 'a', { k: 'choose', choice: 'strong' })).toEqual({ ok: true });
    await c.tick(t.deadline);
    expect(t.phase).toBe('result');
    expect(t.moves).toEqual([]);
    expect(x.ctl.moves).toBe(1);
    expect(x.ca.state.company.stores.length).toBe(1);
    expect(x.cb.state.company.stores.length).toBe(4);
    expect(x.cb.state.money).toBe(before[1]! + SP.ante);
    expect(x.recorded[0]).toMatchObject({ mode: 'store', moved: 2, rows: [{ bid: 2, net: -SP.ante }, { bid: 1, net: SP.ante, win: true }] });
  });

  it('市場が落ちていれば店の移動をやり直し、返事が届かなくても二重に動かない。済むまで次の参加はできず、席を立った人の札も外さない', async () => {
    const x = setup();
    const c = new UgCasino(fakeStorage() as any, x.hooks);
    await c.load(Date.now());
    const t = await toCharge(c, x);
    x.ctl.failMove = 1;
    x.ctl.dropMove = 1;
    await act(c, 'a', { k: 'choose', choice: 'strong' });
    await c.tick(t.deadline);
    expect(t.moves).toHaveLength(1);
    expect(c.owes()).toBe(true);
    expect((await act(c, 'b', { k: 'ready', on: true, stores: x.ids.b })).reason).toContain('受け渡し');
    await op(c, 'a', { k: 'leave' });
    expect(c.isSeated('a')).toBe(false);
    expect(x.unseated).toEqual([]);
    let now = Math.max(Date.now(), t.deadline - 5000);
    for (let i = 0; i < 10 && t.moves.length > 0; i++) await c.tick((now += 1500));
    expect(t.moves).toEqual([]);
    expect(x.ctl.moves).toBe(3);
    expect([x.ca.state.company.stores.length, x.cb.state.company.stores.length]).toEqual([1, 4]);
    expect(x.unseated).toEqual(['a']);
  });

  it('止まって戻っても、店の移動は残っていて一度だけ動く', async () => {
    const x = setup();
    const st = fakeStorage();
    let c = new UgCasino(st as any, x.hooks);
    await c.load(Date.now());
    const t = await toCharge(c, x);
    x.ctl.failMove = 1;
    await act(c, 'a', { k: 'choose', choice: 'strong' });
    await c.tick(t.deadline);
    expect(x.ca.state.company.stores.length).toBe(3);
    c = new UgCasino(st as any, x.hooks);
    await c.load(Date.now());
    await c.tick(Date.now() + 1000);
    await c.tick(Date.now() + 3000);
    expect(recOf(c).t.moves).toEqual([]);
    expect([x.ca.state.company.stores.length, x.cb.state.company.stores.length]).toEqual([1, 4]);
  });

  it('承諾を断ると待つ段階に戻り、お金も店も動かない', async () => {
    const x = setup();
    const c = new UgCasino(fakeStorage() as any, x.hooks);
    await c.load(Date.now());
    for (const p of ['a', 'b'] as const) {
      await op(c, p, { k: 'sit', mode: 'store' });
      await act(c, p, { k: 'ready', on: true, stores: x.ids[p] });
    }
    // 店の中身が見えるのは自分の分だけ。ほかの人の店は、数と評価額の合計だけ
    const own = view(c, 'a').seats[0]!.stake;
    expect(own.map((s) => s.value > 0)).toEqual([true, true]);
    for (const who of ['b', 'zz']) {
      const s = view(c, who).seats[0]!;
      expect([s.stake, s.brought]).toEqual([[], { n: 2, value: own.reduce((q, y) => q + y.value, 0) }]);
    }
    expect(await act(c, 'b', { k: 'consent', yes: false })).toEqual({ ok: true });
    expect(recOf(c).t.phase).toBe('lobby');
    expect(c.busy()).toBe(false);
    expect((await act(c, 'b', { k: 'consent', yes: true })).ok).toBe(false);
  });
});

// ───────────────────────── 本物の Durable Object で ─────────────────────────

class Client {
  queue: UgServerMsg[] = [];
  table: SpView | null = null;
  private n = 0;
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data)) as UgServerMsg;
      if (m.t === 'table' && m.view.id === ID) this.table = m.view as SpView;
      this.queue.push(m);
    });
  }
  async next<T extends UgServerMsg['t']>(t: T, pred: (m: Extract<UgServerMsg, { t: T }>) => boolean = () => true): Promise<Extract<UgServerMsg, { t: T }>> {
    const end = Date.now() + 8000;
    for (;;) {
      const i = this.queue.findIndex((m) => m.t === t && pred(m as any));
      if (i >= 0) return this.queue.splice(i, 1)[0] as any;
      if (Date.now() > end) throw new Error(`timeout ${t}`);
      await sleep(20);
    }
  }
  async until(pred: (v: SpView) => boolean): Promise<SpView> {
    const end = Date.now() + 25_000;
    while (!(this.table && pred(this.table))) {
      if (Date.now() > end) throw new Error(`timeout view ${this.table?.phase}`);
      await sleep(20);
    }
    return this.table;
  }
  async op(o: unknown) {
    const rid = `r${++this.n}`;
    this.ws.send(JSON.stringify({ t: 'table', rid, table: ID, op: o }));
    return this.next('res', (m) => m.rid === rid);
  }
}

describe('店舗の卓（本物の地下と市場の Durable Object）', () => {
  it('入るときに印を送った人だけが賭けられ、店が会社から会社へ移って保存される。端末は差分で店の中身を受け取る', { timeout: 60_000 }, async () => {
    const ps: TestPlayer[] = [await newPlayer('い'), await newPlayer('ろ')];
    const mk = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: ps[0]!.token, body: { name: '店の市場', companyName: '一号店' } });
    const id = mk.body.marketId;
    expect((await callJson('/api/v1/market/join', { token: ps[1]!.token, body: { code: mk.body.code, companyName: '二号店' } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(id));
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(id));
    const pre = await runInDurableObject(mstub, (o: MarketRoom) => {
      const m = (o as any).market as MarketState;
      return ps.map((p) => {
        const c = playerCompany(m, p.playerId)!;
        const store = branch(c, 'residential');
        c.progress.stateVersion += 1;
        delete (c as any).moneyBase;
        return { store, digests: storeDigests(c.state), version: c.progress.stateVersion, money: c.state.money };
      });
    });
    const enter = (i: number, body: unknown) => callJson<{ token: string }>(`/api/v1/market/${id}/underground/enter`, { token: ps[i]!.token, body });
    const cs: Client[] = [];
    for (let i = 0; i < 2; i++) {
      // 印を送らない前の版の端末は、賭けられる店がない
      if (i === 0) {
        expect((await enter(0, {})).status).toBe(200);
        const r = await runInDurableObject(mstub, (o: MarketRoom) => spMarketStores((o as any).market, ps[0]!.playerId, Date.now()));
        expect(r).toMatchObject({ ok: true, lots: [], blocked: [{ why: 'home' }, { why: 'changed' }] });
      }
      const e = await enter(i, { money: pre[i]!.money, stores: pre[i]!.digests });
      expect(e.status, JSON.stringify(e.body)).toBe(200);
      const res = await SELF.fetch(`${BASE}/api/v1/market/${id}/underground/ws?token=${encodeURIComponent(e.body.token)}`, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': freshIp() } });
      res.webSocket!.accept();
      const c = new Client(res.webSocket!);
      cs.push(c);
      c.ws.send(JSON.stringify({ t: 'hello', v: UG_PROTOCOL }));
      const w = await c.next('welcome');
      const pos = ugTable(ID)!.seats[0]!;
      await runInDurableObject(ug, (o: unknown) => Object.assign((o as any).members.get(w.you), { x: pos.x, z: pos.z }));
    }
    for (const c of cs) expect((await c.op({ k: 'sit', mode: 'store' })).ok).toBe(true);
    expect((await cs[0]!.op({ k: 'selection', action: { k: 'stores' } })).ok).toBe(true);
    expect((await cs[0]!.until((v) => !!v.lots)).lots!.map((l) => l.id)).toEqual([pre[0]!.store]);
    for (const [i, c] of cs.entries()) expect(await c.op({ k: 'selection', action: { k: 'ready', on: true, stores: [pre[i]!.store] } })).toMatchObject({ ok: true });
    for (const c of cs) expect((await c.op({ k: 'selection', action: { k: 'consent', yes: true } })).ok).toBe(true);
    for (const c of cs) expect((await c.op({ k: 'selection', action: { k: 'swap', idx: [] } })).ok).toBe(true);
    await runInDurableObject(ug, (o: unknown) => {
      const t = (o as any).casino.recs.get(ID).t as SpTable;
      t.seats[0]!.hand = hand('2s 3h 4d 5c 7s');
      t.seats[1]!.hand = hand('As Ks Qs Js Ts');
    });
    expect((await cs[0]!.op({ k: 'selection', action: { k: 'bid', kind: 'raise', to: 1 } })).ok).toBe(true);
    expect((await cs[1]!.op({ k: 'selection', action: { k: 'end' } })).ok).toBe(true);
    await cs[0]!.until((v) => v.phase === 'choice');
    expect((await cs[0]!.op({ k: 'selection', action: { k: 'choose', choice: 'strong' } })).ok).toBe(true);
    const v = await cs[1]!.until((x) => x.phase === 'result');
    expect(v.result).toMatchObject({ winners: [1], stores: [{ from: 0, id: pre[0]!.store }] });
    // 相手の店の中身は、勝負の間の通信に一度も入っていない（数と評価額の合計だけ）。負けた人には、勝った人の店が最後まで分からない
    await cs[0]!.until((x) => x.phase === 'result');
    const names = await runInDurableObject(ug, (o: unknown) => ((o as any).casino.recs.get(ID).t as SpTable).result!.rows.map((r) => r.stores?.[0]?.name));
    expect(names[0]).toBeTruthy();
    for (const [i, c] of cs.entries()) {
      const views = c.queue.flatMap((m) => (m.t === 'table' && m.view.id === ID ? [m.view as SpView] : []));
      expect(views.length).toBeGreaterThan(5);
      for (const x of views) {
        const o = x.seats[1 - i];
        if (o) expect([x.phase, o.stake]).toEqual([x.phase, []]);
        if (o && x.phase === 'consent') expect(o.brought).toMatchObject({ n: 1, value: expect.any(Number) });
        if (x.phase === 'bet' || x.phase === 'choice' || x.phase === 'reveal') expect(o!.bid).toBeNull();
        if (x.phase === 'result') expect([x.result!.stores?.length, x.result!.rows[1 - i]!.stores]).toEqual([i === 1 ? 1 : undefined, undefined]);
      }
    }
    let n: number[] = [];
    for (let i = 0; i < 100 && n[1] !== 3; i++) {
      await sleep(50);
      n = await runInDurableObject(mstub, (o: MarketRoom) => ps.map((p) => playerCompany((o as any).market, p.playerId)!.state.company.stores.length));
    }
    expect(n).toEqual([1, 3]);
    // 端末の追いつき（差分に店の中身が入る）
    const inbox = await callJson<{ sync?: { version: number; ops?: ServerOp[] } }>(`/api/v1/market/${id}/credit/inbox?since=${pre[1]!.version}`, { token: ps[1]!.token, method: 'GET' } as any);
    const got = inbox.body.sync?.ops?.flatMap((o) => o.st?.in ?? []) ?? [];
    expect(got.map((e) => [e.id, e.snapshot!.employees.length > 0]), JSON.stringify(inbox.body).slice(0, 300)).toEqual([['store1~1', true]]);
    // 保存されている: 市場を読み直しても同じ
    await runInDurableObject(mstub, async (o: MarketRoom) => {
      const m = (o as any).market as MarketState;
      expect(m.storeSeq).toBe(1);
    });
    for (const c of cs) c.ws.close();
  });
});
