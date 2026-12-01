// 設備の状態・故障・修理・購入（設計書 10）。
// 故障率はランダムだけでなく、状態（使い込み）と設備の質に依存させる。

import { AMENITIES, type AmenityId } from '../data/amenities';
import { EQUIPMENT, type EquipmentDef, type EquipmentRole } from '../data/equipment';
import { BALANCE } from '../data/balance';
import { accessPoint, equipmentCenter } from '../geometry';
import type { Equipment, EquipmentStatus, GameState, Rot, Vec2 } from '../types';
import { clamp, dist, newId, rand } from '../util';
import { cash, recordPL, spend } from './economy';
import { emit, notify, type SimCtx } from './notices';

export function defOf(e: Equipment): EquipmentDef {
  const d = EQUIPMENT[e.type];
  if (!d) throw new Error(`unknown equipment ${e.type}`);
  return d;
}

export function makeEquipment(s: GameState, type: string, gx: number, gz: number, rot: Rot, placed: boolean): Equipment {
  const def = EQUIPMENT[type];
  if (!def) throw new Error(`unknown equipment ${type}`);
  return {
    id: newId(s, 'e'),
    type,
    placed: placed || def.w === 0,
    gx,
    gz,
    rot,
    offset: { x: 0, z: 0 },
    condition: 100,
    status: 'normal',
    repairUntil: null,
    uses: 0,
    maintenanceBooked: false,
    slots: def.role === 'boiler' ? Array.from({ length: def.capacity }, () => null) : [],
    process: null,
    soupL: 0,
    soupQuality: 0,
    soupCost: 0,
    bowlSlots: def.role === 'assembly' ? Array.from({ length: def.capacity }, () => null) : [],
    washing: [],
    washElapsed: 0,
    fill: 0,
  };
}

export function statusFromCondition(c: number): EquipmentStatus {
  if (c <= 0) return 'broken';
  if (c < 30) return 'faulty';
  if (c < 60) return 'worn';
  return 'normal';
}

export function isUsable(e: Equipment): boolean {
  return e.status !== 'broken' && e.status !== 'repairing';
}

/** 状態による作業速度倍率 */
export function statusSpeed(e: Equipment): number {
  switch (e.status) {
    case 'normal':
      return 1;
    case 'worn':
      return 0.9;
    case 'faulty':
      return 0.7;
    default:
      return 0;
  }
}

export function effectiveSpeed(e: Equipment): number {
  return defOf(e).speed * statusSpeed(e);
}

export const STATUS_LABEL: Record<EquipmentStatus, string> = {
  normal: '正常',
  worn: '劣化',
  faulty: '不調',
  broken: '故障',
  repairing: '修理中',
};

/**
 * 設備を使う。状態が下がり、故障判定を行う。
 * 状態が safeCondition（70%）以上なら故障しない（オーナーの指示 2026-11-13「90%でも故障する」）。
 * それより下は 故障率 = 基本故障率 × 6.15 × 劣化度^1.5。劣化度 = (70 − 状態) / 70（70% → 0、0% → 1）
 * 使い込むほど（メンテを怠るほど）急に壊れやすくなる。
 */
export function useEquipment(s: GameState, ctx: SimCtx, e: Equipment, times = 1): void {
  const def = defOf(e);
  e.uses += times;
  if (def.utilityPerUse > 0) recordPL(s, 'utilities', def.utilityPerUse * times);
  if (def.wearPerUse > 0) e.condition = clamp(e.condition - def.wearPerUse * BALANCE.equipment.wearMult * times, 0, 100);
  // 修理中・故障中は状態の段階を変えない（故障は修理するまで故障のまま。前は使うと状態から「劣化」などに勝手に戻っていた）
  if (e.status === 'repairing' || e.status === 'broken') return;
  let st = statusFromCondition(e.condition);
  const safe = BALANCE.equipment.safeCondition;
  if (st !== 'broken' && def.failureBase > 0 && e.condition < safe) {
    const wear = (safe - e.condition) / safe;
    const p = 1 - Math.pow(1 - def.failureBase * 6.15 * Math.pow(wear, 1.5), times);
    if (rand(s) < p) st = 'broken';
  }
  if (st !== e.status) {
    const prev = e.status;
    e.status = st;
    if (st === 'broken') {
      s.today.breakdowns += 1;
      emit(ctx, { type: 'breakdown', targetId: e.id, text: `${def.name}が故障した` });
      notify(s, ctx, `broken:${e.id}`, 'danger', `${def.name}が故障しました。経営メニューの「設備」から修理を依頼してください`);
      onBroken(s, ctx, e);
    } else if (st === 'faulty' && prev !== 'faulty') {
      notify(s, ctx, `faulty:${e.id}`, 'warn', `${def.name}の調子が悪い（作業が遅くなっています）`);
    }
  }
}

