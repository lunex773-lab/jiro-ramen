// 地下と共通市場のつながり（地下の計画 2026-12-01。オーナーの判断）:
//   ・地下に行けるのは共通市場の会社だけで、その日の営業を送ったあと〜次の日を始める前（営業中の日 openDay がない）
//   ・地下にいる間、その会社には「地下にいる」札（期限つき）を付け、次の日を始められないようにする
//     （地下で動かすお金は市場のサーバーの会社の状態に入るので、端末が営業中の状態と食い違わないように）
//   ・札は地下の Durable Object が延ばし続け、出たら外す。地下の DO が落ちても期限で外れる

import type { MarketCompany, MarketState } from '../market';
import { playerCompany, syncPending } from '../market';
import { UG_LEASE_MS } from './protocol';
import { armorySummary, type ArmorySummary } from './blackmarket';

export type UgEnterResult = { ok: true; companyId: string; companyName: string; money: number; armory: ArmorySummary } | { ok: false; reason: string };

/** 地下に入る（札を付ける） */
export function ugEnter(m: MarketState, ownerId: string, now: number): UgEnterResult {
  const c = playerCompany(m, ownerId);
  if (!c) return { ok: false, reason: 'この市場に会社がありません' };
  if (c.status !== 'active') return { ok: false, reason: c.status === 'bankrupt' ? '破産した会社は地下に入れません' : '営業していない会社は地下に入れません' };
  if (syncPending(m, now)) return { ok: false, reason: '0時の計算中です。終わってからもう一度お試しください' };
  if (!releaseUnstartedDay(c)) return { ok: false, reason: '地下へ行けるのは、その日の営業を送ったあと（閉店後）だけです' };
  c.underground = { until: now + UG_LEASE_MS };
  return { ok: true, companyId: c.id, companyName: c.name, money: c.state.money, armory: armorySummary(c.state) };
}

/** 地下にいる会社の札を延ばす（地下の DO が定期的に呼ぶ） */
export function ugRenew(m: MarketState, companyIds: readonly string[], now: number): void {
  for (const id of companyIds) {
    const c = m.companies.find((x) => x.id === id);
    if (c?.underground) c.underground.until = now + UG_LEASE_MS;
  }
}

/** 地下から出た（札を外す） */
export function ugLeave(m: MarketState, companyId: string): void {
  const c = m.companies.find((x) => x.id === companyId);
  if (c) c.underground = null;
}

/** 地下にいる（札の期限の中）か */
export function ugInside(c: MarketCompany, now: number): boolean {
  return !!c.underground && c.underground.until > now;
}

/**
 * 端末は日を送ったあと、すぐ次の日の条件をもらっておく。その日をまだ始めていない（途中のセーブがなく、状態の版も同じ）なら取り消す
 * （次の日を始めるとき、もう一度もらう）。営業中の日がない・取り消したなら true、始めている日があるなら false。
 * サーバーが会社の状態を動かす前（地下に入る・核ミサイルを撃つ）に呼ぶ
 */
export function releaseUnstartedDay(c: MarketCompany): boolean {
  const o = c.openDay;
  if (!o) return true;
  const started = o.baseVersion !== c.progress.stateVersion || (!!c.checkpoint && c.checkpoint.token === o.token);
  if (started) return false;
  c.openDay = null;
  c.progress.synchronizationStatus = 'idle';
  return true;
}
