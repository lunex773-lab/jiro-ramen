// 高級カジノのルーレット（統合カジノ G5 2026-12-11）: ホイールの並び・賭ける所・配当・37 通りの厳密な期待値（どの賭けも 1/37）・
// 最低額の数え方（本物のカジノと同じ）・進行（最初の賭けから 20 秒・全員でただちに）・取り消し・席を立つ・切れた人・止まったときの返金
import { describe, expect, it } from 'vitest';
import {
  RL,
  RL_SPOTS,
  RL_WHEEL,
  rlAway,
  rlBetProblem,
  rlClearBets,
  rlColor,
  rlLayoutProblem,
  rlNewTable,
  rlPayout,
  rlPayoutsDone,
  rlPlaceBets,
  rlRefundBetting,
  rlReturn,
  rlRoundResults,
  stakeHouse,
  rlSit,
  rlStand,
  rlTick,
  rlView,
  type Rand,
  type RlBets,
  type RlTable,
} from '../src';
import { houseMatches } from './helpers';

const MIN = 1_000_000;
const T0 = 1_000_000;

/** 決めた数字を出す乱数 */
const fixed =
  (n: number): Rand =>
  (k) => {
    expect(k).toBe(37);
    return n;
  };

function table(): RlTable {
  return rlNewTable('grl1', MIN);
}

/** 賭けを決まりどおりに置く（払ったことにして） */
function bet(t: RlTable, pid: string, b: RlBets, now = T0): void {
  expect(rlBetProblem(t, pid, b)).toBeNull();
  rlPlaceBets(t, pid, b, now);
}

