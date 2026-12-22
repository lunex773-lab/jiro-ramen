// SELECTION POKER の画面の計算（DOM を使わない部分。2026-12-22。docs/SELECTION_POKER_PLAN.md）。
// 決まり・勝ち負けはサーバー（core の selection.ts）が決める。ここは、サーバーの様子から「今どこまで見せるか」「いくら積めるか」「何の音を鳴らすか」を出すだけ
import { SP, spWinnersOf, type SpStoreLot, type SpView } from '@jiro/core';
import type { SfxId } from '../audio/casino-synth';

/** 勝負が始まっている（配ってから結果まで。店舗の卓の承諾の間はまだ） */
export function spStarted(v: SpView): boolean {
  return v.phase !== 'idle' && v.phase !== 'lobby' && v.phase !== 'consent';
}

/** 店の評価額の合計 */
export function spLotsValue(list: readonly { value: number }[]): number {
  return list.reduce((a, x) => a + x.value, 0);
}

/** 自分が賭けた累計（ほかの人の額は、結果まで届かない） */
export function spMyBid(v: SpView): number {
  return v.seats[v.me]?.bid ?? 0;
}

/** 店舗の卓の結果: 勝った人に移った店の数（共同勝利は 0。お金の卓も 0）。店の中身は勝った本人にしか届かないので、結果の表の数から出す */
export function spMoved(r: NonNullable<SpView['result']>): number {
  if (r.storesValue === undefined || r.winners.length !== 1) return 0;
  return r.rows.reduce((a, x) => a + (r.winners.includes(x.seat) ? 0 : x.bid), 0);
}

/** 店舗の卓: 選んだ店のうち、今も賭けられるもの（一覧の順 = 評価額の低い順） */
export function spPickedLots(v: SpView, picks: ReadonlySet<string>): SpStoreLot[] {
  return (v.lots ?? []).filter((x) => picks.has(x.id));
}

/** 店舗の卓の結果: その席の店の増減（勝った人は負けた人の店の数、負けた人は賭けた店の数だけ減る。共同勝利は 0） */
export function spStoreDelta(r: NonNullable<SpView['result']>, seat: number): number {
  const moved = spMoved(r);
  if (moved === 0 || r.winners.includes(seat)) return moved;
  return -(r.rows.find((x) => x.seat === seat)?.bid ?? 0);
}

/** 公開の段階で、もう開いた席の数（サーバーの時刻 now。結果の段階なら全員） */
export function spOpened(v: SpView, now: number): number {
  if (v.phase === 'result') return v.order.length;
  if (v.phase !== 'reveal') return 0;
  const t = now - v.startAt - SP.revealBaseMs;
  if (t < 0) return 0;
  return Math.min(v.order.length, Math.floor(t / SP.revealEachMs) + 1);
}

/** 開いた手札の中で今いちばんの席（同じ強さなら全員）。失格の人は入れない */
export function spLeaders(v: SpView, opened: number): number[] {
  if (!v.choice) return [];
  const live = v.order.slice(0, opened).filter((i) => !v.seats[i]?.out && v.seats[i]?.hand);
  if (live.length === 0) return [];
  return spWinnersOf(live.map((i) => v.seats[i]!.hand!), v.choice).map((k) => live[k]!);
}

/** 今、自分が積めるか（ベット・自分の追加入札） */
export function spCanBid(v: SpView): boolean {
  const s = v.seats[v.me];
  if (!s?.inRound || s.done) return false;
  return v.phase === 'bet' || (v.phase === 'tie' && !!v.tie?.mine);
}

/** 積める額の範囲（累計）。min: いちばん少ない積み増し、max: 1 勝負に出せる上限 */
export function spBidRange(v: SpView): { min: number; max: number } {
  const up = Math.floor(spMyBid(v) / v.unit) * v.unit + v.unit;
  return { min: Math.min(v.limit, up), max: v.limit };
}

/** 累計を単位に丸めて範囲に収める（上限ちょうどは端数のままでよい） */
export function spFitBid(v: SpView, to: number): number {
  const { min, max } = spBidRange(v);
  const n = Math.floor((Number.isFinite(to) ? to : min) / v.unit) * v.unit;
  return n > max || to >= max ? max : Math.max(min, n);
}

/** はじめに出す額: 最高額より低ければ 1 単位上（チョイス権を取る額）。上限が足りなければ上限 */
export function spDefaultBid(v: SpView): number {
  return spFitBid(v, Math.max(v.top, spMyBid(v)) + v.unit);
}

/** この累計まで積んだときに、所持金で払う額とツケになる額（今の所持金は締めのときに確かめ直す） */
export function spSplit(v: SpView, to: number): { cash: number; tsuke: number } {
  const cash = Math.min(to, v.cash);
  return { cash, tsuke: to - cash };
}

/** 抽選の光が回る席: 勝負している全員（だれが並んでいたかは結果まで伏せるので、並んだ人だけを回さない） */
export function spLotterySeats(v: SpView): number[] {
  return v.seats.flatMap((s, i) => (s?.inRound && !s.out ? [i] : []));
}

