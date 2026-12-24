// 高級カジノのクラップス（統合カジノ G8 2026-12-15）: 賭ける所・配当（パス・ドントパス〔バー 12〕・カム・ドントカム・本当の確率のオッズ・
// フィールド〔2・12 は 3 倍〕・プレイス〔カムアウトは休み〕）・36 通りから出す厳密な期待値・最低額（どの賭けも 1 か所 ¥100万・オッズは 2 倍まで）・
// 進行（シューターが投げる・10 秒で自動・7 アウトで交代）・取り消し・下げる・席を立つ・切れた人・止まったときの返金・お金の出入りの釣り合い
import { describe, expect, it } from 'vitest';
import {
  CR,
  CR_POINTS,
  CR_SPOTS,
  crAfter,
  crAway,
  crBetProblem,
  crBetsTotal,
  crClearBets,
  crDown,
  crDownProblem,
  crNewTable,
  crPayoutsDone,
  crPlaceBets,
  crProfit,
  crRefundBetting,
  crRoll,
  crHouse,
  crRoundResults,
  crSit,
  crStand,
  crThrow,
  crThrowProblem,
  crTick,
  crView,
  crWays,
  type CrBets,
  type CrTable,
  type Rand,
} from '../src';
import { houseMatches } from './helpers';

const MIN = 1_000_000;
const T0 = 1_000_000;

/** 決めた出目を出す乱数（2 回呼ばれる。どれも 6 面） */
const dice = (a: number, b: number): Rand => {
  const q = [a, b];
  return (k) => {
    expect(k).toBe(6);
    const v = q.shift();
    expect(v).toBeDefined();
    return v! - 1;
  };
};
/** 合計 s になる出目（小さい方を先に） */
const sum = (s: number): Rand => (s <= 7 ? dice(1, s - 1) : dice(s - 6, 6));
/** 呼ばれないはずの乱数 */
const none: Rand = () => {
  throw new Error('投げないはず');
};

function table(): CrTable {
  return crNewTable('gcr1', MIN);
}

/** 賭けを決まりどおりに置く（払ったことにして） */
function bet(t: CrTable, pid: string, b: CrBets, now = T0): void {
  expect(crBetProblem(t, pid, b)).toBeNull();
  crPlaceBets(t, pid, b, now);
}

/** シューターが合計 s を投げて、止まって精算し、配当を入れて次の賭けまで進める。戻った額（人ごと）を返す */
function roll(t: CrTable, s: number, now = T0): { at: number; back: Record<string, number> } {
  const shooter = t.seats[t.shooter]!;
  expect(crThrowProblem(t, shooter.pid)).toBeNull();
  expect(crThrow(t, shooter.pid, { p: 0.6, a: 0 }, now, sum(s))).toBe(true);
  expect(t.phase).toBe('rolling');
  let at = now + CR.rollMs;
  expect(crTick(t, at, none)).toBe(true);
  expect(t.phase).toBe('settle');
  const back: Record<string, number> = {};
  for (const p of t.payouts) back[p.pid] = (back[p.pid] ?? 0) + p.amount;
  crPayoutsDone(
    t,
    t.payouts.map((p) => p.key),
  );
  at += CR.showSec * 1000;
  expect(crTick(t, at, none)).toBe(true);
  expect(t.phase).toBe('betting');
  return { at, back };
}

/** 36 通りの出目（合計ごとの組み合わせの数で重みを付ける） */
const SUMS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const diceOf = (s: number): [number, number] => (s <= 7 ? [1, s - 1] : [s - 6, 6]);

/**
 * 賭けの形 bets をポイント point の台に置いたとき、すべて決まるまでに戻る額の期待値（36 通りの確率の連鎖を値の反復で解く。
 * プレイスは当たっても残るので含めない）。台のポイントも crAfter で進める
 */
function expectedBack(bets: CrBets, point: number | null): number {
  const key = (b: CrBets, p: number | null) => JSON.stringify([p, Object.entries(b).sort()]);
  const states = new Map<string, { trans: { w: number; back: number; next: string | null }[] }>();
  const queue: [CrBets, number | null][] = [[bets, point]];
  while (queue.length) {
    const [b, p] = queue.shift()!;
    const k = key(b, p);
    if (states.has(k)) continue;
    const trans: { w: number; back: number; next: string | null }[] = [];
    for (const s of SUMS) {
      const r = crRoll(b, p, diceOf(s));
      const np = crAfter(p, s).point;
      const empty = Object.keys(r.bets).length === 0;
      trans.push({ w: crWays(s) / 36, back: r.back, next: empty ? null : key(r.bets, np) });
      if (!empty) queue.push([r.bets, np]);
    }
    states.set(k, { trans });
  }
  let v = new Map<string, number>([...states.keys()].map((k) => [k, 0]));
  for (let it = 0; it < 600; it++) {
    const nv = new Map<string, number>();
    for (const [k, st] of states) nv.set(k, st.trans.reduce((a, t) => a + t.w * (t.back + (t.next ? v.get(t.next)! : 0)), 0));
    v = nv;
  }
  return v.get(key(bets, point))!;
}

