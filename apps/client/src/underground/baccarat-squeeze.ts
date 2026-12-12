// バカラの「絞り」（統合カジノ G6 2026-12-12。オーナーの回答: 各自が自分の画面で絞る。通信はしない）。
// 伏せたカードの端をつまんで指を動かすと、本物の札と同じように紙が筒の形に丸まりながら持ち上がる（2026-12-12 オーナーの指示で作り直し）。
//   ・持ち上がった紙の裏側（= 札の表）が見え、角の数字とマーク（2 隅）や並んだマークが読める。めくれた跡は台（フェルト）が見える。
//   ・つまんだ縁はいつも指の下にあり、紙は指を追って曲がる（曲がりの半径はめくった量に合わせて少しずつ大きくなる）。
//   ・持ち上がった紙は台と札に影を落とし、丸まった所は向きに合わせて明るさが変わる。
// 半分近くまでめくって離すと最後まで裏返って開く（裏返りながら札ごとすべって、元の置き場所に表向きで重なる）。手前で離すと元に戻る（少しずつ何度でものぞける）。
// 横の長い辺からめくるとマークの列（足）が先に見え、角からめくると数字の角が見える。
// 押すだけ（動かさない）なら、長い辺から裏返して開く。「まとめて開ける」と時間切れでは全部開く。
// 描くのは 1 枚の Canvas（カードの所だけ。動いている間だけ描き直す）。丸まった所は細い帯に分け、帯ごとに伸び縮みさせて描く

import { cardImage, cardShape, CARD_RATIO } from './baccarat-cards';

interface V {
  x: number;
  y: number;
}

const PI = Math.PI;
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const len = (a: V) => Math.hypot(a.x, a.y);

/** 丸まりの半径のいちばん大きいとき（札の幅に対する割合） */
const CURL_R = 0.12;
/** 離したときに最後まで開く、めくりの割合（持ち上がった所の奥行き ÷ めくる向きの札の奥行き） */
const OPEN_AT = 0.42;
/** 丸まった所を分ける帯の数（立ち上がる所・折り返す所） */
const RISE_N = 7;
const FALL_N = 9;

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
  /** 終わったら裏返った札を置き場所へ戻して開く */
  open: boolean;
  /**
   * 開くとき: 裏返りながら札ごとすべらせて、上から見た札の広がりのまん中を置き場所のまん中に合わせる
   * （札のまん中を軸に裏返るように見え、裏返り終わると元の置き場所に表向きで重なる。画面の外や隣の札へ飛び出さない）。
   * ramp なら、指を離した所から少しずつ合わせる（離した瞬間に札が跳ばないように）
   */
  ramp: boolean;
  /** 今の進み（0〜1） */
  k: number;
}

/** 裏返った札を置き場所でまっすぐに直す動き（斜めにめくったときは回して戻す） */
interface Settle {
  t0: number;
  dur: number;
  /** 裏返った直後の札のまん中（札の左上から）と向き */
  from: V;
  a0: number;
  /** 置いたときの向き（0 か ±π。縦にめくると札は上下が逆さに置かれる。本物と同じ） */
  a1: number;
  /** 裏返る直前の丸まりの半径（影の続きに使う） */
  r: number;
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
  /** 開いた札の向き（0 か π） */
  rot: number;
  anim: Anim | null;
  settle: Settle | null;
}

interface Drag {
  pid: number;
  c: CardState;
  start: V;
  t0: number;
  moved: number;
}

/** 丸まり: めくる向き n、半径 r、紙が台から離れる線の位置 Ln（dot(p, n) = Ln の線） */
interface Curl {
  n: V;
  r: number;
  Ln: number;
}

/** 丸まった紙の 1 本の帯（画面の形・札の絵を写す変換・明るさ） */
interface Strip {
  pts: V[];
  m: [number, number, number, number, number, number];
  /** 帯の両端の、めくる向きの位置（明るさの濃淡に使う）と明るさ */
  p0: number;
  p1: number;
  v0: number;
  v1: number;
  /** true なら札の表が見えている */
  face: boolean;
}

