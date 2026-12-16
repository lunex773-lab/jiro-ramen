// 緑色の魔人の工作: 店の側の処理（統合修正 v2.0 VIP-005・VIP-006。市場の側は ../sabotage.ts、設定は ../data/sabotage.ts）。
// 共通市場のサーバーが、その会社のその営業日に来る工作（SabotageOrder。依頼者は入れない）を日の条件に入れて届ける。
// 端末は営業中の決まった時刻に、今いる店なら魔人を店の中に出す（入口から歩いて来て、ローブを脱ぎ、自分で工作する。オーナーの判断 Q24）。
// 工作の時刻に被害を入れる（applySabotage）。今いない店・開かなかった日は、その日の結果を確定するとき（quiet）、
// 0時の自動営業の日は朝（auto）に入れる。成功するかはサーバーが依頼のときに決めてある（失敗でも狙われた会社には知らせる。Q23）。
//   L1 営業妨害: 7 営業日のあいだ来客 ×0.7、評判 −0.3（Q18）
//   L2 強盗: 直近に確定した営業日の売上を奪い（額はサーバーが決める。今のお金まで）、従業員の 1/4〜1/2 が 7 日療養（Q16・Q19）
//   L3 店舗破壊: 設備は全部壊れ、在庫は燃え、再建費を払うまで営業できない。払うと 7 営業日の工事のあと再開（Q20）
// 核シェルターは魔人には効かない（Q21）。

import { DEMON_LINES, SABOTAGE, SABOTAGE_INFO, type SabotageLevel } from '../data/sabotage';
import { PROPERTIES } from '../data/properties';
import { STAGES } from '../data/stages';
import { accessPoint, counterRect, equipmentCenter, isWalkable, stageOf } from '../geometry';
import type { Employee, GameState, Id, SabotageCard, SabotageFx, SabotageOrder, StoreEntry, Vec2 } from '../types';
import { dist, hashString } from '../util';
import { flee, hurtStaff } from './armory';
import { activeStore } from './company';
import { cash, recordPL } from './economy';
import { equipmentByRole } from './equipment';
import { openDurationOf } from './hours';
import { noteDisposed } from './inventory';
import { strikeActive } from './missile';
import { emit, notify, type SimCtx } from './notices';
import { storeDisplayName } from './stores';
import { staffRoute } from './walk';

const F = () => SABOTAGE.fx;
const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;
const h01 = (key: string) => (hashString(key) % 10_000) / 10_000;

// ───────────────────────── 店の様子 ─────────────────────────

/** 再建費 = 物件の初期費用 ＋ その広さまでの改装費の合計（Q20）。1 店目の小さな店は 0 円になるので下限を置く */
export function rebuildCost(propertyId: string, stage: number): number {
  const prop = PROPERTIES[propertyId] ?? PROPERTIES.home!;
  let sum = prop.initialCost;
  for (let i = 1; i <= stage && i < STAGES.length; i++) sum += STAGES[i]!.constructionCost;
  return Math.max(SABOTAGE.wreck.minCost, Math.round(sum));
}

/** 再建費を払っていない、壊された店か */
export function wreckUnpaid(entry: StoreEntry | null | undefined): boolean {
  return !!entry?.wreck && entry.wreck.paidDay === undefined;
}

/** その営業日の営業妨害の来客の倍率（なければ 1） */
export function harassMult(entry: StoreEntry | null | undefined, day: number): number {
  const h = entry?.harass;
  return h && h.fromDay <= day && day <= h.untilDay ? h.mult : 1;
}

/** その工作をもう受けたか */
export function sabotageApplied(s: GameState, id: Id): boolean {
  return (s.sabotageLog ?? []).some((x) => x.id === id);
}

/** 強盗でけがをする従業員の数（n 人の店。最低 1 人） */
export function robInjuredCount(n: number, id: Id): number {
  if (n <= 0) return 0;
  const R = SABOTAGE.rob;
  const share = R.injuredMin + (R.injuredMax - R.injuredMin) * h01(`${id}:injured`);
  return Math.max(1, Math.min(n, Math.round(n * share)));
}

