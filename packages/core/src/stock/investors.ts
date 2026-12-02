// 株式（docs/STOCK_PLAN.md 4 章 J・K。設計書 6 章）: AI の投資家 7 人の判断。成立の時刻の直前に、銘柄ごとに買う・売る・待つを決めて注文する。
//
// - 判断は決まった計算（LLM は使わない）。乱数は市場の種・投資家・成立の時刻から作るので、同じ状況なら同じ判断（サーバーを再起動しても同じ）
// - 種類ごとに「この値段なら妥当」と思う値段（妥当な値段）の見方が違う。全員が同じ時に同じ株を買わない
//     安定型: 黒字・配当のある会社。理論株価の近く
//     成長型: 売上が伸びている会社。伸びの分だけ高く見る
//     短期型: 値動き（直近の終値の勢い）に乗る。少し上がると売る
//     割安株型: 理論株価より 2 割以上安ければ買い、1 割高くなれば売る
//     大口投資家: 割安で黒字の会社を大きく買い集める（50% を超えれば子会社にする）。高すぎると少しずつ売る（取り戻す機会）
//     ハイリスク型: 始めたばかり・赤字の会社も安ければ買う。大きく上がれば売る
//     長期保有型: 黒字の会社を持ち続ける。理論株価の 2 倍を超えるか、赤字が続くと売る
// - 損切り（平均取得価格から stopLoss 下がる）・利益確定（takeProfit 上がる）は全員
// - お金は有限で補充しない（承認のあとの判断）。1 回に使うのはお金の一部だけ。注文はその日の 21 時まで（毎回、前の注文は取り消して出し直す）
// - 小さすぎる注文は出さない（手数料の最低 100 円が割に合わない）

import type { MarketCompany, MarketState } from '../market';
import { jstDateKey } from '../jst';
import { STOCK, holdingOf, parentOf, type AiInvestor, type HolderId, type Listing, type StockMarket } from './model';
import { annualProfit, earningsConfidence, salesGrowth } from './value';
import { closeStockOrder, freeShares, placeStockOrder, priceBand } from './orders';

