// 株式（docs/STOCK_PLAN.md 5-4）: 売買をまとめて成立させる（板寄せ）。日本時間の 9・12・15・18・21 時。
//
// 1. その日のはじめの成立なら、前の日の最後の値段を値幅の基準にする
// 2. 期限の過ぎた注文を閉じる（買いの預かりを返す）
// 3. 銘柄ごとに、いちばん多く成立する値段を探す（同じなら買いと売りの差が小さい方 → 前の値段に近い方 → 安い方）。値幅の外では成立しない
// 4. 値段の良い順、同じ値段は受け付けた順に数量を割り当てる（部分約定あり）。株を動かし、お金を精算する（手数料を引く）
// 5. 経営権を計算し直し、変わっていれば記録する。日足を書き換える。成立しなかった銘柄は、厚い買い（売り）があれば気配で値段を動かす
// 6. この成立までの注文（成行・その日まで）を閉じる
// 同じ成立の時刻は二度しない（lastAuctionAt）。サーバーの 1 回の処理（トランザクション）の中で行うので、途中で失敗したら何も変わらない。

import type { MarketState } from '../market';
import { jstDateKey } from '../jst';
import { payInCompany } from '../credit';
import { STOCK, controllerOf, holdingOf, issueTo, moveShares, nextStockId, stockEvent, toTreasury, type HolderId, type Listing, type StockBook, type StockOrder, type StockMarket, type Trade } from './model';
import { investorsDecide, marketLive } from './investors';
import { settleTobs } from './tob';
import { aiParentPolicy, expireApprovals } from './corp';
import { closeStockOrder, companyOf, expiryReason, feeFor, investorOf, priceBand } from './orders';
import { latestAuctionAt } from './clock';
import { holderName } from './setup';

export interface AuctionReport {
  at: number;
  /** 成立した銘柄ごとの値段と株数 */
  prints: { companyId: string; price: number; qty: number }[];
  /** 経営権が移った銘柄 */
  controlChanges: { companyId: string; from: HolderId | null; to: HolderId | null }[];
  /** 取った手数料の合計（市場の外へ消えるお金。監査用） */
  fees: number;
}

/** 新しい日本時間の日なら、今の値段を値幅の基準にする（0時の同期と、その日のはじめの成立のどちらでも。二度目は何もしない） */
export function rollStockDay(sm: StockMarket, now: number): void {
  const day = jstDateKey(now);
  if (sm.closeDay === day) return;
  for (const l of Object.values(sm.listings)) l.prevClose = l.lastPrice;
  sm.closeDay = day;
}

/** 成立させる時刻が来ているか（来ていればその時刻） */
export function dueAuction(sm: StockMarket | undefined, now: number): number | null {
  if (!sm) return null;
  const t = latestAuctionAt(now);
  return t !== null && t > sm.lastAuctionAt ? t : null;
}

/** 売買をまとめて成立させる（時刻が来ていなければ null）。investors: false で AI の投資家を動かさない（試験用） */
export function runAuction(m: MarketState, now: number, opts: { investors?: boolean } = {}): AuctionReport | null {
  const sm = m.stocks;
  const at = dueAuction(sm, now);
  if (!sm || at === null) return null;
  rollStockDay(sm, at);
  const report: AuctionReport = { at, prints: [], controlChanges: [], fees: 0 };
  for (const o of [...sm.orders]) {
    const l = sm.listings[o.companyId];
    if (o.until < at || !l || l.delisted) closeStockOrder(m, o, now, expiryReason(o, l));
  }
  // 締める時刻の公開買付け（AI の株主はここで応募を決める）・期限の過ぎた新株の承認待ち
  settleTobs(m, at, now);
  expireApprovals(m, now);
  // AI の投資家が注文を出し直す（市場が動いているときだけ）
  if (opts.investors !== false && marketLive(m, now)) investorsDecide(m, at);
  for (const l of Object.values(sm.listings)) {
    if (l.delisted) continue;
    const print = matchListing(m, sm, l, at, now);
    if (print) {
      report.prints.push({ companyId: print.companyId, price: print.price, qty: print.qty });
      report.fees += print.fees;
    }
    const ctrl = controllerOf(l);
    if (ctrl !== l.controller) {
      report.controlChanges.push({ companyId: l.companyId, from: l.controller, to: ctrl });
      recordControl(m, sm, l, ctrl, now);
    }
  }
  // 成立し終わった注文は黙って閉じる。期限の来た注文（成行・その日まで）は、成立しなかった・一部だけの理由を残す
  for (const o of [...sm.orders]) {
    if (o.filled >= o.qty) closeStockOrder(m, o, now);
    else if (o.until <= at) closeStockOrder(m, o, now, expiryReason(o, sm.listings[o.companyId]));
  }
  sm.lastAuctionAt = at;
  return report;
}

