// 地下のチンチロ（オーナーの指示 2026-12-08）: 役・親と子の勝負・寺銭・預かり金の精算・番の流れ・途中で止まったときの返金
import { describe, expect, it } from 'vitest';
import {
  CH,
  chBetKey,
  chBetProblem,
  chHandLabel,
  chHandOf,
  chNewTable,
  chPlaceBet,
  chRefundAll,
  chSit,
  chStand,
  chThrow,
  chThrowProblem,
  chTick,
  chVersus,
  chAway,
  type ChHand,
  type ChTable,
  type Rand,
} from '../src';

/** 決めた出目を順に返す乱数。1 回振るごとに [目1, 目2, 目3]（ションベンなし） */
function dice(...throws: [number, number, number][]): Rand {
  const q: number[] = [];
  for (const t of throws) q.push(t[0] - 1, t[1] - 1, t[2] - 1, 99);
  return (n) => {
    const v = q.shift();
    if (v === undefined) throw new Error('出目が足りない');
    if (v >= n) return n - 1;
    return v;
  };
}

/** 賭けて、賭けの締め切りまで進める（親が振る前） */
function seatAndBet(t: ChTable, now: number, bets: [string, number][]): void {
  for (const [pid] of bets) expect(chSit(t, pid, pid.toUpperCase(), now)).toEqual({ seat: expect.any(Number) });
  for (const [pid, amount] of bets) {
    expect(chBetProblem(t, pid, amount, 1e12)).toBeNull();
    chPlaceBet(t, pid, amount, chBetKey(t, pid));
  }
}

/** 締め切りごとに進める（rand で振る） */
function run(t: ChTable, now: number, rand: Rand, until: (t: ChTable) => boolean): number {
  for (let i = 0; i < 200 && !until(t); i++) {
    now = Math.max(now + 250, t.deadline);
    chTick(t, now, rand);
  }
  return now;
}

const H = (kind: ChHand['kind'], n = 0): ChHand => ({ kind, n });

