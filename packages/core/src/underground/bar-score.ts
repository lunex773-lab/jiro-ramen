// 自作カクテルの採点（docs/BAR_PLAN.md。2026-12-24 の 2 回目）。100 点満点:
// 材料の組み合わせ 25・分量の正確さ 20・制作技術 20・氷と温度 10・見た目と装飾 15・提供 10。
// 入力は制作の記録（CraftRecord）だけ。時刻も乱数も使わないので、同じ記録からはいつも同じ点になる。
// 端末が送る点は使わない: サーバーがこの計算をする

import { BAR_CLASSICS, barGarnish, barGlass, barIce, barLiquid, type BarClassic, type BarFlavor, type BarStyle, type BarTech } from './bar-data';
import { chillTarget, craftResult, holdForMl, mixSec, mixTarget, needsMix, rimTarget, servePower, serveTarget, type CraftRecord, type CraftResult } from './bar-craft';
import { barMix } from './bar';

export type BarRank = 'LEGENDARY' | 'MASTERPIECE' | 'EXCELLENT' | 'GREAT' | 'GOOD' | 'NORMAL' | 'POOR';
export function barRank(score: number): BarRank {
  return score >= 100 ? 'LEGENDARY' : score >= 95 ? 'MASTERPIECE' : score >= 90 ? 'EXCELLENT' : score >= 80 ? 'GREAT' : score >= 70 ? 'GOOD' : score >= 50 ? 'NORMAL' : 'POOR';
}

export const BAR_SCORE_MAX = { combo: 25, amount: 20, skill: 20, ice: 10, look: 15, serve: 10 } as const;
export type BarScorePart = keyof typeof BAR_SCORE_MAX;
export const BAR_SCORE_NAME: Record<BarScorePart, string> = { combo: '材料の組み合わせ', amount: '分量の正確さ', skill: '制作技術', ice: '氷・温度', look: '見た目・装飾', serve: '提供' };

