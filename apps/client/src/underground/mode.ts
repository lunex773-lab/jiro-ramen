// 地下にいる間の画面と操作（地下の計画 2026-12-01）。お店の画面（HUD）は隠し、地下の画面を出す。
// 移動はお店と同じ操作（スティック・キーボード）。近づいた物（エレベーター・台・商人・バーテンダー）に操作のボタンを出す。
// ゲーム台に近づくと、台の案内（ゲーム名・参加人数・参加条件・賭け金）を出す（設計書 6-3）。

import * as THREE from 'three';
import {
  BALANCE,
  SLOT,
  SLOT_MODELS,
  blackMarketItems,
  tableRect,
  UG_GESTURE_IDS,
  UG_GESTURES,
  UG_MAP,
  UG_MAX_MEMBERS,
  ugAreaAt,
  ugEscape,
  ugMove,
  type UgGesture,
  type UgMemberView,
  type UgServerMsg,
  type ArmorySummary,
  type BlackItem,
  type UgTableDef,
  type UgTableOp,
  type UgTableView,
  type UgTradeOp,
  type UgTradeView,
  type Vec2,
} from '@jiro/core';
import type { Controls } from '../game/controls';
import { rayBox, type Box } from '../game/targeting';
import { confirmDialog, h, replace, toast, yenStr } from '../ui/dom';
import { UgConnection } from './net';
import { tableInfo, UgScene } from './scene';
import { BlackjackUi } from './blackjack-ui';
import { PokerUi } from './poker-ui';
import { MahjongUi } from './mahjong-ui';
import { ChinchiroUi } from './chinchiro-ui';
import { TradeUi } from './trade-ui';
import { SlotUi } from './slot-ui';
import { SlotSound } from './slot-sound';
import { UgBgm, bgmSpaceFor } from '../audio/bgm/engine';
import { CasinoSfx } from '../audio/casino-sfx';
import { CasinoAmbience } from './casino-ambience';
import { bjCues, DISTANT_OK, heCues, mjCues, type Cue } from './casino-cues';
import type { FxLevel } from './casino-anim';
import { TRACKS } from '../audio/bgm/tracks';

type TargetKind = 'elevator' | 'table' | 'merchant' | 'bartender' | 'player';

interface UgTarget {
  id: string;
  kind: TargetKind;
  name: string;
  box: Box;
  /** 手の届く距離（箱の縁から） */
  reach: number;
  table?: UgTableDef;
  /** ほかのプレイヤー（取引） */
  pid?: string;
}

const EYE = 1.58;

function targets(): UgTarget[] {
  const out: UgTarget[] = [];
  const car = UG_MAP.elevator.car;
  out.push({ id: 'elevator', kind: 'elevator', name: 'エレベーター', box: { id: 'elevator', min: [car.x0 - 0.1, 0, car.z1 - 0.15], max: [car.x1 + 0.45, 2.2, car.z1 + 0.1] }, reach: 1.4 });
  for (const t of UG_MAP.tables) {
    const r = tableRect(t);
    // スロットの台は背が高い（画面を見て選べるように）
    out.push({ id: t.id, kind: 'table', name: t.name, box: { id: t.id, min: [r.x0 - 0.1, 0, r.z0 - 0.1], max: [r.x1 + 0.1, t.game === 'slot' ? 2.3 : 1.0, r.z1 + 0.1] }, reach: 1.6, table: t });
  }
  const mc = UG_MAP.market.counter;
  const mp = UG_MAP.market.merchant;
  out.push({ id: 'merchant', kind: 'merchant', name: '商人（闇取引所）', box: { id: 'merchant', min: [mc.x0, 0, mc.z0 - 0.05], max: [mc.x1, 1.9, mp.z + 0.4] }, reach: 1.4 });
  const bc = UG_MAP.bar.counter;
  out.push({ id: 'bartender', kind: 'bartender', name: 'バーテンダー', box: { id: 'bartender', min: [bc.x0, 0, bc.z0], max: [bc.x1, 1.9, bc.z1] }, reach: 1.2 });
  return out;
}

/** 箱の縁までの水平の距離 */
function distToBox(p: Vec2, b: Box): number {
  const dx = Math.max(b.min[0] - p.x, 0, p.x - b.max[0]);
  const dz = Math.max(b.min[2] - p.z, 0, p.z - b.max[2]);
  return Math.hypot(dx, dz);
}

export interface UgModeOptions {
  root: HTMLElement;
  renderer: THREE.WebGLRenderer;
  controls: Controls;
  url: string;
  companyName: string;
  money: number;
  /** 保管庫の中身（闇取引所で持っている物を出すため） */
  armory: ArmorySummary;
  /** 地上へ戻る（reason は出された理由。自分で戻ったときは null）。bought は闇取引所で買った後の所持金と保管庫（買わなければ null） */
  onExit(reason: string | null, bought: { money: number; armory: ArmorySummary } | null): void;
  /** 効果音の設定（enabled: 効果音のオン/オフ、volume: 全体の音量、sfx: 地下カジノの効果音の大きさ（初期 65%）と保存、voice: 掛け声の読み上げ） */
  sound?: { enabled(): boolean; volume(): number; sfx?(): number; setSfx?(v: number): void; voice?(): boolean };
  /** BGM の設定（オン/オフと BGM の音量。地下の画面の 🎵 から変えると set で保存する）。master は全体の音量 */
  bgm?: { get(): { on: boolean; volume: number }; set(on: boolean, volume: number): void; master(): number; lowLoad(): boolean };
  /** 台の画面の動き（標準・短く・なし） */
  fx?(): FxLevel;
}

export class UndergroundMode {
  readonly scene: UgScene;
  private conn: UgConnection;
  private el: HTMLElement;
  private fade: HTMLElement;
  private topCount: HTMLElement;
  private crosshair: HTMLElement;
  private focusLabel: HTMLElement;
  private card: HTMLElement;
  private actBtn: HTMLButtonElement;
  private gestPanel: HTMLElement;
  private members = new Map<string, UgMemberView>();
  private myId = '';
  private pos: Vec2 = { ...UG_MAP.elevator.spawn };
  private welcomed = false;
  private leaving = false;
  private exited = false;
  private fadeLevel = 1;
  private fadeTarget = 1;
  private doorTimer = 0;
  private focus: UgTarget | null = null;
  private focusAcc = 0;
  private readonly targets = targets();
  private cardFor: string | null = null;
  private money: number;
  private moneyEl: HTMLElement;
  private armory: ArmorySummary;
  private bought = false;
  private shop: HTMLElement | null = null;
  private pending = new Map<string, (r: Extract<UgServerMsg, { t: 'res' }>) => void>();
  /** ゲーム台の様子（サーバーから） */
  private tables = new Map<string, UgTableView>();
  /** 座っている台 */
  private seated: string | null = null;
  /** 座った台の画面（draw があれば、地下の部屋の代わりにその 3D を描く。チンチロの丼） */
  private tableUi: { el: HTMLElement; update(v: UgTableView): void; tick(): void; dispose?(): void; jackpot?(coins: number): void; draw?(dt: number): void } | null = null;
  /** スロットの効果音（地下にいる間ずっと。ジャックポットの知らせにも使う）。大きさは地下カジノの効果音の大きさに従う */
  private slotSound = new SlotSound(
    () => this.o.sound?.enabled() ?? true,
    () => this.sfxVolume(),
  );
  /** 地下カジノの効果音・環境音・掛け声（統合演出設計書 9 章。オーナーの判断 2026-12-03） */
  readonly sfx: CasinoSfx;
  private amb: CasinoAmbience;
  /** 地下カジノの BGM（いる部屋・座った台の曲。統合演出設計書 2） */
  private bgm: UgBgm;
  private bgmBtn: HTMLButtonElement;
  private bgmPanel: HTMLElement | null = null;
  private jpBanner: HTMLElement | null = null;
  /** プレイヤー間取引の画面 */
  private trade: { id: string; ui: TradeUi | null } | null = null;
  private ridSeq = 0;

