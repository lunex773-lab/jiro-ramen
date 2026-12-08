// 地下カジノの台の画面の動き（オーナーの判断 2026-12-03: 座ったときの台の画面だけ・設定で「標準／短く／なし」）。
//
// 台の画面はサーバーから様子が届くたびに作り直す。そのままでは動きが途中で切れるので、
// 物（カード・牌・チップ）ごとに名前（key）を付けて覚えておき、
// - 初めて出た物には動き（配る・めくる・置く…）を付ける
// - 動きの途中で作り直されたら、動きを「始まった時刻から」続ける（animation-delay を負にする）
// - 座った最初の描画では、もう卓にある物は動かさない
// 動きは CSS（transform と opacity だけ）。iPhone でも軽い。動きの間もボタンはすぐ押せる（設計書 1-3）

export type FxLevel = 'normal' | 'short' | 'off';

/** 動きの長さの倍率（標準 1・短く 0.5・なし 0） */
export const fxScale = (l: FxLevel): number => (l === 'off' ? 0 : l === 'short' ? 0.5 : 1);

export interface EnterOpts {
  /** 何秒あとから（標準の長さで。設定の倍率を掛ける） */
  delay?: number;
  /** 動きの長さ（秒。標準の長さで） */
  dur?: number;
  /** どこから来るか（その要素の真ん中から、自分の真ん中へ動く。CSS の --fx-dx/--fx-dy） */
  from?: () => Element | null;
}

interface Run {
  kind: string;
  /** 始まる時刻（performance.now のミリ秒） */
  start: number;
  /** 長さ（ミリ秒） */
  dur: number;
}

export class TableAnim {
  private runs = new Map<string, Run>();
  private faces = new Map<string, boolean>();
  private seen = new Set<string>();
  private now = 0;
  private pending: { el: HTMLElement; from: () => Element | null }[] = [];
  /** 最初の描画は済んだか（済む前に卓にある物は動かさない） */
  private primed = false;

  constructor(private level: () => FxLevel) {}

  get k(): number {
    return fxScale(this.level());
  }

  /** 描画のはじめに呼ぶ */
  begin(): void {
    this.now = performance.now();
    this.pending = [];
  }

  /**
   * key の物を描いた。初めて出た物なら kind の動きを付ける（途中なら続きから）。
   * 同じ key でも kind が変われば、新しい動きとして始める
   */
  enter(el: HTMLElement, key: string, kind: string, o: EnterOpts = {}): void {
    const k = this.k;
    let run = this.runs.get(key);
    if (!run) {
      if (!this.primed || k === 0 || this.seen.has(key)) {
        this.seen.add(key);
        return;
      }
      run = { kind, start: this.now + (o.delay ?? 0) * 1000 * k, dur: Math.max(16, (o.dur ?? 0.3) * 1000 * k) };
      this.runs.set(key, run);
    }
    this.seen.add(key);
    if (this.now >= run.start + run.dur) return;
    el.classList.add('fx', `fx-${run.kind}`);
    el.style.animationDuration = `${run.dur}ms`;
    el.style.animationDelay = `${run.start - this.now}ms`;
    if (o.from) this.pending.push({ el, from: o.from });
  }

  /** 表か裏か: 裏から表になったら、めくる動き（key ごとに覚える） */
  face(el: HTMLElement, key: string, up: boolean, o: EnterOpts = {}): void {
    const before = this.faces.get(key);
    this.faces.set(key, up);
    if (before === false && up) {
      this.runs.delete(`${key}#flip`);
      this.seen.delete(`${key}#flip`);
    }
    if (up && (before === false || this.runs.has(`${key}#flip`))) this.enter(el, `${key}#flip`, 'flip', { dur: 0.32, ...o });
  }

  /** まだ出ていない物か（動きを付ける対象か）。並べて配るときの順番を決めるのに使う。覚えない */
  fresh(key: string): boolean {
    return this.primed && this.k > 0 && !this.seen.has(key) && !this.runs.has(key);
  }

  /** 一度だけの演出（チップが飛ぶ・光が走る など）: 初めてなら true を返して覚える。座った最初の描画・「なし」では false */
  once(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return this.primed && this.k > 0;
  }

  /** prefix で始まる動きを、すぐ終わったことにする（タップで飛ばす） */
  skip(prefix: string): void {
    const now = performance.now();
    for (const [key, r] of this.runs) if (key.startsWith(prefix)) r.start = now - r.dur - 1;
  }

  /** key の動きの進み具合（0〜1。動きがなければ 1） */
  progress(key: string): number {
    const r = this.runs.get(key);
    if (!r) return 1;
    return Math.max(0, Math.min(1, (performance.now() - r.start) / r.dur));
  }

  /** key の動きが今動いているか（新しく始まった直後も） */
  running(key: string): boolean {
    const r = this.runs.get(key);
    return !!r && performance.now() < r.start + r.dur;
  }

