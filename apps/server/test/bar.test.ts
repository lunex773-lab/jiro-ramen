// 地下のバー（docs/BAR_PLAN.md。2026-12-24）: 3 万円は一度だけ引かれ、グラスと酔いがほかの人に届き、
// 飲みすぎると倒れて何もできなくなり、入り直しても酔いは続く。
import { BAR, BAR_CLASSICS, classicDrink, playerCompany, UG_MAP, UG_PROTOCOL, type UgServerMsg } from '@jiro/core';
import { evictDurableObject, runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { MarketRoom } from '../src/market';
import { DOWN_REASON, UgBar, type BarState } from '../src/ug-bar';
import { parseUgMsg } from '../src/underground';
import { BASE, callJson, freshIp, newPlayer, sleep, type TestPlayer } from './helpers';

type Res = Extract<UgServerMsg, { t: 'res' }>;
type Mem = Extract<UgServerMsg, { t: 'members' }>['m'][number];

class Ug {
  queue: UgServerMsg[] = [];
  closed = false;
  private n = 0;
  private readonly tag = Math.random().toString(36).slice(2, 8);
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (ev) => this.queue.push(JSON.parse(String(ev.data)) as UgServerMsg));
    ws.addEventListener('close', () => (this.closed = true));
  }
  send(m: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(m));
  }
  async next<T extends UgServerMsg['t']>(t: T, pred: (m: Extract<UgServerMsg, { t: T }>) => boolean = () => true, timeout = 5000): Promise<Extract<UgServerMsg, { t: T }>> {
    const end = Date.now() + timeout;
    for (;;) {
      const i = this.queue.findIndex((m) => m.t === t && pred(m as Extract<UgServerMsg, { t: T }>));
      if (i >= 0) return this.queue.splice(i, 1)[0] as Extract<UgServerMsg, { t: T }>;
      if (Date.now() > end) throw new Error(`timeout ${t}; got ${this.queue.map((m) => m.t).join(',')}`);
      await sleep(20);
    }
  }
  async ask(m: Record<string, unknown>, rid = `${this.tag}${++this.n}`): Promise<Res> {
    this.send({ ...m, rid });
    return this.next('res', (x) => x.rid === rid);
  }
  bar(op: Record<string, unknown>, rid?: string): Promise<Res> {
    return this.ask({ t: 'bar', op }, rid);
  }
  /** この人の様子が条件を満たすまで待つ */
  async member(pid: string, pred: (v: Mem) => boolean): Promise<Mem> {
    const m = await this.next('members', (x) => x.m.some((v) => v.pid === pid && pred(v)));
    return m.m.find((v) => v.pid === pid)!;
  }
}

async function enter(p: TestPlayer, id: string): Promise<{ w: Ug; you: string; members: Mem[] }> {
  const e = await callJson<{ token: string }>(`/api/v1/market/${id}/underground/enter`, { token: p.token, body: {} });
  expect(e.status, JSON.stringify(e.body)).toBe(200);
  const res = await SELF.fetch(`${BASE}/api/v1/market/${id}/underground/ws?token=${encodeURIComponent(e.body.token)}`, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': freshIp() } });
  const ws = res.webSocket!;
  ws.accept();
  const w = new Ug(ws);
  w.send({ t: 'hello', v: UG_PROTOCOL });
  const wel = await w.next('welcome');
  return { w, you: wel.you, members: wel.members };
}

async function setup(money = 1_000_000) {
  const a = await newPlayer('のむ');
  const b = await newPlayer('みる');
  const m = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: a.token, body: { name: '酒場の市場', companyName: '一号店' } });
  expect(m.status).toBe(201);
  const id = m.body.marketId;
  expect((await callJson('/api/v1/market/join', { token: b.token, body: { code: m.body.code, companyName: '二号店' } })).status).toBe(200);
  const mstub = env.MARKETS.get(env.MARKETS.idFromName(id));
  const company = <T>(f: (c: NonNullable<ReturnType<typeof playerCompany>>) => T) =>
    runInDurableObject(mstub, (x: MarketRoom) => f(playerCompany((x as unknown as { market: Parameters<typeof playerCompany>[0] }).market, a.playerId)!));
  await company((c) => void (c.state.money = money));
  const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(id));
  type Room = { members: Map<string, { x: number; z: number; g: string | null }>; bar: UgBar };
  const room = <T>(f: (o: Room) => T) => runInDurableObject(ug, (o: unknown) => f(o as Room));
  const place = (pid: string, x: number, z: number) =>
    room((o) => {
      const me = o.members.get(pid)!;
      me.x = x;
      me.z = z;
      me.g = null;
    });
  const drunk = (pid: string, s: Partial<BarState>) => room((o) => o.bar.restore(pid, { soberAt: 0, downUntil: 0, glass: null, ...s }));
  return { a, b, id, company, ug, room, place, drunk };
}

