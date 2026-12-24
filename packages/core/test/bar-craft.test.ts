// 自作カクテルの工程・採点・命名（docs/BAR_PLAN.md。2026-12-24 の 2 回目）
import { describe, expect, it } from 'vitest';
import {
  addStep,
  BAR_CLASSICS,
  BAR_FLAVORS,
  BAR_GARNISHES,
  BAR_GLASSES,
  BAR_LIQUIDS,
  BAR_SCORE_MAX,
  barAffinity,
  barHue,
  barRank,
  chillTarget,
  comboScore,
  countBarNames,
  CRAFT,
  craftOrder,
  craftRecord,
  craftResult,
  decodeLook,
  flowAt,
  glassLevel,
  glassRoom,
  MEASURE_ROOM,
  mixTarget,
  nameCraft,
  nearestClassic,
  needsMix,
  nextStage,
  parseCraftStep,
  perfectRecord,
  potRoom,
  pouredMl,
  pourRate,
  pourResult,
  recipeSimilarity,
  rimTarget,
  scoreCraft,
  SERVE,
  serveFor,
  serveSlide,
  serveTarget,
  smoothTilt,
  stepMs,
  STRAIN,
  strainAt,
  techFit,
  tiltFlow,
  tiltFor,
  TILT_LIP,
  TILT_MAX,
  VESSEL_ML,
  type CraftProgress,
  type CraftRecord,
  type CraftStep,
} from '../src';

const classic = (id: string) => BAR_CLASSICS.find((c) => c.id === id)!;
/** 決まった種の乱数 */
function seeded(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const stepsOf = (r: CraftRecord): CraftStep[] =>
  craftOrder(r.tech, r.parts).map((s): CraftStep => {
    switch (s) {
      case 'mat':
        return { s, tech: r.tech, parts: r.parts };
      case 'pour':
        return { s, h: r.tilts };
      case 'mix':
        return { s, b: r.beats, a: r.sizes };
      case 'glass':
        return { s, glass: r.glass };
      case 'ice':
        return { s, ice: r.ice, chill: r.chill };
      case 'strain':
        return { s, h: r.strain };
      case 'deco':
        return { s, g: r.deco };
      case 'serve':
        return { s, p: r.serve };
    }
  });

/** 人の手つきをまねる（うまさごとのずれ）。k = 1.1 がふつうの人、0.6 が慣れた人 */
function play(c: Parameters<typeof perfectRecord>[0], seed: number, k: number, rnd: () => number): CraftRecord {
  const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()) * k;
  const p = perfectRecord(c, seed);
  p.tilts = p.parts.map(([, ml], i) => tiltFor((ml * Math.max(0.2, 1 + g() * 0.045) + g() * 0.3) / pourRate(seed, i, ml)));
  const t = mixTarget(seed, p.tech, p.parts);
  if (p.beats.length > 0) {
    const ms = t.sec * 1000 * (1 + g() * 0.13);
    if (t.beat === 0) p.beats = [0, Math.max(200, Math.round(ms))];
    else {
      const beat = t.beat * (1 + g() * 0.2);
      const size = 100 * (1 + g() * 0.2);
      p.beats = [0];
      p.sizes = [100];
      while (p.beats.at(-1)! < ms && p.beats.length < CRAFT.maxBeats) {
        p.beats.push(p.beats.at(-1)! + Math.max(CRAFT.minBeatMs, Math.round(beat * (1 + g() * 0.16))));
        p.sizes.push(Math.max(0, Math.round(size * (1 + g() * 0.18))));
      }
    }
  }
  p.chill = Math.max(0, Math.round(chillTarget(seed) * (1 + g() * 0.08)));
  p.deco = p.deco.map(([id, x]) => (x > 0 ? [id, Math.max(0, Math.round(rimTarget(seed) * (1 + g() * 0.08))), 0] : [id, Math.round(g() * 90), Math.round(g() * 90)]));
  p.serve = serveFor(Math.max(0.1, serveTarget(seed) + g() * 0.075));
  p.wait = 30 + Math.round(rnd() * 30);
  return p;
}
/** ふつうの人は、グラス・氷・飾りを 5 回に 1 回ほど選びまちがえる */
function careless(p: CraftRecord, rnd: () => number): CraftRecord {
  if (rnd() < 0.2) p.glass = BAR_GLASSES[Math.floor(rnd() * BAR_GLASSES.length)]!.id;
  if (rnd() < 0.2) p.ice = ['none', 'cube', 'crushed', 'rock', 'sphere'][Math.floor(rnd() * 5)]!;
  return p;
}
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

