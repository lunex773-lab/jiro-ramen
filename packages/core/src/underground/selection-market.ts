// SELECTION POKER と市場の会社のお金（2026-12-22。計画 docs/SELECTION_POKER_PLAN.md 3-2）。市場のサーバーが呼ぶ。
//
// 賭けている間は地下のサーバーが額だけを持ち、締めのときに全員分を 1 回で引く（spMarketCharge）。
// 1 勝負に出せる上限は max(使える所持金, 純資産)。純資産は現金を含むので、現金を全部出したあとに使えるツケは残りの純資産まで。
// 対人戦のツケは、負けた人が払う前に勝った人へ現金で渡る。上限がないと、わざと負けて仲間に渡すお金を無から作れてしまう
//
// 店舗の卓: 賭けられる店を調べる（spMarketStores）→ 締めでもう一度確かめる（spMarketCharge の stores）→ 結果で負けた人の店を勝った人へ移す
// （spMarketMove）。店は会社の状態の一部なので、company-money.ts の入口（commitServerOp）で両方の会社を動かし、端末は差分で追いつく。
// 端末が営業中の会社の店は動かせない（端末が送ってくる 1 日の終わりの状態と食い違う）ので、営業が終わるまで待つ（flushStoreMoves）

import { commitServerOp, serverTxn } from '../company-money';
import type { MarketCompany, MarketState } from '../market';
import { log, playerCompany } from '../market';
import { PROPERTIES } from '../data/properties';
import { STAGES } from '../data/stages';
import { locationInfo } from '../sim/location';
import { storeDisplayName } from '../sim/stores';
import { adoptStore, stakeProblem, storeDigest, storeValue, type StakeBlock } from '../store-move';
import type { Id, StoreEntry } from '../types';
import { ugAssets } from './grand';
import { ugInside, ugMoney, ugSpendable } from './market-link';

/** SELECTION POKER のツケ（会社の未払金）の理由（地上の資金の警告・未払金の一覧に出る） */
export const SP_TSUKE_REASON = '地下の SELECTION POKER のツケ';

/** 1 勝負に出せる上限と、そのうち使える所持金 */
export function spCompanyLimit(m: MarketState, c: MarketCompany): { limit: number; cash: number } {
  const cash = Math.max(0, Math.floor(ugSpendable(c)));
  return { limit: Math.max(cash, Math.floor(ugAssets(m, c))), cash };
}

const canPlay = (c: MarketCompany, now: number) => c.status === 'active' && !c.openDay && ugInside(c, now);

export type SpLimitResult = { ok: true; limit: number; cash: number } | { ok: false; reason: string };

/** 参加のときに上限を確かめる（読むだけ） */
export function spMarketLimit(m: MarketState, ownerId: string, now: number): SpLimitResult {
  const c = playerCompany(m, ownerId);
  if (!c) return { ok: false, reason: 'この市場に会社がありません' };
  if (!canPlay(c, now)) return { ok: false, reason: '地下にいるときだけ賭けられます' };
  return { ok: true, ...spCompanyLimit(m, c) };
}

// ───────────────────────── 店舗の卓: 賭けられる店 ─────────────────────────

/** 賭けられる店（卓に出す中身） */
export interface SpStoreLot {
  id: Id;
  name: string;
  /** 場所（市区町村・地域） */
  place: string;
  seats: number;
  staff: number;
  /** 評判（0.1 刻み） */
  rep: number;
  /** 評価額と、その内訳（設備の売値・在庫・直近 7 日の 1 日あたりの利益） */
  value: number;
  equipment: number;
  stock: number;
  profit: number;
}

/** 賭けられない店と、その理由 */
export interface SpStoreBlocked {
  id: Id;
  name: string;
  why: StakeBlock;
}

function lotOf(c: MarketCompany, entry: StoreEntry): SpStoreLot {
  const p = entry.snapshot!;
  const v = storeValue(c.state, entry);
  const area = PROPERTIES[entry.propertyId]?.area ?? '';
  const city = locationInfo(entry.location)?.name ?? '';
  return {
    id: entry.id,
    name: storeDisplayName(c.state, entry),
    place: [city, area].filter(Boolean).join('・'),
    seats: STAGES[p.stage]?.seats.length ?? 0,
    staff: p.employees.filter((e) => !e.profile.temp).length,
    rep: Math.round(p.reputation * 10) / 10,
    value: v.total,
    equipment: v.equipment,
    stock: v.stock,
    profit: v.profit,
  };
}

/** 端末と中身が違う店（印が届いていない前の版の端末は、全部） */
const changedOf = (c: MarketCompany): readonly Id[] => c.underground?.changed ?? c.state.company.stores.map((e) => e.id);

/** cash・limit は参加費を払えるかの確かめ（spMarketLimit と同じ。1 回の通信で済ませる） */
export type SpStoresResult = { ok: true; cash: number; limit: number; lots: SpStoreLot[]; blocked: SpStoreBlocked[] } | { ok: false; reason: string };

