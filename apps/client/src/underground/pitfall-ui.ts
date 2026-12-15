// 地下 2 階のピットフォールの台の画面（2026-12-15。docs/PITFALL_PLAN.md）。
// 左（縦長は上）に洞窟の 3D の盤（pitfall-stage.ts）、右（縦長は下）に席・説明・操作の板。
//   ・置く（60 秒）: 罠の種類（通常 6・ステルス 1・フェイク 1・消す）を選んで盤のマスを押す。スタートからゴールまでの道は残す（なくなる置き方は断る）。
//     「おまかせ」で残りを置く・「全部消す」・「確定」。置いている途中の形は変わったときだけ 1 秒に 1 回まで送る（時間切れのときに残す分）
//   ・数える（3 秒）→ 攻略（120 秒）: 上下左右のボタン（パソコンは矢印・WASD）で 1 マスずつ。押したらすぐこまを跳ねさせ、
//     サーバーの答え（光る・沈む・落ちる・ゴール）は着いてから見せる。送るのは 1 歩ずつ（番号 seq つき。先に押した 1 歩だけ預かる）
//   ・結果: 勝ち負けと両方の成績。「進んだ盤」「置いた盤」を切り替えて罠の正体と歩いた道を見る。「もう一度」は 30 秒
// 音は洞窟の環境音だけ（しずく・ときどきの風・残り 20 秒からの心臓の音）と、歩く・光る・沈む・落ちる・ゴールの音。曲は流さない

import * as THREE from 'three';
import {
  PF,
  pfAutoFill,
  pfCopy,
  pfEmpty,
  pfLabel,
  pfPlacementProblem,
  pfShortestPath,
  pfStep,
  pfTrapAt,
  pfX,
  type PfDir,
  type PfEvent,
  type PfPlacement,
  type PfRunStatus,
  type PfRunSummary,
  type PfTrapKind,
  type PfView,
} from '@jiro/core';
import { h, yenStr } from '../ui/dom';
import { avatar, yenShort } from './casino-ui';
import { FxLayer, type FxLevel } from './casino-anim';
import { PitfallStage, type PfStageEvent, type PfStageMode } from './pitfall-stage';
import type { SfxId } from '../audio/casino-synth';
import type { PlayOpts } from '../audio/casino-sfx';

export interface PfUiOps {
  /** 置いている途中の形（時間切れのときに残す分。答えは待たない） */
  draft(p: PfPlacement): void;
  /** 確定（通れば true） */
  confirm(p: PfPlacement): Promise<boolean>;
  /** 1 マス動く（seq は 1 から 1 ずつ） */
  move(dir: PfDir, seq: number): Promise<{ ok: boolean; reason?: string }>;
  /** もう一度（同じ賭け金を払う。通れば true） */
  again(): Promise<boolean>;
  leave(): void;
  money(): number;
}

type Tool = PfTrapKind | 'erase';

const TOOLS: { k: Tool; icon: string; name: string; note: string }[] = [
  { k: 'normal', icon: '🕳', name: '通常', note: '落ちる・隣が光る' },
  { k: 'stealth', icon: '👁', name: 'ステルス', note: '落ちる・光らない' },
  { k: 'fake', icon: '❔', name: 'フェイク', note: '落ちない・隣が光る' },
  { k: 'erase', icon: '⌫', name: '消す', note: '' },
];

const DIRS: { d: PfDir; label: string; cls: string }[] = [
  { d: 'u', label: '▲', cls: 'u' },
  { d: 'l', label: '◀', cls: 'l' },
  { d: 'r', label: '▶', cls: 'r' },
  { d: 'd', label: '▼', cls: 'd' },
];

const KEY_DIR: Record<string, PfDir> = { ArrowUp: 'u', ArrowDown: 'd', ArrowLeft: 'l', ArrowRight: 'r', KeyW: 'u', KeyS: 'd', KeyA: 'l', KeyD: 'r' };

const RUN_TEXT: Record<PfRunStatus, string> = { playing: '攻略中', goal: 'ゴール', fell: '落下', timeout: '時間切れ', left: '途中で退席', stopped: '相手が先にゴール' };

