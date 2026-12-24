// 地下のバーの決まり（docs/BAR_PLAN.md。2026-12-24）: 1 杯の中身（量・度数・色）と、酔い・倒れるの計算。
// 端末とサーバーで同じ計算をする。酔いは「しらふに戻るまでの残り時間」だけを持てば、今の強さが決まる（1 分に 8g ずつ抜ける）

import { BAR_CLASSICS, barClassic, barGarnish, barGlass, barIce, barLiquid, BAR_GLASSES, BAR_ICES, BAR_GARNISHES, type BarClassic, type BarFlavor, type BarMood, type BarTech } from './bar-data';
import type { Vec2 } from '../types';
import { UG_MAP, ugLevelOf } from './map';

export const BAR = {
  /** 1 杯の値段（オーナーの指示書） */
  price: 30_000,
  /** 1 杯の口数 */
  sips: 3,
  /** アルコールの重さ（g/ml） */
  ethanol: 0.789,
  /** 1 分に抜ける量（g）。ふつうの 1 杯（約 16g）で約 2 分（オーナーの決定） */
  gramsPerMin: 8,
  /** これを超える口で倒れる（g） */
  limit: 90,
  /** 体に残る量の上限（g。30 分） */
  maxLevel: 240,
  /** 倒れる時間（秒）。限界を超えた量で 30〜90 秒（オーナーの決定） */
  downMinSec: 30,
  downMaxSec: 90,
  /** 限界をこれだけ超えると、いちばん長く倒れる（g） */
  downSpan: 40,
  /** VIP のラウンジのシャンパン: 1 口の量（g）と、飲み終えてから次のグラスが来るまで（ms） */
  champSip: 3,
  champRefillMs: 90_000,
  /** 注文したグラスを持っていられる時間（ms） */
  holdMs: 15 * 60_000,
  /** 同じ人の次の注文まで（ms）。画面で作る時間（2.6 秒）より短いので、ふつうに頼む人は待たない。機械で続けて頼まれても書き込みを増やさない */
  orderGapMs: 2000,
} as const;

/** 風味の足し合わせ・色・度数（混ざった 1 杯） */
export interface BarMix {
  /** 氷が溶けた分もふくむ量（ml） */
  ml: number;
  /** 純アルコールの量（g） */
  grams: number;
  /** 出来上がりの度数（0〜1） */
  abv: number;
  color: string;
  cloud: number;
  flavor: BarFlavor;
  fizz: boolean;
}

/** 混ぜ方・氷で薄まる割合 */
export function barDilution(tech: BarTech, iceId: string): number {
  const base = tech === 'shake' ? 0.24 : tech === 'stir' ? 0.17 : tech === 'blend' ? 0.3 : 0.02;
  return base + (barIce(iceId)?.melt ?? 0) * 0.05;
}

const hex2 = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

/** 材料（id と ml）を混ぜる。知らない材料・0 以下の量は数えない */
export function barMix(parts: readonly (readonly [string, number])[], tech: BarTech, iceId: string): BarMix {
  let ml = 0;
  let alc = 0;
  let tint = 0;
  let cloud = 0;
  let fizz = false;
  const rgb = [0, 0, 0];
  const f = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const [id, q] of parts) {
    const m = barLiquid(id);
    if (!m || !(q > 0)) continue;
    ml += q;
    alc += q * m.abv;
    cloud += q * m.cloud;
    if (m.fizz) fizz = true;
    const w = q * m.tint;
    tint += w;
    const c = parseInt(m.color.slice(1), 16);
    rgb[0]! += ((c >> 16) & 255) * w;
    rgb[1]! += ((c >> 8) & 255) * w;
    rgb[2]! += (c & 255) * w;
    m.f.forEach((v, i) => (f[i]! += v * q));
  }
  if (ml === 0) return { ml: 0, grams: 0, abv: 0, color: '#ffffff', cloud: 0, flavor: [0, 0, 0, 0, 0, 0, 0, 0], fizz: false };
  const total = ml * (1 + barDilution(tech, iceId));
  // 色の付いた材料が少ないほど、水の色（ほとんど透明の白）に近づく
  const clear = ml * 0.03;
  const col = rgb.map((v, i) => (v + [250, 252, 252][i]! * clear) / (tint + clear));
  return {
    ml: total,
    grams: alc * BAR.ethanol,
    abv: alc / total,
    color: `#${hex2(col[0]!)}${hex2(col[1]!)}${hex2(col[2]!)}`,
    cloud: Math.min(1, (cloud / ml) * 1.25),
    flavor: f.map((v) => v / ml) as unknown as BarFlavor,
    fizz: fizz && tech !== 'blend',
  };
}

