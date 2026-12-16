// 地下カジノのスロット（オーナーの指示 2026-12-02）: 機械割の理論値と大量の試行・停止制御の全通り・告知・ボーナス・ジャックポット・設定
import { describe, expect, it } from 'vitest';
import {
  SLOT,
  SLOT_MODELS,
  SLOT_REELS,
  slotBlock,
  slotLine,
  slotCoin,
  slotNewJackpot,
  slotNewMachine,
  slotPickSetting,
  slotRotate,
  slotRtp,
  slotSit,
  slotSpin,
  slotStop,
  slotStopPos,
  slotLeave,
  slotView,
  type SlotBonusKind,
  type SlotMachine,
  type SlotModelId,
  type SlotRole,
} from '../src';

/** 決まった種の乱数（xorshift32） */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return (n: number) => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return Math.floor((x / 0x1_0000_0000) * n);
  };
}

const TARGET = [97, 98, 99, 101, 102, 105];
const MODELS: SlotModelId[] = ['standard', 'premium', 'high_roller'];
const pos = (reel: number, sym: string) => SLOT_REELS[reel]!.indexOf(sym as never);
/** 7 も BAR も 4 コマ以内に来ない押す位置（どのリールも 1 コマ目から 5 コマ目までに 7・BAR がない） */
const AVOID = 1;

describe('スロットの機械割（理論値）', () => {
  it('3 機種 × 設定 1〜6 が、ジャックポットの 1% を含めて 97・98・99・101・102・105%', () => {
    for (const id of MODELS)
      for (let s = 1; s <= 6; s++) {
        const r = slotRtp(id, s);
        expect(Math.abs(r.total * 100 - TARGET[s - 1]!), `${id} 設定${s}: ${(r.total * 100).toFixed(3)}%`).toBeLessThan(0.05);
      }
  });

  it('実機並みの重さ（天井なし）。HIGH ROLLER は当たりが重く BIG が大きい・PREMIUM は REG が多い', () => {
    const std = slotRtp('standard', 1);
    expect(std.big).toBeGreaterThan(250);
    expect(std.big).toBeLessThan(300);
    expect(slotRtp('premium', 1).reg).toBeLessThan(slotRtp('premium', 1).big);
    expect(slotRtp('high_roller', 1).big).toBeGreaterThan(400);
    expect(SLOT_MODELS.high_roller.bigCap / SLOT_MODELS.high_roller.bet).toBeGreaterThan(SLOT_MODELS.standard.bigCap / SLOT_MODELS.standard.bet);
    // 上限は BET に比例
    for (const id of MODELS) expect(SLOT_MODELS[id].regCap).toBe(SLOT_MODELS[id].bet * 40);
  });
});