describe('チンチロの役', () => {
  it('出目から役を決める', () => {
    expect(chHandOf([1, 1, 1])).toEqual(H('pinzoro', 1));
    expect(chHandOf([4, 4, 4])).toEqual(H('zorome', 4));
    expect(chHandOf([6, 4, 5])).toEqual(H('shigoro'));
    expect(chHandOf([3, 1, 2])).toEqual(H('hifumi'));
    expect(chHandOf([2, 5, 2])).toEqual(H('me', 5));
    expect(chHandOf([6, 6, 1])).toEqual(H('me', 1));
    expect(chHandOf([1, 3, 5])).toEqual(H('menashi'));
    expect(chHandLabel(H('zorome', 6))).toBe('六ゾロ');
    expect(chHandLabel(H('me', 3))).toBe('3の目');
  });

  it('親の役で決まる勝負と、子の役との比べ方', () => {
    // 親が強い役: 子は振らずにその倍率で負け
    expect(chVersus(H('pinzoro', 1), null)).toEqual({ result: 'lose', mult: 5 });
    expect(chVersus(H('zorome', 2), null)).toEqual({ result: 'lose', mult: 3 });
    expect(chVersus(H('shigoro'), null)).toEqual({ result: 'lose', mult: 2 });
    // 親のヒフミは子に 2 倍、目なし・ションベンは 1 倍
    expect(chVersus(H('hifumi'), null)).toEqual({ result: 'win', mult: 2 });
    expect(chVersus(H('menashi'), null)).toEqual({ result: 'win', mult: 1 });
    expect(chVersus(H('shonben'), null)).toEqual({ result: 'win', mult: 1 });
    // 親が目: 子の役・目で比べる
    expect(chVersus(H('me', 6), H('pinzoro', 1))).toEqual({ result: 'win', mult: 5 });
    expect(chVersus(H('me', 6), H('zorome', 3))).toEqual({ result: 'win', mult: 3 });
    expect(chVersus(H('me', 6), H('shigoro'))).toEqual({ result: 'win', mult: 2 });
    expect(chVersus(H('me', 3), H('me', 4))).toEqual({ result: 'win', mult: 1 });
    expect(chVersus(H('me', 3), H('me', 3))).toEqual({ result: 'push', mult: 0 });
    expect(chVersus(H('me', 3), H('me', 2))).toEqual({ result: 'lose', mult: 1 });
    expect(chVersus(H('me', 1), H('menashi'))).toEqual({ result: 'lose', mult: 1 });
    expect(chVersus(H('me', 1), H('shonben'))).toEqual({ result: 'lose', mult: 1 });
    expect(chVersus(H('me', 1), H('hifumi'))).toEqual({ result: 'lose', mult: 2 });
  });

  it('子の戻り（期待値）は約 97%（寺銭 5%・ションベン 3%）。寺銭がなければほぼ五分', () => {
    // 1 回振ったときの役の確率
    const once = new Map<string, number>();
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) {
      const h = chHandOf([a, b, c]);
      const k = `${h.kind}:${h.n}`;
      once.set(k, (once.get(k) ?? 0) + 1 / 216);
    }
    // 3 回まで振る（ションベンは 1 回ごとに 3%）
    const sh = CH.shonbenPct / 100;
    const turn = new Map<string, number>();
    let rest = 1;
    for (let k = 0; k < CH.maxThrows; k++) {
      turn.set('shonben:0', (turn.get('shonben:0') ?? 0) + rest * sh);
      for (const [h, p] of once) if (!h.startsWith('menashi')) turn.set(h, (turn.get(h) ?? 0) + rest * (1 - sh) * p);
      rest *= (1 - sh) * once.get('menashi:0')!;
    }
    turn.set('menashi:0', (turn.get('menashi:0') ?? 0) + rest);
    const parse = (k: string): ChHand => ({ kind: k.split(':')[0] as ChHand['kind'], n: Number(k.split(':')[1]) });
    const ev = (tera: number) => {
      let e = 0;
      for (const [dk, dp] of turn) {
        const d = parse(dk);
        if (d.kind !== 'me') {
          const r = chVersus(d, null);
          e += dp * (r.result === 'win' ? r.mult * (1 - tera) : -r.mult);
          continue;
        }
        for (const [pk, pp] of turn) {
          const r = chVersus(d, parse(pk));
          e += dp * pp * (r.result === 'win' ? r.mult * (1 - tera) : r.result === 'lose' ? -r.mult : 0);
        }
      }
      return e;
    };
    expect(1 + ev(CH.tera)).toBeGreaterThan(0.965);
    expect(1 + ev(CH.tera)).toBeLessThan(0.98);
    expect(Math.abs(ev(0))).toBeLessThan(0.01);
  });
});

