// バカラの「絞り」（統合カジノ G6 2026-12-12。オーナーの回答: 各自が自分の画面で絞る。通信はしない）。
// 伏せたカードの端をつまんで指を動かすと、つまんだ所から紙がめくれて、その下の表が少しずつ見える（めくれた紙は折り返しの面として描く）。
// 半分より奥までめくって離すと最後までめくれて開く。手前で離すと元に戻る（本物の絞りと同じく、少しずつ何度でものぞける）。
// 横の長い辺からめくるとマークの列（足）が先に見え、角や短い辺からめくると数字の角が見える。
// 押すだけ（動かさない）なら、横からめくって開く。「まとめて開ける」と時間切れでは全部開く。
// 描くのは 1 枚の Canvas（カードの所だけ。動いている間だけ描き直す）

import { cardImage, cardShape, CARD_RATIO } from './baccarat-cards';

interface V {
  x: number;
  y: number;
}

const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const len = (a: V) => Math.hypot(a.x, a.y);

export interface SqCard {
  id: string;
  card: number;
  /** 札の上に出す小さな字（PLAYER・BANKER など） */
  tag: string;
  tagClass: 'p' | 'b';
}

interface Anim {
  from: V;
  to: V;
  t0: number;
  dur: number;
  /** 終わったら開いた札にする */
  open: boolean;
}

interface CardState extends SqCard {
  /** 画面の中の札の四角（CSS px。Canvas の左上から） */
  x: number;
  y: number;
  w: number;
  h: number;
  /** めくり: つまんだ縁の点（札の左上から）と、そこからの動き。d が 0 ならめくれていない */
  a0: V;
  d: V;
  /** つまんだ縁の内向きの向き */
  e: V;
  up: boolean;
  anim: Anim | null;
}

interface Drag {
  pid: number;
  c: CardState;
  start: V;
  t0: number;
  moved: number;
}

export class Squeeze {
  readonly el: HTMLElement;
  private cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cards: CardState[] = [];
  private drag: Drag | null = null;
  private dirty = true;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private lastPeelSound = 0;
  private lastPeelLen = 0;
  /** 1 枚が開いた（めくり終わった） */
  onOpen: ((id: string) => void) | null = null;
  /** めくっている（紙の音。強さ 0〜1） */
  onPeel: ((s: number) => void) | null = null;

  constructor() {
    this.cv = document.createElement('canvas');
    this.cv.className = 'bcx-sq-cv';
    this.cv.setAttribute('data-bc-squeeze-canvas', '');
    this.ctx = this.cv.getContext('2d')!;
    this.el = this.cv;
    this.cv.addEventListener('pointerdown', (e) => this.down(e));
    this.cv.addEventListener('pointermove', (e) => this.move(e));
    this.cv.addEventListener('pointerup', (e) => this.up(e));
    this.cv.addEventListener('pointercancel', (e) => this.up(e, true));
  }

  /** 絞る札を並べる（前の札は消す） */
  set(cards: SqCard[]): void {
    this.cards = cards.map((c) => ({ ...c, x: 0, y: 0, w: 0, h: 0, a0: { x: 0, y: 0 }, d: { x: 0, y: 0 }, e: { x: 1, y: 0 }, up: false, anim: null }));
    this.drag = null;
    this.W = 0;
    this.dirty = true;
  }

  ids(): string[] {
    return this.cards.map((c) => c.id);
  }

  isOpen(id: string): boolean {
    return this.cards.find((c) => c.id === id)?.up ?? false;
  }

  allOpen(): boolean {
    return this.cards.every((c) => c.up);
  }

  /** 全部開く（まとめて開ける・時間切れ）。animated なら横からめくって、少しずつずらして */
  openAll(animated: boolean): void {
    let k = 0;
    for (const c of this.cards) {
      if (c.up) continue;
      if (animated && !c.anim) {
        this.autoPeel(c, k * 140);
        k++;
      } else if (!animated) this.finish(c);
    }
    this.dirty = true;
  }

