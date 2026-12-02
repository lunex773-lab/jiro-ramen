// 株式（docs/STOCK_PLAN.md 3-4・4 章 A〜C）: 注文を出す・取り消す・期限切れ。お金と株の預かり。
//
// 買い: 注文したときに「数量 × 値段 ＋ 手数料」を預かる（成行は値幅の上限の値段で）。会社が端末で営業中なら、
//       企業間の貸し借りと同じ「届け物」でお金を出してもらい（足りなければ断られる）、届くまで成立には出さない。
// 売り: 持っている株のうち、ほかの売り注文に出していない分だけ出せる（株は約定したときに動かす）。
// 同じ株主が同じ銘柄に、買いと売りを同時には出せない（自分との売買で値段を動かせないように）。
// 会社は自分の会社の株を普通の注文では買えない（自社株買いは段階 6）。子会社は親の株を買えない（持ち合いの制限）。

import type { MarketCompany, MarketState } from '../market';
import { companyBusy, onDeliveryThen, payInCompany, payOutCompany } from '../credit';
import { STOCK, holdingOf, nextStockId, parentOf, stockEvent, type HolderId, type Listing, type StockOrder, type StockMarket } from './model';
import { orderUntil } from './clock';

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

/** 手数料（約定代金の 0.5%・最低 100 円。代金が 0 なら 0） */
export function feeFor(amount: number): number {
  return amount <= 0 ? 0 : Math.max(STOCK.feeMin, Math.ceil(amount * STOCK.feeRate));
}

/** 値幅の制限（前の日の最後の値段の ±15%。1 円以上） */
export function priceBand(l: Pick<Listing, 'prevClose'>): [number, number] {
  const lo = Math.max(1, Math.floor(l.prevClose * (1 - STOCK.priceBand)));
  const hi = Math.max(lo + 1, Math.ceil(l.prevClose * (1 + STOCK.priceBand)));
  return [lo, hi];
}

/** 買いで預かる額（数量 × 値段 ＋ 手数料） */
export function buyEscrow(qty: number, unit: number): number {
  return qty * unit + feeFor(qty * unit);
}

export function companyOf(m: MarketState, h: HolderId): MarketCompany | null {
  return h.startsWith('c:') ? (m.companies.find((c) => c.id === h.slice(2)) ?? null) : null;
}

export function investorOf(sm: StockMarket, h: HolderId) {
  return h.startsWith('i:') ? (sm.investors.find((iv) => iv.id === h.slice(2)) ?? null) : null;
}

/** 売りに出していない株（持ち株 − 売り注文の残り） */
export function freeShares(sm: StockMarket, l: Listing, h: HolderId): number {
  const used = sm.orders.filter((o) => o.companyId === l.companyId && o.holder === h && o.side === 'sell').reduce((a, o) => a + (o.qty - o.filled), 0);
  return holdingOf(l, h) - used;
}

export interface StockOrderInput {
  companyId: string;
  side: 'buy' | 'sell';
  /** 指値（円/株）。null は成行 */
  limit: number | null;
  qty: number;
  /** 指値の期限（1〜5 日。成行は無視） */
  days?: number;
  /** 新株の発行・自社株買い（corp.ts だけが使う。決まりは corp.ts で確かめる） */
  purpose?: 'issue' | 'buyback';
}

export type StockOrderResult = { ok: true; order: StockOrder } | { ok: false; reason: string };

