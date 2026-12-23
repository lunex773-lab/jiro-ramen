// ニム零式（高級カジノ・4 人固定・3 ラウンド。計画 docs/NIM_ZERO_PLAN.md）の決まり

import { describe, expect, it } from 'vitest';
import {
  NZ,
  csMe,
  csNewRow,
  csRecord,
  nzAgain,
  nzAway,
  nzBet,
  nzCap,
  nzCharged,
  nzCharges,
  nzGameRecord,
  nzGameView,
  nzLive,
  nzLocked,
  nzNewTable,
  nzPayoutsDone,
  nzPlay,
  nzPrepReady,
  nzPrepared,
  nzProof,
  nzRestore,
  nzResult,
  nzRoundResults,
  nzShuffle,
  nzSit,
  nzStand,
  nzTick,
  nzTotals,
  nzUpgrade,
  nzVerify,
  nzView,
  sha256,
  type NzAct,
  type NzTable,
} from '../src';

const M = 1_000_000;
function rng(seed: number) {
  let a = seed >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
}

/** 1 台を、サーバーの代わりに進める */
class World {
  t: NzTable = nzNewTable('gnz1');
  now = 1000;
  rand: (n: number) => number;
  uid = 0;
  /** 会社のお金（払いの鍵は一度だけ） */
  money: Record<string, number> = {};
  limits: Record<string, number> = {};
  paid = new Set<string>();

  constructor(seed = 1, limits: number[] = [1000 * M, 1000 * M, 1000 * M, 1000 * M]) {
    this.rand = rng(seed);
    limits.forEach((x, i) => {
      this.money[`p${i}`] = 1000 * M;
      this.limits[`p${i}`] = x;
    });
  }

  sitAll(): this {
    for (let i = 0; i < 4; i++) expect(nzSit(this.t, `p${i}`, `会社${i}`, 1000 * M, this.now)).toEqual({ seat: i });
    return this;
  }

  /** 締め切りまで進める */
  skip(): this {
    this.now = Math.max(this.now, this.t.deadline);
    nzTick(this.t, this.now, this.rand, () => `m${++this.uid}`);
    return this;
  }

  /** 払いを会社に入れる */
  pay(): this {
    for (const p of this.t.payouts) {
      expect(this.paid.has(p.key), p.key).toBe(false);
      this.paid.add(p.key);
      this.money[p.pid]! += p.amount;
    }
    nzPayoutsDone(this.t, this.t.payouts.map((p) => p.key));
    return this;
  }

  prep(): this {
    expect(this.t.phase).toBe('prep');
    this.pay();
    expect(nzPrepReady(this.t)).toBe(true);
    nzPrepared(this.t, Object.entries(this.limits).map(([pid, limit]) => ({ pid, limit, cash: Math.min(limit, this.money[pid]!) })), this.now, this.rand);
    return this;
  }

  /** 賭けの段階まで */
  toBet(): this {
    if (this.t.phase === 'idle') this.sitAll();
    if (this.t.phase === 'lobby') this.skip();
    if (this.t.phase === 'result') this.skip();
    if (this.t.phase === 'prep') this.prep();
    expect(this.t.phase).toBe('deal');
    this.skip();
    expect(this.t.phase).toBe('bet');
    return this;
  }

  /** 番の人が賭ける */
  bet(a: NzAct, to?: number): this {
    expect(nzBet(this.t, this.t.seats[this.t.turn]!.pid, a, to, this.t.seq, this.now)).toBeNull();
    return this;
  }

  charge(edit: (pid: string, amount: number) => number = (_, a) => a): this {
    expect(this.t.phase).toBe('closing');
    const rows = nzCharges(this.t).map((c) => {
      const paid = edit(c.pid, c.amount);
      this.money[c.pid]! -= paid;
      return { pid: c.pid, paid, owed: 0 };
    });
    nzCharged(this.t, rows, this.now);
    return this;
  }

  /** 手札を決めておく（位置はそのまま、数字だけ変える） */
  deal(hands: number[][]): this {
    const seal = this.t.seals.at(-1)!;
    hands.forEach((h, i) => {
      const s = this.t.seats[i]!;
      s.hand = s.hand.map((c, k) => ({ p: c.p, v: h[k]! }));
      for (const c of s.hand) seal.deck[c.p] = c.v;
    });
    return this;
  }

  play(v: number): this {
    const s = this.t.seats[this.t.turn]!;
    const c = s.hand.find((x) => x.v === v)!;
    expect(c, `${s.name} の手札に ${v}`).toBeTruthy();
    expect(nzPlay(this.t, s.pid, c.p, this.t.seq, this.now)).toBeNull();
    return this;
  }

  /** 全員 CALL して札の番へ */
  calls(): this {
    while (this.t.phase === 'bet') this.bet('call');
    return this.charge();
  }
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, x) => a + x, 0);