/** 店舗の卓に賭けられる店と、賭けられない店（読むだけ） */
export function spMarketStores(m: MarketState, ownerId: string, now: number): SpStoresResult {
  const c = playerCompany(m, ownerId);
  if (!c) return { ok: false, reason: 'この市場に会社がありません' };
  if (!canPlay(c, now)) return { ok: false, reason: '地下にいるときだけ賭けられます' };
  const lots: SpStoreLot[] = [];
  const blocked: SpStoreBlocked[] = [];
  const changed = changedOf(c);
  for (const e of c.state.company.stores) {
    const why = stakeProblem(c.state, e, changed);
    if (why) blocked.push({ id: e.id, name: storeDisplayName(c.state, e), why });
    else lots.push(lotOf(c, e));
  }
  return { ok: true, ...spCompanyLimit(m, c), lots, blocked };
}

// ───────────────────────── 締め ─────────────────────────

/** 引いた結果（paid: 現金＋ツケ、owed: そのうちツケ、money: 今の所持金、stores: 店舗の卓で、確かめて賭けられた店） */
export interface SpChargeRow {
  pid: string;
  paid: number;
  owed: number;
  money: number;
  stores?: Id[];
}

/** 締めで残す取引の名前と、ツケの理由（ニム零式もこの締めを使う） */
export interface ChargeLabel {
  memo: string;
  reason: string;
}
const SP_CHARGE: ChargeLabel = { memo: 'SELECTION POKER: 賭け金', reason: SP_TSUKE_REASON };
/** ニム零式（2026-12-23。docs/NIM_ZERO_PLAN.md 3-2） */
export const NZ_CHARGE: ChargeLabel = { memo: 'ニム零式: 拠出金', reason: '地下のニム零式のツケ' };

/** ニム零式: ラウンドの前に、4 人の上限をまとめて調べる（読むだけ。出せない人は 0） */
export function nzMarketLimits(m: MarketState, ownerIds: readonly string[], now: number): { pid: string; limit: number; cash: number }[] {
  return ownerIds.map((pid) => {
    const r = spMarketLimit(m, pid, now);
    return { pid, limit: r.ok ? r.limit : 0, cash: r.ok ? r.cash : 0 };
  });
}

/**
 * 締め: 全員の賭け金を会社から引く（現金から先に、足りない分はツケ）。key は勝負ごとに 1 つで、同じ鍵で何度呼んでも引くのは一度だけ。
 * 参加のあとで資産が減っていたら、出せる分だけ引く（賭けた額より少なくても引く。引かないと、手が悪いときに資産を逃がして降りられてしまう）。
 * 参加費に足りない人を失格にするのは地下のサーバー（spCharged）。会社がない・営業中・地下にいない会社からは引かない（paid 0）。
 * stores（店舗の卓）は、今も賭けられる店だけを返す（評価額が下がっただけの店はそのまま賭けられる）
 */
export function spMarketCharge(m: MarketState, key: string, rows: readonly { ownerId: string; amount: number; stores?: readonly Id[] }[], now: number, label: ChargeLabel = SP_CHARGE): { rows: SpChargeRow[]; changed: string[] } {
  const out: SpChargeRow[] = [];
  const changed: string[] = [];
  const { memo } = label;
  for (const r of rows) {
    const c = playerCompany(m, r.ownerId);
    if (!c) {
      out.push({ pid: r.ownerId, paid: 0, owed: 0, money: 0 });
      continue;
    }
    const s = c.state;
    const changed0 = changedOf(c);
    const held = r.stores
      ? {
          stores: r.stores.filter((id) => {
            const e = s.company.stores.find((x) => x.id === id);
            const why = e ? stakeProblem(s, e, changed0) : 'home';
            return why === null || why === 'low';
          }),
        }
      : {};
    const k = `ug:${key}:${r.ownerId}`;
    const prev = s.transactions.find((t) => t.key === k);
    if (prev) {
      const owed = s.arrears.find((a) => a.id === `${k}:ar`)?.amount ?? 0;
      out.push({ pid: r.ownerId, paid: Math.abs(prev.amount) + owed, owed, money: ugMoney(c), ...held });
      continue;
    }
    const { limit, cash } = spCompanyLimit(m, c);
    const total = Number.isInteger(r.amount) && r.amount > 0 && canPlay(c, now) ? Math.min(r.amount, limit) : 0;
    if (total <= 0) {
      out.push({ pid: r.ownerId, paid: 0, owed: 0, money: ugMoney(c), ...held });
      continue;
    }
    const pay = Math.min(total, cash);
    const owed = total - pay;
    commitServerOp(m, c, {
      tx: [serverTxn(s, 'casino', pay > 0 ? -pay : 0, owed > 0 ? `${memo}（¥${owed.toLocaleString('ja-JP')} はツケ）` : memo, k)],
      ...(owed > 0 ? { ar: [{ id: `${k}:ar`, amount: owed, reason: label.reason, sinceDay: s.day, dueDay: s.day }] } : {}),
    });
    changed.push(c.id);
    out.push({ pid: r.ownerId, paid: total, owed, money: ugMoney(c), ...held });
  }
  return { rows: out, changed };
}

