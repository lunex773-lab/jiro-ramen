// 自分で作るカクテルの、画面に依らない計算（docs/BAR_PLAN.md 2 回目 2026-12-24）: 押した・離したの記録、混ぜる手の読み取り、棚の並べ方、分量の初めの値。
// 記録の形と、そこから出来上がりを決める計算は core（bar-craft.ts）。ここは操作を記録に直すだけ

import { BAR_LIQUIDS, barLiquid, CRAFT, craftOrder, POUR_DOWN_MS, pourAt, type BarLiquidCat, type BarTech, type CraftStage, type CraftStep } from '@jiro/core';

/**
 * 押している操作の記録（注ぐ・冷やす・縁を回す・すべらせる）。
 * 時刻は最初に押したときを 0 とする。注ぎ足すまでの間は、瓶が戻りきる長さまで縮める（結果は変わらず、記録が長くならない）
 */
export class HoldRec {
  readonly t: number[] = [];
  private base = 0;

  constructor(private maxHolds: number = CRAFT.maxHolds) {}

  get down(): boolean {
    return this.t.length % 2 === 1;
  }
  get count(): number {
    return Math.ceil(this.t.length / 2);
  }
  /** まだ押せるか */
  get open(): boolean {
    return this.down || this.count < this.maxHolds;
  }

  press(now: number): boolean {
    if (this.down || !this.open) return false;
    if (this.t.length === 0) {
      this.base = now;
      this.t.push(0);
      return true;
    }
    const last = this.t[this.t.length - 1]!;
    const gap = Math.min(Math.max(1, Math.round(now - this.base) - last), POUR_DOWN_MS + 60);
    this.t.push(last + gap);
    this.base = now - (last + gap);
    return true;
  }

  release(now: number): boolean {
    if (!this.down) return false;
    this.t.push(Math.max(this.t[this.t.length - 1]! + 1, Math.round(now - this.base)));
    return true;
  }

  /** 記録の上の今の時刻（ms） */
  at(now: number): number {
    return this.t.length === 0 ? 0 : Math.max(0, now - this.base);
  }

  /** 今の傾き（0〜1）と、出た量（傾き 1 で 1 秒 = 1） */
  pour(now: number): { tilt: number; amount: number } {
    if (this.t.length === 0) return { tilt: 0, amount: 0 };
    const last = this.t[this.t.length - 1]!;
    // 離してから瓶が戻りきったあとは、もう変わらない
    return pourAt(this.t, this.down ? this.at(now) : Math.min(this.at(now), last + POUR_DOWN_MS + 10));
  }

  /** 押していた長さの合計（ms） */
  total(now: number): number {
    let s = 0;
    for (let i = 0; i < this.t.length; i += 2) s += (this.t[i + 1] ?? this.at(now)) - this.t[i]!;
    return Math.max(0, Math.round(s));
  }
}

/** 混ぜる手の記録（振る・回す・持ち上げる）。近すぎる手は 1 回に数える */
export class BeatRec {
  readonly b: number[] = [];
  private base = 0;

  beat(now: number): boolean {
    if (this.b.length >= CRAFT.maxBeats) return false;
    if (this.b.length === 0) {
      this.base = now;
      this.b.push(0);
      return true;
    }
    const t = Math.round(now - this.base);
    if (t - this.b[this.b.length - 1]! < CRAFT.minBeatMs + 20) return false;
    this.b.push(t);
    return true;
  }
  /** 最後の手からの長さ（ms） */
  since(now: number): number {
    return this.b.length === 0 ? 0 : now - this.base - this.b[this.b.length - 1]!;
  }
  /** 始めてからの秒数（最後の手まで） */
  get sec(): number {
    return this.b.length < 2 ? 0 : this.b[this.b.length - 1]! / 1000;
  }
}

/** 指を往復させて振る: 向きが変わるたびに 1 回。押したときも 1 回 */
export class SwingReader {
  private dir = 0;
  private edge = 0;

  start(y: number): void {
    this.dir = 0;
    this.edge = y;
  }
  /** 折り返したら true。need = 折り返しと見なす動き（px） */
  move(y: number, need = 16): boolean {
    if (this.dir === 0) {
      if (Math.abs(y - this.edge) >= need) {
        this.dir = Math.sign(y - this.edge);
        this.edge = y;
      }
      return false;
    }
    if ((y - this.edge) * this.dir > 0) {
      this.edge = y;
      return false;
    }
    if ((this.edge - y) * this.dir >= need) {
      this.dir = -this.dir;
      this.edge = y;
      return true;
    }
    return false;
  }
}

/** 指を回して混ぜる: 1 周するたびに 1 回 */
export class TurnReader {
  private last: number | null = null;
  private sum = 0;

  start(): void {
    this.last = null;
    this.sum = 0;
  }
  move(dx: number, dy: number): boolean {
    // まん中に近すぎると向きが定まらない
    if (Math.hypot(dx, dy) < 12) return false;
    const a = Math.atan2(dy, dx);
    if (this.last !== null) {
      let d = a - this.last;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      this.sum += d;
    }
    this.last = a;
    if (Math.abs(this.sum) < Math.PI * 2) return false;
    this.sum -= Math.sign(this.sum) * Math.PI * 2;
    return true;
  }
}

