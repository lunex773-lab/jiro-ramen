// 客のAI（設計書 7）。
// 状態: arriving → queue → ticket → waitingSeat → toSeat → seated → eating → leaving → left
// 途中退店（abandoned）、クレーム（complaint）を含む。各遷移の条件はこのファイルに明示する。

import { BALANCE } from '../data/balance';
import { clockMinuteAt, hourDemand, openDurationOf, todayHours } from './hours';
import { adFactor } from './ads';
import { calendarDemand } from './calendar';
import { CALL_KEYS, MENU, MENU_IDS } from '../data/menu';
import { LOST_ITEM_KINDS, REVIEW_BAD, REVIEW_GOOD, SURNAMES } from '../data/names';
import { CELL, STREET_QUEUE_ROWS, streetQueueSpot, ticketLineSpot } from '../data/stages';
import { accessPoint, seatPos, stageOf } from '../geometry';
import { findPath } from '../nav';
import type {
  CallLevels,
  Customer,
  CustomerTraits,
  GameState,
  Order,
  Regular,
  SatisfactionParts,
  Seat,
  Vec2,
} from '../types';
import { clamp, clamp01, dist, newId, pick, rand, randNormal, randRange } from '../util';
import type { QualityResult } from './cooking';
import { effectSum, equipmentByRole, isUsable, useEquipment, defOf } from './equipment';
import { stockOf } from './inventory';
import { noteStockout } from './economy';
import { emit, notify, type SimCtx } from './notices';
import { canComplain, startComplaint } from './complaints';
import { addDaily, dailyCount, eventDemandFactor, ensureEvents, eventsAllowed, evRand, noteDraw, noteFire, takeForced } from './events';
import { hasRolled, markRolled, onCustomerArrive, onVisitEnd } from './visitors';
import { COMPLAINT_TEXT, UNREASONABLE_TEXT } from '../data/events';
import { drawGroupSize, findGroupSeats, groupMembers, holdAfterMeal, leaveAfterMeal, meanGroupSize, messyLeaveDirt, rollMessy } from './manners';
import { maybeYoutuber, onMealFinished } from './media';
import { onChaosArrival } from './chaos';
import { fameDemandFactor, onVisitSns } from './fame';
import { activeStore } from './company';
import { priceFeelOf, storeDemandMult, type PriceFeel } from './location';
import { amenityDemandMult } from './amenities';

// ───────────────────────── 生成 ─────────────────────────

function trait(s: GameState, mean: number, sd: number): number {
  return clamp01(mean + randNormal(s) * sd);
}

export function randomTraits(s: GameState): CustomerTraits {
  return {
    patience: trait(s, 0.55, 0.2),
    priceSensitivity: trait(s, 0.45, 0.2),
    tasteCritic: trait(s, 0.5, 0.2),
    serviceSensitivity: trait(s, 0.4, 0.2),
    eatSpeed: trait(s, 0.6, 0.18),
    orderComplexity: trait(s, 0.45, 0.25),
    cleanlinessDemand: trait(s, 0.45, 0.2),
    reviewPropensity: trait(s, 0.35, 0.2),
    loyaltyPropensity: trait(s, 0.45, 0.2),
    complaintPropensity: trait(s, 0.25, 0.15),
    manners: trait(s, 0.55, 0.25),
    appetite: trait(s, 0.55, 0.22),
  };
}

function levelPick(s: GameState, weights: [number, number][]): number {
  const total = weights.reduce((a, [, w]) => a + w, 0);
  let r = rand(s) * total;
  for (const [v, w] of weights) {
    r -= w;
    if (r <= 0) return v;
  }
  return weights[weights.length - 1]![0];
}

/** コールを決める。注文の複雑さが高い客ほどマシマシを頼む */
export function randomCall(s: GameState, tr: CustomerTraits): CallLevels {
  const cx = tr.orderComplexity;
  const big = tr.appetite;
  return {
    yasai: levelPick(s, [[0, 0.03], [0.5, 0.08], [1, 0.45 - 0.2 * cx], [2, 0.3 + 0.1 * big], [3, 0.08 + 0.25 * cx * big]]),
    ninniku: levelPick(s, [[0, 0.25], [0.5, 0.08], [1, 0.4 - 0.15 * cx], [2, 0.2 + 0.1 * cx], [3, 0.04 + 0.12 * cx]]),
    abura: levelPick(s, [[0, 0.4], [1, 0.35], [2, 0.18 + 0.1 * cx], [3, 0.03 + 0.1 * cx]]),
    karame: levelPick(s, [[0, 0.65], [1, 0.3 + 0.05 * cx], [2, 0.03 + 0.05 * cx]]),
    ichimi: levelPick(s, [[0, 0.5], [1, 0.3], [2, 0.12 + 0.1 * cx], [3, 0.03 + 0.08 * cx]]),
  };
}

/** 注文できるメニューか（解放・一時停止・在庫） */
export function menuAvailable(s: GameState, menuId: string): boolean {
  const m = MENU[menuId];
  if (!m) return false;
  if (m.unlock && !s.career.unlocked.includes(m.unlock)) return false;
  if (s.pausedMenu.includes(menuId)) return false;
  return !soldOut(s, menuId);
}

/** 品切れ判定（券売機の「売切」ランプ）。豚はスライス済み＋煮豚ブロックで判断 */
export function soldOut(s: GameState, menuId: string): boolean {
  const m = MENU[menuId];
  if (!m) return true;
  const butaAvail = stockOf(s, 'buta') + stockOf(s, 'pork_block') * 18;
  if (butaAvail < m.buta) return true;
  if (stockOf(s, 'noodle') + stockOf(s, 'homemade_noodle') < m.noodleG) return true;
  if (m.extras?.egg && stockOf(s, 'egg') < m.extras.egg) return true;
  return false;
}

/** 売り切れの理由（豚・麺・卵のどれが足りないか。原因の説明用） */
/** スープが1杯分も残っておらず、炊いている途中の寸胴もない */
export function soupOut(s: GameState): boolean {
  const pots = equipmentByRole(s, 'soup').filter((e) => isUsable(e));
  return !pots.some((e) => e.soupL >= BALANCE.cooking.soupPerBowlSmall || !!e.process);
}

function stockoutReason(s: GameState): string {
  if (stockOf(s, 'noodle') + stockOf(s, 'homemade_noodle') < 300) return 'noodle';
  if (stockOf(s, 'buta') + stockOf(s, 'pork_block') * 18 < 5) return 'buta';
  return 'other';
}

const MENU_POPULARITY: Record<string, number> = {
  small: 0.34, small_buta: 0.24, small_buta_w: 0.06, large: 0.14, large_buta: 0.12, large_buta_w: 0.04, small_egg: 0.06,
};

/**
 * 値段と量によるメニューの選ばれやすさ（地域の値段の感じ方。じろ1 5.5）。
 * 都会・高所得（許容度 > 1）は高い品も選ばれやすく、田舎・低所得は量の多い品（大・豚の多い品）が選ばれやすい
 */
export function menuPriceWeight(feel: PriceFeel, ref: number, price: number, sensitivity: number, m: { size: string; buta: number }): number {
  let w = Math.pow((ref * feel.tolerance) / price, (1 + 2 * sensitivity) * (1 - feel.premiumLove));
  const portion = (m.size === 'large' ? 0.5 : 0) + (m.buta >= 5 ? 0.5 : 0);
  if (portion > 0 && feel.portionLove > 0) w *= 1 + feel.portionLove * portion;
  return w;
}