/** 今、店で働いている従業員か（倒れる演出を見せられる） */
function presentNow(s: GameState, e: Employee): boolean {
  return e.att?.day === s.day && e.att.status === 'working' && !e.commute && !e.down && !(e.injury && s.day >= e.injury.day && s.day <= e.injury.until);
}

// ───────────────────────── 被害 ─────────────────────────

/**
 * 工作の被害を入れる（同じ工作は一度だけ）。mode: live = 端末の営業中（今いる店。演出の工作の時刻）、
 * quiet = その日の結果を確定するとき（今いない店・開かなかった日・工作の前に閉めた日）、auto = 0時の自動営業の朝。
 * 受けた記録（知らせのカード）を返す
 */
export function applySabotage(s: GameState, ctx: SimCtx, order: SabotageOrder, mode: 'live' | 'quiet' | 'auto'): SabotageCard | null {
  if (sabotageApplied(s, order.id)) return null;
  const entry = s.company?.stores.find((x) => x.id === order.storeId) ?? null;
  const name = entry ? storeDisplayName(s, entry) : '閉めた店';
  const active = !!entry && entry.id === s.company.activeStoreId;
  const st = entry ? (active ? s : entry.snapshot) : null;
  const card: SabotageCard = { id: order.id, day: s.day, storeId: order.storeId, storeName: name, level: order.level, success: order.success && !!st };
  const log = (s.sabotageLog ??= []);
  log.push(card);
  if (log.length > SABOTAGE.keepHistory) log.splice(0, log.length - SABOTAGE.keepHistory);
  emit(ctx, { type: 'sabotage', targetId: order.storeId, text: name, value: card.success ? order.level : 0 });
  if (!card.success || !entry || !st) {
    notify(s, ctx, `sabotage:${order.id}`, 'warn', `👹 緑色の魔人が${name}に工作を仕掛けましたが、被害はありませんでした`);
    return card;
  }
  const info = SABOTAGE_INFO[order.level];
  if (order.level === 1) {
    // 営業妨害: 今いる店で営業が終わったあと（quiet）は次の日から 7 営業日。ほかは今日から
    const H = SABOTAGE.harass;
    const from = mode === 'quiet' && active ? s.day + 1 : s.day;
    const until = from + H.days - 1;
    const hadToday = harassMult(entry, s.day) < 1;
    entry.harass = { id: order.id, fromDay: from, untilDay: Math.max(until, entry.harass?.untilDay ?? 0), mult: H.mult };
    // 今日の残りの来客（今日の倍率にまだ入っていなければ）
    if (from === s.day && !hadToday) {
      const md = (s.marketDemand ??= {});
      const cur = md[entry.id];
      md[entry.id] = (typeof cur === 'number' && Number.isFinite(cur) && cur >= 0 ? cur : 1) * H.mult;
    }
    st.reputation = Math.max(1, st.reputation - H.reputation);
    card.harassUntil = entry.harass.untilDay;
    notify(s, ctx, `sabotage:${order.id}`, 'danger', `👹 緑色の魔人が${name}の${info.name}をしました。悪い噂が広まり、${entry.harass.untilDay}日目まで来客が${Math.round((1 - H.mult) * 100)}%減り、評判が${H.reputation}下がりました`);
    return card;
  }
  if (order.level === 2) {
    // 強盗: 直近に確定した営業日の売上（サーバーが決めた額。今のお金まで）を奪う
    const want = Math.max(0, Math.round(order.loot?.amount ?? 0));
    const amount = Math.max(0, Math.min(want, Math.floor(s.money)));
    if (amount > 0) cash(s, 'robbery', -amount, `${name}の売上を緑色の魔人に奪われた（${order.loot?.day ?? s.day}日目の売上）`, `robbery:${order.id}`);
    card.robbed = amount;
    const emps = st.employees;
    const k = robInjuredCount(emps.length, order.id);
    // 店で働いている人から先に（倒れる）。足りなければ休みの人も（けがだけ）
    const order2 = [...emps].sort((a, b) => {
      const pa = active && mode === 'live' && presentNow(s, a) ? 0 : 1;
      const pb = active && mode === 'live' && presentNow(s, b) ? 0 : 1;
      return pa - pb || hashString(`${order.id}:${a.id}`) - hashString(`${order.id}:${b.id}`);
    });
    const days = SABOTAGE.rob.injuryDays;
    for (const e of order2.slice(0, k)) {
      if (active && mode === 'live' && presentNow(s, e)) hurtStaff(s, ctx, e, h01(`${order.id}:${e.id}:fall`) * Math.PI * 2, { log: '緑色の魔人に突き飛ばされて', days });
      else e.injury = { day: s.day, until: s.day + days };
    }
    card.injured = k;
    notify(
      s,
      ctx,
      `sabotage:${order.id}`,
      'danger',
      `👹 緑色の魔人が${name}に押し入り、${amount > 0 ? `売上 ${yen(amount)} を奪っていきました` : '売上を探しましたが、奪えるお金はありませんでした'}。${k > 0 ? `従業員${k}人がけがをして${days}日休みます` : ''}`,
    );
    return card;
  }
  // 店舗破壊: 設備は全部壊れ、在庫は燃える。再建費を払うまで休業（今いる店の営業中なら、次の日の朝から）
  const W = SABOTAGE.wreck;
  const stage = active ? s.career.stage : (entry.snapshot?.stage ?? 0);
  const cost = Math.max(W.minCost, Math.round(order.rebuild ?? rebuildCost(entry.propertyId, stage)));
  entry.wreck = { id: order.id, day: s.day, cost };
  for (const e of st.equipment) {
    e.condition = Math.min(e.condition, W.conditionAfter);
    e.status = 'broken';
    e.maintenanceBooked = false;
  }
  const stock = Math.round(st.inventory.reduce((a, l) => a + l.qty * l.unitCost, 0));
  if (active) for (const l of st.inventory) noteDisposed(s, l.itemId, l.qty);
  st.inventory = [];
  if (active && stock > 0) recordPL(s, 'waste', stock);
  if (!(active && mode === 'live')) st.closedForConstruction = Math.max(st.closedForConstruction, SABOTAGE.wreckHold);
  card.rebuild = cost;
  notify(s, ctx, `sabotage:${order.id}`, 'danger', `👹 緑色の魔人が${name}を破壊しました。設備は壊れ、在庫は燃えました。再建費 ${yen(cost)} を払うまで営業できません（払うと${W.rebuildDays}営業日の工事のあと再開します）`);
  return card;
}