// 押し方の全部を確かめるので重い（CI の遅い機械で 5 秒を超えたことがある）
describe('停止制御（押す位置 21×21×21・押す順 6 通りの全部）', { timeout: 60_000 }, () => {
  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const run = (role: SlotRole, align: SlotBonusKind | null, auto: boolean, check: (stops: number[], press: number[], line: ReturnType<typeof slotLine>) => void) => {
    const n = SLOT.reelLen;
    for (let a = 0; a < n; a++)
      for (let b = 0; b < n; b++)
        for (let c = 0; c < n; c++)
          for (const order of orders) {
            const press = [a, b, c];
            const stops: (number | null)[] = [null, null, null];
            for (const r of order) stops[r] = slotStopPos(r, press[r]!, role, align, stops, auto);
            check(stops as number[], press, slotLine(stops as number[]));
          }
  };
  const slideOf = (stop: number, press: number) => (stop - press + SLOT.reelLen) % SLOT.reelLen;

  it('小役（ベル・リプレイ・スイカ・チェリー）は、どこで押しても必ずそろう', () => {
    for (const role of ['bell', 'replay', 'melon'] as const) run(role, null, false, (_s, _p, line) => expect(line?.kind).toBe(role));
    // チェリーは左のリールの見える 3 段のどこか（3 段とも、どれかのラインに乗る。統合修正 v2.0 SLOT-002）
    run('cherry', null, false, (s, _p, line) => {
      expect(line?.kind).toBe('cherry');
      expect([-1, 0, 1].some((d) => SLOT_REELS[0]![(s[0]! + d + 21) % 21] === 'CHERRY')).toBe(true);
    });
  });

  it('はずれは何もそろわない（7 を狙っても、当たりがなければそろわない）。すべりは 4 コマ以内', () => {
    run('miss', null, false, (s, p, line) => {
      expect(line).toBeNull();
      for (let r = 0; r < 3; r++) expect(slideOf(s[r]!, p[r]!)).toBeLessThanOrEqual(SLOT.slide);
    });
  });

  it('当たりがあると、7（BAR）が押した位置から 4 コマ以内なら引き込んでそろう。外れた押し方・自動停止ではそろわない', () => {
    for (const kind of ['big', 'reg'] as const) {
      let aligned = 0;
      run('miss', kind, false, (s, p, line) => {
        for (let r = 0; r < 3; r++) expect(slideOf(s[r]!, p[r]!)).toBeLessThanOrEqual(SLOT.slide);
        if (line) {
          expect(line.kind).toBe(kind);
          aligned++;
        }
      });
      expect(aligned).toBeGreaterThan(0);
      run('miss', kind, true, (_s, _p, line) => expect(line).toBeNull());
      // このゲームで当たったときも同じ
      run(kind, kind, false, (_s, _p, line) => expect(line === null || line.kind === kind).toBe(true));
    }
    // 7 を 4 コマ手前で押せば、どの順でもそろう（目押し）
    for (const order of [
      [0, 1, 2],
      [2, 1, 0],
    ]) {
      const stops: (number | null)[] = [null, null, null];
      for (const r of order) stops[r] = slotStopPos(r, (pos(r, 'R7') - 4 + 21) % 21, 'miss', 'big', stops);
      expect(slotLine(stops as number[])?.kind).toBe('big');
      const bars: (number | null)[] = [null, null, null];
      for (const r of order) bars[r] = slotStopPos(r, (pos(r, 'BAR') - 2 + 21) % 21, 'miss', 'reg', bars);
      expect(slotLine(bars as number[])?.kind).toBe('reg');
    }
    // 押す位置と押す順をすべて試すので重い（CI の遅いマシンでは 5 秒を超える）
  }, 60_000);
});

/** 台で 1 ゲーム回す（press: リールごとの押す位置） */
function play(m: SlotMachine, jp: ReturnType<typeof slotNewJackpot>, now: number, rand: (n: number) => number, press: (reel: number) => number) {
  const r = slotSpin(m, jp, now, rand);
  if (!r.ok) throw new Error(r.reason);
  let end = null;
  for (const reel of [0, 1, 2]) {
    const s = slotStop(m, reel, press(reel), now + 1000);
    if (!s.ok) throw new Error(s.reason);
    end = s.end;
  }
  return { lampNow: r.lampNow, end: end! };
}

