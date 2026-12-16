// 出店と店の切り替え（統合進化設計書 v2.1 Phase 2-3）。
// プレイヤーがいる店の中身は GameState の店の部分にあり、ほかの店は stores[].snapshot にある。
// 店を切り替えるときは、閉店後（精算のあと・次の日の前）に中身を入れ替える。会社のお金・借入・キャリアは変わらない。

import { DEFAULT_HOURS, hoursProblem } from './hours';
import { remapShiftsForHours, storeEmployees } from './shift-plan';
import { dailyWageOf, injuredOn, keepTodayPlan, shiftFor, shiftsOf } from './staff';
import type { StoreHours } from '../types';
import { BALANCE } from '../data/balance';
import { INGREDIENTS } from '../data/ingredients';
import { PROPERTIES, PROPERTY_CANDIDATES } from '../data/properties';
import { STAGES, staffCapForStage } from '../data/stages';
import { fillNewStore } from '../state';
import type { ClosedStore, DayReport, DayStats, Employee, GameState, Id, ShiftDay, StoreEntry, StorePolicy, TransferRecord } from '../types';
import { EQUIPMENT } from '../data/equipment';
import { resaleValue } from './equipment';
import { clamp, newId } from '../util';
import { activeStore, DEFAULT_POLICY, ensureCompany, putStore, storeReport, takeStore } from './company';
import { cash, emptyDayStats, foldIntoLastReport, recordPL, STAT_MONEY } from './economy';
import { addLot, consume, packPriceOf, stockOf } from './inventory';
import { emit, notify, type SimCtx } from './notices';
import { runManagerDay } from './manager';
import { locationInfo, locationProblem, storeRangeProblem } from './location';
import { newFame } from './fame';

/** 店の表示名（1店舗目は店名の変更に合わせる） */
export function storeDisplayName(s: GameState, entry: StoreEntry): string {
  return entry.propertyId === 'home' ? s.shopName : entry.name;
}

/** 店名の長さの上限（文字数） */
export const STORE_NAME_MAX = 20;

/** 店名に使える形にする（制御文字を除き、空白をまとめ、前後の空白を取り、20文字まで） */
export function cleanStoreName(v: unknown): string {
  const t = String(v ?? '')
    .replace(/[\t\n\r]/g, ' ')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(t).slice(0, STORE_NAME_MAX).join('').trim();
}

/** 2店目以降に自動で付ける名前（屋号＋市区町村＋地域＋店。場所がなければ屋号＋地域＋店） */
export function autoStoreName(shopName: string, entry: StoreEntry): string | null {
  const prop = PROPERTIES[entry.propertyId];
  if (!prop) return null;
  const city = locationInfo(entry.location)?.name ?? '';
  return `${shopName} ${city}${prop.area}店`;
}

/**
 * 店の場所を決める（場所のない店だけ・1回だけ。1店目の場所をあとで決めるときと、前のセーブの店）。
 * 支店の名前が自動の名前のままなら、場所を入れた名前にする
 */
export function setStoreLocation(s: GameState, storeId: Id, location: string): { ok: boolean; reason?: string } {
  const entry = s.company?.stores.find((x) => x.id === storeId);
  if (!entry) return { ok: false, reason: '店が見つかりません' };
  if (entry.location) return { ok: false, reason: 'この店の場所はもう決まっています' };
  const problem = locationProblem(location) ?? (location ? null : '場所を選んでください');
  if (problem) return { ok: false, reason: problem };
  const before = autoStoreName(s.shopName, entry);
  entry.location = location;
  if (entry.propertyId !== 'home' && entry.name === before) entry.name = autoStoreName(s.shopName, entry) ?? entry.name;
  return { ok: true };
}

/**
 * 屋号（会社と本店の名前）を変える。2店目以降で自動で付けた名前（屋号＋地域＋店）のままの店は、新しい屋号に合わせる
 * （自分で名前を付けた店はそのまま）
 */
export function renameShop(s: GameState, raw: unknown): { ok: boolean; reason?: string } {
  const name = cleanStoreName(raw);
  if (!name) return { ok: false, reason: '店名を入力してください' };
  const old = s.shopName;
  s.shopName = name;
  for (const entry of s.company?.stores ?? []) {
    if (entry.propertyId === 'home') entry.name = name;
    else if (entry.name === autoStoreName(old, entry)) entry.name = autoStoreName(name, entry) ?? entry.name;
  }
  return { ok: true };
}

/** 店の名前を変える（本店なら屋号を変える） */
export function renameStore(s: GameState, storeId: Id, raw: unknown): { ok: boolean; reason?: string } {
  const entry = s.company?.stores.find((x) => x.id === storeId);
  if (!entry) return { ok: false, reason: '店が見つかりません' };
  if (entry.propertyId === 'home') return renameShop(s, raw);
  const name = cleanStoreName(raw);
  if (!name) return { ok: false, reason: '店名を入力してください' };
  entry.name = name;
  return { ok: true };
}

