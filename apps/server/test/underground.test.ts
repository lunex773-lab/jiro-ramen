// 地下（地下の計画 2026-12-01。UndergroundRoom Durable Object と API）:
// 共通市場の会社だけが閉店後に入れ、同じ市場の人の位置とジェスチャーが届き、壁抜けや速すぎる動きは戻され、
// 地下にいる間は次の日を始められない（出れば始められる）
import { UG_MAP, UG_PROTOCOL, type UgServerMsg } from '@jiro/core';
import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { BASE, callJson, freshIp, newPlayer, sleep, type TestPlayer } from './helpers';

type Msg = UgServerMsg;

class UgClient {
  queue: Msg[] = [];
  closed: { code: number } | null = null;
  private constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (ev) => this.queue.push(JSON.parse(String(ev.data)) as Msg));
    ws.addEventListener('close', (ev) => (this.closed = { code: ev.code }));
  }
  static async open(marketId: string, token: string): Promise<UgClient> {
    const res = await SELF.fetch(`${BASE}/api/v1/market/${marketId}/underground/ws?token=${encodeURIComponent(token)}`, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': freshIp() } });
    const ws = res.webSocket;
    if (res.status !== 101 || !ws) throw new Error(`ws upgrade failed: ${res.status} ${await res.text()}`);
    ws.accept();
    return new UgClient(ws);
  }
  send(m: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(m));
  }
  async next<T extends Msg['t']>(t: T, pred: (m: Extract<Msg, { t: T }>) => boolean = () => true, timeout = 5000): Promise<Extract<Msg, { t: T }>> {
    const end = Date.now() + timeout;
    for (;;) {
      const i = this.queue.findIndex((m) => m.t === t && pred(m as Extract<Msg, { t: T }>));
      if (i >= 0) return this.queue.splice(i, 1)[0] as Extract<Msg, { t: T }>;
      if (Date.now() > end) throw new Error(`timeout ${t}; got ${this.queue.map((m) => m.t).join(',')} closed=${JSON.stringify(this.closed)}`);
      await sleep(20);
    }
  }
}

async function market(p: TestPlayer) {
  const r = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: p.token, body: { name: '地下の市場', companyName: '一号店' } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}

const enter = (p: TestPlayer, id: string) => callJson<{ ok: boolean; token: string; companyName: string; money: number; message?: string }>(`/api/v1/market/${id}/underground/enter`, { token: p.token, body: {} });

describe('地下', () => {
  it('同じ市場の人が入り、位置とジェスチャーが届く。壁抜けは戻される。地下にいる間は次の日を始められない', async () => {
    const a = await newPlayer('あ');
    const b = await newPlayer('い');
    const m = await market(a);
    expect((await callJson(`/api/v1/market/join`, { token: b.token, body: { code: m.code, companyName: '二号店' } })).status).toBe(200);
    // 市場に入っていない人は入れない
    const c = await newPlayer('う');
    expect((await enter(c, m.marketId)).status).toBe(404);

    const ea = await enter(a, m.marketId);
    expect(ea.status, JSON.stringify(ea.body)).toBe(200);
    expect(ea.body.companyName).toBe('一号店');
    const wa = await UgClient.open(m.marketId, ea.body.token);
    wa.send({ t: 'hello', v: UG_PROTOCOL });
    const welA = await wa.next('welcome');
    expect(welA.name).toBe('一号店');
    expect(Math.hypot(welA.spawn.x - UG_MAP.elevator.spawn.x, welA.spawn.z - UG_MAP.elevator.spawn.z)).toBeLessThan(1.5);

    const eb = await enter(b, m.marketId);
    const wb = await UgClient.open(m.marketId, eb.body.token);
    wb.send({ t: 'hello', v: UG_PROTOCOL });
    const welB = await wb.next('welcome');
    expect(welB.members.map((x) => x.name).sort()).toEqual(['一号店', '二号店']);

    // a が少し歩く → b に届く
    wa.send({ t: 'pos', x: welA.spawn.x, z: welA.spawn.z + 0.5, yaw: 0, mv: true });
    const moved = await wb.next('members', (x) => x.m.some((v) => v.pid === welA.you && v.z > welA.spawn.z + 0.4));
    expect(moved.m.find((v) => v.pid === welA.you)!.mv).toBe(true);
    // ジェスチャー
    wa.send({ t: 'gesture', g: 'wave' });
    await wb.next('members', (x) => x.m.some((v) => v.pid === welA.you && v.g === 'wave'));
    // 壁の向こう（エレベーターのかごの奥）へは行けない → 戻される
    await sleep(300);
    wa.send({ t: 'pos', x: welA.spawn.x, z: -7, yaw: 0, mv: true });
    const back = await wa.next('correct');
    expect(back.z).toBeGreaterThan(-5);

    // 地下にいる間は次の日を始められない
    const v = await callJson<{ mine: { progress: { stateVersion: number } } }>(`/api/v1/market/${m.marketId}`, { token: a.token });
    const st = await callJson<{ error?: string }>(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token: 'tok-ug-1', baseVersion: v.body.mine.progress.stateVersion } });
    expect(st.status).toBe(409);
    expect(JSON.stringify(st.body)).toContain('地下にいる間');

    // 地上へ戻る → b に「出た」が届き、次の日を始められる
    wa.send({ t: 'leave' });
    await wb.next('part', (x) => x.pid === welA.you);
    for (let i = 0; i < 50; i++) {
      const s2 = await callJson<{ ok?: boolean; error?: string }>(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token: 'tok-ug-2', baseVersion: v.body.mine.progress.stateVersion } });
      if (s2.status === 200) break;
      expect(JSON.stringify(s2.body)).toContain('地下にいる間');
      await sleep(50);
      if (i === 49) throw new Error('札が外れない');
    }
    // まだ始めていない次の日の条件は、地下に入ると取り消される（地上に戻ってからもう一度もらう）
    const again = await enter(a, m.marketId);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    const s3 = await callJson(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token: 'tok-ug-3', baseVersion: v.body.mine.progress.stateVersion } });
    expect(s3.status).toBe(409);
    expect(JSON.stringify(s3.body)).toContain('地下にいる間');
  });

  it('版の合わない端末は入れない', async () => {
    const a = await newPlayer('え');
    const m = await market(a);
    const ea = await enter(a, m.marketId);
    const w = await UgClient.open(m.marketId, ea.body.token);
    w.send({ t: 'hello', v: UG_PROTOCOL + 99 });
    const bye = await w.next('bye');
    expect(bye.code).toBe('version');
  });
});
