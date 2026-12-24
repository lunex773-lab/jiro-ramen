// 高級カジノのバカラ（統合カジノ G6 2026-12-11）: 3 枚目の決まり・配当・8 デッキの全通りの厳密な確率と期待値・多数回の試し・
// 最低額（P/B ¥100万・タイ ¥10万・両賭けなし）・進行（20 秒・配る・絞り・全員開けたら次へ・3 枚目・精算・シューの入れ替え）・
// 取り消し・席を立つ・切れた人・止まったときの返金・罫線 5 種と予測
import { describe, expect, it } from 'vitest';
import {
  BC,
  bcAway,
  bcBankerDraws,
  bcBeadPlate,
  bcBetProblem,
  bcBigLens,
  bcBigRoad,
  bcClearBets,
  bcColumns,
  bcCounts,
  bcDecodeRoad,
  bcDerived,
  bcDraw,
  bcEncodeRoad,
  bcLayout,
  bcLayoutProblem,
  bcNewTable,
  bcOpen,
  bcPayout,
  bcPayoutsDone,
  bcPlaceBets,
  bcPredict,
  bcRefundBetting,
  bcReturn,
  bcHouse,
  bcRoundResults,
  bcSit,
  bcSqueezeSide,
  bcStand,
  bcThirds,
  bcTick,
  bcTotal,
  bcValue,
  bcView,
  bcWinner,
  newShoe,
  type BcBets,
  type BcResult,
  type BcTable,
  type Rand,
} from '../src';
import { houseMatches } from './helpers';

const MIN = 1_000_000;
const T0 = 1_000_000;

/** 点 v（0〜9）のカード（♠。0 は 10） */
const card = (v: number) => (v === 0 ? 9 : v - 1);

/** 決まった乱数（線形合同法） */
function lcg(seed: number): Rand {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}

function table(): BcTable {
  return bcNewTable('gbc1', MIN, lcg(1));
}

/** 次に配るカードを点で決める（P1・B1・P2・B2・P3・B3 の順。シューは末尾から引く） */
function stack(t: BcTable, values: number[]): void {
  t.shoe = [...newShoe(lcg(9), BC.decks).slice(0, 300), ...values.map(card).reverse()];
}

function bet(t: BcTable, pid: string, b: BcBets, now = T0): void {
  expect(bcBetProblem(t, pid, b)).toBeNull();
  bcPlaceBets(t, pid, b, now);
}

describe('バカラのカードと 3 枚目の決まり', () => {
  it('点: A は 1、2〜9 はそのまま、10・J・Q・K は 0。手の点は合計の 1 の位', () => {
    expect([0, 1, 8, 9, 10, 11, 12, 13, 22].map(bcValue)).toEqual([1, 2, 9, 0, 0, 0, 0, 1, 0]);
    expect(bcTotal([card(7), card(8)])).toBe(5);
    expect(bcTotal([card(0), card(9)])).toBe(9);
    expect(bcTotal([card(5), card(5), card(0)])).toBe(0);
  });

  it('バンカーが 3 枚目を引くか: 標準の表（プレイヤーが引かなければ 0〜5 で引く）', () => {
    // 行: バンカーの 2 枚の点 0〜7、列: プレイヤーの 3 枚目の点 0〜9（1 は引く・0 は引かない）
    const chart = [
      '1111111111',
      '1111111111',
      '1111111111',
      '1111111101',
      '0011111100',
      '0000111100',
      '0000001100',
      '0000000000',
    ];
    for (let bt = 0; bt <= 7; bt++) for (let x = 0; x <= 9; x++) expect(bcBankerDraws(bt, x), `${bt}/${x}`).toBe(chart[bt]![x] === '1');
    for (let bt = 0; bt <= 7; bt++) expect(bcBankerDraws(bt, null)).toBe(bt <= 5);
  });

  it('配る順は P・B・P・B。ナチュラル（8・9）ならどちらも引かない。プレイヤーは 0〜5 で引き 6・7 で止まる', () => {
    const deal = (vs: number[]) => {
      const q = vs.map(card);
      return bcDraw(() => q.shift()!);
    };
    // P 4+4=8 のナチュラル: B が 0 でも引かない
    expect(deal([4, 5, 4, 5])).toEqual({ player: [card(4), card(4)], banker: [card(5), card(5)] });
    // B 9 のナチュラル
    expect(deal([1, 4, 1, 5])).toEqual({ player: [card(1), card(1)], banker: [card(4), card(5)] });
    // P 6 で止まる → B 5 は引く
    const r1 = deal([3, 2, 3, 3, 7]);
    expect(r1.player).toHaveLength(2);
    expect(r1.banker).toEqual([card(2), card(3), card(7)]);
    // P 7 で止まる → B 6 は引かない
    expect(deal([3, 3, 4, 3]).banker).toHaveLength(2);
    // P 5 は引く（3 枚目 8）→ B 3 は 8 なので引かない
    const r2 = deal([2, 1, 3, 2, 8]);
    expect(r2.player).toEqual([card(2), card(3), card(8)]);
    expect(r2.banker).toHaveLength(2);
    // P 0 は引く（3 枚目 4）→ B 5 は 4 なので引く
    const r3 = deal([0, 2, 0, 3, 4, 9]);
    expect(r3.player).toHaveLength(3);
    expect(r3.banker).toEqual([card(2), card(3), card(9)]);
    // P 0+0+4=4・B 2+3+9=4 のタイ
    expect(bcWinner(r3.player, r3.banker)).toBe('T');
    expect(bcThirds(r3.player, r3.banker)).toBe(2);
  });
});