describe('ニム零式: 配る', () => {
  it('0〜3 が 10 枚ずつの 40 枚。毎ラウンド切り直し、4 枚ずつ重ならずに配る（残りは 24 枚）', () => {
    const deck = nzShuffle(rng(3));
    expect(deck).toHaveLength(40);
    for (let v = 0; v < 4; v++) expect(deck.filter((x) => x === v)).toHaveLength(10);
    const w = new World(5).toBet();
    const cards = w.t.seats.flatMap((s) => s!.hand);
    expect(cards).toHaveLength(16);
    expect(new Set(cards.map((c) => c.p)).size).toBe(16);
    for (const s of w.t.seats) expect(s!.hand).toHaveLength(4);
    for (const c of cards) expect(w.t.seals[0]!.deck[c.p]).toBe(c.v);
    const first = w.t.seals[0]!;
    w.calls();
    while (w.t.phase === 'play') w.skip();
    w.skip().skip().prep();
    expect(w.t.round).toBe(2);
    expect(w.t.seals).toHaveLength(2);
    expect(w.t.seals[1]!.deck).not.toEqual(first.deck);
    expect(w.t.seals[1]!.seed).not.toBe(first.seed);
  });

  it('40 枚の並びに偏りがない（それぞれの位置に、どの数字も 1/4 ずつ）', () => {
    const rand = rng(99);
    const n = 5000;
    const c = Array.from({ length: 40 }, () => [0, 0, 0, 0]);
    for (let k = 0; k < n; k++) nzShuffle(rand).forEach((v, p) => (c[p]![v]! += 1));
    for (const row of c) for (const x of row) expect(Math.abs(x / n - 0.25)).toBeLessThan(0.03);
  });

  it('4 人そろわないと始まらない。だれかが立つ・切れると数え直し', () => {
    const w = new World();
    for (let i = 0; i < 3; i++) nzSit(w.t, `p${i}`, `会社${i}`, 1000 * M, w.now);
    expect(w.t.deadline).toBe(0);
    expect(nzTick(w.t, w.now + 1e9, w.rand, () => 'x')).toBe(false);
    expect(w.t.phase).toBe('lobby');
    nzSit(w.t, 'p3', '会社3', 1000 * M, w.now);
    expect(w.t.deadline).toBe(w.now + NZ.matchedMs);
    nzAway(w.t, 'p1', true, w.now + 100);
    expect(w.t.deadline).toBe(0);
    nzAway(w.t, 'p1', false, w.now + 200);
    expect(w.t.deadline).toBe(w.now + 200 + NZ.matchedMs);
    nzStand(w.t, 'p2', w.now + 300);
    expect(w.t.deadline).toBe(0);
    expect(w.t.seats[2]).toBeNull();
    expect(nzSit(w.t, 'p9', '会社9', 29 * M, w.now)).toEqual({ error: expect.stringContaining('¥30,000,000') });
    expect(nzSit(w.t, 'p9', '会社9', 30 * M, w.now + 400)).toEqual({ seat: 2 });
    expect(nzSit(w.t, 'p8', '会社8', 1000 * M, w.now)).toEqual({ error: '満席です' });
    w.now += 400;
    w.skip();
    expect(w.t.phase).toBe('prep');
    expect(nzSit(w.t, 'p8', '会社8', 1000 * M, w.now)).toEqual({ error: expect.stringContaining('対局中') });
  });
});

