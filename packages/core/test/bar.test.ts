import { describe, expect, it } from 'vitest';
import {
  BAR,
  BAR_CLASSICS,
  BAR_GARNISHES,
  BAR_GLASSES,
  BAR_ICES,
  BAR_LIQUIDS,
  BAR_MOODS,
  barDataProblems,
  barMix,
  barStrength,
  classicDrink,
  decodeLook,
  downMs,
  drink,
  drunkLevel,
  drunkPower,
  drunkStage,
  encodeLook,
  isDown,
  parseBarOp,
  pickClassic,
  UG_MAP,
  ugNearBar,
  type BarMood,
  type DrunkState,
} from '../src';

describe('バーの材料と定番の表', () => {
  it('材料・氷・グラス・飾りの id が重ならず、値が範囲に入っている', () => {
    for (const list of [BAR_LIQUIDS, BAR_ICES, BAR_GLASSES, BAR_GARNISHES]) expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    for (const m of BAR_LIQUIDS) {
      expect(m.color, m.id).toMatch(/^#[0-9a-f]{6}$/);
      expect(m.label, m.id).toMatch(/^#[0-9a-f]{6}$/);
      expect(m.f.length).toBe(8);
      expect(m.f.every((v) => v >= 0 && v <= 10), m.id).toBe(true);
      expect(m.abv >= 0 && m.abv <= 0.96).toBe(true);
      // 酒の種類には度数があり、果汁・シロップにはない
      if (m.cat === 'base' || m.cat === 'liqueur') expect(m.abv, m.id).toBeGreaterThan(0.1);
      if (m.cat === 'juice' || m.cat === 'syrup') expect(m.abv, m.id).toBe(0);
    }
    // 指示書の種類がそろっている
    for (const cat of ['base', 'liqueur', 'juice', 'syrup', 'mixer']) expect(BAR_LIQUIDS.filter((m) => m.cat === cat).length, cat).toBeGreaterThanOrEqual(8);
  });

  it('定番の材料は表にあり、グラスに入りきる', () => {
    expect(barDataProblems()).toEqual([]);
    for (const mood of Object.keys(BAR_MOODS) as BarMood[]) expect(BAR_CLASSICS.filter((c) => c.mood === mood).length, mood).toBeGreaterThanOrEqual(6);
  });

  it('ふつうの 1 杯は約 2 分、濃い酒は 2〜3 杯分', () => {
    const g = (mood: BarMood) => BAR_CLASSICS.filter((c) => c.mood === mood).map((c) => classicDrink(c).grams);
    const normal = [...g('fresh'), ...g('sweet'), ...g('dry')];
    for (const x of normal) expect(x).toBeGreaterThan(7);
    for (const x of normal) expect(x).toBeLessThan(24);
    const avg = normal.reduce((a, b) => a + b, 0) / normal.length;
    expect(avg / BAR.gramsPerMin).toBeGreaterThan(1.6);
    expect(avg / BAR.gramsPerMin).toBeLessThan(2.4);
    for (const c of BAR_CLASSICS.filter((x) => x.mood === 'strong')) {
      const x = classicDrink(c).grams;
      expect(x, c.name).toBeGreaterThan(30);
      expect(x, c.name).toBeLessThan(50);
      expect(barStrength(x)).toBeGreaterThanOrEqual(4);
    }
  });

  it('混ぜた色は材料の色に寄り、透明な酒は透明のまま', () => {
    const blue = barMix([['vodka', 45], ['bluecuracao', 20]], 'shake', 'none').color;
    const [r, , b] = [1, 3, 5].map((i) => parseInt(blue.slice(i, i + 2), 16));
    expect(b! - r!).toBeGreaterThan(120);
    const clear = barMix([['gin', 55], ['dryverm', 12]], 'stir', 'none').color;
    for (const i of [1, 3, 5]) expect(parseInt(clear.slice(i, i + 2), 16)).toBeGreaterThan(190);
    expect(barMix([['cream', 25], ['cacao', 25]], 'shake', 'none').cloud).toBeGreaterThan(0.5);
    expect(barMix([], 'shake', 'none').ml).toBe(0);
    expect(barMix([['nothing', 50], ['gin', -5]], 'shake', 'none').grams).toBe(0);
  });

  it('見た目の短い文字は、元に戻せる。壊れた文字は受け付けない', () => {
    for (const c of BAR_CLASSICS) {
      const d = decodeLook(classicDrink(c).look)!;
      expect(d.glass).toBe(c.glass);
      expect(d.ice).toBe(c.ice);
      expect(d.garnish).toEqual([...c.garnish]);
      expect(encodeLook(d)).toBe(classicDrink(c).look);
      expect(classicDrink(c).look.length).toBeLessThan(28);
    }
    for (const bad of ['', '99.ffffff.0.0.0', '0.zzzzzz.0.0.0', '0.ffffff.0.99.0', 'x']) expect(decodeLook(bad)).toBeNull();
  });

  it('おまかせ: 気分の酒だけが出る。気分なしでは強い酒は出ない。同じ酒は続かない', () => {
    for (const mood of Object.keys(BAR_MOODS) as BarMood[]) for (let i = 0; i <= 20; i++) expect(pickClassic(mood, i / 20).mood).toBe(mood);
    for (let i = 0; i <= 60; i++) {
      const c = pickClassic(null, i / 60, 'ギムレット');
      expect(c.mood).not.toBe('strong');
      expect(c.name).not.toBe('ギムレット');
    }
  });
});

describe('酔い', () => {
  const T = 1_800_000_000_000;
  const min = 60_000;

  it('量に比例して長くなり、飲み足すと足され、時間で抜ける', () => {
    const one = drink(null, 16, T);
    expect(one.soberAt - T).toBe(2 * min);
    expect(one.fell).toBe(false);
    const three = drink(drink(one, 16, T), 16, T);
    expect(three.soberAt - T).toBe(6 * min);
    // 1 分たつと 8g 抜けている
    expect(drunkLevel(three, T + min)).toBeCloseTo(40, 6);
    expect(drunkLevel(three, T + 6 * min)).toBe(0);
    // 抜けたあとに飲むと、はじめから
    expect(drink(three, 16, T + 10 * min).soberAt).toBe(T + 12 * min);
  });

  it('限界を超えた口で倒れる。超えた量で 30〜90 秒。起きたあとも酔いが残る', () => {
    let s: DrunkState & { fell: boolean } = drink(null, 88, T);
    expect(s.fell).toBe(false);
    s = drink(s, 5, T);
    expect(s.fell).toBe(true);
    expect(s.downUntil - T).toBe(downMs(93));
    expect(s.downUntil - T).toBeGreaterThanOrEqual(30_000);
    expect(isDown(s, T + 29_000)).toBe(true);
    expect(isDown(s, s.downUntil)).toBe(false);
    expect(drunkLevel(s, s.downUntil)).toBeGreaterThan(80);
    expect(downMs(90)).toBe(30_000);
    expect(downMs(110)).toBe(60_000);
    expect(downMs(130)).toBe(90_000);
    expect(downMs(900)).toBe(90_000);
    // 濃い酒 3 杯: 倒れて、約 15 分酔う（オーナーに示した例）
    const strong = drink(drink(drink(null, 40, T), 40, T), 40, T);
    expect(strong.fell).toBe(true);
    expect(strong.soberAt - T).toBe(15 * min);
  });

  it('倒れている間は倒れなおさず、残る量には上限がある', () => {
    const a = drink(null, 100, T);
    const b = drink(a, 100, T + 1000);
    expect(b.fell).toBe(false);
    expect(b.downUntil).toBe(a.downUntil);
    expect(drink(null, 9999, T).soberAt - T).toBe(30 * min);
    // 0g・負の量では何も起きない（限界を超えたままでも倒れない）
    expect(drink({ soberAt: T + 14 * min, downUntil: 0 }, 0, T).fell).toBe(false);
    expect(drink(null, -5, T)).toEqual({ soberAt: 0, downUntil: 0, fell: false });
  });

  it('段階と強さは量が増えるほど上がる', () => {
    expect(['sober', 'tipsy', 'drunk', 'wasted']).toEqual([0, 16, 48, 80].map(drunkStage));
    let p = -1;
    for (let g = 0; g <= 240; g += 10) {
      expect(drunkPower(g)).toBeGreaterThanOrEqual(p);
      p = drunkPower(g);
    }
    expect(p).toBe(1.25);
  });
});

describe('バーの場所と操作の形', () => {
  it('地下 1 階・2 階のカウンターのそばでだけ注文できる', () => {
    const c = UG_MAP.bar.counter;
    expect(ugNearBar({ x: 0, z: c.z0 - 1 })).toBe(1);
    expect(ugNearBar({ x: 0, z: c.z0 - 2 })).toBeNull();
    expect(ugNearBar({ x: 0, z: c.z0 - 2 }, 0.8)).toBe(1);
    expect(ugNearBar(UG_MAP.elevator.spawn)).toBeNull();
    const g = UG_MAP.grand.bar;
    expect(ugNearBar({ x: (g.x0 + g.x1) / 2, z: g.z0 - 1 })).toBe(2);
    expect(ugNearBar({ x: g.x0 - 5, z: g.z0 - 5 })).toBeNull();
  });

  it('知らない操作は受け付けない', () => {
    expect(parseBarOp({ k: 'order', mood: null })).toEqual({ k: 'order', mood: null });
    expect(parseBarOp({ k: 'order', mood: 'strong', price: 1 })).toEqual({ k: 'order', mood: 'strong' });
    expect(parseBarOp({ k: 'sip', all: true, grams: 0 })).toEqual({ k: 'sip', all: true });
    expect(parseBarOp({ k: 'put' })).toEqual({ k: 'put' });
    for (const bad of [null, 1, {}, { k: 'order' }, { k: 'order', mood: 'free' }, { k: 'sip', all: 1 }, { k: 'x' }]) expect(parseBarOp(bad)).toBeNull();
  });
});
