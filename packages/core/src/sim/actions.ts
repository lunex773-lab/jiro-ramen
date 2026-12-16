// 操作要求（アクション）。クライアントは状態を直接書き換えず、必ずここを通して要求する。
// シングルプレイではブラウザ内で、共同経営ではサーバー（Durable Object）で検証・適用する（設計書 17.4）。

import { BALANCE } from '../data/balance';
import { prepPlanMax, setPrepPlan, setPrepSchedule } from './prep-control';
import { BOWL_PACK, EQUIPMENT, SEAT_PRICE } from '../data/equipment';
import { INGREDIENTS } from '../data/ingredients';
import { MENU } from '../data/menu';
import { moveWithCollision, stageOf } from '../geometry';
import type { CompanyPolicy, EmployeeRole, EventKind, FilmLevel, GameState, Id, Rot, ShiftDay, StorePolicy, Vec2, StoreHours } from '../types';
import { dist, newId } from '../util';
import { cash, recordPL } from './economy';
import { buyEquipment, countPlaced, fetchFromWarehouse, isUnlocked, placeLimit, requestRepair, sellEquipment } from './equipment';
import { fire, hire, hireTemp, setPrepTarget, setPriority, setRole } from './employees';
import { finalizeDay, nextDay, openShop, payArrears, takeLoan, declareBankruptcy, updateFinanceWarnings } from './day';
import { cancelWork, dropHand, getActor, interact, type Args } from './interact';
import { cancelDelivery, disposeStock, placeOrder, setAutoOrderItem } from './inventory';
import { autoPlace, expand, placeEquipment, storeEquipment } from './layout';
import { emit, type SimCtx } from './notices';
import { currentTutorialStep, inBasicsTutorial, tutorialAction, updateTutorial, type TutorialOp } from './tutorial';
import { accidentHalted, EVENT_KINDS } from './events';
import { accidentFainted, resetAccident } from './accident';
import { isArrested, playerDowned, useWeapon } from './armory';
import { forceEvent } from './visitors';
import { promote, promoteLeader, setDateShift, setRestDays, setShift, type DateShiftMode } from './staff';
import { autoShifts } from './shift-plan';
import { appointDeputy } from './deputy';
import { answerRequest } from './media';
import { FILM_LEVELS } from '../data/fame';
import { setCompanyPolicy } from './company';
import { buildAmenity, removeAmenity } from './amenities';
import { closeStore, type CloseStorePlan } from './stores';
import { buyShelter } from './missile';
import { rebuildStore } from './sabotage';
import { assignManager, enterStore, openStore, renameShop, renameStore, setStoreHours, setStoreLocation, setStorePolicy, setStoreSuspended, transferEmployee } from './stores';