describe('配当（賭け金を含めて戻る額）', () => {
  it('プレイヤー 2 倍・バンカー 1.95 倍（5% の手数料。1 円未満は切り捨て）・タイ 9 倍。タイのときプレイヤー・バンカーは返す', () => {
    expect(bcReturn('player', MIN, 'P')).toBe(2 * MIN);
    expect(bcReturn('player', MIN, 'B')).toBe(0);
    expect(bcReturn('player', MIN, 'T')).toBe(MIN);
    expect(bcReturn('banker', MIN, 'B')).toBe(1_950_000);
    expect(bcReturn('banker', 1_000_001, 'B')).toBe(1_950_001);
    expect(bcReturn('banker', MIN, 'P')).toBe(0);
    expect(bcReturn('banker', MIN, 'T')).toBe(MIN);
    expect(bcReturn('tie', 100_000, 'T')).toBe(900_000);
    expect(bcReturn('tie', 100_000, 'B')).toBe(0);
    expect(bcPayout({ banker: 2 * MIN, tie: 200_000 }, 'T')).toBe(2 * MIN + 1_800_000);
    expect(bcPayout({ banker: 2 * MIN, tie: 200_000 }, 'B')).toBe(3_900_000);
    // 上限（1 か所 ¥10兆）でも安全な整数
    expect(Number.isSafeInteger(bcReturn('banker', BC.maxSpot, 'B'))).toBe(true);
    expect(Number.isSafeInteger(bcReturn('tie', BC.maxSpot, 'T'))).toBe(true);
  });

  it('8 デッキの全通りの厳密な確率: バンカー 45.86%・プレイヤー 44.62%・タイ 9.52%。胴元の取り分はバンカー 1.06%・プレイヤー 1.24%・タイ 14.36%', () => {
    // 点ごとの枚数（10・J・Q・K は 0 点で 128 枚、1〜9 点は 32 枚ずつ）。引いた札を抜きながら全部の並びを数える
    const cnt = Array.from({ length: 10 }, (_, v) => (v === 0 ? 16 : 4) * BC.decks);
    let left = 52 * BC.decks;
    const prob = { P: 0, B: 0, T: 0 };
    const take = (v: number) => {
      const w = cnt[v]! / left;
      cnt[v]! -= 1;
      left -= 1;
      return w;
    };
    const put = (v: number) => {
      cnt[v]! += 1;
      left += 1;
    };
    const finish = (w: number, p: number[], b: number[]) => {
      const pt = p.reduce((s, v) => s + v, 0) % 10;
      const bt = b.reduce((s, v) => s + v, 0) % 10;
      prob[pt > bt ? 'P' : bt > pt ? 'B' : 'T'] += w;
    };
    for (let p1 = 0; p1 < 10; p1++) {
      const w1 = take(p1);
      for (let b1 = 0; b1 < 10; b1++) {
        const w2 = w1 * take(b1);
        for (let p2 = 0; p2 < 10; p2++) {
          const w3 = w2 * take(p2);
          for (let b2 = 0; b2 < 10; b2++) {
            const w4 = w3 * take(b2);
            const pt = (p1 + p2) % 10;
            const bt = (b1 + b2) % 10;
            if (w4 > 0) {
              if (pt >= 8 || bt >= 8) finish(w4, [p1, p2], [b1, b2]);
              else if (pt <= 5) {
                for (let p3 = 0; p3 < 10; p3++) {
                  const w5 = w4 * take(p3);
                  if (bcBankerDraws(bt, p3)) {
                    for (let b3 = 0; b3 < 10; b3++) {
                      const w6 = w5 * take(b3);
                      finish(w6, [p1, p2, p3], [b1, b2, b3]);
                      put(b3);
                    }
                  } else finish(w5, [p1, p2, p3], [b1, b2]);
                  put(p3);
                }
              } else if (bcBankerDraws(bt, null)) {
                for (let b3 = 0; b3 < 10; b3++) {
                  const w5 = w4 * take(b3);
                  finish(w5, [p1, p2], [b1, b2, b3]);
                  put(b3);
                }
              } else finish(w4, [p1, p2], [b1, b2]);
            }
            put(b2);
          }
          put(p2);
        }
        put(b1);
      }
      put(p1);
    }
    expect(prob.P + prob.B + prob.T).toBeCloseTo(1, 10);
    // 広く知られた 8 デッキの値（小数 6 桁）
    expect(prob.B).toBeCloseTo(0.458597, 5);
    expect(prob.P).toBeCloseTo(0.446247, 5);
    expect(prob.T).toBeCloseTo(0.095156, 5);
    // 1 賭けて戻る額の期待値（配当の関数で）
    const ev = (spot: 'player' | 'banker' | 'tie') => prob.P * bcReturn(spot, 10_000, 'P') / 10_000 + prob.B * bcReturn(spot, 10_000, 'B') / 10_000 + prob.T * bcReturn(spot, 10_000, 'T') / 10_000;
    expect(1 - ev('banker')).toBeCloseTo(0.010579, 5);
    expect(1 - ev('player')).toBeCloseTo(0.012351, 5);
    expect(1 - ev('tie')).toBeCloseTo(0.143596, 5);
  });

  it('多数回の試し（決まった乱数・本物のシュー 8 デッキで 20 万回）: 勝ちの割合は全通りの確率に近い', () => {
    const rand = lcg(2026);
    let shoe = newShoe(rand, BC.decks);
    const n = { P: 0, B: 0, T: 0 };
    const N = 200_000;
    for (let i = 0; i < N; i++) {
      if (shoe.length < BC.cutCards) shoe = newShoe(rand, BC.decks);
      const h = bcDraw(() => shoe.pop()!);
      n[bcWinner(h.player, h.banker)] += 1;
    }
    expect(n.B / N).toBeGreaterThan(0.4586 - 0.004);
    expect(n.B / N).toBeLessThan(0.4586 + 0.004);
    expect(n.P / N).toBeGreaterThan(0.4462 - 0.004);
    expect(n.P / N).toBeLessThan(0.4462 + 0.004);
    expect(n.T / N).toBeGreaterThan(0.0952 - 0.003);
    expect(n.T / N).toBeLessThan(0.0952 + 0.003);
  });
});