describe('制作の工程', () => {
  it('技法で工程が変わる: ビルドはグラスの中で作り、泡の酒を注ぐだけの 1 杯は混ぜない', () => {
    expect(craftOrder('shake', classic('gimlet').parts)).toEqual(['mat', 'pour', 'mix', 'glass', 'ice', 'strain', 'deco', 'serve']);
    expect(craftOrder('build', classic('gintonic').parts)).toEqual(['mat', 'glass', 'ice', 'pour', 'mix', 'deco', 'serve']);
    expect(craftOrder('build', classic('kirroyale').parts)).toEqual(['mat', 'glass', 'ice', 'pour', 'deco', 'serve']);
    expect(needsMix('stir', [['gin', 40]])).toBe(true);
    expect(needsMix('build', [['gin', 40]])).toBe(false);
  });

  it('注ぐ: 瓶の傾きのとおりに、細くも太くも出る。途中の計算と、最後の計算が合う', () => {
    expect(tiltFlow(0)).toBe(0);
    expect(tiltFlow(TILT_LIP)).toBe(0);
    expect(tiltFlow(TILT_MAX)).toBe(1);
    for (let v = TILT_LIP; v < TILT_MAX; v++) expect(tiltFlow(v + 1)).toBeGreaterThan(tiltFlow(v));
    // 少し傾けると糸のように（傾けきりの 3% 以下）
    expect(tiltFlow(TILT_LIP + 1)).toBeLessThan(0.03);
    expect(flowAt([])).toBe(0);
    expect(flowAt([0, 20, 1000, 0])).toBeCloseTo(1);
    expect(flowAt([0, 20, 1000, 0], 400)).toBeCloseTo(0.4);
    // 傾けている途中（まだ戻していない）の様子も、同じ計算で出せる
    expect(flowAt([0, 20], 400)).toBeCloseTo(0.4);
    expect(flowAt([0, 20])).toBe(0);
    // 足すときは、もう一度傾ける
    expect(flowAt([0, 20, 500, 0, 900, 20, 1100, 0])).toBeCloseTo(0.7);
    for (const want of [0.02, 0.3, 1, 2.4]) expect(flowAt(tiltFor(want)), String(want)).toBeCloseTo(want, 2);
    expect(pouredMl(9, 0, 45, [])).toBe(0);
    // 45ml は、ほどよい傾き（14）で 3〜5 秒
    const h = smoothTilt(3000);
    expect(pouredMl(9, 0, 45, h)).toBeGreaterThan(30);
    expect(pouredMl(9, 0, 45, h)).toBeLessThan(75);
  });

  it('あふれる: 計量グラス・シェイカー・グラスのどれも、容量より多く入れた分はこぼれて減る', () => {
    const c = classic('gimlet');
    const r = perfectRecord(c, 5);
    expect(craftResult(r).spilt).toBe(0);
    // 計量グラスの線の 2 倍を注ぐと、縁（1.55 倍）までで、残りはこぼれる
    r.tilts[0] = tiltFor(90 / pourRate(5, 0, 45));
    const p = pourResult(r);
    expect(p.parts[0]![1]).toBeCloseTo(45 * MEASURE_ROOM, 1);
    expect(p.over[0]!).toBeCloseTo(90 - 45 * MEASURE_ROOM, 0);
    expect(p.over.slice(1)).toEqual([0, 0]);
    expect(craftResult(r).spilt).toBeGreaterThan(15);
    // シェイカー（350ml）に 150ml を 3 つ: 3 つ目があふれる
    const big = perfectRecord({ ...c, parts: [['orange', 150], ['pineapple', 150], ['cranberry', 150]], glass: 'hurricane', ice: 'cube' }, 5);
    const q = pourResult(big);
    expect(q.parts.reduce((a, [, v]) => a + v, 0)).toBeCloseTo(VESSEL_ML.shake, 0);
    expect(q.spill[0]).toBe(0);
    expect(q.spill[2]!).toBeCloseTo(100, 0);
    // シェイカーいっぱいをマティーニグラス（120ml）へ注ぎきると、縁からあふれる
    const small = perfectRecord({ ...c, parts: [['gin', 80], ['orange', 120]] }, 5);
    small.glass = 'martini';
    const s = craftResult(small);
    expect(s.ml).toBeCloseTo(120, 5);
    expect(s.fill).toBe(1);
    expect(s.spilt).toBeGreaterThan(100);
    expect(s.grams).toBeLessThan(craftResult(perfectRecord({ ...c, parts: small.parts }, 5)).grams);
    // 途中でやめれば、こぼさずに済む
    small.strain = tiltFor(110 / STRAIN.rate);
    expect(craftResult(small).spilt).toBe(0);
    expect(craftResult(small).ml).toBeCloseTo(110, 0);
  });

  it('氷の体積も数える: 氷を入れたグラスは、その分だけ早くあふれる', () => {
    expect(glassRoom('rocks', 'none')).toBe(280);
    expect(glassRoom('rocks', 'crushed')).toBeLessThan(glassRoom('rocks', 'cube'));
    for (const ice of ['none', 'cube', 'crushed', 'rock', 'sphere']) {
      expect(glassLevel('highball', ice, 0)).toBe(0);
      expect(glassLevel('highball', ice, glassRoom('highball', ice))).toBeCloseTo(1, 6);
      let last = 0;
      for (let ml = 5; ml <= 330; ml += 5) {
        const l = glassLevel('highball', ice, ml);
        expect(l).toBeGreaterThanOrEqual(last);
        last = l;
      }
    }
    // ビルド: グラスの中で作るので、グラスの空きがそのまま容量
    const c = { ...classic('gintonic'), parts: [['gin', 90], ['tonic', 150], ['lime', 30]] as [string, number][] };
    const none = craftResult(perfectRecord({ ...c, ice: 'none' }, 3));
    const ice = craftResult(perfectRecord({ ...c, ice: 'crushed' }, 3));
    expect(none.spilt).toBe(0);
    expect(ice.spilt).toBeGreaterThan(20);
    expect(ice.ml).toBeCloseTo(glassRoom('highball', 'crushed'), 0);
    expect(potRoom('build', 'highball', 'crushed')).toBeLessThan(glassRoom('highball', 'crushed'));
  });

  it('グラスへ注ぎ移す: 傾けた分だけ移り、傾けきると勢いで少し飛び散る。空になったら止まる', () => {
    const calm = strainAt([0, 14, 3000, 0], 90, 160);
    expect(calm.spill).toBe(0);
    expect(calm.out).toBe(90);
    const wild = strainAt([0, 20, 3000, 0], 90, 160);
    expect(wild.out).toBe(90);
    expect(wild.spill).toBeCloseTo(90 * STRAIN.miss, 5);
    // ゆっくりならあふれる手前で止められる
    expect(strainAt([0, 10, 1000, 0], 90, 160).out).toBeLessThan(25);
    // 途中の様子
    expect(strainAt([0, 14], 90, 160, 500).glass).toBeCloseTo(tiltFlow(14) * STRAIN.rate * 0.5, 6);
    expect(strainAt([], 90, 160)).toEqual({ out: 0, glass: 0, spill: 0 });
  });

  it('はじいて出す: 離した所と速さで、止まる所が決まる。ゆっくり運んで置くことはできない', () => {
    for (let s = 0; s < 200; s++) {
      const t = serveTarget(s);
      expect(t).toBeGreaterThan(SERVE.reach * 2.5);
      expect(serveSlide(serveFor(t)).stop).toBeCloseTo(t, 1);
    }
    const slow = [0, 100, 200, 300, 400].flatMap((t) => [t, t / 4]);
    const fast = [0, 20, 40, 60, 80].flatMap((t) => [t, t * 2]);
    expect(serveSlide(slow).stop).toBeLessThan(0.3);
    expect(serveSlide(fast).v).toBeCloseTo(2, 5);
    expect(serveSlide(fast).stop).toBeCloseTo(0.16 + 2 * SERVE.glide, 5);
    // 手前へ引いても、戻らない
    expect(serveSlide([0, 100, 50, 20]).v).toBe(0);
    expect(serveSlide([]).stop).toBe(0);
  });

  it('工程は順番どおりにしか進まない。数・時間の合わない記録は受け付けない', () => {
    const r = perfectRecord(classic('negroni'), 5);
    const steps = stepsOf(r);
    const p: CraftProgress = { seed: 5, steps: [] };
    expect(nextStage(p.steps)).toBe('mat');
    expect(addStep(p, steps[1]!, 60_000)).toContain('順番');
    expect(addStep(p, steps[0]!, 1000)).toBeNull();
    // 3 つの材料なのに 2 つしか注いでいない
    expect(addStep(p, { s: 'pour', h: r.tilts.slice(0, 2) }, 60_000)).toContain('材料の数');
    // 10 秒ぶんの操作が 1 秒で届いた
    expect(stepMs(steps[1]!)).toBeGreaterThan(6000);
    expect(addStep(p, steps[1]!, 1000)).toContain('時間');
    expect(addStep(p, steps[1]!, stepMs(steps[1]!))).toBeNull();
    expect(craftRecord(p, 10)).toBeNull();
    for (const s of steps.slice(2)) expect(addStep(p, s, stepMs(s) + 200), s.s).toBeNull();
    expect(nextStage(p.steps)).toBeNull();
    expect(addStep(p, steps[0]!, 60_000)).toContain('出来上がって');
    expect(craftRecord(p, 20)).toEqual(r);
    // ミキサーは押した長さだけ、ほかは手の大きさも送る
    const shake: CraftProgress = { seed: 5, steps: [{ s: 'mat', tech: 'shake', parts: [['gin', 40]] }, { s: 'pour', h: [smoothTilt(900)] }] };
    expect(addStep(shake, { s: 'mix', b: [0, 5000], a: [] }, 60_000)).toContain('記録');
    const blend: CraftProgress = { seed: 5, steps: [{ s: 'mat', tech: 'blend', parts: [['gin', 40]] }, { s: 'pour', h: [smoothTilt(900)] }] };
    expect(addStep(blend, { s: 'mix', b: [0, 200, 400], a: [100, 100, 100] }, 60_000)).toContain('記録');
    expect(addStep(blend, { s: 'mix', b: [0, 5000], a: [] }, 60_000)).toBeNull();
  });

  it('形のおかしい工程・人の手では無理な速さは捨てる', () => {
    const ok = (v: unknown) => parseCraftStep(v);
    for (const c of BAR_CLASSICS) for (const s of stepsOf(perfectRecord(c, 3))) expect(ok(JSON.parse(JSON.stringify(s))), `${c.id} ${s.s}`).toEqual(s);
    const bad: unknown[] = [
      null,
      { s: 'mat', tech: 'magic', parts: [['gin', 40]] },
      { s: 'mat', tech: 'shake', parts: [] },
      { s: 'mat', tech: 'shake', parts: [['水銀', 40]] },
      { s: 'mat', tech: 'shake', parts: [['gin', 0]] },
      { s: 'mat', tech: 'shake', parts: [['gin', 40.5]] },
      { s: 'mat', tech: 'shake', parts: [['gin', 40], ['gin', 40]] },
      { s: 'mat', tech: 'shake', parts: [['gin', 150], ['vodka', 150], ['lime', 150], ['rum', 60]] },
      { s: 'mat', tech: 'shake', parts: [['gin', 150], ['vodka', 150], ['lime', 150], ['orange', 60]] },
      { s: 'mat', tech: 'shake', parts: BAR_LIQUIDS.slice(0, 8).map((x) => [x.id, 10]) },
      { s: 'pour', h: [] },
      { s: 'pour', h: [[0]] },
      { s: 'pour', h: [[0, 20]] },
      { s: 'pour', h: [[0, 20, 500, 10]] },
      { s: 'pour', h: [[500, 10, 100, 0]] },
      { s: 'pour', h: [[0, 21, 100, 0]] },
      { s: 'pour', h: [[0, 10, 10, 0]] },
      { s: 'pour', h: [[0, 10, 100, 0, 200]] },
      { s: 'pour', h: [Array.from({ length: 91 }, (_, i) => [i * 100, i === 90 ? 0 : 9]).flat()] },
      { s: 'mix', b: [0], a: [100] },
      { s: 'mix', b: [0, 20, 40, 60], a: [100, 100, 100, 100] },
      { s: 'mix', b: [0, 200, 400], a: [100, 100] },
      { s: 'mix', b: [0, 200, 400], a: [100, 100, 900] },
      { s: 'mix', b: [0, 200, 400] },
      { s: 'mix', b: Array.from({ length: 201 }, (_, i) => i * 200), a: Array.from({ length: 201 }, () => 100) },
      { s: 'strain', h: [0, 20] },
      { s: 'strain' },
      { s: 'glass', glass: 'バケツ' },
      { s: 'ice', ice: 'cube', chill: -1 },
      { s: 'deco', g: [['cherry', 0, 0], ['lime', 0, 0], ['olive', 0, 0], ['mint', 0, 0]] },
      { s: 'deco', g: [['cherry', 0, 0], ['cherry', 0, 0]] },
      { s: 'deco', g: [['saltrim', 2000, 0], ['sugarrim', 2000, 0]] },
      { s: 'deco', g: [['cherry', 99_999, 0]] },
      { s: 'serve', hold: 500 },
      { s: 'serve', p: [0, 10] },
      { s: 'serve', p: [0, 10, 0, 20] },
      { s: 'serve', p: [0, 10, 100, 900] },
      { s: 'serve', p: Array.from({ length: 25 }, (_, i) => [i * 10, i]).flat() },
      { s: 'score', total: 100 },
    ];
    for (const b of bad) expect(ok(b), JSON.stringify(b)).toBeNull();
    // いちばん長い記録でも、通信の 1 通の上限（8KB）に収まる
    const long = { t: 'bar', op: 'step', step: { s: 'pour', h: Array.from({ length: 7 }, () => Array.from({ length: 90 }, (_, i) => [i * 220, i === 89 ? 0 : 10]).flat()) } };
    expect(ok(long.step)).not.toBeNull();
    expect(JSON.stringify(long).length).toBeLessThan(8192);
  });

  it('目当ては制作ごとに違う', () => {
    // 目当ては制作ごとに違う（覚えた秒数では当たらない）
    expect(new Set(Array.from({ length: 50 }, (_, s) => Math.round(chillTarget(s)))).size).toBeGreaterThan(45);
  });
});

