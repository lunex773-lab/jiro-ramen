// SELECTION POKER（高級カジノ・2〜6 人の対人戦。計画 docs/SELECTION_POKER_PLAN.md）の決まり

import { describe, expect, it } from 'vitest';
import {
  SP,
  SP_HAND_NAMES,
  spAway,
  spBid,
  spCharged,
  spCharges,
  spChoose,
  spEnd,
  spExchange,
  spGameRecord,
  spLocked,
  spNewTable,
  spPot,
  spReady,
  spRestore,
  spRoundResults,
  spScore,
  spSit,
  spStand,
  spTick,
  spTop,
  spUnready,
  spView,
  spWinnersOf,
  type SpChoice,
  type SpTable,
} from '../src';

const M = 1_000_000;
/** 種で決まる乱数 */
function rng(seed: number) {
  let a = seed >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
}
const R = '23456789TJQKA';
const S = 'shdc';
const card = (x: string) => S.indexOf(x[1]!) * 13 + R.indexOf(x[0]!);
const hand = (x: string) => x.split(' ').map(card);

/** n 人が座って参加した台（配り終わって交換の段階） */
function table(n: number, o: { seed?: number; limit?: number | number[]; now?: number } = {}): { t: SpTable; rand: (n: number) => number; now: number } {
  const rand = rng(o.seed ?? 1);
  const t = spNewTable('gsp1');
  const now = o.now ?? 1000;
  for (let i = 0; i < n; i++) expect(spSit(t, `p${i}`, `会社${i}`, 'money', now)).toEqual({ seat: i });
  for (let i = 0; i < n; i++) {
    const limit = Array.isArray(o.limit) ? o.limit[i]! : (o.limit ?? 1000 * M);
    expect(spReady(t, `p${i}`, limit, limit, now, rand)).toBeNull();
  }
  expect(t.phase).toBe('exchange');
  return { t, rand, now };
}

/** 交換なしでベットへ */
function toBet(n: number, o: Parameters<typeof table>[1] = {}) {
  const x = table(n, o);
  for (let i = 0; i < n; i++) expect(spExchange(x.t, `p${i}`, [], x.now, x.rand)).toBeNull();
  return x;
}

/** 締め: 積んだ額どおりに引けた */
function charge(t: SpTable, now: number, rand: (n: number) => number, edit: (pid: string, amount: number) => { paid: number; owed: number } = (_, a) => ({ paid: a, owed: 0 })) {
  t.chargeKey ??= `sp:${t.id}:${t.round}:k`;
  spCharged(
    t,
    spCharges(t).map((c) => ({ pid: c.pid, ...edit(c.pid, c.amount) })),
    now,
    rand,
  );
}

const cardsOf = (t: SpTable) => [...t.deck, ...t.seats.flatMap((s) => (s ? s.hand : []))];