describe('最低額と賭けの形（オーナーの回答 2026-12-11）', () => {
  it('プレイヤー・バンカーは ¥1,000,000 から、タイは ¥100,000 から（タイだけでも賭けられる）。上限は通信の決まりの 1 か所 ¥10兆', () => {
    expect(bcLayoutProblem({ player: MIN }, MIN)).toBeNull();
    expect(bcLayoutProblem({ banker: 5 * MIN, tie: 100_000 }, MIN)).toBeNull();
    expect(bcLayoutProblem({ tie: 100_000 }, MIN)).toBeNull();
    expect(bcLayoutProblem({ player: 999_999 }, MIN)).toBe('プレイヤーは ¥1,000,000 からです');
    expect(bcLayoutProblem({ banker: 500_000 }, MIN)).toBe('バンカーは ¥1,000,000 からです');
    expect(bcLayoutProblem({ tie: 99_999 }, MIN)).toBe('タイは ¥100,000 からです');
    expect(bcLayoutProblem({ player: BC.maxSpot }, MIN)).toBeNull();
    expect(bcLayoutProblem({ player: BC.maxSpot + 1 }, MIN)).toBe('賭け金が正しくありません');
    expect(bcLayoutProblem({ player: 1.5 * MIN }, MIN)).toBeNull();
    expect(bcLayoutProblem({ player: 1_000_000.5 }, MIN)).toBe('賭け金が正しくありません');
    expect(bcLayoutProblem({}, MIN)).toBe('賭けがありません');
    expect(bcLayoutProblem({ pair: MIN } as BcBets, MIN)).toBe('賭けられない所です');
  });

  it('同じ勝負でプレイヤーとバンカーの両方には賭けられない（足して送るときも、今の賭けと合わせて確かめる）', () => {
    expect(bcLayoutProblem({ player: MIN, banker: MIN }, MIN)).toBe('プレイヤーとバンカーの両方には賭けられません');
    const t = table();
    bcSit(t, 'a', 'A');
    bet(t, 'a', { player: MIN });
    expect(bcBetProblem(t, 'a', { banker: MIN })).toBe('プレイヤーとバンカーの両方には賭けられません');
    // 同じ側には足せる。タイは ¥10万から足せる
    expect(bcBetProblem(t, 'a', { player: 100_000 })).toBeNull();
    expect(bcBetProblem(t, 'a', { tie: 100_000 })).toBeNull();
    expect(bcBetProblem(t, 'b', { tie: 100_000 })).toBe('席に座っていません');
  });

  it('絞る側: 賭けた側（タイだけなら両方）。賭けていなければ見るだけ', () => {
    expect(bcSqueezeSide({ player: MIN, tie: 100_000 })).toBe('player');
    expect(bcSqueezeSide({ banker: MIN })).toBe('banker');
    expect(bcSqueezeSide({ tie: 100_000 })).toBe('both');
    expect(bcSqueezeSide({})).toBeNull();
    expect(bcSqueezeSide(null)).toBeNull();
  });
});