// ───────────────────────── 店の中の演出 ─────────────────────────

/** 入ってくる歩道の場所と、出ていく先 */
function streetPoints(s: GameState): { from: Vec2; to: Vec2 } {
  const st = stageOf(s);
  const doorX = (st.door.x0 + st.door.x1) / 2;
  return { from: { x: doorX + 2.6, z: -2.3 }, to: { x: doorX - 3.4, z: -2.5 } };
}

/** 歩ける所（p の近くを探す。なければ p） */
function walkableNear(s: GameState, p: Vec2): Vec2 {
  if (isWalkable(s, p, 0.25)) return p;
  for (let r = 0.25; r <= 1.5; r += 0.25) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const q = { x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r };
      if (q.z > 0.2 && isWalkable(s, q, 0.25)) return q;
    }
  }
  return p;
}

/** 工作をする場所（営業妨害: 入口の内側、強盗: 券売機の前、破壊: 客席の真ん中） */
function demonSpot(s: GameState, level: SabotageLevel): Vec2 {
  const st = stageOf(s);
  const doorX = (st.door.x0 + st.door.x1) / 2;
  if (level === 2) {
    const tm = equipmentByRole(s, 'ticket')[0];
    if (tm) return walkableNear(s, accessPoint(tm));
  }
  if (level === 3) {
    const c = counterRect(st);
    return walkableNear(s, { x: (c.x0 + c.x1) / 2, z: Math.max(0.9, c.z0 - 0.7) });
  }
  return walkableNear(s, { x: doorX + 0.3, z: 1.1 });
}

function pathLen(from: Vec2, pts: Vec2[]): number {
  let a = from;
  let n = 0;
  for (const p of pts) {
    n += dist(a, p);
    a = p;
  }
  return n;
}