describe('役（10 段階）と勝ち方', () => {
  it('2,598,960 通りの全部の手で、役の数が正しい（A-2-3-4-5 と 10-J-Q-K-A のストレートも）', () => {
    const n = new Array<number>(10).fill(0);
    const h = [0, 0, 0, 0, 0];
    for (let a = 0; a < 48; a++)
      for (let b = a + 1; b < 49; b++)
        for (let c = b + 1; c < 50; c++)
          for (let d = c + 1; d < 51; d++)
            for (let e = d + 1; e < 52; e++) {
              h[0] = a;
              h[1] = b;
              h[2] = c;
              h[3] = d;
              h[4] = e;
              n[spScore(h).cat]! += 1;
            }
    expect(n).toEqual([1_302_540, 1_098_240, 123_552, 54_912, 10_200, 5_108, 3_744, 624, 36, 4]);
  }, 120_000);

  it('STRONGER は普通のポーカーの順。同じ役は数字とキッカーで比べ、マークでは差を付けない', () => {
    const order = [
      '2s 3h 4d 5c 7s', // いちばん弱い役なし
      '2s 3h 4d 6c 7s',
      'As Kh Qd Jc 9s', // いちばん強い役なし
      '2s 2h 3d 4c 5s',
      '2s 2h 3d 4c 6s', // キッカー
      'As Ah Kd Qc Js',
      '2s 2h 3d 3c 4s',
      '2s 2h 3d 3c As',
      'As Ah Kd Kc Qs',
      '2s 2h 2d 3c 4s',
      'As Ah Ad Kc Qs',
      'As 2h 3d 4c 5s', // A-2-3-4-5 は 5 が頭（いちばん弱いストレート）
      '2s 3h 4d 5c 6s',
      'Ts Jh Qd Kc As',
      '2s 3s 4s 5s 7s',
      'As Ks Qs Js 9s',
      '2s 2h 2d 3c 3s',
      'As Ah Ad Kc Ks',
      '2s 2h 2d 2c 3s',
      'As Ah Ad Ac Ks',
      'As 2s 3s 4s 5s',
      '9s Ts Js Qs Ks',
      'Ts Js Qs Ks As',
    ].map((x) => spScore(hand(x)).score);
    for (let i = 1; i < order.length; i++) expect(order[i], `${i}`).toBeGreaterThan(order[i - 1]!);
    expect(spScore(hand('Ts Js Qs Ks As')).name).toBe('ロイヤルフラッシュ');
    expect(spScore(hand('9h Th Jh Qh Kh')).name).toBe('ストレートフラッシュ');
    expect(spScore(hand('As Kh Qd Jc 9s')).score).toBe(spScore(hand('Ad Kc Qs Jh 9h')).score);
    // K-A-2 とつながるストレートはない
    expect(spScore(hand('Qs Kh Ad 2c 3s')).name).toBe('役なし');
    expect(SP_HAND_NAMES.length).toBe(10);
  });

  it('WEAKER は役の順位も同じ役の中の数字も逆。同じ強さは共同勝利', () => {
    const w = (hs: string[], c: SpChoice) => spWinnersOf(hs.map(hand), c);
    expect(w(['2s 3h 4d 5c 7s', 'As Kh Qd Jc 9s', '2h 2d 3s 4c 5h'], 'weak')).toEqual([0]);
    expect(w(['2s 3h 4d 5c 7s', 'As Kh Qd Jc 9s', '2h 2d 3s 4c 5h'], 'strong')).toEqual([2]);
    // 同じワンペアなら小さいペア、同じペアなら小さいキッカーが勝つ
    expect(w(['3s 3h 4d 5c 7s', '2s 2h Ad Kc Qs'], 'weak')).toEqual([1]);
    expect(w(['2s 2h Ad Kc Qs', '2d 2c Ah Kh Jd'], 'weak')).toEqual([1]);
    // A は強い札のまま: 役なしどうしは A のある方が負ける。A-2-3-4-5 はストレートなので役なしに負ける
    expect(w(['As 2h 3d 4c 6s', 'Ks Qh Jd 9c 8s'], 'weak')).toEqual([1]);
    expect(w(['As 2h 3d 4c 5s', 'Ks Kh Kd 9c 8s'], 'weak')).toEqual([1]);
    expect(w(['2s 3h 4d 5c 7s', '2h 3d 4c 5s 7h', 'As Kh Qd Jc 9s'], 'weak')).toEqual([0, 1]);
    expect(w(['As Kh Qd Jc 9s', 'Ad Kc Qs Jh 9h'], 'strong')).toEqual([0, 1]);
  });

  it('STRONGER と WEAKER は、くじ引きの手でいつも反対（全員同じ強さのとき以外、両方で勝つ人はいない）', () => {
    const rand = rng(5);
    for (let k = 0; k < 2000; k++) {
      const d = Array.from({ length: 52 }, (_, i) => i);
      for (let i = 51; i > 0; i--) {
        const j = rand(i + 1);
        [d[i], d[j]] = [d[j]!, d[i]!];
      }
      const hs = [0, 1, 2, 3, 4, 5].map((i) => d.slice(i * 5, i * 5 + 5));
      const a = spWinnersOf(hs, 'strong');
      const b = spWinnersOf(hs, 'weak');
      if (a.length < 6) expect(a.some((x) => b.includes(x))).toBe(false);
    }
  });
});

describe('席と参加', () => {
  it('最初の人が賭けるものを選び、全員が立つまで変わらない。6 人まで', () => {
    const t = spNewTable('gsp1');
    const rand = rng(1);
    expect(spSit(t, 'a', 'A', 'money', 0)).toEqual({ seat: 0 });
    expect(t.mode).toBe('money');
    expect(spSit(t, 'a', 'A', 'money', 0)).toHaveProperty('error');
    expect(spSit(t, 'b', 'B', 'store', 0)).toHaveProperty('error');
    for (const p of ['b', 'c', 'd', 'e', 'f']) expect(spSit(t, p, p, 'money', 0)).toHaveProperty('seat');
    expect(spSit(t, 'g', 'G', 'money', 0)).toEqual({ error: '満席です' });
    for (const p of ['a', 'b', 'c', 'd', 'e', 'f']) spStand(t, p, 0, rand);
    expect([t.phase, t.mode]).toEqual(['idle', null]);
    expect(spSit(t, 'b', 'B', 'store', 0)).toEqual({ seat: 0 });
    expect(t.mode).toBe('store');
  });

  it('2 人が参加を押すと 20 秒数え、全員が押したらすぐ始まる。押さなかった人は見ているだけ', () => {
    const t = spNewTable('gsp1');
    const rand = rng(1);
    for (const p of ['a', 'b', 'c']) spSit(t, p, p, 'money', 0);
    expect(spReady(t, 'a', 9 * M, 9 * M, 0, rand)).toContain('参加費');
    expect(spReady(t, 'a', 10 * M, 10 * M, 0, rand)).toBeNull();
    expect(spReady(t, 'a', 10 * M, 10 * M, 0, rand)).toBe('もう参加しています');
    expect(t.deadline).toBe(0);
    spReady(t, 'b', 10 * M, 10 * M, 100, rand);
    expect(t.deadline).toBe(100 + SP.readyMs);
    // 取り消すと 2 人を割るので止まる
    expect(spUnready(t, 'b', 200)).toBeNull();
    expect(t.deadline).toBe(0);
    spReady(t, 'b', 10 * M, 10 * M, 300, rand);
    // 途中で座った人・あとから押した人で、時計は延びない
    spSit(t, 'd', 'd', 'money', 5000);
    expect(t.deadline).toBe(300 + SP.readyMs);
    expect(spTick(t, 300 + SP.readyMs - 1, rand)).toBe(false);
    expect(spTick(t, 300 + SP.readyMs, rand)).toBe(true);
    expect(t.phase).toBe('exchange');
    expect(t.seats.map((s) => s?.inRound ?? null)).toEqual([true, true, false, false, null, null]);
    expect([spLocked(t, 'a'), spLocked(t, 'c'), spLocked(t, 'zz')]).toEqual([true, false, false]);
    expect(spExchange(t, 'c', [], 0, rand)).toBe('この勝負には出ていません');
    expect(spReady(t, 'c', 10 * M, 10 * M, 0, rand)).toContain('勝負中');
    // 勝負中に座っても、時計は変わらない
    const d = t.deadline;
    spSit(t, 'e', 'e', 'money', 0);
    expect(t.deadline).toBe(d);
    // 見ている人は、勝負中でも席を立てる
    spStand(t, 'e', 0, rand);
    expect(t.seats[4]).toBeNull();
    expect(t.phase).toBe('exchange');
  });

  it('合間に切れた人は、参加が取り消され、60 秒で席を立つ', () => {
    const t = spNewTable('gsp1');
    const rand = rng(1);
    for (const p of ['a', 'b', 'c']) spSit(t, p, p, 'money', 0);
    spReady(t, 'a', 10 * M, 0, 0, rand);
    spReady(t, 'b', 10 * M, 0, 0, rand);
    spAway(t, 'b', true, 1000);
    expect(t.seats[1]!.ready).toBe(false);
    expect(t.deadline).toBe(0);
    spTick(t, 1000 + SP.awayMs - 1, rand);
    expect(t.seats[1]).not.toBeNull();
    spTick(t, 1000 + SP.awayMs, rand);
    expect(t.seats[1]).toBeNull();
    expect(t.phase).toBe('lobby');
  });
});

