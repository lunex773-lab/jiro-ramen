// 核ミサイルと核シェルター: 店の側の処理（じろ8。docs/JIRO8_PLAN.md。市場の側は ../missile.ts）。
// 共通市場のサーバーが、その会社のその営業日に着弾する指示（StrikeOrder）を日の条件に入れて届ける。端末は営業中の決まった時刻
// （営業時間の中のランダムな割合。プレイヤーにはわからない）に着弾させる。対象の店ごとに:
//   シェルターがある → シェルターが守り、shelterDays 日のあいだ起動したまま営業する（来客には影響しない）。シェルターは消える
//   ない → 店と街が吹き飛ぶ。closeDays 営業日の休業（復旧工事）、設備は壊れ、在庫は燃える。今いる店ならその日の営業も終わる
// 0時の自動営業で進む日は、その日の朝に当たる（applyStrike の mode 'auto'）。
// 統合修正 v2.0 WAR-001〜003（オーナーの判断 Q8・Q9）: 兵器は弾道ミサイルZ（都道府県）と核ミサイル超（地方）。
//   弾道ミサイルZ: シェルターが 1 発防ぐ（今までの核ミサイルと同じ）
//   核ミサイル超: シェルターがあっても当たるが、休業の日数と壊れる設備が半分（シェルターはそのとき使い切る）。在庫は燃える

import { BALANCE } from '../data/balance';
import { strikeWeaponName } from '../data/weapons';
import type { GameState, Id, StoreEntry, StrikeOrder } from '../types';
import { flee } from './armory';
import { activeStore } from './company';
import { cash, recordPL } from './economy';
import { openDurationOf } from './hours';
import { noteDisposed } from './inventory';
import { emit, notify, type SimCtx } from './notices';
import { storeDisplayName } from './stores';

const X = () => BALANCE.missile;

/** 店の核シェルターの状態（その日に起動中か・備えているか・ないか） */
export function shelterState(entry: StoreEntry | null | undefined, day: number): 'none' | 'ready' | 'active' {
  const sh = entry?.shelter;
  if (!sh) return 'none';
  if (sh.status === 'ready') return 'ready';
  return sh.until >= day ? 'active' : 'none';
}

/** シェルターを買えない理由（買えるなら null） */
export function shelterProblem(s: GameState, storeId: Id): string | null {
  const entry = s.company?.stores.find((x) => x.id === storeId);
  if (!entry) return '店が見つかりません';
  if (s.tutorial) return 'チュートリアル中は買えません';
  if (s.phase !== 'prep' && s.phase !== 'closed') return '営業中は買えません（開店前か閉店後に）';
  const st = shelterState(entry, s.day);
  if (st === 'ready') return 'この店にはもうシェルターがあります';
  if (st === 'active') return 'この店のシェルターは起動中です';
  if (s.money < X().shelterPrice) return `資金が足りません（¥${X().shelterPrice.toLocaleString('ja-JP')}）`;
  return null;
}

/** 核シェルターを買う（店ごと。弾道ミサイルZを1発防ぐ・核ミサイル超は被害を半分にする） */
export function buyShelter(s: GameState, ctx: SimCtx, storeId: Id): { ok: boolean; reason?: string } {
  const bad = shelterProblem(s, storeId);
  if (bad) return { ok: false, reason: bad };
  const entry = s.company.stores.find((x) => x.id === storeId)!;
  if (!cash(s, 'shelter', -X().shelterPrice, `${storeDisplayName(s, entry)}の核シェルター`, `shelter:${storeId}:${s.day}:${s.nextId}`)) return { ok: false, reason: '資金が足りません' };
  recordPL(s, 'capex', X().shelterPrice);
  entry.shelter = { status: 'ready', boughtDay: s.day };
  notify(s, ctx, `shelter:${storeId}`, 'good', `${storeDisplayName(s, entry)}に核シェルターを備えました（弾道ミサイルZを1発防ぎます。核ミサイル超は被害を半分にします）`);
  return { ok: true };
}

/** 着弾の時刻（営業の sim 秒。営業を始めてから） */
export function strikeOpenT(s: GameState, order: StrikeOrder): number {
  return order.at * openDurationOf(s);
}

/**
 * 核ミサイルを当てる。mode: live = 端末の営業中（今いる店なら演出と、その日の営業の終わり）、quiet = 営業の終わりまでに当たらなかった日
 * （開かなかった店など。その日のうちに当たったことにする）、auto = 0時の自動営業の朝（その日から休業）。
 * 当たった・守った店の数を返す
 */