// ───────────────────────── 店を移す ─────────────────────────

/** 店の移動の頼み（key は勝負ごとに 1 つ。to・from の pid は会社の持ち主の id） */
export interface SpMoveOrder {
  key: string;
  to: string;
  from: { pid: string; stores: Id[] }[];
}

/** 負けた会社から出て、まだ勝った会社に入れていない店 */
interface HeldStore {
  entry: StoreEntry;
  /** 元の会社の屋号と、済んだ営業日（日付を合わせる） */
  shop: string;
  day: number;
  name: string;
}

/** まだ終わっていない移動（市場が覚えておく）。from は店をまだ出していない会社だけが残る */
export interface StoreMoveJob extends SpMoveOrder {
  at: number;
  held: HeldStore[];
}

/** queued: どちらかの会社が端末で営業中なので、終わってから続ける */
export type SpMoveResult = { ok: true; queued: boolean; moved: number };

/**
 * 移動を進める。終わったら入れた店の数、まだなら null。
 * 負けた会社からは、営業中でなければすぐ出す（勝った会社の営業を待つ間に、店を閉めて売るなどができないように）。
 * 勝った会社には、全員の分がそろって営業中でなくなったら、まとめて入れる
 */
function moveOn(m: MarketState, job: StoreMoveJob): number | null {
  const to = playerCompany(m, job.to);
  // 勝った会社がなくなった（破産など）: 店は元の会社のまま（もう出した店は、勝った会社と一緒になくなる）
  if (!to || to.status !== 'active') return 0;
  const k = `ug:${job.key}:st`;
  job.from = job.from.filter((f) => {
    const c = playerCompany(m, f.pid);
    if (!c || c.status !== 'active' || c.id === to.id) return false;
    if (c.openDay) return true;
    const s = c.state;
    const list = f.stores.flatMap((id) => {
      const e = s.company.stores.find((x) => x.id === id);
      return e && e.snapshot && e.propertyId !== 'home' && e.id !== s.company.activeStoreId ? [e] : [];
    });
    if (list.length === 0) return false;
    const label = list.map((e) => `「${storeDisplayName(s, e)}」`).join('・');
    for (const e of list) job.held.push({ entry: e, shop: s.shopName, day: c.progress.lastProcessedGameDate, name: storeDisplayName(s, e) });
    commitServerOp(m, c, {
      tx: [serverTxn(s, 'casino', 0, `SELECTION POKER: ${label.slice(0, 120)}を失った（${list.length}店）`, `${k}:out`)],
      st: { out: list.map((e) => ({ id: e.id, sig: storeDigest(e) })) },
    });
    log(m, c.id, `${c.name}は SELECTION POKER に負けて、${label.slice(0, 200)}（${list.length}店）を${to.name}に渡しました`);
    return false;
  });
  if (job.from.length > 0) return null;
  if (job.held.length === 0) return 0;
  if (to.openDay) return null;
  const s = to.state;
  const got = job.held.map((h) => {
    m.storeSeq = (m.storeSeq ?? 0) + 1;
    return adoptStore(h.entry, { tag: m.storeSeq.toString(36), dayShift: to.progress.lastProcessedGameDate - h.day, fromShop: h.shop, toShop: s.shopName });
  });
  commitServerOp(m, to, {
    tx: [serverTxn(s, 'casino', 0, `SELECTION POKER: ${job.held.map((h) => `「${h.name}」`).join('・').slice(0, 120)}を手に入れた（${got.length}店）`, `${k}:in`)],
    st: { in: got },
  });
  return got.length;
}

/** 結果: 負けた人の賭けた店を、勝った人の会社へ移す。同じ鍵で何度呼んでも一度だけ。営業中の会社があれば覚えておいて、あとで続ける */
export function spMarketMove(m: MarketState, o: SpMoveOrder, now: number): SpMoveResult {
  if (m.storeMoves?.some((x) => x.key === o.key)) return { ok: true, queued: true, moved: 0 };
  if (playerCompany(m, o.to)?.state.transactions.some((t) => t.key === `ug:${o.key}:st:in`)) return { ok: true, queued: false, moved: 0 };
  const job: StoreMoveJob = { key: o.key, to: o.to, from: o.from.map((f) => ({ pid: f.pid, stores: [...f.stores] })), at: now, held: [] };
  const n = moveOn(m, job);
  if (n !== null) return { ok: true, queued: false, moved: n };
  (m.storeMoves ??= []).push(job);
  return { ok: true, queued: true, moved: 0 };
}

/** 終わっていない店の移動を続ける（営業の終わり・0時の計算のあと） */
export function flushStoreMoves(m: MarketState): void {
  if (!m.storeMoves) return;
  const rest = m.storeMoves.filter((job) => moveOn(m, job) === null);
  if (rest.length > 0) m.storeMoves = rest;
  else delete m.storeMoves;
}
