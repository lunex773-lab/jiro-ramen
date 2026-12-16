// 緑色の魔人の工作: 共通市場の側（統合修正 v2.0 VIP-005・VIP-006。店の側は sim/sabotage.ts、設定は data/sabotage.ts）。
//   ・VIP HIGH ROLLER の隅に立つローブ姿の魔人に話しかけると、ほかの会社の店への工作を引き受ける（地下のサーバーが魔人のそばか確かめる）
//   ・内容は L1 営業妨害（¥10億〜）・L2 強盗（¥50億〜）・L3 店舗破壊（¥300億〜）。料金は最低料金の 1〜10 倍で、成功率は 30%〜85%（Q13・Q14）
//   ・成功するかは依頼のときにサーバーが決める（端末には言わない）。実行は狙われた会社の次の営業日の、営業中のランダムな時刻（Q15）
//   ・依頼者は伏せる。狙われた会社には「緑色の魔人による工作」と被害だけを知らせる（失敗も知らせる。料金は戻らない。Q12・Q23）
//   ・秘匿中の店は選べない（Q21）。1 店につき実行待ちは 1 件まで、実行されたら 3 営業日はその店への依頼を受けない（Q22）
//   ・選べるのは、頼んだ会社が探偵の LEVEL 3・4 の報告（残っている新しい 10 件）で店ごとに知った店だけ（オーナーの判断 2026-12-16）。
//     報告のあとに出した店は調べ直すまで選べない。L4 で「秘匿中」と分かった店も、秘匿している間は選べない
//   ・強盗で奪った売上は依頼者の会社に入る（Q17）。額は直近に確定した営業日の売上（同じ日は二度奪えない。Q16）
//   ・お金は company-money.ts の serverCash（種類 'sabotage'。端末の 1 日には入らない）と credit.ts の payInCompany（奪った売上の入金）。
//     同じ鍵の依頼は一度だけ払う。工作のことは市場の記録（ほかの会社にも見える）には書かない

import { SABOTAGE, SABOTAGE_INFO, SABOTAGE_LEVELS, sabotageFee, sabotageRate, type SabotageLevel } from './data/sabotage';
import { areaName, playerCompany, storeArea, storeLocationIn, syncPending, type MarketCompany, type MarketState } from './market';
import { serverCash } from './company-money';
import { payInCompany } from './credit';
import { hiddenStoreIds, scoutedStoreIds } from './intel';
import { locationLabel } from './sim/location';
import { jstDateKey } from './jst';
import { storeReport } from './sim/company';
import { netSales } from './sim/economy';
import { applyAutoSabotageOrders, rebuildCost, rebuildStore, wreckUnpaid } from './sim/sabotage';
import { storeStatus } from './sim/stores';
import { makeCtx } from './sim/notices';
import { ugInside, ugMoney, ugSpendable } from './underground/market-link';
import type { GameState, Id, SabotageOrder } from './types';
import { hashString } from './util';

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

/** 依頼の記録（サーバーだけが持つ。依頼者と成功するかは端末に渡さない） */
export interface SabotageJob {
  id: Id;
  requesterId: Id;
  requesterName: string;
  targetId: Id;
  targetName: string;
  storeId: Id;
  /** 依頼したときの店の呼び名（本店・2号店…） */
  storeLabel: string;
  level: SabotageLevel;
  mult: number;
  fee: number;
  rate: number;
  success: boolean;
  orderedAt: number;
  /** 狙われた会社の、実行する営業日 */
  day: number;
  /** 営業時間の中の割合 */
  at: number;
  /** void: 実行の前に店・会社がなくなった（料金は返す） */
  status: 'pending' | 'done' | 'void';
  /** 強盗の成功: 奪う日と額（はじめて日の条件に入れるときに決める） */
  loot?: { day: number; amount: number };
  /** 店舗破壊の成功: 再建費（はじめて日の条件に入れるときに決める） */
  rebuild?: number;
  /** 実行の結果（狙われた会社の受けた記録から） */
  result?: { day: number; robbed?: number; injured?: number; harassUntil?: number; rebuild?: number; paid?: number };
}

/** 市場に残す工作の記録（市場の保存の別の塊 'sabotage'） */
export interface SabotageBook {
  seq: number;
  jobs: SabotageJob[];
  /** 強盗で奪った日（会社の id:店の id → 営業日。新しい keepRobbed 件） */
  robbed: Record<string, number[]>;
}

function bookOf(m: MarketState): SabotageBook {
  return (m.sabotage ??= { seq: 0, jobs: [], robbed: {} });
}