  /** 並べ方（入れ物の大きさに合わせる） */
  private layout(): void {
    const W = this.cv.clientWidth;
    const H = this.cv.clientHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (W === this.W && H === this.H && dpr === this.dpr) return;
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    this.cv.width = Math.max(1, Math.round(W * dpr));
    this.cv.height = Math.max(1, Math.round(H * dpr));
    const n = this.cards.length;
    if (n === 0 || W === 0) return;
    // 縦長の画面で 3 枚以上は 2 段
    const rows = n >= 3 && H > W * 0.9 ? 2 : 1;
    const perRow = Math.ceil(n / rows);
    const gap = Math.max(10, W * 0.03);
    const ch = Math.min((H - gap * (rows + 1)) / rows, ((W - gap * (perRow + 1)) / perRow) * CARD_RATIO, 420);
    const cw = ch / CARD_RATIO;
    this.cards.forEach((c, i) => {
      const r = Math.floor(i / perRow);
      const inRow = r === rows - 1 ? n - perRow * (rows - 1) : perRow;
      const j = i - r * perRow;
      const rowW = inRow * cw + (inRow - 1) * gap;
      const nx = (W - rowW) / 2 + j * (cw + gap);
      const ny = (H - (rows * ch + (rows - 1) * gap)) / 2 + r * (ch + gap);
      // めくりの途中で並びが変わったら、めくりの量は札の大きさに合わせて伸ばす
      const k = c.w > 0 ? cw / c.w : 1;
      c.a0 = { x: c.a0.x * k, y: c.a0.y * k };
      c.d = { x: c.d.x * k, y: c.d.y * k };
      c.x = nx;
      c.y = ny;
      c.w = cw;
      c.h = ch;
    });
    // 札の四角（試験・調べもの用。並べ直したときだけ書く）
    this.cv.dataset.bcRects = this.cards.map((c) => `${c.id}:${Math.round(c.x)},${Math.round(c.y)},${Math.round(c.w)},${Math.round(c.h)}`).join(' ');
    this.dirty = true;
  }

  // ───────────── 指の動き ─────────────

