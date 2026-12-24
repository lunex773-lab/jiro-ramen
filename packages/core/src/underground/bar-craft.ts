// 自分で作るカクテル（docs/BAR_PLAN.md。2026-12-24 の 2 回目）: 制作の工程・手つきの記録・記録から出来上がりを決める計算。
// 端末は手の動き（瓶の傾き・振った回・回した回・はじいた速さ）の記録だけを送る。注がれた量・こぼれた量・温度・グラスの止まった位置は、
// 端末もサーバーもこの同じ計算で決める（端末が「45ml 注いだ」と言っても使わない）。同じ記録からは、いつも同じ 1 杯になる
// 2026-12-24 の改良: 瓶もシェイカーも指の動きどおりに傾く・混ざる。器の容量を超えると、あふれてこぼれる

import { hashString } from '../util';
import { barGarnish, barGlass, barIce, barLiquid, type BarStyle, type BarTech } from './bar-data';
import { barDilution, barMix, encodeLook, type BarMix } from './bar';

/** 手つきの記録の形の番号。形を変えたら上げる（前の形で作っている途中の回は、サーバーが全額返す） */
export const CRAFT_FORM = 2;

export const CRAFT = {
  /** 使える液体の種類・飾りの数 */
  maxParts: 7,
  maxGarnish: 3,
  /** 1 つの材料の量（ml） */
  minMl: 1,
  maxMl: 150,
  /** 液体の合計（ml）。器の容量より多くてもよい（あふれる） */
  maxTotal: 500,
  /** 傾きの記録の数の上限（1 つの材料・注ぎ移す 1 回につき。[時刻, 傾き] の組） */
  maxTilts: 90,
  /** 傾きの記録の間（ms） */
  minTiltMs: 30,
  /** 混ぜる手の記録の数の上限 */
  maxBeats: 200,
  /** 1 つの工程の長さの上限（ms） */
  maxStageMs: 120_000,
  /** 制作の期限（ms）。通信が切れても、この間は続きから（オーナーの決定） */
  keepMs: 10 * 60_000,
  /** 人の手では無理な速さ（ms） */
  minBeatMs: 35,
  /** サーバーの時計で測った長さと、送られてきた長さの食い違いの許し（ms） */
  slackMs: 1500,
} as const;

/** 工程: 材料と技法 → 注ぐ → 混ぜる → グラス → 氷と温度 → グラスへ注ぎ移す → 装飾 → 提供（順番と有無は技法で変わる） */
export type CraftStage = 'mat' | 'glass' | 'ice' | 'pour' | 'mix' | 'strain' | 'deco' | 'serve';

/** 1 つの工程の記録。時刻は、その工程を始めてからの ms（整数） */
export type CraftStep =
  /** 材料と、入れるつもりの量（ml） */
  | { s: 'mat'; tech: BarTech; parts: [string, number][] }
  /** 材料ごとの、瓶の傾きの記録（[時刻, 傾き 0〜20, 時刻, 傾き, …]。次の記録まで同じ傾き。最後は 0 に戻す。材料ごとに 0 から） */
  | { s: 'pour'; h: number[][] }
  /** 混ぜる手の記録。b = 振りの折り返し・4 分の 1 周ごとの時刻、a = そのときの振り幅・回す大きさ（100 = ちょうどよい）。ミキサーは [押, 離] だけ */
  | { s: 'mix'; b: number[]; a: number[] }
  | { s: 'glass'; glass: string }
  /** 氷の種類と、グラスを冷やした長さ（ms） */
  | { s: 'ice'; ice: string; chill: number }
  /** 飾り: [id, 置いた所のずれ x, y]（1000 = グラスの半径 1 つ分）。縁の塩・砂糖は [id, 回した長さ ms, 0] */
  | { s: 'deco'; g: [string, number, number][] }
  /** シェイカーなどからグラスへ注ぎ移す: 傾きの記録（pour と同じ形） */
  | { s: 'strain'; h: number[] }
  /** グラスをはじいて出す: 手を離す手前の動き（[時刻, 進んだ距離 mm, …]。最後が離したとき） */
  | { s: 'serve'; p: number[] };

