// カクテルの作品・順位・展示と、バーの操作の形（docs/BAR_PLAN.md。2026-12-24 の 2 回目）。
// 作品は D1 に置く（店のセーブには入れない）。画像は持たず、look（グラス・色・氷・飾り）から端末が毎回同じ絵を描く

import { jstDateKey, previousScopeKey, scopeKey } from '../jst';
import { barClassic, type BarMood, type BarTech } from './bar-data';
import type { BarDrink } from './bar';
import { craftResult, parseCraftStep, type CraftRecord, type CraftStep } from './bar-craft';
import { barRank, scoreCraft, type BarRank, type BarScorePart } from './bar-score';
import { nameCraft } from './bar-name';

export const BAR_WORK = {
  /** 1 人が持てる作品の数（オーナーの決定） */
  keep: 50,
  /** 他人の作品を頼まれた作者の取り分（オーナーの決定。残りは店へ消える） */
  royalty: 3000,
  /** 順位に出す数 */
  top: 20,
  /** 展示の数（地下 1 階のバーの飾り棚） */
  show: 8,
  /** 制作者の順位に数える、いちばん良い作品の数 */
  best: 5,
  /** 評価（★）の上限 */
  stars: 5,
} as const;

/** 作品（端末へ送る形） */
export interface BarWork {
  id: string;
  /** 制作者の名前 */
  by: string;
  /** 自分の作品（見ている人から見て） */
  me?: true;
  at: number;
  /** 得点（0〜100。小数 2 桁） */
  s: number;
  /** 点の内訳（配点の順: 組み合わせ・分量・技術・氷と温度・見た目・提供。味の減点があれば 7 つ目に負の数）。自分の作品だけ */
  sp?: number[];
  en: string;
  name: string;
  say: string;
  tech: BarTech;
  /** 材料と、本当に入った量（ml）。他人の作品は量を 0 にして送る（配合は作者の秘密） */
  parts: [string, number][];
  look: string;
  ml: number;
  /** 度数（0〜1） */
  abv: number;
  grams: number;
  temp: number;
  /** ★ の合計と人数・頼まれた回数 */
  st?: [number, number];
  or?: number;
  /** 手本にした定番の id と似ている割合 */
  like?: [string, number];
}

export const workRank = (w: Pick<BarWork, 's'>): BarRank => barRank(w.s);
/** ★ の平均（評価がなければ null） */
export const workStars = (w: Pick<BarWork, 'st'>): number | null => (w.st && w.st[1] > 0 ? w.st[0] / w.st[1] : null);

export const SCORE_PARTS: readonly BarScorePart[] = ['combo', 'amount', 'skill', 'ice', 'look', 'serve'];

const r1 = (v: number) => Math.round(v * 10) / 10;

/** 制作の記録から作品を作る（サーバーだけが呼ぶ。used = 自分が前に付けた英語の名前。同じ名前なら付け直す） */
export function makeWork(id: string, by: string, r: CraftRecord, at: number, used: ReadonlySet<string> = new Set()): { work: BarWork; tip: string } {
  const res = craftResult(r);
  const sc = scoreCraft(r);
  let n = nameCraft(r, sc.total);
  for (let salt = 1; salt <= 12 && used.has(n.en); salt++) n = nameCraft(r, sc.total, salt);
  const work: BarWork = {
    id,
    by,
    at,
    s: sc.total,
    sp: [...SCORE_PARTS.map((k) => sc.parts[k]), ...(sc.taste < 0 ? [sc.taste] : [])],
    en: n.en,
    name: n.name,
    say: n.say,
    tech: r.tech,
    parts: res.parts,
    look: res.look,
    ml: Math.round(res.ml),
    abv: Math.round(res.abv * 1000) / 1000,
    grams: r1(res.grams),
    temp: res.temp,
    ...(sc.like && sc.like.sim >= 0.8 ? { like: [sc.like.id, Math.round(sc.like.sim * 100) / 100] as [string, number] } : {}),
  };
  return { work, tip: sc.tip };
}