  constructor(private o: UgModeOptions) {
    this.scene = new UgScene(o.renderer);
    this.money = o.money;
    this.armory = o.armory;
    this.moneyEl = h('span', { class: 'ug-money', 'data-ug-money': '' }, `¥${o.money.toLocaleString('ja-JP')}`);
    o.controls.yaw = UG_MAP.elevator.yaw;
    o.controls.pitch = 0;
    this.topCount = h('span', { class: 'ug-count' }, `👥 1/${UG_MAX_MEMBERS}`);
    this.bgm = new UgBgm({
      enabled: () => o.bgm?.get().on ?? true,
      volume: () => (o.bgm?.master() ?? 0.7) * (o.bgm?.get().volume ?? 0.35),
      lowLoad: () => o.bgm?.lowLoad() ?? false,
    });
    this.sfx = new CasinoSfx({
      enabled: () => o.sound?.enabled() ?? true,
      volume: () => this.sfxVolume(),
      voice: () => o.sound?.voice?.() ?? true,
      duck: (level, sec) => this.bgm.duck(level, sec),
    });
    this.amb = new CasinoAmbience(this.sfx);
    this.bgmBtn = h('button', { class: 'ug-bgm-btn', type: 'button', 'data-ug-bgm-btn': '', 'aria-label': 'BGM' }) as HTMLButtonElement;
    this.bgmBtn.addEventListener('click', () => this.toggleBgmPanel());
    this.renderBgmBtn();
    this.crosshair = h('div', { class: 'crosshair' });
    this.focusLabel = h('div', { class: 'focus-label' });
    this.card = h('div', { class: 'ug-card', hidden: true });
    this.actBtn = h('button', { class: 'act primary ug-act', type: 'button', hidden: true }) as HTMLButtonElement;
    this.actBtn.addEventListener('click', () => this.press());
    this.gestPanel = h(
      'div',
      { class: 'ug-gestures', hidden: true },
      ...UG_GESTURE_IDS.map((g) => {
        const b = h('button', { class: 'ug-gesture', type: 'button', 'data-ug-gesture': g }, h('span', { class: 'act-icon' }, UG_GESTURES[g].emoji), h('span', { class: 'act-label' }, UG_GESTURES[g].label));
        b.addEventListener('click', () => this.gesture(g));
        return b;
      }),
    );
    const gestBtn = h('button', { class: 'act ug-gest-btn', type: 'button', 'aria-label': 'ジェスチャー' }, h('span', { class: 'act-icon' }, '🙋'), h('span', { class: 'act-label' }, '動作'));
    gestBtn.addEventListener('click', () => (this.gestPanel.hidden = !this.gestPanel.hidden));
    this.fade = h('div', { class: 'ug-fade' });
    this.el = h(
      'div',
      { class: 'ug-ui', 'data-underground': '1' },
      h(
        'div',
        { class: 'ug-top' },
        h('span', { class: 'ug-title' }, `🥃 地下 · ${o.companyName}`),
        this.topCount,
        this.moneyEl,
        this.bgmBtn,
      ),
      this.crosshair,
      this.focusLabel,
      this.card,
      h('div', { class: 'ug-actions' }, this.gestPanel, gestBtn, this.actBtn),
      this.fade,
    );
    o.root.append(this.el);
    o.root.classList.add('ug-mode');
    this.conn = new UgConnection(o.url, { onMessage: (m) => this.onMessage(m), onClosed: (r) => this.onClosed(r) });
    this.conn.open();
  }

  private onMessage(m: UgServerMsg): void {
    switch (m.t) {
      case 'welcome':
        this.myId = m.you;
        this.members.clear();
        for (const v of m.members) this.members.set(v.pid, v);
        this.pos = { x: m.spawn.x, z: m.spawn.z };
        this.o.controls.yaw = m.spawn.yaw;
        this.welcomed = true;
        // 着いたらエレベーターの扉が開き、明るくなる（到着の鐘と扉の音）
        this.fadeTarget = 0;
        this.scene.elevatorOpen = true;
        this.doorTimer = 2.5;
        this.sfx.play('elevDing', { gain: 0.8 });
        this.sfx.play('door', { delay: 0.35, gain: 0.8 });
        this.syncMembers();
        break;
      case 'members':
        for (const v of m.m) {
          // ほかの人のジェスチャー（その人の所から小さく）
          const before = this.members.get(v.pid);
          if (v.pid !== this.myId && v.g && before && v.gs !== before.gs) this.sfx.playAt('gesture', v, this.ear(), { maxDist: 10 });
          this.members.set(v.pid, v);
        }
        this.syncMembers();
        break;
      case 'part':
        this.members.delete(m.pid);
        this.syncMembers();
        break;
      case 'correct':
        this.pos = { x: m.x, z: m.z };
        this.conn.corrected(m.x, m.z);
        break;
      case 'res': {
        const f = this.pending.get(m.rid);
        this.pending.delete(m.rid);
        if (m.ok && typeof m.money === 'number') {
          this.money = m.money;
          this.moneyEl.textContent = `¥${m.money.toLocaleString('ja-JP')}`;
        }
        if (m.ok && m.armory) {
          this.armory = m.armory;
          this.bought = true;
        }
        f?.(m);
        break;
      }
      case 'table':
        this.tableSounds(this.tables.get(m.view.id) ?? null, m.view);
        this.tables.set(m.view.id, m.view);
        if (m.view.game === 'slot') this.scene.slots.setView(m.view);
        this.onTable(m.view);
        break;
      case 'jackpot':
        this.onJackpot(m);
        break;
      case 'money':
        this.setMoney(m.money);
        break;
      case 'trade':
        void this.onTrade(m.view);
        break;
      case 'bye':
        // 理由は onClosed で出す
        break;
    }
  }

  private setMoney(v: number): void {
    this.money = v;
    this.moneyEl.textContent = `¥${v.toLocaleString('ja-JP')}`;
  }

