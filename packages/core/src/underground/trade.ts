// 地下のプレイヤー間取引（地下の計画 2026-12-01。オーナーの判断）: お金・武器・弾・爆弾を、複数まとめて交換できる
// （片方だけ渡す無償譲渡も可）。核ミサイルは取引できない。双方が内容を確かめて承認したときだけ成立する。
// 成立は市場のサーバーが、両方の会社の状態を一度に動かす（どちらかが足りなければ何も動かさない）

import { WEAPONS } from '../data/weapons';
import type { MarketState } from '../market';
import { playerCompany } from '../market';
import { commitServerOp, serverTxn, type ArmoryDelta, type ServerOpBody } from '../company-money';
import type { Txn } from '../types';
import { armorySummary, type ArmorySummary } from './blackmarket';
import { ugInside, ugMoney, ugSpendable } from './market-link';

/** 片方が渡す物 */
export interface TradeGive {
  money: number;
  /** 武器（持っている武器。爆弾は bombs で数える） */
  weapons: string[];
  /** 弾（銃の id → 発） */
  ammo: Record<string, number>;
  bombs: number;
}

export const EMPTY_GIVE: TradeGive = { money: 0, weapons: [], ammo: {}, bombs: 0 };

export function giveIsEmpty(g: TradeGive): boolean {
  return g.money === 0 && g.weapons.length === 0 && g.bombs === 0 && Object.values(g.ammo).every((n) => n === 0);
}

/** 渡す物の形を確かめる（形が不正なら理由） */
export function giveShapeProblem(g: unknown): string | null {
  if (!g || typeof g !== 'object') return '形が不正です';
  const x = g as Record<string, unknown>;
  if (typeof x.money !== 'number' || !Number.isInteger(x.money) || x.money < 0 || x.money > 1e13) return 'お金の額が不正です';
  if (!Array.isArray(x.weapons) || x.weapons.length > 10 || !x.weapons.every((w) => typeof w === 'string' && !!WEAPONS[w] && !WEAPONS[w]!.consumable)) return '武器が不正です';
  if (new Set(x.weapons).size !== x.weapons.length) return '武器が重なっています';
  if (!x.ammo || typeof x.ammo !== 'object' || Array.isArray(x.ammo)) return '弾が不正です';
  for (const [id, n] of Object.entries(x.ammo as Record<string, unknown>)) {
    if (WEAPONS[id]?.kind !== 'gun' || typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 100_000) return '弾が不正です';
  }
  if (typeof x.bombs !== 'number' || !Number.isInteger(x.bombs) || x.bombs < 0 || x.bombs > 100_000) return '爆弾の数が不正です';
  return null;
}

/** 持っている物で渡せるか（渡せないなら理由） */
export function giveProblem(g: TradeGive, money: number, a: ArmorySummary, receiver: ArmorySummary | null): string | null {
  if (g.money > money) return 'お金が足りません';
  for (const w of g.weapons) {
    if (!a.owned.includes(w)) return `${WEAPONS[w]?.name ?? w}を持っていません`;
    if (receiver?.owned.includes(w)) return `相手はもう${WEAPONS[w]?.name ?? w}を持っています`;
  }
  for (const [id, n] of Object.entries(g.ammo)) if (n > (a.ammo[id] ?? 0)) return `${WEAPONS[id]?.name ?? id}の弾が足りません`;
  if (g.bombs > a.bombs) return '爆弾が足りません';
  return null;
}

export type TradeResult = { ok: true; a: { money: number; armory: ArmorySummary }; b: { money: number; armory: ArmorySummary }; duplicate?: boolean } | { ok: false; reason: string };

/**
 * 取引を成立させる（市場のサーバー）。両方の会社が地下にいて営業中の日がないこと、両方が渡す物を持っていることを確かめ、
 * どちらかがだめなら何も動かさない。key で二重にしない
 */
