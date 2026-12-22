// SELECTION POKER の店舗の卓（計画 docs/SELECTION_POKER_PLAN.md 5）: 持ち込む店を選んで参加 → おたがいの店の数と評価額の合計を見て全員が承諾 →
// 店の数で競う → 負けた人の賭けた店は勝った人へ。共同勝利なら店は動かず、参加費だけ山分け
import { describe, expect, it } from 'vitest';
import {
  SP,
  spAway,
  spBid,
  spCharged,
  spCharges,
  spChoose,
  spConsent,
  spEnd,
  spExchange,
  spGameRecord,
  spGameView,
  spLocked,
  spMoveDone,
  spNewTable,
  spPot,
  spReady,
  spRestore,
  spRoundResults,
  spSetLots,
  spSit,
  spStakeProblem,
  spStand,
  spTick,
  spTop,
  spUnready,
  spView,
  type SpStoreLot,
  type SpTable,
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
const R = '23456789TJQKA';
const S = 'shdc';
const hand = (x: string) => x.split(' ').map((c) => S.indexOf(c[1]!) * 13 + R.indexOf(c[0]!));
const lot = (id: string, value: number): SpStoreLot => ({ id, name: `店${id}`, place: '千代田区・駅前', seats: 12, staff: 3, rep: 4, value: value * M, equipment: value * M, stock: 0, profit: 0 });
/** p0 は a1〜a3、p1 は b1〜b3 …（評価額はばらばらの順） */
const lots = (i: number, n = 3) => Array.from({ length: n }, (_, k) => lot(`${'abcdef'[i]}${k + 1}`, 10 + ((k * 7 + i) % 5) * 10 + k));

function lobby(n: number, seed = 1) {
  const rand = rng(seed);
  const t = spNewTable('gsp1');
  for (let i = 0; i < n; i++) {
    expect(spSit(t, `p${i}`, `会社${i}`, 'store', 1000)).toEqual({ seat: i });
    spSetLots(t, `p${i}`, lots(i), [{ id: 'home', name: '本店', why: 'home' }]);
  }
  return { t, rand, now: 1000 };
}
/** 全員が count 店ずつ持ち込んで承諾し、配り終わった台 */
function table(n: number, count: number | number[] = 3, seed = 1) {
  const x = lobby(n, seed);
  for (let i = 0; i < n; i++) {
    const c = Array.isArray(count) ? count[i]! : count;
    expect(spReady(x.t, `p${i}`, 50 * M, 50 * M, x.now, x.rand, lots(i).slice(0, c).map((l) => l.id))).toBeNull();
  }
  expect(x.t.phase).toBe('consent');
  for (let i = 0; i < n; i++) expect(spConsent(x.t, `p${i}`, true, x.now, x.rand)).toBeNull();
  expect(x.t.phase).toBe('exchange');
  return x;
}
function toBet(x: { t: SpTable; rand: (n: number) => number; now: number }) {
  for (const s of x.t.seats) if (s?.inRound) expect(spExchange(x.t, s.pid, [], x.now, x.rand)).toBeNull();
  expect(x.t.phase).toBe('bet');
}
/** 市場が全部確かめて引いた */
function charge(t: SpTable, now: number, rand: (n: number) => number, over: Record<string, { paid?: number; stores?: string[] }> = {}) {
  t.chargeKey = 'K';
  spCharged(t, spCharges(t).map((c) => ({ pid: c.pid, paid: over[c.pid]?.paid ?? c.amount, owed: 0, stores: over[c.pid]?.stores ?? c.stores })), now, rand);
}
function finish(t: SpTable, now: number, rand: (n: number) => number): number {
  let at = now;
  while (t.phase === 'reveal' || t.phase === 'choice') {
    at = t.deadline;
    spTick(t, at, rand);
  }
  return at;
}

describe('店舗の卓: 参加と承諾', () => {
  it('店を 1 つ以上選ばないと参加できない。選べるのは市場で調べた店だけ。持ち込んだ店は評価額の低い順に並ぶ', () => {
    const { t, rand, now } = lobby(2);
    expect(spReady(t, 'p0', 50 * M, 0, now, rand)).toContain('1 つ以上');
    expect(spReady(t, 'p0', 50 * M, 0, now, rand, [])).toContain('1 つ以上');
    expect(spReady(t, 'p0', 50 * M, 0, now, rand, ['b1'])).toContain('もう一度選んで');
    expect(spReady(t, 'p0', 50 * M, 0, now, rand, ['a1', 'a1'])).toContain('もう一度選んで');
    expect(spReady(t, 'p0', SP.ante - 1, 0, now, rand, ['a1'])).toContain('参加費');
    expect(spStakeProblem(t, 'p0', ['a3', 'a1'])).toBeNull();
    expect(spReady(t, 'p0', 50 * M, 0, now, rand, ['a3', 'a1', 'a2'])).toBeNull();
    const v = t.seats[0]!.stake.map((x) => x.value);
    expect(v).toEqual([...v].sort((a, b) => a - b));
    expect(t.seats[0]!.limit).toBe(3);
    spSetLots(t, 'p1', [], [{ id: 'home', name: '本店', why: 'home' }]);
    expect(spReady(t, 'p1', 50 * M, 0, now, rand, ['b1'])).toContain('賭けられる店がありません');
  });

  it('全員が承諾したら配る。承諾の間はまだ始まっていない（席を立てる・ほかの操作を止めない・お金は動かない）', () => {
    const { t, rand, now } = lobby(3);
    for (let i = 0; i < 3; i++) spReady(t, `p${i}`, 50 * M, 0, now, rand, [`${'abc'[i]}1`]);
    expect(t.phase).toBe('consent');
    expect(t.deadline).toBe(now + SP.consentMs);
    expect(spLocked(t, 'p0')).toBe(false);
    expect(spConsent(t, 'p0', true, now, rand)).toBeNull();
    expect(spConsent(t, 'p0', true, now, rand)).toContain('もう承諾');
    expect(spConsent(t, 'zz', true, now, rand)).toContain('今は');
    expect(spExchange(t, 'p0', [], now, rand)).toBeTruthy();
    spConsent(t, 'p1', true, now, rand);
    expect(t.phase).toBe('consent');
    spConsent(t, 'p2', true, now, rand);
    expect(t.phase).toBe('exchange');
    expect(spLocked(t, 'p0')).toBe(true);
    expect(spPot(t)).toBe(3 * SP.ante);
    expect(t.seats.slice(0, 3).map((s) => s!.bid)).toEqual([0, 0, 0]);
  });

  it('断った人・席を立った人・切れた人・取り消した人・時間切れの人は参加を外れ、残りの人は参加したまま待つ', () => {
    const start = () => {
      const x = lobby(3);
      for (let i = 0; i < 3; i++) spReady(x.t, `p${i}`, 50 * M, 0, x.now, x.rand, [`${'abc'[i]}1`]);
      return x;
    };
    const a = start();
    expect(spConsent(a.t, 'p1', false, 2000, a.rand)).toBeNull();
    expect([a.t.phase, a.t.seats.map((s) => s?.ready), a.t.deadline]).toEqual(['lobby', [true, false, true, undefined, undefined, undefined], 2000 + SP.readyMs]);
    // 数え終わると、残りの人でもう一度承諾から
    spTick(a.t, a.t.deadline, a.rand);
    expect(a.t.phase).toBe('consent');
    expect(a.t.seats[0]!.consent).toBe(false);
    spConsent(a.t, 'p0', true, 30_000, a.rand);
    spConsent(a.t, 'p2', true, 30_000, a.rand);
    expect([a.t.phase, a.t.seats[1]!.inRound]).toEqual(['exchange', false]);
    const b = start();
    spStand(b.t, 'p0', 2000, b.rand);
    expect([b.t.phase, b.t.seats[0]]).toEqual(['lobby', null]);
    const c = start();
    spAway(c.t, 'p2', true, 2000);
    expect([c.t.phase, c.t.seats[2]!.ready]).toEqual(['lobby', false]);
    const d = start();
    expect(spUnready(d.t, 'p2', 2000)).toBeNull();
    expect([d.t.phase, d.t.seats[2]!.ready]).toEqual(['lobby', false]);
    const e = start();
    spConsent(e.t, 'p0', true, 2000, e.rand);
    spTick(e.t, e.t.deadline, e.rand);
    expect([e.t.phase, e.t.seats.slice(0, 3).map((s) => s!.ready), e.t.deadline]).toEqual(['lobby', [true, false, false], 0]);
    expect(e.t.log.at(-1)).toContain('会社1・会社2 の承諾がなかった');
    const f = start();
    for (let i = 0; i < 3; i++) spStand(f.t, `p${i}`, 2000, f.rand);
    expect([f.t.phase, f.t.mode]).toEqual(['idle', null]);
    // 見ているだけの人（参加していない人）が立っても、承諾は続く
    const g = lobby(3);
    spReady(g.t, 'p0', 50 * M, 0, 1000, g.rand, ['a1']);
    spReady(g.t, 'p1', 50 * M, 0, 1000, g.rand, ['b1']);
    spTick(g.t, g.t.deadline, g.rand);
    expect(g.t.phase).toBe('consent');
    spStand(g.t, 'p2', 22_000, g.rand);
    expect(g.t.phase).toBe('consent');
  });

  it('お金の卓には承諾の段階がない', () => {
    const t = spNewTable('gsp1');
    const rand = rng(3);
    for (let i = 0; i < 2; i++) spSit(t, `p${i}`, `会社${i}`, 'money', 0);
    for (let i = 0; i < 2; i++) expect(spReady(t, `p${i}`, 50 * M, 0, 0, rand)).toBeNull();
    expect(t.phase).toBe('exchange');
  });
});

describe('店舗の卓: 店の数で競う', () => {
  it('1 店ずつ積む。最高の数までは BET、超えるのは RAISE。持ち込んだ数まで', () => {
    const x = table(2, [3, 2]);
    const { t, rand, now } = x;
    toBet(x);
    expect(spBid(t, 'p0', 'bet', 1, now, rand)).toContain('RAISE');
    expect(spBid(t, 'p0', 'raise', 2, now, rand)).toBeNull();
    expect(spBid(t, 'p1', 'raise', 2, now, rand)).toContain('2店');
    expect(spBid(t, 'p1', 'bet', 1, now, rand)).toBeNull();
    expect(spBid(t, 'p1', 'raise', 3, now, rand)).toContain('持ち込んだ店は 2店');
    expect(spBid(t, 'p1', 'bet', 1, now, rand)).toContain('もうその数');
    expect(spTop(t)).toEqual({ top: 2, seats: [0] });
    expect(spPot(t)).toBe(2 * SP.ante);
    // 賭けているのは評価額の低い順
    expect(spCharges(t)).toEqual([
      { pid: 'p0', amount: SP.ante, stores: t.seats[0]!.stake.slice(0, 2).map((s) => s.id) },
      { pid: 'p1', amount: SP.ante, stores: [t.seats[1]!.stake[0]!.id] },
    ]);
    spEnd(t, 'p1', now, rand);
    expect(t.phase).toBe('closing');
    expect(t.chooser).toBe(0);
  });

  it('同じ数なら追加入札。もう出せる店がなければ抽選', () => {
    const x = table(2, [2, 3], 5);
    const { t, rand, now } = x;
    toBet(x);
    spBid(t, 'p0', 'raise', 2, now, rand);
    spBid(t, 'p1', 'bet', 2, now, rand);
    // p0 は持ち込んだ 2 店を出し切った（終了）。p1 はまだ出せるが、終える
    spEnd(t, 'p1', now, rand);
    expect(t.phase).toBe('tie');
    expect(t.log.at(-1)).toContain('最高 2店 が 2 人');
    expect(spBid(t, 'p1', 'raise', 3, now, rand)).toBeNull();
    expect([t.phase, t.chooser, t.lottery]).toEqual(['closing', 1, null]);
    const y = table(2, 1, 6);
    toBet(y);
    spBid(y.t, 'p0', 'raise', 1, now, y.rand);
    spBid(y.t, 'p1', 'bet', 1, now, y.rand);
    expect(y.t.phase).toBe('closing');
    expect(y.t.lottery).toEqual([0, 1]);
  });

  it('勝った人は、負けた人の賭けた店を全部もらう（自分の店はそのまま）。賭けなかった店は動かない。お金は参加費の総取り', () => {
    const x = table(3, 3, 7);
    const { t, rand, now } = x;
    toBet(x);
    spBid(t, 'p0', 'raise', 2, now, rand);
    spBid(t, 'p1', 'bet', 1, now, rand);
    spBid(t, 'p2', 'raise', 3, now, rand);
    for (const p of ['p0', 'p1']) spEnd(t, p, now, rand);
    expect(t.phase).toBe('closing');
    t.seats[0]!.hand = hand('As Ks Qs Js Ts');
    t.seats[1]!.hand = hand('2s 3h 4d 5c 7s');
    t.seats[2]!.hand = hand('9s 9h 8d 5h 7h');
    charge(t, now, rand);
    expect(t.phase).toBe('choice');
    expect(t.chooser).toBe(2);
    expect(t.log.at(-1)).toBe('会社2 がチョイス権を獲得');
    expect(spChoose(t, 'p2', 'weak', now)).toBeNull();
    finish(t, now, rand);
    expect(t.phase).toBe('result');
    const r = t.result!;
    expect(r.winners).toEqual([1]);
    expect(r.pot).toBe(3 * SP.ante);
    expect(t.payouts).toEqual([{ key: 'K:win:p1', pid: 'p1', amount: 3 * SP.ante, memo: expect.any(String) }]);
    const s0 = t.seats[0]!.stake.slice(0, 2);
    const s2 = t.seats[2]!.stake;
    expect(t.moves).toEqual([
      {
        key: 'K',
        to: 'p1',
        from: [
          { pid: 'p0', stores: s0.map((s) => s.id) },
          { pid: 'p2', stores: s2.map((s) => s.id) },
        ],
      },
    ]);
    expect(r.stores!.length).toBe(5);
    expect(r.storesValue).toBe([...s0, ...s2].reduce((a, s) => a + s.value, 0));
    expect(r.rows.map((y) => [y.net, y.stores!.length])).toEqual([
      [-SP.ante, 2],
      [2 * SP.ante, 1],
      [-SP.ante, 3],
    ]);
    // 収支は参加費だけ（店の評価額は混ぜない）
    expect(spRoundResults(t).map((y) => y.net)).toEqual([-SP.ante, 2 * SP.ante, -SP.ante]);
    expect(spGameRecord(t, 5)).toMatchObject({ mode: 'store', moved: 5, movedValue: r.storesValue, rows: [{ bid: 2 }, { win: true, stores: [{ name: t.seats[1]!.stake[0]!.name }] }, { bid: 3 }] });
    spMoveDone(t, 'K');
    expect(t.moves).toEqual([]);
    // 次の待ちでは、持ち込む店を選び直す（持ち主が変わっている）
    spTick(t, t.deadline, rand);
    expect(t.phase).toBe('lobby');
    expect(t.seats.slice(0, 3).map((s) => [s!.stake.length, s!.lots])).toEqual([[0, null], [0, null], [0, null]]);
  });

  it('共同勝利なら店は動かない（賭けた店は元の持ち主へ）。参加費だけ山分け', () => {
    const x = table(3, 2, 8);
    const { t, rand, now } = x;
    toBet(x);
    spBid(t, 'p0', 'raise', 2, now, rand);
    spBid(t, 'p2', 'bet', 1, now, rand);
    for (const p of ['p1', 'p2']) spEnd(t, p, now, rand);
    t.seats[0]!.hand = hand('As Kh Qd Jc 9s');
    t.seats[1]!.hand = hand('Ah Kd Qc Js 9h');
    t.seats[2]!.hand = hand('2s 3h 4d 5c 7s');
    charge(t, now, rand);
    spChoose(t, 'p0', 'strong', now);
    finish(t, now, rand);
    expect(t.result).toMatchObject({ winners: [0, 1], stores: [], storesValue: 0 });
    expect(t.moves).toEqual([]);
    expect(t.payouts.map((p) => p.amount)).toEqual([15 * M, 15 * M]);
    expect(t.log.at(-1)).toContain('店は元の持ち主へ');
  });

  it('だれも負けていない店がない（負けた人が 1 店も賭けていない）なら、店の移動は頼まない', () => {
    const x = table(2, 2, 9);
    const { t, rand, now } = x;
    toBet(x);
    spBid(t, 'p0', 'raise', 1, now, rand);
    spEnd(t, 'p1', now, rand);
    t.seats[0]!.hand = hand('As Ks Qs Js Ts');
    t.seats[1]!.hand = hand('2s 3h 4d 5c 7s');
    charge(t, now, rand);
    spChoose(t, 'p0', 'strong', now);
    finish(t, now, rand);
    expect(t.result!.winners).toEqual([0]);
    expect(t.moves).toEqual([]);
    expect(t.result!.stores).toEqual([]);
  });

  it('締めで賭けられなくなっていた店は外れ、数で決め直す。参加費を払えない人は失格だが、賭けた店は場に残る', () => {
    const x = table(3, 3, 10);
    const { t, rand, now } = x;
    toBet(x);
    spBid(t, 'p0', 'raise', 3, now, rand);
    spBid(t, 'p1', 'bet', 2, now, rand);
    spBid(t, 'p2', 'bet', 1, now, rand);
    for (const p of ['p1', 'p2']) if (t.phase === 'bet') spEnd(t, p, now, rand);
    expect([t.phase, t.chooser]).toEqual(['closing', 0]);
    const keep = t.seats[0]!.stake[1]!.id;
    t.seats[0]!.hand = hand('2h 3h 4d 5c 7s');
    t.seats[1]!.hand = hand('As Ks Qs Js Ts');
    t.seats[2]!.hand = hand('9s 9h 8d 5h 7h');
    charge(t, now, rand, { p0: { stores: [keep] }, p2: { paid: 0 } });
    expect(t.seats[0]!.bid).toBe(1);
    expect(t.log.some((l) => l.includes('2店が賭けられなくなりました'))).toBe(true);
    expect(t.chooser).toBe(1);
    expect(t.seats[2]!.out).toBe(true);
    spChoose(t, 'p1', 'strong', now);
    finish(t, now, rand);
    expect(t.moves[0]).toEqual({ key: 'K', to: 'p1', from: [{ pid: 'p0', stores: [keep] }, { pid: 'p2', stores: [t.seats[2]!.stake[0]!.id] }] });
    expect(t.result!.pot).toBe(2 * SP.ante);
    expect(t.result!.rows[2]).toMatchObject({ out: true, net: 0 });
  });

  it('途中で席を立っても、勝てば店をもらう・負ければ失う', () => {
    const x = table(2, 2, 11);
    const { t, rand, now } = x;
    toBet(x);
    spBid(t, 'p0', 'raise', 1, now, rand);
    spBid(t, 'p1', 'raise', 2, now, rand);
    spStand(t, 'p1', now, rand);
    spEnd(t, 'p0', now, rand);
    t.seats[0]!.hand = hand('As Ks Qs Js Ts');
    t.seats[1]!.hand = hand('2s 3h 4d 5c 7s');
    const stake = t.seats[1]!.stake.map((s) => s.id);
    charge(t, now, rand);
    finish(t, now, rand);
    expect(t.moves).toEqual([{ key: 'K', to: 'p0', from: [{ pid: 'p1', stores: stake }] }]);
    expect(t.seats[1]).toBeNull();
  });
});

describe('店舗の卓: 見せるもの・止まって戻ったとき', () => {
  it('賭けられる店の一覧と持ち込んだ店の中身は本人だけ。ほかの人には、持ち込んだ数と評価額の合計だけ見せる', () => {
    const { t, rand, now } = lobby(3);
    spReady(t, 'p0', 50 * M, 7 * M, now, rand, ['a1', 'a2']);
    const own = spView(t, 'p0', now);
    expect(own.unit).toBe(1);
    expect([own.lots!.length, own.blocked.length, own.cash, own.limit]).toEqual([3, 1, 7 * M, 2]);
    const other = spView(t, 'p1', now);
    expect([other.lots!.map((x) => x.id[0]), other.cash]).toEqual([['b', 'b', 'b'], 0]);
    const watch = spView(t, null, now);
    expect([watch.lots, watch.blocked]).toEqual([null, []]);
    const sum = own.lots!.filter((x) => x.id !== 'a3').reduce((a, x) => a + x.value, 0);
    for (const v of [other, watch]) {
      expect([v.seats[0]!.stake, v.seats[0]!.brought]).toEqual([[], { n: 2, value: sum }]);
      expect(JSON.stringify(v)).not.toContain('店a');
    }
    expect(own.seats[0]!.stake.map((x) => x.id).sort()).toEqual(['a1', 'a2']);
  });

  it('ほかの人の店の中身は、承諾から次の待ちまで一度も届かない。結果で、勝った本人にだけ手に入れた店、負けた本人にだけ失った店が届く', () => {
    const x = lobby(3, 12);
    const { t, rand, now } = x;
    for (let i = 0; i < 3; i++) expect(spReady(t, `p${i}`, 50 * M, 50 * M, now, rand, lots(i).map((l) => l.id))).toBeNull();
    const phases: string[] = [];
    /** 見る人ごとに、自分のもの以外の店の名前・id・場所が様子のどこにもないこと */
    const check = (extra: Record<string, string> = {}) => {
      phases.push(t.phase);
      for (const pid of ['p0', 'p1', 'p2', null]) {
        const v = spView(t, pid, now);
        const txt = JSON.stringify(v);
        const own = pid ? 'abc'[Number(pid[1])]! : '';
        for (const k of ['a', 'b', 'c']) if (k !== own && !(extra[pid ?? ''] ?? '').includes(k)) expect(txt, `${t.phase} ${pid} ${k}`).not.toMatch(new RegExp(`店${k}|"${k}[1-9]"`));
        if (t.phase === 'bet' || t.phase === 'choice') for (let i = 0; i < 3; i++) if (`p${i}` !== pid) expect(v.seats[i]!.bid).toBeNull();
      }
    };
    expect(t.phase).toBe('consent');
    check();
    expect(spView(t, 'p1', now).seats[0]!.brought).toEqual({ n: 3, value: t.seats[0]!.stake.reduce((a, s) => a + s.value, 0) });
    for (let i = 0; i < 3; i++) expect(spConsent(t, `p${i}`, true, now, rand)).toBeNull();
    toBet(x);
    check();
    spBid(t, 'p0', 'raise', 2, now, rand);
    check();
    spBid(t, 'p1', 'bet', 1, now, rand);
    spBid(t, 'p2', 'raise', 3, now, rand);
    check();
    for (const p of ['p0', 'p1']) spEnd(t, p, now, rand);
    check();
    t.seats[0]!.hand = hand('As Ks Qs Js Ts');
    t.seats[1]!.hand = hand('2s 3h 4d 5c 7s');
    t.seats[2]!.hand = hand('9s 9h 8d 5h 7h');
    // 締めで賭けられなくなった店があっても、持ち込んだ数はそのまま見せる（いくつ賭けていたかが分からないように）
    const brought = { ...t.seats[2]!.brought };
    charge(t, now, rand, { p2: { stores: t.seats[2]!.stake.slice(0, 2).map((s) => s.id) } });
    expect(spView(t, 'p0', now).seats[2]!.brought).toEqual(brought);
    check();
    spChoose(t, `p${t.chooser}`, 'strong', now);
    check();
    finish(t, now, rand);
    expect(t.result!.winners).toEqual([0]);
    check({ p0: 'bc' });
    expect(phases).toEqual(['consent', 'bet', 'bet', 'bet', 'closing', 'choice', 'reveal', 'result']);
    const win = spView(t, 'p0', now).result!;
    expect(win.stores!.map((s) => [s.from, s.id[0], s.place])).toEqual([[1, 'b', expect.any(String)], [2, 'c', expect.any(String)], [2, 'c', expect.any(String)]]);
    const lose = spView(t, 'p2', now).result!;
    expect([lose.stores, lose.storesValue, lose.rows.map((r) => r.stores?.length)]).toEqual([undefined, win.storesValue, [undefined, undefined, 2]]);
    const watch = spView(t, null, now).result!;
    expect([watch.stores, watch.rows.map((r) => [r.bid, r.stores])]).toEqual([undefined, [[2, undefined], [1, undefined], [2, undefined]]]);
    // 席を立って別の人が座っても、店の中身は元の本人にだけ
    expect(spView(t, 'zz', now).result!.stores).toBeUndefined();
    // 対戦履歴: 記録には残すが、画面へ送る形には店の名前を入れない
    const rec = spGameRecord(t, 5)!;
    expect(JSON.stringify(rec)).toContain('店b');
    const game = spGameView(rec);
    expect(JSON.stringify(game)).not.toMatch(/店[abc]/);
    expect([game.moved, game.movedValue, game.rows.map((r) => r.bid)]).toEqual([3, win.storesValue, [2, 1, 2]]);
  });

  it('承諾の間に止まったら待つ段階に戻る。締めのあとに止まっても、店の移動の頼みは残る。前の版で保存した台も読める', () => {
    const a = lobby(2);
    for (let i = 0; i < 2; i++) spReady(a.t, `p${i}`, 50 * M, 0, 1000, a.rand, [`${'ab'[i]}1`]);
    const t1 = JSON.parse(JSON.stringify(a.t)) as SpTable;
    spRestore(t1, 5000);
    expect([t1.phase, t1.deadline, t1.seats[0]!.ready]).toEqual(['lobby', 0, false]);
    const x = table(2, 1, 13);
    toBet(x);
    spBid(x.t, 'p0', 'raise', 1, 1000, x.rand);
    spBid(x.t, 'p1', 'bet', 1, 1000, x.rand);
    x.t.seats[0]!.hand = hand('As Ks Qs Js Ts');
    x.t.seats[1]!.hand = hand('2s 3h 4d 5c 7s');
    charge(x.t, 1000, x.rand);
    const t2 = JSON.parse(JSON.stringify(x.t)) as SpTable;
    spRestore(t2, 5000);
    expect(t2.phase).toBe('choice');
    finish(t2, 5000, x.rand);
    expect(t2.moves).toHaveLength(1);
    const t3 = JSON.parse(JSON.stringify(t2)) as SpTable;
    spRestore(t3, 6000);
    expect(t3.moves).toHaveLength(1);
    const old = spNewTable('gsp1') as Partial<SpTable> & SpTable;
    spSit(old, 'p0', 'x', 'money', 0);
    delete (old as { moves?: unknown }).moves;
    for (const k of ['paid', 'stake', 'consent', 'lots', 'blocked']) delete (old.seats[0] as unknown as Record<string, unknown>)[k];
    spRestore(old, 10);
    expect([old.moves, old.seats[0]!.stake, old.seats[0]!.paid]).toEqual([[], [], 0]);
    expect(spView(old, 'p0', 10).seats[0]!.stake).toEqual([]);
  });
});