/** メニューを選ぶ。第一希望が品切れなら stockout を立てて次点を選ぶ */
export function chooseMenu(s: GameState, c: Customer): { menuId: string | null; stockout: boolean } {
  const ref = BALANCE.customers.referencePrice;
  const feel = priceFeelOf(s);
  const weights = MENU_IDS.map((id) => {
    const m = MENU[id]!;
    if (m.unlock && !s.career.unlocked.includes(m.unlock)) return { id, w: 0 };
    let w = MENU_POPULARITY[id] ?? 0.05;
    if (m.size === 'large') w *= 0.4 + 1.4 * c.traits.appetite;
    if (m.buta >= 5) w *= 0.6 + 0.8 * c.traits.appetite;
    const price = s.prices[id] ?? m.defaultPrice;
    w *= menuPriceWeight(feel, ref, price, c.traits.priceSensitivity, m);
    return { id, w };
  }).filter((x) => x.w > 0);
  if (c.regularId) {
    const reg = s.regulars.find((r) => r.id === c.regularId);
    if (reg) {
      const fav = weights.find((x) => x.id === reg.favoriteMenu);
      if (fav) fav.w *= 4;
    }
  }
  const total = weights.reduce((a, b) => a + b.w, 0);
  let r = rand(s) * total;
  let first: string | null = null;
  for (const x of weights) {
    r -= x.w;
    if (r <= 0) {
      first = x.id;
      break;
    }
  }
  first = first ?? weights[0]?.id ?? null;
  if (first && menuAvailable(s, first)) return { menuId: first, stockout: false };
  // 次点: 同じ大きさ → 何でも
  const alt =
    weights.filter((x) => x.id !== first && menuAvailable(s, x.id)).sort((a, b) => b.w - a.w)[0]?.id ?? null;
  return { menuId: alt, stockout: true };
}

function newSat(): SatisfactionParts {
  return { taste: 0.5, speed: 1, service: 0.6, cleanliness: 1, accuracy: 1, stock: 1, value: 0.7, comfort: 0.7 };
}

function spawnPoint(s: GameState): Vec2 {
  const st = stageOf(s);
  const fromRight = rand(s) < 0.6;
  return { x: fromRight ? st.w * CELL + 5 : -2.5, z: -2.6 - rand(s) * 1.2 };
}

export function makeCustomer(s: GameState, regular: Regular | null): Customer {
  const traits = regular ? { ...regular.traits } : randomTraits(s);
  const call = regular && rand(s) < 0.8 ? { ...regular.favoriteCall } : randomCall(s, traits);
  return {
    id: newId(s, 'c'),
    traits,
    regularId: regular?.id ?? null,
    appearance: regular?.appearance ?? Math.floor(rand(s) * 1_000_000),
    state: 'arriving',
    pos: spawnPoint(s),
    path: [],
    stateTime: 0,
    arrivedAt: s.t,
    queueWait: 0,
    seatWait: 0,
    patience: BALANCE.customers.patienceBase * (0.5 + traits.patience) * (regular ? 1.3 : 1),
    seatId: null,
    orderId: null,
    menuId: null,
    call,
    stockout: false,
    eatLeft: 0,
    sat: newSat(),
    say: '',
    sayUntil: 0,
    complaintReason: null,
    slot: 0,
    forLostItem: null,
  };
}

// ───────────────────────── 需要 ─────────────────────────

/** 時間帯による来客の倍率（昼のピーク） */
export function timeCurve(x: number): number {
  return 0.55 + 0.9 * Math.exp(-(((x - 0.42) / 0.24) ** 2));
}

export function averagePrice(s: GameState): number {
  const ids = MENU_IDS.filter((id) => {
    const m = MENU[id]!;
    return !m.unlock || s.career.unlocked.includes(m.unlock);
  });
  if (ids.length === 0) return BALANCE.customers.referencePrice;
  return ids.reduce((a, id) => a + (s.prices[id] ?? MENU[id]!.defaultPrice), 0) / ids.length;
}

/** 定価に対する今の価格の割合（解放済みのメニューの平均）。1 = 定価のまま */
export function priceRatio(s: GameState): number {
  const ids = MENU_IDS.filter((id) => {
    const m = MENU[id]!;
    return !m.unlock || s.career.unlocked.includes(m.unlock);
  });
  if (ids.length === 0) return 1;
  return ids.reduce((a, id) => a + (s.prices[id] ?? MENU[id]!.defaultPrice) / MENU[id]!.defaultPrice, 0) / ids.length;
}

/**
 * 価格による来客の倍率。基準（定価 × 地域の許容度）に対する割合で決まる。
 * 高いときは地域の敏感さ（田舎・低所得ほど大きい）を掛けた指数で下がる。下限 priceFloor は定価の約1.5倍より高い値段だけで効く（じろ1 5.5）
 */
export function priceDemandFactor(s: GameState): number {
  const c = BALANCE.customers;
  const feel = priceFeelOf(s);
  // 基準に対する価格の割合（1より大きいと高い）
  const r = (c.priceAnchor === 'menu' ? priceRatio(s) : averagePrice(s) / c.referencePrice) / feel.tolerance;
  return clamp(Math.pow(1 / r, r > 1 ? c.priceExponentHigh * feel.sensitivity : c.priceExponentLow), c.priceFloor, 1.7);
}

/**
 * 1秒あたりの来店期待値（設計書 7.3）。物件（立地）の人通りの倍率を掛ける（1店舗目は 1）。
 * events: false ならイベント（SNS バズ・記事の反響など）の効果を入れない（プレイヤーがいない店の1日の計算）
 */
export function arrivalRate(s: GameState, opts: { events?: boolean } = {}): number {
  const c = BALANCE.customers;
  const repF = Math.pow(Math.max(0.3, s.reputation) / 3, c.reputationExponent);
  const clock = clockMinuteAt(todayHours(s), s.openT);
  const priceF = priceDemandFactor(s);
  // 立地（駅前・住宅街・郊外）と場所（市区町村の人口）の倍率
  // 店の周りの集客施設（駐車場など。じろ8）も入れる（建てた次の営業日から）
  const propF = s.company ? storeDemandMult(activeStore(s)) * amenityDemandMult(activeStore(s), s.day) : 1;
  const demand = 1 + effectSum(s, 'demand');
  // 常連客は安定した需要を生む
  const regularF = 1 + Math.min(0.6, s.regulars.reduce((a, r) => a + r.loyalty, 0) * 0.03);
  const ticketMachines = equipmentByRole(s, 'ticket');
  const ticketF = ticketMachines.length === 0 ? 0.6 : 1;
  // SNS バズ・覆面調査員の記事の反響（売上は通常どおり提供したときに計上される）
  const eventF = opts.events === false ? 1 : eventDemandFactor(s);
  const stageF = c.stageDemand[s.career.stage] ?? c.stageDemand[c.stageDemand.length - 1] ?? 1;
  // 曜日・季節（平均は1。練習の日は1）
  const calF = s.tutorial ? 1 : calendarDemand(s.day);
  // その日に払った広告費（オーナーの判断 14）
  const adF = adFactor(s.today?.ads ?? 0);
  // 知名度・話題性（じろ7 Phase 7。上限はオーナーの判断 Q7。イベントを入れない見込みでは話題性を入れない）
  const fameF = fameDemandFactor(s, opts.events !== false);
  return c.baseRate * repF * hourDemand(clock) * priceF * demand * regularF * ticketF * eventF * stageF * propF * calF * adF * fameF;
}

/** 共通市場の客の取り合いの倍率（プレイヤーがいる店。市場の外では 1） */
export function marketDemandFactor(s: GameState): number {
  const m = s.marketDemand;
  if (!m || !s.company) return 1;
  const v = m[s.company.activeStoreId];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 1;
}

/** 1日（営業時間）の来店の見込み（人）。arrivalRate を営業時間で積分する */
export function expectedDailyArrivals(s: GameState, opts: { events?: boolean } = {}): number {
  const D = openDurationOf(s);
  const n = Math.max(1, Math.round((54 * D) / BALANCE.openDuration));
  const saved = s.openT;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    s.openT = ((i + 0.5) / n) * D;
    sum += arrivalRate(s, opts) * (D / n);
  }
  s.openT = saved;
  return sum;
}

