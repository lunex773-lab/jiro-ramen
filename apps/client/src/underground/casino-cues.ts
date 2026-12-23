// 地下カジノの台の様子の前と今を比べて、鳴らす音を決める（統合演出設計書 10 章: サーバーが決めた結果に合わせて演出する。
// 演出の側で結果を決めない）。音は鳴らさず、何をいつ鳴らすかだけを返す（試験しやすいように）。
// 同じ卓のほかの人・AI の操作も音にする（オーナーの判断 2026-12-03）。勝ち負けの音（鐘）は自分のことだけ

import type { BjView, HeView, MjView } from '@jiro/core';
import type { SfxId } from '../audio/casino-synth';

export interface Cue {
  id: SfxId;
  /** 何秒あとに鳴らすか */
  delay?: number;
  /** 大きさの倍率 */
  gain?: number;
  /** 自分のこと */
  mine?: boolean;
  /** 読み上げる掛け声（麻雀だけ）と声の高さ */
  say?: string;
  pitch?: number;
}

/** 離れた台の音として鳴らしてよい音（勝ち負けの鐘・掛け声は鳴らさない） */
export const DISTANT_OK: ReadonlySet<SfxId> = new Set<SfxId>(['card', 'flip', 'chip', 'chips', 'collect', 'knock', 'fold', 'shuffle', 'tileDraw', 'tileDiscard', 'tilePlace', 'mjShuffle', 'dora', 'score', 'nzPlace']);

const DEAL_GAP = 0.13;

// ───────────── ブラックジャック ─────────────

export function bjCues(p: BjView | null, v: BjView, me: string): Cue[] {
  if (!p || p.id !== v.id) return [];
  const out: Cue[] = [];
  let n = 0;
  const card = (mine: boolean) => out.push({ id: 'card', delay: n++ * DEAL_GAP, gain: mine ? 1 : 0.75, mine });
  // ディーラーのカード（配る・引く）と、伏せたカードを表にする
  for (let i = p.dealer.length; i < v.dealer.length; i++) card(false);
  if (p.dealer.length >= 2 && v.dealer.length >= 2 && p.dealer[1] === null && v.dealer[1] !== null) out.push({ id: 'flip', delay: n++ * DEAL_GAP });
  v.seats.forEach((s, i) => {
    const q = p.seats[i];
    if (!s || !q || s.pid !== q.pid) return;
    const mine = s.pid === me;
    const g = mine ? 1 : 0.7;
    if (q.bet === 0 && s.bet > 0) out.push({ id: 'chips', gain: g, mine });
    if (q.insurance === 0 && s.insurance > 0) out.push({ id: 'chip', gain: g, mine });
    s.hands.forEach((hd, k) => {
      const ph = q.hands[k];
      // スプリットで手が分かれたとき、新しい手の 1 枚目は前の手から移しただけ
      const before = ph ? ph.cards.length : k > 0 ? 1 : 0;
      for (let c = before; c < hd.cards.length; c++) card(mine);
      if (ph && !ph.doubled && hd.doubled) out.push({ id: 'chips', gain: g, mine });
      if (ph && !ph.done && hd.done && hd.cards.length === ph.cards.length && !ph.doubled && hd.total <= 21 && !hd.result) out.push({ id: 'stand', gain: mine ? 1 : 0.6, mine });
      // バーストはその場で（結果が付くのは精算のとき）
      if (mine && hd.total > 21 && (ph ? ph.total : 0) <= 21) out.push({ id: 'bust', delay: n * DEAL_GAP + 0.1, mine });
      if (!(ph?.result) && hd.result) {
        if (mine) {
          const r = hd.result;
          if (r === 'blackjack') out.push({ id: 'blackjack', delay: 0.15, mine });
          else if (r === 'win') out.push({ id: 'win', delay: 0.15, mine });
          else if (r === 'push' || r === 'surrender') out.push({ id: 'push', delay: 0.15, mine });
        }
        // 配当はチップが手元へ、負けはディーラーが回収する
        if (hd.payout > 0) out.push({ id: 'collect', delay: 0.55, gain: mine ? 1 : 0.6, mine });
        else if (hd.result === 'lose' || hd.result === 'bust') out.push({ id: 'collect', delay: 0.55, gain: mine ? 0.6 : 0.4, mine });
      }
    });
  });
  return out;
}

// ───────────── ポーカー ─────────────

