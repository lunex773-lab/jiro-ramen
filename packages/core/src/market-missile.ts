// 核ミサイルと核シェルター: 共通市場の側（じろ8。docs/JIRO8_PLAN.md。店の側は sim/missile.ts）。
// オーナーの判断: ミサイル5億円。ライバル企業の店を選ぶと、その都道府県の店すべてが対象（撃った会社の店も巻き込まれる）。
// 対象の会社それぞれの営業日で5日後、その日の営業中のランダムな時刻に着弾する。発射が決まった時点で対象の会社に知らせる
// （撃った会社の名前を出す）。AI 企業も狙え、AI 企業はお金が足りれば対象の店にシェルターを買う。

import { BALANCE } from './data/balance';
import { PREFECTURES } from './data/municipalities';
import { log, playerCompany, storeLocationIn, syncPending, type MarketCompany, type MarketState } from './market';
import { cash, recordPL } from './sim/economy';
import { applyStrike, buyShelter, shelterState } from './sim/missile';
import { storeDisplayName } from './sim/stores';
import { makeCtx } from './sim/notices';
import type { GameState, Id, StrikeAlert, StrikeOrder } from './types';
import { hashString } from './util';

const X = () => BALANCE.missile;

/** 会社ごとの着弾の予定 */
export interface StrikeSchedule {
  /** 着弾する営業日 */
  day: number;
  /** 営業時間の中の割合 */
  at: number;
  status: 'pending' | 'done';
}

export interface MissileStrike {
  id: Id;
  attackerId: Id;
  attackerName: string;
  /** 都道府県のコード（2桁）と名前 */
  pref: string;
  prefName: string;
  targetCompanyId: Id;
  targetStoreName: string;
  launchedAt: number;
  schedule: Record<Id, StrikeSchedule>;
}

/** その会社の、その都道府県にある店 */
function storesIn(m: MarketState, c: MarketCompany, pref: string): Id[] {
  return c.state.company.stores.filter((e) => storeLocationIn(m, e).slice(0, 2) === pref).map((e) => e.id);
}

/** その会社の「今日」（営業中ならその日、営業していなければ最後に済んだ日） */
function todayOf(c: MarketCompany): number {
  return c.openDay ? c.openDay.gameDate : c.progress.lastProcessedGameDate;
}

/** 次に営業する日（営業中ならその日） */
function nextDay(c: MarketCompany): number {
  return c.openDay ? c.openDay.gameDate : c.progress.lastProcessedGameDate + 1;
}

/** 撃てない理由（撃てるなら null） */
export function launchProblem(m: MarketState, ownerId: string, targetCompanyId: string, targetStoreId: string, now: number): string | null {
  const me = playerCompany(m, ownerId);
  if (!me || me.status !== 'active') return '市場で営業している会社だけが撃てます';
  if (me.openDay) return '営業中は撃てません（その日の営業データを送ってから、市場の画面で撃てます）';
  if (syncPending(m, now)) return '0時の計算中です。終わってから撃てます';
  if (targetCompanyId === me.id) return 'ライバル企業の店を選んでください';
  const t = m.companies.find((c) => c.id === targetCompanyId && c.status === 'active');
  const entry = t?.state.company.stores.find((e) => e.id === targetStoreId);
  if (!t || !entry) return '狙う店が見つかりません';
  const pref = storeLocationIn(m, entry).slice(0, 2);
  if (!PREFECTURES[pref]) return '狙う店の場所がわかりません';
  if (me.state.money < X().price) return `資金が足りません（¥${X().price.toLocaleString('ja-JP')}）`;
  return null;
}

/** 撃ったら巻き込まれる自分の店（確かめの画面に出す） */
export function ownStoresInTarget(m: MarketState, ownerId: string, targetCompanyId: string, targetStoreId: string): string[] {
  const me = playerCompany(m, ownerId);
  const t = m.companies.find((c) => c.id === targetCompanyId);
  const entry = t?.state.company.stores.find((e) => e.id === targetStoreId);
  if (!me || !entry) return [];
  const pref = storeLocationIn(m, entry).slice(0, 2);
  return me.state.company.stores.filter((e) => storeLocationIn(m, e).slice(0, 2) === pref).map((e) => storeDisplayName(me.state, e));
}

/**
 * 核ミサイルを撃つ（市場の画面から。撃った会社のお金を5億円減らし、その都道府県に店がある会社すべてに着弾の予定を作る）。
 * AI 企業は、お金が足りれば対象の店にシェルターを買う
 */
