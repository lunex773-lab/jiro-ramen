// 麻雀の卓の流れ（地下の計画 2026-12-01）: 配牌・ツモと打牌・鳴き・ロン（頭ハネ）・リーチの供託・流局・連荘・終局の精算
import { describe, expect, it } from 'vitest';
import { kindOf, mjAct, mjAway, mjDeposit, mjNewTable, mjRate, mjSit, mjTick, mjTurnOptions, mjView, MJ, UG_MAP, type MjTable } from '../src';

let now = 1_000_000;
let seed = 1;
const rand = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
};

function table(length: 'tonpu' | 'hanchan' = 'tonpu'): MjTable {
  const t = mjNewTable('mj1', length);
  for (let i = 0; i < 4; i++) mjSit(t, `p${i}`, `P${i}`);
  mjTick(t, now, rand);
  return t;
}

/** 全員を自動（切れた扱い）にして、締め切りを進める */
function autoplay(t: MjTable, maxSteps = 100_000): void {
  for (let i = 0; i < 4; i++) mjAway(t, `p${i}`, true, now);
  for (let i = 0; i < maxSteps && t.phase !== 'ended'; i++) {
    now += 1100;
    if (t.phase === 'result') now += MJ.resultSec * 1000;
    mjTick(t, now, rand);
  }
}

const total = (t: MjTable) => t.seats.reduce((a, s) => a + s!.points, 0) + t.riichiSticks * 1000;

