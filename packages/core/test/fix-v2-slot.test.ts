// 統合修正 v2.0 PHASE 3（SLOT-001〜003）: 中段＋斜め 2 ライン・1〜3BET。
// オーナーの判断 Q5（BIG・REG・機械割は今の値）・Q6（現金の出し入れは今のまま）・
// Q7（1〜3BET のどれでも 3 ラインが有効。役の抽選は 1 ゲーム 1 回、同じ役が複数ラインにそろっても払い出しは 1 回、払い出しに BET 倍率を掛ける）
import { describe, expect, it } from 'vitest';
import {
  SLOT,
  SLOT_LINES,
  SLOT_MODELS,
  SLOT_REELS,
  slotLine,
  slotNewJackpot,
  slotNewMachine,
  slotLeave,
  slotNextBet,
  slotRtp,
  slotSit,
  slotSpin,
  slotStop,
  slotStopPos,
  slotView,
  type SlotBonusKind,
  type SlotMachine,
  type SlotModelId,
  type SlotRole,
} from '../src';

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
const N = SLOT.reelLen;
const sym = (reel: number, p: number) => SLOT_REELS[reel]![((p % N) + N) % N]!;
const posOf = (reel: number, s: string) => SLOT_REELS[reel]!.indexOf(s as never);

/** 1 ゲーム回す（press: リールごとの押す位置。mult: 1〜3BET） */
/** はずれだけを引く乱数（抽選・ジャックポットとも当たらない） */
const MISS = (n: number) => n - 1;
/** 通常の抽選だけ BIG（重みの 0 番）を引き、ほか（ジャックポット・告知）は引かない乱数 */
const DRAW_BIG = (n: number) => (n === 65536 ? 0 : n - 1);

function play(m: SlotMachine, jp: ReturnType<typeof slotNewJackpot>, now: number, mult: number, press: (reel: number) => number, order = [0, 1, 2], rand: (n: number) => number = MISS) {
  const r = slotSpin(m, jp, now, rand, mult);
  if (!r.ok) throw new Error(r.reason);
  let end = null;
  for (const reel of order) {
    const s = slotStop(m, reel, press(reel), now + 1000);
    if (!s.ok) throw new Error(s.reason);
    end = s.end;
  }
  return end!;
}

describe('SLOT-002: 3 ライン（中段・右下がり・右上がり）の当たりの判定', () => {
  it('ラインは 3 本。上段は +1・下段は −1（左上→右下・左下→右上）', () => {
    expect(SLOT_LINES.map((l) => l.rows)).toEqual([
      [0, 0, 0],
      [1, 0, -1],
      [-1, 0, 1],
    ]);
  });

  it('斜めにそろった 7・BAR・小役も当たりとして判定し、どのラインでそろったかを出す', () => {
    // 右下がり（左は上段・中は中段・右は下段）に R7
    const down = [posOf(0, 'R7') - 1, posOf(1, 'R7'), posOf(2, 'R7') + 1].map((p) => (p + N) % N);
    const l1 = slotLine(down);
    expect(l1?.kind).toBe('big');
    expect(l1?.lines).toContain(1);
    // 右上がり（左は下段・右は上段）に BAR
    const up = [posOf(0, 'BAR') + 1, posOf(1, 'BAR'), posOf(2, 'BAR') - 1].map((p) => (p + N) % N);
    expect(slotLine(up)?.kind).toBe('reg');
    expect(slotLine(up)?.lines).toContain(2);
    // 左のリールのチェリーは、上段・中段・下段のどこでもチェリー（どれかのラインに乗る）
    const c = posOf(0, 'CHERRY');
    for (const d of [-1, 0, 1]) {
      const stops = [(c - d + N) % N, 0, 0];
      // 中・右は何もそろわない位置を探す
      let found = false;
      for (let b = 0; b < N && !found; b++)
        for (let cc = 0; cc < N && !found; cc++) {
          stops[1] = b;
          stops[2] = cc;
          const l = slotLine(stops);
          if (l && l.kind === 'cherry' && l.lines.length === 1) found = true;
        }
      expect(found, `チェリーを ${d} 段ずらした`).toBe(true);
    }
  });
});

