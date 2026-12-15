// 地下 2 階のクラップスの台の画面（統合カジノ G8 2026-12-15）。
// 左（縦長は上）に 3D の台（craps-stage.ts）、右に賭ける盤（craps-layout.ts の並び: 上に数の箱〔ドントカムの所・プレイス・カムの所〕、
// カム・ドントカム、フィールド、ドントパス・バーとそのオッズ、パスラインとそのオッズ）。
// 置いたチップはまず「まだ送っていない賭け」にして、「賭ける」でまとめて 1 回だけ送る（ルーレット・シックボーと同じ。通信を減らす）。
// シューター（投げる人）の番は、3D の所を指ではじく（または「投げる」）と、まだ送っていない賭けも一緒に送って投げる（1 回の通信）。
// 台に賭けがあれば 10 秒で自動で投げる。締め切りの少し前に、まだ送っていない賭けが決まりに合っていれば自動で送る。
// 出目はサーバーが投げたときに決める。端末は届いた出目に向かってサイコロを転がし、止まったら自分の勝ち負けの所を光らせる。
// 部屋の見た目はルーレットの画面（.rlx-*）を使い、盤とサイコロの所だけクラップスの形（.crx-*）

import * as THREE from 'three';
import {
  CR,
  CR_SPOTS,
  crAfter,
  crBetProblem,
  crBetsTotal,
  crCanDown,
  crEventText,
  crMerge,
  crNewTable,
  crRoll,
  crSum,
  type CrBets,
  type CrEvent,
  type CrFx,
  type CrTable,
  type CrView,
} from '@jiro/core';
import { h, yenStr } from '../ui/dom';
import { avatar, yenShort } from './casino-ui';
import { FxLayer, TableAnim, type FxLevel } from './casino-anim';
import { CrapsStage, type CrStageMode } from './craps-stage';
import { crSeed, type CrImpact } from './craps-physics';
import { CR_BOARD, CR_ZONES, CR_ZONE_BY_ID, crChipAt, crDieSvg, crFlick, crPayText, crRollClass, crSpotsInZone, crThrowDir, type CrZone } from './craps-layout';
import type { SfxId } from '../audio/casino-synth';
import type { PlayOpts } from '../audio/casino-sfx';

export interface CrUiOps {
  /** まだ送っていない賭けを送る（通れば true） */
  bet(bets: CrBets): Promise<boolean>;
  /** この投げの前に置いた賭けを全部取り消す（賭け金は返る） */
  clear(): void;
  /** 賭けを下げる（プレイス・オッズなど。賭け金は返る） */
  down(spots: string[]): void;
  /** 投げる（シューターだけ。まだ送っていない賭けも一緒に送る） */
  throw(fx: CrFx | null, bets: CrBets | null): Promise<boolean>;
  leave(): void;
  money(): number;
  say(text: string): void;
}

/** 席の色（盤の上のチップの縁） */
const SEAT_COLOR = ['#e8483c', '#3f8cff', '#35c06e', '#b46cff'];
/** チップの額（台の最低額の倍数。どの賭けも 1 か所最低額から） */
const CHIP_MULT = [1, 2, 5, 10, 50, 100];
const CHIP_CLASS = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'];
/** ほかの人のチップを置く所のずれ（席ごと。所の割合） */
const OTHER_OFF: [number, number][] = [
  [-0.24, -0.22],
  [0.24, -0.22],
  [-0.24, 0.22],
  [0.24, 0.22],
];

const dice = (ns: readonly number[]) => ns.map((n) => crDieSvg(n)).join('');

/** 盤の 1 つの所の中身（決まった中身だけなので innerHTML に入れてよい） */
function cellHtml(z: CrZone): string {
  const pay = `<em>${crPayText(z)}</em>`;
  switch (z.kind) {
    case 'place':
      return `<b class="crx-num">${z.num === 6 ? 'SIX' : z.num === 9 ? 'NINE' : z.num}</b><small>プレイス</small>${pay}`;
    case 'dcPt':
      return `<small class="crx-strip">ドントカム ${z.num}</small>`;
    case 'comePt':
      return `<small class="crx-strip">カム ${z.num}</small>`;
    case 'dcome':
      return `<b class="crx-lbl">ドント<br>カム</b><small>2・3で勝ち</small>`;
    case 'come':
      return `<b class="crx-come">COME カム</b><small>次の投げ: 7・11 で勝ち・2・3・12 で負け・ほかの数に動く</small>${pay}`;
    case 'field':
      return `<b class="crx-field">FIELD</b><span class="crx-fnums"><i class="t">2</i><i>3</i><i>4</i><i>9</i><i>10</i><i>11</i><i class="t">12</i></span>${pay}`;
    case 'dpass':
      return `<b class="crx-lbl">ドントパス・バー</b><small>12 は引き分け</small>`;
    case 'dpo':
      return `<b class="crx-lbl s">オッズ</b><small>ドントパス</small>`;
    case 'pass':
      return `<b class="crx-pass">PASS LINE パスライン</b>${pay}`;
    case 'po':
      return `<b class="crx-lbl s">オッズ</b><small>パスライン</small>`;
  }
}

/** 区切りの読み上げ */
function sayEvent(e: CrEvent, s: number): string {
  switch (e) {
    case 'natural':
      return `${s}、ナチュラル`;
    case 'craps':
      return `${s}、クラップス`;
    case 'point':
      return `ポイントは${s}`;
    case 'made':
      return `${s}、ポイント成功`;
    case 'sevenOut':
      return 'セブンアウト';
    case 'roll':
      return `${s}`;
  }
}