/** 店の段階と評判（プレイヤーがいる店は GameState、いない店はしまった中身） */
export function storeStatus(s: GameState, entry: StoreEntry): { stage: number; reputation: number; employees: Employee[] } {
  if (!entry.snapshot) return { stage: s.career.stage, reputation: s.reputation, employees: s.employees };
  return { stage: entry.snapshot.stage, reputation: entry.snapshot.reputation, employees: entry.snapshot.employees };
}

// ───────────────────────── 出店 ─────────────────────────

/**
 * 評判が出店の条件（★4.0 など）に届いているか。画面は評判を小数第1位で見せる（★3.95 → ★4.0）ので、判定も見せている値で行う。
 * 前は ★4.0 と見えているのに 3.95〜3.99 だと出店できなかった（オーナーの報告・判断 2026-12-16）
 */
export function reputationReaches(reputation: number, need: number): boolean {
  return Number(reputation.toFixed(1)) >= need;
}

/** 出店できない理由（できるなら null） */
export function openStoreProblem(s: GameState, propertyId: string, managerId: Id, location?: string | null): string | null {
  const c = ensureCompany(s);
  const B = BALANCE.company;
  const prop = PROPERTIES[propertyId];
  if (s.tutorial) return 'チュートリアル中は出店できません';
  if (s.phase !== 'closed') return '閉店後にだけ出店できます';
  if (!prop || !PROPERTY_CANDIDATES.includes(propertyId)) return '物件が見つかりません';
  // 店の数の上限はない（じろ1 Q3）。同じ市区町村の同じ種類の物件（駅前など）には1店まで。範囲は本店の場所から（2〜5店目は同じ都道府県…）
  if (location !== undefined) {
    const range = storeRangeProblem(s, location);
    if (range) return range;
    if (c.stores.some((x) => x.propertyId === propertyId && (x.location ?? null) === location)) return 'この場所のこの物件にはもう出店しています';
  } else if (c.stores.some((x) => x.propertyId === propertyId && !x.location)) {
    // 場所を指定しない出店（前の版の操作）は、今までどおり物件の種類ごとに1店
    return 'この物件にはもう出店しています';
  }
  const ready = c.stores.some((x) => {
    const st = storeStatus(s, x);
    return st.stage >= B.unlockStage && reputationReaches(st.reputation, B.unlockReputation);
  });
  if (!ready) return `${STAGES[B.unlockStage]?.seats.length ?? 12}席以上で評判★${B.unlockReputation.toFixed(1)}以上の店があると出店できます`;
  const mgr = s.employees.find((e) => e.id === managerId);
  if (!mgr) return '店長にする社員を選んでください';
  if (mgr.profile.employment !== 'full') return '店長は社員から選びます（アルバイトは社員にしてから）';
  if (s.arrears.length > 0) return '未払いがあると出店できません';
  const need = prop.initialCost + B.minFundsAfterOpen;
  if (s.money < need) return `資金が足りません（初期費用＋運転資金 ¥${need.toLocaleString('ja-JP')} が必要）`;
  return null;
}

/** 従業員を今の仕事から外す（店を移るとき） */
function detach(e: Employee): void {
  e.hand = { kind: 'none' };
  e.ai.taskId = null;
  e.ai.steps = [];
  e.ai.path = [];
  e.ai.stuckTime = 0;
  e.ai.state = 'idle';
  e.ai.note = '';
  e.presentToday = false;
  e.commute = undefined;
}

/**
 * 出店する（閉店後）。初期費用を払い、今の店の社員を店長にして、新しい店の中身を作る。
 * 新しい店は物件の工事の日数だけ休んでから、店長の営業（プレイヤーが入れば細かいシミュレーション）で開く
 */
export function openStore(s: GameState, ctx: SimCtx, propertyId: string, managerId: Id, location?: string): { ok: boolean; reason?: string; storeId?: Id } {
  const problem = locationProblem(location) ?? openStoreProblem(s, propertyId, managerId, location);
  if (problem) return { ok: false, reason: problem };
  const c = s.company;
  const prop = PROPERTIES[propertyId]!;
  // 記録のキーは店の数と場所も入れる（同じ日に同じ種類の物件を別の市区町村に出せる。じろ1 5.6）。
  // 同じ日に閉店してから同じ場所に出し直すと店の数が戻って前のキーと重なり「資金が足りません」になったので、通し番号も入れる（2026-12-16）
  if (!cash(s, 'store', -prop.initialCost, `出店（${prop.name}）`, `store:${propertyId}:${location ?? ''}:${s.day}:${c.stores.length}:${s.nextId}`)) {
    return { ok: false, reason: `資金が足りません（初期費用＋運転資金 ¥${(prop.initialCost + BALANCE.company.minFundsAfterOpen).toLocaleString('ja-JP')} が必要）` };
  }
  recordPL(s, 'capex', prop.initialCost);
  const cur = activeStore(s);
  const mgr = s.employees.find((e) => e.id === managerId)!;
  s.employees = s.employees.filter((e) => e.id !== managerId);
  if (cur.managerId === managerId) cur.managerId = null;
  detach(mgr);
  const fromRep = s.reputation;
  const prices = { ...s.prices };
  // 新しい店の中身を作って取り出し、今の店に戻す
  const mine = takeStore(s);
  fillNewStore(s, prop.stage);
  s.prices = prices;
  s.autoOrderMode = 'sales';
  s.employees = [mgr];
  const R = BALANCE.reputation.initial;
  s.reputation = clamp(R + (fromRep - R) * BALANCE.company.brandCarry, 1, 5);
  // 知名度も評判と同じ割合で引き継ぐ（会社の名前を知っている人）。話題性・SNS・YouTuber・伝説は新しい店のもの（じろ7 Phase 7）
  const fromFame = mine.fame;
  s.fame = fromFame ? { ...newFame(s.seed + c.stores.length * 7919), awareness: fromFame.awareness * BALANCE.company.brandCarry } : undefined;
  s.closedForConstruction = prop.openingDays;
  const snap = takeStore(s);
  putStore(s, mine);
  const entry: StoreEntry = {
    id: newId(s, 'store'),
    name: '',
    propertyId,
    ...(location ? { location } : {}),
    openedDay: s.day,
    managerId,
    policy: { ...DEFAULT_POLICY },
    snapshot: snap,
  };
  entry.name = autoStoreName(s.shopName, entry) ?? `${s.shopName} ${prop.area}店`;
  c.stores.push(entry);
  notify(s, ctx, `store:open:${entry.id}`, 'good', `${entry.name}を出店しました（店長: ${mgr.profile.name}さん）。${prop.openingDays > 0 ? `${prop.openingDays}日の準備のあと` : '明日から'}営業します`);
  emit(ctx, { type: 'storeOpen', text: entry.name });
  return { ok: true, storeId: entry.id };
}

