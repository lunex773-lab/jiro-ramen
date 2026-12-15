// 統合カジノ G10（2026-12-15）: 経済の試験。
// - ブラックジャック: エンジンを基本戦略で回した結果が、別に書いた参照実装（bj-reference.ts）と同じ山で 1 勝負ずつ一致する。
//   参照実装で 4 億回試した胴元の取り分は 0.49% ± 0.006%（scripts/bj-house-edge.mjs。2026-12-15 にネットの一般的な決まりにした。前の決まりは 0.12%）
// - 記録に入る収支（bjRoundResults・heHandResults）は、実際に動いたお金と同じ
// - スロット: 設定 4〜6 は機械割が 100% を超えるが、設定の重みで平均すると 3 機種とも 100% 未満
// - ポーカー: 胴元の取り分はない（寺銭なし）。でたらめに打ってもチップは増えも減りもしない
// ほかのゲームの厳密な期待値は各ゲームの試験にある（ルーレット 1/37・シックボー 216 通り・クラップス 36 通り・バカラ全通り・チンチロの寺銭・麻雀の合計 0）
import { describe, expect, it } from 'vitest';
import {
  BJ,
  SLOT,
  SLOT_MODELS,
  bjActionCost,
  bjApply,
  bjBetProblem,
  bjNewTable,
  bjPayoutsDone,
  bjPlaceBet,
  bjRoundResults,
  bjSit,
  bjTick,
  cardPoint,
  heAct,
  heAdd,
  heAddProblem,
  heHandResults,
  heNewTable,
  heOptions,
  heSit,
  heTick,
  newShoe,
  slotRtp,
  type BjAction,
  type SlotModelId,
} from '../src';
import { bjBasic, bjRefHand } from './bj-reference';