function recordControl(m: MarketState, sm: StockMarket, l: Listing, to: HolderId | null, now: number): void {
  const from = l.controller;
  l.controller = to;
  const name = m.companies.find((c) => c.id === l.companyId)?.name ?? '';
  const independent = (h: HolderId | null) => !h || h === `f:${l.companyId}` || h === `h:${l.companyId}`;
  let text: string;
  if (!independent(to)) text = `${holderName(m, to!)}が${name}の株の 50% を超えて持ち、${name}は子会社になりました`;
  else if (!independent(from)) text = `${holderName(m, from!)}の持ち株が 50% 以下になり、${name}は独立しました`;
  else text = to ? `${holderName(m, to)}が${name}の経営権を持ちました` : `${name}の株の 50% を超えて持つ者はいなくなりました`;
  aiParentPolicy(l);
  stockEvent(sm, { at: now, companyId: l.companyId, kind: 'control', text });
  m.decisions.push({ day: m.commonMarketDate, companyId: l.companyId, text });
  if (m.decisions.length > 300) m.decisions.splice(0, m.decisions.length - 300);
}

/** 買いの、預かっているお金で払える 1 株の値段の上限 */
function affordable(o: StockOrder): number {
  const rem = o.qty - o.filled;
  if (rem <= 0) return 0;
  // 残りを P で買うと、代金 rem×P と手数料の増え分 feeFor(累計＋rem×P) − 払った手数料。
  // 手数料が最低額のときと割合のときの両方を満たす P（式で出し、端数のずれを数回だけ確かめる）
  const E = o.escrow + o.fee;
  const p1 = Math.floor((E - STOCK.feeMin) / rem);
  const p2 = Math.floor((E - o.amount * STOCK.feeRate - 1) / (rem * (1 + STOCK.feeRate)));
  // 式は端数で 1 円ほど低く出ることがあるので、少し高めから正確な式で確かめて下げる
  let p = Math.max(0, Math.min(p1, p2 + 2));
  for (let k = 0; k < 6 && p > 0 && rem * p + feeFor(o.amount + rem * p) - o.fee > o.escrow; k++) p--;
  return p;
}

interface Side {
  o: StockOrder;
  /** 成立に使う値段（買いは上限、売りは下限） */
  px: number;
  rem: number;
}