// ───────────────────────── 店に入る（切り替え） ─────────────────────────

/** 日報の損益・客数の部分（DayStats）を写す */
function statsOf(r: DayReport | null): DayStats {
  const t = emptyDayStats();
  if (!r) return t;
  const out = t as unknown as Record<string, unknown>;
  for (const k of Object.keys(t)) {
    const v = (r as unknown as Record<string, unknown>)[k];
    if (v === undefined) continue;
    out[k] = v && typeof v === 'object' ? { ...(v as object) } : v;
  }
  return t;
}

/**
 * 店長が翌日の仕込みを済ませておく（プレイヤーが店に入るとき）。店長の営業の計算は生の食材だけを使うので、
 * 切った豚・ゆでたヤサイなどは切れている。開業の日と同じくらいの量を、在庫の生の食材から作る（足りなければ仕入れる）
 */
const PREP_TOPUP: { item: string; qty: number; raw: [string, number][] }[] = [
  { item: 'pork_block', qty: 2, raw: [['pork_raw', 1], ['soy', 500]] },
  { item: 'buta', qty: 36, raw: [['pork_raw', 1 / 18], ['soy', 500 / 18]] },
  { item: 'yasai', qty: 5000, raw: [['moyashi', 0.8], ['cabbage', 0.2]] },
  { item: 'garlic', qty: 300, raw: [['garlic_raw', 1]] },
  { item: 'abura', qty: 600, raw: [['backfat_raw', 1], ['soy', 0.08]] },
  { item: 'tare', qty: 1500, raw: [['soy', 0.8]] },
];

/** 生の食材を qty だけ使う（足りなければ仕入れる）。使った額を返す（使えなければ null） */
function useRaw(s: GameState, itemId: string, qty: number, key: string): number | null {
  const def = INGREDIENTS[itemId];
  if (!def) return null;
  const have = stockOf(s, itemId);
  if (have < qty && def.purchasable && def.packQty > 0) {
    const packs = Math.ceil((qty - have) / def.packQty);
    const cost = packs * packPriceOf(s, itemId);
    if (cash(s, 'purchase', -cost, `${def.name}の仕入れ（仕込み）`, key)) {
      addLot(s, itemId, packs * def.packQty, cost / (packs * def.packQty));
      s.today.purchases += cost;
    }
  }
  if (stockOf(s, itemId) + 1e-9 < qty) return null;
  const r = consume(s, itemId, qty);
  return r.ok ? r.cost : null;
}

export function prepForEntry(s: GameState): void {
  const day = s.day;
  for (const p of PREP_TOPUP) {
    const need = p.qty - stockOf(s, p.item);
    if (need <= 0) continue;
    let cost = 0;
    let ok = true;
    for (const [raw, per] of p.raw) {
      const c = useRaw(s, raw, need * per, `prep:${day}:${p.item}:${raw}`);
      if (c === null) {
        ok = false;
        break;
      }
      cost += c;
    }
    if (ok) addLot(s, p.item, need, cost / need);
  }
  // 寸胴のスープも開業の日と同じ量まで
  for (const pot of s.equipment.filter((e) => e.type === 'soup_pot' && e.placed)) {
    const add = 18 - pot.soupL;
    if (add <= 0) continue;
    const b = useRaw(s, 'bones', (5000 / 18) * add, `prep:${day}:soup:bones:${pot.id}`);
    const f = b === null ? null : useRaw(s, 'backfat_raw', (400 / 18) * add, `prep:${day}:soup:fat:${pot.id}`);
    if (b === null || f === null) continue;
    pot.soupCost += b + f;
    pot.soupL = 18;
    pot.soupQuality = Math.max(pot.soupQuality, 0.8);
  }
}