/** 客単価の見込み（メニューの人気と今の値段から。トッピングのコールは無料なので入れない） */
export function expectedTicket(s: GameState): number {
  const ref = BALANCE.customers.referencePrice;
  const feel = priceFeelOf(s);
  let w = 0;
  let sum = 0;
  for (const id of MENU_IDS) {
    const m = MENU[id]!;
    if (m.unlock && !s.career.unlocked.includes(m.unlock)) continue;
    const price = s.prices[id] ?? m.defaultPrice;
    const k = (MENU_POPULARITY[id] ?? 0.05) * menuPriceWeight(feel, ref, price, 0.45, m);
    w += k;
    sum += k * price;
  }
  return w > 0 ? sum / w : ref;
}

function activeCustomers(s: GameState): number {
  return s.customers.filter((c) => c.state !== 'left' && c.state !== 'abandoned' && c.state !== 'dead').length;
}

/** 来店処理（ポアソン到着を累積値で近似。乱数は状態に保存されるので決定的） */
export function updateArrivals(s: GameState, dt: number, ctx: SimCtx): void {
  if (s.phase !== 'open') return;
  // 練習の日（営業0日目）は、チュートリアルが決まったお客さんだけを呼ぶ
  if (s.tutorial?.kind === 'basics') return;
  // 1回の来店は1〜4人。来店の回数を平均の人数で割り、1日の客数を今と同じくらいに保つ（オーナー回答）
  s.arrivalAcc += (arrivalRate(s) * marketDemandFactor(s) * dt) / meanGroupSize();
  while (s.arrivalAcc >= 1) {
    s.arrivalAcc -= 1 + randRange(s, -0.3, 0.3);
    // 来店の人数（帰ってしまった客も人数で数える）
    const planned = s.tutorial ? 1 : drawGroupSize(s);
    if (activeCustomers(s) >= BALANCE.customers.maxCustomers) {
      s.today.balked += planned;
      continue;
    }
    // 常連の来店
    let regular: Regular | null = null;
    const candidates = s.regulars.filter((r) => !s.regularsVisitedToday.includes(r.id));
    if (candidates.length > 0) {
      const pReg = Math.min(0.55, candidates.reduce((a, r) => a + r.loyalty, 0) * 0.06);
      if (rand(s) < pReg) {
        regular = pick(s, candidates);
        s.regularsVisitedToday.push(regular.id);
      }
    }
    const c = makeCustomer(s, regular);
    // 行列の長さを見て並ぶか決める（店外の行列は2列なので、同じ人数でも列は半分の長さに見える。じろ1 5.3）
    const L = (s.queue.length + ticketLine(s).length) / STREET_QUEUE_ROWS;
    const join = clamp01(1 - L * BALANCE.customers.balkPerQueue * (1.3 - c.traits.patience) + (s.reputation - 3) * 0.08 + (regular ? 0.3 : 0));
    if (rand(s) > join) {
      s.today.balked += regular ? 1 : planned;
      continue;
    }
    // 来た客は、まず券売機で食券を買う（状態 'arriving' の客が来た順に券売機を待つ）。食券を買ってから並ぶ
    s.customers.push(c);
    s.today.customers += 1;
    emit(ctx, { type: 'arrive', targetId: c.id });
    // SNS を見て来た客・覆面調査員・珍しい客。カップルなら一緒に来た彼氏がすぐ後ろに並ぶ
    const partner = onCustomerArrive(s, c, ctx);
    // YouTuber（予定の日・時刻を過ぎて最初に来た新規の一人客）
    if (!partner) maybeYoutuber(s, c, ctx);
    // 珍客イベント（じろ7 6-5。UFO・金色覚醒・横バウンス・鼻をほじる客・クマ）の主役
    if (!partner) onChaosArrival(s, c, ctx);
    const members: Customer[] = [c];
    if (partner) {
      s.customers.push(partner);
      s.today.customers += 1;
      emit(ctx, { type: 'arrive', targetId: partner.id });
      members.push(partner);
    } else if (!regular && !c.special && !s.tutorial) {
      // 団体（2〜4人）: 一緒に並び、それぞれ食券を買う
      const size = Math.min(planned, BALANCE.customers.maxCustomers - activeCustomers(s) + 1);
      for (let i = 1; i < size; i++) {
        const m = makeCustomer(s, null);
        m.pos = { x: c.pos.x + 0.45 * i, z: c.pos.z + (i % 2 === 0 ? 0 : 0.3) };
        if (c.fromBuzz) m.fromBuzz = true;
        s.customers.push(m);
        s.today.customers += 1;
        emit(ctx, { type: 'arrive', targetId: m.id });
        members.push(m);
      }
    }
    if (members.length > 1) {
      const gid = newId(s, 'g');
      members.forEach((m, i) => (m.group = { id: gid, size: members.length, leader: i === 0 }));
    }
    for (const m of members) if (!m.special) rollMessy(s, m);
  }
}

// ───────────────────────── 移動 ─────────────────────────

function walk(c: Customer, dt: number, speed: number): boolean {
  let left = speed * dt;
  while (left > 0 && c.path.length > 0) {
    const tgt = c.path[0]!;
    const d = dist(c.pos, tgt);
    if (d <= left) {
      c.pos = { x: tgt.x, z: tgt.z };
      c.path.shift();
      left -= d;
    } else {
      c.pos = { x: c.pos.x + ((tgt.x - c.pos.x) / d) * left, z: c.pos.z + ((tgt.z - c.pos.z) / d) * left };
      left = 0;
    }
  }
  return c.path.length === 0;
}

/** 店外→入口→店内の目的地 */
function routeInside(s: GameState, from: Vec2, to: Vec2): Vec2[] {
  const st = stageOf(s);
  const doorX = (st.door.x0 + st.door.x1) / 2;
  const pts: Vec2[] = [];
  if (from.z < 0) {
    pts.push({ x: doorX, z: -0.5 }, { x: doorX, z: 0.35 });
  }
  const start = from.z < 0 ? { x: doorX, z: 0.35 } : from;
  const p = findPath(s, start, to, 'customer');
  if (p) pts.push(...p.points);
  else pts.push(to);
  return pts;
}

/** 券売機の順番を待つ客（来た順。行列の先頭に入った特別な客・忘れ物を取りに来た客が先） */
function ticketLine(s: GameState): string[] {
  const xs = s.customers.filter((c) => c.state === 'arriving');
  const first = xs.filter((c) => c.forLostItem || c.special?.kind === 'tv_performer');
  return [...first, ...xs.filter((c) => !first.includes(c))].map((c) => c.id);
}

/** 店内 → 出口 → 歩道の決まった位置（食券を買って外の列に並ぶ） */
function routeToStreet(s: GameState, from: Vec2, spot: Vec2): Vec2[] {
  const st = stageOf(s);
  const doorX = (st.door.x0 + st.door.x1) / 2;
  const pts: Vec2[] = [];
  const p = findPath(s, from, { x: doorX, z: 0.35 }, 'customer');
  if (p) pts.push(...p.points);
  pts.push({ x: doorX, z: -0.5 }, spot);
  return pts;
}

/** 店内→出口→歩道 */
function routeOutside(s: GameState, from: Vec2): Vec2[] {
  const st = stageOf(s);
  const doorX = (st.door.x0 + st.door.x1) / 2;
  const pts: Vec2[] = [];
  if (from.z >= 0) {
    const p = findPath(s, from, { x: doorX, z: 0.35 }, 'customer');
    if (p) pts.push(...p.points);
    pts.push({ x: doorX, z: -0.5 });
  }
  pts.push({ x: rand(s) < 0.5 ? -3 : st.w * CELL + 6, z: -2.2 - rand(s) });
  return pts;
}

function setTarget(c: Customer, pts: Vec2[]): void {
  c.path = pts;
}

// ───────────────────────── 状態更新 ─────────────────────────