/** 見ている人に合わせる: 他人の作品は、分量と点の内訳を伏せる */
export function workFor(w: BarWork, mine: boolean): BarWork {
  const { me: _me, sp, ...rest } = w;
  if (mine) return { ...rest, me: true, ...(sp ? { sp } : {}) };
  return { ...rest, parts: w.parts.map(([id]) => [id, 0] as [string, number]) };
}

/** 作品を 1 杯として出す */
export const workDrink = (w: BarWork): BarDrink => ({ name: w.name, en: w.en, say: w.say, look: w.look, grams: w.grams, ml: w.ml, abv: w.abv });

/** 手本の定番の名前（「ダイキリの系譜」） */
export const workLike = (w: Pick<BarWork, 'like'>): string | null => (w.like ? (barClassic(w.like[0])?.name ?? null) : null);

// ───────────────────────── 順位 ─────────────────────────

export type BarBoard = 'all' | 'week' | 'month' | 'made' | 'maker';
export const BAR_BOARDS: Record<BarBoard, { name: string; note: string }> = {
  all: { name: '世界最高得点', note: 'これまでの作品の順位。1 人につき、いちばん良い 1 作品' },
  week: { name: '週間', note: '今週（月曜 0 時から）作られた作品の順位' },
  month: { name: '月間', note: '今月作られた作品の順位' },
  made: { name: '制作数', note: 'これまでに作った数の順位' },
  maker: { name: '制作者', note: 'いちばん良い 5 作品の合計点の順位' },
};

/** 作品の順位の期間のキー（日本時間） */
export function barScopes(now: number): { all: string; week: string; month: string } {
  const day = jstDateKey(now);
  return { all: 'T', week: scopeKey('week', day), month: scopeKey('month', day) };
}
/** これより前の週・月の順位は消してよい（1 つ前の期間までは残す） */
export function barOldScopes(now: number): { week: string; month: string } {
  const s = barScopes(now);
  return { week: previousScopeKey(s.week)!, month: previousScopeKey(s.month)! };
}

/** 作品の順位の 1 行 */
export interface BarBoardRow {
  rank: number;
  w: BarWork;
}
/** 制作数・制作者の順位の 1 行（v = 数・合計点） */
export interface BarMakerRow {
  rank: number;
  by: string;
  me?: true;
  v: number;
  made: number;
  /** いちばん良い作品の点 */
  top: number;
}

/** 新しい点を足したときの、いちばん良い作品の点の並び */
export function pushBest(top: readonly number[], s: number): number[] {
  return [...top, s].sort((a, b) => b - a).slice(0, BAR_WORK.best);
}

// ───────────────────────── 展示 ─────────────────────────

/** 展示の理由（世界の上位・週間の上位・高評価・新着・気まぐれ） */
export type BarShowTag = 'top' | 'week' | 'fame' | 'new' | 'pick';
export const BAR_SHOW_NAME: Record<BarShowTag, string> = { top: '世界上位', week: '週間上位', fame: '高評価', new: '新着', pick: '店主の気まぐれ' };
export interface BarShowItem {
  tag: BarShowTag;
  /** 上位の順位 */
  rank?: number;
  w: BarWork;
}

/** 展示の並び: 理由ごとの枠（世界 2・週間 2・高評価 1・新着 2・気まぐれ 1）を埋め、足りない枠はほかの候補で埋める。同じ作品は 1 度だけ */
export function arrangeShow<T extends { id: string }>(from: Record<BarShowTag, readonly T[]>, slots: number = BAR_WORK.show): { tag: BarShowTag; rank?: number; w: T }[] {
  const want: [BarShowTag, number][] = [['top', 2], ['week', 2], ['fame', 1], ['new', 2], ['pick', 1]];
  const out: { tag: BarShowTag; rank?: number; w: T }[] = [];
  const used = new Set<string>();
  const take = (tag: BarShowTag, n: number) => {
    let k = 0;
    from[tag].forEach((w, i) => {
      if (k >= n || out.length >= slots || used.has(w.id)) return;
      used.add(w.id);
      k++;
      out.push({ tag, ...(tag === 'top' || tag === 'week' ? { rank: i + 1 } : {}), w });
    });
  };
  for (const [tag, n] of want) take(tag, n);
  for (const tag of ['new', 'pick', 'top', 'fame', 'week'] as const) take(tag, slots);
  return out;
}