const COUNTER = { x: 0, z: UG_MAP.bar.counter.z0 - 0.9 };

describe('地下のバー', () => {
  it('カウンターのそばで 3 万円のおまかせ注文。二度押し・送り直しでも一度だけ引かれ、グラスと酔いがほかの人に届く', async () => {
    const s = await setup();
    const A = await enter(s.a, s.id);
    const B = await enter(s.b, s.id);
    // 遠くからは注文できない（お金も動かない）
    const far = await A.w.bar({ k: 'order', mood: null });
    expect(far.ok).toBe(false);
    expect(far.reason).toContain('カウンターのそば');
    expect(await s.company((c) => c.state.money)).toBe(1_000_000);
    await s.place(A.you, COUNTER.x, COUNTER.z);
    // 同時に 2 回: 片方だけ通る
    const [x, y] = await Promise.all([A.w.bar({ k: 'order', mood: 'dry' }, 'o1'), A.w.bar({ k: 'order', mood: 'dry' }, 'o2')]);
    const ok = x.ok ? x : y;
    expect([x.ok, y.ok].filter(Boolean).length).toBe(1);
    const c = BAR_CLASSICS.find((k) => k.name === ok.bar!.drink!.name)!;
    expect(c.mood).toBe('dry');
    expect(ok.bar!.drink).toEqual(classicDrink(c));
    expect(ok.bar!.left).toBe(BAR.sips);
    expect(ok.money).toBe(1_000_000 - BAR.price);
    const after = await s.company((k) => ({ money: k.state.money, tx: k.state.transactions.filter((t) => t.memo.startsWith('バー ')) }));
    expect(after.money).toBe(970_000);
    expect(after.tx.length).toBe(1);
    expect(after.tx[0]!.amount).toBe(-BAR.price);
    // 同じ rid をもう一度: 引かれない
    await A.w.bar({ k: 'put' });
    // 続けてすぐは頼めない（機械で「注文 → 置く」をくり返しても、市場への書き込みが増えない）
    const quick = await A.w.bar({ k: 'order', mood: 'dry' });
    expect(quick.ok).toBe(false);
    expect(quick.reason).toContain('少しお待ちください');
    await sleep(BAR.orderGapMs + 100);
    const again = await A.w.bar({ k: 'order', mood: 'dry' }, x.ok ? 'o1' : 'o2');
    expect(again.ok).toBe(false);
    expect(again.reason).toContain('もう受けています');
    expect(await s.company((k) => k.state.money)).toBe(970_000);
    // もう 1 杯: ほかの人にグラスが見え、飲むと酔いが届く
    await sleep(BAR.orderGapMs + 100);
    const two = await A.w.bar({ k: 'order', mood: 'fresh' });
    expect(two.ok, two.reason).toBe(true);
    expect(two.bar!.drink!.name).not.toBe(ok.bar!.drink!.name);
    expect((await B.w.member(A.you, (v) => !!v.gl && v.gl[1] === 3)).gl![0]).toBe(two.bar!.drink!.look);
    const busy = await A.w.bar({ k: 'order', mood: 'fresh' });
    expect(busy.ok).toBe(false);
    expect((await A.w.bar({ k: 'sip' })).bar).toEqual({ left: 2 });
    const v1 = await B.w.member(A.you, (v) => (v.dk ?? 0) > 0);
    expect(v1.gl![1]).toBe(2);
    expect(v1.dk!).toBeCloseTo((two.bar!.drink!.grams / 3 / BAR.gramsPerMin) * 60, -1);
    expect((await A.w.bar({ k: 'sip', all: true })).bar).toEqual({ left: 0 });
    const v2 = await B.w.member(A.you, (v) => !v.gl && (v.dk ?? 0) > 0);
    expect(v2.dk!).toBeCloseTo((two.bar!.drink!.grams / BAR.gramsPerMin) * 60, -1);
    // 通信が切れて戻っても、グラスは手に残っている（自分で地上へ戻ったときは置いていく）
    await sleep(BAR.orderGapMs + 100);
    expect((await A.w.bar({ k: 'order', mood: 'dry' })).ok).toBe(true);
    A.w.ws.close(1000, 'lost');
    await B.w.next('part', (v) => v.pid === A.you);
    const A2 = await enter(s.a, s.id);
    expect(A2.members.find((v) => v.pid === A.you)!.gl![1]).toBe(3);
    A2.w.send({ t: 'leave' });
    await B.w.next('part', (v) => v.pid === A.you);
    const A3 = await enter(s.a, s.id);
    const v3 = A3.members.find((v) => v.pid === A.you)!;
    expect(v3.gl).toBeUndefined();
    expect(v3.dk!).toBeGreaterThan(20);
    // 空のグラスでは飲めない
    expect((await A3.w.bar({ k: 'sip' })).ok).toBe(false);
    expect(await s.company((k) => k.state.money)).toBe(910_000);
  });

  it('お金が足りなければ出さない', async () => {
    const s = await setup(BAR.price - 1);
    const A = await enter(s.a, s.id);
    await s.place(A.you, COUNTER.x, COUNTER.z);
    const r = await A.w.bar({ k: 'order', mood: null });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('お金が足りません');
    expect(await s.company((c) => c.state.money)).toBe(BAR.price - 1);
    expect(await s.room((o) => o.bar.get(A.you, Date.now()))).toBeNull();
  });

  it('飲みすぎると倒れる: 歩く・賭ける・注文・取引はできない。地上へ戻って入り直しても倒れたまま。休止から戻っても続く', async () => {
    const s = await setup();
    const A = await enter(s.a, s.id);
    const B = await enter(s.b, s.id);
    await s.place(A.you, COUNTER.x, COUNTER.z);
    expect((await A.w.bar({ k: 'order', mood: 'strong' })).ok).toBe(true);
    // もう 85g 残っている: 飲み干すと限界を超える
    await s.room((o) => (o.bar.get(A.you, Date.now())!.soberAt = Date.now() + (85 / BAR.gramsPerMin) * 60_000));
    const r = await A.w.bar({ k: 'sip', all: true });
    expect(r.bar).toEqual({ left: 0, fell: true });
    const down = await B.w.member(A.you, (v) => (v.dn ?? 0) > 0);
    expect(down.dn!).toBeGreaterThan(29);
    expect(down.dn!).toBeLessThanOrEqual(90);
    expect(down.dk!).toBeGreaterThan(600);
    // 何もできない
    A.w.send({ t: 'pos', x: COUNTER.x, z: COUNTER.z - 0.4, yaw: 0, mv: true });
    const back = await A.w.next('correct');
    expect(back.z).toBeCloseTo(COUNTER.z, 5);
    for (const m of [
      { t: 'bar', op: { k: 'order', mood: null } },
      { t: 'table', table: 'bj1', op: { k: 'sit' } },
      { t: 'buy', item: 'pistol', qty: 1 },
      { t: 'trade', op: { k: 'ask', to: B.you } },
      { t: 'gate', gate: 'liftB1' },
    ]) {
      const x = await A.w.ask(m);
      expect(x.ok, JSON.stringify(m)).toBe(false);
      expect(x.reason, JSON.stringify(m)).toBe(DOWN_REASON);
    }
    // 見ることはできる
    A.w.send({ t: 'menu', q: 'wins' });
    await A.w.next('menu');
    // 休止から戻る（メモリが消えても、接続の添え書きから）
    await evictDurableObject(s.ug);
    const kept = await s.room((o) => ({ s: o.bar.get(A.you, Date.now()), down: o.bar.isDown(A.you, Date.now()) }));
    expect(kept.down).toBe(true);
    // 地上へ戻って入り直す
    A.w.send({ t: 'leave' });
    await B.w.next('part', (x) => x.pid === A.you);
    const A2 = await enter(s.a, s.id);
    const me = A2.members.find((v) => v.pid === A2.you)!;
    expect(me.dn!).toBeGreaterThan(20);
    expect(me.dk!).toBeGreaterThan(600);
    expect(me.gl).toBeUndefined();
    // 起き上がる時刻が過ぎれば動ける。酔いは残る
    await s.room((o) => (o.bar.get(A.you, Date.now())!.downUntil = Date.now() - 1));
    await s.place(A.you, COUNTER.x, COUNTER.z);
    const up = await A2.w.bar({ k: 'order', mood: null });
    expect(up.ok, up.reason).toBe(true);
    expect(await s.room((o) => o.bar.level(A.you, Date.now()))).toBeGreaterThan(80);
  });

  it('台の席では飲めない。VIP のラウンジでは無料のシャンパンで少し酔い、空にすると次のグラスまで待つ', async () => {
    const s = await setup();
    const A = await enter(s.a, s.id);
    await s.place(A.you, COUNTER.x, COUNTER.z);
    expect((await A.w.bar({ k: 'order', mood: 'sweet' })).ok).toBe(true);
    const bj = UG_MAP.tables.find((t) => t.id === 'bj1')!;
    await s.place(A.you, bj.pos.x - 1.6, bj.pos.z);
    expect((await A.w.ask({ t: 'table', table: 'bj1', op: { k: 'sit' } })).ok).toBe(true);
    const no = await A.w.bar({ k: 'sip' });
    expect(no.ok).toBe(false);
    expect(no.reason).toContain('席を立って');
    expect((await A.w.ask({ t: 'table', table: 'bj1', op: { k: 'leave' } })).ok).toBe(true);
    // 立てば、持っていたグラスの続きを飲める
    expect((await A.w.bar({ k: 'sip', all: true })).ok).toBe(true);
    await s.drunk(A.you, {});
    // 立ったままでは、シャンパンは無い
    expect((await A.w.bar({ k: 'sip' })).ok).toBe(false);
    const seat = UG_MAP.vip.lounge[0]!;
    await s.place(A.you, seat.stand.x, seat.stand.z);
    expect((await A.w.ask({ t: 'lounge', seat: 0 })).ok).toBe(true);
    expect((await A.w.bar({ k: 'sip' })).bar).toEqual({ left: 2 });
    expect((await A.w.bar({ k: 'sip', all: true })).bar).toEqual({ left: 0 });
    expect(await s.room((o) => o.bar.level(A.you, Date.now()))).toBeCloseTo(BAR.champSip * 3, 0);
    const wait = await A.w.bar({ k: 'sip' });
    expect(wait.ok).toBe(false);
    expect(wait.reason).toContain('お待ちください');
    expect(await s.company((c) => c.state.money)).toBe(970_000);
    // 限界の手前でもう 1 口: ソファから床へ出て倒れる
    await s.drunk(A.you, { soberAt: Date.now() + (89 / BAR.gramsPerMin) * 60_000 });
    A.w.queue.length = 0;
    expect((await A.w.bar({ k: 'sip', all: true })).bar!.fell).toBe(true);
    const out = await A.w.next('correct');
    expect([out.x, out.z]).toEqual([seat.stand.x, seat.stand.z]);
  });
});

