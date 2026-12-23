// ニム零式の画面の計算（nim-logic.ts。2026-12-23）: 席の向き・上乗せの範囲・ツケの分け方・時間・抽選の光・音・言葉。
// 様子は core の本物の決まりで作る
import { describe, expect, it } from 'vitest';
import { NZ, nzBet, nzCharged, nzCharges, nzGameRecord, nzNewTable, nzPayoutsDone, nzPlay, nzPrepared, nzSit, nzStand, nzTick, nzView, type NzAct, type NzTable, type NzView } from '@jiro/core';
import { SFX_IDS } from '../src/audio/casino-synth';
import { bgmSpaceFor } from '../src/audio/bgm/engine';
import { DISTANT_OK } from '../src/underground/casino-cues';
import { nzClock, nzCues, nzEndText, nzFitRaise, nzGameNets, nzInLottery, nzIntroLeft, nzLoses, nzLotteryAt, nzMyTurn, nzOutcome, nzPlace, nzRaiseRange, nzRunning, nzSplit, nzSums, nzTense, nzYen } from '../src/underground/nim-logic';

const M = 1_000_000;
const NOW = 1_800_000_000_000;
const rand = (() => {
  let a = 7;
  return (n: number) => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return Math.floor((a / 4294967296) * n);
  };
})();

/** 4 人・u1 は席 0。1 ラウンド目の最初の人は席 0。u1 の所持金 5,000 万・いちばん小さい上限は 1 億 */
class G {
  t: NzTable = nzNewTable('gnz1');
  now = NOW;
  constructor(hands = [[1, 3, 0, 2], [3, 1, 2, 2], [2, 2, 1, 0], [3, 0, 3, 1]]) {
    for (const p of ['u1', 'u2', 'u3', 'u4']) nzSit(this.t, p, p, 900 * M, NOW);
    this.tick();
    this.deal(hands, 0);
  }
  tick(): this {
    this.now = Math.max(this.now, this.t.deadline);
    nzTick(this.t, this.now, rand, () => 'm1');
    return this;
  }
  deal(hands: number[][], first = -1): this {
    nzPayoutsDone(this.t, this.t.payouts.map((p) => p.key));
    if (first >= 0) this.t.first = first;
    nzPrepared(this.t, ['u1', 'u2', 'u3', 'u4'].map((pid, i) => ({ pid, limit: i === 2 ? 100 * M + 500_000 : 900 * M, cash: i === 0 ? 50 * M : 900 * M })), this.now, rand);
    hands.forEach((h, i) => (this.t.seats[i]!.hand = this.t.seats[i]!.hand.map((c, k) => ({ p: c.p, v: h[k]! }))));
    return this;
  }
  bet(a: NzAct, to?: number): this {
    expect(nzBet(this.t, this.t.seats[this.t.turn]!.pid, a, to, this.t.seq, this.now)).toBeNull();
    return this;
  }
  charge(): this {
    nzCharged(this.t, nzCharges(this.t).map((c) => ({ pid: c.pid, paid: c.amount, owed: 0 })), this.now);
    return this;
  }
  play(v: number): this {
    const s = this.t.seats[this.t.turn]!;
    expect(nzPlay(this.t, s.pid, s.hand.find((c) => c.v === v)!.p, this.t.seq, this.now)).toBeNull();
    return this;
  }
  v(pid: string | null = 'u1'): NzView {
    return nzView(this.t, pid, this.now);
  }
}

