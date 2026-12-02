// 市場の Durable Object の書き込み行数（2026-12-02: Cloudflare の無料枠の上限（1 日 10 万行）に達してゲームが起動できなくなった）。
// 前は保存のたびに会社の状態をまるごと消して書き直していた（地下の札の延長は 30 秒ごと、カジノは賭け・配当のたび）。
// 今は会社の状態を項目ごとに分けて、変わった断片だけを書き直す。書く行の数が少ないこと・読み直して同じ状態になることを確かめる
import { playerCompany, type MarketState } from '@jiro/core';
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { MARKET_IDENTITY, type MarketRoom } from '../src/market';
import { callJson, newPlayer } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Room = {
  rowsWritten: number;
  market: MarketState;
  dirtyCompanies: Set<string>;
  legacyCompanies: Set<string>;
  load(): void;
  save(): void;
  tx(fn: () => void): void;
  writeBlob(key: string, text: string): void;
  sql: SqlStorage;
  fetch(req: Request): Promise<Response>;
};

/**
 * 読み直しで同じかを見る形（会社の状態と、それ以外の共通部分と、株式。会社の中の state の位置は読み直すと後ろになるので分けて比べる。
 * 株式は別の塊に保存するので、読み直すと市場の項目の最後に付く。これも分けて比べる）
 */
const snap = (m: MarketState) => {
  const { stocks, ...rest } = m;
  return JSON.stringify([m.companies.map((c) => c.state), { ...rest, companies: m.companies.map(({ state: _s, ...r }) => r) }, stocks ?? null]);
};

const internal = (room: Room, path: string, body: unknown) =>
  room.fetch(new Request(`https://market${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', [MARKET_IDENTITY.playerId]: 'underground' }, body: JSON.stringify(body) }));

describe('市場の保存の書き込み行数', () => {
  it('地下の札の延長は会社の状態を書かない。カジノのお金は変わった項目だけ。変わっていなければ書かない。読み直すと同じ状態', async () => {
    const a = await newPlayer('書き込み');
    const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: a.token, body: { name: '行数の市場', companyName: '計る店' } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const stub = env.MARKETS.get(env.MARKETS.idFromName(r.body.marketId));
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const c = playerCompany(room.market, a.playerId)!;
      // 何日も営業した会社くらいの大きさにする（日報 約 600KB・取引 400 件）
      const st = c.state as any;
      st.history = Array.from({ length: 400 }, (_, i) => ({ day: i + 1, note: `日報${i}`.padEnd(1500, '・') }));
      st.transactions = Array.from({ length: 399 }, (_, i) => ({ id: `T${i}`, day: 1, t: 0, type: 'sale', amount: 1000, memo: '売上', key: `k${i}` }));
      c.underground = { until: Date.now() + 60_000 };
      room.dirtyCompanies.add(c.id);
      room.save();
      const stateChars = JSON.stringify(c.state).length;
      // 前の保存のしかた: 会社の状態の断片を全部消して入れ直す（1 断片あたり 削除 2 行・追加 2 行（主キーの索引の分を含む））
      const oldWay = Math.ceil(stateChars / (64 * 1024)) * 4;

      // 何も変わっていなければ書かない
      let w = room.rowsWritten;
      room.save();
      expect(room.rowsWritten - w).toBe(0);

      // 地下の札の延長（30 秒ごと）: 共通部分の変わった所だけ
      w = room.rowsWritten;
      const renew = await internal(room, '/internal/underground/renew', { companyIds: [c.id] });
      expect(renew.status).toBe(200);
      const renewRows = room.rowsWritten - w;
      expect(renewRows).toBeLessThanOrEqual(4);

      // カジノの配当（+¥1,000）: お金・取引・台帳の項目だけ
      w = room.rowsWritten;
      const money = await internal(room, '/internal/underground/money', { ownerId: a.playerId, delta: 1000, key: 'cost:1', memo: 'テスト' });
      expect(((await money.json()) as { ok: boolean }).ok).toBe(true);
      const moneyRows = room.rowsWritten - w;
      expect(moneyRows).toBeLessThanOrEqual(12);
      console.log(JSON.stringify({ stateKB: Math.round(stateChars / 1024), oldWayRowsPerSave: oldWay, renewRows, moneyRows }));
      expect(moneyRows * 4).toBeLessThan(oldWay);

      // 読み直すと、同じ状態（項目の順も同じ）
      const before = snap(room.market);
      room.load();
      expect(snap(room.market)).toBe(before);
    });
  });

  it('古い形（状態をまるごと 1 つ）で保存してある会社も読め、次の保存で項目ごとの形に変わって古い方は消える', async () => {
    const a = await newPlayer('古い形');
    const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: a.token, body: { name: '古い形の市場', companyName: '古い店' } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const stub = env.MARKETS.get(env.MARKETS.idFromName(r.body.marketId));
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const c = playerCompany(room.market, a.playerId)!;
      const before = snap(room.market);
      // この会社だけ古い形にする（前の版のサーバーが書いた形）
      room.tx(() => {
        room.sql.exec('DELETE FROM chunks WHERE key LIKE ?', `cs:${c.id}:%`);
        room.sql.exec('DELETE FROM kv WHERE k = ? OR k LIKE ?', `cs:${c.id}`, `blob:cs:${c.id}:%`);
        room.writeBlob(`company:${c.id}`, JSON.stringify(c.state));
      });
      room.load();
      expect(snap(room.market)).toBe(before);
      expect(room.legacyCompanies.has(c.id)).toBe(true);
      // 次の保存で新しい形に書き、古い方は消す
      room.dirtyCompanies.add(c.id);
      room.save();
      const count = (q: string) => (room.sql.exec(q).toArray()[0] as { n: number }).n;
      expect(count(`SELECT COUNT(*) AS n FROM chunks WHERE key = 'company:${c.id}'`)).toBe(0);
      expect(count(`SELECT COUNT(*) AS n FROM kv WHERE k = 'cs:${c.id}'`)).toBe(1);
      room.load();
      expect(room.legacyCompanies.size).toBe(0);
      expect(snap(room.market)).toBe(before);
    });
  });
});
