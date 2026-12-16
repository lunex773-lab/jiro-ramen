// 株式（docs/STOCK_PLAN.md）: 端末からの操作の入口。決まりを確かめて、市場の状態（m.stocks・会社のお金）を変える。
// 同じ要求の送り直しは、サーバー（MarketRoom）が要求 ID で一度だけにする。0時の計算中は断る（設計書 3.5 の同期中は閲覧だけ）。

import type { MarketState } from '../market';
import { incorporate } from './setup';
import { cancelStockOrder, placeStockOrder } from './orders';
import type { HolderId } from './model';
import type { AiStrategy } from '../data/market';
import { decideIssue, requestBuyback, requestIssue, setAiStrategy, setDividend } from './corp';
import { launchTob, tenderTob } from './tob';

export type StockOp =
  | { kind: 'incorporate' }
  | { kind: 'order'; companyId: string; side: 'buy' | 'sell'; limit: number | null; qty: number; days: number; deviceMoney?: number }
  | { kind: 'cancel'; orderId: string }
  | { kind: 'dividend'; companyId: string; rate: number }
  | { kind: 'strategy'; companyId: string; strategy: AiStrategy }
  | { kind: 'issue'; qty: number; minPrice: number | null; days: number }
  | { kind: 'approveIssue'; requestId: string; approve: boolean }
  | { kind: 'buyback'; qty: number; limit: number; days: number }
  | { kind: 'tob'; companyId: string; price: number; qty: number; days: number }
  | { kind: 'tender'; tobId: string; qty: number };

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
    // 端末で営業中の会社の手元のお金（統合修正 v2.0 FIX-003。前の版の端末は送らない。数でなければ使わない）
    const dm = typeof o.deviceMoney === 'number' && Number.isFinite(o.deviceMoney) && Math.abs(o.deviceMoney) <= 1e15 ? Math.floor(o.deviceMoney) : undefined;
    return { kind: 'order', companyId: o.companyId, side: o.side, limit: o.limit as number | null, qty: o.qty, days, ...(dm !== undefined ? { deviceMoney: dm } : {}) };
  }
  if (o.kind === 'cancel') return isId(o.orderId) ? { kind: 'cancel', orderId: o.orderId } : null;
  const days = o.days === undefined ? 1 : o.days;
  if (o.kind === 'dividend') return isId(o.companyId) && typeof o.rate === 'number' && Number.isFinite(o.rate) ? { kind: 'dividend', companyId: o.companyId, rate: o.rate } : null;
  if (o.kind === 'strategy') return isId(o.companyId) && (o.strategy === 'budget' || o.strategy === 'standard' || o.strategy === 'premium') ? { kind: 'strategy', companyId: o.companyId, strategy: o.strategy } : null;
  if (o.kind === 'issue') {
    if (!isInt(o.qty, 1, 1_000_000) || !isInt(days, 1, 5) || (o.minPrice !== null && o.minPrice !== undefined && !isInt(o.minPrice, 1, 1_000_000_000))) return null;
    return { kind: 'issue', qty: o.qty, minPrice: (o.minPrice as number | null | undefined) ?? null, days };
  }
  if (o.kind === 'approveIssue') return isId(o.requestId) && typeof o.approve === 'boolean' ? { kind: 'approveIssue', requestId: o.requestId, approve: o.approve } : null;
  if (o.kind === 'buyback') return isInt(o.qty, 1, 1_000_000) && isInt(o.limit, 1, 1_000_000_000) && isInt(days, 1, 5) ? { kind: 'buyback', qty: o.qty, limit: o.limit, days } : null;
  if (o.kind === 'tob') return isId(o.companyId) && isInt(o.price, 1, 1_000_000_000) && isInt(o.qty, 1, 1_000_000) && isInt(days, 1, 3) ? { kind: 'tob', companyId: o.companyId, price: o.price, qty: o.qty, days } : null;
  if (o.kind === 'tender') return isId(o.tobId) && isInt(o.qty, 0, 1_000_000) ? { kind: 'tender', tobId: o.tobId, qty: o.qty } : null;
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
  if (!me) return { ok: false, reason: 'この市場に会社がありません' };
  if (m.stocks?.closed) return { ok: false, reason: '競争期間が終わり、株式市場は閉じました' };
  switch (op.kind) {
    case 'dividend':
      return setDividend(m, me, op.companyId, op.rate, now);
    case 'strategy':
      return setAiStrategy(m, me, op.companyId, op.strategy);
    case 'issue':
      return requestIssue(m, me, op.qty, op.minPrice, op.days, now);
    case 'approveIssue':
      return decideIssue(m, me, op.requestId, op.approve, now);
    case 'buyback':
      return requestBuyback(m, me, op.qty, op.limit, op.days, now);
    case 'tob':
      return launchTob(m, me, op.companyId, op.price, op.qty, op.days, now);
    case 'tender':
      return tenderTob(m, me, op.tobId, op.qty);
  }
}