/** 魔人を店の中に出す（営業中の工作の時刻） */
function spawnDemon(s: GameState, ctx: SimCtx, order: SabotageOrder): SabotageFx {
  const { from, to } = streetPoints(s);
  const spot = demonSpot(s, order.level);
  const st = stageOf(s);
  const doorX = (st.door.x0 + st.door.x1) / 2;
  const inner = { x: doorX, z: 0.35 };
  const outer = { x: doorX, z: -0.5 };
  const rin = staffRoute(s, from, spot)?.points ?? [outer, inner, spot];
  const rout = staffRoute(s, spot, to)?.points ?? [inner, outer, to];
  const pathIn = [{ ...from }, ...rin.map((p) => ({ x: p.x, z: p.z }))];
  const pathOut = [{ ...spot }, ...rout.map((p) => ({ x: p.x, z: p.z }))];
  const arriveSec = Math.min(F().maxInSec, Math.max(1.5, pathLen(from, rin) / F().walkSpeed));
  const fx: SabotageFx = {
    id: order.id,
    level: order.level,
    success: order.success,
    day: s.day,
    t0: s.t,
    pathIn,
    pathOut,
    arriveSec,
    impactSec: arriveSec + F().disrobeSec + F().revealSec,
    endAt: null,
  };
  // 強盗: 売上をつかむときは券売機のほうを向く
  const tm = order.level === 2 ? equipmentByRole(s, 'ticket')[0] : undefined;
  if (tm) {
    const c = equipmentCenter(tm);
    if (dist(c, spot) > 0.05) fx.actYaw = Math.atan2(c.x - spot.x, c.z - spot.z);
  }
  s.sabotageFx = fx;
  emit(ctx, { type: 'demon', text: order.id, value: order.level });
  notify(s, ctx, `demon:${order.id}`, 'warn', '👹 ローブ姿のあやしい客が店に入ってきた……');
  return fx;
}

/**
 * 営業中の工作と演出（step から毎回呼ぶ）。今いる店に来る工作の時刻になったら魔人を出し、工作の時刻に被害を入れる。
 * endDay: その日の営業を終える（店舗破壊の成功のあと）
 */
export function updateSabotage(s: GameState, ctx: SimCtx, endDay: () => void): void {
  const orders = s.sabotageOrders;
  const activeId = s.company?.activeStoreId;
  const fx0 = s.sabotageFx && s.sabotageFx.day === s.day ? s.sabotageFx : null;
  if (orders && orders.length > 0 && activeId && s.phase === 'open' && !fx0 && !strikeActive(s) && !s.events?.accident) {
    for (const o of orders) {
      if (o.gameDate !== s.day || o.storeId !== activeId || sabotageApplied(s, o.id)) continue;
      if (s.openT >= o.at * openDurationOf(s)) {
        spawnDemon(s, ctx, o);
        break;
      }
    }
  }
  const fx = s.sabotageFx;
  if (!fx || fx.day !== s.day) return;
  const el = s.t - fx.t0;
  if (!fx.revealed && el >= fx.arriveSec) {
    fx.revealed = true;
    emit(ctx, { type: 'demonReveal', text: fx.id, value: fx.level });
  }
  if (!fx.applied && el >= fx.impactSec) {
    fx.applied = true;
    const order = orders?.find((x) => x.id === fx.id);
    const card = order ? applySabotage(s, ctx, order, 'live') : null;
    // 店の中の演出の音（端末）: 成功は工作の段階、失敗は 0
    emit(ctx, { type: 'demonHit', text: fx.id, value: card?.success ? fx.level : 0 });
    if (card?.success) {
      if (fx.level >= 2) {
        // 強盗・破壊: 店の中の人は逃げる
        for (const c of s.customers) if (c.state !== 'crew' && c.state !== 'dead' && c.state !== 'left') flee(s, ctx, c);
      } else {
        // 営業妨害: 噂を聞いた外の列の客の半分が帰る
        const line = s.customers.filter((c) => s.queue.includes(c.id));
        line.forEach((c, i) => {
          if (i % 2 === 0) flee(s, ctx, c);
        });
      }
      if (fx.level === 3) fx.endAt = s.t + F().wreckEndSec;
    }
  }
  if (fx.endAt !== null && s.t >= fx.endAt) {
    fx.endAt = null;
    endDay();
  }
}

