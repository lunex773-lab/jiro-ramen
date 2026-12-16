// 核ミサイルと核シェルター: 共通市場の側（じろ8。docs/JIRO8_PLAN.md。店の側は sim/missile.ts）。
// オーナーの判断: ミサイル5億円。ライバル企業の店を選ぶと、その都道府県の店すべてが対象（撃った会社の店も巻き込まれる）。
// 地下の計画 2026-12-01（オーナーの判断）: 核ミサイルは地下の闇取引所で買い、地上の保管庫から都道府県（47 すべてから）を選んで撃つ。会社は指定しない。
// 対象の会社それぞれの営業日で5日後、その日の営業中のランダムな時刻に着弾する。発射が決まった時点で対象の会社に知らせる
// （撃った会社の名前を出す）。AI 企業も狙え、AI 企業はお金が足りれば対象の店にシェルターを買う。
// 統合修正 v2.0 WAR-001〜003（2026-12-16。オーナーの判断 Q8・Q9）: 兵器は弾道ミサイルZ（¥100億・都道府県。今までの核ミサイルの置き換え）と
// 核ミサイル超（¥1兆・地方。sim/location.ts の REGION_PREFS）。どちらも撃った会社・兵器・地域を知らせ、着弾の被害は各社の店の知らせに出る。
// 撃った記録（m.strikes）はサーバーに残る（最近 40 件）。前の保存の着弾待ち（兵器の種類がない）は弾道ミサイルZとして着弾する

import { BALANCE } from './data/balance';
import { PREFECTURES } from './data/municipalities';
import { STRIKE_WEAPONS, strikeWeaponName, type StrikeWeaponId } from './data/weapons';
import { REGION_PREFS } from './sim/location';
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
  /** 都道府県のコード（2桁）と名前（核ミサイル超は pref が空で、prefName は「関東地方」など） */
  pref: string;
  prefName: string;
  /** 兵器（ない = 弾道ミサイルZ） */
  weapon?: 'super';
  /** 核ミサイル超の地方（REGION_PREFS のキー） */
  region?: string;
  targetCompanyId: Id;
  targetStoreName: string;
  launchedAt: number;
  schedule: Record<Id, StrikeSchedule>;
}

/** 地方の名前（北海道はそのまま。ほかは「関東地方」など） */
export function regionLabel(region: string): string {
  return region === '北海道' ? '北海道' : `${region}地方`;
}

/** 兵器の対象の都道府県（弾道ミサイルZは 1 つ、核ミサイル超は地方の全部） */
export function strikeAreaPrefs(weapon: StrikeWeaponId, area: string): readonly string[] {
  return weapon === 'super' ? (Object.hasOwn(REGION_PREFS, area) ? REGION_PREFS[area]! : []) : [area];
}

/** 対象の地域の名前 */
export function strikeAreaName(weapon: StrikeWeaponId, area: string): string {
  return weapon === 'super' ? regionLabel(area) : Object.hasOwn(PREFECTURES, area) ? PREFECTURES[area]! : area;
}

function prefsOf(st: MissileStrike): readonly string[] {
  return st.weapon === 'super' ? strikeAreaPrefs('super', st.region ?? '') : [st.pref];
}

/** その会社の、その地域（都道府県のリスト）にある店 */
function storesIn(m: MarketState, c: MarketCompany, prefs: readonly string[]): Id[] {
  return c.state.company.stores.filter((e) => prefs.includes(storeLocationIn(m, e).slice(0, 2))).map((e) => e.id);
}

/** その会社の「今日」（営業中ならその日、営業していなければ最後に済んだ日） */
function todayOf(c: MarketCompany): number {
  return c.openDay ? c.openDay.gameDate : c.progress.lastProcessedGameDate;
}

/** 次に営業する日（営業中ならその日） */
function nextDay(c: MarketCompany): number {
  return c.openDay ? c.openDay.gameDate : c.progress.lastProcessedGameDate + 1;
}

/**
 * 撃てない理由（撃てるなら null）。兵器は地下の闇取引所で買って保管庫に入れておく（地下の計画 2026-12-01）。
 * area は弾道ミサイルZなら都道府県のコード（2桁）、核ミサイル超なら地方（REGION_PREFS のキー）
 */