function ticketMachine(s: GameState) {
  const list = equipmentByRole(s, 'ticket');
  return list[0] ?? null;
}

function ticketPoint(s: GameState): Vec2 {
  const tm = ticketMachine(s);
  if (tm) return accessPoint(tm);
  const st = stageOf(s);
  return { x: (st.door.x0 + st.door.x1) / 2 + 0.6, z: 0.8 };
}

/** 空いている席。一緒に来た客（カップル）は、隣が空いていれば隣に座る */
function freeSeat(s: GameState, c?: Customer): Seat | null {
  const n = stageOf(s).seats.length;
  const free = s.seats.filter((seat) => seat.installed && !seat.customerId && !seat.bowlId && seat.index < n);
  if (free.length === 0) return null;
  if (c?.partyId) {
    const mate = s.customers.find((x) => x.id === c.partyId);
    const mateSeat = mate?.seatId ? s.seats.find((x) => x.id === mate.seatId) : null;
    if (mateSeat) {
      const next = free.find((x) => Math.abs(x.index - mateSeat.index) === 1);
      if (next) return next;
    } else if (mate && mate.state === 'waitingSeat') {
      const pair = free.find((x) => free.some((y) => y.index === x.index + 1));
      if (pair) return pair;
    }
  }
  return free[0]!;
}

function cleanlinessScore(s: GameState, seat: Seat | null): number {
  const diningDirt = s.dirt.filter((d) => d.zone === 'dining').reduce((a, d) => a + d.amount, 0);
  const seatDirt = seat ? seat.dirt : 0;
  const trashFull = s.equipment.some((e) => e.placed && defOf(e).role === 'trash' && e.fill >= defOf(e).capacity) ? 0.1 : 0;
  return clamp01(1 - seatDirt * 0.55 - diningDirt * 0.07 - s.kitchenGrime * 0.35 - trashFull);
}

function comfortScore(s: GameState): number {
  const crowd = s.queue.length + s.insideQueue.length;
  const base = 0.62 + effectSum(s, 'comfort');
  return clamp01(base - Math.min(0.15, crowd * 0.01));
}

export function sayFor(c: Customer, s: GameState, text: string, sec = 3): void {
  c.say = text;
  c.sayUntil = s.t + sec;
  c.sayStyle = null;
  if (c.sayEvent) c.sayEvent = false;
}

/** イベントの吹き出しの秒数（通常より少し長く、会話の長さに合わせる） */
export function eventSayTime(text: string, sec: number): number {
  const U = BALANCE.ui;
  return Math.min(U.eventMax, Math.max(sec * U.eventMult, U.eventMin, [...text].length * U.perChar));
}

/** イベントの吹き出し（団体の会話・クレーム・トラブル・珍しい客・取材など。縁のデザインを変えて少し長く出す） */
export function sayEvent(c: Customer, s: GameState, text: string, sec = 3): void {
  c.say = text;
  c.sayUntil = s.t + eventSayTime(text, sec);
  c.sayStyle = null;
  c.sayEvent = true;
}