export interface BarScore {
  /** 0〜100（0.01 刻み） */
  total: number;
  rank: BarRank;
  parts: Record<BarScorePart, number>;
  /** いちばん惜しかった所への助言（日本語 1 行） */
  tip: string;
  /** 手本にした定番（似ていれば。0〜1 の近さ） */
  like: { id: string; sim: number } | null;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
/** ずれ x が full までは 1、zero から先は 0。間はなめらかに下がる */
export function closeness(x: number, full: number, zero: number): number {
  const k = clamp01((x - full) / (zero - full));
  return 1 - k * (1.6 - 0.6 * k);
}
/** 値が [lo, hi] に入っていれば 1、そこから soft だけ離れると 0 */
const inside = (v: number, lo: number, hi: number, soft: number): number => clamp01(1 - Math.max(0, lo - v, v - hi) / soft);

// ───────────────────────── 材料の組み合わせ ─────────────────────────

/** 風味どうしの相性（甘 酸 苦 果 草 こ 香 清。-1〜1。左右対称） */
const AFF: readonly (readonly number[])[] = [
  [-0.35, 0.95, 0.55, 0.5, 0.35, 0.65, 0.5, 0.35],
  [0.95, -0.2, 0.2, 0.75, 0.55, -0.55, 0.35, 0.7],
  [0.55, 0.2, -0.1, 0.3, 0.7, 0.55, 0.35, 0.35],
  [0.5, 0.75, 0.3, 0.45, 0.4, 0.25, 0.25, 0.6],
  [0.35, 0.55, 0.7, 0.4, 0.3, 0.1, 0.35, 0.7],
  [0.65, -0.55, 0.55, 0.25, 0.1, 0.45, 0.65, 0.1],
  [0.5, 0.35, 0.35, 0.25, 0.35, 0.65, 0.05, 0.35],
  [0.35, 0.7, 0.35, 0.6, 0.7, 0.1, 0.35, 0.4],
];

const DAIRY = ['milk', 'cream', 'irishcream'];
const CITRUS = ['lemon', 'lime', 'yuzu', 'grapefruit'];
/** 特に合わない組（乳と柑橘は固まる、など） */
const CLASH: readonly (readonly [readonly string[], readonly string[], number])[] = [
  [DAIRY, CITRUS, 1],
  [DAIRY, ['orange', 'pineapple', 'cranberry', 'grape', 'tomato', 'tonic', 'cola', 'gingerale', 'sparkling', 'umeshu'], 0.7],
  [['tomato'], ['cola', 'melon', 'bluecuracao', 'cacao', 'coffeeliq', 'grenadine', 'matcha', 'espresso', 'coconut', 'violet', 'kuromitsu', 'vanilla', 'peach', 'lychee', 'mintliq'], 0.9],
  [['espresso', 'matcha'], [...CITRUS, 'cranberry', 'grape', 'cola', 'tonic', 'sparkling'], 0.7],
  [['mintliq'], ['orange', 'grapefruit', 'umeshu', 'sake', 'gingerale', 'amaretto'], 0.5],
  [['eggwhite'], ['soda', 'cola', 'sparkling', 'tomato', 'espresso'], 0.4],
  [['absinthe'], ['coffeeliq', 'irishcream', 'milk', 'peach', 'coconut'], 0.5],
  [['cola'], ['sake', 'sparkling', 'matcha', 'oolong', 'dryverm', 'redbitter'], 0.6],
];
/** 特に合う組（昔からの取り合わせ） */
const LOVE: readonly (readonly [readonly string[], readonly string[], number])[] = [
  [['gin'], ['tonic', 'dryverm', 'lime', 'lemon', 'elder', 'violet', 'redbitter'], 0.5],
  [['vodka'], ['cranberry', 'coffeeliq', 'gingerale', 'grapefruit', 'peach', 'lime', 'triplesec', 'espresso'], 0.4],
  [['whiterum'], ['lime', 'pineapple', 'coconut', 'sugar', 'mintliq'], 0.5],
  [['darkrum'], ['gingerale', 'lime', 'pineapple', 'cola', 'honey', 'kuromitsu', 'coffeeliq'], 0.5],
  [['tequila'], ['lime', 'triplesec', 'grapefruit', 'orange', 'honey', 'grenadine'], 0.5],
  [['bourbon', 'scotch'], ['bitters', 'sweetverm', 'honeyliq', 'amaretto', 'honey', 'lemon', 'gingerale', 'sugar', 'soda'], 0.5],
  [['cognac'], ['triplesec', 'cacao', 'lemon', 'cream', 'amaretto', 'gingerale'], 0.5],
  [['shochu'], ['yuzu', 'oolong', 'soda', 'umeshu', 'grapefruit', 'lemon'], 0.5],
  [['sake'], ['yuzu', 'umeshu', 'lime', 'elder', 'lychee', 'whitepeach'], 0.5],
  [['sparkling'], ['cassis', 'whitepeach', 'elder', 'peach', 'orange', 'lychee', 'violet'], 0.55],
  [['cream', 'milk'], ['cacao', 'coffeeliq', 'amaretto', 'mintliq', 'vanilla', 'espresso', 'matcha', 'kuromitsu', 'irishcream'], 0.6],
  [['cacao', 'coffeeliq'], ['vanilla', 'mintliq', 'irishcream', 'amaretto', 'espresso'], 0.4],
  [['matcha'], ['kuromitsu', 'vanilla', 'honey'], 0.5],
  [['coconut'], ['pineapple', 'melon', 'lychee', 'matcha'], 0.5],
  [['lychee', 'peach', 'whitepeach'], ['grapefruit', 'bluecuracao', 'cranberry', 'elder', 'lemon'], 0.35],
  [['absinthe', 'herbliq'], ['sugar', 'lemon', 'pineapple', 'gin', 'lime'], 0.35],
  [['spiritus'], ['lemon', 'grenadine', 'herbliq', 'darkrum'], 0.3],
];
const pairIn = (t: typeof CLASH, a: string, b: string): number => t.reduce((m, [x, y, v]) => ((x.includes(a) && y.includes(b)) || (x.includes(b) && y.includes(a)) ? Math.max(m, v) : m), 0);

/** 2 つの材料の相性（-1〜1） */
export function barAffinity(a: string, b: string): number {
  const x = barLiquid(a);
  const y = barLiquid(b);
  if (!x || !y) return 0;
  const clash = pairIn(CLASH, a, b);
  if (clash > 0) return -clash;
  const sx = x.f.reduce((s, v) => s + v, 0);
  const sy = y.f.reduce((s, v) => s + v, 0);
  // 風味のほとんど無い物（炭酸水・卵白）は、だれとも喧嘩しない
  let v = 0.35;
  if (sx > 0 && sy > 0) {
    v = 0;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) v += (x.f[i]! / sx) * (y.f[j]! / sy) * AFF[i]![j]!;
  }
  return Math.min(1, v + pairIn(LOVE, a, b));
}