/** 店に入れない理由（入れるなら null） */
export function enterStoreProblem(s: GameState, storeId: Id): string | null {
  const c = ensureCompany(s);
  if (s.tutorial) return 'チュートリアル中は店を移れません';
  if (s.phase !== 'closed') return '閉店後にだけ店を移れます（次の営業日からその店で営業します）';
  const target = c.stores.find((x) => x.id === storeId);
  if (!target) return '店が見つかりません';
  if (target.id === c.activeStoreId) return 'すでにこの店にいます';
  if (s.events?.accident) return '事故の片付けが終わるまで移れません';
  return null;
}

/**
 * 店に入る（閉店後）。今の店をしまい、選んだ店の中身を GameState に出す。次の営業日からその店で細かいシミュレーションで営業する。
 * 選んだ店の今日の分がまだなら、先に店長の営業で計算する。今の店は、店長がいれば次の日から店長の営業になる
 */
export function enterStore(s: GameState, ctx: SimCtx, storeId: Id): { ok: boolean; reason?: string } {
  const problem = enterStoreProblem(s, storeId);
  if (problem) return { ok: false, reason: problem };
  const c = s.company;
  const target = c.stores.find((x) => x.id === storeId)!;
  if (target.openedDay < s.day && !storeReport(s, target, s.day)) runManagerDay(s, target, s.day, ctx);
  // その日の結果を営業の終わりに確定したか（共通市場）。確定したあとは、その日の日報は書き換えない
  const finalized = s.finalizedDay === s.day && !!s.finalizeBase;
  // 確定のあとに動いたお金（次の日の日報に回す分。店を何度移っても足していく）
  const carry: Record<string, number> = {};
  if (finalized) {
    for (const k of STAT_MONEY) carry[k] = ((s.today[k] as number | undefined) ?? 0) - (s.finalizeBase![k] ?? 0);
  } else {
    // 閉店のあとに動いたお金は今の店の日報へ
    foldIntoLastReport(s);
  }
  const cur = activeStore(s);
  cur.snapshot = takeStore(s);
  putStore(s, target.snapshot!);
  target.snapshot = null;
  c.activeStoreId = target.id;
  // 自分で営業する店は休業にしない（オーナーの判断 2026-12-08）
  delete target.suspended;
  // 次の日へ進むときの日報の足し込み（foldIntoLastReport）を、この店の今日の日報から始める
  s.today = statsOf(storeReport(s, target, s.day));
  // 確定した日なら、次の日へ回す分の基準を入った店の日報に合わせる（前の店の基準のままだと、
  // 次の日の売上などが「入った店 − 前の店」になってマイナスになる。2店舗で売上が −19,000円 になった不具合）
  if (finalized) {
    s.finalizeBase = Object.fromEntries(STAT_MONEY.map((k) => [k, ((s.today[k] as number | undefined) ?? 0) - (carry[k] ?? 0)]));
  }
  // 店長が翌日の仕込みを済ませておく（仕入れた分は今日の日報に入る）
  prepForEntry(s);
  s.prepSnapshot = null;
  s.layoutVersion += 1;
  const st = STAGES[s.career.stage]!;
  s.players.forEach((p, i) => {
    p.pos = { x: st.playerSpawn.x + i * 0.6, z: st.playerSpawn.z };
    p.hand = { kind: 'none' };
    p.work = null;
  });
  const left = cur.managerId ? '店長の営業になります' : '店長がいないので休業になります（家賃などはかかります）';
  notify(s, ctx, 'store:enter', 'info', `${storeDisplayName(s, target)}に入りました。明日はこの店で営業します（${storeDisplayName(s, cur)}は${left}）`);
  emit(ctx, { type: 'storeEnter', text: storeDisplayName(s, target) });
  return { ok: true };
}

/** 次の日へ進むときに、プレイヤーがいない店のその日を店長の営業で計算する（まだ計算していない店だけ） */
export function runAbsentStores(s: GameState, ctx: SimCtx, day: number): void {
  const c = ensureCompany(s);
  for (const entry of c.stores) {
    if (entry.id === c.activeStoreId || !entry.snapshot) continue;
    if (entry.openedDay >= day) continue;
    if (storeReport(s, entry, day)) continue;
    const md = s.marketDemand?.[entry.id];
    runManagerDay(s, entry, day, ctx, { demandMult: typeof md === 'number' && Number.isFinite(md) && md >= 0 ? md : 1 });
  }
}

// ───────────────────────── 店長・異動・方針 ─────────────────────────

/** 店の従業員の一覧（プレイヤーがいる店は GameState） */
function staffOf(s: GameState, entry: StoreEntry): Employee[] {
  return entry.snapshot ? entry.snapshot.employees : s.employees;
}