/** 故障したときの影響（麺釜の麺は伸びる、など） */
function onBroken(s: GameState, ctx: SimCtx, e: Equipment): void {
  const def = defOf(e);
  if (def.role === 'dishwasher' && e.washing.length > 0) {
    // 洗浄途中の丼は汚れたまま取り出す（洗い場へ）
    const sink = s.equipment.find((x) => x.placed && EQUIPMENT[x.type]?.role === 'sink');
    for (const id of e.washing) {
      const b = s.bowls.find((x) => x.id === id);
      if (!b) continue;
      b.state = 'dirty';
      b.loc = sink ? { at: 'sink', stationId: sink.id } : { at: 'rack' };
      if (!sink) b.state = 'clean';
    }
    e.washing = [];
    e.washElapsed = 0;
    emit(ctx, { type: 'info', text: '食洗機の中の丼を洗い場に移した' });
  }
}

/** 修理を依頼する（修理費を払い、修理時間後に復旧） */
export function requestRepair(s: GameState, ctx: SimCtx, e: Equipment): { ok: boolean; reason?: string } {
  const def = defOf(e);
  if (e.status === 'repairing') return { ok: false, reason: 'すでに修理中です' };
  if (e.status === 'normal' && e.condition >= 95) return { ok: false, reason: '修理の必要はありません' };
  // 劣化・不調段階での修理は割安
  const cost = e.status === 'broken' ? def.repairCost : Math.round(def.repairCost * 0.5);
  if (!spend(s, 'repair', 'repairs', cost, `${def.name}の修理`)) return { ok: false, reason: '資金が足りません' };
  e.status = 'repairing';
  e.repairUntil = s.t + def.repairTime;
  emit(ctx, { type: 'repair', targetId: e.id, text: `${def.name}の修理を依頼した`, value: cost });
  // 閉店後（営業していない時間）は、その場で直す（前は次の朝まで「修理中」のままで、直っていないように見えた）
  if (s.phase === 'closed') finishRepair(s, ctx, e);
  return { ok: true };
}

export function updateRepairs(s: GameState, ctx: SimCtx): void {
  for (const e of s.equipment) {
    if (e.status !== 'repairing' || e.repairUntil === null) continue;
    if (s.t >= e.repairUntil || s.phase === 'closed') finishRepair(s, ctx, e);
  }
}

/**
 * 修理を終える: 状態を100%に戻す（オーナーの報告 2026-12-01「修理が反映されず、お金だけ取られる」。
 * 前は状態を85%までしか戻さず、修理のボタンは95%まで出ていたので、85〜94%の設備は払っても何も変わらなかった）
 */
export function finishRepair(s: GameState, ctx: SimCtx, e: Equipment): void {
  e.condition = 100;
  e.status = statusFromCondition(e.condition);
  e.repairUntil = null;
  notify(s, ctx, `broken:${e.id}`, 'good', `${defOf(e).name}の修理が完了しました`);
}

export function maintenanceCost(e: Equipment): number {
  return Math.max(BALANCE.equipment.maintenanceMin, Math.round(defOf(e).repairCost * BALANCE.equipment.maintenanceRate));
}

/** 定期メンテを行う状態の目安（これを下回ったら閉店後に実施） */
export const MAINTENANCE_THRESHOLD = 70;