describe('バカラの進行', () => {
  it('座ると賭け → 最初の賭けから 20 秒で締め切って配る → 2 枚ずつ見せて絞る（10 秒）→ 3 枚目（1 枚 6 秒）→ 精算 → 6 秒見せて次の賭け', () => {
    const t = table();
    expect(t.phase).toBe('idle');
    // 新しいシュー: 最初の 1 枚をめくって、その数だけ捨てた
    expect(t.shoeNo).toBe(1);
    expect(t.burn).not.toBeNull();
    expect(t.shoe.length).toBe(416 - 1 - t.burn!.n);
    bcSit(t, 'a', 'A');
    bcSit(t, 'b', 'B');
    expect(t.phase).toBe('betting');
    expect(bcTick(t, T0 + 600_000, lcg(0))).toBe(false);
    // P 0+0=0 は引く（3 枚目 4）、B 2+3=5 は 4 なので引く（9）→ P 4・B 4 のタイ
    stack(t, [0, 2, 0, 3, 4, 9]);
    bet(t, 'a', { player: MIN, tie: 100_000 }, T0);
    expect(t.deadline).toBe(T0 + BC.betSec * 1000);
    expect(bcTick(t, T0 + 19_999, lcg(0))).toBe(false);
    expect(bcTick(t, T0 + 20_000, lcg(0))).toBe(true);
    expect(t.phase).toBe('deal');
    expect(t.round).toBe(1);
    // 端末には 2 枚ずつだけ見せる（3 枚目はまだ）
    const v1 = bcView(t);
    expect(v1.player).toEqual([card(0), card(0)]);
    expect(v1.banker).toEqual([card(2), card(3)]);
    expect(v1.winner).toBeNull();
    expect(bcBetProblem(t, 'b', { banker: MIN })).toContain('今は賭けられません');
    // 配って 10 秒絞って次へ（3 枚目が 2 枚 → 1.2 秒配って 12 秒）
    const t1 = T0 + 20_000 + BC.dealMs + BC.squeezeSec * 1000;
    expect(bcTick(t, t1 - 1, lcg(0))).toBe(false);
    expect(bcTick(t, t1, lcg(0))).toBe(true);
    expect(t.phase).toBe('third');
    expect(t.deadline).toBe(t1 + BC.thirdDealMs + 2 * BC.thirdSec * 1000);
    expect(bcView(t).player).toHaveLength(3);
    expect(bcView(t).banker).toHaveLength(3);
    expect(bcTick(t, t.deadline, lcg(0))).toBe(true);
    expect(t.phase).toBe('settle');
    expect(t.winner).toBe('T');
    // タイ: プレイヤーは返し、タイは 9 倍
    expect(t.payouts).toEqual([{ key: 'bc:gbc1:1:a:pay', pid: 'a', amount: MIN + 900_000, memo: expect.stringContaining('タイ') }]);
    expect(houseMatches(bcHouse(t), bcRoundResults(t))).toBe(true);
    expect(bcRoundResults(t)).toEqual([{ pid: 'a', name: 'A', net: 800_000 }]);
    expect(t.roads).toBe('T44');
    // 配当を入れ終わるまで次へ進まない
    const end = t.deadline;
    expect(bcTick(t, end, lcg(0))).toBe(false);
    bcPayoutsDone(t, ['bc:gbc1:1:a:pay']);
    expect(bcTick(t, end, lcg(0))).toBe(true);
    expect(t.phase).toBe('betting');
    expect(bcView(t).player).toEqual([]);
    expect(bcView(t).roads).toBe('T44');
  });

  it('賭けた人が全員開けたら、時間を待たずに次へ（配る動きのあと）。切れている人・賭けていない人は待たない。合図は今の段階だけ', () => {
    const t = table();
    bcSit(t, 'a', 'A');
    bcSit(t, 'b', 'B');
    bcSit(t, 'c', 'C');
    bcSit(t, 'd', 'D');
    bcAway(t, 'c', true, T0);
    // P 2+3=5 は引く（3 枚目 6）、B 3+3=6 は 6 なので引く（1）→ P 1・B 7
    stack(t, [2, 3, 3, 3, 6, 1]);
    bet(t, 'a', { banker: MIN });
    bet(t, 'c', { player: MIN });
    // d は賭けない（賭けていない人が残っていても締め切りは 20 秒）
    expect(bcTick(t, T0 + 1, lcg(0))).toBe(false);
    bet(t, 'b', { tie: 100_000 });
    expect(bcTick(t, T0 + 2, lcg(0))).toBe(false);
    expect(bcTick(t, T0 + 20_000, lcg(0))).toBe(true);
    const at = T0 + 20_000;
    expect(t.phase).toBe('deal');
    // 段階の違う合図・賭けていない人の合図は無視する
    expect(bcOpen(t, 'a', 2)).toBe(false);
    expect(bcOpen(t, 'd', 1)).toBe(false);
    expect(bcOpen(t, 'a', 1)).toBe(true);
    expect(bcOpen(t, 'a', 1)).toBe(false);
    expect(bcTick(t, at + BC.dealMs, lcg(0))).toBe(false);
    expect(bcOpen(t, 'b', 1)).toBe(true);
    // 配る動きの間は進めない
    expect(bcTick(t, at + BC.dealMs - 1, lcg(0))).toBe(false);
    expect(bcTick(t, at + BC.dealMs, lcg(0))).toBe(true);
    expect(t.phase).toBe('third');
    const at2 = at + BC.dealMs;
    expect(bcOpen(t, 'a', 2)).toBe(true);
    expect(bcOpen(t, 'b', 2)).toBe(true);
    expect(bcTick(t, at2 + BC.thirdDealMs - 1, lcg(0))).toBe(false);
    expect(bcTick(t, at2 + BC.thirdDealMs, lcg(0))).toBe(true);
    expect(t.phase).toBe('settle');
    expect(t.winner).toBe('B');
    // バンカー 1.95 倍。切れた人の賭けもそのまま勝負する
    expect(t.payouts).toEqual([{ key: 'bc:gbc1:1:a:pay', pid: 'a', amount: 1_950_000, memo: expect.stringContaining('バンカー') }]);
    expect(houseMatches(bcHouse(t), bcRoundResults(t))).toBe(true);
    expect(bcRoundResults(t)).toEqual([
      { pid: 'a', name: 'A', net: 950_000 },
      { pid: 'b', name: 'B', net: -100_000 },
      { pid: 'c', name: 'C', net: -MIN },
    ]);
    expect(t.roads).toBe('B17');
  });

  it('ナチュラルや 3 枚目のない勝負は、絞りのあとすぐ精算する。席の全員が賭けたら 20 秒を待たずに配る', () => {
    const t = table();
    bcSit(t, 'a', 'A');
    stack(t, [4, 5, 4, 5]);
    bet(t, 'a', { player: 3 * MIN });
    expect(bcTick(t, T0 + 1, lcg(0))).toBe(true);
    expect(t.phase).toBe('deal');
    bcOpen(t, 'a', 1);
    expect(bcTick(t, T0 + 1 + BC.dealMs, lcg(0))).toBe(true);
    expect(t.phase).toBe('settle');
    expect(t.winner).toBe('P');
    expect(t.payouts[0]!.amount).toBe(6 * MIN);
  });

  it('締め切りの前の取り消し: 払った分を全部返し、だれも賭けていなければ締め切りの時計を止める', () => {
    const t = table();
    bcSit(t, 'a', 'A');
    bcSit(t, 'b', 'B');
    bet(t, 'a', { banker: MIN }, T0);
    bet(t, 'a', { banker: MIN, tie: 100_000 }, T0 + 1000);
    expect(t.seats[0]!.bets).toEqual({ banker: 2 * MIN, tie: 100_000 });
    expect(t.deadline).toBe(T0 + 20_000);
    const m = bcClearBets(t, 'a', 'u1');
    expect(m).toEqual({ key: 'bc:gbc1:0:a:back:u1', pid: 'a', amount: 2_100_000, memo: expect.any(String) });
    expect(t.payouts).toEqual([m]);
    expect(t.deadline).toBe(0);
    expect(bcClearBets(t, 'b', 'u2')).toBeNull();
  });

  it('席を立つ: 賭けの段階なら返してすぐ立つ。配った・絞っている間は、その勝負の終わりで立つ（配当は受け取る）', () => {
    const t = table();
    bcSit(t, 'a', 'A');
    bcSit(t, 'b', 'B');
    bet(t, 'a', { player: MIN });
    bcStand(t, 'a', 'u1');
    expect(t.seats[0]).toBeNull();
    expect(t.payouts.map((p) => p.amount)).toEqual([MIN]);
    t.payouts = [];
    expect(t.deadline).toBe(0);
    stack(t, [4, 5, 4, 5]);
    bet(t, 'b', { player: MIN });
    bcTick(t, T0 + 1, lcg(0));
    expect(t.phase).toBe('deal');
    bcStand(t, 'b', 'u2');
    expect(t.seats[1]!.leaving).toBe(true);
    expect(bcBetProblem(t, 'b', { player: MIN })).not.toBeNull();
    bcTick(t, t.deadline, lcg(0));
    expect(t.phase).toBe('settle');
    expect(t.payouts[0]!.amount).toBe(2 * MIN);
    bcPayoutsDone(t, [t.payouts[0]!.key]);
    bcTick(t, t.deadline, lcg(0));
    expect(t.seats.every((s) => s === null)).toBe(true);
    expect(t.phase).toBe('idle');
    // 満席は 4 人
    for (const p of ['a', 'b', 'c', 'd']) expect(bcSit(t, p, p)).toHaveProperty('seat');
    expect(bcSit(t, 'e', 'E')).toEqual({ error: '満席です（4人まで）' });
  });

  it('切れた人: 60 秒戻らなければ勝負の終わりで席を立つ。だれも賭けていない間も、切れたままの人は立たせる', () => {
    const t = table();
    bcSit(t, 'a', 'A');
    bcSit(t, 'b', 'B');
    bcAway(t, 'b', true, T0);
    expect(bcTick(t, T0 + 59_999, lcg(0))).toBe(false);
    expect(bcTick(t, T0 + 60_000, lcg(0))).toBe(true);
    expect(t.seats[1]).toBeNull();
    expect(t.phase).toBe('betting');
  });

  it('シューの残りが少なくなったら、その勝負のあとでシューを替える（混ぜる 5 秒・罫線は新しく・最初の 1 枚の数だけ捨てる）', () => {
    const t = table();
    bcSit(t, 'a', 'A');
    stack(t, [4, 5, 4, 5]);
    t.shoe = t.shoe.slice(-(BC.cutCards + 3));
    t.roads = 'P75B68';
    bet(t, 'a', { banker: MIN });
    bcTick(t, T0 + 1, lcg(0));
    bcTick(t, t.deadline, lcg(0));
    expect(t.phase).toBe('settle');
    expect(t.roads).toBe('P75B68P80');
    bcPayoutsDone(t, t.payouts.map((p) => p.key));
    const end = t.deadline;
    expect(bcTick(t, end, lcg(5))).toBe(true);
    expect(t.phase).toBe('shuffle');
    expect(t.shoeNo).toBe(2);
    expect(t.roads).toBe('');
    expect(t.shoe.length).toBe(416 - 1 - t.burn!.n);
    expect(bcBetProblem(t, 'a', { banker: MIN })).toContain('今は賭けられません');
    expect(bcTick(t, end + BC.shuffleMs - 1, lcg(0))).toBe(false);
    expect(bcTick(t, end + BC.shuffleMs, lcg(0))).toBe(true);
    expect(t.phase).toBe('betting');
  });

  it('締め切りの前にサーバーが止まったら全額返す。配ったあとの勝負は、決まったカードのまま続ける', () => {
    const t = table();
    bcSit(t, 'a', 'A');
    bcSit(t, 'b', 'B');
    bet(t, 'a', { player: MIN, tie: 100_000 });
    const back = bcRefundBetting(t, 'r1');
    expect(back).toEqual([{ key: 'bc:gbc1:0:a:refund:r1', pid: 'a', amount: 1_100_000, memo: expect.any(String) }]);
    expect(t.seats[0]!.staked).toBe(0);
    bet(t, 'a', { player: MIN });
    bet(t, 'b', { banker: MIN });
    bcTick(t, T0 + 1, lcg(0));
    expect(t.phase).toBe('deal');
    expect(bcRefundBetting(t, 'r2')).toEqual([]);
    expect(t.player.length).toBeGreaterThanOrEqual(2);
  });
});

