// 地下のバーの試験の共通の道具（市場を作って 2 人で地下へ入る・場所や酔いを変える）
import { playerCompany, UG_MAP, UG_PROTOCOL, type CraftView, type UgServerMsg } from '@jiro/core';
import { runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import type { MarketRoom } from '../src/market';
import type { BarState, UgBar } from '../src/ug-bar';
import type { UgCraft } from '../src/ug-craft';
import { BASE, callJson, freshIp, newPlayer, sleep, type TestPlayer } from './helpers';

export type Res = Extract<UgServerMsg, { t: 'res' }>;
export type Mem = Extract<UgServerMsg, { t: 'members' }>['m'][number];

export class Ug {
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

export async function enter(p: TestPlayer, id: string): Promise<{ w: Ug; you: string; members: Mem[]; spawn: { x: number; z: number }; craft?: CraftView; note?: string }> {
  const e = await callJson<{ token: string }>(`/api/v1/market/${id}/underground/enter`, { token: p.token, body: {} });
  expect(e.status, JSON.stringify(e.body)).toBe(200);
  const res = await SELF.fetch(`${BASE}/api/v1/market/${id}/underground/ws?token=${encodeURIComponent(e.body.token)}`, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': freshIp() } });
  const ws = res.webSocket!;
  ws.accept();
  const w = new Ug(ws);
  w.send({ t: 'hello', v: UG_PROTOCOL });
  const wel = await w.next('welcome');
  return { w, you: wel.you, members: wel.members, spawn: wel.spawn, craft: wel.craft, note: wel.note };
}

export async function setup(money = 1_000_000) {
  const a = await newPlayer('のむ');
  const b = await newPlayer('みる');
  const m = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: a.token, body: { name: '酒場の市場', companyName: '一号店' } });
  expect(m.status).toBe(201);
  const id = m.body.marketId;
  expect((await callJson('/api/v1/market/join', { token: b.token, body: { code: m.body.code, companyName: '二号店' } })).status).toBe(200);
  const mstub = env.MARKETS.get(env.MARKETS.idFromName(id));
  type Co = NonNullable<ReturnType<typeof playerCompany>>;
  const companyOf = <T>(who: 'a' | 'b', f: (c: Co) => T) =>
    runInDurableObject(mstub, (x: MarketRoom) => f(playerCompany((x as unknown as { market: Parameters<typeof playerCompany>[0] }).market, (who === 'a' ? a : b).playerId)!));
  const company = <T>(f: (c: Co) => T) => companyOf('a', f);
  for (const who of ['a', 'b'] as const) await companyOf(who, (c) => void (c.state.money = money));
  const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(id));
  type Room = { members: Map<string, { x: number; z: number; g: string | null }>; bar: UgBar; craft: UgCraft };
  const room = <T>(f: (o: Room) => T) => runInDurableObject(ug, (o: unknown) => f(o as Room));
  const place = (pid: string, x: number, z: number) =>
    room((o) => {
      const me = o.members.get(pid)!;
      me.x = x;
      me.z = z;
      me.g = null;
    });
  const drunk = (pid: string, s: Partial<BarState>) => room((o) => o.bar.restore(pid, { soberAt: 0, downUntil: 0, glass: null, ...s }));
  /** 地下の DO の保存をじかに読み書きする */
  const raw = <T>(f: (st: DurableObjectStorage) => Promise<T>) => runInDurableObject(ug, (_o, state) => f(state.storage));
  return { a, b, id, company, companyOf, ug, room, place, drunk, raw };
}

export const COUNTER = { x: 0, z: UG_MAP.bar.counter.z0 - 0.9 };
