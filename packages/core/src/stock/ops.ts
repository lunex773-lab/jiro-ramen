// 株式（docs/STOCK_PLAN.md）: 端末からの操作の入口。決まりを確かめて、市場の状態（m.stocks・会社のお金）を変える。
// 同じ要求の送り直しは、サーバー（MarketRoom）が要求 ID で一度だけにする。0時の計算中は断る（設計書 3.5 の同期中は閲覧だけ）。

import type { MarketState } from '../market';
import { incorporate } from './setup';
import { cancelStockOrder, placeStockOrder } from './orders';
import type { HolderId } from './model';

export type StockOp =
  | { kind: 'incorporate' }
  | { kind: 'order'; companyId: string; side: 'buy' | 'sell'; limit: number | null; qty: number; days: number }
  | { kind: 'cancel'; orderId: string };

export type StockOpResult = { ok: true; text: string } | { ok: false; reason: string };

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;

/** 端末から届いた操作の形を確かめる（形が不正なら null） */
export function parseStockOp(v: unknown): StockOp | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (o.kind === 'incorporate') return { kind: 'incorporate' };
  if (o.kind === 'order') {
    if (!isId(o.companyId) || (o.side !== 'buy' && o.side !== 'sell') || !isInt(o.qty, 1, 1_000_000)) return null;
    if (o.limit !== null && !isInt(o.limit, 1, 1_000_000_000)) return null;
    const days = o.days === undefined ? 1 : o.days;
    if (!isInt(days, 1, 5)) return null;
    return { kind: 'order', companyId: o.companyId, side: o.side, limit: o.limit as number | null, qty: o.qty, days };
  }
  if (o.kind === 'cancel') return isId(o.orderId) ? { kind: 'cancel', orderId: o.orderId } : null;
  return null;
}

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

export function stockOp(m: MarketState, ownerId: string, op: StockOp, now: number, syncing: boolean): StockOpResult {
  if (syncing) return { ok: false, reason: '0時の計算中です。終わるまでお待ちください' };
  const me = m.companies.find((c) => c.kind === 'player' && c.ownerId === ownerId && c.status === 'active') ?? null;
  switch (op.kind) {
    case 'incorporate': {
      const r = incorporate(m, me, now);
      return r.ok ? { ok: true, text: `株式会社になりました（${r.listing.shares.toLocaleString('ja-JP')}株・1株 ${yen(r.listing.lastPrice)}）` } : r;
    }
    case 'order': {
      if (!me) return { ok: false, reason: 'この市場に会社がありません' };
      const r = placeStockOrder(m, `c:${me.id}` as HolderId, op, now);
      if (!r.ok) return r;
      const name = m.companies.find((c) => c.id === op.companyId)?.name ?? '';
      const how = op.limit === null ? '成行' : `指値 ${yen(op.limit)}`;
      const wait = r.order.state === 'pending' ? '（営業中の会社のお金を預かったら、成立に出します）' : '';
      return { ok: true, text: `${name}の株 ${op.qty.toLocaleString('ja-JP')}株の${op.side === 'buy' ? '買い' : '売り'}注文（${how}）を出しました${wait}` };
    }
    case 'cancel': {
      if (!me) return { ok: false, reason: 'この市場に会社がありません' };
      const r = cancelStockOrder(m, `c:${me.id}` as HolderId, op.orderId, now);
      return r.ok ? { ok: true, text: '注文を取り消しました' } : r;
    }
  }
}
