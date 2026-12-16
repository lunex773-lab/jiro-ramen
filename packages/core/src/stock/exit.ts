// 株式（docs/STOCK_PLAN.md 3-6。オーナーの判断 2026-12-02）: 会社が市場からいなくなるとき・競争期間が終わったとき。
//
//   その会社の株:   破産は紙くず（価値 0）。引退・AI 企業の入れ替え・期間の終了は、その会社のお金で株主から最後の値段で買い取る
//                   （足りなければ、あるお金を株の割合で分ける）。創業者・創業家の分は払わない。買い取った株は自己株式
//   その会社が持つ他社の株: 発行した会社が最後の値段で買い取り、自己株式にする（お金は、いなくなる会社へ。発行した会社のお金が足りなければ、
//                   足りない分はお金なしで自己株式に）。破産のときはお金を払わず自己株式に
//   注文・公開買付け: 閉じて預かりを返す。応募は取り消す
// 期間の終了: すべての銘柄を精算し、株式市場を閉じる（もう売買しない）

import type { MarketCompany, MarketState } from '../market';
import { chargeCompany, companyBusy, onDeliveryThen, payInCompany, payOutCompany } from '../credit';
import { controllerOf, holdingOf, stockEvent, toTreasury, type HolderId, type Listing } from './model';
import { closeStockOrder, investorOf, refundNote } from './orders';
import { holderName } from './setup';
import { bookOf } from './auction';

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

/** 銘柄を精算する: 会社のお金で、創業者・創業家以外の株主から最後の値段で買い取る（足りなければ割合で）。株は自己株式に */
export function settleListing(m: MarketState, l: Listing, now: number): void {
  const sm = m.stocks!;
  const c = m.companies.find((x) => x.id === l.companyId);
  for (const o of [...sm.orders]) if (o.companyId === l.companyId) closeStockOrder(m, o, now, `売買が止まりました（${c?.name ?? ''}の株の精算・上場廃止）${refundNote(o)}`);
  const payees = (Object.entries(l.holdings) as [HolderId, number][]).filter(([h]) => h !== `f:${l.companyId}` && h !== `h:${l.companyId}`);
  const due = payees.reduce((a, [, n]) => a + n * l.lastPrice, 0);
  const have = c ? Math.max(0, c.state.money) : 0;
  const k = due > 0 ? Math.min(1, have / due) : 0;
  let paid = 0;
  for (const [h, n] of payees) {
    const amount = Math.floor(n * l.lastPrice * k);
    toTreasury(l, h, n);
    if (amount <= 0) continue;
    paid += amount;
    const iv = investorOf(sm, h);
    if (iv) {
      iv.cash += amount;
      iv.realized += amount - n * (iv.avgCost[l.companyId] ?? l.lastPrice);
      delete iv.avgCost[l.companyId];
    } else if (h.startsWith('c:')) {
      const to = m.companies.find((x) => x.id === h.slice(2));
      if (to) {
        payInCompany(m, to, amount, 'stock', `${c?.name ?? ''}の株の精算（${n.toLocaleString('ja-JP')}株）`, `exit:${l.companyId}:${h}`, now);
        const bk = bookOf(sm, to.id);
        bk.realized += amount - n * (bk.avgCost[l.companyId] ?? l.lastPrice);
        delete bk.avgCost[l.companyId];
      }
    }
  }
  // 会社のお金から引く（端末で営業中なら届け物。company-money.ts の入口を通る）
  if (c && paid > 0) chargeCompany(m, c, paid, 'stock', `株の精算（株主から買い取り）`, `exit:${l.companyId}`, now);
  l.controller = controllerOf(l);
  l.delisted = 'settled';
  stockEvent(sm, { at: now, companyId: l.companyId, kind: 'settle', text: `${c?.name ?? ''}の株を精算しました（1株 ${yen(l.lastPrice)}${k < 1 ? `・お金が足りず ${Math.round(k * 100)}% だけ` : ''}・${yen(paid)}）`, amount: paid });
}