describe('SLOT-002: 停止制御（押す位置 21×21×21・押す順 6 通りの全部・3 ライン）', { timeout: 120_000 }, () => {
  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const run = (role: SlotRole, align: SlotBonusKind | null, auto: boolean, check: (stops: number[], press: number[]) => void) => {
    for (let a = 0; a < N; a++)
      for (let b = 0; b < N; b++)
        for (let c = 0; c < N; c++)
          for (const order of orders) {
            const press = [a, b, c];
            const stops: (number | null)[] = [null, null, null];
            for (const r of order) stops[r] = slotStopPos(r, press[r]!, role, align, stops, auto);
            check(stops as number[], press);
          }
  };
  const slideOf = (stop: number, press: number) => (stop - press + N) % N;

  it('小役は必ずそろい、ほかの役はどのラインにもそろわない（抽選した役だけが出る）', () => {
    for (const role of ['bell', 'replay', 'melon', 'cherry'] as const) run(role, null, false, (s) => expect(slotLine(s)?.kind).toBe(role));
  });

  it('はずれは 3 ラインのどれにも何もそろわない（左のリールの見える 3 段にチェリーも出さない）。すべりは 4 コマ以内', () => {
    run('miss', null, false, (s, p) => {
      expect(slotLine(s)).toBeNull();
      for (const d of [-1, 0, 1]) expect(sym(0, s[0]! + d)).not.toBe('CHERRY');
      for (let r = 0; r < 3; r++) expect(slideOf(s[r]!, p[r]!)).toBeLessThanOrEqual(SLOT.slide);
    });
  });

  it('当たりがあれば、7・BAR を 3 ラインのどれかに引き込める（すべり 4 コマ以内）。自動停止ではそろわない。ほかの役は出ない', () => {
    for (const kind of ['big', 'reg'] as const) {
      let aligned = 0;
      let diag = 0;
      run('miss', kind, false, (s, p) => {
        for (let r = 0; r < 3; r++) expect(slideOf(s[r]!, p[r]!)).toBeLessThanOrEqual(SLOT.slide);
        const l = slotLine(s);
        if (l) {
          expect(l.kind).toBe(kind);
          aligned++;
          if (!l.lines.includes(0)) diag++;
        }
      });
      expect(aligned).toBeGreaterThan(0);
      expect(diag).toBeGreaterThan(0);
      run('miss', kind, true, (s) => expect(slotLine(s)).toBeNull());
      run(kind, kind, false, (s) => {
        const l = slotLine(s);
        expect(l === null || l.kind === kind).toBe(true);
      });
    }
  });
});

describe('SLOT-003: 1〜3BET（払い出しは 1 回 × BET 倍率）', () => {
  const sit = (id: SlotModelId = 'standard') => {
    const m = slotNewMachine('s', id, 0, rng(3));
    const jp = slotNewJackpot();
    jp.poolYen = 1e15;
    slotSit(m, 'p', 'P', 100_000, 0);
    return { m, jp };
  };

  it('BET は基本の BET × 1〜3（STANDARD は 10・20・30 枚）。それ以外の倍率は断る', () => {
    expect(SLOT.mults).toEqual([1, 2, 3]);
    const { m, jp } = sit();
    for (const k of [1, 2, 3]) {
      expect(slotNextBet(m, k)).toMatchObject({ mult: k, coins: 10 * k, locked: null });
    }
    for (const bad of [0, 4, 1.5, -1, Number.NaN]) expect(slotSpin(m, jp, 10_000, MISS, bad)).toMatchObject({ ok: false });
    const c0 = m.seat!.credits;
    const r = slotSpin(m, jp, 20_000, MISS, 3);
    expect(r.ok).toBe(true);
    // はずれ（重みの外）: 30 枚払う
    expect(c0 - m.seat!.credits).toBe(30);
  });

  it('小役は 1 回だけ、配当 × BET 倍率（3 ラインに同じ役がそろっても 2 回は払わない）', () => {
    for (const id of ['standard', 'premium', 'high_roller'] as const) {
      const model = SLOT_MODELS[id];
      for (const role of ['bell', 'melon', 'cherry'] as const) {
        for (const k of [1, 2, 3]) {
          const { m, jp } = sit(id);
          const c0 = m.seat!.credits;
          expect(slotSpin(m, jp, 10_000, MISS, k).ok).toBe(true);
          m.spin!.role = role;
          for (const reel of [0, 1, 2]) expect(slotStop(m, reel, 5, 10_500).ok).toBe(true);
          expect(m.seat!.credits - c0).toBe(-model.bet * k + model.pay[role] * k);
          expect(m.log?.[0]).toMatchObject({ m: k, b: model.bet * k, p: model.pay[role] * k, k: role });
        }
      }
    }
  });

  it('リプレイは次の 1 ゲームを同じ BET で回す（BET を変えても、リプレイのゲームは当たったときの倍率）', () => {
    const { m, jp } = sit();
    m.replay = true;
    m.replayMult = 2;
    expect(slotNextBet(m, 3)).toMatchObject({ mult: 2, coins: 0, locked: 'replay' });
    const c0 = m.seat!.credits;
    expect(slotSpin(m, jp, 10_000, MISS, 3).ok).toBe(true);
    expect(m.seat!.credits).toBe(c0);
    expect(m.spin!.mult).toBe(2);
    m.spin!.role = 'bell';
    for (const reel of [0, 1, 2]) slotStop(m, reel, 0, 10_500);
    expect(m.seat!.credits - c0).toBe(SLOT_MODELS.standard.pay.bell * 2);
  });

  it('ボーナスの大きさは当たりを引いたゲームの倍率で決まる（当たったあとに 3BET にしても増えない）。ボーナス中はその倍率で BET と払い出し', () => {
    const model = SLOT_MODELS.standard;
    for (const [drawK, alignK] of [
      [1, 3],
      [3, 1],
      [2, 2],
    ] as const) {
      const { m, jp } = sit();
      // 当たりを引く（重み 0 番 = BIG）
      expect(slotSpin(m, jp, 10_000, DRAW_BIG, drawK).ok).toBe(true);
      expect(m.spin!.won).toBe('big');
      for (const reel of [0, 1, 2]) slotStop(m, reel, 1, 10_500, true);
      expect(m.flag).toBe('big');
      // そろえる（R7 を狙う）
      let now = 20_000;
      while (m.flag) {
        const r = slotSpin(m, jp, now, MISS, alignK);
        expect(r.ok).toBe(true);
        for (const reel of [0, 1, 2]) slotStop(m, reel, posOf(reel, 'R7'), now + 500);
        now += SLOT.waitMs;
      }
      // 倍率 1 は保存を小さくするため書かない
      expect(m.bonus).toMatchObject({ kind: 'big', cap: model.bigCap * drawK });
      expect(m.bonus!.mult ?? 1).toBe(drawK);
      expect(slotNextBet(m, 1)).toMatchObject({ mult: drawK, coins: model.bet * drawK, locked: 'bonus' });
      // ボーナス中: BET と払い出しはボーナスの倍率
      const c0 = m.seat!.credits;
      let games = 0;
      while (m.bonus && games < 500) {
        const r = slotSpin(m, jp, now, DRAW_BIG, 3);
        expect(r.ok).toBe(true);
        expect(m.spin!.mult ?? 1).toBe(drawK);
        for (const reel of [0, 1, 2]) slotStop(m, reel, 0, now + 500);
        now += SLOT.waitMs;
        games++;
      }
      expect(m.bonus).toBeNull();
      expect(m.seat!.credits - c0).toBe(model.bigCap * drawK - games * model.bet * drawK);
    }
  });

  it('見る人の形: BET の倍率・リプレイの倍率・ボーナスの倍率・最近のゲームの記録（内部の当たりは出さない）', () => {
    const { m, jp } = sit();
    let now = 10_000;
    for (let i = 0; i < 15; i++) {
      play(m, jp, now, 1 + (i % 3), () => 3);
      now += SLOT.waitMs;
    }
    const v = slotView(m, jp, 'p');
    expect(v.mults).toEqual([1, 2, 3]);
    expect(v.log.length).toBe(SLOT.logMax);
    expect(v.log[0]).toHaveProperty('m');
    expect(JSON.stringify(v)).not.toContain('"role"');
    expect(JSON.stringify(v)).not.toContain('"flag"');
    expect(JSON.stringify(v)).not.toContain('flagMult');
    // 記録は座っている本人にだけ。立って別の人が座ると消える
    expect(slotView(m, jp, 'other').log).toEqual([]);
    expect(slotView(m, jp, null).log).toEqual([]);
    slotLeave(m, now);
    expect(slotSit(m, 'q', 'Q', 100, now).ok).toBe(true);
    expect(slotView(m, jp, 'q').log).toEqual([]);
  });
});