/** 札の形（角の丸い四角）を多角形にしたもの（時計回り。角は 6 点） */
function cardPoly(w: number, h: number): V[] {
  const r = w * 0.07;
  const out: V[] = [];
  const corners: [number, number, number][] = [
    [w - r, r, -PI / 2],
    [w - r, h - r, 0],
    [r, h - r, PI / 2],
    [r, r, PI],
  ];
  for (const [cx, cy, a0] of corners)
    for (let i = 0; i <= 5; i++) {
      const a = a0 + (PI / 2) * (i / 5);
      out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
  return out;
}

/** 多角形を半平面（dot(p, n) >= k の側）で切る */
function clipHalf(poly: V[], n: V, k: number): V[] {
  const out: V[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const da = dot(a, n) - k;
    const db = dot(b, n) - k;
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

function polyPath(ctx: CanvasRenderingContext2D, pts: V[]): void {
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
  ctx.closePath();
}

/** 多角形の向き（画面の座標で時計回りなら正） */
function area(pts: V[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/**
 * 丸まった紙の明るさ（+ は明るく、- は暗く）。θ は丸まりの角度（0: 台の上、π/2: 縦に立つ、π: 裏返って上を向く）。
 * 光は真上から。縦に近いほど暗く、裏返る少し手前に細い照り返し
 */
function shade(th: number): number {
  if (th < PI / 2) return -0.5 * (1 - Math.cos(th)) ** 1.5;
  const lt = -Math.cos(Math.min(PI, th));
  return -0.5 * (1 - lt) ** 1.5 + 0.13 * Math.exp(-(((th - 0.8 * PI) / (0.07 * PI)) ** 2));
}

function rgba(v: number): string {
  return v >= 0 ? `rgba(255, 250, 236, ${v.toFixed(3)})` : `rgba(0, 0, 0, ${(-v).toFixed(3)})`;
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
    this.cards = cards.map((c) => ({ ...c, x: 0, y: 0, w: 0, h: 0, a0: { x: 0, y: 0 }, d: { x: 0, y: 0 }, e: { x: 1, y: 0 }, up: false, rot: 0, anim: null, settle: null }));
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

  /** 全部開く（まとめて開ける・時間切れ）。animated なら裏返して、少しずつずらして */
  openAll(animated: boolean): void {
    let k = 0;
    for (const c of this.cards) {
      if (c.up) continue;
      // 指でめくっている札も、指を離したことにする
      if (this.drag?.c === c) this.drag = null;
      if (!animated) {
        this.finish(c);
        continue;
      }
      // もう開きかけている札はそのまま
      if (c.settle || c.anim?.open) continue;
      if (len(c.d) > 2) this.animTo(c, this.endD(c, c.d), 320, true);
      else {
        this.autoPeel(c, k * 140);
        k++;
      }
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
      if (c.anim) {
        c.anim.from = { x: c.anim.from.x * k, y: c.anim.from.y * k };
        c.anim.to = { x: c.anim.to.x * k, y: c.anim.to.y * k };
      }
      if (c.settle) {
        c.settle.from = { x: c.settle.from.x * k, y: c.settle.from.y * k };
        c.settle.r *= k;
      }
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
    const c = this.cards.find((k) => !k.up && !k.anim && !k.settle && p.x >= k.x - pad && p.x <= k.x + k.w + pad && p.y >= k.y - pad && p.y <= k.y + k.h + pad);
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
      // 押しただけ: 空いている向きへ裏返して開く
      this.autoPeel(c, 0);
      return;
    }
    // 紙が台から離れた所がめくる向きの札の奥行きの 4 割ほどより先なら最後まで、そうでなければ戻す（角からの斜めのめくりも同じ物差し）
    if (!cancel && this.peeled(c) > OPEN_AT) this.animTo(c, this.endD(c, c.d), 300, true);
    else this.animTo(c, { x: 0, y: 0 }, 260, false);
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

  /**
   * 丸まりの形。つまんだ縁が指の下（a0 + d）に来るように、紙が台から離れる線を決める:
   * 離れる線から縁までの紙の長さ λ は、半円に丸まる分 πr と、折り返して指まで戻る分に分かれるので λ = (|d| + πr) / 2
   */
  private curl(c: CardState, d: V = c.d): Curl | null {
    const l = len(d);
    if (l < 0.5) return null;
    const n = { x: d.x / l, y: d.y / l };
    const r = Math.min(c.w * CURL_R, l * 0.22);
    return { n, r, Ln: dot(c.a0, n) + (l + PI * r) / 2 };
  }

  /** めくる向きの札の奥行き（つまんだ点から、いちばん遠い角まで） */
  private depth(c: CardState, n: V): number {
    let maxP = 0;
    for (const q of [
      { x: 0, y: 0 },
      { x: c.w, y: 0 },
      { x: 0, y: c.h },
      { x: c.w, y: c.h },
    ])
      maxP = Math.max(maxP, dot({ x: q.x - c.a0.x, y: q.y - c.a0.y }, n));
    return maxP;
  }

  /** めくれた割合（紙が台から離れた所までの長さ ÷ めくる向きの札の奥行き。0〜1） */
  private peeled(c: CardState): number {
    const k = this.curl(c);
    if (!k) return 0;
    const maxP = this.depth(c, k.n);
    return maxP > 0 ? Math.min(1, (k.Ln - dot(c.a0, k.n)) / maxP) : 0;
  }

  /** 最後までめくった d（紙がすべて台から離れ、丸まりも抜けて平らに裏返る長さ） */
  private endD(c: CardState, d: V): V {
    const l = len(d);
    const n = l > 1e-3 ? { x: d.x / l, y: d.y / l } : c.e;
    const r = c.w * CURL_R;
    const L = Math.max(2 * (this.depth(c, n) + PI * r + 2) - PI * r, r / 0.22 + 1);
    return { x: n.x * L, y: n.y * L };
  }

  /** 札の左右の空いている広さ（ほかの札と Canvas の端まで） */
  private room(c: CardState): { left: number; right: number } {
    let left = c.x;
    let right = this.W - c.x - c.w;
    for (const o of this.cards) {
      if (o === c || o.y >= c.y + c.h || o.y + o.h <= c.y) continue;
      if (o.x + o.w <= c.x + 1) left = Math.min(left, c.x - o.x - o.w);
      if (o.x >= c.x + c.w - 1) right = Math.min(right, o.x - c.x - c.w);
    }
    return { left, right };
  }

  /**
   * 押しただけ・まとめて開ける: 長い辺から少し斜めに裏返す（マークの列が先に見える）。
   * 裏返る紙は左右の空いている広い側へ出す（隣の札にかぶりにくい）
   */
  private autoPeel(c: CardState, delay: number): void {
    const rm = this.room(c);
    const toLeft = rm.left >= rm.right;
    c.a0 = { x: toLeft ? c.w : 0, y: c.h * 0.55 };
    c.e = { x: toLeft ? -1 : 1, y: 0 };
    c.d = { x: 0, y: 0 };
    this.animTo(c, this.endD(c, { x: toLeft ? -1 : 1, y: -0.06 }), 640, true, false);
    c.anim!.t0 += delay;
  }

  private animTo(c: CardState, to: V, dur: number, open: boolean, ramp = true): void {
    c.anim = { from: { ...c.d }, to, t0: performance.now(), dur, open, ramp, k: 0 };
    this.dirty = true;
  }

  /** 上から見た札の広がり（めくる向きの位置の範囲）のまん中を、置き場所のまん中に合わせるのに要るずらし（めくる向きに） */
  private centerShift(c: CardState, k: Curl): number {
    const { n, r, Ln } = k;
    let cMin = Infinity;
    let cMax = -Infinity;
    for (const q of [
      { x: 0, y: 0 },
      { x: c.w, y: 0 },
      { x: 0, y: c.h },
      { x: c.w, y: c.h },
    ]) {
      cMin = Math.min(cMin, dot(q, n));
      cMax = Math.max(cMax, dot(q, n));
    }
    let lo = Infinity;
    let hi = -Infinity;
    const span = (a: number, b: number) => {
      lo = Math.min(lo, a, b);
      hi = Math.max(hi, a, b);
    };
    // 台に残っている所
    if (Ln < cMax) span(Math.max(Ln, cMin), cMax);
    // 持ち上がった紙（台から離れる線からの紙の長さ sA〜sB）
    const sA = Math.max(0, Ln - cMax);
    const sB = Ln - cMin;
    const q = PI * r;
    // 丸まった所（Ln − r·sin(s/r)。縦に立つ所 s = πr/2 がいちばん外）
    const s0 = sA;
    const s1 = Math.min(sB, q);
    if (r > 0 && s1 > s0) {
      const a0 = Math.sin(s0 / r);
      const a1 = Math.sin(s1 / r);
      const top = s0 <= q / 2 && s1 >= q / 2 ? 1 : Math.max(a0, a1);
      span(Ln - r * top, Ln - r * Math.min(a0, a1));
    }
    // 平らに裏返った所
    if (sB > q) span(Ln + Math.max(sA, q) - q, Ln + sB - q);
    return lo <= hi ? dot({ x: c.w / 2, y: c.h / 2 }, n) - (lo + hi) / 2 : 0;
  }

  /**
   * 裏返り終わった札（ずらしで置き場所のまん中に来ている）を、まっすぐに直して開く。
   * 平らに裏返った札は「表の左右を逆にして、めくる向き n に垂直な線で折り返した形」= 札を 2·(n の角度) だけ回した形
   */
  private startSettle(c: CardState): void {
    const k = this.curl(c);
    c.anim = null;
    if (!k) {
      this.finish(c);
      return;
    }
    const { n, r } = k;
    const ang = Math.atan2(2 * n.x * n.y, 2 * n.x * n.x - 1);
    const a1 = Math.round(ang / PI) * PI;
    // 大きく回すときは少しゆっくり
    c.settle = { t0: performance.now(), dur: 200 + (Math.abs(a1 - ang) / PI) * 220, from: { x: c.w / 2, y: c.h / 2 }, a0: ang, a1, r };
    c.d = { x: 0, y: 0 };
    this.dirty = true;
  }

  private finish(c: CardState): void {
    c.anim = null;
    c.d = { x: 0, y: 0 };
    if (c.settle) c.rot = Math.abs(Math.round(c.settle.a1 / PI)) % 2 === 1 ? PI : 0;
    c.settle = null;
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
      const s = c.settle;
      if (s) {
        this.dirty = true;
        if (now - s.t0 >= s.dur) this.finish(c);
        continue;
      }
      const a = c.anim;
      if (!a) continue;
      const t = Math.max(0, Math.min(1, (now - a.t0) / a.dur));
      // めくるときは速くなっていく、戻すときはゆっくり止まる
      const k = a.open ? t * t * (3 - 2 * t) * 0.6 + t * t * 0.4 : 1 - (1 - t) ** 3;
      c.d = { x: a.from.x + (a.to.x - a.from.x) * k, y: a.from.y + (a.to.y - a.from.y) * k };
      a.k = k;
      this.dirty = true;
      if (t >= 1) {
        if (a.open) {
          c.d = { ...a.to };
          this.startSettle(c);
        } else {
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
    // 動いている札は後に描く（裏返った紙が隣の札の上に来るように）
    const busy = (c: CardState) => !!(c.anim || c.settle || len(c.d) >= 0.5);
    for (const c of this.cards) if (!busy(c)) this.drawCard(c, now);
    for (const c of this.cards) if (busy(c)) this.drawCard(c, now);
  }

  /**
   * 形の影を落とす。ふつうは形を黒く塗る（黒い形は、この後に描く札で隠れる）。
   * only なら影だけ（形は Canvas の外に塗り、影だけを元の場所へずらす。丸まった紙の帯の継ぎ目に黒が透けないように）
   */
  private shadowed(path: () => void, blur: number, ox: number, oy: number, a: number, only = false): void {
    const ctx = this.ctx;
    ctx.save();
    // 影のずれとぼかしは Canvas の画素で数える（拡大・回転の影響を受けない）
    const far = only ? (this.W + this.H) * 2 + 1000 : 0;
    if (only) ctx.translate(-far, 0);
    ctx.shadowColor = `rgba(0, 0, 0, ${a.toFixed(3)})`;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetX = ox + far * this.dpr;
    ctx.shadowOffsetY = oy;
    ctx.beginPath();
    path();
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.restore();
  }

  private drawCard(c: CardState, now: number): void {
    const ctx = this.ctx;
    const pw = Math.round(c.w * this.dpr);
    const ph = Math.round(c.h * this.dpr);
    ctx.save();
    ctx.translate(c.x, c.y);
    if (c.settle) this.drawSettle(c, c.settle, now, pw, ph);
    else if (c.up) {
      ctx.translate(c.w / 2, c.h / 2);
      ctx.rotate(c.rot);
      this.shadowed(() => cardShape(ctx, -c.w / 2, -c.h / 2, c.w, c.h), c.w * 0.08, 0, c.w * 0.03, 0.55);
      ctx.drawImage(cardImage(c.card, pw, ph), -c.w / 2, -c.h / 2, c.w, c.h);
    } else {
      const k = this.curl(c);
      const a = c.anim;
      // 開くときは、裏返りながら札ごとすべらせて置き場所のまん中へ
      if (a?.open && k) {
        const sh = this.centerShift(c, k) * (a.ramp ? a.k : 1);
        ctx.translate(k.n.x * sh, k.n.y * sh);
      }
      if (k) this.drawCurl(c, k, pw, ph);
      else {
        this.shadowed(() => cardShape(ctx, 0, 0, c.w, c.h), c.w * 0.08, 0, c.w * 0.03, 0.55);
        ctx.drawImage(cardImage(null, pw, ph), 0, 0, c.w, c.h);
      }
    }
    ctx.restore();
  }

  /**
   * めくっている札。めくる向き n に沿って、紙が台から離れる線からの紙の長さ s ごとに置き場所が決まる:
   *   s ≤ πr/2: 立ち上がる所（札の裏が見える）。πr/2 < s ≤ πr: 上で折り返す所（札の表が見える）。s > πr: 平らに裏返った所（札の表）。
   *   上から見た位置は、丸まりの所が Ln − r·sin(s/r)、平らな所が Ln + (s − πr)。
   * 帯ごとに、この位置の動きを両端で合わせた伸び縮み（と左右の反転）で札の絵を写す
   */
  private drawCurl(c: CardState, k: Curl, pw: number, ph: number): void {
    const ctx = this.ctx;
    const { n, r, Ln } = k;
    const q = PI * r;
    const poly = cardPoly(c.w, c.h);
    const back = cardImage(null, pw, ph);
    // 1) 台に残っている所（持ち上がった跡は何も描かない = 台のフェルトが見える）
    const flat = clipHalf(poly, n, Ln);
    if (flat.length >= 3) {
      this.shadowed(() => polyPath(ctx, flat), c.w * 0.08, 0, c.w * 0.03, 0.55);
      ctx.save();
      ctx.beginPath();
      polyPath(ctx, flat);
      ctx.clip();
      ctx.drawImage(back, 0, 0, c.w, c.h);
      ctx.restore();
    }
    // 2) 持ち上がった紙を帯に分ける
    let minP = Infinity;
    for (const p of poly) minP = Math.min(minP, dot(p, n));
    const sMax = Ln - minP;
    const g = (s: number) => (s <= q ? -r * Math.sin(s / r) : s - q);
    const neg = { x: -n.x, y: -n.y };
    const strips: Strip[] = [];
    const add = (s0: number, s1: number, face: boolean) => {
      if (s0 >= sMax || s1 <= s0) return;
      const al = -(g(s1) - g(s0)) / (s1 - s0);
      if (Math.abs(al) < 1e-4) return;
      const be = Ln + g(s0) - al * (Ln - s0);
      // 前の帯との継ぎ目が透けないよう、前の帯の側へ少し（画面で 0.8 px ほど）重ねる
      const ov = Math.min((s1 - s0) * 0.5, 0.8 / Math.abs(al));
      const band = clipHalf(clipHalf(poly, n, Ln - s1), neg, -(Ln - s0 + ov));
      if (band.length < 3) return;
      const K = al - 1;
      const map = (p: V): V => {
        const m = K * dot(p, n) + be;
        return { x: p.x + m * n.x, y: p.y + m * n.y };
      };
      strips.push({
        pts: band.map(map),
        m: [1 + K * n.x * n.x, K * n.x * n.y, K * n.x * n.y, 1 + K * n.y * n.y, be * n.x, be * n.y],
        p0: Ln + g(s0),
        p1: Ln + g(s1),
        v0: shade(Math.min(PI, s0 / r)),
        v1: shade(Math.min(PI, s1 / r)),
        face,
      });
    };
    for (let i = 0; i < RISE_N; i++) add((q / 2) * (i / RISE_N), (q / 2) * ((i + 1) / RISE_N), false);
    for (let i = 0; i < FALL_N; i++) add(q / 2 + (q / 2) * (i / FALL_N), q / 2 + (q / 2) * ((i + 1) / FALL_N), true);
    add(q, Math.max(q, sMax) + 2, true);
    if (strips.length === 0) return;
    // 3) 持ち上がった紙が台と札に落とす影（高く持ち上がるほど遠く、ぼやける）
    this.shadowed(
      () => {
        for (const st of strips) polyPath(ctx, area(st.pts) >= 0 ? st.pts : [...st.pts].reverse());
      },
      Math.min(40, r * 0.9 + 3),
      r * 0.35,
      r * 0.9,
      0.5,
      true,
    );
    // 4) 低い所から順に（立ち上がる所は札の裏、折り返した所は札の表）
    const face = cardImage(c.card, pw, ph);
    const B = (c.w + c.h) * 4;
    for (const st of strips) {
      ctx.save();
      ctx.beginPath();
      polyPath(ctx, st.pts);
      ctx.clip();
      ctx.save();
      ctx.transform(...st.m);
      if (st.face) {
        // 伏せた札の表は、上から見ると左右が逆に付いている（裏返すと正しい向きになる）
        ctx.transform(-1, 0, 0, 1, c.w, 0);
        ctx.drawImage(face, 0, 0, c.w, c.h);
      } else ctx.drawImage(back, 0, 0, c.w, c.h);
      ctx.restore();
      if (Math.abs(st.v0) > 0.005 || Math.abs(st.v1) > 0.005) {
        if (Math.abs(st.p1 - st.p0) > 0.01) {
          const gr = ctx.createLinearGradient(n.x * st.p0, n.y * st.p0, n.x * st.p1, n.y * st.p1);
          gr.addColorStop(0, rgba(st.v0));
          gr.addColorStop(1, rgba(st.v1));
          ctx.fillStyle = gr;
        } else ctx.fillStyle = rgba((st.v0 + st.v1) / 2);
        ctx.fillRect(-B, -B, B * 2, B * 2);
      }
      ctx.restore();
    }
  }

  /** 裏返った札を置き場所でまっすぐに直す（少し持ち上がって、影が離れてから重なる） */
  private drawSettle(c: CardState, s: Settle, now: number, pw: number, ph: number): void {
    const ctx = this.ctx;
    const t = Math.max(0, Math.min(1, (now - s.t0) / s.dur));
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    const lift = Math.sin(PI * t);
    ctx.translate(s.from.x + (c.w / 2 - s.from.x) * e, s.from.y + (c.h / 2 - s.from.y) * e);
    ctx.rotate(s.a0 + (s.a1 - s.a0) * e);
    const sc = 1 + 0.035 * lift;
    ctx.scale(sc, sc);
    const r0 = Math.min(40, s.r * 0.9 + 3);
    this.shadowed(
      () => cardShape(ctx, -c.w / 2, -c.h / 2, c.w, c.h),
      r0 + (c.w * 0.08 - r0) * e + c.w * 0.05 * lift,
      s.r * 0.35 * (1 - e),
      s.r * 0.9 + (c.w * 0.03 - s.r * 0.9) * e + c.w * 0.04 * lift,
      0.5 + 0.05 * e,
    );
    ctx.drawImage(cardImage(c.card, pw, ph), -c.w / 2, -c.h / 2, c.w, c.h);
  }

  /** 札の画面の中の四角（演出の起点） */
  rectOf(id: string): DOMRect | null {
    const c = this.cards.find((k) => k.id === id);
    if (!c) return null;
    const r = this.cv.getBoundingClientRect();
    return new DOMRect(r.left + c.x, r.top + c.y, c.w, c.h);
  }
}