describe('配る・交換', () => {
  it('2〜6 人の全部の人数で、5 枚全部を替えても同じ札は 1 枚もなく、自分が捨てた札は戻らない（くじ引き 1,000 回ずつ）', () => {
    for (let n = 2; n <= 6; n++) {
      for (let k = 0; k < 1000; k++) {
        const { t, rand, now } = table(n, { seed: n * 10_000 + k });
        // 5,000 回 × 札ごとに expect を呼ぶと遅い機械で 5 秒を超えるので、違いを集めて最後に 1 度だけ比べる（確かめる中身は同じ）
        const bad: string[] = [];
        if (new Set(cardsOf(t)).size !== 52) bad.push('52 枚でない');
        const before = t.seats.map((s) => (s ? [...s.hand] : []));
        for (let i = 0; i < n; i++) spExchange(t, `p${i}`, k % 2 ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4].slice(0, rand(6)), now, rand);
        if (t.phase !== 'bet') bad.push(`段階 ${t.phase}`);
        const hands = t.seats.flatMap((s) => (s ? s.hand : []));
        if (hands.length !== n * 5 || new Set(hands).size !== n * 5) bad.push('手札が重なる・足りない');
        for (let i = 0; i < n; i++) {
          const s = t.seats[i]!;
          if (s.discards.some((c) => s.hand.includes(c))) bad.push(`席 ${i}: 捨てた札が戻った`);
          if (s.discards.length !== s.drew) bad.push(`席 ${i}: 捨てた枚数`);
          // 替えていない札は同じ位置に残る
          if (before[i]!.some((c, j) => !s.fresh.includes(j) && s.hand[j] !== c)) bad.push(`席 ${i}: 替えていない札が動いた`);
        }
        if (bad.length > 0) expect.fail(`${n} 人・${k} 回目: ${bad.join('、')}`);
      }
    }
  });

  it('交換は 1 回だけ。位置が不正なら断る。時間切れは替えない', () => {
    const { t, rand, now } = table(3);
    expect(spExchange(t, 'p0', [0, 0], now, rand)).toContain('不正');
    expect(spExchange(t, 'p0', [5], now, rand)).toContain('不正');
    expect(spExchange(t, 'p0', [0, 1, 2, 3, 4, 0], now, rand)).toContain('不正');
    expect(spExchange(t, 'p0', [4, 1], now, rand)).toBeNull();
    expect(spExchange(t, 'p0', [0], now, rand)).toBe('もう決めています');
    // 全員が決めるまで、新しい札は配らない（先に見て決められないように）
    const v = spView(t, 'p0', now);
    expect(v.seats[0]!.decided).toBe(true);
    expect(v.seats[0]!.drew).toBeNull();
    expect(spTick(t, now + SP.exchangeMs, rand)).toBe(true);
    expect(t.phase).toBe('bet');
    expect(t.seats.map((s) => s?.drew ?? null).slice(0, 3)).toEqual([2, 0, 0]);
    expect(spExchange(t, 'p1', [0], now, rand)).toBe('今は交換できません');
  });
});

