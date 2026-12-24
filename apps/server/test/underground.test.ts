// 地下（地下の計画 2026-12-01。UndergroundRoom Durable Object と API）:
// 共通市場の会社だけが閉店後に入れ、同じ市場の人の位置とジェスチャーが届き、壁抜けや速すぎる動きは戻され、
// 地下にいる間は次の日を始められない（出れば始められる）
import { GRAND, MJ, playerCompany, SLOT, UG_MAP, UG_PROTOCOL, WEAPONS, enterpriseValue, jstDateKey, marketView, ugGate, type BjView, type HeView, type MjTable, type MjView, type SlotMachine, type SlotView, type UgServerMsg } from '@jiro/core';
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import type { MarketRoom } from '../src/market';
import { describe, expect, it } from 'vitest';
import { BASE, callJson, freshIp, newPlayer, sleep, type TestPlayer } from './helpers';
import { parseTableOp } from '../src/underground';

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
    // 最近の大当たりがなければ送らない（統合カジノ G3）
    expect(welA.wins).toBeUndefined();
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

  it('地上に戻ったのに地下にいる扱いのまま（オーナーの報告 2026-12-02）: 「地下から出る」で札が外れ、次の日を始められる。何も届かない人は 45 秒で出す', async () => {
    const a = await newPlayer('ち');
    const m = await market(a);
    const v = await callJson<{ mine: { progress: { stateVersion: number } } }>(`/api/v1/market/${m.marketId}`, { token: a.token });
    const base = v.body.mine.progress.stateVersion;
    const start = (tok: string) => callJson<{ error?: string }>(`/api/v1/market/${m.marketId}/day/start`, { token: a.token, body: { token: tok, baseVersion: base } });
    // 地下に入ったまま（接続は開いたまま）: 次の日を始められない
    const ea = await enter(a, m.marketId);
    const wa = await UgClient.open(m.marketId, ea.body.token);
    wa.send({ t: 'hello', v: UG_PROTOCOL });
    const wel = await wa.next('welcome');
    expect((await start('tok-kick-1')).status).toBe(409);
    // 「地下から出る」: 接続が閉じられ、札が外れて始められる
    const out = await callJson<{ ok: boolean; seated: string | null }>(`/api/v1/market/${m.marketId}/underground/leave`, { token: a.token, body: {} });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.seated).toBeNull();
    await wa.next('bye');
    expect((await start('tok-kick-2')).status).toBe(200);
    // もう一度入る（取り消される次の日の条件はまだ始めていない）
    const eb = await enter(a, m.marketId);
    expect(eb.status, JSON.stringify(eb.body)).toBe(200);
    const wb = await UgClient.open(m.marketId, eb.body.token);
    wb.send({ t: 'hello', v: UG_PROTOCOL });
    await wb.next('welcome');
    // 生きている知らせ（hb）には、サーバーを起こさない自動応答が返る（無料枠の稼働時間を使わない）
    wb.send({ t: 'hb' });
    await wb.next('hbok');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    const oldSeen = () =>
      runInDurableObject(ug, (x: unknown) => {
        const r = x as { members: Map<string, { lastSeen: number }> };
        r.members.get(wel.you)!.lastSeen = Date.now() - 60_000;
      });
    const isMember = () => runInDurableObject(ug, (x: unknown) => (x as { members: Map<string, unknown> }).members.has(wel.you));
    // 誰も動かず台にも座っていないので、4Hz のループは止まり、アラームの見回りだけになる（休止できる）
    await sleep(600);
    expect(await runInDurableObject(ug, (x: unknown) => (x as { loop: unknown }).loop)).toBeNull();
    // ほかに何も届いていなくても、知らせが自動応答で届いていれば出さない
    await oldSeen();
    expect(await runDurableObjectAlarm(ug)).toBe(true);
    expect(await isMember()).toBe(true);
    // 入り直して（前の接続は閉じる）、何も送らないまま 45 秒たった扱い → 見回りで出され、札が外れる
    const ec = await enter(a, m.marketId);
    expect(ec.status, JSON.stringify(ec.body)).toBe(200);
    const wc = await UgClient.open(m.marketId, ec.body.token);
    wc.send({ t: 'hello', v: UG_PROTOCOL });
    await wc.next('welcome');
    await sleep(600);
    await oldSeen();
    expect(await runDurableObjectAlarm(ug)).toBe(true);
    const bye = await wc.next('bye', () => true, 5000);
    expect(bye.code).toBe('idle');
    for (let i = 0; i < 60; i++) {
      const s = await start(`tok-kick-3-${i}`);
      if (s.status === 200) break;
      if (i === 59) throw new Error(`札が外れない: ${JSON.stringify(s.body)}`);
      await sleep(100);
    }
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

  it('地下 2 階（統合カジノ 2026-12-11）: 隠しエレベーターは扉の近くで、総資産 1 億円以上なら地下 2 階へ移す。VIP は 100 億円以上で入場料 1 億円を一度だけ払い、扉で行き来する', async () => {
    const a = await newPlayer('ご');
    const m = await market(a);
    const ea = await enter(a, m.marketId);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    const setMoney = (v: number) =>
      runInDurableObject(mstub, (x: MarketRoom) => {
        const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
        const s = playerCompany(mm, a.playerId)!.state;
        s.money = v - (enterpriseValue(s) - s.money);
      });
    const company = () =>
      runInDurableObject(mstub, (x: MarketRoom) => {
        const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
        const c = playerCompany(mm, a.playerId)!;
        return { money: c.state.money, fees: c.state.transactions.filter((t) => t.key?.startsWith('ug:vipfee:')).length, vipDay: c.ugVipDay };
      });
    await setMoney(99_000_000);
    const w = await UgClient.open(m.marketId, ea.body.token);
    w.send({ t: 'hello', v: UG_PROTOCOL });
    const wel = await w.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    const place = (x: number, z: number) =>
      runInDurableObject(ug, (o: unknown) => {
        const me = (o as { members: Map<string, { x: number; z: number }> }).members.get(wel.you)!;
        me.x = x;
        me.z = z;
      });
    const where = () => runInDurableObject(ug, (o: unknown) => ({ ...(o as { members: Map<string, { x: number; z: number }> }).members.get(wel.you)! }));
    // 扉から遠いと乗れない（市場にも問い合わせない）
    w.send({ t: 'gate', rid: 'g0', gate: 'liftB1' });
    const far = await w.next('res', (x) => x.rid === 'g0');
    expect(far.ok).toBe(false);
    expect(far.reason).toContain('離れて');
    // 闇取引所の棚の前へ。総資産 9,900 万円: 乗れず、今の額と必要な額が返る
    await place(5.6, 32);
    w.send({ t: 'gate', rid: 'g1', gate: 'liftB1' });
    const poor = await w.next('res', (x) => x.rid === 'g1');
    expect(poor.ok).toBe(false);
    expect(poor.gate).toMatchObject({ code: 'assets', need: GRAND.minAssets, value: 99_000_000 });
    expect((await where()).z).toBe(32);
    // 1 億円: 乗れる → 地下 2 階のエレベーターホールへ移る
    await setMoney(100_000_000);
    await sleep(1100);
    w.send({ t: 'gate', rid: 'g2', gate: 'liftB1' });
    const ok = await w.next('res', (x) => x.rid === 'g2');
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    const to = ugGate('liftB1')!.to;
    const moved = await w.next('correct');
    expect([moved.x, moved.z]).toEqual([to.x, to.z]);
    expect(await where()).toMatchObject({ x: to.x, z: to.z });
    // 地下 2 階に着いた人として覚える（☰ メニューの施設案内・VIP の案内を出す）
    w.send({ t: 'menu', q: 'me' });
    const visited = await w.next('menu', (x) => x.q === 'me');
    expect(visited.q === 'me' && [visited.me.b2, visited.me.fee]).toEqual([true, 0]);
    // 端末が勝手に地下 1 階へ戻ろうとしても、位置の確かめで戻される
    w.send({ t: 'pos', x: 5.6, z: 32, yaw: 0, mv: true });
    const back = await w.next('correct');
    expect(back.z).toBe(to.z);
    // VIP の扉の前へ。総資産 1 億円では入れない
    await place(0, ugGate('vipIn')!.door.z0 - 0.5);
    await sleep(1100);
    w.send({ t: 'gate', rid: 'v1', gate: 'vipIn' });
    const vpoor = await w.next('res', (x) => x.rid === 'v1');
    expect(vpoor.ok).toBe(false);
    expect(vpoor.gate).toMatchObject({ code: 'assets', need: GRAND.vipMinAssets });
    // 120 億円: 入場料の確認を求める（まだ払わない）
    await setMoney(12_000_000_000);
    await sleep(1100);
    w.send({ t: 'gate', rid: 'v2', gate: 'vipIn' });
    const ask = await w.next('res', (x) => x.rid === 'v2');
    expect(ask.ok).toBe(false);
    expect(ask.gate).toMatchObject({ code: 'fee', fee: GRAND.vipFee });
    expect((await company()).fees).toBe(0);
    const before = (await company()).money;
    // 払う → VIP の中へ。所持金が 1 億円減る
    await sleep(1100);
    w.send({ t: 'gate', rid: 'v3', gate: 'vipIn', pay: true });
    const paid = await w.next('res', (x) => x.rid === 'v3');
    expect(paid.ok, JSON.stringify(paid)).toBe(true);
    expect(paid.money).toBe(before - GRAND.vipFee);
    expect(paid.gate?.paidToday).toBe(true);
    await w.next('correct');
    expect((await where()).z).toBe(ugGate('vipIn')!.to.z);
    // 中から出て、もう一度入る: 同じ日は払わない
    w.send({ t: 'gate', rid: 'v4', gate: 'vipOut' });
    expect((await w.next('res', (x) => x.rid === 'v4')).ok).toBe(true);
    await w.next('correct');
    await sleep(1100);
    w.send({ t: 'gate', rid: 'v5', gate: 'vipIn', pay: true });
    const again = await w.next('res', (x) => x.rid === 'v5');
    expect(again.ok).toBe(true);
    const c = await company();
    expect(c.fees).toBe(1);
    expect(c.money).toBe(before - GRAND.vipFee);
    expect(c.vipDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // ☰ メニュー（統合カジノ G2）: 入場料はゲームの収支と分けて、自分の収支に 1 回だけ出る。ランキングには入らない
    w.send({ t: 'menu', q: 'me' });
    const me = await w.next('menu', (x) => x.q === 'me');
    expect(me.q === 'me' && [me.me.fee, me.me.feeN, me.me.vipToday, me.me.b2, me.me.net, me.me.games]).toEqual([GRAND.vipFee, 1, true, true, 0, 0]);
    w.send({ t: 'menu', q: 'rank', period: 'life' });
    const life = await w.next('menu', (x) => x.q === 'rank');
    expect(life.q === 'rank' && life.rank.total).toBe(0);
    // 続けて押すと、市場への問い合わせを 1 秒に 1 回に抑える
    await w.next('correct');
    w.send({ t: 'gate', rid: 'v6', gate: 'vipOut' });
    await w.next('res', (x) => x.rid === 'v6');
    w.send({ t: 'gate', rid: 'v7', gate: 'vipIn' });
    w.send({ t: 'gate', rid: 'v8', gate: 'vipIn' });
    const r7 = await w.next('res', (x) => x.rid === 'v7');
    const r8 = await w.next('res', (x) => x.rid === 'v8');
    expect([r7.ok, r8.ok].filter(Boolean).length).toBeLessThanOrEqual(1);
    // 形の不正な扉の操作は無視する
    w.send({ t: 'gate', rid: 'x1', gate: 'nowhere' });
    // エレベーターで地下 1 階へ戻る（条件なし）
    await sleep(200);
    w.queue = w.queue.filter((x) => x.t !== 'correct');
    await place(0, ugGate('liftB2')!.door.z1 + 0.8);
    w.send({ t: 'gate', rid: 'b1', gate: 'liftB2' });
    expect((await w.next('res', (x) => x.rid === 'b1')).ok).toBe(true);
    const down = await w.next('correct');
    expect(down.z).toBe(ugGate('liftB2')!.to.z);
    expect(w.queue.some((x) => x.t === 'res' && x.rid === 'x1')).toBe(false);
  });

  it('VIP（統合カジノ G9）: ラウンジの席に座る・立つ（ほかの人の席には座れない・遠いと座れない・歩くと立つ）。VIP の BJ（¥1億〜）の結果は地下 2 階の人にだけ届く', async () => {
    const a = await newPlayer('び');
    const b = await newPlayer('ぷ');
    const m = await market(a);
    expect((await callJson(`/api/v1/market/join`, { token: b.token, body: { code: m.code, companyName: '二号店' } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      playerCompany(mm, a.playerId)!.state.money = 1_000_000_000;
    });
    const ea = await enter(a, m.marketId);
    const w = await UgClient.open(m.marketId, ea.body.token);
    w.send({ t: 'hello', v: UG_PROTOCOL });
    const wel = await w.next('welcome');
    const eb = await enter(b, m.marketId);
    const wb = await UgClient.open(m.marketId, eb.body.token);
    wb.send({ t: 'hello', v: UG_PROTOCOL });
    const welB = await wb.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    type Mem = { x: number; z: number; g: string | null };
    const place = (pid: string, x: number, z: number) =>
      runInDurableObject(ug, (o: unknown) => {
        const me = (o as { members: Map<string, Mem> }).members.get(pid)!;
        me.x = x;
        me.z = z;
        me.g = null;
      });
    const mem = (pid: string) => runInDurableObject(ug, (o: unknown) => ({ ...(o as { members: Map<string, Mem> }).members.get(pid)! }));
    const L = UG_MAP.vip.lounge;
    // VIP の外（地下 1 階）からは座れない
    w.send({ t: 'lounge', rid: 'l0', seat: 0 });
    const out = await w.next('res', (x) => x.rid === 'l0');
    expect([out.ok, out.reason]).toEqual([false, 'VIP のラウンジの席です']);
    // VIP の中の、席の前へ。座ると席へ移り、座った姿になる
    await place(wel.you, L[0]!.stand.x, L[0]!.stand.z);
    w.send({ t: 'lounge', rid: 'l1', seat: 0 });
    expect((await w.next('res', (x) => x.rid === 'l1')).ok).toBe(true);
    const c1 = await w.next('correct');
    expect([c1.x, c1.z]).toEqual([L[0]!.x, L[0]!.z]);
    expect(await mem(wel.you)).toMatchObject({ x: L[0]!.x, z: L[0]!.z, g: 'sit' });
    // ほかの人は同じ席に座れない。遠い席にも座れない
    await place(welB.you, L[0]!.stand.x, L[0]!.stand.z + 0.4);
    wb.send({ t: 'lounge', rid: 'm1', seat: 0 });
    expect((await wb.next('res', (x) => x.rid === 'm1')).reason).toBe('ほかの方が座っています');
    wb.send({ t: 'lounge', rid: 'm2', seat: 6 });
    expect((await wb.next('res', (x) => x.rid === 'm2')).reason).toBe('席に近づいてください');
    wb.send({ t: 'lounge', rid: 'm3', seat: 1 });
    expect((await wb.next('res', (x) => x.rid === 'm3')).ok).toBe(true);
    // 座っている間のジェスチャーは座ったまま（立つ動きにしない）
    w.send({ t: 'gesture', g: 'clap' });
    await sleep(150);
    expect((await mem(wel.you)).g).toBe('sit');
    // 歩こうとすると、席の前の立つ所へ出る
    w.send({ t: 'pos', x: L[0]!.x + 0.2, z: L[0]!.z, yaw: 0, mv: true });
    const c2 = await w.next('correct');
    expect([c2.x, c2.z]).toEqual([L[0]!.stand.x, L[0]!.stand.z]);
    expect(await mem(wel.you)).toMatchObject({ x: L[0]!.stand.x, z: L[0]!.stand.z, g: null });
    // 立つ（-1）: 座っていない人は何も起きない。座っている人は立つ所へ
    wb.send({ t: 'lounge', rid: 'm4', seat: -1 });
    expect((await wb.next('res', (x) => x.rid === 'm4')).ok).toBe(true);
    const c3 = await wb.next('correct', (x) => x.x === L[1]!.stand.x);
    expect(c3.z).toBe(L[1]!.stand.z);
    // 形の不正な操作は無視する（答えない）
    w.send({ t: 'lounge', rid: 'x1', seat: 7 });
    w.send({ t: 'lounge', rid: 'x2', seat: 0.5 });
    // VIP の BJ（¥1億〜）: 勝負の結果は、地下 2 階にいる人だけに届く（地下 1 階の人には届かない）
    await place(welB.you, 0, 5);
    await runInDurableObject(ug, (x: unknown) => {
      const r = x as { members: Map<string, Mem>; casino: { recs: Map<string, { t: { shoe: number[]; shoeSize: number } }> } };
      const t = r.casino.recs.get('vbj1')!.t;
      t.shoe = [...new Array(100).fill(6), 6, 8, 9, 9];
      t.shoeSize = 312;
    });
    const seat = UG_MAP.tables.find((t) => t.id === 'vbj1')!.seats[1]!;
    await place(wel.you, seat.x - 0.6, seat.z);
    w.send({ t: 'table', rid: 's1', table: 'vbj1', op: { k: 'sit' } });
    expect((await w.next('res', (x) => x.rid === 's1')).ok).toBe(true);
    w.send({ t: 'table', rid: 'b0', table: 'vbj1', op: { k: 'bet', amount: 99_000_000 } });
    expect((await w.next('res', (x) => x.rid === 'b0')).ok).toBe(false);
    w.send({ t: 'table', rid: 'b1', table: 'vbj1', op: { k: 'bet', amount: 100_000_000 } });
    expect((await w.next('res', (x) => x.rid === 'b1')).ok).toBe(true);
    await w.next('table', (x) => x.view.id === 'vbj1' && x.view.phase === 'playing', 8000);
    w.send({ t: 'table', rid: 'a1', table: 'vbj1', op: { k: 'act', action: 'stand' } });
    expect((await w.next('res', (x) => x.rid === 'a1')).ok).toBe(true);
    const vr = await w.next('vres', () => true, 8000);
    expect(vr).toEqual({ t: 'vres', tb: 'vbj1', r: [{ pid: a.playerId, name: ea.body.companyName, net: 100_000_000 }] });
    await w.next('money', (x) => x.money === 1_100_000_000, 8000);
    await sleep(300);
    expect(wb.queue.filter((x) => x.t === 'vres')).toHaveLength(0);
    expect(w.queue.some((x) => x.t === 'res' && (x.rid === 'x1' || x.rid === 'x2'))).toBe(false);
  });

  it('VIP の探偵（統合修正 v2.0 VIP-001〜003）: 客に紛れた紳士のそばでだけ頼め、調査は料金を払って報告が届き（同じ rid は一度だけ払う）、店の秘匿はほかの会社の画面の店の数から消える。記録は別の塊 intel に残る', async () => {
    const a = await newPlayer('た');
    const b = await newPlayer('て');
    const m = await market(a);
    expect((await callJson(`/api/v1/market/join`, { token: b.token, body: { code: m.code, companyName: '標的亭' } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    type MM = Parameters<typeof playerCompany>[0];
    const ea = await enter(a, m.marketId);
    // 今日の VIP の入場料は払ってある（入場の流れは G9 の試験で見る）。会社のお金は 10 億円
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: MM }).market;
      const c = playerCompany(mm, a.playerId)!;
      c.state.money = 1_000_000_000;
      c.ugVipDay = jstDateKey(Date.now());
    });
    const w = await UgClient.open(m.marketId, ea.body.token);
    w.send({ t: 'hello', v: UG_PROTOCOL });
    const wel = await w.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    const place = (x: number, z: number) =>
      runInDurableObject(ug, (o: unknown) => {
        const me = (o as { members: Map<string, { x: number; z: number }> }).members.get(wel.you)!;
        me.x = x;
        me.z = z;
      });
    // 探偵のそばでないと頼めない（市場にも問い合わせない）
    w.send({ t: 'intel', rid: 'i0', op: { k: 'view' } });
    expect((await w.next('res', (x) => x.rid === 'i0')).reason).toBe('探偵のそばで話してください');
    const det = UG_MAP.npcs.find((n) => n.guest === 'detective')!;
    await place(det.pos.x, det.pos.z - 1.2);
    w.send({ t: 'intel', rid: 'i1', op: { k: 'view' } });
    const v1 = await w.next('res', (x) => x.rid === 'i1');
    expect(v1.ok, JSON.stringify(v1)).toBe(true);
    const target = v1.intel!.targets.find((x) => x.name === '標的亭')!;
    expect(target).toBeTruthy();
    // 境目の額は渡らない（左端の額と上限だけ）
    expect([v1.intel!.minFee, v1.intel!.maxFee]).toEqual([100_000_000, 100_000_000_000]);
    expect(JSON.stringify(v1)).not.toContain('fees');
    // 5 億円を払って頼む（LEVEL 2 になる）: 報告が届き、お金が減る
    w.send({ t: 'intel', rid: 'p1', op: { k: 'probe', target: target.id, fee: 500_000_000 } });
    const p1 = await w.next('res', (x) => x.rid === 'p1');
    expect(p1.ok, JSON.stringify(p1)).toBe(true);
    expect(p1.money).toBe(500_000_000);
    expect(p1.report).toBeTruthy();
    expect(p1.text).toContain('標的亭');
    expect(p1.intel!.reports[0]).toMatchObject({ id: p1.report, level: 2, targetName: '標的亭' });
    // 同じ rid（届き直し）は二度払わない
    w.send({ t: 'intel', rid: 'p1', op: { k: 'probe', target: target.id, fee: 500_000_000 } });
    const p1b = await w.next('res', (x) => x.rid === 'p1');
    expect([p1b.ok, p1b.money]).toEqual([true, 500_000_000]);
    // 足りなければ頼めない
    w.send({ t: 'intel', rid: 'p2', op: { k: 'probe', target: target.id, fee: 2_000_000_000 } });
    expect((await w.next('res', (x) => x.rid === 'p2')).reason).toContain('お金が足りません');
    // 本店を 3 日 秘匿する（1 日 5,000 万円）
    const home = v1.intel!.stores[0]!;
    w.send({ t: 'intel', rid: 'h1', op: { k: 'hide', store: home.id, days: 3 } });
    const h1 = await w.next('res', (x) => x.rid === 'h1');
    expect(h1.ok, JSON.stringify(h1)).toBe(true);
    expect(h1.money).toBe(350_000_000);
    expect(h1.intel!.stores[0]!.hideEnd).toBeGreaterThan(Date.now() + 2.9 * 86_400_000);
    // 市場: 料金は会社の取引に残り（端末からはできない種類）、ほかの会社の画面では店の数に入らず本店の地域も出ない。記録は別の塊に保存してある
    const got = await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: MM }).market;
      const c = playerCompany(mm, a.playerId)!;
      const other = marketView(mm, b.playerId, Date.now()).companies.find((y) => y.id === c.id)!;
      const self = marketView(mm, a.playerId, Date.now());
      const blob = (x as unknown as { readBlob(k: string): string | null }).readBlob('intel');
      return {
        fees: c.state.transactions.filter((t) => t.type === 'intel').map((t) => t.amount),
        other: [other.storeCount, other.homeArea],
        selfCount: self.companies.find((y) => y.id === c.id)!.storeCount,
        hides: Object.keys(self.mine?.hides ?? {}),
        blob: blob ? (JSON.parse(blob) as { reports: unknown[]; hides: unknown[] }) : null,
      };
    });
    expect(got.fees).toEqual([-500_000_000, -150_000_000]);
    expect(got.other).toEqual([0, '非公開']);
    expect(got.selfCount).toBe(1);
    expect(got.hides).toEqual([home.id]);
    expect([got.blob?.reports.length, got.blob?.hides.length]).toEqual([1, 1]);
    // 形の不正な依頼は無視する（答えない）
    w.send({ t: 'intel', rid: 'x1', op: { k: 'probe', target: target.id, level: 1 } });
    w.send({ t: 'intel', rid: 'x2', op: { k: 'hide', store: home.id, days: 91 } });
    await sleep(200);
    expect(w.queue.some((x) => x.t === 'res' && (x.rid === 'x1' || x.rid === 'x2'))).toBe(false);
  });

  it('VIP の緑色の魔人（統合修正 v2.0 VIP-005・006）: ローブ姿の客のそばでだけ頼め、料金を払うと相手の次の営業日に実行が決まり（同じ rid は一度だけ払う）、1店につき1件まで。相手の日の始まりの券に入り、記録は別の塊 sabotage に残り読み直せる', async () => {
    const a = await newPlayer('ま');
    const b = await newPlayer('ぎ');
    const m = await market(a);
    expect((await callJson(`/api/v1/market/join`, { token: b.token, body: { code: m.code, companyName: '狙われ亭' } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    type MM = Parameters<typeof playerCompany>[0];
    const ea = await enter(a, m.marketId);
    // 今日の VIP の入場料は払ってある。会社のお金は 40 億円（探偵の LEVEL 3 に 20 億円）
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: MM }).market;
      const c = playerCompany(mm, a.playerId)!;
      c.state.money = 4_000_000_000;
      c.ugVipDay = jstDateKey(Date.now());
    });
    const w = await UgClient.open(m.marketId, ea.body.token);
    w.send({ t: 'hello', v: UG_PROTOCOL });
    const wel = await w.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    const place = (x: number, z: number) =>
      runInDurableObject(ug, (o: unknown) => {
        const me = (o as { members: Map<string, { x: number; z: number }> }).members.get(wel.you)!;
        me.x = x;
        me.z = z;
      });
    // 魔人のそばでないと頼めない（探偵のそばでも頼めない）
    const det = UG_MAP.npcs.find((n) => n.guest === 'detective')!;
    await place(det.pos.x, det.pos.z - 1.2);
    w.send({ t: 'sabotage', rid: 's0', op: { k: 'view' } });
    expect((await w.next('res', (x) => x.rid === 's0')).reason).toBe('緑色の魔人のそばで話してください');
    const demon = UG_MAP.npcs.find((n) => n.guest === 'demon')!;
    expect(demon.name).toBe('緑色の魔人');
    await place(demon.pos.x - 1.2, demon.pos.z - 0.6);
    w.send({ t: 'sabotage', rid: 's1', op: { k: 'view' } });
    const v0 = await w.next('res', (x) => x.rid === 's1');
    expect(v0.ok, JSON.stringify(v0)).toBe(true);
    // 探偵に調べてもらうまでは、店を選べない（LEVEL 3・4 の報告で店ごとに分かった店だけ）
    expect(v0.sabotage!.targets.find((x) => x.name === '狙われ亭')!.stores).toEqual([]);
    await place(det.pos.x, det.pos.z - 1.2);
    w.send({ t: 'intel', rid: 'p3', op: { k: 'probe', target: v0.sabotage!.targets.find((x) => x.name === '狙われ亭')!.id, fee: 2_000_000_000 } });
    const p3 = await w.next('res', (x) => x.rid === 'p3');
    expect(p3.ok, JSON.stringify(p3)).toBe(true);
    await place(demon.pos.x - 1.2, demon.pos.z - 0.6);
    w.send({ t: 'sabotage', rid: 's2', op: { k: 'view' } });
    const v1 = await w.next('res', (x) => x.rid === 's2');
    expect(v1.ok, JSON.stringify(v1)).toBe(true);
    const target = v1.sabotage!.targets.find((x) => x.name === '狙われ亭')!;
    expect(target.stores).toHaveLength(1);
    expect(target.stores[0]).toMatchObject({ label: '本店', busy: null });
    expect([v1.sabotage!.minFee, v1.sabotage!.maxFee]).toEqual([1_000_000_000, 500_000_000_000]);
    // 店の id そのものは見せない（店の鍵の印だけ）
    const bStore = await runInDurableObject(mstub, (x: MarketRoom) => playerCompany((x as unknown as { market: MM }).market, b.playerId)!.state.company.activeStoreId);
    expect(target.stores[0]!.token).not.toBe(bStore);
    // 10 億円を払って頼む（営業妨害になる）: お金が減り、依頼が実行待ちになる。どの工作か・成功率は返さない
    w.send({ t: 'sabotage', rid: 'o1', op: { k: 'order', target: target.id, store: target.stores[0]!.token, fee: 1_000_000_000 } });
    const o1 = await w.next('res', (x) => x.rid === 'o1');
    expect(o1.ok, JSON.stringify(o1)).toBe(true);
    expect(o1.money).toBe(1_000_000_000);
    expect(o1.text).toContain('緑色の魔人が引き受けました');
    expect(o1.sabotage!.jobs[0]).toMatchObject({ targetName: '狙われ亭', storeLabel: '本店', fee: 1_000_000_000, status: 'pending', daysLeft: 0 });
    for (const k of ['success', 'level', 'rate']) expect(o1.sabotage!.jobs[0]).not.toHaveProperty(k);
    // 同じ rid（届き直し）は二度払わない
    w.send({ t: 'sabotage', rid: 'o1', op: { k: 'order', target: target.id, store: target.stores[0]!.token, fee: 1_000_000_000 } });
    const o1b = await w.next('res', (x) => x.rid === 'o1');
    expect([o1b.ok, o1b.money, o1b.sabotage!.jobs.length]).toEqual([true, 1_000_000_000, 1]);
    // 同じ店に 2 件目は頼めない（実行待ちは 1 店 1 件）。足りないお金でも頼めない
    w.send({ t: 'sabotage', rid: 'o2', op: { k: 'order', target: target.id, store: target.stores[0]!.token, fee: 1_000_000_000 } });
    expect((await w.next('res', (x) => x.rid === 'o2')).reason).toContain('1店につき1件まで');
    // 市場: 料金は会社の取引に残り（端末からはできない種類）、依頼は別の塊に保存してある。DO を読み直しても残る
    const got = await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: MM }).market;
      const c = playerCompany(mm, a.playerId)!;
      const blob = (x as unknown as { readBlob(k: string): string | null }).readBlob('sabotage');
      return {
        fees: c.state.transactions.filter((t) => t.type === 'sabotage').map((t) => t.amount),
        blob: blob ? (JSON.parse(blob) as { jobs: { status: string; storeId: string; success: boolean }[] }) : null,
      };
    });
    expect(got.fees).toEqual([-1_000_000_000]);
    expect(got.blob?.jobs.map((j) => [j.status, j.storeId])).toEqual([['pending', bStore]]);
    await evictDurableObject(mstub);
    // 相手が次の日を始めると、券に工作が入る（成功かどうかは市場が決めたまま）
    const vb = await callJson<{ mine: { progress: { stateVersion: number } } }>(`/api/v1/market/${m.marketId}`, { token: b.token });
    const st = await callJson<{ ok: boolean; ticket: { sabotage?: { storeId: string; level: number; success: boolean; at: number }[] } }>(`/api/v1/market/${m.marketId}/day/start`, {
      token: b.token,
      body: { token: `tok-sab-${Date.now().toString(36)}`, baseVersion: vb.body.mine.progress.stateVersion },
    });
    expect(st.status, JSON.stringify(st.body)).toBe(200);
    expect(st.body.ticket.sabotage).toHaveLength(1);
    expect(st.body.ticket.sabotage![0]).toMatchObject({ storeId: bStore, level: 1, success: got.blob!.jobs[0]!.success });
    expect(st.body.ticket.sabotage![0]!.at).toBeGreaterThanOrEqual(0.2);
    // 形の不正な依頼は無視する（答えない）
    w.send({ t: 'sabotage', rid: 'x1', op: { k: 'order', target: target.id, store: target.stores[0]!.token, level: 1, mult: 1 } });
    w.send({ t: 'sabotage', rid: 'x2', op: { k: 'order', target: target.id, store: target.stores[0]!.token, fee: 500_000_000_001 } });
    await sleep(200);
    expect(w.queue.some((x) => x.t === 'res' && (x.rid === 'x1' || x.rid === 'x2'))).toBe(false);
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
    // ☰ メニュー（統合カジノ G2）: この勝負が収支に入る（+1,000 円・1 ゲーム）。会社名で載り、本人の印がつく
    w.send({ t: 'menu', q: 'rank', period: 'week' });
    const rank = await w.next('menu', (x) => x.q === 'rank');
    expect(rank.q === 'rank' && rank.rank.rows).toEqual([{ rank: 1, name: ea.body.companyName, net: 1000, games: 1, me: true }]);
    w.send({ t: 'menu', q: 'me' });
    const me = await w.next('menu', (x) => x.q === 'me');
    expect(me.q === 'me' && [me.me.wNet, me.me.net, me.me.games, me.me.hist.length, me.me.hist[0]?.tb, me.me.b2]).toEqual([1000, 1000, 1, 1, 'bj1', false]);
    // 最近の大当たり（統合カジノ G3）: 1,000 円の勝ちは大当たりではない（地下 1 階は 1億円から）
    w.send({ t: 'menu', q: 'wins' });
    const wins = await w.next('menu', (x) => x.q === 'wins');
    expect(wins.q === 'wins' && wins.wins).toEqual([]);
    expect(w.queue.filter((x) => x.t === 'bigwin')).toHaveLength(0);
    // 形の不正な問い合わせは無視する
    w.send({ t: 'menu', q: 'rank', period: 'month' });
    w.send({ t: 'menu', q: 'winz' });
    // 席を立つと、記録がすぐ保存される（プレイヤーごとのキー）
    w.send({ t: 'table', rid: 'l1', table: 'bj1', op: { k: 'leave' } });
    expect((await w.next('res', (x) => x.rid === 'l1')).ok).toBe(true);
    let saved: { net: number; games: number } | undefined;
    for (let i = 0; i < 40 && !saved; i++) {
      await sleep(100);
      saved = await runInDurableObject(ug, (x: unknown) => (x as { ctx: DurableObjectState }).ctx.storage.get<{ net: number; games: number }>(`cs:${a.playerId}`));
    }
    expect(saved).toMatchObject({ net: 1000, games: 1 });
    expect(w.queue.filter((x) => x.t === 'menu')).toHaveLength(0);
  });

  it('大当たり（統合カジノ G3）: 地下1階のブラックジャックで 10億円勝つと、地下の全員に MEGA WIN を一度だけ知らせ、地上の市場の画面にも残す。あとから入った人にも最近の大当たりが届く', async () => {
    const a = await newPlayer('だ');
    const b = await newPlayer('ち');
    const m = await market(a);
    expect((await callJson(`/api/v1/market/join`, { token: b.token, body: { code: m.code, companyName: '二号店' } })).status).toBe(200);
    const ea = await enter(a, m.marketId);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      playerCompany(mm, a.playerId)!.state.money = 3_000_000_000;
    });
    const w = await UgClient.open(m.marketId, ea.body.token);
    w.send({ t: 'hello', v: UG_PROTOCOL });
    const wel = await w.next('welcome');
    const eb = await enter(b, m.marketId);
    const wb = await UgClient.open(m.marketId, eb.body.token);
    wb.send({ t: 'hello', v: UG_PROTOCOL });
    await wb.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    await runInDurableObject(ug, (x: unknown) => {
      const r = x as { members: Map<string, { x: number; z: number }>; casino: { recs: Map<string, { t: { shoe: number[]; shoeSize: number } }> } };
      const me = r.members.get(wel.you)!;
      me.x = 20.2;
      me.z = 14.8;
      const t = r.casino.recs.get('bj2')!.t;
      t.shoe = [...new Array(100).fill(6), 6, 8, 9, 9];
      t.shoeSize = 312;
    });
    w.send({ t: 'table', rid: 's1', table: 'bj2', op: { k: 'sit' } });
    expect((await w.next('res', (x) => x.rid === 's1')).ok).toBe(true);
    w.send({ t: 'table', rid: 'b1', table: 'bj2', op: { k: 'bet', amount: 1_000_000_000 } });
    expect((await w.next('res', (x) => x.rid === 'b1')).ok).toBe(true);
    await w.next('table', (x) => x.view.id === 'bj2' && x.view.phase === 'playing', 8000);
    w.send({ t: 'table', rid: 'a1', table: 'bj2', op: { k: 'act', action: 'stand' } });
    expect((await w.next('res', (x) => x.rid === 'a1')).ok).toBe(true);
    // 本人にもほかの人にも、同じ大当たりが届く
    const got = await w.next('bigwin', () => true, 8000);
    const gotB = await wb.next('bigwin', () => true, 8000);
    expect(got.w).toMatchObject({ k: 'mega', name: ea.body.companyName, game: 'blackjack', tb: 'bj2', yen: 1_000_000_000, lv: 1 });
    expect(gotB.w.id).toBe(got.w.id);
    await w.next('money', (x) => x.money === 4_000_000_000, 8000);
    // 地上の市場の画面にも残る（MEGA WIN 以上）
    let news: unknown[] = [];
    for (let i = 0; i < 40 && news.length === 0; i++) {
      await sleep(100);
      news = await runInDurableObject(mstub, (x: MarketRoom) => (x as unknown as { market: { ugJackpots?: unknown[] } }).market.ugJackpots ?? []);
    }
    expect(news).toEqual([{ name: ea.body.companyName, yen: 1_000_000_000, at: got.w.at, k: 'mega', game: 'ブラックジャック', lv: 1 }]);
    // 一度だけ（次の見回りでも、もう一度は来ない）
    await sleep(600);
    expect(w.queue.filter((x) => x.t === 'bigwin')).toHaveLength(0);
    expect(wb.queue.filter((x) => x.t === 'bigwin')).toHaveLength(0);
    // ☰ メニューの最近の大当たり
    wb.send({ t: 'menu', q: 'wins' });
    const list = await wb.next('menu', (x) => x.q === 'wins');
    expect(list.q === 'wins' && list.wins.map((x) => x.id)).toEqual([got.w.id]);
    // 入り直した人には welcome で届く（大型モニター用）
    wb.ws.close();
    await sleep(200);
    const eb2 = await enter(b, m.marketId);
    const wb2 = await UgClient.open(m.marketId, eb2.body.token);
    wb2.send({ t: 'hello', v: UG_PROTOCOL });
    const wel2 = await wb2.next('welcome');
    expect(wel2.wins?.map((x) => x.id)).toEqual([got.w.id]);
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

  it('麻雀: 座ると預かり金（¥100,000）を払い、対局の前に立てば返す。4人そろうと始まり、手は本人だけ。終局の精算は預かり金から。超えた負けは払える分だけで、勝った人は割合で減る', async () => {
    const ps = [await newPlayer('ま'), await newPlayer('み'), await newPlayer('む'), await newPlayer('め')];
    const m = await market(ps[0]!);
    for (const [i, p] of ps.slice(1).entries()) expect((await callJson(`/api/v1/market/join`, { token: p.token, body: { code: m.code, companyName: `${i + 2}号店` } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    const money = async () => {
      const out: number[] = [];
      await runInDurableObject(mstub, (x: MarketRoom) => {
        const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
        for (const p of ps) out.push(playerCompany(mm, p.playerId)!.state.money);
      });
      return out;
    };
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      for (const p of ps) playerCompany(mm, p.playerId)!.state.money = 1_000_000;
    });
    const ws: UgClient[] = [];
    const ids: string[] = [];
    for (const p of ps) {
      const e = await enter(p, m.marketId);
      const w = await UgClient.open(m.marketId, e.body.token);
      w.send({ t: 'hello', v: UG_PROTOCOL });
      ids.push((await w.next('welcome')).you);
      ws.push(w);
    }
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    const def = UG_MAP.tables.find((t) => t.id === 'mj1')!;
    await runInDurableObject(ug, (x: unknown) => {
      const r = x as { members: Map<string, { x: number; z: number }> };
      for (const id of ids) {
        const me = r.members.get(id)!;
        me.x = def.pos.x;
        me.z = def.pos.z + 1.5;
      }
    });
    // 座る → 立つ（対局の前）: 預かり金が戻る
    ws[0]!.send({ t: 'table', rid: 'a1', table: 'mj1', op: { k: 'sit' } });
    const s1 = await ws[0]!.next('res', (x) => x.rid === 'a1');
    expect(s1.ok, JSON.stringify(s1)).toBe(true);
    expect(s1.money).toBe(1_000_000 - MJ.deposit);
    ws[0]!.send({ t: 'table', rid: 'a2', table: 'mj1', op: { k: 'leave' } });
    expect((await ws[0]!.next('res', (x) => x.rid === 'a2')).ok).toBe(true);
    for (let i = 0; i < 50 && (await money())[0] !== 1_000_000; i++) await sleep(100);
    expect((await money())[0]).toBe(1_000_000);
    // 4人座ると始まる
    for (const [i, w] of ws.entries()) {
      w.send({ t: 'table', rid: `s${i}`, table: 'mj1', op: { k: 'sit' } });
      const r = await w.next('res', (x) => x.rid === `s${i}`);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    const started = (await ws[1]!.next('table', (x) => x.view.id === 'mj1' && x.view.phase === 'turn', 8000)).view as MjView;
    expect(started.myHand!.length).toBeGreaterThanOrEqual(13);
    expect(started.seats.every((s) => s!.hand === null)).toBe(true);
    // 親が 1 枚切る（操作はサーバーで確かめる。持っていない牌は切れない）
    const dealer = started.seats[started.dealer]!.pid;
    const wd = ws[ids.indexOf(dealer)]!;
    // 親が 2 人目（started を受けた端末）なら、その様子が親の番の様子
    const dv = ids.indexOf(dealer) === 1 ? started : ((await wd.next('table', (x) => x.view.id === 'mj1' && x.view.phase === 'turn' && (x.view as MjView).drawn !== null, 8000)).view as MjView);
    const notMine = [...Array(136).keys()].find((k) => !dv.myHand!.includes(k) && k !== dv.drawn)!;
    wd.send({ t: 'table', rid: 'd0', table: 'mj1', op: { k: 'mj', action: { k: 'discard', tile: notMine } } });
    expect((await wd.next('res', (x) => x.rid === 'd0')).ok).toBe(false);
    wd.send({ t: 'table', rid: 'd1', table: 'mj1', op: { k: 'mj', action: { k: 'discard', tile: dv.drawn } } });
    const d1 = await wd.next('res', (x) => x.rid === 'd1');
    expect(d1.ok, JSON.stringify(d1)).toBe(true);
    // 終局にする: 1位 120,000点・2位 30,000点・3位 10,000点・4位 −60,000点（4位の負け ¥110,000 は預かり金を超える。会社には ¥4,000 しかない）
    const order = [ids[0]!, ids[1]!, ids[2]!, ids[3]!];
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      playerCompany(mm, ps[3]!.playerId)!.state.money = 4_000;
    });
    await runInDurableObject(ug, (x: unknown) => {
      const c = (x as { casino: { recs: Map<string, { t: MjTable }> } }).casino;
      const t = c.recs.get('mj1')!.t;
      const pts = [120_000, 30_000, 10_000, -60_000];
      for (const s of t.seats) s!.points = pts[order.indexOf(s!.pid)]!;
      t.riichiSticks = 0;
      t.phase = 'result';
      t.nextHand = null;
      t.deadline = 0;
    });
    const ended = (await ws[0]!.next('table', (x) => x.view.id === 'mj1' && x.view.phase === 'waiting' && (x.view as MjView).log.some((l) => l.startsWith('精算')), 8000)).view as MjView;
    expect(ended.final!.map((f) => f.yen)).toEqual([130_000, 10_000, -30_000, -110_000]);
    expect(ended.seats.every((s) => s === null)).toBe(true);
    // 集まったのは 30,000 + 104,000 = 134,000。勝ちの 140,000 に足りないので割合で（端数はトップ）
    expect(await money()).toEqual([1_000_000 + 124_429, 1_000_000 + 9_571, 1_000_000 - 30_000, 0]);
    expect(ended.log.join('\n')).toContain('減額');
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

  it('高級カジノの高額テーブル（統合カジノ G4）: BJ は ¥100,000 から。スロットは 1 コイン ¥10,000 で買い・精算し、JP は地下 2 階だけの基金（初期 ¥1億）から円で知らせ、地上では「特別な台」', async () => {
    const a = await newPlayer('高額');
    const b = await newPlayer('見物');
    const m = await market(a);
    expect((await callJson(`/api/v1/market/join`, { token: b.token, body: { code: m.code, companyName: '見る店' } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    const money = async (p: TestPlayer) => {
      let v = 0;
      await runInDurableObject(mstub, (x: MarketRoom) => {
        v = playerCompany((x as unknown as { market: Parameters<typeof playerCompany>[0] }).market, p.playerId)!.state.money;
      });
      return v;
    };
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      playerCompany(mm, a.playerId)!.state.money = 1_000_000_000;
    });
    const ea = await enter(a, m.marketId);
    const wa = await UgClient.open(m.marketId, ea.body.token);
    wa.send({ t: 'hello', v: UG_PROTOCOL });
    const me = (await wa.next('welcome')).you;
    const eb = await enter(b, m.marketId);
    const wb = await UgClient.open(m.marketId, eb.body.token);
    wb.send({ t: 'hello', v: UG_PROTOCOL });
    await wb.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    const place = async (id: string) =>
      runInDurableObject(ug, (x: unknown) => {
        const def = UG_MAP.tables.find((t) => t.id === id)!;
        const mm = (x as { members: Map<string, { x: number; z: number }> }).members.get(me)!;
        mm.x = def.seats[0]!.x;
        mm.z = def.seats[0]!.z;
      });
    let rid = 0;
    const op = async (table: string, o: Record<string, unknown>) => {
      const id = `g${++rid}`;
      wa.send({ t: 'table', rid: id, table, op: o });
      return wa.next('res', (x) => x.rid === id);
    };
    // BJ ¥100,000〜: それより少ない賭けは断る
    await place('gbj1');
    expect((await op('gbj1', { k: 'sit' })).ok).toBe(true);
    expect((await op('gbj1', { k: 'bet', amount: 50_000 })).ok).toBe(false);
    expect((await op('gbj1', { k: 'leave' })).ok).toBe(true);
    // スロット GRAND STANDARD: BET 10 枚 × 10 回分 = 100 枚 = ¥1,000,000 から、¥10,000 単位
    await place('gsl1');
    expect((await op('gsl1', { k: 'sit', amount: 500_000 })).ok).toBe(false);
    const odd = await op('gsl1', { k: 'sit', amount: 1_005_000 });
    expect(odd.ok).toBe(false);
    expect(odd.reason).toContain('¥10,000 単位');
    const before = await money(a);
    const sit = await op('gsl1', { k: 'sit', amount: 2_000_000 });
    expect(sit.ok, JSON.stringify(sit)).toBe(true);
    expect(sit.money).toBe(before - 2_000_000);
    const seen = await wa.next('table', (x) => x.view.id === 'gsl1' && (x.view as SlotView).seat?.pid === me);
    const v0 = seen.view as SlotView;
    expect(v0.coin).toBe(10_000);
    expect(v0.seat!.credits).toBe(200);
    expect(v0.jp.yen).toBe(100_000_000);
    // JP: 地下 2 階の基金だけを小さくして当てる（地下 1 階の基金は動かない）
    let b1Pool = 0;
    await runInDurableObject(ug, (x: unknown) => {
      b1Pool = (x as { casino: { jp: { poolYen: number } } }).casino.jp.poolYen;
    });
    let jpWon = false;
    // 1 ゲーム 10% で当たる。コイン 200 枚（20 ゲーム分）では外れ続けることがある（約 7%）ので、足りなくなったら足して回し続ける
    for (let g = 0; g < 90 && !jpWon; g++) {
      await sleep(340);
      await runInDurableObject(ug, (x: unknown) => {
        const c = (x as { casino: { recs: Map<string, { t: SlotMachine }>; jp2: { poolYen: number } } }).casino;
        const t = c.recs.get('gsl1')!.t;
        t.lastLever = 0;
        if (t.seat && t.seat.credits < 20) t.seat.credits += 100;
        c.jp2.poolYen = 9_000;
      });
      await op('gsl1', { k: 'slot', action: { k: 'spin' } });
      for (const reel of [0, 1, 2]) await op('gsl1', { k: 'slot', action: { k: 'stop', reel, press: 3 } });
      if (wb.queue.some((x) => x.t === 'jackpot')) jpWon = true;
    }
    expect(jpWon).toBe(true);
    const jpMsg = await wb.next('jackpot');
    expect(jpMsg.machine).toBe('gsl1');
    expect(jpMsg.yen).toBe(jpMsg.coins * 10_000);
    await runInDurableObject(ug, (x: unknown) => {
      const c = (x as { casino: { jp: { poolYen: number; wins: number }; jp2: { poolYen: number; wins: number } } }).casino;
      expect(c.jp.poolYen).toBe(b1Pool);
      expect(c.jp.wins).toBe(0);
      expect(c.jp2.wins).toBe(1);
      // 当たったあとは初期基金（1 万コイン = ¥1億）に戻る
      expect(c.jp2.poolYen).toBeGreaterThanOrEqual(100_000_000);
      expect(c.jp2.poolYen).toBeLessThan(100_010_000);
    });
    // 地上の市場の画面: 地下 2 階の台はぼかす（階つき）
    for (let i = 0; i < 50; i++) {
      let news: { k?: string; lv?: number; yen: number }[] = [];
      await runInDurableObject(mstub, (x: MarketRoom) => {
        const mm = (x as unknown as { market: Parameters<typeof marketView>[0] }).market;
        news = marketView(mm, a.playerId, Date.now()).ugJackpots ?? [];
      });
      if (news.length > 0) {
        expect(news[news.length - 1]).toMatchObject({ k: 'jp', lv: 2, yen: jpMsg.yen });
        break;
      }
      if (i === 49) throw new Error('地上の市場に JP の知らせがない');
      await sleep(50);
    }
    // 立つ: 残りのコインを 1 枚 ¥10,000 で円に戻す
    let credits = 0;
    await runInDurableObject(ug, (x: unknown) => {
      credits = (x as { casino: { recs: Map<string, { t: SlotMachine }> } }).casino.recs.get('gsl1')!.t.seat!.credits;
    });
    const mid = await money(a);
    expect((await op('gsl1', { k: 'leave' })).ok).toBe(true);
    for (let i = 0; i < 50 && (await money(a)) !== mid + credits * 10_000; i++) await sleep(50);
    expect(await money(a)).toBe(mid + credits * 10_000);
    // 保存: 地下 2 階の基金も残る
    await runInDurableObject(ug, async (x: unknown) => {
      const saved = await (x as { ctx: { storage: DurableObjectStorage } }).ctx.storage.get<{ jp2?: { wins: number } }>('casino');
      expect(saved?.jp2?.wins).toBe(1);
    });
    wa.ws.close();
    wb.ws.close();
  });

  it('スロット: 座るときにコインを買い、回して止め、立つと残りを円に戻す。ゲームごとに市場は呼ばず保存も少ない。JP は全員と地上に知らせ、切れて 5 分で精算', async () => {
    const a = await newPlayer('スロ');
    const b = await newPlayer('ット');
    const m = await market(a);
    expect((await callJson(`/api/v1/market/join`, { token: b.token, body: { code: m.code, companyName: '見る店' } })).status).toBe(200);
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(m.marketId));
    const money = async (p: TestPlayer) => {
      let v = 0;
      await runInDurableObject(mstub, (x: MarketRoom) => {
        v = playerCompany((x as unknown as { market: Parameters<typeof playerCompany>[0] }).market, p.playerId)!.state.money;
      });
      return v;
    };
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      playerCompany(mm, a.playerId)!.state.money = 1_000_000;
    });
    const ea = await enter(a, m.marketId);
    const wa = await UgClient.open(m.marketId, ea.body.token);
    wa.send({ t: 'hello', v: UG_PROTOCOL });
    const me = (await wa.next('welcome')).you;
    const eb = await enter(b, m.marketId);
    const wb = await UgClient.open(m.marketId, eb.body.token);
    wb.send({ t: 'hello', v: UG_PROTOCOL });
    await wb.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    const def = UG_MAP.tables.find((t) => t.id === 'sl1')!;
    await runInDurableObject(ug, (x: unknown) => {
      const r = x as { members: Map<string, { x: number; z: number }> };
      const mm = r.members.get(me)!;
      mm.x = def.seats[0]!.x;
      mm.z = def.seats[0]!.z;
    });
    let rid = 0;
    const op = async (o: Record<string, unknown>) => {
      const id = `s${++rid}`;
      wa.send({ t: 'table', rid: id, table: 'sl1', op: o });
      return wa.next('res', (x) => x.rid === id);
    };
    // BET の 10 回分（STANDARD 100 枚 = ¥10,000）より少ないと買えない
    expect((await op({ k: 'sit', amount: 5_000 })).ok).toBe(false);
    const sit = await op({ k: 'sit', amount: 30_000 });
    expect(sit.ok, JSON.stringify(sit)).toBe(true);
    expect(sit.money).toBe(970_000);
    // 見ている人には台の中のコインは見えない
    const seen = await wb.next('table', (x) => x.view.id === 'sl1' && (x.view as SlotView).seat !== null);
    expect((seen.view as SlotView).seat!.credits).toBeNull();
    // 14 ゲーム回す（ウェイトは 4.1 秒。テストでは前のレバーの時刻を戻す）。保存の回数を数える
    let puts = 0;
    await runInDurableObject(ug, (x: unknown) => {
      const c = (x as { casino: { storage: { put: (...a: unknown[]) => Promise<void> } } }).casino;
      const orig = c.storage.put.bind(c.storage);
      c.storage.put = (...args: unknown[]) => {
        puts++;
        return orig(...args);
      };
    });
    const marketCalls = await money(a);
    for (let g = 0; g < 14; g++) {
      // 1 秒に 12 通までの決まりがあるので、ゲームの間を少し空ける（実際は 1 ゲーム 4.1 秒に 4 通）
      await sleep(340);
      await runInDurableObject(ug, (x: unknown) => {
        ((x as { casino: { recs: Map<string, { t: SlotMachine }> } }).casino.recs.get('sl1')!.t).lastLever = 0;
      });
      const sp = await op({ k: 'slot', action: { k: 'spin' } });
      expect(sp.ok, JSON.stringify(sp)).toBe(true);
      for (const reel of [0, 1, 2]) expect((await op({ k: 'slot', action: { k: 'stop', reel, press: (g * 3 + reel) % 21 } })).ok).toBe(true);
    }
    // 1 ゲームごとに市場の会社のお金は動かない。保存は大事なとき・10 ゲームごとだけ
    expect(await money(a)).toBe(marketCalls);
    expect(puts).toBeLessThanOrEqual(5);
    // 本人に届いた最新の台の様子: 台の中のコインが見え、データカウンターが進んでいる
    const views = wa.queue.filter((x): x is Extract<UgServerMsg, { t: 'table' }> => x.t === 'table' && x.view.id === 'sl1');
    const mine = views[views.length - 1]!.view as SlotView;
    expect(mine.seat!.credits).not.toBeNull();
    expect(mine.cur.games).toBeGreaterThan(0);
    // 3BET（統合修正 v2.0 SLOT-003）: 3 倍の BET を払う。倍率は 1〜3 の整数だけ（ほかは操作として読まない）
    expect(parseTableOp({ k: 'slot', action: { k: 'spin', mult: 3 } })).toEqual({ k: 'slot', action: { k: 'spin', mult: 3 } });
    expect(parseTableOp({ k: 'slot', action: { k: 'spin' } })).toEqual({ k: 'slot', action: { k: 'spin' } });
    for (const bad of [0, 4, 1.5, '2', -1]) expect(parseTableOp({ k: 'slot', action: { k: 'spin', mult: bad } })).toBeNull();
    await sleep(340);
    const c3 = await runInDurableObject(ug, (x: unknown) => {
      const t = (x as { casino: { recs: Map<string, { t: SlotMachine }> } }).casino.recs.get('sl1')!.t;
      t.lastLever = 0;
      // リプレイ・ボーナス中は倍率が決まっているので、ふつうのゲームから
      t.replay = false;
      t.bonus = null;
      return t.seat!.credits;
    });
    expect((await op({ k: 'slot', action: { k: 'spin', mult: 3 } })).ok).toBe(true);
    const after3 = await runInDurableObject(ug, (x: unknown) => {
      const t = (x as { casino: { recs: Map<string, { t: SlotMachine }> } }).casino.recs.get('sl1')!.t;
      return { credits: t.seat!.credits, mult: t.spin?.mult };
    });
    expect(after3).toEqual({ credits: c3 - 30, mult: 3 });
    for (const reel of [0, 1, 2]) expect((await op({ k: 'slot', action: { k: 'stop', reel, press: reel * 5 } })).ok).toBe(true);
    // ジャックポット: 基金を小さくして当てる（確率 = 積み立て ÷ 基金 = 10 ÷ 100）。地下の全員と地上の市場の画面に知らせる
    let jpWon = false;
    for (let g = 0; g < 80 && !jpWon; g++) {
      await sleep(340);
      await runInDurableObject(ug, (x: unknown) => {
        const c = (x as { casino: { recs: Map<string, { t: SlotMachine }>; jp: { poolYen: number } } }).casino;
        const t = c.recs.get('sl1')!.t;
        t.lastLever = 0;
        c.jp.poolYen = 90;
        // 抽選があるのは BET を払うゲームだけ: 当たる前にコインがなくなったり、ボーナスが続いたりしないようにする（80 回とも外れるのは 0.02%）
        t.replay = false;
        t.bonus = null;
        t.seat!.credits = Math.max(t.seat!.credits, 100);
      });
      await op({ k: 'slot', action: { k: 'spin' } });
      for (const reel of [0, 1, 2]) await op({ k: 'slot', action: { k: 'stop', reel, press: 3 } });
      const jp = wb.queue.find((x) => x.t === 'jackpot');
      if (jp) jpWon = true;
    }
    expect(jpWon).toBe(true);
    const jpMsg = await wb.next('jackpot');
    expect(jpMsg.name).toBe('一号店');
    expect(jpMsg.coins).toBeGreaterThan(0);
    for (let i = 0; i < 50; i++) {
      let news = 0;
      await runInDurableObject(mstub, (x: MarketRoom) => {
        const mm = (x as unknown as { market: Parameters<typeof marketView>[0] }).market;
        news = marketView(mm, a.playerId, Date.now()).ugJackpots?.length ?? 0;
      });
      if (news > 0) break;
      if (i === 49) throw new Error('地上の市場に JP の知らせがない');
      await sleep(50);
    }
    // 立つ: 残りのコインを円に戻す
    let credits = 0;
    await runInDurableObject(ug, (x: unknown) => {
      credits = (x as { casino: { recs: Map<string, { t: SlotMachine }> } }).casino.recs.get('sl1')!.t.seat!.credits;
    });
    expect((await op({ k: 'leave' })).ok).toBe(true);
    for (let i = 0; i < 50 && (await money(a)) !== 970_000 + credits * SLOT.coinYen; i++) await sleep(50);
    expect(await money(a)).toBe(970_000 + credits * SLOT.coinYen);
    // もう一度座って切れる → 5 分たった扱いで精算（そろっていない当たりは台に残る）
    expect((await op({ k: 'sit', amount: 10_000 })).ok).toBe(true);
    await runInDurableObject(ug, (x: unknown) => {
      const t = (x as { casino: { recs: Map<string, { t: SlotMachine }> } }).casino.recs.get('sl1')!.t;
      t.flag = 'big';
      t.lamp = true;
    });
    const after = await money(a);
    wa.ws.close();
    for (let i = 0; i < 40; i++) {
      let away = false;
      await runInDurableObject(ug, (x: unknown) => {
        away = ((x as { casino: { recs: Map<string, { t: SlotMachine }> } }).casino.recs.get('sl1')!.t.seat?.awaySince ?? null) !== null;
      });
      if (away) break;
      await sleep(50);
    }
    await runInDurableObject(ug, (x: unknown) => {
      const t = (x as { casino: { recs: Map<string, { t: SlotMachine }> } }).casino.recs.get('sl1')!.t;
      t.seat!.awaySince = Date.now() - SLOT.awayMs - 1000;
    });
    for (let i = 0; i < 60 && (await money(a)) !== after + 10_000; i++) await sleep(100);
    expect(await money(a)).toBe(after + 10_000);
    await runInDurableObject(ug, (x: unknown) => {
      const t = (x as { casino: { recs: Map<string, { t: SlotMachine }> } }).casino.recs.get('sl1')!.t;
      expect(t.seat).toBeNull();
      expect(t.flag).toBe('big');
      expect(t.lamp).toBe(true);
    });
  }, 120_000);

  it('全国のカジノ収支ランキング（統合カジノ G10）: 0 時すぎのアラームで D1 に書き、☰ メニューの全国で同じ種類の市場の順位を返す。人がいなくなっても書く時刻のアラームは残る', async () => {
    const a = await newPlayer('ぜ');
    const m = await market(a);
    const ea = await enter(a, m.marketId);
    const w = await UgClient.open(m.marketId, ea.body.token);
    w.send({ t: 'hello', v: UG_PROTOCOL });
    await w.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(m.marketId));
    type Cas = { loadStats(): Promise<Map<string, unknown>>; loadNat(now: number): Promise<{ last: number; due: number | null }>; statQueue: unknown[]; flushStats(now: number, force?: boolean): Promise<void> };
    // 勝負が確定した（記録に入る）→ 次の 0 時すぎの時刻が決まる
    const due = await runInDurableObject(ug, async (x: unknown) => {
      const c = (x as { casino: Cas }).casino;
      c.statQueue.push({ pid: a.playerId, name: ea.body.companyName, game: 'bj', table: 'bj1', net: 4321, n: 1, at: Date.now() });
      await c.flushStats(Date.now(), true);
      return (await c.loadNat(Date.now())).due;
    });
    expect(due).toBeGreaterThan(Date.now());
    // 全国はまだ空（書くのは 0 時すぎ）
    w.send({ t: 'menu', q: 'nrank', period: 'life' });
    const before = await w.next('menu', (x) => x.q === 'nrank');
    expect(before.q === 'nrank' && [before.rank.board, before.rank.scope, before.rank.rows.some((r) => r.me), before.rank.mine, before.rank.error]).toEqual(['grown', 'T', false, null, undefined]);
    // 時刻が来た（時刻を前に倒してアラームを回す）→ D1 に書く
    await runInDurableObject(ug, async (x: unknown) => {
      const r = x as { casino: Cas; ctx: DurableObjectState; natCache: Map<string, unknown> };
      (await r.casino.loadNat(Date.now())).due = Date.now() - 1;
      r.natCache.clear();
      await r.ctx.storage.setAlarm(Date.now() + 60_000);
    });
    expect(await runDurableObjectAlarm(ug)).toBe(true);
    const rows = await env.DB.prepare('SELECT scope_key, entry, name, net, games FROM casino_agg WHERE market_id = ? ORDER BY scope_key').bind(m.marketId).all();
    expect(rows.results.map((r) => [r.scope_key, r.entry, r.name, r.net, r.games])).toEqual([
      ['T', 'grown', ea.body.companyName, 4321, 1],
      [expect.stringMatching(/^W\d{4}-\d{2}-\d{2}$/), 'grown', ea.body.companyName, 4321, 1],
    ]);
    // ☰ メニューの全国: 本人の行に印。今週も同じ
    for (const period of ['life', 'week'] as const) {
      w.send({ t: 'menu', q: 'nrank', period });
      const n = await w.next('menu', (x) => x.q === 'nrank' && x.rank.period === period);
      if (n.q !== 'nrank') throw new Error('nrank');
      const me = n.rank.rows.find((r) => r.me);
      expect([me?.name, me?.net, me?.games, n.rank.board, n.rank.error]).toEqual([ea.body.companyName, 4321, 1, 'grown', undefined]);
      expect(n.rank.total).toBeGreaterThanOrEqual(1);
      expect(n.rank.rows.length).toBeLessThanOrEqual(100);
    }
    // 先週は載っていない
    w.send({ t: 'menu', q: 'nrank', period: 'last' });
    const last = await w.next('menu', (x) => x.q === 'nrank' && x.rank.period === 'last');
    expect(last.q === 'nrank' && [last.rank.rows.some((r) => r.me), last.rank.mine]).toEqual([false, null]);
    // 形の不正な問い合わせは無視する
    w.send({ t: 'menu', q: 'nrank', period: 'month' });
    w.send({ t: 'menu', q: 'nrank' });
    // また遊んで、地上へ戻る（地下に誰もいない）→ 次の 0 時すぎに起きるアラームだけが残る
    const due2 = await runInDurableObject(ug, async (x: unknown) => {
      const c = (x as { casino: Cas }).casino;
      c.statQueue.push({ pid: a.playerId, name: ea.body.companyName, game: 'bj', table: 'bj1', net: -321, n: 1, at: Date.now() });
      await c.flushStats(Date.now(), true);
      return (await c.loadNat(Date.now())).due;
    });
    expect(due2).toBeGreaterThan(Date.now());
    w.send({ t: 'leave' });
    await w.next('bye');
    let alarm: number | null = null;
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      const left = await runInDurableObject(ug, (x: unknown) => (x as { members: Map<string, unknown> }).members.size);
      if (left > 0) continue;
      // 見回りのアラームが残っていれば回す（人がいなければ、書く時刻にかけ直す）
      alarm = await runInDurableObject(ug, (x: unknown) => (x as { ctx: DurableObjectState }).ctx.storage.getAlarm());
      if (alarm === due2) break;
      if (alarm !== null && alarm < due2!) await runDurableObjectAlarm(ug);
    }
    expect(alarm).toBe(due2);
    expect(w.queue.filter((x) => x.t === 'menu')).toHaveLength(0);
  }, 60_000);
});
