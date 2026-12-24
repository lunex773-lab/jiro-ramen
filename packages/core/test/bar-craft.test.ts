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
  mixTarget,
  nameCraft,
  nearestClassic,
  needsMix,
  nextStage,
  parseCraftStep,
  perfectRecord,
  pourAt,
  pouredMl,
  recipeSimilarity,
  rimTarget,
  scoreCraft,
  servePower,
  serveTarget,
  stepMs,
  techFit,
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
        return { s, h: r.holds };
      case 'mix':
        return { s, b: r.beats };
      case 'glass':
        return { s, glass: r.glass };
      case 'ice':
        return { s, ice: r.ice, chill: r.chill };
      case 'deco':
        return { s, g: r.deco };
      case 'serve':
        return { s, hold: r.serve };
    }
  });

/** 人の手つきをまねる（うまさごとのずれ）。k = 1 がふつうの人 */
function play(c: Parameters<typeof perfectRecord>[0], seed: number, k: number, rnd: () => number): CraftRecord {
  const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()) * k;
  const p = perfectRecord(c, seed);
  p.holds = p.holds.map((h) => [0, Math.max(60, Math.round(h[1]! + g() * 230))]);
  const t = mixTarget(seed, p.tech, p.parts);
  if (p.beats.length > 0) {
    const ms = t.sec * 1000 * (1 + g() * 0.2);
    if (t.beat === 0) p.beats = [0, Math.max(200, Math.round(ms))];
    else {
      const beat = t.beat * (1 + g() * 0.16);
      p.beats = [0];
      while (p.beats.at(-1)! < ms && p.beats.length < CRAFT.maxBeats) p.beats.push(p.beats.at(-1)! + Math.max(CRAFT.minBeatMs, Math.round(beat * (1 + g() * 0.18))));
      if (p.beats.length < 2) p.beats.push(400);
    }
  }
  p.chill = Math.max(0, Math.round(chillTarget(seed) * (1 + g() * 0.17)));
  p.deco = p.deco.map(([id, x]) => (x > 0 ? [id, Math.max(0, Math.round(rimTarget(seed) * (1 + g() * 0.17))), 0] : [id, Math.round(g() * 220), Math.round(g() * 220)]));
  p.serve = Math.max(1, Math.round(serveTarget(seed) * 1100 + g() * 110));
  p.wait = 25 + Math.round(rnd() * 25);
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
    expect(craftOrder('shake', classic('gimlet').parts)).toEqual(['mat', 'pour', 'mix', 'glass', 'ice', 'deco', 'serve']);
    expect(craftOrder('build', classic('gintonic').parts)).toEqual(['mat', 'glass', 'ice', 'pour', 'mix', 'deco', 'serve']);
    expect(craftOrder('build', classic('kirroyale').parts)).toEqual(['mat', 'glass', 'ice', 'pour', 'deco', 'serve']);
    expect(needsMix('stir', [['gin', 40]])).toBe(true);
    expect(needsMix('build', [['gin', 40]])).toBe(false);
  });

  it('注ぐ: 押している間だけ出て、離しても少し垂れる。押し直しで足せる。端末の途中の計算と、最後の計算が合う', () => {
    expect(pourAt([], 1000).amount).toBe(0);
    const a = pourAt([0, 1000], 1000);
    expect(a.tilt).toBe(1);
    const end = pourAt([0, 1000], 3000);
    expect(end.tilt).toBe(0);
    expect(end.amount).toBeGreaterThan(a.amount + 0.05);
    expect(end.amount).toBeCloseTo(1 - 0.16 + 0.1, 1);
    expect(pouredMl(9, 0, 45, [0, 500, 900, 1300])).toBeGreaterThan(pouredMl(9, 0, 45, [0, 500]));
    // 離す前（押したまま）の途中の様子も、同じ計算で出せる
    expect(pourAt([0], 700).amount).toBeCloseTo(pourAt([0, 5000], 700).amount, 10);
    expect(pouredMl(9, 0, 45, [])).toBe(0);
  });

  it('工程は順番どおりにしか進まない。数・時間の合わない記録は受け付けない', () => {
    const r = perfectRecord(classic('negroni'), 5);
    const steps = stepsOf(r);
    const p: CraftProgress = { seed: 5, steps: [] };
    expect(nextStage(p.steps)).toBe('mat');
    expect(addStep(p, steps[1]!, 60_000)).toContain('順番');
    expect(addStep(p, steps[0]!, 1000)).toBeNull();
    // 3 つの材料なのに 2 つしか注いでいない
    expect(addStep(p, { s: 'pour', h: r.holds.slice(0, 2) }, 60_000)).toContain('材料の数');
    // 10 秒ぶんの操作が 1 秒で届いた
    expect(stepMs(steps[1]!)).toBeGreaterThan(6000);
    expect(addStep(p, steps[1]!, 1000)).toContain('時間');
    expect(addStep(p, steps[1]!, stepMs(steps[1]!))).toBeNull();
    expect(craftRecord(p, 10)).toBeNull();
    for (const s of steps.slice(2)) expect(addStep(p, s, stepMs(s) + 200), s.s).toBeNull();
    expect(nextStage(p.steps)).toBeNull();
    expect(addStep(p, steps[0]!, 60_000)).toContain('出来上がって');
    expect(craftRecord(p, 20)).toEqual(r);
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
      { s: 'mat', tech: 'shake', parts: [['gin', 150], ['vodka', 150], ['lime', 150]] },
      { s: 'mat', tech: 'shake', parts: BAR_LIQUIDS.slice(0, 8).map((x) => [x.id, 10]) },
      { s: 'pour', h: [[0]] },
      { s: 'pour', h: [[500, 100]] },
      { s: 'pour', h: [[0, -5]] },
      { s: 'pour', h: [Array.from({ length: 14 }, (_, i) => i * 100)] },
      { s: 'mix', b: [0] },
      { s: 'mix', b: [0, 20, 40, 60] },
      { s: 'mix', b: Array.from({ length: 100 }, (_, i) => i * 300) },
      { s: 'glass', glass: 'バケツ' },
      { s: 'ice', ice: 'cube', chill: -1 },
      { s: 'deco', g: [['cherry', 0, 0], ['lime', 0, 0], ['olive', 0, 0], ['mint', 0, 0]] },
      { s: 'deco', g: [['cherry', 0, 0], ['cherry', 0, 0]] },
      { s: 'deco', g: [['saltrim', 2000, 0], ['sugarrim', 2000, 0]] },
      { s: 'deco', g: [['cherry', 99_999, 0]] },
      { s: 'serve', hold: '5' },
      { s: 'score', total: 100 },
    ];
    for (const b of bad) expect(ok(b), JSON.stringify(b)).toBeNull();
  });

  it('力のたまり方は行ったり来たり。目当ては届く範囲にある', () => {
    expect(servePower(0)).toBe(0);
    expect(servePower(1100)).toBeCloseTo(1);
    expect(servePower(2200)).toBeCloseTo(0);
    for (let s = 0; s < 200; s++) {
      expect(serveTarget(s)).toBeGreaterThanOrEqual(0.55);
      expect(serveTarget(s)).toBeLessThanOrEqual(0.9);
    }
    // 目当ては制作ごとに違う（覚えた秒数では当たらない）
    expect(new Set(Array.from({ length: 50 }, (_, s) => Math.round(chillTarget(s)))).size).toBeGreaterThan(45);
  });
});