describe('ベット', () => {
  it('累計で積む。BET は最高額まで、RAISE は最高額を超える。100 万円単位・上限まで・同じ額の送り直しは断る', () => {
    const { t, rand, now } = toBet(3, { limit: [500 * M, 200 * M, 33_500_000] });
    expect(spTop(t).top).toBe(10 * M);
    expect(spBid(t, 'p0', 'bet', 20 * M, now, rand)).toContain('RAISE');
    expect(spBid(t, 'p0', 'raise', 20 * M + 1, now, rand)).toContain('単位');
    expect(spBid(t, 'p0', 'raise', 20.5 * M, now, rand)).toContain('単位');
    expect(spBid(t, 'p0', 'raise', 501 * M, now, rand)).toContain('まで');
    expect(spBid(t, 'p0', 'raise', 20 * M, now, rand)).toBeNull();
    expect(spBid(t, 'p0', 'raise', 20 * M, now, rand)).toBe('もうその額まで賭けています');
    // 先に上げられたら、最高額を超えない RAISE は断る（思っていたより低い順位で積ませない）
    expect(spBid(t, 'p1', 'raise', 20 * M, now, rand)).toContain('最高額が');
    expect(spBid(t, 'p1', 'bet', 15 * M, now, rand)).toBeNull();
    // 上限ちょうどは端数でもよい。上限まで積んだら終わり
    expect(spBid(t, 'p2', 'raise', 33_500_000, now, rand)).toBeNull();
    expect(t.seats[2]!.done).toBe(true);
    expect(spBid(t, 'p2', 'raise', 34 * M, now, rand)).toBe('ベットを終了しています');
    expect(spPot(t)).toBe(20 * M + 15 * M + 33_500_000);
    expect(spBid(t, 'zz', 'bet', 15 * M, now, rand)).toBe('この勝負には出ていません');
  });

  it('最高額が変わると残りを 10 秒に戻す。全体の 120 秒は超えない', () => {
    const { t, rand, now } = toBet(2);
    expect(t.deadline).toBe(now + SP.betMs);
    spBid(t, 'p0', 'raise', 20 * M, now + 1000, rand);
    expect(t.deadline).toBe(now + SP.betMs);
    spBid(t, 'p1', 'raise', 21 * M, now + 25_000, rand);
    expect(t.deadline).toBe(now + 35_000);
    // 最高額を超えない BET では延びない
    let to = 21 * M;
    let at = now + 25_000;
    for (let k = 0; k < 40; k++) {
      at = t.deadline - 1;
      to += M;
      if (spBid(t, k % 2 ? 'p1' : 'p0', 'raise', to, at, rand)) break;
      expect(t.deadline).toBeLessThanOrEqual(now + SP.betCapMs);
      if (t.deadline === now + SP.betCapMs) break;
    }
    expect(t.deadline).toBe(now + SP.betCapMs);
    expect(spTick(t, now + SP.betCapMs, rand)).toBe(true);
    expect(t.phase).toBe('closing');
  });

  it('終了のあとは積めない。最高額の 1 人のほかが終わったら、待たずに締める', () => {
    const { t, rand, now } = toBet(3);
    spEnd(t, 'p0', now, rand);
    expect(spBid(t, 'p0', 'raise', 20 * M, now, rand)).toBe('ベットを終了しています');
    expect(spEnd(t, 'p0', now, rand)).toBe('もう終了しています');
    spBid(t, 'p1', 'raise', 20 * M, now, rand);
    expect(t.phase).toBe('bet');
    spEnd(t, 'p2', now, rand);
    expect(t.phase).toBe('closing');
    expect(t.chooser).toBe(1);
    expect(t.lottery).toBeNull();
  });

  it('最高額でない人だけが残っているときは、その人が決めるまで待つ', () => {
    const { t, rand, now } = toBet(3);
    spBid(t, 'p0', 'raise', 20 * M, now, rand);
    spEnd(t, 'p0', now, rand);
    spEnd(t, 'p1', now, rand);
    expect(t.phase).toBe('bet');
    spBid(t, 'p2', 'raise', 21 * M, now, rand);
    expect(t.phase).toBe('closing');
    expect(t.chooser).toBe(2);
  });
});

