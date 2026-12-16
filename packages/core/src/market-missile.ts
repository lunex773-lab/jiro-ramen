// 核ミサイルと核シェルター: 共通市場の側（じろ8。docs/JIRO8_PLAN.md。店の側は sim/missile.ts）。
// オーナーの判断: ミサイル5億円。ライバル企業の店を選ぶと、その都道府県の店すべてが対象（撃った会社の店も巻き込まれる）。
// 地下の計画 2026-12-01（オーナーの判断）: 核ミサイルは地下の闇取引所で買い、地上の保管庫から都道府県（47 すべてから）を選んで撃つ。会社は指定しない。
// 対象の会社それぞれの営業日で5日後、その日の営業中のランダムな時刻に着弾する。発射が決まった時点で対象の会社に知らせる
// （撃った会社の名前を出す）。AI 企業も狙え、AI 企業はお金が足りれば対象の店にシェルターを買う。

import { BALANCE } from './data/balance';
import { PREFECTURES } from './data/municipalities';
import { log, playerCompany, storeLocationIn, syncPending, type MarketCompany, type MarketState } from './market';
import { releaseUnstartedDay } from './underground/market-link';
import { commitServerOp } from './company-money';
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

/** 撃てない理由（撃てるなら null）。核ミサイルは地下の闇取引所で買って保管庫に入れておく（地下の計画 2026-12-01） */
export function launchProblem(m: MarketState, ownerId: string, pref: string, now: number): string | null {
  const me = playerCompany(m, ownerId);
  if (!me || me.status !== 'active') return '市場で営業している会社だけが撃てます';
  if (syncPending(m, now)) return '0時の計算中です。終わってから撃てます';
  if (!PREFECTURES[pref]) return '着弾させる都道府県を選んでください';
  if ((me.state.armory?.missiles ?? 0) < 1) return '保管庫に核ミサイルがありません（地下の闇取引所で買えます）';
  // 始めていない次の日の条件は取り消す。始めている日があるときは撃てない
  const o = me.openDay;
  if (o && (o.baseVersion !== me.progress.stateVersion || (!!me.checkpoint && me.checkpoint.token === o.token))) return '営業中は撃てません（その日の営業データを送ってから撃てます）';
  return null;
}

/** 撃ったら巻き込まれる自分の店（確かめの画面に出す） */
export function ownStoresInPref(m: MarketState, ownerId: string, pref: string): string[] {
  const me = playerCompany(m, ownerId);
  if (!me) return [];
  return me.state.company.stores.filter((e) => storeLocationIn(m, e).slice(0, 2) === pref).map((e) => storeDisplayName(me.state, e));
}

/**
 * 核ミサイルを撃つ（地上の保管庫から。オーナーの判断 2026-12-01）: 保管庫の核ミサイルを 1 発使い、選んだ都道府県に店がある会社すべて
 * （撃った会社・AI 企業も）に着弾の予定を作る。特定の会社は狙わない。店のない都道府県なら誰にも当たらない。
 * AI 企業は、お金が足りれば対象の店にシェルターを買う
 */
export function launchMissile(m: MarketState, ownerId: string, pref: string, now: number): { ok: true; strike: MissileStrike } | { ok: false; reason: string } {
  const bad = launchProblem(m, ownerId, pref, now);
  if (bad) return { ok: false, reason: bad };
  const me = playerCompany(m, ownerId)!;
  releaseUnstartedDay(me);
  const prefName = PREFECTURES[pref] ?? pref;
  const id = `ms${(m.strikeSeq = (m.strikeSeq ?? 0) + 1)}`;
  const ctx = makeCtx();
  // 保管庫の核ミサイルを 1 発減らす（company-money.ts の入口。端末は差分を受け取って手元の保管庫も減らす）
  commitServerOp(m, me, { arm: { missiles: -1 } });
  const strike: MissileStrike = { id, attackerId: me.id, attackerName: me.name, pref, prefName, targetCompanyId: '', targetStoreName: '', launchedAt: now, schedule: {} };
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
  log(m, me.id, `☢ ${me.name}が${prefName}に核ミサイルを発射しました（${prefName}に店がある会社すべてが対象・各社の${X().delayDays}営業日後に着弾）`);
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

/** 市場の画面に出す核ミサイルの様子（ほかの会社の店の場所は出さない。地下の計画 2026-12-01） */
export interface StrikeView {
  price: number;
  shelterPrice: number;
  delayDays: number;
  closeDays: number;
  /** 最近の発射（新しい順。撃った会社と都道府県）。着弾が済んだものは入れない（オーナーの判断 2026-12-16） */
  news: { id: Id; attackerName: string; prefName: string; launchedAt: number }[];
  /** 自分の会社に向かっているもの */
  incoming: StrikeAlert[];
  /** 自分の店の都道府県（撃つと巻き込まれるかの確かめに使う） */
  myPrefs: string[];
  /** 保管庫の核ミサイルの数 */
  missiles: number;
}

/**
 * 着弾が済んだか（知らせを消す目安）。営業している会社の予定がすべて済んだら済み。どの会社にも当たらない発射
 * （店のない都道府県）と、途中で破産・退出した会社の予定は、撃ってから着弾までの日数がたてば済みとみなす
 * （前は 7 日間ずっと出たままで、着弾のあとも消えなかった。オーナーの報告 2026-12-16）
 */
export function strikeLanded(m: MarketState, st: MissileStrike, now: number): boolean {
  if (now - st.launchedAt >= (X().delayDays + 2) * 86_400_000) return true;
  let waiting = false;
  for (const [cid, sc] of Object.entries(st.schedule)) {
    if (sc.status === 'done') continue;
    const c = m.companies.find((x) => x.id === cid);
    if (!c || c.status !== 'active') continue;
    waiting = true;
  }
  if (waiting) return false;
  // 予定が1つもない（誰にも当たらない）: 着弾の日数がたつまでは知らせる
  return Object.keys(st.schedule).length > 0 || now - st.launchedAt >= X().delayDays * 86_400_000;
}

export function strikeView(m: MarketState, ownerId: string | null, now = Date.now()): StrikeView {
  const me = ownerId ? playerCompany(m, ownerId) : null;
  return {
    price: X().price,
    shelterPrice: X().shelterPrice,
    delayDays: X().delayDays,
    closeDays: X().closeDays,
    news: [...(m.strikes ?? [])]
      .reverse()
      .filter((x) => !strikeLanded(m, x, now))
      .slice(0, 10)
      .map((x) => ({ id: x.id, attackerName: x.attackerName, prefName: x.prefName, launchedAt: x.launchedAt })),
    incoming: me ? strikeAlertsFor(m, me) : [],
    myPrefs: me ? [...new Set(me.state.company.stores.map((e) => storeLocationIn(m, e).slice(0, 2)))] : [],
    missiles: me?.state.armory?.missiles ?? 0,
  };
}