describe('台の遊び方', () => {
  it('BET を払って回し、止めると配当が入る。リプレイは次の 1 ゲームが BET なし。次のレバーまで 4.1 秒', () => {
    const rand = rng(11);
    const m = slotNewMachine('sl1', 'standard', 0, rand);
    const jp = slotNewJackpot();
    expect(slotSit(m, 'p', 'P', 10_000, 0).ok).toBe(true);
    let now = 10_000;
    let sawReplay = false;
    let sawPay = false;
    for (let i = 0; i < 300; i++) {
      const before = m.seat!.credits;
      const free = m.replay && !m.bonus;
      const r = play(m, jp, now, rand, () => rand(21));
      const paid = free ? 0 : 10;
      expect(m.seat!.credits).toBe(before - paid + r.end.pay + r.end.jp);
      if (r.end.replay) sawReplay = true;
      if (r.end.pay > 0) sawPay = true;
      // 4.1 秒たたないと次は回せない
      expect(slotSpin(m, jp, now + 1000, rand)).toEqual({ ok: false, reason: 'wait' });
      now += SLOT.waitMs;
    }
    expect(sawReplay && sawPay).toBe(true);
    // 見る人の形に内部の当たり・設定は出ない
    const v = slotView(m, jp) as unknown as Record<string, unknown>;
    expect(JSON.stringify(v)).not.toContain('setting');
    expect(JSON.stringify(v)).not.toContain('"role"');
    expect(JSON.stringify(v)).not.toContain('"flag"');
  });

  it('当たり: 告知は 7 割がそのゲーム（第 3 停止 8 割・レバー 2 割）、3 割は 3〜10 ゲーム遅れて光る。目押しでそろうとボーナス。BET を使い上限で終わる', () => {
    const rand = rng(7);
    let pre = 0;
    let post = 0;
    let late = 0;
    let bigs = 0;
    let regs = 0;
    for (let k = 0; k < 600; k++) {
      const m = slotNewMachine(`m${k}`, k % 2 ? 'premium' : 'standard', 0, rand);
      const jp = slotNewJackpot();
      jp.poolYen = 1e15;
      slotSit(m, 'p', 'P', 1_000_000, 0);
      let now = 0;
      // 当たるまで回す（7 も BAR も狙わない）
      let lit = -1;
      let wonAt = -1;
      for (let g = 0; g < 5000 && wonAt < 0; g++) {
        now += SLOT.waitMs;
        const r = play(m, jp, now, rand, () => AVOID);
        if (m.flag && wonAt < 0) {
          wonAt = m.cur.games;
          if (r.lampNow && m.lamp) pre++;
          else if (m.lamp) post++;
          else {
            late++;
            for (let g2 = 0; g2 < 12 && !m.lamp; g2++) {
              now += SLOT.waitMs;
              play(m, jp, now, rand, () => AVOID);
              if (m.lamp) lit = m.cur.games - wonAt;
            }
            expect(m.lamp).toBe(true);
            expect(lit).toBeGreaterThanOrEqual(SLOT.lateMin - 1);
            expect(lit).toBeLessThanOrEqual(SLOT.lateMax + 2);
          }
        }
      }
      expect(m.flag).not.toBeNull();
      // 目押し: そろうまで 7 か BAR を狙う
      const kind = m.flag!;
      const sym = kind === 'big' ? 'R7' : 'BAR';
      for (let g = 0; g < 50 && !m.bonus; g++) {
        now += SLOT.waitMs;
        play(m, jp, now, rand, (reel) => pos(reel, sym));
      }
      expect(m.bonus?.kind).toBe(kind);
      expect(m.lamp).toBe(false);
      expect(m.cur[kind]).toBe(1);
      expect(m.cur.hist[0]!.kind).toBe(kind);
      if (kind === 'big') bigs++;
      else regs++;
      // ボーナス中も BET を使い、払い出しの合計が上限ちょうどで終わる
      const model = SLOT_MODELS[m.model];
      const cap = kind === 'big' ? model.bigCap : model.regCap;
      const start = m.seat!.credits;
      let games = 0;
      while (m.bonus && games < 200) {
        now += SLOT.waitMs;
        play(m, jp, now, rand, () => rand(21));
        games++;
      }
      expect(m.bonus).toBeNull();
      expect(m.seat!.credits - start).toBe(cap - games * model.bet);
    }
    const all = pre + post + late;
    expect(late / all).toBeGreaterThan(0.24);
    expect(late / all).toBeLessThan(0.36);
    expect(pre / (pre + post)).toBeGreaterThan(0.14);
    expect(pre / (pre + post)).toBeLessThan(0.26);
    expect(bigs).toBeGreaterThan(0);
    expect(regs).toBeGreaterThan(0);
  });

  it('席を立つと残りのコインを返す。そろっていない当たりは台に残り、次に座った人がそろえられる', () => {
    const rand = rng(5);
    const m = slotNewMachine('sl', 'standard', 0, rand);
    const jp = slotNewJackpot();
    slotSit(m, 'a', 'A', 500, 0);
    m.flag = 'big';
    m.lamp = true;
    expect(slotLeave(m, 1000)).toBe(500);
    expect(m.seat).toBeNull();
    expect(m.flag).toBe('big');
    slotSit(m, 'b', 'B', 500, 2000);
    let now = 10_000;
    for (let g = 0; g < 30 && !m.bonus; g++) {
      now += SLOT.waitMs;
      play(m, jp, now, rand, (reel) => pos(reel, 'R7'));
    }
    expect(m.bonus?.kind).toBe('big');
  });

  it('設定は日本時間の 0・6・12・18 時に入れ替わり、データは前の区間へ送られる（重み 35・25・15・12・8・5）', () => {
    const jst = (iso: string) => Date.parse(iso) - 9 * 3600_000;
    expect(slotBlock(jst('2026-12-02T05:59:59Z'))).toBe(slotBlock(jst('2026-12-02T00:00:00Z')));
    expect(slotBlock(jst('2026-12-02T06:00:00Z'))).toBe(slotBlock(jst('2026-12-02T00:00:00Z')) + 1);
    const counts = [0, 0, 0, 0, 0, 0];
    let i = 0;
    for (let k = 0; k < 100; k++) counts[slotPickSetting(() => i++ % 100) - 1]!++;
    expect(counts).toEqual([35, 25, 15, 12, 8, 5]);
    const rand = rng(3);
    const m = slotNewMachine('sl', 'standard', jst('2026-12-02T01:00:00Z'), rand);
    m.cur.games = 123;
    m.flag = 'reg';
    expect(slotRotate(m, jst('2026-12-02T05:00:00Z'), rand)).toBe(false);
    expect(slotRotate(m, jst('2026-12-02T06:00:01Z'), rand)).toBe(true);
    expect(m.prev?.games).toBe(123);
    expect(m.cur.games).toBe(0);
    expect(m.flag).toBe('reg');
  });
});

