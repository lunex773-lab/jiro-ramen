// 地下のブラックジャック（地下の計画 2026-12-01。オーナーの判断「本格」）: 決まった山で、配当・バスト・引き分け・ダブル・スプリット・
// インシュランス・ソフト17・時間切れ・中止の返金を確かめる。2026-12-09 からディーラーは 1 枚ずつめくる。
// 2026-12-15 からネットの一般的な決まり（8 デッキ・スプリットは 1 回・A を分けたら 1 枚ずつ・サレンダーなし）
import { describe, expect, it } from 'vitest';
import { BJ, bjActionCost, bjApply, bjNewTable, bjPayoutsDone, bjPlaceBet, bjRefundAll, bjSit, bjStand, bjTick, bjView, bjAway, handValue, newShoe, type BjMoney, type BjTable } from '../src';

// カード: A=0, 2=1, …, 10=9, J=10, Q=11, K=12（スペード）
const A = 0;
const c = (n: number) => n - 1; // 2〜10
const J = 10;
const Q = 11;
const K = 12;

const rand = (n: number) => Math.floor(Math.random() * n);

/** 山を決める（この順に出る）。残りは 7 で埋める */
function rig(t: BjTable, cards: number[]): void {
  t.shoe = [...new Array(200).fill(c(7)), ...[...cards].reverse()];
  t.shoeSize = 312;
}

let now = 1_000_000;
/** 台を作って座り、賭けて配る（cards は配る順: 1人目1枚目, (2人目), ディーラー表, 1人目2枚目, (2人目), ディーラー裏, そのあと引く分） */
function table(cards: number[], bets: number[] = [1000]): BjTable {
  const t = bjNewTable('bj1', 1000, rand);
  bets.forEach((_, i) => bjSit(t, `p${i}`, `P${i}`, now));
  bjTick(t, now, rand);
  rig(t, cards);
  bets.forEach((b, i) => bjPlaceBet(t, `p${i}`, b));
  bjTick(t, now, rand);
  return t;
}

function pays(t: BjTable): BjMoney[] {
  const p = [...t.payouts];
  bjPayoutsDone(
    t,
    p.map((x) => x.key),
  );
  return p;
}

function run(t: BjTable, sec = 1): void {
  for (let i = 0; i < 4 * sec; i++) {
    now += 250;
    bjTick(t, now, rand);
  }
}

/** 精算まで進める（ディーラーは 1 枚ずつ間をあけてめくる） */
function settled(t: BjTable): void {
  for (let i = 0; i < 400 && t.phase !== 'settle'; i++) {
    now += 250;
    bjTick(t, now, rand);
  }
  expect(t.phase).toBe('settle');
}