/** 配合の近さ（0〜1。量は合計に対する割合でくらべる） */
export function recipeSimilarity(a: readonly (readonly [string, number])[], b: readonly (readonly [string, number])[]): number {
  const ta = a.reduce((s, [, v]) => s + v, 0);
  const tb = b.reduce((s, [, v]) => s + v, 0);
  if (ta <= 0 || tb <= 0) return 0;
  const ids = new Set([...a.map(([id]) => id), ...b.map(([id]) => id)]);
  let d = 0;
  for (const id of ids) {
    const x = (a.find(([k]) => k === id)?.[1] ?? 0) / ta;
    const y = (b.find(([k]) => k === id)?.[1] ?? 0) / tb;
    d += Math.abs(x - y);
    // 手本にある物が無い・無い物が入っている（少しの量でも味は変わる）
    if ((x === 0) !== (y === 0)) d += 0.12;
  }
  return clamp01(1 - d / 2);
}

export function nearestClassic(parts: readonly (readonly [string, number])[]): { c: BarClassic; sim: number } {
  let best = { c: BAR_CLASSICS[0]!, sim: -1 };
  for (const c of BAR_CLASSICS) {
    const sim = recipeSimilarity(parts, c.parts);
    if (sim > best.sim) best = { c, sim };
  }
  return best;
}

/** 味の釣り合い（0〜1）: 甘さと酸っぱさ・苦さ、強さが、その作りにちょうどよいか */
export function barBalance(f: BarFlavor, abv: number, style: BarStyle): number {
  const [sweet, sour, bitter, , , rich, spice] = f;
  const sharp = sour * 1.05 + bitter * 0.35 + spice * 0.15;
  // こくのある甘い酒は甘くてよい。強い酒は、少しの甘さで足りる
  const wantLo = sharp * 0.35;
  const wantHi = 2.6 + sharp * 1.15 + rich * 0.55;
  const sweetOk = inside(sweet, Math.max(0, wantLo - 0.4 - abv * 4), wantHi, 2.6);
  const sourOk = inside(sour, 0, 2.9, 2.2);
  const bitterOk = inside(bitter, 0, 4.6, 2.6);
  const range: Record<BarStyle, [number, number]> = { short: [0.13, 0.4], rocks: [0.12, 0.42], long: [0.035, 0.26], sparkle: [0.06, 0.2], tropical: [0.06, 0.32] };
  const [lo, hi] = range[style];
  const strong = inside(abv, lo, hi, style === 'short' || style === 'rocks' ? 0.11 : 0.075);
  return sweetOk * 0.42 + sourOk * 0.18 + bitterOk * 0.12 + strong * 0.28;
}

/** 組み合わせの点（0〜1）: 相性・釣り合い・まとまり。定番に近い配合は、それだけで高い */
export function comboScore(parts: readonly (readonly [string, number])[], tech: BarTech, ice: string, style: BarStyle): { v: number; harmony: number; balance: number; like: { id: string; sim: number } } {
  const { c, sim } = nearestClassic(parts);
  const like = { id: c.id, sim: Math.round(sim * 1000) / 1000 };
  const m = barMix(parts, tech, ice);
  if (parts.length === 0) return { v: 0, harmony: 0, balance: 0, like };
  const total = parts.reduce((s, [, q]) => s + q, 0);
  // 相性: 組ごとに、少ないほうの量の重さで（少しでも効く材料があるので、平方根でならす）
  let ws = 0;
  let as = 0;
  let worst = 1;
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const w = Math.sqrt((Math.min(parts[i]![1], parts[j]![1]) / total) * 2);
      const a = barAffinity(parts[i]![0], parts[j]![0]);
      ws += w;
      as += a * w;
      worst = Math.min(worst, a);
    }
  }
  // 1 種類だけ（ストレート）は、合わせる相手がいない
  let harmony = parts.length < 2 ? 0.35 : clamp01((as / ws - 0.12) / 0.62);
  if (worst < -0.3) harmony *= 1 + worst * 0.75;
  const balance = barBalance(m.flavor, m.abv, style);
  // まとまり: 2〜5 種類・酒が入っている・主役がいる
  const n = parts.length;
  const count = n === 1 ? 0.25 : n === 2 ? 0.7 : n <= 4 ? 1 : n === 5 ? 0.9 : n === 6 ? 0.78 : 0.68;
  const lead = Math.max(...parts.map(([, q]) => q)) / total;
  const boozy = m.grams >= 5 ? 1 : m.grams / 5;
  const unity = count * (0.6 + 0.4 * inside(lead, 0.27, 0.86, 0.2)) * boozy;
  let v = harmony * 0.42 + balance ** 1.6 * 0.36 + unity * 0.22;
  if (worst < -0.3) v *= 1 + worst * 0.35;
  // 酒の入っていない 1 杯は、カクテルとは呼べない
  v *= 0.5 + 0.5 * boozy;
  // 定番の配合を知っていて、そのとおりに作れた
  if (sim > 0.8) v = Math.max(v, 0.84 + 0.16 * clamp01((sim - 0.8) / 0.165));
  return { v: clamp01(v), harmony, balance, like };
}