export function heCues(p: HeView | null, v: HeView, me: string): Cue[] {
  if (!p || p.id !== v.id) return [];
  const out: Cue[] = [];
  const newHand = v.hand !== p.hand;
  if (newHand && v.phase !== 'waiting') {
    // 配る（1 人 2 枚ずつ。多くても 12 枚分）
    const players = v.seats.filter((s) => s?.inHand).length;
    for (let i = 0; i < Math.min(12, players * 2); i++) out.push({ id: 'card', delay: 0.1 + i * 0.09, gain: 0.8 });
  }
  v.seats.forEach((s, i) => {
    const q = p.seats[i];
    if (!s || !q || s.pid !== q.pid) return;
    const mine = s.pid === me;
    const g = mine ? 1 : 0.75;
    const acted = s.act && (s.act !== q.act || (s.committed > q.committed && s.act !== 'check' && s.act !== 'fold'));
    if (acted) {
      if (s.act === 'fold') out.push({ id: 'fold', gain: g, mine });
      else if (s.act === 'check') out.push({ id: 'knock', gain: g, mine });
      else if (s.act === 'allin') out.push({ id: mine ? 'allin' : 'chips', gain: mine ? 1 : 0.9, mine });
      else out.push({ id: 'chips', gain: g, mine });
    } else if (!newHand && !s.act && s.committed > q.committed) out.push({ id: 'chip', gain: 0.6, mine }); // ブラインド
    // ショーダウンで手札を見せた
    if (!newHand && q.hole.some((c) => c === null) && s.hole.length > 0 && s.hole.every((c) => c !== null) && !mine) out.push({ id: 'flip', delay: 0.1 + i * 0.05, gain: 0.8 });
    // ポットを受け取った
    if (s.won > 0 && q.won === 0) out.push(mine ? { id: 'pot', delay: 0.3, mine } : { id: 'collect', delay: 0.3, gain: 0.6 });
  });
  // ボードを開く（フロップは 3 枚を順に）
  if (!newHand) for (let i = p.board.length; i < v.board.length; i++) out.push({ id: 'flip', delay: 0.15 + (i - p.board.length) * 0.18 });
  return out;
}

// ───────────── 麻雀 ─────────────

/** 席ごとの声の高さ（自分から見た並び。同じ人はいつも同じ声に） */
const PITCH = [1.0, 0.82, 1.18, 0.92];
const CALL_WORD: Record<string, string> = { chi: 'チー', pon: 'ポン', minkan: 'カン', ankan: 'カン', kakan: 'カン' };

export function mjCues(p: MjView | null, v: MjView, me: string): Cue[] {
  if (!p || p.id !== v.id) return [];
  const out: Cue[] = [];
  const mySeat = v.seats.findIndex((s) => s?.pid === me);
  const pitchOf = (seat: number) => PITCH[mySeat < 0 ? seat : (seat - mySeat + 4) % 4] ?? 1;
  // 新しい局: 全自動卓が牌を混ぜて積み、ドラを表にする
  const newHand = v.phase === 'turn' && (p.phase === 'waiting' || p.phase === 'result' || v.round !== p.round || v.hand !== p.hand || v.honba !== p.honba);
  if (newHand) {
    out.push({ id: 'mjShuffle', gain: 1 });
    out.push({ id: 'dora', delay: 1.5 });
    return out;
  }
  v.seats.forEach((s, i) => {
    const q = p.seats[i];
    if (!s || !q || s.pid !== q.pid) return;
    const mine = i === mySeat;
    // ツモ（自分はツモった牌が出たとき。ほかの人は手の数が増えたとき）
    if (!mine && s.handCount > q.handCount && s.melds.length === q.melds.length) out.push({ id: 'tileDraw', gain: 0.5 });
    // 鳴き（チー・ポン・カン）。加槓はポンがカンに変わる
    const added = s.melds.length > q.melds.length ? s.melds[s.melds.length - 1] : s.melds.find((m, k) => m.type === 'kakan' && q.melds[k]?.type === 'pon');
    if (added) out.push({ id: 'tilePlace', gain: mine ? 1 : 0.85, mine, say: CALL_WORD[added.type], pitch: pitchOf(i) });
    // リーチ（宣言牌を横に置く・点棒を出す）
    if (s.riichi && !q.riichi) out.push({ id: 'riichi', gain: mine ? 1 : 0.85, mine, say: 'リーチ', pitch: pitchOf(i) });
    // 打牌
    else if (s.river.length > q.river.length) out.push({ id: 'tileDiscard', gain: mine ? 1 : 0.8, mine });
  });
  // 自分のツモ（牌は 1 枚ずつ番号が違うので、前と違う牌ならツモった。捨ててすぐ次をツモったときも）
  if (v.drawn !== null && v.drawn !== p.drawn) out.push({ id: 'tileDraw', delay: 0.2, mine: true });
  // カンドラ
  if (v.doraIndicators.length > p.doraIndicators.length && p.doraIndicators.length > 0) out.push({ id: 'dora', delay: 0.4 });
  // 和了・流局
  if (!p.result && v.result) {
    const r = v.result;
    if (r.kind === 'win') {
      r.winners.forEach((w, k) => {
        const mine = w.seat === mySeat;
        out.push({ id: w.tsumo ? 'tsumo' : 'ron', delay: k * 0.5, gain: mine ? 1 : 0.85, mine, say: w.tsumo ? 'ツモ' : 'ロン', pitch: pitchOf(w.seat) });
      });
      // 裏ドラを 1 枚ずつ、それから点棒
      r.uraIndicators.forEach((_, k) => out.push({ id: 'dora', delay: 1.4 + k * 0.35 }));
      out.push({ id: 'score', delay: 2.2 + r.uraIndicators.length * 0.35 });
    } else {
      out.push({ id: 'mjDraw', delay: 0.1 });
      if (r.deltas.some((d) => d !== 0)) out.push({ id: 'score', delay: 0.9 });
    }
  }
  // 終局
  if (!p.final && v.final) out.push({ id: 'mjEnd', delay: 0.6 });
  return out;
}