/** 1 杯の制作の記録（採点の入力のすべて。seed は制作ごとにサーバーが決める） */
export interface CraftRecord {
  seed: number;
  tech: BarTech;
  parts: [string, number][];
  tilts: number[][];
  beats: number[];
  sizes: number[];
  glass: string;
  ice: string;
  chill: number;
  /** 注ぎ移した傾き（ビルドは空） */
  strain: number[];
  deco: [string, number, number][];
  serve: number[];
  /** 混ぜ終わって（混ぜない作りなら注ぎ終わって）から出すまでの秒数。サーバーの時計で測る */
  wait: number;
}

/** 混ぜる工程が要るか（泡の酒だけを注ぐ 1 杯は混ぜない。混ぜると泡が消える） */
export function needsMix(tech: BarTech, parts: readonly (readonly [string, number])[]): boolean {
  if (tech !== 'build') return true;
  const total = parts.reduce((s, [, ml]) => s + ml, 0);
  const wine = parts.reduce((s, [id, ml]) => s + (id === 'sparkling' ? ml : 0), 0);
  return parts.length > 1 && wine < total * 0.6;
}

/** 技法ごとの工程の順番 */
export function craftOrder(tech: BarTech, parts: readonly (readonly [string, number])[]): CraftStage[] {
  const mix: CraftStage[] = needsMix(tech, parts) ? ['mix'] : [];
  return tech === 'build' ? ['mat', 'glass', 'ice', 'pour', ...mix, 'deco', 'serve'] : ['mat', 'pour', ...mix, 'glass', 'ice', 'strain', 'deco', 'serve'];
}

