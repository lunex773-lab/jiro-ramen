// お金の流れの一元化（オーナーの指示 2026-12-08）: 地下に入るとき端末の所持金を送り、地下の画面は地上と同じ所持金。
// 地下で動いたお金は、届け物の受け取り（credit/inbox?since=版）で差分として返り、端末は読み直さずに追いつける。
// 差分の記録は共通部分の最後に保存し、読み直しても残る
import { applyServerOp, playerCompany, type GameState, type ServerOp } from '@jiro/core';
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { MARKET_IDENTITY, type MarketRoom } from '../src/market';
import { callJson, newPlayer } from './helpers';

type Room = { market: { companies: { ownerId: string | null; state: GameState; progress: { stateVersion: number } }[] }; load(): void; fetch(req: Request): Promise<Response> };

const internal = (room: Room, path: string, body: unknown) =>
  room.fetch(new Request(`https://market${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' }, body: JSON.stringify(body) }));

describe('地下のお金と地上のお金', () => {
  it('地下の画面は端末と同じ所持金。カジノの収支は差分で届き、端末に入れると所持金が一致する。読み直しても差分は残る', async () => {
    const a = await newPlayer('一致');
    const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: a.token, body: { name: '一致の市場', companyName: '一致の店' } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const id = r.body.marketId;
    const view = await callJson<{ mine: { state: GameState; progress: { stateVersion: number } } }>(`/api/v1/market/${id}`, { token: a.token });
    const dev = view.body.mine.state;
    const since = view.body.mine.progress.stateVersion;
    // 閉店後に手元で 5 万円使った端末（まだ送っていない）
    const local = dev.money - 50_000;
    const e = await callJson<{ ok: boolean; money: number }>(`/api/v1/market/${id}/underground/enter`, { token: a.token, body: { money: local } });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body.money).toBe(local);
    // 地下の DO の代わりに、カジノのお金を動かす（賭け 2 万・配当 6 万）
    const stub = env.MARKETS.get(env.MARKETS.idFromName(id));
    const shown = await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const bet = (await (await internal(room, '/internal/underground/money', { ownerId: a.playerId, delta: -20_000, key: 'bj:1:bet', memo: 'BJ の賭け' })).json()) as { ok: boolean; money: number };
      expect(bet.ok).toBe(true);
      expect(bet.money).toBe(local - 20_000);
      const win = (await (await internal(room, '/internal/underground/money', { ownerId: a.playerId, delta: 60_000, key: 'bj:1:win', memo: 'BJ の配当' })).json()) as { ok: boolean; money: number };
      expect(win.money).toBe(local + 40_000);
      // サーバーを読み直しても、差分の記録は残る
      room.load();
      return win.money;
    });
    // 端末: 差分を受け取って入れる（届け物の受け取りと同じ 1 回の通信）
    const box = await callJson<{ ok: boolean; inbox: unknown[]; sync?: { version: number; ops?: ServerOp[]; reload?: true } }>(`/api/v1/market/${id}/credit/inbox?since=${since}`, { token: a.token });
    expect(box.status, JSON.stringify(box.body)).toBe(200);
    expect(box.body.sync?.ops?.length).toBe(2);
    dev.money = local;
    for (const op of box.body.sync!.ops!) applyServerOp(dev, op);
    expect(dev.money).toBe(shown);
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const c = playerCompany(x.market!, a.playerId)!;
      expect(box.body.sync!.version).toBe(c.progress.stateVersion);
      expect(dev.ledger?.casino).toEqual(c.state.ledger?.casino);
    });
    // 今の版からは差分なし。古すぎる・先の版は読み直し
    const none = await callJson<{ sync?: { ops?: ServerOp[] } }>(`/api/v1/market/${id}/credit/inbox?since=${box.body.sync!.version}`, { token: a.token });
    expect(none.body.sync?.ops).toEqual([]);
    const ahead = await callJson<{ sync?: { reload?: true } }>(`/api/v1/market/${id}/credit/inbox?since=${box.body.sync!.version + 5}`, { token: a.token });
    expect(ahead.body.sync?.reload).toBe(true);
    // since がなければ前と同じ（届け物だけ）
    const plain = await callJson<{ sync?: unknown }>(`/api/v1/market/${id}/credit/inbox`, { token: a.token });
    expect(plain.body.sync).toBeUndefined();
  });
});
