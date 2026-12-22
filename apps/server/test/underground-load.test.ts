// 統合カジノ G10（2026-12-15）: 地下の 16 人の負荷と、不正な送信。
// - 16 人が同時に動いても、位置はまとめて 1 秒に 4 回ずつ配る（人数ぶん増えない）。正しく歩く人は戻されない。17 人目は満員で入れない
// - 大きすぎる・形のおかしい・多すぎる送信、座っていない台・遠い台・VIP の台への操作、おかしな額、同時の二重の賭け、番でない人の操作は通らない。
//   お金は一度だけ動く
import { BALANCE, UG_CLOSE, UG_MAP, UG_PROTOCOL, playerCompany, ugWalkable, type BjView, type UgServerMsg } from '@jiro/core';
import { runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { MarketRoom } from '../src/market';
import { BASE, callJson, freshIp, newPlayer, sleep, type TestPlayer } from './helpers';

type Msg = UgServerMsg;

class UgClient {
  queue: Msg[] = [];
  all: { t: string; at: number }[] = [];
  closed: { code: number } | null = null;
  private constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data)) as Msg;
      this.queue.push(m);
      this.all.push({ t: m.t, at: Date.now() });
    });
    ws.addEventListener('close', (ev) => {
      this.closed = { code: ev.code };
    });
  }
  static async open(marketId: string, token: string): Promise<UgClient> {
    const res = await SELF.fetch(`${BASE}/api/v1/market/${marketId}/underground/ws?token=${encodeURIComponent(token)}`, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': freshIp() } });
    const ws = res.webSocket;
    if (res.status !== 101 || !ws) throw new Error(`ws upgrade failed: ${res.status} ${await res.text()}`);
    ws.accept();
    return new UgClient(ws);
  }
  send(m: Record<string, unknown> | string): void {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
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
  async closedWith(timeout = 3000): Promise<number> {
    const end = Date.now() + timeout;
    while (!this.closed && Date.now() < end) await sleep(20);
    if (!this.closed) throw new Error('not closed');
    return this.closed.code;
  }
}

const enter = (p: TestPlayer, id: string) => callJson<{ ok: boolean; token: string; companyName: string }>(`/api/v1/market/${id}/underground/enter`, { token: p.token, body: {} });

async function marketWith(n: number, max = n) {
  const owner = await newPlayer('負荷0');
  const r = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: owner.token, body: { name: '負荷の市場', companyName: '負荷0号店', settings: { maxCompanies: max } } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const players = [owner];
  for (let i = 1; i < n; i++) {
    const p = await newPlayer(`負荷${i}`);
    const j = await callJson('/api/v1/market/join', { token: p.token, body: { code: r.body.code, companyName: `負荷${i}号店` } });
    expect(j.status, JSON.stringify(j.body)).toBe(200);
    players.push(p);
  }
  return { marketId: r.body.marketId, players };
}

async function join(marketId: string, p: TestPlayer) {
  const e = await enter(p, marketId);
  expect(e.status, JSON.stringify(e.body)).toBe(200);
  const w = await UgClient.open(marketId, e.body.token);
  w.send({ t: 'hello', v: UG_PROTOCOL });
  return { w, name: e.body.companyName };
}

describe('地下の 16 人と不正（統合カジノ G10）', () => {
  it('16 人が同時に歩いても、位置はまとめて 1 秒に 4 回まで配る。正しく歩けば戻されず、全員に全員の最後の位置が届く。17 人目は満員', async () => {
    const { marketId, players } = await marketWith(17);
    const cs: { w: UgClient; you: string; x: number; z: number }[] = [];
    for (const p of players.slice(0, 16)) {
      const { w } = await join(marketId, p);
      const wel = await w.next('welcome');
      cs.push({ w, you: wel.you, x: wel.spawn.x, z: wel.spawn.z });
    }
    expect(new Set(cs.map((c) => c.you)).size).toBe(16);
    // 17 人目は入れない
    const { w: w17 } = await join(marketId, players[16]!);
    const bye = await w17.next('bye');
    expect(bye.code).toBe('full');
    expect(await w17.closedWith()).toBe(UG_CLOSE.full);
    // 全員の数（最後に入った人の welcome は 16 人）
    await sleep(600);
    for (const c of cs) c.w.queue.length = 0;
    const t0 = Date.now();
    for (const c of cs) c.w.all = [];
    // 2 秒、16 人が 1 秒に 4 回ずつ位置を送る（その場で左右に 0.15m。壁にかからない向きで）
    const dir = cs.map((c) => (ugWalkable({ x: c.x + 0.15, z: c.z }, BALANCE.player.radius) ? 1 : -1));
    for (let step = 1; step <= 8; step++) {
      cs.forEach((c, i) => {
        const x = c.x + (step % 2) * 0.15 * dir[i]!;
        c.w.send({ t: 'pos', x, z: c.z, yaw: 0, mv: step < 8 });
      });
      await sleep(250);
    }
    // 最後の位置（step 8 は偶数 = もとの位置。止まった）
    await sleep(1200);
    const secs = (Date.now() - t0) / 1000;
    for (const [i, c] of cs.entries()) {
      // 正しく歩いた人は戻されない
      expect(c.w.queue.filter((m) => m.t === 'correct'), `client ${i}`).toHaveLength(0);
      // 位置の知らせは 1 秒に 4 回まで（16 人分をまとめて送る）
      const members = c.w.all.filter((m) => m.t === 'members').length;
      expect(members, `client ${i}`).toBeLessThanOrEqual(Math.ceil(secs * 4) + 2);
      expect(members, `client ${i}`).toBeGreaterThan(4);
      // 全員の最後の位置（止まっている）が届いている
      const last = new Map<string, { x: number; mv: boolean }>();
      for (const m of c.w.queue) if (m.t === 'members') for (const v of m.m) last.set(v.pid, { x: v.x, mv: v.mv });
      for (const o of cs) {
        if (o === c) continue;
        const v = last.get(o.you);
        expect(v, `${i} → ${o.you}`).toBeTruthy();
        expect(Math.abs(v!.x - o.x)).toBeLessThan(0.01);
        expect(v!.mv).toBe(false);
      }
    }
    // ジェスチャーは 1 秒以内に全員へ
    const g0 = Date.now();
    cs[0]!.w.send({ t: 'gesture', g: 'wave' });
    await Promise.all(cs.slice(1).map((c) => c.w.next('members', (m) => m.m.some((v) => v.pid === cs[0]!.you && v.g === 'wave'), 2000)));
    expect(Date.now() - g0).toBeLessThan(1000);
    // サーバーの人数
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(marketId));
    expect(await runInDurableObject(ug, (x: unknown) => (x as { members: Map<string, unknown> }).members.size)).toBe(16);
    for (const c of cs) c.w.send({ t: 'leave' });
    await Promise.all(cs.map((c) => c.w.closedWith()));
  }, 120_000);

  it('不正な送信: 大きすぎる・形のおかしい・多すぎる送信。座っていない・遠い・VIP の台、おかしな額、同時の二重の賭け、番でない人の操作は通らず、お金は一度だけ動く', async () => {
    const { marketId, players } = await marketWith(3);
    const [a, b, c] = players as [TestPlayer, TestPlayer, TestPlayer];
    const mstub = env.MARKETS.get(env.MARKETS.idFromName(marketId));
    await runInDurableObject(mstub, (x: MarketRoom) => {
      const mm = (x as unknown as { market: Parameters<typeof playerCompany>[0] }).market;
      for (const p of [a, b]) playerCompany(mm, p.playerId)!.state.money = 1_000_000;
    });
    const money = (p: TestPlayer) =>
      runInDurableObject(mstub, (x: MarketRoom) => playerCompany((x as unknown as { market: Parameters<typeof playerCompany>[0] }).market, p.playerId)!.state.money);
    const A = await join(marketId, a);
    const welA = await A.w.next('welcome');
    const B = await join(marketId, b);
    const welB = await B.w.next('welcome');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(marketId));

    // 形のおかしい送信・知らない種類は無視する（つながったまま）
    A.w.send('{not json');
    A.w.send({ t: 'hack', give: 1e12 });
    A.w.send({ t: 'pos', x: 'a', z: 0 });
    A.w.send({ t: 'menu', q: 'me' });
    await A.w.next('menu', (m) => m.q === 'me');
    expect(A.w.closed).toBeNull();

    // 座っていない台への賭け・遠い台・VIP の台（地下 1 階から）
    A.w.send({ t: 'table', rid: 'n1', table: 'bj1', op: { k: 'bet', amount: 1000 } });
    expect((await A.w.next('res', (m) => m.rid === 'n1')).reason).toContain('席に座っていません');
    A.w.send({ t: 'table', rid: 'n2', table: 'bj1', op: { k: 'sit' } });
    expect((await A.w.next('res', (m) => m.rid === 'n2')).reason).toContain('台に近づいて');
    A.w.send({ t: 'table', rid: 'n3', table: 'vbj1', op: { k: 'sit' } });
    expect((await A.w.next('res', (m) => m.rid === 'n3')).ok).toBe(false);
    // VIP の部屋へ飛ぶ → 戻される
    const vip = UG_MAP.tables.find((t) => t.id === 'vbj1')!;
    await sleep(300);
    A.w.send({ t: 'pos', x: vip.pos.x, z: vip.pos.z - 1.5, yaw: 0, mv: true });
    const back = await A.w.next('correct');
    expect(Math.hypot(back.x - vip.pos.x, back.z - vip.pos.z)).toBeGreaterThan(10);
    // 知らない台
    A.w.send({ t: 'table', rid: 'n4', table: 'zz9', op: { k: 'sit' } });
    expect((await A.w.next('res', (m) => m.rid === 'n4')).ok).toBe(false);

    // 2 人を bj1 の前へ（歩く代わりに位置を置く）。山は 6 ばかり（ナチュラルもディーラーの BJ もない）
    await runInDurableObject(ug, (x: unknown) => {
      const r = x as { members: Map<string, { x: number; z: number }>; casino: { recs: Map<string, { t: { shoe: number[]; shoeSize: number } }> } };
      for (const pid of [welA.you, welB.you]) {
        const m = r.members.get(pid)!;
        m.x = 20.2;
        m.z = 5.2;
      }
      const t = r.casino.recs.get('bj1')!.t;
      t.shoe = new Array(200).fill(5);
      t.shoeSize = 312;
    });
    A.w.send({ t: 'table', rid: 's1', table: 'bj1', op: { k: 'sit' } });
    expect((await A.w.next('res', (m) => m.rid === 's1')).ok).toBe(true);
    B.w.send({ t: 'table', rid: 's2', table: 'bj1', op: { k: 'sit' } });
    expect((await B.w.next('res', (m) => m.rid === 's2')).ok).toBe(true);
    // ほかの台に座ったまま座れない（席の二重取り。bj2 の前にいても）
    const place = (x: number, z: number) =>
      runInDurableObject(ug, (o: unknown) => {
        const m = (o as { members: Map<string, { x: number; z: number }> }).members.get(welA.you)!;
        m.x = x;
        m.z = z;
      });
    await place(20.2, 14.8);
    A.w.send({ t: 'table', rid: 's3', table: 'bj2', op: { k: 'sit' } });
    expect((await A.w.next('res', (m) => m.rid === 's3')).reason).toContain('ほかの台に座っています');
    await place(20.2, 5.2);

    // おかしな額は形の段階で捨てる（返事もない・お金も動かない）
    for (const amount of [-1000, 1000.5, '1000', 1e20, Number.NaN, null]) A.w.send({ t: 'table', rid: `x${String(amount).replace(/[^0-9a-z]/gi, '')}`, table: 'bj1', op: { k: 'bet', amount } });
    // 同時に 2 回賭ける（別の依頼番号）: 1 回だけ通り、お金は一度だけ動く
    const m0 = await money(a);
    A.w.send({ t: 'table', rid: 'd1', table: 'bj1', op: { k: 'bet', amount: 5000 } });
    A.w.send({ t: 'table', rid: 'd2', table: 'bj1', op: { k: 'bet', amount: 5000 } });
    const d1 = await A.w.next('res', (m) => m.rid === 'd1');
    const d2 = await A.w.next('res', (m) => m.rid === 'd2');
    expect([d1.ok, d2.ok].filter(Boolean)).toHaveLength(1);
    expect(A.w.queue.filter((m) => m.t === 'res')).toHaveLength(0);
    // 二重に引いた分は返している
    await expect.poll(() => money(a), { timeout: 4000 }).toBe(m0 - 5000);
    B.w.send({ t: 'table', rid: 'b1', table: 'bj1', op: { k: 'bet', amount: 3000 } });
    expect((await B.w.next('res', (m) => m.rid === 'b1')).ok).toBe(true);
    // 配られる → 番でない人の操作は断る
    const playing = await A.w.next('table', (m) => m.view.id === 'bj1' && m.view.phase === 'playing', 8000);
    const v = playing.view as BjView;
    const turnPid = v.seats[v.turn!.seat]!.pid;
    const [mine, other] = turnPid === welA.you ? [A, B] : [B, A];
    other.w.send({ t: 'table', rid: 'o1', table: 'bj1', op: { k: 'act', action: 'stand' } });
    expect((await other.w.next('res', (m) => m.rid === 'o1')).reason).toContain('番ではありません');
    // 知らない操作の名前は形の段階で捨てる
    mine.w.send({ t: 'table', rid: 'o2', table: 'bj1', op: { k: 'act', action: 'win' } });
    // 番の人の同時の 2 回のダブル: 1 回だけ（2 回目は「前の操作を処理しています」か「最初の2枚のとき」）
    const turnMoney0 = await money(turnPid === welA.you ? a : b);
    mine.w.send({ t: 'table', rid: 'w1', table: 'bj1', op: { k: 'act', action: 'double' } });
    mine.w.send({ t: 'table', rid: 'w2', table: 'bj1', op: { k: 'act', action: 'double' } });
    const w1 = await mine.w.next('res', (m) => m.rid === 'w1');
    const w2 = await mine.w.next('res', (m) => m.rid === 'w2');
    expect([w1.ok, w2.ok].filter(Boolean)).toHaveLength(1);
    const bet = turnPid === welA.you ? 5000 : 3000;
    await expect.poll(() => money(turnPid === welA.you ? a : b), { timeout: 4000 }).toBe(turnMoney0 - bet);
    expect(mine.w.queue.filter((m) => m.t === 'res' && m.rid === 'o2')).toHaveLength(0);

    // 多すぎる送信は切る（ほかの人はそのまま）
    const C = await join(marketId, c);
    await C.w.next('welcome');
    for (let i = 0; i < 40; i++) C.w.send({ t: 'menu', q: 'me' });
    await C.w.next('bye', (m) => m.code === 'closed');
    expect(await C.w.closedWith()).toBe(UG_CLOSE.rateLimited);
    // 大きすぎる送信は切る
    B.w.send(JSON.stringify({ t: 'menu', q: 'me', pad: 'x'.repeat(9000) }));
    expect(await B.w.closedWith()).toBe(1009);
    expect(A.w.closed).toBeNull();
    A.w.send({ t: 'menu', q: 'me' });
    await A.w.next('menu', (m) => m.q === 'me');
  }, 120_000);
});