/** その会社の次の営業日（営業中・日の条件を渡したあとなら、その次の日） */
export function sabotageDayOf(c: MarketCompany): number {
  return c.openDay ? c.openDay.gameDate + 1 : c.progress.lastProcessedGameDate + 1;
}

/** 店を指す印（店の id を見せない。秘匿中の店の数を数えられないように） */
export function sabotageStoreToken(m: MarketState, companyId: Id, storeId: Id): string {
  return hashString(`${m.seed}:sab:${companyId}:${storeId}`).toString(36);
}

/** 依頼できる店の一覧（秘匿中の店を除く。呼び名は見える店だけで数える） */
function publicStores(m: MarketState, t: MarketCompany, now: number): { id: Id; token: string; label: string }[] {
  const hidden = hiddenStoreIds(m, t.id, now);
  let n = 1;
  const out: { id: Id; token: string; label: string }[] = [];
  for (const e of t.state.company.stores) {
    if (hidden.has(e.id)) continue;
    const label = e.propertyId === 'home' ? '本店' : `${++n}号店`;
    out.push({ id: e.id, token: sabotageStoreToken(m, t.id, e.id), label });
  }
  return out;
}

/** その店への依頼を受けない理由（受けるなら null）: 実行待ちがある・実行のあとの 3 営業日・壊されている */
function storeBusy(m: MarketState, t: MarketCompany, storeId: Id): { code: 'pending' | 'cool' | 'wreck'; days?: number } | null {
  const entry = t.state.company.stores.find((x) => x.id === storeId);
  if (entry?.wreck) return { code: 'wreck' };
  const jobs = m.sabotage?.jobs ?? [];
  if (jobs.some((j) => j.targetId === t.id && j.storeId === storeId && j.status === 'pending')) return { code: 'pending' };
  const next = sabotageDayOf(t);
  let last = -Infinity;
  for (const j of jobs) if (j.targetId === t.id && j.storeId === storeId && j.status === 'done' && j.result) last = Math.max(last, j.result.day);
  if (next <= last + SABOTAGE.cooldownDays) return { code: 'cool', days: last + SABOTAGE.cooldownDays - next + 1 };
  return null;
}

/** 頼んだ会社が魔人に頼める、相手の店（見える店のうち、探偵の LEVEL 3・4 の報告で知った店。呼び名は見える店で数える） */
function targetStores(m: MarketState, c: MarketCompany, t: MarketCompany, now: number): { id: Id; token: string; label: string; place: string }[] {
  const scouted = scoutedStoreIds(m, c.id, t);
  return publicStores(m, t, now)
    .filter((st) => scouted.has(st.id))
    .map((st) => {
      const e = t.state.company.stores.find((x) => x.id === st.id)!;
      return { ...st, place: [locationLabel(storeLocationIn(m, e)), areaName(storeArea(t, e))].filter(Boolean).join(' ') };
    });
}

/**
 * 実行の前に会社・店がなくなった依頼を取り消して料金を返し、古い記録を捨てる（変わったら true）
 */
export function refreshSabotage(m: MarketState, now: number): boolean {
  const b = m.sabotage;
  if (!b) return false;
  let changed = false;
  const live = (id: Id) => m.companies.find((x) => x.id === id && x.status === 'active');
  for (const j of b.jobs) {
    if (j.status !== 'pending') continue;
    const t = live(j.targetId);
    if (t && t.state.company.stores.some((x) => x.id === j.storeId)) continue;
    j.status = 'void';
    changed = true;
    const r = live(j.requesterId);
    if (r) payInCompany(m, r, j.fee, 'sabotage', `緑色の魔人への依頼の返金（${j.targetName}・店がなくなった）`, `sabrefund:${j.id}`, now);
  }
  // 依頼した会社ごとに新しい keepHistory 件まで（実行待ちは残す）。いなくなった会社の記録は捨てる
  const keep: SabotageJob[] = [];
  const count = new Map<Id, number>();
  for (let i = b.jobs.length - 1; i >= 0; i--) {
    const j = b.jobs[i]!;
    if (j.status !== 'pending') {
      if (!live(j.requesterId) && !live(j.targetId)) continue;
      const n = (count.get(j.requesterId) ?? 0) + 1;
      count.set(j.requesterId, n);
      if (n > SABOTAGE.keepHistory) continue;
    }
    keep.unshift(j);
  }
  if (keep.length !== b.jobs.length) {
    b.jobs = keep;
    changed = true;
  }
  return changed;
}

// ───────────────────────── 日の条件（狙われた会社） ─────────────────────────

