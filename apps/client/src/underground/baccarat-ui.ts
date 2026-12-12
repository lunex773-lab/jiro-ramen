// 地下 2 階のバカラの台の画面（統合カジノ G6 2026-12-12）。
// 羅紗の上にプレイヤーとバンカーのカード（3 枚目は横向き）、その下に賭ける所（PLAYER・TIE・BANKER）と 4 席。右（縦長は上）に罫線 5 種と次の予測。
// 置いたチップはまず「まだ送っていない賭け」にして、「賭ける」でまとめて 1 回だけ送る（締め切りの少し前に自動でも送る。ルーレットと同じ）。
// 締め切ると 4 枚が配られ、賭けた側のカードは自分の画面で絞る（baccarat-squeeze.ts）。賭けていない側はディーラーがめくる。
// タイだけに賭けたら両方を絞る。開け終わったら「開けた」をサーバーに 1 回送る（1 勝負に 2 回まで。お金は動かない）。
// 時間が来たら全部開く。決まり（カード・勝ち・配当）はサーバーが決め、端末は見せ方だけを決める

import { BC, BC_SPOTS, bcBetsTotal, bcLayoutProblem, bcMerge, bcSqueezeSide, bcTieMin, bcTotal, bcCounts, bcDecodeRoad, bcPredict, type BcBets, type BcSpot, type BcView } from '@jiro/core';
import { h, yenStr } from '../ui/dom';
import { avatar, yenShort } from './casino-ui';
import { FxLayer, TableAnim, type FxLevel } from './casino-anim';
import { bcPoint, cardImage, cardName, CARD_RATIO } from './baccarat-cards';
import { drawRoads, derivedMark, ROAD_PAPER } from './baccarat-road-view';
import { Squeeze } from './baccarat-squeeze';
import type { SfxId } from '../audio/casino-synth';
import type { PlayOpts } from '../audio/casino-sfx';

export interface BcUiOps {
  /** まだ送っていない賭けを送る（通れば true） */
  bet(bets: BcBets): Promise<boolean>;
  /** 送った賭けを全部取り消す（賭け金は返る） */
  clear(): void;
  /** 開け終わった（stage 1: 最初の 2 枚・2: 3 枚目） */
  open(stage: number): void;
  leave(): void;
  money(): number;
  say(text: string): void;
}

const PHASE_LABEL: Record<BcView['phase'], string> = {
  idle: '賭けてください',
  shuffle: 'シューの入れ替え',
  betting: '賭けてください',
  deal: '配っています',
  third: '3 枚目',
  settle: '精算',
};

const SEAT_COLOR = ['#e8483c', '#3f8cff', '#35c06e', '#b46cff'];
/** チップの額（台の最低額の倍数。¥100万の台なら 10万・50万・100万・500万・1000万・1億） */
const CHIP_MULT = [0.1, 0.5, 1, 5, 10, 100];
const CHIP_CLASS = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'];
const SPOT_TEXT: Record<BcSpot, [string, string]> = {
  player: ['PLAYER', '1 : 1'],
  tie: ['TIE', '8 : 1'],
  banker: ['BANKER', '1 : 0.95'],
};
const WIN_WORD = { P: 'プレイヤー', B: 'バンカー', T: 'タイ' } as const;
/** 札の場所の名前（p0〜p2・b0〜b2） */
type SlotId = 'p0' | 'p1' | 'p2' | 'b0' | 'b1' | 'b2';
const SLOT_IDS: SlotId[] = ['p0', 'p1', 'p2', 'b0', 'b1', 'b2'];
/** 配る時刻（その段階の始まりからのミリ秒。本物と同じく P・B・P・B の順） */
const DEAL_AT: Record<string, number> = { p0: 250, b0: 850, p1: 1450, b1: 2050 };

function addBet(b: BcBets, id: BcSpot, v: number): BcBets {
  return { ...b, [id]: (b[id] ?? 0) + v };
}

/** 台の上の 1 枚（Canvas に札の絵を写す） */
class TableCard {
  readonly wrap: HTMLElement;
  readonly cv: HTMLCanvasElement;
  card: number | null = null;
  up = false;
  shown = false;
  /** 裏から表へめくっている途中 */
  flipping = false;
  private drawn = '';

  constructor(
    readonly id: SlotId,
    side: boolean,
  ) {
    this.cv = h('canvas', { class: 'bcx-card', 'data-bc-card': id });
    this.wrap = h('div', { class: `bcx-slot${side ? ' side' : ''}`, 'data-bc-slot': id }, this.cv);
  }