export type Action =
  | { type: 'move'; x: number; z: number; yaw: number }
  | { type: 'interact'; targetId: Id; verb: string; args?: Args }
  /** 手に持った武器を照準の先へ使う（撃つ・振る・投げる）。FPS 式（オーナーの判断 2026-11-13）。yaw は +Z が 0、pitch は上が正 */
  | { type: 'useWeapon'; yaw: number; pitch: number }
  | { type: 'cancelWork' }
  | { type: 'openShop' }
  | { type: 'nextDay' }
  | { type: 'orderStock'; itemId: string; packs: number; express: boolean }
  /** 届く前の発注を取り消す（全額を返す。統合修正 v2.0 INV-001） */
  | { type: 'cancelDelivery'; deliveryId: Id }
  /** 在庫を処分する（1 品でもまとめてでも。回収 0 円・損失は仕入れ値。INV-002） */
  | { type: 'disposeStock'; items: { itemId: string; qty: number }[] }
  | { type: 'setAutoOrder'; itemId: string; qty: number }
  | { type: 'buyEquipment'; equipType: string; autoPlace?: boolean }
  | { type: 'sellEquipment'; equipmentId: Id }
  | { type: 'repair'; equipmentId: Id }
  | { type: 'maintenance'; equipmentId: Id; on: boolean }
  | { type: 'place'; equipmentId: Id; gx: number; gz: number; rot: Rot; offset?: Vec2 }
  | { type: 'store'; equipmentId: Id }
  | { type: 'buySeat'; seatIndex: number }
  | { type: 'seatOffset'; seatIndex: number; x: number; z: number }
  | { type: 'buyBowls' }
  | { type: 'hire'; candidateId: Id }
  | { type: 'fire'; employeeId: Id }
  | { type: 'setRole'; employeeId: Id; role: EmployeeRole }
  | { type: 'setPriority'; employeeId: Id; kind: string; value: number }
  /** アルバイトの曜日ごとのシフト（weekday: 月=0 … 日=6、shift: null でその曜日は休み） */
  | { type: 'setShift'; employeeId: Id; weekday: number; shift: ShiftDay | null }
  /** 会社全体の自動経営の方針（借入・拡張の許可、赤字のときの対応） */
  | { type: 'setCompanyPolicy'; policy: Partial<CompanyPolicy> }
  /** 短期バイトを呼ぶ（開店前。その日だけ来る） */
  | { type: 'hireTemp'; role: EmployeeRole }
  /** 社員の休みの曜日（月=0 … 日=6。空なら毎日出勤） */
  | { type: 'setRestDays'; employeeId: Id; days: number[] }
  /** 自動発注のしかた（manual: 目安の量まで / sales: 売れ行きに合わせる） */
  | { type: 'setAutoOrderMode'; mode: 'manual' | 'sales' }
  /** カレンダーで日にちを選んでシフトを決める（once: その日だけ / weekly: 毎週くりかえす / reset: くりかえしに戻す） */
  | { type: 'setDateShift'; employeeId: Id; days: number[]; shift: ShiftDay | null; mode: DateShiftMode; baseRev?: number }
  /** 営業の終わりに、その日の結果を確定する（共通市場で送る前。じろ7 5） */
  | { type: 'finalizeDay' }
  /** その日の店長代理を任命する（employeeId が null なら取り消す。じろ7 2-3） */
  | { type: 'appointDeputy'; day: number; employeeId: Id | null }
  /** アルバイトを社員にする */
  | { type: 'promote'; employeeId: Id }
  /** 社員をシフトリーダーにする（じろ1 5.8） */
  | { type: 'promoteLeader'; employeeId: Id }
  /** 仕込みの目安（作った品の量。null で自動。じろ1 5.8） */
  | { type: 'setPrepTarget'; itemId: string; qty: number | null }
  /** 開店前の仕込みの計画（品 → 量。0・null で外す）。オーナーの指示 2026-11-12 */
  | { type: 'setPrepPlan'; items: Record<string, number | null> }
  /** 仕込みの量を時間帯・曜日で変える倍率 */
  | { type: 'setPrepSchedule'; weekday?: number[]; hours?: number[] }
  /** ホストへの確認（YouTuber の撮影の許可・テレビ取材）に答える */
  | { type: 'answerRequest'; requestId: Id; accept: boolean; level?: FilmLevel }
  | { type: 'expand' }
  | { type: 'setPrice'; menuId: string; price: number }
  | { type: 'pauseMenu'; menuId: string; paused: boolean }
  | { type: 'takeLoan'; amount?: number }
  | { type: 'setAutoOrderItem'; itemId: string; enabled: boolean }
  | { type: 'payArrears' }
  | { type: 'rename'; name: string }
  | { type: 'renameStore'; storeId: Id; name: string }
  | { type: 'closeStore'; storeId: Id; plan?: CloseStorePlan }
  | { type: 'takeFromWarehouse'; equipmentId: Id }
  | { type: 'buyShelter'; storeId: Id }
  /** 緑色の魔人に壊された店の再建費を払う（統合修正 v2.0 VIP-006） */
  | { type: 'rebuildStore'; storeId: Id }
  /** 緑色の魔人の工作の知らせのカードを見た（閉じた）。ほかの端末でも二度出さない */
  | { type: 'sabotageSeen'; id: Id }
  | { type: 'buildAmenity'; storeId: Id; amenityId: string }
  | { type: 'removeAmenity'; storeId: Id; amenityId: string }
  | { type: 'giveUp' }
  | { type: 'tutorial'; op: TutorialOp; stepId?: string }
  /** 爆発事故のあと、事故当日の仕込み開始時点に戻す（accidentId は事故の ID。違えば何もしない） */
  | { type: 'accidentReset'; accidentId: Id }
  /** テスト用: イベントを強制的に起こす（ひとりプレイのみ。共同経営のサーバーは受け付けない） */
  | { type: 'debugEvent'; kind: EventKind }
  // ── 会社と店舗（Phase 2） ──
  /** 出店する（閉店後。物件の候補と、店長にする今の店の社員） */
  | { type: 'openStore'; propertyId: string; managerId: Id; location?: string }
  | { type: 'setStoreLocation'; storeId: Id; location: string }
  /** 店に入る（閉店後。次の営業日からその店で営業する） */
  | { type: 'enterStore'; storeId: Id }
  /** 店長を決める（その店の社員。null で外す） */
  | { type: 'assignManager'; storeId: Id; employeeId: Id | null }
  /** 店を休業にする・やめる（店長がいても営業しない。家賃などはかかる。オーナーの判断 2026-12-08） */
  | { type: 'setStoreSuspended'; storeId: Id; suspended: boolean }
  /** 今の店の従業員をほかの店へ異動させる（閉店後） */
  | { type: 'transferEmployee'; employeeId: Id; toStoreId: Id; asManager?: boolean }
  /** 店の方針（店長の営業の価格・発注・修理費の上限・定期メンテ） */
  | { type: 'setStorePolicy'; storeId: Id; policy: Partial<StorePolicy> }
  /** 店の営業時間（開店・閉店の枠と定休日。次の営業日から。じろ1 5.1） */
  | { type: 'setStoreHours'; storeId: Id; hours: StoreHours }
  // アルバイトのシフトを来客の見込みに合わせて組む（プレイヤーがいる店。オーナーの指示 2026-11-11）
  | { type: 'autoShifts' };