/** 演出の長さ（t0 からの秒） */
export function demonTotalSec(fx: SabotageFx): number {
  if (!fx.success) return fx.impactSec + F().failSec + F().fadeSec;
  if (fx.level === 3) return fx.impactSec + F().wreckEndSec;
  const out = pathLen(fx.pathOut[0] ?? { x: 0, z: 0 }, fx.pathOut.slice(1));
  return fx.impactSec + F().actSec[fx.level] + out / (fx.level === 2 ? F().runSpeed : F().walkSpeed);
}

/** 魔人の演出の間か（倍速にしない・新しい客は来ない） */
export function sabotageActive(s: GameState): boolean {
  const fx = s.sabotageFx;
  if (!fx || fx.day !== s.day || s.phase === 'closed') return false;
  return fx.endAt !== null || s.t - fx.t0 < demonTotalSec(fx);
}

/** 店の中の魔人の見え方（演出の時刻から決める。端末の描画が使う） */
export interface DemonPose {
  pos: Vec2;
  yaw: number;
  act: 'walk' | 'run' | 'disrobe' | 'laugh' | 'shout' | 'grab' | 'smash' | 'repelled';
  /** ローブ: 0 = 着ている、0〜1 = 脱いで飛んでいく途中、1 = 脱いだ */
  robe: number;
  /** 見え方（消えるとき 1 → 0） */
  alpha: number;
  say: string | null;
}

/** 道の上の、はじめから d m の所と向き */
function along(pts: Vec2[], d: number): { pos: Vec2; yaw: number } {
  let left = Math.max(0, d);
  let yaw = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const seg = dist(a, b);
    if (seg > 1e-6) yaw = Math.atan2(b.x - a.x, b.z - a.z);
    if (left <= seg) {
      const k = seg > 1e-6 ? left / seg : 1;
      return { pos: { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k }, yaw };
    }
    left -= seg;
  }
  return { pos: { ...(pts[pts.length - 1] ?? { x: 0, z: 0 }) }, yaw };
}

/** 魔人の見え方（t = s.t）。演出が終わったら null */
export function demonPose(fx: SabotageFx, t: number): DemonPose | null {
  const el = t - fx.t0;
  if (el < 0 || el >= demonTotalSec(fx)) return null;
  const pick = (list: readonly string[], salt: string) => list[hashString(`${fx.id}:${salt}`) % list.length]!;
  const inLen = pathLen(fx.pathIn[0] ?? { x: 0, z: 0 }, fx.pathIn.slice(1));
  if (el < fx.arriveSec) {
    const p = along(fx.pathIn, (el / fx.arriveSec) * inLen);
    return { ...p, act: 'walk', robe: 0, alpha: 1, say: null };
  }
  const at = along(fx.pathIn, inLen);
  // 着いたら店の奥（厨房の側）を向く
  const stand = { pos: at.pos, yaw: 0 };
  const robeAt = fx.arriveSec;
  if (el < robeAt + F().disrobeSec) return { ...stand, act: 'disrobe', robe: (el - robeAt) / F().disrobeSec, alpha: 1, say: null };
  if (el < fx.impactSec) return { ...stand, act: 'laugh', robe: 1, alpha: 1, say: DEMON_LINES.reveal };
  const k = el - fx.impactSec;
  if (!fx.success) {
    const fail = DEMON_LINES.fail;
    if (k < F().failSec) return { ...stand, act: 'repelled', robe: 1, alpha: 1, say: k < F().failSec / 2 ? fail[0] : fail[1] };
    return { ...stand, act: 'repelled', robe: 1, alpha: Math.max(0, 1 - (k - F().failSec) / F().fadeSec), say: fail[1] };
  }
  const act = F().actSec[fx.level];
  if (k < act) {
    if (fx.actYaw !== undefined) stand.yaw = fx.actYaw;
    if (fx.level === 1) return { ...stand, act: 'shout', robe: 1, alpha: 1, say: pick(DEMON_LINES.harass, `h${Math.floor(k / 2.5)}`) };
    if (fx.level === 2) return { ...stand, act: 'grab', robe: 1, alpha: 1, say: k < act / 2 ? DEMON_LINES.rob[0] : DEMON_LINES.rob[1] };
    return { ...stand, act: 'smash', robe: 1, alpha: 1, say: k < act / 2 ? DEMON_LINES.wreck[0] : DEMON_LINES.wreck[1] };
  }
  const speed = fx.level === 2 ? F().runSpeed : F().walkSpeed;
  const p = along(fx.pathOut, (k - act) * speed);
  return { ...p, act: fx.level === 2 ? 'run' : 'walk', robe: 1, alpha: 1, say: fx.level === 3 ? DEMON_LINES.wreck[1] : null };
}