  /** 絵を描く（中身・向き・大きさが変わったときだけ） */
  paint(w: number): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(w * dpr);
    const ph = Math.round(w * CARD_RATIO * dpr);
    const key = `${this.shown ? (this.up ? this.card : 'b') : '-'}:${pw}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.cv.width = pw;
    this.cv.height = ph;
    this.cv.dataset.bcUp = this.shown && this.up && this.card !== null ? String(this.card) : '';
    const ctx = this.cv.getContext('2d')!;
    ctx.clearRect(0, 0, pw, ph);
    if (!this.shown) return;
    ctx.drawImage(cardImage(this.up ? this.card : null, pw, ph), 0, 0);
  }

  reset(): void {
    this.card = null;
    this.up = false;
    this.shown = false;
    this.flipping = false;
    this.cv.getAnimations().forEach((a) => a.cancel());
    this.wrap.classList.remove('dealt');
  }
}

export class BaccaratUi {
  readonly el: HTMLElement;
  private anim: TableAnim;
  private fx: FxLayer;
  private view: BcView | null = null;
  private timer: HTMLElement;
  private moneyEl: HTMLElement;
  private phaseEl: HTMLElement;
  private leaveBtn: HTMLButtonElement;
  private main: HTMLElement;
  private handEls: Record<'player' | 'banker', HTMLElement>;
  private totalEls: Record<'player' | 'banker', HTMLElement>;
  private cards = new Map<SlotId, TableCard>();
  private shoeEl: HTMLElement;
  private banner: HTMLElement;
  private spotEls = new Map<BcSpot, HTMLElement>();
  private spotChips = new Map<BcSpot, HTMLElement>();
  private seatsEl: HTMLElement;
  private spotsRow: HTMLElement;
  private side: HTMLElement;
  private roadCv: HTMLCanvasElement;
  private roadHead: HTMLElement;
  private predictEl: HTMLElement;
  private panel: HTMLElement;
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
  private shuffleEl: HTMLElement;
  // 絞り
  private sq: Squeeze;
  private sqBox: HTMLElement;
  private sqTitle: HTMLElement;
  private sqTimer: HTMLElement;
  private sqCtx: HTMLElement;
  private sqTotal: HTMLElement;
  private sqOpenBtn: HTMLButtonElement;
  /** 今絞っている札（空なら絞っていない） */
  private sqIds: SlotId[] = [];
  /** 絞り終わって合計を見せている（この時刻に閉じる） */
  private sqCloseAt = 0;
  // 賭け
  private draft: BcBets = {};
  private steps: BcBets[] = [];
  private chip = 2;
  private sending = false;
  private lastBets: BcBets | null = null;
  private autoSent = -1;
  private flashMsg = '';
  private flashUntil = 0;
  // 見せ方の進み（勝負ごと）
  private round = -1;
  private dealAt = 0;
  private thirdAt = 0;
  /** 3 枚目を順に開ける: 前の札が開いた時刻 */
  private seqAt = 0;
  private sentOpen = new Set<string>();
  private resultShown = -1;
  private settled = -1;
  private prevPhase: BcView['phase'] | null = null;
  private roadsKey = '';
  /** 札が動いた（次のフレームで描き直す） */
  private dirty = false;
  private cw = 60;
  private size = '';
  /** 操作の板の高さを測った形（席の見せ方・画面の大きさ） */
  private panelKey = '';
  private lastKey = '';

  constructor(
    private myId: string,
    private ops: BcUiOps,
    private sound: (id: SfxId, o?: PlayOpts) => void,
    fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.anim = new TableAnim(fxLevel);
    this.timer = h('span', { class: 'cas-timer', 'data-bc-timer': '' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.phaseEl = h('span', { class: 'cas-phase', 'data-bc-phase': '' });
    this.leaveBtn = h('button', { class: 'cas-btn small ghost', 'data-bc-leave': '', onclick: () => this.ops.leave() }, '席を立つ') as HTMLButtonElement;
    // カード（プレイヤーは左・バンカーは右。3 枚目は横向き）
    for (const id of SLOT_IDS) this.cards.set(id, new TableCard(id, id.endsWith('2')));
    const hand = (side: 'player' | 'banker') => {
      const p = side === 'player' ? 'p' : 'b';
      const total = h('b', { class: 'bcx-total', 'data-bc-total': side });
      const row = h('div', { class: 'bcx-cards' }, ...[0, 1, 2].map((i) => this.cards.get(`${p}${i}` as SlotId)!.wrap));
      const el = h('div', { class: `bcx-hand ${p}`, 'data-bc-hand': side }, h('div', { class: 'bcx-hand-head' }, h('span', { class: 'bcx-hand-label' }, side === 'player' ? 'PLAYER' : 'BANKER'), total), row);
      return { el, total };
    };
    const ph = hand('player');
    const bh = hand('banker');
    this.handEls = { player: ph.el, banker: bh.el };
    this.totalEls = { player: ph.total, banker: bh.total };
    this.shoeEl = h('div', { class: 'bcx-shoe', 'data-bc-shoe': '' }, h('i'), h('span'));
    this.banner = h('div', { class: 'bcx-banner', 'aria-live': 'polite' });
    // 賭ける所
    const spots = h('div', { class: 'bcx-spots' });
    for (const s of ['player', 'tie', 'banker'] as BcSpot[]) {
      const chips = h('div', { class: 'bcx-spot-chips' });
      const el = h(
        'button',
        { class: `bcx-spot ${s}`, 'data-bc-spot': s, onclick: () => this.placeChip(s) },
        h('b', null, SPOT_TEXT[s][0]),
        h('small', null, SPOT_TEXT[s][1]),
        chips,
      );
      this.spotEls.set(s, el);
      this.spotChips.set(s, chips);
      spots.append(el);
    }
    this.seatsEl = h('div', { class: 'bcx-seats' });
    this.spotsRow = spots;
    this.main = h(
      'div',
      { class: 'bcx-main' },
      h('div', { class: 'bcx-felt' }, h('span', { class: 'bcx-felt-t' }, 'BACCARAT'), h('span', { class: 'bcx-felt-s' }, 'BANKER PAYS 0.95 TO 1 · TIE PAYS 8 TO 1')),
      this.shoeEl,
      h('div', { class: 'bcx-hands' }, ph.el, bh.el),
      this.banner,
      spots,
      this.seatsEl,
    );
    // 罫線
    this.roadHead = h('div', { class: 'bcx-road-head', 'data-bc-counts': '' });
    this.roadCv = h('canvas', { class: 'bcx-road', 'data-bc-road': '' });
    this.predictEl = h('div', { class: 'bcx-predict', 'data-bc-predict': '' });
    this.side = h('div', { class: 'bcx-side', 'data-bc-roads': '' }, this.roadHead, this.roadCv, this.predictEl);
    // 操作
    this.noteEl = h('div', { class: 'bcx-note', 'data-bc-note': '' });
    const chipRow = h('div', { class: 'rlx-chiprow' });
    CHIP_MULT.forEach((_, i) => {
      const b = h('button', { class: `cas-coin rlx-coin ${CHIP_CLASS[i]}`, 'data-bc-chip': String(i), onclick: () => this.pickChip(i) }) as HTMLButtonElement;
      this.chipBtns.push(b);
      chipRow.append(b);
    });
    this.undoBtn = h('button', { class: 'cas-btn small ghost', 'data-bc-undo': '', onclick: () => this.undo() }, '↶ 戻す') as HTMLButtonElement;
    this.doubleBtn = h('button', { class: 'cas-btn small ghost', 'data-bc-double': '', onclick: () => this.double() }, '×2') as HTMLButtonElement;
    chipRow.append(this.doubleBtn, this.undoBtn);
    this.clearBtn = h('button', { class: 'cas-btn small ghost', 'data-bc-clear': '', onclick: () => this.clearDraft() }, 'クリア') as HTMLButtonElement;
    this.repeatBtn = h('button', { class: 'cas-btn small ghost', 'data-bc-repeat': '', onclick: () => this.repeat() }, 'リピート') as HTMLButtonElement;
    this.cancelBtn = h('button', { class: 'cas-btn small ghost rlx-cancel', 'data-bc-cancel': '', onclick: () => this.ops.clear() }, '賭けを取り消す') as HTMLButtonElement;
    this.betBtn = h('button', { class: 'cas-btn yellow rlx-bet', 'data-bc-bet': '', onclick: () => void this.send() }, '賭ける') as HTMLButtonElement;
    this.controls = h('div', { class: 'rlx-controls' }, chipRow, h('div', { class: 'rlx-actrow' }, this.clearBtn, this.repeatBtn, this.cancelBtn, this.betBtn));
    this.panel = h('div', { class: 'bcx-panel' }, this.noteEl, this.controls);
    this.logEl = h('div', { class: 'rlx-log bcx-log', 'data-bc-log': '' });
    this.shuffleEl = h('div', { class: 'bcx-shuffle', 'data-bc-shuffle': '' });
    // 絞りの画面
    this.sq = new Squeeze();
    this.sq.onOpen = (id) => this.squeezed(id as SlotId);
    this.sq.onPeel = (s) => this.sound('bcPeel', { gain: 0.45 + s * 0.4, rate: 0.9 + Math.random() * 0.2 });
    this.sqTitle = h('b', { class: 'bcx-sq-title' });
    this.sqTimer = h('span', { class: 'bcx-sq-timer', 'data-bc-sq-timer': '' });
    this.sqCtx = h('div', { class: 'bcx-sq-ctx' });
    this.sqTotal = h('div', { class: 'bcx-sq-total', 'data-bc-sq-total': '' });
    this.sqOpenBtn = h('button', { class: 'cas-btn yellow', 'data-bc-open-all': '', onclick: () => this.sq.openAll(true) }, 'まとめて開ける') as HTMLButtonElement;
    this.sqBox = h(
      'div',
      { class: 'bcx-sq', 'data-bc-squeeze': '', hidden: true },
      h('div', { class: 'bcx-sq-head' }, this.sqTitle, this.sqTimer),
      this.sqCtx,
      h('div', { class: 'bcx-sq-stage' }, this.sq.el, this.sqTotal),
      h('div', { class: 'bcx-sq-foot' }, h('span', null, 'カードの端をつまんで、ゆっくりめくる（押すと開く）'), this.sqOpenBtn),
    );
    this.el = h(
      'div',
      { class: 'cas cas-bc', 'data-bc': '' },
      h(
        'div',
        { class: 'cas-body' },
        this.main,
        this.side,
        this.panel,
        this.logEl,
        this.shuffleEl,
        this.sqBox,
        h(
          'div',
          { class: 'cas-top' },
          h('div', { class: 'cas-info' }, h('b', null, '🎴 バカラ'), h('span', { 'data-bc-min': '' }), this.phaseEl, this.timer),
          h('div', { class: 'cas-right' }, this.moneyEl, this.leaveBtn),
        ),
      ),
    );
    this.fx = new FxLayer(this.el, fxLevel);
  }

  // ───────────── 賭けの操作 ─────────────

  private me(): BcView['seats'][number] {
    return this.view?.seats.find((s) => s?.pid === this.myId) ?? null;
  }

  private canBet(): boolean {
    const v = this.view;
    return !!v && (v.phase === 'betting' || v.phase === 'idle') && !!this.me() && !this.sending;
  }

  private chipValue(i: number): number {
    const min = this.view?.minBet ?? BC.minBetDefault;
    return Math.max(1, Math.round(min * CHIP_MULT[i]!));
  }

  private pickChip(i: number): void {
    this.chip = i;
    this.refresh();
  }

  private warn(msg: string): void {
    this.flashMsg = msg;
    this.flashUntil = Date.now() + 2200;
    this.refresh();
  }

  private placeChip(id: BcSpot): void {
    if (!this.canBet()) return;
    const me = this.me()!;
    // プレイヤーとバンカーの両方には賭けられない（置く前に止める）
    const other = id === 'player' ? 'banker' : id === 'banker' ? 'player' : null;
    const all = bcMerge(me.bets, this.draft);
    if (other && all[other]) {
      this.warn('プレイヤーとバンカーの両方には賭けられません');
      return;
    }
    this.steps.push(this.draft);
    this.draft = addBet(this.draft, id, this.chipValue(this.chip));
    this.sound('chip', { gain: 0.7, rate: 0.95 + Math.random() * 0.1 });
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
    this.draft = bcMerge(this.draft, base);
    this.sound('chip', { gain: 0.8 });
    this.refresh();
  }

  private repeat(): void {
    if (!this.canBet() || !this.lastBets) return;
    this.steps.push(this.draft);
    this.draft = bcMerge(this.draft, this.lastBets);
    this.sound('chip', { gain: 0.8 });
    this.refresh();
  }

  private draftProblem(): string | null {
    const v = this.view;
    const me = this.me();
    if (!v || !me) return '席がありません';
    if (Object.keys(this.draft).length === 0) return '賭けがありません';
    const p = bcLayoutProblem(bcMerge(me.bets, this.draft), v.minBet);
    if (p) return p;
    if (bcBetsTotal(this.draft) > this.ops.money()) return '会社のお金が足りません';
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
      const left: BcBets = {};
      for (const k of BC_SPOTS) {
        const rest = (this.draft[k] ?? 0) - (bets[k] ?? 0);
        if (rest > 0) left[k] = rest;
      }
      this.draft = left;
      this.steps = [];
      this.sound('chip', { gain: 1, rate: 0.9 });
    }
    this.refresh();
  }

  // ───────────── 台の様子 ─────────────

  update(v: BcView): void {
    const first = this.view === null;
    const prev = this.prevPhase;
    this.view = v;
    this.prevPhase = v.phase;
    const me = this.me();
    // 新しい勝負（締め切った）: カードを片付けて、配る時刻を覚える
    if (v.round !== this.round && (v.phase === 'deal' || v.phase === 'third' || v.phase === 'settle')) {
      this.round = v.round;
      for (const c of this.cards.values()) c.reset();
      this.closeSqueeze();
      this.seqAt = 0;
      this.dealAt = v.phase === 'deal' ? v.stageAt : 0;
      this.thirdAt = v.phase === 'third' ? v.stageAt : 0;
      // 途中から見た: もう過ぎた段階の札は開いた形で出す
      if (v.phase !== 'deal') for (const id of ['p0', 'p1', 'b0', 'b1'] as SlotId[]) this.reveal(id, false);
      this.draft = {};
      this.steps = [];
    }
    if (v.phase === 'third' && this.thirdAt === 0) this.thirdAt = v.stageAt;
    if (v.phase === 'deal' && this.dealAt === 0) this.dealAt = v.stageAt;
    // 精算: 残りの札を全部開き、結果を出す
    if (v.phase === 'settle' && this.settled !== v.round) {
      this.settled = v.round;
      this.closeSqueeze();
      for (const id of SLOT_IDS) if (this.slotCard(id) !== null) this.reveal(id, !first && prev !== null);
      if (me && me.staked > 0) this.lastBets = { ...me.bets };
      this.showResult(v, !first);
    }
    // 次の勝負・シューの入れ替え: 札と結果を片付ける
    if ((v.phase === 'betting' || v.phase === 'idle' || v.phase === 'shuffle') && prev !== v.phase) {
      if (prev === 'settle' && !first) this.sound('collect', { gain: 0.5 });
      this.closeSqueeze();
      for (const c of this.cards.values()) c.reset();
      this.banner.classList.add('out');
      if (v.phase === 'shuffle' && !first) this.sound('shuffle', { gain: 0.9 });
    }
    this.render();
  }

  /** 札の場所の札（まだ見せてよくなければ null） */
  private slotCard(id: SlotId): number | null {
    const v = this.view;
    if (!v) return null;
    const arr = id[0] === 'p' ? v.player : v.banker;
    return arr[Number(id[1])] ?? null;
  }

  /** 自分が絞る側（賭けていなければ null） */
  private mySide(): 'player' | 'banker' | 'both' | null {
    const me = this.me();
    if (!me || me.staked <= 0) return null;
    return bcSqueezeSide(me.bets);
  }

  private mine(id: SlotId, side = this.mySide()): boolean {
    if (!side) return false;
    if (side === 'both') return true;
    return (side === 'player') === (id[0] === 'p');
  }

  /** 札を開く（ディーラーがめくる・絞り終わった） */
  private reveal(id: SlotId, animate: boolean): void {
    const c = this.cards.get(id)!;
    const card = this.slotCard(id);
    if (card === null || c.up || (c.flipping && animate)) return;
    c.card = card;
    c.shown = true;
    this.dirty = true;
    if (!animate || this.anim.k === 0) {
      c.flipping = false;
      c.up = true;
      c.paint(this.cw);
      return;
    }
    // 裏から表へ（横に縮めて、描き直して、広げる）
    const k = this.anim.k;
    const a = c.cv.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: 110 * k, easing: 'ease-in' });
    c.flipping = true;
    a.onfinish = () => {
      if (!c.flipping) return;
      c.flipping = false;
      c.up = true;
      c.paint(this.cw);
      c.cv.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 150 * k, easing: 'ease-out' });
      this.dirty = true;
    };
    c.up = false;
    this.sound('flip', { gain: 0.8 });
  }

  /** 札を配る（シューから飛んでくる） */
  private deal(id: SlotId): void {
    const c = this.cards.get(id)!;
    const card = this.slotCard(id);
    if (card === null || c.shown) return;
    c.card = card;
    c.shown = true;
    c.up = false;
    c.paint(this.cw);
    c.wrap.classList.add('dealt');
    this.dirty = true;
    this.sound('card', { gain: 0.8 });
    const k = this.anim.k;
    if (k === 0) return;
    const a = this.shoeEl.getBoundingClientRect();
    const b = c.wrap.getBoundingClientRect();
    if (a.width === 0 || b.width === 0) return;
    let dx = a.left + a.width / 2 - (b.left + b.width / 2);
    let dy = a.top + a.height / 2 - (b.top + b.height / 2);
    // 横向きの 3 枚目は、札の向きで動かす
    if (id.endsWith('2')) [dx, dy] = [dy, -dx];
    c.cv.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) rotate(-24deg) scale(0.55)`, opacity: 0.7 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 380 * k, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
    );
  }

  // ───────────── 絞り ─────────────

  private openSqueeze(ids: SlotId[]): void {
    const label = (id: SlotId) => (id[0] === 'p' ? 'PLAYER' : 'BANKER');
    this.sqIds = ids;
    this.sqCloseAt = 0;
    this.sq.set(ids.map((id) => ({ id, card: this.slotCard(id)!, tag: label(id), tagClass: id[0] === 'p' ? 'p' : 'b' })));
    const sides = [...new Set(ids.map(label))];
    const third = ids.some((id) => id.endsWith('2'));
    this.sqTitle.textContent = `${sides.join('・')} の${third ? '3 枚目' : 'カード'}を絞る`;
    this.sqTitle.className = `bcx-sq-title ${sides.length === 1 ? (sides[0] === 'PLAYER' ? 'p' : 'b') : 't'}`;
    this.sqTotal.replaceChildren();
    this.sqTotal.classList.remove('on');
    this.sqBox.hidden = false;
    this.sqBox.dataset.bcSqueeze = ids.join(',');
    this.sqOpenBtn.disabled = false;
    this.renderSqueezeCtx();
    this.dirty = true;
    this.sound('uiOpen', { gain: 0.5 });
  }

  private closeSqueeze(): void {
    if (this.sqIds.length === 0 && this.sqBox.hidden) return;
    // 開けていない札は開いた形で台に置く
    for (const id of this.sqIds) if (!this.cards.get(id)!.up) this.reveal(id, false);
    this.sqIds = [];
    this.sqCloseAt = 0;
    this.sq.set([]);
    this.sqBox.hidden = true;
    this.dirty = true;
  }

  /** 絞りの画面の上の「相手の側の札と合計」 */
  private renderSqueezeCtx(): void {
    const parts: HTMLElement[] = [];
    for (const side of ['player', 'banker'] as const) {
      const p = side === 'player' ? 'p' : 'b';
      const ids = [0, 1, 2].map((i) => `${p}${i}` as SlotId).filter((id) => this.cards.get(id)!.shown && !this.sqIds.includes(id));
      if (ids.length === 0) continue;
      const up = ids.filter((id) => this.cards.get(id)!.up);
      const cards = ids.map((id) => {
        const c = this.cards.get(id)!;
        const cv = h('canvas', { class: 'bcx-mini' });
        cv.width = 44;
        cv.height = 62;
        cv.getContext('2d')!.drawImage(cardImage(c.up ? c.card : null, 44, 62), 0, 0);
        return cv;
      });
      const total = up.length > 0 ? up.reduce((s, id) => s + bcPoint(this.cards.get(id)!.card!), 0) % 10 : null;
      parts.push(h('div', { class: `bcx-sq-side ${p}` }, h('span', null, side === 'player' ? 'PLAYER' : 'BANKER'), ...cards, total !== null ? h('b', null, String(total)) : ''));
    }
    this.sqCtx.replaceChildren(...parts);
  }

  /** 絞りで 1 枚開いた */
  private squeezed(id: SlotId): void {
    const c = this.cards.get(id)!;
    c.card = this.slotCard(id);
    c.shown = true;
    c.flipping = false;
    c.up = true;
    c.paint(this.cw);
    this.sound('bcSlap', { gain: 0.9 });
    // 開け終わった: 合計を大きく出して、少ししてから閉じる
    if (this.sq.allOpen()) {
      this.sqOpenBtn.disabled = true;
      const sides = [...new Set(this.sqIds.map((x) => x[0]))];
      const parts = sides.map((p) => {
        const ids = [0, 1, 2].map((i) => `${p}${i}` as SlotId).filter((x) => this.cards.get(x)!.up);
        const t = ids.reduce((s, x) => s + bcPoint(this.cards.get(x)!.card!), 0) % 10;
        const natural = ids.length === 2 && t >= 8;
        return h('div', { class: `bcx-sq-sum ${p}` }, h('span', null, p === 'p' ? 'PLAYER' : 'BANKER'), h('b', null, String(t)), natural ? h('small', null, 'ナチュラル') : '');
      });
      this.sqTotal.replaceChildren(...parts);
      this.sqTotal.classList.add('on');
      this.sqCloseAt = performance.now() + 1100;
    }
    this.dirty = true;
  }

  /** 見せ方の進み（毎フレーム）: 配る・ディーラーがめくる・絞りを開く・時間切れ・開けた合図 */
  private progress(): void {
    const v = this.view;
    if (!v || v.round !== this.round) return;
    const now = Date.now();
    const side = this.mySide();
    if (v.phase === 'deal' || v.phase === 'third') {
      // 配る
      const base = this.dealAt || v.stageAt;
      for (const id of ['p0', 'b0', 'p1', 'b1'] as SlotId[]) if (v.phase === 'third' || now >= base + DEAL_AT[id]!) this.deal(id);
    }
    if (v.phase === 'deal') {
      const ready = this.dealAt + BC.dealMs - 250;
      const late = now >= v.deadline - 400;
      if (now >= ready) {
        // 賭けていない側はディーラーがめくる（プレイヤーが先）
        const dealerIds = (['p0', 'p1', 'b0', 'b1'] as SlotId[]).filter((id) => !this.mine(id, side));
        dealerIds.forEach((id, i) => {
          const at = ready + (id[0] === 'b' && dealerIds.some((x) => x[0] === 'p') ? 650 : 0) + (i % 2) * 220;
          if (now >= at) this.reveal(id, true);
        });
        // 自分の側は絞る（ディーラーがめくり終わってから）
        const mineIds = (['p0', 'p1', 'b0', 'b1'] as SlotId[]).filter((id) => this.mine(id, side) && !this.cards.get(id)!.up);
        const dealerDone = dealerIds.every((id) => this.cards.get(id)!.up);
        if (mineIds.length > 0 && this.sqIds.length === 0 && dealerDone && now >= ready + 400 && !late) this.openSqueeze(mineIds);
      }
      if (late) this.timeUp();
      this.maybeSendOpen(1, ['p0', 'p1', 'b0', 'b1']);
    } else if (v.phase === 'third') {
      const ready = this.thirdAt + BC.thirdDealMs - 300;
      const thirds = (['p2', 'b2'] as SlotId[]).filter((id) => this.slotCard(id) !== null);
      // 3 枚目を配る（プレイヤーが先）
      thirds.forEach((id, i) => {
        if (now >= this.thirdAt + 150 + i * 500) this.deal(id);
      });
      const late = now >= v.deadline - 400;
      if (now >= ready && !late && this.sqIds.length === 0) {
        if (this.seqAt === 0) this.seqAt = ready;
        // 順に 1 枚ずつ: 自分の側なら絞る、そうでなければディーラーがめくる
        const next = thirds.find((id) => !this.cards.get(id)!.up);
        if (next && this.cards.get(next)!.shown && !this.cards.get(next)!.flipping) {
          if (this.mine(next, side)) {
            if (now >= this.seqAt + 350) this.openSqueeze([next]);
          } else if (now >= this.seqAt + 500) {
            this.reveal(next, true);
            this.seqAt = now;
          }
        }
      }
      if (late) this.timeUp();
      this.maybeSendOpen(2, thirds);
    }
    // 絞り終わった画面を閉じる
    if (this.sqCloseAt > 0 && performance.now() >= this.sqCloseAt) {
      this.closeSqueeze();
      this.seqAt = now;
    }
  }

  /** 時間切れ: 全部開く */
  private timeUp(): void {
    if (this.sqIds.length > 0 && !this.sq.allOpen()) this.sq.openAll(true);
    const v = this.view!;
    const ids: SlotId[] = v.phase === 'deal' ? ['p0', 'p1', 'b0', 'b1'] : ['p2', 'b2'];
    for (const id of ids) if (!this.sqIds.includes(id) && this.cards.get(id)!.shown) this.reveal(id, true);
  }

  /** この段階の札を全部見た → 開けた合図（賭けた人だけ・1 回） */
  private maybeSendOpen(stage: number, ids: SlotId[]): void {
    const v = this.view!;
    const me = this.me();
    if (!me || me.staked <= 0 || me.opened >= stage) return;
    const key = `${v.round}:${stage}`;
    if (this.sentOpen.has(key)) return;
    if (this.sqIds.length > 0) return;
    const all = ids.filter((id) => this.slotCard(id) !== null);
    if (!all.every((id) => this.cards.get(id)!.up)) return;
    this.sentOpen.add(key);
    this.ops.open(stage);
  }

  /** 勝ち負けを大きく出す（読み上げ・音・チップ） */
  private showResult(v: BcView, live: boolean): void {
    if (this.resultShown === v.round || !v.winner) return;
    this.resultShown = v.round;
    const pt = bcTotal(v.player);
    const bt = bcTotal(v.banker);
    const w = v.winner;
    const natural = (v.player.length === 2 && pt >= 8) || (v.banker.length === 2 && bt >= 8);
    const box = h(
      'div',
      { class: `bcx-banner-in w-${w}`, 'data-bc-result': w },
      h('b', null, w === 'T' ? 'TIE' : `${w === 'P' ? 'PLAYER' : 'BANKER'} WIN`),
      h('span', null, `プレイヤー ${pt} 対 バンカー ${bt}${natural ? '・ナチュラル' : ''}`),
    );
    this.banner.classList.remove('out');
    this.banner.replaceChildren(box);
    if (!live) return;
    this.anim.begin();
    this.anim.enter(box, `res:${v.round}`, 'stampbig', { dur: 0.55 });
    window.setTimeout(() => this.ops.say(w === 'T' ? `${pt}対${bt}、タイ` : `${WIN_WORD[w]}の勝ち、${w === 'P' ? pt : bt}対${w === 'P' ? bt : pt}`), 300);
    const me = this.me();
    if (!me || me.staked <= 0) return;
    const pay = me.payout ?? 0;
    const myAv = this.seatsEl.querySelector('.bcx-seat.mine .cas-av');
    const spot = this.spotEls.get(w === 'P' ? 'player' : w === 'B' ? 'banker' : 'tie') ?? null;
    if (pay > me.staked) {
      this.sound('win', { gain: 1 });
      this.fx.chips(spot, myAv, 6, 0.35);
      if (pay >= me.staked * 5) this.fx.flash('gold');
    } else if (pay > 0) this.sound('push', { gain: 0.9 });
    else this.sound('collect', { gain: 0.6 });
  }

  /** 画面の大きさに合わせる（カードの幅・罫線の大きさ） */
  private layout(): void {
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const key = `${W}x${H}`;
    if (key === this.size || W === 0) return;
    this.size = key;
    this.panelKey = '';
    const portrait = H > W * 1.05;
    this.el.classList.toggle('portrait', portrait);
    // 罫線: 横長は右の列、縦長は上の帯。マス目は 12 段（上 6 段 + 下の小さなマス 6 段）
    const sideW = portrait ? W - 16 : Math.max(200, Math.min(380, Math.round(W * 0.3)));
    // マスは縦長で 20px まで（広い画面では列を増やす）
    const cell = Math.max(7, Math.min(portrait ? 20 : 24, Math.floor((sideW - 12) / (portrait ? 26 : 20))));
    const roadW = Math.floor((sideW - 12) / cell) * cell;
    const roadH = cell * 12;
    this.el.style.setProperty('--bc-side', `${sideW}px`);
    this.el.style.setProperty('--bc-road-h', `${roadH}px`);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.roadCv.style.width = `${roadW}px`;
    this.roadCv.style.height = `${roadH}px`;
    this.roadCv.width = Math.round(roadW * dpr);
    this.roadCv.height = Math.round(roadH * dpr);
    this.roadsKey = '';
    // カード: 配っている間（下の板が 1 行だけのとき）の羅紗に、賭ける所と席を残して収まる大きさ（横向きの 3 枚目と 2 つの手が横に収まる幅まで）
    const mainW = portrait ? W - 12 : W - sideW - 18;
    const mainH = H - 42 - (portrait ? roadH + 58 : 0) - 58;
    const fixed = this.spotsRow.offsetHeight + Math.max(28, this.seatsEl.offsetHeight) + 20 + 11 + 12 + 14 + 8;
    const byH = (mainH - fixed) / CARD_RATIO;
    const byW = (mainW - 60) / 2 / (2 + CARD_RATIO + 0.3);
    this.cw = Math.max(30, Math.min(120, Math.floor(Math.min(byH, byW))));
    this.el.style.setProperty('--bc-cw', `${this.cw}px`);
    for (const c of this.cards.values()) c.paint(this.cw);
    // 罫線・シュー・結果の帯を新しい大きさで描き直す（次の tick で）
    this.dirty = true;
  }

  /**
   * 下の板の高さに合わせて羅紗の下端を決め、賭けている間に札の場所まで収まらなければ札の場所を隠す（空の枠だけなので）。
   * シューと結果の帯の場所も決める（画面の大きさか板の形が変わったときだけ測る）
   */
  private fit(): void {
    const key = `${this.size}|${this.controls.hidden}`;
    if (key === this.panelKey || !this.size) return;
    this.panelKey = key;
    const H = this.el.clientHeight;
    const portrait = this.el.classList.contains('portrait');
    const top = 42 + (portrait ? this.roadCv.offsetHeight + 58 : 0);
    const panelH = this.controls.hidden ? 0 : this.panel.offsetHeight;
    this.el.style.setProperty('--bc-panel-h', `${panelH}px`);
    const fixed = this.spotsRow.offsetHeight + Math.max(28, this.seatsEl.offsetHeight) + 20 + 11 + 12 + 14 + 8;
    const tight = !this.controls.hidden && H - top - (panelH + 12) < fixed + this.cw * CARD_RATIO;
    this.el.classList.toggle('tight', tight);
    // シュー: バンカーの手の右に場所があればそこ、なければ手の下（賭ける所との間）、それもなければ手の右上に重ねる
    const m = this.main.getBoundingClientRect();
    const bh = this.handEls.banker.getBoundingClientRect();
    const sp = this.spotsRow.getBoundingClientRect();
    const sw = this.cw * 0.95;
    const sh = this.cw * 0.62;
    let x: number;
    let y: number;
    if (bh.width === 0) {
      x = m.width - sw - 14;
      y = 10;
    } else if (m.right - bh.right - 10 >= sw + 10) {
      x = bh.right - m.left + (m.right - bh.right - sw) / 2;
      y = bh.top - m.top + 8;
    } else if (sp.top - bh.bottom >= sh + 14) {
      x = bh.right - m.left - sw - 6;
      y = bh.bottom - m.top + (sp.top - bh.bottom - sh) / 2;
    } else {
      x = bh.right - m.left - sw * 0.7;
      y = bh.top - m.top - sh * 0.35;
    }
    this.shoeEl.style.left = `${Math.round(x)}px`;
    this.shoeEl.style.top = `${Math.round(y)}px`;
    // 結果の帯: 札と賭ける所の間が空いていればその真ん中、狭ければ賭ける所の上に重ねる（精算の間は賭けられない）
    if (!this.controls.hidden) return;
    const gap = sp.top - bh.bottom;
    const cy = bh.height > 0 && gap >= 76 ? bh.bottom + gap / 2 : sp.top + sp.height / 2;
    this.banner.style.top = `${Math.round(cy - m.top)}px`;
  }

  /** 残り時間・所持金・自動で送る・見せ方の進み（毎フレーム） */
  tick(): void {
    const v = this.view;
    if (!v) return;
    this.layout();
    this.progress();
    this.sq.frame();
    if (this.dirty) {
      this.dirty = false;
      this.render(true);
    }
    this.texts();
    // 締め切りの少し前: まだ送っていない賭けが決まりに合っていれば送る
    const now = Date.now();
    if (v.phase === 'betting' && v.deadline > 0 && v.deadline - now < 1300 && this.autoSent !== v.round && Object.keys(this.draft).length > 0 && !this.sending) {
      this.autoSent = v.round;
      if (!this.draftProblem()) void this.send();
    }
  }

  /** 残り時間・所持金の字 */
  private texts(): void {
    const v = this.view;
    if (!v) return;
    const now = Date.now();
    const left = v.deadline > 0 ? Math.max(0, Math.ceil((v.deadline - now) / 1000)) : 0;
    let text = '';
    if (v.phase === 'betting') text = v.deadline > 0 ? `⏱ ${left}` : '最初の賭けから20秒';
    else if ((v.phase === 'deal' || v.phase === 'third') && v.deadline > 0) text = `⏱ ${left}`;
    if (this.timer.textContent !== text) this.timer.textContent = text;
    this.timer.classList.toggle('hurry', v.phase === 'betting' && v.deadline > 0 && left <= 5);
    const sqt = this.sqIds.length > 0 ? `残り ${left} 秒` : '';
    if (this.sqTimer.textContent !== sqt) this.sqTimer.textContent = sqt;
    this.sqTimer.classList.toggle('hurry', left <= 3);
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
    if (this.flashUntil > 0 && now > this.flashUntil) {
      this.flashUntil = 0;
      this.flashMsg = '';
      this.dirty = true;
    }
  }

  /** BGM の盛り上げ（絞っている間 1） */
  bgmEnergy(): number {
    return this.sqIds.length > 0 && this.sqCloseAt === 0 ? 1 : 0;
  }

  dispose(): void {
    this.sq.set([]);
    this.fx.clear();
  }

  // ───────────── 描く ─────────────

  private refresh(): void {
    this.lastKey = '';
    this.render();
  }

  private render(force = false): void {
    const v = this.view;
    if (!v) return;
    const me = this.me();
    const cardsKey = SLOT_IDS.map((id) => {
      const c = this.cards.get(id)!;
      return c.shown ? (c.up ? c.card : 'b') : '-';
    }).join(',');
    const key = JSON.stringify([v.phase, v.round, v.seats, v.roads, v.log, v.shoeNo, this.draft, this.chip, this.sending, this.lastBets !== null, cardsKey, this.flashMsg, this.sqIds]);
    if (key === this.lastKey && !force) return;
    this.lastKey = key;
    this.layout();
    this.anim.begin();
    const minEl = this.el.querySelector('[data-bc-min]');
    if (minEl) minEl.textContent = `最低 ${yenShort(v.minBet)}`;
    this.phaseEl.textContent = PHASE_LABEL[v.phase];
    this.phaseEl.dataset.bcPhase = v.phase;
    this.leaveBtn.textContent = me?.leaving ? 'この勝負で立ちます' : '席を立つ';
    this.el.dataset.bcPhaseNow = v.phase;
    // シュー（残りの枚数）
    const shoeText = this.shoeEl.querySelector('span')!;
    shoeText.textContent = `${v.shoeLeft}`;
    // カードと合計
    for (const c of this.cards.values()) c.paint(this.cw);
    for (const side of ['player', 'banker'] as const) {
      const p = side === 'player' ? 'p' : 'b';
      const ids = [0, 1, 2].map((i) => `${p}${i}` as SlotId);
      const up = ids.filter((id) => this.cards.get(id)!.up && this.cards.get(id)!.card !== null);
      const t = up.reduce((s, id) => s + bcPoint(this.cards.get(id)!.card!), 0) % 10;
      const el = this.totalEls[side];
      el.textContent = up.length > 0 ? String(t) : '';
      el.hidden = up.length === 0;
      const win = v.phase === 'settle' && v.winner === (side === 'player' ? 'P' : 'B');
      this.handEls[side].classList.toggle('win', win);
      this.handEls[side].classList.toggle('tie', v.phase === 'settle' && v.winner === 'T');
    }
    // 賭ける所（当たりを光らせる）とチップ
    const winSpot = v.phase === 'settle' && v.winner ? (v.winner === 'P' ? 'player' : v.winner === 'B' ? 'banker' : 'tie') : null;
    for (const [s, el] of this.spotEls) {
      el.classList.toggle('win', winSpot === s);
      el.classList.toggle('lost', !!winSpot && winSpot !== s);
      (el as HTMLButtonElement).disabled = !this.canBet();
    }
    this.renderChips(v);
    // 席
    this.seatsEl.replaceChildren(...v.seats.map((s, i) => this.seat(v, i)));
    // 罫線
    this.renderRoads(v);
    // シューの入れ替え
    if (v.phase === 'shuffle') {
      const b = v.burn;
      this.shuffleEl.hidden = false;
      this.shuffleEl.replaceChildren(
        h('b', null, 'シューを替えています'),
        h('span', null, `8 デッキを混ぜ直しました${b ? `・最初の札 ${cardName(b.card)} → ${b.n} 枚を捨てる` : ''}`),
      );
    } else this.shuffleEl.hidden = true;
    // 操作
    const canBet = this.canBet();
    const draftTotal = bcBetsTotal(this.draft);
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
    const playing = v.phase === 'deal' || v.phase === 'third' || v.phase === 'settle';
    this.controls.hidden = !me || playing || v.phase === 'shuffle';
    this.panel.classList.toggle('slim', this.controls.hidden);
    this.el.classList.toggle('playing', this.controls.hidden);
    this.fit();
    // 下の一言
    let note: string;
    let warn = false;
    if (this.flashMsg) {
      note = this.flashMsg;
      warn = true;
    } else if (problem) {
      note = problem;
      warn = true;
    } else if (v.phase === 'deal' || v.phase === 'third') {
      const side = this.mySide();
      if (!me || sent === 0) note = 'この勝負は見送り（ディーラーがめくります）';
      else if (this.sqIds.length > 0) note = 'カードを絞っています';
      else if (me.opened >= (v.phase === 'deal' ? 1 : 2)) note = 'ほかの人が開けるのを待っています';
      else note = `あなたの賭け ${yenShort(sent)}・${side === 'both' ? '両方' : side === 'player' ? 'プレイヤー' : 'バンカー'}のカードを絞ります`;
    } else if (v.phase === 'settle') {
      const pay = me?.payout ?? 0;
      note = me && sent > 0 ? (pay > 0 ? `戻り ${yenStr(pay)}（${pay - sent >= 0 ? '+' : '−'}${yenShort(Math.abs(pay - sent))}）` : `はずれ（−${yenShort(sent)}）`) : '次の勝負を待っています';
    } else if (v.phase === 'shuffle') note = '次のシューを待っています';
    else if (sent > 0 || draftTotal > 0) note = `賭けた額 ${yenShort(sent)}${draftTotal > 0 ? `・まだ送っていない ${yenShort(draftTotal)}（「賭ける」で送る）` : '・ほかの人を待っています'}`;
    else note = `プレイヤー・バンカーは ${yenShort(v.minBet)}〜・タイは ${yenShort(bcTieMin(v.minBet))}〜（両方には賭けられません）`;
    this.noteEl.textContent = note;
    this.noteEl.classList.toggle('warn', warn);
    // 精算のまとめ
    this.logEl.hidden = !(v.phase === 'settle' && v.log.length > 0);
    this.logEl.textContent = v.log.join(' ／ ');
    this.logEl.title = v.log.join('\n');
    if (this.sqIds.length > 0) this.renderSqueezeCtx();
    this.anim.end(this.el);
    this.texts();
  }

  private renderChips(v: BcView): void {
    const mineIdx = v.seats.findIndex((s) => s?.pid === this.myId);
    const showWin = v.phase === 'settle' && v.winner !== null;
    for (const s of BC_SPOTS) {
      const out: HTMLElement[] = [];
      v.seats.forEach((seat, i) => {
        if (!seat) return;
        const mine = i === mineIdx;
        const amt = mine ? (bcMerge(seat.bets, this.draft)[s] ?? 0) : (seat.bets[s] ?? 0);
        if (amt <= 0) return;
        const draftPart = mine ? (this.draft[s] ?? 0) : 0;
        const tier = this.tierOf(amt, v.minBet);
        const hit = showWin && ((s === 'player' && v.winner === 'P') || (s === 'banker' && v.winner === 'B') || (s === 'tie' && v.winner === 'T'));
        const push = showWin && v.winner === 'T' && s !== 'tie';
        const c = h(
          'i',
          {
            class: `rlx-chip bcx-chip ${CHIP_CLASS[tier]}${mine ? ' mine' : ' other'}${mine && draftPart === amt ? ' draft' : ''}${showWin ? (hit ? ' hit' : push ? '' : ' lost') : ''}`,
            style: `--seat:${SEAT_COLOR[i]}`,
            'data-bc-chip-at': s,
            title: `${seat.name}: ${yenStr(amt)}`,
          },
          mine ? yenShort(amt).replace('¥', '') : '',
        );
        if (mine) this.anim.enter(c, `chip:${v.round}:${s}:${amt}`, 'chipin', { dur: 0.22 });
        out.push(c);
      });
      this.spotChips.get(s)!.replaceChildren(...out);
    }
  }

  private tierOf(amt: number, minBet: number): number {
    let t = 0;
    for (let i = 0; i < CHIP_MULT.length; i++) if (amt >= minBet * CHIP_MULT[i]!) t = i;
    return t;
  }

  /** 罫線（記録が変わったときだけ描き直す）と、数・予測 */
  private renderRoads(v: BcView): void {
    const fresh = v.phase === 'settle';
    const key = `${v.roads}|${this.roadCv.width}x${this.roadCv.height}|${fresh}`;
    if (key === this.roadsKey) return;
    this.roadsKey = key;
    const rs = bcDecodeRoad(v.roads);
    const ctx = this.roadCv.getContext('2d')!;
    const dpr = this.roadCv.width / Math.max(1, this.roadCv.clientWidth || parseFloat(this.roadCv.style.width) || 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = this.roadCv.width / dpr;
    const hh = this.roadCv.height / dpr;
    drawRoads(ctx, { x: 0, y: 0, w, h: hh }, rs, ROAD_PAPER, fresh);
    const n = bcCounts(rs);
    this.roadHead.replaceChildren(
      h('span', { class: 'bcx-cnt b' }, h('i', null, 'B'), String(n.B)),
      h('span', { class: 'bcx-cnt p' }, h('i', null, 'P'), String(n.P)),
      h('span', { class: 'bcx-cnt t' }, h('i', null, 'T'), String(n.T)),
      h('span', { class: 'bcx-cnt n' }, `#${rs.length}`),
      h('span', { class: 'bcx-cnt shoe' }, `シュー${v.shoeNo}・残り ${v.shoeLeft}枚`),
    );
    // 予測: 次が B・P なら下の 3 つの罫線に付く色
    const pred = (w2: 'B' | 'P') => {
      const cols = bcPredict(rs, w2);
      const cv = h('canvas', { class: 'bcx-pred-cv' });
      const s = 14;
      cv.width = s * 3 * 2;
      cv.height = s * 2;
      cv.style.width = `${s * 3}px`;
      cv.style.height = `${s}px`;
      const c2 = cv.getContext('2d')!;
      c2.scale(2, 2);
      cols.forEach((col, i) => {
        if (col) derivedMark(c2, i, col, s * (i + 0.5), s / 2, s);
        else {
          c2.fillStyle = 'rgba(0,0,0,0.25)';
          c2.fillRect(s * (i + 0.5) - 1, s / 2 - 1, 2, 2);
        }
      });
      return h('span', { class: `bcx-pred ${w2.toLowerCase()}`, 'data-bc-pred': w2, title: `次が${w2 === 'B' ? 'バンカー' : 'プレイヤー'}なら（大眼仔・小路・曱甴路）` }, h('i', null, `${w2}?`), cv);
    };
    this.predictEl.replaceChildren(h('span', { class: 'bcx-pred-l' }, '次の予測'), pred('B'), pred('P'));
  }

  private seat(v: BcView, i: number): HTMLElement {
    const s = v.seats[i];
    if (!s) return h('div', { class: 'rlx-seat bcx-seat empty' }, '空席');
    const mine = s.pid === this.myId;
    let res: HTMLElement | null = null;
    if (v.phase === 'settle' && s.staked > 0 && s.payout !== null) {
      const net = s.payout - s.staked;
      res = h('b', { class: `rlx-net ${net > 0 ? 'win' : net < 0 ? 'lose' : 'draw'}`, 'data-bc-net': String(net) }, net > 0 ? `+${yenShort(net)}` : net < 0 ? `−${yenShort(-net)}` : '±0');
      this.anim.enter(res, `net:${v.round}:${i}`, 'stamp', { delay: 0.1, dur: 0.4 });
    }
    const bets = BC_SPOTS.filter((k) => (s.bets[k] ?? 0) > 0)
      .map((k) => `${k === 'player' ? 'P' : k === 'banker' ? 'B' : 'T'} ${yenShort(s.bets[k]!)}`)
      .join('・');
    const playing = v.phase === 'deal' || v.phase === 'third';
    const opened = playing && s.staked > 0 && s.opened >= (v.phase === 'deal' ? 1 : 2);
    return h(
      'div',
      { class: `rlx-seat bcx-seat${mine ? ' mine' : ''}${opened ? ' opened' : ''}`, 'data-bc-seat': String(i), style: `--seat:${SEAT_COLOR[i]}` },
      avatar(s.name),
      h(
        'div',
        { class: 'rlx-seat-t' },
        h('span', { class: 'rlx-seat-n' }, `${s.name}${s.away ? '（切断中）' : ''}`),
        res ?? h('span', { class: 'rlx-seat-b' }, s.staked > 0 ? `${bets}${playing ? (opened ? ' ✓' : ' …') : ''}` : v.phase === 'betting' || v.phase === 'idle' ? '賭け待ち' : '見送り', s.leaving ? '・この勝負で立つ' : ''),
      ),
    );
  }
}