/** 店長を決める（社員だけ。null で外す） */
export function assignManager(s: GameState, ctx: SimCtx, storeId: Id, employeeId: Id | null): { ok: boolean; reason?: string } {
  const entry = s.company.stores.find((x) => x.id === storeId);
  if (!entry) return { ok: false, reason: '店が見つかりません' };
  if (employeeId === null) {
    entry.managerId = null;
    return { ok: true };
  }
  const e = staffOf(s, entry).find((x) => x.id === employeeId);
  if (!e) return { ok: false, reason: 'その店の従業員ではありません' };
  if (e.profile.employment !== 'full') return { ok: false, reason: '店長は社員から選びます（アルバイトは社員にしてから）' };
  entry.managerId = employeeId;
  notify(s, ctx, `store:mgr:${entry.id}`, 'good', `${e.profile.name}さんを${storeDisplayName(s, entry)}の店長にしました`);
  return { ok: true };
}

/**
 * 従業員をほかの店へ異動させる（閉店後）。どの店の従業員でも、どの店へでも移せて、すぐに異動先の店の従業員になる
 * （オーナーの指示 2026-11-13「新店舗からでも・従業員の移動も即反映」）。異動先では次の営業日から働く。
 * アルバイトのシフトは、異動先の店の営業時間に合わせて同じ時刻に働くように直す
 */
/** 残す異動の記録の数 */
const TRANSFER_LOG_KEEP = 60;

/** 店ごとの従業員の一覧（統合修正 v2.0 HR-001: 店舗の一覧に社員とアルバイトをまとめる） */
export interface StoreStaffView {
  storeId: Id;
  name: string;
  active: boolean;
  /** 店の広さで決まる上限 */
  cap: number;
  full: number;
  part: number;
  /** 今日だけの短期バイト（異動できない） */
  temp: number;
  employees: {
    id: Id;
    name: string;
    role: Employee['profile']['role'];
    employment: 'full' | 'part';
    temp: boolean;
    manager: boolean;
    /** 今日の勤務の状態（休み・療養中・出勤の予定・勤務中・勤務を終えた） */
    status: string;
    /** 今日のシフト（休みは null） */
    today: ShiftDay | null;
    /** 曜日ごとのくりかえしのシフト（月=0 … 日=6。休みは null） */
    week: (ShiftDay | null)[];
  }[];
}

export function companyStaffView(s: GameState): StoreStaffView[] {
  const c = s.company;
  return c.stores.map((entry) => {
    const st = storeStatus(s, entry);
    const active = entry.id === c.activeStoreId;
    const list = st.employees.map((e) => {
      const today = shiftFor(e, s.day);
      const working = active && (s.phase === 'open' || s.phase === 'prep' || s.phase === 'closing') && !!e.ai && today !== null;
      const status = injuredOn(e, s.day)
        ? 'けがの療養中'
        : e.availableFrom !== undefined && s.day < e.availableFrom
          ? `${e.availableFrom}日目から出勤`
          : today === null
            ? '今日は休み'
            : working
              ? '勤務中'
              : s.phase === 'closed' && active
                ? '今日の勤務は終わり'
                : '今日は出勤';
      const week = shiftsOf(e);
      return {
        id: e.id,
        name: e.profile.name,
        role: e.profile.role,
        employment: (e.profile.employment === 'full' ? 'full' : 'part') as 'full' | 'part',
        temp: !!e.profile.temp,
        manager: entry.managerId === e.id,
        status,
        today,
        week,
      };
    });
    return {
      storeId: entry.id,
      name: storeDisplayName(s, entry),
      active,
      cap: staffCapForStage(st.stage),
      full: list.filter((x) => !x.temp && x.employment === 'full').length,
      part: list.filter((x) => !x.temp && x.employment === 'part').length,
      temp: list.filter((x) => x.temp).length,
      employees: list,
    };
  });
}

/** 異動できない理由（できるなら null。画面の確認に使う。決まりは transferEmployee と同じ） */
export function transferProblem(s: GameState, employeeId: Id, toStoreId: Id, asManager = false): string | null {
  if (s.phase !== 'closed') return '閉店後にだけ異動できます';
  const c = s.company;
  const to = c.stores.find((x) => x.id === toStoreId);
  if (!to || (to.id !== c.activeStoreId && !to.snapshot)) return '異動先の店が見つかりません';
  const from = c.stores.find((x) => staffOf(s, x).some((e) => e.id === employeeId));
  if (!from) return '従業員が見つかりません';
  if (from.id === to.id) return 'すでにその店の従業員です';
  const e = staffOf(s, from).find((x) => x.id === employeeId)!;
  if (e.profile.temp) return '短期バイトは異動できません（今日だけ来る人です）';
  if (asManager && e.profile.employment !== 'full') return '店長は社員から選びます';
  const dest = storeStatus(s, to);
  const cap = staffCapForStage(dest.stage);
  if (dest.employees.length >= cap) return `${storeDisplayName(s, to)}はもう${cap}人います（店の広さで決まる上限）`;
  return null;
}