/** 1:23.4 */
function fmtMs(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

const rand = (n: number) => Math.floor(Math.random() * n);

function removeAt(p: PfPlacement, c: number): void {
  p.normal = p.normal.filter((n) => n !== c);
  if (p.stealth === c) p.stealth = null;
  if (p.fake === c) p.fake = null;
}

export class PitfallUi {
  readonly el: HTMLElement;
  private stage: PitfallStage;
  private fx: FxLayer;
  private view: PfView | null = null;
  /** 端末の時計 − サーバーの時計 */
  private clockOff = 0;
  private timer: HTMLElement;
  private moneyEl: HTMLElement;
  private phaseEl: HTMLElement;
  private stakeEl: HTMLElement;
  private leaveBtn: HTMLButtonElement;
  private stageBox: HTMLElement;
  private banner: HTMLElement;
  private panel: HTMLElement;
  private seatsEl: HTMLElement;
  private msgEl: HTMLElement;
  private waitBox: HTMLElement;
  private placeBox: HTMLElement;
  private toolBtns = new Map<Tool, HTMLButtonElement>();
  private pathEl: HTMLElement;
  private autoBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private confirmBtn: HTMLButtonElement;
  private attackBox: HTMLElement;
  private statsEl: HTMLElement;
  private padBtns = new Map<PfDir, HTMLButtonElement>();
  private padCell: HTMLElement;
  private resultBox: HTMLElement;
  private resCard: HTMLElement;
  private boardBtns: { attacked: HTMLButtonElement; mine: HTMLButtonElement };
  private againBtn: HTMLButtonElement;
  private againNote: HTMLElement;
  // ── 置く ──
  private draft: PfPlacement = pfEmpty();
  private tool: Tool = 'normal';
  private draftRound = -1;
  private draftDirty = false;
  private draftSentAt = 0;
  private confirming = false;
  // ── 攻略 ──
  private runRound = -1;
  /** こまのいるマス（押した分を先に進めたもの） */
  private pos: number = PF.start;
  private sentSeq = 0;
  private appliedSeq = -1;
  private inflight: number | null = null;
  private queued: PfDir | null = null;
  /** 音を鳴らさずに出来事を起こす（開き直したときの今の様子） */
  private mute = false;
  // ── 結果 ──
  private resultRound = -1;
  private revealAt = 0;
  private boardView: 'attacked' | 'mine' = 'attacked';
  private revealed = false;
  private againSending = false;
  // ── そのほか ──
  private prevPhase: PfView['phase'] | null = null;
  private leaveArm = 0;
  private flash: { text: string; until: number } | null = null;
  private lastKey = '';
  private size = '';
  private nextWind = 0;
  private nextBeat = 0;
  private lastCount = -1;
  private startShown = -1;
  private lastSec = -1;
  private onKey = (e: KeyboardEvent): void => this.key(e);

  constructor(
    private myId: string,
    private ops: PfUiOps,
    renderer: THREE.WebGLRenderer,
    private sound: (id: SfxId, o?: PlayOpts) => void,
    fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.stage = new PitfallStage(renderer);
    this.stage.onLand = (c) => this.sound('pfStep', { gain: 0.75, pan: (pfX(c) - 3.5) / 7, rate: 0.95 + Math.random() * 0.1 });
    this.stage.onFx = (ev) => this.fxSound(ev);
    this.stage.onDrip = (pan) => this.sound('pfDrip', { gain: 1.5, pan, ambient: true, rate: 0.9 + Math.random() * 0.25 });
    this.timer = h('span', { class: 'cas-timer', 'data-pf-timer': '' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.phaseEl = h('span', { class: 'cas-phase', 'data-pf-phase': '' });
    this.stakeEl = h('span', { 'data-pf-stake': '' });
    this.leaveBtn = h('button', { class: 'cas-btn small ghost', 'data-pf-leave': '', onclick: () => this.leave() }, '席を立つ') as HTMLButtonElement;
    this.stageBox = h('div', { class: 'pfx-stage', 'data-pf-stage': '' });
    this.stageBox.addEventListener('click', (e) => this.tapCell(e.clientX, e.clientY));
    this.banner = h('div', { class: 'pfx-banner out', 'aria-live': 'polite', 'data-pf-banner': '' });
    this.seatsEl = h('div', { class: 'rlx-seats pfx-seats' });
    this.msgEl = h('div', { class: 'pfx-msg', 'data-pf-msg': '' });
    this.waitBox = h('div', { class: 'pfx-wait', 'data-pf-wait': '' });
    // 置く
    const toolRow = h('div', { class: 'pfx-tools' });
    for (const t of TOOLS) {
      const b = h('button', { class: `pfx-tool k-${t.k}`, 'data-pf-tool': t.k, onclick: () => this.pickTool(t.k) }, h('i', null, t.icon), h('b', null, t.name), h('small', null, '')) as HTMLButtonElement;
      this.toolBtns.set(t.k, b);
      toolRow.append(b);
    }
    this.pathEl = h('div', { class: 'pfx-path', 'data-pf-path': '' });
    this.autoBtn = h('button', { class: 'cas-btn small ghost', 'data-pf-auto': '', onclick: () => this.autoFill() }, 'おまかせ') as HTMLButtonElement;
    this.clearBtn = h('button', { class: 'cas-btn small ghost', 'data-pf-clear': '', onclick: () => this.clearDraft() }, '全部消す') as HTMLButtonElement;
    this.confirmBtn = h('button', { class: 'cas-btn yellow pfx-confirm', 'data-pf-confirm': '', onclick: () => void this.confirm() }, '確定') as HTMLButtonElement;
    this.placeBox = h('div', { class: 'pfx-place', 'data-pf-place': '' }, toolRow, this.pathEl, h('div', { class: 'pfx-acts' }, this.autoBtn, this.clearBtn, this.confirmBtn));
    // 攻略
    this.statsEl = h('div', { class: 'pfx-stats', 'data-pf-stats': '' });
    this.padCell = h('b', { class: 'pfx-padcell', 'data-pf-pos': '' });
    const pad = h('div', { class: 'pfx-pad', 'data-pf-pad': '' }, this.padCell);
    for (const d of DIRS) {
      const b = h('button', { class: `pfx-dir ${d.cls}`, 'data-pf-dir': d.d, 'aria-label': { u: '上へ', d: '下へ', l: '左へ', r: '右へ' }[d.d] }, d.label) as HTMLButtonElement;
      // 押した瞬間に動く（指を離すのを待たない）
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.press(d.d);
      });
      this.padBtns.set(d.d, b);
      pad.append(b);
    }
    this.attackBox = h('div', { class: 'pfx-attack', 'data-pf-attack': '' }, this.statsEl, pad);
    // 結果
    this.resCard = h('div', { class: 'pfx-res', 'data-pf-result': '' });
    this.boardBtns = {
      attacked: h('button', { class: 'pfx-tab', 'data-pf-board': 'attacked', onclick: () => this.showBoard('attacked') }, 'あなたが進んだ盤') as HTMLButtonElement,
      mine: h('button', { class: 'pfx-tab', 'data-pf-board': 'mine', onclick: () => this.showBoard('mine') }, 'あなたが置いた盤') as HTMLButtonElement,
    };
    this.againBtn = h('button', { class: 'cas-btn yellow pfx-again', 'data-pf-again': '', onclick: () => void this.again() }, 'もう一度') as HTMLButtonElement;
    this.againNote = h('small', { class: 'pfx-againnote' });
    this.resultBox = h('div', { class: 'pfx-result' }, this.resCard, h('div', { class: 'pfx-tabs' }, this.boardBtns.attacked, this.boardBtns.mine), h('div', { class: 'pfx-acts' }, this.againBtn), this.againNote);
    this.panel = h('div', { class: 'pfx-panel', 'data-pf-panel': '' }, this.seatsEl, this.msgEl, this.waitBox, this.placeBox, this.attackBox, this.resultBox);
    this.el = h(
      'div',
      { class: 'cas cas-pf', 'data-pf': '' },
      h(
        'div',
        { class: 'cas-body' },
        this.stageBox,
        this.banner,
        this.panel,
        h(
          'div',
          { class: 'cas-top' },
          h('div', { class: 'cas-info' }, h('b', null, '🕳 ピットフォール'), this.stakeEl, this.phaseEl, this.timer),
          h('div', { class: 'cas-right' }, this.moneyEl, this.leaveBtn),
        ),
      ),
    );
    this.fx = new FxLayer(this.el, fxLevel);
    window.addEventListener('keydown', this.onKey);
    this.nextWind = performance.now() + 4000 + Math.random() * 5000;
  }

  // ───────────── 時計 ─────────────

  private serverNow(): number {
    return Date.now() - this.clockOff;
  }

  private say(text: string): void {
    this.flash = { text, until: performance.now() + 2600 };
    this.refresh();
  }

  // ───────────── 置く ─────────────

  private canPlace(): boolean {
    const v = this.view;
    return !!v && v.phase === 'placing' && v.me >= 0 && !v.placed && !this.confirming;
  }

  private pickTool(k: Tool): void {
    this.tool = k;
    this.sound('uiTick', { gain: 0.5 });
    this.refresh();
  }

  /** 置き終わった種類から、まだの種類へ道具を移す */
  private nextTool(): void {
    const p = this.draft;
    const left = (k: PfTrapKind) => (k === 'normal' ? p.normal.length < PF.normal : k === 'stealth' ? p.stealth === null : p.fake === null);
    if (this.tool !== 'erase' && left(this.tool)) return;
    const order: PfTrapKind[] = ['normal', 'stealth', 'fake'];
    const next = order.find(left);
    if (next && this.tool !== 'erase') this.tool = next;
  }

  private tapCell(x: number, y: number): void {
    if (!this.canPlace()) return;
    const c = this.stage.pick(x, y);
    if (c === null) return;
    if (c === PF.start || c === PF.goal) {
      this.say('スタートとゴールには置けません');
      return;
    }
    const cur = pfTrapAt(this.draft, c);
    const p = pfCopy(this.draft);
    if (this.tool === 'erase' || cur === this.tool) {
      if (!cur) return;
      removeAt(p, c);
      this.setDraft(p, false);
      return;
    }
    removeAt(p, c);
    if (this.tool === 'normal') {
      if (p.normal.length >= PF.normal) {
        this.say(`通常の穴は ${PF.normal} 個までです（置いた穴を押すと消せます）`);
        return;
      }
      p.normal.push(c);
    } else if (this.tool === 'stealth') p.stealth = c;
    else p.fake = c;
    if (pfShortestPath(p) === null) {
      this.say('ここに置くとスタートからゴールまでの道がなくなります');
      return;
    }
    this.setDraft(p, true);
  }

  private setDraft(p: PfPlacement, added: boolean): void {
    this.draft = p;
    this.draftDirty = true;
    this.stage.showTraps(p, 'mark');
    this.sound('pfPlace', { gain: added ? 0.8 : 0.55, rate: added ? 1 : 0.8 });
    this.nextTool();
    this.refresh();
  }

  private autoFill(): void {
    if (!this.canPlace()) return;
    this.setDraft(pfAutoFill(this.draft, rand), true);
  }

  private clearDraft(): void {
    if (!this.canPlace()) return;
    this.tool = 'normal';
    this.setDraft(pfEmpty(), false);
  }

  private async confirm(): Promise<void> {
    if (!this.canPlace()) return;
    const bad = pfPlacementProblem(this.draft);
    if (bad) {
      this.say(bad);
      return;
    }
    this.confirming = true;
    this.refresh();
    const ok = await this.ops.confirm(pfCopy(this.draft));
    this.confirming = false;
    if (ok) {
      this.draftDirty = false;
      this.sound('uiConfirm', { gain: 0.8 });
    }
    this.refresh();
  }

  // ───────────── 攻略 ─────────────

  private canMove(): boolean {
    const v = this.view;
    return !!v && v.phase === 'attack' && !!v.run && v.run.status === 'playing' && this.serverNow() < v.deadline;
  }

  private press(dir: PfDir): void {
    if (!this.canMove()) return;
    // 答えを待っている・跳ねている間は、次の 1 歩だけ預かる
    if (this.inflight !== null || this.stage.hopping) {
      this.queued = dir;
      return;
    }
    this.send(dir);
  }

  private send(dir: PfDir): void {
    const to = pfStep(this.pos, dir);
    if (to === null) {
      this.say('盤の外には出られません');
      this.sound('knock', { gain: 0.35, rate: 0.7 });
      return;
    }
    const seq = this.sentSeq + 1;
    this.sentSeq = seq;
    this.inflight = seq;
    this.pos = to;
    this.stage.hopTo(to);
    this.refresh();
    void this.ops.move(dir, seq).then((r) => {
      if (this.inflight === seq) this.inflight = null;
      if (r.ok) return;
      // 断られた（時間切れ・終わっていた・通信）: サーバーの位置に戻す
      this.queued = null;
      const run = this.view?.run;
      if (run) {
        this.sentSeq = run.seq;
        if (this.pos !== run.pos) {
          this.pos = run.pos;
          this.stage.setToken(run.pos);
        }
      }
      if (r.reason) this.say(r.reason);
      this.refresh();
    });
  }

  private key(e: KeyboardEvent): void {
    const d = KEY_DIR[e.code];
    if (!d || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (!this.el.isConnected || this.view?.phase !== 'attack') return;
    e.preventDefault();
    this.press(d);
  }

  /** サーバーが決めた 1 歩の出来事を盤に起こす（こまがそのマスへ跳ねていれば、着いてから） */
  private applyEvent(ev: PfEvent, live: boolean): void {
    this.appliedSeq = ev.seq;
    if (!ev.glow && !ev.fake && !ev.fell && !ev.goal) return;
    const e: PfStageEvent = { cell: ev.cell, glow: ev.glow, fake: ev.fake, fell: ev.fell, goal: ev.goal };
    this.mute = !live;
    this.stage.fx(e);
    this.mute = false;
  }

  private fxSound(ev: PfStageEvent): void {
    if (this.mute) return;
    const pan = (pfX(ev.cell) - 3.5) / 7;
    if (ev.fell) {
      this.sound('pfCrack', { gain: 0.9, pan });
      this.sound('pfFall', { gain: 1, pan, delay: 0.33 });
      window.setTimeout(() => {
        this.fx.flash('pf-fell');
        this.fx.burst(this.stageBox, '落下…', 'pf-fell', 1300);
      }, 380);
      return;
    }
    if (ev.goal) {
      this.sound('pfGoal', { gain: 1 });
      this.fx.flash('gold');
      this.fx.burst(this.stageBox, 'GOAL!', 'pf-goal', 1400);
      return;
    }
    if (ev.fake) this.sound('pfSink', { gain: 0.9, pan });
    if (ev.glow) this.sound('pfGlow', { gain: 0.85, pan, delay: ev.fake ? 0.12 : 0 });
  }

  // ───────────── 結果 ─────────────

  /** 結果の盤（進んだ盤: 相手が置いた罠と自分の道 / 置いた盤: 自分が置いた罠と相手の道） */
  private showBoard(k: 'attacked' | 'mine'): void {
    const v = this.view;
    const r = v?.result;
    if (!v || !r?.boards || !r.runs || v.me < 0) return;
    if (this.boardView !== k) this.sound('uiTick', { gain: 0.5 });
    this.boardView = k;
    this.revealed = true;
    const me = v.me;
    const board = k === 'attacked' ? r.boards[1 - me]! : r.boards[me]!;
    const run: PfRunSummary = k === 'attacked' ? r.runs[me]! : r.runs[1 - me]!;
    this.stage.resetBoard();
    this.stage.showTraps(board, 'reveal');
    this.stage.showPath(run.path, run.failCell);
    const last = run.path[run.path.length - 1] ?? PF.start;
    this.stage.setToken(run.status === 'fell' ? null : last);
    this.refresh();
  }

  private async again(): Promise<void> {
    const v = this.view;
    if (!v || v.phase !== 'result' || v.me < 0 || v.seats[v.me]?.again || this.againSending) return;
    this.againSending = true;
    this.refresh();
    const ok = await this.ops.again();
    this.againSending = false;
    if (ok) this.sound('chips', { gain: 0.7 });
    this.refresh();
  }

  private leave(): void {
    const v = this.view;
    // 攻略の途中は失敗になる: 2 回押して立つ
    if (v?.phase === 'attack' && v.run?.status === 'playing') {
      if (performance.now() > this.leaveArm) {
        this.leaveArm = performance.now() + 3000;
        this.say('攻略の途中で立つと失敗になります（賭け金は戻りません）。もう一度押すと立ちます');
        return;
      }
    }
    this.leaveArm = 0;
    this.ops.leave();
  }

  // ───────────── 届いた様子 ─────────────

  update(v: PfView): void {
    const first = this.view === null;
    const prev = this.prevPhase;
    this.view = v;
    this.prevPhase = v.phase;
    this.clockOff = Date.now() - v.now;
    // 置く: 新しい勝負は、サーバーにある途中の形から（開き直したとき）
    if (v.phase === 'placing' && this.draftRound !== v.round) {
      this.draftRound = v.round;
      this.draft = v.mine ? pfCopy(v.mine) : pfEmpty();
      this.tool = 'normal';
      this.nextTool();
      this.draftDirty = false;
      this.confirming = false;
      this.stage.resetBoard();
      this.stage.setToken(null);
      this.stage.showTraps(this.draft, 'mark');
      if (!first) this.sound('chime', { gain: 0.6 });
    }
    if (v.phase === 'countdown' && prev !== 'countdown') {
      this.stage.resetBoard();
      this.stage.setToken(PF.start);
      this.lastCount = -1;
    }
    if (v.phase === 'waiting' && prev !== 'waiting') {
      this.stage.resetBoard();
      this.stage.setToken(PF.start);
      this.resultRound = -1;
    }
    // 攻略: 新しい勝負は盤を戻してスタートから。届いた出来事を起こす
    const run = v.run;
    if (run && (v.phase === 'attack' || v.phase === 'result')) {
      if (this.runRound !== v.round) {
        this.runRound = v.round;
        this.stage.resetBoard();
        this.pos = run.pos;
        this.sentSeq = run.seq;
        this.inflight = null;
        this.queued = null;
        this.appliedSeq = -1;
        this.stage.setToken(run.pos);
        const live = !first && prev === 'countdown';
        if (live) this.startShown = v.round;
        this.applyEvent(run.last, live);
      } else if (run.last.seq > this.appliedSeq) {
        this.applyEvent(run.last, true);
      }
      this.sentSeq = Math.max(this.sentSeq, run.seq);
      // 押した分を待っていないのに位置が違う（ほかの端末で動いた など）: 合わせる
      if (this.inflight === null && !this.stage.hopping && run.seq >= this.sentSeq && this.pos !== run.pos) {
        this.pos = run.pos;
        this.stage.setToken(run.pos);
      }
      if (run.status !== 'playing') this.queued = null;
    }
    // 結果: 落ちる・ゴールの動きを見せてから、罠の正体を出す
    if (v.phase === 'result' && v.result && this.resultRound !== v.round) {
      this.resultRound = v.round;
      this.revealed = false;
      this.boardView = 'attacked';
      const live = !first && prev === 'attack';
      this.revealAt = performance.now() + (live ? (run?.last.fell ? 2200 : 1500) : 0);
      if (live) this.resultSound(v);
    }
    this.render();
  }

  private resultSound(v: PfView): void {
    const r = v.result;
    if (!r || v.me < 0) return;
    const delay = v.run?.last.goal ? 1.2 : 0.9;
    if (r.winner === v.me) this.sound('win', { gain: 1, delay });
    else if (r.winner < 0) this.sound('push', { gain: 0.9, delay });
    else this.sound('bust', { gain: 0.6, delay });
  }

  // ───────────── 毎フレーム ─────────────

  private layout(): void {
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const key = `${W}x${H}`;
    if (key === this.size || W === 0) return;
    this.size = key;
    this.el.classList.toggle('portrait', H > W * 1.05);
  }

  tick(): void {
    const v = this.view;
    if (!v) return;
    this.layout();
    // 縦長は板の高さだけ 3D の所を上げる
    if (this.el.classList.contains('portrait')) {
      const ph = `${this.panel.offsetHeight}px`;
      if (this.el.style.getPropertyValue('--pf-ph') !== ph) this.el.style.setProperty('--pf-ph', ph);
    }
    const now = this.serverNow();
    const left = v.deadline > 0 ? Math.max(0, v.deadline - now) : 0;
    const sec = Math.ceil(left / 1000);
    let text = '';
    if (v.phase === 'placing' || v.phase === 'result') text = `⏱ ${sec}`;
    else if (v.phase === 'attack') text = `⏱ ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    if (this.timer.textContent !== text) this.timer.textContent = text;
    this.timer.classList.toggle('hurry', (v.phase === 'placing' && sec <= 10) || (v.phase === 'attack' && sec <= 20));
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
    if (this.flash && performance.now() > this.flash.until) {
      this.flash = null;
      this.refresh();
    }
    if (this.leaveArm && performance.now() > this.leaveArm) {
      this.leaveArm = 0;
      this.refresh();
    }
    // 置いている途中の形: 変わったときだけ 1 秒に 1 回まで（締め切りの前は待たずに）
    if (v.phase === 'placing' && !v.placed && this.draftDirty) {
      const t = performance.now();
      if (t - this.draftSentAt >= 1000 || left < 1500) {
        this.draftDirty = false;
        this.draftSentAt = t;
        this.ops.draft(pfCopy(this.draft));
      }
    }
    // 数える: 3・2・1 → START
    if (v.phase === 'countdown') {
      const n = Math.max(1, sec);
      if (n !== this.lastCount) {
        this.lastCount = n;
        this.showBanner(String(n), 'count');
        this.sound('uiTick', { gain: 0.9 });
      }
    } else if (v.phase === 'attack' && this.startShown === v.round) {
      this.startShown = -1;
      this.showBanner('START', 'start', 900);
      this.sound('chime', { gain: 0.8 });
    } else if (this.lastCount !== -1 && v.phase !== 'attack') this.lastCount = -1;
    // 結果の「もう一度」の残り秒
    if (v.phase === 'result' && sec !== this.lastSec) {
      this.lastSec = sec;
      this.renderResult(v);
    }
    // 結果の盤を見せる
    if (v.phase === 'result' && !this.revealed && v.result?.boards && performance.now() >= this.revealAt) this.showBoard(this.boardView);
    // 残り時間: たいまつが赤く・心臓の音（自分がまだ進んでいる間）
    const playing = v.phase === 'attack' && v.run?.status === 'playing';
    this.stage.setDanger(playing && left < 30_000 ? 1 - left / 30_000 : 0);
    const tn = performance.now();
    if (playing && left > 0 && left <= 20_000 && tn >= this.nextBeat) {
      this.nextBeat = tn + (left <= 10_000 ? 620 : 1000);
      this.sound('pfHeart', { gain: left <= 10_000 ? 1 : 0.75 });
    }
    // ときどき洞窟を風が抜ける
    if (tn >= this.nextWind) {
      this.nextWind = tn + 9000 + Math.random() * 7000;
      this.sound('pfWind', { gain: 1.6, pan: Math.random() * 1.6 - 0.8, ambient: true, rate: 0.85 + Math.random() * 0.3 });
    }
    // 攻略の時間・歩数（毎秒変わる）
    if (v.phase === 'attack') this.renderStats();
  }

  draw(dt: number): void {
    const b = this.stageBox;
    this.stage.setFocus({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight });
    this.stage.setMode(this.stageMode());
    this.stage.update(dt);
    // 預かった 1 歩: 答えが来て、こまが着いたら
    if (this.queued && this.inflight === null && !this.stage.hopping) {
      const d = this.queued;
      this.queued = null;
      if (this.canMove()) this.send(d);
    }
    this.stage.render();
  }

  /** 曲は流さない（洞窟の環境音だけ） */
  bgmEnergy(): number {
    return 0;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    this.stage.dispose();
    this.fx.clear();
  }

  private stageMode(): PfStageMode {
    const v = this.view;
    if (!v) return 'idle';
    if (v.phase === 'placing') return 'place';
    if (v.phase === 'countdown' || v.phase === 'attack') return 'attack';
    if (v.phase === 'result') return 'result';
    return 'idle';
  }

  private showBanner(text: string, cls: string, ms = 0): void {
    const b = h('div', { class: `pfx-banner-in ${cls}` }, text);
    this.banner.replaceChildren(b);
    this.banner.classList.remove('out');
    // 数字は毎回入り直す
    void b.offsetWidth;
    b.classList.add('pop');
    if (ms > 0) {
      window.setTimeout(() => {
        if (this.banner.firstChild === b) this.banner.classList.add('out');
      }, ms);
    }
  }

  // ───────────── 描く ─────────────

  private refresh(): void {
    this.lastKey = '';
    this.render();
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    const me = v.me;
    const key = JSON.stringify([v.phase, v.round, v.stake, v.seats, v.placed, v.run?.status, v.run?.seq, v.result, v.log, this.draft, this.tool, this.confirming, this.flash?.text ?? '', this.boardView, this.revealed, this.againSending, this.leaveArm > 0, this.pos]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.layout();
    this.el.dataset.pfPhase = v.phase;
    this.stakeEl.textContent = v.stake > 0 ? `賭け金 ${yenShort(v.stake)}` : `${yenShort(v.minBet)}〜`;
    const run = v.run;
    this.phaseEl.textContent =
      v.phase === 'waiting'
        ? '相手を待っています'
        : v.phase === 'placing'
          ? v.placed
            ? '相手が置き終わるのを待っています'
            : '相手の盤に罠を置いてください'
          : v.phase === 'countdown'
            ? 'まもなく攻略開始'
            : v.phase === 'attack'
              ? run?.status === 'playing'
                ? 'ゴールを目指してください'
                : '相手の結果を待っています'
              : v.phase === 'result'
                ? '結果'
                : '';
    this.leaveBtn.textContent = this.leaveArm > 0 ? '本当に立つ（失敗）' : '席を立つ';
    this.leaveBtn.classList.toggle('red', this.leaveArm > 0);
    this.leaveBtn.classList.toggle('ghost', this.leaveArm === 0);
    // 席
    this.seatsEl.replaceChildren(...[0, 1].map((i) => this.seat(v, i)));
    // 一言（決まりに合わない・説明）
    this.msgEl.textContent = this.flash?.text ?? this.hint(v);
    this.msgEl.classList.toggle('warn', !!this.flash);
    // 待つ
    this.waitBox.hidden = v.phase !== 'waiting';
    if (v.phase === 'waiting') {
      this.waitBox.replaceChildren(
        h('b', null, `賭け金 ${yenStr(v.stake)} を払って、相手を待っています`),
        h('span', null, '相手が同じ額で座ると、相手の盤に罠を置く 60 秒が始まります。勝てば 2 人分（手数料なし）、引き分けは返ります。席を立つと賭け金は返ります。'),
      );
    }
    // 置く
    const placing = v.phase === 'placing' && me >= 0;
    this.placeBox.hidden = !placing;
    if (placing) this.renderPlace(v);
    // 攻略
    this.attackBox.hidden = !(v.phase === 'attack' || v.phase === 'countdown');
    if (!this.attackBox.hidden) {
      const can = this.canMove();
      for (const b of this.padBtns.values()) b.disabled = !can;
      this.padCell.textContent = v.phase === 'attack' ? pfLabel(this.pos) : '';
      this.renderStats();
    }
    // 結果
    this.resultBox.hidden = v.phase !== 'result';
    if (v.phase === 'result') this.renderResult(v);
    if (v.phase !== 'countdown' && v.phase !== 'attack' && !this.banner.classList.contains('out') && this.startShown < 0 && this.lastCount < 0) this.banner.classList.add('out');
  }

  private hint(v: PfView): string {
    switch (v.phase) {
      case 'waiting':
        return '';
      case 'placing':
        return v.placed ? '確定しました。相手の罠の置き終わりを待っています' : `相手が進む盤です。通常の穴 ${PF.normal}・ステルス ${PF.stealth}（光らない）・フェイク ${PF.fake}（落ちない）を置きます。スタートからゴールまでの道は残してください`;
      case 'countdown':
        return '相手が置いた盤を、左下のスタートから右上のゴールへ。光ったマスの上下左右のどこかに穴があります';
      case 'attack':
        if (v.run?.status === 'fell') return '落ちてしまいました。相手が時間内にゴールすれば相手の勝ち、相手も失敗すれば引き分けです';
        if (v.run?.status === 'goal') return 'ゴール！';
        return '光ったマスの上下左右のどこかに穴があります（ステルスは光りません。光は 1 マス 1 度だけ）';
      case 'result':
        return '';
      default:
        return '';
    }
  }

  private seat(v: PfView, i: number): HTMLElement {
    const s = v.seats[i];
    if (!s) return h('div', { class: 'rlx-seat empty' }, v.phase === 'result' ? '席を立ちました' : '空席（相手を待っています）');
    const mine = s.pid === this.myId;
    let st = '';
    switch (v.phase) {
      case 'waiting':
        st = '相手を待っています';
        break;
      case 'placing':
        st = s.ready ? '置き終わり ✓' : '罠を置いています';
        break;
      case 'countdown':
        st = '準備 OK';
        break;
      case 'attack':
        st = s.leaving ? '席を立った（失敗）' : mine && v.run ? RUN_TEXT[v.run.status] : '攻略中';
        break;
      case 'result':
        st = s.again ? 'もう一度 ✓' : '';
        break;
    }
    return h(
      'div',
      { class: `rlx-seat${mine ? ' mine' : ''}`, 'data-pf-seat': String(i), style: `--seat:${i === 0 ? '#e8a43c' : '#4fb3ff'}` },
      avatar(s.name),
      h('div', { class: 'rlx-seat-t' }, h('span', { class: 'rlx-seat-n' }, `${s.name}${s.away ? '（切断中）' : ''}`), h('span', { class: 'rlx-seat-b' }, st)),
    );
  }

  private renderPlace(v: PfView): void {
    const p = this.draft;
    const count: Record<Tool, string> = { normal: `${p.normal.length}/${PF.normal}`, stealth: `${p.stealth === null ? 0 : 1}/${PF.stealth}`, fake: `${p.fake === null ? 0 : 1}/${PF.fake}`, erase: '' };
    const can = this.canPlace();
    for (const t of TOOLS) {
      const b = this.toolBtns.get(t.k)!;
      b.classList.toggle('on', this.tool === t.k);
      b.classList.toggle('full', t.k !== 'erase' && count[t.k].split('/')[0] === count[t.k].split('/')[1]);
      b.disabled = !can;
      const sm = b.querySelector('small')!;
      const txt = t.k === 'erase' ? '押して消す' : `${count[t.k]}・${t.note}`;
      // 背の低い画面では「・落ちる…」の説明を隠して数だけ出す（pfx-note）
      if (sm.textContent !== txt) {
        if (t.k === 'erase') sm.textContent = txt;
        else sm.replaceChildren(document.createTextNode(count[t.k]), h('span', { class: 'pfx-note' }, `・${t.note}`));
      }
    }
    const d = pfShortestPath(p);
    this.pathEl.replaceChildren(
      h('span', null, 'スタート→ゴールの最短'),
      h('b', { class: d === null ? 'bad' : '' }, d === null ? '道がありません' : `${d} 手`),
      h('small', null, `（${PF.maxPath} 手以内。フェイクは通れる）`),
    );
    const bad = pfPlacementProblem(p);
    this.autoBtn.disabled = !can;
    this.clearBtn.disabled = !can;
    this.confirmBtn.disabled = !can || !!bad;
    this.confirmBtn.textContent = v.placed ? '確定しました' : this.confirming ? '送っています…' : '確定';
    for (const b of [...this.toolBtns.values(), this.autoBtn, this.clearBtn]) b.hidden = v.placed;
    this.pathEl.hidden = v.placed;
  }

  private renderStats(): void {
    const v = this.view;
    if (!v) return;
    const run = v.run;
    const ms = run?.ms ?? (v.phase === 'attack' && v.startAt > 0 ? this.serverNow() - v.startAt : 0);
    const cells: [string, string][] = [
      ['歩数', String(Math.max(this.sentSeq, run?.moves ?? 0))],
      ['光った', String(run?.warnings ?? 0)],
      ['フェイク', String(run?.fakeSteps ?? 0)],
      ['時間', fmtMs(Math.min(PF.attackMs, ms))],
    ];
    const key = cells.map((c) => c[1]).join('|');
    if (this.statsEl.dataset.k === key) return;
    this.statsEl.dataset.k = key;
    this.statsEl.replaceChildren(...cells.map(([k, val]) => h('span', null, h('small', null, k), h('b', null, val))));
  }

  private renderResult(v: PfView): void {
    const r = v.result;
    const me = v.me;
    if (!r || me < 0) {
      this.resCard.replaceChildren(h('b', null, '結果'));
      return;
    }
    const win = r.winner === me;
    const draw = r.winner < 0;
    const net = r.nets[me] ?? 0;
    const title = draw ? '引き分け' : win ? 'あなたの勝ち！' : 'あなたの負け';
    const row = (k: number) => {
      const s = r.runs?.[k];
      const name = r.names[k] ?? '';
      const st = s ? `${RUN_TEXT[s.status]}${s.status === 'fell' && s.failCell !== null ? `（${pfLabel(s.failCell)}）` : ''}` : '';
      const n = r.nets[k] ?? 0;
      return h(
        'div',
        { class: `pfx-resrow${k === me ? ' mine' : ''}${r.winner === k ? ' win' : ''}` },
        h('b', null, `${k === me ? 'あなた' : name}`),
        h('span', null, st),
        h('span', null, s ? `${s.moves} 歩・${s.ms !== null ? fmtMs(s.ms) : '—'}` : ''),
        h('span', null, s ? `光 ${s.warnings}・フェイク ${s.fakeSteps}` : ''),
        h('em', { class: n > 0 ? 'win' : n < 0 ? 'lose' : '' }, n > 0 ? `+${yenShort(n)}` : n < 0 ? `−${yenShort(-n)}` : '±0'),
      );
    };
    this.resCard.replaceChildren(
      h('div', { class: `pfx-restitle ${draw ? 'draw' : win ? 'win' : 'lose'}`, 'data-pf-outcome': draw ? 'draw' : win ? 'win' : 'lose' }, title, h('small', null, net > 0 ? `+${yenStr(net)}` : net < 0 ? `−${yenStr(-net)}` : '賭け金は返ります')),
      row(me),
      row(1 - me),
    );
    const boards = !!r.boards && !!r.runs;
    this.boardBtns.attacked.hidden = !boards;
    this.boardBtns.mine.hidden = !boards;
    this.boardBtns.attacked.classList.toggle('on', this.revealed && this.boardView === 'attacked');
    this.boardBtns.mine.classList.toggle('on', this.revealed && this.boardView === 'mine');
    // もう一度
    const mine = v.seats[me];
    const other = v.seats[1 - me];
    const left = Math.max(0, Math.ceil((v.deadline - this.serverNow()) / 1000));
    this.againBtn.disabled = !!mine?.again || this.againSending || this.ops.money() < v.stake;
    this.againBtn.replaceChildren(document.createTextNode(mine?.again ? 'もう一度 ✓' : this.againSending ? '払っています…' : 'もう一度'), h('small', null, `賭け金 ${yenShort(v.stake)}`));
    this.againNote.textContent = mine?.again
      ? other
        ? other.again
          ? 'まもなく次の勝負です'
          : `相手が押すのを待っています（${left} 秒まで）`
        : '相手は席を立ちました。次の相手を待ちます'
      : !other
        ? '相手は席を立ちました。押すと同じ額で次の相手を待ちます'
        : other.again
          ? `相手は「もう一度」を押しました（${left} 秒まで）`
          : `${PF.againMs / 1000} 秒以内に 2 人とも押すと、同じ賭け金で次の勝負です（押さなければ席を立ちます）`;
    if (this.ops.money() < v.stake && !mine?.again) this.againNote.textContent = 'お金が足りないので、もう一度はできません';
  }
}