describe('追加入札と抽選', () => {
  it('最高額が同じ人だけで追加入札。終了していた人も、並んだ人なら積める', () => {
    const { t, rand, now } = toBet(3);
    spBid(t, 'p0', 'raise', 30 * M, now, rand);
    spBid(t, 'p1', 'bet', 30 * M, now, rand);
    spBid(t, 'p2', 'bet', 20 * M, now, rand);
    for (const p of ['p0', 'p1', 'p2']) spEnd(t, p, now, rand);
    expect(t.phase).toBe('tie');
    expect(t.tie).toEqual({ n: 1, seats: [0, 1], from: 30 * M });
    expect(spBid(t, 'p2', 'raise', 40 * M, now, rand)).toContain('追加入札は');
    expect(spEnd(t, 'p2', now, rand)).toContain('追加入札は');
    expect(spBid(t, 'p1', 'raise', 31 * M, now, rand)).toBeNull();
    // もう 1 人が降りたら決まり
    spEnd(t, 'p0', now, rand);
    expect(t.phase).toBe('closing');
    expect([t.chooser, t.lottery]).toEqual([1, null]);
  });

  it('また並んだら 3 回まで。それでも並べば抽選。必ず 1 人に決まる', () => {
    const { t, rand, now } = toBet(2);
    for (const p of ['p0', 'p1']) spEnd(t, p, now, rand);
    for (let n = 1; n <= 3; n++) {
      expect(t.tie?.n).toBe(n);
      const to = 10 * M + n * M;
      spBid(t, 'p0', 'raise', to, now, rand);
      spBid(t, 'p1', 'bet', to, now, rand);
      for (const p of ['p0', 'p1']) spEnd(t, p, now, rand);
    }
    expect(t.phase).toBe('closing');
    expect(t.lottery).toEqual([0, 1]);
    expect([0, 1]).toContain(t.chooser);
  });

  it('だれも積まなければ、1 回で抽選。全員が上限なら追加入札をしない', () => {
    const a = toBet(3);
    expect(spTick(a.t, a.t.deadline, a.rand)).toBe(true);
    expect(a.t.phase).toBe('tie');
    expect(spTick(a.t, a.t.deadline, a.rand)).toBe(true);
    expect(a.t.phase).toBe('closing');
    expect(a.t.lottery).toEqual([0, 1, 2]);
    // 参加費しか出せない人ばかり: 交換が終わったらすぐ抽選
    const b = toBet(2, { limit: 10 * M });
    expect(b.t.phase).toBe('closing');
    expect(b.t.lottery).toEqual([0, 1]);
  });

  it('抽選は片寄らない（6 人・6,000 回で、どの人も 1/6 の ±15% の中）', () => {
    const rand = rng(77);
    const n = new Array<number>(6).fill(0);
    for (let k = 0; k < 6000; k++) {
      const t = spNewTable('gsp1');
      for (let i = 0; i < 6; i++) spSit(t, `p${i}`, `${i}`, 'money', 0);
      for (let i = 0; i < 6; i++) spReady(t, `p${i}`, 10 * M, 10 * M, 0, rand);
      for (let i = 0; i < 6; i++) spExchange(t, `p${i}`, [], 0, rand);
      expect(t.phase).toBe('closing');
      n[t.chooser]! += 1;
    }
    for (const x of n) expect(Math.abs(x - 1000)).toBeLessThan(150);
  });
});

