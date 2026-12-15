// 地下 2 階のシックボーの台の画面（統合カジノ G7 2026-12-15）。
// 左（縦長は上）に 3D の電動シェーカー（sicbo-stage.ts）、右に賭ける盤（sicbo-layout.ts の並び: 上に小・大と奇数・偶数、ペア・ゾロ目、合計、2 つの目、1 つの目）。
// 置いたチップはまず「まだ送っていない賭け」にして、「賭ける」でまとめて 1 回だけ送る（ルーレットと同じ。通信を減らす）。
// 締め切りの少し前に、まだ送っていない賭けが決まりに合っていれば自動で送る。
// 出目はサーバーが締め切りで決める。端末は、届いた出目に向かってサイコロを跳ねさせ、止まったら当たりの所を光らせる。
// 部屋の見た目はルーレットの画面（.rlx-*）を使い、盤とサイコロの所だけシックボーの形（.sbx-*）

import * as THREE from 'three';
import { SB, SB_SPOTS, sbBetsTotal, sbDescribe, sbIsTriple, sbLayoutProblem, sbMerge, sbSum, sbWinningSpots, type SbBets, type SbView } from '@jiro/core';
import { h, yenStr } from '../ui/dom';
import { avatar, yenShort } from './casino-ui';
import { FxLayer, TableAnim, type FxLevel } from './casino-anim';
import { SicboStage, type SbStageMode } from './sicbo-stage';
import { sbSeed, type SbImpact } from './sicbo-physics';
import { dieSvg, sbPayText, SB_BOARD, SB_ZONES, SB_ZONE_BY_ID, type SbZone } from './sicbo-layout';
import type { SfxId } from '../audio/casino-synth';
import type { PlayOpts } from '../audio/casino-sfx';

export interface SbUiOps {
  /** まだ送っていない賭けを送る（通れば true） */
  bet(bets: SbBets): Promise<boolean>;
  /** 送った賭けを全部取り消す（賭け金は返る） */
  clear(): void;
  leave(): void;
  money(): number;
  say(text: string): void;
}

const PHASE_LABEL: Record<SbView['phase'], string> = {
  idle: '待っています',
  betting: '賭けてください',
  rolling: 'ノーモアベット',
  settle: '精算',
};

/** 席の色（盤の上のチップの縁） */
const SEAT_COLOR = ['#e8483c', '#3f8cff', '#35c06e', '#b46cff'];
/** チップの額（台の最低額の倍数。どの賭けも 1 か所最低額からなので 1 倍から） */
const CHIP_MULT = [1, 2, 5, 10, 50, 100];
const CHIP_CLASS = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'];
/** ほかの人のチップを置く所のずれ（席ごと。マスの割合） */
const OTHER_OFF: [number, number][] = [
  [-0.26, -0.24],
  [0.26, -0.24],
  [-0.26, 0.24],
  [0.26, 0.24],
];

const dice = (ns: readonly number[]) => ns.map((n) => dieSvg(n)).join('');

/** 盤の 1 つの所の中身（決まった中身だけなので innerHTML に入れてよい） */
function cellHtml(z: SbZone): string {
  const s = SB_SPOTS.get(z.id)!;
  const pay = `<em>${sbPayText(z.id)}</em>`;
  switch (s.kind) {
    case 'bigsmall':
      return `<b class="sbx-big">${z.id === 'big' ? '大' : '小'}</b><small>${z.id === 'big' ? '11〜17' : '4〜10'}</small>${pay}`;
    case 'oddeven':
      return `<b class="sbx-oe">${z.id === 'odd' ? '奇数' : '偶数'}</b>${pay}`;
    case 'double':
      return `<span class="sbx-dd">${dice(s.nums)}</span>${pay}`;
    case 'triple':
      return `<span class="sbx-dd t">${dice(s.nums)}</span>${pay}`;
    case 'anytriple':
      return `<small class="sbx-any">どれかのゾロ目</small><span class="sbx-dd any">${dice([1, 2, 3, 4, 5, 6])}</span>${pay}`;
    case 'total':
      return `<b class="sbx-num">${s.nums[0]}</b>${pay}`;
    case 'combo':
      return `<span class="sbx-dd v">${dice(s.nums)}</span>${pay}`;
    case 'single':
      return `<span class="sbx-dd s">${dice(s.nums)}</span>${pay}`;
  }
}