describe('クラップスの賭ける所と配当', () => {
  it('賭ける所は 37: パスライン・ドントパス・カム・ドントカム・フィールド・2 つの線のオッズ・数ごとにプレイス・カム・ドントカム・そのオッズ。数に動いたカムは自分では置けない', () => {
    expect(CR_SPOTS.size).toBe(37);
    for (const id of ['pass', 'dpass', 'come', 'dcome', 'field', 'po', 'dpo']) expect(CR_SPOTS.get(id)?.addable, id).toBe(true);
    for (const n of CR_POINTS) {
      expect(CR_SPOTS.get(`p${n}`)?.kind).toBe('place');
      expect(CR_SPOTS.get(`c${n}`)?.addable).toBe(false);
      expect(CR_SPOTS.get(`dc${n}`)?.addable).toBe(false);
      expect(CR_SPOTS.get(`co${n}`)?.base).toBe(`c${n}`);
      expect(CR_SPOTS.get(`dco${n}`)?.base).toBe(`dc${n}`);
    }
    expect(CR_SPOTS.get('po')?.base).toBe('pass');
    expect(CR_SPOTS.get('dpo')?.base).toBe('dpass');
    // ハードウェイ・1 回きりの賭け（プロポジション）はない（オーナーの回答 Q9）
    for (const id of CR_SPOTS.keys()) expect(/hard|any|prop|horn|ce/.test(id), id).toBe(false);
    expect([...Array(13).keys()].map(crWays).reduce((a, b) => a + b, 0)).toBe(36);
  });

  it('オッズは本当の確率（パス 2:1・3:2・6:5、ドント 1:2・2:3・5:6）、プレイスは 9:5・7:5・7:6。端数の円は切り捨て', () => {
    expect([4, 5, 6, 8, 9, 10].map((n) => crProfit('odds', n, 30))).toEqual([60, 45, 36, 36, 45, 60]);
    expect([4, 5, 6, 8, 9, 10].map((n) => crProfit('lay', n, 30))).toEqual([15, 20, 25, 25, 20, 15]);
    expect([4, 5, 6, 8, 9, 10].map((n) => crProfit('place', n, 30))).toEqual([54, 42, 35, 35, 42, 54]);
    // 戻る額（賭け金を含む）: 4・10 は 2.8 倍、5・9 は 2.4 倍、6・8 は約 2.17 倍（オーナーに伝えた標準）
    expect(MIN + crProfit('place', 4, MIN)).toBe(2.8 * MIN);
    expect(MIN + crProfit('place', 9, MIN)).toBe(2.4 * MIN);
    expect(crProfit('place', 6, MIN)).toBe(1_166_666);
    expect(crProfit('lay', 5, MIN)).toBe(666_666);
    expect(crProfit('lay', 8, MIN)).toBe(833_333);
  });

  it('カムアウト: パスは 7・11 勝ち／2・3・12 負け、ドントパスは 2・3 勝ち／12 引き分け（残る）／7・11 負け、4〜10 はポイントで残る', () => {
    const want: Record<number, [string, string]> = { 2: ['lose', 'win'], 3: ['lose', 'win'], 12: ['lose', 'stay'], 7: ['win', 'lose'], 11: ['win', 'lose'] };
    for (const s of SUMS) {
      const r = crRoll({ pass: 10, dpass: 10 }, null, diceOf(s));
      const [p, d] = want[s] ?? ['stay', 'stay'];
      const st = (id: string) => (r.won.includes(id) ? 'win' : r.lost.includes(id) ? 'lose' : r.bets[id] === 10 ? 'stay' : '?');
      expect([st('pass'), st('dpass')], `${s}`).toEqual([p, d]);
      expect(crAfter(null, s)).toEqual({ point: [4, 5, 6, 8, 9, 10].includes(s) ? s : null, event: [7, 11].includes(s) ? 'natural' : [2, 3, 12].includes(s) ? 'craps' : 'point' });
    }
    // 勝ちは賭け金の 2 倍が戻り、台から下げる
    expect(crRoll({ pass: 10 }, null, [3, 4])).toMatchObject({ back: 20, net: 10, bets: {} });
  });

  it('ポイントのあと: パスはポイントが先なら勝ち・7 で負け、ドントは逆。オッズは本当の確率で一緒に決まる', () => {
    const b = { pass: 10, po: 20, dpass: 10, dpo: 20 };
    // 6 が出た: パス 10+10・オッズ 20+24 が戻る。ドントは負け
    expect(crRoll(b, 6, [2, 4])).toMatchObject({ back: 20 + 44, net: 10 + 24 - 30, bets: {} });
    // 7 が出た: ドント 10+10・オッズ 20+16（5:6 の切り捨て）が戻る。パスは負け
    expect(crRoll(b, 6, [3, 4])).toMatchObject({ back: 20 + 36, net: 10 + 16 - 30, bets: {} });
    // ほかの数は何も起きない（12 もポイントのあとは関係ない）
    for (const s of [2, 3, 4, 5, 8, 9, 10, 11, 12]) expect(crRoll(b, 6, diceOf(s)), `${s}`).toMatchObject({ back: 0, net: 0, bets: b });
    expect(crAfter(6, 6)).toEqual({ point: null, event: 'made' });
    expect(crAfter(6, 7)).toEqual({ point: null, event: 'sevenOut' });
    expect(crAfter(6, 8)).toEqual({ point: 6, event: 'roll' });
  });

  it('カム・ドントカム: 次の投げがその人のカムアウト。数が出たらその数に動く（同じ投げで決まった数の賭けとは別に）', () => {
    expect(crRoll({ come: 10 }, 5, [5, 6])).toMatchObject({ back: 20, bets: {} });
    expect(crRoll({ come: 10 }, 5, [6, 6])).toMatchObject({ back: 0, net: -10, bets: {} });
    expect(crRoll({ come: 10 }, 5, [4, 4]).bets).toEqual({ c8: 10 });
    expect(crRoll({ dcome: 10 }, 5, [6, 6]).bets).toEqual({ dcome: 10 });
    expect(crRoll({ dcome: 10 }, 5, [1, 2])).toMatchObject({ back: 20, bets: {} });
    expect(crRoll({ dcome: 10 }, 5, [4, 5]).bets).toEqual({ dc9: 10 });
    // 8 に乗っていたカムが 8 で勝ち、新しいカムが 8 に動く（オッズは新しいカムには付かない）
    expect(crRoll({ c8: 10, co8: 20, come: 30 }, 5, [4, 4])).toMatchObject({ back: 20 + 20 + 24, bets: { c8: 30 } });
    // 数に動いたカムは 7 で負け、ドントカムは 7 で勝つ（レイのオッズも）
    expect(crRoll({ c8: 10, co8: 20, dc4: 10, dco4: 20 }, 5, [3, 4])).toMatchObject({ back: 20 + 30, net: 10 + 10 - 30, bets: {} });
  });

  it('カムのオッズはカムアウトの投げでは休み（決まったら返す）。ドントのオッズはいつも働く', () => {
    // カムアウトで 8: カム 8 は勝ち（10+10）、オッズは休みなので 20 を返すだけ
    const r = crRoll({ c8: 10, co8: 20 }, null, [4, 4]);
    expect(r).toMatchObject({ back: 40, net: 10, bets: {}, won: ['c8'], off: ['co8'] });
    // カムアウトの 7: カム 8 は負け、オッズは返す。ドントカム 4 とオッズは勝つ
    const r7 = crRoll({ c8: 10, co8: 20, dc4: 10, dco4: 20 }, null, [3, 4]);
    expect(r7).toMatchObject({ back: 20 + 20 + 30, net: -10 + 10 + 10, bets: {}, off: ['co8'] });
  });

  it('フィールドは 1 回きり: 3・4・9・10・11 は 2 倍、2・12 は 3 倍が戻る（オーナーの回答）。5・6・7・8 は負け。カムアウトでも働く', () => {
    const back = (s: number, p: number | null) => crRoll({ field: 10 }, p, diceOf(s)).back;
    expect(SUMS.map((s) => back(s, null))).toEqual([30, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30]);
    expect(SUMS.map((s) => back(s, 6))).toEqual([30, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30]);
    for (const s of SUMS) expect(crRoll({ field: 10 }, null, diceOf(s)).bets).toEqual({});
  });

  it('プレイス: ポイントのあとに当たると儲けだけ戻り、賭けは残る。7 で負け。カムアウトの投げでは休み（7 でも負けない）', () => {
    expect(crRoll({ p6: 6, p4: 5 }, 8, [3, 3])).toMatchObject({ back: 7, net: 7, bets: { p6: 6, p4: 5 }, won: ['p6'] });
    expect(crRoll({ p6: 6, p4: 5 }, 8, [3, 4])).toMatchObject({ back: 0, net: -11, bets: {} });
    expect(crRoll({ p6: 6, p4: 5 }, null, [3, 3])).toMatchObject({ back: 0, net: 0, bets: { p6: 6, p4: 5 } });
    expect(crRoll({ p6: 6, p4: 5 }, null, [3, 4])).toMatchObject({ back: 0, net: 0, bets: { p6: 6, p4: 5 } });
  });
});

