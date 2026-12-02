// 株式（docs/STOCK_PLAN.md 3-3・3-5・4 章 D〜G）: 経営権のある者が決めること・新株の発行・自社株買い・毎週の配当と経営指導料。
//
// 決める人（オーナーの判断）:
//   配当の割合     … 子会社なら親、独立ならその会社（プレイヤー）。AI 企業（独立）は 30%。AI が親なら 30% 以上
//   新株の発行     … その会社が出す。子会社は親の承認が要る（親がプレイヤーの会社なら承認待ち、AI の親は理論株価の 90% 以上なら自動で承認）
//   自社株買い     … その会社が出す（子会社でも親の許可は要らない。経営権を取り戻すため）
//   AI 子会社の戦略 … 親（安さ・ふつう・高め）
// 毎週月曜0時の同期: 前の週（月〜日）に確定した日の利益から、経営指導料（子会社の営業利益の 10%。親へ）を払い、
// 残りの最終利益 × 配当の割合を株主に払う。創業者（プレイヤー本人）の分と自己株式の分は払わず会社に残す。
// 払ったあとに現金が 100 万円（または 7 日分の費用の多い方）を下回るなら、そこまでに減らす。同じ週は二度払わない。

import type { MarketCompany, MarketState } from '../market';
import type { AiStrategy } from '../data/market';
import { jstDateKey, addDays } from '../jst';
import { companyBusy, payInCompany } from '../credit';
import { cash } from '../sim/economy';
import { STOCK, holdingOf, nextStockId, parentOf, stockEvent, votingShares, type HolderId, type Listing, type StockMarket } from './model';
import { investorOf, placeStockOrder, buyEscrow } from './orders';
import { netCash } from './value';
import { bookOf } from './auction';
import { AI_DIVIDEND, holderName } from './setup';
import { jstDayStart } from './clock';

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;
type Ok = { ok: true; text: string } | { ok: false; reason: string };

/** 会社が独立しているか、子会社か（親の id と、親がプレイヤーの会社か） */
export function parentInfo(m: MarketState, l: Listing): { holder: HolderId; company: MarketCompany | null; player: boolean } | null {
  const p = parentOf(l);
  if (!p) return null;
  const company = p.startsWith('c:') ? (m.companies.find((c) => c.id === p.slice(2)) ?? null) : null;
  return { holder: p, company, player: company?.kind === 'player' };
}

/** 配当の割合を決められる会社（プレイヤーの会社の id。AI が決めるなら null） */
export function dividendDecider(m: MarketState, l: Listing): string | null {
  const p = parentInfo(m, l);
  if (p) return p.player ? p.company!.id : null;
  const c = m.companies.find((x) => x.id === l.companyId);
  return c?.kind === 'player' ? c.id : null;
}

/** 配当の割合を決める（子会社なら親、独立ならその会社） */
export function setDividend(m: MarketState, me: MarketCompany, companyId: string, rate: number, now: number): Ok {
  const l = m.stocks?.listings[companyId];
  if (!l || l.delisted) return { ok: false, reason: '株式会社ではありません' };
  if (!STOCK.dividendRates.includes(rate)) return { ok: false, reason: '配当の割合が不正です' };
  if (dividendDecider(m, l) !== me.id) return { ok: false, reason: '配当の割合を決められるのは、独立した会社か、子会社の親だけです' };
  l.dividendRate = rate;
  const name = m.companies.find((c) => c.id === companyId)?.name ?? '';
  stockEvent(m.stocks!, { at: now, companyId, kind: 'policy', text: `${name}の配当の割合を ${Math.round(rate * 100)}% にしました（決めたのは ${me.name}）` });
  return { ok: true, text: `配当の割合を ${Math.round(rate * 100)}% にしました（次の月曜0時から）` };
}

/** AI の子会社の戦略を決める（親だけ） */
export function setAiStrategy(m: MarketState, me: MarketCompany, companyId: string, strategy: AiStrategy): Ok {
  const l = m.stocks?.listings[companyId];
  const c = m.companies.find((x) => x.id === companyId);
  if (!l || !c || c.kind !== 'ai' || c.status !== 'active') return { ok: false, reason: 'AI 企業ではありません' };
  if (parentOf(l) !== `c:${me.id}`) return { ok: false, reason: '戦略を決められるのは親会社だけです' };
  c.strategy = strategy;
  return { ok: true, text: `${c.name}の戦略を変えました` };
}