// ───────────────────────── 分量・技術・温度・見た目・提供 ─────────────────────────

/** 材料に合う技法（0〜1）: 泡は振れない、乳・卵・果汁は振るかミキサー、酒だけなら混ぜる */
export function techFit(tech: BarTech, parts: readonly (readonly [string, number])[], ml: number): number {
  const liq = parts.map(([id, q]) => ({ m: barLiquid(id)!, q })).filter((x) => x.m);
  const total = Math.max(1, liq.reduce((s, x) => s + x.q, 0));
  const share = (f: (x: (typeof liq)[number]) => boolean) => liq.reduce((s, x) => s + (f(x) ? x.q : 0), 0) / total;
  const fizz = share((x) => !!x.m.fizz);
  const thick = share((x) => x.m.cloud >= 0.55);
  const juice = share((x) => x.m.cat === 'juice');
  if (fizz > 0) return tech === 'build' ? 1 : tech === 'stir' ? 0.45 : 0;
  if (thick >= 0.15) return tech === 'shake' ? 1 : tech === 'blend' ? 1 : tech === 'build' ? (ml >= 110 ? 1 : 0.45) : 0.35;
  if (juice >= 0.06) return tech === 'shake' ? 1 : tech === 'blend' ? 0.8 : tech === 'build' ? (ml >= 100 ? 1 : 0.6) : 0.5;
  // 酒とシロップだけ
  return tech === 'stir' ? 1 : tech === 'build' ? 0.85 : tech === 'shake' ? 0.72 : 0.3;
}

/** 混ぜる手の点（0〜1）: 間隔のそろい方と、ちょうどよい長さ */
export function mixQuality(r: Pick<CraftRecord, 'seed' | 'tech' | 'parts' | 'beats'>): { rhythm: number; length: number } {
  const t = mixTarget(r.seed, r.tech, r.parts);
  const sec = mixSec(r.beats);
  const length = closeness(Math.abs(sec - t.sec) / t.sec, 0.03, 0.36);
  if (t.beat === 0) return { rhythm: length, length };
  const gaps = r.beats.slice(1).map((b, i) => b - r.beats[i]!);
  if (gaps.length === 0) return { rhythm: 0, length: 0 };
  // 目当ての間隔からのずれ（全体の速さ）と、手のばらつき
  const mean = gaps.reduce((s, g) => s + g, 0) / gaps.length;
  const jitter = gaps.reduce((s, g) => s + Math.abs(g - mean), 0) / gaps.length / mean;
  const pace = Math.abs(mean - t.beat) / t.beat;
  return { rhythm: closeness(jitter, 0.04, 0.26) * 0.55 + closeness(pace, 0.03, 0.26) * 0.45, length };
}

const TEMP_RANGE: Record<BarStyle, readonly [number, number]> = { short: [-6, -1], rocks: [-4, 2.5], long: [-1.5, 4], sparkle: [3, 8], tropical: [-7, 1] };
const ICE_FIT: Record<BarStyle, Record<string, number>> = {
  short: { none: 1, cube: 0.3, crushed: 0.3, rock: 0.4, sphere: 0.4 },
  rocks: { none: 0.4, cube: 0.8, crushed: 0.7, rock: 1, sphere: 1 },
  long: { none: 0.35, cube: 1, crushed: 0.95, rock: 0.75, sphere: 0.75 },
  sparkle: { none: 1, cube: 0.55, crushed: 0.3, rock: 0.5, sphere: 0.5 },
  tropical: { none: 0.5, cube: 0.9, crushed: 1, rock: 0.6, sphere: 0.6 },
};