describe('36 通りから出す厳密な期待値（胴元の取り分）', () => {
  it('パスライン・カム 7/495（1.41%）、ドントパス・ドントカム 27/1925（1.40%。12 の引き分けを 1 回と数えると 1.36%）', () => {
    expect(expectedBack({ pass: 1 }, null)).toBeCloseTo(1 - 7 / 495, 12);
    expect(expectedBack({ dpass: 1 }, null)).toBeCloseTo(1 - 27 / 1925, 12);
    // 引き分けを 1 回の勝負と数えたとき: 勝ち 949・負け 976・引き分け 55（1980 通りのうち）→ 3/220 = 1.36%
    expect((976 - 949) / 1980).toBeCloseTo(3 / 220, 12);
    for (const p of CR_POINTS) {
      expect(expectedBack({ come: 1 }, p), `${p}`).toBeCloseTo(1 - 7 / 495, 12);
      expect(expectedBack({ dcome: 1 }, p), `${p}`).toBeCloseTo(1 - 27 / 1925, 12);
    }
    expect((7 / 495) * 100).toBeCloseTo(1.414, 3);
    expect((27 / 1925) * 100).toBeCloseTo(1.403, 3);
  });

  it('オッズは胴元の取り分 0（割り切れる額なら戻りの期待値は賭け金ちょうど）。パス・ドント・カム・ドントカムのどれも', () => {
    for (const p of CR_POINTS) {
      // オッズの分だけを見る: 元の賭けの戻りを引く
      const flat = expectedBack({ pass: 30 }, p);
      expect(expectedBack({ pass: 30, po: 60 }, p) - flat, `パス ${p}`).toBeCloseTo(60, 9);
      const dflat = expectedBack({ dpass: 30 }, p);
      expect(expectedBack({ dpass: 30, dpo: 60 }, p) - dflat, `ドント ${p}`).toBeCloseTo(60, 9);
      // カムのオッズ（台のポイントがあるとき）。カムアウトになったら休みで返すので、やはり賭け金ちょうど
      const cflat = expectedBack({ [`c${p}`]: 30 }, p === 6 ? 8 : 6);
      expect(expectedBack({ [`c${p}`]: 30, [`co${p}`]: 60 }, p === 6 ? 8 : 6) - cflat, `カム ${p}`).toBeCloseTo(60, 9);
      const dcflat = expectedBack({ [`dc${p}`]: 30 }, null);
      expect(expectedBack({ [`dc${p}`]: 30, [`dco${p}`]: 60 }, null) - dcflat, `ドントカム ${p}`).toBeCloseTo(60, 9);
    }
  });

  it('フィールド 1/18（5.56%）。プレイスは決まる投げあたり 4・10 6.67%・5・9 4.00%・6・8 1.52%（1/66）', () => {
    const field = SUMS.reduce((a, s) => a + (crWays(s) / 36) * crRoll({ field: 1 }, null, diceOf(s)).back, 0);
    expect(field).toBeCloseTo(34 / 36, 12);
    expect((1 - field) * 100).toBeCloseTo(5.556, 3);
    const want: Record<number, number> = { 4: 1 / 15, 10: 1 / 15, 5: 1 / 25, 9: 1 / 25, 6: 1 / 66, 8: 1 / 66 };
    for (const n of CR_POINTS) {
      // 決まる投げ（その数か 7）だけの平均の収支。ポイントは別の数（休みにならない）
      const bet = n === 6 || n === 8 ? 6 : 5;
      const point = n === 4 ? 10 : 4;
      let net = 0;
      let w = 0;
      for (const s of SUMS) {
        const r = crRoll({ [`p${n}`]: bet }, point, diceOf(s));
        if (r.net === 0) continue;
        net += crWays(s) * r.net;
        w += crWays(s);
      }
      expect(-net / w / bet, `${n}`).toBeCloseTo(want[n]!, 12);
    }
  });

  it('多数回の試し（決まった乱数で 60 万回）: パスの取り分は 1.41% に近く、合計の出る回数は組み合わせの数に比例する', () => {
    let seed = 12345;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    const count = new Array(13).fill(0);
    let point: number | null = null;
    let bets: CrBets = {};
    let staked = 0;
    let net = 0;
    const N = 600_000;
    for (let i = 0; i < N; i++) {
      if (point === null && !bets.pass) {
        bets = { ...bets, pass: 1 };
        staked += 1;
      }
      const d = [1 + Math.floor(rnd() * 6), 1 + Math.floor(rnd() * 6)];
      count[d[0]! + d[1]!]++;
      const r = crRoll(bets, point, d);
      net += r.net;
      bets = r.bets;
      point = crAfter(point, d[0]! + d[1]!).point;
    }
    expect(-net / staked).toBeGreaterThan(0.0141 - 0.012);
    expect(-net / staked).toBeLessThan(0.0141 + 0.012);
    for (const s of SUMS) expect(count[s] / N, `${s}`).toBeCloseTo(crWays(s) / 36, 2);
  });
});