export function transferEmployee(s: GameState, ctx: SimCtx, employeeId: Id, toStoreId: Id, asManager = false): { ok: boolean; reason?: string } {
  // 閉店後だけ（勤務中の人を動かさない）・異動先の店の広さで決まる上限（オーナーの判断 2026-12-08）など。決まりは transferProblem
  const problem = transferProblem(s, employeeId, toStoreId, asManager);
  if (problem) return { ok: false, reason: problem };
  const c = s.company;
  const to = c.stores.find((x) => x.id === toStoreId)!;
  const from = c.stores.find((x) => staffOf(s, x).some((e) => e.id === employeeId))!;
  const e = staffOf(s, from).find((x) => x.id === employeeId)!;
  // 元の店から外す（店長・店長代理の任命も外す）
  const wasManager = from.managerId === employeeId;
  if (from.id === c.activeStoreId) s.employees = s.employees.filter((x) => x.id !== employeeId);
  else from.snapshot!.employees = from.snapshot!.employees.filter((x) => x.id !== employeeId);
  if (from.managerId === employeeId) from.managerId = null;
  if (from.deputies) from.deputies = from.deputies.filter((d) => d.employeeId !== employeeId);
  detach(e);
  // シフトを異動先の営業時間に合わせる（前の店と同じ時刻に働く）
  remapShiftsForHours([e], from.hours ?? DEFAULT_HOURS, to.hours ?? DEFAULT_HOURS, s.day);
  if (to.id === c.activeStoreId) s.employees.push(e);
  else to.snapshot!.employees.push(e);
  if (asManager) to.managerId = e.id;
  // 異動の記録（統合修正 v2.0 HR-001）
  const log = (c.transferLog ??= []);
  log.push({
    day: s.day,
    employeeId: e.id,
    name: e.profile.name,
    employment: e.profile.employment === 'full' ? 'full' : 'part',
    fromStoreId: from.id,
    fromName: storeDisplayName(s, from),
    toStoreId: to.id,
    toName: storeDisplayName(s, to),
    ...(asManager ? { asManager: true } : {}),
    ...(wasManager ? { wasManager: true } : {}),
  });
  if (log.length > TRANSFER_LOG_KEEP) log.splice(0, log.length - TRANSFER_LOG_KEEP);
  notify(s, ctx, `store:move:${e.id}`, 'info', `${e.profile.name}さんを${storeDisplayName(s, from)}から${storeDisplayName(s, to)}へ異動しました${asManager ? '（店長）' : ''}。次の営業日から${storeDisplayName(s, to)}で働きます`);
  return { ok: true };
}

/** 店の方針を変える（範囲の外の値は受け付けない） */
/**
 * 店の営業時間を決める（じろ1 5.1）。次の営業日から使う（その日の営業時間は朝に決まる。営業中に変えても今日は変わらない）
 */
export function setStoreHours(s: GameState, storeId: Id, hours: StoreHours, ctx?: SimCtx): { ok: boolean; reason?: string } {
  const entry = s.company.stores.find((x) => x.id === storeId);
  if (!entry) return { ok: false, reason: '店が見つかりません' };
  const bad = hoursProblem(hours);
  if (bad) return { ok: false, reason: bad };
  const before = entry.hours ?? DEFAULT_HOURS;
  entry.hours = { sessions: hours.sessions.map((x) => ({ open: x.open, close: x.close })), closedDays: [...hours.closedDays].sort((a, b) => a - b) };
  // アルバイトのシフトを新しい営業時間に合わせる（同じ時刻に働く。オーナーの指示 2026-11-11）。
  // 今日の営業時間は朝に決まっていて変わらないので、今いる店の人の今日の予定は前のまま残す（あすから。じろ7 B2・B3）
  const staff = storeEmployees(s, entry);
  const active = entry.id === s.company.activeStoreId;
  const todayPlans = active ? new Map(staff.map((e) => [e.id, shiftFor(e, s.day)])) : null;
  const changed = remapShiftsForHours(staff, before, entry.hours, s.day);
  if (todayPlans) for (const e of staff) keepTodayPlan(s, e, todayPlans.get(e.id) ?? null, '営業時間の変更');
  if (changed.length > 0 && ctx) notify(s, ctx, `hoursShifts:${entry.id}`, 'info', `新しい営業時間に合わせて、アルバイトのシフトを直しました（${changed.map((n) => `${n}さん`).join('・')}。あすから）`);
  return { ok: true };
}

export function setStorePolicy(s: GameState, storeId: Id, p: Partial<StorePolicy>): { ok: boolean; reason?: string } {
  const entry = s.company.stores.find((x) => x.id === storeId);
  if (!entry) return { ok: false, reason: '店が見つかりません' };
  const next = { ...entry.policy, ...p };
  if (!(next.priceMult >= 0.7 && next.priceMult <= 1.5)) return { ok: false, reason: '価格の倍率は0.7〜1.5倍です' };
  if (next.orderMode !== 'manual' && next.orderMode !== 'sales') return { ok: false, reason: '発注の方針が不正です' };
  if (!(next.repairCap >= 0 && next.repairCap <= 500_000)) return { ok: false, reason: '修理費の上限が不正です' };
  if (typeof next.maintenance !== 'boolean') return { ok: false, reason: '定期メンテの指定が不正です' };
  if (next.adBudget !== undefined && !(Number.isFinite(next.adBudget) && next.adBudget >= 0 && next.adBudget <= 20_000)) return { ok: false, reason: '広告費は1日0〜20,000円です' };
  if (next.tempWhenShort !== undefined && typeof next.tempWhenShort !== 'boolean') return { ok: false, reason: '短期バイトの方針が不正です' };
  if (next.safetyStock !== undefined && !(Number.isFinite(next.safetyStock) && next.safetyStock >= 0.8 && next.safetyStock <= 2)) return { ok: false, reason: '在庫の安全基準は0.8〜2倍です' };
  if (next.orderBy !== undefined && next.orderBy !== 'manager' && next.orderBy !== 'self') return { ok: false, reason: '発注する人の指定が不正です' };
  if (next.shiftBy !== undefined && next.shiftBy !== 'manager' && next.shiftBy !== 'self') return { ok: false, reason: 'シフトを組む人の指定が不正です' };
  entry.policy = next;
  return { ok: true };
}