describe('罫線（5 種と予測）', () => {
  const rs = (s: string): BcResult[] => [...s].map((w) => ({ w: w as 'P' | 'B' | 'T', p: 0, b: 0 }));

  it('記録は 1 勝負 3 文字（勝ち・P の点・B の点）で送る', () => {
    const list: BcResult[] = [
      { w: 'P', p: 7, b: 5 },
      { w: 'T', p: 4, b: 4 },
    ];
    expect(bcEncodeRoad(list)).toBe('P75T44');
    expect(bcDecodeRoad('P75T44')).toEqual(list);
    expect(bcCounts(bcDecodeRoad('P75T44B09B18'))).toEqual({ B: 2, P: 1, T: 1 });
  });

  it('珠盤路: 上から下へ 6 段、左から右へ（タイも 1 マス）', () => {
    const pl = bcBeadPlate(rs('BBPTPPB'));
    expect(pl.map((c) => [c.x, c.y, c.v.w])).toEqual([
      [0, 0, 'B'],
      [0, 1, 'B'],
      [0, 2, 'P'],
      [0, 3, 'T'],
      [0, 4, 'P'],
      [0, 5, 'P'],
      [1, 0, 'B'],
    ]);
  });

  it('大路: 同じ側が続く間は下へ、変わったら右の列へ。タイは直前のマスに数え、最初のタイは最初のマスに数える', () => {
    const { cols, leadTies } = bcBigRoad(rs('TBTTBPTP'));
    expect(leadTies).toBe(0);
    expect(cols.map((c) => c.map((x) => `${x.w}${x.ties}`))).toEqual([['B3', 'B0'], ['P1', 'P0']]);
    expect(bcBigRoad(rs('TT')).leadTies).toBe(2);
  });

  it('ドラゴンテール: 6 段を超える・下がふさがっているときは右へ曲がり、残りは右へ並べる', () => {
    const { cols } = bcBigRoad(rs('BBBBBBBBPPPBBBBBB'));
    const pl = bcLayout(cols).map((c) => `${c.x},${c.y}`);
    expect(pl).toEqual([
      '0,0', '0,1', '0,2', '0,3', '0,4', '0,5', '1,5', '2,5',
      '1,0', '1,1', '1,2',
      // 3 列目は (2,5) が前のテールでふさがっているので 5 段目で右へ
      '2,0', '2,1', '2,2', '2,3', '2,4', '3,4',
    ]);
  });

  it('大眼仔・小路・曱甴路: 大路の列の形から赤・青。始まる所は 2・3・4 列目', () => {
    const r = rs('BBPPPBPPBBBB');
    expect(bcBigLens(r)).toEqual([2, 3, 1, 2, 4]);
    expect(bcDerived([2, 3, 1, 2, 4], 1).join('')).toBe('RUUUUURUR');
    expect(bcDerived([2, 3, 1, 2, 4], 2).join('')).toBe('URUURR');
    expect(bcDerived([2, 3, 1, 2, 4], 3).join('')).toBe('RRRRU');
    // 1 列だけ・2 列目の 1 段目まででは、大眼仔はまだ付かない
    expect(bcDerived([3], 1)).toEqual([]);
    expect(bcDerived([3, 1], 1)).toEqual([]);
    // 2 列目の 2 段目: 1 列目にその段があれば赤、ちょうど止まっていれば青
    expect(bcDerived([3, 2], 1)).toEqual(['R']);
    expect(bcDerived([1, 2], 1)).toEqual(['U']);
    // 列にまとめる
    expect(bcColumns(['R', 'U', 'U', 'R'])).toEqual([['R'], ['U', 'U'], ['R']]);
  });

  it('予測: 次がバンカー・プレイヤーだったら、3 つの罫線にそれぞれ何色が付くか（まだ付かない罫線は null）', () => {
    const r = rs('BBPPPBPPBBBB');
    expect(bcPredict(r, 'B')).toEqual(['R', 'R', 'R']);
    expect(bcPredict(r, 'P')).toEqual(['U', 'U', 'U']);
    expect(bcPredict(rs('B'), 'P')).toEqual([null, null, null]);
    expect(bcPredict(rs('BP'), 'P')).toEqual(['U', null, null]);
    // 予測と、実際にその結果が出たときの最後の色は同じ
    for (const next of ['P', 'B'] as const) {
      const after = bcBigLens([...r, { w: next, p: 0, b: 0 }]);
      expect(bcPredict(r, next)).toEqual([1, 2, 3].map((k) => bcDerived(after, k).at(-1) ?? null));
    }
  });
});