export function updateCustomers(s: GameState, dt: number, ctx: SimCtx): void {
  const speed = BALANCE.customers.walkSpeed;
  const st = stageOf(s);

  // 店外の行列は、列に並んでいる客（状態 'queue'）だけ（前の版の状態・もういない客の id を除く）
  if (s.queue.some((id) => s.customers.find((x) => x.id === id)?.state !== 'queue')) {
    s.queue = s.queue.filter((id) => s.customers.find((x) => x.id === id)?.state === 'queue');
  }
  // 店外行列の並び位置（2列）
  s.queue.forEach((id, i) => {
    const c = s.customers.find((x) => x.id === id);
    if (c && c.state === 'queue' && c.slot !== i) {
      c.slot = i;
      setTarget(c, c.pos.z >= 0 ? routeToStreet(s, c.pos, streetQueueSpot(i)) : [streetQueueSpot(i)]);
    }
  });
  // 券売機の順番を待つ客（来た順）
  const line = ticketLine(s);
  const doorX = (st.door.x0 + st.door.x1) / 2;
  // 店内の後ろ待ちの並び位置
  s.insideQueue.forEach((id, i) => {
    const c = s.customers.find((x) => x.id === id);
    if (c && c.state === 'waitingSeat' && c.slot !== i) {
      c.slot = i;
      const spot = st.waitSpots[Math.min(i, st.waitSpots.length - 1)]!;
      // 店外の列から入る客は入口を通る
      setTarget(c, c.pos.z < 0 ? routeInside(s, c.pos, spot) : (findPath(s, c.pos, spot, 'customer')?.points ?? [spot]));
    }
  });

  let ticketBusy = s.customers.some((c) => c.state === 'ticket');
  // 爆発事故の前の火事に気づいたら、店の中のお客さんは手を止めて火の方を見る（騒ぐが店からは出ない。オーナー回答）
  const acc = s.events?.accident;
  const frozen = !!acc && acc.stage === 'warning' && acc.t >= BALANCE.events.explosion.noticeSec;

  for (const c of s.customers) {
    // 撃たれて死んだ客は、その日の営業が終わるまで倒れたまま（動かない）
    if (c.state === 'dead') continue;
    if (frozen && c.pos.z >= 0.05) continue;
    c.stateTime += dt;
    switch (c.state) {
      case 'arriving': {
        // まず券売機で食券を買う（じろ1 5.3）。順番が来るまで入口の前で待つ（待たされているとは感じない）
        if (s.phase === 'closing') {
          // 閉店の時刻で券売機は止まる。食券を買っていない客は帰る（店の評価には影響しない）
          startLeaving(s, c, ctx, 'abandoned');
          break;
        }
        const i = Math.max(0, line.indexOf(c.id));
        if (c.slot !== i || c.stateTime <= dt) {
          c.slot = i;
          setTarget(c, [ticketLineSpot(doorX, i)]);
        }
        const there = walk(c, dt, speed * 1.1);
        if (i === 0 && there && !ticketBusy) {
          c.state = 'ticket';
          c.stateTime = 0;
          c.slot = -1;
          ticketBusy = true;
          setTarget(c, routeInside(s, c.pos, ticketPoint(s)));
        }
        break;
      }
      case 'queue': {
        // 店外の列（食券を買った客）。外で並んでいる間は待たされているとは感じない（我慢が減らない・待ち時間に数えない）。
        // 閉店の時刻を過ぎても解散せず、提供を受けるまで待つ（じろ1 5.3）
        walk(c, dt, speed);
        const front = s.queue[0] === c.id;
        // 団体は、連れが店内で待っていれば待ち場所がいっぱいでも一緒に入る（全員そろわないと座れないため）
        const mateInside = !!c.group && s.insideQueue.some((id) => s.customers.find((x) => x.id === id)?.group?.id === c.group!.id);
        const roomInside = s.insideQueue.length < st.waitSpots.length || mateInside;
        if (!c.menuId && !c.forLostItem) {
          // 食券を買っていない客が列にいる（前の版の状態・行列の先頭に入ったテレビの出演者）: 今までどおり、先頭で中に空きがあれば券売機へ
          c.queueWait += dt;
          c.patience -= dt * 0.55;
          if (s.phase === 'closing' && front) {
            leaveQueue(s, c, ctx, true);
            break;
          }
          if (c.patience <= 0) {
            sayFor(c, s, '…並びすぎ。帰ろう');
            c.sat.speed = 0.1;
            leaveQueue(s, c, ctx, false);
            leaveWaitingGroup(s, c, ctx);
            break;
          }
          if (front && roomInside && !ticketBusy && c.path.length === 0) {
            s.queue.shift();
            c.state = 'ticket';
            c.stateTime = 0;
            c.fromQueue = true;
            ticketBusy = true;
            setTarget(c, routeInside(s, c.pos, ticketPoint(s)));
          }
          break;
        }
        if (s.phase === 'closing') {
          // 閉店の時刻を過ぎても、すぐには解散せずに待つ（約45分）。それでも入れなければ帰る（今までの閉店のときと同じく、店の評価には影響しない）
          c.closeWait = (c.closeWait ?? 0) + dt;
          if (c.closeWait > BALANCE.customers.afterCloseWaitSec) {
            sayFor(c, s, '…今日はもう無理か。また来よう');
            leaveQueue(s, c, ctx, true);
            break;
          }
        }
        if ((front || mateInside) && roomInside) {
          s.queue = s.queue.filter((x) => x !== c.id);
          c.state = 'waitingSeat';
          c.stateTime = 0;
          c.slot = -1;
          s.insideQueue.push(c.id);
        }
        break;
      }
      case 'ticket': {
        if (!walk(c, dt, speed)) break;
        const tm = ticketMachine(s);
        const tmSpeed = tm && isUsable(tm) ? defOf(tm).speed : 0.25;
        if (c.stateTime < BALANCE.customers.ticketTime / tmSpeed + 1) break;
        if (c.forLostItem) {
          // 忘れ物を取りに来た人は店内の端で待つ
          c.state = 'waitingSeat';
          c.stateTime = 0;
          sayFor(c, s, 'すみません、昨日忘れ物をしたんですが…', 4);
          s.insideQueue.push(c.id);
          c.slot = -1;
          break;
        }
        const choice = c.script ? { menuId: c.script.menuId, stockout: false } : chooseMenu(s, c);
        c.stockout = choice.stockout;
        if (choice.stockout) {
          noteStockout(s, `menu:${stockoutReason(s)}`);
          c.sat.stock = 0.4;
        }
        if (!choice.menuId) {
          sayFor(c, s, '全部売り切れ…？');
          c.sat.stock = 0;
          s.today.lost += 1;
          startLeaving(s, c, ctx, 'abandoned');
          break;
        }
        c.menuId = choice.menuId;
        // スープが切れていて、炊いている途中でもない（このままでは出せない）。閉店後の原因の説明と「売れ行きに合わせる」発注で使う
        if (!c.script && soupOut(s)) noteStockout(s, 'soup');
        if (tm) useEquipment(s, ctx, tm);
        else if (!tm || !isUsable(tm)) notify(s, ctx, 'ticket:manual', 'warn', '券売機が使えないため手売りで対応しています（時間がかかります）');
        emit(ctx, { type: 'ticket', targetId: c.id, text: MENU[c.menuId]?.short ?? '' });
        {
          // 食券を買ったら、中の待ち場所が空いていて外に先客がいなければ中で待つ。そうでなければ店の外の列（2列）に並ぶ
          const mateIn = !!c.group && s.insideQueue.some((id) => s.customers.find((x) => x.id === id)?.group?.id === c.group!.id);
          const room = s.insideQueue.length < st.waitSpots.length;
          c.stateTime = 0;
          c.slot = -1;
          if (c.fromQueue || mateIn || (room && s.queue.length === 0)) {
            c.state = 'waitingSeat';
            s.insideQueue.push(c.id);
          } else {
            c.state = 'queue';
            s.queue.push(c.id);
          }
        }
        break;
      }
      case 'waitingSeat': {
        walk(c, dt, speed);
        c.queueWait += dt;
        c.patience -= dt * 0.45;
        if (c.forLostItem) {
          if (c.stateTime > 45) {
            const item = s.lostItems.find((l) => l.id === c.forLostItem);
            if (item && item.state === 'lying') {
              item.state = 'returned';
              const seat = s.seats.find((x) => x.lostItemId === item.id);
              if (seat) seat.lostItemId = null;
              sayFor(c, s, '…自分で見つけました。置きっぱなしだったのか');
              addReview(s, c, 2, ['忘れ物が席に放置されたままだった'], false);
            } else {
              sayFor(c, s, '誰も対応してくれない…');
              addReview(s, c, 1, ['忘れ物の問い合わせに対応してもらえなかった'], false);
            }
            removeFromInsideQueue(s, c.id);
            startLeaving(s, c, ctx, 'left');
          }
          break;
        }
        if (c.patience <= 0) {
          sayFor(c, s, 'もう待てない…');
          c.sat.speed = 0.1;
          s.today.lost += 1;
          removeFromInsideQueue(s, c.id);
          finalizeVisit(s, c, ctx, true);
          startLeaving(s, c, ctx, 'abandoned');
          leaveWaitingGroup(s, c, ctx);
          break;
        }
        const firstDiner = s.insideQueue.find((id) => {
          const x = s.customers.find((y) => y.id === id);
          return x && !x.forLostItem;
        });
        if (firstDiner === c.id && c.group && groupMembers(s, c).length > 1) {
          seatGroup(s, c);
        } else if (firstDiner === c.id) {
          const seat = freeSeat(s, c);
          if (seat) {
            removeFromInsideQueue(s, c.id);
            seat.customerId = c.id;
            c.seatId = seat.id;
            c.state = 'toSeat';
            c.stateTime = 0;
            setTarget(c, findPath(s, c.pos, seatPos(s, seat), 'customer')?.points ?? [seatPos(s, seat)]);
          }
        }
        break;
      }
      case 'toSeat': {
        if (!walk(c, dt, speed)) break;
        const seat = s.seats.find((x) => x.id === c.seatId);
        if (!seat || !c.menuId) {
          startLeaving(s, c, ctx, 'abandoned');
          break;
        }
        c.state = 'seated';
        c.stateTime = 0;
        c.sat.cleanliness = cleanlinessScore(s, seat);
        c.sat.comfort = comfortScore(s);
        const order: Order = {
          id: newId(s, 'o'),
          customerId: c.id,
          seatId: seat.id,
          menuId: c.menuId,
          call: c.call,
          callRevealed: false,
          callAskedAt: null,
          createdAt: s.t,
          status: 'waiting',
          servedAt: null,
          price: s.prices[c.menuId] ?? MENU[c.menuId]!.defaultPrice,
          quality: null,
          mistakes: [],
          remakes: 0,
          cookId: null,
        };
        s.orders.push(order);
        c.orderId = order.id;
        if (seat.dirt > 0.5) sayFor(c, s, 'カウンターがベタベタだな…');
        emit(ctx, { type: 'seated', targetId: seat.id, text: MENU[c.menuId]?.short ?? '' });
        maybeDirtyComplaint(s, ctx, c, seat);
        break;
      }
      case 'seated': {
        c.seatWait += dt;
        c.patience -= dt * (0.6 + 0.4 * (1 - c.traits.patience));
        if (maybeDelayComplaint(s, ctx, c)) break;
        if (c.patience <= 0) {
          const o = s.orders.find((x) => x.id === c.orderId);
          if (o && o.status === 'waiting') o.status = 'cancelled';
          sayFor(c, s, '遅すぎる！もういい！');
          c.sat.speed = 0;
          s.today.lost += 1;
          finalizeVisit(s, c, ctx, true);
          startLeaving(s, c, ctx, 'abandoned');
          emit(ctx, { type: 'walkout', targetId: c.seatId ?? undefined });
          notify(s, ctx, 'walkout', 'danger', '提供が遅すぎてお客さんが帰ってしまいました');
        }
        break;
      }
      case 'eating': {
        c.eatLeft -= dt;
        if (c.eatLeft <= 0) {
          const seat = s.seats.find((x) => x.id === c.seatId);
          if (seat) finishEating(s, c, seat, ctx);
          // 撮影の完了・取材の出演者が食べ終えた（media.ts）
          onMealFinished(s, c, ctx);
          // 団体はまだ食べている連れを席で待ち、全員で帰る（居座ることもある。manners.ts）
          if (holdAfterMeal(s, c)) break;
          leaveAfterMeal(s, c, ctx);
        }
        break;
      }
      case 'complaint': {
        c.patience -= dt;
        if (c.stateTime > BALANCE.events.complaint.timeout) {
          // 放っておかれて怒って帰る。理不尽な要求を放っておいたときは、断ったのと同じく口コミは書かない
          const cp = c.complaint;
          sayFor(c, s, 'もう二度と来ない！');
          c.sat.service = 0;
          if (cp?.cause === 'unreasonable') c.traits.reviewPropensity = 0;
          c.complaint = null;
          if (cp && !cp.served) {
            leaveAngry(s, c, ctx);
            break;
          }
          s.today.lost += 1;
          const seat = s.seats.find((x) => x.id === c.seatId);
          if (seat) finishEating(s, c, seat, ctx);
          finalizeVisit(s, c, ctx, true);
          startLeaving(s, c, ctx, 'left');
        }
        break;
      }
      case 'leaving': {
        if (c.path.length === 0) setTarget(c, routeOutside(s, c.pos));
        if (walk(c, dt, speed * 1.1)) {
          c.state = 'left';
          c.stateTime = 0;
        }
        break;
      }
      default:
        break;
    }
  }
  // 退店済みの客を一定時間後に削除
  s.customers = s.customers.filter((c) => !(c.state === 'left' || c.state === 'abandoned') || c.stateTime < 1);
  s.orders = s.orders.filter((o) => o.status === 'waiting' || s.customers.some((c) => c.orderId === o.id));
}