/** 新株を出せるか（出せなければ理由） */
function issueProblem(m: MarketState, me: MarketCompany, qty: number, now: number): string | null {
  const l = m.stocks?.listings[me.id];
  if (!l || l.delisted) return '株式会社だけが新株を出せます';
  if (!Number.isInteger(qty) || qty < 1) return '株数が不正です';
  const max = Math.floor(l.shares * STOCK.issueMaxRatio);
  if (qty > max) return `1回に出せるのは発行済みの 20%（${max.toLocaleString('ja-JP')}株）までです`;
  if (l.lastIssueAt !== null && now - l.lastIssueAt < STOCK.issueCooldownMs) {
    const d = Math.ceil((l.lastIssueAt + STOCK.issueCooldownMs - now) / 86_400_000);
    return `次の新株は ${d} 日あとから出せます（7 日に 1 回）`;
  }
  if (m.stocks!.orders.some((o) => o.companyId === me.id && o.purpose)) return '新株の発行か自社株買いの注文が出ています（終わるまで待ってください）';
  if (m.stocks!.approvals.some((a) => a.companyId === me.id)) return '親会社の承認を待っている新株があります';
  return null;
}

/** 新株の売り注文を出す（承認済み・独立） */
function launchIssue(m: MarketState, c: MarketCompany, qty: number, minPrice: number, days: number, now: number): Ok {
  const l = m.stocks!.listings[c.id]!;
  const r = placeStockOrder(m, `c:${c.id}`, { companyId: c.id, side: 'sell', limit: minPrice, qty, days, purpose: 'issue' }, now);
  if (!r.ok) return r;
  l.lastIssueAt = now;
  return { ok: true, text: `新株 ${qty.toLocaleString('ja-JP')}株を、1株 ${yen(minPrice)} 以上で売りに出しました（${days}日まで。売れた分だけ発行し、代金は会社に入ります）` };
}

/**
 * 新株を出す（設計書 3-3）。1 回に発行済みの 20% まで・7 日に 1 回。最低価格は既定で最後の値段の 90%。
 * 子会社は親の承認が要る（親がプレイヤーなら承認待ち、AI の親は最低価格が理論株価の 90% 以上なら承認）
 */
export function requestIssue(m: MarketState, me: MarketCompany, qty: number, minPrice: number | null, days: number, now: number): Ok {
  const problem = issueProblem(m, me, qty, now);
  if (problem) return { ok: false, reason: problem };
  const l = m.stocks!.listings[me.id]!;
  const price = minPrice ?? Math.max(1, Math.floor(l.lastPrice * STOCK.issueMinPriceRatio));
  if (!Number.isInteger(price) || price < 1) return { ok: false, reason: '最低価格が不正です' };
  const d = Math.max(1, Math.min(STOCK.orderMaxDays, Math.floor(days)));
  const p = parentInfo(m, l);
  if (p?.player) {
    const req = { id: nextStockId(m.stocks!, 'a'), companyId: me.id, qty, minPrice: price, days: d, at: now };
    m.stocks!.approvals.push(req);
    stockEvent(m.stocks!, { at: now, companyId: me.id, kind: 'issue', text: `${me.name}が新株 ${qty.toLocaleString('ja-JP')}株（1株 ${yen(price)} 以上）の承認を、親会社の${p.company!.name}に頼みました` });
    return { ok: true, text: `親会社（${p.company!.name}）の承認を待っています` };
  }
  if (p && price < l.theoretical * 0.9) return { ok: false, reason: `親会社（${holderName(m, p.holder)}）が承認しませんでした（最低価格が理論株価の 90% ${yen(l.theoretical * 0.9)} より安い）` };
  return launchIssue(m, me, qty, price, d, now);
}

