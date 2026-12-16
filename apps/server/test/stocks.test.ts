// 株式（docs/STOCK_PLAN.md）段階 2 のサーバー: 様子・株式会社化・同じ要求の送り直し・保存（別の塊）・古い市場・書き込み行数
import { latestAuctionAt, nextAuctionAt, playerCompany, type HolderId, type MarketState, type StockDetailView, type StockView } from '@jiro/core';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { MARKET_IDENTITY, type MarketRoom } from '../src/market';
import { callJson, newPlayer, rid } from './helpers';

type Room = {
  rowsWritten: number;
  skewMs: number;
  ctx: DurableObjectState;
  market: MarketState;
  dirtyCompanies: Set<string>;
  load(): void;
  save(): void;
  tx(fn: () => void): void;
  deleteBlob(key: string): void;
  fetch(req: Request): Promise<Response>;
};

async function newMarket(name: string) {
  const a = await newPlayer(name);
  const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: a.token, body: { name: `${name}の市場`, companyName: `${name}亭` } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { a, marketId: r.body.marketId, stub: env.MARKETS.get(env.MARKETS.idFromName(r.body.marketId)) };
}

describe('株式: サーバー（段階 2）', () => {
  it('様子を取れ、条件に届かなければ株式会社にできず、届けばできる。同じ要求の送り直しは一度だけ。読み直しても同じ', async () => {
    const { a, marketId, stub } = await newMarket('株主');
    const view = await callJson<StockView>(`/api/v1/market/${marketId}/stocks`, { token: a.token });
    expect(view.status).toBe(200);
    expect(view.body.lines).toHaveLength(5);
    expect(view.body.me!.listed).toBe(false);
    expect(view.body.me!.canIncorporate).toBe(false);
    expect(view.body.investors).toHaveLength(7);

    const no = await callJson<{ ok: boolean; reason?: string }>(`/api/v1/market/${marketId}/stocks`, { token: a.token, body: { rid: rid('s'), op: { kind: 'incorporate' } } });
    expect(no.body.ok).toBe(false);
    expect(no.body.reason).toContain('企業価値');

    // 形の不正は断る
    const bad = await callJson(`/api/v1/market/${marketId}/stocks`, { token: a.token, body: { op: { kind: 'incorporate' } } });
    expect(bad.status).toBe(400);

    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const c = playerCompany(room.market, a.playerId)!;
      c.state.money = 15_000_000;
      room.dirtyCompanies.add(c.id);
      room.save();
    });
    const id = rid('s');
    const ok = await callJson<{ ok: boolean; data?: { text: string } }>(`/api/v1/market/${marketId}/stocks`, { token: a.token, body: { rid: id, op: { kind: 'incorporate' } } });
    expect(ok.body.ok).toBe(true);
    expect(ok.body.data!.text).toContain('株式会社');
    const again = await callJson<{ ok: boolean }>(`/api/v1/market/${marketId}/stocks`, { token: a.token, body: { rid: id, op: { kind: 'incorporate' } } });
    expect(again.body.ok).toBe(true);
    const after = await callJson<StockView>(`/api/v1/market/${marketId}/stocks`, { token: a.token });
    expect(after.body.me!.listed).toBe(true);
    expect(after.body.lines.filter((l) => l.mine)).toHaveLength(1);
    expect(after.body.events.filter((e) => e.kind === 'incorporate')).toHaveLength(1);

    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const before = JSON.stringify(room.market.stocks);
      room.load();
      expect(JSON.stringify(room.market.stocks)).toBe(before);
    });
  });

  it('株式は共通部分と別の塊: 株式が変わらない保存では書かず、株式会社化の書き込みは少ない', async () => {
    const { a, stub } = await newMarket('行数');
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const c = playerCompany(room.market, a.playerId)!;
      c.state.money = 15_000_000;
      room.dirtyCompanies.add(c.id);
      room.save();
      // 地下の札の延長（株式は変わらない）: 株式の塊は書かない
      let w = room.rowsWritten;
      const renew = await room.fetch(new Request('https://market/internal/underground/renew', { method: 'POST', headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' }, body: JSON.stringify({ companyIds: [] }) }));
      expect(renew.status).toBe(200);
      expect(room.rowsWritten - w).toBeLessThanOrEqual(2);
      // 株式会社化: 株式の塊・共通部分の目印・要求 ID の控えだけ
      w = room.rowsWritten;
      const res = await room.fetch(new Request('https://market/internal/stocks', { method: 'POST', headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: a.playerId }, body: JSON.stringify({ rid: 'r1', op: { kind: 'incorporate' } }) }));
      expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
      const rows = room.rowsWritten - w;
      console.log(JSON.stringify({ incorporateRows: rows, stocksChars: JSON.stringify(room.market.stocks).length }));
      expect(rows).toBeLessThanOrEqual(8);
    });
  });

  it('古い市場（株式がない）は、要求のときに株式市場を作り、AI 企業を上場する', async () => {
    const { a, marketId, stub } = await newMarket('古い');
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      // 古い市場には株式の塊がない
      room.tx(() => room.deleteBlob('stocks'));
      room.load();
      expect(room.market.stocks).toBeUndefined();
    });
    const view = await callJson<StockView>(`/api/v1/market/${marketId}/stocks`, { token: a.token });
    expect(view.body.lines).toHaveLength(5);
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      room.load();
      expect(Object.keys(room.market.stocks!.listings)).toHaveLength(5);
    });
  });

  it('市場に入っていない人は見られない', async () => {
    const { marketId } = await newMarket('外');
    const b = await newPlayer('よそ者');
    const r = await callJson(`/api/v1/market/${marketId}/stocks`, { token: b.token });
    expect(r.status).toBe(404);
  });

  it('売買: 注文で次の成立の時刻のアラームがかかり、時刻が来ると成立する。詳しい様子・読み直し・書き込み行数', async () => {
    const { a, marketId, stub } = await newMarket('売買');
    let target = '';
    let seller: HolderId = 'i:i1';
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      // 次の成立の 1 時間前にそろえる
      room.skewMs = nextAuctionAt(Date.now()) - 3_600_000 - Date.now();
      const c = playerCompany(room.market, a.playerId)!;
      c.state.money = 5_000_000;
      room.dirtyCompanies.add(c.id);
      const l = Object.values(room.market.stocks!.listings)[0]!;
      target = l.companyId;
      l.lastPrice = l.prevClose = 100;
      room.market.stocks!.closeDay = new Date(room.skewMs + Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
      // 売り手はほかの AI 企業（会社のお金で持っている株）。AI の投資家は成立の直前に自分の注文を出し直すので、売り手にはしない。
      // AI の投資家のお金は 0 にする（指値 100 円より高い買いが重なると、時刻によっては買いが負けて落ちる。CI は時刻が毎回違う）
      const other = room.market.companies.find((c) => c.kind === 'ai' && c.status === 'active' && c.id !== target)!;
      const inv = Object.keys(l.holdings).find((h) => h.startsWith('i:')) as HolderId;
      const { moveShares } = await import('@jiro/core');
      seller = `c:${other.id}`;
      moveShares(l, inv, seller, 50);
      for (const iv of room.market.stocks!.investors) iv.cash = 0;
      room.save();
    });
    // ほかの AI 企業の売り（直接出す）
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const { placeStockOrder } = await import('@jiro/core');
      const r = placeStockOrder(room.market, seller, { companyId: target, side: 'sell', limit: 100, qty: 50 }, Date.now() + room.skewMs);
      expect(r.ok).toBe(true);
      room.save();
    });
    let rows = 0;
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const w = room.rowsWritten;
      const res = await room.fetch(new Request('https://market/internal/stocks', { method: 'POST', headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: a.playerId }, body: JSON.stringify({ rid: 'b1', op: { kind: 'order', companyId: target, side: 'buy', limit: 100, qty: 50, days: 1 } }) }));
      expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
      rows = room.rowsWritten - w;
      // 次の成立の時刻にアラームがかかっている
      const alarm = await room.ctx.storage.getAlarm();
      expect(alarm).toBe(nextAuctionAt(Date.now() + room.skewMs));
    });
    console.log(JSON.stringify({ orderRows: rows }));
    // 注文: 会社の状態（お金）と株式の塊。約定・日足の塊は書かない
    expect(rows).toBeLessThanOrEqual(14);
    // 時刻を成立のすぐあとへ。アラームで成立する
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      room.skewMs = nextAuctionAt(Date.now() + room.skewMs) + 1000 - Date.now();
    });
    await runDurableObjectAlarm(stub);
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const sm = room.market.stocks!;
      expect(sm.lastAuctionAt).toBe(latestAuctionAt(Date.now() + room.skewMs));
      const me = playerCompany(room.market, a.playerId)!;
      expect(sm.listings[target]!.holdings[`c:${me.id}`]).toBe(50);
      // AI の投資家も売り注文を出すので、値段は 100 円以下のどこかで決まる（代金 ＋ 手数料だけ減る）
      const mine = sm.trades.filter((t) => t.buyer === `c:${me.id}`);
      const paid = mine.reduce((a, t) => a + t.price * t.qty, 0);
      expect(mine.every((t) => t.price <= 100)).toBe(true);
      expect(me.state.money).toBe(5_000_000 - paid - Math.max(100, Math.ceil(paid * 0.005)));
      // 注文がなくなったので、成立のためのアラームはない（0時の同期だけ）
      const before = JSON.stringify(sm);
      room.load();
      expect(JSON.stringify(room.market.stocks)).toBe(before);
    });
    const d = await callJson<StockDetailView>(`/api/v1/market/${marketId}/stocks?c=${target}`, { token: a.token });
    expect(d.status).toBe(200);
    expect(d.body.prints.length).toBeGreaterThan(0);
    expect(d.body.candles).toHaveLength(1);
    const v = await callJson<StockView>(`/api/v1/market/${marketId}/stocks`, { token: a.token });
    expect(v.body.trades.filter((t) => t.side === 'buy').reduce((x, t) => x + t.qty, 0)).toBe(50);
    // 全体と詳しい様子をまとめて 1 回で（端末の読み直し）
    const both = await callJson<StockView & { detail: StockDetailView }>(`/api/v1/market/${marketId}/stocks?c=${target}&all=1`, { token: a.token });
    expect(both.status).toBe(200);
    expect(both.body.lines.length).toBe(v.body.lines.length);
    expect(both.body.detail.line.id).toBe(target);
    expect(both.body.detail.prints).toEqual(d.body.prints);
  });

  it('アラームが遅れても、要求のときに過ぎた成立を先に行う', async () => {
    const { a, marketId, stub } = await newMarket('遅れ');
    let target = '';
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      room.skewMs = nextAuctionAt(Date.now()) - 600_000 - Date.now();
      const now = Date.now() + room.skewMs;
      const l = Object.values(room.market.stocks!.listings)[0]!;
      target = l.companyId;
      l.lastPrice = l.prevClose = 100;
      room.market.stocks!.closeDay = new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
      const { placeStockOrder } = await import('@jiro/core');
      const hs = Object.keys(l.holdings).filter((h) => h.startsWith('i:')) as HolderId[];
      expect(placeStockOrder(room.market, hs[0]!, { companyId: target, side: 'sell', limit: 100, qty: 10 }, now).ok).toBe(true);
      expect(placeStockOrder(room.market, hs[1]!, { companyId: target, side: 'buy', limit: 100, qty: 10 }, now).ok).toBe(true);
      room.save();
      room.skewMs += 1_200_000;
    });
    const v = await callJson<StockView>(`/api/v1/market/${marketId}/stocks`, { token: a.token });
    expect(v.body.lastAuctionAt).toBeGreaterThan(0);
    const d = await callJson<StockDetailView>(`/api/v1/market/${marketId}/stocks?c=${target}`, { token: a.token });
    expect(d.body.prints[0]).toMatchObject({ price: 100, qty: 10 });
  });

  it('端末で営業中の会社の買い注文: 預かりの届け物が応答に入る', async () => {
    const { a, marketId, stub } = await newMarket('営業中');
    let target = '';
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const c = playerCompany(room.market, a.playerId)!;
      c.openDay = { token: 'tk', gameDate: 1, periodId: '2026-01-01', startedAt: Date.now(), baseVersion: c.progress.stateVersion, demand: {} };
      target = Object.keys(room.market.stocks!.listings)[0]!;
      room.dirtyCompanies.add(c.id);
      room.save();
    });
    const r = await callJson<{ ok: boolean; inbox?: { id: string; amount: number; needsFunds?: boolean }[] }>(`/api/v1/market/${marketId}/stocks`, { token: a.token, body: { rid: rid('o'), op: { kind: 'order', companyId: target, side: 'buy', limit: 10, qty: 5, days: 1 } } });
    expect(r.body.ok).toBe(true);
    expect(r.body.inbox).toHaveLength(1);
    expect(r.body.inbox![0]!.amount).toBeLessThan(0);
    expect(r.body.inbox![0]!.needsFunds).toBe(true);
    const v = await callJson<StockView>(`/api/v1/market/${marketId}/stocks`, { token: a.token });
    expect(v.body.busy).toBe(true);
    expect(v.body.orders[0]!.state).toBe('pending');

    // 統合修正 v2.0 FIX-003: 端末の手元のお金を添えると、預かり待ちの分を引いて足りなければその場で理由つきで断る
    const need = -r.body.inbox![0]!.amount;
    const no = await callJson<{ ok: boolean; reason?: string }>(`/api/v1/market/${marketId}/stocks`, { token: a.token, body: { rid: rid('o'), op: { kind: 'order', companyId: target, side: 'buy', limit: 10, qty: 5, days: 1, deviceMoney: need + 50 } } });
    expect(no.body.ok).toBe(false);
    expect(no.body.reason).toContain('預かり待ち');
    // 形の不正な手元のお金は使わない（前の版と同じく受け付ける）
    const odd = await callJson<{ ok: boolean }>(`/api/v1/market/${marketId}/stocks`, { token: a.token, body: { rid: rid('o'), op: { kind: 'order', companyId: target, side: 'buy', limit: 10, qty: 1, days: 1, deviceMoney: 'x' } } });
    expect(odd.body.ok).toBe(true);
    // 端末が断った（手元のお金が足りない）→ 注文は消え、理由が履歴に残る。読み直しても残る（株式の塊に保存）
    const ack = await callJson<{ ok: boolean }>(`/api/v1/market/${marketId}/credit/ack`, { token: a.token, body: { acks: [{ id: r.body.inbox![0]!.id, applied: false }] } });
    expect(ack.status, JSON.stringify(ack.body)).toBe(200);
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      room.load();
    });
    const v2 = await callJson<StockView>(`/api/v1/market/${marketId}/stocks`, { token: a.token });
    expect(v2.body.orders).toHaveLength(1);
    expect(v2.body.rejected).toHaveLength(1);
    expect(v2.body.rejected[0]!.reason).toContain('お金が足りず');
  });

  it('AI の投資家: 直近 7 日にプレイヤーが営業した市場だけ、注文がなくても成立の時刻に起きて売買する。動いていない市場は起きない', async () => {
    const { a, stub } = await newMarket('動く市場');
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const now = Date.now() + room.skewMs;
      // 動いていない（営業の記録がない）: 成立のためには起きない
      await room.ctx.storage.deleteAlarm();
      await (room as unknown as { ensureAlarm(n: number): Promise<void> }).ensureAlarm(now);
      const idle = await room.ctx.storage.getAlarm();
      expect(idle === null || idle !== nextAuctionAt(now)).toBe(true);
      // プレイヤーが今日営業した
      const c = playerCompany(room.market, a.playerId)!;
      const period = new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
      c.days.push({ gameDate: 1, periodId: period, source: 'manual', flags: null, netSales: 40_000, operatingProfit: 10_000, finalProfit: 10_000, served: 0, customers: 0, satisfactionSum: 0, satisfactionCount: 0, money: 0, debt: 0, stores: 1 });
      room.dirtyCompanies.add(c.id);
      room.save();
      await room.ctx.storage.deleteAlarm();
      await (room as unknown as { ensureAlarm(n: number): Promise<void> }).ensureAlarm(now);
      expect(await room.ctx.storage.getAlarm()).toBe(nextAuctionAt(now));
      // AI 企業に営業の実績を足して理論株価を上げ、成立の時刻へ
      for (const ai of room.market.companies.filter((x) => x.kind === 'ai')) {
        for (let i = 0; i < 28; i++) ai.days.push({ gameDate: i, periodId: period, source: 'auto', flags: null, netSales: 50_000, operatingProfit: 12_000, finalProfit: 12_000, served: 0, customers: 0, satisfactionSum: 0, satisfactionCount: 0, money: 0, debt: 0, stores: 1 });
      }
      const { stocksAfterSync } = await import('@jiro/core');
      stocksAfterSync(room.market, 'p1', now);
      room.skewMs = nextAuctionAt(now) + 1000 - Date.now();
      room.save();
    });
    await runDurableObjectAlarm(stub);
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const sm = room.market.stocks!;
      expect(sm.lastAuctionAt).toBe(latestAuctionAt(Date.now() + room.skewMs));
      // 割安なので AI の投資家が買い注文を出し、買い気配で値段が上がる
      expect(sm.orders.filter((o) => o.holder.startsWith('i:') && o.side === 'buy').length).toBeGreaterThan(0);
      expect(Object.values(sm.listings).some((l) => l.lastPrice > l.prevClose)).toBe(true);
      expect(sm.investors.some((iv) => iv.log.length > 0)).toBe(true);
    });
  });
});