// ───────────────────────── 1 日の区切り ─────────────────────────

/** 営業の終わりまでに受けていない今日の工作を入れる（今いない店・開かなかった日・工作の前に閉めた日。その日の結果を確定するとき） */
export function applyPendingSabotage(s: GameState, ctx: SimCtx): void {
  for (const o of s.sabotageOrders ?? []) if (o.gameDate <= s.day && !sabotageApplied(s, o.id)) applySabotage(s, ctx, o, 'quiet');
}

/** 0時の自動営業の朝: その日の工作を入れる（受けた数） */
export function applyAutoSabotageOrders(s: GameState, ctx: SimCtx, orders: readonly SabotageOrder[]): number {
  let n = 0;
  for (const o of orders) if (applySabotage(s, ctx, o, 'auto')) n += 1;
  return n;
}

/** 次の日の朝: 前の日の工作を片付け、壊された店の休業（再建費の未払い）を続け、再建の工事が終わった店を再開する */
export function sabotageMorning(s: GameState, ctx: SimCtx): void {
  if (s.sabotageOrders) {
    s.sabotageOrders = s.sabotageOrders.filter((o) => o.gameDate >= s.day);
    if (s.sabotageOrders.length === 0) delete s.sabotageOrders;
  }
  if (s.sabotageFx && s.sabotageFx.day !== s.day) s.sabotageFx = null;
  if (!s.company) return;
  const entry = activeStore(s);
  if (wreckUnpaid(entry)) s.closedForConstruction = Math.max(s.closedForConstruction, SABOTAGE.wreckHold);
  else if (entry.wreck && s.closedForConstruction <= 0) {
    delete entry.wreck;
    notify(s, ctx, `rebuilt:${entry.id}`, 'good', `🏗 ${storeDisplayName(s, entry)}の再建が終わりました。今日から営業できます`);
  }
  for (const e of s.company.stores) if (e.harass && e.harass.untilDay < s.day) delete e.harass;
}

// ───────────────────────── 再建 ─────────────────────────

/** 再建費を払えない理由（払えるなら null） */
export function rebuildProblem(s: GameState, storeId: Id): string | null {
  const entry = s.company?.stores.find((x) => x.id === storeId);
  if (!entry) return '店が見つかりません';
  if (!entry.wreck) return 'この店は壊されていません';
  if (entry.wreck.paidDay !== undefined) return 'この店は再建の工事中です';
  if (s.phase !== 'prep' && s.phase !== 'closed') return '営業中は払えません（開店前か閉店後に）';
  if (s.money < entry.wreck.cost) return `資金が足りません（再建費 ${yen(entry.wreck.cost)}）`;
  return null;
}

/** 壊された店の再建費を払う（払った次の日から rebuildDays 営業日の工事のあと再開） */
export function rebuildStore(s: GameState, ctx: SimCtx, storeId: Id): { ok: boolean; reason?: string } {
  const bad = rebuildProblem(s, storeId);
  if (bad) return { ok: false, reason: bad };
  const entry = s.company.stores.find((x) => x.id === storeId)!;
  const w = entry.wreck!;
  const name = storeDisplayName(s, entry);
  if (!cash(s, 'rebuild', -w.cost, `${name}の再建費（緑色の魔人の被害）`, `rebuild:${w.id}`)) return { ok: false, reason: '資金が足りません' };
  recordPL(s, 'capex', w.cost);
  w.paidDay = s.day;
  const st = entry.id === s.company.activeStoreId ? s : entry.snapshot;
  if (st) st.closedForConstruction = SABOTAGE.wreck.rebuildDays;
  notify(s, ctx, `rebuild:${entry.id}`, 'good', `🏗 ${name}の再建を始めました（${SABOTAGE.wreck.rebuildDays}営業日の工事のあと再開します）`);
  return { ok: true };
}
