// SELECTION POKER の画面の計算（selection-logic.ts。2026-12-22）: どこまで開いて見せるか・積める額・ツケの分け方・抽選の光・音。
// 様子は core の本物の決まりで作る
import { describe, expect, it } from 'vitest';
import { SP, spBid, spCharged, spCharges, spChoose, spConsent, spEnd, spExchange, spNewTable, spReady, spSetLots, spSit, spTick, spView, type SpStoreLot, type SpTable, type SpView } from '@jiro/core';
import { SFX_IDS } from '../src/audio/casino-synth';
import { bgmSpaceFor } from '../src/audio/bgm/engine';
import { spBidRange, spCanBid, spCues, spDefaultBid, spFitBid, spLeaders, spLotsValue, spLotteryAt, spLotterySeats, spMoved, spMyBid, spOpened, spPickedLots, spSplit, spStarted, spStoreDelta } from '../src/underground/selection-logic';

const M = 1_000_000;
const NOW = 1_800_000_000_000;

function rng(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n) => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return Math.floor((a / 4294967296) * n);
  };
}

/** 3 人でベットまで進めた卓（u1 の上限は 2 億 50 万・所持金 5,000 万） */
function betting(): { t: SpTable; r: (n: number) => number } {
  const r = rng(7);
  const t = spNewTable('gsp1');
  for (const p of ['u1', 'u2', 'u3']) spSit(t, p, p, 'money', NOW);
  spReady(t, 'u1', 200 * M + 500_000, 50 * M, NOW, r);
  spReady(t, 'u2', 300 * M, 300 * M, NOW, r);
  spReady(t, 'u3', 90 * M, 90 * M, NOW, r);
  if (t.phase === 'lobby') spTick(t, t.deadline + 1, r);
  for (const p of ['u1', 'u2', 'u3']) spExchange(t, p, p === 'u2' ? [0, 1] : [], NOW, r);
  return { t, r };
}

const me = (t: SpTable, now = NOW): SpView => spView(t, 'u1', now);