describe('最低額（オーナーの回答 2026-12-15: どの賭けも 1 か所 ¥100万 から。オッズは元の賭けの 2 倍まで）', () => {
  it('パス・ドントパス・フィールド・プレイスは 1 か所 ¥100万 から。パス・ドントパスはカムアウトだけ、カム・ドントカム・オッズはポイントのあとだけ', () => {
    const t = table();
    crSit(t, 'a', 'A');
    expect(crBetProblem(t, 'a', { pass: MIN - 1 })).toContain('¥1,000,000 から');
    expect(crBetProblem(t, 'a', { field: MIN / 2 })).toContain('フィールドは');
    expect(crBetProblem(t, 'a', { pass: MIN, dpass: MIN, field: MIN, p6: MIN, p10: MIN })).toBeNull();
    expect(crBetProblem(t, 'a', { come: MIN })).toContain('ポイントが決まってから');
    expect(crBetProblem(t, 'a', { po: MIN })).toContain('ポイントが決まってから');
    expect(crBetProblem(t, 'a', { c6: MIN })).toBe('賭けられない所です');
    expect(crBetProblem(t, 'a', { hard8: MIN })).toBe('賭けられない所です');
    expect(crBetProblem(t, 'a', { pass: 1.5 * MIN + 0.5 })).toBe('賭け金が正しくありません');
    expect(crBetProblem(t, 'a', { pass: CR.maxSpot + 1 })).toBe('賭け金が正しくありません');
    bet(t, 'a', { pass: 2 * MIN });
    roll(t, 6);
    expect(t.point).toBe(6);
    expect(crBetProblem(t, 'a', { pass: MIN })).toContain('カムアウト');
    expect(crBetProblem(t, 'a', { come: MIN, dcome: MIN })).toBeNull();
    // オッズは元の賭けの 2 倍まで・¥100万 から。元の賭けがなければ賭けられない
    expect(crBetProblem(t, 'a', { po: 4 * MIN })).toBeNull();
    expect(crBetProblem(t, 'a', { po: 4 * MIN + 1 })).toContain('2 倍（¥4,000,000）まで');
    expect(crBetProblem(t, 'a', { po: MIN - 1 })).toContain('から');
    expect(crBetProblem(t, 'a', { dpo: MIN })).toContain('ドントパスがないと');
    bet(t, 'a', { po: 3 * MIN });
    expect(crBetProblem(t, 'a', { po: MIN })).toBeNull();
    expect(crBetProblem(t, 'a', { po: MIN + 1 })).toContain('2 倍');
  });

  it('カムのオッズは、カムが数に動いてから（元のカムの 2 倍まで）', () => {
    const t = table();
    crSit(t, 'a', 'A');
    bet(t, 'a', { pass: MIN });
    roll(t, 4);
    bet(t, 'a', { come: 3 * MIN });
    expect(crBetProblem(t, 'a', { co9: MIN })).toContain('カム 9がないと');
    roll(t, 9);
    expect(t.seats[0]!.bets).toEqual({ pass: MIN, c9: 3 * MIN });
    expect(crBetProblem(t, 'a', { co9: 6 * MIN })).toBeNull();
    expect(crBetProblem(t, 'a', { co9: 6 * MIN + 1 })).toContain('2 倍');
  });
});