describe('ルーレットの盤とホイール', () => {
  it('ヨーロピアンのホイール: 0〜36 が 1 つずつ、0 は緑・赤 18・黒 18 で、ホイールの上で赤と黒が交互に並ぶ', () => {
    expect(RL_WHEEL).toHaveLength(37);
    expect([...RL_WHEEL].sort((a, b) => a - b)).toEqual(Array.from({ length: 37 }, (_, i) => i));
    expect(RL_WHEEL[0]).toBe(0);
    const reds = RL_WHEEL.filter((n) => rlColor(n) === 'red');
    expect(reds).toHaveLength(18);
    expect(RL_WHEEL.filter((n) => rlColor(n) === 'black')).toHaveLength(18);
    expect(rlColor(0)).toBe('green');
    for (let i = 1; i < 36; i++) expect(rlColor(RL_WHEEL[i]!)).not.toBe(rlColor(RL_WHEEL[i + 1]!));
  });

  it('賭ける所: 1 目 37・2 目 60・3 目 12（ストリート）+2（0-1-2・0-2-3）・4 目 22（コーナー）+1（0-1-2-3）・6 目 11・ダズン 3・カラム 3・2 倍 6', () => {
    const count = (f: (s: { kind: string; nums: readonly number[]; inside: boolean }) => boolean) => [...RL_SPOTS.values()].filter(f).length;
    expect(count((s) => s.kind === 'straight')).toBe(37);
    expect(count((s) => s.kind === 'split')).toBe(60);
    expect(count((s) => s.kind === 'street')).toBe(12);
    expect(count((s) => s.kind === 'trio')).toBe(2);
    expect(count((s) => s.kind === 'corner')).toBe(22);
    expect(count((s) => s.kind === 'four')).toBe(1);
    expect(count((s) => s.kind === 'line')).toBe(11);
    expect(count((s) => s.kind === 'dozen')).toBe(3);
    expect(count((s) => s.kind === 'column')).toBe(3);
    expect(count((s) => s.kind === 'even')).toBe(6);
    expect(count((s) => s.inside)).toBe(145);
    expect(RL_SPOTS.size).toBe(157);
    // 2 目は盤の上で隣り合う数字だけ（同じ列の隣・隣の列・0 と 1/2/3）
    for (const s of RL_SPOTS.values()) {
      if (s.kind !== 'split') continue;
      const [a, b] = s.nums as [number, number];
      if (a === 0) expect([1, 2, 3]).toContain(b);
      else expect(b - a === 3 || (b - a === 1 && a % 3 !== 0)).toBe(true);
    }
    // 外側には 0 が入らない
    for (const s of RL_SPOTS.values()) if (!s.inside) expect(s.nums).not.toContain(0);
  });

  it('配当（賭け金を含む）: 1 目 36・2 目 18・3 目 12・4 目 9・6 目 6・ダズン/カラム 3・赤黒など 2 倍。0-1-2・0-2-3 は 12 倍、0-1-2-3 は 9 倍', () => {
    const mult = (id: string) => RL_SPOTS.get(id)!.mult;
    expect(mult('17')).toBe(36);
    expect(mult('0')).toBe(36);
    expect(mult('17-20')).toBe(18);
    expect(mult('0-2')).toBe(18);
    expect(mult('16-17-18')).toBe(12);
    expect(mult('0-1-2')).toBe(12);
    expect(mult('0-2-3')).toBe(12);
    expect(mult('17-18-20-21')).toBe(9);
    expect(mult('0-1-2-3')).toBe(9);
    expect(mult('31-32-33-34-35-36')).toBe(6);
    for (const id of ['d1', 'd2', 'd3', 'c1', 'c2', 'c3']) expect(mult(id)).toBe(3);
    for (const id of ['red', 'black', 'odd', 'even', 'low', 'high']) expect(mult(id)).toBe(2);
    // 0 が出たら外側は負け（ラ・パルタージュはない）
    for (const s of RL_SPOTS.values()) if (!s.inside) expect(rlReturn(s.id, 0)).toBe(0);
    expect(rlReturn('red', 1)).toBe(2);
    expect(rlReturn('red', 2)).toBe(0);
    expect(rlReturn('c1', 34)).toBe(3);
    expect(rlReturn('c3', 36)).toBe(3);
    expect(rlReturn('low', 18)).toBe(2);
    expect(rlReturn('high', 18)).toBe(0);
  });

  it('37 通りの厳密な期待値: どの賭け（157 か所すべて）も、37 通りの戻りの合計がちょうど 36（還元 36/37・胴元の取り分 1/37 = 2.7%）', () => {
    for (const s of RL_SPOTS.values()) {
      let sum = 0;
      let hits = 0;
      for (let n = 0; n <= 36; n++) {
        const r = rlReturn(s.id, n);
        sum += r;
        if (r > 0) hits++;
      }
      expect(sum, s.id).toBe(36);
      expect(hits, s.id).toBe(s.nums.length);
      expect(Number.isInteger(s.mult), s.id).toBe(true);
    }
  });

  it('いくつも賭けた形も、37 通りの戻りの合計は賭け金の合計 × 36（組み合わせても胴元の取り分は 1/37 のまま）', () => {
    const layouts: RlBets[] = [
      { '17': 100_000, '17-20': 200_000, '16-17-19-20': 700_000, red: 1_000_000, d2: 3_000_000 },
      { '0': 500_000, '0-1-2-3': 500_000, '0-2-3': 1_000_000, c3: 1_000_000, odd: 2_000_000, high: 5_000_000 },
      Object.fromEntries([...RL_SPOTS.values()].map((s) => [s.id, s.inside ? 100_000 : MIN])),
    ];
    for (const b of layouts) {
      let sum = 0;
      for (let n = 0; n <= 36; n++) sum += rlPayout(b, n);
      const staked = Object.values(b).reduce((a, v) => a + v, 0);
      expect(sum).toBe(staked * 36);
    }
  });

  it('多数回の試し（決まった乱数で 37 万回）: 還元率は 36/37 に近い（どの数字もほぼ同じ回数）', () => {
    // 決まった乱数（mulberry32。毎回同じ結果になるように）
    let x = 12345;
    const rand = () => {
      x = (x + 0x6d2b79f5) | 0;
      let r = Math.imul(x ^ (x >>> 15), 1 | x);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return Math.floor((((r ^ (r >>> 14)) >>> 0) / 4294967296) * 37);
    };
    const counts = new Array<number>(37).fill(0);
    const b: RlBets = { '7': 100_000, '8-11': 100_000, '25-26-27': 100_000, '1-2-4-5': 100_000, '13-14-15-16-17-18': 600_000, red: MIN, c2: MIN };
    const staked = Object.values(b).reduce((a, v) => a + v, 0);
    let back = 0;
    const N = 370_000;
    for (let i = 0; i < N; i++) {
      const n = rand();
      counts[n]!++;
      back += rlPayout(b, n);
    }
    const rate = back / (staked * N);
    expect(Math.abs(rate - 36 / 37)).toBeLessThan(0.01);
    for (const c of counts) expect(Math.abs(c - N / 37) / (N / 37)).toBeLessThan(0.05);
  });
});