export function applyStrike(s: GameState, ctx: SimCtx, order: StrikeOrder, mode: 'live' | 'quiet' | 'auto'): { hit: Id[]; sheltered: Id[] } {
  s.strikeOrder = null;
  const taken = (s.strikesTaken ??= []);
  if (!taken.includes(order.id)) taken.push(order.id);
  if (taken.length > 20) taken.splice(0, taken.length - 20);
  const hit: Id[] = [];
  const sheltered: Id[] = [];
  const activeId = s.company?.activeStoreId;
  const wname = strikeWeaponName(order.weapon);
  const superNuke = order.weapon === 'super';
  for (const id of order.stores) {
    const entry = s.company?.stores.find((x) => x.id === id);
    if (!entry) continue;
    const name = storeDisplayName(s, entry);
    // 核ミサイル超: シェルターがあっても当たるが、被害は半分（シェルターは使い切る）
    let half = false;
    if (entry.shelter?.status === 'ready') {
      if (superNuke) {
        delete entry.shelter;
        half = true;
      } else {
        entry.shelter = { status: 'active', until: s.day + X().shelterDays, strikeId: order.id };
        sheltered.push(id);
        notify(s, ctx, `strike:shelter:${order.id}:${id}`, 'good', `🛡 核シェルターが${name}を${order.attackerName}の${wname}から守りました（${X().shelterDays}日のあいだ起動したまま営業します）`);
        continue;
      }
    }
    hit.push(id);
    const closeDays = half ? Math.ceil(X().closeDays * X().superShelterFactor) : X().closeDays;
    const active = id === activeId;
    const st = active ? s : entry.snapshot;
    if (!st) continue;
    // 設備は壊れ、在庫は燃える（シェルターで半分にしたときは、設備の半分〔1 台おき〕だけ壊れる）
    const every = half ? Math.round(1 / X().superShelterFactor) : 1;
    st.equipment.forEach((e, i) => {
      if (i % every !== 0) return;
      e.condition = Math.min(e.condition, X().conditionAfter);
      e.status = 'broken';
      e.maintenanceBooked = false;
    });
    const stock = Math.round(st.inventory.reduce((a, l) => a + l.qty * l.unitCost, 0));
    if (active) for (const l of st.inventory) noteDisposed(s, l.itemId, l.qty);
    st.inventory = [];
    if (active && stock > 0) recordPL(s, 'waste', stock);
    // 休業（復旧工事）: 今いる店で営業中なら次の日から、ほかの店・自動営業の朝はその日から
    const days = half ? { closeDays } : {};
    if (active && mode === 'live') entry.strikeHit = { strikeId: order.id, day: s.day, pendingClose: true, ...days };
    else {
      entry.strikeHit = { strikeId: order.id, day: s.day, ...days };
      st.closedForConstruction = Math.max(st.closedForConstruction, closeDays + (mode === 'auto' ? 0 : 1));
    }
    notify(
      s,
      ctx,
      `strike:hit:${order.id}:${id}`,
      'danger',
      half
        ? `☢ ${order.attackerName}の${wname}が${order.prefName}の${name}に着弾しました。核シェルターで被害は半分になり、店は${closeDays}営業日の休業（復旧工事）、設備の半分が壊れ、在庫は燃えました（シェルターは使い切りました）`
        : `☢ ${order.attackerName}の${wname}が${order.prefName}の${name}に着弾しました。店は${closeDays}営業日の休業（復旧工事）、設備は壊れ、在庫は燃えました`,
    );
  }
  if (mode === 'live' && activeId && order.stores.includes(activeId)) {
    const protectedHere = sheltered.includes(activeId);
    s.strikeFx = { id: order.id, day: s.day, t0: s.t, shelter: protectedHere, endAt: protectedHere ? null : s.t + X().fxEndSec, attackerName: order.attackerName };
  }
  emit(ctx, { type: 'missile', text: order.attackerName, value: hit.length });
  return { hit, sheltered };
}

/**
 * 営業中の着弾と演出（step から毎回呼ぶ）。endDay: その日の営業を終える（客が逃げたあと）
 */
export function updateStrike(s: GameState, ctx: SimCtx, endDay: () => void): void {
  const order = s.strikeOrder;
  if (order && order.gameDate === s.day && s.phase === 'open' && s.openT >= strikeOpenT(s, order)) {
    applyStrike(s, ctx, order, 'live');
  }
  const fx = s.strikeFx;
  if (!fx || fx.day !== s.day) return;
  if (!fx.shelter && !fx.impactDone && s.t >= fx.t0 + X().fxImpactSec) {
    fx.impactDone = true;
    // 店も街も吹き飛ぶ: 店の中の人は逃げる（新しい客は来ない）
    for (const c of s.customers) if (c.state !== 'crew' && c.state !== 'dead' && c.state !== 'left') flee(s, ctx, c);
  }
  if (fx.endAt !== null && s.t >= fx.endAt) {
    fx.endAt = null;
    endDay();
  }
}

/** 着弾の演出の間か（倍速にしない・新しい客は来ない） */
export function strikeActive(s: GameState): boolean {
  const fx = s.strikeFx;
  if (!fx || fx.day !== s.day || s.phase === 'closed') return false;
  return fx.shelter ? s.t - fx.t0 < X().fxImpactSec + 4 : true;
}

/** 営業の終わりまでに当たらなかった今日の着弾（開かなかった日・着弾の前に閉めた日）を当てる（営業の結果を確定するとき） */
export function applyPendingStrike(s: GameState, ctx: SimCtx): void {
  const order = s.strikeOrder;
  if (order && order.gameDate === s.day) applyStrike(s, ctx, order, 'quiet');
}

/** 次の日の朝: 今いる店が当たった日なら休業（復旧工事）を始め、起動の終わったシェルターを片付ける */
export function strikeMorning(s: GameState, ctx: SimCtx): void {
  const entry = s.company ? activeStore(s) : null;
  if (entry?.strikeHit?.pendingClose) {
    entry.strikeHit.pendingClose = false;
    s.closedForConstruction = Math.max(s.closedForConstruction, entry.strikeHit.closeDays ?? X().closeDays);
  } else if (entry?.strikeHit && s.closedForConstruction <= 0) {
    // 復旧工事が終わった
    delete entry.strikeHit;
  }
  for (const e of s.company?.stores ?? []) {
    if (e.shelter?.status === 'active' && e.shelter.until < s.day) {
      delete e.shelter;
      notify(s, ctx, `shelter:end:${e.id}`, 'info', `${storeDisplayName(s, e)}の核シェルターの起動が終わりました（シェルターはなくなりました）`);
    }
  }
  if (s.strikeFx && s.strikeFx.day !== s.day) s.strikeFx = null;
}
