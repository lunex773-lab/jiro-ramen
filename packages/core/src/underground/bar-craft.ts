// 自分で作るカクテル（docs/BAR_PLAN.md。2026-12-24 の 2 回目）: 制作の工程・手つきの記録・記録から出来上がりを決める計算。
// 端末は「いつ押して、いつ離したか」だけを送る。注がれた量・温度・グラスの止まった位置は、端末もサーバーもこの同じ計算で決める
// （端末が「45ml 注いだ」と言っても使わない）。同じ記録からは、いつも同じ 1 杯になる

import { hashString } from '../util';
import { barGarnish, barGlass, barIce, barLiquid, type BarStyle, type BarTech } from './bar-data';
import { barMix, encodeLook, type BarMix } from './bar';

export const CRAFT = {
  /** 使える液体の種類・飾りの数 */
  maxParts: 7,
  maxGarnish: 3,
  /** 1 つの材料の量（ml） */
  minMl: 1,
  maxMl: 150,
  /** 液体の合計（ml。いちばん大きなグラスに氷を入れて収まるくらい） */
  maxTotal: 320,
  /** 1 つの材料を注ぐ操作（押して離す）の回数の上限 */
  maxHolds: 5,
  /** 混ぜる手の回数の上限 */
  maxBeats: 90,
  /** 1 つの工程の長さの上限（ms） */
  maxStageMs: 120_000,
  /** 制作の期限（ms）。通信が切れても、この間は続きから（オーナーの決定） */
  keepMs: 10 * 60_000,
  /** 人の手では打てない速さ（ms） */
  minBeatMs: 70,
  /** サーバーの時計で測った長さと、送られてきた長さの食い違いの許し（ms） */
  slackMs: 1500,
} as const;

/** 工程: 材料と技法 → グラス → 氷と温度 → 注ぐ → 混ぜる → 装飾 → 提供（順番と有無は技法で変わる） */
export type CraftStage = 'mat' | 'glass' | 'ice' | 'pour' | 'mix' | 'deco' | 'serve';

/** 1 つの工程の記録。時刻は、その工程を始めてからの ms（整数） */
export type CraftStep =
  /** 材料と、入れるつもりの量（ml） */
  | { s: 'mat'; tech: BarTech; parts: [string, number][] }
  /** 材料ごとの「押した・離した」の時刻（[押, 離, 押, 離, …]。材料ごとに 0 から） */
  | { s: 'pour'; h: number[][] }
  /** 混ぜる手の時刻（振る・回す・持ち上げる）。ミキサーは [押, 離] */
  | { s: 'mix'; b: number[] }
  | { s: 'glass'; glass: string }
  /** 氷の種類と、グラスを冷やした長さ（ms） */
  | { s: 'ice'; ice: string; chill: number }
  /** 飾り: [id, 置いた所のずれ x, y]（1000 = グラスの半径 1 つ分）。縁の塩・砂糖は [id, 回した長さ ms, 0] */
  | { s: 'deco'; g: [string, number, number][] }
  /** グラスをすべらせる: 押していた長さ（ms） */
  | { s: 'serve'; hold: number };

/** 1 杯の制作の記録（採点の入力のすべて。seed は制作ごとにサーバーが決める） */
export interface CraftRecord {
  seed: number;
  tech: BarTech;
  parts: [string, number][];
  holds: number[][];
  beats: number[];
  glass: string;
  ice: string;
  chill: number;
  deco: [string, number, number][];
  serve: number;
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
  return tech === 'build' ? ['mat', 'glass', 'ice', 'pour', ...mix, 'deco', 'serve'] : ['mat', 'pour', ...mix, 'glass', 'ice', 'deco', 'serve'];
}