describe('麻雀の卓', () => {
  it('4人そろうと始まり、親は14枚・子は13枚。山は残り69枚', () => {
    const t = table();
    expect(t.phase).toBe('turn');
    const d = (t.firstDealer + t.hand) % 4;
    expect(t.seats[d]!.hand).toHaveLength(14);
    for (let i = 1; i < 4; i++) expect(t.seats[(d + i) % 4]!.hand).toHaveLength(13);
    expect(t.live).toHaveLength(69);
    // 手は本人だけ
    const v = mjView(t, 'p1');
    expect(v.myHand).not.toBeNull();
    expect(v.seats.every((s) => s!.hand === null)).toBe(true);
    expect(JSON.stringify(v)).not.toContain('"live"');
  });

  it('全員がツモ切りのまま最後まで打つと、点の合計は変わらず、終局の精算（円）の合計は0', () => {
    for (const length of ['tonpu', 'hanchan'] as const) {
      const t = table(length);
      autoplay(t);
      expect(t.phase).toBe('ended');
      expect(t.seats.reduce((a, s) => a + s!.points, 0)).toBe(100_000);
      const f = t.final!;
      expect(f).toHaveLength(4);
      expect(f.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
      expect(f.reduce((a, x) => a + x.yen, 0)).toBe(0);
      // 1位はウマ +20・オカ +20
      expect(f[0]!.score).toBeCloseTo((f[0]!.points - 30_000) / 1000 + 20 + 20);
    }
  });

  it('ロン: 捨てた人が払い、供託と本場は和了った人へ。リーチの供託は捨て牌が通ったら1,000点', () => {
    const t = table();
    const d = t.turn;
    const next = (d + 1) % 4;
    // 次の人は 2萬 待ち（13m 456p 789s 55s 777z の嵌張）
    t.seats[next]!.hand = [0, 8, 12 * 4, 13 * 4 + 1, 14 * 4, 24 * 4, 25 * 4, 26 * 4, 22 * 4 + 1, 22 * 4 + 2, 33 * 4, 33 * 4 + 1, 33 * 4 + 2];
    // 親が 2萬 を持って捨てる
    t.seats[d]!.hand[0] = 1 * 4 + 1;
    t.riichiSticks = 1;
    t.honba = 2;
    t.doraIndicators = [17 * 4 + 3]; // ドラは 1筒（手にない）
    const before = t.seats.map((s) => s!.points);
    expect(mjAct(t, `p${d}`, { k: 'discard', tile: 1 * 4 + 1 }, now, rand)).toBeNull();
    expect(t.phase).toBe('call');
    expect(mjView(t, `p${next}`).callOption?.ron).toBe(true);
    expect(mjAct(t, `p${next}`, { k: 'call', call: 'ron' }, now, rand)).toBeNull();
    expect(t.phase).toBe('result');
    const r = t.result!;
    expect(r.winners[0]!.seat).toBe(next);
    // 中（役牌）40符1翻 = 子のロン 1,300 + 600（2本場）+ 供託 1,000
    expect(t.seats[d]!.points).toBe(before[d]! - 1300 - 600);
    expect(t.seats[next]!.points).toBe(before[next]! + 1300 + 600 + 1000);
    expect(t.riichiSticks).toBe(0);
  });

  it('頭ハネ: 2人がロンしたら、捨てた人から近い人だけ', () => {
    const t = table();
    const d = t.turn;
    const a = (d + 1) % 4;
    const b = (d + 2) % 4;
    t.seats[a]!.hand = [0, 8, 12 * 4 + 1, 13 * 4 + 1, 14 * 4 + 1, 24 * 4 + 1, 25 * 4 + 1, 26 * 4 + 1, 22 * 4 + 1, 22 * 4 + 2, 33 * 4, 33 * 4 + 1, 33 * 4 + 2];
    t.seats[b]!.hand = [2, 10, 12 * 4 + 2, 13 * 4 + 2, 14 * 4 + 2, 24 * 4 + 2, 25 * 4 + 2, 26 * 4 + 2, 31 * 4, 31 * 4 + 1, 31 * 4 + 2, 32 * 4, 32 * 4 + 1];
    t.seats[d]!.hand[0] = 1 * 4 + 1;
    mjAct(t, `p${d}`, { k: 'discard', tile: 1 * 4 + 1 }, now, rand);
    expect(t.options[a]?.ron).toBe(true);
    expect(t.options[b]?.ron).toBe(true);
    mjAct(t, `p${b}`, { k: 'call', call: 'ron' }, now, rand);
    mjAct(t, `p${a}`, { k: 'call', call: 'ron' }, now, rand);
    expect(t.result!.winners.map((w) => w.seat)).toEqual([a]);
  });

  it('リーチ: テンパイの牌だけで宣言でき、捨て牌が通ると1,000点を供託する。リーチ中はツモ切りだけ', () => {
    const t = table();
    const d = t.turn;
    // 親: 123m 456m 789m 11p 23s + 9p（9p を切ってリーチ）
    t.seats[d]!.hand = [0, 4, 8, 12, 16 + 1, 20, 24, 28, 32, 9 * 4, 9 * 4 + 1, 19 * 4, 20 * 4, 17 * 4];
    t.drawn = 17 * 4;
    const o = mjTurnOptions(t, d)!;
    expect(o.riichi.map(kindOf)).toContain(17);
    const pts = t.seats[d]!.points;
    expect(mjAct(t, `p${d}`, { k: 'riichi', tile: 17 * 4 }, now, rand)).toBeNull();
    // 鳴き・ロンがなければ次の人へ（供託）
    for (let i = 0; i < 20 && t.phase === 'call'; i++) {
      now += MJ.callSec * 1000 + 10;
      mjTick(t, now, rand);
    }
    expect(t.seats[d]!.riichi).toBe(true);
    expect(t.seats[d]!.points).toBe(pts - 1000);
    expect(t.riichiSticks).toBe(1);
  });

  it('ポン・チー: 鳴いた人の番になり、喰い替えの牌は切れない', () => {
    const t = table();
    const d = t.turn;
    const next = (d + 1) % 4;
    // 次の人: 3萬4萬を持っている → 2萬でチーできる。5萬は喰い替え（筋）で切れない
    t.seats[next]!.hand = [2 * 4, 3 * 4, 4 * 4 + 1, 9 * 4, 10 * 4, 11 * 4, 18 * 4, 19 * 4, 20 * 4, 27 * 4, 27 * 4 + 1, 28 * 4, 30 * 4];
    t.seats[d]!.hand[0] = 1 * 4 + 1;
    mjAct(t, `p${d}`, { k: 'discard', tile: 1 * 4 + 1 }, now, rand);
    const opt = t.options[next]!;
    expect(opt.chi.length).toBeGreaterThan(0);
    for (const s of Object.keys(t.options).map(Number)) if (s !== next) mjAct(t, `p${s}`, { k: 'call', call: 'pass' }, now, rand);
    expect(mjAct(t, `p${next}`, { k: 'call', call: 'chi', tiles: [2 * 4, 3 * 4] }, now, rand)).toBeNull();
    expect(t.turn).toBe(next);
    expect(t.seats[next]!.melds[0]!.type).toBe('chi');
    expect(mjAct(t, `p${next}`, { k: 'discard', tile: 4 * 4 + 1 }, now, rand)).toContain('喰い替え');
    expect(mjAct(t, `p${next}`, { k: 'discard', tile: 30 * 4 }, now, rand)).toBeNull();
  });

  it('途中流局: 四風連打。飛び（0点未満）で終局', () => {
    const t = table();
    for (let i = 0; i < 4; i++) {
      const s = t.turn;
      const tile = 27 * 4 + i;
      t.seats[s]!.hand[0] = tile;
      for (let k = 1; k < t.seats[s]!.hand.length; k++) if (kindOf(t.seats[s]!.hand[k]!) === 27) t.seats[s]!.hand[k] = 33 * 4 + (k % 4);
      mjAct(t, `p${s}`, { k: 'discard', tile }, now, rand);
      for (let j = 0; j < 4 && t.phase === 'call'; j++) {
        now += MJ.callSec * 1000 + 10;
        mjTick(t, now, rand);
      }
    }
    expect(t.result?.reason).toBe('四風連打');
    const t2 = table();
    t2.seats[0]!.points = -100;
    t2.seats[1]!.points += 25_100;
    expect(total(t2)).toBe(100_000);
    // 局を流局させる（全員ツモ切り）→ 飛びで終わり
    autoplay(t2, 2000);
    expect(t2.phase).toBe('ended');
  });

  it('ツモ: 親の門前清自摸和・平和・断幺九（20符3翻）は 1,300 オール。天和は役満（16,000 オール）', () => {
    const t = table();
    const d = t.turn;
    t.doraIndicators = [17 * 4 + 3];
    t.seats[d]!.hand = [4, 8, 12, 17, 20, 24, 44, 48, 53, 92, 96, 54, 55, 100];
    t.drawn = 100;
    // 天和
    expect(mjTurnOptions(t, d)!.tsumo).toBe(true);
    const t2: MjTable = JSON.parse(JSON.stringify(t)) as MjTable;
    mjAct(t2, `p${d}`, { k: 'tsumo' }, now, rand);
    expect(t2.result!.winners[0]!.result.yaku.map((y) => y.name)).toContain('天和');
    expect(t2.seats[d]!.points).toBe(25_000 + 48_000);
    // 1 巡目でなければ普通のツモ
    t.firstRound = false;
    t.seats[d]!.river.push({ tile: 27 * 4 + 3, riichi: false, called: false });
    mjAct(t, `p${d}`, { k: 'tsumo' }, now, rand);
    expect(t.seats.map((s, i) => s!.points - 25_000 + (i === d ? 0 : 0))).toEqual([0, 1, 2, 3].map((i) => (i === d ? 3900 : -1300)));
    // 親の和了は連荘（次の局も同じ親・1本場）
    expect(t.nextHand).toEqual({ round: 0, hand: 0 });
    expect(t.honba).toBe(1);
  });

  it('荒牌流局: テンパイの人が 3,000 点を分けてもらう。本場が増え、親がノーテンなら親が流れる', () => {
    let found = false;
    for (let g = 0; g < 30 && !found; g++) {
      const t = table();
      for (let i = 0; i < 4; i++) mjAway(t, `p${i}`, true, now);
      for (let i = 0; i < 2000 && t.phase !== 'result'; i++) {
        now += 1100;
        mjTick(t, now, rand);
      }
      const r = t.result!;
      if (r.kind !== 'draw' || r.reason !== '荒牌流局') continue;
      found = true;
      expect(r.deltas.reduce((a, b) => a + b, 0)).toBe(0);
      const n = r.tenpai.length;
      for (let s = 0; s < 4; s++) {
        const want = n === 0 || n === 4 ? 0 : r.tenpai.includes(s) ? 3000 / n : -3000 / (4 - n);
        expect(r.deltas[s]).toBe(want);
      }
      expect(t.honba).toBe(1);
      const dealer = (t.firstDealer + t.hand) % 4;
      expect(t.nextHand).toEqual(r.tenpai.includes(dealer) ? { round: 0, hand: 0 } : { round: 0, hand: 1 });
      // テンパイの人の手は見える
      for (const s of r.tenpai) expect(mjView(t, null).seats[s]!.hand).not.toBeNull();
    }
    expect(found).toBe(true);
  });

  it('フリテン: 自分の捨て牌に待ちがあればロンできない', () => {
    const t = table();
    const d = t.turn;
    const next = (d + 1) % 4;
    t.seats[next]!.hand = [0, 8, 12 * 4, 13 * 4 + 1, 14 * 4, 24 * 4, 25 * 4, 26 * 4, 22 * 4 + 1, 22 * 4 + 2, 33 * 4, 33 * 4 + 1, 33 * 4 + 2];
    t.seats[next]!.river.push({ tile: 1 * 4 + 2, riichi: false, called: false });
    t.seats[d]!.hand[0] = 1 * 4 + 1;
    mjAct(t, `p${d}`, { k: 'discard', tile: 1 * 4 + 1 }, now, rand);
    expect(t.options[next]?.ron ?? false).toBe(false);
  });

  it('レート（オーナーの指示 2026-12-02: 卓ごとに固定）: 1,000点あたりの円で精算し、預かり金はその100倍。東風・半荘 × ¥1,000・¥10,000・¥100,000 の6卓', () => {
    for (const rate of [1000, 10_000, 100_000]) {
      const t = mjNewTable('mjx', 'tonpu', rate);
      expect(mjRate(t)).toBe(rate);
      expect(mjDeposit(t)).toBe(rate * 100);
      for (let i = 0; i < 4; i++) mjSit(t, `p${i}`, `P${i}`);
      mjTick(t, now, rand);
      const v = mjView(t, 'p0');
      expect(v.rate).toBe(rate);
      expect(v.deposit).toBe(rate * 100);
      // 終局: 1位 52,000点 → +52（オカ・ウマ込み）。円はレートを掛ける
      const pts = [52_000, 25_000, 15_000, 8_000];
      t.seats.forEach((x, i) => (x!.points = pts[i]!));
      t.riichiSticks = 0;
      t.phase = 'result';
      t.nextHand = null;
      t.deadline = 0;
      mjTick(t, now, rand);
      const f = t.final!;
      for (const x of f) expect(x.yen).toBe(Math.round(x.score * rate));
      expect(f.find((x) => x.pid === 'p0')!.yen).toBe(62 * rate);
      expect(f.reduce((a, x) => a + x.yen, 0)).toBe(0);
    }
    // レートを決めずに作った卓は ¥1,000（これまでと同じ）
    expect(mjDeposit(mjNewTable('old', 'tonpu'))).toBe(MJ.deposit);
    const tables = UG_MAP.tables.filter((d) => d.game === 'mahjong');
    expect(tables.map((d) => `${d.length}:${d.mjRate}`).sort()).toEqual(['hanchan:1000', 'hanchan:10000', 'hanchan:100000', 'tonpu:1000', 'tonpu:10000', 'tonpu:100000']);
    for (const d of tables) expect(d.name).toContain(`¥${d.mjRate!.toLocaleString('ja-JP')}`);
  });
});