/** 手の早さの見立て（目当ての間隔とくらべて） */
export type BeatFeel = 'good' | 'ok' | 'early' | 'late';
export function beatFeel(gap: number, want: number): BeatFeel {
  const d = (gap - want) / want;
  return Math.abs(d) <= 0.08 ? 'good' : Math.abs(d) <= 0.17 ? 'ok' : d < 0 ? 'early' : 'late';
}

// ───────────────────────── 材料 ─────────────────────────

export const SHELF_CATS: readonly BarLiquidCat[] = ['base', 'liqueur', 'juice', 'syrup', 'mixer'];
export const shelfOf = (cat: BarLiquidCat): string[] => BAR_LIQUIDS.filter((l) => l.cat === cat).map((l) => l.id);

const FIRST_ML: Record<string, number> = { bitters: 2, eggwhite: 20, espresso: 30, cream: 30, coconut: 40, milk: 60, matcha: 30, lemon: 15, lime: 15, yuzu: 15, orange: 60, grapefruit: 60, pineapple: 80, cranberry: 60, tomato: 90, apple: 60, whitepeach: 60, grape: 60, absinthe: 10, spiritus: 20, sparkling: 90 };
/** 棚から取ったときの分量（あとで変えられる） */
export function firstMl(id: string): number {
  const cat = barLiquid(id)?.cat;
  return FIRST_ML[id] ?? (cat === 'base' ? 45 : cat === 'liqueur' ? 15 : cat === 'syrup' ? 10 : 90);
}
/** ＋−の刻み */
export const mlStep = (id: string, ml: number): number => (id === 'bitters' || ml < 5 ? 1 : 5);
/** 1 刻み動かす（5 の倍数にそろえる。上限・下限・合計の上限を守る） */
export function nudgeMl(id: string, ml: number, dir: 1 | -1, othersTotal: number): number {
  const st = dir < 0 && ml <= 5 ? 1 : mlStep(id, ml);
  const v = st === 1 ? ml + dir : dir > 0 ? Math.floor(ml / 5) * 5 + 5 : Math.ceil(ml / 5) * 5 - 5;
  const max = Math.min(CRAFT.maxMl, CRAFT.maxTotal - othersTotal);
  return Math.max(CRAFT.minMl, Math.min(max, v));
}

/** 何も決まっていないときの、似合う技法: 泡の入った物はビルド、果汁・乳・卵はシェイク、酒だけはステア */
export function suggestTech(parts: readonly (readonly [string, number])[]): BarTech {
  const has = (f: (id: string) => boolean) => parts.some(([id]) => f(id));
  if (has((id) => ['cream', 'eggwhite', 'irishcream', 'coconut'].includes(id))) return 'shake';
  if (has((id) => !!barLiquid(id)?.fizz)) return 'build';
  return has((id) => ['juice', 'syrup'].includes(barLiquid(id)?.cat ?? '') || id === 'milk' || id === 'matcha') ? 'shake' : 'stir';
}

// ───────────────────────── 並べ方 ─────────────────────────

export interface Grid {
  cols: number;
  rows: number;
}
/** n 個を w×h（px）に並べる。1 つがいちばん大きく見える列と段を選ぶ（縦長の物なので、幅 0.5: 高さ 1 を手本に） */
export function gridFor(n: number, w: number, h: number, aspect = 0.62): Grid {
  let best: Grid = { cols: Math.max(1, n), rows: 1 };
  let size = 0;
  for (let rows = 1; rows <= Math.min(6, n); rows++) {
    const cols = Math.ceil(n / rows);
    const s = Math.min(w / cols / aspect, h / rows);
    if (s > size + 0.5) {
      size = s;
      best = { cols, rows };
    }
  }
  return best;
}

// ───────────────────────── 工程 ─────────────────────────

export const STAGE_NAME: Record<CraftStage, string> = { mat: '材料と技法', glass: 'グラス', ice: '氷と冷やし', pour: '注ぐ', mix: '混ぜる', deco: '飾り', serve: '提供' };
export const MIX_NAME: Record<BarTech, string> = { shake: 'シェイク', stir: 'ステア', build: '混ぜる', blend: 'ブレンド' };

/** 工程の並び（技法が決まる前は、いま選んでいる物から見込む） */
export function stageList(tech: BarTech, parts: readonly (readonly [string, number])[]): CraftStage[] {
  return craftOrder(tech, parts);
}

/** 済んだ工程から読める、今までの中身 */
export interface CraftSoFar {
  tech: BarTech;
  parts: [string, number][];
  holds: number[][];
  beats: number[];
  glass: string | null;
  ice: string;
  chill: number;
}
export function soFar(steps: readonly CraftStep[]): CraftSoFar {
  const s: CraftSoFar = { tech: 'shake', parts: [], holds: [], beats: [], glass: null, ice: 'none', chill: 0 };
  for (const x of steps) {
    if (x.s === 'mat') (s.tech = x.tech), (s.parts = x.parts);
    else if (x.s === 'pour') s.holds = x.h;
    else if (x.s === 'mix') s.beats = x.b;
    else if (x.s === 'glass') s.glass = x.glass;
    else if (x.s === 'ice') (s.ice = x.ice), (s.chill = x.chill);
  }
  return s;
}

/** 点の数え上げ（0 → score を sec 秒で。終わりほどゆっくり） */
export function countUp(score: number, t: number, sec: number): number {
  const k = Math.min(1, Math.max(0, t / sec));
  return Math.round(score * (1 - (1 - k) ** 3) * 100) / 100;
}
