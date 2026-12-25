// 地下と共通市場のつながり（地下の計画 2026-12-01。オーナーの判断）:
//   ・地下に行けるのは共通市場の会社だけで、その日の営業を送ったあと〜次の日を始める前（営業中の日 openDay がない）
//   ・地下にいる間、その会社には「地下にいる」札（期限つき）を付け、次の日を始められないようにする
//     （地下で動かすお金は市場のサーバーの会社の状態に入るので、端末が営業中の状態と食い違わないように）
//   ・札は地下の Durable Object が延ばし続け、出たら外す。地下の DO が落ちても期限で外れる

import type { MarketCompany, MarketState, UgJackpotNews } from '../market';
import { playerCompany, syncPending } from '../market';
import { chargeCompany, movedOf, payInCompany, settleIdle } from '../credit';
import { commitServerOp, serverCash, serverTxn } from '../company-money';
import { UG_LEASE_MS } from './protocol';
import { armorySummary, type ArmorySummary } from './blackmarket';
import { changedStores } from '../store-move';
import { flushStoreMoves } from './selection-market';

export type UgEnterResult = { ok: true; companyId: string; companyName: string; money: number; armory: ArmorySummary } | { ok: false; reason: string };

/**
 * 地下に入る（札を付ける）。deviceMoney は端末の今の所持金（閉店後に手元で使った・入れたお金を含む。まだ送っていない分）。
 * 地下の画面には端末と同じ所持金を出し、賭け・買い物・取引に使えるのはサーバーの所持金と少ない方まで（ugSpendable）。
 * digests は端末の店ごとの中身の印（storeDigests）。サーバーと違う店（閉店後に手を加えた店）は、SELECTION POKER の店舗の卓に賭けられない
 */
export function ugEnter(m: MarketState, ownerId: string, now: number, deviceMoney?: number, digests?: Record<string, unknown>): UgEnterResult {
  const c = playerCompany(m, ownerId);
  if (!c) return { ok: false, reason: 'この市場に会社がありません' };
  if (c.status !== 'active') return { ok: false, reason: c.status === 'bankrupt' ? '破産した会社は地下に入れません' : '営業していない会社は地下に入れません' };
  if (syncPending(m, now)) return { ok: false, reason: '0時の計算中です。終わってからもう一度お試しください' };
  // 次の日をもう始めている: エレベーターは「電源が入っていない」（オーナーの指示 2026-12-02）
  // 端末がもう入れたお金（JIRO BANK の預け入れ・引き出しなど）は、入ったときの差に数えない（このあとサーバーの状態にも入れる）
  const known = c.state.money + movedOf(m, c).reduce((a, d) => a + d.amount, 0);
  if (!releaseUnstartedDay(m, c, now)) return { ok: false, reason: '電源が入っていない' };
  const offset = typeof deviceMoney === 'number' && Number.isFinite(deviceMoney) && Math.abs(deviceMoney) < 1e13 ? Math.round(deviceMoney) - known : 0;
  c.underground = { until: now + UG_LEASE_MS, ...(offset !== 0 ? { offset } : {}), ...(digests ? { changed: changedStores(c.state, digests) } : {}) };
  // 始めていない日を取り消したので、待っていた店の移動（SELECTION POKER）があれば進める
  flushStoreMoves(m);
  return { ok: true, companyId: c.id, companyName: c.name, money: ugMoney(c), armory: armorySummary(c.state) };
}

/** 地下の画面に出す所持金（端末の地上の所持金と同じ: サーバーの所持金 ＋ 入ったときの差） */
export function ugMoney(c: MarketCompany): number {
  return c.state.money + (c.underground?.offset ?? 0);
}

/** 地下で使える所持金（サーバーの所持金と端末の所持金の少ない方。閉店後に手元で使ったお金は使えない） */
export function ugSpendable(c: MarketCompany): number {
  return c.state.money + Math.min(0, c.underground?.offset ?? 0);
}

