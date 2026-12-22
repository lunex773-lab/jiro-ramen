// 残高と台帳の合計の確かめ（docs/CLOUDFLARE_OPTIMIZATION_PLAN.md 5.4。オーナーの判断 2026-12-17: 確かめて記録するだけ）
import { playerCompany, type MarketState } from '@jiro/core';
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import type { MarketRoom } from '../src/market';
import { callJson, newPlayer } from './helpers';

type Room = { market: MarketState; dirtyCompanies: Set<string>; save(): void };

describe('お金の整合性の確かめ', () => {
  it('取引のないお金の動きがあれば、保存のときに 1 回だけ記録する。お金は変えない。画面には元手を渡さない', async () => {
    const a = await newPlayer('台帳');
    const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: a.token, body: { name: '台帳の市場', companyName: '台帳亭' } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await runInDurableObject(env.MARKETS.get(env.MARKETS.idFromName(r.body.marketId)), async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const c = playerCompany(room.market, a.playerId)!;
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const lines = () => warn.mock.calls.map((v) => JSON.parse(String(v[0])) as Record<string, unknown>).filter((v) => v.msg === 'market_money_mismatch');
      const save = () => {
        room.dirtyCompanies.add(c.id);
        room.save();
      };
      try {
        save();
        expect(lines()).toHaveLength(0);
        c.state.money += 777;
        const money = c.state.money;
        save();
        save();
        expect(lines()).toEqual([expect.objectContaining({ level: 'warn', companyId: c.id, kind: 'player', money, diff: 777 })]);
        expect(c.state.money).toBe(money);
      } finally {
        warn.mockRestore();
      }
    });
    const v = await callJson<{ mine: unknown }>(`/api/v1/market/${r.body.marketId}`, { token: a.token });
    expect(v.status).toBe(200);
    expect(v.body.mine).toBeTruthy();
    expect(JSON.stringify(v.body)).not.toContain('moneyBase');
  });
});
