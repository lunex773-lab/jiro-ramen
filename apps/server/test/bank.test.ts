// JIRO BANK（docs/BANK_PLAN.md 7〜9 章・指示書 PART 12）: 市場のサーバーの銀行。口座・預金・引き出し・送金・同じ要求の送り直し・保存・ほかの人の額を見せない・
// 地下にいる間は使えない・営業中の届け物・カジノの決済の受け取り・金利の知らせ（開いている人だけ・変わったときだけ）・開業のときの引き継ぎ・書き込み行数
import { auditBank, playerCompany, type BankView, type CasinoSettle, type MarketState } from '@jiro/core';
import { runInDurableObject, SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { MARKET_IDENTITY, type MarketRoom } from '../src/market';
import type { UndergroundRoom } from '../src/underground';
import { BASE, callJson, freshIp, newPlayer, rid, type TestPlayer } from './helpers';

type Room = {
  rowsWritten: number;
  skewMs: number;
  meta: { bank?: 1 };
  market: MarketState;
  dirtyCompanies: Set<string>;
  load(): void;
  save(): void;
  fetch(req: Request): Promise<Response>;
};
type Answer = { ok: boolean; text?: string; reason?: string; pending?: boolean; view?: BankView; inbox?: { id: string; amount: number }[]; sync?: { version: number; ops?: { bank?: { dep: number; x: number }; money?: number }[] } };

const M = 1_000_000;
const OKU = 100 * M;

async function newMarket(name: string) {
  const a = await newPlayer(name);
  const r = await callJson<{ marketId: string; code: string }>('/api/v1/market/create', { token: a.token, body: { name: `${name}の市場`, companyName: `${name}亭` } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { a, marketId: r.body.marketId, code: r.body.code, stub: env.MARKETS.get(env.MARKETS.idFromName(r.body.marketId)) };
}
type Market = Awaited<ReturnType<typeof newMarket>>;
const inRoom = <T>(k: Market, f: (room: Room) => T | Promise<T>) => runInDurableObject(k.stub, async (x: MarketRoom) => f(x as unknown as Room));
const setMoney = (k: Market, p: TestPlayer, money: number) =>
  inRoom(k, (room) => {
    const c = playerCompany(room.market, p.playerId)!;
    c.state.money = money;
    room.dirtyCompanies.add(c.id);
    room.save();
  });
const view = async (k: Market, p: TestPlayer) => (await callJson<BankView>(`/api/v1/market/${k.marketId}/bank`, { token: p.token })).body;
const act = async (k: Market, p: TestPlayer, op: object, extra: object = {}, id = rid('b')) => (await callJson<Answer>(`/api/v1/market/${k.marketId}/bank`, { token: p.token, body: { rid: id, op, ...extra } })).body;
const money = (k: Market, p: TestPlayer) => inRoom(k, (room) => playerCompany(room.market, p.playerId)!.state.money);

let seq = 0;
const settle = (n: number, net: number, at: number): CasinoSettle => ({ n, id: `t:${++seq}`, g: 'roulette', tb: 'grl1', at, bet: Math.max(net, 0), pay: Math.max(-net, 0), ref: 0, net });
const casino = (k: Market, e: string, ev: CasinoSettle[]) =>
  inRoom(k, async (room) => {
    const res = await room.fetch(new Request('https://market/internal/underground/bank', { method: 'POST', headers: { [MARKET_IDENTITY.playerId]: 'underground' }, body: JSON.stringify({ e, ev }) }));
    return { status: res.status, body: (await res.json()) as { bank?: { e: string; n: number } } };
  });

describe('JIRO BANK: 市場のサーバー', () => {
  it('口座を開いて預け、引き出す。お金の合計は変わらない。同じ要求の送り直しは一度だけ。読み直しても同じ', async () => {
    const k = await newMarket('預金');
    await setMoney(k, k.a, 10 * M);
    const v0 = await view(k, k.a);
    expect(v0.me).toBeNull();
    // カジノの純利益がまだなく準備金が 0 円なら、払える利息がないので年利 0%（表の年利は 0.5%）
    expect([v0.bp, v0.tb, v0.sum, v0.cash]).toEqual([0, 50, 0, 10 * M]);
    expect((await act(k, k.a, { k: 'deposit', amount: M })).reason).toContain('口座がありません');
    const open = await act(k, k.a, { k: 'open' });
    expect(open.ok).toBe(true);
    expect(open.view!.me!.no).toMatch(/^001-\d{7}$/);

    const since = await inRoom(k, (room) => playerCompany(room.market, k.a.playerId)!.progress.stateVersion);
    const id = rid('b');
    const d1 = await act(k, k.a, { k: 'deposit', amount: 4 * M }, { since }, id);
    const d2 = await act(k, k.a, { k: 'deposit', amount: 4 * M }, { since }, id);
    expect([d1.ok, d2.ok, d1.text]).toEqual([true, true, d2.text]);
    expect(d2.view!.me!.bal).toBe(4 * M);
    // 端末は、返事の差分で追いつける（会社のお金と、預金の写し）
    expect(d1.sync!.ops!.some((o) => o.bank?.dep === 4 * M)).toBe(true);
    expect(await money(k, k.a)).toBe(6 * M);

    expect((await act(k, k.a, { k: 'withdraw', amount: 5 * M })).reason).toContain('足りません');
    expect((await act(k, k.a, { k: 'withdraw', amount: M })).view!.me!.bal).toBe(3 * M);
    expect((await act(k, k.a, { k: 'deposit', amount: 99 * M })).ok).toBe(false);
    // 手元のお金（端末で先に使った分）が足りなければ断る
    expect((await act(k, k.a, { k: 'deposit', amount: 2 * M }, { device: M })).reason).toContain('手元のお金');
    expect(await money(k, k.a)).toBe(7 * M);

    await inRoom(k, (room) => {
      room.save();
      const before = JSON.stringify([room.market.bank, room.market.bankLog]);
      room.load();
      expect(JSON.stringify([room.market.bank, room.market.bankLog])).toBe(before);
      expect(auditBank(room.market.bank!)).toEqual([]);
    });
    const v = await view(k, k.a);
    expect(v.me!.tx.map((t) => [t.k, t.amt, t.bal])).toEqual([
      ['withdraw', -M, 3 * M],
      ['deposit', 4 * M, 4 * M],
      ['open', 0, 0],
    ]);
  });

  it('形の不正・参加していない人は断る', async () => {
    const k = await newMarket('不正');
    const b = await newPlayer('よそ者');
    for (const op of [{ k: 'deposit', amount: -5 }, { k: 'deposit', amount: 1.5 }, { k: 'deposit', amount: 1e16 }, { k: 'transfer', amount: 5 }, { k: 'x' }]) {
      expect((await callJson(`/api/v1/market/${k.marketId}/bank`, { token: k.a.token, body: { rid: rid('b'), op } })).status, JSON.stringify(op)).toBe(400);
    }
    expect((await callJson(`/api/v1/market/${k.marketId}/bank`, { token: k.a.token, body: { op: { k: 'open' } } })).status).toBe(400);
    expect((await callJson(`/api/v1/market/${k.marketId}/bank`, { token: b.token })).status).toBe(404);
    expect((await callJson(`/api/v1/market/${k.marketId}/bank`, { token: b.token, body: { rid: rid('b'), op: { k: 'open' } } })).status).toBe(404);
  });

  it('送金: 相手の口座に入り、監査記録に残る。相手の残高は見えない。相手の画面にだけ知らせる。同時に送っても残高より多くは出ない', async () => {
    const k = await newMarket('送金');
    const b = await newPlayer('受取');
    const j = await callJson('/api/v1/market/join', { token: b.token, body: { code: k.code, companyName: '受取屋' } });
    expect(j.status, JSON.stringify(j.body)).toBeLessThan(300);
    await setMoney(k, k.a, 10 * M);
    await act(k, k.a, { k: 'open' });
    await act(k, k.a, { k: 'deposit', amount: 9 * M });
    const v = await view(k, k.a);
    const to = v.to.find((x) => x.name === '受取屋')!.id;

    const wb = await socket(k, b);
    const r = await act(k, k.a, { k: 'transfer', to, amount: 2 * M });
    expect(r.ok, r.reason).toBe(true);
    expect(r).not.toHaveProperty('sent');
    await wait(() => wb.got.some((m) => m.t === 'me'));
    const vb = await view(k, b);
    expect(vb.me).toMatchObject({ bal: 2 * M, auto: true });
    expect(vb.me!.tx[0]).toMatchObject({ k: 'recv', amt: 2 * M, who: '送金亭' });
    // 送った人の画面にも、送られた人の画面にも、相手の残高は入らない（預金の合計だけ）
    expect(JSON.stringify(vb)).not.toContain(String(7 * M));
    const rows = await env.DB.prepare("SELECT detail FROM audit_log WHERE kind = 'bank_transfer' AND player_id = ?").bind(k.a.playerId).all<{ detail: string }>();
    expect(rows.results.map((x) => JSON.parse(x.detail) as object)).toEqual([{ marketId: k.marketId, to, amount: 2 * M }]);

    const many = await Promise.all(Array.from({ length: 10 }, () => act(k, k.a, { k: 'transfer', to, amount: 2 * M })));
    expect(many.filter((x) => x.ok)).toHaveLength(3);
    expect((await view(k, k.a)).me!.bal).toBe(M);
    expect((await view(k, b)).me!.bal).toBe(8 * M);
    await inRoom(k, (room) => expect(auditBank(room.market.bank!)).toEqual([]));
    wb.ws.close();
  });

  it('地下にいる間は使えない。その日の営業中は届け物で動く（返事をするまで残高に足さない）', async () => {
    const k = await newMarket('営業中');
    await setMoney(k, k.a, 10 * M);
    await act(k, k.a, { k: 'open' });
    await act(k, k.a, { k: 'deposit', amount: 5 * M });
    await inRoom(k, (room) => {
      playerCompany(room.market, k.a.playerId)!.underground = { until: Date.now() + 60_000 } as never;
    });
    expect((await act(k, k.a, { k: 'withdraw', amount: M })).reason).toContain('地下');
    await inRoom(k, (room) => {
      delete playerCompany(room.market, k.a.playerId)!.underground;
    });
    const version = await inRoom(k, (room) => playerCompany(room.market, k.a.playerId)!.progress.stateVersion);
    const st = await callJson(`/api/v1/market/${k.marketId}/day/start`, { token: k.a.token, body: { token: 'tok-12345678', baseVersion: version } });
    expect(st.status, JSON.stringify(st.body)).toBe(200);
    const d = await act(k, k.a, { k: 'deposit', amount: M }, { since: version, device: 5 * M });
    expect([d.ok, d.pending, d.view!.me!.bal, d.inbox!.map((x) => x.amount)]).toEqual([true, true, 5 * M, [-M]]);
    const w = await act(k, k.a, { k: 'withdraw', amount: 2 * M }, { since: version, device: 5 * M });
    expect([w.view!.me!.bal, w.inbox!.map((x) => x.amount)]).toEqual([3 * M, [-M, 2 * M]]);
    const ack = await callJson(`/api/v1/market/${k.marketId}/credit/ack`, { token: k.a.token, body: { acks: w.inbox!.map((x) => ({ id: x.id, applied: true })) } });
    expect(ack.status).toBe(200);
    expect((await view(k, k.a)).me!.bal).toBe(4 * M);
  });

  it('預けたあと、途中のセーブがないまま開き直した端末には、もう動いたお金を渡す。次の日の条件をもらってある間に引き出したお金は地下に入ると会社のお金に入り、保存される', async () => {
    const k = await newMarket('開き直し');
    await setMoney(k, k.a, 10 * M);
    expect((await act(k, k.a, { k: 'open' })).ok).toBe(true);
    const path = `/api/v1/market/${k.marketId}`;
    type Mine = { mine: { moved?: number; state: { money: number }; progress: { stateVersion: number } } };
    const look = async () => (await callJson<Mine>(path, { token: k.a.token })).body.mine;
    const start = async () => (await callJson<{ ticket: { resumed: boolean; applied?: { id: string; amount: number; type: string }[] } }>(`${path}/day/start`, { token: k.a.token, body: { token: rid('d'), baseVersion: (await look()).progress.stateVersion } })).body.ticket;
    const ack = async (r: Answer) => callJson(`${path}/credit/ack`, { token: k.a.token, body: { acks: r.inbox!.map((x) => ({ id: x.id, applied: true })) } });
    expect((await start()).applied).toBeUndefined();
    await ack(await act(k, k.a, { k: 'deposit', amount: 4 * M }, { device: 10 * M }));
    // 開き直した端末: 会社の状態はまだ前のお金なので、動いたお金を条件と一緒に受け取る
    const again = await start();
    expect(again.resumed).toBe(true);
    expect(again.applied!.map((x) => [x.type, x.amount])).toEqual([['bankDeposit', -4 * M]]);
    const mine = await look();
    expect([mine.state.money, mine.moved]).toEqual([10 * M, -4 * M]);
    // 店を開いていない端末（市場の画面。since も手元のお金も付かない）から: 端末の返事を待たず、その場で残高に入る
    const away = await act(k, k.a, { k: 'deposit', amount: M });
    expect([away.ok, away.pending, away.text, away.view!.me!.bal, away.inbox]).toEqual([true, undefined, '¥1,000,000 を預け入れました', 5 * M, []]);
    expect((await act(k, k.a, { k: 'withdraw', amount: M })).view!.me!.bal).toBe(4 * M);
    // 1,000 万 − 400 万 ＋ 100 万 = 700 万円を持って地下へ
    await ack(await act(k, k.a, { k: 'withdraw', amount: M }, { device: 6 * M }));
    const ug = await callJson<{ money: number }>(`${path}/underground/enter`, { token: k.a.token, body: { money: 7 * M } });
    expect(ug.status, JSON.stringify(ug.body)).toBe(200);
    expect(ug.body.money).toBe(7 * M);
    // 保存から戻っても、会社のお金に入ったまま
    await inRoom(k, (room) => {
      room.load();
      const c = playerCompany(room.market, k.a.playerId)!;
      expect([c.state.money, c.underground?.offset ?? 0, room.market.bank!.accounts[c.id]!.bal]).toEqual([7 * M, 0, 3 * M]);
      expect((room.market.creditDeliveries ?? []).length).toBe(0);
    });
  });

  it('カジノの決済: 同じまとまりを何度受け取っても一度だけ数え、保存から戻っても続く。形の違うものは 400。外からは送れない', async () => {
    const k = await newMarket('決済');
    const now = Date.now();
    const ev = [settle(1, 6 * OKU, now), settle(2, -OKU, now)];
    expect((await casino(k, 'E', ev)).body.bank).toEqual({ e: 'E', n: 2 });
    await inRoom(k, (room) => room.load());
    expect((await casino(k, 'E', [...ev, settle(3, OKU, now)])).body.bank).toEqual({ e: 'E', n: 3 });
    const v = await view(k, k.a);
    expect([v.sum, v.totals.n, v.bp]).toEqual([6 * OKU, 3, 200]);
    expect(v.funds.reserve).toBe(1.2 * OKU);
    expect((await casino(k, '', [])).status).toBe(400);
    expect((await callJson(`/api/v1/market/${k.marketId}/underground/bank`, { token: k.a.token, body: { e: 'E', ev: [] } })).status).toBe(404);
  });

  it('金利の知らせ: 開いている人にだけ、変わったときだけ 1 通。つなぐにはトークンが要る', async () => {
    const k = await newMarket('知らせ');
    const w = await socket(k, k.a);
    const now = Date.now();
    for (let i = 1; i <= 20; i++) await casino(k, 'E', [settle(i, OKU / 2, now)]); // 10 億まで: 0% → 0.5% → 1% → 2% → 3%
    await wait(() => w.got.length >= 4);
    await new Promise((r) => setTimeout(r, 50));
    expect(w.got.map((m) => [m.t, m.bp])).toEqual([
      ['rate', 50],
      ['rate', 100],
      ['rate', 200],
      ['rate', 300],
    ]);
    w.ws.close();
    const bad = await SELF.fetch(`${BASE}/api/v1/market/${k.marketId}/bank/ws?token=x`, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': freshIp() } });
    expect(bad.status).toBe(401);
  });

  it('開業: 前からある市場では、初めて開いたときに地下のサーバーから今週の実績を受け取る（1 回だけ）', async () => {
    const k = await newMarket('開業');
    const ug = env.UNDERGROUND.get(env.UNDERGROUND.idFromName(k.marketId));
    let asked = 0;
    await runInDurableObject(ug, async (x: UndergroundRoom) => {
      const c = (x as unknown as { casino: { bankPeek(): unknown } }).casino;
      c.bankPeek = () => {
        asked += 1;
        return { e: 'OLD', ev: [settle(1, 12 * OKU, Date.now() - 3_600_000)] };
      };
    });
    await inRoom(k, (room) => {
      delete room.meta.bank;
    });
    expect((await view(k, k.a)).sum).toBe(12 * OKU);
    expect((await view(k, k.a)).sum).toBe(12 * OKU);
    expect(asked).toBe(1);
  });

  it('書き込み行数: 決済だけの保存は 2 行まで、様子を見るだけなら 0 行', async () => {
    const k = await newMarket('行数');
    await casino(k, 'E', [settle(1, OKU, Date.now())]);
    await view(k, k.a);
    const rows = () => inRoom(k, (room) => room.rowsWritten);
    let at = await rows();
    await view(k, k.a);
    expect((await rows()) - at).toBe(0);
    at = await rows();
    await casino(k, 'E', [settle(2, OKU, Date.now())]);
    expect((await rows()) - at).toBeLessThanOrEqual(2);
  });
});

async function socket(k: Market, p: TestPlayer) {
  const v = await callJson<{ ws: string }>(`/api/v1/market/${k.marketId}/bank?ws=1`, { token: p.token });
  expect(v.body.ws).toBeTypeOf('string');
  const res = await SELF.fetch(`${BASE}/api/v1/market/${k.marketId}/bank/ws?token=${encodeURIComponent(v.body.ws)}`, { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': freshIp() } });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const got: { t: string; bp?: number }[] = [];
  ws.addEventListener('message', (e) => {
    got.push(JSON.parse(String(e.data)) as { t: string; bp?: number });
  });
  ws.accept();
  return { ws, got };
}
async function wait(f: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 20));
  expect(f()).toBe(true);
}
