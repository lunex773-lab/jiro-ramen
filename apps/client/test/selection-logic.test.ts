// SELECTION POKER の画面の計算（selection-logic.ts。2026-12-22）: どこまで開いて見せるか・積める額・ツケの分け方・抽選の光・音。
// 様子は core の本物の決まりで作る
import { describe, expect, it } from 'vitest';
import { SP, spBid, spCharged, spCharges, spChoose, spEnd, spExchange, spNewTable, spReady, spSit, spTick, spView, type SpTable, type SpView } from '@jiro/core';
import { SFX_IDS } from '../src/audio/casino-synth';
import { bgmSpaceFor } from '../src/audio/bgm/engine';
import { spBidRange, spCanBid, spCues, spDefaultBid, spFitBid, spLeaders, spLotteryAt, spOpened, spSplit } from '../src/underground/selection-logic';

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
    // 最高額まで届かない BET は、チップの音だけ
    expect(step(() => spBid(t, 'u3', 'bet', 20 * M, NOW, r))).toEqual(['chips']);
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
  });

  it('曲: 座っている間は THE SELECTION（専用の曲が届くまで）', () => {
    expect(bgmSpaceFor('grand', 'selection')).toBe('selection');
  });
});
