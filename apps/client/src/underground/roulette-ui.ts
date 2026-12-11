// 地下 2 階のルーレットの台の画面（統合カジノ G5 2026-12-11）。
// 左（縦長は上）に 3D のホイール（roulette-stage.ts）、右に賭ける盤（本物と同じ並び: 0 が左、上の段が 3・6・9…、下に 1st 12 と赤黒など）。
// 盤の数字の境目・角を押すと 2 目・4 目、下の縁は 3 目・6 目（0 との境目は 0 の 2 目・3 目・0-1-2-3）。
// 置いたチップはまず「まだ送っていない賭け」にして、「賭ける」でまとめて 1 回だけ送る（通信を減らす）。
// 締め切りの少し前に、まだ送っていない賭けが決まりに合っていれば自動で送る（卓に置いたチップは賭け、という本物の形に近づける）。
// 決まり（最低額・配当）と出る数字はサーバーが決める。端末は、届いた数字に向かって玉を転がす動きを見せるだけ

import * as THREE from 'three';
import { RL, RL_COLOR_LABEL, RL_SPOTS, rlBetsTotal, rlColor, rlInsideMin, rlLayoutProblem, rlMerge, type RlBets, type RlView } from '@jiro/core';
import { h, yenStr } from '../ui/dom';
import { avatar, yenShort } from './casino-ui';
import { FxLayer, TableAnim, type FxLevel } from './casino-anim';
import { RouletteStage, type StageMode } from './roulette-stage';
import { BALL_T, rlSeed, type BallEvent } from './roulette-wheel';
import type { SfxId } from '../audio/casino-synth';
import type { PlayOpts } from '../audio/casino-sfx';

export interface RlUiOps {
  /** まだ送っていない賭けを送る（通れば true） */
  bet(bets: RlBets): Promise<boolean>;
  /** 送った賭けを全部取り消す（賭け金は返る） */
  clear(): void;
  leave(): void;
  money(): number;
  say(text: string): void;
}

const PHASE_LABEL: Record<RlView['phase'], string> = {
  idle: '待っています',
  betting: '賭けてください',
  spinning: 'ノーモアベット',
  settle: '精算',
};

/** 席の色（盤の上のチップの縁。本物の「カラーチップ」と同じく人ごとに色を分ける） */
const SEAT_COLOR = ['#e8483c', '#3f8cff', '#35c06e', '#b46cff'];
/** チップの額（台の最低額の倍数。¥100万の台なら 10万・50万・100万・500万・1000万・1億） */
const CHIP_MULT = [0.1, 0.5, 1, 5, 10, 100];
const CHIP_CLASS = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'];
/** ほかの人のチップを置く所のずれ（席ごと。マスの割合） */
const OTHER_OFF: [number, number][] = [
  [-0.3, -0.26],
  [0.3, -0.26],
  [-0.3, 0.26],
  [0.3, 0.26],
];

/** 盤の座標（数字の 1 マス = 1。左上が 0、横 14・縦 4.5） */
interface Zone {
  id: string;
  /** 押せる四角 */
  x: number;
  y: number;
  w: number;
  h: number;
  /** チップを置く所 */
  ax: number;
  ay: number;
}

const BOARD_W = 14;
const BOARD_H = 4.5;
/** 境目・角の押せる幅（マスの何割） */
const EDGE = 0.44;

function cellOf(n: number): { c: number; r: number } {
  return { c: Math.floor((n - 1) / 3), r: 2 - ((n - 1) % 3) };
}