/** 決まった乱数（xorshift。同じ種なら同じ列） */
function seeded(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

/** AI の投資家が注文する 1 回の最低の代金（手数料の最低額が 0.5% になる額） */
export const MIN_TICKET = 20_000;

/** 直近の終値（日足）の勢い（3 日前の終値からの変化。日足が足りなければ 0） */
function momentum(sm: StockMarket, l: Listing): number {
  const cs = sm.candles[l.companyId] ?? [];
  if (cs.length < 2) return 0;
  const past = cs[Math.max(0, cs.length - 4)]![4];
  return past > 0 ? l.lastPrice / past - 1 : 0;
}

/**
 * 投資家ごと・会社ごとの見方（強気・弱気）: 理論株価を 0.8〜1.25 倍に見る。日本時間の週ごとに入れ替わる。
 * 全員が同じ値段を妥当と思うと、売る人がいなくて約定しない（買い気配で値段が上がるだけ）ので、見方をばらつかせる
 */
function opinion(m: MarketState, iv: AiInvestor, companyId: string, at: number): number {
  const week = Math.floor((at + 9 * 3_600_000 + 3 * 86_400_000) / (7 * 86_400_000));
  let h = (m.seed ^ Math.imul(week + 1, 2246822519)) >>> 0;
  for (const ch of `${iv.id}:${companyId}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 3266489917) >>> 0;
  return 0.8 + 0.45 * ((h >>> 0) / 4294967296);
}

/** 種類ごとに持ちたい現金の割合（下回れば少し売り、大きく上回れば買い増す） */
const TARGET_CASH: Record<AiInvestor['kind'], number> = { stable: 0.3, growth: 0.15, short: 0.5, value: 0.35, whale: 0.2, risky: 0.1, long: 0.15 };

interface Signal {
  /** 妥当と思う値段（円/株）。0 は「この会社はいらない」 */
  fair: number;
  /** 買いたい強さ（0〜1）・売りたい強さ（0〜1） */
  buy: number;
  sell: number;
  why: string;
}

function signal(iv: AiInvestor, m: MarketState, sm: StockMarket, l: Listing, c: MarketCompany, rnd: () => number, at: number): Signal {
  const T = Math.round(l.theoretical * opinion(m, iv, l.companyId, at));
  const P = l.lastPrice;
  const annual = annualProfit(c);
  const growth = salesGrowth(c);
  const young = earningsConfidence(c) < 1;
  const profitable = annual > 0;
  const mom = momentum(sm, l);
  const noise = 0.97 + rnd() * 0.06;
  switch (iv.kind) {
    case 'stable': {
      if (!profitable) return { fair: 0, buy: 0, sell: 0.6, why: '赤字なので手放す' };
      const fair = T * (0.92 + 0.25 * (l.dividendRate / 0.7)) * noise;
      return { fair, buy: P < fair * 0.95 ? 0.5 : 0, sell: P > fair * 1.15 ? 0.5 : 0, why: '黒字で安定している' };
    }
    case 'growth': {
      const fair = T * (1 + iv.growthPref * Math.max(0, growth) * 2) * noise;
      if (growth < -0.05) return { fair: 0, buy: 0, sell: 0.5, why: '売上が落ちている' };
      return { fair, buy: growth > 0.05 && P < fair ? 0.6 : 0, sell: P > fair * 1.2 ? 0.4 : 0, why: `売上の伸び ${(growth * 100).toFixed(0)}%` };
    }
    case 'short': {
      const fair = P * (1 + Math.max(-0.1, Math.min(0.1, mom))) * noise;
      if (mom > 0.03 && P < T * 1.5) return { fair: P * 1.04, buy: 0.7, sell: 0, why: '値上がりの勢いに乗る' };
      if (mom < -0.03) return { fair, buy: 0, sell: 0.7, why: '値下がりの勢い' };
      return { fair, buy: 0, sell: 0, why: '様子見' };
    }
    case 'value': {
      const fair = T * noise;
      return { fair, buy: P < T * 0.8 ? 0.7 : 0, sell: P > T * 1.1 ? 0.6 : 0, why: P < T * 0.8 ? '理論株価より安い' : '割高' };
    }
    case 'whale': {
      if (!profitable && !young) return { fair: 0, buy: 0, sell: 0.3, why: '赤字' };
      const fair = T * 1.05 * noise;
      return { fair, buy: P < T ? 0.8 : 0, sell: P > T * 1.4 ? 0.3 : 0, why: P < T ? '割安な会社を買い集める' : '高すぎるので少し売る' };
    }
    case 'risky': {
      const fair = T * (young || !profitable ? 1.3 : 1.1) * noise;
      return { fair, buy: (young || !profitable || growth > 0.1) && P < fair ? 0.5 : 0, sell: P > T * 2 ? 0.6 : 0, why: young ? '始めたばかりの会社に賭ける' : '大きく伸びる会社に賭ける' };
    }
    case 'long': {
      if (!profitable && !young) return { fair: 0, buy: 0, sell: P > T ? 0.3 : 0, why: '赤字が続く' };
      const fair = T * 1.1 * noise;
      return { fair, buy: profitable && P < fair ? 0.4 : 0, sell: P > T * 2 ? 0.3 : 0, why: '長く持てる黒字の会社' };
    }
  }
}

/** 市場が動いているか（直近 7 日にプレイヤーが営業したか、プレイヤーの株の注文がある）。動いていなければ AI は売買しない（無料枠） */
export function marketLive(m: MarketState, now: number): boolean {
  const sm = m.stocks;
  if (sm?.orders.some((o) => o.holder.startsWith('c:'))) return true;
  const since = jstDateKey(now - 7 * 86_400_000);
  return m.companies.some((c) => c.kind === 'player' && c.status === 'active' && c.days.some((d) => d.source === 'manual' && d.periodId >= since));
}

function note(iv: AiInvestor, at: number, text: string): void {
  iv.log.push({ at, text });
  if (iv.log.length > 20) iv.log.splice(0, iv.log.length - 20);
}

/**
 * 成立の直前に、AI の投資家が注文を出し直す。前の注文は取り消して（預かりを戻して）から、銘柄ごとに判断する。
 * at は成立の時刻（乱数の種と注文の時刻に使う）
 */
export function investorsDecide(m: MarketState, at: number): number {
  const sm = m.stocks;
  if (!sm) return 0;
  let placed = 0;
  for (const iv of sm.investors) {
    const me: HolderId = `i:${iv.id}`;
    for (const o of [...sm.orders]) if (o.holder === me) closeStockOrder(m, o, at);
    const rnd = seeded((m.seed ^ Math.imul(at / 60_000, 2654435761) ^ Math.imul(Number(iv.id.slice(1)) + 1, 40503)) >>> 0);
    const listings = Object.values(sm.listings).filter((l) => !l.delisted);
    // 毎回すべての銘柄は見ない（人によって見る順と数が違う。全員が同じ時に同じ株を買わない）
    const order = listings.map((l) => ({ l, k: rnd() })).sort((a, b) => a.k - b.k);
    const look = Math.max(1, Math.round(order.length * (0.4 + 0.6 * iv.risk)));
    let budget = Math.floor(iv.cash * (0.15 + 0.35 * iv.risk));
    // 現金の割合（持ち株は今の値段で数える）。目標を大きく下回っていれば売って現金を作り、上回っていれば多めに買う
    let stockWorth = 0;
    for (const l of listings) stockWorth += holdingOf(l, me) * l.lastPrice;
    const wealth = iv.cash + iv.reserved + stockWorth;
    const cashShare = wealth > 0 ? (iv.cash + iv.reserved) / wealth : 1;
    const target = TARGET_CASH[iv.kind];
    const needCash = cashShare < target * 0.6;
    if (cashShare > target * 1.5) budget = Math.floor(budget * 1.5);
    for (const { l } of order.slice(0, look)) {
      const c = m.companies.find((x) => x.id === l.companyId);
      if (!c || c.status !== 'active') continue;
      const [lo, hi] = priceBand(l);
      const held = holdingOf(l, me);
      const free = freeShares(sm, l, me);
      const P = l.lastPrice;
      const avg = iv.avgCost[l.companyId] ?? P;
      // 損切り・利益確定（全員）
      let sellQty = 0;
      let sellWhy = '';
      if (free > 0 && P <= avg * (1 + iv.stopLoss)) {
        sellQty = Math.ceil(free * 0.5);
        sellWhy = `損切り（平均 ¥${avg.toLocaleString('ja-JP')} から ${(((P - avg) / avg) * 100).toFixed(0)}%）`;
      } else if (free > 0 && P >= avg * (1 + iv.takeProfit) && P >= l.theoretical * 0.9) {
        // 利益確定は、理論株価に近づいてから（まだ大きく割安なうちは売らない）
        sellQty = Math.ceil(free * 0.3);
        sellWhy = `利益確定（平均 ¥${avg.toLocaleString('ja-JP')} から +${(((P - avg) / avg) * 100).toFixed(0)}%）`;
      }
      const sig = signal(iv, m, sm, l, c, rnd, at);
      if (sellQty === 0 && sig.sell > 0 && free > 0 && rnd() < sig.sell) {
        sellQty = Math.ceil(free * (0.2 + 0.3 * sig.sell));
        sellWhy = sig.why;
      }
      // 現金が足りない: 自分が妥当と思う値段に近い（割安でない）株から少し売る
      if (sellQty === 0 && needCash && free > 0 && P >= (sig.fair || l.theoretical) * 0.9 && rnd() < 0.5) {
        sellQty = Math.ceil(free * 0.12);
        sellWhy = `現金の割合を戻す（今 ${Math.round(cashShare * 100)}%）`;
      }
      if (sellQty > 0) {
        // 少し安く出して売れやすくする（値幅の中）
        const limit = Math.max(lo, Math.min(hi, Math.round(P * (0.97 + rnd() * 0.04))));
        if (sellQty * limit >= MIN_TICKET || sellQty === free) {
          const r = placeStockOrder(m, me, { companyId: l.companyId, side: 'sell', limit, qty: sellQty, days: 1 }, at);
          if (r.ok) {
            placed++;
            note(iv, at, `${c.name}を ${sellQty.toLocaleString('ja-JP')}株 売り注文（¥${limit.toLocaleString('ja-JP')}）: ${sellWhy}`);
          }
        }
        continue;
      }
      if (sig.buy <= 0 || sig.fair <= 0 || budget < MIN_TICKET || rnd() > sig.buy) continue;
      // 買い: 妥当な値段を上限に、今の値段より少し高めの指値（値幅の中）
      const limit = Math.max(lo, Math.min(hi, Math.round(Math.min(sig.fair, P * (1.01 + rnd() * 0.05)))));
      if (limit < lo || limit <= 0) continue;
      const voting = l.shares - l.treasury;
      // 持ち分の上限: 大口は 55%（子会社にする）、ほかは 20%
      const cap = Math.floor(voting * (iv.kind === 'whale' ? 0.55 : 0.2)) - held;
      // 親会社がほかにいる会社は、大口でも買い増さない（子会社の取り合いは段階 7 の公開買付けで）
      const parent = parentOf(l);
      if (cap <= 0 || (parent && parent !== me && iv.kind === 'whale' && held * 2 < voting)) continue;
      const spend = Math.min(budget, Math.floor(iv.cash * (iv.kind === 'whale' ? 0.5 : 0.25)));
      let qty = Math.min(cap, Math.floor(spend / (limit * (1 + STOCK.feeRate))));
      if (qty * limit < MIN_TICKET) continue;
      while (qty > 0 && limit * qty + Math.max(STOCK.feeMin, Math.ceil(limit * qty * STOCK.feeRate)) > iv.cash) qty--;
      if (qty <= 0) continue;
      const r = placeStockOrder(m, me, { companyId: l.companyId, side: 'buy', limit, qty, days: 1 }, at);
      if (r.ok) {
        placed++;
        budget -= r.order.escrow;
        note(iv, at, `${c.name}を ${qty.toLocaleString('ja-JP')}株 買い注文（¥${limit.toLocaleString('ja-JP')}まで）: ${sig.why}`);
      }
    }
  }
  return placed;
}