/** 画面の台の様子から、決まりを確かめるための台（サーバーと同じ決まりで確かめる） */
function tableOf(v: CrView): CrTable {
  const t = crNewTable(v.id, v.minBet);
  t.phase = v.phase;
  t.point = v.point;
  t.shooter = v.shooter;
  t.round = v.round;
  t.seats = v.seats.map((s) => (s ? { pid: s.pid, name: s.name, bets: { ...s.bets }, fresh: { ...s.fresh }, last: s.last, awaySince: s.away ? 0 : null, leaving: s.leaving } : null));
  return t;
}

export class CrapsUi {
  readonly el: HTMLElement;
  private stage: CrapsStage;
  private anim: TableAnim;
  private fx: FxLayer;
  private view: CrView | null = null;
  private timer: HTMLElement;
  private moneyEl: HTMLElement;
  private phaseEl: HTMLElement;
  private leaveBtn: HTMLButtonElement;
  private wheelBox: HTMLElement;
  private pad: HTMLElement;
  private padHint: HTMLElement;
  private hist: HTMLElement;
  private banner: HTMLElement;
  private panel: HTMLElement;
  private seatsEl: HTMLElement;
  private board: HTMLElement;
  private chipLayer: HTMLElement;
  private puckEl: HTMLElement;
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
  private downBtn: HTMLButtonElement;
  private throwBtn: HTMLButtonElement;
  private logEl: HTMLElement;
  /** まだ送っていない賭けと、置いた順（戻すため） */
  private draft: CrBets = {};
  private steps: CrBets[] = [];
  private chip = 0;
  private sending = false;
  /** 下げる所を選んでいる */
  private downMode = false;
  /** 前の投げの前に置いた賭け（リピート） */
  private lastBets: CrBets | null = null;
  /** サイコロを投げ始めた投げ（round） */
  private rolledRound = -1;
  /** サイコロが止まった（この投げの出目を見せてよい） */
  private diceDone = true;
  private prevPhase: CrView['phase'] | null = null;
  /** 投げるときに一緒に送った賭け（リピートに入れる） */
  private thrownWith: CrBets | null = null;
  private prevShooter = -2;
  private u = 0;
  private size = '';
  private lastKey = '';
  private autoSent = -1;
  private hlTimer = 0;
  private lastHit = 0;
  /** 一言（決まりに合わない・下げられないなど）を少しの間だけ出す */
  private flash: { text: string; until: number } | null = null;
  /** はじく指の動き */
  private flick: { id: number; pts: { x: number; y: number; t: number }[] } | null = null;

