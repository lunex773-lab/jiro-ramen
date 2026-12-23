// ニム零式の画面の計算（DOM を使わない部分。2026-12-23。docs/NIM_ZERO_PLAN.md）。
// 決まり・勝ち負けはサーバー（core の nim.ts）が決める。ここは、サーバーの様子から「今どこまで見せるか」「いくら上乗せできるか」「何の音を鳴らすか」を出すだけ
import { NZ, type NzBet, type NzGameRecord, type NzRoundView, type NzView } from '@jiro/core';
import type { SfxId } from '../audio/casino-synth';

/** 対局の途中（席を立っても席が残る段階） */
export function nzRunning(v: NzView): boolean {
  return v.phase !== 'idle' && v.phase !== 'lobby' && v.phase !== 'final';
}

/** 合計がこの数以上なら、もう 10 が近い（8・9 の緊張感） */
export const NZ_TENSE = 8;

/** 額の短い書き方（¥2億6,500万。四捨五入で実際より多く・少なく見せない。1 万円より細かい分は切り捨て） */
export function nzYen(n: number): string {
  const a = Math.floor(Math.abs(n));
  const sign = n < 0 ? '−' : '';
  const oku = Math.floor(a / 100_000_000);
  const man = Math.floor((a % 100_000_000) / 10_000);
  if (oku > 0) return `${sign}¥${oku.toLocaleString('ja-JP')}億${man > 0 ? `${man.toLocaleString('ja-JP')}万` : ''}`;
  return man > 0 ? `${sign}¥${man.toLocaleString('ja-JP')}万` : `${sign}¥${a.toLocaleString('ja-JP')}`;
}

/** 張りつめた場面か（札の番で 8 以上・決着の演出） */
export function nzTense(v: NzView): boolean {
  return (v.phase === 'play' && v.total >= NZ_TENSE) || v.phase === 'fall';
}

/** 自分から見た席の場所（0 = 自分・手前、1 = 左、2 = 向かい、3 = 右。観戦は席 0 が手前） */
export function nzPlace(v: Pick<NzView, 'me' | 'seats'>, seat: number): number {
  const base = v.me >= 0 ? v.me : 0;
  return (seat - base + v.seats.length) % v.seats.length;
}

/** 今、自分が決める番か */
export function nzMyTurn(v: NzView): boolean {
  return v.me >= 0 && v.turn === v.me && (v.phase === 'bet' || v.phase === 'play');
}

/** RAISE できる額の範囲（その人の総額）。できなければ null */
export function nzRaiseRange(v: NzView): { min: number; max: number } | null {
  if (!nzMyTurn(v) || v.phase !== 'bet' || v.raises <= 0) return null;
  const min = v.top + v.unit;
  return v.cap >= min ? { min, max: v.cap } : null;
}

/** 総額を単位に丸めて、範囲に収める */
export function nzFitRaise(v: NzView, to: number): number {
  const r = nzRaiseRange(v);
  if (!r) return v.top;
  const n = Math.floor((Number.isFinite(to) ? to : r.min) / v.unit) * v.unit;
  return Math.max(r.min, Math.min(r.max, n));
}

/** この総額になったときに、所持金で払う額とツケになる額 */
export function nzSplit(v: Pick<NzView, 'cash'>, to: number): { cash: number; tsuke: number } {
  const cash = Math.min(to, v.cash);
  return { cash, tsuke: to - cash };
}

/** この数字を出すと負けか */
export function nzLoses(v: Pick<NzView, 'total'>, n: number): boolean {
  return v.total + n >= NZ.bust;
}

/** 賭け金の確定の演出の間（まだ札を出す時間に入っていない）の残り（ミリ秒。0 なら終わった） */
export function nzIntroLeft(v: NzView, now: number): number {
  if (v.phase !== 'play' || v.plays.length > 0) return 0;
  // 番の時間（30 秒）より長い分が演出
  return Math.max(0, v.startAt + NZ.introMs - now);
}