export function launchMissile(m: MarketState, ownerId: string, targetCompanyId: string, targetStoreId: string, now: number): { ok: true; strike: MissileStrike } | { ok: false; reason: string } {
  const bad = launchProblem(m, ownerId, targetCompanyId, targetStoreId, now);
  if (bad) return { ok: false, reason: bad };
  const me = playerCompany(m, ownerId)!;
  const target = m.companies.find((c) => c.id === targetCompanyId)!;
  const entry = target.state.company.stores.find((e) => e.id === targetStoreId)!;
  const pref = storeLocationIn(m, entry).slice(0, 2);
  const prefName = PREFECTURES[pref] ?? pref;
  const id = `ms${(m.strikeSeq = (m.strikeSeq ?? 0) + 1)}`;
  const ctx = makeCtx();
  if (!cash(me.state, 'weapon', -X().price, `核ミサイル（${prefName}へ）`, `missile:${m.id}:${id}`)) return { ok: false, reason: '資金が足りません' };
  recordPL(me.state, 'capex', X().price);
  me.progress.stateVersion += 1;
  const strike: MissileStrike = { id, attackerId: me.id, attackerName: me.name, pref, prefName, targetCompanyId, targetStoreName: storeDisplayName(target.state, entry), launchedAt: now, schedule: {} };
  for (const c of m.companies) {
    if (c.status !== 'active') continue;
    const stores = storesIn(m, c, pref);
    if (stores.length === 0) continue;
    const h = (hashString(`${m.seed}:${id}:${c.id}`) % 10_000) / 10_000;
    strike.schedule[c.id] = { day: todayOf(c) + X().delayDays, at: X().atFrom + (X().atTo - X().atFrom) * h, status: 'pending' };
    // AI 企業はお金が足りればシェルターを買う（営業していない間の状態を直す）
    if (c.kind === 'ai') {
      let bought = 0;
      for (const sid of stores) {
        const e = c.state.company.stores.find((x) => x.id === sid);
        if (!e || shelterState(e, c.state.day) !== 'none') continue;
        if (c.state.money < X().shelterPrice + X().aiReserve) break;
        const keep = c.state.phase;
        if (keep !== 'prep' && keep !== 'closed') continue;
        if (buyShelter(c.state, ctx, sid).ok) bought += 1;
      }
      if (bought > 0) {
        c.progress.stateVersion += 1;
        log(m, c.id, `${c.name}は核シェルターを${bought}店に備えました`);
      }
    }
  }
  (m.strikes ??= []).push(strike);
  if (m.strikes.length > 40) m.strikes.splice(0, m.strikes.length - 40);
  log(m, me.id, `☢ ${me.name}が${prefName}の${strike.targetStoreName}を狙って核ミサイルを発射しました（${prefName}の店すべてが対象・各社の${X().delayDays}営業日後に着弾）`);
  return { ok: true, strike };
}

/** その会社のその営業日に着弾する指示（なければ null）。対象の店は今の店から決める */
export function strikeOrderFor(m: MarketState, c: MarketCompany, gameDate: number): StrikeOrder | null {
  for (const st of m.strikes ?? []) {
    const sc = st.schedule[c.id];
    if (!sc || sc.status !== 'pending' || sc.day !== gameDate) continue;
    return { id: st.id, gameDate, at: sc.at, stores: storesIn(m, c, st.pref), attackerName: st.attackerName, prefName: st.prefName };
  }
  return null;
}

/** その会社に向かっている核ミサイルの知らせ */
export function strikeAlertsFor(m: MarketState, c: MarketCompany): StrikeAlert[] {
  const base = nextDay(c);
  const out: StrikeAlert[] = [];
  for (const st of m.strikes ?? []) {
    const sc = st.schedule[c.id];
    if (!sc || sc.status !== 'pending') continue;
    const ids = storesIn(m, c, st.pref);
    out.push({ id: st.id, attackerName: st.attackerName, prefName: st.prefName, day: sc.day, daysLeft: Math.max(0, sc.day - base), stores: c.state.company.stores.filter((e) => ids.includes(e.id)).map((e) => storeDisplayName(c.state, e)) });
  }
  return out.sort((a, b) => a.day - b.day);
}

/** 着弾が済んだ（日を受け取った・自動営業した） */
export function markStrikesDone(m: MarketState, c: MarketCompany, gameDate: number): void {
  for (const st of m.strikes ?? []) {
    const sc = st.schedule[c.id];
    if (sc && sc.status === 'pending' && sc.day <= gameDate) sc.status = 'done';
  }
}

/** 0時の自動営業の朝に当てる（その日から休業）。当てた指示の id（なければ null） */
export function applyAutoStrike(m: MarketState, c: MarketCompany, s: GameState, day: number): string | null {
  const order = strikeOrderFor(m, c, day);
  if (!order) return null;
  applyStrike(s, makeCtx(), order, 'auto');
  log(m, c.id, `☢ ${order.attackerName}の核ミサイルが${c.name}の${order.prefName}の店に着弾しました`, day);
  return order.id;
}

/** 市場の画面に出す核ミサイルの様子 */
export interface StrikeView {
  price: number;
  shelterPrice: number;
  delayDays: number;
  closeDays: number;
  /** 最近の発射（新しい順） */
  news: { id: Id; attackerName: string; prefName: string; targetStoreName: string; launchedAt: number }[];
  /** 自分の会社に向かっているもの */
  incoming: StrikeAlert[];
  /** 狙える店（ほかの会社の店） */
  targets: { companyId: Id; companyName: string; kind: string; storeId: Id; storeName: string; pref: string; prefName: string; shelter: 'none' | 'ready' | 'active' }[];
  /** 自分の店の都道府県（撃つと巻き込まれるかの確かめに使う） */
  myPrefs: string[];
}

export function strikeView(m: MarketState, ownerId: string | null): StrikeView {
  const me = ownerId ? playerCompany(m, ownerId) : null;
  const targets: StrikeView['targets'] = [];
  for (const c of m.companies) {
    if (c.status !== 'active' || c === me) continue;
    for (const e of c.state.company.stores) {
      const pref = storeLocationIn(m, e).slice(0, 2);
      targets.push({ companyId: c.id, companyName: c.name, kind: c.kind, storeId: e.id, storeName: storeDisplayName(c.state, e), pref, prefName: PREFECTURES[pref] ?? '', shelter: shelterState(e, c.state.day) });
    }
  }
  return {
    price: X().price,
    shelterPrice: X().shelterPrice,
    delayDays: X().delayDays,
    closeDays: X().closeDays,
    news: [...(m.strikes ?? [])].reverse().slice(0, 10).map((x) => ({ id: x.id, attackerName: x.attackerName, prefName: x.prefName, targetStoreName: x.targetStoreName, launchedAt: x.launchedAt })),
    incoming: me ? strikeAlertsFor(m, me) : [],
    targets,
    myPrefs: me ? [...new Set(me.state.company.stores.map((e) => storeLocationIn(m, e).slice(0, 2)))] : [],
  };
}
