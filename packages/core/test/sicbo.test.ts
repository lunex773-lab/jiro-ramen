// 高級カジノのシックボー（統合カジノ G7 2026-12-15）: 賭ける所・配当（マカオの代表的な表＋奇数・偶数）・216 通りの厳密な期待値・
// 最低額（どの賭けも 1 か所 ¥100万 から）・進行（最初の賭けから 20 秒・全員でただちに）・取り消し・席を立つ・切れた人・止まったときの返金
import { describe, expect, it } from 'vitest';
import {
  SB,
  SB_SPOTS,
  SB_TOTAL_MULT,
  sbAway,
  sbBetProblem,
  sbClearBets,
  sbDescribe,
  sbLayoutProblem,
  sbNewTable,
  sbPayout,
  sbPayoutsDone,
  sbPlaceBets,
  sbRefundBetting,
  sbReturn,
  sbRoundResults,
  stakeHouse,
  sbSit,
  sbStand,
  sbTick,
  sbView,
  sbWinningSpots,
  type Rand,
  type SbBets,
  type SbDice,
  type SbTable,
} from '../src';
import { houseMatches } from './helpers';

const MIN = 1_000_000;
const T0 = 1_000_000;

/** 決めた出目を出す乱数（3 回呼ばれる。どれも 6 面） */
const dice = (a: number, b: number, c: number): Rand => {
  const q = [a, b, c];
  return (k) => {
    expect(k).toBe(6);
    const v = q.shift();
    // 振らないはずの所で呼ばれたら、ここで分かる
    expect(v).toBeDefined();
    return v! - 1;
  };
};
/** 呼ばれないはずの乱数 */
const none: Rand = () => {
  throw new Error('振らないはず');
};

function table(): SbTable {
  return sbNewTable('gsb1', MIN);
}

/** 賭けを決まりどおりに置く（払ったことにして） */
function bet(t: SbTable, pid: string, b: SbBets, now = T0): void {
  expect(sbBetProblem(t, pid, b)).toBeNull();
  sbPlaceBets(t, pid, b, now);
}

/** 216 通りの出目 */
const ALL: SbDice[] = [];
for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) ALL.push([a, b, c]);