/** 1 杯の強さの印（1〜5）。ふつうの 1 杯が 2、濃い酒は 4〜5 */
export function barStrength(grams: number): number {
  return grams < 11 ? 1 : grams < 18 ? 2 : grams < 27 ? 3 : grams < 36 ? 4 : 5;
}

// ───────────────────────── グラスの見た目（ほかの人にも配る短い文字） ─────────────────────────

export interface BarLook {
  glass: string;
  color: string;
  cloud: number;
  ice: string;
  garnish: string[];
  fizz: boolean;
}

/** 見た目を短い文字に（グラスの番号.色.濁り.氷の番号.炭酸.飾りの番号…） */
export function encodeLook(l: BarLook): string {
  const g = BAR_GLASSES.findIndex((x) => x.id === l.glass);
  const i = BAR_ICES.findIndex((x) => x.id === l.ice);
  const t = l.garnish.map((id) => BAR_GARNISHES.findIndex((x) => x.id === id)).filter((n) => n >= 0);
  return [Math.max(0, g), l.color.slice(1), Math.round(l.cloud * 9), Math.max(0, i), l.fizz ? 1 : 0, ...t].join('.');
}

export function decodeLook(s: string): BarLook | null {
  const p = s.split('.');
  const glass = BAR_GLASSES[Number(p[0])];
  const ice = BAR_ICES[Number(p[3])];
  if (p.length < 5 || !glass || !ice || !/^[0-9a-f]{6}$/.test(p[1]!)) return null;
  return {
    glass: glass.id,
    color: `#${p[1]}`,
    cloud: Math.min(1, Math.max(0, Number(p[2]) / 9 || 0)),
    ice: ice.id,
    fizz: p[4] === '1',
    garnish: p.slice(5).flatMap((n) => (BAR_GARNISHES[Number(n)] ? [BAR_GARNISHES[Number(n)]!.id] : [])),
  };
}

/** 出された 1 杯（注文の答え） */
export interface BarDrink {
  name: string;
  en: string;
  /** バーテンダーの一言・作品の説明 */
  say: string;
  look: string;
  grams: number;
  ml: number;
  abv: number;
}

export function classicDrink(c: BarClassic): BarDrink {
  const m = barMix(c.parts, c.tech, c.ice);
  return {
    name: c.name,
    en: c.en,
    say: c.say,
    look: encodeLook({ glass: c.glass, color: m.color, cloud: m.cloud, ice: c.ice, garnish: [...c.garnish], fizz: m.fizz }),
    grams: Math.round(m.grams * 10) / 10,
    ml: Math.round(m.ml),
    abv: Math.round(m.abv * 1000) / 1000,
  };
}

/** おまかせで出す酒を選ぶ（気分が無ければ、強い酒のほかから。前と同じ物は続けて出さない）。r は 0〜1 */
export function pickClassic(mood: BarMood | null, r: number, last?: string): BarClassic {
  const all = BAR_CLASSICS.filter((c) => (mood ? c.mood === mood : c.mood !== 'strong'));
  const list = all.filter((c) => c.id !== last && c.name !== last);
  const from = list.length > 0 ? list : all;
  return from[Math.min(from.length - 1, Math.max(0, Math.floor(r * from.length)))]!;
}

/** 表の間違い（材料・氷・グラス・飾りの id が本当にあるか）。試験で使う */
export function barDataProblems(): string[] {
  const out: string[] = [];
  for (const c of BAR_CLASSICS) {
    for (const [id, ml] of c.parts) if (!barLiquid(id) || !(ml > 0)) out.push(`${c.id}: 材料 ${id}`);
    if (!barIce(c.ice)) out.push(`${c.id}: 氷 ${c.ice}`);
    const g = barGlass(c.glass);
    if (!g) out.push(`${c.id}: グラス ${c.glass}`);
    else if (barMix(c.parts, c.tech, c.ice).ml > g.ml) out.push(`${c.id}: ${g.name}（${g.ml}ml）に入りきらない`);
    for (const x of c.garnish) if (!barGarnish(x)) out.push(`${c.id}: 飾り ${x}`);
    if (barClassic(c.id) !== c) out.push(`${c.id}: id が重なっている`);
  }
  return out;
}