/** 制作ごとの目当て（種から決まる 0〜1 の数）。どの材料・工程かで別の数になる */
export function craftRoll(seed: number, tag: string): number {
  // よく混ぜる（最後の 1 文字だけ違うときも、まったく別の数になるように）
  let h = hashString(`${seed >>> 0}:${tag}`);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ───────────────────────── 傾ける・注ぐ ─────────────────────────

/** 傾きの目もり（0 = 立てている、20 = 傾けきった） */
export const TILT_MAX = 20;
/** ここまでの傾きでは、まだ出ない */
export const TILT_LIP = 5;
/** 傾きごとの出る勢い（0〜1）: 少しなら糸のように、傾けきると太く */
export function tiltFlow(v: number): number {
  return v <= TILT_LIP ? 0 : Math.min(1, (v - TILT_LIP) / (TILT_MAX - TILT_LIP)) ** 1.6;
}
/** 時刻 t（ms）までに出た量（傾けきって 1 秒 = 1） */
export function flowAt(h: readonly number[], t: number = Infinity): number {
  let sum = 0;
  for (let i = 0; i < h.length; i += 2) {
    const from = h[i]!;
    const to = Math.min(t, h[i + 2] ?? (t === Infinity ? from : t));
    if (to > from) sum += (tiltFlow(h[i + 1]!) * (to - from)) / 1000;
  }
  return sum;
}

/** 瓶を傾けきったときに 1 秒に出る量（ml）。瓶ごと・制作ごとに少し違う（目で見て加減する） */
export function pourRate(seed: number, i: number, plan: number): number {
  return Math.max(0.8, plan / (1.5 + craftRoll(seed, `pour${i}`) * 0.6));
}
/** 瓶から出た量（ml）。計量グラスに入りきらない分もふくむ */
export function pouredMl(seed: number, i: number, plan: number, h: readonly number[], t?: number): number {
  return flowAt(h, t) * pourRate(seed, i, plan);
}

/** 計量グラスの縁までの量（狙いの線を 1 として）。これを超えると、あふれる */
export const MEASURE_ROOM = 1.55;
/** 混ぜる器の容量（ml） */
export const VESSEL_ML: Record<Exclude<BarTech, 'build'>, number> = { shake: 350, stir: 400, blend: 480 };
export const VESSEL_NAME: Record<Exclude<BarTech, 'build'>, string> = { shake: 'シェイカー', stir: 'ミキシンググラス', blend: 'ミキサー' };
/** 氷がグラスの中で場所を取る割合 */
export const ICE_ROOM: Record<string, number> = { none: 0, cube: 0.2, crushed: 0.28, rock: 0.2, sphere: 0.16 };

/** 氷を入れたグラスに、あと入る量（ml） */
export const glassRoom = (glass: string, ice: string): number => (barGlass(glass)?.ml ?? 200) * (1 - (ICE_ROOM[ice] ?? 0));
/** 液の面の高さ（0〜1。1 = 縁）。氷のぶん持ち上がる */
export function glassLevel(glass: string, ice: string, ml: number): number {
  if (ml <= 0) return 0;
  const cap = barGlass(glass)?.ml ?? 200;
  return Math.min(1, ml / cap + (ICE_ROOM[ice] ?? 0) * Math.min(1, ml / (cap * 0.35)));
}

/** 材料を入れる器の容量（材料の ml で。ビルドはグラスの中で、溶けた氷の分だけ早くいっぱいになる） */
export function potRoom(tech: BarTech, glass: string, ice: string): number {
  return tech === 'build' ? glassRoom(glass, ice) / (1 + barDilution('build', ice)) : VESSEL_ML[tech];
}

export interface PourResult {
  /** 器に残った材料（ml は 0.1 刻み。0 の物もふくむ） */
  parts: [string, number][];
  /** 材料ごとに、計量グラスからこぼれた量・器からあふれた量（ml） */
  over: number[];
  spill: number[];
}
/** 注いだ記録から、器に入った量とこぼれた量。計量グラスが先にあふれ、次に器があふれる（あとから入れた物がこぼれる） */
export function pourResult(r: Pick<CraftRecord, 'seed' | 'tech' | 'parts' | 'tilts' | 'glass' | 'ice'>): PourResult {
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const cap = potRoom(r.tech, r.glass, r.ice);
  let sum = 0;
  const out: PourResult = { parts: [], over: [], spill: [] };
  r.parts.forEach(([id, plan], i) => {
    const ml = pouredMl(r.seed, i, plan, r.tilts[i] ?? []);
    const jig = Math.min(ml, plan * MEASURE_ROOM);
    const kept = Math.min(jig, Math.max(0, cap - sum));
    sum += kept;
    out.parts.push([id, r1(kept)]);
    out.over.push(r1(ml - jig));
    out.spill.push(r1(jig - kept));
  });
  return out;
}
/** 器に入った材料（ml は 0.1 刻み） */
export const pouredParts = (r: Parameters<typeof pourResult>[0]): [string, number][] => pourResult(r).parts;

// ───────────────────────── グラスへ注ぎ移す ─────────────────────────

/** 傾けきったときに 1 秒に出る量（ml）・これより傾けると、勢いがよすぎて縁の外へ飛ぶ・飛ぶ割合 */
export const STRAIN = { rate: 85, wild: 17, miss: 0.3 } as const;

export interface StrainResult {
  /** 器から出た量・グラスに入った量・こぼれた量（ml） */
  out: number;
  glass: number;
  spill: number;
}
/** 注ぎ移した様子。total = 器の中の量（ml）、room = グラスに入る量 */
export function strainAt(h: readonly number[], total: number, room: number, t: number = Infinity): StrainResult {
  let out = 0;
  let glass = 0;
  for (let i = 0; i < h.length; i += 2) {
    const from = h[i]!;
    const to = Math.min(t, h[i + 2] ?? (t === Infinity ? from : t));
    if (to <= from) continue;
    const v = h[i + 1]!;
    const take = Math.min(total - out, (tiltFlow(v) * STRAIN.rate * (to - from)) / 1000);
    out += take;
    glass = Math.min(room, glass + take * (v >= STRAIN.wild ? 1 - STRAIN.miss : 1));
  }
  return { out, glass, spill: out - glass };
}

// ───────────────────────── 手本の動き（試験・目安） ─────────────────────────

/** 傾けて戻す、なめらかな手（peak まで up ms で傾け、hold ms 保ち、同じ速さで戻す） */
export function smoothTilt(hold: number, peak = 14, stepMs = 40): number[] {
  const h: number[] = [];
  let t = 0;
  for (let v = 2; v < peak; v += 2, t += stepMs) h.push(t, v);
  h.push(t, peak);
  t += Math.max(stepMs, Math.round(hold));
  for (let v = peak - 2; v > 0; v -= 2, t += stepMs) h.push(t, v);
  h.push(t, 0);
  return h;
}
/** ちょうど amount（傾けきって 1 秒 = 1）になる手 */
export function tiltFor(amount: number, peak = 14): number[] {
  let lo = 40;
  let hi = 60_000;
  if (flowAt(smoothTilt(lo, peak)) >= amount) return peak > TILT_LIP + 2 ? tiltFor(amount, peak - 1) : smoothTilt(lo, peak);
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (flowAt(smoothTilt(m, peak)) < amount) lo = m;
    else hi = m;
  }
  return smoothTilt(hi, peak);
}
/** 狙いの量をちょうど注ぐ手 */
export const tiltForMl = (seed: number, i: number, plan: number): number[] => tiltFor(plan / pourRate(seed, i, plan));