describe('ニム零式の画面の計算', () => {
  it('席の向き: 自分がいつも手前。次の番の人が左どなりに来る。観戦は席 0 が手前', () => {
    const g = new G();
    expect([0, 1, 2, 3].map((i) => nzPlace(g.v('u1'), i))).toEqual([0, 1, 2, 3]);
    expect([0, 1, 2, 3].map((i) => nzPlace(g.v('u3'), i))).toEqual([2, 3, 0, 1]);
    expect([0, 1, 2, 3].map((i) => nzPlace(g.v(null), i))).toEqual([0, 1, 2, 3]);
  });

  it('上乗せ: 今の額の 1 単位上から、残っている全員が払える額まで。丸めても範囲を出ない。番でない人・回数を使い切ったときは出せない', () => {
    const g = new G().tick();
    const v = g.v();
    expect(v.phase).toBe('bet');
    expect(nzMyTurn(v)).toBe(true);
    // いちばん小さい上限は 1 億 50 万 → 単位に切り捨てて 1 億
    expect(nzRaiseRange(v)).toEqual({ min: 11 * M, max: 100 * M });
    expect(nzFitRaise(v, 0)).toBe(11 * M);
    expect(nzFitRaise(v, 45_600_000)).toBe(45 * M);
    expect(nzFitRaise(v, 5_000 * M)).toBe(100 * M);
    expect(nzFitRaise(v, Number.NaN)).toBe(11 * M);
    expect(nzRaiseRange(g.v('u2'))).toBeNull();
    g.t.raises = NZ.raises;
    expect(nzRaiseRange(g.v())).toBeNull();
    // 画面が出す額は、どれも core が受け付ける
    g.t.raises = 0;
    g.bet('raise', nzFitRaise(g.v(), 100 * M));
    expect(g.t.top).toBe(100 * M);
  });

  it('所持金を超える分だけがツケになる', () => {
    const v = new G().tick().v();
    expect(nzSplit(v, 40 * M)).toEqual({ cash: 40 * M, tsuke: 0 });
    expect(nzSplit(v, 70 * M)).toEqual({ cash: 50 * M, tsuke: 20 * M });
  });

  it('時間: 確定の演出（3 秒）のあとに番の 30 秒が始まる。抽選は 1 ラウンド目のはじめだけ', () => {
    const g = new G();
    expect(nzInLottery(g.v(), g.now)).toBe(true);
    expect(nzInLottery(g.v(), g.now + NZ.lotteryMs)).toBe(false);
    g.tick().bet('call').bet('call').bet('call').bet('call');
    expect(g.v().phase).toBe('closing');
    expect(nzClock(g.v(), g.now)).toBeNull();
    g.charge();
    const v = g.v();
    expect(nzIntroLeft(v, g.now)).toBe(NZ.introMs);
    expect(nzClock(v, g.now)).toEqual({ left: NZ.turnMs, total: NZ.turnMs });
    expect(nzClock(v, g.now + NZ.introMs + 10_000)).toEqual({ left: NZ.turnMs - 10_000, total: NZ.turnMs });
    g.now += NZ.introMs;
    expect(nzIntroLeft(v, g.now)).toBe(0);
    g.play(1);
    expect(nzIntroLeft(g.v(), g.now)).toBe(0);
    expect(nzClock(g.v(), g.now)).toEqual({ left: NZ.turnMs, total: NZ.turnMs });
  });

  it('抽選の光は、だれが選ばれても最後にその人で止まる', () => {
    for (const first of [0, 1, 2, 3]) {
      const seen = new Set<number>();
      let last = { seat: -1, done: false };
      for (let t = 0; t <= NZ.lotteryMs; t += 50) {
        last = nzLotteryAt([0, 1, 2, 3], first, t);
        seen.add(last.seat);
      }
      expect(last).toEqual({ seat: first, done: true });
      expect(seen.size).toBe(4);
    }
    expect(nzLotteryAt([], 2, 100)).toEqual({ seat: 2, done: true });
  });

  it('合計と敗北の境目: 9 までは安全、10 から敗北。8 から張りつめる', () => {
    expect(nzSums([{ v: 1 }, { v: 3 }, { v: 0 }, { v: 2 }])).toEqual([1, 4, 4, 6]);
    expect([0, 1, 2, 3].map((n) => nzLoses({ total: 8 }, n))).toEqual([false, false, true, true]);
    const g = new G().tick().bet('call').bet('call').bet('fold').bet('call').charge();
    g.play(1).play(3).play(3);
    expect([g.v().total, nzTense(g.v())]).toEqual([7, false]);
    g.play(2);
    expect([g.v().total, nzTense(g.v())]).toEqual([9, true]);
  });

  it('音: 数え上げの音は出した数だけ高くなっていき、0 は別の音。8・9 で張りつめ、10 以上で崩れる。鳴らす名前はどれも本当にある', () => {
    const g = new G();
    const all: string[] = [];
    let p = g.v();
    const step = (f: () => unknown) => {
      f();
      const v = g.v();
      const c = nzCues(p, v);
      p = v;
      all.push(...c.map((x) => x.id));
      return c;
    };
    step(() => g.tick());
    expect(step(() => g.bet('raise', 30 * M)).map((x) => x.id)).toEqual(['chips', 'spRaise']);
    expect(step(() => g.bet('call')).map((x) => x.id)).toEqual(['chip', 'knock']);
    expect(step(() => g.bet('fold')).map((x) => x.id)).toEqual(['fold']);
    step(() => g.bet('call'));
    expect(step(() => g.charge()).map((x) => x.id)).toEqual(['nzLock', 'nzTurn']);
    expect(step(() => g.play(1)).filter((x) => x.id === 'nzCount')).toHaveLength(1);
    const three = step(() => g.play(3)).filter((x) => x.id === 'nzCount');
    expect(three).toHaveLength(3);
    expect(three.map((x) => x.rate!)).toEqual([...three.map((x) => x.rate!)].sort((a, b) => a - b));
    step(() => g.play(3));
    expect(step(() => g.play(0)).map((x) => x.id)).toEqual(['nzPlace', 'nzZero']);
    expect(step(() => g.play(2)).map((x) => x.id)).toContain('nzTense');
    const fall = step(() => g.play(3));
    expect(fall.find((x) => x.id === 'nzFall')?.say).toBe('合計 12。敗北です');
    expect(step(() => g.tick()).map((x) => x.id)).toEqual(['pot', 'spWin']);
    for (const id of all) expect(SFX_IDS as readonly string[], id).toContain(id);
    // 様子が変わらなければ鳴らない。はじめて見た台・別の台では、これまでの分をまとめて鳴らさない
    expect(nzCues(p, p)).toEqual([]);
    expect(nzCues(null, p)).toEqual([]);
    expect(nzCues({ ...p, id: 'x' }, p)).toEqual([]);
    // 遠くの台からも聞こえるのは、札を置く音まで
    expect(DISTANT_OK.has('nzPlace')).toBe(true);
    expect(DISTANT_OK.has('nzFall')).toBe(false);
  });

  it('結果の言葉: 敗北・勝利・FOLD・引き分け・残り 1 人', () => {
    const name = (s: number) => `席${s}`;
    const g = new G().tick().bet('call').bet('call').bet('fold').bet('call').charge();
    for (const n of [1, 3, 3, 0, 2, 3]) g.play(n);
    g.tick();
    const r = g.v().result!;
    expect(nzEndText(r, name)).toBe('席3 が合計 12 で敗北');
    expect(r.rows.map((x) => nzOutcome(r, x).text)).toEqual(['勝利', '勝利', 'FOLD', '敗北']);
    expect(nzEndText({ end: 'draw', loser: -1, total: 9 }, name)).toBe('合計 9・引き分け');
    const base = { seat: 1, sat: false, out: false, fold: false, win: false };
    expect(nzOutcome({ end: 'draw', loser: -1 }, base).k).toBe('draw');
    expect(nzOutcome({ end: 'bust', loser: 0 }, { ...base, sat: true }).k).toBe('sat');
    expect(nzOutcome({ end: 'void', loser: -1 }, base).k).toBe('void');
    // 対局の途中か（席を立っても席が残る）・履歴の増減は、4 人の合計が 0
    expect(nzRunning(g.v())).toBe(true);
    g.tick().deal([[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
    nzStand(g.t, 'u2', g.now);
    for (let i = 0; i < 40 && g.t.phase !== 'final'; i++) {
      if (g.t.phase === 'closing') g.charge();
      else if (g.t.phase === 'prep') g.deal([[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
      else g.tick();
    }
    expect(nzRunning(g.v())).toBe(false);
    const nets = nzGameNets(nzGameRecord(g.t, g.now)!);
    expect(nets).toHaveLength(4);
    expect(nets.reduce((a, b) => a + b, 0)).toBe(0);
    expect(nets).toEqual(g.v().totals.map((x) => x.net));
  });

  it('額の短い書き方は、実際より多く見せない。曲はこの台の曲', () => {
    expect([0, 9_999, 10_000_000, 95_000_000, 265_000_000, 300_000_000, 12_345_678_901].map(nzYen)).toEqual(['¥0', '¥9,999', '¥1,000万', '¥9,500万', '¥2億6,500万', '¥3億', '¥123億4,567万']);
    expect(nzYen(-13_333_333)).toBe('−¥1,333万');
    expect(bgmSpaceFor('grand', 'nimzero')).toBe('nim');
  });
});