describe('ジャックポット', () => {
  it('BET を払うゲームごとに BET の 1%（円）を積み、積み立て ÷ 基金 の確率で当たる。当たると基金を払い、初期基金に戻る', () => {
    const m = slotNewMachine('sl', 'high_roller', 0, rng(1));
    slotSit(m, 'p', 'P', 10_000, 0);
    const jp = slotNewJackpot();
    expect(jp.poolYen).toBe(SLOT.jpSeedCoins * SLOT.coinYen);
    const seen: number[] = [];
    // 最初の乱数が JP の抽選。rand(基金) が積み立て（50 円）未満なら当たり
    let first = true;
    const r = slotSpin(m, jp, 10_000, (n) => {
      if (first) {
        first = false;
        seen.push(n);
        return 49;
      }
      return n - 1;
    });
    expect(r.ok).toBe(true);
    expect(seen[0]).toBe(SLOT.jpSeedCoins * SLOT.coinYen + 50);
    expect(jp.wins).toBe(1);
    expect(jp.poolYen).toBe(SLOT.jpSeedCoins * SLOT.coinYen + 50);
    const before = m.seat!.credits;
    let end = null;
    for (const reel of [0, 1, 2]) end = slotStop(m, reel, 5, 11_000);
    expect(end!.ok && end!.end!.jp).toBe(10_000);
    expect(m.seat!.credits).toBe(before + 10_000 + (end!.ok ? end!.end!.pay : 0));
    // 外れたとき（rand が積み立て以上）は基金が増えるだけ
    const pool = jp.poolYen;
    slotSpin(m, jp, 20_000, (n) => n - 1);
    expect(jp.poolYen).toBe(pool + 50);
    expect(jp.wins).toBe(1);
  });

  it('地下 2 階の高額台（統合カジノ G4・1 コイン ¥10,000）: 確率・枚数は同じで、円だけ 100 倍。基金は別（初期 1 万コイン = ¥1億）', () => {
    const coin = 10_000;
    const m = slotNewMachine('gsl3', 'high_roller', 0, rng(1), coin);
    expect(slotCoin(m)).toBe(coin);
    // 地下 1 階の台は値段を持たない（前の保存と同じ形）
    expect(slotNewMachine('sl1', 'standard', 0, rng(1)).coin).toBeUndefined();
    expect(slotCoin(slotNewMachine('sl1', 'standard', 0, rng(1)))).toBe(SLOT.coinYen);
    slotSit(m, 'p', 'P', 10_000, 0);
    const jp = slotNewJackpot(coin);
    expect(jp.poolYen).toBe(100_000_000);
    // BET 50 枚 = ¥500,000 の 1% = ¥5,000 を積む。rand(基金) が 5,000 未満なら当たり（確率は地下 1 階の台と同じ: 積み立て ÷ 基金）
    let first = true;
    const seen: number[] = [];
    slotSpin(m, jp, 10_000, (n) => {
      if (first) {
        first = false;
        seen.push(n);
        return 4_999;
      }
      return n - 1;
    });
    expect(seen[0]).toBe(100_000_000 + 5_000);
    expect(jp.wins).toBe(1);
    expect(jp.last).toMatchObject({ name: 'P', coins: 10_000, yen: 100_000_000, machine: 'gsl3' });
    // 払うのは 1 万コイン（¥1億）。端数の ¥5,000 は次の基金へ
    expect(jp.poolYen).toBe(100_000_000 + 5_000);
    let end = null;
    for (const reel of [0, 1, 2]) end = slotStop(m, reel, 5, 11_000);
    expect(end!.ok && end!.end!.jp).toBe(10_000);
    // 画面に出す形: 1 コインの円と、基金の円（払える分）
    const v = slotView(m, jp);
    expect(v.coin).toBe(coin);
    expect(v.jp.coins).toBe(10_000);
    expect(v.jp.yen).toBe(100_000_000);
    // 外れ: 基金が ¥5,000 増える
    const pool = jp.poolYen;
    slotSpin(m, jp, 20_000, (n) => n - 1);
    expect(jp.poolYen).toBe(pool + 5_000);
  });
});