/** 発行した会社が、いなくなる会社の持ち株を最後の値段で買い取る（営業中なら届け物。断られたらお金なし） */
function buyBackFromLeaver(m: MarketState, leaver: MarketCompany, l: Listing, now: number, pay: boolean): void {
  const sm = m.stocks!;
  const h: HolderId = `c:${leaver.id}`;
  const n = holdingOf(l, h);
  if (n <= 0) return;
  for (const o of [...sm.orders]) if (o.companyId === l.companyId && o.holder === h) closeStockOrder(m, o, now);
  toTreasury(l, h, n);
  const issuer = m.companies.find((x) => x.id === l.companyId);
  const amount = n * l.lastPrice;
  const name = issuer?.name ?? '';
  if (pay && issuer && issuer.status === 'active' && amount > 0) {
    const key = `xb:${l.companyId}:${leaver.id}`;
    // 営業中なら全額を届け物で頼む（足りなければ断られ、お金なし）。営業中でなければ、払えるだけ
    const want = companyBusy(issuer) ? amount : Math.min(amount, Math.max(0, issuer.state.money));
    if (want > 0) {
      const r = payOutCompany(m, issuer, want, 'stock', `${leaver.name}が持っていた自社株の買い取り（${n.toLocaleString('ja-JP')}株）`, key, `xb:${leaver.id}`, now);
      if (r === 'paid') payInCompany(m, leaver, want, 'stock', `${name}の株の買い取りの代金`, `${key}:in`, now);
    }
  }
  delete bookOf(sm, leaver.id).avgCost[l.companyId];
  stockEvent(sm, { at: now, companyId: l.companyId, kind: 'settle', text: `${leaver.name}が持っていた${name}の株 ${n.toLocaleString('ja-JP')}株は、${name}の自己株式になりました${pay ? `（1株 ${yen(l.lastPrice)}で買い取り）` : ''}` });
}

/** 営業中の発行した会社が、買い取りのお金を出した → いなくなる会社へ */
onDeliveryThen('xb', (m, d, now) => {
  if (d.status !== 'applied') return;
  const leaver = m.companies.find((x) => x.id === d.then!.slice(3));
  if (leaver) payInCompany(m, leaver, -d.amount, 'stock', '持っていた株の買い取りの代金', `${d.id}:in`, now);
});

/** 会社が市場からいなくなる（破産・引退・AI 企業の入れ替え） */
export function stockExit(m: MarketState, c: MarketCompany, now: number, why: 'bankrupt' | 'retire' | 'replace'): void {
  const sm = m.stocks;
  if (!sm) return;
  // 注文・公開買付け・応募・承認待ち
  for (const o of [...sm.orders]) if (o.holder === `c:${c.id}`) closeStockOrder(m, o, now);
  for (const t of [...sm.tobs]) {
    if (t.bidder === c.id) {
      sm.tobs = sm.tobs.filter((x) => x !== t);
      if (t.state === 'open') payInCompany(m, c, t.escrow, 'stock', '公開買付けの預かりの返金', `tob:${t.id}:ref`, now);
    } else delete t.tenders[`c:${c.id}`];
  }
  sm.approvals = sm.approvals.filter((a) => a.companyId !== c.id);
  // 持っている他社の株
  for (const l of Object.values(sm.listings)) if (l.companyId !== c.id && !l.delisted) buyBackFromLeaver(m, c, l, now, why !== 'bankrupt');
  // その会社の株
  const own = sm.listings[c.id];
  if (own && !own.delisted) {
    if (why === 'bankrupt') {
      for (const o of [...sm.orders]) if (o.companyId === c.id) closeStockOrder(m, o, now, `売買が止まりました（${c.name}が破産して上場廃止）${refundNote(o)}`);
      own.delisted = 'bankrupt';
      stockEvent(sm, { at: now, companyId: c.id, kind: 'delist', text: `${c.name}が破産し、株の価値は 0 になりました` });
    } else settleListing(m, own, now);
  }
}

/** 競争期間が終わった: すべての銘柄を精算し、株式市場を閉じる（一度だけ） */
export function closeStockMarket(m: MarketState, now: number): boolean {
  const sm = m.stocks;
  if (!sm || sm.closed) return false;
  for (const t of [...sm.tobs]) {
    const b = m.companies.find((x) => x.id === t.bidder);
    if (b && t.state === 'open') payInCompany(m, b, t.escrow, 'stock', '公開買付けの預かりの返金', `tob:${t.id}:ref`, now);
  }
  sm.tobs = [];
  sm.approvals = [];
  for (const o of [...sm.orders]) closeStockOrder(m, o, now, `競争期間が終わり、株式市場が閉じました${refundNote(o)}`);
  for (const l of Object.values(sm.listings)) if (!l.delisted) settleListing(m, l, now);
  sm.closed = true;
  stockEvent(sm, { at: now, companyId: '', kind: 'settle', text: '競争期間が終わり、すべての株を精算して株式市場を閉じました' });
  return true;
}

export function exitHolderName(m: MarketState, h: HolderId): string {
  return holderName(m, h);
}
