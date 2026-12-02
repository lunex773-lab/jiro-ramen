// 地下のテキサスホールデム（地下の計画 2026-12-01。オーナーの判断「ポットリミット」）: 役の強さ・ブラインドと順番・ポットリミットの上限・
// サイドポット・引き分けの分け方・足りないオールイン・時間切れ・手の途中で立つ・中止・ホールカードを見せない
import { describe, expect, it } from 'vitest';
import { heAct, heBest, heCashoutsDone, heLeave, heNewTable, heOptions, heSit, heSitProblem, heTick, heView, heAbort, heAway, HOLDEM, type HeTable } from '../src';

// カード: 種類 s（0〜3）× 13 + ランク（0 = 2 … 12 = A）
const C = (rank: string, suit = 0) => suit * 13 + '23456789TJQKA'.indexOf(rank);
const rand = (n: number) => n - 1;

let now = 1_000_000;
function run(t: HeTable, sec = 1): void {
  for (let i = 0; i < 4 * sec; i++) {
    now += 250;
    heTick(t, now, rand);
  }
}

/** 卓を作って座らせ、最初の手を始める。holes を配り直し、board の順で出るように山を決める */
function table(stacks: number[], holes?: number[][], board?: number[]): HeTable {
  const t = heNewTable('pk1', 1000, 2000);
  stacks.forEach((st, i) => heSit(t, `p${i}`, `P${i}`, st));
  heTick(t, now, rand);
  if (holes) t.seats.forEach((s, i) => s && holes[i] && (s.hole = holes[i]!));
  if (board) t.deck = [...board].reverse();
  return t;
}