/** 今の番の残りの時間（ミリ秒。数えていなければ null）と、その番の長さ */
export function nzClock(v: NzView, now: number): { left: number; total: number } | null {
  if (v.deadline <= 0) return null;
  const intro = v.phase === 'play' && v.plays.length === 0 ? NZ.introMs : 0;
  const start = v.startAt + intro;
  const total = Math.max(1, v.deadline - start);
  return { left: Math.max(0, Math.min(total, v.deadline - now)), total };
}

/** 1 ラウンド目の最初の人の抽選で光らせる席。だんだん遅くなり、最初の人で止まる（止まったら done） */
export function nzLotteryAt(cands: readonly number[], first: number, t: number): { seat: number; done: boolean } {
  const spin = NZ.lotteryMs - 800;
  const end = Math.max(0, cands.indexOf(first));
  if (t >= spin || cands.length === 0) return { seat: cands[end] ?? first, done: true };
  const steps = Math.floor(18 * (1 - Math.max(0, t) / spin) ** 2) + 1;
  const n = cands.length;
  return { seat: cands[(((end - steps) % n) + n) % n]!, done: false };
}

/** 抽選の演出の間か（1 ラウンド目の手札を配る段階のはじめ） */
export function nzInLottery(v: NzView, now: number): boolean {
  return v.phase === 'deal' && v.round === 1 && now - v.startAt < NZ.lotteryMs;
}

/** 出した札までの合計（場の履歴に添える） */
export function nzSums(plays: readonly { v: number }[]): number[] {
  let a = 0;
  return plays.map((x) => (a += x.v));
}

export const NZ_ACT: Record<NzBet['a'], string> = { raise: 'RAISE', call: 'CALL', fold: 'FOLD' };

/** ラウンドの終わり方の言葉 */
export function nzEndText(r: Pick<NzRoundView, 'end' | 'loser' | 'total'>, nameOf: (seat: number) => string): string {
  if (r.end === 'bust') return `${nameOf(r.loser)} が合計 ${r.total} で敗北`;
  if (r.end === 'draw') return `合計 ${r.total}・引き分け`;
  if (r.end === 'sole') return '残り 1 人・勝負なしで決着';
  return '中止（拠出金を返却）';
}

/** 1 人分の結果の言葉 */
export function nzOutcome(r: Pick<NzRoundView, 'end' | 'loser'>, x: { seat: number; sat: boolean; out: boolean; fold: boolean; win: boolean }): { k: 'win' | 'lose' | 'draw' | 'fold' | 'out' | 'sat' | 'void'; text: string } {
  if (x.sat) return { k: 'sat', text: '休み' };
  if (r.end === 'void') return { k: 'void', text: '返却' };
  if (x.out) return { k: 'out', text: '失格' };
  if (x.fold) return { k: 'fold', text: 'FOLD' };
  if (x.win) return { k: 'win', text: '勝利' };
  if (r.end === 'draw') return { k: 'draw', text: '引き分け' };
  return { k: 'lose', text: '敗北' };
}

/** 対戦履歴の 1 行分（1 対局）の、人ごとの増減 */
export function nzGameNets(g: NzGameRecord): number[] {
  return g.players.map((_, s) => g.rounds.reduce((a, r) => a + r.rows.filter((x) => x.s === s).reduce((q, x) => q + x.won - x.paid, 0), 0));
}

export interface NzCue {
  id: SfxId;
  delay?: number;
  gain?: number;
  rate?: number;
  say?: string;
}

/** 札が飛んで場に置かれるまで（秒）と、合計が 1 つ増える間隔（秒） */
export const NZ_LAND = 0.34;
export const NZ_COUNT = 0.16;