describe('ブラックジャック', () => {
  it('点数: A は 1 か 11、絵札は 10', () => {
    expect(handValue([A, K]).total).toBe(21);
    expect(handValue([A, c(6)])).toEqual({ total: 17, soft: true });
    expect(handValue([A, c(6), c(9)])).toEqual({ total: 16, soft: false });
    expect(handValue([A, A, c(9)]).total).toBe(21);
    expect(newShoe(rand)).toHaveLength(52 * BJ.decks);
  });

  it('勝ちは賭け金の2倍、ブラックジャックは2.5倍を返す。引き分けは賭け金を返す', () => {
    // 19 対 17 → 勝ち
    let t = table([c(10), c(10), c(9), c(7)]);
    expect(t.phase).toBe('playing');
    bjApply(t, 'p0', 'stand', now);
    settled(t);
    expect(pays(t)).toEqual([expect.objectContaining({ pid: 'p0', amount: 2000 })]);
    // ナチュラル（A K）→ 2.5 倍。ディーラーは裏をめくるだけで引かない
    t = table([A, c(10), K, c(6)]);
    expect(t.phase).toBe('dealer');
    settled(t);
    expect(t.dealer).toHaveLength(2);
    expect(pays(t)[0]!.amount).toBe(2500);
    // 18 対 18 → 引き分け
    t = table([c(10), c(10), c(8), c(8)]);
    bjApply(t, 'p0', 'stand', now);
    settled(t);
    expect(pays(t)[0]!.amount).toBe(1000);
  });

  it('バストは負け（ディーラーがバストしても）。ディーラーはソフト17で止まる', () => {
    const t = table([c(10), c(10), c(6), c(6), K, c(10)]);
    bjApply(t, 'p0', 'hit', now);
    expect(t.seats[0]!.hands[0]!.done).toBe(true);
    settled(t);
    expect(pays(t)).toEqual([]);
    expect(bjView(t).seats[0]!.hands[0]!.result).toBe('bust');
    // ソフト17（6 と裏の A）で止まる → 18 は勝ち
    const t2 = table([c(10), c(6), c(8), A]);
    bjApply(t2, 'p0', 'stand', now);
    settled(t2);
    expect(t2.dealer).toHaveLength(2);
    expect(pays(t2)[0]!.amount).toBe(2000);
  });

  it('ダブルダウン: 賭け金と同じ額を足し、1枚だけ引く。最初の2枚のときだけ', () => {
    const t = table([c(5), c(10), c(6), c(7), K]);
    expect(bjActionCost(t, 'p0', 'double')).toEqual({ cost: 1000 });
    bjApply(t, 'p0', 'double', now);
    const h = t.seats[0]!.hands[0]!;
    expect(h.bet).toBe(2000);
    expect(h.cards).toHaveLength(3);
    expect(h.done).toBe(true);
    settled(t);
    // 21 対 17 → 2倍
    expect(pays(t)[0]!.amount).toBe(4000);
    const t2 = table([c(5), c(10), c(3), c(7), c(2)]);
    bjApply(t2, 'p0', 'hit', now);
    expect('error' in bjActionCost(t2, 'p0', 'double')).toBe(true);
  });

  it('スプリット: 同じ数の2枚を分ける（10とKも）。1回だけ（2手まで）。分けた手の21はブラックジャックではない。A を分けたら 1 枚ずつで終わり（ネットの一般的な決まり 2026-12-15）', () => {
    // 8 8 → 分ける → 8 3 / 8 A（19）。スタンド・スタンド
    const t = table([c(8), c(10), c(8), c(7), c(3), A]);
    expect(bjActionCost(t, 'p0', 'split')).toEqual({ cost: 1000 });
    bjApply(t, 'p0', 'split', now);
    expect(t.seats[0]!.hands).toHaveLength(2);
    bjApply(t, 'p0', 'stand', now);
    bjApply(t, 'p0', 'stand', now);
    settled(t);
    // 11 は負け・19 は勝ち
    expect(pays(t).map((p) => p.amount)).toEqual([2000]);
    // 10 と K は分けられる。分けた手の A 10 は 21 だが 2 倍
    const t2 = table([c(10), c(10), K, c(7), A, c(5)]);
    bjApply(t2, 'p0', 'split', now);
    expect(t2.seats[0]!.hands[0]!.done).toBe(true);
    bjApply(t2, 'p0', 'stand', now);
    settled(t2);
    expect(pays(t2).map((p) => p.amount)).toEqual([2000]);
    // A を分けたら 1 枚ずつ配って、2 手とも終わり（ヒット・ダブル・再スプリットはできない）。すぐディーラーの番
    const t3 = table([A, c(10), A, c(7), c(9), K]);
    bjApply(t3, 'p0', 'split', now);
    expect(t3.seats[0]!.hands.map((h) => [h.cards.length, h.done, h.splitAces])).toEqual([
      [2, true, true],
      [2, true, true],
    ]);
    expect(t3.phase).toBe('dealer');
    expect(t3.turn).toBeNull();
    expect('error' in bjActionCost(t3, 'p0', 'hit')).toBe(true);
    // A 9（20）と A K（21 だがブラックジャックではない）対 ディーラー 10 7 → 2 手とも 2 倍
    settled(t3);
    expect(pays(t3).map((p) => p.amount)).toEqual([2000, 2000]);
    // 1回だけ: 分けた手にまた 8 が来ても分けられない（ダブルはできる）
    const t4 = table([c(8), c(10), c(8), c(7), c(8), c(8), c(2), c(2)]);
    expect(bjActionCost(t4, 'p0', 'split')).toEqual({ cost: 1000 });
    bjApply(t4, 'p0', 'split', now);
    expect(t4.seats[0]!.hands.map((h) => h.cards.length)).toEqual([2, 2]);
    expect(bjActionCost(t4, 'p0', 'split')).toEqual({ error: 'スプリットは1回だけです' });
    expect(bjActionCost(t4, 'p0', 'double')).toEqual({ cost: 1000 });
    expect(t4.seats[0]!.hands).toHaveLength(BJ.maxHands);
  });

  it('山は 8 デッキ（416 枚）。ディーラーはソフト 17 で止まる（ネットの一般的な決まり 2026-12-15）', () => {
    expect(BJ.decks).toBe(8);
    expect(newShoe(rand)).toHaveLength(416);
    const t0 = bjNewTable('x', 1000, rand);
    expect(t0.shoe).toHaveLength(416);
    expect(t0.shoeSize).toBe(416);
    // ディーラー A 6（ソフト 17）は引かない
    const t = table([c(10), A, c(8), c(6), c(5)]);
    bjApply(t, 'p0', 'noInsurance', now);
    bjApply(t, 'p0', 'stand', now);
    settled(t);
    expect(t.dealer).toHaveLength(2);
    // 18 対 17 → 勝ち
    expect(pays(t).map((p) => p.amount)).toEqual([2000]);
  });

  it('全員の操作が終わってからディーラーの番。裏をめくり、1 枚ずつ間をあけて引き、引き終えてから精算（オーナーの指示 2026-12-09）', () => {
    // 2 人: p0 10 8（18）、p1 10 9（19）。ディーラー 6 5 → 2 → 3 → 4 で 20
    const t = table([c(10), c(10), c(6), c(8), c(9), c(5), c(2), c(3), c(4)], [1000, 1000]);
    bjApply(t, 'p0', 'stand', now);
    // p1 がまだ操作していない: ディーラーは待つ（裏も見せない）
    run(t, 5);
    expect(t.phase).toBe('playing');
    expect(bjView(t).dealer).toEqual([c(6), null]);
    bjApply(t, 'p1', 'stand', now);
    expect(t.phase).toBe('dealer');
    // 少し間をあけてから裏をめくる
    expect(bjView(t).dealer).toEqual([c(6), null]);
    now += BJ.revealMs - 250;
    bjTick(t, now, rand);
    expect(t.holeOpen).toBe(false);
    now += 250;
    bjTick(t, now, rand);
    expect(bjView(t).dealer).toEqual([c(6), c(5)]);
    expect(bjView(t).dealerTotal).toBe(11);
    // 1 枚ずつ（間をあけて）引く
    const seen: number[] = [];
    for (let i = 0; i < 40 && t.phase === 'dealer'; i++) {
      const before = t.dealer.length;
      now += 250;
      bjTick(t, now, rand);
      if (t.dealer.length !== before) {
        expect(t.dealer.length).toBe(before + 1);
        seen.push(now);
      }
    }
    expect(t.dealer).toEqual([c(6), c(5), c(2), c(3), c(4)]);
    expect(seen).toHaveLength(3);
    for (let i = 1; i < seen.length; i++) expect(seen[i]! - seen[i - 1]!).toBeGreaterThanOrEqual(BJ.dealerStepMs);
    // 最後の 1 枚を見せてから精算（20 対 18・19 → 2 人とも負け）
    expect(t.phase).toBe('settle');
    expect(t.deadline).toBeGreaterThan(now);
    expect(pays(t)).toEqual([]);
    // 全員バストなら、裏をめくるだけで引かずに精算
    const u = table([c(10), c(10), c(6), c(6), K, c(5)]);
    bjApply(u, 'p0', 'hit', now);
    expect(u.phase).toBe('dealer');
    settled(u);
    expect(u.dealer).toHaveLength(2);
    expect(u.holeOpen).toBe(true);
  });

  it('サレンダーはない（2026-12-15）。その前に始まった勝負でサレンダーした手は、今までどおり精算に出ず、中止なら残りの半分だけ返す', () => {
    const t = table([c(10), c(10), c(6), c(7)]);
    expect('error' in bjActionCost(t, 'p0', 'surrender' as never)).toBe(true);
    // 古い保存: 2 人のうち p0 はサレンダー済み（半分は返してある）
    const old = table([c(10), c(10), c(9), c(6), c(9), K], [1000, 1000]);
    const h0 = old.seats[0]!.hands[0]!;
    Object.assign(h0, { surrendered: true, done: true, result: 'surrender', payout: 500 });
    old.turn = { seat: 1, hand: 0 };
    const back = bjRefundAll(JSON.parse(JSON.stringify(old)) as typeof old, now);
    expect(back.map((b) => b.amount)).toEqual([500, 1000]);
    bjApply(old, 'p1', 'stand', now);
    settled(old);
    // p0 は精算に出ない。p1 は 19 対 19 で引き分け
    expect(pays(old).map((p) => [p.pid, p.amount])).toEqual([['p1', 1000]]);
    expect(old.seats[0]!.hands[0]!.result).toBe('surrender');
  });

  it('インシュランス: ディーラーの表が A のとき賭け金の半分まで。ディーラーが BJ なら3倍が戻り、手は負け（ナチュラルは引き分け）', () => {
    const t = table([c(10), A, c(9), K]);
    expect(t.phase).toBe('insurance');
    expect('error' in bjActionCost(t, 'p0', 'insurance', 600)).toBe(true);
    expect(bjActionCost(t, 'p0', 'insurance', 500)).toEqual({ cost: 500 });
    bjApply(t, 'p0', 'insurance', now, 500);
    expect(t.phase).toBe('settle');
    expect(pays(t).map((p) => p.amount)).toEqual([1500]);
    // ディーラーが BJ でなければインシュランスは負けで、勝負を続ける
    const t2 = table([c(10), A, c(9), c(7)]);
    bjApply(t2, 'p0', 'insurance', now, 500);
    expect(t2.phase).toBe('playing');
    bjApply(t2, 'p0', 'stand', now);
    settled(t2);
    // 19 対 18 → 2倍（インシュランスは戻らない）
    expect(pays(t2).map((p) => p.amount)).toEqual([2000]);
    // 表が 10 で裏が A（BJ）→ すぐ精算（サレンダーの前）
    const t3 = table([c(10), K, c(9), A]);
    expect(t3.phase).toBe('settle');
    expect(pays(t3)).toEqual([]);
  });

  it('時間切れ: 操作しない人はスタンド。賭けの締め切りに賭けた人だけで配る。切れたまま60秒の人は席を立つ', () => {
    const t = table([c(10), c(10), c(9), c(7)], [1000, 0]);
    // p1 が賭けるのを締め切りまで待つ → p0 だけで配る
    expect(t.phase).toBe('betting');
    run(t, BJ.betSec + 1);
    expect(t.phase).toBe('playing');
    expect(t.seats[1]!.hands).toHaveLength(0);
    run(t, BJ.actSec + 1);
    settled(t);
    expect(pays(t)[0]!.amount).toBe(2000);
    bjAway(t, 'p1', true, now);
    run(t, BJ.showSec + 1);
    expect(t.phase).toBe('betting');
    run(t, BJ.awaySec + BJ.betSec + 1);
    expect(t.seats[1]).toBeNull();
    // 勝負の途中で立つ人は、その勝負の終わりで立つ
    const t2 = table([c(10), c(10), c(9), c(7)]);
    bjStand(t2, 'p0', now);
    expect(t2.seats[0]!.leaving).toBe(true);
    settled(t2);
    // 配当を会社に入れ終わってから次の勝負へ
    expect(t2.phase).toBe('settle');
    expect(pays(t2)[0]!.amount).toBe(2000);
    run(t2, BJ.showSec + 1);
    expect(t2.seats[0]).toBeNull();
  });

  it('勝負の途中でサーバーが止まったら、賭けたお金（ダブル・インシュランスの分も）をすべて返す。画面には山と裏のカードを出さない', () => {
    const t = table([c(5), A, c(6), c(7)]);
    bjApply(t, 'p0', 'insurance', now, 300);
    bjApply(t, 'p0', 'double', now);
    const v = bjView(t);
    expect(v.dealer[1]).toBeNull();
    expect(JSON.stringify(v)).not.toContain('shoe');
    const t2 = table([c(5), c(10), c(6), c(7)]);
    bjApply(t2, 'p0', 'double', now);
    t2.phase = 'dealer';
    const back = bjRefundAll(t2, now);
    expect(back).toEqual([expect.objectContaining({ pid: 'p0', amount: 2000 })]);
    expect(t2.phase).toBe('betting');
  });
});