describe('SELECTION POKER の画面の計算', () => {
  it('積める額: 参加費の 1 単位上から上限まで。丸めても範囲を出ない。上限ちょうどは端数のまま', () => {
    const { t, r } = betting();
    expect(t.phase).toBe('bet');
    const v = me(t);
    expect(spCanBid(v)).toBe(true);
    expect(spBidRange(v)).toEqual({ min: 11 * M, max: 200 * M + 500_000 });
    expect(spDefaultBid(v)).toBe(11 * M);
    expect(spFitBid(v, 12_999_999)).toBe(12 * M);
    expect(spFitBid(v, 0)).toBe(11 * M);
    expect(spFitBid(v, Number.NaN)).toBe(11 * M);
    expect(spFitBid(v, 9e15)).toBe(200 * M + 500_000);
    // どの額でも、丸めた額はサーバーが受け取る額になっている
    for (const to of [1, 11 * M, 57_300_000, 200 * M, 200 * M + 400_000, 200 * M + 500_000, 1e12]) {
      const c = betting();
      expect(spBid(c.t, 'u1', 'raise', spFitBid(me(c.t), to), NOW, c.r), String(to)).toBeNull();
    }
    // ほかの人が上げると、はじめの額は最高額の 1 単位上。上限を超えるなら上限
    spBid(t, 'u2', 'raise', 80 * M, NOW, r);
    expect(spDefaultBid(me(t))).toBe(81 * M);
    spBid(t, 'u2', 'raise', 250 * M, NOW, r);
    expect(spDefaultBid(me(t))).toBe(200 * M + 500_000);
    // 終わった人・見学の人は積めない
    spEnd(t, 'u1', NOW, r);
    expect(spCanBid(me(t))).toBe(false);
    expect(spCanBid(spView(t, null, NOW))).toBe(false);
  });

  it('ツケの分け方: 所持金までは現金、足りない分だけがツケ', () => {
    const v = me(betting().t);
    expect(spSplit(v, 50 * M)).toEqual({ cash: 50 * M, tsuke: 0 });
    expect(spSplit(v, 80 * M)).toEqual({ cash: 50 * M, tsuke: 30 * M });
  });

  it('公開: サーバーの時刻で 1 人ずつ開き、開いた手の中のいちばんが勝者にたどり着く（STRONGER でも WEAKER でも）', () => {
    for (const choice of ['strong', 'weak'] as const) {
      const { t, r } = betting();
      spBid(t, 'u2', 'raise', 60 * M, NOW, r);
      for (const p of ['u1', 'u2', 'u3']) spEnd(t, p, NOW, r);
      spCharged(t, spCharges(t).map((c) => ({ pid: c.pid, paid: c.amount, owed: 0 })), NOW, r);
      expect(spChoose(t, 'u2', choice, NOW)).toBeNull();
      const v = me(t);
      expect(v.phase).toBe('reveal');
      expect(spOpened(v, NOW)).toBe(0);
      expect(spLeaders(v, 0)).toEqual([]);
      expect(spOpened(v, NOW + SP.revealBaseMs - 1)).toBe(0);
      expect(spOpened(v, NOW + SP.revealBaseMs)).toBe(1);
      expect(spOpened(v, NOW + SP.revealBaseMs + SP.revealEachMs)).toBe(2);
      // 締め切りまでに全員が開いている（最後の 1 人が開く前に結果へ移らない）
      expect(spOpened(v, v.deadline - 1)).toBe(3);
      const last = spLeaders(v, 3);
      spTick(t, t.deadline + 1, r);
      expect([...t.result!.winners].sort()).toEqual([...last].sort());
      expect(spOpened(me(t), NOW)).toBe(3);
    }
  });

  it('抽選の光: 候補の中だけを回り、だんだん遅くなって、選ばれた席で止まる', () => {
    for (const who of [0, 2, 5]) {
      const c = [0, 2, 5];
      let prev = -1;
      let hops = 0;
      let late = 0;
      for (let t = 0; t <= SP.lotteryMs; t += 20) {
        const at = spLotteryAt(c, who, t);
        expect(c).toContain(at);
        if (at !== prev) {
          hops++;
          if (t > SP.lotteryMs / 2) late++;
        }
        prev = at;
      }
      expect(prev).toBe(who);
      expect(spLotteryAt(c, who, SP.lotteryMs - 900)).toBe(who);
      expect(hops).toBeGreaterThan(12);
      expect(late).toBeLessThan(hops / 2);
    }
  });

  it('抽選の光が回る席: 勝負している全員（だれが並んでいたかは分からない）', () => {
    const { t, r } = betting();
    spBid(t, 'u2', 'raise', 60 * M, NOW, r);
    spBid(t, 'u3', 'bet', 60 * M, NOW, r);
    for (const p of ['u1', 'u2', 'u3']) spEnd(t, p, NOW, r);
    expect(t.tie!.seats).toEqual([1, 2]);
    for (const p of ['u2', 'u3']) spEnd(t, p, NOW, r);
    spCharged(t, spCharges(t).map((c) => ({ pid: c.pid, paid: c.amount, owed: 0 })), NOW, r);
    const v = me(t);
    expect([v.phase, v.lottery, spLotterySeats(v)]).toEqual(['choice', 2, [0, 1, 2]]);
    expect(spLotterySeats(v)).toContain(v.chooser);
  });

  it('音: ベットの開始・RAISE・終了・締め・チョイス・宣言・勝ち負け。同じ様子では鳴らない。すべて実在する音', () => {
    const { t, r } = betting();
    const seen: string[] = [];
    let p = me(t);
    const step = (f: () => void): string[] => {
      f();
      const v = me(t);
      const c = spCues(p, v).map((x) => x.id as string);
      expect(spCues(v, v)).toEqual([]);
      p = v;
      seen.push(...c);
      return c;
    };
    expect(spCues(null, p)).toEqual([]);
    expect(step(() => spBid(t, 'u2', 'raise', 60 * M, NOW, r))).toEqual(['chips', 'spRaise']);
    // ほかの人の、最高額まで届かない BET は届かない（だれかが積んだことも分からない）
    expect(step(() => spBid(t, 'u3', 'bet', 20 * M, NOW, r))).toEqual([]);
    // 自分の BET はチップの音、自分の RAISE は大きな音
    expect(step(() => spBid(t, 'u1', 'bet', 20 * M, NOW, r))).toEqual(['chips']);
    const q = me(t);
    const c = betting();
    spBid(c.t, 'u2', 'raise', 60 * M, NOW, c.r);
    const c0 = me(c.t);
    spBid(c.t, 'u1', 'raise', 70 * M, NOW, c.r);
    expect(spCues(c0, me(c.t))).toEqual([{ id: 'chips', gain: 1 }, { id: 'spRaise', delay: 0.06, gain: 1 }]);
    expect(spCues(q, me(t))).toEqual([]);
    expect(step(() => spEnd(t, 'u3', NOW, r))).toEqual(['knock']);
    step(() => (spEnd(t, 'u1', NOW, r), spEnd(t, 'u2', NOW, r)));
    expect(t.phase).toBe('closing');
    expect(seen).toContain('collect');
    expect(step(() => spCharged(t, spCharges(t).map((c) => ({ pid: c.pid, paid: c.amount, owed: 0 })), NOW, r))).toEqual(['spGong']);
    expect(step(() => spChoose(t, 'u2', 'weak', NOW))).toEqual(['spWeak']);
    const end = step(() => spTick(t, t.deadline + 1, r));
    const won = t.result!.winners.includes(0);
    expect(end).toEqual(['pot', won ? 'spWin' : 'bust']);
    for (const id of seen) expect(SFX_IDS as readonly string[], id).toContain(id);
  });

  it('観戦の人にも音は鳴る（結果は控えめな音）', () => {
    const { t, r } = betting();
    for (const p of ['u1', 'u2', 'u3']) spEnd(t, p, NOW, r);
    // 全員同じ額（参加費）: 追加入札になる
    const w0 = spView(t, null, NOW);
    expect(w0.phase).toBe('tie');
    for (const p of ['u1', 'u2', 'u3']) spEnd(t, p, NOW, r);
    const w1 = spView(t, null, NOW);
    expect(spCues(w0, w1).length).toBeGreaterThan(0);
    // 締めでまとめて終了になっても、終了の音は鳴らさない（だれが並んでいたかの手がかりになる）
    expect(spCues(w0, w1).some((c) => c.id === 'knock')).toBe(false);
  });

  it('曲: 座っている間は THE SELECTION（専用の曲が届くまで）', () => {
    expect(bgmSpaceFor('grand', 'selection')).toBe('selection');
  });
});

