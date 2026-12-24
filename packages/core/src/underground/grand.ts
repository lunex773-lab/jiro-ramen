// 高級カジノ（地下 2 階）と VIP HIGH ROLLER の入場の決まり（統合カジノの計画 docs/GRAND_CASINO_PLAN.md。オーナーの回答 2026-12-11）:
//   ・闇取引所の隠しエレベーターに乗れるのは、総資産 1 億円以上の会社だけ（Q1・Q2）
//   ・総資産 = 純資産（企業価値: 現金＋JIRO BANK の預金＋貸したお金＋設備の売値＋在庫など − 借金 − 未払金。Q4）。武器・核ミサイルは数えない
//     閉店後に端末で使ったお金（まだ送っていない分）は引く（地下で使えるお金と同じ考え方。company-money.ts）
//   ・乗るたびに確かめる。中で下回っても、出るまでは遊べる（Q5）。高級カジノのふつうの入場料はない（Q6）
//   ・VIP は総資産 100 億円以上 ＋ 入場料 1 億円。入場料は日本時間の 1 日ごと（その日のうちは出入り自由。返金なし。Q7）
//   ・入場料はゲームの収支（ランキング）に入れない（Q8。取引には「カジノ」の種類で残す）
// 判定はサーバー（市場の DO）だけがする。地下の DO は結果を見て位置を移す。

import type { MarketCompany, MarketState } from '../market';
import { playerCompany } from '../market';
import { serverCash } from '../company-money';
import { jstDateKey } from '../jst';
import { enterpriseValue } from '../sim/metrics';
import { ugInside, ugMoney, ugSpendable } from './market-link';

export const GRAND = {
  /** 隠しエレベーターを動かす（false にすると、コードを戻さずに入口だけ閉じられる。ロールバック用） */
  open: true,
  /** 高級カジノ（地下 2 階）に入れる総資産 */
  minAssets: 100_000_000,
  /** VIP HIGH ROLLER に入れる総資産 */
  vipMinAssets: 10_000_000_000,
  /** VIP の入場料（日本時間の 1 日ごと。返金なし） */
  vipFee: 100_000_000,
} as const;

/** 扉の条件の様子（画面に出す） */
export interface UgGateInfo {
  /** 今の総資産 */
  value: number;
  /** 入るのに要る総資産 */
  need: number;
  /** VIP: 今日まだ払っていない入場料（払い済みなら出さない） */
  fee?: number;
  /** VIP: 今日の入場料を払ってある */
  paidToday?: boolean;
}

export type UgGateCode = 'closed' | 'state' | 'assets' | 'fee' | 'cash';

export type UgGateResult = { ok: true; info: UgGateInfo; money: number; charged: boolean } | { ok: false; code: UgGateCode; reason: string; info?: UgGateInfo };

/** 総資産（入場の判定に使う） */
export function ugAssets(m: MarketState, c: MarketCompany): number {
  return enterpriseValue(c.state) + Math.min(0, c.underground?.offset ?? 0);
}

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

/**
 * 扉を通れるか確かめる（VIP は pay なら今日の入場料を払う）。市場の DO が呼ぶ。
 * 入場料は今日の日付で一度だけ（同じ日に何度呼んでも二重に払わない）。払ったかどうかは会社に残す（ugVipDay）
 */
export function ugGateCheck(m: MarketState, ownerId: string, kind: 'grand' | 'vip', pay: boolean, now: number): UgGateResult {
  const c = playerCompany(m, ownerId);
  if (!c) return { ok: false, code: 'state', reason: 'この市場に会社がありません' };
  if (!GRAND.open) return { ok: false, code: 'closed', reason: '本日は営業しておりません（準備中）' };
  if (c.status !== 'active' || !ugInside(c, now) || c.openDay) return { ok: false, code: 'state', reason: '地下にいるときだけ乗れます' };
  const value = ugAssets(m, c);
  if (kind === 'grand') {
    const info: UgGateInfo = { value, need: GRAND.minAssets };
    if (value < GRAND.minAssets) return { ok: false, code: 'assets', reason: `総資産 ${yen(GRAND.minAssets)} 以上の方だけがご利用いただけます（今 ${yen(value)}）`, info };
    return { ok: true, info, money: ugMoney(c), charged: false };
  }
  const day = jstDateKey(now);
  const paidToday = c.ugVipDay === day;
  const info: UgGateInfo = { value, need: GRAND.vipMinAssets, ...(paidToday ? { paidToday: true } : { fee: GRAND.vipFee }) };
  if (value < GRAND.vipMinAssets) return { ok: false, code: 'assets', reason: `総資産 ${yen(GRAND.vipMinAssets)} 以上の方だけがお入りいただけます（今 ${yen(value)}）`, info };
  if (paidToday) return { ok: true, info, money: ugMoney(c), charged: false };
  if (!pay) return { ok: false, code: 'fee', reason: `本日の入場料 ${yen(GRAND.vipFee)} が必要です`, info };
  if (ugSpendable(c) < GRAND.vipFee) return { ok: false, code: 'cash', reason: `入場料 ${yen(GRAND.vipFee)} を払う現金が足りません`, info };
  const md = day.slice(5).replace('-', '/');
  serverCash(m, c, 'casino', -GRAND.vipFee, `VIP HIGH ROLLER の入場料（${md}）`, `ug:vipfee:${day}`);
  c.ugVipDay = day;
  return { ok: true, info: { value: value - GRAND.vipFee, need: GRAND.vipMinAssets, paidToday: true }, money: ugMoney(c), charged: true };
}