/** 抽選の演出で光らせる席（t: 始まってからのミリ秒）。だんだん遅くなり、最後はチョイス権の席で止まる */
export function spLotteryAt(cands: readonly number[], chooser: number, t: number): number {
  const spin = SP.lotteryMs - 900;
  const end = Math.max(0, cands.indexOf(chooser));
  if (t >= spin) return cands[end]!;
  // 残りの歩数を、残り時間の 2 乗で減らす（止まる直前ほど遅い）
  const steps = Math.floor(22 * (1 - Math.max(0, t) / spin) ** 2) + 1;
  const n = cands.length;
  return cands[(((end - steps) % n) + n) % n]!;
}

export interface SpCue {
  id: SfxId;
  delay?: number;
  gain?: number;
  say?: string;
}

/** 前の様子から新しい様子へ変わったときの音。座って（見て）いる台の画面が鳴らす。遠くの台は casino-cues と同じように小さく鳴らす */
export function spCues(p: SpView | null, v: SpView): SpCue[] {
  if (!p || p.id !== v.id) return [];
  const out: SpCue[] = [];
  const g = (i: number) => (i === v.me ? 1 : 0.7);
  if (v.phase !== p.phase) {
    if (v.phase === 'exchange') {
      const n = v.seats.filter((s) => s?.inRound).length;
      out.push({ id: 'chips', gain: 0.9 }, { id: 'shuffle', delay: 0.15, gain: 0.7 });
      for (let k = 0; k < Math.min(18, n * SP.hand); k++) out.push({ id: 'card', delay: 0.6 + k * 0.08, gain: 0.75 });
    }
    if (v.phase === 'consent') out.push({ id: 'spOpen', gain: 0.8, say: '店をご確認ください' });
    if (p.phase === 'consent' && v.phase === 'lobby') out.push({ id: 'fold', gain: 0.6 });
    if (p.phase === 'exchange' && spStarted(v)) {
      const n = v.seats.reduce((a, s) => a + (s?.drew ?? 0), 0);
      if (n > 0) out.push({ id: 'fold', gain: 0.7 });
      for (let k = 0; k < Math.min(14, n); k++) out.push({ id: 'card', delay: 0.35 + k * 0.08, gain: 0.75 });
      out.push({ id: 'spOpen', delay: 0.5, gain: 0.7, say: 'ベットをどうぞ' });
    }
    if (v.phase === 'tie') out.push({ id: 'spTie', gain: 0.9, say: '追加入札です' });
    if (v.phase === 'closing') out.push({ id: 'collect', gain: 0.8, say: 'ベット終了' });
    if (v.phase === 'choice') {
      out.push({ id: 'spGong', delay: v.lottery ? (SP.lotteryMs - 900) / 1000 : 0, gain: 1 });
      if (p.phase !== 'closing') out.push({ id: 'collect', gain: 0.8 });
    }
    if (v.phase === 'reveal' && v.choice) out.push({ id: v.choice === 'strong' ? 'spStrong' : 'spWeak', delay: 0.15, say: v.choice === 'strong' ? 'ストロンガー' : 'ウィーカー' });
    if (v.phase === 'result' && v.result) {
      const mine = v.result.winners.includes(v.me);
      const played = v.me >= 0 && v.result.rows.some((r) => r.seat === v.me);
      out.push({ id: 'pot', delay: 0.35, gain: 0.9 });
      if (mine) out.push({ id: 'spWin', delay: 0.5 });
      else if (played) out.push({ id: 'bust', delay: 0.5, gain: 0.8 });
      else out.push({ id: 'win', delay: 0.5, gain: 0.5 });
    }
  } else if (v.phase === 'tie' && p.tie && v.tie && v.tie.n !== p.tie.n) out.push({ id: 'spTie', gain: 0.9, say: '追加入札です' });
  if ((v.phase === 'bet' || v.phase === 'tie' || v.phase === 'closing') && (p.phase === 'bet' || p.phase === 'tie')) {
    const up = spMyBid(v) - spMyBid(p);
    if (up > 0) out.push({ id: 'chips', gain: 1 });
    // 最高額が上がった。ほかの人のときは、だれが上げたかを出さない（最高額を超えない BET は、届くのも本人だけ）
    if (v.top > p.top) {
      const mine = up > 0 && spMyBid(v) === v.top;
      if (!mine) out.push({ id: 'chips', gain: 0.7 });
      out.push({ id: 'spRaise', delay: 0.06, gain: mine ? 1 : 0.7 });
    }
    v.seats.forEach((s, i) => {
      const q = p.seats[i];
      // ほかの人は、ベットの間に自分で「終了」にしたときだけ（締めでまとめて終了になったのは鳴らさない）
      if (!s?.done || !q || q.done || s.pid !== q.pid) return;
      if (i === v.me ? up === 0 : v.phase === 'bet') out.push({ id: 'knock', gain: g(i) });
    });
  }
  if (v.phase === 'lobby' || v.phase === 'result') {
    v.seats.forEach((s, i) => {
      const q = p.seats[i];
      if (s?.ready && q && !q.ready && q.pid === s.pid) out.push({ id: 'chip', gain: g(i) });
    });
  }
  if (v.phase === 'consent' && p.phase === 'consent') {
    v.seats.forEach((s, i) => {
      if (s?.consent && p.seats[i] && !p.seats[i]!.consent) out.push({ id: 'knock', gain: g(i) });
    });
  }
  if (v.phase === 'exchange' && p.phase === 'exchange') {
    v.seats.forEach((s, i) => {
      if (s?.decided && p.seats[i] && !p.seats[i]!.decided) out.push({ id: 'knock', gain: g(i) * 0.7 });
    });
  }
  return out;
}