describe('ニム零式: 賭ける', () => {
  it('最初の人は抽選、次のラウンドから時計回りに移る。賭けも札も同じ人から', () => {
    const seen = new Set<number>();
    for (let seed = 1; seed < 30; seed++) {
      const w = new World(seed).toBet();
      const lead = w.t.lead;
      seen.add(lead);
      expect(w.t.first).toBe(lead);
      expect(w.t.turn).toBe(lead);
      w.calls();
      expect(w.t.turn).toBe(lead);
      while (w.t.phase === 'play') w.skip();
      w.skip().toBet();
      expect(w.t.first).toBe((lead + 1) % 4);
      expect(w.t.turn).toBe((lead + 1) % 4);
    }
    expect(seen.size).toBe(4);
  });

  it('全員 CALL なら参加費だけで決まる。操作の番・通し番号が違うと断る', () => {
    const w = new World(1).toBet();
    const a = w.t.first;
    const other = `p${(a + 1) % 4}`;
    expect(nzBet(w.t, other, 'call', undefined, w.t.seq, w.now)).toBe('あなたの番ではありません');
    expect(nzBet(w.t, 'zz', 'call', undefined, w.t.seq, w.now)).toBe('あなたの番ではありません');
    expect(nzPlay(w.t, `p${a}`, 0, w.t.seq, w.now)).toBe('今は札を出せません');
    const seq = w.t.seq;
    w.bet('call');
    // 送り直し（前の番号）は受け付けない
    expect(nzBet(w.t, other, 'fold', undefined, seq, w.now)).toBe('もう受け付けた操作です');
    w.bet('call').bet('call').bet('call');
    expect(w.t.phase).toBe('closing');
    expect(nzCharges(w.t)).toEqual([0, 1, 2, 3].map((i) => ({ pid: `p${i}`, amount: 10 * M })));
  });

  it('RAISE のたびに、ほかの全員がもう一度答える。4 回まで。額は単位・今の最高額・上限を確かめる', () => {
    const w = new World(1, [500 * M, 80 * M + 5, 300 * M, 400 * M]).toBet();
    const me = () => `p${w.t.turn}`;
    const raise = (to: number) => nzBet(w.t, me(), 'raise', to, w.t.seq, w.now);
    expect(nzCap(w.t)).toBe(80 * M);
    expect(raise(10 * M)).toContain('超える額');
    expect(raise(11 * M + 1)).toContain('単位');
    expect(raise(81 * M)).toContain('払える額');
    expect(nzBet(w.t, me(), 'raise', undefined, w.t.seq, w.now)).toBeTruthy();
    expect(raise(20 * M)).toBeNull();
    expect(raise(30 * M)).toBeNull();
    expect(raise(40 * M)).toBeNull();
    const last = w.t.turn;
    expect(raise(80 * M)).toBeNull();
    expect(raise(80 * M)).toContain('4 回まで');
    // 残りの 3 人が答えたら終わり（最後に RAISE した人にはもう聞かない）
    w.bet('call').bet('call').bet('call');
    expect(w.t.phase).toBe('closing');
    expect(w.t.bets.filter((b) => b.a === 'raise')).toHaveLength(4);
    expect(w.t.bets.at(-1)!.s).toBe((last + 3) % 4);
    expect(nzCharges(w.t).every((c) => c.amount === 80 * M)).toBe(true);
  });

  it('いちばん貧しい人が FOLD すると、上限は残りの人で決まる。FOLD した人の番は来ない', () => {
    const w = new World(1).toBet();
    const poor = w.t.turn;
    w.t.seats[poor]!.limit = 30 * M;
    expect(nzCap(w.t)).toBe(30 * M);
    w.bet('fold');
    expect(nzCap(w.t)).toBe(1000 * M);
    w.bet('raise', 500 * M);
    const turns: number[] = [];
    while (w.t.phase === 'bet') {
      turns.push(w.t.turn);
      w.bet('call');
    }
    expect(turns).not.toContain(poor);
    expect(turns).toHaveLength(2);
    // 途中で降りた人は、出した分（参加費）だけ
    expect(nzCharges(w.t).find((c) => c.pid === `p${poor}`)!.amount).toBe(10 * M);
    w.charge();
    while (w.t.phase === 'play') {
      expect(w.t.turn).not.toBe(poor);
      w.skip();
    }
  });

  it('3 人が FOLD したら残りの 1 人の勝ち（札は出さない）。賞金は降りた人の拠出金', () => {
    const w = new World(2).toBet();
    // 5,000 万円を出した 2 人も、3 人目の 6,000 万円に降りた（出した分は戻らない）
    w.bet('raise', 50 * M).bet('call').bet('raise', 60 * M).bet('fold').bet('fold').bet('fold');
    expect(w.t.phase).toBe('closing');
    expect(nzLive(w.t)).toHaveLength(1);
    const winner = nzLive(w.t)[0]!;
    w.charge();
    const r = nzResult(w.t)!;
    expect(r).toMatchObject({ end: 'sole', loser: -1, pot: 170 * M, prize: 110 * M });
    expect(r.rows.find((x) => x.seat === winner)).toMatchObject({ win: true, won: 170 * M, net: 110 * M });
    w.pay();
    expect(w.money[`p${winner}`]).toBe(1110 * M);
    expect(sum(w.money)).toBe(4000 * M);
  });

  it('賭けの時間切れは FOLD。30 秒ちょうどまで待つ', () => {
    const w = new World(1).toBet();
    const i = w.t.turn;
    expect(w.t.deadline).toBe(w.now + 30_000);
    expect(nzTick(w.t, w.t.deadline - 1, w.rand, () => 'x')).toBe(false);
    w.skip();
    expect(w.t.seats[i]).toMatchObject({ fold: true, act: 'fold' });
    expect(w.t.bets).toEqual([{ s: i, a: 'fold', to: 10 * M, auto: true }]);
    expect(w.t.turn).toBe((i + 1) % 4);
  });
});

