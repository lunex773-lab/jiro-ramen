// 株式の廃止（docs/BANK_PLAN.md 8 章）: 前の版の株が残っている市場を読むと、1 回だけ精算して保存する。前の記録の行は残る
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { checksum, playerCompany, type MarketState } from '@jiro/core';
import type { MarketRoom } from '../src/market';
import { callJson, newPlayer } from './helpers';
import { toV1, type V1Room } from './v1-format';

type Room = V1Room & { market: MarketState; corrupt: boolean; fromV1: boolean; save(): void; dirtyCompanies: Set<string>; writeBlob(k: string, t: string): void };
const M = 1_000_000;

async function market(name: string) {
  const a = await newPlayer(name);
  const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: a.token, body: { name: `${name}の市場`, companyName: `${name}亭` } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const inRoom = <T>(f: (room: Room) => T | Promise<T>) => runInDurableObject(env.MARKETS.get(env.MARKETS.idFromName(r.body.marketId)), async (x: MarketRoom) => f(x as unknown as Room));
  const open = () => callJson(`/api/v1/market/${r.body.marketId}`, { token: a.token });
  return { a, inRoom, open };
}

/** 前の版の形の株の記録: 自分の会社が AI 企業の株を 1,000 株（1 株 500 円）持ち、買い注文に 200 万円を預けている */
const records = (me: string, ai: string) => ({
  v: 1,
  listings: { [ai]: { companyId: ai, shares: 10_000, treasury: 0, holdings: { [`h:${ai}`]: 3_500, 'i:1': 5_500, [`c:${me}`]: 1_000 }, lastPrice: 500 } },
  orders: [{ id: 'o1', companyId: ai, holder: `c:${me}`, side: 'buy', escrow: 2 * M, state: 'open' }],
  tobs: [],
  trades: [],
  events: [],
  candles: {},
});

describe('株式の廃止: 市場のサーバー', () => {
  for (const from of ['v2', 'v1'] as const) {
    it(`${from} の保存に残っている株を 1 回だけ精算する。読み直しても二重に払わない。株の記録の行はそのまま残る`, async () => {
      const k = await market(`株${from}`);
      const [meId, aiId, text] = await k.inRoom((room) => {
        const me = playerCompany(room.market, k.a.playerId)!;
        const ai = room.market.companies.find((c) => c.kind === 'ai')!;
        me.state.money = 10 * M;
        ai.state.money = 50 * M;
        room.dirtyCompanies.add(me.id).add(ai.id);
        room.save();
        const rec = records(me.id, ai.id);
        const { trades: _t, events: _e, candles: _c, ...core } = rec;
        const t = JSON.stringify(core);
        if (from === 'v2') room.writeBlob('stocks', t);
        else toV1(room, { stocks: rec });
        room.load();
        expect([room.corrupt, room.market.stocksRetired]).toEqual([false, undefined]);
        return [me.id, ai.id, t];
      });
      const moneyOf = () => k.inRoom((room) => [meId, aiId].map((id) => room.market.companies.find((c) => c.id === id)!.state.money));
      expect((await k.open()).status).toBe(200);
      // 預かり 200 万円 ＋ 1,000 株 × 500 円。発行した会社は AI の投資家の分も払う（6,500 株 × 500 円）
      expect(await moneyOf()).toEqual([12_500_000, 50 * M - 3_250_000]);
      await k.inRoom((room) => {
        room.load();
        expect(room.corrupt).toBe(false);
        expect(room.market.stocksRetired).toBeGreaterThan(0);
        const row = room.ctx.storage.sql.exec<{ h: string; d: string }>("SELECT h, d FROM store2 WHERE k = 'stocks'").toArray()[0]!;
        expect(row.d).toBe(text);
        expect(JSON.parse(row.h).sum).toBe(checksum(text));
      });
      expect((await k.open()).status).toBe(200);
      expect(await moneyOf()).toEqual([12_500_000, 50 * M - 3_250_000]);
      const log = await env.DB.prepare("SELECT detail FROM audit_log WHERE kind = 'stock_retire' ORDER BY id DESC LIMIT 1").first<{ detail: string }>();
      expect(JSON.parse(log!.detail)).toMatchObject({ refunded: 2 * M, received: 500_000, paid: 3_250_000 });
    });
  }

  it('新しい市場には株がなく、証券の窓口もない', async () => {
    const k = await market('株なし');
    await k.open();
    await k.inRoom((room) => {
      expect(room.market.stocksRetired).toBeUndefined();
      expect(JSON.stringify(room.market)).not.toContain('"listings"');
    });
  });
});