describe('採点', () => {
  it('配点は 25・20・20・10・15・10 の合計 100。評価の境目', () => {
    expect(BAR_SCORE_MAX).toEqual({ combo: 25, amount: 20, skill: 20, ice: 10, look: 15, serve: 10 });
    expect([100, 99.99, 95, 94.99, 90, 89.99, 80, 79.99, 70, 69.99, 50, 49.99, 0].map(barRank)).toEqual(['LEGENDARY', 'MASTERPIECE', 'MASTERPIECE', 'EXCELLENT', 'EXCELLENT', 'GREAT', 'GREAT', 'GOOD', 'GOOD', 'NORMAL', 'NORMAL', 'POOR', 'POOR']);
  });

  it('同じ記録からはいつも同じ点。内訳と味の減点の合計が総合点。入力を書き換えない', () => {
    const rnd = seeded(4);
    for (let i = 0; i < 60; i++) {
      const r = play(BAR_CLASSICS[i % 30]!, i * 977, 1, rnd);
      const copy = JSON.stringify(r);
      const a = scoreCraft(r);
      expect(scoreCraft(JSON.parse(copy) as CraftRecord)).toEqual(a);
      expect(JSON.stringify(r)).toBe(copy);
      expect(Object.values(a.parts).reduce((x, y) => x + y, 0) + a.taste).toBeCloseTo(a.total, 6);
      expect(a.taste).toBeLessThanOrEqual(0);
      expect(a.total).toBe(Math.round(a.total * 100) / 100);
      expect(a.rank).toBe(barRank(a.total));
      for (const [k, v] of Object.entries(a.parts)) expect(v >= 0 && v <= BAR_SCORE_MAX[k as keyof typeof BAR_SCORE_MAX], k).toBe(true);
      expect(a.tip.length).toBeGreaterThan(5);
    }
  });

  it('定番 30 種を手本どおり完ぺきに作ると 97 点以上。100 点ちょうども出せる', () => {
    let full = 0;
    for (const c of BAR_CLASSICS) {
      const s = scoreCraft(perfectRecord(c, 77));
      expect(s.total, `${c.id} ${JSON.stringify(s.parts)}`).toBeGreaterThanOrEqual(97);
      expect(s.like?.id).toBe(c.id);
      expect(craftResult(perfectRecord(c, 77)).spilt, c.id).toBe(0);
      if (s.total === 100) full++;
    }
    expect(full).toBeGreaterThan(8);
  });

  it('目安（オーナーの決定）: ふつうに作って 50 点前後、慣れて 75 点前後、90 点台はめったに出ない', () => {
    const rnd = seeded(20261224);
    /** 自分で考えた配合（酒・リキュール・果汁・シロップから。tries = 何通り考えて、いちばん合う物にするか） */
    const cat = (c: string) => BAR_LIQUIDS.filter((l) => l.cat === c);
    const pick = <T,>(v: readonly T[]): T => v[Math.floor(rnd() * v.length)]!;
    const own = (tries: number): Parameters<typeof perfectRecord>[0] => {
      const all = Array.from({ length: tries }, () => {
        const parts: [string, number][] = [[pick(cat('base')).id, 45]];
        if (rnd() < 0.6) parts.push([pick(cat('liqueur')).id, 15]);
        if (rnd() < 0.7) parts.push([pick(cat('juice')).id, pick([15, 30, 60])]);
        if (rnd() < 0.4) parts.push([pick(cat('mixer')).id, pick([30, 60, 90])]);
        if (rnd() < 0.5) parts.push([pick(cat('syrup')).id, 10]);
        const long = parts.reduce((a, [, v]) => a + v, 0) > 110;
        const tech = (['shake', 'stir', 'build'] as const).reduce((m, t) => (techFit(t, parts, 120) > techFit(m, parts, 120) ? t : m));
        const ice = long ? 'cube' : pick(['none', 'rock']);
        return { parts, tech, ice, glass: long ? 'highball' : ice === 'rock' ? 'rocks' : 'coupe', garnish: [pick(BAR_GARNISHES).id] };
      });
      return all.reduce((a, b) => (comboScore(b.parts, b.tech, b.ice, 'short').v > comboScore(a.parts, a.tech, a.ice, 'short').v ? b : a));
    };
    const run = (k: number, slip: boolean, c: () => Parameters<typeof perfectRecord>[0], n = 500) =>
      Array.from({ length: n }, (_, i) => {
        const r = play(c(), i * 7919, k, rnd);
        return scoreCraft(slip ? careless(r, rnd) : r).total;
      });
    const over = (v: number[], x: number) => v.filter((y) => y >= x).length / v.length;
    // 半分は自分の配合、半分は定番のまね
    const some = (k: number, slip: boolean, tries: number) => [...run(k, slip, () => own(tries)), ...run(k, slip, () => pick(BAR_CLASSICS))];
    const usualOwn = run(1.1, true, () => own(2));
    const usual = some(1.2, true, 2);
    const good = some(0.6, false, 5);
    const master = run(0.25, false, () => pick(BAR_CLASSICS));
    expect(mean(usualOwn)).toBeGreaterThan(44);
    expect(mean(usualOwn)).toBeLessThan(56);
    expect(mean(usual)).toBeGreaterThan(48);
    expect(mean(usual)).toBeLessThan(62);
    expect(over(usual, 90)).toBeLessThan(0.02);
    expect(mean(good)).toBeGreaterThan(70);
    expect(mean(good)).toBeLessThan(80);
    expect(over(good, 90)).toBeLessThan(0.15);
    // 名人なら 90 点台に届く。100 点は、名人でもまれ
    expect(mean(master)).toBeGreaterThan(93);
    expect(over(master, 100)).toBeLessThan(0.05);
  });

  it('自分だけの配合でも高い点が出る。合わない組み合わせは低い', () => {
    const own = (parts: [string, number][], tech: 'shake' | 'stir' | 'build' = 'shake', ice = 'none', glass = 'coupe', garnish = ['lemonpeel']) => scoreCraft(perfectRecord({ parts, tech, ice, glass, garnish }, 11));
    const good = own([['gin', 40], ['violet', 15], ['lemon', 15], ['honey', 8]]);
    expect(nearestClassic([['gin', 40], ['violet', 15], ['lemon', 15], ['honey', 8]]).sim).toBeLessThan(0.8);
    expect(good.total).toBeGreaterThan(88);
    const curdled = own([['milk', 60], ['lemon', 40], ['cola', 50], ['absinthe', 20]], 'shake', 'cube', 'highball');
    expect(curdled.parts.combo).toBeLessThan(10);
    // 味の減点: 手つきが完ぺきでも、合わない物は 60 点に届かない
    expect(curdled.taste).toBeLessThan(-8);
    expect(curdled.total).toBeLessThan(60);
    // 酒がほとんど入っていない 1 杯も低い（度数 1〜2%）
    const thin = own([['vodka', 5], ['orange', 120]], 'build', 'cube', 'highball', ['orangeslice']);
    expect(thin.total).toBeLessThan(75);
    const water = own([['soda', 120]], 'build', 'cube', 'highball');
    expect(water.parts.combo).toBeLessThan(9);
    // 甘いだけ・酸っぱいだけ
    expect(own([['vodka', 30], ['sugar', 60]]).parts.combo).toBeLessThan(18);
    expect(own([['vodka', 30], ['lemon', 70]]).parts.combo).toBeLessThan(18);
  });

  it('手つきの 1 つだけが悪くなると、その項目の点だけが下がる', () => {
    const base = perfectRecord(classic('daiquiri'), 21);
    const s0 = scoreCraft(base);
    const lower = (f: (r: CraftRecord) => void, part: keyof typeof BAR_SCORE_MAX) => {
      const r = JSON.parse(JSON.stringify(base)) as CraftRecord;
      f(r);
      const s = scoreCraft(r);
      expect(s.parts[part], part).toBeLessThan(s0.parts[part] - 0.5);
      return s;
    };
    lower((r) => (r.serve = serveFor(serveTarget(21) - 0.1)), 'serve');
    lower((r) => (r.serve = serveFor(serveTarget(21) + 0.1)), 'serve');
    lower((r) => (r.chill = Math.round(r.chill * 0.6)), 'ice');
    lower((r) => (r.deco[0]![1] = 700), 'look');
    lower((r) => (r.beats = r.beats.map((b, i) => (i % 2 ? b + 130 : b))), 'skill');
    lower((r) => ((r.beats = r.beats.slice(0, 8)), (r.sizes = r.sizes.slice(0, 8))), 'skill');
    lower((r) => (r.sizes = r.sizes.map((x, i) => (i % 2 ? 40 : x))), 'skill');
    lower((r) => (r.beats = r.beats.map((b) => Math.round(b * 1.4))), 'skill');
    lower((r) => (r.tilts[0] = tiltFor((45 * 1.08) / pourRate(21, 0, 45))), 'amount');
    // こぼすと、分量と見た目の両方が下がる
    lower((r) => (r.strain = [0, 20, 3000, 0]), 'amount');
    lower((r) => (r.strain = [0, 20, 3000, 0]), 'look');
    // 半分しか注がない
    lower((r) => (r.strain = tiltFor(35 / STRAIN.rate)), 'amount');
    lower((r) => (r.glass = 'mug'), 'look');
    lower((r) => (r.wait = 110), 'serve');
    // 何も注がなければ 0 点
    const none = JSON.parse(JSON.stringify(base)) as CraftRecord;
    none.tilts = none.tilts.map(() => []);
    expect(scoreCraft(none).total).toBe(0);
  });

  it('技法: 炭酸は振れない・酒だけは混ぜる・乳は振る。注ぎすぎてあふれると飲める量はグラスまで', () => {
    expect(techFit('shake', classic('gintonic').parts, 180)).toBe(0);
    expect(techFit('build', classic('gintonic').parts, 180)).toBe(1);
    expect(techFit('stir', classic('martini').parts, 80)).toBe(1);
    expect(techFit('shake', classic('alexander').parts, 95)).toBeGreaterThan(techFit('stir', classic('alexander').parts, 95));
    const r = perfectRecord({ ...classic('longisland'), parts: [['gin', 60], ['vodka', 60], ['lemon', 60], ['cola', 100]], glass: 'martini' }, 3);
    const res = craftResult(r);
    expect(res.fill).toBeGreaterThan(0.95);
    expect(res.spilt).toBeGreaterThan(100);
    expect(res.ml).toBeLessThan(120);
    expect(scoreCraft(r).tip.length).toBeGreaterThan(5);
  });

  it('相性は左右どちらから見ても同じで、-1〜1。乳と柑橘は合わず、ジンとトニックは合う', () => {
    for (const a of BAR_LIQUIDS) {
      for (const b of BAR_LIQUIDS) {
        const v = barAffinity(a.id, b.id);
        expect(v).toBeCloseTo(barAffinity(b.id, a.id), 10);
        expect(v >= -1 && v <= 1).toBe(true);
      }
    }
    expect(barAffinity('milk', 'lemon')).toBe(-1);
    expect(barAffinity('gin', 'tonic')).toBeGreaterThan(0.8);
    expect(recipeSimilarity(classic('negroni').parts, [['sweetverm', 50], ['gin', 50], ['redbitter', 50]])).toBeCloseTo(1);
    expect(comboScore([], 'stir', 'none', 'short').v).toBe(0);
  });
});