/** 親会社（プレイヤー）が、子会社の新株を承認する・断る */
export function decideIssue(m: MarketState, me: MarketCompany, requestId: string, approve: boolean, now: number): Ok {
  const sm = m.stocks!;
  const req = sm.approvals.find((a) => a.id === requestId);
  if (!req) return { ok: false, reason: 'その承認待ちはもうありません' };
  const l = sm.listings[req.companyId];
  const sub = m.companies.find((c) => c.id === req.companyId);
  if (!l || !sub || parentOf(l) !== `c:${me.id}`) return { ok: false, reason: '承認できるのは親会社だけです' };
  sm.approvals = sm.approvals.filter((a) => a !== req);
  if (!approve) {
    stockEvent(sm, { at: now, companyId: req.companyId, kind: 'issue', text: `${me.name}が、${sub.name}の新株を承認しませんでした` });
    return { ok: true, text: '新株を承認しませんでした' };
  }
  if (sub.status !== 'active') return { ok: false, reason: '子会社が営業していません' };
  const r = launchIssue(m, sub, req.qty, req.minPrice, req.days, now);
  if (r.ok) stockEvent(sm, { at: now, companyId: req.companyId, kind: 'issue', text: `${me.name}が、${sub.name}の新株 ${req.qty.toLocaleString('ja-JP')}株を承認しました` });
  return r.ok ? { ok: true, text: `${sub.name}の新株を承認しました` } : r;
}

/** 自社株買いに使えるお金（現金 − 借金 の 50%） */
export function buybackLimit(c: MarketCompany): number {
  return Math.max(0, Math.floor(netCash(c.state) * STOCK.buybackCashRatio));
}

/** 自社株買い（子会社でも親の許可は要らない） */
export function requestBuyback(m: MarketState, me: MarketCompany, qty: number, limit: number, days: number, now: number): Ok {
  const l = m.stocks?.listings[me.id];
  if (!l || l.delisted) return { ok: false, reason: '株式会社だけが自社株買いをできます' };
  if (m.stocks!.orders.some((o) => o.companyId === me.id && o.purpose)) return { ok: false, reason: '新株の発行か自社株買いの注文が出ています（終わるまで待ってください）' };
  const need = buyEscrow(qty, limit);
  const max = buybackLimit(me);
  if (need > max) return { ok: false, reason: `自社株買いに使えるのは、現金 − 借金 の 50%（${yen(max)}）までです（${yen(need)} 要ります）` };
  const r = placeStockOrder(m, `c:${me.id}`, { companyId: me.id, side: 'buy', limit, qty, days, purpose: 'buyback' }, now);
  if (!r.ok) return r;
  return { ok: true, text: `自社株 ${qty.toLocaleString('ja-JP')}株の買い注文（1株 ${yen(limit)} まで）を出しました。買った株は自己株式になり、議決権・配当はありません` };
}

/** 承認待ちの期限（3 日） */
const APPROVAL_TTL = 72 * 3_600_000;

export function expireApprovals(m: MarketState, now: number): void {
  const sm = m.stocks;
  if (!sm) return;
  for (const a of [...sm.approvals]) {
    if (now - a.at < APPROVAL_TTL) continue;
    sm.approvals = sm.approvals.filter((x) => x !== a);
    stockEvent(sm, { at: now, companyId: a.companyId, kind: 'issue', text: '親会社の返事がないまま 3 日たち、新株の承認待ちを取り消しました' });
  }
}

// ───────────── 毎週の配当と経営指導料 ─────────────

/** 日本時間の週の始め（月曜日）の日付 */
export function weekStartKey(t: number): string {
  const d0 = jstDayStart(t);
  const wd = (new Date(d0 + 9 * 3_600_000).getUTCDay() + 6) % 7;
  return jstDateKey(d0 - wd * 86_400_000);
}

function payHolder(m: MarketState, sm: StockMarket, h: HolderId, amount: number, type: 'dividend' | 'mgmtFee', memo: string, key: string, now: number): void {
  if (amount <= 0) return;
  const iv = investorOf(sm, h);
  if (iv) {
    iv.cash += amount;
    if (type === 'dividend') iv.dividends += amount;
    return;
  }
  if (h.startsWith('c:')) {
    const c = m.companies.find((x) => x.id === h.slice(2));
    if (!c || c.status !== 'active') return;
    payInCompany(m, c, amount, type, memo, key, now);
    if (type === 'dividend') bookOf(sm, c.id).dividends += amount;
  }
  // 創業家（AI）は受け取るだけ（市場の外へ）
}