// ───────────────────────── 混ぜる・冷やす・すべらせる（目当て） ─────────────────────────

export interface MixTarget {
  /** 記録 1 つの間（ms）: 振りは片道、回すのは 4 分の 1 周。ミキサーは 0 */
  beat: number;
  /** ちょうどよい長さ（秒） */
  sec: number;
}

/** 混ぜる目当て: 生クリーム・卵は長く、ビルドはそっと少しだけ */
export function mixTarget(seed: number, tech: BarTech, parts: readonly (readonly [string, number])[]): MixTarget {
  const r = craftRoll(seed, 'mix');
  const has = (...ids: string[]) => parts.some(([id]) => ids.includes(id));
  if (tech === 'shake') return { beat: 190 + r * 60, sec: (has('cream', 'eggwhite', 'irishcream', 'coconut', 'milk') ? 10.5 : 8) + craftRoll(seed, 'mixs') * 1.5 };
  if (tech === 'stir') return { beat: 155 + r * 50, sec: 8.5 + craftRoll(seed, 'mixs') * 2 };
  if (tech === 'build') return { beat: 230 + r * 60, sec: 3.4 + craftRoll(seed, 'mixs') * 0.8 };
  return { beat: 0, sec: 5 + r * 2.2 };
}

/** 混ぜた長さ（秒） */
export const mixSec = (b: readonly number[]): number => (b.length < 2 ? 0 : (b[b.length - 1]! - b[0]!) / 1000);

/** グラスに霜がちょうど縁まで上がる長さ（ms） */
export const chillTarget = (seed: number): number => 2600 + craftRoll(seed, 'chill') * 1800;

/** 縁に塩・砂糖をちょうど 1 周付ける長さ（ms） */
export const rimTarget = (seed: number): number => 1900 + craftRoll(seed, 'rim') * 1200;

/** コースターまでの距離（m） */
export const serveTarget = (seed: number): number => 0.74 + craftRoll(seed, 'serve') * 0.38;
/** はじいて出す: 手を離すまでにグラスを進められる長さ（m）・離れてから進む長さ = 速さ（m/s）× glide・速さの上限・速さを読む長さ（ms） */
export const SERVE = { reach: 0.24, glide: 0.42, vmax: 6, readMs: 110, maxPts: 24 } as const;
/** はじいたグラスが止まる所（手もとからの m）。離す手前 readMs の動きから速さを読む（最小二乗） */
export function serveSlide(p: readonly number[]): { at: number; v: number; stop: number } {
  if (p.length < 2) return { at: 0, v: 0, stop: 0 };
  const end = p[p.length - 2]!;
  const at = p[p.length - 1]! / 1000;
  const pts: [number, number][] = [];
  for (let i = 0; i < p.length; i += 2) if (end - p[i]! <= SERVE.readMs) pts.push([(p[i]! - end) / 1000, p[i + 1]! / 1000]);
  let v = 0;
  if (pts.length >= 2) {
    const mt = pts.reduce((a, [t]) => a + t, 0) / pts.length;
    const mx = pts.reduce((a, [, x]) => a + x, 0) / pts.length;
    const d = pts.reduce((a, [t]) => a + (t - mt) ** 2, 0);
    v = d > 0 ? pts.reduce((a, [t, x]) => a + (t - mt) * (x - mx), 0) / d : 0;
  }
  v = Math.min(SERVE.vmax, Math.max(0, v));
  return { at, v, stop: at + v * SERVE.glide };
}
/** 狙いの所に止まる、はじき方（試験・手本） */
export function serveFor(stop: number): number[] {
  const v = stop / (0.1 + SERVE.glide);
  return [0, 20, 40, 60, 80, 100].flatMap((t) => [t, Math.round(v * t)]);
}

/** 飾りを置く所（グラスの縁の角度。ラジアン） */
export const decoAngle = (seed: number, k: number): number => (craftRoll(seed, `deco${k}`) - 0.5) * 2.2 + (k % 2 === 0 ? 0 : Math.PI * 0.62) * (k === 1 ? 1 : -1);