describe('シックボーの賭ける所と配当', () => {
  it('賭ける所は 52: 大小 2・奇偶 2・合計 14（4〜17）・ゾロ目の指定 6・どれかのゾロ目 1・ペア 6・2 つの目の組み合わせ 15・1 つの目 6', () => {
    expect(SB_SPOTS.size).toBe(52);
    const by = (k: string) => [...SB_SPOTS.values()].filter((s) => s.kind === k).length;
    expect([by('bigsmall'), by('oddeven'), by('total'), by('triple'), by('anytriple'), by('double'), by('combo'), by('single')]).toEqual([2, 2, 14, 6, 1, 6, 15, 6]);
    expect(SB_SPOTS.has('t3')).toBe(false);
    expect(SB_SPOTS.has('t18')).toBe(false);
    expect(SB_SPOTS.get('c16')!.nums).toEqual([1, 6]);
    expect(SB_SPOTS.has('c11')).toBe(false);
  });

  it('配当表（賭け金を含めて戻る額。オーナーの回答 2026-12-15）: 大小・奇偶 2 倍、合計 61/31/18/13/9/7 倍、ゾロ目の指定 181 倍、どれかのゾロ目 31 倍、ペア 11 倍、組み合わせ 6 倍', () => {
    expect(SB_TOTAL_MULT).toEqual({ 4: 61, 5: 31, 6: 18, 7: 13, 8: 9, 9: 7, 10: 7, 11: 7, 12: 7, 13: 9, 14: 13, 15: 18, 16: 31, 17: 61 });
    for (const id of ['big', 'small', 'odd', 'even']) expect(SB_SPOTS.get(id)!.mult).toBe(2);
    for (let n = 1; n <= 6; n++) {
      expect(SB_SPOTS.get(`tr${n}`)!.mult).toBe(181);
      expect(SB_SPOTS.get(`d${n}`)!.mult).toBe(11);
    }
    expect(SB_SPOTS.get('tra')!.mult).toBe(31);
    expect(SB_SPOTS.get('c25')!.mult).toBe(6);
  });

  it('大・小・奇数・偶数: 合計で決まり、ゾロ目は負け', () => {
    expect(sbReturn('big', [5, 6, 6])).toBe(2);
    expect(sbReturn('big', [4, 3, 3])).toBe(0); // 10 は小
    expect(sbReturn('small', [4, 3, 3])).toBe(2);
    expect(sbReturn('big', [4, 4, 4])).toBe(0); // 12 でもゾロ目は負け
    expect(sbReturn('small', [2, 2, 2])).toBe(0);
    expect(sbReturn('odd', [1, 2, 4])).toBe(2);
    expect(sbReturn('even', [1, 2, 4])).toBe(0);
    expect(sbReturn('odd', [3, 3, 3])).toBe(0); // 9 でもゾロ目は負け
    expect(sbReturn('even', [6, 6, 6])).toBe(0);
  });

  it('合計・ゾロ目・ペア・組み合わせ・1 つの目（1 個 2 倍・2 個 3 倍・3 個 4 倍）', () => {
    expect(sbReturn('t4', [1, 1, 2])).toBe(61);
    expect(sbReturn('t10', [1, 4, 5])).toBe(7);
    expect(sbReturn('t10', [1, 4, 6])).toBe(0);
    expect(sbReturn('t3', [1, 1, 1])).toBe(0); // 3 と 18 の合計はない
    expect(sbReturn('tr5', [5, 5, 5])).toBe(181);
    expect(sbReturn('tr5', [5, 5, 4])).toBe(0);
    expect(sbReturn('tra', [2, 2, 2])).toBe(31);
    expect(sbReturn('tra', [2, 2, 3])).toBe(0);
    expect(sbReturn('d2', [2, 3, 2])).toBe(11);
    expect(sbReturn('d2', [2, 2, 2])).toBe(11); // ゾロ目でもペアは当たり
    expect(sbReturn('d2', [2, 3, 4])).toBe(0);
    expect(sbReturn('c34', [4, 1, 3])).toBe(6);
    expect(sbReturn('c34', [4, 4, 3])).toBe(6); // 1 回だけ払う
    expect(sbReturn('c34', [4, 4, 4])).toBe(0);
    expect(sbReturn('s6', [6, 1, 2])).toBe(2);
    expect(sbReturn('s6', [6, 1, 6])).toBe(3);
    expect(sbReturn('s6', [6, 6, 6])).toBe(4);
    expect(sbReturn('s6', [1, 2, 3])).toBe(0);
    expect(sbReturn('nope', [1, 2, 3])).toBe(0);
  });

  it('216 通りの厳密な期待値（戻りの合計）: 大小・奇偶 210・合計 183/186/180/195/189/175/189・ゾロ目の指定 181・どれかのゾロ目 186・ペア 176・組み合わせ 180・1 つの目 199', () => {
    const back = (id: string) => ALL.reduce((a, d) => a + sbReturn(id, d), 0);
    const want: Record<string, number> = { big: 210, small: 210, odd: 210, even: 210, tra: 186 };
    const totals: Record<number, number> = { 4: 183, 5: 186, 6: 180, 7: 195, 8: 189, 9: 175, 10: 189 };
    for (let n = 4; n <= 17; n++) want[`t${n}`] = totals[Math.min(n, 21 - n)]!;
    for (let n = 1; n <= 6; n++) {
      want[`tr${n}`] = 181;
      want[`d${n}`] = 176;
      want[`s${n}`] = 199;
    }
    for (let a = 1; a <= 6; a++) for (let b = a + 1; b <= 6; b++) want[`c${a}${b}`] = 180;
    expect(Object.keys(want)).toHaveLength(52);
    for (const id of SB_SPOTS.keys()) expect(back(id), id).toBe(want[id]);
    // どの賭けも胴元が有利（戻りは 216 より少ない）。いちばん有利なのは大小・奇偶（2.78%）、いちばん不利なのは合計 9・12（18.98%）
    const edge = (id: string) => 1 - back(id) / 216;
    for (const id of SB_SPOTS.keys()) expect(back(id), id).toBeLessThan(216);
    expect(edge('big')).toBeCloseTo(6 / 216, 10);
    expect(edge('s3')).toBeCloseTo(17 / 216, 10);
    expect(edge('t9')).toBeCloseTo(41 / 216, 10);
  });

  it('いくつも賭けた形の戻りは、所ごとの戻りの足し算。当たる所の一覧（盤で光らせる）は戻りのある所', () => {
    const b: SbBets = { big: MIN, odd: 2 * MIN, t11: MIN, d5: MIN, c56: MIN, s5: 3 * MIN, tra: MIN };
    // 5・5・1: 合計 11（大・奇数）・5 のペア・5 が 2 個・組み合わせ 5-6 は外れ
    expect(sbPayout(b, [5, 5, 1])).toBe(MIN * 2 + 2 * MIN * 2 + MIN * 7 + MIN * 11 + 3 * MIN * 3);
    expect(sbWinningSpots([5, 5, 1]).sort()).toEqual(['big', 'c15', 'd5', 'odd', 's1', 's5', 't11'].sort());
    // ゾロ目: 大小・奇偶は光らない
    expect(sbWinningSpots([3, 3, 3]).sort()).toEqual(['d3', 's3', 't9', 'tr3', 'tra'].sort());
    expect(sbDescribe([3, 3, 3])).toBe('3 のゾロ目（合計 9）');
    expect(sbDescribe([6, 5, 1])).toBe('大・偶数（合計 12）');
    expect(sbDescribe([1, 2, 4])).toBe('小・奇数（合計 7）');
  });

  it('1 回の出目で戻る倍率は、全部の所に 1 ずつ賭けても 245 まで（2 か 5 のゾロ目）（1 か所 ¥10兆 でも安全な整数に収まる）', () => {
    let max = 0;
    for (const d of ALL) max = Math.max(max, [...SB_SPOTS.keys()].reduce((a, id) => a + sbReturn(id, d), 0));
    expect(max).toBe(245);
    expect(max * SB.maxSpot).toBeLessThan(Number.MAX_SAFE_INTEGER);
  });

  it('多数回の試し（決まった乱数で 21.6 万回）: 還元率は 216 通りの計算に近く、どの目もほぼ同じ回数', () => {
    let x = 777;
    const rand = () => {
      x = (x + 0x6d2b79f5) | 0;
      let r = Math.imul(x ^ (x >>> 15), 1 | x);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return Math.floor((((r ^ (r >>> 14)) >>> 0) / 4294967296) * 6) + 1;
    };
    const b: SbBets = { small: MIN, even: MIN, t8: MIN, d1: MIN, c26: MIN, s4: MIN };
    const exact = ALL.reduce((a, d) => a + sbPayout(b, d), 0) / (216 * 6 * MIN);
    const counts = new Array<number>(7).fill(0);
    let back = 0;
    const N = 216_000;
    for (let i = 0; i < N; i++) {
      const d: SbDice = [rand(), rand(), rand()];
      for (const v of d) counts[v]!++;
      back += sbPayout(b, d);
    }
    expect(Math.abs(back / (6 * MIN * N) - exact)).toBeLessThan(0.01);
    for (let v = 1; v <= 6; v++) expect(Math.abs(counts[v]! - N / 2) / (N / 2)).toBeLessThan(0.02);
  });
});