describe('ニム零式: 札を出す', () => {
  const start = (hands: number[][], seed = 1) => {
    const w = new World(seed).toBet().deal(hands).calls();
    // 最初の人を席 0 に合わせる
    if (w.t.first !== 0) {
      w.t.first = 0;
      w.t.turn = 0;
    }
    return w;
  };

  it('合計を 10 以上にした人が負け。残りの 3 人で賞金を分ける（端数は最初の人から 1 円ずつ）', () => {
    const w = start([
      [3, 0, 0, 0],
      [3, 0, 0, 0],
      [3, 0, 0, 0],
      [2, 0, 0, 0],
    ]);
    w.play(3).play(3).play(3);
    expect(w.t.total).toBe(9);
    expect(w.t.phase).toBe('play');
    w.play(2);
    expect(w.t).toMatchObject({ phase: 'fall', total: 11, loser: 3 });
    w.skip();
    const r = nzResult(w.t)!;
    expect(r).toMatchObject({ end: 'bust', loser: 3, total: 11, pot: 40 * M, prize: 10 * M });
    expect(r.rows.map((x) => x.won)).toEqual([13_333_334, 13_333_333, 13_333_333, 0]);
    expect(r.rows.map((x) => x.win)).toEqual([true, true, true, false]);
    w.pay();
    expect(sum(w.money)).toBe(4000 * M);
    expect(w.money.p3).toBe(990 * M);
  });

  it('ちょうど 10 でも負け。0 は何枚でも出せる', () => {
    const w = start([
      [0, 0, 3, 1],
      [0, 0, 3, 1],
      [0, 0, 3, 1],
      [0, 0, 1, 1],
    ]);
    for (let k = 0; k < 8; k++) w.play(0);
    expect(w.t.total).toBe(0);
    w.play(3).play(3).play(3).play(1);
    expect(w.t).toMatchObject({ phase: 'fall', total: 10, loser: 3 });
  });

  it('出し切っても 10 に届かなければ引き分け: 残った人に返し、FOLD した人の分は等分', () => {
    const w = new World(1).toBet();
    w.t.first = 0;
    w.t.turn = 0;
    w.deal([
      [0, 0, 0, 1],
      [0, 0, 1, 1],
      [2, 2, 2, 2],
      [3, 3, 3, 3],
    ]);
    w.bet('raise', 15 * M).bet('call').bet('fold').bet('fold').charge();
    while (w.t.phase === 'play') w.skip();
    expect(w.t).toMatchObject({ phase: 'fall', total: 3, loser: -1 });
    w.skip();
    const r = nzResult(w.t)!;
    expect(r).toMatchObject({ end: 'draw', prize: 20 * M });
    expect(r.rows.map((x) => x.net)).toEqual([10 * M, 10 * M, -10 * M, -10 * M]);
    expect(r.rows.some((x) => x.win)).toBe(false);
    expect(nzRoundResults(w.t).map((x) => x.nz.out)).toEqual(['draw', 'draw', 'fold', 'fold']);
  });

  it('手札にない札・使った札・手番の外・送り直しは出せない', () => {
    const w = start([
      [1, 1, 1, 1],
      [1, 1, 1, 1],
      [1, 1, 1, 1],
      [1, 1, 1, 1],
    ]);
    const mine = w.t.seats[0]!.hand.map((c) => c.p);
    const theirs = w.t.seats[1]!.hand[0]!.p;
    expect(nzPlay(w.t, 'p0', theirs, w.t.seq, w.now)).toBe('その札は手札にありません');
    expect(nzPlay(w.t, 'p0', 39, w.t.seq, w.now)).toBe('その札は手札にありません');
    expect(nzPlay(w.t, 'p1', theirs, w.t.seq, w.now)).toBe('あなたの番ではありません');
    const seq = w.t.seq;
    expect(nzPlay(w.t, 'p0', mine[0]!, seq, w.now)).toBeNull();
    expect(nzPlay(w.t, 'p0', mine[1]!, seq, w.now)).toBe('あなたの番ではありません');
    w.play(1).play(1).play(1);
    expect(nzPlay(w.t, 'p0', mine[0]!, w.t.seq, w.now)).toBe('その札は手札にありません');
    expect(nzPlay(w.t, 'p0', mine[1]!, seq, w.now)).toBe('もう受け付けた操作です');
    expect(w.t.total).toBe(4);
  });

  it('札の時間切れは、サーバーが手札から無作為に 1 枚（偏りなし）', () => {
    const c = [0, 0, 0, 0];
    const rand = rng(7);
    for (let k = 0; k < 2000; k++) {
      const w = start([
        [0, 1, 2, 3],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ]);
      w.rand = rand;
      w.skip();
      expect(w.t.plays[0]).toMatchObject({ s: 0, auto: true });
      c[w.t.plays[0]!.v]! += 1;
    }
    for (const x of c) expect(Math.abs(x / 2000 - 0.25)).toBeLessThan(0.04);
  });

  it('自由に進めても、必ず 3 ラウンドで終わり、お金の合計は変わらない（300 対局）', () => {
    const ends = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const w = new World(seed, [1000 * M, 77 * M + 123, 250 * M, 90 * M]).sitAll().skip();
      const act = rng(seed * 31);
      for (let guard = 0; guard < 300 && w.t.phase !== 'final'; guard++) {
        if (w.t.phase === 'prep') w.prep();
        else if (w.t.phase === 'closing') w.charge();
        else if (w.t.phase === 'bet') {
          const x = act(10);
          const cap = nzCap(w.t);
          if (x < 3 && w.t.raises < NZ.raises && cap > w.t.top) w.bet('raise', w.t.top + M * (1 + act((cap - w.t.top) / M)));
          else w.bet(x < 8 ? 'call' : 'fold');
        } else if (w.t.phase === 'play') {
          const h = w.t.seats[w.t.turn]!.hand;
          w.play(h[act(h.length)]!.v);
        } else w.skip();
      }
      expect(w.t.phase).toBe('final');
      expect(w.t.rounds).toHaveLength(3);
      w.pay();
      expect(sum(w.money)).toBe(4000 * M);
      for (const r of w.t.rounds) {
        ends.add(r.end);
        expect(r.rows.reduce((a, x) => a + x.net, 0)).toBe(0);
        // 残った人の拠出金はみな同じ
        const kept = r.rows.filter((x) => !x.fold && !x.out);
        expect(new Set(kept.map((x) => x.paid)).size).toBe(1);
        if (r.end === 'bust') expect(r.total).toBeGreaterThanOrEqual(10);
        if (r.end === 'draw') expect(r.total).toBeLessThan(10);
      }
      const totals = nzTotals(w.t);
      for (const x of totals) expect(x.net).toBe(w.money[x.pid]! - 1000 * M);
    }
    expect([...ends].sort()).toEqual(['bust', 'draw', 'sole']);
  });
});

