// 自分で作るカクテルの、画面に依らない計算（docs/BAR_PLAN.md 2 回目 2026-12-24）: 指で傾ける・振る・回す・はじくの読み取りと記録、棚の並べ方、分量の初めの値。
// 記録の形と、そこから出来上がりを決める計算は core（bar-craft.ts）。ここは操作を記録に直すだけ

import { BAR_LIQUIDS, barLiquid, CRAFT, craftOrder, SERVE, serveSlide, TILT_LIP, TILT_MAX, type BarLiquidCat, type BarTech, type CraftStage } from '@jiro/core';

/** 押している長さの記録（グラスを冷やす・縁を回す・ミキサー）。押し直した分は足す */
export class HoldRec {
  private sum = 0;
  private from: number | null = null;
  count = 0;

  get down(): boolean {
    return this.from !== null;
  }
  press(now: number): boolean {
    if (this.from !== null) return false;
    this.from = now;
    this.count++;
    return true;
  }
  release(now: number): boolean {
    if (this.from === null) return false;
    this.sum += Math.max(0, now - this.from);
    this.from = null;
    return true;
  }
  /** 押していた長さの合計（ms） */
  total(now: number): number {
    return Math.round(this.sum + (this.from === null ? 0 : Math.max(0, now - this.from)));
  }
}

/** 離した瓶が起き上がる速さ（傾きの目もり / ms）。傾けたまま離すと、起き上がるまでの間も少し出る */
const TILT_BACK = 0.075;
/** 出ていない間（注ぎ足しを考えている間）は、記録の上ではこの長さまで縮める（ms） */
const TILT_IDLE = 260;

/**
 * 手で傾ける記録（瓶・シェイカー）。指を下へ（または左へ）引いた分だけ傾き、離すと起き上がる。
 * 記録は [時刻, 傾き 0〜20] の組。画面に見せる量も、この記録から core の計算で出す（サーバーの数える量と必ず同じになる）
 */
export class TiltRec {
  readonly h: number[] = [];
  /** 今の傾き（0〜20。なめらかな値。絵に使う） */
  tilt = 0;
  private hand: number | null = null;
  private base = 0;

  get held(): boolean {
    return this.hand !== null;
  }
  /** 何か出したか */
  get used(): boolean {
    return this.h.length > 0;
  }
  /** 立てて止まっている */
  get still(): boolean {
    return this.hand === null && this.tilt === 0 && (this.h.length === 0 || this.h[this.h.length - 1] === 0);
  }
  /** もう記録できない（続けて細かく動かしすぎた・長すぎる） */
  full(now: number): boolean {
    return this.h.length >= (CRAFT.maxTilts - 1) * 2 || this.at(now) > CRAFT.maxStageMs - 4000;
  }

  /** 傾ける（v = 0〜1） */
  hold(v: number): void {
    this.hand = Math.min(1, Math.max(0, v)) * TILT_MAX;
  }
  release(): void {
    this.hand = null;
  }

  /** 記録の上の今の時刻（ms） */
  at(now: number): number {
    return this.h.length === 0 ? 0 : Math.max(0, now - this.base);
  }

  /** 最後に見た時刻 */
  private seen = 0;
  /**
   * 手の傾きを写し、変わっていれば記録する。毎フレームと、指が動いた・離れた時刻に呼ぶ
   * （描画が遅れても、動かしたとおりに記録する。離した後の起き上がりも、コマの数によらず実際の時間で進める）
   */
  tick(now: number): void {
    const end = this.full(now);
    let t = this.seen > 0 ? Math.min(this.seen, now) : now;
    this.seen = Math.max(this.seen, now);
    if (this.hand !== null && !end) this.tilt = this.hand;
    else
      while (t < now && this.tilt > 0) {
        const d = Math.min(16, now - t);
        t += d;
        this.tilt = Math.max(0, this.tilt - TILT_BACK * d);
        this.put(t, end);
      }
    this.put(now, end);
  }