  /** 描画のおわりに呼ぶ（画面に入れたあと。「どこから来るか」の距離を測る） */
  end(root: HTMLElement): void {
    if (this.pending.length > 0) {
      const base = root.getBoundingClientRect();
      for (const { el, from } of this.pending) {
        const f = from();
        if (!f) continue;
        const a = f.getBoundingClientRect();
        const b = el.getBoundingClientRect();
        if (base.width === 0 || b.width === 0) continue;
        el.style.setProperty('--fx-dx', `${a.left + a.width / 2 - (b.left + b.width / 2)}px`);
        el.style.setProperty('--fx-dy', `${a.top + a.height / 2 - (b.top + b.height / 2)}px`);
      }
    }
    this.pending = [];
    this.primed = true;
    // 終わった動きを忘れる（覚えておく数を増やしすぎない）
    if (this.runs.size > 400) for (const [key, r] of this.runs) if (this.now > r.start + r.dur + 2000) this.runs.delete(key);
    if (this.seen.size > 2000) this.seen.clear();
  }
}

/**
 * 画面の作り直しと関係なく出す、短い演出の層（チップが飛ぶ・掛け声の大きな文字・光など）。
 * 台の画面の上に重ね、押せないようにする（pointer-events: none）
 */
export class FxLayer {
  readonly el: HTMLElement;

  constructor(
    private host: HTMLElement,
    private level: () => FxLevel,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'fx-layer';
    host.append(this.el);
  }

  get k(): number {
    return fxScale(this.level());
  }

  /** 要素を ms ミリ秒（標準の長さ。設定の倍率を掛ける）だけ出す */
  show(node: HTMLElement, ms: number): void {
    const k = this.k;
    if (k === 0) return;
    node.style.setProperty('--fx-k', String(k));
    this.el.append(node);
    window.setTimeout(() => node.remove(), ms * k + 50);
  }

  /** a の真ん中から b の真ん中へ、チップを n 枚飛ばす（delay 秒後から。標準の長さ） */
  chips(a: Element | null, b: Element | null, n = 4, delay = 0, color = 'gold'): void {
    const k = this.k;
    if (k === 0 || !a || !b) return;
    const base = this.host.getBoundingClientRect();
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    if (ra.width === 0 || rb.width === 0) return;
    const x0 = ra.left + ra.width / 2 - base.left;
    const y0 = ra.top + ra.height / 2 - base.top;
    const x1 = rb.left + rb.width / 2 - base.left;
    const y1 = rb.top + rb.height / 2 - base.top;
    for (let i = 0; i < Math.min(8, n); i++) {
      const c = document.createElement('i');
      c.className = `fx-chip ${color}`;
      c.style.left = `${x0}px`;
      c.style.top = `${y0}px`;
      c.style.setProperty('--fx-dx', `${x1 - x0 + (i % 3) * 4 - 4}px`);
      c.style.setProperty('--fx-dy', `${y1 - y0 - i * 3}px`);
      c.style.animationDuration = `${480 * k}ms`;
      c.style.animationDelay = `${(delay + i * 0.05) * 1000 * k}ms`;
      this.el.append(c);
      window.setTimeout(() => c.remove(), (delay + i * 0.05 + 0.5) * 1000 * k + 60);
    }
  }

  /** 位置（host の中の座標。px） */
  private center(at: Element | null): { x: number; y: number } {
    const base = this.host.getBoundingClientRect();
    if (!at) return { x: base.width / 2, y: base.height / 2 };
    const r = at.getBoundingClientRect();
    return { x: r.left + r.width / 2 - base.left, y: r.top + r.height / 2 - base.top };
  }

  /** 大きな文字をぱっと出す（麻雀の「ポン」「リーチ」など）。at の真ん中（なければ画面の真ん中）に、ms ミリ秒 */
  burst(at: Element | null, text: string, cls: string, ms = 900): HTMLElement | null {
    if (this.k === 0) return null;
    // 席の札から卓のまん中へ 3 割寄せ、画面の端で切れないように内側に収める
    const base = this.host.getBoundingClientRect();
    const c = this.center(at);
    const p = at ? { x: c.x + (base.width / 2 - c.x) * 0.3, y: c.y + (base.height / 2 - c.y) * 0.3 } : c;
    p.x = Math.max(base.width * 0.2, Math.min(base.width * 0.8, p.x));
    p.y = Math.max(base.height * 0.22, Math.min(base.height * 0.78, p.y));
    const b = document.createElement('div');
    b.className = `fx-burst ${cls}`;
    b.textContent = text;
    b.style.left = `${p.x}px`;
    b.style.top = `${p.y}px`;
    b.style.animationDuration = `${ms * this.k}ms`;
    this.show(b, ms);
    return b;
  }