describe('ニム零式: 締めとお金', () => {
  it('締めの前に資産が減って足りない人は失格（引けた分は賞金に入る）', () => {
    const w = new World(1).toBet();
    w.bet('raise', 40 * M).bet('call').bet('call').bet('call');
    const poor = w.t.seats.findIndex((s) => s!.pid === 'p2');
    w.charge((pid, a) => (pid === 'p2' ? 25 * M : a));
    expect(w.t.seats[poor]).toMatchObject({ fold: true, out: true, paid: 25 * M });
    expect(w.t.phase).toBe('play');
    while (w.t.phase === 'play') w.skip();
    w.skip().pay();
    expect(sum(w.money)).toBe(4000 * M);
    expect(nzRoundResults(w.t).find((x) => x.pid === 'p2')).toMatchObject({ net: -25 * M, nz: { out: 'fold' } });
  });

  it('全員が足りなければ中止して返す。収支には数えない', () => {
    const w = new World(1).toBet().bet('raise', 40 * M).bet('call').bet('call').bet('call').charge(() => 7 * M);
    expect(nzResult(w.t)).toMatchObject({ end: 'void', prize: 0 });
    w.pay();
    for (const x of Object.values(w.money)) expect(x).toBe(1000 * M);
    expect(nzRoundResults(w.t)).toEqual([]);
  });

  it('払いが済むまで次のラウンドの準備をしない。同じ締めは 1 回だけ', () => {
    const w = new World(1).toBet().bet('fold').bet('fold').bet('fold').charge();
    const n = w.t.payouts.length;
    expect(n).toBe(1);
    expect(w.t.payouts[0]!.key).toBe('nz:gnz1:m1:1:pay:' + w.t.payouts[0]!.pid);
    nzCharged(w.t, [], w.now);
    expect(w.t.payouts).toHaveLength(n);
    w.skip();
    expect(w.t.phase).toBe('prep');
    expect(nzPrepReady(w.t)).toBe(false);
    expect(nzTick(w.t, w.now + 1e9, w.rand, () => 'x')).toBe(false);
    w.pay();
    expect(nzPrepReady(w.t)).toBe(true);
  });

  it('参加費を出せない人はそのラウンドを休む。2 人いなければ残りを中止', () => {
    const w = new World(1).toBet().bet('fold').bet('fold').bet('fold').charge().skip();
    w.limits.p1 = 9 * M;
    w.prep();
    expect(w.t.seats[1]).toMatchObject({ inRound: false, hand: [] });
    expect(nzLive(w.t)).toEqual([0, 2, 3]);
    w.skip();
    expect(w.t.turn).not.toBe(1);
    while (w.t.phase === 'bet') w.bet('call');
    w.charge();
    while (w.t.phase === 'play') w.skip();
    w.skip();
    expect(nzResult(w.t)!.rows[1]).toMatchObject({ sat: true, paid: 0, won: 0 });
    expect(nzRoundResults(w.t).map((x) => x.pid)).toEqual(['p0', 'p2', 'p3']);
    w.skip();
    w.limits.p0 = 0;
    w.limits.p2 = 0;
    w.prep();
    expect(w.t).toMatchObject({ phase: 'final', cancelled: expect.stringContaining('2 人いない') });
    expect(nzTotals(w.t)[1]!.nets[1]).toBeNull();
  });
});