describe('SLOT-003: BET を混ぜて回しても機械割は理論値のまま（大量の試行）', () => {
  const simulate = (id: SlotModelId, setting: number, games: number, seed: number) => {
    const rand = rng(seed);
    const m = slotNewMachine('sim', id, 0, rand);
    m.setting = setting;
    const jp = slotNewJackpot();
    jp.poolYen = 1e15;
    slotSit(m, 'p', 'P', 1e12, 0);
    let bet = 0;
    let pay = 0;
    let now = 0;
    const batches: number[] = [];
    let bB = 0;
    let bP = 0;
    for (let g = 0; g < games; g++) {
      now += SLOT.waitMs;
      const k = 1 + rand(3);
      const nb = slotNextBet(m, k);
      const c0 = m.seat!.credits;
      const s = m.flag === 'big' ? 'R7' : m.flag === 'reg' ? 'BAR' : null;
      const r = slotSpin(m, jp, now, rand, k);
      if (!r.ok) throw new Error(r.reason);
      for (const reel of [0, 1, 2]) slotStop(m, reel, s ? posOf(reel, s) : rand(N), now + 500);
      const won = m.seat!.credits - c0 + nb.coins;
      bet += nb.coins;
      pay += won;
      bB += nb.coins;
      bP += won;
      if ((g + 1) % 50_000 === 0) {
        batches.push(bP / bB);
        bB = 0;
        bP = 0;
      }
    }
    const mean = batches.reduce((a, x) => a + x, 0) / batches.length;
    const sd = Math.sqrt(batches.reduce((a, x) => a + (x - mean) ** 2, 0) / (batches.length - 1));
    return { rtp: pay / bet, se: sd / Math.sqrt(batches.length) };
  };

  it.each([
    ['standard', 1, 11],
    ['premium', 5, 22],
    ['high_roller', 6, 33],
  ] as const)('%s 設定%d（1〜3BET を毎ゲームばらばらに）', (id, setting, seed) => {
    const { rtp, se } = simulate(id, setting, 1_500_000, seed);
    const theory = slotRtp(id, setting).base;
    expect(Math.abs(rtp - theory), `試行 ${(rtp * 100).toFixed(2)}% / 理論 ${(theory * 100).toFixed(2)}% / 標準誤差 ${(se * 100).toFixed(2)}%`).toBeLessThan(4 * se + 0.004);
  }, 180_000);
});
