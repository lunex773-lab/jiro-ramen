// 統合カジノ G2（2026-12-11）: カジノの収支の記録・週の切り替え（日本時間の月曜 0:00）・履歴のまとまり・ランキングの並べ方と、
// 各ゲームの確定した結果（BJ・チンチロ・ポーカー）が実際に動いたお金と同じになること（持ち込み・預かりを負けに数えない・二重に数えない）
import { describe, expect, it } from 'vitest';
import {
  CSTAT,
  bjHouse,
  chHouse,
  bjActionCost,
  bjApply,
  bjNewTable,
  bjPayoutsDone,
  bjPlaceBet,
  bjRoundResults,
  bjSit,
  bjTick,
  chBetKey,
  chNewTable,
  chPayoutsDone,
  chPlaceBet,
  chRoundResults,
  chSit,
  chTick,
  csFee,
  csMe,
  csNewRow,
  csRanking,
  csRecord,
  csWeek,
  heAct,
  heHandResults,
  heNewTable,
  heOptions,
  heSit,
  heTick,
  type BjAction,
  type CasinoResult,
  type CasinoStatRow,
  type HeAction,
} from '../src';
import { houseMatches } from './helpers';

/** 日本時間の日時（UTC のミリ秒） */
const jst = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);

const res = (pid: string, net: number, at: number, extra: Partial<CasinoResult> = {}): CasinoResult => ({ pid, name: pid.toUpperCase(), game: 'blackjack', table: 'bj1', net, n: 1, at, ...extra });

/** 決まった種の乱数（同じ流れを何度でも） */
function seeded(seed: number): (n: number) => number {
  let s = seed >>> 0;
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}

describe('カジノの収支の記録', () => {
  it('週は日本時間の月曜 0:00 で切り替わる', () => {
    // 2026-12-11 は金曜。次の月曜は 12-14
    expect(csWeek(jst(2026, 12, 11, 21))).toBe('W2026-12-07');
    expect(csWeek(jst(2026, 12, 13, 23, 59))).toBe('W2026-12-07');
    expect(csWeek(jst(2026, 12, 14, 0, 0))).toBe('W2026-12-14');
    // UTC では日曜の 15:00（日本時間の月曜 0:00）
    expect(csWeek(Date.UTC(2026, 11, 13, 14, 59))).toBe('W2026-12-07');
    expect(csWeek(Date.UTC(2026, 11, 13, 15, 0))).toBe('W2026-12-14');
  });

  it('週間は月曜で 0 から、生涯は足し続ける。先週の分は先週のランキングに残る（2 週あくと先週は 0）', () => {
    const row = csNewRow('p1', 'P1', jst(2026, 12, 11));
    csRecord(row, res('p1', 5000, jst(2026, 12, 11, 22)));
    csRecord(row, res('p1', -2000, jst(2026, 12, 13, 23, 59)));
    expect([row.wNet, row.wGames, row.net, row.games]).toEqual([3000, 2, 3000, 2]);
    csRecord(row, res('p1', 700, jst(2026, 12, 14, 0, 0)));
    expect([row.wk, row.wNet, row.wGames]).toEqual(['W2026-12-14', 700, 1]);
    expect([row.pwk, row.pwNet, row.pwGames]).toEqual(['W2026-12-07', 3000, 2]);
    expect([row.net, row.games]).toEqual([3700, 3]);
    // 2 週あいた
    csRecord(row, res('p1', 100, jst(2026, 12, 29, 10)));
    expect([row.wk, row.wNet, row.pwk, row.pwNet]).toEqual(['W2026-12-28', 100, null, 0]);
    expect(row.net).toBe(3800);
  });

  it('最大の勝ちを覚える。同じ台で続けた結果はひとまとまり（10 分あくか台が替われば別）。履歴は 30 件まで', () => {
    const t0 = jst(2026, 12, 11, 20);
    const row = csNewRow('p1', 'P1', t0);
    csRecord(row, res('p1', 1000, t0));
    csRecord(row, res('p1', 9000, t0 + 60_000));
    csRecord(row, res('p1', -500, t0 + 120_000));
    expect(row.hist).toHaveLength(1);
    expect(row.hist[0]).toMatchObject({ g: 'blackjack', tb: 'bj1', n: 3, net: 9500, at: t0, end: t0 + 120_000 });
    expect([row.best, row.bestG]).toEqual([9000, 'blackjack']);
    csRecord(row, res('p1', 200, t0 + 180_000, { game: 'holdem', table: 'pk1' }));
    csRecord(row, res('p1', 300, t0 + 180_000 + CSTAT.mergeMs + 1, { game: 'holdem', table: 'pk1' }));
    expect(row.hist.map((h) => [h.tb, h.net])).toEqual([
      ['pk1', 300],
      ['pk1', 200],
      ['bj1', 9500],
    ]);
    for (let i = 0; i < 40; i++) csRecord(row, res('p1', 1, t0 + 10_000_000 + i * 1000, { table: i % 2 ? 'bj1' : 'bj2' }));
    expect(row.hist).toHaveLength(CSTAT.hist);
    expect(row.games).toBe(45);
  });

  it('スロットの 1 回の座りは回した数をゲームの数にする', () => {
    const row = csNewRow('p1', 'P1', 0);
    csRecord(row, res('p1', -12_000, jst(2026, 12, 11, 20), { game: 'slot', table: 's1', n: 240 }));
    expect([row.games, row.wGames, row.hist[0]!.n]).toEqual([240, 240, 240]);
  });

  it('VIP の入場料はゲームの収支に入れず、別に持つ。今日払ったかを出す', () => {
    const now = jst(2026, 12, 11, 20);
    const row = csNewRow('p1', 'P1', now);
    csRecord(row, res('p1', 5000, now));
    csFee(row, 100_000_000, now);
    const me = csMe(row, now + 3_600_000);
    expect([me.net, me.wNet, me.fee, me.feeN, me.vipToday, me.b2]).toEqual([5000, 5000, 100_000_000, 1, true, true]);
    // 次の日（日本時間の 0:00 を過ぎた）
    expect(csMe(row, jst(2026, 12, 12, 0, 1)).vipToday).toBe(false);
    // まだ遊んでいない人
    const none = csMe(undefined, now);
    expect([none.net, none.games, none.first, none.b2, none.hist.length]).toEqual([0, 0, null, false, 0]);
  });

  it('ランキング: プラスもマイナスも出す。同じ額は同じ順位。自分が上位にいなければ別に出す。名前が変わっても同じ人', () => {
    const now = jst(2026, 12, 11, 20);
    const rows: CasinoStatRow[] = [];
    const add = (pid: string, net: number, games = 1) => {
      const r = csNewRow(pid, pid.toUpperCase(), now);
      csRecord(r, res(pid, net, now, { n: games }));
      rows.push(r);
      return r;
    };
    add('a', 50_000);
    add('b', -20_000);
    add('c', 50_000, 3);
    add('d', 0);
    const e = add('e', -90_000);
    const week = csRanking(rows, 'week', now, 'e', 3);
    expect(week.rows.map((r) => [r.rank, r.name, r.net])).toEqual([
      [1, 'C', 50_000],
      [1, 'A', 50_000],
      [3, 'D', 0],
    ]);
    expect(week.mine).toEqual({ rank: 5, name: 'E', net: -90_000, games: 1, me: true });
    expect(week.total).toBe(5);
    // 名前を変えても（同じプレイヤー ID）続きに入る
    csRecord(e, { ...res('e', 200_000, now + 1000), name: '新しい会社' });
    const after = csRanking(rows, 'life', now + 2000, 'e');
    expect(after.rows[0]).toEqual({ rank: 1, name: '新しい会社', net: 110_000, games: 2, me: true });
    expect(after.mine).toBeNull();
    // 来週になると今週は空、先週は今週の分
    const next = jst(2026, 12, 14, 9);
    expect(csRanking(rows, 'week', next, null).rows).toHaveLength(0);
    const last = csRanking(rows, 'last', next, null);
    expect(last.week).toBe('W2026-12-07');
    expect(last.rows.map((r) => r.name)).toEqual(['新しい会社', 'C', 'A', 'D', 'B']);
  });
});

