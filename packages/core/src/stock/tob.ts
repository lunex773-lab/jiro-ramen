// 株式（docs/STOCK_PLAN.md 4 章 L。設計書 11-2）: 公開買付け（TOB）。
//
// - 買う会社が、対象・買付価格（最後の値段の 1.1 倍以上）・株数・期間（1〜3 日の 21 時の成立まで）を決め、お金を全部預ける
//   （端末で営業中なら届け物で預かり、届くまで応募を受け付けない）。1 つの会社に同時に 1 つまで。出したあとは取り消せない
// - 株を持つプレイヤーの会社は、画面で応募する（締めるまで変えられる）。AI の投資家は締めるときに、自分が妥当と思う値段より高ければ応募する。
//   AI 企業の創業家は理論株価の 1.3 倍以上なら応募する。創業者（プレイヤー本人）の株は動かない
// - 締める（その時刻の成立のとき）: 応募が株数を超えれば、応募の割合で按分する（端数は大きい方から 1 株ずつ）。株を動かし、売り手に代金（手数料を引く）を払い、
//   残りの預かりを返す。経営権を計算し直す。同じ TOB は二度締めない（締めたら一覧から消す）
// - 子会社は親会社の株を買えない（TOB も）。自分の会社には出せない

import type { MarketCompany, MarketState } from '../market';
import { payInCompany, payOutCompany, onDeliveryThen } from '../credit';
import { STOCK, holdingOf, moveShares, nextStockId, parentOf, stockEvent, votingShares, type HolderId, type StockMarket, type TakeoverOffer } from './model';
import { feeFor, freeShares, investorOf } from './orders';
import { orderUntil } from './clock';
import { holderName } from './setup';
import { bookOf } from './auction';

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;
type Ok = { ok: true; text: string } | { ok: false; reason: string };

export function tobMinPrice(lastPrice: number): number {
  return Math.ceil(lastPrice * STOCK.tobMinPremium);
}

/** 公開買付けを出す */
export function launchTob(m: MarketState, me: MarketCompany, companyId: string, price: number, qty: number, days: number, now: number): Ok {
  const sm = m.stocks;
  const l = sm?.listings[companyId];
  if (!sm || !l || l.delisted || sm.closed) return { ok: false, reason: '買い付けられない会社です' };
  if (companyId === me.id) return { ok: false, reason: '自分の会社には出せません（自社株買いを使います）' };
  const mine = sm.listings[me.id];
  if (mine && parentOf(mine) === `c:${companyId}`) return { ok: false, reason: '子会社は親会社の株を買えません' };
  if (sm.tobs.some((t) => t.companyId === companyId)) return { ok: false, reason: 'この会社にはもう公開買付けが出ています' };
  if (sm.tobs.some((t) => t.bidder === me.id)) return { ok: false, reason: '公開買付けは同時に 1 つまでです' };
  if (!Number.isInteger(price) || price < tobMinPrice(l.lastPrice)) return { ok: false, reason: `買付価格は最後の値段の 1.1 倍（${yen(tobMinPrice(l.lastPrice))}）以上です` };
  const held = holdingOf(l, `c:${me.id}`);
  if (!Number.isInteger(qty) || qty < 1 || qty > votingShares(l) - held) return { ok: false, reason: '株数が不正です' };
  const d = Math.max(1, Math.min(STOCK.tobMaxDays, Math.floor(days)));
  const id = nextStockId(sm, 'b');
  const escrow = qty * price + feeFor(qty * price);
  const name = m.companies.find((c) => c.id === companyId)?.name ?? '';
  const r = payOutCompany(m, me, escrow, 'stock', `公開買付けの預かり（${name} ${qty.toLocaleString('ja-JP')}株 × ${yen(price)}）`, `tob:${id}:esc`, `tob:${id}`, now);
  if (r === 'short') return { ok: false, reason: `お金が足りません（${yen(escrow)} 要ります）` };
  const t: TakeoverOffer = { id, bidder: me.id, companyId, price, qty, until: orderUntil(now, d), at: now, escrow, state: r === 'pending' ? 'pending' : 'open', tenders: {} };
  sm.tobs.push(t);
  stockEvent(sm, { at: now, companyId, kind: 'tob', text: `${me.name}が${name}の株の公開買付けを出しました（1株 ${yen(price)}・${qty.toLocaleString('ja-JP')}株まで・${d}日間）` });
  m.decisions.push({ day: m.commonMarketDate, companyId, text: `${me.name}が${name}に公開買付け（1株 ${yen(price)}）` });
  return { ok: true, text: `公開買付けを出しました（${d}日目の 21 時に締めます）` };
}