/** 団体の席: 全員が店内で待ち始めたら、隣り合った席を優先して一緒に座る（そろわなければ少し待って離れて座る） */
function seatGroup(s: GameState, c: Customer): void {
  const members = groupMembers(s, c);
  // 連れがまだ食券を買っている・並んでいる
  if (!members.every((m) => m.state === 'waitingSeat')) return;
  const g = c.group!;
  if (g.readySince === undefined) for (const m of members) m.group!.readySince = s.t;
  const n = stageOf(s).seats.length;
  const free = s.seats.filter((seat) => seat.installed && !seat.customerId && !seat.bowlId && seat.index < n);
  const seats = findGroupSeats(s, free, members.length, s.t - (c.group!.readySince ?? s.t));
  if (!seats) return;
  // 並んでいる順に、左の席から
  const order = [...members].sort((a, b) => s.insideQueue.indexOf(a.id) - s.insideQueue.indexOf(b.id));
  order.forEach((m, i) => {
    const seat = seats[i]!;
    removeFromInsideQueue(s, m.id);
    seat.customerId = m.id;
    m.seatId = seat.id;
    m.state = 'toSeat';
    m.stateTime = 0;
    setTarget(m, findPath(s, m.pos, seatPos(s, seat), 'customer')?.points ?? [seatPos(s, seat)]);
  });
}

/** 団体の誰かが待ちきれずに帰ったら、まだ席に着いていない連れも一緒に帰る */
function leaveWaitingGroup(s: GameState, c: Customer, ctx: SimCtx): void {
  if (!c.group) return;
  for (const m of groupMembers(s, c)) {
    if (m.id === c.id) continue;
    if (m.state === 'queue' || m.state === 'arriving') {
      leaveQueue(s, m, ctx, false);
    } else if (m.state === 'waitingSeat' || m.state === 'ticket') {
      s.today.lost += 1;
      removeFromInsideQueue(s, m.id);
      finalizeVisit(s, m, ctx, true);
      startLeaving(s, m, ctx, 'abandoned');
    }
  }
}

function removeFromInsideQueue(s: GameState, id: string): void {
  s.insideQueue = s.insideQueue.filter((x) => x !== id);
}

function leaveQueue(s: GameState, c: Customer, ctx: SimCtx, closing: boolean): void {
  s.queue = s.queue.filter((x) => x !== c.id);
  if (!closing) {
    s.today.lost += 1;
    finalizeVisit(s, c, ctx, true);
  }
  startLeaving(s, c, ctx, 'abandoned');
}

/**
 * 返金を受けて、食べずに帰る客。提供した丼は手を付けないまま席に残るので、ほかの丼と同じく下げて洗う。
 * 席を空け、来店の評価（口コミ・常連）も通常の退店と同じく行う。
 */
export function leaveWithoutEating(s: GameState, c: Customer, ctx: SimCtx): void {
  const seat = s.seats.find((x) => x.id === c.seatId);
  const b = seat ? s.bowls.find((x) => x.id === seat.bowlId) : undefined;
  if (b) {
    b.state = 'dirty';
    b.contents = null;
  }
  finalizeVisit(s, c, ctx, false);
  startLeaving(s, c, ctx, 'left');
}

/** 店内の待ち列から帰る客（忘れ物を受け取った人など）。待ち列の場所を空ける */
export function leaveFromInsideQueue(s: GameState, c: Customer, ctx: SimCtx): void {
  removeFromInsideQueue(s, c.id);
  startLeaving(s, c, ctx, 'left');
}

/**
 * 怒って帰る客（クレームを断られた・放っておかれた）。返金はしない。
 * 提供した丼は手を付けないまま席に残り、提供前なら注文を取り消す。
 */
export function leaveAngry(s: GameState, c: Customer, ctx: SimCtx): void {
  const o = s.orders.find((x) => x.id === c.orderId);
  if (o && o.status === 'waiting') o.status = 'cancelled';
  const seat = s.seats.find((x) => x.id === c.seatId);
  const b = seat ? s.bowls.find((x) => x.id === seat.bowlId) : undefined;
  if (b) {
    b.state = 'dirty';
    b.contents = null;
  }
  c.complaint = null;
  s.today.lost += 1;
  finalizeVisit(s, c, ctx, true);
  startLeaving(s, c, ctx, 'left');
}

/** 提供の遅れのクレーム: 待ちが我慢の限度に近づいたとき、一度だけ抽選（提供前） */
function maybeDelayComplaint(s: GameState, ctx: SimCtx, c: Customer): boolean {
  if (c.script || hasRolled(c, 'delay') || !eventsAllowed(s, 1)) return false;
  const tolerable = 45 + 70 * c.traits.patience;
  if (c.seatWait < tolerable * BALANCE.events.complaint.delayAt) return false;
  markRolled(c, 'delay');
  if (!canComplain(s, c, 'delay')) return false;
  if (evRand(s) >= c.traits.complaintPropensity * BALANCE.events.complaint.delayChance) return false;
  startComplaint(s, ctx, c, 'delay', pick(ensureEvents(s), COMPLAINT_TEXT.delay), false, '提供が遅い');
  return true;
}

/** 汚れのクレーム: 汚れた席に座ったとき、一度だけ抽選（提供前） */
function maybeDirtyComplaint(s: GameState, ctx: SimCtx, c: Customer, seat: Seat): void {
  if (c.script || hasRolled(c, 'dirty') || !eventsAllowed(s, 1)) return;
  if (seat.dirt < BALANCE.events.complaint.dirtySeat) return;
  markRolled(c, 'dirty');
  if (!canComplain(s, c, 'dirty')) return;
  if (evRand(s) >= c.traits.cleanlinessDemand * BALANCE.events.complaint.dirtyChance) return;
  startComplaint(s, ctx, c, 'dirty', pick(ensureEvents(s), COMPLAINT_TEXT.dirty), false, '席が汚れている');
}

/** 理不尽な要求: 良い丼を出しても、クレームを言いやすくマナーの悪い客がまれに言う（店全体で間隔をあけ、1日の上限あり） */
function maybeUnreasonable(s: GameState, ctx: SimCtx, c: Customer): boolean {
  const u = BALANCE.events.complaint;
  const forced = takeForced(s, 'complaint_unreasonable');
  if (!forced) {
    if (c.script || c.special || !eventsAllowed(s, 1)) return false;
    const ev = ensureEvents(s);
    if (s.t - ev.unreasonableAt < u.unreasonableGap || dailyCount(s, 'complaint_unreasonable') >= u.unreasonableMaxPerDay) return false;
    if (!canComplain(s, c, 'unreasonable')) return false;
    noteDraw(s, 'complaint_unreasonable');
    if (evRand(s) >= c.traits.complaintPropensity * (1 - c.traits.manners) * u.unreasonableChance) return false;
  }
  const ev = ensureEvents(s);
  ev.unreasonableAt = s.t;
  addDaily(s, 'complaint_unreasonable');
  noteFire(s, 'complaint_unreasonable', forced);
  const text = c.call.yasai >= 2 && evRand(s) < 0.5 ? UNREASONABLE_TEXT.yasai : pick(ev, UNREASONABLE_TEXT.any);
  startComplaint(s, ctx, c, 'unreasonable', text, true);
  return true;
}