describe('最低額（オーナーの回答 2026-12-15: どの賭けも 1 か所 ¥100万 から）', () => {
  it('どの所も 1 か所ごとに台の最低額から。上限はない（通信の決まりの 1 か所 ¥10兆 まで）', () => {
    expect(sbLayoutProblem({ big: MIN }, MIN)).toBeNull();
    expect(sbLayoutProblem({ tr6: MIN, s1: MIN, c12: MIN }, MIN)).toBeNull();
    expect(sbLayoutProblem({ big: MIN, tr6: 999_999 }, MIN)).toContain('6 のゾロ目は ¥1,000,000 から');
    expect(sbLayoutProblem({ t4: 500_000 }, MIN)).toContain('¥1,000,000 から');
    expect(sbLayoutProblem({ big: SB.maxSpot }, MIN)).toBeNull();
    expect(sbLayoutProblem({ big: SB.maxSpot + 1 }, MIN)).toContain('正しくありません');
    expect(sbLayoutProblem({}, MIN)).toContain('賭けがありません');
    expect(sbLayoutProblem({ big: 0 }, MIN)).toContain('正しくありません');
    expect(sbLayoutProblem({ big: 1.5e6 + 0.5 }, MIN)).toContain('正しくありません');
    expect(sbLayoutProblem({ t3: MIN }, MIN)).toContain('賭けられない所');
  });

  it('足して送るときは、今の賭けと合わせた形で確かめる。合わせて ¥10兆 を超える所は断る', () => {
    const t = table();
    sbSit(t, 'a', 'A');
    bet(t, 'a', { big: MIN });
    // 2 回目に同じ所へ少額を足すのは、合わせて最低額以上なので通る
    expect(sbBetProblem(t, 'a', { big: 100_000 })).toBeNull();
    // 新しい所は 1 か所で最低額から
    expect(sbBetProblem(t, 'a', { s1: 100_000 })).toContain('¥1,000,000 から');
    expect(sbBetProblem(t, 'a', { big: SB.maxSpot })).toContain('超えています');
    expect(sbBetProblem(t, 'a', {})).toContain('賭けがありません');
    expect(sbBetProblem(t, 'a', { x: MIN })).toContain('賭けられない所');
    expect(sbBetProblem(t, 'z', { big: MIN })).toContain('席に座っていません');
  });
});