/** 注文を出す（株主ごとの決まりを確かめ、お金か株を預かる） */
export function placeStockOrder(m: MarketState, holder: HolderId, input: StockOrderInput, now: number): StockOrderResult {
  const sm = m.stocks;
  if (!sm) return { ok: false, reason: '株式市場がありません' };
  const l = sm.listings[input.companyId];
  if (!l || l.delisted) return { ok: false, reason: '売買できない銘柄です' };
  if (!Number.isInteger(input.qty) || input.qty < 1 || input.qty > l.shares) return { ok: false, reason: '株数が不正です' };
  if (input.limit !== null && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 1_000_000_000)) return { ok: false, reason: '値段が不正です' };
  if (holder.startsWith('f:') || holder.startsWith('h:')) return { ok: false, reason: '創業者・創業家の株は売買しません' };
  const mine = sm.orders.filter((o) => o.holder === holder);
  if (mine.length >= STOCK.maxOpenOrders) return { ok: false, reason: `注文は ${STOCK.maxOpenOrders} 件までです` };
  if (mine.some((o) => o.companyId === l.companyId && o.side !== input.side)) return { ok: false, reason: '同じ銘柄に、買いと売りを同時には出せません（先に取り消してください）' };
  const c = companyOf(m, holder);
  if (m.stocks?.closed) return { ok: false, reason: '競争期間が終わり、株式市場は閉じました' };
  if (holder.startsWith('c:')) {
    if (!c || c.status !== 'active') return { ok: false, reason: '営業している会社だけが売買できます' };
    if (input.side === 'buy' && c.id === l.companyId && input.purpose !== 'buyback') return { ok: false, reason: '自分の会社の株は、自社株買いで買います' };
    const own = sm.listings[c.id];
    if (input.side === 'buy' && own && parentOf(own) === `c:${l.companyId}`) return { ok: false, reason: '子会社は親会社の株を買えません' };
  }
  const iv = investorOf(sm, holder);
  if (holder.startsWith('i:') && !iv) return { ok: false, reason: '投資家がいません' };
  const id = nextStockId(sm, 'o');
  const order: StockOrder = {
    id,
    seq: sm.seq,
    companyId: l.companyId,
    holder,
    side: input.side,
    limit: input.limit,
    qty: input.qty,
    filled: 0,
    escrow: 0,
    amount: 0,
    fee: 0,
    until: orderUntil(now, input.limit === null ? null : (input.days ?? 1)),
    at: now,
    state: 'open',
    ...(input.purpose ? { purpose: input.purpose } : {}),
  };
  if (input.side === 'sell') {
    if (input.purpose !== 'issue' && freeShares(sm, l, holder) < input.qty) return { ok: false, reason: `売れる株が足りません（売りに出せるのは ${Math.max(0, freeShares(sm, l, holder)).toLocaleString('ja-JP')} 株）` };
    sm.orders.push(order);
    return { ok: true, order };
  }
  const unit = input.limit ?? priceBand(l)[1];
  const need = buyEscrow(input.qty, unit);
  order.escrow = need;
  if (iv) {
    if (iv.cash < need) return { ok: false, reason: 'お金が足りません' };
    iv.cash -= need;
    iv.reserved += need;
    sm.orders.push(order);
    return { ok: true, order };
  }
  const name = m.companies.find((x) => x.id === l.companyId)?.name ?? '';
  const what = input.purpose === 'buyback' ? '自社株買い' : '株の買い注文';
  const r = payOutCompany(m, c!, need, 'stock', `${what}の預かり（${name} ${input.qty.toLocaleString('ja-JP')}株）`, `stk:${id}:esc`, `stk:${id}`, now);
  if (r === 'short') return { ok: false, reason: `お金が足りません（${yen(need)} 要ります）` };
  order.state = r === 'pending' ? 'pending' : 'open';
  sm.orders.push(order);
  return { ok: true, order };
}

/** 注文を閉じる（約定し終わった・期限切れ・取り消し）。買いの残りの預かりを返す */
export function closeStockOrder(m: MarketState, o: StockOrder, now: number): void {
  const sm = m.stocks!;
  sm.orders = sm.orders.filter((x) => x !== o);
  // 新株の発行・自社株買いは、終わったときに結果を記録する
  if (o.purpose && o.filled > 0) {
    const name = m.companies.find((x) => x.id === o.companyId)?.name ?? '';
    const avg = Math.round(o.amount / o.filled);
    const text =
      o.purpose === 'issue'
        ? `${name}が新株を ${o.filled.toLocaleString('ja-JP')}株 発行しました（平均 ${yen(avg)}・調達 ${yen(o.amount - o.fee)}）`
        : `${name}が自社株を ${o.filled.toLocaleString('ja-JP')}株 買いました（平均 ${yen(avg)}。自己株式になり、議決権・配当はありません）`;
    stockEvent(sm, { at: now, companyId: o.companyId, kind: o.purpose, text, amount: o.amount, shares: o.filled });
  }
  if (o.side !== 'buy' || o.escrow <= 0 || o.state === 'pending') return;
  const back = o.escrow;
  o.escrow = 0;
  const iv = investorOf(sm, o.holder);
  if (iv) {
    iv.reserved -= back;
    iv.cash += back;
    return;
  }
  const c = companyOf(m, o.holder);
  if (c) payInCompany(m, c, back, 'stock', '株の買い注文の預かりの返金', `stk:${o.id}:ref`, now);
}

/** 自分の注文を取り消す */
export function cancelStockOrder(m: MarketState, holder: HolderId, orderId: string, now: number): { ok: true } | { ok: false; reason: string } {
  const o = m.stocks?.orders.find((x) => x.id === orderId && x.holder === holder);
  if (!o) return { ok: false, reason: 'その注文はもうありません（成立したか、期限が切れました）' };
  closeStockOrder(m, o, now);
  return { ok: true };
}

/**
 * 営業中の端末でのお金の預かりの結果（届け物の続き）。入れば注文を成立に出す。断られれば注文を消す。
 * 注文がもうない（取り消した）のに入っていたら、返す
 */
onDeliveryThen('stk', (m, d, now) => {
  const id = d.then!.slice(4);
  const sm = m.stocks;
  const o = sm?.orders.find((x) => x.id === id);
  if (!o) {
    if (d.status === 'applied') {
      const c = m.companies.find((x) => x.id === d.companyId);
      if (c) payInCompany(m, c, -d.amount, 'stock', '取り消した株の注文の預かりの返金', `stk:${id}:late`, now);
    }
    return;
  }
  if (d.status === 'applied') {
    o.state = 'open';
    return;
  }
  sm!.orders = sm!.orders.filter((x) => x !== o);
  stockEvent(sm!, { at: now, companyId: o.companyId, kind: 'audit', text: 'お金が足りず、株の買い注文を取り消しました' });
});

/** 会社が端末で営業中か（画面の注意書きに使う） */
export function holderBusy(m: MarketState, h: HolderId): boolean {
  const c = companyOf(m, h);
  return !!c && companyBusy(c);
}