/** 前の様子から新しい様子へ変わったときの音。座って（見て）いる台の画面が鳴らす */
export function nzCues(p: NzView | null, v: NzView): NzCue[] {
  if (!p || p.id !== v.id) return [];
  const out: NzCue[] = [];
  const g = (i: number) => (i === v.me ? 1 : 0.75);
  const same = p.no === v.no && p.round === v.round;
  // 待っている間: 人が座った
  if (v.phase === 'lobby' && v.seats.filter((s) => s).length > p.seats.filter((s) => s).length) out.push({ id: 'chip', gain: 0.8 });
  if (v.phase === 'final' && p.phase === 'final') v.seats.forEach((s, i) => s?.again && p.seats[i] && !p.seats[i]!.again && out.push({ id: 'chip', gain: g(i) }));
  if (v.phase !== p.phase) {
    if (v.phase === 'deal') {
      const n = v.seats.filter((s) => s?.inRound).length;
      const wait = v.round === 1 ? NZ.lotteryMs / 1000 : 0.2;
      out.push({ id: 'shuffle', delay: wait, gain: 0.7 }, { id: 'chips', gain: 0.9 });
      for (let k = 0; k < n * NZ.hand; k++) out.push({ id: 'card', delay: wait + 0.45 + k * 0.08, gain: 0.7 });
    }
    if (v.phase === 'bet' && p.phase === 'deal') out.push({ id: 'spOpen', gain: 0.8, say: 'ベットをどうぞ' });
    if (v.phase === 'closing') out.push({ id: 'collect', gain: 0.8 });
    if (v.phase === 'play' && p.phase !== 'play') out.push({ id: 'nzLock', gain: 1, say: '賭け金、確定です' });
    if (v.phase === 'result' && v.result) {
      const mine = v.result.rows.find((x) => x.seat === v.me && !x.sat);
      out.push({ id: 'pot', delay: 0.35, gain: 0.9 });
      const k = mine ? nzOutcome(v.result, mine).k : null;
      if (k === 'win') out.push({ id: 'spWin', delay: 0.5 });
      else if (k === 'draw' || k === 'void') out.push({ id: 'push', delay: 0.5 });
      else if (k) out.push({ id: 'bust', delay: 0.5, gain: 0.7 });
      else out.push({ id: 'win', delay: 0.5, gain: 0.5 });
    }
    if (v.phase === 'final') out.push({ id: 'spGong', gain: 0.8, say: '全ラウンド、終了です' });
  }
  if (same) {
    // 賭ける
    for (const b of v.bets.slice(p.bets.length)) {
      if (b.a === 'raise') out.push({ id: 'chips', gain: g(b.s) }, { id: 'spRaise', delay: 0.06, gain: g(b.s) });
      else if (b.a === 'call') out.push({ id: 'chip', gain: g(b.s) }, { id: 'knock', delay: 0.08, gain: g(b.s) * 0.7 });
      else out.push({ id: 'fold', gain: g(b.s) });
    }
    // 札: 置く音 → 1 つ増えるごとに音が上がる（0 は澄んだ冷たい音だけ）→ 8・9 で張りつめる → 10 で崩れる
    let sum = nzSums(v.plays)[p.plays.length - 1] ?? 0;
    v.plays.slice(p.plays.length).forEach((x, k) => {
      const at = k * 0.5;
      out.push({ id: 'nzPlace', delay: at + NZ_LAND - 0.06, gain: g(x.s) });
      if (x.v === 0) out.push({ id: 'nzZero', delay: at + NZ_LAND + 0.08, gain: 0.8 });
      for (let i = 0; i < x.v; i++) out.push({ id: 'nzCount', delay: at + NZ_LAND + 0.06 + i * NZ_COUNT, gain: 0.8, rate: 2 ** ((sum + i) / 12) });
      sum += x.v;
      const end = at + NZ_LAND + 0.1 + x.v * NZ_COUNT;
      if (sum >= NZ.bust) out.push({ id: 'nzFall', delay: end, gain: 1, say: `合計 ${sum}。敗北です` });
      else if (sum >= NZ_TENSE) out.push({ id: 'nzTense', delay: end, gain: 0.9, say: `合計 ${sum}` });
    });
    if (v.phase === 'fall' && p.phase !== 'fall' && v.loser < 0) out.push({ id: 'spGong', delay: 1, gain: 0.7, say: '引き分けです' });
  }
  // 自分の番になった
  if (nzMyTurn(v) && (v.seq !== p.seq || p.turn !== v.turn)) out.push({ id: 'nzTurn', delay: v.phase === 'play' && v.plays.length === 0 ? NZ.introMs / 1000 : v.phase === 'play' ? 0.9 : 0.35, gain: 0.9 });
  return out;
}