/** 閉店後の定期メンテ（ONの設備のうち、状態が目安を下回ったものだけ実施・課金） */
export function runMaintenance(s: GameState, ctx: SimCtx): void {
  for (const e of s.equipment) {
    if (!e.maintenanceBooked || e.condition >= MAINTENANCE_THRESHOLD || e.status === 'broken' || e.status === 'repairing') continue;
    const cost = maintenanceCost(e);
    if (spend(s, 'maintenance', 'repairs', cost, `${defOf(e).name}の定期メンテ`, `mt:${e.id}:${s.day}`)) {
      e.condition = clamp(e.condition + 40, 0, 100);
      e.status = statusFromCondition(e.condition);
    } else {
      notify(s, ctx, `mtfail:${e.id}`, 'warn', `${defOf(e).name}の定期メンテ代が払えませんでした`);
    }
  }
}

export function countOwned(s: GameState, type: string): number {
  return s.equipment.filter((e) => e.type === type).length;
}

export function isUnlocked(s: GameState, unlock: string | undefined): boolean {
  return !unlock || s.career.unlocked.includes(unlock);
}

/** 設備を購入する。配置が必要な設備は会社の倉庫（今いる店の未配置）に入る。店に置ける数は placeEquipment で決める */
export function buyEquipment(s: GameState, ctx: SimCtx, type: string): { ok: boolean; reason?: string; id?: string } {
  const def = EQUIPMENT[type];
  if (!def) return { ok: false, reason: '不明な設備です' };
  if (!isUnlocked(s, def.unlock)) return { ok: false, reason: 'まだ解放されていません' };
  // 店に置ける数を決める（じろ8: 倉庫は会社で共有して数の上限なし。置かない設備だけ、今までどおり持てる数の上限）
  if (def.w === 0 && countOwned(s, type) >= def.maxCount) return { ok: false, reason: 'これ以上は購入できません' };
  if (!cash(s, 'equipment', -def.price, `${def.name}を購入`)) return { ok: false, reason: '資金が足りません' };
  recordPL(s, 'capex', def.price);
  const e = makeEquipment(s, type, 0, 0, 0, false);
  if (def.role === 'soup') {
    e.soupL = 0;
  }
  s.equipment.push(e);
  s.layoutVersion += 1;
  emit(ctx, { type: 'buy', targetId: e.id, text: `${def.name}を購入した`, value: def.price });
  return { ok: true, id: e.id };
}

/** 設備を売却する（買取率 BALANCE.resaleRate） */
export function sellEquipment(s: GameState, ctx: SimCtx, e: Equipment): { ok: boolean; reason?: string } {
  const def = defOf(e);
  if (s.phase === 'open' || s.phase === 'closing') return { ok: false, reason: '営業中は売却できません' };
  if (e.slots.some((x) => x !== null) || e.bowlSlots.some((x) => x !== null) || e.washing.length > 0 || e.process) {
    return { ok: false, reason: '使用中の設備は売却できません' };
  }
  const value = resaleValue(e);
  cash(s, 'equipmentSale', value, `${def.name}を売却`, `sell:${e.id}`);
  s.equipment = s.equipment.filter((x) => x.id !== e.id);
  s.layoutVersion += 1;
  emit(ctx, { type: 'sell', text: `${def.name}を売却した`, value });
  return { ok: true };
}

export function resaleValue(e: Equipment): number {
  const def = defOf(e);
  return Math.round(def.price * BALANCE.resaleRate * (0.5 + 0.5 * (e.condition / 100)));
}

export function equipmentByRole(s: GameState, role: EquipmentRole): Equipment[] {
  return s.equipment.filter((e) => e.placed && EQUIPMENT[e.type]?.role === role);
}

/** 指定位置から最も近い、条件を満たす設備 */
export function nearestByRole(s: GameState, role: EquipmentRole, from: Vec2, usableOnly = true): { e: Equipment; d: number } | null {
  let best: { e: Equipment; d: number } | null = null;
  for (const e of equipmentByRole(s, role)) {
    if (usableOnly && !isUsable(e)) continue;
    const d = dist(from, equipmentCenter(e));
    if (!best || d < best.d) best = { e, d };
  }
  return best;
}