  private put(now: number, end: boolean): void {
    const n = this.h.length;
    const last = n === 0 ? 0 : this.h[n - 1]!;
    // 出ない所の細かな動きは数えない（立てている・構えている、の 2 つだけ）。目もりの境目のふるえも数えない
    let v = this.tilt <= TILT_LIP + 0.4 ? (this.tilt < 1.5 ? 0 : 3) : Math.round(this.tilt);
    if (last > TILT_LIP && v > TILT_LIP && Math.abs(this.tilt - last) < 0.7) v = last;
    if (v === last) return;
    if (n === 0) {
      this.base = now;
      this.h.push(0, v);
      return;
    }
    const t0 = this.h[n - 2]!;
    // 出ていない間は、時計を縮める（結果は変わらず、記録が長くならない）
    if (last <= TILT_LIP && this.at(now) - t0 > TILT_IDLE) this.base = now - t0 - TILT_IDLE;
    const t = Math.round(this.at(now));
    // 記録が増えるほど間をあける（長く細かく動かしても、上限の数に収まる）
    const k = n / 2;
    const gap = v <= TILT_LIP || end ? CRAFT.minTiltMs : k < 34 ? 45 : k < 60 ? 110 : k < 80 ? 260 : 700;
    if (t - t0 < gap) return;
    this.h.push(t, v);
  }

  /** 送る形（最後は必ず立てて終わる） */
  done(now: number): number[] {
    if (this.h.length > 0 && this.h[this.h.length - 1] !== 0) this.h.push(Math.max(this.h[this.h.length - 2]! + CRAFT.minTiltMs, Math.round(this.at(now))), 0);
    return [...this.h];
  }
}

/** 指を引いた長さ（px。左と下を足す）→ 傾き（0〜1）。range = 傾けきるまでの長さ */
export const dragTilt = (dx: number, dy: number, range: number, from = 0): number => Math.min(1, Math.max(0, from + (dy - dx) / range));

/** スペースを押した長さ（ms）→ 傾き（0〜1）。傾けきるまで 1.5 秒 */
export const keyTiltAt = (from: number, ms: number): number => Math.min(1, from + Math.max(0, ms) / 1500);

/** 混ぜる手の記録: 折り返し・4 分の 1 周ごとの時刻と、そのときの大きさ（100 = ちょうどよい）。近すぎる手は 1 回に数える */
export class BeatRec {
  readonly b: number[] = [];
  readonly a: number[] = [];
  private base = 0;

  beat(now: number, size = 100): boolean {
    if (this.b.length >= CRAFT.maxBeats) return false;
    const a = Math.min(400, Math.max(0, Math.round(size)));
    if (this.b.length === 0) {
      this.base = now;
      this.b.push(0);
      this.a.push(a);
      return true;
    }
    const t = Math.round(now - this.base);
    if (t - this.b[this.b.length - 1]! < CRAFT.minBeatMs + 5) return false;
    this.b.push(t);
    this.a.push(a);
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
  /** 今の間（ms。直近 n 回の平均）。まだなら 0 */
  pace(n = 4): number {
    const from = Math.max(0, this.b.length - 1 - n);
    const k = this.b.length - 1 - from;
    return k < 2 ? 0 : (this.b[this.b.length - 1]! - this.b[from]!) / k;
  }
}

/** 振る手の読み取り: どの向きに振っても、折り返した所（いちばん端）の時刻と、そこまでの長さを返す */
export class SwingReader {
  private from = { x: 0, y: 0 };
  private edge = { x: 0, y: 0, t: 0 };
  private dir: { x: number; y: number } | null = null;

  start(x: number, y: number, t: number): void {
    this.from = { x, y };
    this.edge = { x, y, t };
    this.dir = null;
  }
  /** need = 折り返しと見なす戻り（px） */
  move(x: number, y: number, t: number, need = 7): { t: number; len: number } | null {
    const e = this.edge;
    if (!this.dir) {
      const d = Math.hypot(x - this.from.x, y - this.from.y);
      if (d >= need) this.dir = { x: (x - this.from.x) / d, y: (y - this.from.y) / d };
      if (d > Math.hypot(e.x - this.from.x, e.y - this.from.y)) this.edge = { x, y, t };
      return null;
    }
    const go = (x - e.x) * this.dir.x + (y - e.y) * this.dir.y;
    if (go >= 0) {
      this.edge = { x, y, t };
      const d = Math.hypot(x - this.from.x, y - this.from.y);
      if (d > need) this.dir = { x: (x - this.from.x) / d, y: (y - this.from.y) / d };
      return null;
    }
    if (-go < need) return null;
    const len = Math.hypot(e.x - this.from.x, e.y - this.from.y);
    this.from = { x: e.x, y: e.y };
    const d = Math.max(1, Math.hypot(x - e.x, y - e.y));
    this.dir = { x: (x - e.x) / d, y: (y - e.y) / d };
    this.edge = { x, y, t };
    return { t: e.t, len };
  }
}

/** 回す手の読み取り: 4 分の 1 周するたびに、その間の平均の半径（px）を返す */
export class TurnReader {
  private last: number | null = null;
  private sum = 0;
  private r = 0;
  private n = 0;