export function launchProblem(m: MarketState, ownerId: string, area: string, now: number, weapon: StrikeWeaponId = 'z'): string | null {
  const me = playerCompany(m, ownerId);
  if (!me || me.status !== 'active') return '市場で営業している会社だけが撃てます';
  if (!Object.hasOwn(STRIKE_WEAPONS, weapon)) return '兵器を選んでください';
  if (syncPending(m, now)) return '0時の計算中です。終わってから撃てます';
  if (!Object.hasOwn(weapon === 'super' ? REGION_PREFS : PREFECTURES, area)) return `着弾させる${STRIKE_WEAPONS[weapon].scopeLabel}を選んでください`;
  const have = weapon === 'super' ? (me.state.armory?.superNukes ?? 0) : (me.state.armory?.missiles ?? 0);
  if (have < 1) return `保管庫に${strikeWeaponName(weapon)}がありません（地下の闇取引所で買えます）`;
  // 始めていない次の日の条件は取り消す。始めている日があるときは撃てない
  const o = me.openDay;
  if (o && (o.baseVersion !== me.progress.stateVersion || (!!me.checkpoint && me.checkpoint.token === o.token))) return '営業中は撃てません（その日の営業データを送ってから撃てます）';
  return null;
}

/** 撃ったら巻き込まれる自分の店（確かめの画面に出す） */
export function ownStoresInPref(m: MarketState, ownerId: string, area: string, weapon: StrikeWeaponId = 'z'): string[] {
  const me = playerCompany(m, ownerId);
  if (!me) return [];
  const prefs = strikeAreaPrefs(weapon, area);
  return me.state.company.stores.filter((e) => prefs.includes(storeLocationIn(m, e).slice(0, 2))).map((e) => storeDisplayName(me.state, e));
}

/**
 * 核ミサイルを撃つ（地上の保管庫から。オーナーの判断 2026-12-01）: 保管庫の核ミサイルを 1 発使い、選んだ都道府県に店がある会社すべて
 * （撃った会社・AI 企業も）に着弾の予定を作る。特定の会社は狙わない。店のない都道府県なら誰にも当たらない。
 * AI 企業は、お金が足りれば対象の店にシェルターを買う
 */