  // ───────────── ゲーム台（地下の計画 2026-12-01） ─────────────

  private onTable(v: UgTableView): void {
    // 麻雀: 対局の途中で席を立った人（最後まで自動で打つ）は、座っていない扱い（歩ける）
    const mine = v.game === 'mahjong' ? v.seats.some((x) => x?.pid === this.myId && !x.leaving) : seatsOf(v).some((x) => x?.pid === this.myId);
    // 麻雀の終局のあと（精算が済むと席は空く）: 順位と精算を閉じるまで見せる
    const keep = v.game === 'mahjong' && this.seated === v.id && v.phase === 'waiting' && !!v.final?.some((f) => f.pid === this.myId);
    if (mine && this.seated !== v.id) this.sitDown(v.id);
    if (!mine && !keep && this.seated === v.id) this.standUp();
    if (this.seated === v.id) this.tableUi?.update(v);
    if (this.cardFor === v.id) this.cardFor = null;
  }

  private requestTable(table: string, op: UgTableOp): Promise<Extract<UgServerMsg, { t: 'res' }>> {
    const rid = `t${Date.now().toString(36)}${(++this.ridSeq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(rid);
        resolve({ t: 'res', rid, ok: false, reason: '応答がありません。通信を確かめてください' });
      }, 10_000);
      this.pending.set(rid, (r) => {
        window.clearTimeout(timer);
        resolve(r);
      });
      this.conn.table(rid, table, op);
    });
  }

  /** スロットのジャックポット: 台から光の柱と紙吹雪・地下じゅうの照明が金色に脈打つ。当てた本人は全画面、ほかの人は大きな告知 */
  private onJackpot(m: Extract<UgServerMsg, { t: 'jackpot' }>): void {
    this.scene.slots.jackpot(m.machine, m.coins);
    const mine = this.seated === m.machine && this.tableUi?.jackpot;
    if (mine) {
      // BGM を下げてファンファーレを目立たせる（オーナーの判断 2026-12-02）
      this.bgm.duck(0.2, 9);
      this.tableUi!.jackpot!(m.coins);
      return;
    }
    this.bgm.duck(0.45, 3);
    this.slotSound.notice();
    this.jpBanner?.remove();
    const b = h(
      'div',
      { class: 'ug-jp-banner', 'data-ug-jackpot': '', role: 'alert' },
      h('small', null, '🎰 JIRO JACKPOT'),
      h('b', null, `${m.name} が ${yenStr(m.coins * SLOT.coinYen)}！`),
    );
    this.el.append(b);
    this.jpBanner = b;
    window.setTimeout(() => {
      b.remove();
      if (this.jpBanner === b) this.jpBanner = null;
    }, 7000);
  }

  private async joinTable(t: UgTableDef): Promise<void> {
    if (t.game === 'slot') {
      const model = SLOT_MODELS[t.slotModel ?? 'standard'];
      const min = model.bet * SLOT.minBuyBets * SLOT.coinYen;
      const pick = await coinDialog(this.o.root, `スロット ${t.name}`, min, this.money, `1枚 = ¥${SLOT.coinYen}・1ゲーム ${model.bet}枚。座るときにコインを買い、立つときに残りを円に戻します（精算）。`);
      if (pick === null) return;
      const r = await this.requestTable(t.id, { k: 'sit', amount: pick });
      if (r.ok && typeof r.money === 'number') this.setMoney(r.money);
      if (!r.ok) {
        toast(this.o.root, r.reason ?? '座れませんでした', 'warn', 3000);
        return;
      }
      this.sitDown(t.id);
      return;
    }
    if (t.game === 'mahjong') {
      const ok = await confirmDialog(
        this.o.root,
        t.name,
        `預かり金 ${yenStr((t.mjRate ?? 1000) * 100)} を会社のお金から預けて座ります。4人そろうと始まり、終局で点数を精算して残りを返します（1,000点 = ${yenStr(t.mjRate ?? 1000)}）。負けが預かり金を超えたら、超えた分は会社のお金から払います。対局の前なら席を立つと全額返ります。`,
        '預けて座る',
      );
      if (!ok) return;
    }
    if (t.game === 'chinchiro') {
      const ok = await confirmDialog(
        this.o.root,
        t.name,
        `親はディーラーで、子は 1 人ずつ親と勝負します。子が全員振ってから親が最後に振り、役の強さで勝ち負けを決めます。賭けるときに払うのは賭け金だけです。負けは最大10倍（ピンゾロ対ヒフミ）で、2倍以上の負けの残りは精算で会社のお金から払い、足りない分はツケ（未払金）になります。ツケは次の日の支払いで払い、払えなければ破産します。勝ちからは寺銭5%を引きます。最低賭け金 ${yenStr(t.minBet ?? 1000)}。`,
        '座る',
      );
      if (!ok) return;
    }
    let amount: number | undefined;
    if (t.game === 'holdem') {
      const bb = t.blinds![1];
      const pick = await buyInDialog(this.o.root, t.name, bb * 20, bb * 50, this.money);
      if (pick === null) return;
      amount = pick;
    }
    const r = await this.requestTable(t.id, amount === undefined ? { k: 'sit' } : { k: 'sit', amount });
    if (r.ok && typeof r.money === 'number') this.setMoney(r.money);
    if (!r.ok) {
      toast(this.o.root, r.reason ?? '座れませんでした', 'warn', 3000);
      return;
    }
    this.sitDown(t.id);
  }

  /** 席に座った: 台を向き、歩けなくし、ゲームの画面を出す */
  private sitDown(id: string): void {
    if (this.seated === id) return;
    this.seated = id;
    this.sfx.play('uiConfirm', { gain: 0.8 });
    const def = UG_MAP.tables.find((x) => x.id === id);
    if (def) {
      this.o.controls.yaw = Math.atan2(def.pos.x - this.pos.x, def.pos.z - this.pos.z);
      this.o.controls.pitch = -0.45;
    }
    this.o.controls.releaseAll();
    this.tableUi?.el.remove();
    this.tableUi?.dispose?.();
    if (def?.game === 'slot') {
      const ui = new SlotUi(
        this.myId,
        {
          spin: async () => {
            const r = await this.requestTable(id, { k: 'slot', action: { k: 'spin' } });
            if (!r.ok) toast(this.o.root, r.reason ?? '回せませんでした', 'warn', 2500);
            return r.ok;
          },
          stop: (reel, press) => void this.tableOp(id, { k: 'slot', action: { k: 'stop', reel, press } }),
          buy: () => void this.slotBuy(id),
          leave: () => void this.slotLeave(id),
          money: () => this.money,
        },
        this.slotSound,
        () => this.fxLevel(),
      );
      this.tableUi = { el: ui.el, update: (v) => v.game === 'slot' && ui.update(v), tick: () => ui.tick(), dispose: () => ui.dispose(), jackpot: (c) => ui.jackpot(c) };
    } else if (def?.game === 'mahjong') {
      const ui = new MahjongUi(this.myId, {
        act: (a) => void this.tableOp(id, { k: 'mj', action: a }),
        sit: () => void this.mjAgain(id),
        leave: () => void this.mjLeave(id),
        close: () => this.standUp(),
        money: () => this.money,
      }, () => this.fxLevel());
      this.tableUi = { el: ui.el, update: (v) => v.game === 'mahjong' && ui.update(v), tick: () => ui.tick() };
    } else if (def?.game === 'holdem') {
      const ui = new PokerUi(this.myId, {
        act: (action, amount) => void this.tableOp(id, { k: 'act', action, amount }),
        add: (amount) => void this.tableOp(id, { k: 'add', amount }),
        leave: () => void this.tableOp(id, { k: 'leave' }),
        money: () => this.money,
      }, () => this.fxLevel());
      this.tableUi = { el: ui.el, update: (v) => v.game === 'holdem' && ui.update(v), tick: () => ui.tick() };
    } else if (def?.game === 'chinchiro') {
      const ui = new ChinchiroUi(
        this.myId,
        {
          bet: (amount) => void this.tableOp(id, { k: 'bet', amount }),
          roll: () => void this.tableOp(id, { k: 'roll' }),
          leave: () => void this.tableOp(id, { k: 'leave' }),
          money: () => this.money,
        },
        this.o.renderer,
        (sid, o) => this.sfx.play(sid, o),
        () => this.fxLevel(),
      );
      this.tableUi = { el: ui.el, update: (v) => v.game === 'chinchiro' && ui.update(v), tick: () => ui.tick(), dispose: () => ui.dispose(), draw: (dt) => ui.draw(dt) };
    } else {
      const ui = new BlackjackUi(this.myId, {
        bet: (amount) => void this.tableOp(id, { k: 'bet', amount }),
        act: (action, amount) => void this.tableOp(id, { k: 'act', action, amount }),
        leave: () => void this.tableOp(id, { k: 'leave' }),
        money: () => this.money,
      }, () => this.fxLevel());
      this.tableUi = { el: ui.el, update: (v) => v.game === 'blackjack' && ui.update(v), tick: () => ui.tick() };
    }
    this.el.append(this.tableUi.el);
    this.el.classList.add('ug-seated');
    // 台の画面のボタン: チップのボタンはチップの音、ほかは小さなクリック（スロットは台の音がある）
    if (def?.game !== 'slot') {
      this.tableUi.el.addEventListener(
        'pointerdown',
        (e) => {
          const t = e.target as HTMLElement | null;
          const b = t?.closest('button');
          if (!b || (b as HTMLButtonElement).disabled) return;
          if (b.classList.contains('cas-coin')) this.sfx.play('chip', { gain: 0.8 });
          else this.sfx.play('uiTick');
        },
        true,
      );
    }
    const v = this.tables.get(id);
    if (v) this.tableUi.update(v);
  }

  /** 麻雀の席を立つ（対局中は確かめてから。最後まで自動で打つ） */
  private async mjLeave(id: string): Promise<void> {
    const v = this.tables.get(id);
    const playing = !!v && v.phase !== 'waiting' && v.phase !== 'ended';
    if (playing && !(await confirmDialog(this.o.root, '席を立ちますか？', '対局の途中です。終局まで自動で打ち（ツモ切り・鳴かない）、終局のときに精算します。', '席を立つ', true))) return;
    await this.tableOp(id, { k: 'leave' });
  }

  /** 麻雀: 終局の画面から、もう一局（預かり金を払って座る） */
  private async mjAgain(id: string): Promise<void> {
    const r = await this.requestTable(id, { k: 'sit' });
    if (r.ok && typeof r.money === 'number') this.setMoney(r.money);
    if (!r.ok) toast(this.o.root, r.reason ?? '座れませんでした', 'warn', 3000);
  }

  /** スロット: コインを追加で買う */
  private async slotBuy(id: string): Promise<void> {
    const def = UG_MAP.tables.find((x) => x.id === id);
    const model = SLOT_MODELS[def?.slotModel ?? 'standard'];
    const pick = await coinDialog(this.o.root, 'コインを買う', model.bet * SLOT.coinYen, this.money, `1枚 = ¥${SLOT.coinYen}。会社のお金から買い、台のクレジットに足します。`);
    if (pick === null) return;
    await this.tableOp(id, { k: 'add', amount: pick });
  }

  /** スロット: 精算して立つ（当たりが残っていれば確かめる。台に残る） */
  private async slotLeave(id: string): Promise<void> {
    const v = this.tables.get(id);
    if (v?.game === 'slot' && (v.lamp || v.bonus)) {
      const ok = await confirmDialog(this.o.root, '席を立ちますか？', v.bonus ? 'ボーナスの途中です。立つと、ボーナスの続きは台に残ります（次に座った人のものになります）。' : 'JIRO! が光っています。立つと、当たりは台に残ります（次に座った人がそろえられます）。', '精算して立つ', true);
      if (!ok) return;
    }
    await this.tableOp(id, { k: 'leave' });
  }

  private standUp(): void {
    this.seated = null;
    this.tableUi?.el.remove();
    this.tableUi?.dispose?.();
    this.tableUi = null;
    this.el.classList.remove('ug-seated');
    this.o.controls.pitch = 0;
  }

  private async tableOp(id: string, op: UgTableOp): Promise<void> {
    const r = await this.requestTable(id, op);
    if (!r.ok) toast(this.o.root, r.reason ?? 'できませんでした', 'warn', 3000);
    if (r.ok && typeof r.money === 'number') this.setMoney(r.money);
    // 立った（勝負の途中でなければすぐ）
    if (r.ok && op.k === 'leave') {
      // 台の様子が答えと前後して届くことがあるので、少し待ってから確かめる
      await new Promise((res) => window.setTimeout(res, 300));
      const v = this.tables.get(id);
      if (v?.game === 'mahjong') {
        if (v.seats.some((x) => x?.pid === this.myId)) toast(this.o.root, '終局まで自動で打ちます（精算は終局のとき）', 'info', 3000);
        else toast(this.o.root, '預かり金を返しました', 'info', 2200);
        this.standUp();
      } else if (!v || !seatsOf(v).some((x) => x?.pid === this.myId)) this.standUp();
      else toast(this.o.root, 'この勝負が終わったら席を立ちます', 'info', 2500);
    }
  }

  private syncMembers(): void {
    this.scene.syncMembers(this.members.values(), this.myId);
    this.topCount.textContent = `👥 ${Math.max(1, this.members.size)}/${UG_MAX_MEMBERS}`;
  }

  private onClosed(reason: string | null): void {
    if (this.exited) return;
    if (this.leaving) {
      this.finish(null);
      return;
    }
    this.finish(reason ?? (this.welcomed ? '地下との通信が切れました。地上に戻ります' : '地下につながりませんでした'));
  }

  private finish(reason: string | null): void {
    if (this.exited) return;
    this.exited = true;
    this.o.onExit(reason, this.bought ? { money: this.money, armory: this.armory } : null);
  }

  /** エレベーターで地上へ戻る（暗くしてから） */
  leave(): void {
    if (this.leaving || this.exited) return;
    this.leaving = true;
    this.scene.elevatorOpen = true;
    this.fadeTarget = 1;
    this.sfx.play('door', { gain: 0.8 });
    this.sfx.play('elevHum', { delay: 0.6, gain: 0.8 });
    this.gestPanel.hidden = true;
    window.setTimeout(() => {
      this.conn.leave();
      // 応答が来なくても戻る
      window.setTimeout(() => this.finish(null), 1200);
    }, 700);
  }

  private gesture(g: UgGesture): void {
    this.gestPanel.hidden = true;
    this.conn.gesture(g);
    this.sfx.play('gesture', { gain: 0.8 });
    // 自分の動きは画面に出ない（一人称）ので、何をしたかを小さく知らせる
    toast(this.o.root, `${UG_GESTURES[g].emoji} ${UG_GESTURES[g].label}`, 'info', 1200);
  }

  /** 操作のボタン（キーボードの E・決定も） */
  primary(down: boolean): void {
    if (down) this.press();
  }

  private press(): void {
    const t = this.focus;
    if (!t || this.leaving || !this.welcomed) return;
    switch (t.kind) {
      case 'elevator':
        this.leave();
        return;
      case 'table':
        void this.joinTable(t.table!);
        return;
      case 'merchant':
        this.openShop();
        return;
      case 'bartender':
        this.sfx.playAt('glass', UG_MAP.bar.center, this.ear(), { gain: 1.2 });
        toast(this.o.root, 'バーテンダー「いらっしゃいませ。ごゆっくりどうぞ」', 'info', 2600);
        return;
      case 'player':
        void this.askTrade(t.pid!, t.name);
        return;
    }
  }

  // ───────────── プレイヤー間取引（地下の計画 2026-12-01） ─────────────

  private requestTrade(op: UgTradeOp): Promise<Extract<UgServerMsg, { t: 'res' }>> {
    const rid = `x${Date.now().toString(36)}${(++this.ridSeq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(rid);
        resolve({ t: 'res', rid, ok: false, reason: '応答がありません' });
      }, 10_000);
      this.pending.set(rid, (r) => {
        window.clearTimeout(timer);
        resolve(r);
      });
      this.conn.trade(rid, op);
    });
  }

  private async askTrade(pid: string, name: string): Promise<void> {
    if (this.trade) {
      toast(this.o.root, 'ほかの取引の途中です', 'warn', 2000);
      return;
    }
    const r = await this.requestTrade({ k: 'ask', to: pid });
    if (!r.ok) toast(this.o.root, r.reason ?? '申し込めませんでした', 'warn', 3000);
    else toast(this.o.root, `${name}に取引を申し込みました`, 'info', 2500);
  }

  private closeTrade(): void {
    this.trade?.ui?.el.remove();
    this.trade = null;
  }

  private async onTrade(v: UgTradeView): Promise<void> {
    const mine = v.a.pid === this.myId ? v.a : v.b;
    const theirs = v.a.pid === this.myId ? v.b : v.a;
    if (v.status === 'closed') {
      this.closeTrade();
      if (v.reason) toast(this.o.root, v.reason, 'info', 3500);
      return;
    }
    if (v.status === 'done') {
      this.closeTrade();
      if (typeof v.money === 'number') this.setMoney(v.money);
      if (v.armory) {
        this.armory = v.armory;
        this.bought = true;
      }
      this.sfx.play('cash');
      toast(this.o.root, `🤝 ${theirs.name}との取引が成立しました（受け取った物は地上の保管庫に入っています）`, 'good', 4000);
      return;
    }
    if (v.status === 'asking') {
      if (mine === v.a) {
        this.trade = { id: v.id, ui: null };
        return;
      }
      if (this.trade) return;
      this.trade = { id: v.id, ui: null };
      const ok = await confirmDialog(this.o.root, '🤝 取引の申し込み', `${theirs.name}から取引の申し込みです。受けますか？（お金・武器・弾・爆弾を交換できます）`, '受ける');
      const r = await this.requestTrade({ k: 'answer', id: v.id, accept: ok });
      if (!ok || !r.ok) this.closeTrade();
      return;
    }
    // 中身を決めている
    if (!this.trade || this.trade.id !== v.id) this.trade = { id: v.id, ui: null };
    if (!this.trade.ui) {
      const ui = new TradeUi(this.myId, () => ({ money: this.money, armory: this.armory }), {
        offer: (give) => void this.requestTrade({ k: 'offer', id: v.id, give }).then((r) => !r.ok && toast(this.o.root, r.reason ?? 'できませんでした', 'warn', 3000)),
        approve: () => void this.requestTrade({ k: 'approve', id: v.id }).then((r) => !r.ok && toast(this.o.root, r.reason ?? 'できませんでした', 'warn', 3000)),
        cancel: () => void this.requestTrade({ k: 'cancel', id: v.id }),
      });
      this.trade.ui = ui;
      this.el.append(ui.el);
      this.sfx.play('uiOpen');
      this.o.controls.releaseAll();
    }
    this.trade.ui.update(v);
    if (v.reason) toast(this.o.root, v.reason, 'warn', 4000);
  }

  frame(dt: number, t: number): void {
    const c = this.o.controls;
    c.enabled = this.welcomed && !this.leaving && !this.shop && !this.trade?.ui;
    c.update();
    let moving = false;
    // 席を立った・台にめり込んだ: いちばん近い歩ける所へ出す（椅子にめり込んで動けなくなっていた。オーナーの指摘 2026-12-02）
    if (!this.seated && this.welcomed) {
      const out = ugEscape(this.pos, BALANCE.player.radius);
      if (out !== this.pos) this.pos = out;
    }
    // 席に座っている間は歩かない（見回すのはできる）
    if (c.enabled && !this.seated) {
      const speed = BALANCE.player.walkSpeed;
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      const rx = -Math.cos(c.yaw);
      const rz = Math.sin(c.yaw);
      const dx = (fx * c.forward + rx * c.strafe) * speed * dt;
      const dz = (fz * c.forward + rz * c.strafe) * speed * dt;
      if (Math.abs(dx) + Math.abs(dz) > 1e-5) {
        moving = true;
        this.pos = ugMove(this.pos, dx, dz, BALANCE.player.radius);
      }
    }
    if (this.welcomed && !this.leaving) this.conn.updatePos(dt, this.pos.x, this.pos.z, c.yaw, moving);
    if (this.doorTimer > 0) {
      this.doorTimer -= dt;
      if (this.doorTimer <= 0) this.scene.elevatorOpen = false;
    }
    this.scene.setCamera(this.pos.x, this.pos.z, c.yaw, c.pitch, moving, dt, this.seated ? 1.22 : undefined);
    this.tableUi?.tick();
    this.updateBgm(dt);
    if (this.welcomed && !this.leaving && !this.exited) {
      this.amb.update(dt, this.ear(), !!this.seated);
      this.sfx.warm();
    }
    this.scene.update(t, dt);
    // チンチロの台に座っている間は、地下の部屋の代わりに座卓と丼を描く
    if (this.tableUi?.draw) this.tableUi.draw(dt);
    else this.scene.render();
    // 注視している物（1 秒に 10 回）
    this.focusAcc += dt;
    if (this.focusAcc >= 0.1) {
      this.focusAcc = 0;
      this.updateFocus();
    }
    // 暗転
    const d = this.fadeTarget - this.fadeLevel;
    this.fadeLevel += Math.sign(d) * Math.min(Math.abs(d), dt * 1.6);
    this.fade.style.opacity = this.fadeLevel.toFixed(3);
    this.fade.hidden = this.fadeLevel <= 0.001;
  }

  private updateFocus(): void {
    const eye: [number, number, number] = [this.pos.x, EYE, this.pos.z];
    const dir = this.scene.viewDir();
    let best: UgTarget | null = null;
    let bestD = Infinity;
    for (const tg of this.targets) {
      const d = rayBox(eye, dir, tg.box);
      if (d < bestD && d < 6) {
        bestD = d;
        best = tg;
      }
    }
    // ほかのプレイヤー（近くにいる人。取引）
    for (const mm of this.members.values()) {
      if (mm.pid === this.myId) continue;
      const box: Box = { id: mm.pid, min: [mm.x - 0.3, 0, mm.z - 0.3], max: [mm.x + 0.3, 1.8, mm.z + 0.3] };
      const d = rayBox(eye, dir, box);
      if (d < bestD && d < 6) {
        bestD = d;
        best = { id: `player:${mm.pid}`, kind: 'player', name: mm.name, box, reach: 1.8, pid: mm.pid };
      }
    }
    // 視線が当たっていなくても、台のすぐそばなら台を選ぶ（スマホで狙いやすく）
    if (!best) {
      for (const tg of this.targets) {
        if (tg.kind !== 'table') continue;
        if (distToBox(this.pos, tg.box) < 0.7) best = tg;
      }
    }
    const inReach = !!best && distToBox(this.pos, best.box) <= best.reach && !this.seated;
    this.focus = inReach ? best : null;
    this.crosshair.className = `crosshair${best ? (inReach ? ' active' : ' far') : ''}`;
    this.focusLabel.textContent = best ? best.name : '';
    const f = this.focus;
    if (!f || this.leaving) {
      this.actBtn.hidden = true;
    } else {
      this.actBtn.hidden = false;
      const [icon, label] = f.kind === 'elevator' ? ['🛗', '地上へ'] : f.kind === 'table' ? ['🎲', '参加'] : f.kind === 'merchant' ? ['💼', '取引'] : f.kind === 'player' ? ['🤝', '取引を申し込む'] : ['🥃', '話す'];
      this.actBtn.replaceChildren(h('span', { class: 'act-icon' }, icon), h('span', { class: 'act-label' }, label));
      this.actBtn.setAttribute('aria-label', label);
    }
    // 台の案内
    const tbl = f?.kind === 'table' ? f.table! : null;
    if (!tbl) {
      this.card.hidden = true;
      this.cardFor = null;
    } else if (this.cardFor !== tbl.id) {
      this.cardFor = tbl.id;
      const info = tableInfo(tbl);
      this.card.replaceChildren(
        h('div', { class: 'ug-card-title' }, info.title),
        h('div', { class: 'ug-card-seats' }, `参加 ${seatsOf(this.tables.get(tbl.id)).filter((x) => x).length} / ${tbl.seats.length} 人`),
        ...info.lines.map((l) => h('div', { class: 'ug-card-line' }, l)),
        h('div', { class: 'ug-card-note' }, tbl.game === 'holdem' ? '「参加」で持ち込みの額を決めて座ります' : tbl.game === 'mahjong' ? `「参加」で預かり金 ${yenStr((tbl.mjRate ?? 1000) * 100)} を預けて座ります` : tbl.game === 'slot' ? '「参加」でコインを買って座ります（立つときに精算）' : tbl.game === 'chinchiro' ? '「参加」で座り、勝負ごとに賭けます（負けの残りが払えなければツケ）' : '「参加」で席に座ります'),
      );
      this.card.hidden = false;
    }
  }

  // ───────────── 闇取引所（地下の計画 2026-12-01） ─────────────

  private request(item: string, qty: number): Promise<Extract<UgServerMsg, { t: 'res' }>> {
    const rid = `b${Date.now().toString(36)}${(++this.ridSeq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(rid);
        resolve({ t: 'res', rid, ok: false, reason: '応答がありません。通信を確かめてください（買えていれば、もう一度開くと保管庫に出ます）' });
      }, 10_000);
      this.pending.set(rid, (r) => {
        window.clearTimeout(timer);
        resolve(r);
      });
      this.conn.buy(rid, item, qty);
    });
  }

  /** 持っている数・状態 */
  private have(it: BlackItem): string {
    const a = this.armory;
    switch (it.kind) {
      case 'weapon':
        return a.owned.includes(it.id) ? '持っている' : '';
      case 'ammo':
        return `保管庫に ${a.ammo[it.weaponId!] ?? 0}発`;
      case 'bomb':
        return `保管庫に ${a.bombs}個`;
      case 'missile':
        return `保管庫に ${a.missiles}発`;
    }
  }

  private openShop(): void {
    if (this.shop) return;
    this.o.controls.releaseAll();
    this.sfx.play('uiOpen');
    const list = h('div', { class: 'ug-shop-list' });
    const money = h('span', { class: 'ug-shop-money' });
    const close = () => {
      this.shop?.remove();
      this.shop = null;
    };
    const render = () => {
      money.textContent = `所持金 ${yenStr(this.money)}`;
      replace(
        list,
        blackMarketItems().map((it) => {
          const owned = it.kind === 'weapon' && this.armory.owned.includes(it.id);
          const needGun = it.kind === 'ammo' && !this.armory.owned.includes(it.weaponId!);
          let qty = 1;
          const qtyEl =
            it.maxQty > 1
              ? (h(
                  'select',
                  { class: 'ug-shop-qty', 'data-ug-qty': it.id, onchange: (ev: Event) => (qty = Number((ev.target as HTMLSelectElement).value) || 1) },
                  [1, 2, 3, 5, 10, 20, 50, 99].filter((n) => n <= it.maxQty).map((n) => h('option', { value: String(n) }, `${n}`)),
                ) as HTMLSelectElement)
              : null;
          const why = owned ? 'もう持っています' : needGun ? `${it.name.replace(/の弾$/, '')}を持っていません` : this.money < it.price ? 'お金が足りません' : null;
          return h(
            'div',
            { class: 'ug-shop-row', 'data-ug-item': it.id },
            h('span', { class: 'ug-shop-icon' }, it.icon),
            h('div', { class: 'ug-shop-main' }, h('b', null, it.name), h('small', null, it.desc), h('small', { class: 'ug-shop-have' }, this.have(it))),
            h('div', { class: 'ug-shop-buy' }, h('b', null, yenStr(it.price)), qtyEl, h('button', { class: 'mini danger', disabled: !!why, title: why ?? '', 'data-ug-buy': it.id, onclick: () => void buy(it, () => qty) }, why && owned ? '持っている' : '買う')),
          );
        }),
      );
    };
    const buy = async (it: BlackItem, getQty: () => number) => {
      const qty = getQty();
      const total = it.price * qty;
      const ok = await confirmDialog(this.o.root, '闇取引所で買う', `${it.name}${qty > 1 ? `を${qty}${it.kind === 'ammo' || it.kind === 'missile' ? '発' : '個'}` : 'を'} ${yenStr(total)}で買います。買った物は地上の保管庫（エレベーターの横）に入ります。`, '買う', true);
      if (!ok) return;
      const r = await this.request(it.id, qty);
      if (!r.ok) toast(this.o.root, r.reason ?? '買えませんでした', 'warn', 3500);
      else {
        this.sfx.play('cash');
        toast(this.o.root, `商人「毎度。${it.name}は保管庫に届けておいた」`, 'good', 3000);
      }
      if (this.shop) render();
    };
    this.shop = h(
      'div',
      { class: 'modal-overlay ug-shop-overlay', 'data-ug-shop': '' },
      h(
        'div',
        { class: 'modal ug-shop' },
        h('div', { class: 'ug-shop-head' }, h('h3', null, '💼 闇取引所'), money, h('button', { class: 'btn ghost', 'data-ug-shop-close': '', onclick: close }, '閉じる')),
        h('p', { class: 'note' }, '商人「……見ていきな。品はここに並べてある分だけじゃない。金さえあれば、いくらでも」'),
        list,
      ),
    );
    render();
    this.el.append(this.shop);
  }

  // ───────────── 効果音・環境音（統合演出設計書 9 章。オーナーの判断 2026-12-03） ─────────────

  /** 効果音の大きさ（全体の音量 × 地下カジノの効果音の大きさ） */
  private sfxVolume(): number {
    return (this.o.sound?.volume() ?? 0.7) * (this.o.sound?.sfx?.() ?? 0.65);
  }

  /** 台の画面の動き（設定の「カジノの演出」） */
  private fxLevel(): FxLevel {
    return this.o.fx?.() ?? 'normal';
  }

  /** 聞く人の位置と向き */
  private ear(): { x: number; z: number; yaw: number } {
    return { x: this.pos.x, z: this.pos.z, yaw: this.o.controls.yaw };
  }

  /**
   * 台の様子が変わった: 座っている台は、自分とほかの人の操作・結果の音（麻雀の掛け声も）。
   * 座っていない台は、カード・チップ・牌の音だけを台の所から小さく（環境音）
   */
  private tableSounds(prev: UgTableView | null, v: UgTableView): void {
    if (!prev || !this.welcomed || this.leaving) return;
    // チンチロ: 座っている台の音は台の画面が鳴らす（サイコロが丼に当たる時に合わせる）。ほかの台は、振ったときに丼の音を台の所から小さく
    if (v.game === 'chinchiro' && prev.game === 'chinchiro') {
      if (this.seated === v.id) return;
      const def = UG_MAP.tables.find((x) => x.id === v.id);
      if (def && chLastSeq(v) > chLastSeq(prev)) {
        for (const [d, g] of [[0.35, 0.8], [0.55, 0.5], [0.8, 0.3]] as const) this.sfx.playAt('diceBowl', def.pos, this.ear(), { delay: d, gain: g, ambient: true, maxDist: 12 });
      }
      return;
    }
    let cues: Cue[] = [];
    if (v.game === 'blackjack' && prev.game === 'blackjack') cues = bjCues(prev, v, this.myId);
    else if (v.game === 'holdem' && prev.game === 'holdem') cues = heCues(prev, v, this.myId);
    else if (v.game === 'mahjong' && prev.game === 'mahjong') cues = mjCues(prev, v, this.myId);
    if (cues.length === 0) return;
    if (this.seated === v.id) {
      for (const c of cues) {
        this.sfx.play(c.id, { delay: c.delay, gain: c.gain });
        if (c.say) {
          const say = c.say;
          const pitch = c.pitch ?? 1;
          window.setTimeout(() => this.sfx.say(say, pitch), (c.delay ?? 0) * 1000);
        }
      }
      return;
    }
    const def = UG_MAP.tables.find((x) => x.id === v.id);
    if (!def) return;
    for (const c of cues) if (DISTANT_OK.has(c.id)) this.sfx.playAt(c.id, def.pos, this.ear(), { delay: c.delay, gain: (c.gain ?? 1) * 0.8, ambient: true, maxDist: 16 });
  }

  // ───────────── BGM（統合演出設計書 2・12） ─────────────

  /** いる部屋・座った台から曲を選ぶ。スロットのボーナス中は盛り上げた版（BIG はさらに） */
  private updateBgm(dt: number): void {
    const game = this.seated ? (UG_MAP.tables.find((x) => x.id === this.seated)?.game ?? null) : null;
    const space = this.welcomed && !this.leaving && !this.exited ? bgmSpaceFor(ugAreaAt(this.pos), game) : null;
    this.bgm.update(space, dt);
    const v = this.seated ? this.tables.get(this.seated) : undefined;
    this.bgm.setEnergy(v?.game === 'slot' && v.bonus ? (v.bonus.kind === 'big' ? 2 : 1) : 0);
    // 流すはずの曲（data-bgm）と、実際に鳴らしている曲（data-bgm-playing。鳴らせる前・切ったときは空）
    const now = this.bgm.space ?? '';
    if (this.el.dataset.bgm !== now) {
      this.el.dataset.bgm = now;
      // 開いている 🎵 は曲の名前だけ書き換える（つまみを動かしている途中でも邪魔しない）
      const label = this.bgmPanel?.querySelector('[data-ug-bgm-now]');
      if (label) label.textContent = this.bgmNowText();
    }
    const playing = this.bgm.playing ?? '';
    if (this.el.dataset.bgmPlaying !== playing) this.el.dataset.bgmPlaying = playing;
  }

  private bgmNowText(): string {
    const sp = this.bgm.space;
    return (this.o.bgm?.get().on ?? true) && sp ? `♪ ${TRACKS[sp].title}` : '（止めています）';
  }

  private renderBgmBtn(): void {
    const on = this.o.bgm?.get().on ?? true;
    this.bgmBtn.textContent = on ? '🎵' : '🔇';
    this.bgmBtn.classList.toggle('off', !on);
  }

  /** 🎵: BGM のオン/オフと大きさ（設定に保存する。全体の音量は設定の画面で） */
  private toggleBgmPanel(): void {
    if (this.bgmPanel) {
      this.bgmPanel.remove();
      this.bgmPanel = null;
      return;
    }
    this.bgmPanel = h('div', { class: 'ug-bgm-panel', 'data-ug-bgm-panel': '' });
    this.el.append(this.bgmPanel);
    this.renderBgmPanel();
  }

  private renderBgmPanel(): void {
    const p = this.bgmPanel;
    if (!p) return;
    // 操作のたびに今の値を読む（描いたときの値を使うと、もう片方の変更を上書きしてしまう）
    const now = () => this.o.bgm?.get() ?? { on: true, volume: 0.35 };
    const cur = now();
    const set = (on: boolean, volume: number) => {
      this.o.bgm?.set(on, volume);
      this.renderBgmBtn();
    };
    p.replaceChildren(
      h('div', { class: 'ug-bgm-head' }, h('b', null, '🎵 BGM・効果音'), h('button', { class: 'btn ghost', type: 'button', 'data-ug-bgm-close': '', onclick: () => this.toggleBgmPanel() }, '閉じる')),
      h('div', { class: 'ug-bgm-now', 'data-ug-bgm-now': '' }, this.bgmNowText()),
      h(
        'label',
        { class: 'kv' },
        h('span', null, '流す'),
        h('input', { type: 'checkbox', checked: cur.on, 'data-ug-bgm-on': '', onchange: (e: Event) => { set((e.target as HTMLInputElement).checked, now().volume); this.renderBgmPanel(); } }),
      ),
      h(
        'label',
        { class: 'kv' },
        h('span', null, '大きさ'),
        h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(cur.volume), 'data-ug-bgm-vol': '', oninput: (e: Event) => set(now().on, Number((e.target as HTMLInputElement).value)) }),
      ),
      // 地下カジノの効果音（カード・チップ・牌・環境音・スロット）の大きさ（オーナーの判断 2026-12-03）
      h(
        'label',
        { class: 'kv' },
        h('span', null, '効果音'),
        h('input', {
          type: 'range',
          min: '0',
          max: '1',
          step: '0.05',
          value: String(this.o.sound?.sfx?.() ?? 0.65),
          'data-ug-sfx-vol': '',
          oninput: (e: Event) => this.o.sound?.setSfx?.(Number((e.target as HTMLInputElement).value)),
          onchange: () => this.sfx.play('chips'),
        }),
      ),
    );
  }

  dispose(): void {
    this.conn.close();
    this.tableUi?.dispose?.();
    this.bgm.dispose();
    this.slotSound.dispose();
    this.sfx.dispose();
    this.scene.dispose();
    this.el.remove();
    this.o.root.classList.remove('ug-mode');
  }
}

/** スロットのコインを買う額を選ぶ（円。¥100 で 1 枚。最低 min。選ばなければ null） */
function coinDialog(root: HTMLElement, title: string, min: number, money: number, note: string): Promise<number | null> {
  return new Promise((resolve) => {
    const presets = [min, min * 5, min * 10, min * 50].filter((x, i, a) => a.indexOf(x) === i);
    let amount = Math.min(Math.max(min, presets[1] ?? min), Math.max(min, Math.floor(money / SLOT.coinYen) * SLOT.coinYen));
    const coins = h('span', { class: 'slx-buy-coins' });
    const input = h('input', { class: 'bj-amount', type: 'number', min: String(min), step: String(SLOT.coinYen), value: String(amount), 'data-slot-amount': '' }) as HTMLInputElement;
    const show = () => (coins.textContent = `= ${(Math.floor(amount / SLOT.coinYen)).toLocaleString('ja-JP')}枚`);
    input.oninput = () => {
      amount = Math.floor(Number(input.value) || 0);
      show();
    };
    const set = (n: number) => {
      amount = n;
      input.value = String(n);
      show();
    };
    show();
    const done = (v: number | null) => {
      overlay.remove();
      resolve(v === null ? null : Math.floor(v / SLOT.coinYen) * SLOT.coinYen);
    };
    const overlay = h(
      'div',
      { class: 'modal-overlay' },
      h(
        'div',
        { class: 'modal' },
        h('h3', null, `🎰 ${title}`),
        h('p', { class: 'modal-body' }, `${note} 最低 ${yenStr(min)}・所持金 ${yenStr(money)}`),
        h('div', { class: 'row wrap' }, input, coins),
        h('div', { class: 'row wrap' }, presets.map((p) => h('button', { class: 'mini', onclick: () => set(p) }, yenStr(p)))),
        h('div', { class: 'row end wrap' }, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'やめる'), h('button', { class: 'btn primary', 'data-slot-buy-ok': '', onclick: () => done(amount) }, '買う')),
      ),
    );
    root.appendChild(overlay);
  });
}

/** ポーカーの持ち込みの額を選ぶ（最低 20BB・上限なし。選ばなければ null） */
function buyInDialog(root: HTMLElement, name: string, min: number, def: number, money: number): Promise<number | null> {
  return new Promise((resolve) => {
    let amount = Math.min(Math.max(min, def), Math.max(min, money));
    const input = h('input', { class: 'bj-amount', type: 'number', min: String(min), step: String(min / 20), value: String(amount), 'data-he-buyin': '', oninput: (ev: Event) => (amount = Math.floor(Number((ev.target as HTMLInputElement).value) || 0)) }) as HTMLInputElement;
    const set = (n: number) => {
      amount = n;
      input.value = String(n);
    };
    const done = (v: number | null) => {
      overlay.remove();
      resolve(v);
    };
    const overlay = h(
      'div',
      { class: 'modal-overlay' },
      h(
        'div',
        { class: 'modal' },
        h('h3', null, `♠ ${name}`),
        h('p', { class: 'modal-body' }, `持ち込むチップの額（会社のお金から。最低 ${yenStr(min)}・上限なし）。席を立つと、残ったチップは会社のお金に戻ります。所持金 ${yenStr(money)}`),
        h('div', { class: 'row wrap' }, input, h('button', { class: 'mini', onclick: () => set(min) }, '20BB'), h('button', { class: 'mini', onclick: () => set((min / 20) * 50) }, '50BB'), h('button', { class: 'mini', onclick: () => set((min / 20) * 100) }, '100BB')),
        h('div', { class: 'row end wrap' }, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'やめる'), h('button', { class: 'btn primary', 'data-he-buyin-ok': '', onclick: () => done(amount) }, '座る')),
      ),
    );
    root.appendChild(overlay);
  });
}

/** チンチロの台の、いちばん新しい振りの番号 */
function chLastSeq(v: Extract<UgTableView, { game: 'chinchiro' }>): number {
  let m = 0;
  for (const t of v.dealer.throws) m = Math.max(m, t.seq);
  for (const s of v.seats) for (const t of s?.throws ?? []) m = Math.max(m, t.seq);
  return m;
}

/** 台の席（スロットは 1 席） */
function seatsOf(v: UgTableView | undefined): ({ pid: string } | null)[] {
  if (!v) return [];
  return v.game === 'slot' ? [v.seat] : v.seats;
}