  start(): void {
    this.last = null;
    this.sum = this.r = this.n = 0;
  }
  move(dx: number, dy: number): { r: number; angle: number } | null {
    const r = Math.hypot(dx, dy);
    // まん中に近すぎると向きが定まらない
    if (r < 10) return null;
    const a = Math.atan2(dy, dx);
    if (this.last !== null) {
      let d = a - this.last;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      this.sum += d;
    }
    this.last = a;
    this.r += r;
    this.n++;
    if (Math.abs(this.sum) < Math.PI / 2) return null;
    this.sum -= Math.sign(this.sum) * (Math.PI / 2);
    const m = this.r / this.n;
    this.r = this.n = 0;
    return { r: m, angle: a };
  }
}

/** 混ぜる速さの見立て（直近の間と、目当ての間） */
export type MixFeel = 'good' | 'fast' | 'slow' | '';
export function mixFeel(gap: number, want: number): MixFeel {
  if (gap <= 0) return '';
  const d = (gap - want) / want;
  return Math.abs(d) <= 0.14 ? 'good' : d < 0 ? 'fast' : 'slow';
}

/** はじいて出す手の記録: 手を離すまでの、グラスの進んだ距離（mm） */
export class FlickRec {
  private t: number[] = [];
  private x: number[] = [];

  start(now: number): void {
    this.t = [now];
    this.x = [0];
  }
  /** 進んだ距離（m）。手の届く所まで来たら true（そこで離れる） */
  move(now: number, m: number): boolean {
    const x = Math.max(-0.08, Math.min(SERVE.reach, m));
    const i = this.t.length - 1;
    // 同じ時刻に 2 つ届いたら、新しいほう
    if (now - this.t[i]! < 3) this.x[i] = x;
    else this.t.push(now), this.x.push(x);
    return m >= SERVE.reach;
  }
  get at(): number {
    return this.x[this.x.length - 1] ?? 0;
  }
  /** 離した: 送る形。止めてから離したときは、止まっていた分も入れる */
  done(now: number): number[] {
    const i = this.t.length - 1;
    if (now - this.t[i]! > 45) this.t.push(now), this.x.push(this.x[i]!);
    const from = Math.max(0, this.t.length - SERVE.maxPts);
    const end = this.t[this.t.length - 1]!;
    const out: number[] = [];
    const t0 = this.t.slice(from).find((t) => end - t <= 600) ?? end;
    for (let k = from; k < this.t.length; k++) {
      if (this.t[k]! < t0) continue;
      const t = Math.round(this.t[k]! - t0);
      if (out.length > 0 && t <= out[out.length - 2]!) out[out.length - 1] = Math.round(this.x[k]! * 1000);
      else out.push(t, Math.round(this.x[k]! * 1000));
    }
    return out;
  }
  /** はじいたと言える動きか（置いただけ・引いただけは、やり直せる） */
  static flicked(p: readonly number[]): boolean {
    return p.length >= 4 && serveSlide(p).v > 0.3;
  }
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

export const STAGE_NAME: Record<CraftStage, string> = { mat: '材料と技法', glass: 'グラス', ice: '氷と冷やし', pour: '注ぐ', mix: '混ぜる', strain: 'グラスへ注ぐ', deco: '飾り', serve: '提供' };
export const MIX_NAME: Record<BarTech, string> = { shake: 'シェイク', stir: 'ステア', build: '混ぜる', blend: 'ブレンド' };

/** 工程の並び（技法が決まる前は、いま選んでいる物から見込む） */
export function stageList(tech: BarTech, parts: readonly (readonly [string, number])[]): CraftStage[] {
  return craftOrder(tech, parts);
}

/** 点の数え上げ（0 → score を sec 秒で。終わりほどゆっくり） */
export function countUp(score: number, t: number, sec: number): number {
  const k = Math.min(1, Math.max(0, t / sec));
  return Math.round(score * (1 - (1 - k) ** 3) * 100) / 100;
}
