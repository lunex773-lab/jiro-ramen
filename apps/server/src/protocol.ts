// クライアントからのメッセージ（@jiro/core の net.ts の ClientMsg）の形式検証。
// core の applyAction も値を検証するが、サーバーではその手前で型・長さ・範囲を確認し、
// 想定外の形（巨大な文字列、オブジェクトの埋め込みなど）をシミュレーションに渡さない。

import { INGREDIENTS, type Action, type ActionType, type ClientMsg } from '@jiro/core';
import { isFiniteNum, isObj } from './util';

/** WebSocket メッセージの上限（hostInit 以外） */
export const MAX_MSG_BYTES = 8 * 1024;
/** hostInit（キャリアの状態全体）の上限 */
export const MAX_HOST_INIT_BYTES = 1024 * 1024;

export const ACTION_TYPES = [
  'move', 'interact', 'useWeapon', 'cancelWork', 'openShop', 'nextDay', 'orderStock', 'setAutoOrder', 'buyEquipment',
  'sellEquipment', 'repair', 'maintenance', 'place', 'store', 'buySeat', 'seatOffset', 'buyBowls', 'hire', 'hireTemp',
  'fire', 'setRole', 'setPriority', 'setShift', 'setRestDays', 'setDateShift', 'appointDeputy', 'finalizeDay', 'setAutoOrderMode', 'setAutoOrderItem', 'promote', 'promoteLeader', 'setPrepTarget', 'setPrepPlan', 'setPrepSchedule', 'answerRequest', 'expand', 'setPrice', 'pauseMenu', 'takeLoan', 'payArrears', 'rename', 'renameStore', 'giveUp',
  'accidentReset', 'openStore', 'setStoreLocation', 'enterStore', 'assignManager', 'setStoreSuspended', 'transferEmployee', 'setStorePolicy', 'setStoreHours', 'autoShifts', 'setCompanyPolicy',
  'buildAmenity', 'removeAmenity', 'closeStore', 'takeFromWarehouse', 'buyShelter', 'rebuildStore', 'cancelDelivery', 'disposeStock',
  'sabotageSeen',
] as const satisfies readonly ActionType[];

/**
 * 共同経営では受け付けない操作。チュートリアルはひとりプレイのみ。
 * debugEvent（テスト用のイベントの強制発生）を受け付けると、1人のクライアントがサーバーの状態を変えられてしまうので受け付けない
 */
export const SOLO_ONLY_ACTION_TYPES = ['tutorial', 'debugEvent'] as const satisfies readonly ActionType[];

type AcceptedActionType = (typeof ACTION_TYPES)[number];

// core に操作が追加されたらここでコンパイルエラーになる（検証の追加漏れを防ぐ）
type MissingActionTypes = Exclude<ActionType, AcceptedActionType | (typeof SOLO_ONLY_ACTION_TYPES)[number]>;
const actionTypesComplete: [MissingActionTypes] extends [never] ? true : MissingActionTypes = true;
void actionTypesComplete;

const ACTION_SET: ReadonlySet<string> = new Set(ACTION_TYPES);

/** レイアウト編集のロックが必要な操作（設計書 17.8） */
export const LAYOUT_ACTIONS: ReadonlySet<ActionType> = new Set<ActionType>(['place', 'store', 'seatOffset']);