/** 盤の押せる所（数字のマス・境目・角・外側）。後ろほど上に重なる */
function makeZones(): { cells: Zone[]; edges: Zone[] } {
  const cells: Zone[] = [];
  const edges: Zone[] = [];
  const cell = (id: string, x: number, y: number, w: number, hh: number) => cells.push({ id, x, y, w, h: hh, ax: x + w / 2, ay: y + hh / 2 });
  const edge = (id: string, ax: number, ay: number, w: number, hh: number) => edges.push({ id, x: ax - w / 2, y: ay - hh / 2, w, h: hh, ax, ay });
  cell('0', 0, 0, 1, 3);
  for (let n = 1; n <= 36; n++) {
    const { c, r } = cellOf(n);
    cell(String(n), 1 + c, r, 1, 1);
  }
  cell('c3', 13, 0, 1, 1);
  cell('c2', 13, 1, 1, 1);
  cell('c1', 13, 2, 1, 1);
  cell('d1', 1, 3, 4, 0.75);
  cell('d2', 5, 3, 4, 0.75);
  cell('d3', 9, 3, 4, 0.75);
  const evens = ['low', 'even', 'red', 'black', 'odd', 'high'];
  evens.forEach((id, i) => cell(id, 1 + i * 2, 3.75, 2, 0.75));
  // 0 との境目（0-3 が上、0-1 が下）と、その角（0-2-3・0-1-2）、下の角（0-1-2-3）
  for (const n of [1, 2, 3]) edge(`0-${n}`, 1, cellOf(n).r + 0.5, EDGE, 1 - EDGE);
  edge('0-2-3', 1, 1, EDGE, EDGE);
  edge('0-1-2', 1, 2, EDGE, EDGE);
  edge('0-1-2-3', 1, 3, EDGE, EDGE * 0.8);
  for (let n = 1; n <= 36; n++) {
    const { c, r } = cellOf(n);
    // 隣の列（n と n+3）: 縦の境目
    if (n <= 33) edge(`${n}-${n + 3}`, 2 + c, r + 0.5, EDGE, 1 - EDGE);
    // 同じ列の上（n と n+1）: 横の境目
    if ((n - 1) % 3 < 2) edge(`${n}-${n + 1}`, 1 + c + 0.5, r, 1 - EDGE, EDGE);
    // 4 目: n・n+1・n+3・n+4 の角
    if (n <= 32 && (n - 1) % 3 < 2) edge(`${n}-${n + 1}-${n + 3}-${n + 4}`, 2 + c, r, EDGE, EDGE);
  }
  // 下の縁: 3 目（列の真ん中）と 6 目（列の境目）
  for (let s = 0; s < 12; s++) {
    const a = 3 * s + 1;
    edge(`${a}-${a + 1}-${a + 2}`, 1 + s + 0.5, 3, 1 - EDGE, EDGE * 0.8);
    if (s < 11) edge(`${a}-${a + 1}-${a + 2}-${a + 3}-${a + 4}-${a + 5}`, 2 + s, 3, EDGE, EDGE * 0.8);
  }
  return { cells, edges };
}

const ZONES = makeZones();
const ZONE_BY_ID = new Map([...ZONES.cells, ...ZONES.edges].map((z) => [z.id, z]));

/** 外側の所の字 */
const OUT_LABEL: Record<string, string> = {
  d1: '1st 12',
  d2: '2nd 12',
  d3: '3rd 12',
  c1: '2 to 1',
  c2: '2 to 1',
  c3: '2 to 1',
  low: '1〜18',
  even: '偶数',
  red: '◆',
  black: '◆',
  odd: '奇数',
  high: '19〜36',
};

/** 出た数字の言い方（読み上げと大きな文字の下） */
function numberWords(n: number): string[] {
  if (n === 0) return ['緑'];
  return [RL_COLOR_LABEL[rlColor(n)], n % 2 === 1 ? '奇数' : '偶数', n <= 18 ? '1〜18' : '19〜36'];
}

/** 賭けを 1 つ足した形 */
function addBet(b: RlBets, id: string, v: number): RlBets {
  return { ...b, [id]: (b[id] ?? 0) + v };
}

export class RouletteUi {
  readonly el: HTMLElement;
  private stage: RouletteStage;
  private anim: TableAnim;
  private fx: FxLayer;
  private view: RlView | null = null;
  private timer: HTMLElement;
  private moneyEl: HTMLElement;
  private phaseEl: HTMLElement;
  private leaveBtn: HTMLButtonElement;
  private wheelBox: HTMLElement;
  private hist: HTMLElement;
  private banner: HTMLElement;
  private panel: HTMLElement;
  private seatsEl: HTMLElement;
  private board: HTMLElement;
  private chipLayer: HTMLElement;
  private cellEls = new Map<string, HTMLElement>();
  private noteEl: HTMLElement;
  private controls: HTMLElement;
  private chipBtns: HTMLButtonElement[] = [];
  private betBtn: HTMLButtonElement;
  private undoBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private repeatBtn: HTMLButtonElement;
  private doubleBtn: HTMLButtonElement;
  private cancelBtn: HTMLButtonElement;
  private logEl: HTMLElement;
  /** まだ送っていない賭けと、置いた順（戻すため） */
  private draft: RlBets = {};
  private steps: RlBets[] = [];
  private chip = 0;
  private sending = false;
  /** 前の勝負で送った賭け（リピート） */
  private lastBets: RlBets | null = null;
  /** 玉を回し始めた勝負（round） */
  private spunRound = -1;
  /** 玉が止まった（この勝負の数字を見せてよい） */
  private ballDone = false;
  private prevPhase: RlView['phase'] | null = null;
  private u = 0;
  private size = '';
  private lastKey = '';
  private autoSent = -1;
  private hlTimer = 0;