describe('クラップスの進行（シューターは席の人が順番に・10 秒で自動で投げる・7 アウトで交代）', () => {
  it('座るまで待つ → 座ると賭け（台に賭けがなければ投げられず、時計も動かない）→ 最初の賭けから 10 秒で自動で投げる → 転がる → 精算 → 次の投げ', () => {
    const t = table();
    expect(crTick(t, T0, none)).toBe(false);
    expect(t.phase).toBe('idle');
    expect(crSit(t, 'a', 'A')).toEqual({ seat: 0 });
    expect(crSit(t, 'b', 'B')).toEqual({ seat: 1 });
    expect(t.phase).toBe('betting');
    expect(t.shooter).toBe(0);
    expect(t.deadline).toBe(0);
    expect(crThrowProblem(t, 'a')).toBe('だれかが賭けると投げられます');
    expect(crTick(t, T0 + 60_000, none)).toBe(false);
    // シューターでない人が賭けても、時計が動き出す
    bet(t, 'b', { pass: MIN, field: MIN }, T0);
    expect(t.deadline).toBe(T0 + CR.throwSec * 1000);
    expect(crThrowProblem(t, 'b')).toContain('あなたの番ではありません');
    expect(crTick(t, T0 + CR.throwSec * 1000 - 1, none)).toBe(false);
    // 時間が来た: シューター（a）の代わりに自動で投げる。投げ方は null
    expect(crTick(t, T0 + CR.throwSec * 1000, sum(8))).toBe(true);
    expect(t).toMatchObject({ phase: 'rolling', round: 1, thrower: 0, fx: null, dice: [2, 6] });
    expect(crBetProblem(t, 'a', { field: MIN })).toContain('今は賭けられません');
    const end = T0 + CR.throwSec * 1000 + CR.rollMs;
    expect(crTick(t, end - 1, none)).toBe(false);
    expect(crTick(t, end, none)).toBe(true);
    expect(t).toMatchObject({ phase: 'settle', point: 8, event: 'point' });
    // フィールドは 8 で負け、パスは残る
    expect(t.payouts).toEqual([]);
    expect(t.seats[1]!.bets).toEqual({ pass: MIN });
    expect(t.seats[1]!.last).toMatchObject({ back: 0, net: -MIN, lost: ['field'] });
    expect(houseMatches(crHouse(t), crRoundResults(t))).toBe(true);
    expect(crRoundResults(t)).toEqual([{ pid: 'b', name: 'B', net: -MIN }]);
    expect(t.log[0]).toBe('ポイントは 8');
    expect(crTick(t, end + CR.showSec * 1000, none)).toBe(true);
    // 台に賭けが残っているので、次の投げの時計はすぐ動く
    expect(t).toMatchObject({ phase: 'betting', deadline: end + CR.showSec * 1000 + CR.throwSec * 1000, shooter: 0, point: 8 });
    expect(t.seats[1]!.last).toBeNull();
  });

  it('シューターがはじいて投げる（強さと向きは全員に同じ転がりを見せるために残す。範囲に収める）。投げたあとは賭けられない', () => {
    const t = table();
    crSit(t, 'a', 'A');
    crSit(t, 'b', 'B');
    bet(t, 'a', { pass: MIN });
    expect(crThrow(t, 'b', { p: 1, a: 0 }, T0, none)).toBe(false);
    expect(crThrow(t, 'a', { p: 3, a: -9 }, T0 + 500, dice(5, 6))).toBe(true);
    expect(t).toMatchObject({ phase: 'rolling', thrower: 0, fx: { p: 1, a: -1 }, deadline: T0 + 500 + CR.rollMs });
    expect(crThrow(t, 'a', { p: 0.5, a: 0 }, T0 + 600, none)).toBe(false);
    expect(crBetProblem(t, 'b', { field: MIN })).toContain('今は賭けられません');
    crTick(t, T0 + 500 + CR.rollMs, none);
    // 11（ナチュラル）: パスの勝ち。1 人 1 回にまとめて払う
    expect(t.event).toBe('natural');
    expect(t.payouts).toEqual([{ key: 'cr:gcr1:1:a:pay', pid: 'a', amount: 2 * MIN, memo: expect.stringContaining('5・6（11）') }]);
    expect(houseMatches(crHouse(t), crRoundResults(t))).toBe(true);
    expect(crRoundResults(t)).toEqual([{ pid: 'a', name: 'A', net: MIN }]);
    // 配当を入れ終わるまで次に進まない
    expect(crTick(t, T0 + 60_000, none)).toBe(false);
    crPayoutsDone(t, ['cr:gcr1:1:a:pay']);
    expect(crTick(t, T0 + 60_000, none)).toBe(true);
    // 台に賭けがない: 時計は止まったまま。シューターはそのまま
    expect(t).toMatchObject({ phase: 'betting', deadline: 0, shooter: 0, point: null });
    expect(crThrow(t, 'a', null, T0 + 60_001, none)).toBe(false);
  });

  it('ポイント成功ならシューターはそのまま、7 アウトで次の席の人に回る（空いた席・席を立つ人は飛ばす）', () => {
    const t = table();
    crSit(t, 'a', 'A');
    crSit(t, 'b', 'B');
    crSit(t, 'c', 'C');
    crStand(t, 'b', 'u');
    bet(t, 'a', { pass: MIN });
    bet(t, 'c', { dpass: MIN });
    roll(t, 5);
    expect(t.point).toBe(5);
    roll(t, 5);
    expect([t.point, t.shooter, t.event]).toEqual([null, 0, 'made']);
    bet(t, 'a', { pass: MIN });
    bet(t, 'c', { dpass: MIN });
    roll(t, 9);
    roll(t, 3);
    expect(t.shooter).toBe(0);
    const { back } = roll(t, 7);
    // 7 アウト: パスは負け、ドントパスは勝つ。次のシューターは c（b の席は空いている）
    expect(back).toEqual({ c: 2 * MIN });
    expect(t.shooter).toBe(2);
    expect(t.point).toBeNull();
  });

  it('取り消し: この投げの前に足した分だけ全部返す（前からある賭けは残る）。台に賭けがなくなれば時計を止める', () => {
    const t = table();
    crSit(t, 'a', 'A');
    bet(t, 'a', { pass: MIN });
    roll(t, 4);
    bet(t, 'a', { po: 2 * MIN, p6: MIN, field: MIN });
    bet(t, 'a', { p6: MIN });
    const m = crClearBets(t, 'a', 'u1');
    expect(m).toEqual({ key: 'cr:gcr1:1:a:back:u1', pid: 'a', amount: 5 * MIN, memo: expect.any(String) });
    expect(t.payouts).toEqual([m]);
    expect(t.seats[0]!.bets).toEqual({ pass: MIN });
    expect(t.deadline).toBeGreaterThan(0);
    expect(crClearBets(t, 'a', 'u2')).toBeNull();
    // カムアウトで置いたパスを取り消すと、台に賭けがなくなって時計が止まる
    const u = table();
    crSit(u, 'a', 'A');
    bet(u, 'a', { pass: MIN });
    crClearBets(u, 'a', 'u3');
    expect(u.deadline).toBe(0);
    expect(u.seats[0]!.bets).toEqual({});
  });

  it('下げる: プレイス・オッズ・カムアウトのパスなどは投げる前ならいつでも全額返す。数に動いた賭けは決まるまで下げられない', () => {
    const t = table();
    crSit(t, 'a', 'A');
    bet(t, 'a', { pass: MIN, dpass: MIN, p8: MIN });
    expect(crDownProblem(t, 'a', ['pass'])).toBeNull();
    roll(t, 6);
    bet(t, 'a', { po: 2 * MIN, come: MIN });
    roll(t, 10);
    expect(t.seats[0]!.bets).toEqual({ pass: MIN, dpass: MIN, p8: MIN, po: 2 * MIN, c10: MIN });
    bet(t, 'a', { co10: 2 * MIN });
    expect(crDownProblem(t, 'a', ['pass'])).toContain('決まるまで下げられません');
    expect(crDownProblem(t, 'a', ['dpass'])).toContain('決まるまで');
    expect(crDownProblem(t, 'a', ['c10'])).toContain('決まるまで');
    expect(crDownProblem(t, 'a', ['p9'])).toBe('下げる賭けがありません');
    expect(crDownProblem(t, 'a', ['p8', 'po', 'co10'])).toBeNull();
    const m = crDown(t, 'a', ['p8', 'po', 'co10'], 'd1');
    expect(m).toEqual({ key: 'cr:gcr1:2:a:down:d1', pid: 'a', amount: 5 * MIN, memo: expect.any(String) });
    expect(t.seats[0]!.bets).toEqual({ pass: MIN, dpass: MIN, c10: MIN });
    expect(t.seats[0]!.fresh).toEqual({});
  });

  it('席を立つ: 下げられる賭けは返し、決まっていない賭けは決まるまで続く（席を立つところ。シューターは次の人へ）。決まったら席が空く', () => {
    const t = table();
    crSit(t, 'a', 'A');
    crSit(t, 'b', 'B');
    bet(t, 'a', { pass: MIN, p6: MIN });
    roll(t, 4);
    bet(t, 'a', { po: MIN, field: MIN });
    crStand(t, 'a', 'u1');
    // オッズ・フィールド・プレイスは返す。パスライン（ポイント 4）は残る
    expect(t.payouts).toEqual([{ key: 'cr:gcr1:1:a:leave:u1', pid: 'a', amount: 3 * MIN, memo: expect.any(String) }]);
    expect(t.seats[0]).toMatchObject({ leaving: true, bets: { pass: MIN } });
    expect(t.shooter).toBe(1);
    expect(crBetProblem(t, 'a', { p8: MIN })).toBe('席を立つところです');
    crPayoutsDone(t, [t.payouts[0]!.key]);
    // b は賭けていなくても、台に賭けがあるのでシューターとして投げられる
    expect(crThrowProblem(t, 'b')).toBeNull();
    roll(t, 8);
    expect(t.seats[0]).toMatchObject({ leaving: true });
    const { back } = roll(t, 4);
    expect(back).toEqual({ a: 2 * MIN });
    expect(t.seats[0]).toBeNull();
    // 立つところだった人がまた座ると、同じ席に戻る
    const u = table();
    crSit(u, 'a', 'A');
    bet(u, 'a', { pass: MIN });
    roll(u, 5);
    crStand(u, 'a', 'u2');
    expect(u.seats[0]?.leaving).toBe(true);
    expect(crSit(u, 'a', 'A')).toEqual({ seat: 0 });
    expect(u.seats[0]).toMatchObject({ leaving: false, bets: { pass: MIN } });
    expect(u.shooter).toBe(0);
  });

  it('転がっている間に席を立つと、その投げの終わりで。賭けがなければすぐ立つ。全員いなくなったら台は待つ（ポイントも消える）', () => {
    const t = table();
    crSit(t, 'a', 'A');
    crSit(t, 'b', 'B');
    bet(t, 'a', { field: MIN });
    crThrow(t, 'a', null, T0, sum(3));
    crStand(t, 'b', 'u');
    expect(t.seats[1]).toBeNull();
    crStand(t, 'a', 'u');
    expect(t.seats[0]?.leaving).toBe(true);
    crTick(t, T0 + CR.rollMs, none);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['a', 2 * MIN]]);
    crPayoutsDone(t, [t.payouts[0]!.key]);
    crTick(t, T0 + CR.rollMs + CR.showSec * 1000, none);
    expect(t.seats).toEqual([null, null, null, null]);
    expect(t).toMatchObject({ phase: 'idle', point: null, shooter: -1 });
  });

  it('切れたシューターは次の人に回す。切れた人しかいなければ、そのまま自動で投げる。60 秒戻らない人は下げられる賭けを返して立つ', () => {
    const t = table();
    crSit(t, 'a', 'A');
    crSit(t, 'b', 'B');
    bet(t, 'a', { pass: MIN, p8: MIN });
    crAway(t, 'a', true, T0);
    expect(t.shooter).toBe(1);
    crAway(t, 'b', true, T0);
    expect(t.shooter).toBe(1);
    // だれも投げないので 10 秒で自動
    crTick(t, T0 + CR.throwSec * 1000, sum(6));
    crTick(t, T0 + CR.throwSec * 1000 + CR.rollMs, none);
    expect(t.point).toBe(6);
    const at = T0 + CR.awaySec * 1000;
    crTick(t, at, none);
    // 60 秒たった: a はプレイスを返して、パスラインが決まるまで立つところ。b は賭けがないので席を立つ
    expect(t.payouts.map((p) => [p.key, p.amount])).toEqual([['cr:gcr1:1:a:drop1', MIN]]);
    expect(t.seats[0]).toMatchObject({ leaving: true, bets: { pass: MIN } });
    expect(t.seats[1]).toBeNull();
    expect(t.phase).toBe('betting');
    crPayoutsDone(t, ['cr:gcr1:1:a:drop1']);
    // シューターがいなくても、台に賭けがあれば自動で投げ続ける
    expect(t.shooter).toBe(-1);
    crTick(t, at + 1, none);
    crTick(t, at + CR.throwSec * 1000 + 1, sum(6));
    crTick(t, at + CR.throwSec * 1000 + 1 + CR.rollMs, none);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['a', 2 * MIN]]);
    crPayoutsDone(t, [t.payouts[0]!.key]);
    crTick(t, at + 60_000, none);
    expect(t.phase).toBe('idle');
    // 戻ってきた人はそのまま
    const u = table();
    crSit(u, 'a', 'A');
    crSit(u, 'b', 'B');
    crAway(u, 'a', true, T0);
    expect(u.shooter).toBe(1);
    crAway(u, 'a', false, T0 + 1000);
    expect(u.shooter).toBe(1);
  });

  it('満席は 4 人。座っている人がまた座ると同じ席。シューターがいなければ座った人', () => {
    const t = table();
    for (const p of ['a', 'b', 'c', 'd']) expect('seat' in crSit(t, p, p)).toBe(true);
    expect(crSit(t, 'e', 'E')).toEqual({ error: expect.stringContaining('満席') });
    expect(crSit(t, 'c', 'C')).toEqual({ seat: 2 });
    expect(t.shooter).toBe(0);
  });

  it('サーバーが止まったとき: 投げる前に足した分だけ返す（台に残っていた賭けは続く）。転がっていた投げは、出目が決まっているのでそのまま精算する', () => {
    const t = table();
    crSit(t, 'a', 'A');
    crSit(t, 'b', 'B');
    bet(t, 'a', { pass: MIN });
    roll(t, 9);
    bet(t, 'a', { po: 2 * MIN });
    bet(t, 'b', { field: MIN });
    const back = crRefundBetting(t, 'r1');
    expect(back).toEqual([
      { key: 'cr:gcr1:1:a:refund:r1', pid: 'a', amount: 2 * MIN, memo: expect.any(String) },
      { key: 'cr:gcr1:1:b:refund:r1', pid: 'b', amount: MIN, memo: expect.any(String) },
    ]);
    expect(t.seats[0]!.bets).toEqual({ pass: MIN });
    expect(t.seats[1]!.bets).toEqual({});
    expect(t.deadline).toBe(0);
    // 次の tick で時計が動く（台にパスラインが残っている）
    expect(crTick(t, T0 + 5, none)).toBe(true);
    expect(t.deadline).toBe(T0 + 5 + CR.throwSec * 1000);
    crThrow(t, 'a', null, T0 + 10, sum(9));
    expect(crRefundBetting(t, 'r2')).toEqual([]);
    crTick(t, T0 + 10 + CR.rollMs, none);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['a', 2 * MIN]]);
  });

  it('画面に出す形: 出目は転がっている間と精算の間だけ。区切りは精算の間だけ。履歴は新しい順に 24 個まで', () => {
    const t = table();
    crSit(t, 'a', 'A');
    bet(t, 'a', { field: MIN });
    let v = crView(t);
    expect(v).toMatchObject({ game: 'craps', phase: 'betting', dice: null, event: null, point: null, shooter: 0 });
    expect(v.seats[0]).toEqual({ pid: 'a', name: 'A', bets: { field: MIN }, fresh: { field: MIN }, last: null, away: false, leaving: false });
    crThrow(t, 'a', { p: 0.4, a: 0.2 }, T0, dice(2, 3));
    v = crView(t);
    expect(v).toMatchObject({ phase: 'rolling', dice: [2, 3], event: null, fx: { p: 0.4, a: 0.2 }, thrower: 0 });
    expect(v.seats[0]!.fresh).toEqual({});
    crTick(t, T0 + CR.rollMs, none);
    v = crView(t);
    expect(v).toMatchObject({ phase: 'settle', dice: [2, 3], event: 'point', point: 5 });
    expect(v.seats[0]!.last).toEqual({ back: 0, net: -MIN, won: [], lost: ['field'], off: [] });
    crTick(t, T0 + CR.rollMs + CR.showSec * 1000, none);
    let now = T0 + 10_000;
    for (let i = 0; i < 30; i++) {
      bet(t, 'a', { field: MIN }, now);
      now = roll(t, 2 + (i % 5), now).at;
    }
    expect(t.history.length).toBe(CR.history);
    expect(crView(t).history[0]).toEqual(t.history[0]);
  });
});