/** 1 つの銘柄の板寄せ。成立すれば値段と株数 */
function matchListing(m: MarketState, sm: StockMarket, l: Listing, at: number, now: number): { companyId: string; price: number; qty: number; fees: number } | null {
  const [lo, hi] = priceBand(l);
  const buys: Side[] = [];
  const sells: Side[] = [];
  for (const o of sm.orders) {
    // この成立の時刻より後に出した注文は出さない（注文がない間は成立を飛ばすので、遅れて前の時刻の成立をすることがある）
    if (o.companyId !== l.companyId || o.state !== 'open' || o.at > at) continue;
    const rem = o.qty - o.filled;
    if (rem <= 0) continue;
    if (o.side === 'buy') {
      const px = Math.min(o.limit ?? hi, hi, affordable(o));
      if (px >= lo) buys.push({ o, px, rem });
    } else {
      // 売れる株（念のため持ち株で抑える。新株の発行は、まだない株を作って売る）
      const have = o.purpose === 'issue' ? rem : holdingOf(l, o.holder);
      const r = Math.min(rem, have);
      const px = Math.max(o.limit ?? lo, lo);
      if (r > 0 && px <= hi) sells.push({ o, px, rem: r });
    }
  }
  const quoteMove = () => quote(l, buys, sells, lo, hi);
  if (buys.length === 0 || sells.length === 0) {
    quoteMove();
    return null;
  }
  // 成立する値段の候補: 注文の値段と、値幅の端と、前の値段
  const last = Math.min(hi, Math.max(lo, l.lastPrice));
  const cands = new Set<number>([lo, hi, last]);
  for (const s of [...buys, ...sells]) if (s.px >= lo && s.px <= hi) cands.add(s.px);
  let best: { p: number; v: number; imb: number } | null = null;
  for (const p of cands) {
    const d = buys.filter((b) => b.px >= p).reduce((a, b) => a + b.rem, 0);
    const s = sells.filter((x) => x.px <= p).reduce((a, x) => a + x.rem, 0);
    const v = Math.min(d, s);
    if (v <= 0) continue;
    const imb = Math.abs(d - s);
    if (!best || v > best.v || (v === best.v && (imb < best.imb || (imb === best.imb && (Math.abs(p - last) < Math.abs(best.p - last) || (Math.abs(p - last) === Math.abs(best.p - last) && p < best.p)))))) best = { p, v, imb };
  }
  if (!best) {
    quoteMove();
    return null;
  }
  const P = best.p;
  const bq = buys.filter((b) => b.px >= P).sort((a, b) => b.px - a.px || a.o.seq - b.o.seq);
  const sq = sells.filter((s) => s.px <= P).sort((a, b) => a.px - b.px || a.o.seq - b.o.seq);
  // 割り当て（値段の良い順、同じ値段は受け付けた順）
  const fills = new Map<StockOrder, number>();
  const trades: Trade[] = [];
  let left = best.v;
  let i = 0;
  let j = 0;
  while (left > 0 && i < bq.length && j < sq.length) {
    const b = bq[i]!;
    const s = sq[j]!;
    const q = Math.min(left, b.rem, s.rem);
    if (s.o.purpose === 'issue') issueTo(l, b.o.holder, q);
    else moveShares(l, s.o.holder, b.o.holder, q);
    // 自社株買い: 買った株は自己株式（議決権・配当なし）
    if (b.o.purpose === 'buyback') toTreasury(l, b.o.holder, q);
    trades.push({ id: nextStockId(sm, 't'), at, companyId: l.companyId, price: P, qty: q, buyer: b.o.holder, seller: s.o.holder });
    fills.set(b.o, (fills.get(b.o) ?? 0) + q);
    fills.set(s.o, (fills.get(s.o) ?? 0) + q);
    b.rem -= q;
    s.rem -= q;
    left -= q;
    if (b.rem === 0) i++;
    if (s.rem === 0) j++;
  }
  const name = m.companies.find((c) => c.id === l.companyId)?.name ?? '';
  let fees = 0;
  for (const [o, q] of fills) fees += settle(m, sm, o, q, P, at, now, name);
  sm.trades.push(...trades);
  if (sm.trades.length > STOCK.keepTrades) sm.trades.splice(0, sm.trades.length - STOCK.keepTrades);
  const qty = best.v;
  l.lastPrice = P;
  candle(sm, l.companyId, at, P, qty);
  return { companyId: l.companyId, price: P, qty, fees };
}

/**
 * 成立しなかったときの気配（実際の取引所の「買い気配・売り気配」）: 今の値段より高い買いが一定の量（議決権のある株の 0.5% 以上）
 * あれば、その値段（値幅の上限まで）へ上げる。今の値段より安い売りが一定の量あれば下げる。
 * 売る人がいないまま値段が止まり、理論株価に追いつかないことを防ぐ（1 日に動けるのは値幅の ±15% まで）
 */
function quote(l: Listing, buys: Side[], sells: Side[], lo: number, hi: number): void {
  const minQty = Math.max(1, Math.ceil((l.shares - l.treasury) * 0.005));
  const P = l.lastPrice;
  // 高い順に積んで、量が届いた値段
  const bid = (() => {
    let q = 0;
    for (const b of [...buys].sort((a, b) => b.px - a.px)) {
      q += b.rem;
      if (q >= minQty) return b.px;
    }
    return null;
  })();
  if (bid !== null && bid > P) {
    l.lastPrice = Math.min(hi, bid);
    return;
  }
  const ask = (() => {
    let q = 0;
    for (const s of [...sells].sort((a, b) => a.px - b.px)) {
      q += s.rem;
      if (q >= minQty) return s.px;
    }
    return null;
  })();
  if (ask !== null && ask < P) l.lastPrice = Math.max(lo, ask);
}