/**
 * 店を休業にする・休業をやめる（オーナーの判断 2026-12-08: 会社のタブで店ごとに「自分・店長・休業」を選ぶ）。
 * 休業の店は店長がいても営業しない（家賃・維持費などはかかる）。プレイヤーがいる店は休業にできない（ほかの店に入ってから）。
 * 休業をやめると、店長（いなければ店長代理のシフトリーダー）が営業する
 */
export function setStoreSuspended(s: GameState, storeId: Id, suspended: boolean): { ok: boolean; reason?: string } {
  const c = ensureCompany(s);
  const entry = c.stores.find((x) => x.id === storeId);
  if (!entry) return { ok: false, reason: '店が見つかりません' };
  if (suspended && entry.id === c.activeStoreId) return { ok: false, reason: 'あなたが営業している店は休業にできません（ほかの店に入ると、この店は店長の営業か休業になります）' };
  if (suspended) entry.suspended = true;
  else delete entry.suspended;
  return { ok: true };
}

// ───────────────────────── 店を閉める（じろ8） ─────────────────────────

/**
 * 店を閉めるときの決め方（オーナーの判断: 従業員は異動か解雇・設備は倉庫へか売る・在庫は捨てる）。
 * staff: 従業員ごとの行き先（店の id か 'fire'。書いていない人は解雇）。equipment: warehouse = 会社の倉庫（今いる店の倉庫）へ、sell = 売る。
 * moveTo: 今いる店を閉めるときに次に入る店
 */
export interface CloseStorePlan {
  staff?: Record<Id, Id | 'fire'>;
  equipment?: 'warehouse' | 'sell';
  moveTo?: Id;
}

/** 閉める店の中身の見積もり（画面の確かめ用。読むだけ） */
export interface CloseStoreEstimate {
  /** 設備を売ったときの額 */
  equipmentValue: number;
  equipmentCount: number;
  /** 捨てる在庫（届く予定の荷物も）の額 */
  stockValue: number;
  /** 従業員と、解雇したときの解雇手当 */
  staff: { id: Id; name: string; full: boolean; severance: number }[];
}

export function closeStoreEstimate(s: GameState, storeId: Id): CloseStoreEstimate | null {
  const entry = s.company?.stores.find((x) => x.id === storeId);
  if (!entry) return null;
  const active = entry.id === s.company.activeStoreId;
  const src = active ? s : entry.snapshot;
  if (!src) return null;
  return {
    equipmentValue: src.equipment.reduce((a, e) => a + resaleValue(e), 0),
    equipmentCount: src.equipment.length,
    stockValue: Math.round(src.inventory.reduce((a, l) => a + l.qty * l.unitCost, 0) + src.deliveries.reduce((a, d) => a + d.qty * d.unitCost, 0)),
    staff: src.employees.filter((e) => !e.profile.temp).map((e) => ({ id: e.id, name: e.profile.name, full: e.profile.employment === 'full', severance: dailyWageOf(e) * BALANCE.severanceDays })),
  };
}

/** 閉められない理由（閉められるなら null） */
export function closeStoreProblem(s: GameState, storeId: Id, plan: CloseStorePlan = {}): string | null {
  const c = s.company;
  if (s.tutorial) return 'チュートリアル中は閉められません';
  const entry = c?.stores.find((x) => x.id === storeId);
  if (!entry) return '店が見つかりません';
  if (c.stores.length < 2) return '最後の1店は閉められません';
  const active = entry.id === c.activeStoreId;
  if (active) {
    if (s.phase !== 'closed') return '今いる店は閉店後にだけ閉められます';
    if (!plan.moveTo || plan.moveTo === storeId) return '今いる店を閉めるときは、次に入る店を選んでください';
    const p = enterStoreProblem(s, plan.moveTo);
    if (p) return p;
  } else if (s.phase !== 'closed' && s.phase !== 'prep') {
    return '営業中は閉められません（閉店後か開店前に）';
  }
  for (const [id, to] of Object.entries(plan.staff ?? {})) {
    if (to === 'fire') continue;
    if (to === storeId || !c.stores.some((x) => x.id === to)) return '異動先の店が見つかりません';
    void id;
  }
  return null;
}