describe('SELECTION POKER の店舗の卓の画面の計算（2026-12-22）', () => {
  const lot = (id: string, value: number): SpStoreLot => ({ id, name: `店${id}`, place: '千代田区', seats: 12, staff: 3, rep: 4, value: value * M, equipment: value * M, stock: 0, profit: 0 });
  /** u1 は 3 店・u2 は 2 店・u3 は 1 店を持ち込んで参加した卓（承諾の前） */
  function stores() {
    const r = rng(11);
    const t = spNewTable('gsp1');
    const own: Record<string, SpStoreLot[]> = { u1: [lot('a3', 90), lot('a1', 10), lot('a2', 30)], u2: [lot('b1', 20), lot('b2', 50)], u3: [lot('c1', 40)] };
    for (const p of ['u1', 'u2', 'u3']) {
      spSit(t, p, p, 'store', NOW);
      spSetLots(t, p, own[p]!, []);
    }
    const ready = () => {
      for (const p of ['u1', 'u2', 'u3']) expect(spReady(t, p, 200 * M, 200 * M, NOW, r, own[p]!.map((x) => x.id))).toBeNull();
      if (t.phase === 'lobby') spTick(t, t.deadline + 1, r);
    };
    const deal = () => {
      for (const s of [...t.seats]) if (s && !s.consent) expect(spConsent(t, s.pid, true, NOW, r)).toBeNull();
      for (const p of ['u1', 'u2', 'u3']) spExchange(t, p, [], NOW, r);
      expect(t.phase).toBe('bet');
    };
    return { t, r, ready, deal };
  }

  it('持ち込む店: 選んだ店のうち、今も賭けられるものだけ。合計の評価額', () => {
    const { t } = stores();
    const v = me(t);
    const got = spPickedLots(v, new Set(['a3', 'a1', 'もうない店']));
    expect(got.map((x) => x.id).sort()).toEqual(['a1', 'a3']);
    expect(spLotsValue(got)).toBe(100 * M);
    expect(spPickedLots({ ...v, lots: null }, new Set(['a1']))).toEqual([]);
  });

  it('承諾の間は勝負が始まっていない（配った後から始まる）。入ると「店をご確認ください」、承諾の音は人ごとに 1 回', () => {
    const { t, r, ready, deal } = stores();
    const p0 = me(t);
    ready();
    const p1 = me(t);
    expect(p1.phase).toBe('consent');
    expect(spStarted(p1)).toBe(false);
    expect(spCues(p0, p1).some((c) => c.say === '店をご確認ください')).toBe(true);
    spConsent(t, 'u2', true, NOW, r);
    const p2 = me(t);
    expect(spCues(p1, p2).filter((c) => c.id === 'knock')).toHaveLength(1);
    expect(spCues(p2, me(t))).toEqual([]);
    // 誰かが断ると、参加を待つ段階に戻った音
    const d = stores();
    d.ready();
    const q = me(d.t);
    spConsent(d.t, 'u3', false, NOW, d.r);
    const back = me(d.t);
    expect(back.phase).toBe('lobby');
    expect(spCues(q, back).some((c) => c.id === 'fold')).toBe(true);
    deal();
    expect(spStarted(me(t))).toBe(true);
  });

  it('賭ける数: 1 店ずつ、持ち込んだ店の数まで。最高より 1 店多いのがはじめの数。持っていない数は出せない', () => {
    const { t, r, ready, deal } = stores();
    ready();
    deal();
    const v = me(t);
    expect(spBidRange(v)).toEqual({ min: 1, max: 3 });
    expect(spDefaultBid(v)).toBe(1);
    for (const [n, want] of [[0, 1], [2.6, 2], [99, 3], [Number.NaN, 1]] as const) expect(spFitBid(v, n), String(n)).toBe(want);
    expect(spBid(t, 'u2', 'raise', 2, NOW, r)).toBeNull();
    expect(spDefaultBid(me(t))).toBe(3);
    expect(spDefaultBid(spView(t, 'u3', NOW))).toBe(1);
    expect(spBid(t, 'u1', 'raise', 3, NOW, r)).toBeNull();
    // 自分の数だけが分かる。ほかの人は、持ち込んだ数だけ
    expect([spMyBid(me(t)), spMyBid(spView(t, 'u2', NOW)), spMyBid(spView(t, null, NOW))]).toEqual([3, 2, 0]);
    expect(spView(t, null, NOW).seats.slice(0, 3).map((s) => [s!.bid, s!.brought!.n])).toEqual([[null, 3], [null, 2], [null, 1]]);
  });

  it('結果の店の増減: 勝った人は負けた人の店の数だけ増え、負けた人は賭けた数だけ減る。共同勝利は 0', () => {
    const { t, r, ready, deal } = stores();
    ready();
    deal();
    spBid(t, 'u1', 'raise', 3, NOW, r);
    spBid(t, 'u2', 'bet', 1, NOW, r);
    for (const p of ['u1', 'u2', 'u3']) spEnd(t, p, NOW, r);
    expect(t.phase).toBe('closing');
    spCharged(t, spCharges(t).map((c) => ({ pid: c.pid, paid: c.amount, owed: 0, stores: c.stores ?? [] })), NOW, r);
    expect(spChoose(t, 'u1', 'strong', NOW)).toBeNull();
    spTick(t, t.deadline + 1, r);
    const v = me(t);
    expect(v.phase).toBe('result');
    const res = v.result!;
    // 店の中身は勝った本人にしか届かないが、増減は、だれが見ても同じ数になる
    for (const pid of ['u2', 'u3', null]) {
      const o = spView(t, pid, NOW).result!;
      expect([0, 1, 2].map((i) => spStoreDelta(o, i))).toEqual([0, 1, 2].map((i) => spStoreDelta(res, i)));
      expect(spMoved(o)).toBe(spMoved(res));
    }
    expect(res.winners).toHaveLength(1);
    const bids = v.seats.map((s) => s?.bid ?? 0);
    const w = res.winners[0]!;
    const want = [0, 1, 2].map((i) => (i === w ? bids[0]! + bids[1]! + bids[2]! - bids[w]! : -bids[i]!));
    expect([0, 1, 2].map((i) => spStoreDelta(res, i) + 0)).toEqual(want.map((x) => x + 0));
    expect(want.reduce((a, x) => a + x, 0)).toBe(0);
    expect([0, 1, 2].map((i) => spStoreDelta({ ...res, winners: [0, 1] }, i))).toEqual([0, 0, 0]);
  });
});