/** 賭けを 1 つ足した形 */
function addBet(b: SbBets, id: string, v: number): SbBets {
  return { ...b, [id]: (b[id] ?? 0) + v };
}

/** 出目の読み上げ（「4、5、6。合計 15、大」） */
function sayDice(d: readonly number[]): string {
  if (sbIsTriple(d)) return `${d[0]}のゾロ目`;
  const sum = sbSum(d);
  return `${d.join('、')}。${sum}、${sum >= 11 ? '大' : '小'}`;
}

export class SicboUi {
  readonly el: HTMLElement;
  private stage: SicboStage;
  private anim: TableAnim;
  private fx: FxLayer;
  private view: SbView | null = null;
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
  private draft: SbBets = {};
  private steps: SbBets[] = [];
  private chip = 0;
  private sending = false;
  /** 前の勝負で送った賭け（リピート） */
  private lastBets: SbBets | null = null;
  /** サイコロを振り始めた勝負（round） */
  private rolledRound = -1;
  /** サイコロが止まった（この勝負の出目を見せてよい） */
  private diceDone = true;
  private prevPhase: SbView['phase'] | null = null;
  private u = 0;
  private size = '';
  private lastKey = '';
  private autoSent = -1;
  private hlTimer = 0;
  /** 当たりの音を間引く（ガラスに当たる音が重なりすぎないように） */
  private lastHit = 0;

  constructor(
    private myId: string,
    private ops: SbUiOps,
    renderer: THREE.WebGLRenderer,
    private sound: (id: SfxId, o?: PlayOpts) => void,
    fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.anim = new TableAnim(fxLevel);
    this.stage = new SicboStage(renderer);
    this.stage.shaker.onImpact = (i) => this.impact(i);
    this.stage.shaker.onPhase = (p) => this.shakerPhase(p);
    this.timer = h('span', { class: 'cas-timer', 'data-sb-timer': '' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.phaseEl = h('span', { class: 'cas-phase', 'data-sb-phase': '' });
    this.leaveBtn = h('button', { class: 'cas-btn small ghost', 'data-sb-leave': '', onclick: () => this.ops.leave() }, '席を立つ') as HTMLButtonElement;
    this.wheelBox = h('div', { class: 'rlx-wheel', 'data-sb-stage': '' });
    this.hist = h('div', { class: 'rlx-hist sbx-hist', 'data-sb-hist': '' });
    this.banner = h('div', { class: 'rlx-banner', 'aria-live': 'polite' });
    this.seatsEl = h('div', { class: 'rlx-seats' });
    this.chipLayer = h('div', { class: 'rlx-chips' });
    this.board = this.buildBoard();
    this.noteEl = h('div', { class: 'rlx-note', 'data-sb-note': '' });
    const chipRow = h('div', { class: 'rlx-chiprow' });
    CHIP_MULT.forEach((_, i) => {
      const b = h('button', { class: `cas-coin rlx-coin ${CHIP_CLASS[i]}`, 'data-sb-chip': String(i), onclick: () => this.pickChip(i) }) as HTMLButtonElement;
      this.chipBtns.push(b);
      chipRow.append(b);
    });
    this.undoBtn = h('button', { class: 'cas-btn small ghost', 'data-sb-undo': '', onclick: () => this.undo() }, '↶ 戻す') as HTMLButtonElement;
    this.doubleBtn = h('button', { class: 'cas-btn small ghost', 'data-sb-double': '', onclick: () => this.double() }, '×2') as HTMLButtonElement;
    chipRow.append(this.doubleBtn, this.undoBtn);
    this.clearBtn = h('button', { class: 'cas-btn small ghost', 'data-sb-clear': '', onclick: () => this.clearDraft() }, 'クリア') as HTMLButtonElement;
    this.repeatBtn = h('button', { class: 'cas-btn small ghost', 'data-sb-repeat': '', onclick: () => this.repeat() }, 'リピート') as HTMLButtonElement;
    this.cancelBtn = h('button', { class: 'cas-btn small ghost rlx-cancel', 'data-sb-cancel': '', onclick: () => this.ops.clear() }, '賭けを取り消す') as HTMLButtonElement;
    this.betBtn = h('button', { class: 'cas-btn yellow rlx-bet', 'data-sb-bet': '', onclick: () => void this.send() }, '賭ける') as HTMLButtonElement;
    const actRow = h('div', { class: 'rlx-actrow' }, this.clearBtn, this.repeatBtn, this.cancelBtn, this.betBtn);
    this.controls = h('div', { class: 'rlx-controls' }, chipRow, actRow);
    this.logEl = h('div', { class: 'rlx-log', 'data-sb-log': '' });
    this.panel = h('div', { class: 'rlx-panel', 'data-sb-panel': '' }, this.seatsEl, this.board, this.noteEl, this.controls);
    this.el = h(
      'div',
      { class: 'cas cas-rl cas-sb', 'data-sb': '' },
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
          h('div', { class: 'cas-info' }, h('b', null, '🎲 シックボー'), h('span', { 'data-sb-min': '' }), this.phaseEl, this.timer),
          h('div', { class: 'cas-right' }, this.moneyEl, this.leaveBtn),
        ),
      ),
    );
    this.fx = new FxLayer(this.el, fxLevel);
  }