/** 営業中の端末でのお金の預かりの結果 */
onDeliveryThen('tob', (m, d, now) => {
  const sm = m.stocks;
  const t = sm?.tobs.find((x) => x.id === d.then!.slice(4));
  if (!t) {
    if (d.status === 'applied') {
      const c = m.companies.find((x) => x.id === d.companyId);
      if (c) payInCompany(m, c, -d.amount, 'stock', '公開買付けの預かりの返金', `${d.id}:late`, now);
    }
    return;
  }
  if (d.status === 'applied') t.state = 'open';
  else {
    sm!.tobs = sm!.tobs.filter((x) => x !== t);
    stockEvent(sm!, { at: now, companyId: t.companyId, kind: 'tob', text: 'お金が足りず、公開買付けを取り消しました' });
  }
});

/** プレイヤーの会社が応募する（株数。0 で応募をやめる）。売り注文に出していない株だけ */
export function tenderTob(m: MarketState, me: MarketCompany, tobId: string, qty: number): Ok {
  const sm = m.stocks;
  const t = sm?.tobs.find((x) => x.id === tobId);
  if (!sm || !t || t.state !== 'open') return { ok: false, reason: 'その公開買付けは受け付けていません' };
  if (t.bidder === me.id) return { ok: false, reason: '自分の公開買付けには応募できません' };
  const l = sm.listings[t.companyId]!;
  const h: HolderId = `c:${me.id}`;
  if (!Number.isInteger(qty) || qty < 0 || qty > freeShares(sm, l, h)) return { ok: false, reason: `応募できるのは売り注文に出していない株（${Math.max(0, freeShares(sm, l, h)).toLocaleString('ja-JP')}株）までです` };
  if (qty === 0) delete t.tenders[h];
  else t.tenders[h] = qty;
  return { ok: true, text: qty === 0 ? '応募をやめました' : `${qty.toLocaleString('ja-JP')}株を応募しました（締めるときに、応募が多ければ按分します）` };
}

/** AI の株主が応募するか（締めるときに決める） */
function aiTenders(m: MarketState, sm: StockMarket, t: TakeoverOffer): void {
  const l = sm.listings[t.companyId]!;
  for (const [h, n] of Object.entries(l.holdings) as [HolderId, number][]) {
    if (h.startsWith('h:') && t.price >= l.theoretical * STOCK.tobFamilyPremium) t.tenders[h] = n;
    const iv = investorOf(sm, h);
    if (iv) {
      // 妥当と思う値段（理論株価）より高ければ、売りに出していない株を全部応募する
      const free = freeShares(sm, l, h);
      if (free > 0 && t.price > l.theoretical) t.tenders[h] = free;
    }
  }
}