  private local(e: PointerEvent): V {
    const r = this.cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private down(e: PointerEvent): void {
    if (this.drag) return;
    const p = this.local(e);
    const pad = 18;
    const c = this.cards.find((k) => !k.up && !k.anim && p.x >= k.x - pad && p.x <= k.x + k.w + pad && p.y >= k.y - pad && p.y <= k.y + k.h + pad);
    if (!c) return;
    e.preventDefault();
    this.cv.setPointerCapture(e.pointerId);
    // いちばん近い縁をつまむ（つまんだ点を縁に寄せる）
    const lx = Math.min(c.w, Math.max(0, p.x - c.x));
    const ly = Math.min(c.h, Math.max(0, p.y - c.y));
    const dl = lx;
    const dr = c.w - lx;
    const dt = ly;
    const db = c.h - ly;
    const m = Math.min(dl, dr, dt, db);
    if (m === dl) {
      c.a0 = { x: 0, y: ly };
      c.e = { x: 1, y: 0 };
    } else if (m === dr) {
      c.a0 = { x: c.w, y: ly };
      c.e = { x: -1, y: 0 };
    } else if (m === dt) {
      c.a0 = { x: lx, y: 0 };
      c.e = { x: 0, y: 1 };
    } else {
      c.a0 = { x: lx, y: c.h };
      c.e = { x: 0, y: -1 };
    }
    c.d = { x: 0, y: 0 };
    this.drag = { pid: e.pointerId, c, start: p, t0: performance.now(), moved: 0 };
    this.lastPeelLen = 0;
  }

  private move(e: PointerEvent): void {
    const g = this.drag;
    if (!g || g.pid !== e.pointerId) return;
    e.preventDefault();
    const p = this.local(e);
    const raw = { x: p.x - g.start.x, y: p.y - g.start.y };
    g.moved = Math.max(g.moved, len(raw));
    g.c.d = this.clampD(g.c, raw);
    this.dirty = true;
    // 紙の音（めくりが進んだときだけ。続けて鳴らしすぎない）
    const l = len(g.c.d);
    const now = performance.now();
    if (l - this.lastPeelLen > 14 && now - this.lastPeelSound > 110) {
      this.lastPeelSound = now;
      this.lastPeelLen = l;
      this.onPeel?.(Math.min(1, l / g.c.h));
    } else if (l < this.lastPeelLen - 20) this.lastPeelLen = l;
  }

  private up(e: PointerEvent, cancel = false): void {
    const g = this.drag;
    if (!g || g.pid !== e.pointerId) return;
    this.drag = null;
    const c = g.c;
    const dt = performance.now() - g.t0;
    if (!cancel && g.moved < 8 && dt < 450) {
      // 押しただけ: 横からめくって開く
      this.autoPeel(c, 0);
      return;
    }
    // 折り目がめくる向きの札の奥行きの 4 割より先まで来ていれば最後まで、そうでなければ戻す（角からの斜めのめくりも同じ物差し）
    if (!cancel && this.peeled(c) > 0.42) this.animTo(c, this.endD(c, c.d), 260, true);
    else this.animTo(c, { x: 0, y: 0 }, 240, false);
  }

  /** めくる向きの決まり: 内向きにだけ、横へのずれは内向きの量の 1.6 倍まで（角から対角へ斜めにめくれる） */
  private clampD(c: CardState, raw: V): V {
    const inw = dot(raw, c.e);
    if (inw <= 0) return { x: 0, y: 0 };
    const t = { x: -c.e.y, y: c.e.x };
    let lat = dot(raw, t);
    lat = Math.max(-inw * 1.6, Math.min(inw * 1.6, lat));
    // めくりすぎない（札の奥行きの 2 倍まで）
    const L = Math.abs(c.e.x) > 0 ? c.w : c.h;
    const k = Math.min(inw, L * 2) / inw;
    return { x: (c.e.x * inw + t.x * lat) * k, y: (c.e.y * inw + t.y * lat) * k };
  }

  /** めくれた割合（折り目までの長さ ÷ めくる向きの札の奥行き。0〜1） */
  private peeled(c: CardState): number {
    const l = len(c.d);
    if (l < 1e-3) return 0;
    const n = { x: c.d.x / l, y: c.d.y / l };
    let maxP = 0;
    for (const q of [
      { x: 0, y: 0 },
      { x: c.w, y: 0 },
      { x: 0, y: c.h },
      { x: c.w, y: c.h },
    ])
      maxP = Math.max(maxP, dot({ x: q.x - c.a0.x, y: q.y - c.a0.y }, n));
    return maxP > 0 ? Math.min(1, l / 2 / maxP) : 0;
  }

  /** 最後までめくった d（折り目が札の奥の角をすべて越える長さ） */
  private endD(c: CardState, d: V): V {
    const l = len(d);
    const n = l > 1e-3 ? { x: d.x / l, y: d.y / l } : c.e;
    let maxP = 0;
    for (const q of [
      { x: 0, y: 0 },
      { x: c.w, y: 0 },
      { x: 0, y: c.h },
      { x: c.w, y: c.h },
    ])
      maxP = Math.max(maxP, dot({ x: q.x - c.a0.x, y: q.y - c.a0.y }, n));
    const L = maxP * 2 + 6;
    return { x: n.x * L, y: n.y * L };
  }

  private autoPeel(c: CardState, delay: number): void {
    // 右の長い辺の真ん中から、少し斜めに（マークの列が先に見える）
    c.a0 = { x: c.w, y: c.h * 0.55 };
    c.e = { x: -1, y: 0 };
    c.d = { x: 0, y: 0 };
    c.anim = { from: { x: 0, y: 0 }, to: this.endD(c, { x: -1, y: -0.12 }), t0: performance.now() + delay, dur: 560, open: true };
    this.dirty = true;
  }

  private animTo(c: CardState, to: V, dur: number, open: boolean): void {
    c.anim = { from: { ...c.d }, to, t0: performance.now(), dur, open };
    this.dirty = true;
  }

  private finish(c: CardState): void {
    c.anim = null;
    c.d = { x: 0, y: 0 };
    if (c.up) return;
    c.up = true;
    this.onOpen?.(c.id);
  }

  // ───────────── 描く ─────────────

  /** 毎フレーム（動いている間だけ描き直す） */
  frame(): void {
    if (this.cards.length === 0) return;
    this.layout();
    const now = performance.now();
    for (const c of this.cards) {
      const a = c.anim;
      if (!a) continue;
      const t = Math.max(0, Math.min(1, (now - a.t0) / a.dur));
      // めくるときは速くなっていく、戻すときはゆっくり止まる
      const k = a.open ? t * t * (3 - 2 * t) * 0.6 + t * t * 0.4 : 1 - (1 - t) ** 3;
      c.d = { x: a.from.x + (a.to.x - a.from.x) * k, y: a.from.y + (a.to.y - a.from.y) * k };
      this.dirty = true;
      if (t >= 1) {
        if (a.open) this.finish(c);
        else {
          c.anim = null;
          c.d = { x: 0, y: 0 };
        }
      }
    }
    if (!this.dirty) return;
    this.dirty = false;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    for (const c of this.cards) this.drawCard(c);
  }

  private drawCard(c: CardState): void {
    const ctx = this.ctx;
    const pw = Math.round(c.w * this.dpr);
    const ph = Math.round(c.h * this.dpr);
    ctx.save();
    ctx.translate(c.x, c.y);
    // 札の影
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = c.w * 0.08;
    ctx.shadowOffsetY = c.w * 0.03;
    cardShape(ctx, 0, 0, c.w, c.h);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.restore();
    if (c.up) {
      ctx.drawImage(cardImage(c.card, pw, ph), 0, 0, c.w, c.h);
      ctx.restore();
      return;
    }
    const back = cardImage(null, pw, ph);
    const l = len(c.d);
    if (l < 0.5) {
      ctx.drawImage(back, 0, 0, c.w, c.h);
      ctx.restore();
      return;
    }
    const n = { x: c.d.x / l, y: c.d.y / l };
    const M = { x: c.a0.x + c.d.x / 2, y: c.a0.y + c.d.y / 2 };
    const B = (c.w + c.h) * 4;
    const t = { x: -n.y, y: n.x };
    // めくれた側（折り目より a0 の側）の半平面
    const lifted = (cx: CanvasRenderingContext2D) => {
      cx.beginPath();
      cx.moveTo(M.x + t.x * B, M.y + t.y * B);
      cx.lineTo(M.x - t.x * B, M.y - t.y * B);
      cx.lineTo(M.x - t.x * B - n.x * B, M.y - t.y * B - n.y * B);
      cx.lineTo(M.x + t.x * B - n.x * B, M.y + t.y * B - n.y * B);
      cx.closePath();
    };
    // 1) 伏せた札（まだめくれていない所）
    ctx.drawImage(back, 0, 0, c.w, c.h);
    // 2) めくれた所の下の表と、折り目の近くの陰
    ctx.save();
    cardShape(ctx, 0, 0, c.w, c.h);
    ctx.clip();
    lifted(ctx);
    ctx.clip();
    ctx.drawImage(cardImage(c.card, pw, ph), 0, 0, c.w, c.h);
    const sh = ctx.createLinearGradient(M.x, M.y, M.x - n.x * c.w * 0.16, M.y - n.y * c.w * 0.16);
    sh.addColorStop(0, 'rgba(0, 0, 0, 0.26)');
    sh.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sh;
    ctx.fillRect(-B, -B, B * 2, B * 2);
    ctx.restore();
    // 3) 折り返した紙が伏せた札に落とす影
    ctx.save();
    cardShape(ctx, 0, 0, c.w, c.h);
    ctx.clip();
    const sh2 = ctx.createLinearGradient(M.x, M.y, M.x + n.x * c.w * 0.18, M.y + n.y * c.w * 0.18);
    sh2.addColorStop(0, 'rgba(0, 0, 0, 0.4)');
    sh2.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sh2;
    ctx.fillRect(-B, -B, B * 2, B * 2);
    ctx.restore();
    // 4) 折り返した紙（めくれた所を折り目で裏返した形）。最後までめくる間に消える
    const endL = len(this.endD(c, c.d));
    const fade = Math.max(0, Math.min(1, (endL - l) / (endL * 0.25)));
    if (fade > 0.01) {
      ctx.save();
      const md = 2 * dot(M, n);
      ctx.transform(1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.y, 1 - 2 * n.y * n.y, md * n.x, md * n.y);
      cardShape(ctx, 0, 0, c.w, c.h);
      ctx.clip();
      lifted(ctx);
      ctx.clip();
      ctx.globalAlpha = fade;
      // 紙の裏（白い紙。折り目の近くは明るく、縁へ向かって少し暗く）
      const g = ctx.createLinearGradient(M.x, M.y, c.a0.x, c.a0.y);
      g.addColorStop(0, '#fffdf6');
      g.addColorStop(0.55, '#ece5d4');
      g.addColorStop(1, '#d9d0bb');
      ctx.fillStyle = g;
      ctx.fillRect(-B, -B, B * 2, B * 2);
      ctx.lineWidth = Math.max(1, c.w * 0.012);
      ctx.strokeStyle = '#b9ae95';
      cardShape(ctx, 0, 0, c.w, c.h);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  /** 札の画面の中の四角（演出の起点） */
  rectOf(id: string): DOMRect | null {
    const c = this.cards.find((k) => k.id === id);
    if (!c) return null;
    const r = this.cv.getBoundingClientRect();
    return new DOMRect(r.left + c.x, r.top + c.y, c.w, c.h);
  }
}