/** 種から決まる乱数（rand(n) は 0〜n-1） */
function seeded(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

// サレンダーはない（今の決まりでは基本戦略が R を返さない）
const ACT: Record<ReturnType<typeof bjBasic>, BjAction> = { H: 'hit', S: 'stand', D: 'double', P: 'split', R: 'stand' };

describe('経済（統合カジノ G10）', () => {
  it('ブラックジャック: エンジンを基本戦略で 6 万回。同じ山なら参照実装と 1 勝負ずつ同じ結果。記録の収支は動いたお金と同じ', () => {
    const rand = seeded(20261215);
    const BET = 10_000;
    const t = bjNewTable('bjE', 1000, rand);
    let now = 1_000_000;
    bjSit(t, 'p', 'P', now);
    bjTick(t, now, rand);
    const tally = { hands: 0, net: 0, splits: 0, splitAces: 0, doubles: 0, naturals: 0, dealerBJ: 0, insurance: 0 };
    for (let n = 0; n < 60_000; n++) {
      expect(t.phase).toBe('betting');
      // 配る前に山を見ておく（混ぜ直すならここで。エンジンが配るときに混ぜ直さないように）
      if (t.shoe.length < t.shoeSize * BJ.reshuffleAt) {
        t.shoe = newShoe(rand);
        t.shoeSize = t.shoe.length;
      }
      const snap = t.shoe.slice();
      expect(bjBetProblem(t, 'p', BET, 1e12)).toBeNull();
      bjPlaceBet(t, 'p', BET);
      let spent = BET;
      let back = 0;
      bjTick(t, now, rand);
      for (let guard = 0; t.phase !== 'settle'; guard++) {
        if (guard > 200) throw new Error(`進まない: ${t.phase}`);
        if (t.phase === 'insurance') {
          tally.insurance += 1;
          bjApply(t, 'p', 'noInsurance', now);
          continue;
        }
        if (t.phase === 'playing' && t.turn) {
          const s = t.seats[t.turn.seat]!;
          const h = s.hands[t.turn.hand]!;
          const b = bjBasic(h.cards.map(cardPoint), s.hands.length, cardPoint(t.dealer[0]!), s.hands.length === 1);
          expect(b).not.toBe('R');
          const a = ACT[b];
          const c = bjActionCost(t, 'p', a);
          if ('error' in c) throw new Error(`${a}: ${c.error}`);
          if (a === 'split') tally.splits += 1;
          if (a === 'split' && cardPoint(h.cards[0]!) === 1) tally.splitAces += 1;
          if (a === 'double') tally.doubles += 1;
          spent += c.cost;
          for (const m of bjApply(t, 'p', a, now)) back += m.amount;
          continue;
        }
        now += 1500;
        bjTick(t, now, rand);
      }
      back += t.payouts.reduce((a, p) => a + p.amount, 0);
      const net = back - spent;
      // 記録に入る収支は、動いたお金と同じ
      expect(bjRoundResults(t)).toEqual([{ pid: 'p', name: 'P', net }]);
      // 同じ山（後ろから引く）で参照実装
      const ref = bjRefHand(() => cardPoint(snap.pop()!), BET);
      if (ref !== net) throw new Error(`${n} 回目: エンジン ${net}・参照 ${ref}（あなた ${JSON.stringify(t.seats[0]!.hands.map((h) => h.cards.map(cardPoint)))}・ディーラー ${JSON.stringify(t.dealer.map(cardPoint))}）`);
      if (t.seats[0]!.hands[0]!.result === 'blackjack') tally.naturals += 1;
      if (t.dealer.length === 2 && t.dealer.map(cardPoint).sort().join() === '1,10') tally.dealerBJ += 1;
      bjPayoutsDone(t, t.payouts.map((p) => p.key));
      tally.hands += 1;
      tally.net += net;
      now += BJ.showSec * 1000 + 1;
      bjTick(t, now, rand);
    }
    // 全部の操作が出てきた（スプリット・A のスプリット・ダブル・インシュランスの時間・ナチュラル・ディーラーの BJ）
    for (const k of ['splits', 'splitAces', 'doubles', 'naturals', 'dealerBJ', 'insurance'] as const) expect(tally[k], k).toBeGreaterThan(100);
    // 6 万回の戻り（標準偏差 約 0.47%）。胴元の取り分 0.49% から大きく外れない
    const edge = -tally.net / tally.hands / BET;
    expect(Math.abs(edge - 0.0049)).toBeLessThan(0.025);
  }, 120_000);

  it('ブラックジャック: 参照実装で 200 万回（8 デッキ・25% で混ぜ直す）。胴元の取り分は 4 億回の測定（0.49%）と合う', () => {
    const rand = seeded(7);
    const BET = 2;
    let shoe: number[] = [];
    let net = 0;
    let net2 = 0;
    const N = 2_000_000;
    for (let i = 0; i < N; i++) {
      if (shoe.length < BJ.decks * 52 * BJ.reshuffleAt) shoe = newShoe(rand).map(cardPoint);
      const r = bjRefHand(() => shoe.pop()!, BET);
      net += r;
      net2 += r * r;
    }
    const mean = net / N / BET;
    const se = Math.sqrt(net2 / N / (BET * BET) - mean * mean) / Math.sqrt(N);
    expect(Math.abs(-mean - 0.0049)).toBeLessThan(4.5 * se);
  }, 60_000);

  it('スロット: 設定 4〜6 は 100% を超えるが（出る割合は 25%）、設定の重みで平均した機械割は 3 機種とも 100% 未満', () => {
    const w = SLOT.settingWeights;
    const sum = w.reduce((a, x) => a + x, 0);
    expect((w[3]! + w[4]! + w[5]!) / sum).toBeCloseTo(0.25, 9);
    for (const id of Object.keys(SLOT_MODELS) as SlotModelId[]) {
      const avg = w.reduce((a, x, i) => a + x * slotRtp(id, i + 1).total, 0) / sum;
      expect(avg, id).toBeLessThan(0.99);
      expect(avg, id).toBeGreaterThan(0.985);
    }
  });

  it('ポーカー: 胴元の取り分はない（寺銭なし）。でたらめに打っても、チップの合計は持ち込んだ額のまま、1 手の収支の合計は 0', () => {
    const rand = seeded(42);
    const t = heNewTable('pkE', 1000, 2000);
    let total = 0;
    for (let i = 0; i < 6; i++) {
      heSit(t, `p${i}`, `P${i}`, 100_000);
      total += 100_000;
    }
    let now = 1_000_000;
    let hands = 0;
    let counted = -1;
    let allins = 0;
    let folds = 0;
    for (let step = 0; step < 2_000_000 && hands < 1500; step++) {
      if (t.phase === 'waiting') {
        // 足りなくなった人は足す（持ち込みが増える）
        for (const s of t.seats) {
          if (s && s.stack < t.bb * 20 && heAddProblem(t, s.pid, 100_000) === null) {
            heAdd(t, s.pid, 100_000);
            total += 100_000;
          }
        }
        now += 1000;
        heTick(t, now, rand);
        continue;
      }
      if (t.phase === 'showdown') {
        if (counted !== t.hand) {
          counted = t.hand;
          hands += 1;
          const res = heHandResults(t);
          expect(res.reduce((a, r) => a + r.net, 0)).toBe(0);
          expect(t.seats.reduce((a, s) => a + (s?.stack ?? 0), 0)).toBe(total);
        }
        now += 1000;
        heTick(t, now, rand);
        continue;
      }
      const s = t.toAct !== null ? t.seats[t.toAct] : null;
      if (!s) {
        now += 250;
        heTick(t, now, rand);
        continue;
      }
      const o = heOptions(t, s.pid)!;
      const r = rand(100);
      let err: string | null;
      if (r < 15 && !o.canCheck) {
        err = heAct(t, s.pid, 'fold', now);
        folds += 1;
      } else if (r < 75) err = heAct(t, s.pid, o.canCheck ? 'check' : 'call', now);
      else if (r < 95 && o.canRaise && s.bet + s.stack > o.minTo) err = heAct(t, s.pid, 'raise', now, o.minTo + rand(Math.min(o.maxTo, s.bet + s.stack) - o.minTo + 1));
      else {
        err = heAct(t, s.pid, 'allin', now);
        if (!err) allins += 1;
      }
      if (err) expect(heAct(t, s.pid, o.canCheck ? 'check' : 'call', now)).toBeNull();
      // 手の途中も、出した分と手元の合計は変わらない（ショーダウンでは取った分が手元に入る）
      const ph: string = t.phase;
      if (ph !== 'showdown' && ph !== 'waiting') expect(t.seats.reduce((a, x) => a + (x ? x.stack + x.committed : 0), 0)).toBe(total);
    }
    expect(hands).toBe(1500);
    expect(allins).toBeGreaterThan(50);
    expect(folds).toBeGreaterThan(100);
  }, 120_000);
});