  // ───────────── 盤 ─────────────

  private buildBoard(): HTMLElement {
    const b = h('div', { class: 'rlx-board sbx-board', 'data-sb-board': '' });
    for (const z of SB_ZONES) {
      const s = SB_SPOTS.get(z.id)!;
      const el = h('div', { class: `sbx-cell k-${s.kind}`, 'data-sb-spot': z.id, title: `${s.label}（${sbPayText(z.id)}）` });
      el.innerHTML = cellHtml(z);
      el.style.left = `calc(${z.x} * var(--u))`;
      el.style.top = `calc(${z.y} * var(--u))`;
      el.style.width = `calc(${z.w} * var(--u))`;
      el.style.height = `calc(${z.h} * var(--u))`;
      el.addEventListener('click', () => this.placeChip(z.id));
      this.cellEls.set(z.id, el);
      b.append(el);
    }
    b.append(this.chipLayer);
    return b;
  }

  /** 押した所を少し光らせる（タッチでも分かるように） */
  private flashCell(id: string): void {
    for (const c of this.cellEls.values()) c.classList.remove('hl');
    this.cellEls.get(id)?.classList.add('hl');
    window.clearTimeout(this.hlTimer);
    this.hlTimer = window.setTimeout(() => this.cellEls.get(id)?.classList.remove('hl'), 400);
  }

  // ───────────── 賭けの操作 ─────────────

  private me(): SbView['seats'][number] {
    return this.view?.seats.find((s) => s?.pid === this.myId) ?? null;
  }

  private canBet(): boolean {
    const v = this.view;
    return !!v && (v.phase === 'betting' || v.phase === 'idle') && !!this.me() && !this.sending;
  }

  private chipValue(i: number): number {
    const min = this.view?.minBet ?? SB.minBetDefault;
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
    this.flashCell(id);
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
    this.draft = sbMerge(this.draft, base);
    this.sound('chip', { gain: 0.8 });
    this.refresh();
  }

  private repeat(): void {
    if (!this.canBet() || !this.lastBets) return;
    this.steps.push(this.draft);
    this.draft = sbMerge(this.draft, this.lastBets);
    this.sound('chip', { gain: 0.8 });
    this.refresh();
  }