/** 制作ごとの目当て（種から決まる 0〜1 の数）。どの材料・工程かで別の数になる */
export function craftRoll(seed: number, tag: string): number {
  // よく混ぜる（最後の 1 文字だけ違うときも、まったく別の数になるように）
  let h = hashString(`${seed >>> 0}:${tag}`);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ───────────────────────── 注ぐ ─────────────────────────

/** 瓶を傾けきるまで・戻しきるまで（ms）。離しても、少しのあいだ垂れる */
export const POUR_UP_MS = 320;
export const POUR_DOWN_MS = 200;
const STEP = 10;

/** 傾けきったときに 1 秒に出る量（ml）。多く入れる材料は太く出る。瓶ごと・制作ごとに少し違う（目で見て止める） */
export function pourRate(seed: number, i: number, plan: number): number {
  return Math.max(0.5, plan / (2.7 + craftRoll(seed, `pour${i}`) * 1.1));
}

/** 時刻 t（ms）までの傾き（0〜1）と、出た量（傾き 1 で 1 秒 = 1） */
export function pourAt(holds: readonly number[], t: number): { tilt: number; amount: number } {
  let tilt = 0;
  let amount = 0;
  for (let k = 0; k < t; k += STEP) {
    let on = false;
    for (let i = 0; i < holds.length; i += 2) if (k >= holds[i]! && (holds[i + 1] === undefined || k < holds[i + 1]!)) on = true;
    tilt = on ? Math.min(1, tilt + STEP / POUR_UP_MS) : Math.max(0, tilt - STEP / POUR_DOWN_MS);
    amount += (tilt * STEP) / 1000;
  }
  return { tilt, amount };
}

/** 注ぎ終えた量（ml）。飲み物が 1 滴も出ていなければ 0 */
export function pouredMl(seed: number, i: number, plan: number, holds: readonly number[]): number {
  if (holds.length < 2) return 0;
  return pourAt(holds, holds[holds.length - 1]! + POUR_DOWN_MS + STEP).amount * pourRate(seed, i, plan);
}

/** ちょうど狙いの量になる、押している長さ（ms）。試験と、注ぐ速さの目安に使う */
export function holdForMl(seed: number, i: number, plan: number): number {
  let lo = 0;
  let hi = 20_000;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (pouredMl(seed, i, plan, [0, m]) < plan) lo = m;
    else hi = m;
  }
  return hi;
}

/** 記録から、本当に入った材料（ml は 0.1 刻み） */
export function pouredParts(r: Pick<CraftRecord, 'seed' | 'parts' | 'holds'>): [string, number][] {
  return r.parts.map(([id, plan], i) => [id, Math.round(pouredMl(r.seed, i, plan, r.holds[i] ?? []) * 10) / 10]);
}

// ───────────────────────── 混ぜる・冷やす・すべらせる（目当て） ─────────────────────────

export interface MixTarget {
  /** 1 回の手の間隔（ms）。ミキサーは 0 */
  beat: number;
  /** ちょうどよい長さ（秒） */
  sec: number;
}

/** 混ぜる目当て: 生クリーム・卵は長く、泡の入った物はそっと少しだけ */
export function mixTarget(seed: number, tech: BarTech, parts: readonly (readonly [string, number])[]): MixTarget {
  const r = craftRoll(seed, 'mix');
  const has = (...ids: string[]) => parts.some(([id]) => ids.includes(id));
  if (tech === 'shake') return { beat: 310 + r * 70, sec: (has('cream', 'eggwhite', 'irishcream', 'coconut', 'milk') ? 11.5 : 8.5) + craftRoll(seed, 'mixs') * 1.5 };
  if (tech === 'stir') return { beat: 430 + r * 90, sec: 9 + craftRoll(seed, 'mixs') * 2 };
  if (tech === 'build') return { beat: 850 + r * 250, sec: 3.4 + craftRoll(seed, 'mixs') * 0.8 };
  return { beat: 0, sec: 5 + r * 2.2 };
}

/** 混ぜた長さ（秒） */
export const mixSec = (b: readonly number[]): number => (b.length < 2 ? 0 : (b[b.length - 1]! - b[0]!) / 1000);

/** グラスに霜がちょうど縁まで上がる長さ（ms） */
export const chillTarget = (seed: number): number => 2600 + craftRoll(seed, 'chill') * 1800;

/** 縁に塩・砂糖をちょうど 1 周付ける長さ（ms） */
export const rimTarget = (seed: number): number => 1900 + craftRoll(seed, 'rim') * 1200;

