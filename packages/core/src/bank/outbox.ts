// JIRO BANK（docs/BANK_PLAN.md 6 章）: カジノの決済を銀行へ届けるための「未送の一覧」（地下のサーバーが台と一緒に保存する）と、
// 銀行の開業のときの、今週の実績の引き継ぎ。
//
// ・胴元のゲームの 1 勝負が確定したら 1 件足す。通し番号（n）は 1 ずつ増え、減らない
// ・保存したものだけを、番号の順にまとめて送る。銀行から「ここまで受け取った」と返事が来たら、そこまでを消す
// ・送れなかった・返事が届かなかったときは、同じものをもう一度送る（銀行は番号と id で二重に数えない）

import { weekStart, jstDateKey, jstMidnight } from '../jst';
import type { BjTable } from '../underground/blackjack';
import type { ChTable } from '../underground/chinchiro';
import type { RlTable } from '../underground/roulette';
import { bcReturn, BC_SPOTS, type BcTable } from '../underground/baccarat';
import type { SbTable } from '../underground/sicbo';
import type { CrTable } from '../underground/craps';
import { bjRoundResults, csWeek, type CasinoStatRow } from '../underground/casino-stats';
import { HOUR_MS } from './config';
import { BANK_GAMES, type BankGame, type CasinoSettle } from './model';

/** 1 勝負の賭け金・払戻金・返金（全員の合計。純利益 = bet − pay − ref） */
export interface HouseRound {
  bet: number;
  pay: number;
  ref: number;
}

/** ブラックジャック（phase が settle のとき）: ダブル・スプリット・インシュランスを含む。引き分けの賭け金は返金 */
export function bjHouse(t: BjTable): HouseRound {
  const o: HouseRound = { bet: 0, pay: 0, ref: 0 };
  for (const r of bjRoundResults(t)) {
    const s = t.seats.find((x) => x?.pid === r.pid)!;
    const bet = s.insurance + s.hands.reduce((a, h) => a + h.bet, 0);
    const ref = s.hands.reduce((a, h) => a + (h.result === 'push' ? (h.payout ?? 0) : 0), 0);
    o.bet += bet;
    o.ref += ref;
    o.pay += bet + r.net - ref;
  }
  return o;
}

/** チンチロ（phase が settle のとき）: 倍の負けは、取り立てた額（ツケを含む）まで賭け金に数える */
export function chHouse(t: ChTable): HouseRound {
  const o: HouseRound = { bet: 0, pay: 0, ref: 0 };
  for (const s of t.seats) {
    if (!s || s.bet <= 0 || !s.result) continue;
    if (s.result === 'lose') o.bet += -s.net;
    else {
      o.bet += s.bet;
      if (s.result === 'push') o.ref += s.bet;
      else o.pay += s.bet + s.net;
    }
  }
  return o;
}

/** ルーレット・シックボー（phase が settle のとき） */
export function stakeHouse(t: RlTable | SbTable): HouseRound {
  const o: HouseRound = { bet: 0, pay: 0, ref: 0 };
  for (const s of t.seats) {
    if (!s || s.staked <= 0) continue;
    o.bet += s.staked;
    o.pay += s.payout ?? 0;
  }
  return o;
}

/** バカラ（phase が settle のとき）: タイのときのプレイヤー・バンカーの賭け金は返金 */
export function bcHouse(t: BcTable): HouseRound {
  const o: HouseRound = { bet: 0, pay: 0, ref: 0 };
  for (const s of t.seats) {
    if (!s || s.staked <= 0) continue;
    const ref = t.winner === 'T' ? BC_SPOTS.reduce((a, k) => a + (k !== 'tie' && (s.bets[k] ?? 0) > 0 ? bcReturn(k, s.bets[k]!, 'T') : 0), 0) : 0;
    o.bet += s.staked;
    o.ref += ref;
    o.pay += (s.payout ?? 0) - ref;
  }
  return o;
}

/** クラップス（phase が settle のとき）: その投げで決まった賭けだけ */
export function crHouse(t: CrTable): HouseRound {
  const o: HouseRound = { bet: 0, pay: 0, ref: 0 };
  for (const s of t.seats) {
    if (!s?.last) continue;
    o.bet += s.last.back - s.last.net;
    o.pay += s.last.back;
  }
  return o;
}