describe('最低額の数え方（本物のカジノと同じ。台の最低 ¥1,000,000）', () => {
  it('内側: 1 か所は ¥100,000 から、合計 ¥1,000,000 から', () => {
    expect(rlLayoutProblem({ '17': 1_000_000 }, MIN)).toBeNull();
    expect(rlLayoutProblem(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`${i + 1}`, 100_000])), MIN)).toBeNull();
    expect(rlLayoutProblem({ '17': 99_999, '18': 901_000 }, MIN)).toContain('¥100,000');
    expect(rlLayoutProblem({ '17': 500_000 }, MIN)).toContain('合計 ¥1,000,000');
    expect(rlLayoutProblem({ '17': 500_000, '0-1-2': 500_000 }, MIN)).toBeNull();
  });

  it('外側: 1 か所ごとに ¥1,000,000 から（内側の合計には数えない）', () => {
    expect(rlLayoutProblem({ red: 1_000_000 }, MIN)).toBeNull();
    expect(rlLayoutProblem({ red: 999_999 }, MIN)).toContain('赤は ¥1,000,000');
    expect(rlLayoutProblem({ d1: 1_000_000, c2: 1_000_000, odd: 5_000_000 }, MIN)).toBeNull();
    // 外側を賭けても、内側の合計は別に ¥1,000,000 が要る
    expect(rlLayoutProblem({ red: 5_000_000, '17': 100_000 }, MIN)).toContain('合計 ¥1,000,000');
  });

  it('上限はない（通信の決まりの 1 か所 ¥10兆 まで）。0 円・小数・知らない所は断る', () => {
    expect(rlLayoutProblem({ '17': 1_000_000_000_000 }, MIN)).toBeNull();
    expect(rlLayoutProblem({ '17': RL.maxSpot + 1 }, MIN)).not.toBeNull();
    expect(rlLayoutProblem({ '17': 0 }, MIN)).not.toBeNull();
    expect(rlLayoutProblem({ '17': 1_000_000.5 }, MIN)).not.toBeNull();
    expect(rlLayoutProblem({ '1-5': 1_000_000 }, MIN)).toBe('賭けられない所です');
    expect(rlLayoutProblem({ '0-4': 1_000_000 }, MIN)).toBe('賭けられない所です');
    expect(rlLayoutProblem({}, MIN)).not.toBeNull();
  });

  it('足して送るときは、今の賭けと合わせた形で確かめる（2 回目に ¥100,000 の 1 目だけを足せる）', () => {
    const t = table();
    rlSit(t, 'a', 'A');
    expect(rlBetProblem(t, 'a', { '17': 100_000 })).toContain('合計');
    bet(t, 'a', { '17': 900_000, '18': 100_000 });
    expect(rlBetProblem(t, 'a', { '20': 100_000 })).toBeNull();
    expect(rlBetProblem(t, 'a', { '20': 50_000 })).toContain('¥100,000');
    expect(rlBetProblem(t, 'a', { red: 500_000 })).toContain('赤は');
  });
});