describe('各ゲームの確定した結果 = 実際に動いたお金', () => {
  it('ブラックジャック: ダブル・スプリット・サレンダー・インシュランスも、払った額と戻った額の差と同じ（3,000 勝負）', () => {
    const rand = seeded(7);
    const t = bjNewTable('bj1', 1000, rand);
    let now = 1_000_000;
    const pids = ['p0', 'p1', 'p2'];
    for (const p of pids) bjSit(t, p, p.toUpperCase(), now);
    const flow = new Map<string, number>();
    const move = (pid: string, d: number) => flow.set(pid, (flow.get(pid) ?? 0) + d);
    let rounds = 0;
    let checked = 0;
    let lastRound = -1;
    for (let step = 0; step < 400_000 && rounds < 3000; step++) {
      if (t.phase === 'betting') {
        for (const p of pids) {
          const s = t.seats.find((x) => x?.pid === p);
          if (s && s.bet === 0) {
            const bet = 1000 * (1 + rand(5));
            bjPlaceBet(t, p, bet);
            move(p, -bet);
          }
        }
      }
      if (t.phase === 'insurance') {
        for (const p of pids) {
          const s = t.seats.find((x) => x?.pid === p);
          if (!s || s.insured) continue;
          const take = rand(2) === 0;
          const amt = take ? Math.floor(s.bet / 2) : 0;
          if (take && !('error' in bjActionCost(t, p, 'insurance', amt))) {
            move(p, -amt);
            for (const m of bjApply(t, p, 'insurance', now, amt)) move(m.pid, m.amount);
          } else bjApply(t, p, 'noInsurance', now);
        }
      }
      if (t.phase === 'playing' && t.turn) {
        const s = t.seats[t.turn.seat]!;
        const acts: BjAction[] = ['hit', 'stand', 'double', 'split'];
        const a = acts[rand(acts.length)]!;
        const c = bjActionCost(t, s.pid, a);
        if (!('error' in c)) {
          move(s.pid, -c.cost);
          for (const m of bjApply(t, s.pid, a, now)) move(m.pid, m.amount);
        }
      }
      if (t.phase === 'settle' && t.round !== lastRound) {
        lastRound = t.round;
        for (const p of t.payouts) move(p.pid, p.amount);
        bjPayoutsDone(
          t,
          t.payouts.map((p) => p.key),
        );
        const results = bjRoundResults(t);
        expect(houseMatches(bjHouse(t), results)).toBe(true);
        for (const r of results) {
          expect(r.net).toBe(flow.get(r.pid) ?? 0);
          checked += 1;
        }
        // 賭けた人は全員出る
        expect(results.length).toBe(t.seats.filter((s) => s && s.bet > 0).length);
        flow.clear();
        rounds += 1;
      }
      now += 250;
      bjTick(t, now, rand);
    }
    expect(rounds).toBe(3000);
    expect(checked).toBeGreaterThan(8000);
  });

  it('ブラックジャック: 精算の前（配っている途中）は何も出さない', () => {
    const rand = seeded(3);
    const t = bjNewTable('bj1', 1000, rand);
    bjSit(t, 'p0', 'P0', 0);
    bjTick(t, 0, rand);
    bjPlaceBet(t, 'p0', 1000);
    bjTick(t, 250, rand);
    expect(t.phase).not.toBe('settle');
    expect(bjRoundResults(t)).toEqual([]);
  });

  it('チンチロ: 寺銭を引いたあとの増減（2 倍以上の負けの取り立てを含む）が、払った賭け金と精算の差と同じ', () => {
    const rand = seeded(11);
    const t = chNewTable('ch1', 1000);
    let now = 5_000_000;
    const pids = ['a', 'b', 'c'];
    for (const p of pids) chSit(t, p, p.toUpperCase(), now);
    const flow = new Map<string, number>();
    let rounds = 0;
    let lastRound = -1;
    for (let step = 0; step < 300_000 && rounds < 1500; step++) {
      if (t.phase === 'betting') {
        for (const p of pids) {
          const s = t.seats.find((x) => x?.pid === p);
          if (s && s.bet === 0) {
            const bet = 1000 * (1 + rand(4));
            chPlaceBet(t, p, bet, chBetKey(t, p));
            flow.set(p, (flow.get(p) ?? 0) - bet);
          }
        }
      }
      if (t.phase === 'settle' && t.round !== lastRound) {
        lastRound = t.round;
        for (const p of t.payouts) flow.set(p.pid, (flow.get(p.pid) ?? 0) + p.amount);
        chPayoutsDone(
          t,
          t.payouts.map((p) => p.key),
        );
        for (const r of chRoundResults(t)) expect(r.net).toBe(flow.get(r.pid));
        expect(chRoundResults(t)).toHaveLength(3);
        expect(houseMatches(chHouse(t), chRoundResults(t))).toBe(true);
        flow.clear();
        rounds += 1;
      }
      now = Math.max(now + 250, t.deadline);
      chTick(t, now, rand);
    }
    expect(rounds).toBe(1500);
  });

  it('ポーカー: 1 手の出した額と取った額の差。全員の合計は 0（場代なし）で、手元のチップの増減と同じ。降りた人も出した分の負け', () => {
    const rand = seeded(5);
    const t = heNewTable('pk1', 1000, 2000);
    const stacks = [200_000, 150_000, 80_000, 60_000];
    stacks.forEach((st, i) => heSit(t, `p${i}`, `P${i}`, st));
    let now = 9_000_000;
    let hands = 0;
    let lastHand = -1;
    const before = new Map<string, number>();
    const snap = () => {
      before.clear();
      for (const s of t.seats) if (s) before.set(s.pid, s.stack + s.committed);
    };
    for (let step = 0; step < 200_000 && hands < 800; step++) {
      if (t.phase === 'preflop' && t.hand !== lastHand && before.size === 0) snap();
      if (t.toAct !== null) {
        const s = t.seats[t.toAct]!;
        const o = heOptions(t, s.pid)!;
        const acts: HeAction[] = ['fold', 'call', 'raise', 'allin', o.canCheck ? 'check' : 'call'];
        const a = acts[rand(acts.length)]!;
        const amt = a === 'raise' ? o.minTo + rand(Math.max(1, o.maxTo - o.minTo + 1)) : 0;
        if (heAct(t, s.pid, a, now, amt)) heAct(t, s.pid, o.canCheck ? 'check' : 'fold', now);
      }
      if (t.phase === 'showdown' && t.hand !== lastHand) {
        lastHand = t.hand;
        const results = heHandResults(t);
        expect(results.reduce((a, r) => a + r.net, 0)).toBe(0);
        for (const r of results) {
          const s = t.seats.find((x) => x?.pid === r.pid)!;
          expect(r.net).toBe(s.stack - before.get(r.pid)!);
        }
        before.clear();
        hands += 1;
      }
      now += 250;
      heTick(t, now, rand);
      // チップがなくなった人は立つ。2 人を切ったら足して続ける
      for (const s of t.seats) if (s && s.stack === 0 && t.phase === 'waiting') s.stack = 100_000;
    }
    expect(hands).toBe(800);
  });
});