/** 締める時刻が来た公開買付けを締める（成立の時刻に呼ぶ） */
export function settleTobs(m: MarketState, at: number, now: number): string[] {
  const sm = m.stocks;
  if (!sm) return [];
  const done: string[] = [];
  for (const t of [...sm.tobs]) {
    if (t.until > at) continue;
    sm.tobs = sm.tobs.filter((x) => x !== t);
    const bidder = m.companies.find((c) => c.id === t.bidder);
    const l = sm.listings[t.companyId];
    const name = m.companies.find((c) => c.id === t.companyId)?.name ?? '';
    if (t.state === 'pending') continue;
    if (!bidder || bidder.status !== 'active' || !l || l.delisted) {
      if (bidder) payInCompany(m, bidder, t.escrow, 'stock', '公開買付けの預かりの返金', `tob:${t.id}:ref`, now);
      continue;
    }
    aiTenders(m, sm, t);
    // 応募のうち、今も持っている（売り注文に出していない）株だけ
    const offers = (Object.entries(t.tenders) as [HolderId, number][]).map(([h, n]) => [h, Math.min(n, freeShares(sm, l, h))] as const).filter(([, n]) => n > 0);
    const total = offers.reduce((a, [, n]) => a + n, 0);
    const take = Math.min(total, t.qty);
    const alloc = new Map<HolderId, number>();
    if (total > 0) {
      const raw = offers.map(([h, n]) => [h, (n * take) / total] as const);
      for (const [h, x] of raw) alloc.set(h, Math.floor(x));
      let left = take - [...alloc.values()].reduce((a, b) => a + b, 0);
      for (const [h] of [...raw].sort((a, b) => b[1] - Math.floor(b[1]) - (a[1] - Math.floor(a[1])))) {
        if (left <= 0) break;
        alloc.set(h, alloc.get(h)! + 1);
        left--;
      }
    }
    let bought = 0;
    for (const [h, n] of alloc) {
      if (n <= 0) continue;
      moveShares(l, h, `c:${bidder.id}`, n);
      bought += n;
      const amount = n * t.price;
      const fee = Math.min(feeFor(amount), amount);
      const net = amount - fee;
      const iv = investorOf(sm, h);
      if (iv) {
        iv.cash += net;
        iv.realized += Math.round((t.price - (iv.avgCost[t.companyId] ?? t.price)) * n) - fee;
        if (holdingOf(l, h) === 0) delete iv.avgCost[t.companyId];
      } else if (h.startsWith('c:')) {
        const c = m.companies.find((x) => x.id === h.slice(2));
        if (c) {
          payInCompany(m, c, net, 'stock', `公開買付けへの応募の代金（${name} ${n.toLocaleString('ja-JP')}株 × ${yen(t.price)}）`, `tob:${t.id}:${h}`, now);
          const bk = bookOf(sm, c.id);
          bk.realized += Math.round((t.price - (bk.avgCost[t.companyId] ?? t.price)) * n) - fee;
          if (holdingOf(l, h) === 0) delete bk.avgCost[t.companyId];
        }
      }
      sm.trades.push({ id: nextStockId(sm, 't'), at, companyId: t.companyId, price: t.price, qty: n, buyer: `c:${bidder.id}`, seller: h });
    }
    if (sm.trades.length > STOCK.keepTrades) sm.trades.splice(0, sm.trades.length - STOCK.keepTrades);
    const cost = bought * t.price + (bought > 0 ? feeFor(bought * t.price) : 0);
    if (bought > 0) {
      const bk = bookOf(sm, bidder.id);
      const held = holdingOf(l, `c:${bidder.id}`) - bought;
      const avg = bk.avgCost[t.companyId] ?? t.price;
      bk.avgCost[t.companyId] = Math.round((held * avg + cost) / Math.max(1, held + bought));
      bk.trades += 1;
    }
    const back = t.escrow - cost;
    if (back > 0) payInCompany(m, bidder, back, 'stock', '公開買付けの預かりの返金', `tob:${t.id}:ref`, now);
    const text = bought > 0 ? `${bidder.name}の${name}への公開買付けが締まり、${bought.toLocaleString('ja-JP')}株を 1株 ${yen(t.price)} で買いました（応募 ${total.toLocaleString('ja-JP')}株）` : `${bidder.name}の${name}への公開買付けは、応募がなく終わりました`;
    stockEvent(sm, { at: now, companyId: t.companyId, kind: 'tob', text, amount: bought * t.price, shares: bought });
    m.decisions.push({ day: m.commonMarketDate, companyId: t.companyId, text });
    done.push(t.id);
  }
  return done;
}

/** 応募の様子（画面）: 自分が応募できる株数と、今の応募 */
export function tobHolderName(m: MarketState, h: HolderId): string {
  return holderName(m, h);
}