/**
 * 依存する設備までの距離による作業時間の倍率（設計書 11.5 動線）。
 * 1.5m 以内なら等倍、それ以上は往復の分だけ遅くなる。
 */
export function distanceFactor(d: number): number {
  return 1 + Math.max(0, d - 1.5) * 0.35;
}

/** 依存設備の最大距離。これを超えると作業できない */
export const MAX_DEPENDENCY_DIST = 6;

export function upkeepTotal(s: GameState): number {
  // 店の周りの集客施設の維持費も入れる（じろ8。プレイヤーがいる店・店長の店の計算中はその店）
  const entry = s.company?.stores.find((x) => x.id === s.company.activeStoreId);
  let amen = 0;
  for (const a of entry?.amenities ?? []) if (a.builtDay < s.day && Object.hasOwn(AMENITIES, a.id)) amen += AMENITIES[a.id as AmenityId].upkeep;
  return s.equipment.reduce((a, e) => a + (EQUIPMENT[e.type]?.upkeep ?? 0), 0) + amen;
}

export function effectSum(s: GameState, key: 'comfort' | 'demand' | 'grimeReduction' | 'lostItemReduction' | 'service'): number {
  let v = 0;
  for (const e of s.equipment) {
    if (!e.placed) continue;
    v += EQUIPMENT[e.type]?.effects?.[key] ?? 0;
  }
  return v;
}

export function equipmentAccess(e: Equipment): Vec2 {
  return accessPoint(e);
}

// ───────────────────────── 会社の倉庫（じろ8） ─────────────────────────
// 倉庫は会社で共有する（オーナーの判断: 倉庫に置ける数は制限しない。店に置ける同じ設備の数を制限する）。
// 中身は各店の未配置の設備（店の中身に入っている）で、ほかの店の倉庫の設備は、置くとき・売るときにすぐ今いる店へ移す（送料なし）。

/** 店に置ける同じ設備の数 */
export function placeLimit(type: string): number {
  return EQUIPMENT[type]?.maxCount ?? 0;
}

/** 今いる店に置いてある、その種類の設備の数 */
export function countPlaced(s: GameState, type: string): number {
  return s.equipment.filter((e) => e.placed && e.type === type).length;
}

/** 会社の倉庫の設備（今いる店とほかの店の未配置の設備） */
export function warehouseItems(s: GameState): { storeId: string; e: Equipment }[] {
  const out: { storeId: string; e: Equipment }[] = [];
  const c = s.company;
  const active = c?.activeStoreId ?? '';
  for (const e of s.equipment) if (!e.placed && (EQUIPMENT[e.type]?.w ?? 0) > 0) out.push({ storeId: active, e });
  for (const entry of c?.stores ?? []) {
    if (entry.id === active || !entry.snapshot) continue;
    for (const e of entry.snapshot.equipment) if (!e.placed && (EQUIPMENT[e.type]?.w ?? 0) > 0) out.push({ storeId: entry.id, e });
  }
  return out;
}

/**
 * ほかの店の倉庫にある設備を、今いる店へ移す（すぐ・送料なし。開店前か閉店後）。もう今いる店にあれば何もしない。
 * 移した（またはもとからある）設備を返す。見つからない・移せなければ null
 */
export function fetchFromWarehouse(s: GameState, equipmentId: string): Equipment | null {
  const here = s.equipment.find((x) => x.id === equipmentId);
  if (here) return here;
  if (s.phase !== 'prep' && s.phase !== 'closed') return null;
  for (const entry of s.company?.stores ?? []) {
    if (entry.id === s.company.activeStoreId || !entry.snapshot) continue;
    const e = entry.snapshot.equipment.find((x) => x.id === equipmentId && !x.placed);
    if (!e) continue;
    entry.snapshot.equipment = entry.snapshot.equipment.filter((x) => x.id !== equipmentId);
    s.equipment.push(e);
    s.layoutVersion += 1;
    return e;
  }
  return null;
}