export type ActionType = Action['type'];

/**
 * 共同経営でゲスト（ホスト以外のプレイヤー）ができる操作。ゲストは店で働く従業員と同じ扱いで、
 * 歩くことと店の業務（調理・接客・配膳・下げる・清掃・クレーム対応など、動詞の操作）だけができる（第2版 2-1）
 */
export const GUEST_ACTIONS: ReadonlySet<ActionType> = new Set<ActionType>(['move', 'interact', 'cancelWork', 'useWeapon']);

/**
 * 共同経営でホストだけが実行できる操作 = ゲストの操作以外のすべて（開店・発注・採用・設備・レイアウト・値段・資金・店の設定など）。
 * 新しい操作は、ゲストの操作に入れない限り自動的にホストのみになる
 */
export function isHostOnly(type: ActionType): boolean {
  return !GUEST_ACTIONS.has(type);
}

export interface ActionResult {
  ok: boolean;
  reason?: string;
  /** 位置を補正した場合の確定位置 */
  corrected?: Vec2;
  data?: unknown;
}

const fail = (reason: string): ActionResult => ({ ok: false, reason });

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * 操作要求を検証して適用する。
 * @param now 位置検証に使う実時間（秒）。サーバーは受信時刻、ローカルは performance.now()/1000
 */
/**
 * 操作要求を適用する。チュートリアル中は、操作の直後に手順の進み具合を確かめる
 * （ひとりプレイでは経営メニューを開いている間は時間が止まって step が呼ばれないので、
 *  発注・値段の変更・修理・採用などの手順がメニューを開いたままでも進むように）
 */
export function applyAction(s: GameState, actorId: Id, a: Action, ctx: SimCtx, now = 0): ActionResult {
  const r = applyActionInner(s, actorId, a, ctx, now);
  if (r.ok && s.tutorial && a.type !== 'tutorial') updateTutorial(s, ctx);
  return r;
}