describe('大量の試行（台の仕組みで回した機械割が理論値と合う）', () => {
  // 完全攻略（当たりがあれば正しい図柄を狙う。ジャックポットは除く）
  const simulate = (id: SlotModelId, setting: number, games: number, seed: number) => {
    const rand = rng(seed);
    const m = slotNewMachine('sim', id, 0, rand);
    m.setting = setting;
    const jp = slotNewJackpot();
    jp.poolYen = 1e15;
    slotSit(m, 'p', 'P', 1e12, 0);
    const start = m.seat!.credits;
    let bet = 0;
    const batches: number[] = [];
    let bBet = 0;
    let bPay = 0;
    let now = 0;
    for (let g = 0; g < games; g++) {
      now += SLOT.waitMs;
      const free = m.replay && !m.bonus;
      const c0 = m.seat!.credits;
      const sym = m.flag === 'big' ? 'R7' : m.flag === 'reg' ? 'BAR' : null;
      play(m, jp, now, rand, (reel) => (sym ? pos(reel, sym) : rand(21)));
      const b = free ? 0 : SLOT_MODELS[id].bet;
      bet += b;
      bBet += b;
      bPay += m.seat!.credits - c0 + b;
      if ((g + 1) % 50_000 === 0) {
        batches.push(bPay / bBet);
        bBet = 0;
        bPay = 0;
      }
    }
    const rtp = (m.seat!.credits - start + bet) / bet;
    const mean = batches.reduce((a, x) => a + x, 0) / batches.length;
    const sd = Math.sqrt(batches.reduce((a, x) => a + (x - mean) ** 2, 0) / (batches.length - 1));
    return { rtp, se: sd / Math.sqrt(batches.length) };
  };

  it.each([
    ['standard', 1, 101],
    ['premium', 6, 202],
    ['high_roller', 4, 303],
  ] as const)('%s 設定%d', (id, setting, seed) => {
    const { rtp, se } = simulate(id, setting, 1_500_000, seed);
    const theory = slotRtp(id, setting).base;
    expect(Math.abs(rtp - theory), `試行 ${(rtp * 100).toFixed(2)}% / 理論 ${(theory * 100).toFixed(2)}% / 標準誤差 ${(se * 100).toFixed(2)}%`).toBeLessThan(4 * se + 0.004);
  }, 120_000);
});