export function tradeExecute(m: MarketState, aOwner: string, aGive: TradeGive, bOwner: string, bGive: TradeGive, key: string, now: number): TradeResult {
  const A = playerCompany(m, aOwner);
  const B = playerCompany(m, bOwner);
  if (!A || !B || A === B) return { ok: false, reason: '相手の会社が見つかりません' };
  const k = `trade:${key}`;
  const done = A.state.transactions.some((t) => t.key === `${k}:mark`);
  if (done) return { ok: true, a: { money: ugMoney(A), armory: armorySummary(A.state) }, b: { money: ugMoney(B), armory: armorySummary(B.state) }, duplicate: true };
  for (const c of [A, B]) {
    if (c.status !== 'active') return { ok: false, reason: `${c.name}は営業していません` };
    if (!ugInside(c, now)) return { ok: false, reason: `${c.name}は地下にいません` };
    if (c.openDay) return { ok: false, reason: `${c.name}に営業中の日があります` };
  }
  const shape = giveShapeProblem(aGive) ?? giveShapeProblem(bGive);
  if (shape) return { ok: false, reason: shape };
  if (giveIsEmpty(aGive) && giveIsEmpty(bGive)) return { ok: false, reason: 'どちらも何も渡しません' };
  const aArm = armorySummary(A.state);
  const bArm = armorySummary(B.state);
  const bad = giveProblem(aGive, ugSpendable(A), aArm, bArm) ?? giveProblem(bGive, ugSpendable(B), bArm, aArm);
  if (bad) return { ok: false, reason: bad };
  // 動かす（ここからは失敗しない）。両方の会社の差分を作り、company-money.ts（サーバーが会社の状態を動かすただ一つの入口）で入れる
  const opA: { tx: Txn[]; arm: ArmoryDelta } = { tx: [], arm: {} };
  const opB: { tx: Txn[]; arm: ArmoryDelta } = { tx: [], arm: {} };
  const move = (from: typeof A, fromOp: typeof opA, to: typeof B, toOp: typeof opB, g: TradeGive, tag: string) => {
    if (g.money > 0) {
      fromOp.tx.push(serverTxn(from.state, 'trade', -g.money, `取引: ${to.name}へ渡した`, `${k}:${tag}:out`));
      toOp.tx.push(serverTxn(to.state, 'trade', g.money, `取引: ${from.name}から受け取った`, `${k}:${tag}:in`));
    }
    if (g.weapons.length > 0) {
      fromOp.arm.remove = [...(fromOp.arm.remove ?? []), ...g.weapons];
      toOp.arm.add = [...(toOp.arm.add ?? []), ...g.weapons];
    }
    for (const [id, n] of Object.entries(g.ammo)) {
      if (n <= 0) continue;
      fromOp.arm.ammo = { ...(fromOp.arm.ammo ?? {}), [id]: (fromOp.arm.ammo?.[id] ?? 0) - n };
      toOp.arm.ammo = { ...(toOp.arm.ammo ?? {}), [id]: (toOp.arm.ammo?.[id] ?? 0) + n };
    }
    if (g.bombs > 0) {
      fromOp.arm.bombs = (fromOp.arm.bombs ?? 0) - g.bombs;
      toOp.arm.bombs = (toOp.arm.bombs ?? 0) + g.bombs;
    }
  };
  move(A, opA, B, opB, aGive, 'a');
  move(B, opB, A, opA, bGive, 'b');
  // 同じ鍵で二度しないように印を残す（金額 0 の記録）。どちらの差分も取引を 1 つ以上持つ（端末で二度入れない目印）
  opA.tx.push(serverTxn(A.state, 'trade', 0, `取引: ${B.name}と交換`, `${k}:mark`));
  opB.tx.push(serverTxn(B.state, 'trade', 0, `取引: ${A.name}と交換`, `${k}:mark:b`));
  const body = (o: typeof opA): ServerOpBody => (Object.keys(o.arm).length > 0 ? { tx: o.tx, arm: o.arm } : { tx: o.tx });
  commitServerOp(m, A, body(opA));
  commitServerOp(m, B, body(opB));
  return { ok: true, a: { money: ugMoney(A), armory: armorySummary(A.state) }, b: { money: ugMoney(B), armory: armorySummary(B.state) } };
}