// ───────────────────────── 酔い ─────────────────────────

/** 酔いの様子（時刻は、数えている側の時計の ms。0 = しらふ・倒れていない） */
export interface DrunkState {
  /** しらふに戻る時刻 */
  soberAt: number;
  /** 起き上がる時刻 */
  downUntil: number;
}

/** 体に残っている量（g） */
export function drunkLevel(s: DrunkState | null | undefined, now: number): number {
  return s ? (Math.max(0, s.soberAt - now) / 60_000) * BAR.gramsPerMin : 0;
}

/** 酔いの強さ（0 = しらふ、1 = 倒れる手前。限界を超えても 1.25 まで） */
export function drunkPower(level: number): number {
  return Math.min(1.25, Math.max(0, level / BAR.limit));
}

export type DrunkStage = 'sober' | 'tipsy' | 'drunk' | 'wasted';
export const DRUNK_STAGE: Record<DrunkStage, { name: string; icon: string }> = {
  sober: { name: 'しらふ', icon: '🙂' },
  tipsy: { name: 'ほろ酔い', icon: '😊' },
  drunk: { name: '酔っている', icon: '🥴' },
  wasted: { name: '泥酔', icon: '😵' },
};
export function drunkStage(level: number): DrunkStage {
  const p = drunkPower(level);
  return p <= 0.01 ? 'sober' : p < 0.36 ? 'tipsy' : p < 0.72 ? 'drunk' : 'wasted';
}

export const isDown = (s: DrunkState | null | undefined, now: number): boolean => !!s && s.downUntil > now;

/** 倒れる時間（ms）。限界を超えた量で 30〜90 秒 */
export function downMs(level: number): number {
  const over = Math.min(1, Math.max(0, level - BAR.limit) / BAR.downSpan);
  return Math.round((BAR.downMinSec + (BAR.downMaxSec - BAR.downMinSec) * over) * 1000);
}

/** 飲む: 残っている量に足す。限界を超えたら倒れる（fell = この口で倒れた） */
export function drink(s: DrunkState | null | undefined, grams: number, now: number): DrunkState & { fell: boolean } {
  const level = Math.min(BAR.maxLevel, drunkLevel(s, now) + Math.max(0, grams));
  const fell = grams > 0 && level > BAR.limit && !isDown(s, now);
  return {
    soberAt: level > 0 ? now + Math.round((level / BAR.gramsPerMin) * 60_000) : 0,
    downUntil: fell ? now + downMs(level) : isDown(s, now) ? s!.downUntil : 0,
    fell,
  };
}

// ───────────────────────── 場所 ─────────────────────────

/** 注文できる近さか（地下 1 階の中央のバー・地下 2 階の北のバー）。端末の手の届く距離は 1.2m、サーバーは slack だけ甘く見る */
export const BAR_REACH = 1.2;
export function ugNearBar(p: Vec2, slack = 0): 1 | 2 | null {
  const lv = ugLevelOf(p);
  const r = lv === 2 ? UG_MAP.grand.bar : UG_MAP.bar.counter;
  const dx = Math.max(r.x0 - p.x, 0, p.x - r.x1);
  const dz = Math.max(r.z0 - p.z, 0, p.z - r.z1);
  return Math.hypot(dx, dz) <= BAR_REACH + slack ? lv : null;
}

/** バーの操作 */
export type BarOp =
  /** おまかせ注文（気分。null は何でも） */
  | { k: 'order'; mood: BarMood | null }
  /** 1 口飲む（all: 残りを飲み干す） */
  | { k: 'sip'; all?: boolean }
  /** グラスを置く（残りは捨てる） */
  | { k: 'put' };

/** バーの操作の答え */
export interface BarRes {
  drink?: BarDrink;
  /** グラスの残りの口数 */
  left?: number;
  /** この口で倒れた */
  fell?: boolean;
}

export function parseBarOp(v: unknown): BarOp | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  if (o.k === 'order') return o.mood === null || o.mood === 'fresh' || o.mood === 'sweet' || o.mood === 'dry' || o.mood === 'strong' ? { k: 'order', mood: o.mood } : null;
  if (o.k === 'sip') return o.all === undefined || typeof o.all === 'boolean' ? { k: 'sip', ...(o.all === true ? { all: true } : {}) } : null;
  if (o.k === 'put') return { k: 'put' };
  return null;
}