// ───────────────────────── 操作 ─────────────────────────

export type BarOp =
  /** おまかせ注文（気分。null は何でも） */
  | { k: 'order'; mood: BarMood | null }
  /** 1 口飲む（all: 残りを飲み干す） */
  | { k: 'sip'; all?: boolean }
  /** グラスを置く（残りは捨てる） */
  | { k: 'put' }
  /** 自分で作る: 始める（3 万円）・工程を 1 つ済ませる・やめる（お金は戻らない） */
  | { k: 'craft' }
  | { k: 'step'; st: CraftStep }
  | { k: 'quit' }
  /** 自分の作品を飲む（無料。作品は減らない） */
  | { k: 'taste'; id: string }
  /** 他人の作品を頼む（3 万円） */
  | { k: 'buy'; id: string }
  /** 飲んだ作品に ★ を付ける（1〜5） */
  | { k: 'star'; id: string; n: number }
  /** 自分の作品を捨てる */
  | { k: 'drop'; id: string };

/** 制作の途中の様子（始めたとき・切れて戻ったとき） */
export interface CraftView {
  seed: number;
  steps: CraftStep[];
  /** 残りの時間（ms） */
  left: number;
}

/** バーの操作の答え */
export interface BarRes {
  drink?: BarDrink;
  /** グラスの残りの口数 */
  left?: number;
  /** この口で倒れた */
  fell?: boolean;
  /** 制作の様子（始めたとき） */
  craft?: CraftView;
  /** 出来上がった作品と、採点のひとこと・世界の順位 */
  work?: BarWork;
  tip?: string;
  /** 出来た作品が、順位の自己最高を更新した期間 */
  best?: BarBoard[];
  /** 評価のあとの作品の ★（合計・人数） */
  st?: [number, number];
}

/** ☰ メニュー・バーの画面の問い合わせ */
export type BarAsk = 'inv' | 'show' | BarBoard;
export type BarAnswer =
  /** 自分の作品（新しい順）と、作った数・受け取った取り分（今回・これまでに頼まれた回数） */
  | { v: 'inv'; works: BarWork[]; made: number; orders: number; paid?: number }
  | { v: 'show'; items: BarShowItem[] }
  | { v: 'all' | 'week' | 'month'; rows: BarBoardRow[]; mine?: BarBoardRow }
  | { v: 'made' | 'maker'; rows: BarMakerRow[]; mine?: BarMakerRow };

export const isBarAsk = (v: unknown): v is BarAsk => v === 'inv' || v === 'show' || (typeof v === 'string' && Object.hasOwn(BAR_BOARDS, v));
export const isWorkId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-z]{12,20}$/.test(v);

export function parseBarOp(v: unknown): BarOp | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  switch (o.k) {
    case 'order':
      return o.mood === null || o.mood === 'fresh' || o.mood === 'sweet' || o.mood === 'dry' || o.mood === 'strong' ? { k: 'order', mood: o.mood } : null;
    case 'sip':
      return o.all === undefined || typeof o.all === 'boolean' ? { k: 'sip', ...(o.all === true ? { all: true } : {}) } : null;
    case 'put':
    case 'craft':
    case 'quit':
      return { k: o.k };
    case 'step': {
      const st = parseCraftStep(o.st);
      return st ? { k: 'step', st } : null;
    }
    case 'taste':
    case 'buy':
    case 'drop':
      return isWorkId(o.id) ? { k: o.k, id: o.id } : null;
    case 'star':
      return isWorkId(o.id) && typeof o.n === 'number' && Number.isInteger(o.n) && o.n >= 1 && o.n <= BAR_WORK.stars ? { k: 'star', id: o.id, n: o.n } : null;
    default:
      return null;
  }
}