/**
 * 地下のスロットのジャックポット・大当たり（MEGA WIN 以上。統合カジノ G3）を、地上の市場の画面の知らせに残す（最大 10 件）。
 * extra がなければスロットのジャックポット
 */
export function ugJackpotNews(m: MarketState, name: string, yen: number, at: number, extra?: { k: 'jp' | 'mega' | 'jackpot'; game: string; lv: 1 | 2 }): void {
  if (!Number.isFinite(yen) || yen <= 0) return;
  const row: UgJackpotNews = { name: name.slice(0, 40), yen: Math.floor(yen), at };
  if (extra) Object.assign(row, { k: extra.k, game: extra.game.slice(0, 20), lv: extra.lv === 2 ? 2 : 1 });
  m.ugJackpots = [...(m.ugJackpots ?? []), row].slice(-10);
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
 * もらってある次の日（openDay）を、端末がもう始めているか。端末は日を送ったあと、すぐ次の日の条件をもらっておくので、openDay があるだけでは「始めている」ではない。
 * 途中のセーブがあっても、中身が「送った日の閉店後」（閉店後に歩き回る間の 2 分ごと・画面を閉じるときの保存）なら、まだ始めていない
 */
export function openDayStarted(c: MarketCompany): boolean {
  const o = c.openDay;
  if (!o) return false;
  const cp = c.checkpoint;
  const cpStarted = !!cp && cp.token === o.token && !(cp.phase === 'closed' && cp.day === o.gameDate - 1);
  return o.baseVersion !== c.progress.stateVersion || cpStarted;
}

/**
 * その日をまだ始めていない（openDayStarted が false）なら、もらってある次の日の条件を取り消す（次の日を始めるとき、もう一度もらう）。
 * その間に端末へ届けたお金は会社の状態に入れる（入れないと、引き出したお金が地下で使えず、預けたお金がサーバーでは残って見える）。
 * 営業中の日がない・取り消したなら true、始めている日があるなら false。サーバーが会社の状態を動かす前（地下に入る・ミサイルを撃つ）に呼ぶ
 */
export function releaseUnstartedDay(m: MarketState, c: MarketCompany, now: number): boolean {
  if (!c.openDay) {
    settleIdle(m, c, now);
    return true;
  }
  if (openDayStarted(c)) return false;
  c.openDay = null;
  c.progress.synchronizationStatus = 'idle';
  settleIdle(m, c, now);
  return true;
}

export type CasinoMoneyResult = { ok: true; money: number; duplicate?: boolean; paid?: number; owed?: number } | { ok: false; reason: string };

/** チンチロのツケ（会社の未払金）の理由（地上の資金の警告・未払金の一覧に出る） */
export const TSUKE_REASON = '地下のチンチロのツケ';

/**
 * カジノのお金を動かす（地下のサーバーが呼ぶ。地下の計画 2026-12-01）: 負は賭け金を払う、正は配当・返金を受け取る。
 * key は二重にしない鍵（同じ鍵は一度だけ）。払うのは地下にいて営業中の日がない会社だけ。受け取るのはいつでも（配当は必ず届ける）。
 * ifKey を付けると、その鍵の払いが本当にあったときだけ動かす（払う途中で止まったときの取り消し）。
 * お金は company-money.ts（サーバーが会社の状態を動かすただ一つの入口）で動かす: 版が進み、差分の記録に残る（端末は地上に戻ったとき
 * 差分だけを受け取って、地上の所持金にそのまま入れる）。営業中の日がある（端末が営業している）ときの配当は届け物にする。
 * tsuke（チンチロの 2 倍以上の負けの残り。オーナーの指示 2026-12-09）: 払えるだけ払い、足りない分は会社の未払金（ツケ）にする。
 * 期限はその日（次の日の営業の支払いで払い、払えなければ次の日へ進むときに設備の売却・融資、それでも足りなければ破産。sim/day.ts）
 */
export function casinoMoney(m: MarketState, ownerId: string, delta: number, key: string, memo: string, now: number, ifKey?: string, partial = false, tsuke = false): CasinoMoneyResult {
  const c = playerCompany(m, ownerId);
  if (!c) return { ok: false, reason: 'この市場に会社がありません' };
  const s = c.state;
  const k = `ug:${key}`;
  const prev = s.transactions.find((t) => t.key === k) ?? (m.creditDeliveries ?? []).find((d) => d.id === k && d.companyId === c.id);
  if (prev) return { ok: true, money: ugMoney(c), duplicate: true, paid: Math.abs(prev.amount), ...(tsuke ? { owed: s.arrears.find((a) => a.id === `${k}:ar`)?.amount ?? 0 } : {}) };
  // 取り消し（地下のサーバーが払う途中で止まったとき）: 元の払いが本当にあったときだけ戻す
  if (ifKey !== undefined && !s.transactions.some((t) => t.key === `ug:${ifKey}`)) return { ok: true, money: ugMoney(c), duplicate: true };
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 1e13) return { ok: false, reason: '金額が不正です' };
  // 端末が営業している（地下の札が切れたあと、勝負が終わる前に地上で次の日を始めた）: 配当・払えるだけの負けは届け物で端末へ
  if (c.openDay) {
    if (delta > 0) {
      payInCompany(m, c, delta, 'casino', memo, k, now);
      return { ok: true, money: ugMoney(c) };
    }
    if (partial) {
      const pay = Math.min(-delta, Math.max(0, Math.floor(s.money)));
      if (pay > 0) chargeCompany(m, c, pay, 'casino', memo, k, now);
      return { ok: true, money: ugMoney(c), paid: pay };
    }
    return { ok: false, reason: '営業中の日があるときは賭けられません' };
  }
  // チンチロの負けの残り: 払えるだけ払い、足りない分はツケ（未払金）。払った額が 0 でも取引を残す（ツケの記録・二重にしない鍵）
  if (tsuke && delta < 0) {
    if (c.openDay) {
      // 端末が営業している（ふつうは起きない: 席にいる間は地下のサーバーが札を延ばし続けるので、次の日を始められない）。払えるだけ届け物で引く
      const pay = Math.min(-delta, Math.max(0, Math.floor(s.money)));
      if (pay > 0) chargeCompany(m, c, pay, 'casino', memo, k, now);
      return { ok: true, money: ugMoney(c), paid: pay, owed: 0 };
    }
    const pay = Math.min(-delta, Math.max(0, Math.floor(ugSpendable(c))));
    const owed = -delta - pay;
    const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
    commitServerOp(m, c, {
      tx: [serverTxn(s, 'casino', -pay, owed > 0 ? `${memo}（${yen(owed)} はツケ）` : memo, k)],
      ...(owed > 0 ? { ar: [{ id: `${k}:ar`, amount: owed, reason: TSUKE_REASON, sinceDay: s.day, dueDay: s.day }] } : {}),
    });
    return { ok: true, money: ugMoney(c), paid: pay, owed };
  }
  // 払えるだけ払う（麻雀の預かり金を超えた負け。オーナーの判断: 会社のお金から払える分だけ。地下の外でも負けは負け）
  if (partial && delta < 0) {
    const pay = Math.min(-delta, Math.max(0, Math.floor(ugSpendable(c))));
    if (pay === 0) return { ok: true, money: ugMoney(c), paid: 0 };
    serverCash(m, c, 'casino', -pay, memo, k);
    return { ok: true, money: ugMoney(c), paid: pay };
  }
  if (delta < 0) {
    if (c.status !== 'active') return { ok: false, reason: '営業している会社だけが賭けられます' };
    if (!ugInside(c, now)) return { ok: false, reason: '地下にいるときだけ賭けられます' };
    if (ugSpendable(c) + delta < 0) return { ok: false, reason: 'お金が足りません' };
  }
  serverCash(m, c, 'casino', delta, memo, k);
  return { ok: true, money: ugMoney(c) };
}