  constructor(
    private myId: string,
    private ops: CrUiOps,
    renderer: THREE.WebGLRenderer,
    private sound: (id: SfxId, o?: PlayOpts) => void,
    fxLevel: () => FxLevel = () => 'normal',
    minBet: number = CR.minBetDefault,
  ) {
    this.anim = new TableAnim(fxLevel);
    this.stage = new CrapsStage(renderer, minBet);
    this.stage.dice.onImpact = (i) => this.impact(i);
    this.stage.dice.onPhase = (p) => this.dicePhase(p);
    this.timer = h('span', { class: 'cas-timer', 'data-cr-timer': '' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.phaseEl = h('span', { class: 'cas-phase', 'data-cr-phase': '' });
    this.leaveBtn = h('button', { class: 'cas-btn small ghost', 'data-cr-leave': '', onclick: () => this.ops.leave() }, '席を立つ') as HTMLButtonElement;
    this.padHint = h('div', { class: 'crx-hint' });
    this.pad = h('div', { class: 'crx-pad', 'data-cr-pad': '' }, this.padHint);
    this.wheelBox = h('div', { class: 'rlx-wheel crx-stage', 'data-cr-stage': '' }, this.pad);
    this.hist = h('div', { class: 'rlx-hist crx-hist', 'data-cr-hist': '' });
    this.banner = h('div', { class: 'rlx-banner', 'aria-live': 'polite' });
    this.seatsEl = h('div', { class: 'rlx-seats' });
    this.chipLayer = h('div', { class: 'rlx-chips' });
    this.puckEl = h('i', { class: 'crx-puck', 'data-cr-puck': '' });
    this.board = this.buildBoard();
    this.noteEl = h('div', { class: 'rlx-note', 'data-cr-note': '' });
    const chipRow = h('div', { class: 'rlx-chiprow' });
    CHIP_MULT.forEach((_, i) => {
      const b = h('button', { class: `cas-coin rlx-coin ${CHIP_CLASS[i]}`, 'data-cr-chip': String(i), onclick: () => this.pickChip(i) }) as HTMLButtonElement;
      this.chipBtns.push(b);
      chipRow.append(b);
    });
    this.undoBtn = h('button', { class: 'cas-btn small ghost', 'data-cr-undo': '', onclick: () => this.undo() }, '↶ 戻す') as HTMLButtonElement;
    this.doubleBtn = h('button', { class: 'cas-btn small ghost', 'data-cr-double': '', onclick: () => this.double() }, '×2') as HTMLButtonElement;
    chipRow.append(this.doubleBtn, this.undoBtn);
    this.clearBtn = h('button', { class: 'cas-btn small ghost', 'data-cr-clear': '', onclick: () => this.clearDraft() }, 'クリア') as HTMLButtonElement;
    this.repeatBtn = h('button', { class: 'cas-btn small ghost', 'data-cr-repeat': '', onclick: () => this.repeat() }, 'リピート') as HTMLButtonElement;
    this.downBtn = h('button', { class: 'cas-btn small ghost crx-downbtn', 'data-cr-down': '', onclick: () => this.toggleDown() }, '下げる') as HTMLButtonElement;
    this.cancelBtn = h('button', { class: 'cas-btn small ghost rlx-cancel', 'data-cr-cancel': '', onclick: () => this.ops.clear() }, '取り消す') as HTMLButtonElement;
    this.betBtn = h('button', { class: 'cas-btn yellow rlx-bet', 'data-cr-bet': '', onclick: () => void this.send() }, '賭ける') as HTMLButtonElement;
    this.throwBtn = h('button', { class: 'cas-btn red crx-throw', 'data-cr-throw': '', onclick: () => void this.throwDice(null) }, '🎲 投げる') as HTMLButtonElement;
    const actRow = h('div', { class: 'rlx-actrow' }, this.clearBtn, this.repeatBtn, this.downBtn, this.cancelBtn, this.betBtn);
    this.controls = h('div', { class: 'rlx-controls' }, chipRow, actRow);
    this.logEl = h('div', { class: 'rlx-log', 'data-cr-log': '' });
    this.panel = h('div', { class: 'rlx-panel', 'data-cr-panel': '' }, this.seatsEl, this.board, this.noteEl, this.controls);
    this.el = h(
      'div',
      { class: 'cas cas-rl cas-cr', 'data-cr': '' },
      h(
        'div',
        { class: 'cas-body' },
        this.wheelBox,
        this.hist,
        this.banner,
        this.throwBtn,
        this.panel,
        this.logEl,
        h(
          'div',
          { class: 'cas-top' },
          h('div', { class: 'cas-info' }, h('b', null, '🎲 クラップス'), h('span', { 'data-cr-min': '' }), this.phaseEl, this.timer),
          h('div', { class: 'cas-right' }, this.moneyEl, this.leaveBtn),
        ),
      ),
    );
    this.fx = new FxLayer(this.el, fxLevel);
    this.bindFlick();
  }

  // ───────────── 盤 ─────────────

  private buildBoard(): HTMLElement {
    const b = h('div', { class: 'rlx-board crx-board', 'data-cr-board': '' });
    for (const z of CR_ZONES) {
      const sp = CR_SPOTS.get(z.id);
      const el = h('div', { class: `crx-cell k-${z.kind}`, 'data-cr-spot': z.id, title: sp ? sp.label : z.id });
      el.innerHTML = cellHtml(z);
      el.style.left = `calc(${z.x} * var(--u))`;
      el.style.top = `calc(${z.y} * var(--u))`;
      el.style.width = `calc(${z.w} * var(--u))`;
      el.style.height = `calc(${z.h} * var(--u))`;
      el.addEventListener('click', () => this.tapZone(z));
      this.cellEls.set(z.id, el);
      b.append(el);
    }
    b.append(this.puckEl, this.chipLayer);
    return b;
  }

  private flashCell(id: string): void {
    for (const c of this.cellEls.values()) c.classList.remove('hl');
    this.cellEls.get(id)?.classList.add('hl');
    window.clearTimeout(this.hlTimer);
    this.hlTimer = window.setTimeout(() => this.cellEls.get(id)?.classList.remove('hl'), 400);
  }

  private say(text: string): void {
    this.flash = { text, until: performance.now() + 2600 };
    this.refresh();
  }

  // ───────────── 賭けの操作 ─────────────

  private myIdx(): number {
    return this.view?.seats.findIndex((s) => s?.pid === this.myId) ?? -1;
  }

  private me(): CrView['seats'][number] {
    return this.view?.seats.find((s) => s?.pid === this.myId) ?? null;
  }

  private canBet(): boolean {
    const v = this.view;
    const me = this.me();
    return !!v && v.phase === 'betting' && !!me && !me.leaving && !this.sending;
  }

  private chipValue(i: number): number {
    const min = this.view?.minBet ?? CR.minBetDefault;
    return Math.max(1, Math.round(min * CHIP_MULT[i]!));
  }

  /** その所に今賭けられるか（ポイントの有無・元の賭けの有無。まだ送っていない分も入れて） */
  private allowed(id: string): boolean {
    const v = this.view;
    const me = this.me();
    const sp = CR_SPOTS.get(id);
    if (!v || !me || !sp || !sp.addable) return false;
    const have = (k: string) => (me.bets[k] ?? 0) + (this.draft[k] ?? 0) > 0;
    switch (sp.kind) {
      case 'pass':
      case 'dpass':
        return v.point === null;
      case 'come':
      case 'dcome':
        return v.point !== null;
      case 'passOdds':
        return v.point !== null && have('pass');
      case 'dpassOdds':
        return v.point !== null && have('dpass');
      case 'comeOdds':
      case 'dcomeOdds':
        return have(sp.base!);
      default:
        return true;
    }
  }

  private pickChip(i: number): void {
    this.chip = i;
    this.refresh();
  }

  private tapZone(z: CrZone): void {
    if (this.downMode) {
      this.downZone(z);
      return;
    }
    this.placeChip(z.id);
  }

  private placeChip(id: string): void {
    if (!this.canBet()) return;
    const v = this.view!;
    const me = this.me()!;
    const sp = CR_SPOTS.get(id);
    if (!sp) return;
    if (!this.allowed(id)) {
      const why =
        sp.kind === 'pass' || sp.kind === 'dpass'
          ? `${sp.label}はカムアウト（ポイントがないとき）だけです`
          : sp.kind === 'come' || sp.kind === 'dcome'
            ? `${sp.label}はポイントが決まってからです`
            : sp.base
              ? `${CR_SPOTS.get(sp.base)?.label ?? '元の賭け'}があるときだけ、オッズを足せます`
              : '今は賭けられません';
      this.say(why);
      return;
    }
    let amt = this.chipValue(this.chip);
    if (sp.base) {
      // オッズは元の賭けの 2 倍まで（置ける分だけにする）
      const base = (me.bets[sp.base] ?? 0) + (this.draft[sp.base] ?? 0);
      const room = CR.oddsMax * base - (me.bets[id] ?? 0) - (this.draft[id] ?? 0);
      if (room < v.minBet && !((me.bets[id] ?? 0) + (this.draft[id] ?? 0) > 0 && room > 0)) {
        this.say(`オッズは元の賭けの ${CR.oddsMax} 倍（${yenShort(CR.oddsMax * base)}）までです`);
        return;
      }
      amt = Math.min(amt, room);
    }
    this.steps.push(this.draft);
    this.draft = { ...this.draft, [id]: (this.draft[id] ?? 0) + amt };
    this.sound('chip', { gain: 0.7, rate: 0.95 + Math.random() * 0.1 });
    this.flashCell(id);
    this.refresh();
  }

  /** 下げる: その所の自分の賭けのうち、下げられる分（オッズ・プレイス・この投げの前に置いた分） */
  private downZone(z: CrZone): void {
    const v = this.view;
    const me = this.me();
    if (!v || !me || v.phase !== 'betting' || this.sending) return;
    const t = tableOf(v);
    const seat = t.seats[this.myIdx()]!;
    const mine = crSpotsInZone(z.id).filter((k) => (me.bets[k] ?? 0) > 0);
    if (mine.length === 0) {
      this.say('ここに下げる賭けはありません');
      return;
    }
    const spots = mine.filter((k) => crCanDown(t, seat, k));
    if (spots.length === 0) {
      this.say(`${CR_SPOTS.get(mine[0]!)?.label ?? 'この賭け'}は決まるまで下げられません`);
      return;
    }
    this.ops.down(spots);
    this.sound('chips', { gain: 0.7 });
    this.flashCell(z.id);
  }

  private toggleDown(): void {
    this.downMode = !this.downMode;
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

  /** ×2: まだ送っていない賭けを 2 倍に（なければ、この投げの前に置いた賭けをもう 1 つ） */
  private double(): void {
    if (!this.canBet()) return;
    const base = Object.keys(this.draft).length > 0 ? this.draft : (this.me()?.fresh ?? {});
    const add: CrBets = {};
    for (const [k, val] of Object.entries(base)) if (this.allowed(k)) add[k] = val;
    if (Object.keys(add).length === 0) return;
    this.steps.push(this.draft);
    this.draft = crMerge(this.draft, add);
    this.sound('chip', { gain: 0.8 });
    this.refresh();
  }

  /** リピート: 前の投げの前に置いた賭けのうち、今置ける所 */
  private repeat(): void {
    if (!this.canBet() || !this.lastBets) return;
    const add: CrBets = {};
    for (const [k, val] of Object.entries(this.lastBets)) if (this.allowed(k) && !CR_SPOTS.get(k)?.base) add[k] = val;
    if (Object.keys(add).length === 0) {
      this.say('前の賭けは、今は置けません');
      return;
    }
    this.steps.push(this.draft);
    this.draft = crMerge(this.draft, add);
    this.sound('chip', { gain: 0.8 });
    this.refresh();
  }

  /** 送る前の確かめ（よければ null。サーバーと同じ決まり） */
  private draftProblem(): string | null {
    const v = this.view;
    const me = this.me();
    if (!v || !me) return '席がありません';
    if (Object.keys(this.draft).length === 0) return '賭けがありません';
    const p = crBetProblem(tableOf(v), this.myId, this.draft);
    if (p) return p;
    if (crBetsTotal(this.draft) > this.ops.money()) return '会社のお金が足りません';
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
      this.takeSent(bets);
      this.sound('chip', { gain: 1, rate: 0.9 });
    }
    this.refresh();
  }

  /** 送った分だけ消す（送っている間に足した分は残す） */
  private takeSent(bets: CrBets): void {
    const left: CrBets = {};
    for (const [k, val] of Object.entries(this.draft)) {
      const rest = val - (bets[k] ?? 0);
      if (rest > 0) left[k] = rest;
    }
    this.draft = left;
    this.steps = [];
  }

  // ───────────── 投げる ─────────────

  private isShooter(): boolean {
    const v = this.view;
    return !!v && v.shooter >= 0 && v.shooter === this.myIdx();
  }

  private tableHasBets(): boolean {
    return !!this.view?.seats.some((s) => s && Object.keys(s.bets).length > 0);
  }

  private canThrow(): boolean {
    const v = this.view;
    if (!v || v.phase !== 'betting' || this.sending || !this.isShooter()) return false;
    return this.tableHasBets() || (Object.keys(this.draft).length > 0 && !this.draftProblem());
  }

  private async throwDice(fx: CrFx | null): Promise<void> {
    if (!this.canThrow()) {
      if (this.isShooter() && this.view?.phase === 'betting' && !this.tableHasBets()) this.say('だれかが賭けると投げられます');
      return;
    }
    const hasDraft = Object.keys(this.draft).length > 0;
    const ok = hasDraft && !this.draftProblem();
    const bets = ok ? this.draft : null;
    if (hasDraft && !ok) this.say(`まだ送っていない賭けは送りません（${this.draftProblem()}）`);
    this.sending = true;
    this.thrownWith = bets;
    this.refresh();
    this.sound('crShake', { gain: 0.9 });
    const done = await this.ops.throw(fx, bets);
    this.sending = false;
    if (!done) this.thrownWith = null;
    if (done && bets) this.takeSent(bets);
    this.refresh();
  }

  /** 3D の所を指ではじく（シューターの番だけ）。速さが強さ、向きが狙い */
  private bindFlick(): void {
    const pad = this.pad;
    // 時刻は指が動いた時（e.timeStamp）。描くのが遅い端末でも、届いた時でなく動いた時で速さを測る
    pad.addEventListener('pointerdown', (e) => {
      if (!this.canThrow()) return;
      this.flick = { id: e.pointerId, pts: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }] };
      pad.setPointerCapture?.(e.pointerId);
      pad.classList.add('hold');
    });
    pad.addEventListener('pointermove', (e) => {
      const f = this.flick;
      if (!f || f.id !== e.pointerId) return;
      f.pts.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
      if (f.pts.length > 16) f.pts.splice(1, 1);
    });
    const end = (e: PointerEvent) => {
      const f = this.flick;
      if (!f || f.id !== e.pointerId) return;
      this.flick = null;
      pad.classList.remove('hold');
      const pts = f.pts;
      const end = pts[pts.length - 1]!;
      if (Math.hypot(e.clientX - end.x, e.clientY - end.y) > 1) pts.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
      const r = crFlick(pts, crThrowDir(this.myIdx()));
      if (r === 'tap') return;
      if (r === 'back') {
        this.say(`${crThrowDir(this.myIdx()) > 0 ? '右上' : '左上'}へはじくと投げます`);
        return;
      }
      void this.throwDice(r);
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', () => {
      this.flick = null;
      pad.classList.remove('hold');
    });
  }

  // ───────────── 台の様子 ─────────────

  update(v: CrView): void {
    const first = this.view === null;
    const prev = this.prevPhase;
    const prevView = this.view;
    this.view = v;
    this.prevPhase = v.phase;
    const me = this.me();
    // 投げた: 前の賭けを覚える（リピート）。届いた出目に向かってサイコロを転がす（見ていたなら最初から、途中から開いたなら残りの時間から）
    if ((v.phase === 'rolling' || v.phase === 'settle') && v.dice && this.rolledRound !== v.round) {
      this.rolledRound = v.round;
      const live = !first && prev === 'betting' && v.phase === 'rolling';
      const mine = prevView?.seats.find((s) => s?.pid === this.myId);
      if (live && mine) {
        // 投げるときに一緒に送った賭けは、届いた様子の前の分に入っていないことがある
        const f = this.thrownWith ? crMerge(mine.fresh, this.thrownWith) : { ...mine.fresh };
        if (Object.keys(f).length > 0) this.lastBets = f;
      }
      this.thrownWith = null;
      const elapsed = v.phase === 'settle' ? 99 : live ? 0 : Math.max(0, (CR.rollMs - (v.deadline - Date.now())) / 1000);
      this.stage.dice.start({ dice: v.dice, seat: v.thrower, fx: v.fx, seed: crSeed(v.id, v.round, v.fx) }, elapsed);
      this.diceDone = this.stage.dice.settled();
      // 自動で投げた・ほかの人が投げた: 手の中のサイコロの音
      if (live && !this.isShooterOf(prevView)) this.sound('crShake', { gain: 0.6 });
      if (this.diceDone) this.showResult(false);
      // まだ送っていない賭けは、投げたら消える
      this.draft = {};
      this.steps = [];
      this.downMode = false;
    }
    if (first && (v.phase === 'betting' || v.phase === 'idle')) this.stage.dice.rest(v.shooter, v.history[0] ?? null, false);
    // 次の投げ: スティックでサイコロをシューターへ押す。出目の大きな表示と光を消す
    if (v.phase === 'betting' && (prev !== 'betting' || this.prevShooter !== v.shooter) && !first) {
      this.banner.classList.add('out');
      this.diceDone = true;
      this.stage.dice.setLit(false);
      this.stage.dice.rest(v.shooter, v.history[0] ?? null, true);
    }
    // シューターが自分に回ってきた（7 アウトの読み上げのあとに）
    if (!first && v.shooter !== this.prevShooter && v.shooter >= 0 && v.shooter === this.myIdx()) window.setTimeout(() => this.ops.say('あなたがシューターです'), v.phase === 'settle' ? 1600 : 300);
    this.prevShooter = v.shooter;
    // ポイントの目印（変わったらディーラーが置き直す。転がっている間は投げる前のポイント）
    if (this.stage.table.setPoint(v.point, !first) && !first) this.sound('crPuck', { gain: 0.7 });
    // 精算: 勝ち負けの音とチップ
    if (v.phase === 'settle' && prev !== 'settle' && me?.last && !first) this.settleFx(v);
    this.render();
  }

  private isShooterOf(v: CrView | null): boolean {
    return !!v && v.shooter >= 0 && v.seats[v.shooter]?.pid === this.myId;
  }

  /** サイコロが羅紗・壁・ほかのサイコロに当たった（音を間引いて鳴らす） */
  private impact(i: CrImpact): void {
    const now = performance.now();
    if (now - this.lastHit < 26 || i.s < 0.06) return;
    this.lastHit = now;
    if (i.on === 'wall') this.sound('crWall', { gain: 0.3 + i.s * 0.7, rate: 0.92 + Math.random() * 0.16 });
    else if (i.on === 'felt') this.sound('crFelt', { gain: 0.22 + i.s * 0.7, rate: 0.9 + Math.random() * 0.2 });
    else if (i.on === 'side') this.sound('crFelt', { gain: 0.18 + i.s * 0.5, rate: 0.8 });
    else this.sound('diceTable', { gain: 0.15 + i.s * 0.45, rate: 1.4 });
  }

  private dicePhase(p: 'release' | 'wall' | 'settled'): void {
    if (p !== 'settled') return;
    this.diceDone = true;
    this.showResult(true);
    this.render();
  }

  /** 今の投げの区切り（転がっている間は投げる前のポイントから、精算の後はサーバーの区切り） */
  private eventNow(): { e: CrEvent; s: number } | null {
    const v = this.view;
    if (!v?.dice) return null;
    const s = crSum(v.dice);
    if (v.phase === 'settle' && v.event) return { e: v.event, s };
    if (v.phase === 'rolling') return { e: crAfter(v.point, s).event, s };
    return null;
  }

  /** 出目を大きく出す（読み上げも）。自分の勝ち負けの所を光らせる */
  private showResult(live: boolean): void {
    const v = this.view;
    const ev = this.eventNow();
    if (!v?.dice || !ev) return;
    const box = h('div', { class: `rlx-banner-in crx-banner ${crRollClass(ev.s)}`, 'data-cr-result': v.dice.join('') });
    const row = h('div', { class: 'crx-bdice' });
    row.innerHTML = dice(v.dice);
    box.append(row, h('b', { class: 'crx-sum' }, String(ev.s)), h('span', null, ev.e === 'roll' && v.point !== null ? `ポイントは ${v.point} のまま` : crEventText(ev.e, ev.s)));
    this.banner.classList.remove('out');
    this.banner.replaceChildren(box);
    this.stage.dice.setLit(true);
    if (!live) return;
    this.anim.begin();
    this.anim.enter(box, `res:${this.rolledRound}`, 'stampbig', { dur: 0.55 });
    if (ev.e === 'sevenOut') this.sound('bust', { gain: 0.6 });
    else if (ev.e === 'natural' || ev.e === 'made') this.sound('rlWin', { gain: 0.8 });
    window.setTimeout(() => this.ops.say(sayEvent(ev.e, ev.s)), 250);
  }

  /** 精算の音とチップの動き（自分の勝ち負け） */
  private settleFx(_v: CrView): void {
    const me = this.me();
    const last = me?.last;
    if (!last) return;
    const myAv = this.seatsEl.querySelector('.rlx-seat.mine .cas-av');
    const won = last.won[0];
    const zone = won ? crChipAt(won)?.zone.id : undefined;
    const from = this.board.querySelector(`[data-cr-spot="${zone ?? 'come'}"]`);
    if (last.net > 0) {
      this.sound('win', { gain: 1 });
      this.fx.chips(from, myAv, 6, 0.2);
      if (last.net >= this.view!.minBet * 20) this.fx.flash('gold');
    } else if (last.back > 0) this.sound('push', { gain: 0.9 });
    else if (last.lost.length > 0) this.sound('collect', { gain: 0.6 });
  }

  /** 画面の眺め方 */
  private stageMode(): CrStageMode {
    const v = this.view;
    if (!v) return 'bet';
    if (v.phase === 'rolling') return this.diceDone ? 'result' : 'roll';
    if (v.phase === 'settle') return 'result';
    return 'bet';
  }

  /** サイコロが止まって、結果を見せる間 */
  private showWin(): boolean {
    const v = this.view;
    return !!v && !!v.dice && (v.phase === 'rolling' || v.phase === 'settle') && this.diceDone;
  }

  /** 自分の今の投げの勝ち負け（止まってから。精算の前は端末で計算し、精算の後はサーバーの結果） */
  private myResult(): { won: Set<string>; lost: Set<string> } | null {
    const v = this.view;
    const me = this.me();
    if (!v || !me || !this.showWin() || !v.dice) return null;
    if (v.phase === 'settle') return me.last ? { won: new Set(me.last.won), lost: new Set(me.last.lost) } : null;
    const r = crRoll(me.bets, v.point, v.dice);
    return { won: new Set(r.won), lost: new Set(r.lost) };
  }

  private layout(): void {
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const key = `${W}x${H}`;
    if (key === this.size || W === 0) return;
    this.size = key;
    const portrait = H > W * 1.05;
    const uW = portrait ? (W - 20) / CR_BOARD.w : (W * 0.62 - 24) / CR_BOARD.w;
    const uH = portrait ? (H * 0.58 - 150) / CR_BOARD.h : (H - 44 - 34 - 92 - 24) / CR_BOARD.h;
    this.u = Math.max(18, Math.min(52, Math.floor(Math.min(uW, uH))));
    this.el.style.setProperty('--u', `${this.u}px`);
    this.el.classList.toggle('portrait', portrait);
  }

  tick(): void {
    const v = this.view;
    if (!v) return;
    this.layout();
    const now = Date.now();
    const left = v.deadline > 0 ? Math.max(0, Math.ceil((v.deadline - now) / 1000)) : 0;
    const text = v.phase === 'betting' ? (v.deadline > 0 ? `⏱ ${left}` : '賭けを待っています') : '';
    if (this.timer.textContent !== text) this.timer.textContent = text;
    this.timer.classList.toggle('hurry', v.phase === 'betting' && v.deadline > 0 && left <= 3);
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
    if (this.flash && performance.now() > this.flash.until) {
      this.flash = null;
      this.refresh();
    }
    // 自動で投げる少し前: まだ送っていない賭けが決まりに合っていれば送る
    if (v.phase === 'betting' && v.deadline > 0 && v.deadline - now < 1300 && this.autoSent !== v.round && Object.keys(this.draft).length > 0 && !this.sending) {
      this.autoSent = v.round;
      if (!this.draftProblem()) void this.send();
    }
  }

  draw(dt: number): void {
    const b = this.wheelBox;
    const v = this.view;
    const mode = this.stageMode();
    this.stage.setFocus({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight }, mode, (mode === 'bet' ? v?.shooter : v?.thrower) ?? -1);
    this.stage.update(dt);
    this.stage.render();
  }

  /** BGM の盛り上げ（投げてからサイコロが止まるまで 1。止まったら 0 に戻り、曲が締める） */
  bgmEnergy(): number {
    return this.stage.dice.busy() ? 1 : 0;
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
    const myIdx = this.myIdx();
    const mode = this.stageMode();
    const res = this.myResult();
    const shooterMe = this.isShooter();
    const key = JSON.stringify([v.phase, v.round, v.point, v.shooter, v.seats, v.history, v.log, this.draft, this.chip, this.sending, this.diceDone, mode, this.lastBets !== null, this.downMode, this.flash?.text ?? '']);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.layout();
    this.anim.begin();
    const minEl = this.el.querySelector('[data-cr-min]');
    if (minEl) minEl.textContent = `1 か所 ${yenShort(v.minBet)}〜`;
    const shooterName = v.shooter >= 0 ? (v.seats[v.shooter]?.name ?? '') : '';
    this.phaseEl.textContent =
      v.phase === 'betting' ? (shooterMe ? 'あなたが投げる番' : shooterName ? `${shooterName} が投げます` : '賭けてください') : v.phase === 'rolling' ? (this.diceDone ? '出目' : 'サイコロが転がっています') : v.phase === 'settle' ? '精算' : '待っています';
    this.phaseEl.dataset.crPhase = v.phase;
    this.leaveBtn.textContent = me?.leaving ? '決まったら立ちます' : '席を立つ';
    this.el.dataset.crMode = mode;
    this.el.dataset.crPoint = v.point === null ? 'off' : String(v.point);
    const rolling = v.phase === 'rolling' && !this.diceDone;
    this.panel.classList.toggle('mini', rolling);
    this.el.classList.toggle('spinning', rolling);
    // 履歴（新しい順。7 は赤・2/3/12 は橙・11 は緑）
    this.hist.replaceChildren(
      ...v.history.slice(0, 12).map((d, i) => {
        const s = d[0] + d[1];
        const pill = h('span', { class: `crx-pill ${crRollClass(s)}${i === 0 ? ' last' : ''}`, title: `${d[0]}・${d[1]}（${s}）` });
        pill.innerHTML = `${dice(d)}<b>${s}</b>`;
        return pill;
      }),
    );
    this.hist.hidden = v.history.length === 0;
    // 席
    this.seatsEl.replaceChildren(...v.seats.map((s, i) => this.seat(v, i)));
    // 盤: 今置けない所は暗く・自分の勝ち負けの所を光らせる・出た数の箱
    const sum = v.dice && this.showWin() ? crSum(v.dice) : 0;
    const t = me ? tableOf(v) : null;
    const mySeat = t && myIdx >= 0 ? t.seats[myIdx] : null;
    for (const z of CR_ZONES) {
      const el = this.cellEls.get(z.id)!;
      const spots = crSpotsInZone(z.id);
      const off = v.phase === 'betting' && !this.downMode && !this.allowed(z.id);
      el.classList.toggle('off', off);
      const win = !!res && spots.some((k) => res.won.has(k));
      const lose = !!res && !win && spots.some((k) => res.lost.has(k));
      if (win !== el.classList.contains('win')) el.classList.toggle('win', win);
      el.classList.toggle('lose', lose);
      el.classList.toggle('rolled', sum > 0 && ((z.kind === 'place' && z.num === sum) || (z.kind === 'field' && [2, 3, 4, 9, 10, 11, 12].includes(sum))));
      const downable = this.downMode && !!mySeat && spots.some((k) => (mySeat.bets[k] ?? 0) > 0 && crCanDown(t!, mySeat, k));
      el.classList.toggle('downable', downable);
    }
    this.board.classList.toggle('lit', !!res);
    this.board.classList.toggle('downing', this.downMode);
    // パック（ポイントがあれば数の箱に ON、なければドントカムの所に OFF）
    const pz = v.point !== null ? CR_ZONE_BY_ID.get(`p${v.point}`) : CR_ZONE_BY_ID.get('dcome');
    this.puckEl.classList.toggle('on', v.point !== null);
    this.puckEl.textContent = v.point !== null ? 'ON' : 'OFF';
    if (pz) {
      const x = v.point !== null ? pz.x + pz.w * 0.8 : pz.x + pz.w * 0.5;
      const y = v.point !== null ? pz.y + pz.h * 0.22 : pz.y + pz.h * 0.78;
      this.puckEl.style.left = `calc(${x} * var(--u))`;
      this.puckEl.style.top = `calc(${y} * var(--u))`;
    }
    this.renderChips(v, res);
    // 操作
    const canBet = this.canBet();
    const draftTotal = crBetsTotal(this.draft);
    const staked = me ? crBetsTotal(me.bets) : 0;
    const fresh = me ? crBetsTotal(me.fresh) : 0;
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
    this.doubleBtn.disabled = !canBet || (draftTotal === 0 && fresh === 0);
    this.repeatBtn.disabled = !canBet || !this.lastBets;
    this.cancelBtn.hidden = !(me && fresh > 0 && v.phase === 'betting');
    this.downBtn.disabled = !canBet || staked === 0;
    this.downBtn.classList.toggle('on', this.downMode);
    this.downBtn.textContent = this.downMode ? '下げる所を押す' : '下げる';
    if (this.downMode && (staked === 0 || !canBet)) this.downMode = false;
    this.controls.hidden = !me || v.phase !== 'betting';
    // 投げる（シューターだけ。台に賭けがあるか、まだ送っていない賭けが決まりに合えば）
    const throwable = this.canThrow();
    this.throwBtn.hidden = !(shooterMe && v.phase === 'betting');
    this.throwBtn.disabled = !throwable;
    this.throwBtn.textContent = this.sending ? '投げています…' : '🎲 投げる';
    this.pad.classList.toggle('on', throwable);
    this.wheelBox.classList.toggle('mine', shooterMe && v.phase === 'betting');
    const dir = crThrowDir(myIdx >= 0 ? myIdx : 0);
    this.padHint.textContent = throwable ? (dir > 0 ? 'ここを右へはじいて投げる ➚' : '⬉ ここを左へはじいて投げる') : shooterMe && v.phase === 'betting' ? 'だれかが賭けると投げられます' : '';
    this.padHint.classList.toggle('left', dir < 0);
    // 下の一言
    let note: string;
    let warn = false;
    if (this.flash) {
      note = this.flash.text;
      warn = true;
    } else if (problem) {
      note = problem;
      warn = true;
    } else if (this.downMode) note = '下げる賭けの所を押してください（プレイス・オッズ・この投げの前に置いた賭け）';
    else if (v.phase === 'rolling') note = staked > 0 ? (res ? (res.won.size > 0 ? '当たりがあります（精算を待っています）' : res.lost.size > 0 ? 'はずれがあります' : '決まった賭けはありません') : `台の賭け ${yenShort(staked)}`) : 'この投げは見送り';
    else if (v.phase === 'settle') {
      const last = me?.last;
      note = last ? (last.back > 0 ? `戻り ${yenStr(last.back)}（${last.net >= 0 ? '+' : '−'}${yenShort(Math.abs(last.net))}）` : last.net < 0 ? `はずれ（−${yenShort(-last.net)}）` : '決まった賭けはありません') : '次の投げを待っています';
    } else if (staked > 0 || draftTotal > 0) note = `台の賭け ${yenShort(staked)}${draftTotal > 0 ? `・まだ送っていない ${yenShort(draftTotal)}（「賭ける」で送る）` : ''}`;
    else note = v.point === null ? `カムアウト: パスライン・ドントパスは今だけ（1 か所 ${yenShort(v.minBet)} から）` : `ポイント ${v.point}: カム・オッズ・プレイス・フィールドに賭けられます`;
    this.noteEl.textContent = note;
    this.noteEl.classList.toggle('warn', warn);
    this.logEl.hidden = !(v.phase === 'settle' && v.log.length > 0);
    this.logEl.textContent = v.log.join(' ／ ');
    this.logEl.title = v.log.join('\n');
    this.anim.end(this.el);
    this.tick();
  }

  /** 盤の上のチップ（自分は台の賭けと、まだ送っていない分。ほかの人は台の賭けを席の色で少しずらして） */
  private renderChips(v: CrView, res: { won: Set<string>; lost: Set<string> } | null): void {
    const u = 'var(--u)';
    const out: HTMLElement[] = [];
    const mineIdx = this.myIdx();
    const order = v.seats.map((_, i) => i).sort((a, b) => (a === mineIdx ? 1 : b === mineIdx ? -1 : a - b));
    for (const i of order) {
      const s = v.seats[i];
      if (!s) continue;
      const mine = i === mineIdx;
      const bets = mine ? crMerge(s.bets, this.draft) : s.bets;
      for (const [id, amt] of Object.entries(bets)) {
        const at = crChipAt(id);
        if (!at) continue;
        const z = at.zone;
        const draftPart = mine ? (this.draft[id] ?? 0) : 0;
        const [ox, oy] = mine ? [0, 0] : (OTHER_OFF[i] ?? [0, 0]);
        const ax = z.x + z.w * at.fx + ox * Math.min(1, z.w);
        const ay = z.y + z.h * at.fy + oy * Math.min(1, z.h);
        const tier = this.tierOf(amt, v.minBet);
        const odds = !!CR_SPOTS.get(id)?.base;
        const c = h(
          'i',
          {
            class: `rlx-chip ${CHIP_CLASS[tier]}${mine ? ' mine' : ' other'}${odds ? ' odds' : ''}${draftPart === amt && mine ? ' draft' : ''}${mine && res ? (res.won.has(id) ? ' hit' : res.lost.has(id) ? ' lost' : '') : ''}`,
            style: `left:calc(${ax} * ${u});top:calc(${ay} * ${u});--seat:${SEAT_COLOR[i]}`,
            'data-cr-chip-at': id,
            title: `${s.name}: ${CR_SPOTS.get(id)?.label ?? id} ${yenStr(amt)}`,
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

  /** 1 席（名前・シューターの印と、台の賭けか精算の結果） */
  private seat(v: CrView, i: number): HTMLElement {
    const s = v.seats[i];
    if (!s) return h('div', { class: 'rlx-seat empty' }, '空席');
    const mine = s.pid === this.myId;
    const staked = crBetsTotal(s.bets);
    let res: HTMLElement | null = null;
    if (v.phase === 'settle' && s.last) {
      const net = s.last.net;
      res = h('b', { class: `rlx-net ${net > 0 ? 'win' : net < 0 ? 'lose' : 'draw'}`, 'data-cr-net': String(net) }, net > 0 ? `+${yenShort(net)}` : net < 0 ? `−${yenShort(-net)}` : '±0');
      this.anim.enter(res, `net:${v.round}:${i}`, 'stamp', { delay: 0.1, dur: 0.4 });
    }
    const shooter = v.shooter === i;
    return h(
      'div',
      { class: `rlx-seat${mine ? ' mine' : ''}${shooter ? ' shooter' : ''}`, 'data-cr-seat': String(i), style: `--seat:${SEAT_COLOR[i]}` },
      avatar(s.name),
      h(
        'div',
        { class: 'rlx-seat-t' },
        h('span', { class: 'rlx-seat-n' }, `${shooter ? '🎲 ' : ''}${s.name}${s.away ? '（切断中）' : ''}`),
        res ?? h('span', { class: 'rlx-seat-b' }, staked > 0 ? yenShort(staked) : v.phase === 'betting' ? '賭け待ち' : '見送り', s.leaving ? '・決まったら立つ' : ''),
      ),
    );
  }
}