// ───────────────────────── 出来上がり ─────────────────────────

/** 量・度数・色・風味に、温度と作りの種類を足した物 */
export interface CraftResult extends BarMix {
  parts: [string, number][];
  /** 出したときの温度（℃） */
  temp: number;
  style: BarStyle;
  look: string;
  /** グラスの液の面の高さ（0〜1。氷のぶんもふくむ） */
  fill: number;
  /** こぼした量（ml）と、注いだ量に対する割合 */
  spilt: number;
  waste: number;
}

const TROPICAL = new Set(['pineapple', 'coconut', 'darkrum', 'whiterum', 'lychee', 'whitepeach']);

/** 作りの種類（グラス・温度の手本）。泡の酒 → 強い酒は氷入りか短い酒 → 南国風 → 長い酒 → 氷入り → 短い酒 */
export function barStyleOf(parts: readonly (readonly [string, number])[], ml: number, abv: number, ice: string): BarStyle {
  const share = (f: (id: string) => boolean) => parts.reduce((s, [id, q]) => s + (f(id) ? q : 0), 0) / Math.max(1, parts.reduce((s, [, q]) => s + q, 0));
  if (share((id) => id === 'sparkling') >= 0.5) return 'sparkle';
  const small: BarStyle = ice === 'none' ? 'short' : 'rocks';
  if (abv >= 0.27 && ml < 180) return small;
  if (ml >= 125 && share((id) => id === 'pineapple' || id === 'coconut') >= 0.2 && share((id) => TROPICAL.has(id)) >= 0.45) return 'tropical';
  if (ml >= 125) return 'long';
  return small;
}

/** 出したときの温度（℃）: 混ぜて冷え、グラスと氷で保たれ、待つほどぬるくなる */
export function craftTemp(r: Pick<CraftRecord, 'seed' | 'tech' | 'beats' | 'ice' | 'chill' | 'wait'>, parts: readonly (readonly [string, number])[]): number {
  const ice = barIce(r.ice);
  const cold = ice?.chill ?? 0;
  const sec = mixSec(r.beats);
  // 振る・混ぜる・回すと、氷の温度へ近づく（瓶は 6℃ の棚から出す）
  let t = 6;
  if (r.tech === 'shake') t = -5 + 11 * Math.exp(-sec / 3.2);
  else if (r.tech === 'stir') t = -3 + 9 * Math.exp(-sec / 3.6);
  else if (r.tech === 'blend') t = -6 + 12 * Math.exp(-sec / 2.2);
  else if (cold > 0) t = 6 - 5.5 * cold * (0.75 + 0.25 * Math.min(1, sec / 3));
  // 冷やしたりないグラスは温める。冷やしすぎは霜が水になる
  const want = chillTarget(r.seed);
  t += 3 * Math.min(1, Math.abs(r.chill - want) / want) + (r.chill < want * 0.15 ? 1 : 0);
  // 待つほどぬるくなる（氷があればゆっくり）
  t += Math.min(14, Math.max(0, r.wait - 25) * 0.05 * (1 - cold * 0.7));
  return Math.round(Math.min(20, t + (parts.length === 0 ? 14 : 0)) * 10) / 10;
}

/** 記録から出来上がりを決める */
export function craftResult(r: CraftRecord): CraftResult {
  const pour = pourResult(r);
  const parts = pour.parts.filter(([, ml]) => ml > 0);
  const mix = barMix(parts, r.tech, r.ice);
  const temp = craftTemp(r, parts);
  const room = glassRoom(r.glass, r.ice);
  // 器の中の量（グラスの氷が溶ける前）を、グラスへ移す。ビルドは、もうグラスの中
  const pot = mix.ml > 0 ? (mix.ml * (1 + barDilution(r.tech, 'none'))) / (1 + barDilution(r.tech, r.ice)) : 0;
  const moved: StrainResult = r.tech === 'build' ? { out: pot, glass: Math.min(pot, room), spill: 0 } : strainAt(r.strain, pot, room);
  // グラスに入らなかった分（こぼした・器に残した）は飲めない
  const kept = pot > 0 ? moved.glass / pot : 0;
  const spilt = pour.over.reduce((a, v) => a + v, 0) + pour.spill.reduce((a, v) => a + v, 0) + moved.spill;
  const poured = parts.reduce((a, [, v]) => a + v, 0) + pour.over.reduce((a, v) => a + v, 0) + pour.spill.reduce((a, v) => a + v, 0);
  const look = encodeLook({ glass: r.glass, color: mix.color, cloud: mix.cloud, ice: r.ice, garnish: r.deco.map(([id]) => id), fizz: mix.fizz });
  return {
    ...mix,
    ml: mix.ml * kept,
    grams: mix.grams * kept,
    parts,
    temp,
    style: barStyleOf(parts, mix.ml, mix.abv, r.ice),
    look,
    fill: glassLevel(r.glass, r.ice, moved.glass),
    spilt: Math.round(spilt * 10) / 10,
    waste: poured > 0 ? Math.min(1, spilt / poured) : 0,
  };
}