/**
 * 月曜0時の同期のあと: 前の週の配当と経営指導料を払う（その週にまだ払っていなければ）。
 * 払ったら true
 */
export function weeklyPayouts(m: MarketState, now: number): boolean {
  const sm = m.stocks;
  if (!sm || sm.closed) return false;
  const thisWeek = weekStartKey(now);
  const lastWeek = addDays(thisWeek, -7);
  if (sm.paidWeek === lastWeek || sm.paidWeek === thisWeek) return false;
  // 初めて（株式ができた週）は、前の週の記録で払わずに印だけ付ける
  const first = sm.paidWeek === null;
  sm.paidWeek = lastWeek;
  if (first) return true;
  const from = lastWeek;
  const to = addDays(thisWeek, -1);
  for (const l of Object.values(sm.listings)) {
    if (l.delisted) continue;
    const c = m.companies.find((x) => x.id === l.companyId);
    if (!c || c.status !== 'active' || companyBusy(c)) continue;
    const days = c.days.filter((d) => d.periodId >= from && d.periodId <= to);
    if (days.length === 0) continue;
    const op = days.reduce((a, d) => a + d.operatingProfit, 0);
    const fin = days.reduce((a, d) => a + d.finalProfit, 0);
    const costs = days.reduce((a, d) => a + Math.max(0, d.netSales - d.operatingProfit), 0) / days.length;
    const reserve = Math.max(STOCK.dividendReserve, Math.round(costs * 7));
    // 経営指導料（子会社の営業利益の 10%。親へ）
    const parent = parentOf(l);
    let fee = 0;
    if (parent && op > 0) {
      fee = Math.min(Math.round(op * STOCK.mgmtFeeRate), Math.max(0, c.state.money));
      if (fee > 0 && cash(c.state, 'mgmtFee', -fee, `経営指導料（${holderName(m, parent)}へ）`, `fee:${lastWeek}:${c.id}`, true)) {
        c.progress.stateVersion += 1;
        payHolder(m, sm, parent, fee, 'mgmtFee', `${c.name}からの経営指導料`, `fee:${lastWeek}:${c.id}:in`, now);
        stockEvent(sm, { at: now, companyId: c.id, kind: 'mgmtFee', text: `${c.name}が親会社（${holderName(m, parent)}）に経営指導料 ${yen(fee)} を払いました（週の営業利益の 10%）`, amount: fee });
      } else fee = 0;
    }
    // 配当（創業者の分・自己株式の分は払わない）
    const base = Math.max(0, fin - fee);
    let total = Math.round(base * l.dividendRate);
    total = Math.min(total, Math.max(0, c.state.money - reserve));
    const voting = votingShares(l);
    const dps = voting > 0 ? Math.floor(total / voting) : 0;
    if (dps <= 0) continue;
    const payees = (Object.entries(l.holdings) as [HolderId, number][]).filter(([h]) => h !== `f:${c.id}`);
    const out = payees.reduce((a, [, n]) => a + dps * n, 0);
    if (out <= 0 || !cash(c.state, 'dividend', -out, `配当（1株 ${yen(dps)}）`, `div:${lastWeek}:${c.id}`, true)) continue;
    c.progress.stateVersion += 1;
    for (const [h, n] of payees) payHolder(m, sm, h, dps * n, 'dividend', `${c.name}の配当（${n.toLocaleString('ja-JP')}株 × ${yen(dps)}）`, `div:${lastWeek}:${c.id}:${h}`, now);
    const kept = holdingOf(l, `f:${c.id}`) * dps;
    stockEvent(sm, { at: now, companyId: c.id, kind: 'dividend', text: `${c.name}が配当を払いました（1株 ${yen(dps)}・合計 ${yen(out)}${kept > 0 ? `・創業者の分 ${yen(kept)} は会社に残す` : ''}）`, amount: out });
  }
  return true;
}

/** AI が親になった会社: 配当を 30% 以上にする（経営権が移ったとき） */
export function aiParentPolicy(l: Listing): void {
  const p = parentOf(l);
  if (p && p.startsWith('i:') && l.dividendRate < AI_DIVIDEND) l.dividendRate = AI_DIVIDEND;
}