const ID_RE = /^[A-Za-z0-9_.:#-]{1,64}$/;
const RID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** ID・キーとして使う文字列。Object.prototype の名前（__proto__, constructor, toString など）は拒否する */
const isId = (v: unknown): boolean => typeof v === 'string' && ID_RE.test(v) && !Object.prototype.hasOwnProperty.call(Object.prototype, v);
const isIngredient = (v: unknown): boolean => isId(v) && Object.prototype.hasOwnProperty.call(INGREDIENTS, v as string);
const isStr = (max: number) => (v: unknown): boolean => typeof v === 'string' && v.length <= max;
const isBool = (v: unknown): boolean => typeof v === 'boolean';
const optBool = (v: unknown): boolean => v === undefined || typeof v === 'boolean';
/** 市区町村のコード（5桁の数字。中身は core の locationProblem で確かめる） */
const isCityCode = (v: unknown): boolean => typeof v === 'string' && /^\d{5}$/.test(v);
const optCityCode = (v: unknown): boolean => v === undefined || isCityCode(v);
const isNum = (v: unknown): boolean => isFiniteNum(v) && Math.abs(v) <= 1e9;
const isIntIn = (lo: number, hi: number) => (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isRot = (v: unknown): boolean => v === 0 || v === 1 || v === 2 || v === 3;
const isSmall = (v: unknown): boolean => isFiniteNum(v) && Math.abs(v) <= 2;
const isVec = (v: unknown): boolean => isObj(v) && isSmall(v.x) && isSmall(v.z) && Object.keys(v).length === 2;
const optVec = (v: unknown): boolean => v === undefined || isVec(v);
// 担当（じろ1: 仕込み担当はなくなった。シフトリーダーは昇格の操作でなる）
const isRole = (v: unknown): boolean => v === 'cook' || v === 'server' || v === 'cleaner';
/** シフト（null はその曜日を休みにする）。中身の範囲は core の shiftProblem でも確かめる */
function isShift(v: unknown): boolean {
  if (v === null) return true;
  // 中休みは休む（midRest）は任意（営業の枠が2つ以上の店。オーナーの指示 2026-11-11）
  if (!isObj(v)) return false;
  // 任意: 中休みは休む（midRest）・その日だけの担当（role。日にちごとの予定。じろ7 2-2）
  const keys = Object.keys(v);
  const optional = ['midRest', 'role'];
  const extra = keys.filter((k) => !['start', 'end', 'breakAt', 'breakLen', 'fromPrep'].includes(k));
  if (keys.length - extra.length !== 5 || !extra.every((k) => optional.includes(k))) return false;
  // 開店からの分（営業時間が長い店・枠が2つ以上の店でも入るように。営業時間の上限は core の hoursProblem）
  const m = isIntIn(0, 3000);
  return (
    m(v.start) && m(v.end) && m(v.breakAt) && isIntIn(0, 60)(v.breakLen) && isBool(v.fromPrep) && (v.midRest === undefined || isBool(v.midRest)) &&
    (v.role === undefined || v.role === 'cook' || v.role === 'server' || v.role === 'cleaner')
  );
}
/** カレンダーで選んだ日にち（営業日の番号。28日分まで） */
function isDayList(v: unknown): boolean {
  return Array.isArray(v) && v.length >= 1 && v.length <= 28 && v.every(isIntIn(1, 1_000_000));
}
function isArgs(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (!isObj(v)) return false;
  const entries = Object.entries(v);
  if (entries.length > 12) return false;
  return entries.every(([k, x]) => isId(k) && k.length <= 32 && (isNum(x) || typeof x === 'boolean' || (typeof x === 'string' && x.length <= 64)));
}

/** 店を閉めるときの決め方（従業員ごとの行き先・設備・次に入る店。中身は core の closeStoreProblem で確かめる） */
function isClosePlan(v: unknown): boolean {
  if (v === undefined) return true;
  if (!isObj(v)) return false;
  for (const k of Object.keys(v)) if (!['staff', 'equipment', 'moveTo'].includes(k)) return false;
  if (v.equipment !== undefined && v.equipment !== 'warehouse' && v.equipment !== 'sell') return false;
  if (v.moveTo !== undefined && !isId(v.moveTo)) return false;
  if (v.staff !== undefined) {
    if (!isObj(v.staff)) return false;
    const e = Object.entries(v.staff);
    if (e.length > 60 || !e.every(([k, x]) => isId(k) && (x === 'fire' || isId(x)))) return false;
  }
  return true;
}

/** 店の方針（知っているキーだけ。値の範囲は core の setStorePolicy で確かめる） */
function isCompanyPolicy(v: unknown): boolean {
  if (!isObj(v)) return false;
  const keys = Object.keys(v);
  if (keys.length === 0 || keys.length > 3) return false;
  for (const k of keys) {
    const x = v[k];
    if (k === 'allowLoan' || k === 'allowExpansion') {
      if (typeof x !== 'boolean') return false;
    } else if (k === 'deficit') {
      if (x !== 'none' && x !== 'cutCosts') return false;
    } else return false;
  }
  return true;
}

/** 営業時間の形（値の範囲は core の hoursProblem が確かめる） */
function isHours(v: unknown): boolean {
  if (!isObj(v) || Object.keys(v).length !== 2) return false;
  const { sessions, closedDays } = v;
  if (!Array.isArray(sessions) || sessions.length < 1 || sessions.length > 3) return false;
  for (const x of sessions) {
    if (!isObj(x) || Object.keys(x).length !== 2) return false;
    if (!Number.isInteger(x.open) || !Number.isInteger(x.close) || (x.open as number) < 0 || (x.close as number) > 3000) return false;
  }
  return Array.isArray(closedDays) && closedDays.length <= 6 && closedDays.every((d) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6);
}

function isPolicy(v: unknown): boolean {
  if (!isObj(v)) return false;
  const keys = Object.keys(v);
  if (keys.length === 0 || keys.length > 8) return false;
  for (const k of keys) {
    const x = v[k];
    if (k === 'priceMult' || k === 'repairCap' || k === 'adBudget' || k === 'safetyStock') {
      if (!isNum(x)) return false;
    } else if (k === 'tempWhenShort') {
      if (typeof x !== 'boolean') return false;
    } else if (k === 'orderMode') {
      if (x !== 'manual' && x !== 'sales') return false;
    } else if (k === 'orderBy') {
      if (x !== 'manager' && x !== 'self') return false;
    } else if (k === 'maintenance') {
      if (typeof x !== 'boolean') return false;
    } else return false;
  }
  return true;
}

type FieldRules = Record<string, (v: unknown) => boolean>;

const RULES: Record<AcceptedActionType, FieldRules> = {
  move: { x: isNum, z: isNum, yaw: isNum },
  interact: { targetId: isId, verb: isStr(32), args: isArgs },
  // 武器を照準の先へ使う（FPS 式。向き・上下の角度）
  useWeapon: { yaw: isNum, pitch: isNum },
  cancelWork: {},
  openShop: {},
  nextDay: {},
  orderStock: { itemId: isId, packs: isIntIn(1, 50), express: isBool },
  // 届く前の発注の取り消し・在庫の処分（統合修正 v2.0 INV-001/002。中身は core で確かめる）
  cancelDelivery: { deliveryId: isId },
  disposeStock: {
    items: (v: unknown) =>
      Array.isArray(v) && v.length >= 1 && v.length <= 40 && v.every((x) => isObj(x) && Object.keys(x).length === 2 && isId(x.itemId) && isNum(x.qty) && (x.qty as number) > 0 && (x.qty as number) <= 1_000_000_000),
  },
  // core は itemId の存在を確かめずに autoOrder に書き込むため、ここで食材IDに限定する（状態の肥大化を防ぐ）
  setAutoOrder: { itemId: isIngredient, qty: isNum },
  buyEquipment: { equipType: isId, autoPlace: optBool },
  sellEquipment: { equipmentId: isId },
  repair: { equipmentId: isId },
  maintenance: { equipmentId: isId, on: isBool },
  place: { equipmentId: isId, gx: isIntIn(-1000, 1000), gz: isIntIn(-1000, 1000), rot: isRot, offset: optVec },
  store: { equipmentId: isId },
  buySeat: { seatIndex: isIntIn(0, 1000) },
  seatOffset: { seatIndex: isIntIn(0, 1000), x: isSmall, z: isSmall },
  buyBowls: {},
  hire: { candidateId: isId },
  hireTemp: { role: isRole },
  fire: { employeeId: isId },
  setRole: { employeeId: isId, role: isRole },
  setPriority: { employeeId: isId, kind: isId, value: isNum },
  setShift: { employeeId: isId, weekday: isIntIn(0, 6), shift: isShift },
  setRestDays: { employeeId: isId, days: (v: unknown) => Array.isArray(v) && v.length <= 6 && v.every((d) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6) },
  setAutoOrderMode: { mode: (v: unknown) => v === 'manual' || v === 'sales' },
  setAutoOrderItem: { itemId: isIngredient, enabled: isBool },
  setDateShift: { employeeId: isId, days: isDayList, shift: isShift, mode: (v: unknown) => v === 'once' || v === 'weekly' || v === 'reset', baseRev: (v: unknown) => v === undefined || isIntIn(0, 1_000_000_000)(v) },
  // 営業の終わりに、その日の結果を確定する（じろ7 5）
  finalizeDay: {},
  // 店長代理の任命（null で取り消し。中身は core の appointDeputy。じろ7 2-3）
  appointDeputy: { day: isIntIn(1, 1_000_000), employeeId: (v: unknown) => v === null || isId(v) },
  promote: { employeeId: isId },
  promoteLeader: { employeeId: isId },
  setPrepTarget: { itemId: isId, qty: (v: unknown) => v === null || (isNum(v) && (v as number) >= 0) },
  // 開店前の仕込みの計画（品 → 量・null）と、時間帯・曜日の倍率（中身は core で確かめる。オーナーの指示 2026-11-12）
  setPrepPlan: {
    items: (v: unknown) =>
      isObj(v) && Object.keys(v).length >= 1 && Object.keys(v).length <= 12 && Object.entries(v).every(([k, x]) => isId(k) && (x === null || (isNum(x) && (x as number) >= 0 && (x as number) <= 1_000_000))),
  },
  setPrepSchedule: {
    weekday: (v: unknown) => v === undefined || (Array.isArray(v) && v.length === 7 && v.every((x) => isNum(x) && (x as number) >= 0.5 && (x as number) <= 2)),
    hours: (v: unknown) => v === undefined || (Array.isArray(v) && v.length <= 24 && v.every((x) => isNum(x) && (x as number) >= 0.5 && (x as number) <= 2)),
  },
  answerRequest: { requestId: isId, accept: isBool, level: (v: unknown) => v === undefined || v === 'full' || v === 'dining' || v === 'noKitchen' || v === 'planOnly' || v === 'deny' },
  expand: {},
  setPrice: { menuId: isId, price: isNum },
  pauseMenu: { menuId: isId, paused: isBool },
  // 銀行の融資（額は5万円刻みで50万円まで。中身は core の takeLoan で確かめる）
  takeLoan: { amount: (v: unknown) => v === undefined || isIntIn(1, 500_000)(v) },
  payArrears: {},
  rename: { name: isStr(40) },
  renameStore: { storeId: isId, name: isStr(40) },
  buildAmenity: { storeId: isId, amenityId: isId },
  closeStore: { storeId: isId, plan: isClosePlan },
  takeFromWarehouse: { equipmentId: isId },
  buyShelter: { storeId: isId },
  // 緑色の魔人に壊された店の再建費（統合修正 v2.0 VIP-006。中身の検証は core）
  rebuildStore: { storeId: isId },
  sabotageSeen: { id: isId },
  removeAmenity: { storeId: isId, amenityId: isId },
  giveUp: {},
  // 事故の ID（違えばサーバーは何もしない。同時に届いた2回目以降も何もしない）
  accidentReset: { accidentId: isId },
  // 会社と店舗（Phase 2。ホストだけ。中身の検証は core）
  openStore: { propertyId: isId, managerId: isId, location: optCityCode },
  setStoreLocation: { storeId: isId, location: isCityCode },
  enterStore: { storeId: isId },
  assignManager: { storeId: isId, employeeId: (v: unknown) => v === null || isId(v) },
  setStoreSuspended: { storeId: isId, suspended: isBool },
  transferEmployee: { employeeId: isId, toStoreId: isId, asManager: optBool },
  setStorePolicy: { storeId: isId, policy: isPolicy },
  setStoreHours: { storeId: isId, hours: isHours },
  autoShifts: {},
  setCompanyPolicy: { policy: isCompanyPolicy },
};

/** 操作要求の形を検証する。正しければ余計なキーを除いた Action を返す */
export function parseAction(v: unknown): Action | null {
  if (!isObj(v) || typeof v.type !== 'string' || !ACTION_SET.has(v.type)) return null;
  const rules = RULES[v.type as AcceptedActionType];
  const out: Record<string, unknown> = { type: v.type };
  for (const [k, ok] of Object.entries(rules)) {
    if (!ok(v[k])) return null;
    if (v[k] !== undefined) out[k] = v[k];
  }
  return out as unknown as Action;
}

export type ParsedMsg = ClientMsg;

/**
 * 受信メッセージを解釈・検証する。不正なら理由の文字列を返す。
 * @param raw 受信した文字列（安全な reviver で JSON.parse 済みの値）
 */
export function parseClientMsg(v: unknown): ParsedMsg | string {
  if (!isObj(v) || typeof v.t !== 'string') return 'メッセージの形式が不正です';
  switch (v.t) {
    case 'hello':
      if (typeof v.name !== 'string' || v.name.length > 64) return 'name が不正です';
      if (!isFiniteNum(v.protocol)) return 'protocol が不正です';
      if (typeof v.clientVersion !== 'string' || v.clientVersion.length > 32) return 'clientVersion が不正です';
      return { t: 'hello', name: v.name, protocol: v.protocol, clientVersion: v.clientVersion };
    case 'act': {
      if (typeof v.rid !== 'string' || !RID_RE.test(v.rid)) return 'rid が不正です';
      const a = parseAction(v.a);
      if (!a) return '操作の形式が不正です';
      const ver = isFiniteNum(v.v) ? v.v : 0;
      return { t: 'act', rid: v.rid, a, v: ver };
    }
    case 'ping':
      return { t: 'ping', ts: isFiniteNum(v.ts) ? v.ts : 0 };
    case 'hostInit':
      if (!isObj(v.state)) return 'state が不正です';
      return { t: 'hostInit', state: v.state as never };
    case 'resync':
      return { t: 'resync' };
    case 'save':
      if (typeof v.rid !== 'string' || !RID_RE.test(v.rid)) return 'rid が不正です';
      return { t: 'save', rid: v.rid };
    case 'layoutLock':
      if (typeof v.on !== 'boolean') return 'on が不正です';
      return { t: 'layoutLock', on: v.on };
    default:
      return '不明なメッセージです';
  }
}