describe('お金の出入りの釣り合い（4 人がいろいろ賭けて 3,000 投）', () => {
  it('払った額 − 戻った額 − 台に残る賭け = 決まった分の負けの合計（人ごと）。配当の鍵は投げごと・人ごとに 1 つ', () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const rand: Rand = (n) => Math.floor(rnd() * n);
    const t = table();
    const pids = ['a', 'b', 'c', 'd'];
    for (const p of pids) crSit(t, p, p.toUpperCase());
    const paid: Record<string, number> = {};
    const got: Record<string, number> = {};
    const net: Record<string, number> = {};
    const keys = new Set<string>();
    let now = T0;
    let rolls = 0;
    const tryBet = (p: string, b: CrBets) => {
      if (crBetProblem(t, p, b)) return;
      crPlaceBets(t, p, b, now);
      paid[p] = (paid[p] ?? 0) + crBetsTotal(b);
    };
    while (rolls < 3000) {
      now += 250;
      if (t.phase === 'betting') {
        for (const p of pids) {
          const s = t.seats[pids.indexOf(p)];
          if (!s) continue;
          const r = rnd();
          if (t.point === null) tryBet(p, r < 0.5 ? { pass: MIN } : r < 0.7 ? { dpass: MIN } : { field: MIN });
          else {
            tryBet(p, r < 0.3 ? { come: MIN } : r < 0.45 ? { dcome: MIN } : r < 0.7 ? { [`p${CR_POINTS[Math.floor(rnd() * 6)]}`]: MIN } : { field: 2 * MIN });
            if (s.bets.pass && rnd() < 0.5) tryBet(p, { po: MIN });
            for (const n of CR_POINTS) if (s.bets[`c${n}`] && rnd() < 0.3) tryBet(p, { [`co${n}`]: MIN });
            for (const n of CR_POINTS) if (s.bets[`dc${n}`] && rnd() < 0.3) tryBet(p, { [`dco${n}`]: MIN });
          }
          if (rnd() < 0.05) {
            const m = crClearBets(t, p, `c${rolls}`);
            if (m) {
              paid[p]! -= m.amount;
              t.payouts.pop();
            }
          }
          if (rnd() < 0.05) {
            const downs = Object.keys(s.bets).filter((k) => !crDownProblem(t, p, [k]));
            if (downs.length) {
              const m = crDown(t, p, downs.slice(0, 1), `d${rolls}`)!;
              got[p] = (got[p] ?? 0) + m.amount;
              t.payouts.pop();
            }
          }
        }
        const sh = t.seats[t.shooter];
        if (sh && crThrow(t, sh.pid, { p: rnd(), a: rnd() * 2 - 1 }, now, rand)) rolls++;
      }
      crTick(t, now, rand);
      if (t.phase === 'settle') {
        expect(houseMatches(crHouse(t), crRoundResults(t))).toBe(true);
        for (const r of crRoundResults(t)) net[r.pid] = (net[r.pid] ?? 0) + r.net;
        for (const p of t.payouts) {
          expect(keys.has(p.key), p.key).toBe(false);
          keys.add(p.key);
          got[p.pid] = (got[p.pid] ?? 0) + p.amount;
        }
        crPayoutsDone(
          t,
          t.payouts.map((p) => p.key),
        );
        now += CR.showSec * 1000;
        crTick(t, now, rand);
      }
    }
    for (const p of pids) {
      const left = crBetsTotal(t.seats[pids.indexOf(p)]?.bets ?? {});
      expect((got[p] ?? 0) + left - (paid[p] ?? 0), p).toBe(net[p] ?? 0);
    }
  });
});