describe('バーの支払い（市場につながらないとき）', () => {
  it('引けたか分からないときは、引けていたときだけ戻す鍵で取り消し、酒は出さない', async () => {
    const calls: { delta: number; key: string; ifKey?: string }[] = [];
    let fail = true;
    const bar = new UgBar({
      random: () => 0,
      money: async (_pid, delta, key, _memo, ifKey) => {
        calls.push({ delta, key, ...(ifKey ? { ifKey } : {}) });
        if (delta < 0 && fail) throw new Error('network');
        return { ok: true, money: 5 };
      },
    });
    const r = await bar.order('p', null, 'k1', () => 1000);
    expect(r.ok).toBe(false);
    expect(calls).toEqual([
      { delta: -BAR.price, key: 'k1' },
      { delta: BAR.price, key: 'k1:back', ifKey: 'k1' },
    ]);
    expect(bar.get('p', 1000)).toBeNull();
    fail = false;
    // 注文の間隔: 2 秒たつまでは市場へ問い合わせもしない
    expect((await bar.order('p', null, 'k2', () => 999 + BAR.orderGapMs)).ok).toBe(false);
    expect(calls.length).toBe(2);
    const t = 1000 + BAR.orderGapMs;
    expect((await bar.order('p', null, 'k2', () => t)).ok).toBe(true);
    // 持ったまま長い時間がたつと、グラスは片付く
    expect(bar.get('p', t + BAR.holdMs)!.glass).not.toBeNull();
    expect(bar.get('p', t + 1 + BAR.holdMs)).toBeNull();
  });

  it('形のおかしい操作は捨てる', () => {
    expect(parseUgMsg({ t: 'bar', rid: 'a', op: { k: 'sip', all: true } })).toEqual({ t: 'bar', rid: 'a', op: { k: 'sip', all: true } });
    for (const bad of [{ t: 'bar', op: { k: 'sip' } }, { t: 'bar', rid: 'あ', op: { k: 'sip' } }, { t: 'bar', rid: 'a', op: { k: 'free' } }, { t: 'bar', rid: 'a' }]) expect(parseUgMsg(bad)).toBeNull();
  });
});