describe('採点', () => {
  it('配点は 25・20・20・10・15・10 の合計 100。評価の境目', () => {
    expect(BAR_SCORE_MAX).toEqual({ combo: 25, amount: 20, skill: 20, ice: 10, look: 15, serve: 10 });
    expect([100, 99.99, 95, 94.99, 90, 89.99, 80, 79.99, 70, 69.99, 50, 49.99, 0].map(barRank)).toEqual(['LEGENDARY', 'MASTERPIECE', 'MASTERPIECE', 'EXCELLENT', 'EXCELLENT', 'GREAT', 'GREAT', 'GOOD', 'GOOD', 'NORMAL', 'NORMAL', 'POOR', 'POOR']);
  });

  it('同じ記録からはいつも同じ点。内訳の合計が総合点。入力を書き換えない', () => {
    const rnd = seeded(4);
    for (let i = 0; i < 60; i++) {
      const r = play(BAR_CLASSICS[i % 30]!, i * 977, 1, rnd);
      const copy = JSON.stringify(r);
      const a = scoreCraft(r);
      expect(scoreCraft(JSON.parse(copy) as CraftRecord)).toEqual(a);
      expect(JSON.stringify(r)).toBe(copy);
      expect(Object.values(a.parts).reduce((x, y) => x + y, 0)).toBeCloseTo(a.total, 6);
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
      if (s.total === 100) full++;
    }
    expect(full).toBeGreaterThan(8);
  });

  it('目安（オーナーの決定）: ふつうに作って 70 点前後、慣れて 90 点台、100 点はめったに出ない', () => {
    const rnd = seeded(20261224);
    const run = (k: number, slip: boolean, n = 600) => Array.from({ length: n }, (_, i) => scoreCraft(slip ? careless(play(BAR_CLASSICS[Math.floor(rnd() * 30)]!, i * 7919, k, rnd), rnd) : play(BAR_CLASSICS[Math.floor(rnd() * 30)]!, i * 7919, k, rnd)).total);
    const first = run(1.8, true);
    const usual = run(1.15, true);
    const good = run(0.4, false);
    const master = run(0.17, false);
    expect(mean(first)).toBeGreaterThan(58);
    expect(mean(first)).toBeLessThan(74);
    expect(mean(usual)).toBeGreaterThan(66);
    expect(mean(usual)).toBeLessThan(82);
    expect(mean(good)).toBeGreaterThan(90);
    expect(mean(good)).toBeLessThan(97);
    expect(good.filter((v) => v >= 100).length).toBe(0);
    expect(master.filter((v) => v >= 100).length / master.length).toBeLessThan(0.05);
  });

  it('自分だけの配合でも高い点が出る。合わない組み合わせは低い', () => {
    const own = (parts: [string, number][], tech: 'shake' | 'stir' | 'build' = 'shake', ice = 'none', glass = 'coupe', garnish = ['lemonpeel']) => scoreCraft(perfectRecord({ parts, tech, ice, glass, garnish }, 11));
    const good = own([['gin', 40], ['violet', 15], ['lemon', 15], ['honey', 8]]);
    expect(nearestClassic([['gin', 40], ['violet', 15], ['lemon', 15], ['honey', 8]]).sim).toBeLessThan(0.8);
    expect(good.total).toBeGreaterThan(92);
    const curdled = own([['milk', 60], ['lemon', 40], ['cola', 50], ['absinthe', 20]], 'shake', 'cube', 'highball');
    expect(curdled.parts.combo).toBeLessThan(10);
    expect(curdled.total).toBeLessThan(75);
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
    lower((r) => (r.serve = Math.round(r.serve * 0.7)), 'serve');
    lower((r) => (r.chill = Math.round(r.chill * 0.6)), 'ice');
    lower((r) => (r.deco[0]![1] = 700), 'look');
    lower((r) => (r.beats = r.beats.map((b, i) => (i % 2 ? b + 130 : b))), 'skill');
    lower((r) => (r.beats = r.beats.slice(0, 8)), 'skill');
    lower((r) => (r.holds[0]![1]! += 700), 'amount');
    lower((r) => (r.glass = 'mug'), 'look');
    lower((r) => (r.wait = 110), 'serve');
    // 何も注がなければ 0 点
    const none = JSON.parse(JSON.stringify(base)) as CraftRecord;
    none.holds = none.holds.map(() => []);
    expect(scoreCraft(none).total).toBe(0);
  });

  it('技法: 炭酸は振れない・酒だけは混ぜる・乳は振る。注ぎすぎてあふれると飲める量はグラスまで', () => {
    expect(techFit('shake', classic('gintonic').parts, 180)).toBe(0);
    expect(techFit('build', classic('gintonic').parts, 180)).toBe(1);
    expect(techFit('stir', classic('martini').parts, 80)).toBe(1);
    expect(techFit('shake', classic('alexander').parts, 95)).toBeGreaterThan(techFit('stir', classic('alexander').parts, 95));
    const r = perfectRecord({ ...classic('longisland'), parts: [['gin', 60], ['vodka', 60], ['lemon', 60], ['cola', 100]], glass: 'martini' }, 3);
    const res = craftResult(r);
    expect(res.fill).toBeGreaterThan(1);
    expect(res.ml).toBeCloseTo(120, 5);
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