export function startLeaving(s: GameState, c: Customer, ctx: SimCtx, endState: 'left' | 'abandoned'): void {
  const seat = s.seats.find((x) => x.id === c.seatId);
  if (seat && seat.customerId === c.id) seat.customerId = null;
  c.state = 'leaving';
  c.stateTime = 0;
  c.path = routeOutside(s, c.pos);
  if (endState === 'abandoned') emit(ctx, { type: 'abandon', targetId: c.id });
}

/** 提供されたときの評価（interact の serve から呼ばれる） */
export function onServed(s: GameState, ctx: SimCtx, o: Order, q: QualityResult): void {
  const c = s.customers.find((x) => x.id === o.customerId);
  if (!c) return;
  // 提供の遅れ・汚れのクレームの最中に届いた: 待たされた分だけ接客の評価は下がるが、クレームは終わる
  if (c.state === 'complaint' && c.complaint && !c.complaint.served) {
    c.sat.service = Math.min(c.sat.service, 0.45);
    c.complaint = null;
    c.complaintReason = null;
  }
  const m = MENU[o.menuId]!;
  c.sat.taste = clamp01(q.quality * (1.15 - 0.3 * c.traits.tasteCritic));
  c.sat.accuracy = clamp01(1 - q.mistakes.length * 0.35);
  // 待ち時間（着席→提供）。我慢強さで許容時間が変わる
  const tolerable = 45 + 70 * c.traits.patience;
  c.sat.speed = Math.min(c.sat.speed, clamp01(1.2 - c.seatWait / (tolerable * 1.6)));
  const qWait = c.queueWait;
  if (qWait > 120) c.sat.speed = Math.min(c.sat.speed, clamp01(1.3 - qWait / 300));
  // 接客: コールを聞かなかった
  if (!o.callRevealed) c.sat.service = Math.min(c.sat.service, 0.3 + 0.3 * (1 - c.traits.serviceSensitivity));
  // 値段に見合うか
  const price = o.price;
  const V = BALANCE.customers.value;
  // 比べる値段は定価 × 地域の許容度（都会・高所得ほど高くても見合うと感じる）。田舎・低所得は高すぎると大きく下がり、量の多い品は見合うと感じやすい（じろ1 5.5）
  const feel = priceFeelOf(s);
  const anchor = (V.anchor === 'menu' ? (MENU[o.menuId]?.defaultPrice ?? BALANCE.customers.referencePrice) : BALANCE.customers.referencePrice) * feel.tolerance;
  const portion = (m.size === 'large' ? 0.5 : 0) + (m.buta >= 5 ? 0.5 : 0);
  const valueBase = (q.quality * V.qualityWeight + V.base) * Math.pow(anchor / price, V.priceExponent) * (1 + V.portionBonus * feel.portionLove * portion);
  c.sat.value = clamp01(valueBase - V.sensitivityPenalty * feel.sensitivity * c.traits.priceSensitivity * Math.max(0, price / anchor - 1));
  s.today.totalSeatWait += c.seatWait;
  s.today.totalQueueWait += c.queueWait;

  const yasaiBonus = 1 + 0.08 * o.call.yasai;
  c.eatLeft = c.script ? c.script.eatTime : BALANCE.customers.eatTimeBase * m.eatFactor * yasaiBonus * (1.4 - 0.7 * c.traits.eatSpeed) * randRange(s, 0.85, 1.15);
  c.eatTotal = c.eatLeft;
  c.state = 'eating';
  c.stateTime = 0;
  const bad = q.mistakes.length > 0 || q.quality < 0.45;
  const cause = q.mistakes.length > 0 ? 'mistake' : 'quality';
  if (bad && !c.script && rand(s) < 0.25 + c.traits.complaintPropensity * (q.mistakes.length > 0 ? 1.4 : 0.8) && canComplain(s, c, cause)) {
    const reason = q.mistakes[0] ?? '味がおかしい';
    startComplaint(s, ctx, c, cause, `ちょっと！${reason}んだけど`, true, reason);
  } else if (!bad && maybeUnreasonable(s, ctx, c)) {
    // 良い丼でも理不尽な要求をされることがある
  } else if (q.quality > 0.85 && q.mistakes.length === 0) {
    sayFor(c, s, pick(s, ['うまっ…！', 'これこれ', '最高のワシワシ麺', '乳化スープたまらん']));
  } else {
    sayFor(c, s, pick(s, ['いただきます', 'ズルズル…', 'うん']), 2);
  }
}

function finishEating(s: GameState, c: Customer, seat: Seat, ctx: SimCtx): void {
  const b = s.bowls.find((x) => x.id === seat.bowlId);
  if (c.script) {
    // チュートリアルのお客さん: 汚れやこぼし・忘れ物は手順の中で決めたとおりに出す
    if (b) {
      b.state = 'dirty';
      b.contents = null;
    }
    seat.dirt = clamp01(seat.dirt + BALANCE.cleaning.counterDirtPerCustomer);
    return;
  }
  // マナーの良い客は丼を上げてカウンターを拭いていく（その席は拭かずに丼を下げられる）
  const tidy = rand(s) < c.traits.manners * BALANCE.cleaning.mannersFactor;
  if (b) {
    b.state = 'dirty';
    if (b.contents) b.contents = null;
  }
  if (tidy && !c.messy) seat.dirt = 0;
  else seat.dirt = clamp01(seat.dirt + BALANCE.cleaning.counterDirtPerCustomer);
  if (tidy && !c.messy) emit(ctx, { type: 'tidy', targetId: seat.id });
  // 食べ方の汚い客は多めに汚して帰る
  messyLeaveDirt(s, c, seat);
  // 床の汚れ・こぼし
  const p = seatPos(s, seat);
  if (rand(s) < BALANCE.cleaning.floorDirtChance) addDirt(s, { x: p.x + randRange(s, -0.3, 0.3), z: p.z - randRange(s, 0.2, 0.6) }, 'grime', 'dining');
  if (rand(s) < BALANCE.cleaning.spillChance) {
    addDirt(s, { x: p.x, z: p.z - 0.4 }, 'spill', 'dining');
    notify(s, ctx, 'spill', 'warn', 'お客さんがスープをこぼしました。滑ると危ないので拭いてください');
  }
  // 忘れ物
  const pLost = BALANCE.cleaning.lostItemChance * (1 - effectSum(s, 'lostItemReduction'));
  if (!seat.lostItemId && rand(s) < pLost) {
    const item = {
      id: newId(s, 'L'),
      kind: pick(s, LOST_ITEM_KINDS),
      ownerCustomerId: c.id,
      ownerRegularId: c.regularId,
      seatId: seat.id,
      state: 'lying' as const,
      createdAt: s.t,
      createdDay: s.day,
      neglect: 0,
      returnDay: s.day + 1,
    };
    s.lostItems.push(item);
    seat.lostItemId = item.id;
    emit(ctx, { type: 'lostItem', targetId: seat.id, text: item.kind });
    notify(s, ctx, `lostnew:${item.id}`, 'info', `${seat.index + 1}番席に忘れ物（${item.kind}）。拾って事務机に保管しましょう`);
  }
}