describe('ルーレットの進行', () => {
  it('座るまで待つ → 座ると賭け（締め切りなし）→ 最初の賭けから 20 秒で締め切り → 10 秒回る → 精算 → 6 秒見せて次の賭け', () => {
    const t = table();
    expect(t.phase).toBe('idle');
    expect(rlSit(t, 'a', 'A')).toEqual({ seat: 0 });
    expect(rlSit(t, 'b', 'B')).toEqual({ seat: 1 });
    expect(t.phase).toBe('betting');
    expect(t.deadline).toBe(0);
    // だれも賭けていなければ、いつまでも締め切らない（台の様子を配り直さない）
    expect(rlTick(t, T0 + 600_000, fixed(0))).toBe(false);
    bet(t, 'a', { red: MIN }, T0);
    expect(t.deadline).toBe(T0 + RL.betSec * 1000);
    expect(rlTick(t, T0 + 19_999, fixed(17))).toBe(false);
    expect(rlTick(t, T0 + 20_000, fixed(17))).toBe(true);
    expect(t.phase).toBe('spinning');
    expect(t.round).toBe(1);
    expect(t.result).toBe(17);
    expect(rlView(t).result).toBe(17);
    // 締め切ったあとは賭けられない
    expect(rlBetProblem(t, 'b', { red: MIN })).toContain('今は賭けられません');
    expect(rlTick(t, T0 + 20_000 + RL.spinMs - 1, fixed(0))).toBe(false);
    expect(rlTick(t, T0 + 20_000 + RL.spinMs, fixed(0))).toBe(true);
    expect(t.phase).toBe('settle');
    expect(t.history).toEqual([17]);
    // 17 は黒: 赤は負け
    expect(t.payouts).toEqual([]);
    expect(t.seats[0]!.payout).toBe(0);
    expect(houseMatches(stakeHouse(t), rlRoundResults(t))).toBe(true);
    expect(rlRoundResults(t)).toEqual([{ pid: 'a', name: 'A', net: -MIN }]);
    expect(t.log[0]).toContain('−¥1,000,000');
    const showEnd = T0 + 20_000 + RL.spinMs + RL.showSec * 1000;
    expect(rlTick(t, showEnd - 1, fixed(0))).toBe(false);
    expect(rlTick(t, showEnd, fixed(0))).toBe(true);
    expect(t.phase).toBe('betting');
    expect(t.deadline).toBe(0);
    expect(t.seats[0]!.bets).toEqual({});
    expect(t.seats[0]!.staked).toBe(0);
    expect(rlView(t).result).toBeNull();
    expect(rlView(t).history).toEqual([17]);
  });

  it('席の全員が賭けたら、20 秒を待たずにすぐ締め切る（切れている人は待たない）', () => {
    const t = table();
    rlSit(t, 'a', 'A');
    rlSit(t, 'b', 'B');
    rlSit(t, 'c', 'C');
    rlAway(t, 'c', true, T0);
    bet(t, 'a', { '0': MIN });
    expect(rlTick(t, T0 + 1, fixed(0))).toBe(false);
    bet(t, 'b', { d3: MIN, '35': 200_000, '36': 800_000 });
    expect(rlTick(t, T0 + 2, fixed(0))).toBe(true);
    expect(t.phase).toBe('spinning');
    rlTick(t, T0 + 2 + RL.spinMs, fixed(0));
    // 0: A の 1 目が当たり（36 倍）、B は全部負け
    expect(t.payouts).toEqual([{ key: 'rl:grl1:1:a:pay', pid: 'a', amount: 36 * MIN, memo: expect.stringContaining('0（緑）') }]);
    expect(houseMatches(stakeHouse(t), rlRoundResults(t))).toBe(true);
    expect(rlRoundResults(t)).toEqual([
      { pid: 'a', name: 'A', net: 35 * MIN },
      { pid: 'b', name: 'B', net: -2 * MIN },
    ]);
    // 配当を入れ終わるまで次の賭けに進まない
    expect(rlTick(t, T0 + 60_000, fixed(0))).toBe(false);
    rlPayoutsDone(t, ['rl:grl1:1:a:pay']);
    expect(rlTick(t, T0 + 60_000, fixed(0))).toBe(true);
    expect(t.phase).toBe('betting');
  });

  it('1 人の配当は 1 回にまとめる（いくつ当たっても会社のお金は 1 回だけ動かす）', () => {
    const t = table();
    rlSit(t, 'a', 'A');
    bet(t, 'a', { '17': 100_000, '17-20': 100_000, '16-17-18': 100_000, '17-18-20-21': 100_000, '13-14-15-16-17-18': 600_000, black: MIN, d2: MIN, odd: MIN, low: MIN, c2: MIN });
    rlTick(t, T0, fixed(17));
    rlTick(t, T0 + RL.spinMs, fixed(0));
    const want = 100_000 * (36 + 18 + 12 + 9) + 600_000 * 6 + MIN * (2 + 3 + 2 + 2 + 3);
    expect(t.payouts).toHaveLength(1);
    expect(t.payouts[0]!.amount).toBe(want);
    expect(t.seats[0]!.payout).toBe(want);
    expect(houseMatches(stakeHouse(t), rlRoundResults(t))).toBe(true);
    expect(rlRoundResults(t)[0]!.net).toBe(want - t.seats[0]!.staked);
  });

  it('締め切りの前の取り消し: 払った分を全部返す指示を積み、だれも賭けていなければ締め切りの時計を止める', () => {
    const t = table();
    rlSit(t, 'a', 'A');
    rlSit(t, 'b', 'B');
    bet(t, 'a', { red: MIN }, T0);
    bet(t, 'a', { black: 2 * MIN }, T0 + 1000);
    expect(t.seats[0]!.staked).toBe(3 * MIN);
    // 時計は最初の賭けから
    expect(t.deadline).toBe(T0 + 20_000);
    const m = rlClearBets(t, 'a', 'u1');
    expect(m).toEqual({ key: 'rl:grl1:0:a:back:u1', pid: 'a', amount: 3 * MIN, memo: expect.any(String) });
    expect(t.payouts).toEqual([m]);
    expect(t.seats[0]!.bets).toEqual({});
    expect(t.seats[0]!.done).toBe(false);
    expect(t.deadline).toBe(0);
    // 賭けていない人は取り消せない
    expect(rlClearBets(t, 'b', 'u2')).toBeNull();
  });

  it('席を立つ: 賭けの段階なら賭け金を返してすぐ立つ。回っている間は、その勝負の終わりで立つ（配当は受け取る）', () => {
    const t = table();
    rlSit(t, 'a', 'A');
    rlSit(t, 'b', 'B');
    bet(t, 'a', { red: MIN });
    rlStand(t, 'a', 'u1');
    expect(t.seats[0]).toBeNull();
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['a', MIN]]);
    expect(t.deadline).toBe(0);
    rlPayoutsDone(t, [t.payouts[0]!.key]);
    expect(rlSit(t, 'a', 'A')).toEqual({ seat: 0 });
    bet(t, 'a', { red: MIN });
    bet(t, 'b', { black: MIN });
    rlTick(t, T0, fixed(1));
    expect(t.phase).toBe('spinning');
    rlStand(t, 'a', 'u2');
    expect(t.seats[0]!.leaving).toBe(true);
    rlTick(t, T0 + RL.spinMs, fixed(0));
    // 1 は赤: A の勝ち
    expect(t.payouts).toEqual([expect.objectContaining({ pid: 'a', amount: 2 * MIN })]);
    rlPayoutsDone(t, [t.payouts[0]!.key]);
    rlTick(t, T0 + RL.spinMs + RL.showSec * 1000, fixed(0));
    expect(t.seats[0]).toBeNull();
    expect(t.seats[1]!.pid).toBe('b');
    expect(t.phase).toBe('betting');
  });

  it('席を立つところの人は賭けを足せない。立った席は次の人が座れる。満席は 4 人', () => {
    const t = table();
    for (const p of ['a', 'b', 'c', 'd']) expect('seat' in rlSit(t, p, p)).toBe(true);
    expect(rlSit(t, 'e', 'E')).toEqual({ error: expect.stringContaining('満席') });
    expect(rlSit(t, 'a', 'A')).toEqual({ seat: 0 });
  });

  it('切れた人: 賭けはそのまま勝負する。60 秒戻らなければ勝負の終わりで席を立つ。だれも賭けていない間も、切れたままの人は立たせる', () => {
    const t = table();
    rlSit(t, 'a', 'A');
    rlSit(t, 'b', 'B');
    bet(t, 'a', { '5': MIN });
    rlAway(t, 'a', true, T0);
    // 切れた人は賭けたので、b を待つ
    rlTick(t, T0 + 20_000, fixed(5));
    expect(t.phase).toBe('spinning');
    rlTick(t, T0 + 30_000, fixed(0));
    expect(t.payouts[0]).toEqual(expect.objectContaining({ pid: 'a', amount: 36 * MIN }));
    rlPayoutsDone(t, [t.payouts[0]!.key]);
    rlTick(t, T0 + 61_000, fixed(0));
    expect(t.seats[0]).toBeNull();
    expect(t.phase).toBe('betting');
    // b も切れて 60 秒: だれも賭けていない間でも立たせて、台は空く
    rlAway(t, 'b', true, T0 + 62_000);
    expect(rlTick(t, T0 + 100_000, fixed(0))).toBe(false);
    expect(rlTick(t, T0 + 122_000, fixed(0))).toBe(true);
    expect(t.seats.every((s) => s === null)).toBe(true);
    expect(t.phase).toBe('idle');
  });

  it('サーバーが止まったとき: 締め切りの前の賭けはすべて返す。回っている勝負は数字が決まっているので、そのまま精算する', () => {
    const t = table();
    rlSit(t, 'a', 'A');
    rlSit(t, 'b', 'B');
    bet(t, 'a', { red: MIN });
    const back = rlRefundBetting(t, 'r1');
    expect(back).toEqual([{ key: 'rl:grl1:0:a:refund:r1', pid: 'a', amount: MIN, memo: expect.any(String) }]);
    expect(t.seats[0]!.staked).toBe(0);
    expect(t.deadline).toBe(0);
    bet(t, 'a', { red: MIN });
    bet(t, 'b', { red: MIN });
    rlTick(t, T0, fixed(3));
    expect(rlRefundBetting(t, 'r2')).toEqual([]);
    expect(t.phase).toBe('spinning');
    rlTick(t, T0 + RL.spinMs, fixed(0));
    expect(t.payouts.map((p) => p.amount)).toEqual([2 * MIN, 2 * MIN]);
  });

  it('画面に出す形: 結果は回っている間と精算の間だけ。履歴は新しい順に 18 個まで', () => {
    const t = table();
    rlSit(t, 'a', 'A');
    let now = T0;
    for (let i = 0; i < 20; i++) {
      bet(t, 'a', { red: MIN }, now);
      rlTick(t, now, fixed(i % 37));
      expect(rlView(t).phase).toBe('spinning');
      now += RL.spinMs;
      rlTick(t, now, fixed(0));
      rlPayoutsDone(
        t,
        t.payouts.map((p) => p.key),
      );
      now += RL.showSec * 1000;
      rlTick(t, now, fixed(0));
    }
    const v = rlView(t);
    expect(v.history).toHaveLength(RL.history);
    expect(v.history[0]).toBe(19);
    expect(v.result).toBeNull();
    expect(v.seats[0]).toEqual({ pid: 'a', name: 'A', bets: {}, staked: 0, done: false, payout: null, away: false, leaving: false });
  });
});
