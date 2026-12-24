// 株式の廃止（オーナーの指示 2026-12-24・精算の決まりは 2026-12-25 の回答。docs/BANK_PLAN.md 8 章）。
// 前からある市場の株を 1 回だけ精算し、預けてあったお金を返す。株のほかの仕組み（売買・上場・配当・経営権など）はなくなった。
//
//   ・買い注文と公開買付けで預けたお金は、全額をその会社に返す
//   ・株は、最後の株価で発行した会社が買い取る（お金が足りなければ、あるお金を株の割合で分ける。創業者・創業家の分は払わない）。
//     これまでの「競争期間の終了」のときと同じ決まり
//   ・株の記録は、市場のサーバーの保存の中に使わない形で残す（消さない。apps/server/src/market.ts）
// 営業中の端末がお金を出す返事をあとからしてきたとき（廃止の前に頼んだ預かり）のために、返金の続きだけは残す。

import type { Id } from './types';
import type { MarketState } from './market';
import { chargeCompany, onDeliveryThen, payInCompany } from './credit';

/** 前の版の株式の記録のうち、精算に使う所 */
export interface OldStocks {
  closed?: boolean;
  listings: Record<Id, { companyId: Id; holdings: Record<string, number>; lastPrice: number; delisted?: string }>;
  orders: { id: string; companyId: Id; holder: string; side: 'buy' | 'sell'; escrow: number; state: 'pending' | 'open' }[];
  tobs: { id: string; bidder: Id; escrow: number; state: 'pending' | 'open' }[];
}

export interface StockRetireReport {
  /** 会社に返した預かり・株の代金として会社が受け取った額・発行した会社が払った額（円） */
  refunded: number;
  received: number;
  paid: number;
}

const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const yen = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0);

/** 保存から読んだ株式の記録の形を確かめる（精算に使えなければ null） */
export function oldStocks(v: unknown): OldStocks | null {
  return obj(v) && obj(v.listings) && Array.isArray(v.orders) ? ({ ...v, tobs: Array.isArray(v.tobs) ? v.tobs : [] } as unknown as OldStocks) : null;
}

/** 株式を精算して廃止する（市場ごとに 1 回だけ。もう済んでいれば null） */
export function retireStocks(m: MarketState, old: OldStocks, now: number): StockRetireReport | null {
  if (m.stocksRetired) return null;
  m.stocksRetired = now;
  const out: StockRetireReport = { refunded: 0, received: 0, paid: 0 };
  const company = (id: Id) => m.companies.find((c) => c.id === id);
  const give = (id: Id, amount: number, memo: string, key: string): void => {
    const c = company(id);
    if (!c || c.status !== 'active' || amount <= 0) return;
    payInCompany(m, c, amount, 'stock', memo, key, now);
  };
  for (const o of old.orders) {
    if (o.side !== 'buy' || o.state === 'pending' || !o.holder.startsWith('c:')) continue;
    out.refunded += yen(o.escrow);
    give(o.holder.slice(2), yen(o.escrow), '株式の廃止: 買い注文の預かりの返金', `stk:${o.id}:ref`);
  }
  for (const t of old.tobs) {
    if (t.state === 'pending') continue;
    out.refunded += yen(t.escrow);
    give(t.bidder, yen(t.escrow), '株式の廃止: 公開買付けの預かりの返金', `tob:${t.id}:ref`);
  }
  if (!old.closed) {
    for (const l of Object.values(old.listings)) {
      const issuer = company(l.companyId);
      if (l.delisted || !issuer || issuer.status !== 'active') continue;
      const price = yen(l.lastPrice);
      const holders = Object.entries(l.holdings).filter(([h, n]) => yen(n) > 0 && h !== `f:${l.companyId}` && h !== `h:${l.companyId}`);
      const due = holders.reduce((a, [, n]) => a + n * price, 0);
      const have = Math.max(0, Math.floor(issuer.state.money));
      let paid = 0;
      for (const [h, n] of holders) {
        const amount = due <= have ? n * price : Number((BigInt(n * price) * BigInt(have)) / BigInt(due));
        paid += amount;
        if (!h.startsWith('c:')) continue;
        out.received += amount;
        give(h.slice(2), amount, `株式の廃止: ${issuer.name}の株の精算（${n.toLocaleString('ja-JP')}株）`, `exit:${l.companyId}:${h}`);
      }
      out.paid += paid;
      chargeCompany(m, issuer, paid, 'stock', '株式の廃止: 自社の株の買い取り', `exit:${l.companyId}`, now);
    }
  }
  m.decisions.push({ day: m.commonMarketDate, companyId: '', text: '株式市場を廃止し、すべての株を最後の株価で精算しました（注文で預けていたお金は返しました）' });
  return out;
}

/** 廃止の前に頼んだ預かり（株の買い注文・公開買付け）のお金を、営業中の端末があとから出した: 返す */
for (const kind of ['stk', 'tob']) {
  onDeliveryThen(kind, (m, d, now) => {
    const c = m.companies.find((x) => x.id === d.companyId);
    if (d.status === 'applied' && c) payInCompany(m, c, -d.amount, 'stock', '株式の廃止: 預かりの返金', `${d.id}:late`, now);
  });
}
/** 廃止の前に会社がいなくなり、その会社が持っていた株を発行した会社が買い取る途中だった: 代金をいなくなった会社へ */
onDeliveryThen('xb', (m, d, now) => {
  const leaver = m.companies.find((x) => x.id === d.then!.slice(3));
  if (d.status === 'applied' && leaver) payInCompany(m, leaver, -d.amount, 'stock', '持っていた株の買い取りの代金', `${d.id}:in`, now);
});
