// 地下と共通市場のつながり（地下の計画 2026-12-01。オーナーの判断）:
//   ・地下に行けるのは共通市場の会社だけで、その日の営業を送ったあと〜次の日を始める前（営業中の日 openDay がない）
//   ・地下にいる間、その会社には「地下にいる」札（期限つき）を付け、次の日を始められないようにする
//     （地下で動かすお金は市場のサーバーの会社の状態に入るので、端末が営業中の状態と食い違わないように）
//   ・札は地下の Durable Object が延ばし続け、出たら外す。地下の DO が落ちても期限で外れる

import type { MarketCompany, MarketState } from '../market';
import { playerCompany, syncPending } from '../market';
import { cash } from '../sim/economy';
import { UG_LEASE_MS } from './protocol';
import { armorySummary, type ArmorySummary } from './blackmarket';

export type UgEnterResult = { ok: true; companyId: string; companyName: string; money: number; armory: ArmorySummary } | { ok: false; reason: string };

/** 地下に入る（札を付ける） */
export function ugEnter(m: MarketState, ownerId: string, now: number): UgEnterResult {
  const c = playerCompany(m, ownerId);
  if (!c) return { ok: false, reason: 'この市場に会社がありません' };
  if (c.status !== 'active') return { ok: false, reason: c.status === 'bankrupt' ? '破産した会社は地下に入れません' : '営業していない会社は地下に入れません' };
  if (syncPending(m, now)) return { ok: false, reason: '0時の計算中です。終わってからもう一度お試しください' };
  // 次の日をもう始めている: エレベーターは「電源が入っていない」（オーナーの指示 2026-12-02）
  if (!releaseUnstartedDay(c)) return { ok: false, reason: '電源が入っていない' };
  c.underground = { until: now + UG_LEASE_MS };
  return { ok: true, companyId: c.id, companyName: c.name, money: c.state.money, armory: armorySummary(c.state) };
}

/** 地下のスロットのジャックポットを、地上の市場の画面の知らせに残す（最大 10 件） */
export function ugJackpotNews(m: MarketState, name: string, yen: number, at: number): void {
  if (!Number.isFinite(yen) || yen <= 0) return;
  m.ugJackpots = [...(m.ugJackpots ?? []), { name: name.slice(0, 40), yen: Math.floor(yen), at }].slice(-10);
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
 * 端末は日を送ったあと、すぐ次の日の条件をもらっておく。その日をまだ始めていない（状態の版も同じ）なら取り消す
 * （次の日を始めるとき、もう一度もらう）。営業中の日がない・取り消したなら true、始めている日があるなら false。
 * 途中のセーブがあっても、中身が「送った日の閉店後」（閉店後に歩き回る間の 2 分ごと・画面を閉じるときの保存）なら、まだ始めていない。
 * サーバーが会社の状態を動かす前（地下に入る・核ミサイルを撃つ）に呼ぶ
 */
export function releaseUnstartedDay(c: MarketCompany): boolean {
  const o = c.openDay;
  if (!o) return true;
  const cp = c.checkpoint;
  const cpStarted = !!cp && cp.token === o.token && !(cp.phase === 'closed' && cp.day === o.gameDate - 1);
  const started = o.baseVersion !== c.progress.stateVersion || cpStarted;
  if (started) return false;
  c.openDay = null;
  c.progress.synchronizationStatus = 'idle';
  return true;
}

export type CasinoMoneyResult = { ok: true; money: number; duplicate?: boolean; paid?: number } | { ok: false; reason: string };

/**
 * カジノのお金を動かす（地下のサーバーが呼ぶ。地下の計画 2026-12-01）: 負は賭け金を払う、正は配当・返金を受け取る。
 * key は二重にしない鍵（同じ鍵は一度だけ）。払うのは地下にいて営業中の日がない会社だけ。受け取るのはいつでも（配当は必ず届ける）。
 * ifKey を付けると、その鍵の払いが本当にあったときだけ動かす（払う途中で止まったときの取り消し）。
 * 会社の状態の版が進む（端末は次の日を始めるとき読み直す）
 */
export function casinoMoney(m: MarketState, ownerId: string, delta: number, key: string, memo: string, now: number, ifKey?: string, partial = false): CasinoMoneyResult {
  const c = playerCompany(m, ownerId);
  if (!c) return { ok: false, reason: 'この市場に会社がありません' };
  const s = c.state;
  const k = `ug:${key}`;
  const prev = s.transactions.find((t) => t.key === k);
  if (prev) return { ok: true, money: s.money, duplicate: true, paid: Math.abs(prev.amount) };
  // 取り消し（地下のサーバーが払う途中で止まったとき）: 元の払いが本当にあったときだけ戻す
  if (ifKey !== undefined && !s.transactions.some((t) => t.key === `ug:${ifKey}`)) return { ok: true, money: s.money, duplicate: true };
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 1e13) return { ok: false, reason: '金額が不正です' };
  // 払えるだけ払う（麻雀の預かり金を超えた負け。オーナーの判断: 会社のお金から払える分だけ。地下の外・営業中の日でも負けは負け）
  if (partial && delta < 0) {
    const pay = Math.min(-delta, Math.max(0, Math.floor(s.money)));
    if (pay === 0) return { ok: true, money: s.money, paid: 0 };
    cash(s, 'casino', -pay, memo, k, true);
    c.progress.stateVersion += 1;
    return { ok: true, money: s.money, paid: pay };
  }
  if (delta < 0) {
    if (c.status !== 'active') return { ok: false, reason: '営業している会社だけが賭けられます' };
    if (!ugInside(c, now)) return { ok: false, reason: '地下にいるときだけ賭けられます' };
    if (c.openDay) return { ok: false, reason: '営業中の日があるときは賭けられません' };
    if (s.money + delta < 0) return { ok: false, reason: 'お金が足りません' };
  }
  if (!cash(s, 'casino', delta, memo, k, true)) return { ok: false, reason: 'お金が足りません' };
  c.progress.stateVersion += 1;
  return { ok: true, money: s.money };
}
