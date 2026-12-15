// ブラックジャックの決まりの参照実装（統合カジノ G10 2026-12-15）。エンジン（src/underground/blackjack.ts）とは別に書いた、
// 1 人・1 勝負ぶんの進め方と基本戦略。casino-economy.test.ts がエンジンと同じ山で同じ結果になることを確かめ、
// scripts/bj-house-edge.mjs がこれで大量に試して胴元の取り分を測る（Node が型を消して読むので、消せる書き方だけを使う）。
// カードは点（A は 1、10・絵札は 10）で扱う。

export interface BjRefRules {
  /** レイトサレンダー（最初の 2 枚・分ける前） */
  surrender: boolean;
  /** ディーラーがソフト 17 で引く */
  h17: boolean;
  /** A を分けたら 1 枚ずつで終わり */
  splitAcesOneCard: boolean;
  /** 分けて持てる手の数の上限（4 = 3 回まで分ける・2 = 1 回だけ。省略は 4） */
  maxHands?: number;
  /** A をまた分けられる（省略は true） */
  resplitAces?: boolean;
  /** ヨーロッパ式（ディーラーは 2 枚目を後で引き、ピークしない。ディーラーのブラックジャックにはダブル・スプリットの分も全部負け） */
  enhc?: boolean;
}

/** 地下カジノの決まり（2026-12-15 からネットの一般的な決まり: 8 デッキ〔山は呼ぶ側〕・S17・ピーク・3:2・DAS・スプリットは 1 回・A は 1 枚ずつ・サレンダーなし） */
export const BJ_GAME_RULES: BjRefRules = { surrender: false, h17: false, splitAcesOneCard: true, maxHands: 2, resplitAces: false };

/** 2026-12-15 より前の決まり（6 デッキ・レイトサレンダー・4 手まで・A をまた分けられ、A を分けた手も引ける。胴元の取り分 0.12%） */
export const BJ_OLD_RULES: BjRefRules = { surrender: true, h17: false, splitAcesOneCard: false, maxHands: 4, resplitAces: true };

export function bjRefValue(cards: readonly number[]): { total: number; soft: boolean } {
  let s = 0;
  let ace = false;
  for (const c of cards) {
    s += c;
    if (c === 1) ace = true;
  }
  return ace && s + 10 <= 21 ? { total: s + 10, soft: true } : { total: s, soft: false };
}

export type BjRefAction = 'H' | 'S' | 'D' | 'P' | 'R';

/** 基本戦略（4〜8 デッキ・ディーラーはソフト 17 で止まる・スプリット後のダブル可。サレンダー・分ける回数・ヨーロッパ式は rules で） */
export function bjBasic(cards: readonly number[], nHands: number, up: number, canSurrender: boolean, rules: BjRefRules = BJ_GAME_RULES): BjRefAction {
  const two = cards.length === 2;
  const u = up === 1 ? 11 : up;
  const enhcBig = !!rules.enhc && (u === 10 || u === 11);
  const canSplit = two && cards[0] === cards[1] && nHands < (rules.maxHands ?? 4) && !(cards[0] === 1 && nHands > 1 && rules.resplitAces === false);
  if (canSplit) {
    const p = cards[0]!;
    // ヨーロッパ式では 10・A に対して A と 8 を分けない（ディーラーのブラックジャックで両方負けるため）
    const split =
      p === 1 ? !(enhcBig && u === 11) : p === 8 ? !enhcBig : p === 2 || p === 3 ? u <= 7 : p === 4 ? u === 5 || u === 6 : p === 6 ? u <= 6 : p === 7 ? u <= 7 : p === 9 ? u !== 7 && u !== 10 && u !== 11 : false;
    if (split) return 'P';
  }
  const { total, soft } = bjRefValue(cards);
  if (canSurrender && two && !soft && rules.surrender) {
    if (total === 16 && (u === 9 || u === 10 || u === 11) && !(cards[0] === 8 && cards[1] === 8)) return 'R';
    if (total === 15 && u === 10) return 'R';
  }
  if (soft) {
    if (total >= 19) return 'S';
    if (total === 18) {
      if (u >= 3 && u <= 6) return two ? 'D' : 'S';
      if (u === 2 || u === 7 || u === 8) return 'S';
      return 'H';
    }
    if (total === 17) return u >= 3 && u <= 6 && two ? 'D' : 'H';
    if (total === 15 || total === 16) return u >= 4 && u <= 6 && two ? 'D' : 'H';
    if (total === 13 || total === 14) return u >= 5 && u <= 6 && two ? 'D' : 'H';
    return 'H';
  }
  if (total >= 17) return 'S';
  if (total >= 13) return u <= 6 ? 'S' : 'H';
  if (total === 12) return u >= 4 && u <= 6 ? 'S' : 'H';
  if (total === 11) return (rules.enhc ? u <= 9 : u <= 10) && two ? 'D' : 'H';
  if (total === 10) return u <= 9 && two ? 'D' : 'H';
  if (total === 9) return u >= 3 && u <= 6 && two ? 'D' : 'H';
  return 'H';
}

