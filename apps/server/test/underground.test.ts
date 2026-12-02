// 地下（地下の計画 2026-12-01。UndergroundRoom Durable Object と API）:
// 共通市場の会社だけが閉店後に入れ、同じ市場の人の位置とジェスチャーが届き、壁抜けや速すぎる動きは戻され、
// 地下にいる間は次の日を始められない（出れば始められる）
import { playerCompany, UG_MAP, UG_PROTOCOL, WEAPONS, type BjView, type HeView, type UgServerMsg } from '@jiro/core';
import { runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import type { MarketRoom } from '../src/market';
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

  it('闇取引所: 地下で買うと会社のお金が減り、保管庫に入る。同じ rid を送り直しても二重に払わない', async () => {
    const a = await newPlayer('お');
    const m = await market(a);
    const ea = await enter(a, m.marketId);
    const stub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    await runInDurableObject(stub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      playerCompany(mm, a.playerId)!.state.money = 10_000_000;
    });
    const w = await UgClient.open(m.marketId, ea.body.token);
    w.send({ t: 'hello', v: UG_PROTOCOL });
    await w.next('welcome');
    w.send({ t: 'buy', rid: 'b1', item: 'pistol', qty: 1 });
    const r1 = await w.next('res', (x) => x.rid === 'b1');
    expect(r1.ok, JSON.stringify(r1)).toBe(true);
    expect(r1.money).toBe(10_000_000 - WEAPONS.pistol!.price);
    expect(r1.armory?.owned).toContain('pistol');
    w.send({ t: 'buy', rid: 'b1', item: 'pistol', qty: 1 });
    const r2 = await w.next('res', (x) => x.rid === 'b1');
    expect(r2.ok).toBe(true);
    expect(r2.money).toBe(10_000_000 - WEAPONS.pistol!.price);
    // 持っている武器はもう買えない
    w.send({ t: 'buy', rid: 'b2', item: 'pistol', qty: 1 });
    const r3 = await w.next('res', (x) => x.rid === 'b2');
    expect(r3.ok).toBe(false);
    expect(r3.reason).toContain('もう持っています');
    // 弾をまとめて買う
    w.send({ t: 'buy', rid: 'b3', item: 'ammo:pistol', qty: 5 });
    const r4 = await w.next('res', (x) => x.rid === 'b3');
    expect(r4.armory?.ammo.pistol).toBe(5);
    // 市場の会社の状態にも入っている
    await runInDurableObject(stub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      const s = playerCompany(mm, a.playerId)!.state;
      expect(s.money).toBe(10_000_000 - WEAPONS.pistol!.price - WEAPONS.pistol!.ammoPrice! * 5);
      expect(s.armory?.ammo?.pistol).toBe(5);
    });
  });

  it('ブラックジャック: 台に座って賭け、配られ、スタンドすると精算され、配当が会社のお金に入る（賭け金・配当は市場の会社の取引に残る）', async () => {
    const a = await newPlayer('か');
    const m = await market(a);
    const ea = await enter(a, m.marketId);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      playerCompany(mm, a.playerId)!.state.money = 100_000;
    });
    const w = await UgClient.open(m.marketId, ea.body.token);
    w.send({ t: 'hello', v: UG_PROTOCOL });
    const wel = await w.next('welcome');
    await w.next('table', (x) => x.view.id === 'bj1');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    // 台の前へ（歩く代わりに位置を置く）と、山を決める（10 10 9 7: あなた 19・ディーラー 17）
    await runInDurableObject(ug, (x: unknown) => {
      const r = x as { members: Map<string, { x: number; z: number }>; casino: { recs: Map<string, { t: { shoe: number[]; shoeSize: number } }> } };
      const me = r.members.get(wel.you)!;
      me.x = 20.2;
      me.z = 5.2;
      const t = r.casino.recs.get('bj1')!.t;
      t.shoe = [...new Array(100).fill(6), 6, 8, 9, 9];
      t.shoeSize = 312;
    });
    w.send({ t: 'table', rid: 's1', table: 'bj1', op: { k: 'sit' } });
    const sat = await w.next('res', (x) => x.rid === 's1');
    expect(sat.ok, JSON.stringify(sat)).toBe(true);
    await w.next('correct');
    // 賭け金が足りないと賭けられない
    w.send({ t: 'table', rid: 'b0', table: 'bj1', op: { k: 'bet', amount: 500 } });
    expect((await w.next('res', (x) => x.rid === 'b0')).ok).toBe(false);
    w.send({ t: 'table', rid: 'b1', table: 'bj1', op: { k: 'bet', amount: 1000 } });
    const bet = await w.next('res', (x) => x.rid === 'b1');
    expect(bet.ok, JSON.stringify(bet)).toBe(true);
    expect(bet.money).toBe(99_000);
    await w.next('table', (x) => x.view.id === 'bj1' && x.view.phase === 'playing', 8000);
    w.send({ t: 'table', rid: 'a1', table: 'bj1', op: { k: 'act', action: 'stand' } });
    expect((await w.next('res', (x) => x.rid === 'a1')).ok).toBe(true);
    const settled = await w.next('table', (x) => x.view.id === 'bj1' && x.view.phase === 'settle', 8000);
    expect((settled.view as BjView).seats[0]!.hands[0]!.result).toBe('win');
    // 配当 2,000 円が会社に入る
    const money = await w.next('money', (x) => x.money === 101_000, 8000);
    expect(money.money).toBe(101_000);
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      const s = playerCompany(mm, a.playerId)!.state;
      expect(s.money).toBe(101_000);
      expect(s.ledger?.casino).toEqual([2000, -1000, 2]);
    });
  });

  it('ホールデム: 持ち込み（20BB 以上）で座り、2人そろうと手が始まる。ホールカードは本人だけ。降りると相手がポットを取り、席を立つとチップが会社に戻る', async () => {
    const a = await newPlayer('き');
    const b = await newPlayer('く');
    const m = await market(a);
    expect((await callJson(`/api/v1/market/join`, { token: b.token, body: { code: m.code, companyName: '二号店' } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      playerCompany(mm, a.playerId)!.state.money = 1_000_000;
      playerCompany(mm, b.playerId)!.state.money = 1_000_000;
    });
    const ea = await enter(a, m.marketId);
    const eb = await enter(b, m.marketId);
    const wa = await UgClient.open(m.marketId, ea.body.token);
    wa.send({ t: 'hello', v: UG_PROTOCOL });
    const welA = await wa.next('welcome');
    const wb = await UgClient.open(m.marketId, eb.body.token);
    wb.send({ t: 'hello', v: UG_PROTOCOL });
    const welB = await wb.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    await runInDurableObject(ug, (x: unknown) => {
      const r = x as { members: Map<string, { x: number; z: number }> };
      for (const id of [welA.you, welB.you]) {
        const me = r.members.get(id)!;
        me.x = 26;
        me.z = 4.4;
      }
    });
    // 20BB（40,000）に足りない持ち込みでは座れない
    wa.send({ t: 'table', rid: 's0', table: 'pk1', op: { k: 'sit', amount: 30_000 } });
    expect((await wa.next('res', (x) => x.rid === 's0')).ok).toBe(false);
    wa.send({ t: 'table', rid: 's1', table: 'pk1', op: { k: 'sit', amount: 100_000 } });
    const sa = await wa.next('res', (x) => x.rid === 's1');
    expect(sa.ok, JSON.stringify(sa)).toBe(true);
    expect(sa.money).toBe(900_000);
    wb.send({ t: 'table', rid: 's2', table: 'pk1', op: { k: 'sit', amount: 50_000 } });
    expect((await wb.next('res', (x) => x.rid === 's2')).ok).toBe(true);
    // 手が始まる。自分のホールカードは見え、相手のは見えない
    const started = await wa.next('table', (x) => x.view.id === 'pk1' && x.view.phase === 'preflop', 8000);
    const hv = started.view as HeView;
    const mine = hv.seats.find((x) => x?.pid === welA.you)!;
    const theirs = hv.seats.find((x) => x?.pid === welB.you)!;
    expect(mine.hole.every((c) => c !== null)).toBe(true);
    expect(theirs.hole.every((c) => c === null)).toBe(true);
    // 番の人が降りる
    const toAct = hv.seats[hv.toAct!]!.pid;
    const wTo = toAct === welA.you ? wa : wb;
    wTo.send({ t: 'table', rid: 'f1', table: 'pk1', op: { k: 'act', action: 'fold' } });
    expect((await wTo.next('res', (x) => x.rid === 'f1')).ok).toBe(true);
    const done = await wa.next('table', (x) => x.view.id === 'pk1' && x.view.phase === 'showdown', 8000);
    const stacks = (done.view as HeView).seats.filter((x) => x).map((x) => x!.stack);
    expect(stacks.reduce((p, q) => p + q, 0)).toBe(150_000);
    // 2人とも席を立つ → チップが会社に戻る（合計は変わらない）
    wa.send({ t: 'table', rid: 'l1', table: 'pk1', op: { k: 'leave' } });
    await wa.next('res', (x) => x.rid === 'l1');
    wb.send({ t: 'table', rid: 'l2', table: 'pk1', op: { k: 'leave' } });
    await wb.next('res', (x) => x.rid === 'l2');
    for (let i = 0; i < 60; i++) {
      let total = 0;
      await runInDurableObject(mstub, (x: MarketRoom) => {
        const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
        total = playerCompany(mm, a.playerId)!.state.money + playerCompany(mm, b.playerId)!.state.money;
      });
      if (total === 2_000_000) break;
      if (i === 59) throw new Error(`チップが戻らない: ${total}`);
      await sleep(200);
    }
  });

  it('プレイヤー間取引: 申し込み → 受ける → 渡す物を決める → 双方が承認すると、両方の会社のお金と保管庫が動く。中身を変えると承認はやり直し', async () => {
    const a = await newPlayer('け');
    const b = await newPlayer('こ');
    const m = await market(a);
    expect((await callJson(`/api/v1/market/join`, { token: b.token, body: { code: m.code, companyName: '二号店' } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      playerCompany(mm, a.playerId)!.state.money = 1_000_000;
      playerCompany(mm, a.playerId)!.state.armory = { doorOpen: false, bombs: [], owned: ['katana'], ammo: {}, bombStock: 0 };
      playerCompany(mm, b.playerId)!.state.money = 1_000_000;
    });
    const ea = await enter(a, m.marketId);
    const eb = await enter(b, m.marketId);
    const wa = await UgClient.open(m.marketId, ea.body.token);
    wa.send({ t: 'hello', v: UG_PROTOCOL });
    await wa.next('welcome');
    const wb = await UgClient.open(m.marketId, eb.body.token);
    wb.send({ t: 'hello', v: UG_PROTOCOL });
    await wb.next('welcome');
    wa.send({ t: 'trade', rid: 'q1', op: { k: 'ask', to: b.playerId } });
    expect((await wa.next('res', (x) => x.rid === 'q1')).ok).toBe(true);
    const ask = await wb.next('trade', (x) => x.view.status === 'asking');
    const id = ask.view.id;
    wb.send({ t: 'trade', rid: 'q2', op: { k: 'answer', id, accept: true } });
    await wa.next('trade', (x) => x.view.status === 'open');
    wa.send({ t: 'trade', rid: 'q3', op: { k: 'offer', id, give: { money: 0, weapons: ['katana'], ammo: {}, bombs: 0 } } });
    wb.send({ t: 'trade', rid: 'q4', op: { k: 'offer', id, give: { money: 250_000, weapons: [], ammo: {}, bombs: 0 } } });
    await wa.next('trade', (x) => x.view.b.give.money === 250_000);
    wa.send({ t: 'trade', rid: 'q5', op: { k: 'approve', id } });
    await wb.next('trade', (x) => x.view.a.approved);
    // b が中身を変える → 承認はやり直し
    wb.send({ t: 'trade', rid: 'q6', op: { k: 'offer', id, give: { money: 200_000, weapons: [], ammo: {}, bombs: 0 } } });
    const reset = await wa.next('trade', (x) => x.view.b.give.money === 200_000);
    expect(reset.view.a.approved).toBe(false);
    wa.send({ t: 'trade', rid: 'q7', op: { k: 'approve', id } });
    wb.send({ t: 'trade', rid: 'q8', op: { k: 'approve', id } });
    const doneA = await wa.next('trade', (x) => x.view.status === 'done', 8000);
    expect(doneA.view.money).toBe(1_200_000);
    expect(doneA.view.armory?.owned).toEqual([]);
    const doneB = await wb.next('trade', (x) => x.view.status === 'done', 8000);
    expect(doneB.view.armory?.owned).toEqual(['katana']);
    expect(doneB.view.money).toBe(800_000);
  });
});