export function addDirt(s: GameState, pos: Vec2, kind: 'grime' | 'spill' | 'blood', zone: 'kitchen' | 'dining'): void {
  const near = s.dirt.find((d) => d.kind === kind && dist(d.pos, pos) < 0.5);
  if (near) {
    near.amount = Math.min(3, near.amount + 0.5);
    return;
  }
  if (s.dirt.length > 40) return;
  s.dirt.push({ id: newId(s, 'd'), pos, amount: 1, kind, zone });
}

const PART_WEIGHTS: Record<keyof SatisfactionParts, number> = {
  taste: 0.3, speed: 0.17, service: 0.1, cleanliness: 0.12, accuracy: 0.12, stock: 0.05, value: 0.09, comfort: 0.05,
};

/** 満足度の重み（「値段に見合うか」は BALANCE で調整できる） */
function partWeight(k: keyof SatisfactionParts): number {
  return k === 'value' ? BALANCE.customers.valueWeight : PART_WEIGHTS[k];
}

export function overallSatisfaction(c: Customer): number {
  let v = 0;
  for (const k of Object.keys(PART_WEIGHTS) as (keyof SatisfactionParts)[]) {
    // 個性で重みを変える
    let w = partWeight(k);
    if (k === 'taste') w *= 0.7 + 0.6 * c.traits.tasteCritic;
    if (k === 'service') w *= 0.6 + 0.8 * c.traits.serviceSensitivity;
    if (k === 'cleanliness') w *= 0.6 + 0.8 * c.traits.cleanlinessDemand;
    if (k === 'value') w *= 0.6 + 0.8 * c.traits.priceSensitivity;
    if (k === 'speed') w *= 0.7 + 0.6 * (1 - c.traits.patience);
    v += c.sat[k] * w;
  }
  let wsum = 0;
  for (const k of Object.keys(PART_WEIGHTS) as (keyof SatisfactionParts)[]) {
    let w = partWeight(k);
    if (k === 'taste') w *= 0.7 + 0.6 * c.traits.tasteCritic;
    if (k === 'service') w *= 0.6 + 0.8 * c.traits.serviceSensitivity;
    if (k === 'cleanliness') w *= 0.6 + 0.8 * c.traits.cleanlinessDemand;
    if (k === 'value') w *= 0.6 + 0.8 * c.traits.priceSensitivity;
    if (k === 'speed') w *= 0.7 + 0.6 * (1 - c.traits.patience);
    wsum += w;
  }
  return clamp01(v / wsum);
}

export function addReview(s: GameState, c: Customer, stars: number, texts: string[], regular: boolean): void {
  s.todayReviews.push({
    id: newId(s, 'rv'),
    day: s.day,
    stars: clamp(Math.round(stars * 2) / 2, 1, 5),
    text: texts.join('。'),
    parts: { ...c.sat },
    regular,
  });
}

/** 退店時の口コミ・常連化（設計書 7.4, 7.5） */
export function finalizeVisit(s: GameState, c: Customer, _ctx: SimCtx, failed: boolean): void {
  // 覆面調査員は満足度の項目から評価をまとめる（翌日に公開）
  onVisitEnd(s, c);
  const sat = failed ? Math.min(0.25, overallSatisfaction(c)) : overallSatisfaction(c);
  s.today.satisfactionSum += sat;
  s.today.satisfactionCount += 1;
  // SNS の投稿（じろ7 Phase 7。専用の乱数。口コミ・常連の乱数の並びは変えない）
  onVisitSns(s, c, sat, failed);
  // 口コミ: 不満が大きいほど書かれやすい
  const pReview = c.traits.reviewPropensity * (sat < 0.4 ? 1.6 : sat > 0.8 ? 1.2 : 0.7);
  if (rand(s) < pReview) {
    const stars = 1 + 4 * sat + randNormal(s) * 0.3;
    const entries = (Object.keys(c.sat) as (keyof SatisfactionParts)[]).sort((a, b) => c.sat[a] - c.sat[b]);
    const texts: string[] = [];
    const worst = entries[0]!;
    const best = entries[entries.length - 1]!;
    if (c.sat[worst] < 0.5 && REVIEW_BAD[worst]) texts.push(pick(s, REVIEW_BAD[worst]!));
    if (c.sat[best] > 0.8 && REVIEW_GOOD[best]) texts.push(pick(s, REVIEW_GOOD[best]!));
    if (texts.length === 0) texts.push(sat > 0.6 ? 'また来たい' : '普通かな');
    addReview(s, c, stars, texts, !!c.regularId);
  }
  // 常連の更新・新規常連化
  if (c.regularId) {
    const r = s.regulars.find((x) => x.id === c.regularId);
    if (r) {
      r.visits += 1;
      r.satisfactionSum += sat;
      r.lastVisitDay = s.day;
      r.loyalty = clamp01(r.loyalty + (sat - 0.6) * 0.5);
      r.rating = r.satisfactionSum / r.visits;
      if (r.loyalty <= 0.05) s.regulars = s.regulars.filter((x) => x.id !== r.id);
    }
  } else if (!failed && c.menuId && sat >= BALANCE.reputation.regularThreshold && rand(s) < c.traits.loyaltyPropensity * 0.6) {
    s.regulars.push({
      id: newId(s, 'r'),
      name: `${pick(s, SURNAMES)}さん`,
      traits: { ...c.traits },
      appearance: c.appearance,
      visits: 1,
      favoriteMenu: c.menuId,
      favoriteCall: { ...c.call },
      satisfactionSum: sat,
      lastVisitDay: s.day,
      loyalty: 0.4 + 0.3 * sat,
      rating: sat,
    });
    if (s.regulars.length > BALANCE.reputation.maxRegulars) s.regulars.sort((a, b) => b.loyalty - a.loyalty).splice(BALANCE.reputation.maxRegulars);
  }
}

/** 忘れ物の持ち主が翌日以降に来店する */
export function spawnLostItemOwners(s: GameState, ctx: SimCtx): void {
  if (s.phase !== 'open' || s.openT < 20) return;
  for (const item of s.lostItems) {
    if (item.returnDay !== s.day) continue;
    if (item.state === 'returned' || item.state === 'discarded') continue;
    if (s.customers.some((c) => c.forLostItem === item.id)) continue;
    if (rand(s) > 0.004) continue;
    const reg = s.regulars.find((r) => r.id === item.ownerRegularId) ?? null;
    const c = makeCustomer(s, reg);
    c.forLostItem = item.id;
    c.menuId = null;
    // 券売機の順番の先頭に入る（食券は買わず、店内の端で待つ）
    s.customers.push(c);
    item.returnDay = -1;
    emit(ctx, { type: 'lostOwner', text: item.kind });
  }
}

/** 閉店時: 放置された忘れ物は処分され評判に響く。保管しなかった物は持ち主の印象が悪い */
export function closeLostItems(s: GameState, ctx: SimCtx): void {
  for (const item of s.lostItems) {
    if (item.state === 'lying' || item.state === 'carried') {
      item.neglect += 1;
      if (item.neglect >= 2) {
        item.state = 'discarded';
        const seat = s.seats.find((x) => x.lostItemId === item.id);
        if (seat) seat.lostItemId = null;
        s.todayReviews.push({
          id: newId(s, 'rv'), day: s.day, stars: 1.5, text: `忘れた${item.kind}が捨てられていた`,
          parts: { taste: 0.5, speed: 0.5, service: 0, cleanliness: 0.5, accuracy: 0.5, stock: 1, value: 0.5, comfort: 0.5 }, regular: false,
        });
        notify(s, ctx, `lost:${item.id}`, 'warn', `放置していた忘れ物（${item.kind}）が処分されてしまいました`);
      }
    }
  }
  s.lostItems = s.lostItems.filter((l) => l.state !== 'returned' && l.state !== 'discarded' || l.createdDay >= s.day);
}

export function callSummary(call: CallLevels): string {
  return CALL_KEYS.map((k) => `${k}:${call[k]}`).join(',');
}
