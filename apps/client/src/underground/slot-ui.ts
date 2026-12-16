// 地下のスロットの画面（オーナーの指示 2026-12-02・スロットシステム詳細設計書 v1.0）。全画面の台。
// BET → レバー → 左・中・右の STOP。リールは実機と同じ約 80 回転（1 秒に 28 コマ）で回し、押した瞬間に中段へ来るコマを
// サーバーへ送る（通信が遅れても押した位置はずれない）。止まる位置（すべり最大 4 コマ）はサーバーが決める。
// JIRO! ランプ・CREDIT と PAY・データカウンター（今と前の区間）・コインの追加・精算。ボーナス中の帯と音楽。
// ジャックポットを当てた人には、画面いっぱいの JACKPOT・降り注ぐコイン・数え上がる金額・ファンファーレ
// 統合修正 v2.0 PHASE 3（オーナーの判断 Q7）: 中段＋斜め 2 ラインが有効（窓に 3 本の線）。BET の横で 1〜3BET を選び、
// 何枚・いくら賭けるかを先に出す。そろったラインと図柄を光らせ、データカウンターの「最近」に 10 ゲームの記録
import { SLOT, SLOT_LINES, slotBlockLabel, slotLine, type SlotData, type SlotLogEntry, type SlotView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';
import { drawReel } from './slot-art';
import type { SlotSound } from './slot-sound';
import { countUp, fxScale, type FxLevel } from './casino-anim';

export interface SlotUiOps {
  /** レバー（BET の倍率も一緒に送る。1〜3）。うまくいけば true */
  spin(mult: number): Promise<boolean>;
  stop(reel: number, press: number): void;
  /** コインを追加で買う */
  buy(): void;
  /** 精算して席を立つ */
  leave(): void;
  /** 会社の今の所持金 */
  money(): number;
}

/** 1 秒に進むコマ（80 回転 × 21 コマ ÷ 60 秒） */
const FRAMES_PER_SEC = (SLOT.rpm * SLOT.reelLen) / 60;
/** レバーのあと、止められるようになるまで（リールが速さに乗るまで） */
const STOP_READY_MS = 300;
const mod = (n: number) => ((n % SLOT.reelLen) + SLOT.reelLen) % SLOT.reelLen;

/** 台の周りのランプ n 個のうち i 番目の場所（上の辺 → 右 → 下 → 左の順に一周） */
function chasePos(i: number, n: number): string {
  const per = n / 4;
  const side = Math.floor(i / per);
  const t = ((i % per) + 0.5) / per;
  const [l, tp] = side === 0 ? [t, 0] : side === 1 ? [1, t] : side === 2 ? [1 - t, 1] : [0, 1 - t];
  return `left:${(l * 100).toFixed(1)}%;top:${(tp * 100).toFixed(1)}%;animation-delay:calc(${((i / n) * 1.2).toFixed(3)}s * var(--fx-k, 1))`;
}

interface ReelAnim {
  /** 中段のコマ（小数は回転の途中。巻き戻さない通しの値） */
  pos: number;
  spinning: boolean;
  /** 押したコマ（通しの値） */
  pressAbs: number | null;
  /** 止まる位置（通しの値） */
  target: number | null;
  /** 止まった時刻（止まるときの小さな揺れ。performance.now） */
  bounce: number | null;
}

/** 止まるときの揺れ（実機のリールの「カクッ」）: 少し行き過ぎて戻る。t はミリ秒、k は演出の長さの倍率 */
export function reelBounce(t: number, k: number): number {
  if (k === 0 || t < 0 || t > 220 * k) return 0;
  const x = t / (220 * k);
  return 0.16 * Math.sin(x * Math.PI * 2.2) * (1 - x) ** 2;
}

const num = (n: number) => n.toLocaleString('ja-JP');
const SVG_NS = 'http://www.w3.org/2000/svg';
/** 役の名前（最近のゲームの記録） */
const KIND_LABEL: Record<NonNullable<SlotLogEntry['k']>, string> = { big: 'BIG', reg: 'REG', bell: 'ベル', replay: 'リプレイ', melon: 'スイカ', cherry: 'チェリー' };
/** ラインの短い名前（中段・右下がり・右上がり） */
const LINE_MARK = ['中', '＼', '／'];

/** 次のゲームの BET（ボーナス中・リプレイは倍率が決まっている。core の slotNextBet と同じ決まり） */
export function slotBetOf(v: Pick<SlotView, 'bet' | 'bonus' | 'replay' | 'replayMult'>, mult: number): { mult: number; coins: number; locked: 'bonus' | 'replay' | null } {
  if (v.bonus) {
    const k = v.bonus.mult ?? 1;
    return { mult: k, coins: v.bet * k, locked: 'bonus' };
  }
  if (v.replay) return { mult: v.replayMult ?? 1, coins: 0, locked: 'replay' };
  return { mult, coins: v.bet * mult, locked: null };
}

export class SlotUi {
  readonly el: HTMLElement;
  private view: SlotView | null = null;
  private reels: ReelAnim[] = [0, 1, 2].map(() => ({ pos: 0, spinning: false, pressAbs: null, target: null, bounce: null }));
  /** そろった図柄を光らせる（そろったラインのコマ。チェリーは左だけ）。jp はジャックポット（中段が速く・長く金色に） */
  private win: { at: number; dur: number; cells: { reel: number; row: number }[]; lines: number[]; jp: boolean } | null = null;
  /** 選んでいる BET の倍率（1〜3BET） */
  private mult = 1;
  /** CREDIT を数え上げている間（描き直しで上書きしない） */
  private creditBusy = 0;
  private stopCredit: (() => void) | null = null;
  private machineEl!: HTMLElement;
  private jpStage: number | null = null;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private spinLocal = 0;
  private spinAt = -1;
  private betIn = false;
  private pendingLever = false;
  private lastTick = performance.now();
  private dataTab: 'cur' | 'prev' | 'log' = 'cur';
  private prev: { lamp: boolean; bonus: string | null; spin: boolean; replay: boolean } = { lamp: false, bonus: null, spin: false, replay: false };
  private jpTimer: number | null = null;
  private keyHandler = (e: KeyboardEvent) => this.onKey(e);
  // 部品
  private creditEl = h('b', { class: 'slx-seg', 'data-slot-credit': '' }, '0');
  private payEl = h('b', { class: 'slx-seg', 'data-slot-pay': '' }, '0');
  private betLamp = h('span', { class: 'slx-betlamp' }, 'BET');
  private lampEl = h('div', { class: 'slx-lamp', 'data-slot-lamp': '' }, 'JIRO!');
  private lcd = h('div', { class: 'slx-lcd', 'data-slot-lcd': '' });
  private stopBtns: HTMLButtonElement[];
  private betBtn: HTMLButtonElement;
  private leverBtn: HTMLButtonElement;
  private waitEl = h('span', { class: 'slx-wait' });
  private moneyEl = h('span', { class: 'cas-money' });
  private jpEl = h('span', { class: 'slx-jptop', 'data-slot-jp': '' });
  private dataEl = h('div', { class: 'slx-data', 'data-slot-data': '' });
  private titleEl = h('div', { class: 'slx-title' });
  private multBtns: HTMLButtonElement[];
  private betInfo = h('div', { class: 'slx-betinfo', 'data-slot-betinfo': '' });
  /** 窓の 3 本のライン（中段・右下がり・右上がり） */
  private lineEls: SVGLineElement[] = [];
  private overlay = h('div', { class: 'slx-jp', hidden: true, 'data-slot-jackpot': '' });

  constructor(
    private myId: string,
    private ops: SlotUiOps,
    private sound: SlotSound,
    private fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.canvas = h('canvas', { class: 'slx-canvas', 'data-slot-reels': '' }) as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
    const stop = (r: number) => {
      const b = h('button', { class: 'slx-stop', 'data-slot-stop': String(r), 'aria-label': `${['左', '中', '右'][r]}のリールを止める` }, 'STOP') as HTMLButtonElement;
      // 押した瞬間の位置を使う（click より早い pointerdown）
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.pressStop(r);
      });
      return b;
    };
    this.stopBtns = [stop(0), stop(1), stop(2)];
    this.betBtn = h('button', { class: 'slx-bet', 'data-slot-bet': '', onclick: () => this.pressBet() }, h('span', null, 'BET')) as HTMLButtonElement;
    this.multBtns = [1, 2, 3].map(
      (k) => h('button', { class: 'slx-mult', 'data-slot-mult': String(k), 'aria-label': `${k}BET`, onclick: () => this.pickMult(k) }, h('b', null, String(k)), h('small', null, 'BET')) as HTMLButtonElement,
    );
    // 窓の 3 本のライン（y は段の真ん中: 上段 1/6・中段 1/2・下段 5/6）
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'slx-lines');
    svg.setAttribute('data-slot-lines', '');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const yOf = (row: number) => 50 - row * (100 / 3);
    for (let i = 0; i < SLOT_LINES.length; i++) {
      const L = SLOT_LINES[i]!;
      const ln = document.createElementNS(SVG_NS, 'line');
      ln.setAttribute('x1', '0');
      ln.setAttribute('x2', '100');
      ln.setAttribute('y1', String(yOf(L.rows[0])));
      ln.setAttribute('y2', String(yOf(L.rows[2])));
      ln.setAttribute('vector-effect', 'non-scaling-stroke');
      ln.setAttribute('data-line', L.id);
      svg.appendChild(ln);
      this.lineEls.push(ln);
    }
    this.leverBtn = h('button', { class: 'slx-lever', 'data-slot-lever': '' }, h('span', { class: 'slx-knob' }), h('small', null, 'レバー')) as HTMLButtonElement;
    this.leverBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.pressLever();
    });
    const machine = h(
      'div',
      { class: 'slx-machine' },
      this.titleEl,
      this.lcd,
      h('div', { class: 'slx-window' }, this.canvas, svg),
      h(
        'div',
        { class: 'slx-panel' },
        this.lampEl,
        h('div', { class: 'slx-disp' }, h('small', null, 'CREDIT'), this.creditEl),
        this.betLamp,
        h('div', { class: 'slx-disp' }, h('small', null, 'PAYOUT'), this.payEl),
      ),
      h('div', { class: 'slx-stops' }, this.stopBtns),
      // ジャックポットのとき、台の周りのランプを順に点ける（統合演出設計書 7-5）
      h('div', { class: 'slx-chase', 'aria-hidden': 'true' }, Array.from({ length: 28 }, (_, i) => h('i', { style: chasePos(i, 28) }))),
    );
    this.machineEl = machine;
    const left = h('div', { class: 'slx-left' }, this.betBtn, h('div', { class: 'slx-mults', 'data-slot-mults': '' }, this.multBtns), this.betInfo, this.leverBtn, this.waitEl);
    const right = h(
      'div',
      { class: 'slx-right' },
      this.dataEl,
      h('button', { class: 'cas-btn yellow slx-buy', 'data-slot-buy': '', onclick: () => this.ops.buy() }, 'コインを買う'),
    );
    const top = h(
      'div',
      { class: 'cas-top slx-topbar' },
      this.jpEl,
      h('div', { class: 'cas-right' }, this.moneyEl, h('button', { class: 'cas-btn small ghost', 'data-slot-leave': '', onclick: () => this.ops.leave() }, '精算して立つ')),
    );
    this.el = h('div', { class: 'cas cas-slot', 'data-slot-panel': '' }, h('div', { class: 'cas-safe' }, h('div', { class: 'slx-main' }, left, machine, right)), top, this.overlay);
    window.addEventListener('keydown', this.keyHandler);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement) return;
    const k = e.key.toLowerCase();
    if (k === 'b') this.pressBet();
    else if (k === ' ' || k === 'enter') this.pressLever();
    else if (k === 'z' || k === '1') this.pressStop(0);
    else if (k === 'x' || k === '2') this.pressStop(1);
    else if (k === 'c' || k === '3') this.pressStop(2);
    else return;
    e.preventDefault();
  }

  private mine(): boolean {
    return this.view?.seat?.pid === this.myId;
  }

  private canBet(): boolean {
    const v = this.view;
    if (!v || !this.mine() || v.spin || this.reels.some((r) => r.spinning)) return false;
    return (v.seat?.credits ?? 0) >= slotBetOf(v, this.mult).coins;
  }

  private pressBet(): void {
    this.sound.unlock();
    const v = this.view;
    if (!v || this.betIn || v.replay) return;
    if (!this.canBet()) {
      const next = slotBetOf(v, this.mult);
      if (this.mine() && !v.spin && (v.seat?.credits ?? 0) < next.coins) this.flash(`コインが足りません（${next.mult}BET は ${num(next.coins)}枚）。「コインを買う」で足せます`);
      return;
    }
    this.betIn = true;
    this.sound.bet();
    this.render();
  }

  /** 1〜3BET を選ぶ（ボーナス中・リプレイは決まった倍率なので選べない。BET を入れたあとでも、レバーの前なら選び直せる） */
  private pickMult(k: number): void {
    this.sound.unlock();
    const v = this.view;
    if (!v || !this.mine() || v.spin || this.reels.some((r) => r.spinning)) return;
    const locked = slotBetOf(v, k).locked;
    if (locked) {
      this.flash(locked === 'bonus' ? `ボーナス中は ${slotBetOf(v, k).mult}BET のままです` : `リプレイは ${slotBetOf(v, k).mult}BET のまま回ります`);
      return;
    }
    if (k === this.mult) return;
    this.mult = k;
    // 入れた BET が足りなくなったら入れ直し
    if (this.betIn && !this.canBet()) this.betIn = false;
    this.sound.bet();
    this.render();
  }

  private pressLever(): void {
    this.sound.unlock();
    const v = this.view;
    if (!v || !this.mine() || v.spin || this.reels.some((r) => r.spinning)) return;
    if (!this.betIn && !v.replay) {
      // BET してからレバー（実機と同じ）。押し忘れたときは BET ボタンを光らせる
      this.betBtn.classList.remove('nudge');
      void this.betBtn.offsetWidth;
      this.betBtn.classList.add('nudge');
      return;
    }
    if (Date.now() - this.spinLocal < SLOT.waitMs) {
      this.pendingLever = true;
      return;
    }
    void this.doSpin();
  }

  private async doSpin(): Promise<void> {
    this.pendingLever = false;
    this.spinLocal = Date.now();
    this.sound.lever();
    for (const r of this.reels) {
      r.spinning = true;
      r.pressAbs = null;
      r.target = null;
    }
    this.betIn = false;
    this.payEl.textContent = '0';
    this.render();
    const ok = await this.ops.spin(this.mult);
    if (!ok) {
      // 回せなかった: 元の位置へ
      const v = this.view;
      this.reels.forEach((r, i) => {
        r.spinning = false;
        r.pos = v ? v.reels[i]! : r.pos;
      });
      this.spinLocal = 0;
      this.render();
    }
  }

  private pressStop(reel: number): void {
    this.sound.unlock();
    const r = this.reels[reel]!;
    if (!this.mine() || !r.spinning || r.pressAbs !== null || r.target !== null) return;
    if (Date.now() - this.spinLocal < STOP_READY_MS) return;
    // 押した瞬間に中段へ来るコマ（すべりはここから最大 4 コマ）
    r.pressAbs = Math.ceil(r.pos - 1e-6);
    this.sound.stop();
    this.ops.stop(reel, mod(r.pressAbs));
    this.renderButtons();
  }

  private flash(text: string): void {
    this.lcd.textContent = text;
    this.lcd.classList.add('msg');
    window.setTimeout(() => this.lcd.classList.remove('msg'), 1800);
  }

  /** 台の様子が届いた */
  update(v: SlotView): void {
    const before = this.prev;
    this.view = v;
    // ほかで回し始めた（入り直したとき・自動停止）: 回す
    if (v.spin && v.spin.at !== this.spinAt) {
      this.spinAt = v.spin.at;
      this.reels.forEach((r, i) => {
        if (!r.spinning && v.spin!.stops[i] === null) {
          r.spinning = true;
          r.pressAbs = null;
          r.target = null;
        }
      });
    }
    // 止まる位置が決まったリール
    this.reels.forEach((r, i) => {
      const s = v.spin ? v.spin.stops[i] : v.reels[i]!;
      if (s === null || s === undefined || !r.spinning || r.target !== null) return;
      const base = r.pressAbs ?? Math.ceil(r.pos - 1e-6);
      r.target = base + mod(s - base);
    });
    if (!v.spin && !this.reels.some((r) => r.spinning)) this.reels.forEach((r, i) => (r.pos = v.reels[i]!));
    // ゲームの終わり・ランプ・ボーナス・リプレイの音
    const ended = before.spin && !v.spin;
    const k = fxScale(this.fxLevel());
    if (ended && v.lastPay > 0) {
      this.payEl.textContent = num(v.lastPay);
      this.sound.pay(v.lastPay);
      // 払い出し: CREDIT を数え上げる（たくさんでも 1.2 秒）
      const credits = v.seat?.pid === this.myId ? (v.seat.credits ?? 0) : 0;
      if (k > 0 && credits > 0) {
        this.stopCredit?.();
        const ms = Math.min(1200, 40 * v.lastPay) * k;
        this.creditBusy = performance.now() + ms;
        this.stopCredit = countUp(this.creditEl, Math.max(0, credits - v.lastPay), credits, ms, num);
      }
    }
    // そろった図柄を光らせる（小役・リプレイ・ボーナスの図柄。そろったラインのコマ。チェリーは左のリールのコマだけ）
    if (ended && k > 0) {
      const line = slotLine(v.reels);
      if (line && (v.lastPay > 0 || v.replay || line.kind === 'big' || line.kind === 'reg')) {
        const cells: { reel: number; row: number }[] = [];
        for (const i of line.lines)
          for (let reel = 0; reel < (line.kind === 'cherry' ? 1 : 3); reel++) {
            const row = SLOT_LINES[i]!.rows[reel]!;
            if (!cells.some((c) => c.reel === reel && c.row === row)) cells.push({ reel, row });
          }
        this.win = { at: performance.now(), dur: (line.kind === 'big' || line.kind === 'reg' ? 2200 : 1300) * k, cells, lines: line.lines, jp: false };
        this.renderLines();
      }
    }
    if (ended && v.replay && !before.replay) this.sound.replay();
    if (v.lamp && !before.lamp) this.sound.lamp();
    const bonus = v.bonus?.kind ?? null;
    if (bonus && bonus !== before.bonus) this.sound.bonusStart(bonus === 'big');
    if (!bonus && before.bonus) this.sound.bonusEnd();
    this.prev = { lamp: v.lamp, bonus, spin: !!v.spin, replay: v.replay };
    if (v.replay) this.betIn = false;
    this.render();
  }

  /** 毎フレーム: リールを回し、所持金とウェイトを出す */
  tick(): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastTick) / 1000);
    this.lastTick = now;
    let moving = false;
    const sinceLever = Date.now() - this.spinLocal;
    for (const r of this.reels) {
      if (!r.spinning) continue;
      moving = true;
      // 速さに乗るまで 0.2 秒
      const speed = FRAMES_PER_SEC * Math.min(1, sinceLever / 200 + 0.15);
      let next = r.pos + speed * dt;
      if (r.target !== null) {
        if (next >= r.target) {
          next = r.target;
          r.spinning = false;
          r.pressAbs = null;
          r.target = null;
          r.bounce = now;
        }
      } else if (r.pressAbs !== null && next >= r.pressAbs) next = r.pressAbs;
      r.pos = next;
    }
    // 止まるときの揺れ・そろった図柄の光の間は描き続ける
    const k = fxScale(this.fxLevel());
    const shaking = this.reels.some((r) => r.bounce !== null && now - r.bounce < 240 * k);
    if (this.win && now - this.win.at > this.win.dur) {
      this.win = null;
      this.canvasDirty = true;
      this.renderLines();
    }
    if (moving || shaking || this.win || this.canvasDirty) this.draw();
    // 止められるようになった・止まり終えた（ボタンの押せる・押せないが変わるとき）だけ描き直す
    const ready = moving && sinceLever >= STOP_READY_MS;
    if ((moving && !this.reels.some((r) => r.spinning)) || ready !== this.stopsReady) {
      this.stopsReady = ready;
      this.renderButtons();
    }
    // ウェイト（次のレバーまで 4.1 秒）
    const wait = Math.max(0, SLOT.waitMs - (Date.now() - this.spinLocal));
    const wt = wait > 0 && this.spinLocal > 0 && !this.reels.some((r) => r.spinning) ? 'WAIT' : '';
    if (this.waitEl.textContent !== wt) this.waitEl.textContent = wt;
    if (this.pendingLever && wait === 0 && !this.reels.some((r) => r.spinning) && !this.view?.spin) void this.doSpin();
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
  }

  private canvasDirty = true;
  private stopsReady = false;

  private draw(): void {
    const c = this.ctx;
    const cv = this.canvas;
    const rect = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(60, Math.round(rect.width * dpr));
    const hh = Math.max(40, Math.round(rect.height * dpr));
    if (cv.width !== w || cv.height !== hh) {
      cv.width = w;
      cv.height = hh;
    }
    const gap = Math.round(w * 0.025);
    const rw = (w - gap * 4) / 3;
    // リールの間の黒い金属の仕切り（光沢の筋）
    c.fillStyle = '#050506';
    c.fillRect(0, 0, w, hh);
    for (let i = 0; i < 4; i++) {
      const x = i * (rw + gap);
      const g = c.createLinearGradient(x, 0, x + gap, 0);
      g.addColorStop(0, '#050506');
      g.addColorStop(0.45, '#3a3a42');
      g.addColorStop(0.55, '#1a1a1e');
      g.addColorStop(1, '#050506');
      c.fillStyle = g;
      c.fillRect(x, 0, gap, hh);
    }
    const now = performance.now();
    const k = fxScale(this.fxLevel());
    for (let i = 0; i < 3; i++) {
      const r = this.reels[i]!;
      const off = r.bounce !== null ? reelBounce(now - r.bounce, k) : 0;
      // 回っている間はぶれ（速さに乗ってから。演出が「なし」ならぶれない）
      drawReel(c, i, r.pos + off, gap + i * (rw + gap), 0, rw, hh, k > 0 && r.spinning && r.target === null && r.pressAbs === null);
    }
    // そろった図柄の光（そろったラインのコマの枠が金色に点滅する。上段 +1・中段 0・下段 −1）
    const w8 = this.win;
    if (w8) {
      const t = (now - w8.at) / (w8.jp ? 110 : 180);
      const on = 0.55 + 0.45 * Math.cos(t * Math.PI);
      c.save();
      for (const cell of w8.cells) {
        const x = gap + cell.reel * (rw + gap);
        const y = (hh / 3) * (1 - cell.row);
        c.globalAlpha = 0.35 * on;
        c.fillStyle = w8.jp ? '#ffe680' : '#fff2b0';
        c.fillRect(x, y, rw, hh / 3);
        c.globalAlpha = 0.6 + 0.4 * on;
        c.strokeStyle = w8.jp ? '#ffd54a' : '#ffcf40';
        c.lineWidth = Math.max(2, hh * 0.018);
        c.strokeRect(x + c.lineWidth / 2, y + c.lineWidth / 2, rw - c.lineWidth, hh / 3 - c.lineWidth);
      }
      c.restore();
    }
    this.canvasDirty = false;
  }

  /** この台の 1 コインの円（地下 2 階の高額台は ¥10,000。統合カジノ G4） */
  private coin(): number {
    return this.view?.coin ?? SLOT.coinYen;
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    // 地下 2 階の高額台（1 コイン ¥10,000）は GRAND と付け、ジャックポットもこの階だけの基金と分かるように（統合カジノ G4）
    const grand = this.coin() > SLOT.coinYen;
    // 次のゲームの BET（選んだ倍率。ボーナス中・リプレイは決まった倍率）を先に出す
    const next = slotBetOf(v, this.mult);
    const shown = next.locked === 'replay' ? v.bet * next.mult : next.coins;
    this.titleEl.replaceChildren(h('b', null, grand ? `GRAND ${v.name}` : v.name), h('span', null, `1ゲーム ${num(shown)}枚（${yenStr(shown * this.coin())}）`));
    this.betInfo.replaceChildren(
      h('b', null, `${next.mult}BET`),
      next.locked === 'replay' ? h('span', null, 'リプレイ 0枚') : h('span', null, `${num(next.coins)}枚`),
      h('small', null, next.locked === 'replay' ? '（BET なし）' : yenStr(next.coins * this.coin())),
      h('small', { class: 'slx-lines-note' }, '3ライン有効'),
    );
    this.betInfo.classList.toggle('locked', next.locked !== null);
    this.multBtns.forEach((b, i) => {
      const k = i + 1;
      b.classList.toggle('on', k === next.mult);
      b.classList.toggle('locked', next.locked !== null);
      b.setAttribute('aria-pressed', String(k === next.mult));
    });
    this.betLamp.textContent = `${next.mult}BET`;
    if (performance.now() >= this.creditBusy) this.creditEl.textContent = num(v.seat?.pid === this.myId ? (v.seat.credits ?? 0) : 0);
    this.lampEl.classList.toggle('on', v.lamp);
    this.jpEl.replaceChildren(h('small', null, grand ? 'JIRO GRAND JACKPOT' : 'JIRO JACKPOT'), h('b', null, yenStr(v.jp.yen ?? v.jp.coins * this.coin())));
    // 液晶: ボーナス中は獲得枚数
    if (v.bonus) {
      const pct = Math.min(100, Math.round((v.bonus.paid / v.bonus.cap) * 100));
      this.lcd.className = `slx-lcd bonus ${v.bonus.kind}`;
      this.lcd.replaceChildren(
        h('b', null, v.bonus.kind === 'big' ? 'BIG BONUS' : 'REG BONUS'),
        h('span', null, `${num(v.bonus.paid)} / ${num(v.bonus.cap)} 枚・${v.bonus.games}G`),
        h('i', { class: 'slx-prog' }, h('i', { style: `width:${pct}%` })),
      );
    } else if (!this.lcd.classList.contains('msg')) {
      this.lcd.className = 'slx-lcd';
      this.lcd.textContent = v.replay ? 'REPLAY' : v.lamp ? '7・BAR を狙え！' : '';
    }
    this.renderData(v);
    this.renderButtons();
    this.canvasDirty = true;
    this.draw();
  }

  private renderButtons(): void {
    const v = this.view;
    const spinning = this.reels.some((r) => r.spinning);
    const ready = Date.now() - this.spinLocal >= STOP_READY_MS;
    this.stopBtns.forEach((b, i) => {
      const r = this.reels[i]!;
      b.disabled = !this.mine() || !r.spinning || r.pressAbs !== null || r.target !== null || !ready;
      b.classList.toggle('lit', !b.disabled);
    });
    const bet = this.betIn || !!v?.replay;
    this.betLamp.classList.toggle('on', bet);
    this.betBtn.disabled = !v || !this.mine() || spinning || !!v.spin || bet;
    this.leverBtn.disabled = !v || !this.mine() || spinning || !!v.spin || !bet;
    this.leverBtn.classList.toggle('lit', !this.leverBtn.disabled);
    const multOff = !v || !this.mine() || spinning || !!v.spin;
    for (const b of this.multBtns) b.disabled = multOff;
  }

  /** そろったラインを光らせる（光っていないあいだは 3 本とも薄く出す） */
  private renderLines(): void {
    const lit = this.win && !this.win.jp ? this.win.lines : [];
    this.lineEls.forEach((ln, i) => ln.classList.toggle('win', lit.includes(i)));
  }

  private renderData(v: SlotView): void {
    const d: SlotData | null = this.dataTab === 'prev' ? v.prev : v.cur;
    const tab = (k: 'cur' | 'prev' | 'log', label: string) =>
      h(
        'button',
        {
          class: `slx-tab${this.dataTab === k ? ' on' : ''}`,
          'data-slot-tab': k,
          onclick: () => {
            this.dataTab = k;
            this.renderData(v);
          },
        },
        label,
      );
    replace(
      this.dataEl,
      h('div', { class: 'slx-tabs' }, tab('cur', '今の区間'), tab('prev', '前の区間'), tab('log', '最近')),
      this.dataTab === 'log'
        ? this.renderLog(v)
        : d
        ? h(
            'div',
            { class: 'slx-dbody' },
            h('div', { class: 'slx-dblock' }, slotBlockLabel(d.block)),
            h(
              'div',
              { class: 'slx-dgrid' },
              h('span', null, 'ゲーム数'),
              h('b', null, num(d.games)),
              h('span', null, 'BIG'),
              h('b', { class: 'big' }, `${d.big}`),
              h('span', null, 'REG'),
              h('b', { class: 'reg' }, `${d.reg}`),
              h('span', null, 'ハマり'),
              h('b', null, `${num(d.since)}G`),
            ),
            h(
              'ol',
              { class: 'slx-hist' },
              d.hist.slice(0, 8).map((x) => h('li', { class: x.kind }, h('b', null, x.kind === 'big' ? 'BIG' : 'REG'), h('span', null, `${num(x.g)}G`))),
            ),
          )
        : h('div', { class: 'slx-dbody empty' }, '前の区間のデータはありません'),
    );
  }

  /** 最近のゲーム（新しい順に 10 件。BET・そろった役とライン・払い出し） */
  private renderLog(v: SlotView): HTMLElement {
    const log = v.log ?? [];
    if (log.length === 0) return h('div', { class: 'slx-dbody empty', 'data-slot-log': '' }, 'まだ回していません');
    return h(
      'ol',
      { class: 'slx-log', 'data-slot-log': '' },
      log.map((x) => {
        const lines = [0, 1, 2].filter((i) => x.l & (1 << i)).map((i) => LINE_MARK[i]).join('');
        const net = x.p + (x.j ?? 0) - x.b;
        return h(
          'li',
          { class: `${x.k ?? 'none'}${x.bn ? ' bonus' : ''}`, 'data-slot-log-entry': '' },
          h('span', { class: 'slx-log-bet' }, x.b === 0 && !x.bn ? `${x.m}BET R` : `${x.m}BET`),
          h('b', { class: 'slx-log-kind' }, x.j ? 'JP' : x.k ? KIND_LABEL[x.k] : '—'),
          h('span', { class: 'slx-log-line' }, lines),
          h('span', { class: `slx-log-net${net > 0 ? ' plus' : net < 0 ? ' minus' : ''}` }, net > 0 ? `+${num(net)}` : net < 0 ? `−${num(-net)}` : '±0'),
        );
      }),
    );
  }

  /**
   * ジャックポット（当てた本人）。統合演出設計書 7-5 の順（オーナーの判断 2026-12-03）:
   * 1. そろった図柄を強調（中段が金色に速く点滅）→ 2. 台の周りのランプを順に点灯 → 3. 画面いっぱいの JACKPOT・光の筋・降るコイン →
   * 4. 金額を数え上げる → 5. 払い出し（クレジットに入った枚数と、CREDIT の数え上げ）。台やコインをタップすると先へ飛ばす
   */
  jackpot(coins: number): void {
    this.sound.jackpot();
    const k = fxScale(this.fxLevel());
    const stage3 = () => {
      if (this.jpStage !== 1 && this.jpStage !== 2) return;
      this.jpStage = 3;
      this.machineEl.classList.remove('jp-chase', 'jp-focus');
      this.showJackpot(coins, k);
    };
    this.jpStage = 1;
    if (k === 0) {
      stage3();
      return;
    }
    // 1. そろった図柄を強調（中段）
    this.win = { at: performance.now(), dur: 2400 * k, cells: [0, 1, 2].map((reel) => ({ reel, row: 0 })), lines: [], jp: true };
    this.machineEl.classList.add('jp-focus');
    this.canvasDirty = true;
    // 2. 台の周りのランプを順に点灯
    window.setTimeout(() => {
      if (this.jpStage !== 1) return;
      this.jpStage = 2;
      this.machineEl.classList.add('jp-chase');
      this.machineEl.style.setProperty('--fx-k', String(k));
    }, 1000 * k);
    // 3〜5（タップで飛ばす）
    window.setTimeout(stage3, 2400 * k);
    this.machineEl.addEventListener('pointerdown', stage3, { once: true });
  }

  /** 画面いっぱいの JACKPOT・降るコイン・数え上がる金額 → 払い出し（約 10 秒。タップで閉じる） */
  private showJackpot(coins: number, k: number): void {
    const amount = h('b', { class: 'slx-jp-amount' }, '¥0');
    const payout = h('div', { class: 'slx-jp-payout', 'data-slot-jp-payout': '' });
    // 回る光の筋・きらめき・大小の金貨（大きい金貨は手前でぼかして奥行きを出す）
    const rays = h('div', { class: 'slx-rays' });
    const spark = h(
      'div',
      { class: 'slx-spark' },
      Array.from({ length: 28 }, (_, i) => h('i', { style: `left:${(i * 53) % 100}%;top:${(i * 31) % 100}%;animation-delay:${((i * 0.37) % 1.6).toFixed(2)}s` })),
    );
    const rain = h(
      'div',
      { class: 'slx-coins' },
      Array.from({ length: k === 0 ? 0 : 34 }, (_, i) => {
        const big = i % 7 === 0;
        const size = big ? 70 + ((i * 13) % 40) : 16 + ((i * 11) % 34);
        return h('i', {
          class: big ? 'near' : '',
          style: `--s:${size}px;left:${(i * 37) % 100}%;animation-delay:${((i * 0.23) % 2.4).toFixed(2)}s;animation-duration:${(big ? 2.4 : 1.6) + ((i * 7) % 10) / 10}s`,
        });
      }),
    );
    replace(this.overlay, rays, spark, rain, h('div', { class: 'slx-jp-box' }, h('div', { class: 'slx-jp-title' }, 'JACKPOT'), amount, h('small', null, `${num(coins)}枚 が台に入りました`), payout));
    this.overlay.hidden = false;
    this.el.classList.add('jp-rainbow');
    const total = coins * this.coin();
    const countMs = 4000 * k;
    countUp(amount, 0, total, countMs, yenStr);
    // 5. 払い出し: クレジットに入った枚数と、CREDIT の数え上げ
    window.setTimeout(() => {
      if (this.overlay.hidden) return;
      payout.textContent = `払い出し: クレジット +${num(coins)}枚`;
      payout.classList.add('on');
      const credits = this.view?.seat?.pid === this.myId ? (this.view.seat.credits ?? 0) : 0;
      if (k > 0 && credits >= coins) {
        this.stopCredit?.();
        this.creditBusy = performance.now() + 1500 * k;
        this.stopCredit = countUp(this.creditEl, credits - coins, credits, 1500 * k, num);
      }
    }, countMs + 200 * k);
    const close = () => {
      this.overlay.hidden = true;
      this.el.classList.remove('jp-rainbow');
      this.jpStage = null;
      if (this.jpTimer !== null) window.clearTimeout(this.jpTimer);
      this.jpTimer = null;
    };
    this.overlay.onclick = close;
    if (this.jpTimer !== null) window.clearTimeout(this.jpTimer);
    this.jpTimer = window.setTimeout(close, k === 0 ? 6000 : 11_000);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.keyHandler);
    if (this.jpTimer !== null) window.clearTimeout(this.jpTimer);
  }
}