describe('ニム零式: 切断・席を立つ', () => {
  it('自分の番で切れたら 30 秒待つ。戻れば続きから（延ばすのは 1 回の番に 1 度だけ）', () => {
    const w = new World(1).toBet();
    const i = w.t.turn;
    const pid = `p${i}`;
    const t0 = w.now;
    nzAway(w.t, pid, true, t0 + 25_000);
    expect(w.t.deadline).toBe(t0 + 55_000);
    expect(nzTick(w.t, t0 + 54_999, w.rand, () => 'x')).toBe(false);
    nzAway(w.t, pid, false, t0 + 54_000);
    expect(w.t.deadline).toBe(t0 + 64_000);
    // もう一度切れても延びない
    nzAway(w.t, pid, true, t0 + 60_000);
    expect(w.t.deadline).toBe(t0 + 64_000);
    nzAway(w.t, pid, false, t0 + 61_000);
    expect(w.t.deadline).toBe(t0 + 64_000);
    w.now = t0 + 63_000;
    w.bet('call');
    expect(w.t.seats[i]!.fold).toBe(false);
  });

  it('30 秒で戻らなければ自動で FOLD、札の番なら自動で 1 枚。次のラウンドも参加費を払って自動', () => {
    const w = new World(1).toBet();
    const i = w.t.turn;
    nzAway(w.t, `p${i}`, true, w.now);
    expect(nzTick(w.t, w.now + 29_999, w.rand, () => 'x')).toBe(false);
    expect(nzTick(w.t, w.now + 30_000, w.rand, () => 'x')).toBe(true);
    expect(w.t.bets[0]).toMatchObject({ s: i, a: 'fold', auto: true });
    w.now += 30_000;
    w.calls();
    while (w.t.phase === 'play') w.skip();
    w.skip().toBet();
    expect(w.t.seats[i]!.inRound).toBe(true);
    while (w.t.turn !== i) w.bet('call');
    // もういない人の番は 1.5 秒で進む
    expect(w.t.deadline).toBe(w.now + NZ.autoMs);
    w.skip();
    expect(w.t.seats[i]!.fold).toBe(true);
    expect(nzCharges(w.t).find((c) => c.pid === `p${i}`)!.amount).toBe(10 * M);
  });

  it('札の途中で席を立つと自動で 1 枚ずつ。座り直せば続きから。ほかの人は座れない', () => {
    const w = new World(1).toBet().deal([
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]).calls();
    const i = w.t.turn;
    const pid = `p${i}`;
    nzStand(w.t, pid, w.now);
    expect(w.t.seats[i]).toMatchObject({ pid, leaving: true });
    expect(nzLocked(w.t, pid)).toBe(true);
    // 賭け金が決まった演出の間は待つ
    expect(nzTick(w.t, w.now + NZ.autoMs, w.rand, () => 'x')).toBe(false);
    w.now += NZ.introMs + NZ.autoMs;
    expect(nzTick(w.t, w.now, w.rand, () => 'x')).toBe(true);
    expect(w.t.plays).toEqual([{ s: i, p: expect.any(Number), v: 0, auto: true }]);
    expect(nzSit(w.t, 'zz', '別', 1000 * M, w.now)).toHaveProperty('error');
    expect(nzSit(w.t, pid, `会社${i}`, 0, w.now)).toEqual({ seat: i, back: true });
    expect(w.t.seats[i]!.leaving).toBe(false);
    w.play(0).play(0).play(0);
    expect(w.t.turn).toBe(i);
    expect(w.t.deadline).toBe(w.now + NZ.turnMs);
  });

  it('全員がいなくなったら、残りのラウンドは参加費を取らずに中止。席を立った人の席は空く', () => {
    const w = new World(1).toBet().calls();
    for (let i = 0; i < 4; i++) nzStand(w.t, `p${i}`, w.now);
    while (w.t.phase === 'play') w.skip();
    w.skip().skip().prep();
    expect(w.t.phase).toBe('idle');
    expect(w.t.cancelled).toContain('だれも席にいない');
    expect(w.t.rounds).toHaveLength(1);
    expect(w.t.seats).toEqual([null, null, null, null]);
    expect(nzGameRecord(w.t, 5)).toMatchObject({ cancelled: expect.any(String), rounds: [{ n: 1 }] });
  });

  it('総合結果: もう一度を押した人だけが残る。4 人とも押せばすぐ次の対局', () => {
    const run = (again: string[]) => {
      const w = new World(3).sitAll().skip();
      while (w.t.phase !== 'final') {
        if (w.t.phase === 'prep') w.prep();
        else if (w.t.phase === 'closing') w.charge();
        else w.skip();
      }
      w.pay();
      expect(nzAgain(w.t, 'p0', true, 29 * M, w.now)).toContain('¥30,000,000');
      for (const p of again) expect(nzAgain(w.t, p, true, 1000 * M, w.now)).toBeNull();
      return w;
    };
    const w = run(['p0', 'p2']);
    expect(w.t.phase).toBe('final');
    w.skip();
    expect(w.t.phase).toBe('lobby');
    expect(w.t.seats.map((s) => s?.pid ?? null)).toEqual(['p0', null, 'p2', null]);
    expect(w.t.deadline).toBe(0);
    const x = run(['p0', 'p1', 'p2', 'p3']);
    expect(x.t).toMatchObject({ phase: 'lobby', deadline: x.now + NZ.matchedMs });
    x.skip();
    expect(x.t).toMatchObject({ phase: 'prep', no: 2, round: 1, rounds: [] });
    const y = run(['p0']);
    for (const p of ['p1', 'p2', 'p3']) nzStand(y.t, p, y.now);
    expect(y.t.phase).toBe('lobby');
    expect(run([]).skip().t.phase).toBe('idle');
  });

  it('待っている間に切れて 60 秒たつと席を立つ', () => {
    const w = new World();
    nzSit(w.t, 'p0', '会社0', 1000 * M, w.now);
    nzAway(w.t, 'p0', true, w.now);
    expect(nzTick(w.t, w.now + 59_999, w.rand, () => 'x')).toBe(false);
    expect(nzTick(w.t, w.now + 60_000, w.rand, () => 'x')).toBe(true);
    expect(w.t.phase).toBe('idle');
  });
});