/** スロット（精算して立つとき）: 買ったコインと、円に戻したコイン（ジャックポットを含む） */
export function slotHouse(bought: number, coins: number, coinYen: number): HouseRound {
  return { bet: bought * coinYen, pay: coins * coinYen, ref: 0 };
}

// ───────────────────────── 未送の一覧 ─────────────────────────

export interface BankOutbox {
  /** この一覧の印（一覧が作り直されたら変わる） */
  e: string;
  /** 最後に付けた通し番号 */
  n: number;
  /** まだ「受け取った」と返事のない決済（番号の順） */
  q: CasinoSettle[];
}

export const OUTBOX = {
  /** 1 回に送る数・たまってもよい数（これを超えたら古いものから捨てて記録する。何日も銀行につながらないときだけ） */
  batch: 200,
  max: 2_000,
} as const;

export function newOutbox(epoch: string): BankOutbox {
  return { e: epoch, n: 0, q: [] };
}

/** 決済を 1 件足す（賭けも払いもなければ足さない）。捨てた数を返す */
export function outboxPush(o: BankOutbox, g: BankGame, tb: string, mark: string, at: number, r: HouseRound): number {
  if (r.bet === 0 && r.pay === 0 && r.ref === 0) return 0;
  o.n += 1;
  o.q.push({ n: o.n, id: `${tb}:${mark}:${at.toString(36)}`, g, tb, at, bet: r.bet, pay: r.pay, ref: r.ref, net: r.bet - r.pay - r.ref });
  const over = o.q.length - OUTBOX.max;
  if (over > 0) o.q.splice(0, over);
  return Math.max(0, over);
}

/** 銀行が「ここまで受け取った」と答えた: そこまでを消す（違う印の返事は使わない）。消した数を返す */
export function outboxAck(o: BankOutbox, ack: unknown): number {
  const a = ack as { e?: unknown; n?: unknown } | null | undefined;
  if (!a || a.e !== o.e || typeof a.n !== 'number') return 0;
  const n = a.n;
  const before = o.q.length;
  o.q = o.q.filter((x) => x.n > n);
  return before - o.q.length;
}

// ───────────────────────── 今週の実績の引き継ぎ（オーナーの判断 2026-12-25） ─────────────────────────

const HOUSE: ReadonlySet<string> = new Set(BANK_GAMES.filter((g) => g !== 'carry'));

/**
 * カジノの収支の記録（人ごと）から、今週（月曜 0 時から）の胴元の純利益を決済の形にする。
 * 記録には勝負ごとの時刻がないので、残っている履歴（続けて遊んだひとまとまり）は終わった時刻の 1 時間にまとめ、
 * 履歴から消えた分は週のはじめに入れる（時刻は推定）。プレイヤー同士の卓の収支は、足すと 0 になる
 */
export function bankCarry(rows: readonly CasinoStatRow[], now: number): { g: BankGame; tb: string; mark: string; at: number; round: HouseRound }[] {
  const wk = csWeek(now);
  const from = jstMidnight(weekStart(jstDateKey(now)));
  const mine = rows.filter((r) => r.wk === wk);
  const total = -mine.reduce((a, r) => a + r.wNet, 0);
  const cells = new Map<string, { g: BankGame; at: number; net: number }>();
  let rest = total;
  for (const r of mine) {
    for (const h of r.hist) {
      if (h.at < from || !HOUSE.has(h.g) || !Number.isSafeInteger(h.net)) continue;
      const hour = Math.floor(Math.min(h.end, now) / HOUR_MS) * HOUR_MS;
      const k = `${h.g}:${hour}`;
      const c = cells.get(k) ?? { g: h.g as BankGame, at: hour, net: 0 };
      c.net -= h.net;
      rest += h.net;
      cells.set(k, c);
    }
  }
  const asRound = (net: number): HouseRound => ({ bet: Math.max(0, net), pay: Math.max(0, -net), ref: 0 });
  const out: ReturnType<typeof bankCarry> = [...cells.values()].filter((c) => c.net !== 0).sort((a, b) => a.at - b.at || a.g.localeCompare(b.g)).map((c) => ({ g: c.g, tb: 'carry', mark: c.g, at: c.at, round: asRound(c.net) }));
  if (rest !== 0 && Number.isSafeInteger(rest)) out.unshift({ g: 'carry', tb: 'carry', mark: 'rest', at: from, round: asRound(rest) });
  return out;
}