/** 約定した注文のお金を精算する（手数料は注文ごとに「累計の代金の 0.5%・最低 100 円」になるよう、増えた分だけ取る） */
function settle(m: MarketState, sm: StockMarket, o: StockOrder, q: number, P: number, at: number, now: number, name: string): number {
  const amt = q * P;
  o.filled += q;
  o.amount += amt;
  const total = feeFor(o.amount);
  const iv = investorOf(sm, o.holder);
  if (o.side === 'buy') {
    const fee = total - o.fee;
    o.fee = total;
    o.escrow -= amt + fee;
    const held = holdingOf(sm.listings[o.companyId]!, o.holder) - q;
    if (iv) {
      iv.reserved -= amt + fee;
      const avg = iv.avgCost[o.companyId] ?? P;
      iv.avgCost[o.companyId] = Math.round((held * avg + amt) / Math.max(1, held + q));
      iv.trades += 1;
    }
    const bc = o.purpose === 'buyback' ? null : companyOf(m, o.holder);
    if (bc) {
      const bk = bookOf(sm, bc.id);
      const avg = bk.avgCost[o.companyId] ?? P;
      bk.avgCost[o.companyId] = Math.round((held * avg + amt + fee) / Math.max(1, held + q));
      bk.trades += 1;
    }
    return fee;
  }
  // 売り: 代金から手数料を引いて渡す（手数料が代金を超えるときは代金まで）
  const fee = Math.min(total - o.fee, amt);
  o.fee += fee;
  const net = amt - fee;
  if (iv) {
    iv.cash += net;
    iv.realized += Math.round((P - (iv.avgCost[o.companyId] ?? P)) * q) - fee;
    iv.trades += 1;
    if (holdingOf(sm.listings[o.companyId]!, o.holder) === 0) delete iv.avgCost[o.companyId];
    return fee;
  }
  const c = companyOf(m, o.holder);
  if (c && o.purpose === 'issue') {
    // 新株の代金は会社へ（手数料を引いた額）
    if (net > 0) payInCompany(m, c, net, 'shareIssue', `新株の代金（${q.toLocaleString('ja-JP')}株 × ¥${P.toLocaleString('ja-JP')}）`, `stk:${o.id}:${at}`, now);
    return fee;
  }
  if (c) {
    const bk = bookOf(sm, c.id);
    bk.realized += Math.round((P - (bk.avgCost[o.companyId] ?? P)) * q) - fee;
    bk.trades += 1;
    if (holdingOf(sm.listings[o.companyId]!, o.holder) === 0) delete bk.avgCost[o.companyId];
  }
  if (c && net > 0) payInCompany(m, c, net, 'stock', `株の売却代金（${name} ${q.toLocaleString('ja-JP')}株 × ¥${P.toLocaleString('ja-JP')}）`, `stk:${o.id}:${at}`, now);
  return fee;
}

/** 会社の株の成績（なければ作る） */
export function bookOf(sm: StockMarket, companyId: string): StockBook {
  return (sm.books[companyId] ??= { avgCost: {}, realized: 0, dividends: 0, trades: 0 });
}

/** 日足（日本時間の日ごとの始値・高値・安値・終値・出来高）を書き換える */
function candle(sm: StockMarket, companyId: string, at: number, price: number, qty: number): void {
  const list = (sm.candles[companyId] ??= []);
  const day = jstDateKey(at);
  const last = list[list.length - 1];
  if (last && last[0] === day) {
    last[2] = Math.max(last[2], price);
    last[3] = Math.min(last[3], price);
    last[4] = price;
    last[5] += qty;
  } else list.push([day, price, price, price, price, qty]);
  if (list.length > STOCK.keepCandleDays) list.splice(0, list.length - STOCK.keepCandleDays);
}