describe('ニム零式: 止まって戻る', () => {
  const reload = (t: NzTable) => JSON.parse(JSON.stringify(t)) as NzTable;

  it('賭けの途中なら、同じ手札で賭けをやり直す（お金は動いていない）', () => {
    const w = new World(1).toBet();
    const hands = w.t.seats.map((s) => s!.hand);
    const root = w.t.root;
    w.bet('raise', 30 * M).bet('fold');
    w.t = reload(w.t);
    nzRestore(w.t, w.now);
    expect(w.t).toMatchObject({ phase: 'deal', top: 10 * M, raises: 0, bets: [], root });
    expect(w.t.seats.map((s) => s!.hand)).toEqual(hands);
    expect(w.t.seats.every((s) => s!.awaySince === w.now && !s!.fold && s!.bet === 10 * M)).toBe(true);
    for (let i = 0; i < 4; i++) nzAway(w.t, `p${i}`, false, w.now);
    w.skip().calls();
    expect(w.t.phase).toBe('play');
  });

  it('札の途中なら、出した札はそのままで続き', () => {
    const w = new World(1).toBet().calls();
    w.skip().skip();
    const { total, plays, turn } = w.t;
    w.t = reload(w.t);
    nzRestore(w.t, w.now + 5000);
    expect(w.t).toMatchObject({ phase: 'play', total, plays, turn, deadline: w.now + 5000 + NZ.turnMs });
  });

  it('足りない項目がある保存（前の版）も読める', () => {
    const t = nzNewTable('gnz1') as Partial<NzTable> & { id: string };
    delete t.seals;
    delete t.rounds;
    delete t.payouts;
    nzUpgrade(t as NzTable);
    expect(t).toEqual(nzNewTable('gnz1'));
  });
});

describe('ニム零式: 秘密と証明', () => {
  it('手札・上限・所持金・ツケ・山・種は、ほかの人と見ている人の様子に入らない', () => {
    const w = new World(1, [500 * M, 111 * M, 222 * M, 333 * M]).toBet();
    const seal = w.t.seals[0]!;
    const check = () => {
      for (const pid of ['p0', 'p1', 'p2', 'p3', 'watcher', null]) {
        const v = nzView(w.t, pid, w.now);
        const s = JSON.stringify(v);
        expect(s).not.toContain(seal.seed);
        expect(s).not.toContain('"deck"');
        expect(v.me).toBe(pid?.startsWith('p') ? Number(pid[1]) : -1);
        if (v.me < 0) {
          expect(v).toMatchObject({ hand: null, limit: 0, cash: 0, owed: 0, cap: 0, mine: null });
          expect(s).not.toContain('"owed":1');
        } else if (v.hand) expect(v.hand).toEqual(w.t.seats[v.me]!.hand);
        for (const x of v.seats) expect(Object.keys(x!).sort()).toEqual(['act', 'again', 'away', 'bet', 'fold', 'inRound', 'leaving', 'n', 'name', 'out', 'pid']);
        // 上限は自分の番の人にだけ
        if (v.me !== v.turn) expect(v.cap).toBe(0);
      }
    };
    check();
    expect(nzView(w.t, `p${w.t.turn}`, w.now).cap).toBe(111 * M);
    w.calls();
    check();
    while (w.t.phase === 'play') {
      w.skip();
      check();
    }
    w.skip();
    check();
  });

  it('ツケと、現金・借金の増減は本人の結果にだけ入る', () => {
    const w = new World(1).toBet();
    while (w.t.phase === 'bet') w.bet('call');
    nzCharged(w.t, nzCharges(w.t).map((c) => ({ pid: c.pid, paid: c.amount, owed: c.pid === 'p1' ? 4 * M : 0 })), w.now);
    while (w.t.phase === 'play') w.skip();
    w.skip();
    const row = (pid: string) => nzView(w.t, pid, w.now).result!.rows.map((x) => x.owed);
    expect(row('p1')).toEqual([undefined, 4 * M, undefined, undefined]);
    expect(row('p0')).toEqual([0, undefined, undefined, undefined]);
    const r = nzResult(w.t)!.rows[1]!;
    expect(nzView(w.t, 'p1', w.now).mine).toEqual({ cash: r.won - 6 * M, debt: 4 * M });
  });

  it('SHA-256 は標準の実装（Web Crypto）と同じ答え', async () => {
    const { subtle } = (globalThis as unknown as { crypto: { subtle: { digest(a: string, b: Uint8Array): Promise<ArrayBuffer> } } }).crypto;
    for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(65), 'x'.repeat(2560)]) {
      const want = await subtle.digest('SHA-256', Uint8Array.from(s, (c) => c.charCodeAt(0)));
      expect(sha256(s)).toBe([...new Uint8Array(want)].map((x) => x.toString(16).padStart(2, '0')).join(''));
    }
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('終わったラウンドだけ検証できる。明かすのは場に出た札と自分の手札だけ', () => {
    const w = new World(4).toBet();
    const root = nzView(w.t, 'p0', w.now).root;
    const hand = w.t.seats[0]!.hand.map((c) => ({ ...c }));
    expect(root).toMatch(/^[0-9a-f]{64}$/);
    expect(nzProof(w.t, 1, 'p0')).toBeNull();
    while (w.t.turn !== 0) w.bet('call');
    w.bet('fold').calls();
    while (w.t.phase === 'play') w.skip();
    expect(nzProof(w.t, 1, 'p0')).toBeNull();
    w.skip();
    const plays = nzView(w.t, null, w.now).plays;
    const mine = nzProof(w.t, 1, 'p0')!;
    expect(nzVerify(mine, root, plays, hand)).toEqual([]);
    expect(mine.open.map((o) => o.p).sort((a, b) => a - b)).toEqual([...plays.map((x) => x.p), ...hand.map((c) => c.p)].sort((a, b) => a - b));
    // FOLD した人の手札は、ほかの人の検証には出ない
    for (const pid of ['p1', null]) {
      const x = nzProof(w.t, 1, pid)!;
      expect(nzVerify(x, root, plays, [])).toEqual([]);
      for (const c of hand) expect(x.open.some((o) => o.p === c.p)).toBe(false);
    }
    expect(JSON.stringify(mine)).not.toContain(w.t.seals[0]!.seed);
    // 札の差し替え・ハッシュの差し替えは見つかる
    expect(nzVerify({ ...mine, open: mine.open.map((o, i) => (i === 0 ? { ...o, v: (o.v + 1) % 4 } : o)) }, root, [], [])).toHaveLength(1);
    expect(nzVerify(mine, '0'.repeat(64), plays, hand).length).toBeGreaterThan(0);
    expect(nzVerify(mine, root, plays.map((x) => ({ ...x, v: (x.v + 1) % 4 })), hand)).toEqual(['場に出た札が封印と違います']);
    expect(nzVerify({ ...mine, seals: mine.seals.slice(1) }, root, plays, hand).length).toBeGreaterThan(0);
  });
});