describe('命名', () => {
  it('1 万種類以上の名前が作れる。同じ言葉が 2 度出ない・長すぎない・日本語に「の」が続きすぎない', () => {
    const c = countBarNames();
    expect(c.total).toBeGreaterThan(10_000);
    // 1 つの型だけに頼らない
    expect(Object.values(c.byTemplate).filter((n) => n >= 300).length).toBeGreaterThanOrEqual(10);
    expect(c.total - c.byTemplate.colorNatureTime!).toBeGreaterThan(9000);
  });

  it('同じ記録からはいつも同じ名前・説明。色の言葉は本当の色と合う', () => {
    const rnd = seeded(8);
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const r = play(BAR_CLASSICS[i % 30]!, i * 31, 1, rnd);
      const s = scoreCraft(r).total;
      const n = nameCraft(r, s);
      expect(nameCraft(JSON.parse(JSON.stringify(r)) as CraftRecord, s)).toEqual(n);
      seen.add(n.en);
      expect(n.en).toMatch(/^[A-Z][A-Za-z' &-]+$/);
      expect(n.en.length).toBeLessThanOrEqual(34);
      expect(n.name.length).toBeLessThanOrEqual(16);
      expect(n.name).toMatch(/[ぁ-んァ-ヶ一-龠]/);
      expect(n.say).toMatch(/一杯。.*重なる。.*。$/);
      expect(n.say.length).toBeLessThanOrEqual(90);
      const hue = barHue(craftResult(r).color, craftResult(r).cloud);
      if (/^(The )?(Crimson|Scarlet|Ruby)/.test(n.en)) expect(hue).toBe('red');
      if (/^(The )?(Azure|Sapphire|Cobalt)/.test(n.en)) expect(hue).toBe('blue');
      if (/^(The )?(Emerald|Jade)/.test(n.en)) expect(hue).toBe('green');
    }
    expect(seen.size).toBeGreaterThan(330);
    const r = perfectRecord(classic('negroni'), 1);
    expect(nameCraft(r, 90, 1).en).not.toBe(nameCraft(r, 90, 0).en);
  });

  it('色の見分け', () => {
    const hue = (hex: string, cloud = 0) => barHue(hex, cloud);
    expect(hue('#c01020')).toBe('red');
    expect(hue('#2060d0')).toBe('blue');
    expect(hue('#30a050')).toBe('green');
    expect(hue('#f0c040')).toBe('gold');
    expect(hue('#e08020')).toBe('orange');
    expect(hue('#7030c0')).toBe('violet');
    expect(hue('#f0a0b0')).toBe('pink');
    expect(hue('#100806')).toBe('black');
    expect(hue('#f4f6f0')).toBe('clear');
    expect(hue('#f4f0e8', 1)).toBe('white');
    expect(hue('#a8856c', 0.6)).toBe('brown');
  });

  it('出来上がりの見た目は、ほかの人へ配る短い文字に直せる', () => {
    for (const c of BAR_CLASSICS) {
      const res = craftResult(perfectRecord(c, 4));
      const l = decodeLook(res.look)!;
      expect(l.glass).toBe(c.glass);
      expect(l.garnish).toEqual(c.garnish);
      expect(res.look.length).toBeLessThan(32);
    }
    expect(BAR_FLAVORS.length).toBe(8);
    expect(BAR_GARNISHES.length).toBeGreaterThan(10);
  });
});