/** 力のたまり方: 押している間に 0 → 1 → 0 をくり返す（1 往復） */
export const SERVE_WAVE_MS = 2200;
export function servePower(hold: number): number {
  const p = (hold % SERVE_WAVE_MS) / SERVE_WAVE_MS;
  return p < 0.5 ? p * 2 : 2 - p * 2;
}
/** コースターまでに要る力（0〜1） */
export const serveTarget = (seed: number): number => 0.55 + craftRoll(seed, 'serve') * 0.35;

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
  /** 1 杯（グラスに入りきらない分はこぼれる）の、グラスに対する割合 */
  fill: number;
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
  const parts = pouredParts(r).filter(([, ml]) => ml > 0);
  const mix = barMix(parts, r.tech, r.ice);
  const glass = barGlass(r.glass);
  const temp = craftTemp(r, parts);
  const cap = glass?.ml ?? 200;
  // こぼれた分は飲めない
  const kept = mix.ml > 0 ? Math.min(1, cap / mix.ml) : 1;
  const look = encodeLook({ glass: r.glass, color: mix.color, cloud: mix.cloud, ice: r.ice, garnish: r.deco.map(([id]) => id), fizz: mix.fizz });
  return { ...mix, ml: mix.ml * kept, grams: mix.grams * kept, parts, temp, style: barStyleOf(parts, mix.ml, mix.abv, r.ice), look, fill: mix.ml / cap };
}

// ───────────────────────── 送られてきた工程の確かめ ─────────────────────────

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
/** 0 以上で、増えていく時刻の列 */
const isTimes = (v: unknown, max: number, gap: number): v is number[] => Array.isArray(v) && v.length <= max && v.every((x, i) => isInt(x, 0, CRAFT.maxStageMs) && (i === 0 || x - (v[i - 1] as number) >= gap));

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
      for (const h of o.h as unknown[]) if (!isTimes(h, CRAFT.maxHolds * 2, 1) || h.length < 2 || h.length % 2 !== 0) return null;
      return { s: 'pour', h: (o.h as number[][]).map((h) => [...h]) };
    }
    case 'mix':
      return isTimes(o.b, CRAFT.maxBeats, CRAFT.minBeatMs) && o.b.length >= 2 ? { s: 'mix', b: [...o.b] } : null;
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
    case 'serve':
      return isInt(o.hold, 0, 30_000) ? { s: 'serve', hold: o.hold } : null;
    default:
      return null;
  }
}

/** その工程にかかった時間（ms）のうち、記録に残る分。サーバーの時計で測った長さより長ければ、作り物の記録 */
export function stepMs(st: CraftStep): number {
  switch (st.s) {
    case 'pour':
      return st.h.reduce((s, h) => s + (h[h.length - 1]! - h[0]!), 0);
    case 'mix':
      return st.b[st.b.length - 1]! - st.b[0]!;
    case 'ice':
      return st.chill;
    case 'deco':
      return st.g.reduce((s, [id, x]) => s + (barGarnish(id)?.rim ? x : 0), 0);
    case 'serve':
      return st.hold;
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
  if (st.s === 'pour' && mat?.s === 'mat' && st.h.length !== mat.parts.length) return '材料の数が合いません';
  p.steps.push(st);
  return null;
}

/** すべての工程がそろった記録（まだなら null）。wait = 混ぜ終わってから出すまでの秒数 */
export function craftRecord(p: CraftProgress, wait: number): CraftRecord | null {
  if (nextStage(p.steps) !== null) return null;
  const r: CraftRecord = { seed: p.seed >>> 0, tech: 'build', parts: [], holds: [], beats: [], glass: 'rocks', ice: 'none', chill: 0, deco: [], serve: 0, wait: Math.max(0, Math.round(wait)) };
  for (const s of p.steps) {
    if (s.s === 'mat') (r.tech = s.tech), (r.parts = s.parts);
    else if (s.s === 'pour') r.holds = s.h;
    else if (s.s === 'mix') r.beats = s.b;
    else if (s.s === 'glass') r.glass = s.glass;
    else if (s.s === 'ice') (r.ice = s.ice), (r.chill = s.chill);
    else if (s.s === 'deco') r.deco = s.g;
    else r.serve = s.hold;
  }
  return r;
}