describe('締め・チョイス・公開・精算', () => {
  /** 決めた手札で、p0 が最高額・p0 が choice を選ぶ勝負の結果 */
  function play(hands: string[], choice: SpChoice, bids: number[]) {
    const { t, rand, now } = toBet(hands.length);
    hands.forEach((h, i) => (t.seats[i]!.hand = hand(h)));
    bids.forEach((b, i) => b > 10 * M && expect(spBid(t, `p${i}`, b > spTop(t).top ? 'raise' : 'bet', b, now, rand)).toBeNull());
    spTick(t, t.deadline, rand);
    expect(t.phase).toBe('closing');
    charge(t, now, rand);
    expect(t.phase).toBe('choice');
    const top = `p${t.chooser}`;
    expect(spChoose(t, top === 'p0' ? 'p1' : 'p0', choice, now)).toBe('チョイス権がありません');
    expect(spChoose(t, top, choice, now)).toBeNull();
    expect(spChoose(t, top, choice, now)).toBe('今は選べません');
    expect(t.phase).toBe('reveal');
    expect(t.payouts).toEqual([]);
    expect(spTick(t, t.deadline, rand)).toBe(true);
    expect(t.phase).toBe('result');
    return { t, rand, now };
  }

  it('勝った人が全員の賭け金をもらう。同じ勝負でも、選び方で勝つ人が変わる', () => {
    const hs = ['2s 3h 4d 5c 7s', 'As Ah Ad Kc Ks', '9s 9h 4c 5d 7c'];
    const w = play(hs, 'weak', [50 * M, 20 * M, 30 * M]);
    expect(w.t.result!.winners).toEqual([0]);
    expect(w.t.payouts).toEqual([{ key: 'sp:gsp1:1:k:win:p0', pid: 'p0', amount: 100 * M, memo: 'SELECTION POKER: 勝ち（総取り）' }]);
    expect(spRoundResults(w.t).map((r) => r.net)).toEqual([50 * M, -20 * M, -30 * M]);
    const s = play(hs, 'strong', [50 * M, 20 * M, 30 * M]);
    expect(s.t.result!.winners).toEqual([1]);
    expect(spRoundResults(s.t).map((r) => r.net)).toEqual([-50 * M, 80 * M, -30 * M]);
    const rec = spGameRecord(s.t, 123)!;
    expect(rec).toMatchObject({ id: 'sp:gsp1:1:k', at: 123, mode: 'money', pot: 100 * M, choice: 'strong', chooser: '会社0', lottery: false });
    expect(rec.rows.map((r) => r.win)).toEqual([false, true, false]);
  });

  it('共同勝利は等分。端数は席の順に 1 円ずつで、払う合計は必ず場の額と同じ', () => {
    const { t, rand, now } = toBet(3, { limit: [10 * M, 10 * M, 10_000_001] });
    ['2s 3h 4d 5c 7s', '2h 3d 4c 5s 7h', '2d 3c 4s 5h 7d'].forEach((h, i) => (t.seats[i]!.hand = hand(h)));
    spBid(t, 'p2', 'raise', 10_000_001, now, rand);
    charge(t, now, rand);
    spChoose(t, 'p2', 'weak', now);
    spTick(t, t.deadline, rand);
    expect(t.result!.winners).toEqual([0, 1, 2]);
    expect(t.payouts.map((p) => p.amount)).toEqual([10_000_001, 10_000_000, 10_000_000]);
    expect(t.payouts.reduce((a, p) => a + p.amount, 0)).toBe(t.result!.pot);
  });

  it('選ばないと STRONGER。結果のあと、参加を押した人だけで次の勝負', () => {
    const { t, rand, now } = toBet(3);
    spBid(t, 'p1', 'raise', 20 * M, now, rand);
    spTick(t, t.deadline, rand);
    charge(t, now, rand);
    spTick(t, t.deadline, rand);
    expect(t.choice).toBe('strong');
    expect(t.order).toEqual([2, 0, 1]);
    spTick(t, t.deadline, rand);
    expect(t.phase).toBe('result');
    expect(spReady(t, 'p0', 50 * M, 50 * M, now, rand)).toBeNull();
    expect(spReady(t, 'p2', 50 * M, 50 * M, now, rand)).toBeNull();
    const end = t.deadline;
    spTick(t, end, rand);
    expect(t.phase).toBe('lobby');
    expect(t.deadline).toBe(end + SP.readyMs);
    expect(t.seats.every((s) => !s || (s.hand.length === 0 && s.bid === 0))).toBe(true);
    spTick(t, t.deadline, rand);
    expect(t.phase).toBe('exchange');
    expect(t.round).toBe(2);
    expect(t.seats.slice(0, 3).map((s) => s!.inRound)).toEqual([true, false, true]);
  });

  it('途中で資産が減っていたら、引けた額で最高額を決め直す。参加費に足りない人は失格で、勝てない', () => {
    const { t, rand, now } = toBet(3);
    ['As Ah Ad Kc Ks', '2s 3h 4d 5c 7s', '9s 9h 4c 5d 7c'].forEach((h, i) => (t.seats[i]!.hand = hand(h)));
    spBid(t, 'p0', 'raise', 90 * M, now, rand);
    spBid(t, 'p1', 'bet', 40 * M, now, rand);
    spTick(t, t.deadline, rand);
    expect(t.chooser).toBe(0);
    // p0 は 9,000 万円のはずが 300 万円しか引けなかった（参加費に足りない。引けた分は場に残る）
    charge(t, now, rand, (pid, a) => (pid === 'p0' ? { paid: 3 * M, owed: 0 } : { paid: a, owed: pid === 'p1' ? 5 * M : 0 }));
    expect(t.phase).toBe('choice');
    expect(t.chooser).toBe(1);
    expect(t.seats[0]!.out).toBe(true);
    // 同じ返事が 2 度来ても変わらない
    spCharged(t, [{ pid: 'p1', paid: 0, owed: 0 }], now, rand);
    expect(t.seats[1]!.bid).toBe(40 * M);
    spChoose(t, 'p1', 'strong', now);
    spTick(t, t.deadline, rand);
    // いちばん強い p0 は失格なので、次に強い p2 が勝つ。場は引けた額だけ
    expect(t.result!.winners).toEqual([2]);
    expect(t.payouts.map((p) => p.amount)).toEqual([53 * M]);
    expect(spRoundResults(t).map((r) => r.net)).toEqual([-3 * M, -40 * M, 43 * M]);
  });

  it('途中で席を立った人も最後まで勝敗に残り、勝てば受け取る。席は結果で空く', () => {
    const { t, rand, now } = table(3);
    t.seats[2]!.hand = hand('As Ah Ad Kc Ks');
    t.seats[0]!.hand = hand('2s 3h 4d 5c 7s');
    t.seats[1]!.hand = hand('9s 9h 4c 5d 7c');
    spStand(t, 'p2', now, rand);
    expect(t.seats[2]!.leaving).toBe(true);
    spExchange(t, 'p0', [], now, rand);
    spExchange(t, 'p1', [], now, rand);
    expect(t.phase).toBe('bet');
    expect(t.seats[2]!.done).toBe(true);
    spBid(t, 'p0', 'raise', 20 * M, now, rand);
    spEnd(t, 'p1', now, rand);
    charge(t, now, rand);
    spChoose(t, 'p0', 'strong', now);
    spTick(t, t.deadline, rand);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['p2', 40 * M]]);
    expect(t.seats[2]).toBeNull();
    expect(spRoundResults(t).map((r) => r.pid)).toEqual(['p0', 'p1', 'p2']);
  });

  it('全員が途中で立っても勝負は最後まで進み、台が空く（結果と支払いは残る）', () => {
    const { t, rand, now } = toBet(2);
    spStand(t, 'p0', now, rand);
    spStand(t, 'p1', now, rand);
    expect(t.phase).toBe('closing');
    charge(t, now, rand);
    expect(t.deadline).toBe(now + SP.choiceAwayMs + SP.lotteryMs);
    spTick(t, t.deadline, rand);
    spTick(t, t.deadline, rand);
    expect([t.phase, t.mode]).toEqual(['idle', null]);
    expect(t.payouts.reduce((a, p) => a + p.amount, 0)).toBe(20 * M);
    expect(spRoundResults(t).length).toBe(2);
  });
});