describe('シックボーの進行', () => {
  it('座るまで待つ → 座ると賭け（締め切りなし）→ 最初の賭けから 20 秒で締め切り → 5 秒振る → 精算 → 7 秒見せて次の賭け', () => {
    const t = table();
    expect(t.phase).toBe('idle');
    expect(sbSit(t, 'a', 'A')).toEqual({ seat: 0 });
    expect(sbSit(t, 'b', 'B')).toEqual({ seat: 1 });
    expect(t.phase).toBe('betting');
    expect(t.deadline).toBe(0);
    // だれも賭けていなければ、いつまでも締め切らない（台の様子を配り直さない）
    expect(sbTick(t, T0 + 600_000, none)).toBe(false);
    bet(t, 'a', { big: MIN }, T0);
    expect(t.deadline).toBe(T0 + SB.betSec * 1000);
    expect(sbTick(t, T0 + 19_999, none)).toBe(false);
    expect(sbTick(t, T0 + 20_000, dice(2, 3, 4))).toBe(true);
    expect(t.phase).toBe('rolling');
    expect(t.round).toBe(1);
    expect(t.dice).toEqual([2, 3, 4]);
    expect(sbView(t).dice).toEqual([2, 3, 4]);
    // 締め切ったあとは賭けられない
    expect(sbBetProblem(t, 'b', { big: MIN })).toContain('今は賭けられません');
    expect(sbTick(t, T0 + 20_000 + SB.rollMs - 1, none)).toBe(false);
    expect(sbTick(t, T0 + 20_000 + SB.rollMs, none)).toBe(true);
    expect(t.phase).toBe('settle');
    expect(t.history).toEqual([[2, 3, 4]]);
    // 合計 9 は小: 大は負け
    expect(t.payouts).toEqual([]);
    expect(t.seats[0]!.payout).toBe(0);
    expect(houseMatches(stakeHouse(t), sbRoundResults(t))).toBe(true);
    expect(sbRoundResults(t)).toEqual([{ pid: 'a', name: 'A', net: -MIN }]);
    expect(t.log[0]).toContain('−¥1,000,000');
    const showEnd = T0 + 20_000 + SB.rollMs + SB.showSec * 1000;
    expect(sbTick(t, showEnd - 1, none)).toBe(false);
    expect(sbTick(t, showEnd, none)).toBe(true);
    expect(t.phase).toBe('betting');
    expect(t.deadline).toBe(0);
    expect(t.seats[0]!.bets).toEqual({});
    expect(t.seats[0]!.staked).toBe(0);
    expect(sbView(t).dice).toBeNull();
    expect(sbView(t).history).toEqual([[2, 3, 4]]);
  });

  it('席の全員が賭けたら、20 秒を待たずにすぐ締め切る（切れている人は待たない）。配当を入れ終わるまで次に進まない', () => {
    const t = table();
    sbSit(t, 'a', 'A');
    sbSit(t, 'b', 'B');
    sbSit(t, 'c', 'C');
    sbAway(t, 'c', true, T0);
    bet(t, 'a', { tr6: MIN });
    expect(sbTick(t, T0 + 1, none)).toBe(false);
    bet(t, 'b', { big: MIN, even: 2 * MIN });
    expect(sbTick(t, T0 + 2, dice(6, 6, 6))).toBe(true);
    expect(t.phase).toBe('rolling');
    sbTick(t, T0 + 2 + SB.rollMs, none);
    // 6 のゾロ目: A は 181 倍、B の大・偶数はゾロ目で負け
    expect(t.payouts).toEqual([{ key: 'sb:gsb1:1:a:pay', pid: 'a', amount: 181 * MIN, memo: expect.stringContaining('6・6・6（6 のゾロ目（合計 18）') }]);
    expect(houseMatches(stakeHouse(t), sbRoundResults(t))).toBe(true);
    expect(sbRoundResults(t)).toEqual([
      { pid: 'a', name: 'A', net: 180 * MIN },
      { pid: 'b', name: 'B', net: -3 * MIN },
    ]);
    expect(sbTick(t, T0 + 60_000, none)).toBe(false);
    sbPayoutsDone(t, ['sb:gsb1:1:a:pay']);
    expect(sbTick(t, T0 + 60_000, none)).toBe(true);
    expect(t.phase).toBe('betting');
  });

  it('1 人の配当は 1 回にまとめる（いくつ当たっても会社のお金は 1 回だけ動かす）', () => {
    const t = table();
    sbSit(t, 'a', 'A');
    bet(t, 'a', { small: MIN, odd: MIN, t5: MIN, d1: MIN, c13: MIN, s1: MIN, s3: MIN, big: MIN });
    sbTick(t, T0, dice(1, 3, 1));
    sbTick(t, T0 + SB.rollMs, none);
    const want = MIN * (2 + 2 + 31 + 11 + 6 + 3 + 2);
    expect(t.payouts).toHaveLength(1);
    expect(t.payouts[0]!.amount).toBe(want);
    expect(t.seats[0]!.payout).toBe(want);
    expect(houseMatches(stakeHouse(t), sbRoundResults(t))).toBe(true);
    expect(sbRoundResults(t)[0]!.net).toBe(want - 8 * MIN);
  });

  it('締め切りの前の取り消し: 払った分を全部返す指示を積み、だれも賭けていなければ締め切りの時計を止める', () => {
    const t = table();
    sbSit(t, 'a', 'A');
    sbSit(t, 'b', 'B');
    bet(t, 'a', { big: MIN }, T0);
    bet(t, 'a', { s4: 2 * MIN }, T0 + 1000);
    expect(t.seats[0]!.staked).toBe(3 * MIN);
    // 時計は最初の賭けから
    expect(t.deadline).toBe(T0 + 20_000);
    const m = sbClearBets(t, 'a', 'u1');
    expect(m).toEqual({ key: 'sb:gsb1:0:a:back:u1', pid: 'a', amount: 3 * MIN, memo: expect.any(String) });
    expect(t.payouts).toEqual([m]);
    expect(t.seats[0]!.bets).toEqual({});
    expect(t.seats[0]!.done).toBe(false);
    expect(t.deadline).toBe(0);
    expect(sbClearBets(t, 'b', 'u2')).toBeNull();
  });

  it('席を立つ: 賭けの段階なら賭け金を返してすぐ立つ。振っている間は、その勝負の終わりで立つ（配当は受け取る）', () => {
    const t = table();
    sbSit(t, 'a', 'A');
    sbSit(t, 'b', 'B');
    bet(t, 'a', { big: MIN });
    sbStand(t, 'a', 'u1');
    expect(t.seats[0]).toBeNull();
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['a', MIN]]);
    expect(t.deadline).toBe(0);
    sbPayoutsDone(t, [t.payouts[0]!.key]);
    expect(sbSit(t, 'a', 'A')).toEqual({ seat: 0 });
    bet(t, 'a', { big: MIN });
    bet(t, 'b', { small: MIN });
    sbTick(t, T0, dice(6, 5, 4));
    expect(t.phase).toBe('rolling');
    sbStand(t, 'a', 'u2');
    expect(t.seats[0]!.leaving).toBe(true);
    expect(sbBetProblem(t, 'a', { big: MIN })).not.toBeNull();
    sbTick(t, T0 + SB.rollMs, none);
    // 15 は大: A の勝ち
    expect(t.payouts).toEqual([expect.objectContaining({ pid: 'a', amount: 2 * MIN })]);
    sbPayoutsDone(t, [t.payouts[0]!.key]);
    sbTick(t, T0 + SB.rollMs + SB.showSec * 1000, none);
    expect(t.seats[0]).toBeNull();
    expect(t.seats[1]!.pid).toBe('b');
    expect(t.phase).toBe('betting');
  });

  it('満席は 4 人。座っている人がまた座ると同じ席', () => {
    const t = table();
    for (const p of ['a', 'b', 'c', 'd']) expect('seat' in sbSit(t, p, p)).toBe(true);
    expect(sbSit(t, 'e', 'E')).toEqual({ error: expect.stringContaining('満席') });
    expect(sbSit(t, 'a', 'A')).toEqual({ seat: 0 });
  });

  it('切れた人: 賭けはそのまま勝負する。60 秒戻らなければ勝負の終わりで席を立つ。だれも賭けていない間も、切れたままの人は立たせる', () => {
    const t = table();
    sbSit(t, 'a', 'A');
    sbSit(t, 'b', 'B');
    bet(t, 'a', { s5: MIN });
    sbAway(t, 'a', true, T0);
    // 切れた人は賭けたので、b を待つ（20 秒で締め切る）
    sbTick(t, T0 + 20_000, dice(5, 5, 2));
    expect(t.phase).toBe('rolling');
    sbTick(t, T0 + 30_000, none);
    expect(t.payouts[0]).toEqual(expect.objectContaining({ pid: 'a', amount: 3 * MIN }));
    sbPayoutsDone(t, [t.payouts[0]!.key]);
    sbTick(t, T0 + 61_000, none);
    expect(t.seats[0]).toBeNull();
    expect(t.phase).toBe('betting');
    sbAway(t, 'b', true, T0 + 62_000);
    expect(sbTick(t, T0 + 100_000, none)).toBe(false);
    expect(sbTick(t, T0 + 122_000, none)).toBe(true);
    expect(t.seats.every((s) => s === null)).toBe(true);
    expect(t.phase).toBe('idle');
  });

  it('サーバーが止まったとき: 締め切りの前の賭けはすべて返す。振っている勝負は出目が決まっているので、そのまま精算する', () => {
    const t = table();
    sbSit(t, 'a', 'A');
    sbSit(t, 'b', 'B');
    bet(t, 'a', { big: MIN });
    const back = sbRefundBetting(t, 'r1');
    expect(back).toEqual([{ key: 'sb:gsb1:0:a:refund:r1', pid: 'a', amount: MIN, memo: expect.any(String) }]);
    expect(t.seats[0]!.staked).toBe(0);
    expect(t.deadline).toBe(0);
    bet(t, 'a', { odd: MIN });
    bet(t, 'b', { odd: MIN });
    sbTick(t, T0, dice(1, 1, 3));
    expect(sbRefundBetting(t, 'r2')).toEqual([]);
    expect(t.phase).toBe('rolling');
    sbTick(t, T0 + SB.rollMs, none);
    expect(t.payouts.map((p) => p.amount)).toEqual([2 * MIN, 2 * MIN]);
  });

  it('画面に出す形: 出目は振っている間と精算の間だけ。履歴は新しい順に 24 個まで', () => {
    const t = table();
    sbSit(t, 'a', 'A');
    let now = T0;
    for (let i = 0; i < 30; i++) {
      bet(t, 'a', { big: MIN }, now);
      sbTick(t, now, dice((i % 6) + 1, 2, 3));
      expect(sbView(t).phase).toBe('rolling');
      now += SB.rollMs;
      sbTick(t, now, none);
      sbPayoutsDone(
        t,
        t.payouts.map((p) => p.key),
      );
      now += SB.showSec * 1000;
      sbTick(t, now, none);
    }
    const v = sbView(t);
    expect(v.game).toBe('sicbo');
    expect(v.history).toHaveLength(SB.history);
    expect(v.history[0]).toEqual([(29 % 6) + 1, 2, 3]);
    expect(v.dice).toBeNull();
    expect(v.seats[0]).toEqual({ pid: 'a', name: 'A', bets: {}, staked: 0, done: false, payout: null, away: false, leaving: false });
    // 画面の形は台の中身と別物（書き換えても台は変わらない）
    v.history[0]![0] = 99;
    expect(t.history[0]![0]).not.toBe(99);
  });
});