// ───────────────────────── 送られてきた工程の確かめ ─────────────────────────

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
/** 0 以上で、増えていく時刻の列 */
const isTimes = (v: unknown, max: number, gap: number): v is number[] => Array.isArray(v) && v.length <= max && v.every((x, i) => isInt(x, 0, CRAFT.maxStageMs) && (i === 0 || x - (v[i - 1] as number) >= gap));

/** 傾きの記録: [時刻, 傾き] の組。時刻は増えていき、最後は立てて終わる */
function isTilt(v: unknown): v is number[] {
  if (!Array.isArray(v) || v.length < 4 || v.length > CRAFT.maxTilts * 2 || v.length % 2 !== 0) return false;
  for (let i = 0; i < v.length; i += 2) if (!isInt(v[i], 0, CRAFT.maxStageMs) || !isInt(v[i + 1], 0, TILT_MAX) || (i > 0 && v[i] - v[i - 2] < CRAFT.minTiltMs)) return false;
  return v[v.length - 1] === 0;
}

const TECHS: readonly BarTech[] = ['shake', 'stir', 'build', 'blend'];

/** 形の確かめ（知らない材料・範囲の外・人の手では無理な速さは null） */
export function parseCraftStep(v: unknown): CraftStep | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  switch (o.s) {
    case 'mat': {
      if (!TECHS.includes(o.tech as BarTech) || !Array.isArray(o.parts) || o.parts.length < 1 || o.parts.length > CRAFT.maxParts) return null;
      const parts: [string, number][] = [];
      let total = 0;
      for (const p of o.parts as unknown[]) {
        if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'string' || !barLiquid(p[0]) || !isInt(p[1], CRAFT.minMl, CRAFT.maxMl)) return null;
        if (parts.some(([id]) => id === p[0])) return null;
        parts.push([p[0], p[1]]);
        total += p[1];
      }
      return total <= CRAFT.maxTotal ? { s: 'mat', tech: o.tech as BarTech, parts } : null;
    }
    case 'pour': {
      if (!Array.isArray(o.h) || o.h.length < 1 || o.h.length > CRAFT.maxParts) return null;
      for (const h of o.h as unknown[]) if (!isTilt(h)) return null;
      return { s: 'pour', h: (o.h as number[][]).map((h) => [...h]) };
    }
    case 'mix': {
      if (!isTimes(o.b, CRAFT.maxBeats, CRAFT.minBeatMs) || o.b.length < 2 || !Array.isArray(o.a)) return null;
      if (!(o.a.length === o.b.length || (o.a.length === 0 && o.b.length === 2)) || !o.a.every((x) => isInt(x, 0, 400))) return null;
      return { s: 'mix', b: [...o.b], a: [...(o.a as number[])] };
    }
    case 'strain':
      return isTilt(o.h) ? { s: 'strain', h: [...o.h] } : null;
    case 'glass':
      return typeof o.glass === 'string' && barGlass(o.glass) ? { s: 'glass', glass: o.glass } : null;
    case 'ice':
      return typeof o.ice === 'string' && barIce(o.ice) && isInt(o.chill, 0, 20_000) ? { s: 'ice', ice: o.ice, chill: o.chill } : null;
    case 'deco': {
      if (!Array.isArray(o.g) || o.g.length > CRAFT.maxGarnish) return null;
      const g: [string, number, number][] = [];
      let rims = 0;
      for (const x of o.g as unknown[]) {
        if (!Array.isArray(x) || x.length !== 3 || typeof x[0] !== 'string') return null;
        const d = barGarnish(x[0]);
        if (!d || g.some(([id]) => id === x[0])) return null;
        if (d.rim ? !isInt(x[1], 0, 20_000) || x[2] !== 0 || ++rims > 1 : !isInt(x[1], -5000, 5000) || !isInt(x[2], -5000, 5000)) return null;
        g.push([x[0], x[1] as number, x[2] as number]);
      }
      return { s: 'deco', g };
    }
    case 'serve': {
      const p = o.p;
      if (!Array.isArray(p) || p.length < 4 || p.length > SERVE.maxPts * 2 || p.length % 2 !== 0) return null;
      const far = SERVE.reach * 1000 + 20;
      for (let i = 0; i < p.length; i += 2) if (!isInt(p[i], 0, 5000) || !isInt(p[i + 1], -400, far) || (i > 0 && p[i] <= p[i - 2])) return null;
      return { s: 'serve', p: [...(p as number[])] };
    }
    default:
      return null;
  }
}