function applyActionInner(s: GameState, actorId: Id, a: Action, ctx: SimCtx, now: number): ActionResult {
  const player = s.players.find((p) => p.id === actorId);
  if (!player) return fail('プレイヤーが見つかりません');
  // 経営の操作はホストだけ（共同経営ではサーバーも参加トークンの役割で同じ判定をする。ここは状態を守る二重の確認）
  if (!player.isHost && isHostOnly(a.type)) return fail('経営の操作はホストだけができます');
  if (s.phase === 'bankrupt' && a.type !== 'move') return fail('破産しています');
  if (s.paused && a.type !== 'move') return fail('一時停止中です');
  // 爆発事故で店が壊滅している間は、歩くこととリセットだけ（気を失っている間は歩けない）
  if (accidentHalted(s)) {
    if (a.type === 'move' && accidentFainted(s)) return { ok: true, corrected: { ...player.pos } };
    if (a.type !== 'move' && a.type !== 'accidentReset') return fail('店が壊滅しています（「リセットする」で事故の前に戻れます）');
  }
  // 警察に取り押さえられている間（警察が来てから営業が終わるまで）は、動けず何もできない（オーナーの指示 2026-11-11）
  if (isArrested(s, actorId)) {
    if (a.type === 'move') return { ok: true, corrected: { ...player.pos } };
    return fail('警察に取り押さえられています');
  }
  // 共同経営の仲間の武器に当たって倒れている間（5秒）は、動けず何もできない
  if (playerDowned(s, actorId)) {
    if (a.type === 'move') return { ok: true, corrected: { ...player.pos } };
    return fail('倒れていて動けません');
  }
  switch (a.type) {
    case 'move': {
      if (!isNum(a.x) || !isNum(a.z) || !isNum(a.yaw)) return fail('不正な位置');
      const elapsed = player.lastMoveAt > 0 ? Math.max(0, now - player.lastMoveAt) : 0.25;
      const maxD = BALANCE.player.walkSpeed * BALANCE.player.speedTolerance * Math.min(1, Math.max(0.05, elapsed)) + 0.15;
      const want = { x: a.x, z: a.z };
      const d = dist(player.pos, want);
      let target = want;
      if (d > maxD) {
        const k = maxD / d;
        target = { x: player.pos.x + (want.x - player.pos.x) * k, z: player.pos.z + (want.z - player.pos.z) * k };
      }
      // 壁や設備を通り抜けていないかを衝突判定で確認
      const next = moveWithCollision(s, player.pos, target.x - player.pos.x, target.z - player.pos.z, BALANCE.player.radius);
      player.pos = next;
      player.yaw = a.yaw;
      player.lastMoveAt = now;
      const corrected = Math.abs(next.x - a.x) > 0.05 || Math.abs(next.z - a.z) > 0.05;
      return corrected ? { ok: true, corrected: next } : { ok: true };
    }
    case 'interact': {
      if (typeof a.targetId !== 'string' || typeof a.verb !== 'string') return fail('不正な操作');
      const args = sanitizeArgs(a.args);
      const r = interact(s, actorId, a.targetId, a.verb, args, ctx);
      return r.ok ? { ok: true, data: { started: !!r.started } } : fail(r.reason ?? '操作できません');
    }
    case 'useWeapon': {
      if (!isNum(a.yaw) || !isNum(a.pitch)) return fail('不正な操作');
      if (player.work) return fail('作業中です');
      const r = useWeapon(s, ctx, player, a.yaw, Math.max(-1.5, Math.min(1.5, a.pitch)));
      return r.ok ? { ok: true, data: { hit: r.hit } } : fail(r.reason);
    }
    case 'cancelWork': {
      const actor = getActor(s, actorId);
      if (actor?.work) cancelWork(s, actor, ctx, '作業をやめた');
      return { ok: true };
    }
    case 'openShop':
      // チュートリアル中は「開店」の手順になるまで開店しない（値段の変更などが営業中はできなくなるため）
      if (s.tutorial && !s.tutorial.finished && currentTutorialStep(s)?.id !== 'open') return fail('チュートリアルの案内に沿って進めてください（開店はあとで案内します）');
      return openShop(s, ctx);
    case 'nextDay':
      // 練習の日の結果は本番に残さない（1日目は画面側で新しく始める）
      if (inBasicsTutorial(s)) return fail('チュートリアル中は次の日へ進めません');
      return nextDay(s, ctx);
    case 'orderStock': {
      if (typeof a.itemId !== 'string' || !isNum(a.packs)) return fail('不正な発注');
      const r = placeOrder(s, ctx, a.itemId, Math.floor(a.packs), !!a.express);
      updateFinanceWarnings(s, ctx);
      return r.ok ? { ok: true, data: r.cost } : fail(r.reason ?? '発注できません');
    }
    case 'cancelDelivery': {
      if (typeof a.deliveryId !== 'string') return fail('不正な取り消し');
      const r = cancelDelivery(s, ctx, a.deliveryId);
      updateFinanceWarnings(s, ctx);
      return r.ok ? { ok: true, data: r.refund } : fail(r.reason ?? '取り消せません');
    }
    case 'disposeStock': {
      if (!Array.isArray(a.items)) return fail('不正な処分');
      const r = disposeStock(s, ctx, a.items);
      return r.ok ? { ok: true, data: r.loss } : fail(r.reason ?? '処分できません');
    }
    case 'setAutoOrder': {
      if (typeof a.itemId !== 'string' || !isNum(a.qty) || a.qty < 0 || a.qty > 1_000_000) return fail('不正な値');
      // 仕入れできる食材だけ（任意のキーで状態が膨らむのを防ぐ）
      if (!Object.hasOwn(INGREDIENTS, a.itemId) || !INGREDIENTS[a.itemId]!.purchasable) return fail('仕入れできない食材です');
      s.autoOrder[a.itemId] = Math.round(a.qty);
      return { ok: true };
    }
    case 'buyEquipment': {
      const r = buyEquipment(s, ctx, a.equipType);
      if (!r.ok || !r.id) return fail(r.reason ?? '購入できません');
      if (a.autoPlace && (s.phase === 'closed' || s.phase === 'prep')) autoPlace(s, ctx, r.id);
      updateFinanceWarnings(s, ctx);
      return { ok: true, data: r.id };
    }
    case 'sellEquipment': {
      // 会社の倉庫（ほかの店の未配置）の設備も売れる（じろ8）
      const e = s.equipment.find((x) => x.id === a.equipmentId) ?? (typeof a.equipmentId === 'string' ? fetchFromWarehouse(s, a.equipmentId) : null);
      if (!e) return fail('設備が見つかりません');
      const r = sellEquipment(s, ctx, e);
      updateFinanceWarnings(s, ctx);
      return r.ok ? { ok: true } : fail(r.reason ?? '売却できません');
    }
    case 'repair': {
      const e = s.equipment.find((x) => x.id === a.equipmentId);
      if (!e) return fail('設備が見つかりません');
      const r = requestRepair(s, ctx, e);
      return r.ok ? { ok: true } : fail(r.reason ?? '修理できません');
    }
    case 'maintenance': {
      const e = s.equipment.find((x) => x.id === a.equipmentId);
      if (!e) return fail('設備が見つかりません');
      e.maintenanceBooked = !!a.on;
      return { ok: true };
    }
    case 'place': {
      if (![a.gx, a.gz].every(isNum)) return fail('不正な配置');
      const off = a.offset && isNum(a.offset.x) && isNum(a.offset.z) ? a.offset : undefined;
      const r = placeEquipment(s, ctx, { equipmentId: a.equipmentId, gx: a.gx, gz: a.gz, rot: a.rot, offset: off });
      return r.ok ? { ok: true, data: r } : { ok: false, reason: r.errors[0] ?? '配置できません', data: r };
    }
    case 'store': {
      const r = storeEquipment(s, ctx, a.equipmentId);
      return r.errors.length === 0 || r.ok ? { ok: true, data: r } : { ok: false, reason: r.errors[0], data: r };
    }
    case 'buySeat': {
      const st = stageOf(s);
      const seat = s.seats.find((x) => x.index === a.seatIndex);
      if (!seat || a.seatIndex >= st.seats.length) return fail('その席はありません');
      if (seat.installed) return fail('すでに設置済みです');
      if (!cash(s, 'equipment', -SEAT_PRICE, `${seat.index + 1}番席の椅子を設置`)) return fail('資金が足りません');
      recordPL(s, 'capex', SEAT_PRICE);
      seat.installed = true;
      emit(ctx, { type: 'buy', text: `${seat.index + 1}番席` });
      return { ok: true };
    }
    case 'seatOffset': {
      // 椅子は微調整できる（±0.12m）
      if (s.phase !== 'closed' && s.phase !== 'prep') return fail('配置変更は閉店後か準備時間にだけできます');
      const seat = s.seats.find((x) => x.index === a.seatIndex);
      if (!seat || !isNum(a.x) || !isNum(a.z)) return fail('不正な指定');
      seat.offset = { x: Math.max(-0.12, Math.min(0.12, a.x)), z: Math.max(-0.12, Math.min(0.12, a.z)) };
      s.layoutVersion += 1;
      return { ok: true };
    }
    case 'buyBowls': {
      const owned = s.bowls.filter((b) => b.state !== 'broken').length;
      const cap = s.equipment.filter((e) => e.placed && EQUIPMENT[e.type]?.role === 'rack').reduce((x, e) => x + (EQUIPMENT[e.type]?.capacity ?? 0), 0);
      if (owned + BOWL_PACK.qty > Math.max(cap, 12)) return fail('丼棚に入りきりません（丼棚を増やしてください）');
      if (!cash(s, 'equipment', -BOWL_PACK.price, `丼を${BOWL_PACK.qty}個購入`)) return fail('資金が足りません');
      recordPL(s, 'capex', BOWL_PACK.price);
      for (let i = 0; i < BOWL_PACK.qty; i++) s.bowls.push({ id: newId(s, 'b'), state: 'clean', loc: { at: 'rack' }, contents: null, orderId: null });
      return { ok: true };
    }
    case 'hire':
      return hire(s, ctx, a.candidateId);
    case 'fire': {
      const r = fire(s, ctx, a.employeeId);
      updateFinanceWarnings(s, ctx);
      return r;
    }
    case 'setRole':
      return setRole(s, a.employeeId, a.role) ? { ok: true } : fail('変更できません');
    case 'setPriority':
      return setPriority(s, a.employeeId, a.kind, a.value) ? { ok: true } : fail('変更できません');
    case 'setShift':
      return setShift(s, ctx, a.employeeId, a.weekday, a.shift, player.name);
    case 'setCompanyPolicy':
      return setCompanyPolicy(s, a.policy && typeof a.policy === 'object' ? a.policy : {});
    case 'hireTemp':
      return hireTemp(s, ctx, a.role);
    case 'setRestDays':
      return setRestDays(s, ctx, a.employeeId, a.days, player.name);
    case 'setAutoOrderMode':
      if (a.mode !== 'manual' && a.mode !== 'sales') return fail('不正な値');
      s.autoOrderMode = a.mode;
      return { ok: true };
    case 'setDateShift':
      return setDateShift(s, ctx, a.employeeId, a.days, a.shift, a.mode, player.name, typeof a.baseRev === 'number' ? a.baseRev : undefined);
    case 'finalizeDay':
      return finalizeDay(s, ctx);
    case 'appointDeputy':
      return appointDeputy(s, ctx, a.day, a.employeeId ?? null, player.name);
    case 'promote':
      return promote(s, ctx, a.employeeId);
    case 'promoteLeader':
      return promoteLeader(s, ctx, a.employeeId);
    case 'setPrepTarget':
      return setPrepTarget(s, a.itemId, a.qty === null ? null : Number(a.qty));
    case 'setPrepPlan':
      return setPrepPlan(s, a.items, (id) => prepPlanMax(s, id));
    case 'setPrepSchedule':
      return setPrepSchedule(s, { weekday: a.weekday, hours: a.hours });
    case 'answerRequest':
      return answerRequest(s, ctx, a.requestId, a.accept === true, a.level && FILM_LEVELS.includes(a.level) ? a.level : undefined);
    case 'expand':
      return expand(s, ctx);
    case 'openStore':
      if (typeof a.propertyId !== 'string' || typeof a.managerId !== 'string') return fail('不正な指定');
      return openStore(s, ctx, a.propertyId, a.managerId, typeof a.location === 'string' ? a.location : undefined);
    case 'enterStore':
      if (typeof a.storeId !== 'string') return fail('不正な指定');
      return enterStore(s, ctx, a.storeId);
    case 'assignManager':
      if (typeof a.storeId !== 'string' || (a.employeeId !== null && typeof a.employeeId !== 'string')) return fail('不正な指定');
      return assignManager(s, ctx, a.storeId, a.employeeId);
    case 'setStoreSuspended':
      if (typeof a.storeId !== 'string' || typeof a.suspended !== 'boolean') return fail('不正な指定');
      return setStoreSuspended(s, a.storeId, a.suspended);
    case 'transferEmployee':
      if (typeof a.employeeId !== 'string' || typeof a.toStoreId !== 'string') return fail('不正な指定');
      return transferEmployee(s, ctx, a.employeeId, a.toStoreId, a.asManager === true);
    case 'setStorePolicy':
      if (typeof a.storeId !== 'string' || typeof a.policy !== 'object' || a.policy === null) return fail('不正な指定');
      return setStorePolicy(s, a.storeId, a.policy);
    case 'setStoreHours':
      if (typeof a.storeId !== 'string' || typeof a.hours !== 'object' || a.hours === null) return fail('不正な指定');
      return setStoreHours(s, a.storeId, a.hours, ctx);
    case 'autoShifts': {
      const r = autoShifts(s, ctx, 'player');
      return r.ok ? { ok: true } : fail(r.reason ?? '組めません');
    }
    case 'setPrice': {
      const m = Object.hasOwn(MENU, a.menuId) ? MENU[a.menuId] : undefined;
      if (!m || !isNum(a.price)) return fail('不正な価格');
      if (!isUnlocked(s, m.unlock)) return fail('まだ解放されていません');
      const price = Math.round(a.price / 10) * 10;
      if (price < BALANCE.priceMin || price > BALANCE.priceMax) return fail(`価格は¥${BALANCE.priceMin.toLocaleString('ja-JP')}〜¥${BALANCE.priceMax.toLocaleString('ja-JP')}の範囲で設定してください`);
      if (s.phase === 'open' || s.phase === 'closing') return fail('営業中は価格を変えられません');
      s.prices[a.menuId] = price;
      return { ok: true };
    }
    case 'pauseMenu': {
      if (!Object.hasOwn(MENU, a.menuId)) return fail('不明なメニュー');
      s.pausedMenu = s.pausedMenu.filter((x) => x !== a.menuId);
      if (a.paused) s.pausedMenu.push(a.menuId);
      return { ok: true };
    }
    case 'takeLoan':
      return takeLoan(s, ctx, a.amount);
    case 'setAutoOrderItem':
      return setAutoOrderItem(s, a.itemId, a.enabled);
    case 'payArrears': {
      const paid = payArrears(s, ctx);
      updateFinanceWarnings(s, ctx);
      return paid > 0 ? { ok: true, data: paid } : fail('支払える資金がありません');
    }
    case 'rename': {
      const r = renameShop(s, a.name);
      return r.ok ? { ok: true } : fail(r.reason ?? '店名を変えられません');
    }
    case 'setStoreLocation': {
      const r = setStoreLocation(s, a.storeId, a.location);
      return r.ok ? { ok: true } : fail(r.reason ?? '場所を決められません');
    }
    case 'buyShelter': {
      if (typeof a.storeId !== 'string') return fail('不正な指定');
      const r = buyShelter(s, ctx, a.storeId);
      updateFinanceWarnings(s, ctx);
      return r.ok ? { ok: true } : fail(r.reason ?? '買えません');
    }
    case 'rebuildStore': {
      if (typeof a.storeId !== 'string') return fail('不正な指定');
      const r = rebuildStore(s, ctx, a.storeId);
      updateFinanceWarnings(s, ctx);
      return r.ok ? { ok: true } : fail(r.reason ?? '払えません');
    }
    case 'sabotageSeen': {
      if (typeof a.id !== 'string') return fail('不正な指定');
      const cards = (s.sabotageLog ?? []).filter((x) => x.id === a.id);
      if (cards.length === 0) return fail('その知らせはありません');
      for (const c of cards) c.seen = true;
      return { ok: true };
    }
    case 'takeFromWarehouse': {
      // 会社の倉庫の設備を今いる店へ移し、空いている場所に置く（置けなければ今いる店の倉庫のまま。じろ8）
      if (typeof a.equipmentId !== 'string') return fail('不正な指定');
      if (s.phase !== 'prep' && s.phase !== 'closed') return fail('開店前か閉店後にだけ出し入れできます');
      const e = fetchFromWarehouse(s, a.equipmentId);
      if (!e) return fail('倉庫に見つかりません');
      if (e.placed) return { ok: true, data: { placed: true } };
      const def = EQUIPMENT[e.type];
      if (def && countPlaced(s, e.type) >= placeLimit(e.type)) return fail(`この店に置ける${def.name}は${placeLimit(e.type)}台までです（今いる店の倉庫に移しました）`);
      const placed = autoPlace(s, ctx, e.id);
      return placed ? { ok: true, data: { placed: true } } : fail('置ける場所がありません（今いる店の倉庫に移しました。レイアウト編集で置けます）');
    }
    case 'closeStore': {
      if (typeof a.storeId !== 'string') return fail('不正な指定');
      const p = a.plan && typeof a.plan === 'object' ? a.plan : {};
      const r = closeStore(s, ctx, a.storeId, {
        ...(p.staff && typeof p.staff === 'object' ? { staff: p.staff } : {}),
        equipment: p.equipment === 'sell' ? 'sell' : 'warehouse',
        ...(typeof p.moveTo === 'string' ? { moveTo: p.moveTo } : {}),
      });
      updateFinanceWarnings(s, ctx);
      return r.ok ? { ok: true } : fail(r.reason ?? '閉められません');
    }
    case 'buildAmenity':
    case 'removeAmenity': {
      if (typeof a.storeId !== 'string' || typeof a.amenityId !== 'string') return fail('不正な指定');
      const r = a.type === 'buildAmenity' ? buildAmenity(s, ctx, a.storeId, a.amenityId) : removeAmenity(s, ctx, a.storeId, a.amenityId);
      if (a.type === 'buildAmenity') updateFinanceWarnings(s, ctx);
      return r.ok ? { ok: true } : fail(r.reason ?? '操作できません');
    }
    case 'renameStore': {
      const r = renameStore(s, a.storeId, a.name);
      return r.ok ? { ok: true } : fail(r.reason ?? '店名を変えられません');
    }
    case 'giveUp': {
      if (s.phase !== 'closed') return fail('閉店後にだけ選べます');
      declareBankruptcy(s, ctx, '経営を断念した');
      return { ok: true };
    }
    case 'accidentReset': {
      const r = resetAccident(s, actorId, a.accidentId, ctx);
      return r.ok ? { ok: true } : fail(r.reason ?? 'リセットできません');
    }
    case 'debugEvent': {
      if (!EVENT_KINDS.includes(a.kind)) return fail('不明なイベントです');
      const r = forceEvent(s, ctx, a.kind);
      return r.ok ? { ok: true } : fail(r.reason ?? '起こせません');
    }
    case 'tutorial': {
      const ops: readonly string[] = ['next', 'alt', 'close', 'quit', 'staffStart', 'staffDecline'];
      if (!ops.includes(a.op)) return fail('不明な操作です');
      if (a.stepId !== undefined && typeof a.stepId !== 'string') return fail('不正な操作');
      const r = tutorialAction(s, ctx, a.op, a.stepId);
      return r.ok ? { ok: true } : fail(r.reason ?? '操作できません');
    }
    default:
      return fail('不明な操作です');
  }
}

function sanitizeArgs(args: Args | undefined): Args {
  if (!args || typeof args !== 'object') return null;
  const out: Record<string, string | number | boolean> = {};
  let n = 0;
  for (const [k, v] of Object.entries(args)) {
    if (n++ > 8) break;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'string' && v.length <= 64) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/**
 * 共同経営から抜けたプレイヤーを状態から取り除く（持っていた物は安全な場所へ戻す）。
 * ホストは取り除けない。
 */
export function removePlayer(s: GameState, playerId: Id, ctx: SimCtx): boolean {
  const p = s.players.find((x) => x.id === playerId);
  if (!p || p.isHost) return false;
  dropHand(s, p, ctx);
  s.players = s.players.filter((x) => x.id !== playerId);
  return true;
}