/**
 * 店を閉める（じろ8。オーナーの判断: 黒字化できない店を潰せる）。最後の1店は閉められない。
 * 従業員は選んだ店へ異動するか解雇（解雇手当）。設備は会社の倉庫（今いる店の倉庫）へ移すか売る。在庫・届く予定の荷物は捨てる。
 * 店の周りの施設は取り壊す（お金は戻らない）。今いる店を閉めるときは、先に選んだ店へ入る
 */
export function closeStore(s: GameState, ctx: SimCtx, storeId: Id, plan: CloseStorePlan = {}): { ok: boolean; reason?: string } {
  const problem = closeStoreProblem(s, storeId, plan);
  if (problem) return { ok: false, reason: problem };
  const c = s.company;
  if (storeId === c.activeStoreId) {
    const r = enterStore(s, ctx, plan.moveTo!);
    if (!r.ok) return r;
  }
  const entry = c.stores.find((x) => x.id === storeId)!;
  const snap = entry.snapshot!;
  const name = storeDisplayName(s, entry);
  // その日の店の日報（会社の日報にまだ入っていなければ、その日の会社の日報に入れる）
  const recorded = c.history.some((x) => x.day === s.day);
  const todayReport = storeReport(s, entry, s.day);
  // 従業員: 異動か解雇
  let fired = 0;
  for (const e of [...snap.employees]) {
    if (e.profile.temp) continue;
    const to = plan.staff?.[e.id] ?? 'fire';
    const dest = to !== 'fire' ? c.stores.find((x) => x.id === to && x.id !== storeId) : undefined;
    if (dest) {
      snap.employees = snap.employees.filter((x) => x.id !== e.id);
      detach(e);
      remapShiftsForHours([e], entry.hours ?? DEFAULT_HOURS, dest.hours ?? DEFAULT_HOURS, s.day);
      if (dest.id === c.activeStoreId) s.employees.push(e);
      else dest.snapshot!.employees.push(e);
      continue;
    }
    const fee = dailyWageOf(e) * BALANCE.severanceDays;
    if (!cash(s, 'severance', -fee, `${e.profile.name}さんの解雇手当（${name}を閉めた）`, `sev:${e.id}`)) {
      s.arrears.push({ id: newId(s, 'ar'), amount: fee, reason: `${e.profile.name}さんの解雇手当`, sinceDay: s.day, dueDay: s.day + BALANCE.arrearsGraceDays });
    }
    recordPL(s, 'hiring', fee);
    fired += 1;
  }
  // 設備: 会社の倉庫（今いる店の倉庫）へ移すか、売る
  let sold = 0;
  for (const e of snap.equipment) {
    if (plan.equipment === 'sell') {
      const v = resaleValue(e);
      cash(s, 'equipmentSale', v, `${EQUIPMENT[e.type]?.name ?? e.type}を売却（${name}を閉めた）`, `sell:${e.id}`);
      sold += v;
      continue;
    }
    e.placed = false;
    e.slots = e.slots.map(() => null);
    e.bowlSlots = e.bowlSlots.map(() => null);
    e.washing = [];
    e.washElapsed = 0;
    e.process = null;
    e.soupL = 0;
    e.soupCost = 0;
    e.fill = 0;
    e.maintenanceBooked = false;
    s.equipment.push(e);
  }
  if (plan.equipment !== 'sell' && snap.equipment.length > 0) s.layoutVersion += 1;
  // 在庫・届く予定の荷物は捨てる（廃棄として今日の損益に入れる）
  const stock = Math.round(snap.inventory.reduce((a, l) => a + l.qty * l.unitCost, 0) + snap.deliveries.reduce((a, d) => a + d.qty * d.unitCost, 0));
  if (stock > 0) recordPL(s, 'waste', stock);
  // 閉めた店の記録（会社の日報にまだ入っていない日の日報を残す）
  const rec: ClosedStore = {
    id: entry.id,
    name: entry.name || name,
    propertyId: entry.propertyId,
    ...(entry.location ? { location: entry.location } : {}),
    openedDay: entry.openedDay,
    closedDay: s.day,
    ...(todayReport && !recorded ? { lastReport: JSON.parse(JSON.stringify(todayReport)) as DayReport } : {}),
  };
  const closed = (c.closedStores ??= []);
  closed.push(rec);
  if (closed.length > 30) closed.splice(0, closed.length - 30);
  c.stores = c.stores.filter((x) => x.id !== storeId);
  if (c.ownerStoreId === storeId) c.ownerStoreId = c.activeStoreId;
  const parts = [
    fired > 0 ? `${fired}人を解雇` : null,
    plan.equipment === 'sell' ? `設備を¥${sold.toLocaleString('ja-JP')}で売却` : snap.equipment.length > 0 ? `設備${snap.equipment.length}台を倉庫へ` : null,
    stock > 0 ? `在庫¥${stock.toLocaleString('ja-JP')}分を廃棄` : null,
  ].filter(Boolean);
  notify(s, ctx, `store:close:${storeId}`, 'warn', `${name}を閉めました${parts.length > 0 ? `（${parts.join('・')}）` : ''}`);
  emit(ctx, { type: 'storeClose', text: name });
  return { ok: true };
}