  /** 送る前の確かめ（よければ null） */
  private draftProblem(): string | null {
    const v = this.view;
    const me = this.me();
    if (!v || !me) return '席がありません';
    if (Object.keys(this.draft).length === 0) return '賭けがありません';
    const p = sbLayoutProblem(sbMerge(me.bets, this.draft), v.minBet);
    if (p) return p;
    if (sbBetsTotal(this.draft) > this.ops.money()) return '会社のお金が足りません';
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
      const left: SbBets = {};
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

  update(v: SbView): void {
    const first = this.view === null;
    const prev = this.prevPhase;
    this.view = v;
    this.prevPhase = v.phase;
    const me = this.me();
    // サイコロを振る（締め切った勝負）。見ていた所から締め切ったなら最初から、途中から開いたなら残りの時間から
    if ((v.phase === 'rolling' || v.phase === 'settle') && v.dice && this.rolledRound !== v.round) {
      this.rolledRound = v.round;
      const live = !first && prev === 'betting' && v.phase === 'rolling';
      const elapsed = v.phase === 'settle' ? 99 : live ? 0 : Math.max(0, (SB.rollMs - (v.deadline - Date.now())) / 1000);
      // 振る前の目は前の出目（精算のあとに開いたなら履歴の 2 番目）
      const before = (v.phase === 'settle' ? v.history[1] : v.history[0]) ?? null;
      this.stage.shaker.start({ dice: v.dice, prev: before, seed: sbSeed(v.id, v.round) }, elapsed);
      this.diceDone = this.stage.shaker.settled();
      if (live) window.setTimeout(() => this.ops.say('ノーモアベット'), 150);
      if (this.diceDone) this.showResult(v.dice, false);
      // まだ送っていない賭けは、締め切りで消える
      this.draft = {};
      this.steps = [];
    }
    if (first && v.phase !== 'rolling' && v.phase !== 'settle' && v.history.length > 0) this.stage.shaker.rest(v.history[0]!);
    // 精算: 自分の賭けを覚える（リピート）・勝ち負けの音とチップ
    if (v.phase === 'settle' && prev !== 'settle' && me && me.staked > 0) {
      this.lastBets = { ...me.bets };
      if (!first) this.settleFx(v);
    }
    // 次の勝負: 出目の大きな表示と光を消す
    if (v.phase === 'betting' && prev !== 'betting' && !first) {
      this.banner.classList.add('out');
      this.diceDone = true;
      this.stage.shaker.setLit(false);
    }
    this.render();
  }

  /** サイコロがガラス・床・ほかのサイコロに当たった（音を間引いて鳴らす） */
  private impact(i: SbImpact): void {
    const now = performance.now();
    if (now - this.lastHit < 28 || i.s < 0.08) return;
    this.lastHit = now;
    if (i.on === 'glass') this.sound('sbGlass', { gain: 0.18 + i.s * 0.6, rate: 0.94 + Math.random() * 0.12 });
    else if (i.on === 'floor') this.sound('sbFloor', { gain: 0.25 + i.s * 0.6, rate: 0.9 + Math.random() * 0.2 });
    else this.sound('diceTable', { gain: 0.15 + i.s * 0.4, rate: 1.3 });
  }

  private shakerPhase(p: 'shake' | 'stop' | 'settled'): void {
    if (p === 'shake') this.sound('sbMotor', { gain: 0.85 });
    if (p !== 'settled') return;
    this.diceDone = true;
    const v = this.view;
    if (v?.dice && (v.phase === 'rolling' || v.phase === 'settle')) this.showResult(v.dice, true);
    this.render();
  }

  /** 出目を大きく出す（読み上げも）。当たりの所を光らせる */
  private showResult(d: readonly number[], live: boolean): void {
    const triple = sbIsTriple(d);
    const sum = sbSum(d);
    const cls = triple ? 'c-triple' : sum >= 11 ? 'c-big' : 'c-small';
    const box = h('div', { class: `rlx-banner-in sbx-banner ${cls}`, 'data-sb-result': d.join('') });
    const row = h('div', { class: 'sbx-bdice' });
    row.innerHTML = dice(d);
    box.append(row, h('span', null, sbDescribe(d)));
    this.banner.classList.remove('out');
    this.banner.replaceChildren(box);
    this.stage.shaker.setLit(true);
    if (!live) return;
    this.anim.begin();
    this.anim.enter(box, `res:${this.rolledRound}`, 'stampbig', { dur: 0.55 });
    this.sound('sbLamp', { gain: 0.75 });
    window.setTimeout(() => this.ops.say(sayDice(d)), 300);
  }

  /** 精算の音とチップの動き（自分の勝ち負け） */
  private settleFx(v: SbView): void {
    const me = this.me();
    if (!me) return;
    const pay = me.payout ?? 0;
    const myAv = this.seatsEl.querySelector('.rlx-seat.mine .cas-av');
    const won = v.dice ? sbWinningSpots(v.dice).find((id) => me.bets[id]) : undefined;
    const from = this.board.querySelector(`[data-sb-spot="${won ?? 'tra'}"]`);
    if (pay > me.staked) {
      this.sound('win', { gain: 1 });
      this.fx.chips(from, myAv, 6, 0.2);
      if (pay >= me.staked * 10) this.fx.flash('gold');
    } else if (pay > 0) this.sound('push', { gain: 0.9 });
    else this.sound('collect', { gain: 0.6 });
  }

  /** 画面の眺め方（シェーカーの四角・寄り方） */
  private stageMode(): SbStageMode {
    const v = this.view;
    if (!v) return 'bet';
    if (v.phase === 'rolling') return this.diceDone ? 'result' : 'shake';
    if (v.phase === 'settle') return 'result';
    return 'bet';
  }

  /** サイコロが止まって、当たりを見せる間 */
  private showWin(): boolean {
    const v = this.view;
    return !!v && !!v.dice && (v.phase === 'rolling' || v.phase === 'settle') && this.diceDone;
  }

  /** 盤の大きさ（1 マスの px）を画面に合わせる */
  private layout(): void {
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const key = `${W}x${H}`;
    if (key === this.size || W === 0) return;
    this.size = key;
    const portrait = H > W * 1.05;
    const uW = portrait ? (W - 20) / SB_BOARD.w : (W * 0.64 - 24) / SB_BOARD.w;
    const uH = portrait ? (H * 0.55 - 150) / SB_BOARD.h : (H - 44 - 34 - 92 - 24) / SB_BOARD.h;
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
    const text = v.phase === 'betting' ? (v.deadline > 0 ? `⏱ ${left}` : `最初の賭けから${SB.betSec}秒`) : '';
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
    const v = this.view;
    this.stage.setFelt(v?.minBet ?? SB.minBetDefault, this.showWin() && v?.dice ? sbWinningSpots(v.dice) : null);
    this.stage.setFocus({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight }, this.stageMode());
    this.stage.update(dt);
    this.stage.render();
  }

  /** BGM の盛り上げ（シェーカーが震えてサイコロが跳ねる間 1。止まったら 0 に戻り、曲が決める） */
  bgmEnergy(): number {
    return this.stage.shaker.busy() ? 1 : 0;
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
    const win = this.showWin();
    const key = JSON.stringify([v.phase, v.round, v.seats, v.history, v.log, this.draft, this.chip, this.sending, this.diceDone, mode, this.lastBets !== null]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.layout();
    this.anim.begin();
    const minEl = this.el.querySelector('[data-sb-min]');
    if (minEl) minEl.textContent = `1 か所 ${yenShort(v.minBet)}〜`;
    this.phaseEl.textContent = v.phase === 'betting' && v.deadline === 0 ? '賭けてください' : PHASE_LABEL[v.phase];
    this.phaseEl.dataset.sbPhase = v.phase;
    this.leaveBtn.textContent = me?.leaving ? 'この勝負で立ちます' : '席を立つ';
    this.el.dataset.sbMode = mode;
    const shaking = v.phase === 'rolling' && !this.diceDone;
    this.panel.classList.toggle('mini', shaking);
    this.el.classList.toggle('spinning', shaking);
    // 履歴（新しい順。いちばん新しいものを大きく。大は赤・小は青・ゾロ目は金）
    this.hist.replaceChildren(
      ...v.history.slice(0, 10).map((d, i) => {
        const sum = sbSum(d);
        const pill = h('span', { class: `sbx-pill ${sbIsTriple(d) ? 'c-triple' : sum >= 11 ? 'c-big' : 'c-small'}${i === 0 ? ' last' : ''}`, title: sbDescribe(d) });
        pill.innerHTML = `${dice(d)}<b>${sum}</b>`;
        return pill;
      }),
    );
    // 振っている間は、まだ止まっていない出目を履歴に出さない（サーバーは精算で履歴に入れる）
    this.hist.hidden = v.history.length === 0;
    // 席
    this.seatsEl.replaceChildren(...v.seats.map((s, i) => this.seat(v, i)));
    // 盤: 当たりの所を光らせる（左上から順に灯る）
    const lit = win && v.dice ? new Set(sbWinningSpots(v.dice)) : null;
    let n = 0;
    for (const z of SB_ZONES) {
      const el = this.cellEls.get(z.id)!;
      const on = !!lit?.has(z.id);
      if (on !== el.classList.contains('win')) {
        el.classList.toggle('win', on);
        el.style.animationDelay = on ? `${(n * 0.07).toFixed(2)}s` : '';
      }
      if (on) n++;
    }
    this.board.classList.toggle('lit', !!lit);
    this.renderChips(v, lit);
    // 操作
    const canBet = this.canBet();
    const draftTotal = sbBetsTotal(this.draft);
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
    this.controls.hidden = !me || v.phase === 'rolling' || v.phase === 'settle';
    // 下の一言: 決まりに合わないときはその理由。ふだんは賭けた額と決まり
    let note: string;
    let warn = false;
    if (problem) {
      note = problem;
      warn = true;
    } else if (v.phase === 'rolling') {
      const back = win && v.dice && me ? Object.entries(me.bets).reduce((s, [id, a]) => s + (lit?.has(id) ? a : 0), 0) : 0;
      note = sent > 0 ? (win ? (back > 0 ? '当たりがあります（精算を待っています）' : 'はずれ') : `あなたの賭け ${yenShort(sent)}`) : 'この勝負は見送り';
    } else if (v.phase === 'settle') {
      const pay = me?.payout ?? 0;
      note = me && sent > 0 ? (pay > 0 ? `戻り ${yenStr(pay)}（${pay - sent >= 0 ? '+' : '−'}${yenShort(Math.abs(pay - sent))}）` : `はずれ（−${yenShort(sent)}）`) : '次の勝負を待っています';
    } else if (sent > 0 || draftTotal > 0) note = `賭けた額 ${yenShort(sent)}${draftTotal > 0 ? `・まだ送っていない ${yenShort(draftTotal)}（「賭ける」で送る）` : '・ほかの人を待っています'}`;
    else note = `どの賭けも 1 か所 ${yenShort(v.minBet)} から・上限なし（配当は賭け金を含む）`;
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
  private renderChips(v: SbView, lit: Set<string> | null): void {
    const u = 'var(--u)';
    const out: HTMLElement[] = [];
    const mineIdx = v.seats.findIndex((s) => s?.pid === this.myId);
    const order = v.seats.map((_, i) => i).sort((a, b) => (a === mineIdx ? 1 : b === mineIdx ? -1 : a - b));
    for (const i of order) {
      const s = v.seats[i];
      if (!s) continue;
      const mine = i === mineIdx;
      const bets = mine ? sbMerge(s.bets, this.draft) : s.bets;
      for (const [id, amt] of Object.entries(bets)) {
        const z = SB_ZONE_BY_ID.get(id);
        if (!z) continue;
        const draftPart = mine ? (this.draft[id] ?? 0) : 0;
        const [ox, oy] = mine ? [0, 0] : (OTHER_OFF[i] ?? [0, 0]);
        // チップは所の下寄り（上の目・数字が見えるように）
        const ax = z.x + z.w / 2 + ox * Math.min(1, z.w);
        const ay = z.y + z.h * 0.62 + oy * Math.min(1, z.h);
        const tier = this.tierOf(amt, v.minBet);
        const c = h(
          'i',
          {
            class: `rlx-chip ${CHIP_CLASS[tier]}${mine ? ' mine' : ' other'}${draftPart === amt && mine ? ' draft' : ''}${lit ? (lit.has(id) ? ' hit' : ' lost') : ''}`,
            style: `left:calc(${ax} * ${u});top:calc(${ay} * ${u});--seat:${SEAT_COLOR[i]}`,
            'data-sb-chip-at': id,
            title: `${s.name}: ${SB_SPOTS.get(id)?.label ?? id} ${yenStr(amt)}`,
          },
          mine ? yenShort(amt).replace('¥', '') : '',
        );
        if (mine) this.anim.enter(c, `chip:${v.round}:${id}:${amt}`, 'chipin', { dur: 0.22 });
        out.push(c);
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
  private seat(v: SbView, i: number): HTMLElement {
    const s = v.seats[i];
    if (!s) return h('div', { class: 'rlx-seat empty' }, '空席');
    const mine = s.pid === this.myId;
    let res: HTMLElement | null = null;
    if (v.phase === 'settle' && s.staked > 0 && s.payout !== null) {
      const net = s.payout - s.staked;
      res = h('b', { class: `rlx-net ${net > 0 ? 'win' : net < 0 ? 'lose' : 'draw'}`, 'data-sb-net': String(net) }, net > 0 ? `+${yenShort(net)}` : net < 0 ? `−${yenShort(-net)}` : '±0');
      this.anim.enter(res, `net:${v.round}:${i}`, 'stamp', { delay: 0.1, dur: 0.4 });
    }
    return h(
      'div',
      { class: `rlx-seat${mine ? ' mine' : ''}`, 'data-sb-seat': String(i), style: `--seat:${SEAT_COLOR[i]}` },
      avatar(s.name),
      h(
        'div',
        { class: 'rlx-seat-t' },
        h('span', { class: 'rlx-seat-n' }, `${s.name}${s.away ? '（切断中）' : ''}`),
        res ?? h('span', { class: 'rlx-seat-b' }, s.staked > 0 ? yenShort(s.staked) : v.phase === 'betting' ? '賭け待ち' : '見送り', s.leaving ? '・この勝負で立つ' : ''),
      ),
    );
  }
}