const tiltMs = (h: readonly number[]): number => h[h.length - 2]! - h[0]!;
/** その工程にかかった時間（ms）のうち、記録に残る分。サーバーの時計で測った長さより長ければ、作り物の記録 */
export function stepMs(st: CraftStep): number {
  switch (st.s) {
    case 'pour':
      return st.h.reduce((s, h) => s + tiltMs(h), 0);
    case 'mix':
      return st.b[st.b.length - 1]! - st.b[0]!;
    case 'ice':
      return st.chill;
    case 'deco':
      return st.g.reduce((s, [id, x]) => s + (barGarnish(id)?.rim ? x : 0), 0);
    case 'strain':
      return tiltMs(st.h);
    case 'serve':
      return st.p[st.p.length - 2]! - st.p[0]!;
    default:
      return 0;
  }
}

/** 工程の進み具合（サーバーが持つ・通信が切れたら端末へ返す） */
export interface CraftProgress {
  seed: number;
  steps: CraftStep[];
}

/** 次にする工程（すべて済んだら null） */
export function nextStage(steps: readonly CraftStep[]): CraftStage | null {
  const mat = steps[0];
  if (!mat || mat.s !== 'mat') return 'mat';
  return craftOrder(mat.tech, mat.parts)[steps.length] ?? null;
}

/** 工程を 1 つ足す。順番・数・時間の合わないものは理由を返す。elapsed = 前の工程が済んでからの長さ（ms。サーバーの時計） */
export function addStep(p: CraftProgress, st: CraftStep, elapsed: number): string | null {
  const want = nextStage(p.steps);
  if (want === null) return 'もう出来上がっています';
  if (st.s !== want) return '工程の順番が違います';
  if (stepMs(st) > elapsed + CRAFT.slackMs) return '操作の時間が合いません';
  const mat = p.steps[0];
  if (st.s === 'mix' && mat?.s === 'mat' && (st.a.length === 0) !== (mat.tech === 'blend')) return '混ぜ方の記録が合いません';
  if (st.s === 'pour' && mat?.s === 'mat' && st.h.length !== mat.parts.length) return '材料の数が合いません';
  p.steps.push(st);
  return null;
}

/** すべての工程がそろった記録（まだなら null）。wait = 混ぜ終わってから出すまでの秒数 */
export function craftRecord(p: CraftProgress, wait: number): CraftRecord | null {
  return nextStage(p.steps) !== null ? null : draftRecord(p, wait);
}
/** 途中までの記録（まだの工程は空のまま。画面で今の量を出すのに使う） */
export function draftRecord(p: CraftProgress, wait = 0): CraftRecord {
  const r: CraftRecord = { seed: p.seed >>> 0, tech: 'build', parts: [], tilts: [], beats: [], sizes: [], glass: 'rocks', ice: 'none', chill: 0, strain: [], deco: [], serve: [], wait: Math.max(0, Math.round(wait)) };
  for (const s of p.steps) {
    if (s.s === 'mat') (r.tech = s.tech), (r.parts = s.parts);
    else if (s.s === 'pour') r.tilts = s.h;
    else if (s.s === 'mix') (r.beats = s.b), (r.sizes = s.a);
    else if (s.s === 'glass') r.glass = s.glass;
    else if (s.s === 'ice') (r.ice = s.ice), (r.chill = s.chill);
    else if (s.s === 'deco') r.deco = s.g;
    else if (s.s === 'strain') r.strain = s.h;
    else r.serve = s.p;
  }
  return r;
}