/**
 * 1 勝負（賭け金 bet。偶数にすると 3:2 が割り切れる）。draw は次のカードの点。配る順はエンジンと同じ（あなた・ディーラーの表・あなた・ディーラーの裏）。
 * 戻り値は純収支（インシュランスは掛けない）
 */
export function bjRefHand(draw: () => number, bet: number, rules: BjRefRules = BJ_GAME_RULES): number {
  const p = [draw()];
  const d = [draw()];
  p.push(draw());
  d.push(draw());
  const up = d[0]!;
  const pNat = bjRefValue(p).total === 21;
  const dNat = bjRefValue(d).total === 21;
  // ピーク: ディーラーのブラックジャックはすぐ精算
  if (!rules.enhc && (up === 1 || up === 10) && dNat) return pNat ? 0 : -bet;
  if (pNat) return dNat ? 0 : Math.floor(bet * 2.5) - bet;
  const hs: { cards: number[]; bet: number; done: boolean; sur: boolean }[] = [{ cards: p, bet, done: false, sur: false }];
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i]!;
    if (bjRefValue(h.cards).total === 21) h.done = true;
    while (!h.done) {
      const a = bjBasic(h.cards, hs.length, up, hs.length === 1, rules);
      if (a === 'S') h.done = true;
      else if (a === 'H') {
        h.cards.push(draw());
        if (bjRefValue(h.cards).total >= 21) h.done = true;
      } else if (a === 'D') {
        h.bet *= 2;
        h.cards.push(draw());
        h.done = true;
      } else if (a === 'R') {
        h.sur = true;
        h.done = true;
      } else {
        const second = h.cards.pop()!;
        const nh = { cards: [second], bet: h.bet, done: false, sur: false };
        hs.splice(i + 1, 0, nh);
        h.cards.push(draw());
        nh.cards.push(draw());
        if (rules.splitAcesOneCard && h.cards[0] === 1) {
          h.done = true;
          nh.done = true;
        }
        for (const x of [h, nh]) if (bjRefValue(x.cards).total === 21) x.done = true;
      }
    }
  }
  // ヨーロッパ式: ディーラーのブラックジャックには、ダブル・スプリットの分も全部負け（サレンダーした手は半分）
  if (rules.enhc && dNat) return hs.reduce((r, h) => r + (h.sur ? Math.floor(h.bet / 2) - h.bet : -h.bet), 0);
  // 勝負の残っている手があればディーラーが引く（ソフト 17 で止まる）
  if (hs.some((h) => !h.sur && bjRefValue(h.cards).total <= 21)) {
    for (;;) {
      const v = bjRefValue(d);
      if (v.total < 17 || (rules.h17 && v.total === 17 && v.soft)) d.push(draw());
      else break;
    }
  }
  const dv = bjRefValue(d).total;
  let r = 0;
  for (const h of hs) {
    if (h.sur) {
      r += Math.floor(h.bet / 2) - h.bet;
      continue;
    }
    const v = bjRefValue(h.cards).total;
    if (v > 21) r -= h.bet;
    else if (dv > 21 || v > dv) r += h.bet;
    else if (v < dv) r -= h.bet;
  }
  return r;
}