/** 色の美しさ（0〜1）: 鮮やか・澄んでいる・なめらかな白・深い黒は美しい。混ぜすぎてくすんだ色は美しくない */
export function colorBeauty(color: string, cloud: number): number {
  const n = parseInt(color.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(...c);
  const min = Math.min(...c);
  const light = (max + min) / 2;
  const chroma = max - min;
  const vivid = clamp01((chroma - 0.1) / 0.36);
  const clear = cloud < 0.2 ? clamp01((light - 0.62) / 0.22) : 0;
  const creamy = cloud >= 0.45 ? clamp01((light - 0.42) / 0.2) : 0;
  const deep = clamp01((0.26 - light) / 0.12);
  const amber = cloud < 0.35 && c[0]! > c[1]! && c[1]! > c[2]! ? clamp01((chroma - 0.1) / 0.25) : 0;
  return Math.max(vivid, clear, creamy, deep, amber, 0.3);
}

/** 飾りが味と作りに合うか（0〜1） */
function garnishFit(ids: readonly string[], res: CraftResult, like: { id: string; sim: number } | null): number {
  const classic = like && like.sim > 0.8 ? BAR_CLASSICS.find((c) => c.id === like.id) : undefined;
  if (ids.length === 0) return classic && classic.garnish.length === 0 ? 1 : res.style === 'sparkle' || res.style === 'rocks' ? 0.75 : 0.45;
  const f = res.flavor;
  const top = Math.max(1, ...f);
  const KEYS = ['sweet', 'sour', 'bitter', 'fruit', 'herb', 'rich', 'spice', 'fresh'] as const;
  const at = (k: string) => (f[KEYS.indexOf(k as (typeof KEYS)[number])] ?? 0) / top;
  const each = ids.map((id) => {
    if (classic?.garnish.includes(id)) return 1;
    const g = barGarnish(id)!;
    const likes = Math.max(...g.likes.map(at));
    const hates = g.hates ? Math.max(...g.hates.map(at)) : 0;
    const st = g.styles && !g.styles.includes(res.style) ? 0.25 : 0;
    return clamp01(0.3 + likes * 0.85 - Math.max(0, hates - 0.4) * 1.1 - st);
  });
  return each.reduce((s, v) => s + v, 0) / each.length;
}

/** 置いた所・縁を回した長さの正確さ（0〜1） */
function placeQuality(r: CraftRecord): number {
  if (r.deco.length === 0) return 1;
  const want = rimTarget(r.seed);
  return r.deco.reduce((s, [id, x, y]) => s + (barGarnish(id)?.rim ? closeness(Math.abs(x - want) / want, 0.02, 0.32) : closeness(Math.hypot(x, y) / 1000, 0.05, 0.5)), 0) / r.deco.length;
}

/** 採点（同じ記録からは、いつも同じ点） */
export function scoreCraft(r: CraftRecord): BarScore {
  const res = craftResult(r);
  const made = res.ml > 0;
  const combo = comboScore(res.parts, r.tech, r.ice, res.style);

  // 分量: 狙った量にどれだけ近く注げたか（16）＋ グラスにちょうどよい量か（4）
  const errs = r.parts.map(([, plan], i) => {
    const got = res.parts.find(([id]) => id === r.parts[i]![0])?.[1] ?? 0;
    // 少ない量は 0.4ml までのずれを数えない
    return closeness(Math.max(0, Math.abs(got - plan) - 0.4) / plan, 0.01, 0.19);
  });
  const pour = errs.length > 0 ? errs.reduce((s, v) => s + v, 0) / errs.length : 0;
  // 氷入りの短い酒は、氷のぶん液が少なくてよい
  const fillOk = inside(res.fill, r.ice === 'none' ? 0.42 : res.style === 'rocks' ? 0.23 : 0.36, r.ice === 'none' ? 0.95 : 0.82, 0.25);
  const amount = made ? pour * 16 + fillOk * 4 : 0;

  // 技術: 技法の選び方（5）・手の間隔（6）・長さ（6）・一息で注げたか（3）。混ぜない作りは、注ぎ方が 15
  const classic = combo.like.sim > 0.8 ? BAR_CLASSICS.find((c) => c.id === combo.like.id) : undefined;
  const fit = classic?.tech === r.tech ? 1 : techFit(r.tech, res.parts, res.ml);
  const smooth = r.holds.length > 0 ? r.holds.reduce((s, h) => s + clamp01(1 - (h.length / 2 - 1) * 0.3), 0) / r.holds.length : 0;
  let skill = 0;
  let mix = { rhythm: 1, length: 1 };
  if (needsMix(r.tech, r.parts)) {
    mix = mixQuality(r);
    skill = fit * 5 + (mix.rhythm * 6 + mix.length * 6) * (0.4 + 0.6 * fit) + smooth * 3;
  } else skill = fit * 5 + smooth * 5 + pour * 10;
  if (!made) skill = 0;

  // 氷と温度: 作りに合う氷（3）・グラスの冷やし方（3）・出したときの温度（4）
  const want = chillTarget(r.seed);
  const chill = closeness(Math.abs(r.chill - want) / want, 0.02, 0.32);
  const [lo, hi] = TEMP_RANGE[res.style];
  const tempOk = inside(res.temp, lo, hi, 7);
  const iceFit = classic?.ice === r.ice ? 1 : (ICE_FIT[res.style][r.ice] ?? 0);
  const ice = made ? iceFit * 3 + chill * 3 + tempOk * 4 : 0;

  // 見た目: グラスの形（4）・飾りの選び方（4）・飾りの置き方（4）・色（3）
  const glass = barGlass(r.glass);
  const glassOk = classic?.glass === r.glass ? 1 : glass?.styles.includes(res.style) ? 1 : (res.style === 'rocks' && r.glass === 'coupe') || (res.style === 'long' && r.glass === 'rocks') ? 0.6 : 0.25;
  const garn = garnishFit(r.deco.map(([id]) => id), res, combo.like);
  const place = placeQuality(r);
  const color = colorBeauty(res.color, res.cloud);
  const spill = res.fill > 1 ? 0.5 : 1;
  const look = made ? (glassOk * 4 + garn * 4 + place * (0.35 + 0.65 * garn) * 4 + color * 3) * spill : 0;

  // 提供: コースターに止まったか（7）・手早さ（3）
  const off = Math.abs(servePower(r.serve) - serveTarget(r.seed));
  const slide = r.serve > 0 ? closeness(off, 0.01, 0.19) : 0;
  const quick = inside(r.wait, 0, 45, 75);
  const serve = made ? slide * 7 + quick * 3 : 0;

  const raw: Record<BarScorePart, number> = { combo: combo.v * 25, amount, skill, ice, look, serve };
  const parts = Object.fromEntries((Object.keys(BAR_SCORE_MAX) as BarScorePart[]).map((k) => [k, Math.round(Math.min(BAR_SCORE_MAX[k], Math.max(0, raw[k])) * 100) / 100])) as Record<BarScorePart, number>;
  const total = Math.round((Object.keys(parts) as BarScorePart[]).reduce((s, k) => s + parts[k], 0) * 100) / 100;

  // 助言: 失った点がいちばん多い所
  const lost: [number, () => string][] = [
    [Math.min((1 - combo.harmony) * 10.5, (1 - combo.v) * 25), () => clashTip(res.parts)],
    [Math.min((1 - combo.balance) * 11, (1 - combo.v) * 25), () => balanceTip(res)],
    [(1 - pour) * 16, () => '注ぐ量が線からずれました。離しても少し垂れるので、早めに止めましょう'],
    [(1 - fillOk) * 4, () => res.fill > 0.9 ? 'グラスに対して量が多すぎます' : 'グラスに対して量が少なめです'],
    [(1 - fit) * 12, () => techTip(res.parts)],
    [(1 - mix.rhythm) * 6, () => '混ぜる手の間隔をそろえましょう'],
    [(1 - mix.length) * 6, () => mixSec(r.beats) < mixTarget(r.seed, r.tech, r.parts).sec ? 'もう少し長く混ぜましょう' : '混ぜすぎて、水っぽくなりました'],
    [(1 - chill) * 3, () => r.chill < want ? 'グラスをもう少し冷やしましょう' : 'グラスを冷やしすぎて、水滴が付きました'],
    [(1 - iceFit) * 3 + (1 - tempOk) * 4, () => '氷の種類と温度が、この酒に合っていません'],
    [(1 - glassOk) * 4, () => 'この酒には、別の形のグラスが似合います'],
    [(1 - garn) * 4, () => r.deco.length === 0 ? '飾りを添えると、もっと映えます' : '飾りが味に合っていません'],
    [(1 - place) * 4, () => '飾りは、光っている所へ丁寧に置きましょう'],
    [(1 - slide) * 7, () => 'グラスがコースターの真ん中に止まるように、離す間を計りましょう'],
    [(1 - quick) * 3, () => '作り終えたら、冷たいうちにお出ししましょう'],
  ];
  const [most, tip] = lost.reduce((a, b) => (b[0] > a[0] ? b : a));
  return { total, rank: barRank(total), parts, tip: !made ? '何も注がれていません' : most < 0.4 ? '言うことはありません。お見事です' : tip(), like: combo.like.sim > 0.8 ? combo.like : null };
}

function clashTip(parts: readonly (readonly [string, number])[]): string {
  let worst: readonly [number, string, string] = [2, '', ''];
  parts.forEach(([a], i) => parts.slice(i + 1).forEach(([b]) => {
    const v = barAffinity(a, b);
    if (v < worst[0]) worst = [v, a, b];
  }));
  if (parts.length < 2) return '1 種類だけでは、少し寂しい味です。合う相手を足しましょう';
  const [v, a, b] = worst;
  if (v < 0.05) return `${barLiquid(a)!.name}と${barLiquid(b)!.name}は、合いません`;
  return `${barLiquid(a)!.name}と${barLiquid(b)!.name}の間を取り持つ材料があると、もっとまとまります`;
}
function balanceTip(r: CraftResult): string {
  const [sweet, sour, bitter] = r.flavor;
  if (r.grams < 5) return '酒がほとんど入っていません';
  if (sour > 2.9) return '酸っぱすぎます。甘い物で釣り合いを取りましょう';
  if (bitter > 4.6) return '苦すぎます。甘い物か果汁を足しましょう';
  if (sweet > 2.6 + sour * 1.05) return '甘すぎます。柑橘か、すっきりした物を足しましょう';
  return r.abv > 0.3 ? '酒が強すぎます' : '味の芯が弱めです。酒か酸味を足しましょう';
}
function techTip(parts: readonly (readonly [string, number])[]): string {
  if (parts.some(([id]) => barLiquid(id)?.fizz)) return '炭酸は振ると泡が消えます。グラスの中で作りましょう（ビルド）';
  if (parts.some(([id]) => (barLiquid(id)?.cloud ?? 0) >= 0.55)) return 'とろみのある材料は、振るかミキサーで混ぜましょう';
  return parts.some(([id]) => barLiquid(id)?.cat === 'juice') ? '果汁の入る酒は、振って空気をふくませましょう（シェイク）' : '酒だけの一杯は、静かに混ぜると澄みます（ステア）';
}

/** 定番を、手本どおり・手つきも完ぺきに作った記録（試験・お手本の表示に使う） */
export function perfectRecord(c: Pick<BarClassic, 'parts' | 'tech' | 'ice' | 'glass' | 'garnish'>, seed: number): CraftRecord {
  const parts = c.parts.map(([id, ml]) => [id, ml] as [string, number]);
  const t = mixTarget(seed, c.tech, parts);
  const n = t.beat > 0 ? Math.round((t.sec * 1000) / t.beat) : 1;
  const step = t.beat > 0 ? Math.round(t.beat) : Math.round(t.sec * 1000);
  const p = serveTarget(seed);
  return {
    seed,
    tech: c.tech,
    parts,
    holds: parts.map(([, ml], i) => [0, holdForMl(seed, i, ml)]),
    beats: needsMix(c.tech, parts) ? Array.from({ length: n + 1 }, (_, i) => i * step) : [],
    glass: c.glass,
    ice: c.ice,
    chill: Math.round(chillTarget(seed)),
    deco: c.garnish.map((id) => [id, barGarnish(id)!.rim ? Math.round(rimTarget(seed)) : 0, 0]),
    serve: Math.round(p * 1100),
    wait: 20,
  };
}