describe('秘密と復帰', () => {
  it('手札・上限・所持金・ツケは本人だけ。公開の段階から手札はみんなに。チョイス権は締めで決まるまで出さない', () => {
    const { t, rand, now } = toBet(3, { limit: [111 * M, 222 * M, 333 * M] });
    const secret = (pid: string | null) => {
      const v = spView(t, pid, now);
      const others = t.seats.flatMap((s) => (s && s.pid !== pid ? [s] : []));
      const txt = JSON.stringify(v);
      for (const s of others) expect(txt).not.toContain(JSON.stringify(s.hand));
      expect(v.seats.every((s) => !s || (s.hand === null && s.handName === null && !('limit' in s) && !('cash' in s) && !('owed' in s)))).toBe(true);
      return v;
    };
    expect(secret('p0').hole).toEqual(t.seats[0]!.hand);
    expect(secret('p0').limit).toBe(111 * M);
    expect(secret(null)).toMatchObject({ me: -1, hole: null, limit: 0, cash: 0, owed: 0 });
    spTick(t, t.deadline, rand);
    spTick(t, t.deadline, rand);
    expect(t.phase).toBe('closing');
    expect(secret('p1').chooser).toBe(-1);
    charge(t, now, rand, (_, a) => ({ paid: a, owed: 3 * M }));
    expect(secret('p1')).toMatchObject({ chooser: t.chooser, owed: 3 * M, lottery: 3 });
    expect(secret(null).owed).toBe(0);
    spChoose(t, `p${t.chooser}`, 'weak', now);
    expect(spView(t, null, now).seats.slice(0, 3).map((s) => s!.hand)).toEqual(t.seats.slice(0, 3).map((s) => s!.hand));
    // 公開の間は、勝った人を様子に入れない（結果の段階から）
    expect(spView(t, null, now).result).toBeNull();
    spTick(t, t.deadline, rand);
    expect(spView(t, null, now).result!.winners.length).toBeGreaterThan(0);
  });

  /** 見る人（p0 と観戦）に届く様子を、勝負の始めから順に集める */
  function watchBoth(n: number, seed: number, steps: ((t: SpTable, now: number, rand: (n: number) => number) => void)[]) {
    const { t, rand, now } = toBet(n, { limit: [500 * M, 500 * M, 500 * M, 500 * M], seed });
    const seen: string[] = [];
    for (const f of steps) {
      f(t, now, rand);
      seen.push(JSON.stringify([spView(t, 'p0', now), spView(t, null, now)]));
    }
    return { t, seen, rand, now };
  }

  it('ベットの間は、だれがいくら賭けたかを区別できない（p1 と p2 の額を入れ替えても、ほかの人に届く様子は 1 文字も変わらない）', () => {
    const run = (hi: string, lo: string) =>
      watchBoth(3, 77, [
        (t, now, r) => spBid(t, lo, 'raise', 20 * M, now, r),
        (t, now, r) => spBid(t, hi, 'raise', 60 * M, now, r),
        (t, now, r) => spBid(t, lo, 'bet', 45 * M, now, r),
        // 上限まで積んで自動で終わったのも、だれか分からない
        (t, now, r) => spBid(t, hi, 'raise', 500 * M, now, r),
        (t, now, r) => (spEnd(t, 'p0', now, r), spEnd(t, lo, now, r)),
      ]);
    const a = run('p1', 'p2');
    const b = run('p2', 'p1');
    expect(a.t.phase).toBe('closing');
    expect(a.seen.slice(0, 4)).toEqual(b.seen.slice(0, 4));
    // 締めたあとも、額はどこにも入っていない（終了を押した人の名前だけが違う）
    expect(a.seen[4]).not.toContain('45000000');
    expect(JSON.parse(a.seen[4]!)[0].seats.slice(0, 3).map((s: { bid: number | null }) => s.bid)).toEqual([10 * M, null, null]);
    // 本人には自分の額が届く
    const own = spView(a.t, 'p1', a.now);
    expect([own.seats[1]!.bid, own.seats[1]!.act, own.seats[2]!.bid, own.seats[2]!.act]).toEqual([500 * M, 'raise', null, null]);
    // チョイスと公開の間も伏せる。最高額も場の合計も出さない（チョイス権の人の額が分かってしまう）
    charge(a.t, a.now, a.rand);
    expect(a.t.phase).toBe('choice');
    for (const step of ['choice', 'reveal']) {
      for (const pid of ['p0', 'p2', null]) {
        const v = spView(a.t, pid, a.now);
        expect([v.phase, v.top, v.pot, v.antes, v.chooser]).toEqual([step, 0, null, 30 * M, 1]);
        const txt = JSON.stringify({ ...v, limit: 0, cash: 0, log: v.log.filter((l) => !l.startsWith('最高額が')) });
        expect(txt).not.toMatch(/500,?000,?000/);
        if (pid !== 'p2') expect(txt).not.toMatch(/45,?000,?000/);
      }
      if (step === 'choice') spChoose(a.t, 'p1', 'weak', a.now);
    }
    // 結果で全員の額を明かす
    spTick(a.t, a.t.deadline, a.rand);
    const end = spView(a.t, null, a.t.startAt);
    expect(end.result!.rows.map((r) => r.bid)).toEqual([10 * M, 500 * M, 45 * M]);
    expect(end.pot).toBe(555 * M);
  });

  it('追加入札の間は、だれが並んでいるかを区別できない（人数だけ）。並んだ本人には分かる', () => {
    const run = (x: string, y: string, z: string) =>
      watchBoth(4, 78, [
        (t, now, r) => (spBid(t, x, 'raise', 30 * M, now, r), spBid(t, y, 'bet', 30 * M, now, r)),
        // z はベットの間に終える。ほかは時間切れで追加入札へ
        (t, _, r) => void spTick(t, t.deadline, r),
        (t, now, r) => spBid(t, y, 'raise', 40 * M, now, r),
        (t, now, r) => spBid(t, x, 'bet', 40 * M, now, r),
        (t, now, r) => spEnd(t, y, now, r),
        (t, now, r) => (spEnd(t, x, now, r), void z),
      ]);
    const a = run('p1', 'p2', 'p3');
    const b = run('p3', 'p1', 'p2');
    expect(a.t.phase).toBe('tie');
    expect(a.t.tie).toMatchObject({ n: 2, seats: [1, 2] });
    expect(b.t.tie).toMatchObject({ n: 2, seats: [1, 3] });
    expect(a.seen).toEqual(b.seen);
    expect(spView(a.t, 'p0', a.now).tie).toEqual({ n: 2, count: 2, mine: false });
    expect(spView(a.t, 'p1', a.now).tie).toEqual({ n: 2, count: 2, mine: true });
  });

  it('サーバーが止まって戻った: 締めの前は中止（お金は動いていない）。締めのあとは同じ手札と額で続く', () => {
    const a = toBet(2);
    spBid(a.t, 'p0', 'raise', 20 * M, a.now, a.rand);
    const t1 = JSON.parse(JSON.stringify(a.t)) as SpTable;
    spRestore(t1, 9000);
    expect(t1.phase).toBe('lobby');
    expect(t1.payouts).toEqual([]);
    expect(t1.seats.slice(0, 2).every((s) => s!.awaySince === 9000 && s!.bid === 0 && !s!.ready)).toBe(true);
    spEnd(a.t, 'p1', a.now, a.rand);
    const t2 = JSON.parse(JSON.stringify(a.t)) as SpTable;
    spRestore(t2, 9000);
    expect(t2.phase).toBe('closing');
    charge(t2, 9000, a.rand);
    const t3 = JSON.parse(JSON.stringify(t2)) as SpTable;
    spRestore(t3, 20_000);
    expect(t3.deadline).toBe(20_000 + SP.choiceMs);
    spTick(t3, t3.deadline, a.rand);
    spTick(t3, t3.deadline, a.rand);
    expect(t3.payouts.reduce((x, p) => x + p.amount, 0)).toBe(30 * M);
    expect(t3.result!.rows.map((r) => r.hand)).toEqual(a.t.seats.slice(0, 2).map((s) => s!.hand));
  });

  it('でたらめな操作を 300 勝負ぶん続けても、いつも最後まで進み、払う合計は引いた合計と同じ', () => {
    const rand = rng(2026);
    let games = 0;
    const t = spNewTable('gsp1');
    let now = 0;
    const pids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    let charged = 0;
    let paid = 0;
    for (let k = 0; k < 400_000 && games < 300; k++) {
      now += rand(900);
      const p = pids[rand(pids.length)]!;
      const { top } = spTop(t);
      switch (rand(12)) {
        case 0:
          spSit(t, p, p, t.mode ?? 'money', now);
          break;
        case 1:
        case 2:
          spReady(t, p, (rand(40) + 5) * M + rand(3), rand(50) * M, now, rand);
          break;
        case 3:
          if (rand(12) === 0) spStand(t, p, now, rand);
          break;
        case 4:
          if (rand(6) === 0) spAway(t, p, rand(2) === 0, now);
          break;
        case 5:
        case 6:
          spExchange(t, p, [0, 1, 2, 3, 4].slice(0, rand(6)), now, rand);
          break;
        case 7:
          spBid(t, p, 'raise', top + (rand(5) + 1) * M, now, rand);
          break;
        case 8:
          spBid(t, p, 'bet', top, now, rand);
          break;
        case 9:
          spEnd(t, p, now, rand);
          break;
        case 10:
          spChoose(t, p, rand(2) ? 'strong' : 'weak', now);
          break;
      }
      spTick(t, now, rand);
      if (t.phase === 'closing') {
        t.chargeKey = `k${games}`;
        const rows = spCharges(t).map((c) => ({ pid: c.pid, paid: rand(20) === 0 ? 0 : c.amount, owed: 0 }));
        charged += rows.reduce((a, r) => a + r.paid, 0);
        spCharged(t, rows, now, rand);
        games += 1;
      }
      for (const x of t.payouts) paid += x.amount;
      t.payouts = [];
      const hs = t.seats.flatMap((s) => (s?.inRound ? s.hand : []));
      expect(new Set(hs).size).toBe(hs.length);
    }
    expect(games).toBe(300);
    // 最後の勝負を終わらせる
    for (let k = 0; k < 6 && t.phase !== 'lobby' && t.phase !== 'idle' && t.phase !== 'result'; k++) {
      spTick(t, t.deadline, rand);
      for (const x of t.payouts) paid += x.amount;
      t.payouts = [];
    }
    expect(paid).toBe(charged);
  });
});
