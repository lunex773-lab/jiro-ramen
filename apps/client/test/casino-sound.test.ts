// 地下カジノの効果音（オーナーの判断 2026-12-03）: 波形が壊れない・割れない・すぐ消える（鳴り続けない）、
// 台の様子の変わり目から鳴らす音が正しい（自分とほかの人・結果・麻雀の掛け声）
import { describe, expect, it } from 'vitest';
import {
  bjApply,
  bjNewTable,
  bjPlaceBet,
  bjSit,
  bjTick,
  bjView,
  heAct,
  heNewTable,
  heOptions,
  heSit,
  heTick,
  heView,
  mjNewTable,
  mjSit,
  mjTick,
  mjView,
  type BjView,
  type MjView,
} from '@jiro/core';
import { renderSfx, SFX_IDS, SFX_PRIORITY, SFX_SR, SFX_VARIANTS, type SfxId } from '../src/audio/casino-synth';
import { bjCues, DISTANT_OK, heCues, mjCues, type Cue } from '../src/underground/casino-cues';

const AMBIENT: SfxId[] = ['glass', 'ice', 'pour', 'cup', 'page'];

describe('地下カジノの効果音の波形', () => {
  it('どの音も数値が壊れず、割れず、最後は消えている。同じ引数なら同じ波形', () => {
    for (const id of SFX_IDS) {
      for (let v = 0; v < (SFX_VARIANTS[id] ?? 1); v++) {
        const d = renderSfx(id, v);
        let peak = 0;
        let bad = 0;
        for (const x of d) {
          if (!Number.isFinite(x)) bad++;
          else peak = Math.max(peak, Math.abs(x));
        }
        expect(bad, id).toBe(0);
        expect(peak, id).toBeGreaterThan(0.1);
        expect(peak, id).toBeLessThanOrEqual(0.62);
        // 長くても 2.5 秒（結果の鐘）。ルーレットの玉が溝を回る音だけは 1 回の回転の長さ（6 秒まで）。最後の 5 ミリ秒はほぼ無音
        expect(d.length / SFX_SR, id).toBeLessThanOrEqual(id === 'rlRoll' ? 6 : 2.5);
        const tail = d.subarray(d.length - Math.floor(SFX_SR * 0.005));
        expect(Math.max(...Array.from(tail, Math.abs)), id).toBeLessThan(0.05);
        expect(Array.from(renderSfx(id, v).subarray(0, 200))).toEqual(Array.from(d.subarray(0, 200)));
      }
    }
  });

  it('環境音は短い 1 回きりの音（鳴り続ける音は作らない。設計書 1-3）。いちばん大事でない', () => {
    for (const id of AMBIENT) {
      expect(renderSfx(id).length / SFX_SR).toBeLessThanOrEqual(1.2);
      expect(SFX_PRIORITY[id]).toBe(4);
    }
    // 結果の音がいちばん大事（設計書 9-4）
    for (const id of ['blackjack', 'ron', 'tsumo'] as SfxId[]) expect(SFX_PRIORITY[id]).toBe(0);
  });

  it('よく鳴る音は 3 通りあり、少しずつ違う', () => {
    for (const id of ['card', 'chip', 'tileDiscard'] as SfxId[]) {
      const a = renderSfx(id, 0);
      const b = renderSfx(id, 1);
      expect(a.some((x, i) => Math.abs(x - (b[i] ?? 0)) > 0.01)).toBe(true);
    }
  });
});

/** 時間を進めながら台を動かし、様子の変わり目ごとの音を集める */
function collect<V>(view: () => V, step: (now: number) => void, cues: (p: V, v: V) => Cue[], steps: number, dtMs = 700): Cue[] {
  const out: Cue[] = [];
  let prev = view();
  let now = 1_000_000;
  for (let i = 0; i < steps; i++) {
    now += dtMs;
    step(now);
    const v = view();
    out.push(...cues(prev, v));
    prev = v;
  }
  return out;
}

const ids = (c: Cue[]) => c.map((x) => x.id);