/** 強盗で奪う日と額: 直近に確定した営業日のうち、売上があって、まだ奪っていない一番新しい日（Q16） */
function lootFor(m: MarketState, t: MarketCompany, storeId: Id): { day: number; amount: number } {
  const b = bookOf(m);
  const key = `${t.id}:${storeId}`;
  const done = b.robbed[key] ?? [];
  const entry = t.state.company.stores.find((x) => x.id === storeId);
  const last = t.progress.lastProcessedGameDate;
  if (entry) {
    for (let d = last; d > last - SABOTAGE.lootLookback && d >= 0; d--) {
      if (done.includes(d)) continue;
      const r = storeReport(t.state, entry, d);
      const v = r ? Math.round(r.netSales ?? netSales(r)) : 0;
      if (v <= 0) continue;
      b.robbed[key] = [...done, d].slice(-SABOTAGE.keepRobbed);
      return { day: d, amount: v };
    }
  }
  return { day: last, amount: 0 };
}

/** その会社のその営業日に来る工作（日の条件に入れる。依頼者は入れない）。強盗の額・再建費はここで決める */
export function sabotageOrdersFor(m: MarketState, c: MarketCompany, gameDate: number): SabotageOrder[] {
  const out: SabotageOrder[] = [];
  for (const j of m.sabotage?.jobs ?? []) {
    if (j.targetId !== c.id || j.status !== 'pending' || j.day > gameDate) continue;
    const entry = c.state.company.stores.find((x) => x.id === j.storeId);
    if (!entry) continue;
    if (j.success && j.level === 2 && !j.loot) j.loot = lootFor(m, c, j.storeId);
    if (j.success && j.level === 3 && j.rebuild === undefined) j.rebuild = rebuildCost(entry.propertyId, storeStatus(c.state, entry).stage);
    out.push({
      id: j.id,
      gameDate,
      at: j.at,
      storeId: j.storeId,
      level: j.level,
      success: j.success,
      ...(j.loot ? { loot: { ...j.loot } } : {}),
      ...(j.rebuild !== undefined ? { rebuild: j.rebuild } : {}),
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * 工作が済んだ（端末から日を受け取った・0時の自動営業をした）: 結果を記録し、強盗で奪った売上を依頼者の会社に入れる。
 * s は工作のあとの狙われた会社の状態
 */
export function finishSabotage(m: MarketState, c: MarketCompany, orders: readonly SabotageOrder[], s: GameState, day: number, now: number): void {
  const b = m.sabotage;
  if (!b) return;
  for (const o of orders) {
    const j = b.jobs.find((x) => x.id === o.id);
    if (!j || j.status !== 'pending') continue;
    const card = (s.sabotageLog ?? []).find((x) => x.id === o.id);
    j.status = 'done';
    j.result = {
      day,
      ...(card?.robbed !== undefined ? { robbed: card.robbed } : {}),
      ...(card?.injured !== undefined ? { injured: card.injured } : {}),
      ...(card?.harassUntil !== undefined ? { harassUntil: card.harassUntil } : {}),
      ...(card?.rebuild !== undefined ? { rebuild: card.rebuild } : {}),
    };
    // 奪った売上は依頼者の会社に入る（Q17。依頼者が営業中なら届け物）
    const robbed = Math.max(0, Math.round(card?.robbed ?? 0));
    const r = m.companies.find((x) => x.id === j.requesterId && x.status === 'active');
    if (robbed > 0 && r) {
      payInCompany(m, r, robbed, 'sabotage', `緑色の魔人が奪ってきた売上（${j.targetName}）`, `loot:${j.id}`, now);
      j.result.paid = robbed;
    }
  }
}

/**
 * 0時の自動営業の朝に工作を入れる（その日の被害）。AI 企業は、壊された店をお金が足りれば再建する。
 * demand は手元の倍率（営業妨害の今日の分を入れる）
 */
export function applyAutoSabotage(m: MarketState, c: MarketCompany, s: GameState, day: number, now: number): void {
  const orders = sabotageOrdersFor(m, c, day);
  if (orders.length > 0) {
    applyAutoSabotageOrders(s, makeCtx(), orders);
    finishSabotage(m, c, orders, s, day, now);
  }
  if (c.kind === 'ai') aiRebuild(s);
}

/** AI 企業: 壊された店の再建費を、払っても運転資金が残るなら払う */
function aiRebuild(s: GameState): void {
  const ctx = makeCtx();
  for (const e of s.company.stores) {
    if (!wreckUnpaid(e)) continue;
    if (s.money < e.wreck!.cost * 1.5 + 500_000) continue;
    rebuildStore(s, ctx, e.id);
  }
}

// ───────────────────────── 依頼（サーバー） ─────────────────────────

export type SabotageOp = { k: 'view' } | { k: 'order'; target: Id; store: string; level: SabotageLevel; mult: number };

/** 端末からの依頼の形を確かめる（だめなら null） */
export function parseSabotageOp(v: unknown): SabotageOp | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const id = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(x);
  if (o.k === 'view') return { k: 'view' };
  if (o.k !== 'order') return null;
  if (!id(o.target) || !id(o.store)) return null;
  if (o.level !== 1 && o.level !== 2 && o.level !== 3) return null;
  if (typeof o.mult !== 'number' || !Number.isInteger(o.mult) || o.mult < 1 || o.mult > SABOTAGE.maxMult) return null;
  return { k: 'order', target: o.target, store: o.store, level: o.level, mult: o.mult };
}

/** 自分の依頼（画面に出す形。成功するかは実行のあとだけ） */
export interface SabotageJobView {
  id: Id;
  targetName: string;
  storeLabel: string;
  level: SabotageLevel;
  mult: number;
  fee: number;
  rate: number;
  orderedAt: number;
  status: 'pending' | 'done' | 'void';
  /** 実行待ち: あと何営業日か（相手の営業日で数える） */
  daysLeft?: number;
  /** 実行のあと */
  success?: boolean;
  robbed?: number;
  injured?: number;
  harassUntil?: number;
  rebuild?: number;
}

/** 魔人の画面（頼んだ会社だけに見せる） */
export interface SabotageView {
  now: number;
  money: number;
  minFee: Readonly<Record<SabotageLevel, number>>;
  maxMult: number;
  minRate: number;
  maxRate: number;
  cooldownDays: number;
  /** 依頼できる会社と店（探偵の LEVEL 3・4 の報告で知った店だけ。秘匿中の店は出さない。place は店の場所） */
  targets: { id: Id; name: string; ai: boolean; stores: { token: string; label: string; place: string; busy: 'pending' | 'cool' | 'wreck' | null; days?: number }[] }[];
  /** 自分の依頼（新しい順） */
  jobs: SabotageJobView[];
}

export function sabotageView(m: MarketState, c: MarketCompany, now: number): SabotageView {
  const jobs: SabotageJobView[] = [];
  for (let i = (m.sabotage?.jobs.length ?? 0) - 1; i >= 0; i--) {
    const j = m.sabotage!.jobs[i]!;
    if (j.requesterId !== c.id) continue;
    const t = m.companies.find((x) => x.id === j.targetId);
    const v: SabotageJobView = { id: j.id, targetName: j.targetName, storeLabel: j.storeLabel, level: j.level, mult: j.mult, fee: j.fee, rate: j.rate, orderedAt: j.orderedAt, status: j.status };
    if (j.status === 'pending' && t) v.daysLeft = Math.max(0, j.day - sabotageDayOf(t));
    if (j.status === 'done') {
      v.success = j.success;
      if (j.result?.paid !== undefined) v.robbed = j.result.paid;
      else if (j.result?.robbed !== undefined) v.robbed = j.result.robbed;
      if (j.result?.injured !== undefined) v.injured = j.result.injured;
      if (j.result?.harassUntil !== undefined) v.harassUntil = j.result.harassUntil;
      if (j.result?.rebuild !== undefined) v.rebuild = j.result.rebuild;
    }
    jobs.push(v);
  }
  return {
    now,
    money: ugMoney(c),
    minFee: SABOTAGE.minFee,
    maxMult: SABOTAGE.maxMult,
    minRate: SABOTAGE.minRate,
    maxRate: SABOTAGE.maxRate,
    cooldownDays: SABOTAGE.cooldownDays,
    targets: m.companies
      .filter((x) => x.id !== c.id && x.status === 'active')
      .map((t) => ({
        id: t.id,
        name: t.name,
        ai: t.kind === 'ai',
        stores: targetStores(m, c, t, now).map((st) => {
          const busy = storeBusy(m, t, st.id);
          return { token: st.token, label: st.label, place: st.place, busy: busy?.code ?? null, ...(busy?.days !== undefined ? { days: busy.days } : {}) };
        }),
      })),
    jobs,
  };
}

export type SabotageResult = { ok: true; view: SabotageView; money: number; text?: string; duplicate?: boolean } | { ok: false; reason: string; view?: SabotageView };

/** 頼めない理由（頼めるなら null）。VIP HIGH ROLLER の中（今日の入場料を払ってある）だけ */
export function sabotageProblem(c: MarketCompany | null, now: number): string | null {
  if (!c) return 'この市場に会社がありません';
  if (c.status !== 'active') return '営業している会社だけが頼めます';
  if (!ugInside(c, now)) return '地下にいるときだけ頼めます';
  if (c.openDay) return '営業中の日があるときは頼めません';
  if (c.ugVipDay !== jstDateKey(now)) return 'VIP HIGH ROLLER の中でだけ頼めます';
  return null;
}

/**
 * 魔人への依頼（市場のサーバーが呼ぶ）。key は同じ依頼を二度払わないための鍵。rand は成功を決める乱数（0〜1。サーバーの暗号の乱数）
 */
export function sabotageOp(m: MarketState, ownerId: string, op: SabotageOp, key: string, now: number, rand: number): SabotageResult {
  const c = playerCompany(m, ownerId);
  refreshSabotage(m, now);
  if (c && op.k === 'order' && c.state.transactions.some((t) => t.key === `sabotage:${key}`)) return { ok: true, view: sabotageView(m, c, now), money: ugMoney(c), duplicate: true };
  const bad = sabotageProblem(c, now);
  if (bad || !c) return { ok: false, reason: bad ?? '頼めません' };
  if (op.k === 'view') return { ok: true, view: sabotageView(m, c, now), money: ugMoney(c) };
  return order(m, c, op, key, now, rand);
}

function order(m: MarketState, c: MarketCompany, op: Extract<SabotageOp, { k: 'order' }>, key: string, now: number, rand: number): SabotageResult {
  const fail = (reason: string): SabotageResult => ({ ok: false, reason, view: sabotageView(m, c, now) });
  if (syncPending(m, now)) return fail('0時の計算中です。終わってから頼めます');
  if (!SABOTAGE_LEVELS.includes(op.level)) return fail('工作の内容を選んでください');
  const t = m.companies.find((x) => x.id === op.target);
  if (!t || t.id === c.id || t.status !== 'active') return fail('工作を頼める会社ではありません');
  const st = targetStores(m, c, t, now).find((x) => x.token === op.store);
  if (!st) return fail('その店は選べません（探偵の LEVEL 3・4 の調査で分かった店だけ頼めます。閉めた店・秘匿中の店は選べません）');
  const busy = storeBusy(m, t, st.id);
  if (busy?.code === 'pending') return fail('その店にはほかの工作が実行を待っています（1店につき1件まで）');
  if (busy?.code === 'cool') return fail(`その店はしばらく警戒されています（あと${busy.days ?? SABOTAGE.cooldownDays}営業日は頼めません）`);
  if (busy?.code === 'wreck') return fail('その店は壊れていて営業していません');
  const b = bookOf(m);
  if (b.jobs.filter((j) => j.status === 'pending').length >= SABOTAGE.maxPending) return fail('魔人は今、手が空いていません。少し待ってから頼んでください');
  const mult = Math.max(1, Math.min(SABOTAGE.maxMult, Math.round(op.mult)));
  const fee = sabotageFee(op.level, mult);
  const rate = sabotageRate(mult);
  if (ugSpendable(c) < fee) return fail(`お金が足りません（${yen(fee)}）`);
  const info = SABOTAGE_INFO[op.level];
  if (!serverCash(m, c, 'sabotage', -fee, `緑色の魔人への工作の依頼（${t.name}の${st.label}・${info.name}）`, `sabotage:${key}`)) return fail('頼めませんでした');
  b.seq++;
  const id = `sb${b.seq}`;
  const h = (hashString(`${m.seed}:${id}:${key}`) % 10_000) / 10_000;
  const job: SabotageJob = {
    id,
    requesterId: c.id,
    requesterName: c.name,
    targetId: t.id,
    targetName: t.name,
    storeId: st.id,
    storeLabel: st.label,
    level: op.level,
    mult,
    fee,
    rate,
    success: Number.isFinite(rand) && rand >= 0 && rand < rate,
    orderedAt: now,
    day: sabotageDayOf(t),
    at: SABOTAGE.atFrom + (SABOTAGE.atTo - SABOTAGE.atFrom) * h,
    status: 'pending',
  };
  b.jobs.push(job);
  return {
    ok: true,
    view: sabotageView(m, c, now),
    money: ugMoney(c),
    text: `緑色の魔人が引き受けました（${t.name}の${st.label}に${info.icon}${info.name}・成功率${Math.round(rate * 100)}%）。相手の次の営業日に実行します`,
  };
}