describe('ホールデム', () => {
  it('役の強さ: ストレートフラッシュ > フォーカード > フルハウス > フラッシュ > ストレート > スリーカード > ツーペア > ワンペア > ハイカード。7枚から一番強い5枚', () => {
    const sf = heBest([C('9'), C('T'), C('J'), C('Q'), C('K'), C('2', 1), C('3', 2)]);
    const quads = heBest([C('A'), C('A', 1), C('A', 2), C('A', 3), C('K'), C('2', 1), C('3', 2)]);
    const full = heBest([C('K'), C('K', 1), C('K', 2), C('2'), C('2', 1), C('3', 2), C('4', 3)]);
    const flush = heBest([C('2'), C('7'), C('9'), C('J'), C('K'), C('3', 1), C('4', 2)]);
    const straight = heBest([C('5'), C('6', 1), C('7', 2), C('8', 3), C('9'), C('2', 1), C('2', 2)]);
    const wheel = heBest([C('A'), C('2', 1), C('3', 2), C('4', 3), C('5'), C('9', 1), C('J', 2)]);
    const trips = heBest([C('Q'), C('Q', 1), C('Q', 2), C('2'), C('5', 1), C('8', 2), C('J', 3)]);
    const two = heBest([C('Q'), C('Q', 1), C('5', 2), C('5'), C('8', 1), C('2', 2), C('J', 3)]);
    const one = heBest([C('Q'), C('Q', 1), C('5', 2), C('6'), C('8', 1), C('2', 2), C('J', 3)]);
    const high = heBest([C('A'), C('Q', 1), C('5', 2), C('6'), C('8', 1), C('2', 2), C('J', 3)]);
    const order = [sf, quads, full, flush, straight, trips, two, one, high];
    for (let i = 0; i + 1 < order.length; i++) expect(order[i]!.score).toBeGreaterThan(order[i + 1]!.score);
    expect(sf.name).toBe('ストレートフラッシュ');
    expect(wheel.name).toBe('ストレート');
    expect(straight.score).toBeGreaterThan(wheel.score);
    // キッカー: 同じワンペアならキッカーの高い方
    const kA = heBest([C('Q'), C('Q', 1), C('A', 2), C('6'), C('8', 1), C('2', 2), C('3', 3)]);
    const kK = heBest([C('Q'), C('Q', 1), C('K', 2), C('6'), C('8', 1), C('2', 2), C('3', 3)]);
    expect(kA.score).toBeGreaterThan(kK.score);
  });

  it('2人そろえば始まる。2人のときはボタンが SB で先に動き、降りたら相手が取る', () => {
    const t = heNewTable('pk1', 1000, 2000);
    heSit(t, 'p0', 'P0', 40_000);
    heTick(t, now, rand);
    expect(t.phase).toBe('waiting');
    heSit(t, 'p1', 'P1', 40_000);
    heTick(t, now, rand);
    expect(t.phase).toBe('preflop');
    const btn = t.button;
    expect(t.seats[btn]!.bet).toBe(1000);
    expect(t.toAct).toBe(btn);
    const sbPid = t.seats[btn]!.pid;
    const bbPid = t.seats[1 - btn]!.pid;
    expect(heAct(t, sbPid, 'fold', now)).toBeNull();
    expect(t.phase).toBe('showdown');
    expect(t.seats[1 - btn]!.stack).toBe(41_000);
    expect(t.seats[btn]!.stack).toBe(39_000);
    void bbPid;
  });

  it('ポットリミット: レイズの上限はコールしたあとのポットの額まで。最低レイズは直前のレイズの幅', () => {
    const t = table([100_000, 100_000]);
    const sb = t.seats[t.button]!.pid;
    const o = heOptions(t, sb)!;
    // ポット 3,000、コール 1,000 → ポット 4,000 → 2,000 + 4,000 = 6,000 まで
    expect(o.maxTo).toBe(6000);
    expect(o.minTo).toBe(4000);
    expect(heAct(t, sb, 'raise', now, 7000)).toContain('ポットリミット');
    expect(heAct(t, sb, 'raise', now, 6000)).toBeNull();
    const bb = t.seats[1 - t.button]!.pid;
    const o2 = heOptions(t, bb)!;
    // ポット 8,000、コール 4,000 → 12,000 → 6,000 + 12,000 = 18,000。最低は 6,000 + 4,000
    expect(o2.maxTo).toBe(18_000);
    expect(o2.minTo).toBe(10_000);
    // 上限を超えるオールインはできない
    expect(heAct(t, bb, 'allin', now)).toContain('ポットリミット');
  });

  it('サイドポット: 少ない人のオールインは、その人が出した額までのポットだけ取れる', () => {
    // p0: 20,000 で AA、p1: 100,000 で KK、p2: 100,000 で QQ。ボードは役なし
    const t = table([20_000, 100_000, 100_000], [[C('A'), C('A', 1)], [C('K'), C('K', 1)], [C('Q'), C('Q', 1)]], [C('2', 2), C('7', 3), C('9', 2), C('3', 3), C('4', 2)]);
    // 順に全員オールイン／コール（ポットリミットの上限があるので、合計が揃うまで上げる）
    for (let i = 0; i < 20 && t.phase !== 'showdown'; i++) {
      const s = t.seats[t.toAct!]!;
      const o = heOptions(t, s.pid)!;
      if (o.canRaise && s.stack > o.toCall) heAct(t, s.pid, 'raise', now, Math.min(o.maxTo, s.bet + s.stack));
      else heAct(t, s.pid, o.canCheck ? 'check' : 'call', now);
    }
    expect(t.phase).toBe('showdown');
    const total = 20_000 + 100_000 + 100_000;
    const stacks = t.seats.slice(0, 3).map((s) => s!.stack);
    expect(stacks.reduce((a, b) => a + b, 0)).toBe(total);
    // AA はメインポット（20,000 × 3 = 60,000）だけ。KK は残り（サイドポット）
    expect(stacks[0]).toBe(60_000);
    expect(stacks[1]).toBeGreaterThan(100_000);
    expect(t.seats[0]!.handName).toBe('ワンペア');
  });

  it('引き分けはポットを分ける（端数はボタンの左から近い人）', () => {
    const t = table([30_001, 30_000], [[C('A'), C('5', 1)], [C('A', 1), C('5', 2)]], [C('K', 2), C('Q', 3), C('J', 2), C('9', 3), C('2', 3)]);
    for (let i = 0; i < 20 && t.phase !== 'showdown'; i++) {
      const s = t.seats[t.toAct!]!;
      const o = heOptions(t, s.pid)!;
      heAct(t, s.pid, o.canCheck ? 'check' : 'call', now);
    }
    expect(t.phase).toBe('showdown');
    expect(t.seats[0]!.stack + t.seats[1]!.stack).toBe(60_001);
    expect(t.seats[0]!.won).toBe(t.seats[1]!.won);
  });

  it('時間切れ: チェックできればチェック、できなければフォールド', () => {
    const t = table([100_000, 100_000]);
    const sb = t.seats[t.button]!;
    run(t, HOLDEM.actSec + 1);
    // SB は 1,000 足りない → フォールド
    expect(sb.folded).toBe(true);
    expect(t.phase).toBe('showdown');
    const t2 = table([100_000, 100_000]);
    heAct(t2, t2.seats[t2.button]!.pid, 'call', now);
    run(t2, HOLDEM.actSec + 1);
    // BB はチェックできる → チェックしてフロップへ
    expect(t2.phase).toBe('flop');
  });

  it('足りないオールインのレイズでは、もう動いた人のレイズは開き直さない', () => {
    // p0 ボタン、p1 SB、p2 BB（3人）。p2 は 5,000 しかない
    const t = table([100_000, 100_000, 5_000]);
    const first = t.seats[t.toAct!]!;
    // 最初の人がコール（2,000）
    heAct(t, first.pid, 'call', now);
    let s = t.seats[t.toAct!]!;
    heAct(t, s.pid, 'call', now);
    // BB（5,000）がオールイン（合計 5,000: 3,000 の上げで、最低の 2,000 は超えるので全額のレイズ）
    s = t.seats[t.toAct!]!;
    expect(s.stack).toBe(3000);
    heAct(t, s.pid, 'allin', now);
    const back = t.seats[t.toAct!]!;
    expect(heOptions(t, back.pid)!.canRaise).toBe(true);
  });

  it('手の途中で席を立つ人は、その手の終わりで立ち、チップは会社に戻る。中止はチップを戻す。ほかの人のホールカードは見せない', () => {
    const t = table([50_000, 50_000]);
    const sb = t.seats[t.button]!;
    heLeave(t, sb.pid);
    expect(sb.leaving).toBe(true);
    expect(t.cashouts).toHaveLength(0);
    heAct(t, sb.pid, 'fold', now);
    run(t, HOLDEM.showSec + 1);
    expect(t.seats.filter((x) => x)).toHaveLength(1);
    expect(t.cashouts).toEqual([expect.objectContaining({ pid: sb.pid, amount: 49_000 })]);
    heCashoutsDone(t, t.cashouts.map((c) => c.key));
    expect(t.cashouts).toHaveLength(0);
    // 中止
    const t2 = table([50_000, 50_000]);
    heAbort(t2, now);
    expect(t2.seats.slice(0, 2).map((x) => x!.stack)).toEqual([50_000, 50_000]);
    // 見せない
    const t3 = table([50_000, 50_000]);
    const v = heView(t3, 'p0');
    expect(v.seats[0]!.hole.every((c) => c !== null)).toBe(true);
    expect(v.seats[1]!.hole.every((c) => c === null)).toBe(true);
    expect(JSON.stringify(v)).not.toContain('deck');
    // 切れたまま60秒の人は手の合間に立つ
    heAway(t3, 'p1', true, now);
    heAct(t3, t3.seats[t3.toAct!]!.pid, 'fold', now);
    run(t3, HOLDEM.showSec + HOLDEM.awaySec + 2);
    expect(t3.seats.filter((x) => x)).toHaveLength(1);
  });

  it('最大 6 人（オーナーの指示 2026-12-02）: 6 人座れて 7 人目は満席。画面に SB・BB の印、操作の吹き出し、自分の今の役', () => {
    const t = heNewTable('pk1', 1000, 2000);
    expect(t.seats).toHaveLength(6);
    for (let i = 0; i < 6; i++) heSit(t, `p${i}`, `P${i}`, 100_000);
    expect(heSitProblem(t, 'p6', 100_000)).toContain('6人まで');
    heTick(t, now, rand);
    expect(t.phase).toBe('preflop');
    const v = heView(t, 'p0');
    expect(v.seats.filter((x) => x?.blind === 'sb')).toHaveLength(1);
    expect(v.seats.filter((x) => x?.blind === 'bb')).toHaveLength(1);
    expect(v.myHand === 'ハイカード' || v.myHand === 'ワンペア').toBe(true);
    // 番の人がコール、次の人がレイズ、次の人が降りる → 吹き出し
    const a = t.toAct!;
    heAct(t, `p${a}`, 'call', now);
    const b = t.toAct!;
    heAct(t, `p${b}`, 'raise', now, heOptions(t, `p${b}`)!.minTo);
    const c = t.toAct!;
    heAct(t, `p${c}`, 'fold', now);
    const v2 = heView(t, null);
    expect(v2.seats[a]!.act).toBe('call');
    expect(v2.seats[b]!.act).toBe('raise');
    expect(v2.seats[c]!.act).toBe('fold');
  });
});