describe('チンチロの勝負の流れ', () => {
  it('親が目 → 子が順に振る → 精算（預かり金の残りと勝ち分。寺銭 5% を引く）', () => {
    const t = chNewTable('ch1', 1000);
    let now = 1_000_000;
    seatAndBet(t, now, [
      ['a', 1000],
      ['b', 2000],
    ]);
    // 預かり金は 5 倍
    expect(t.seats[0]!.deposit).toBe(5000);
    expect(t.seats[1]!.deposit).toBe(10_000);
    // 全員賭けた: 締めて親が振る（1 回目は目なし、2 回目に 3 の目）
    chTick(t, now, dice());
    expect(t.phase).toBe('dealer');
    now = run(t, now, dice([1, 3, 5], [2, 2, 3]), (x) => x.phase === 'players');
    expect(t.dealer.throws.length).toBe(2);
    expect(t.dealer.hand).toEqual(H('me', 3));
    expect(t.turn).toBe(0);
    // 番でない人は振れない
    expect(chThrowProblem(t, 'b', now)).toBe('あなたの番ではありません');
    // a: 5 の目（勝ち 1 倍）
    expect(chThrowProblem(t, 'a', now)).toBeNull();
    chThrow(t, 'a', now, dice([5, 1, 1]));
    expect(t.seats[0]!.hand).toEqual(H('me', 5));
    // サイコロが止まるまで次へ進まない
    expect(chThrowProblem(t, 'a', now + 100)).not.toBeNull();
    now = run(t, now, dice(), (x) => x.turn === 1);
    // b: シゴロ（2 倍）
    chThrow(t, 'b', now, dice([6, 5, 4]));
    now = run(t, now, dice(), (x) => x.phase === 'settle');
    const a = t.seats[0]!;
    const b = t.seats[1]!;
    expect([a.result, a.mult, a.fee, a.net]).toEqual(['win', 1, 50, 950]);
    expect([b.result, b.mult, b.fee, b.net]).toEqual(['win', 2, 200, 3800]);
    // 払い戻し: 預かり金 + 勝ち分（寺銭を引いた額）
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([
      ['a', 5950],
      ['b', 13_800],
    ]);
    // 鍵は賭けごとに違う
    expect(new Set(t.payouts.map((p) => p.key)).size).toBe(2);
    // 払い終わるまで次の勝負に進まない
    now = run(t, now, dice(), () => false);
    expect(t.phase).toBe('settle');
    t.payouts = [];
    now = run(t, now, dice(), (x) => x.phase === 'betting');
    expect(t.seats[0]!.bet).toBe(0);
  });

  it('親がピンゾロなら子は振らずに 5 倍の負け（預かり金はなくなる）。ヒフミなら子全員に 2 倍', () => {
    const t = chNewTable('ch1', 1000);
    let now = 1_000_000;
    seatAndBet(t, now, [['a', 1000]]);
    now = run(t, now, dice([1, 1, 1]), (x) => x.phase === 'settle');
    expect(t.seats[0]!.throws).toEqual([]);
    expect([t.seats[0]!.result, t.seats[0]!.net]).toEqual(['lose', -5000]);
    expect(t.payouts).toEqual([]);

    const u = chNewTable('ch2', 1000);
    seatAndBet(u, now, [['a', 1000]]);
    run(u, now, dice([2, 3, 1]), (x) => x.phase === 'settle');
    expect([u.seats[0]!.result, u.seats[0]!.net, u.seats[0]!.fee]).toEqual(['win', 1900, 100]);
    expect(u.payouts[0]!.amount).toBe(6900);
  });

  it('子が 3 回振って目なしなら負け。ヒフミは 2 倍の負け。同じ目は引き分けで預かり金を全額返す', () => {
    const t = chNewTable('ch1', 1000);
    let now = 1_000_000;
    seatAndBet(t, now, [
      ['a', 1000],
      ['b', 1000],
      ['c', 1000],
    ]);
    now = run(t, now, dice([4, 4, 2]), (x) => x.phase === 'players');
    for (const d of [
      [1, 3, 5],
      [2, 4, 6],
      [1, 2, 6],
    ] as [number, number, number][]) {
      now = Math.max(now, t.rollingUntil);
      expect(chThrowProblem(t, 'a', now)).toBeNull();
      chThrow(t, 'a', now, dice(d));
    }
    expect(t.seats[0]!.hand).toEqual(H('menashi'));
    expect(t.seats[0]!.throws.length).toBe(3);
    now = run(t, now, dice(), (x) => x.turn === 1);
    chThrow(t, 'b', now, dice([3, 2, 1]));
    now = run(t, now, dice(), (x) => x.turn === 2);
    chThrow(t, 'c', now, dice([5, 2, 5]));
    run(t, now, dice(), (x) => x.phase === 'settle');
    expect(t.seats.map((s) => [s?.result, s?.net])).toEqual([
      ['lose', -1000],
      ['lose', -2000],
      ['push', 0],
      [undefined, undefined],
    ]);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([
      ['a', 4000],
      ['b', 3000],
      ['c', 5000],
    ]);
  });

  it('振らずに待つと自動で振る。切れた人・立つと決めた人の番は待たない', () => {
    const t = chNewTable('ch1', 1000);
    let now = 1_000_000;
    seatAndBet(t, now, [
      ['a', 1000],
      ['b', 1000],
    ]);
    now = run(t, now, dice([6, 6, 3]), (x) => x.phase === 'players');
    // a は 15 秒待つと自動で振る
    const start = now;
    now = run(t, now, dice([5, 5, 6]), (x) => x.turn === 1);
    expect(now - start).toBeGreaterThanOrEqual(CH.throwSec * 1000);
    expect(t.seats[0]!.hand).toEqual(H('me', 6));
    // b は切れた: すぐ自動で振る
    chAway(t, 'b', true, now);
    expect(t.deadline - Math.max(now, t.rollingUntil)).toBeLessThanOrEqual(CH.autoMs);
    run(t, now, dice([4, 4, 1]), (x) => x.phase === 'settle');
    expect(t.seats[1]!.hand).toEqual(H('me', 1));
    // 勝負の途中で立つと決めた人は、終わったら席が空く
    const u = chNewTable('ch2', 1000);
    seatAndBet(u, now, [['a', 1000]]);
    now = run(u, now, dice([6, 6, 2]), (x) => x.phase === 'players');
    chStand(u, 'a', now);
    expect(u.seats[0]!.leaving).toBe(true);
    now = run(u, now, dice([1, 1, 4]), (x) => x.phase === 'settle');
    u.payouts = [];
    run(u, now, dice(), (x) => x.phase !== 'settle');
    expect(u.seats.every((s) => s === null)).toBe(true);
  });

  it('賭けたあと勝負の前に立つと預かり金を返す。座り直して賭けると鍵は新しくなる（同じ鍵で払わずに賭けられない）', () => {
    const t = chNewTable('ch1', 1000);
    const now = 1_000_000;
    seatAndBet(t, now, [
      ['a', 1000],
      ['b', 1000],
    ]);
    const k1 = t.seats[0]!.betKey;
    chStand(t, 'a', now);
    expect(t.payouts).toEqual([{ key: `${k1}:back`, pid: 'a', amount: 5000, memo: expect.any(String) }]);
    chSit(t, 'a', 'A', now);
    const i = t.seats.findIndex((s) => s?.pid === 'a');
    const k2 = chBetKey(t, 'a');
    chPlaceBet(t, 'a', 1000, k2);
    expect(k2).not.toBe(k1);
    expect(t.seats[i]!.betKey).toBe(k2);
    // 預かり金が払えないと賭けられない
    expect(chBetProblem(t, 'b', 1000, 4999)).toBe('もう賭けています');
    const u = chNewTable('ch2', 10_000);
    chSit(u, 'c', 'C', now);
    expect(chBetProblem(u, 'c', 10_000, 49_999)).toContain('5倍');
    expect(chBetProblem(u, 'c', 9_999, 1e9)).toContain('以上');
    expect(chBetProblem(u, 'c', 10_000, 50_000)).toBeNull();
  });

  it('勝負の途中でサーバーが止まったら、預かり金を全額返して賭けの前に戻す', () => {
    const t = chNewTable('ch1', 1000);
    let now = 1_000_000;
    seatAndBet(t, now, [
      ['a', 1000],
      ['b', 3000],
    ]);
    now = run(t, now, dice([3, 3, 4]), (x) => x.phase === 'players');
    const back = chRefundAll(t, now);
    expect(back.map((m) => [m.pid, m.amount])).toEqual([
      ['a', 5000],
      ['b', 15_000],
    ]);
    expect(t.phase).toBe('betting');
    expect(t.seats.every((s) => !s || s.bet === 0)).toBe(true);
    // 精算のあと（払い戻しの途中）は返さない（払い戻しが残っていて、それを入れる）
    seatAndBet(t, now, [
      ['a', 1000],
      ['b', 1000],
    ]);
    now = run(t, now, dice([1, 1, 1]), (x) => x.phase === 'settle');
    expect(chRefundAll(t, now)).toEqual([]);
  });
});