export function launchMissile(m: MarketState, ownerId: string, area: string, now: number, weapon: StrikeWeaponId = 'z'): { ok: true; strike: MissileStrike } | { ok: false; reason: string } {
  const bad = launchProblem(m, ownerId, area, now, weapon);
  if (bad) return { ok: false, reason: bad };
  const me = playerCompany(m, ownerId)!;
  releaseUnstartedDay(me);
  const prefName = strikeAreaName(weapon, area);
  const prefs = strikeAreaPrefs(weapon, area);
  const wname = strikeWeaponName(weapon);
  const id = `ms${(m.strikeSeq = (m.strikeSeq ?? 0) + 1)}`;
  const ctx = makeCtx();
  // 保管庫の兵器を 1 発減らす（company-money.ts の入口。端末は差分を受け取って手元の保管庫も減らす）
  commitServerOp(m, me, { arm: weapon === 'super' ? { superNukes: -1 } : { missiles: -1 } });
  const strike: MissileStrike = {
    id,
    attackerId: me.id,
    attackerName: me.name,
    pref: weapon === 'super' ? '' : area,
    prefName,
    ...(weapon === 'super' ? { weapon: 'super' as const, region: area } : {}),
    targetCompanyId: '',
    targetStoreName: '',
    launchedAt: now,
    schedule: {},
  };
  for (const c of m.companies) {
    if (c.status !== 'active') continue;
    const stores = storesIn(m, c, prefs);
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
  log(m, me.id, `☢ ${me.name}が${prefName}に${wname}を発射しました（${prefName}に店がある会社すべて〔${Object.keys(strike.schedule).length}社〕が対象・各社の${X().delayDays}営業日後に着弾）`);
  return { ok: true, strike };
}

/** その会社のその営業日に着弾する指示（なければ null）。対象の店は今の店から決める */
export function strikeOrderFor(m: MarketState, c: MarketCompany, gameDate: number): StrikeOrder | null {
  for (const st of m.strikes ?? []) {
    const sc = st.schedule[c.id];
    if (!sc || sc.status !== 'pending' || sc.day !== gameDate) continue;
    return { id: st.id, gameDate, at: sc.at, stores: storesIn(m, c, prefsOf(st)), attackerName: st.attackerName, prefName: st.prefName, ...(st.weapon === 'super' ? { weapon: 'super' as const } : {}) };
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
    const ids = storesIn(m, c, prefsOf(st));
    out.push({
      id: st.id,
      attackerName: st.attackerName,
      prefName: st.prefName,
      ...(st.weapon === 'super' ? { weapon: 'super' as const } : {}),
      day: sc.day,
      daysLeft: Math.max(0, sc.day - base),
      stores: c.state.company.stores.filter((e) => ids.includes(e.id)).map((e) => storeDisplayName(c.state, e)),
    });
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
  logStrikeLanded(m, c, order, s, day);
  return order.id;
}

/**
 * 着弾の被害を市場の記録に残す（兵器・撃った会社・地域・被害。統合修正 v2.0）。0時の自動営業と、端末から受け取った日の両方で呼ぶ。
 * s は着弾のあとの会社の状態
 */
export function logStrikeLanded(m: MarketState, c: MarketCompany, order: StrikeOrder, s: GameState, day: number): void {
  let hit = 0;
  let half = 0;
  let guarded = 0;
  let close = 0;
  for (const id of order.stores) {
    const e = s.company.stores.find((x) => x.id === id);
    if (!e) continue;
    if (e.shelter?.status === 'active' && e.shelter.strikeId === order.id) guarded += 1;
    else if (e.strikeHit?.strikeId === order.id) {
      hit += 1;
      if (e.strikeHit.closeDays !== undefined) half += 1;
      close = Math.max(close, e.strikeHit.closeDays ?? X().closeDays);
    }
  }
  const parts: string[] = [];
  if (hit > 0) parts.push(`${hit}店が被害${half > 0 ? `（うち${half}店はシェルターで半分）` : ''}・最長${close}営業日の休業`);
  if (guarded > 0) parts.push(`${guarded}店はシェルターが防いだ`);
  log(m, c.id, `☢ ${order.attackerName}の${strikeWeaponName(order.weapon)}が${c.name}の${order.prefName}の店に着弾しました${parts.length > 0 ? `（${parts.join('・')}）` : ''}`, day);
}

/** 市場の画面に出す核ミサイルの様子（ほかの会社の店の場所は出さない。地下の計画 2026-12-01） */
export interface StrikeView {
  /** 弾道ミサイルZの値段 */
  price: number;
  /** 核ミサイル超の値段 */
  superPrice: number;
  shelterPrice: number;
  delayDays: number;
  closeDays: number;
  /** 最近の発射（新しい順。撃った会社・兵器・地域・日時）。着弾が済んだものは入れない（オーナーの判断 2026-12-16） */
  news: { id: Id; attackerName: string; prefName: string; launchedAt: number; weapon?: 'super'; /** 対象になった会社の数 */ targets?: number }[];
  /** 自分の会社に向かっているもの */
  incoming: StrikeAlert[];
  /** 自分の店の都道府県（撃つと巻き込まれるかの確かめに使う） */
  myPrefs: string[];
  /** 保管庫の弾道ミサイルZの数 */
  missiles: number;
  /** 保管庫の核ミサイル超の数 */
  superNukes: number;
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
    superPrice: X().superPrice,
    shelterPrice: X().shelterPrice,
    delayDays: X().delayDays,
    closeDays: X().closeDays,
    news: [...(m.strikes ?? [])]
      .reverse()
      .filter((x) => !strikeLanded(m, x, now))
      .slice(0, 10)
      .map((x) => ({
        id: x.id,
        attackerName: x.attackerName,
        prefName: x.prefName,
        launchedAt: x.launchedAt,
        targets: Object.keys(x.schedule).length,
        ...(x.weapon === 'super' ? { weapon: 'super' as const } : {}),
      })),
    incoming: me ? strikeAlertsFor(m, me) : [],
    myPrefs: me ? [...new Set(me.state.company.stores.map((e) => storeLocationIn(m, e).slice(0, 2)))] : [],
    missiles: me?.state.armory?.missiles ?? 0,
    superNukes: me?.state.armory?.superNukes ?? 0,
  };
}