describe('台の様子から鳴らす音', () => {
  it('ブラックジャック: 賭けるとチップ、配るとカード、伏せたカードを表に、精算でチップが動く。勝ち負けの鐘は自分だけ', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const t = bjNewTable('bj1', 1000, rand);
    bjSit(t, 'me', 'わたし', 1_000_000);
    bjSit(t, 'other', 'となり', 1_000_000);
    let bet = false;
    const cues = collect(
      () => bjView(t),
      (now) => {
        if (t.phase === 'betting' && !bet) {
          bjPlaceBet(t, 'me', 2000);
          bjPlaceBet(t, 'other', 1000);
          bet = true;
        }
        if (t.phase === 'insurance') for (const p of ['me', 'other']) bjApply(t, p, 'noInsurance', now);
        if (t.phase === 'playing' && t.turn) {
          const s = t.seats[t.turn.seat]!;
          bjApply(t, s.pid, 'stand', now);
        }
        bjTick(t, now, rand);
      },
      (p, v) => bjCues(p, v, 'me'),
      60,
    );
    const got = ids(cues);
    expect(got).toContain('chips');
    expect(got.filter((x) => x === 'card').length).toBeGreaterThanOrEqual(6);
    expect(got).toContain('flip');
    expect(got).toContain('collect');
    // 自分の結果の鐘は 1 つだけ（2 人分の結果があっても）
    const results = cues.filter((c) => ['win', 'blackjack', 'push'].includes(c.id));
    expect(results.length).toBeLessThanOrEqual(1);
    expect(results.every((c) => c.mine)).toBe(true);
  });

  it('ブラックジャック: 自分の手が 21 を超えたらその場でバースト。ほかの人のバーストは鳴らさない', () => {
    const base: BjView = { id: 'bj1', game: 'blackjack', minBet: 1000, phase: 'playing', deadline: 0, dealer: [10, null], dealerTotal: 10, turn: { seat: 0, hand: 0 }, log: [], round: 1, seats: [null, null, null, null] };
    const hand = (cards: number[], total: number) => ({ cards, bet: 1000, total, soft: false, doubled: false, done: total > 21, result: null, payout: 0 });
    const seat = (pid: string, cards: number[], total: number) => ({ pid, name: pid, bet: 1000, insurance: 0, insured: false, away: false, leaving: false, hands: [hand(cards, total)] });
    const p = { ...base, seats: [seat('me', [9, 7], 16), seat('x', [9, 7], 16), null, null] };
    const v = { ...base, seats: [seat('me', [9, 7, 12], 26), seat('x', [9, 7, 12], 26), null, null] };
    const c = bjCues(p, v, 'me');
    expect(c.filter((x) => x.id === 'card')).toHaveLength(2);
    expect(c.filter((x) => x.id === 'bust')).toEqual([expect.objectContaining({ mine: true })]);
  });

  it('ポーカー: 配る・チェックはノック・コールとレイズはチップ・フォールドはカードを伏せる・ボードを開く・ポット', () => {
    const t = heNewTable('pk1', 1000, 2000);
    heSit(t, 'me', 'わたし', 100_000);
    heSit(t, 'b', 'ふたり目', 100_000);
    heSit(t, 'c', '三人目', 100_000);
    let seed = 3;
    const rand = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    let i = 0;
    const cues = collect(
      () => heView(t, 'me'),
      (now) => {
        heTick(t, now, rand);
        if (t.toAct !== null && t.phase !== 'showdown' && t.phase !== 'waiting') {
          const pid = t.seats[t.toAct]!.pid;
          const o = heOptions(t, pid);
          // c は最初にフォールド、me はレイズを 1 回、あとはチェックかコール
          if (pid === 'c') heAct(t, pid, 'fold', now);
          else if (pid === 'me' && i++ === 0 && o?.canRaise) heAct(t, pid, 'raise', now, o.minTo);
          else heAct(t, pid, o?.canCheck ? 'check' : 'call', now);
        }
      },
      (p, v) => heCues(p, v, 'me'),
      80,
    );
    const got = ids(cues);
    for (const id of ['card', 'fold', 'chips', 'knock', 'flip'] as SfxId[]) expect(got, id).toContain(id);
    expect(got.some((x) => x === 'pot' || x === 'collect')).toBe(true);
  });

  it('麻雀: 新しい局は全自動卓の音とドラ、打牌・ツモの音。鳴き・リーチ・和了は掛け声付き（席ごとに声の高さが違う）', () => {
    const t = mjNewTable('mj1', 'tonpu');
    for (const [pid, name] of [['me', 'わたし'], ['a', 'A'], ['b', 'B'], ['c', 'C']]) mjSit(t, pid!, name!);
    let seed = 11;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const cues = collect(
      () => mjView(t, 'me'),
      // 持ち時間が切れるたびに進める（全員ツモ切り）。1 局が終わるまで
      (now) => mjTick(t, now, rand),
      (p, v) => mjCues(p, v, 'me'),
      400,
      25_000,
    );
    const got = ids(cues);
    expect(got).toContain('mjShuffle');
    expect(got).toContain('tileDiscard');
    // 和了か流局で終わる
    expect(got.some((x) => x === 'ron' || x === 'tsumo' || x === 'mjDraw')).toBe(true);
    for (const c of cues) if (c.say) expect(['リーチ', 'ロン', 'ツモ', 'ポン', 'チー', 'カン']).toContain(c.say);
  });

  it('麻雀: ポンは「ポン」・リーチは「リーチ」・ロンは「ロン」と読み上げる。自分とほかの人で声の高さが違う', () => {
    const t = mjNewTable('mj1', 'tonpu');
    for (const [pid, name] of [['me', 'わたし'], ['a', 'A'], ['b', 'B'], ['c', 'C']]) mjSit(t, pid!, name!);
    mjTick(t, 2_000_000, () => 0);
    const p = mjView(t, 'me');
    const clone = (v: MjView): MjView => JSON.parse(JSON.stringify(v)) as MjView;
    // a がポン
    const v1 = clone(p);
    v1.seats[1]!.melds = [{ type: 'pon', kind: 5, tiles: [16, 17, 18], from: 0, called: 16 }];
    const c1 = mjCues(p, v1, 'me');
    expect(c1.find((c) => c.say === 'ポン')).toMatchObject({ id: 'tilePlace' });
    // わたしがリーチ
    const v2 = clone(p);
    v2.seats[0]!.riichi = true;
    v2.seats[0]!.river = [...v2.seats[0]!.river, { tile: 40, riichi: true, called: false }];
    const r2 = mjCues(p, v2, 'me').find((c) => c.say === 'リーチ')!;
    expect(r2).toMatchObject({ id: 'riichi', mine: true });
    // a がロン
    const v3 = clone(p);
    v3.phase = 'result';
    v3.result = { kind: 'win', winners: [{ seat: 1, tsumo: false, from: 0, result: { yaku: [], han: 1, fu: 30, yakuman: 0, base: 240, limit: null }, hand: [], melds: [], winTile: 4, points: 1000 }], reason: null, tenpai: [], deltas: [-1000, 1000, 0, 0], doraIndicators: [], uraIndicators: [] };
    const c3 = mjCues(p, v3, 'me');
    const ron = c3.find((c) => c.say === 'ロン')!;
    expect(ron).toMatchObject({ id: 'ron' });
    expect(ron.pitch).not.toBe(r2.pitch);
    expect(ids(c3)).toContain('score');
  });

  it('離れた台の音として鳴らすのは、カード・チップ・牌の音だけ（鐘・掛け声は鳴らさない）', () => {
    for (const id of ['win', 'blackjack', 'ron', 'tsumo', 'riichi', 'bust', 'pot', 'allin'] as SfxId[]) expect(DISTANT_OK.has(id)).toBe(false);
    for (const id of ['card', 'chips', 'tileDiscard'] as SfxId[]) expect(DISTANT_OK.has(id)).toBe(true);
  });

  it('前の様子がない・別の台のときは鳴らさない（入ったときにまとめて鳴らない）', () => {
    const t = bjNewTable('bj1', 1000, () => 0);
    const v = bjView(t);
    expect(bjCues(null, v, 'me')).toEqual([]);
    expect(bjCues({ ...v, id: 'bj2' }, v, 'me')).toEqual([]);
  });
});
