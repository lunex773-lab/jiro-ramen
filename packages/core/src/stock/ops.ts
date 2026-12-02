// 株式（docs/STOCK_PLAN.md）: 端末からの操作の入口。決まりを確かめて、市場の状態（m.stocks・会社のお金）を変える。
// 同じ要求の送り直しは、サーバー（MarketRoom）が要求 ID で一度だけにする。0時の計算中は断る（設計書 3.5 の同期中は閲覧だけ）。

import type { MarketState } from '../market';
import { incorporate } from './setup';

export type StockOp = { kind: 'incorporate' };

export type StockOpResult = { ok: true; text: string } | { ok: false; reason: string };

export function parseStockOp(v: unknown): StockOp | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (o.kind === 'incorporate') return { kind: 'incorporate' };
  return null;
}

export function stockOp(m: MarketState, ownerId: string, op: StockOp, now: number, syncing: boolean): StockOpResult {
  if (syncing) return { ok: false, reason: '0時の計算中です。終わるまでお待ちください' };
  const me = m.companies.find((c) => c.kind === 'player' && c.ownerId === ownerId && c.status === 'active') ?? null;
  switch (op.kind) {
    case 'incorporate': {
      const r = incorporate(m, me, now);
      return r.ok ? { ok: true, text: `株式会社になりました（${r.listing.shares.toLocaleString('ja-JP')}株・1株 ¥${r.listing.lastPrice.toLocaleString('ja-JP')}）` } : r;
    }
  }
}