  /** 画面が一瞬光る */
  flash(cls = ''): void {
    if (this.k === 0) return;
    const f = document.createElement('div');
    f.className = `fx-flash ${cls}`;
    f.style.animationDuration = `${450 * this.k}ms`;
    this.show(f, 450);
  }

  /** 点棒（リーチ棒）を a から b へ置く */
  stick(a: Element | null, b: Element | null): void {
    if (this.k === 0) return;
    const p = this.center(a);
    const q = this.center(b);
    const s = document.createElement('i');
    s.className = 'fx-stick';
    s.style.left = `${p.x}px`;
    s.style.top = `${p.y}px`;
    s.style.setProperty('--fx-dx', `${q.x - p.x}px`);
    s.style.setProperty('--fx-dy', `${q.y - p.y}px`);
    s.style.animationDuration = `${700 * this.k}ms`;
    this.show(s, 700);
  }

  /**
   * 麻雀の和了の大きな演出（オーナーの判断 2026-12-03: 派手に）。画面が光り、ロン／ツモの大きな文字と光の筋。
   * tier: 0 ふつう・1 満貫・2 跳満・3 倍満・4 三倍満・5 役満（強くなるほど光の筋が多く・長く）。ms は標準の長さ
   */
  agari(text: string, tier: number, ms: number): void {
    if (this.k === 0) return;
    this.flash(tier >= 5 ? 'gold' : '');
    const box = document.createElement('div');
    box.className = `fx-agari t${tier}`;
    box.style.setProperty('--fx-k', String(this.k));
    box.style.animationDuration = `${ms * this.k}ms`;
    const rays = document.createElement('div');
    rays.className = 'fx-rays';
    const word = document.createElement('b');
    word.className = 'fx-agari-word';
    word.textContent = text;
    word.style.animationDuration = `${ms * this.k}ms`;
    box.append(rays, word);
    if (tier >= 3) {
      const sp = document.createElement('div');
      sp.className = 'fx-sparks';
      for (let i = 0; i < (tier >= 5 ? 26 : 14); i++) {
        const d = document.createElement('i');
        d.style.left = `${(i * 37) % 100}%`;
        d.style.top = `${(i * 53) % 100}%`;
        d.style.animationDelay = `${((i * 0.13) % 1.2) * this.k}s`;
        sp.append(d);
      }
      box.append(sp);
    }
    this.show(box, ms);
  }

  /** 前の場所（rect）から b の真ん中へチップを飛ばす（描き直して元の要素がなくなったとき） */
  chipsFrom(ra: DOMRect, b: Element | null, n = 3): void {
    if (!b || ra.width === 0) return;
    const ghost = document.createElement('div');
    ghost.style.cssText = `position:fixed;left:${ra.left}px;top:${ra.top}px;width:${ra.width}px;height:${ra.height}px;pointer-events:none`;
    document.body.append(ghost);
    this.chips(ghost, b, n);
    ghost.remove();
  }

  /** a から b へ、伏せたカードを n 枚すべらせて消す（フォールド） */
  cards(a: Element | null, b: Element | null, n = 2): void {
    const k = this.k;
    if (k === 0 || !a || !b) return;
    const base = this.host.getBoundingClientRect();
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    if (ra.width === 0 || rb.width === 0) return;
    for (let i = 0; i < n; i++) {
      const c = document.createElement('i');
      c.className = 'fx-card';
      c.style.left = `${ra.left + ra.width / 2 - base.left}px`;
      c.style.top = `${ra.top + ra.height / 2 - base.top}px`;
      c.style.setProperty('--fx-dx', `${rb.left + rb.width / 2 - (ra.left + ra.width / 2) + i * 6}px`);
      c.style.setProperty('--fx-dy', `${rb.top + rb.height / 2 - (ra.top + ra.height / 2)}px`);
      c.style.animationDuration = `${450 * k}ms`;
      c.style.animationDelay = `${i * 60 * k}ms`;
      this.el.append(c);
      window.setTimeout(() => c.remove(), (520 + i * 60) * k + 60);
    }
  }

  clear(): void {
    this.el.replaceChildren();
  }
}

/** 数を数え上げる（from から to へ、ms ミリ秒。表示は fmt）。止める関数を返す */
export function countUp(el: HTMLElement, from: number, to: number, ms: number, fmt: (n: number) => string): () => void {
  let stop = false;
  if (ms <= 0 || from === to) {
    el.textContent = fmt(to);
    return () => undefined;
  }
  const t0 = performance.now();
  const step = () => {
    if (stop) return;
    const x = Math.min(1, (performance.now() - t0) / ms);
    el.textContent = fmt(Math.round(from + (to - from) * (1 - (1 - x) ** 3)));
    if (x < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return () => {
    stop = true;
    el.textContent = fmt(to);
  };
}