  constructor(
    private myId: string,
    private ops: RlUiOps,
    renderer: THREE.WebGLRenderer,
    private sound: (id: SfxId, o?: PlayOpts) => void,
    fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.anim = new TableAnim(fxLevel);
    this.stage = new RouletteStage(renderer);
    this.stage.onBall = (e) => this.ballEvent(e);
    this.timer = h('span', { class: 'cas-timer', 'data-rl-timer': '' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.phaseEl = h('span', { class: 'cas-phase', 'data-rl-phase': '' });
    this.leaveBtn = h('button', { class: 'cas-btn small ghost', 'data-rl-leave': '', onclick: () => this.ops.leave() }, '席を立つ') as HTMLButtonElement;
    this.wheelBox = h('div', { class: 'rlx-wheel', 'data-rl-wheel': '' });
    this.hist = h('div', { class: 'rlx-hist', 'data-rl-hist': '' });
    this.banner = h('div', { class: 'rlx-banner', 'aria-live': 'polite' });
    this.seatsEl = h('div', { class: 'rlx-seats' });
    this.chipLayer = h('div', { class: 'rlx-chips' });
    this.board = this.buildBoard();
    this.noteEl = h('div', { class: 'rlx-note', 'data-rl-note': '' });
    // チップ（選ぶ）と操作のボタン
    const chipRow = h('div', { class: 'rlx-chiprow' });
    CHIP_MULT.forEach((_, i) => {
      const b = h('button', { class: `cas-coin rlx-coin ${CHIP_CLASS[i]}`, 'data-rl-chip': String(i), onclick: () => this.pickChip(i) }) as HTMLButtonElement;
      this.chipBtns.push(b);
      chipRow.append(b);
    });
    this.undoBtn = h('button', { class: 'cas-btn small ghost', 'data-rl-undo': '', onclick: () => this.undo() }, '↶ 戻す') as HTMLButtonElement;
    this.doubleBtn = h('button', { class: 'cas-btn small ghost', 'data-rl-double': '', onclick: () => this.double() }, '×2') as HTMLButtonElement;
    chipRow.append(this.doubleBtn, this.undoBtn);
    this.clearBtn = h('button', { class: 'cas-btn small ghost', 'data-rl-clear': '', onclick: () => this.clearDraft() }, 'クリア') as HTMLButtonElement;
    this.repeatBtn = h('button', { class: 'cas-btn small ghost', 'data-rl-repeat': '', onclick: () => this.repeat() }, 'リピート') as HTMLButtonElement;
    this.cancelBtn = h('button', { class: 'cas-btn small ghost rlx-cancel', 'data-rl-cancel': '', onclick: () => this.ops.clear() }, '賭けを取り消す') as HTMLButtonElement;
    this.betBtn = h('button', { class: 'cas-btn yellow rlx-bet', 'data-rl-bet': '', onclick: () => void this.send() }, '賭ける') as HTMLButtonElement;
    const actRow = h('div', { class: 'rlx-actrow' }, this.clearBtn, this.repeatBtn, this.cancelBtn, this.betBtn);
    this.controls = h('div', { class: 'rlx-controls' }, chipRow, actRow);
    this.logEl = h('div', { class: 'rlx-log', 'data-rl-log': '' });
    this.panel = h('div', { class: 'rlx-panel', 'data-rl-panel': '' }, this.seatsEl, this.board, this.noteEl, this.controls);
    this.el = h(
      'div',
      { class: 'cas cas-rl', 'data-rl': '' },
      h(
        'div',
        { class: 'cas-body' },
        this.wheelBox,
        this.hist,
        this.banner,
        this.panel,
        this.logEl,
        h(
          'div',
          { class: 'cas-top' },
          h('div', { class: 'cas-info' }, h('b', null, '🎡 ルーレット'), h('span', { 'data-rl-min': '' }), this.phaseEl, this.timer),
          h('div', { class: 'cas-right' }, this.moneyEl, this.leaveBtn),
        ),
      ),
    );
    this.fx = new FxLayer(this.el, fxLevel);
  }

  // ───────────── 盤 ─────────────

  private buildBoard(): HTMLElement {
    const b = h('div', { class: 'rlx-board', 'data-rl-board': '' });
    const place = (el: HTMLElement, z: Zone) => {
      el.style.left = `calc(${z.x} * var(--u))`;
      el.style.top = `calc(${z.y} * var(--u))`;
      el.style.width = `calc(${z.w} * var(--u))`;
      el.style.height = `calc(${z.h} * var(--u))`;
    };
    for (const z of ZONES.cells) {
      const n = Number(z.id);
      const num = /^\d+$/.test(z.id);
      const cls = num ? `rlx-cell n ${rlColor(n)}` : `rlx-cell out o-${z.id}`;
      const el = h('div', { class: cls, 'data-rl-spot': z.id, title: RL_SPOTS.get(z.id)?.label ?? z.id }, num ? h('span', null, z.id) : h('span', null, OUT_LABEL[z.id] ?? z.id));
      place(el, z);
      this.bindZone(el, z.id);
      this.cellEls.set(z.id, el);
      b.append(el);
    }
    for (const z of ZONES.edges) {
      const el = h('div', { class: 'rlx-edge', 'data-rl-spot': z.id, title: RL_SPOTS.get(z.id)?.label ?? z.id });
      place(el, z);
      this.bindZone(el, z.id);
      b.append(el);
    }
    b.append(this.chipLayer);
    return b;
  }

  private bindZone(el: HTMLElement, id: string): void {
    el.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') this.highlight(id);
    });
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') this.highlight(null);
    });
    el.addEventListener('click', () => this.placeChip(id));
  }

  /** 賭ける所が当たりになる数字を光らせる（マウスを乗せた所・押した所） */
  private highlight(id: string | null): void {
    for (const c of this.cellEls.values()) c.classList.remove('hl');
    if (!id) return;
    const s = RL_SPOTS.get(id);
    if (!s) return;
    for (const n of s.nums) this.cellEls.get(String(n))?.classList.add('hl');
    if (!s.inside) this.cellEls.get(id)?.classList.add('hl');
  }

  // ───────────── 賭けの操作 ─────────────

  private me(): RlView['seats'][number] {
    return this.view?.seats.find((s) => s?.pid === this.myId) ?? null;
  }

  private canBet(): boolean {
    const v = this.view;
    return !!v && (v.phase === 'betting' || v.phase === 'idle') && !!this.me() && !this.sending;
  }

  private chipValue(i: number): number {
    const v = this.view;
    const min = v?.minBet ?? RL.minBetDefault;
    return Math.max(1, Math.round(min * CHIP_MULT[i]!));
  }

  private pickChip(i: number): void {
    this.chip = i;
    this.refresh();
  }

  private placeChip(id: string): void {
    if (!this.canBet()) return;
    const amt = this.chipValue(this.chip);
    this.steps.push(this.draft);
    this.draft = addBet(this.draft, id, amt);
    this.sound('chip', { gain: 0.7, rate: 0.95 + Math.random() * 0.1 });
    // 押した所の数字を少し光らせる（タッチでも分かるように）
    this.highlight(id);
    window.clearTimeout(this.hlTimer);
    this.hlTimer = window.setTimeout(() => this.highlight(null), 450);
    this.refresh();
  }

  private undo(): void {
    const prev = this.steps.pop();
    if (prev === undefined) return;
    this.draft = prev;
    this.refresh();
  }

  private clearDraft(): void {
    if (Object.keys(this.draft).length === 0) return;
    this.steps.push(this.draft);
    this.draft = {};
    this.refresh();
  }

  private double(): void {
    if (!this.canBet()) return;
    const base = Object.keys(this.draft).length > 0 ? this.draft : (this.me()?.bets ?? {});
    if (Object.keys(base).length === 0) return;
    this.steps.push(this.draft);
    this.draft = rlMerge(this.draft, base);
    this.sound('chip', { gain: 0.8 });
    this.refresh();
  }

  private repeat(): void {
    if (!this.canBet() || !this.lastBets) return;
    this.steps.push(this.draft);
    this.draft = rlMerge(this.draft, this.lastBets);
    this.sound('chip', { gain: 0.8 });
    this.refresh();
  }

  /** 送る前の確かめ（よければ null） */
  private draftProblem(): string | null {
    const v = this.view;
    const me = this.me();
    if (!v || !me) return '席がありません';
    if (Object.keys(this.draft).length === 0) return '賭けがありません';
    const p = rlLayoutProblem(rlMerge(me.bets, this.draft), v.minBet);
    if (p) return p;
    if (rlBetsTotal(this.draft) > this.ops.money()) return '会社のお金が足りません';
    return null;
  }

  private async send(): Promise<void> {
    if (!this.canBet() || this.draftProblem()) return;
    const bets = this.draft;
    this.sending = true;
    this.refresh();
    const ok = await this.ops.bet(bets);
    this.sending = false;
    if (ok) {
      // 送った分だけ消す（送っている間に足した分は残す）
      const left: RlBets = {};
      for (const [k, val] of Object.entries(this.draft)) {
        const rest = val - (bets[k] ?? 0);
        if (rest > 0) left[k] = rest;
      }
      this.draft = left;
      this.steps = [];
      this.sound('chip', { gain: 1, rate: 0.9 });
    }
    this.refresh();
  }

  // ───────────── 台の様子 ─────────────

  update(v: RlView): void {
    const first = this.view === null;
    const prev = this.prevPhase;
    this.view = v;
    this.prevPhase = v.phase;
    const me = this.me();
    // 玉を回す（締め切った勝負）。見ていた所から締め切ったなら最初から、途中から開いたなら残りの時間から
    if ((v.phase === 'spinning' || v.phase === 'settle') && v.result !== null && this.spunRound !== v.round) {
      this.spunRound = v.round;
      const live = !first && prev === 'betting' && v.phase === 'spinning';
      const elapsed = v.phase === 'settle' ? BALL_T.settle + 1 : live ? 0 : Math.max(0, (RL.spinMs - (v.deadline - Date.now())) / 1000);
      this.ballDone = elapsed >= BALL_T.settle;
      this.stage.wheel.spin(v.result, rlSeed(`${v.id}:${v.round}`), elapsed);
      if (this.ballDone) this.showResult(v.result, false);
      // まだ送っていない賭けは、締め切りで消える
      this.draft = {};
      this.steps = [];
    }
    if (first && v.phase !== 'spinning' && v.phase !== 'settle' && v.history.length > 0) this.stage.wheel.rest(v.history[0]!);
    // 精算: 自分の賭けを覚える（リピート）・勝ち負けの音とチップ
    if (v.phase === 'settle' && prev !== 'settle' && me && me.staked > 0) {
      this.lastBets = { ...me.bets };
      if (!first) this.settleFx(v);
    }
    // 次の勝負: 大きな数字を消す
    if (v.phase === 'betting' && prev !== 'betting' && !first) {
      this.banner.classList.add('out');
      this.ballDone = true;
    }
    this.render();
  }

  /** 玉の動き → 音・読み上げ・出た数字 */
  private ballEvent(e: BallEvent): void {
    const v = this.view;
    switch (e.kind) {
      case 'launch':
        this.sound('rlLaunch', { gain: 0.9 });
        this.sound('rlRoll', { gain: 0.85 });
        window.setTimeout(() => this.ops.say('ノーモアベット'), 700);
        break;
      case 'drop':
        this.sound('rlDrop', { gain: 0.8 });
        break;
      case 'diamond':
      case 'clack':
        this.sound('rlClack', { gain: 0.35 + e.s * 0.65, rate: 0.9 + e.s * 0.2 });
        break;
      case 'settle':
        this.sound('rlClack', { gain: 0.25, rate: 0.8 });
        this.ballDone = true;
        if (v && v.result !== null) this.showResult(v.result, true);
        this.render();
        break;
    }
  }

  /** 出た数字を大きく出す（読み上げも） */
  private showResult(n: number, live: boolean): void {
    const col = rlColor(n);
    const box = h('div', { class: `rlx-banner-in c-${col}`, 'data-rl-result': String(n) }, h('b', null, String(n)), h('span', null, numberWords(n).join('・')));
    this.banner.classList.remove('out');
    this.banner.replaceChildren(box);
    if (!live) return;
    this.anim.begin();
    this.anim.enter(box, `res:${this.spunRound}`, 'stampbig', { dur: 0.55 });
    this.sound('rlWin', { gain: 0.6 });
    window.setTimeout(() => this.ops.say(n === 0 ? 'ゼロ' : `${n}、${RL_COLOR_LABEL[col]}`), 250);
  }

  /** 精算の音とチップの動き（自分の勝ち負け） */
  private settleFx(v: RlView): void {
    const me = this.me();
    if (!me) return;
    const pay = me.payout ?? 0;
    const myAv = this.seatsEl.querySelector('.rlx-seat.mine .cas-av');
    const dealer = this.board.querySelector(`[data-rl-spot="${v.result ?? 0}"]`);
    if (pay > me.staked) {
      this.sound('win', { gain: 1 });
      this.fx.chips(dealer, myAv, 6, 0.2);
      if (pay >= me.staked * 10) this.fx.flash('gold');
    } else if (pay > 0) this.sound('push', { gain: 0.9 });
    else this.sound('collect', { gain: 0.6 });
  }

  /** 画面の眺め方（ホイールの四角・寄り方） */
  private stageMode(): StageMode {
    const v = this.view;
    if (!v) return 'bet';
    if (v.phase === 'spinning') return this.ballDone ? 'result' : 'spin';
    if (v.phase === 'settle') return 'result';
    return 'bet';
  }

  /** 盤の大きさ（1 マスの px）を画面に合わせる */
  private layout(): void {
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const key = `${W}x${H}`;
    if (key === this.size || W === 0) return;
    this.size = key;
    const portrait = H > W * 1.05;
    const uW = portrait ? (W - 20) / BOARD_W : (W * 0.64 - 24) / BOARD_W;
    const uH = portrait ? (H * 0.55 - 150) / BOARD_H : (H - 44 - 34 - 92 - 24) / BOARD_H;
    this.u = Math.max(20, Math.min(56, Math.floor(Math.min(uW, uH))));
    this.el.style.setProperty('--u', `${this.u}px`);
    this.el.classList.toggle('portrait', portrait);
  }

  /** 残り時間・所持金・自動で送る（毎フレーム） */
  tick(): void {
    const v = this.view;
    if (!v) return;
    this.layout();
    const now = Date.now();
    const left = v.deadline > 0 ? Math.max(0, Math.ceil((v.deadline - now) / 1000)) : 0;
    const text = v.phase === 'betting' ? (v.deadline > 0 ? `⏱ ${left}` : '最初の賭けから20秒') : '';
    if (this.timer.textContent !== text) this.timer.textContent = text;
    this.timer.classList.toggle('hurry', v.phase === 'betting' && v.deadline > 0 && left <= 5);
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
    // 締め切りの少し前: まだ送っていない賭けが決まりに合っていれば送る
    if (v.phase === 'betting' && v.deadline > 0 && v.deadline - now < 1300 && this.autoSent !== v.round && Object.keys(this.draft).length > 0 && !this.sending) {
      this.autoSent = v.round;
      if (!this.draftProblem()) void this.send();
    }
  }

  /** 3D を描く（地下の部屋の代わりに） */
  draw(dt: number): void {
    const b = this.wheelBox;
    this.stage.setFocus({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight }, this.stageMode(), this.view?.result ?? null);
    this.stage.update(dt);
    this.stage.render();
  }

  /** BGM の盛り上げ（玉が回っている間 1。止まったら 0 に戻り、曲が「チャン・チャン」と決める） */
  bgmEnergy(): number {
    return this.stage.wheel.spinning() ? 1 : 0;
  }

  dispose(): void {
    window.clearTimeout(this.hlTimer);
    this.stage.dispose();
    this.fx.clear();
  }

  // ───────────── 描く ─────────────

  private refresh(): void {
    this.lastKey = '';
    this.render();
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    const me = this.me();
    const mode = this.stageMode();
    const key = JSON.stringify([v.phase, v.round, v.seats, v.history, v.log, this.draft, this.chip, this.sending, this.ballDone, mode, this.lastBets !== null]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.layout();
    this.anim.begin();
    const minEl = this.el.querySelector('[data-rl-min]');
    if (minEl) minEl.textContent = `最低 ${yenShort(v.minBet)}`;
    this.phaseEl.textContent = v.phase === 'betting' && v.deadline === 0 ? '賭けてください' : PHASE_LABEL[v.phase];
    this.phaseEl.dataset.rlPhase = v.phase;
    this.leaveBtn.textContent = me?.leaving ? 'この勝負で立ちます' : '席を立つ';
    this.el.dataset.rlMode = mode;
    this.panel.classList.toggle('mini', v.phase === 'spinning');
    this.el.classList.toggle('spinning', v.phase === 'spinning');
    // 履歴（新しい順。いちばん新しいものを大きく）
    this.hist.replaceChildren(
      ...v.history.slice(0, 14).map((n, i) => h('span', { class: `rlx-pill c-${rlColor(n)}${i === 0 ? ' last' : ''}` }, String(n))),
    );
    this.hist.hidden = v.history.length === 0;
    // 席
    this.seatsEl.replaceChildren(...v.seats.map((s, i) => this.seat(v, i)));
    // 盤: 当たりの数字（精算のとき）・チップ
    const showWin = v.phase === 'settle' && v.result !== null;
    for (const [id, el] of this.cellEls) {
      const s = RL_SPOTS.get(id);
      el.classList.toggle('win', showWin && !!s && s.nums.includes(v.result!) && (s.inside ? s.nums.length === 1 : true));
    }
    this.renderChips(v);
    // 操作
    const canBet = this.canBet();
    const draftTotal = rlBetsTotal(this.draft);
    const sent = me ? me.staked : 0;
    this.chipBtns.forEach((b, i) => {
      b.textContent = yenShort(this.chipValue(i)).replace('¥', '');
      b.classList.toggle('on', i === this.chip);
      b.disabled = !canBet;
    });
    const problem = draftTotal > 0 ? this.draftProblem() : null;
    this.betBtn.disabled = !canBet || draftTotal === 0 || !!problem;
    this.betBtn.textContent = this.sending ? '送っています…' : draftTotal > 0 ? `賭ける ${yenShort(draftTotal)}` : '賭ける';
    this.betBtn.classList.toggle('ready', !this.betBtn.disabled);
    this.undoBtn.disabled = !canBet || this.steps.length === 0;
    this.clearBtn.disabled = !canBet || draftTotal === 0;
    this.doubleBtn.disabled = !canBet || (draftTotal === 0 && sent === 0);
    this.repeatBtn.disabled = !canBet || !this.lastBets;
    this.cancelBtn.hidden = !(me && sent > 0 && v.phase === 'betting');
    this.controls.hidden = !me || v.phase === 'spinning' || v.phase === 'settle';
    // 下の一言: 決まりに合わないときはその理由。ふだんは賭けた額と決まり
    const insideMin = rlInsideMin(v.minBet);
    let note: string;
    let warn = false;
    if (problem) {
      note = problem;
      warn = true;
    } else if (v.phase === 'spinning') note = sent > 0 ? `あなたの賭け ${yenShort(sent)}` : 'この勝負は見送り';
    else if (v.phase === 'settle') {
      const pay = me?.payout ?? 0;
      note = me && sent > 0 ? (pay > 0 ? `戻り ${yenStr(pay)}（${pay - sent >= 0 ? '+' : '−'}${yenShort(Math.abs(pay - sent))}）` : `はずれ（−${yenShort(sent)}）`) : '次の勝負を待っています';
    } else if (sent > 0 || draftTotal > 0) note = `賭けた額 ${yenShort(sent)}${draftTotal > 0 ? `・まだ送っていない ${yenShort(draftTotal)}（「賭ける」で送る）` : '・ほかの人を待っています'}`;
    else note = `数字: 1 か所 ${yenShort(insideMin)}〜・合計 ${yenShort(v.minBet)}〜 ／ 外側: 1 か所 ${yenShort(v.minBet)}〜`;
    this.noteEl.textContent = note;
    this.noteEl.classList.toggle('warn', warn);
    // 精算のまとめ
    this.logEl.hidden = !(v.phase === 'settle' && v.log.length > 0);
    this.logEl.textContent = v.log.join(' ／ ');
    this.logEl.title = v.log.join('\n');
    this.anim.end(this.el);
    this.tick();
  }

  /** 盤の上のチップ（自分は送った分と、まだ送っていない分。ほかの人は送った分を席の色で少しずらして） */
  private renderChips(v: RlView): void {
    const u = 'var(--u)';
    const out: HTMLElement[] = [];
    const showWin = v.phase === 'settle' && v.result !== null;
    const mineIdx = v.seats.findIndex((s) => s?.pid === this.myId);
    const order = v.seats.map((_, i) => i).sort((a, b) => (a === mineIdx ? 1 : b === mineIdx ? -1 : a - b));
    for (const i of order) {
      const s = v.seats[i];
      if (!s) continue;
      const mine = i === mineIdx;
      const bets = mine ? rlMerge(s.bets, this.draft) : s.bets;
      for (const [id, amt] of Object.entries(bets)) {
        const z = ZONE_BY_ID.get(id);
        if (!z) continue;
        const draftPart = mine ? (this.draft[id] ?? 0) : 0;
        const hit = showWin && (RL_SPOTS.get(id)?.nums.includes(v.result!) ?? false);
        // ほかの人のチップは席ごとに斜めにずらす（自分のチップの下に隠れないように）
        const [ox, oy] = mine ? [0, 0] : (OTHER_OFF[i] ?? [0, 0]);
        const tier = this.tierOf(amt, v.minBet);
        const c = h(
          'i',
          {
            class: `rlx-chip ${CHIP_CLASS[tier]}${mine ? ' mine' : ' other'}${draftPart === amt && mine ? ' draft' : ''}${showWin ? (hit ? ' hit' : ' lost') : ''}`,
            style: `left:calc(${z.ax + ox} * ${u});top:calc(${z.ay + oy} * ${u});--seat:${SEAT_COLOR[i]}`,
            'data-rl-chip-at': id,
            title: `${s.name}: ${RL_SPOTS.get(id)?.label ?? id} ${yenStr(amt)}`,
          },
          mine ? yenShort(amt).replace('¥', '') : '',
        );
        if (mine) this.anim.enter(c, `chip:${v.round}:${id}:${amt}`, 'chipin', { dur: 0.22 });
        out.push(c);
      }
    }
    // 当たりの数字の上の印（ドリー）
    if (showWin) {
      const z = ZONE_BY_ID.get(String(v.result));
      if (z) {
        const d = h('i', { class: 'rlx-dolly', style: `left:calc(${z.ax} * ${u});top:calc(${z.ay} * ${u})` });
        this.anim.enter(d, `dolly:${v.round}`, 'stamp', { dur: 0.4 });
        out.push(d);
      }
    }
    this.chipLayer.replaceChildren(...out);
  }

  private tierOf(amt: number, minBet: number): number {
    let t = 0;
    for (let i = 0; i < CHIP_MULT.length; i++) if (amt >= minBet * CHIP_MULT[i]!) t = i;
    return t;
  }

  /** 1 席（名前と、賭けた額か精算の結果） */
  private seat(v: RlView, i: number): HTMLElement {
    const s = v.seats[i];
    if (!s) return h('div', { class: 'rlx-seat empty' }, '空席');
    const mine = s.pid === this.myId;
    let res: HTMLElement | null = null;
    if (v.phase === 'settle' && s.staked > 0 && s.payout !== null) {
      const net = s.payout - s.staked;
      res = h('b', { class: `rlx-net ${net > 0 ? 'win' : net < 0 ? 'lose' : 'draw'}`, 'data-rl-net': String(net) }, net > 0 ? `+${yenShort(net)}` : net < 0 ? `−${yenShort(-net)}` : '±0');
      this.anim.enter(res, `net:${v.round}:${i}`, 'stamp', { delay: 0.1, dur: 0.4 });
    }
    return h(
      'div',
      { class: `rlx-seat${mine ? ' mine' : ''}`, 'data-rl-seat': String(i), style: `--seat:${SEAT_COLOR[i]}` },
      avatar(s.name),
      h(
        'div',
        { class: 'rlx-seat-t' },
        h('span', { class: 'rlx-seat-n' }, `${s.name}${s.away ? '（切断中）' : ''}`),
        // 精算の後は賭けた額の所に結果を出す（狭い画面でも名前が切れない）
        res ?? h('span', { class: 'rlx-seat-b' }, s.staked > 0 ? yenShort(s.staked) : v.phase === 'betting' ? '賭け待ち' : '見送り', s.leaving ? '・この勝負で立つ' : ''),
      ),
    );
  }
}
