// 株式（docs/STOCK_PLAN.md）段階 2 のサーバー: 様子・株式会社化・同じ要求の送り直し・保存（別の塊）・古い市場・書き込み行数
import { playerCompany, type MarketState, type StockView } from '@jiro/core';
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { MARKET_IDENTITY, type MarketRoom } from '../src/market';
import { callJson, newPlayer, rid } from './helpers';

type Room = {
  rowsWritten: number;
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
});