describe('ニム零式: 記録', () => {
  it('成績（参加・勝敗・賭け金・獲得・今週）は 1 人 1 行の収支の記録に入る', () => {
    const w = new World(3).sitAll().skip();
    const at = Date.UTC(2026, 11, 23, 3);
    const row = csNewRow('p0', '会社0', at);
    let net = 0;
    while (w.t.phase !== 'final') {
      const before = w.t.rounds.length;
      if (w.t.phase === 'prep') w.prep();
      else if (w.t.phase === 'closing') w.charge();
      else if (w.t.phase === 'bet' && w.t.round < 3) w.bet('call');
      else w.skip();
      if (w.t.rounds.length === before) continue;
      const r = nzRoundResults(w.t).find((x) => x.pid === 'p0')!;
      net += r.net;
      csRecord(row, { pid: 'p0', name: '会社0', game: 'nimzero', table: 'gnz1', net: r.net, n: 1, at, nz: r.nz });
    }
    expect(row).toMatchObject({ games: 3, net });
    expect(row.nz).toMatchObject({ m: 1, r: 3, wr: 3, wNet: net });
    expect(row.nz!.w + row.nz!.l + row.nz!.d + row.nz!.f).toBe(3);
    expect(row.nz!.got - row.nz!.bet).toBe(net);
    expect(csMe(row, at).nz).toEqual(row.nz);
    expect(csMe(row, at + 7 * 86_400_000).nz).toMatchObject({ r: 3, wr: 0, wNet: 0 });
    expect(csMe(csNewRow('q', 'q', at), at).nz).toBeNull();
  });

  it('対局の記録: 操作の順・札の順・決済。画面に送る形に pid とツケは入らない', () => {
    const w = new World(3).sitAll().skip();
    while (w.t.phase !== 'final') {
      if (w.t.phase === 'prep') w.prep();
      else if (w.t.phase === 'closing') w.charge();
      else if (w.t.phase === 'bet' && w.t.raises === 0) w.bet('raise', 25 * M);
      else if (w.t.phase === 'bet') w.bet('call');
      else w.skip();
    }
    const g = nzGameRecord(w.t, 77)!;
    expect(g).toMatchObject({ id: 'gnz1:m1', at: 77 });
    expect(g.rounds).toHaveLength(3);
    expect(g.rounds[0]!.bets[0]).toEqual([g.rounds[0]!.first, 'r', 25 * M, 0]);
    for (const r of g.rounds) expect(r.plays.reduce((a, x) => a + x[1], 0)).toBe(r.total);
    expect(JSON.stringify(g).length).toBeLessThan(3500);
    const v = nzGameView(g, 'p2');
    expect(v.me).toBe(2);
    expect(JSON.stringify(v)).not.toContain('"p2"');
    expect(JSON.stringify(v)).not.toContain('owed');
    expect(nzGameView(g, 'zz').me).toBe(-1);
  });
});
