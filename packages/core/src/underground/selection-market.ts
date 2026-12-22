// SELECTION POKER と市場の会社のお金（2026-12-22。計画 docs/SELECTION_POKER_PLAN.md 3-2）。市場のサーバーが呼ぶ。
//
// 賭けている間は地下のサーバーが額だけを持ち、締めのときに全員分を 1 回で引く（spMarketCharge）。
// 1 勝負に出せる上限は max(使える所持金, 純資産)。純資産は現金を含むので、現金を全部出したあとに使えるツケは残りの純資産まで。
// 対人戦のツケは、負けた人が払う前に勝った人へ現金で渡る。上限がないと、わざと負けて仲間に渡すお金を無から作れてしまう

import { commitServerOp, serverTxn } from '../company-money';
import type { MarketCompany, MarketState } from '../market';
import { playerCompany } from '../market';
import { ugAssets } from './grand';
import { ugInside, ugMoney, ugSpendable } from './market-link';

/** SELECTION POKER のツケ（会社の未払金）の理由（地上の資金の警告・未払金の一覧に出る） */
export const SP_TSUKE_REASON = '地下の SELECTION POKER のツケ';

/** 1 勝負に出せる上限と、そのうち使える所持金 */
export function spCompanyLimit(m: MarketState, c: MarketCompany): { limit: number; cash: number } {
  const cash = Math.max(0, Math.floor(ugSpendable(c)));
  return { limit: Math.max(cash, Math.floor(ugAssets(m, c))), cash };
}

const canPlay = (c: MarketCompany, now: number) => c.status === 'active' && !c.openDay && ugInside(c, now);

export type SpLimitResult = { ok: true; limit: number; cash: number } | { ok: false; reason: string };

/** 参加のときに上限を確かめる（読むだけ） */
export function spMarketLimit(m: MarketState, ownerId: string, now: number): SpLimitResult {
  const c = playerCompany(m, ownerId);
  if (!c) return { ok: false, reason: 'この市場に会社がありません' };
  if (!canPlay(c, now)) return { ok: false, reason: '地下にいるときだけ賭けられます' };
  return { ok: true, ...spCompanyLimit(m, c) };
}

/** 引いた結果（paid: 現金＋ツケ、owed: そのうちツケ、money: 今の所持金） */
export interface SpChargeRow {
  pid: string;
  paid: number;
  owed: number;
  money: number;
}

/**
 * 締め: 全員の賭け金を会社から引く（現金から先に、足りない分はツケ）。key は勝負ごとに 1 つで、同じ鍵で何度呼んでも引くのは一度だけ。
 * 参加のあとで資産が減っていたら、出せる分だけ引く（賭けた額より少なくても引く。引かないと、手が悪いときに資産を逃がして降りられてしまう）。
 * 参加費に足りない人を失格にするのは地下のサーバー（spCharged）。会社がない・営業中・地下にいない会社からは引かない（paid 0）
 */
export function spMarketCharge(m: MarketState, key: string, rows: readonly { ownerId: string; amount: number }[], now: number): { rows: SpChargeRow[]; changed: string[] } {
  const out: SpChargeRow[] = [];
  const changed: string[] = [];
  const memo = 'SELECTION POKER: 賭け金';
  for (const r of rows) {
    const c = playerCompany(m, r.ownerId);
    if (!c) {
      out.push({ pid: r.ownerId, paid: 0, owed: 0, money: 0 });
      continue;
    }
    const s = c.state;
    const k = `ug:${key}:${r.ownerId}`;
    const prev = s.transactions.find((t) => t.key === k);
    if (prev) {
      const owed = s.arrears.find((a) => a.id === `${k}:ar`)?.amount ?? 0;
      out.push({ pid: r.ownerId, paid: Math.abs(prev.amount) + owed, owed, money: ugMoney(c) });
      continue;
    }
    const { limit, cash } = spCompanyLimit(m, c);
    const total = Number.isInteger(r.amount) && r.amount > 0 && canPlay(c, now) ? Math.min(r.amount, limit) : 0;
    if (total <= 0) {
      out.push({ pid: r.ownerId, paid: 0, owed: 0, money: ugMoney(c) });
      continue;
    }
    const pay = Math.min(total, cash);
    const owed = total - pay;
    commitServerOp(m, c, {
      tx: [serverTxn(s, 'casino', pay > 0 ? -pay : 0, owed > 0 ? `${memo}（¥${owed.toLocaleString('ja-JP')} はツケ）` : memo, k)],
      ...(owed > 0 ? { ar: [{ id: `${k}:ar`, amount: owed, reason: SP_TSUKE_REASON, sinceDay: s.day, dueDay: s.day }] } : {}),
    });
    changed.push(c.id);
    out.push({ pid: r.ownerId, paid: total, owed, money: ugMoney(c) });
  }
  return { rows: out, changed };
}
