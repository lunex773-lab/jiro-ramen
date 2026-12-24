// 地下にいる間の画面と操作（地下の計画 2026-12-01）。お店の画面（HUD）は隠し、地下の画面を出す。
// 移動はお店と同じ操作（スティック・キーボード）。近づいた物（エレベーター・台・商人・バーテンダー）に操作のボタンを出す。
// ゲーム台に近づくと、台の案内（ゲーム名・参加人数・参加条件・賭け金）を出す（設計書 6-3）。

import * as THREE from 'three';
import {
  NZ,
  BALANCE,
  BAR,
  BAR_WORK,
  DRUNK_STAGE,
  drunkStage,
  encodeLook,
  type BarAnswer,
  type BarAsk,
  type BarOp,
  type BarShowItem,
  type BarWork,
  type CraftView,
  GRAND,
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
  ugLevelOf,
  ugMove,
  ugTable,
  vipCheer,
  vipGuestLine,
  type BigWin,
  type IntelOp,
  type SpGameRecord,
  type SpView,
  type SabotageOp,
  type VipGuestKind,
  type UgArea,
  type UgGateDef,
  type UgGateInfo,
  type UgLevel,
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
import { RouletteUi } from './roulette-ui';
import { SicboUi } from './sicbo-ui';
import { CrapsUi } from './craps-ui';
import { PitfallUi } from './pitfall-ui';
import { selectionDialog, SelectionUi } from './selection-ui';
import { spCues, spStarted } from './selection-logic';
import { nimDialog, NimUi, type NimHistory } from './nim-ui';
import { nzCues, nzRunning } from './nim-logic';
import { yenShort } from './casino-ui';
import { BaccaratUi } from './baccarat-ui';
import { TradeUi } from './trade-ui';
import { CasinoMenu } from './casino-menu';
import { BigWinFx, bigWinPlace, bigWinStyleFor } from './bigwin-fx';
import { SlotUi } from './slot-ui';
import { BarUi, minSec } from './bar-ui';
import { partsLine, showBox } from './bar-show';
import { CraftStage } from './craft-stage';
import { CraftUi } from './craft-ui';
import { WorksPane } from './works-ui';
import { rankBadge, scoreText, showNote, starLine } from './work-view';
import { DrunkClock, stagger, sway } from './drunk-fx';
import { drinkPortrait, garnishPortrait } from '../render/drink-portrait';
import { IntelUi } from './intel-ui';
import { SabotageUi } from './sabotage-ui';
import { SlotSound } from './slot-sound';
import { UgBgm, bgmSpaceFor } from '../audio/bgm/engine';
import { CasinoSfx } from '../audio/casino-sfx';
import { CasinoAmbience } from './casino-ambience';
import { bjCues, DISTANT_OK, heCues, mjCues, type Cue } from './casino-cues';
import type { FxLevel } from './casino-anim';
import { TRACKS } from '../audio/bgm/tracks';

/** 台の画面（座っている間・観戦している間） */
interface TableScreen {
  el: HTMLElement;
  update(v: UgTableView): void;
  tick(): void;
  dispose?(): void;
  jackpot?(coins: number): void;
  draw?(dt: number): void;
  bgmEnergy?(): number;
}

type TargetKind = 'elevator' | 'table' | 'merchant' | 'bartender' | 'work' | 'player' | 'gate' | 'npc' | 'lounge' | 'detective' | 'demon';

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
  /** 階を移る扉（隠しエレベーター・VIP の扉） */
  gate?: UgGateDef;
  /** 話しかけたときの言葉（地下 2 階のバーテンダー・VIP の受付） */
  say?: string;
  /** 地下何階にあるか（今いる階の物だけ選べる） */
  level: UgLevel;
  /** 名前・照準の印・案内を出さない（隠しエレベーター。右下のボタンだけ出す） */
  secret?: boolean;
  /** VIP のラウンジの席の番号（統合カジノ G9） */
  seat?: number;
  /** バーの展示の台の番号 */
  show?: number;
  /** VIP の客（統合修正 v2.0 VIP-004） */
  guest?: VipGuestKind;
}

const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

const EYE = 1.58;
/** ラウンジのシャンパンの見た目 */
const CHAMP_LOOK = encodeLook({ glass: 'flute', color: '#f0cf78', cloud: 0, ice: 'none', garnish: [], fizz: true });
/** 座ったときの目の高さ（台の椅子・ラウンジのソファ） */
const EYE_SEAT = 1.22;
const EYE_SOFA = 1.12;

function targets(): UgTarget[] {
  const out: UgTarget[] = [];
  const car = UG_MAP.elevator.car;
  out.push({ id: 'elevator', kind: 'elevator', name: 'エレベーター', box: { id: 'elevator', min: [car.x0 - 0.1, 0, car.z1 - 0.15], max: [car.x1 + 0.45, 2.2, car.z1 + 0.1] }, reach: 1.4, level: 1 });
  for (const t of UG_MAP.tables) {
    const r = tableRect(t);
    // スロットの台は背が高い（画面を見て選べるように）
    out.push({ id: t.id, kind: 'table', name: t.name, box: { id: t.id, min: [r.x0 - 0.1, 0, r.z0 - 0.1], max: [r.x1 + 0.1, t.game === 'slot' ? 2.3 : 1.0, r.z1 + 0.1] }, reach: 1.6, table: t, level: ugLevelOf(t.pos) });
  }
  const mc = UG_MAP.market.counter;
  const mp = UG_MAP.market.merchant;
  out.push({ id: 'merchant', kind: 'merchant', name: '商人（闇取引所）', box: { id: 'merchant', min: [mc.x0, 0, mc.z0 - 0.05], max: [mc.x1, 1.9, mp.z + 0.4] }, reach: 1.4, level: 1 });
  const bc = UG_MAP.bar.counter;
  out.push({ id: 'bartender', kind: 'bartender', name: 'バーテンダー', box: { id: 'bartender', min: [bc.x0, 0, bc.z0], max: [bc.x1, 1.9, bc.z1] }, reach: 1.2, level: 1 });
  // バーの展示（作品のある台だけ選べる）
  for (let i = 0; i < BAR_WORK.show; i++) out.push({ id: `show:${i}`, kind: 'work', name: '', box: { id: `show:${i}`, ...showBox(i) }, reach: 1.3, level: 1, show: i });
  // 階を移る扉（統合カジノ 2026-12-11）
  // 隠しエレベーターは視点を合わせても名前・案内を出さず、右下の「乗る」だけ（オーナーの指示 2026-12-11）
  for (const g of UG_MAP.gates) {
    const secret = g.id === 'liftB1';
    out.push({ id: `gate:${g.id}`, kind: 'gate', name: secret ? '' : g.name, box: { id: g.id, min: [g.door.x0, 0, g.door.z0], max: [g.door.x1, g.doorH, g.door.z1] }, reach: g.reach, gate: g, level: g.level, secret });
  }
  const gb = UG_MAP.grand.bar;
  out.push({ id: 'grandBar', kind: 'bartender', name: 'バーテンダー', box: { id: 'grandBar', min: [gb.x0, 0, gb.z0], max: [gb.x1, 1.9, gb.z1] }, reach: 1.2, level: 2 });
  const cg = UG_MAP.npcs.find((n) => n.id === 'concierge')!.pos;
  out.push({
    id: 'concierge',
    kind: 'npc',
    name: 'VIP 受付',
    box: { id: 'concierge', min: [cg.x - 0.3, 0, cg.z - 0.3], max: [cg.x + 0.3, 1.85, cg.z + 0.3] },
    reach: 1.4,
    say: `VIP 受付「VIP HIGH ROLLER は総資産 ${yen(GRAND.vipMinAssets)} 以上の方専用です。入場料は日本時間の1日ごとに ${yen(GRAND.vipFee)}、その日のうちは出入り自由です」`,
    level: 2,
  });
  // VIP のラウンジ（統合カジノ G9）: ソファ・ひじ掛け椅子の座る所と、バーのわきのウェイター
  for (const [i, ls] of UG_MAP.vip.lounge.entries()) {
    const chair = UG_MAP.vip.armchairs.some((a) => ls.x >= a.x0 && ls.x <= a.x1 && ls.z >= a.z0 && ls.z <= a.z1);
    out.push({ id: `lounge:${i}`, kind: 'lounge', name: chair ? 'ひじ掛け椅子' : 'ソファ', box: { id: `lounge:${i}`, min: [ls.x - 0.38, 0, ls.z - 0.38], max: [ls.x + 0.38, 0.9, ls.z + 0.38] }, reach: 1.2, level: 2, seat: i });
  }
  const wh = UG_MAP.vip.waiter.home;
  out.push({
    id: 'vipWaiter',
    kind: 'npc',
    name: 'ウェイター',
    box: { id: 'vipWaiter', min: [wh.x - 0.3, 0, wh.z - 0.3], max: [wh.x + 0.3, 1.85, wh.z + 0.3] },
    reach: 1.4,
    say: 'ウェイター「ようこそ。ソファにお掛けになれば、シャンパンをお持ちいたします（無料です）」',
    level: 2,
  });
  // VIP の客（統合修正 v2.0 VIP-004）: 話しかけると世間話（探偵や秘匿のヒントも）。紳士は探偵（依頼の画面）、闇商人は闇取引所と同じ品
  for (const n of UG_MAP.npcs) {
    if (n.role !== 'guest' || !n.guest) continue;
    const p = n.pos;
    out.push({
      id: n.id,
      kind: n.guest === 'detective' ? 'detective' : n.guest === 'demon' ? 'demon' : n.guest === 'broker' ? 'merchant' : 'npc',
      name: n.guest === 'broker' ? '闇商人（闇取引所）' : n.name,
      box: { id: n.id, min: [p.x - 0.3, 0, p.z - 0.3], max: [p.x + 0.3, 1.85, p.z + 0.3] },
      reach: 1.4,
      guest: n.guest,
      level: 2,
    });
  }
  return out;
}

/** 扉の操作ボタンの絵と言葉 */
const GATE_ACT: Record<UgGateDef['id'], [string, string]> = { liftB1: ['🛗', '乗る'], liftB2: ['🛗', '地下1階へ'], vipIn: ['👑', '入る'], vipOut: ['🚪', '出る'] };
/** 着いた側で開く扉 */
const ARRIVE_DOOR: Record<UgGateDef['id'], UgGateDef['id']> = { liftB1: 'liftB2', liftB2: 'liftB1', vipIn: 'vipOut', vipOut: 'vipIn' };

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
  /** VIP の探偵の画面（統合修正 v2.0 VIP-001〜003） */
  private intel: IntelUi | null = null;
  private sabotage: SabotageUi | null = null;
  /** 地下のバー（2026-12-24）: 注文の画面・酔いの時計・手のグラス・飲むボタン */
  private bar: BarUi | null = null;
  /** 自分で作っている間の画面（3D もこの間はこちらを描く） */
  private craft: CraftUi | null = null;
  /** 頼んだ他人の作品: 飲み終えたら ★ を聞く */
  private rate: { w: BarWork; seen: boolean } | null = null;
  private rateEl: HTMLElement | null = null;
  /** 展示を最後に問い合わせた時刻 */
  private showAt = -Infinity;
  readonly drunk = new DrunkClock();
  /** サーバーから届いた、手のグラス（作っている間は見せない） */
  private glass: { look: string; left: number } | null = null;
  private mixing = false;
  /** ラウンジのシャンパン: 残りの口数と、次のグラスが来る時刻（画面の時計の秒） */
  private champ = { left: BAR.sips as number, next: 0 };
  private sipping = false;
  private glassBar: HTMLElement;
  private glassKey = '';
  private drunkEl: HTMLElement;
  private drunkText = '';
  private downEl: HTMLElement;
  private wasDown = false;
  private hicAt = 0;
  /** VIP の客に話しかけた回数（話すたびに次の話題） */
  private guestTalk: Partial<Record<VipGuestKind, number>> = {};
  private pending = new Map<string, (r: Extract<UgServerMsg, { t: 'res' }>) => void>();
  /** ゲーム台の様子（サーバーから） */
  private tables = new Map<string, UgTableView>();
  /** 座っている台 */
  private seated: string | null = null;
  /** 座っている VIP のラウンジの席（統合カジノ G9。座っていなければ null） */
  private lounge: number | null = null;
  /** ラウンジの席を頼んでいる途中 */
  private loungeBusy = false;
  private gestBtn: HTMLElement;
  /** 座った台の画面（draw があれば、地下の部屋の代わりにその 3D を描く。チンチロの丼） */
  private tableUi: TableScreen | null = null;
  /** 観戦している台（座らずに台の画面だけを見る。SELECTION POKER。2026-12-22） */
  private watching: string | null = null;
  /** ニム零式の画面が待っている答え（対戦履歴・自分の成績・シャッフルの検証） */
  private nzWait = new Map<string, (m: Extract<UgServerMsg, { t: 'menu' }>) => void>();
  /** ニム零式の対局の途中で席を離れているときの「席に戻る」 */
  private nzBack: HTMLElement | null = null;
  /** 対戦履歴の答えを待っている（SELECTION POKER） */
  private spHist: ((games: SpGameRecord[]) => void) | null = null;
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
  /** 右上の金色の ☰ メニュー（統合カジノ G2。ランキング・自分の収支・履歴・VIP・施設案内。ゲーム中も開ける） */
  private menu: CasinoMenu;
  /** 大当たりの知らせ（統合カジノ G3。いる場所で形を変える・当てた本人は全画面） */
  private bw: BigWinFx;
  private jpBanner: HTMLElement | null = null;
  /** プレイヤー間取引の画面 */
  private trade: { id: string; ui: TradeUi | null } | null = null;
  private ridSeq = 0;
  /** 今いる階と場所（統合カジノ 2026-12-11） */
  private level: UgLevel = 1;
  private area: UgArea | null = null;
  private titleEl: HTMLElement;
  /** 扉で移っている途中（暗転している間。サーバーが戻した位置は暗くなってから入れる） */
  private traveling = false;
  private travelPos: Vec2 | null = null;
  /** 扉の条件の最後の答え（台の案内の代わりに出す。地下にいる間だけ） */
  private gateInfo: Partial<Record<'grand' | 'vip', UgGateInfo>> = {};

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
    // シックボー: 座っていない台は、シェーカーが震える音とサイコロがガラスに当たる音・当たりの所が光る音を台の所から小さく（部屋の 3D に合わせる）
    this.scene.sicbo.onShake = (id, kind) => this.sicboAmbient(id, kind);
    // クラップス: 座っていない台は、サイコロが奥の壁に当たる音と止まる音を台の所から小さく
    this.scene.craps.onRoll = (id, kind) => this.crapsAmbient(id, kind);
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
    this.gestBtn = gestBtn;
    this.fade = h('div', { class: 'ug-fade' });
    this.glassBar = h('div', { class: 'ug-glass', hidden: true, 'data-ug-glass': '' });
    this.drunkEl = h('span', { class: 'ug-drunk', hidden: true, 'data-ug-drunk': '' });
    this.downEl = h('div', { class: 'ug-down', hidden: true, 'data-ug-down': '' });
    // 端末の「視差効果を減らす」: 目線のゆれと歪みを小さくする
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) this.scene.motion = 0.3;
    this.menu = new CasinoMenu({
      ask: (q, period) => this.conn.menu(q, period),
      level: () => this.level,
      onToggle: (open) => {
        // BGM の小さな画面と重ならないように
        if (open && this.bgmPanel) this.toggleBgmPanel();
      },
      tick: () => this.sfx.play('uiTick'),
      myId: () => this.myId,
      works: () =>
        new WorksPane('inv', {
          root: this.o.root,
          ask: (v) => this.askBar(v),
          photo: (look, w) => drinkPortrait(this.o.renderer, look, w),
          tick: () => this.sfx.play('uiTick'),
          drop: (id) => this.requestBar({ k: 'drop', id }),
        }),
    });
    this.titleEl = h('span', { class: 'ug-title' }, `🥃 地下 · ${o.companyName}`);
    this.el = h(
      'div',
      { class: 'ug-ui', 'data-underground': '1', 'data-ug-level': 'b1' },
      h(
        'div',
        { class: 'ug-top' },
        this.titleEl,
        this.topCount,
        this.drunkEl,
        this.moneyEl,
        this.bgmBtn,
      ),
      this.crosshair,
      this.focusLabel,
      this.card,
      this.glassBar,
      this.downEl,
      h('div', { class: 'ug-actions' }, this.gestPanel, gestBtn, this.actBtn),
      this.menu.btn,
      this.menu.panel,
      this.fade,
    );
    o.root.append(this.el);
    o.root.classList.add('ug-mode');
    this.bw = new BigWinFx({
      root: this.el,
      myId: () => this.myId,
      // 地下 2 階の大当たりの場所は、地下 2 階（VIP もふくむ）にいる間だけ出す（オーナーの指示 2026-12-11）
      knowsB2: () => this.level === 2,
      area: () => this.area,
      play: (id) => this.sfx.play(id),
      duck: (level, sec) => this.bgm.duck(level, sec),
    });
    // 地下 1 階のモニターは地下 1 階にいる人だけが見るので、地下 2 階の場所はいつもぼかす
    this.scene.placeB1 = (w) => bigWinPlace(w, false);
    // VIP のラウンジ: ウェイターがシャンパンを渡した（自分なら知らせる。統合カジノ G9）
    this.scene.vip.onServed = (seat, pid) => {
      const ls = UG_MAP.vip.lounge[seat]!;
      this.sfx.playAt('glass', ls, this.ear(), { maxDist: 9 });
      if (pid === this.myId) toast(this.o.root, '🥂 ウェイター「シャンパンをどうぞ。ごゆっくりお過ごしください」', 'good', 3200);
    };
    this.conn = new UgConnection(o.url, { onMessage: (m) => this.onMessage(m), onClosed: (r) => this.onClosed(r) });
    this.conn.open();
  }

  private onMessage(m: UgServerMsg): void {
    switch (m.t) {
      case 'welcome':
        this.myId = m.you;
        this.members.clear();
        for (const v of m.members) this.members.set(v.pid, this.stamped(v));
        this.mine();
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
        // 最近の大当たり（大型モニター。統合カジノ G3）
        if (m.wins) this.scene.setBigWins(m.wins);
        // カクテルの制作の続き（通信が切れてから 10 分以内）・前の制作がどうなったか
        if (m.note) toast(this.o.root, m.note, 'info', 6000);
        if (m.craft) this.openCraft(m.craft);
        break;
      case 'members':
        for (const v of m.m) {
          // ほかの人のジェスチャー（その人の所から小さく）
          const before = this.members.get(v.pid);
          if (v.pid !== this.myId && v.g && before && v.gs !== before.gs) this.sfx.playAt('gesture', v, this.ear(), { maxDist: 10 });
          this.members.set(v.pid, this.stamped(v));
          // ほかの人が飲んだ・倒れた（その人の所から小さく）
          if (v.pid !== this.myId && before && ugLevelOf(v) === this.level) {
            if (!before.dn && v.dn) this.sfx.playAt('brThud', v, this.ear(), { maxDist: 14 });
            else if (before.gl && (!v.gl || (v.gl[0] === before.gl[0] && v.gl[1] < before.gl[1]))) this.sfx.playAt('brSip', v, this.ear(), { maxDist: 6, gain: 0.7 });
          }
          if (v.pid === this.myId) this.mine();
          // サーバーが立たせた（ラウンジの席から）
          if (v.pid === this.myId && this.lounge !== null && v.g !== 'sit' && !this.loungeBusy) this.lounge = null;
        }
        this.syncMembers();
        break;
      case 'part':
        this.members.delete(m.pid);
        this.syncMembers();
        break;
      case 'correct':
        // 扉で移る途中は、暗くなってから入れる（明るいまま景色が飛ばないように）
        if (this.traveling) {
          this.travelPos = { x: m.x, z: m.z };
          break;
        }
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
        this.vipSeats(this.tables.get(m.view.id) ?? null, m.view);
        this.tables.set(m.view.id, m.view);
        if (m.view.game === 'slot') this.scene.slots.setView(m.view);
        if (m.view.game === 'roulette') this.scene.roulette.setView(m.view);
        if (m.view.game === 'baccarat') this.scene.baccarat.setView(m.view);
        if (m.view.game === 'sicbo') this.scene.sicbo.setView(m.view);
        if (m.view.game === 'craps') this.scene.craps.setView(m.view);
        if (m.view.game === 'pitfall') this.scene.pitfall.setView(m.view);
        if (m.view.game === 'selection') this.scene.selection.setView(m.view);
        if (m.view.game === 'nimzero') this.scene.nim.setView(m.view);
        this.onTable(m.view);
        break;
      case 'jackpot':
        this.onJackpot(m);
        break;
      case 'bigwin':
        this.onBigWin(m.w);
        break;
      case 'vres':
        this.onVipResult(m.tb, m.r);
        break;
      case 'menu':
        // SELECTION POKER の対戦履歴は、台の画面が開く
        if (m.q === 'sphist') this.spHist?.(m.games);
        else {
          // ニム零式の画面（履歴・戦績・検証）も待っていれば渡す
          this.nzWait.get(m.q)?.(m);
          if (m.q === 'bar') this.onBarAnswer(m.v, m.bar);
          else if (m.q !== 'nzhist' && m.q !== 'nzproof') this.menu.onAnswer(m);
        }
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

  /** 画面を開いている台（座っている・観戦している） */
  private atTable(): string | null {
    return this.seated ?? this.watching;
  }

  private onTable(v: UgTableView): void {
    // 麻雀: 対局の途中で席を立った人（最後まで自動で打つ）は、座っていない扱い（歩ける）
    const mine = stillSeated(v, this.myId);
    // 麻雀の終局のあと（精算が済むと席は空く）: 順位と精算を閉じるまで見せる
    const keep = v.game === 'mahjong' && this.seated === v.id && v.phase === 'waiting' && !!v.final?.some((f) => f.pid === this.myId);
    if (mine && this.seated !== v.id) this.sitDown(v.id);
    if (!mine && !keep && this.seated === v.id) this.standUp();
    if (this.atTable() === v.id) this.tableUi?.update(v);
    if (this.cardFor === v.id) this.cardFor = null;
    if (v.game === 'nimzero') this.nimAway(v);
  }

  // ───────────── VIP HIGH ROLLER（統合カジノ G9 2026-12-15） ─────────────

  /** 専属ディーラーの台: 座った人に挨拶・立った人にお礼（はじめて台の様子が届いたときは、もう座っている人に挨拶しない） */
  private vipSeats(prev: UgTableView | null, v: UgTableView): void {
    const def = ugTable(v.id);
    if (!def?.host || !prev) return;
    const ids = (x: UgTableView) => new Set(seatsOf(x).flatMap((s) => (s ? [s.pid] : [])));
    const before = ids(prev);
    const after = ids(v);
    for (const pid of after) if (!before.has(pid)) this.vipHost(def, pid, 'greet');
    for (const pid of before) if (!after.has(pid)) this.vipHost(def, pid, 'bye');
  }

  private vipHost(def: UgTableDef, pid: string, kind: 'greet' | 'bye' | 'clap' | 'nod', seed = 0): void {
    const name = this.members.get(pid)?.name ?? (pid === this.myId ? this.o.companyName : '');
    const line = this.scene.vip.react(def.id, kind, name, hashSeed(pid) + seed);
    // 自分への言葉は画面にも出す（台の画面に座っていると 3D の吹き出しが見えないので）
    if (line && pid === this.myId) toast(this.o.root, `♛ ${def.host!.name}「${line}」`, kind === 'clap' ? 'good' : 'info', 4200);
  }

  /** VIP の台の勝負の結果（地下 2 階の人にだけ届く）: 大きく勝った人に拍手、勝った人にうなずく */
  private onVipResult(tb: string, r: readonly { pid: string; name: string; net: number }[]): void {
    const def = ugTable(tb);
    if (!def?.host) return;
    // いちばん大きく勝った人に反応する（同時に何人も勝ったときは拍手を優先）
    let best: { pid: string; net: number; cheer: 'clap' | 'nod' } | null = null;
    for (const x of r) {
      const cheer = vipCheer(def, x.net);
      if (!cheer) continue;
      if (!best || (cheer === 'clap' && best.cheer !== 'clap') || (cheer === best.cheer && x.net > best.net)) best = { pid: x.pid, net: x.net, cheer };
    }
    if (best) this.vipHost(def, best.pid, best.cheer, Math.floor(best.net / 1e6));
  }

  private requestLounge(seat: number): Promise<Extract<UgServerMsg, { t: 'res' }>> {
    const rid = `l${Date.now().toString(36)}${(++this.ridSeq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(rid);
        resolve({ t: 'res', rid, ok: false, reason: '応答がありません。通信を確かめてください' });
      }, 10_000);
      this.pending.set(rid, (r) => {
        window.clearTimeout(timer);
        resolve(r);
      });
      this.conn.lounge(rid, seat);
    });
  }

  /** ラウンジの席に座る（サーバーが席の所へ動かす。向きは席の向き） */
  private async sitLounge(seat: number): Promise<void> {
    if (this.loungeBusy || this.lounge !== null || this.atTable()) return;
    this.loungeBusy = true;
    const r = await this.requestLounge(seat);
    this.loungeBusy = false;
    if (!r.ok) {
      toast(this.o.root, r.reason ?? '座れませんでした', 'warn', 3000);
      return;
    }
    const ls = UG_MAP.vip.lounge[seat]!;
    this.lounge = seat;
    if (this.champ.next === 0) this.champ.left = BAR.sips;
    this.pos = { x: ls.x, z: ls.z };
    this.o.controls.yaw = ls.yaw;
    this.o.controls.pitch = -0.08;
    this.gestPanel.hidden = true;
    this.sfx.play('uiOpen');
  }

  /** ラウンジの席を立つ（サーバーが席の前へ動かす） */
  private async standLounge(): Promise<void> {
    if (this.loungeBusy || this.lounge === null) return;
    this.loungeBusy = true;
    const r = await this.requestLounge(-1);
    this.loungeBusy = false;
    if (r.ok) this.lounge = null;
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
    // 円（地下 2 階の高額台は 1 コイン ¥10,000。統合カジノ G4）
    const t = ugTable(m.machine);
    const yen = m.yen ?? m.coins * (t?.coinYen ?? SLOT.coinYen);
    this.scene.slots.jackpot(m.machine, yen);
    // 最近の大当たり（大型モニター・☰ メニュー）にも出す（統合カジノ G3。サーバーの記録と同じ ID）
    const w: BigWin = { id: `jp:${m.machine}:${m.at}`, k: 'jp', pid: this.seated === m.machine ? this.myId : '', name: m.name, game: 'slot', tb: m.machine, yen, lv: t ? ugLevelOf(t.pos) : 1, at: m.at };
    this.scene.bigWin(w);
    this.menu.addWin(w);
    const mine = this.seated === m.machine && this.tableUi?.jackpot;
    if (mine) {
      // BGM を下げてファンファーレを目立たせる（オーナーの判断 2026-12-02）
      this.bgm.duck(0.2, 9);
      this.tableUi!.jackpot!(m.coins);
      return;
    }
    // 通路・ロビー・闇取引所は館内放送、VIP は金のカード（統合カジノ G3）。ほかの場所は今までの告知
    if (bigWinStyleFor(this.area) !== 'banner') {
      this.bw.show(w);
      return;
    }
    this.bgm.duck(0.45, 3);
    this.slotSound.notice();
    this.jpBanner?.remove();
    const b = h(
      'div',
      { class: 'ug-jp-banner', 'data-ug-jackpot': '', role: 'alert' },
      h('small', null, '🎰 JIRO JACKPOT'),
      h('b', null, `${m.name} が ${yenStr(yen)}！`),
    );
    this.el.append(b);
    this.jpBanner = b;
    window.setTimeout(() => {
      b.remove();
      if (this.jpBanner === b) this.jpBanner = null;
    }, 7000);
  }

  /** 大当たり（統合カジノ G3）: モニター・シャンデリア・メニューの一覧と、場所ごとの知らせ（本人は全画面） */
  private onBigWin(w: BigWin): void {
    this.scene.bigWin(w);
    this.menu.addWin(w);
    this.bw.show(w);
  }

  private async joinTable(t: UgTableDef): Promise<void> {
    if (t.game === 'slot') {
      const model = SLOT_MODELS[t.slotModel ?? 'standard'];
      const coin = t.coinYen ?? SLOT.coinYen;
      const min = model.bet * SLOT.minBuyBets * coin;
      const pick = await coinDialog(this.o.root, `スロット ${t.name}`, min, coin, this.money, `1枚 = ${yenStr(coin)}・1ゲーム ${model.bet}〜${model.bet * 3}枚（1〜3BET・${yenStr(model.bet * coin)}〜${yenStr(model.bet * 3 * coin)}）。中段＋斜め 2 ラインが有効。座るときにコインを買い、立つときに残りを円に戻します（精算）。`);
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
    if (t.game === 'selection') {
      const v = this.tables.get(t.id);
      const pick = await selectionDialog(this.o.root, t.name, v?.game === 'selection' ? v : undefined);
      if (pick === null || this.atTable() || this.leaving) return;
      if (pick === 'watch') {
        this.watch(t.id);
        return;
      }
      const r = await this.requestTable(t.id, { k: 'sit', mode: pick });
      if (!r.ok) {
        toast(this.o.root, r.reason ?? '座れませんでした', 'warn', 3000);
        return;
      }
      this.sitDown(t.id);
      return;
    }
    if (t.game === 'nimzero') {
      const v = this.tables.get(t.id);
      const pick = await nimDialog(this.o.root, t.name, v?.game === 'nimzero' ? v : undefined);
      if (pick === null || this.atTable() || this.leaving) return;
      if (pick === 'watch') this.watch(t.id);
      else await this.nimSit(t.id);
      return;
    }
    if (t.game === 'pitfall') {
      const pick = await this.pfStake(t);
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
    if (t.game === 'roulette') {
      const mb = t.minBet ?? 1_000_000;
      const ok = await confirmDialog(
        this.o.root,
        t.name,
        `ヨーロピアン（0 が 1 つ）のルーレットです。盤にチップを置いて「賭ける」で送ります（そのときに会社のお金から払います）。最初の賭けから20秒で締め切り、玉を回します（全員が賭ければすぐ）。数字の賭けは 1 か所 ${yenStr(Math.ceil(mb / 10))} から・合計 ${yenStr(mb)} から、外側（赤黒・偶数奇数・1〜18/19〜36・ダース・列）は 1 か所 ${yenStr(mb)} から。上限なし。配当は賭け金を含めて 1目36倍・2目18倍・3目12倍・4目9倍・6目6倍・ダース/列3倍・赤黒など2倍。`,
        '座る',
      );
      if (!ok) return;
    }
    if (t.game === 'baccarat') {
      const mb = t.minBet ?? 1_000_000;
      const ok = await confirmDialog(
        this.o.root,
        t.name,
        `8 デッキのバカラです。プレイヤーかバンカーの勝ちそうな方（またはタイ）にチップを置き、「賭ける」で送ります（そのときに会社のお金から払います）。最初の賭けから20秒で締め切って配り、賭けた側のカードは自分の画面で絞ってめくります（10秒。3枚目は6秒）。プレイヤー・バンカーは ${yenStr(mb)} から、タイは ${yenStr(Math.ceil(mb / 10))} から（タイだけも可）。プレイヤーとバンカーの両方には賭けられません。上限なし。配当は賭け金を含めてプレイヤー2倍・バンカー1.95倍（5%のコミッション）・タイ9倍。タイのときはプレイヤー・バンカーの賭けは戻ります。`,
        '座る',
      );
      if (!ok) return;
    }
    if (t.game === 'sicbo') {
      const mb = t.minBet ?? 1_000_000;
      const ok = await confirmDialog(
        this.o.root,
        t.name,
        `3 つのサイコロの出目に賭けるシックボーです。盤にチップを置いて「賭ける」で送ります（そのときに会社のお金から払います）。最初の賭けから20秒で締め切り、ガラスのドームの電動シェーカーでサイコロを振ります（全員が賭ければすぐ）。どの賭けも 1 か所 ${yenStr(mb)} から・上限なし。配当は賭け金を含めて 大小・奇数偶数2倍（ゾロ目は負け）・合計 4/17 61倍・5/16 31倍・6/15 18倍・7/14 13倍・8/13 9倍・9〜12 7倍・ゾロ目の指定181倍・どれかのゾロ目31倍・ペア11倍・2つの目の組み合わせ6倍・1つの目は出た数で2・3・4倍。`,
        '座る',
      );
      if (!ok) return;
    }
    if (t.game === 'craps') {
      const mb = t.minBet ?? 1_000_000;
      const ok = await confirmDialog(
        this.o.root,
        t.name,
        `2 つのサイコロの合計に賭けるクラップスです。盤にチップを置いて「賭ける」で送ります（そのときに会社のお金から払います）。シューター（投げる人）は席の人が順番で、自分の番は台の絵を指ではじくと投げます（台に賭けがあれば 10 秒で自動）。最初の投げ（カムアウト）は 7・11 でパスラインの勝ち、2・3・12 で負け、ほかの数はポイントになり、ポイントが 7 より先に出ればパスラインの勝ち・7 が先なら負け（7 アウトで次の人がシューター）。ドントパスはその逆（12 は引き分け）。カム・ドントカムはポイントのあとに置け、次の投げを自分だけのカムアウトとして同じ決まり。オッズは元の賭けの 2 倍まで・本当の確率で払う（胴元の取り分 0）。フィールドは 1 回きりで 3・4・9・10・11 は 2倍、2・12 は 3倍。プレイスは 4・10 が儲け 9:5、5・9 が 7:5、6・8 が 7:6（当たっても賭けは残る・カムアウトの投げでは休み）。どの賭けも 1 か所 ${yenStr(mb)} から・上限なし。数に動いた賭けは決まるまで下げられません。`,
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

  /**
   * ピットフォールの賭け金（2026-12-15。オーナーの決定: 2 人同じ額・最初に座った人が決める・最低 ¥100,000・上限なし・手数料なし）。
   * 待っている人がいれば、その額で受けるかを聞く。だれもいなければ額を選ぶ。選ばなければ null
   */
  private async pfStake(t: UgTableDef): Promise<number | null> {
    const v = this.tables.get(t.id);
    const min = t.minBet ?? 100_000;
    const rules = '盤は横 8・縦 10（手前がスタートの行・奥がゴールの行・間の 8×8 が罠の場所）。相手が進む盤に罠（通常の穴 5・光らないステルス 1・落ちないフェイク 1）を 60 秒で置き、自分は相手の盤をスタートの行の左端からゴールの行（どのマスでも）へ 1 マスずつ進みます（120 秒）。光ったマスの上下左右のどこかに穴があります。先にゴールした方の勝ちで 2 人分の賭け金を受け取り、2 人とも落ちるか時間切れなら引き分け（賭け金は返る）。攻略の途中で席を立つと失敗です。';
    if (v?.game === 'pitfall' && v.phase !== 'idle' && v.phase !== 'waiting') {
      toast(this.o.root, 'いま対戦中です。終わるまでお待ちください', 'info', 2600);
      return null;
    }
    if (v?.game === 'pitfall' && v.phase === 'waiting' && v.stake > 0) {
      const who = v.seats.find((x) => x)?.name ?? '相手';
      const ok = await confirmDialog(this.o.root, `🕳 ${t.name}`, `${who} が賭け金 ${yenStr(v.stake)} で相手を待っています。同じ額を会社のお金から払って勝負を受けます。${rules}`, `${yenShort(v.stake)} で受ける`);
      return ok ? v.stake : null;
    }
    return pfStakeDialog(this.o.root, t.name, min, this.money, rules);
  }

  /** 席に座った: 台を向き、歩けなくし、ゲームの画面を出す */
  private sitDown(id: string): void {
    if (this.seated === id) return;
    this.seated = id;
    this.watching = null;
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
          spin: async (mult) => {
            const r = await this.requestTable(id, { k: 'slot', action: mult === 1 ? { k: 'spin' } : { k: 'spin', mult } });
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
    } else if (def?.game === 'roulette') {
      const ui = new RouletteUi(
        this.myId,
        {
          bet: async (bets) => {
            const r = await this.requestTable(id, { k: 'roulette', action: { k: 'bet', bets } });
            if (r.ok && typeof r.money === 'number') this.setMoney(r.money);
            if (!r.ok) toast(this.o.root, r.reason ?? '賭けられませんでした', 'warn', 3000);
            return r.ok;
          },
          clear: () => void this.tableOp(id, { k: 'roulette', action: { k: 'clear' } }),
          leave: () => void this.tableOp(id, { k: 'leave' }),
          money: () => this.money,
          say: (text) => this.sfx.say(text, 0.95),
        },
        this.o.renderer,
        (sid, o) => this.sfx.play(sid, o),
        () => this.fxLevel(),
      );
      this.tableUi = { el: ui.el, update: (v) => v.game === 'roulette' && ui.update(v), tick: () => ui.tick(), dispose: () => ui.dispose(), draw: (dt) => ui.draw(dt), bgmEnergy: () => ui.bgmEnergy() };
    } else if (def?.game === 'sicbo') {
      const ui = new SicboUi(
        this.myId,
        {
          bet: async (bets) => {
            const r = await this.requestTable(id, { k: 'sicbo', action: { k: 'bet', bets } });
            if (r.ok && typeof r.money === 'number') this.setMoney(r.money);
            if (!r.ok) toast(this.o.root, r.reason ?? '賭けられませんでした', 'warn', 3000);
            return r.ok;
          },
          clear: () => void this.tableOp(id, { k: 'sicbo', action: { k: 'clear' } }),
          leave: () => void this.tableOp(id, { k: 'leave' }),
          money: () => this.money,
          say: (text) => this.sfx.say(text, 0.95),
        },
        this.o.renderer,
        (sid, o) => this.sfx.play(sid, o),
        () => this.fxLevel(),
      );
      this.tableUi = { el: ui.el, update: (v) => v.game === 'sicbo' && ui.update(v), tick: () => ui.tick(), dispose: () => ui.dispose(), draw: (dt) => ui.draw(dt), bgmEnergy: () => ui.bgmEnergy() };
    } else if (def?.game === 'craps') {
      const ui = new CrapsUi(
        this.myId,
        {
          bet: async (bets) => {
            const r = await this.requestTable(id, { k: 'craps', action: { k: 'bet', bets } });
            if (r.ok && typeof r.money === 'number') this.setMoney(r.money);
            if (!r.ok) toast(this.o.root, r.reason ?? '賭けられませんでした', 'warn', 3000);
            return r.ok;
          },
          clear: () => void this.tableOp(id, { k: 'craps', action: { k: 'clear' } }),
          down: (spots) => void this.tableOp(id, { k: 'craps', action: { k: 'down', spots } }),
          throw: async (fx, bets) => {
            const r = await this.requestTable(id, { k: 'craps', action: bets ? { k: 'throw', fx, bets } : { k: 'throw', fx } });
            if (typeof r.money === 'number') this.setMoney(r.money);
            if (!r.ok) toast(this.o.root, r.reason ?? '投げられませんでした', 'warn', 3000);
            return r.ok;
          },
          leave: () => void this.tableOp(id, { k: 'leave' }),
          money: () => this.money,
          say: (text) => this.sfx.say(text, 0.95),
        },
        this.o.renderer,
        (sid, o) => this.sfx.play(sid, o),
        () => this.fxLevel(),
        def.minBet,
      );
      this.tableUi = { el: ui.el, update: (v) => v.game === 'craps' && ui.update(v), tick: () => ui.tick(), dispose: () => ui.dispose(), draw: (dt) => ui.draw(dt), bgmEnergy: () => ui.bgmEnergy() };
    } else if (def?.game === 'pitfall') {
      const ui = new PitfallUi(
        this.myId,
        {
          draft: (p) => this.conn.table(`pfd${(++this.ridSeq).toString(36)}`, id, { k: 'pitfall', action: { k: 'draft', p } }),
          confirm: async (p) => {
            const r = await this.requestTable(id, { k: 'pitfall', action: { k: 'confirm', p } });
            if (!r.ok) toast(this.o.root, r.reason ?? '確定できませんでした', 'warn', 3000);
            return r.ok;
          },
          move: async (dir, seq) => {
            const r = await this.requestTable(id, { k: 'pitfall', action: { k: 'move', dir, seq } });
            return { ok: r.ok, reason: r.reason };
          },
          again: async () => {
            const r = await this.requestTable(id, { k: 'pitfall', action: { k: 'again' } });
            if (typeof r.money === 'number') this.setMoney(r.money);
            if (!r.ok) toast(this.o.root, r.reason ?? 'もう一度できませんでした', 'warn', 3000);
            return r.ok;
          },
          leave: () => void this.tableOp(id, { k: 'leave' }),
          money: () => this.money,
        },
        this.o.renderer,
        (sid, o) => this.sfx.play(sid, o),
        () => this.fxLevel(),
      );
      this.tableUi = { el: ui.el, update: (v) => v.game === 'pitfall' && ui.update(v), tick: () => ui.tick(), dispose: () => ui.dispose(), draw: (dt) => ui.draw(dt), bgmEnergy: () => ui.bgmEnergy() };
    } else if (def?.game === 'selection') {
      this.tableUi = this.selectionUi(id);
    } else if (def?.game === 'nimzero') {
      this.tableUi = this.nimUi(id);
    } else if (def?.game === 'baccarat') {
      const ui = new BaccaratUi(
        this.myId,
        {
          bet: async (bets) => {
            const r = await this.requestTable(id, { k: 'baccarat', action: { k: 'bet', bets } });
            if (r.ok && typeof r.money === 'number') this.setMoney(r.money);
            if (!r.ok) toast(this.o.root, r.reason ?? '賭けられませんでした', 'warn', 3000);
            return r.ok;
          },
          clear: () => void this.tableOp(id, { k: 'baccarat', action: { k: 'clear' } }),
          open: (stage) => void this.tableOp(id, { k: 'baccarat', action: { k: 'open', stage } }),
          leave: () => void this.tableOp(id, { k: 'leave' }),
          money: () => this.money,
          say: (text) => this.sfx.say(text, 0.95),
        },
        (sid, o) => this.sfx.play(sid, o),
        () => this.fxLevel(),
      );
      this.tableUi = { el: ui.el, update: (v) => v.game === 'baccarat' && ui.update(v), tick: () => ui.tick(), dispose: () => ui.dispose(), bgmEnergy: () => ui.bgmEnergy() };
    } else {
      const ui = new BlackjackUi(this.myId, {
        bet: (amount) => void this.tableOp(id, { k: 'bet', amount }),
        act: (action, amount) => this.tableOp(id, { k: 'act', action, amount }),
        leave: () => void this.tableOp(id, { k: 'leave' }),
        money: () => this.money,
      }, () => this.fxLevel());
      this.tableUi = { el: ui.el, update: (v) => v.game === 'blackjack' && ui.update(v), tick: () => ui.tick() };
    }
    this.mountTableUi(id);
  }

  /** 台の画面を出す（座ったとき・観戦するとき） */
  private mountTableUi(id: string): void {
    if (!this.tableUi) return;
    const def = UG_MAP.tables.find((x) => x.id === id);
    this.el.append(this.tableUi.el);
    this.el.classList.add('ug-seated');
    // 3D の台（チンチロ・ルーレット）は画面の後ろが透けるので、歩く間の上の帯を隠す（ほかの台は不透明な画面が覆う）
    this.el.classList.toggle('ug-stage', !!this.tableUi.draw);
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

  /** SELECTION POKER の台の画面（座っていても観戦でも同じ画面。様子の me が −1 なら観戦） */
  private selectionUi(id: string): TableScreen {
    const ui = new SelectionUi(
      {
        act: async (a) => {
          const r = await this.requestTable(id, { k: 'selection', action: a });
          if (typeof r.money === 'number') this.setMoney(r.money);
          if (!r.ok) toast(this.o.root, r.reason ?? 'できませんでした', 'warn', 3000);
          return r.ok;
        },
        leave: () => void this.spLeave(id),
        close: () => this.standUp(),
        sit: () => {
          const t = UG_MAP.tables.find((x) => x.id === id);
          this.standUp();
          if (t) void this.joinTable(t);
        },
        money: () => this.money,
        history: () => this.spHistory(),
        play: (sid, o) => this.sfx.play(sid, o),
        say: (text) => this.sfx.say(text, 0.95),
      },
      () => this.fxLevel(),
    );
    return { el: ui.el, update: (v) => v.game === 'selection' && ui.update(v), tick: () => ui.tick(), dispose: () => ui.dispose(), bgmEnergy: () => ui.bgmEnergy() };
  }

  /** 観戦する: 座らずに台の画面だけを出す。手札は公開まで届かない（サーバーが送らない） */
  private watch(id: string): void {
    if (this.atTable()) return;
    const def = UG_MAP.tables.find((x) => x.id === id);
    if (def?.game !== 'selection' && def?.game !== 'nimzero') return;
    this.watching = id;
    this.sfx.play('uiConfirm', { gain: 0.8 });
    this.o.controls.releaseAll();
    this.tableUi?.el.remove();
    this.tableUi?.dispose?.();
    this.tableUi = def.game === 'nimzero' ? this.nimUi(id) : this.selectionUi(id);
    this.mountTableUi(id);
    // 観戦の人数に数えてもらう（ニム零式。閉じると外す）
    if (def.game === 'nimzero') void this.requestTable(id, { k: 'nim', action: { k: 'watch', on: true } });
  }

  // ───────────── ニム零式（2026-12-23） ─────────────

  /** ニム零式の台の画面（座っていても観戦でも同じ画面。様子の me が −1 なら観戦） */
  private nimUi(id: string): TableScreen {
    const ui = new NimUi(
      {
        act: async (a) => {
          const r = await this.requestTable(id, { k: 'nim', action: a });
          if (typeof r.money === 'number') this.setMoney(r.money);
          if (!r.ok) toast(this.o.root, r.reason ?? 'できませんでした', 'warn', 3000);
          return r.ok;
        },
        leave: () => void this.nimLeave(id),
        close: () => this.standUp(),
        sit: () => void this.nimFromWatch(id),
        money: () => this.money,
        history: async () => {
          const m = await this.nimAsk('nzhist', () => this.conn.menu('nzhist'));
          return m?.q === 'nzhist' ? (m.games satisfies NimHistory) : null;
        },
        stats: async () => {
          const m = await this.nimAsk('me', () => this.conn.menu('me'));
          return m?.q === 'me' ? m.me : null;
        },
        proof: async (round) => {
          const m = await this.nimAsk('nzproof', () => this.conn.nimProof(id, round));
          return m?.q === 'nzproof' && m.round === round ? m.proof : null;
        },
        play: (sid, o) => this.sfx.play(sid, o),
        say: (text) => this.sfx.say(text, 0.9),
      },
      () => this.fxLevel(),
    );
    return { el: ui.el, update: (v) => v.game === 'nimzero' && ui.update(v), tick: () => ui.tick(), dispose: () => ui.dispose(), bgmEnergy: () => ui.bgmEnergy() };
  }

  /** 地下のサーバーに 1 つ聞いて待つ（8 秒で諦める） */
  private nimAsk(q: 'nzhist' | 'me' | 'nzproof', send: () => void): Promise<Extract<UgServerMsg, { t: 'menu' }> | null> {
    return new Promise((resolve) => {
      const got = (m: Extract<UgServerMsg, { t: 'menu' }>) => done(m);
      const done = (m: Extract<UgServerMsg, { t: 'menu' }> | null) => {
        window.clearTimeout(timer);
        if (this.nzWait.get(q) === got) this.nzWait.delete(q);
        resolve(m);
      };
      const timer = window.setTimeout(() => done(null), 8000);
      this.nzWait.set(q, got);
      send();
    });
  }

  /** 座る・席に戻る（席に戻るのは、地下のどこにいてもできる） */
  private async nimSit(id: string): Promise<boolean> {
    const r = await this.requestTable(id, { k: 'sit' });
    if (!r.ok) {
      toast(this.o.root, r.reason ?? '座れませんでした', 'warn', 3000);
      return false;
    }
    if (this.leaving || this.exited) return true;
    if (this.watching) this.standUp();
    this.sitDown(id);
    return true;
  }

  /** 画面から座る: 途中で席を立った人は、そのまま席に戻る。ほかの人は参加の確認から */
  private async nimFromWatch(id: string): Promise<void> {
    const v = this.tables.get(id);
    if (v?.game === 'nimzero' && v.me >= 0) {
      await this.nimSit(id);
      return;
    }
    const t = UG_MAP.tables.find((x) => x.id === id);
    this.standUp();
    if (t) await this.joinTable(t);
  }

  /** ニム零式の席を立つ（対局の途中は確かめてから） */
  private async nimLeave(id: string): Promise<void> {
    const v = this.tables.get(id);
    const mid = v?.game === 'nimzero' && nzRunning(v);
    if (mid && v.game === 'nimzero') {
      const rest = NZ.rounds - v.round;
      const now = v.phase === 'result' ? '' : v.phase === 'play' && !v.seats[v.me]?.fold ? 'このラウンドは、あなたの番に自動で 1 枚ずつ出します。' : 'このラウンドは自動で FOLD します。';
      const later = rest > 0 ? `残りの ${rest} ラウンドも、参加費 ${yenStr(v.ante)} ずつを払って自動で FOLD します。` : '';
      if (!(await confirmDialog(this.o.root, '席を立ちますか？', `対局の途中です。${now}${later}対局が終わるまでに席へ戻れば、続きから打てます。`, '席を立つ', true))) return;
    }
    const r = await this.requestTable(id, { k: 'leave' });
    if (!r.ok) {
      toast(this.o.root, r.reason ?? 'できませんでした', 'warn', 3000);
      return;
    }
    if (typeof r.money === 'number') this.setMoney(r.money);
    if (this.seated === id) this.standUp();
  }

  /** 対局の途中で席を離れている間だけ、画面の上に「席に戻る」を出す（切断から戻ったときも同じ） */
  private nimAway(v: Extract<UgTableView, { game: 'nimzero' }>): void {
    const s = v.seats[v.me];
    if (!s?.leaving || !nzRunning(v)) {
      this.nzBack?.remove();
      this.nzBack = null;
      return;
    }
    const text = `ニム零式の対局中（ラウンド ${v.round}/${NZ.rounds}）。席を離れている間は自動で進みます`;
    if (!this.nzBack) {
      this.nzBack = h('div', { class: 'ug-nzback', 'data-ug-nzback': '' }, h('span', null, text), h('button', { class: 'cas-btn gold small', type: 'button', onclick: () => void this.nimSit(v.id) }, '席に戻る'));
      this.el.append(this.nzBack);
    } else this.nzBack.firstElementChild!.textContent = text;
  }

  /** SELECTION POKER の席を立つ（勝負の途中は確かめてから。手札と賭け金は最後まで残る） */
  private async spLeave(id: string): Promise<void> {
    const playing = (v: UgTableView | undefined): v is SpView => v?.game === 'selection' && spStarted(v) && v.phase !== 'result' && !!v.seats[v.me]?.inRound;
    const cur = this.tables.get(id);
    const mid = playing(cur);
    const bet = playing(cur) && cur.mode === 'store' ? '賭けた店と参加費' : '賭け金';
    if (mid && !(await confirmDialog(this.o.root, '席を立ちますか？', `勝負の途中です。${bet}は戻りません。ベット終了の扱いで最後まで勝敗に残り、勝てば会社に入ります。`, '席を立つ', true))) return;
    const r = await this.requestTable(id, { k: 'leave' });
    if (!r.ok) {
      toast(this.o.root, r.reason ?? 'できませんでした', 'warn', 3000);
      return;
    }
    if (typeof r.money === 'number') this.setMoney(r.money);
    if (mid) toast(this.o.root, '席を立ちました。この勝負の結果は、会社のお金に反映されます', 'info', 3500);
    if (this.seated === id) this.standUp();
  }

  /** この地下の SELECTION POKER の対戦履歴（答えがなければ null） */
  private spHistory(): Promise<SpGameRecord[] | null> {
    return new Promise((resolve) => {
      const done = (g: SpGameRecord[] | null) => {
        window.clearTimeout(timer);
        if (this.spHist === got) this.spHist = null;
        resolve(g);
      };
      const got = (g: SpGameRecord[]) => done(g);
      const timer = window.setTimeout(() => done(null), 8000);
      this.spHist = got;
      this.conn.menu('sphist');
    });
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
    const coin = def?.coinYen ?? SLOT.coinYen;
    const pick = await coinDialog(this.o.root, 'コインを買う', model.bet * coin, coin, this.money, `1枚 = ${yenStr(coin)}。会社のお金から買い、台のクレジットに足します。`);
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
    // ニム零式の観戦をやめる: 観戦の人数から外してもらう
    if (this.watching && !this.leaving && !this.exited && ugTable(this.watching)?.game === 'nimzero') void this.requestTable(this.watching, { k: 'nim', action: { k: 'watch', on: false } });
    this.seated = null;
    this.watching = null;
    this.tableUi?.el.remove();
    this.tableUi?.dispose?.();
    this.tableUi = null;
    this.el.classList.remove('ug-seated', 'ug-stage');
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
      } else if (!v || !stillSeated(v, this.myId)) this.standUp();
      else toast(this.o.root, 'この勝負が終わったら席を立ちます', 'info', 2500);
    }
  }

  private syncMembers(): void {
    // 描くのは同じ階の人だけ（人数は地下全体）
    this.scene.syncMembers(
      [...this.members.values()].filter((m) => ugLevelOf(m) === this.level),
      this.myId,
    );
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
    if (this.lounge !== null) {
      void this.standLounge();
      return;
    }
    const t = this.focus;
    if (!t || this.leaving || !this.welcomed) return;
    switch (t.kind) {
      case 'lounge':
        void this.sitLounge(t.seat!);
        return;
      case 'elevator':
        this.leave();
        return;
      case 'table':
        void this.joinTable(t.table!);
        return;
      case 'merchant':
        if (t.guest === 'broker') this.scene.vip.guestSay(t.id, '……VIP の旦那には、上の階と同じ品を同じ値で。ここなら人目もない', 'nod');
        this.openShop();
        return;
      case 'detective':
        this.openIntel(t.id);
        return;
      case 'demon':
        this.openSabotage(t.id);
        return;
      case 'work': {
        const x = this.scene.showcase.list[t.show!];
        this.sfx.play('uiOpen');
        if (x) this.openBar(1, x);
        return;
      }
      case 'bartender':
        this.sfx.playAt('glass', UG_MAP.bar.center, this.ear(), { gain: 1.2 });
        this.openBar(t.level);
        return;
      case 'npc':
        this.sfx.play('uiOpen');
        if (t.guest && t.guest !== 'detective' && t.guest !== 'broker' && t.guest !== 'demon') {
          // VIP の客: 話しかけるたびに次の話題。頭の上に吹き出し、うなずく・手を振る
          const n = this.guestTalk[t.guest] ?? 0;
          this.guestTalk[t.guest] = n + 1;
          const line = vipGuestLine(t.guest, n);
          this.scene.vip.guestSay(t.id, line, n % 2 === 0 ? 'nod' : 'talk');
          toast(this.o.root, `${t.name}「${line}」`, 'info', 4200);
          return;
        }
        toast(this.o.root, t.say ?? '', 'info', 4200);
        return;
      case 'gate':
        void this.useGate(t.gate!, false);
        return;
      case 'player':
        void this.askTrade(t.pid!, t.name);
        return;
    }
  }

  // ───────────── 階を移る扉（統合カジノ 2026-12-11） ─────────────

  private requestGate(g: UgGateDef, pay: boolean): Promise<Extract<UgServerMsg, { t: 'res' }>> {
    const rid = `g${Date.now().toString(36)}${(++this.ridSeq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(rid);
        resolve({ t: 'res', rid, ok: false, reason: '応答がありません。通信を確かめてください' });
      }, 10_000);
      this.pending.set(rid, (r) => {
        window.clearTimeout(timer);
        resolve(r);
      });
      this.conn.gate(rid, g.id, pay);
    });
  }

  /**
   * 扉を使う: 扉が開き、暗くなる間にサーバーが条件を確かめて位置を移す。通れなければ扉を閉め、条件（今の総資産）を出す。
   * VIP の今日の入場料がまだなら、払うかを確かめてからもう一度頼む
   */
  private async useGate(g: UgGateDef, pay: boolean): Promise<void> {
    if (this.traveling || this.leaving || this.exited) return;
    this.traveling = true;
    this.travelPos = null;
    this.o.controls.releaseAll();
    this.gestPanel.hidden = true;
    const started = performance.now();
    this.scene.doors[g.id] = true;
    this.sfx.play('door', { gain: 0.8 });
    this.fadeTarget = 1;
    const r = await this.requestGate(g, pay);
    if (r.gate && g.need) this.gateInfo[g.need] = r.gate;
    this.cardFor = null;
    if (!r.ok) {
      this.scene.doors[g.id] = false;
      this.fadeTarget = 0;
      this.traveling = false;
      // サーバーが位置を移していた（応答が遅れたなど）なら、そのまま入れる
      if (this.travelPos) this.applyTravelPos();
      if (r.gate?.code === 'fee' && g.need === 'vip') {
        const ok = await confirmDialog(
          this.o.root,
          '👑 VIP HIGH ROLLER',
          `本日の入場料 ${yen(GRAND.vipFee)} をお支払いください。日本時間の今日のうちは出入り自由です（返金はありません）。\nあなたの総資産: ${yen(r.gate.value)}`,
          '払って入る',
        );
        if (ok) await this.useGate(g, true);
        return;
      }
      this.sfx.play('uiTick');
      // 隠しエレベーター: 総資産が足りないときは条件を出さない（オーナーの指示 2026-12-11）
      toast(this.o.root, g.id === 'liftB1' && r.gate?.code === 'assets' ? '乗る権利がないようだ…' : (r.reason ?? '通れませんでした'), 'warn', 4500);
      return;
    }
    if (typeof r.money === 'number') this.setMoney(r.money);
    // 暗くなるまで待つ（少なくとも 0.75 秒）
    const wait = Math.max(0, 750 - (performance.now() - started));
    await new Promise((res) => window.setTimeout(res, wait));
    if (this.exited) return;
    this.scene.doors[g.id] = false;
    this.applyTravelPos();
    this.o.controls.yaw = g.yaw;
    this.o.controls.pitch = 0;
    // 着いた側の扉が開いてから明るくなる
    const arrive = ARRIVE_DOOR[g.id];
    this.scene.doors[arrive] = true;
    window.setTimeout(() => (this.scene.doors[arrive] = false), 2600);
    this.sfx.play(g.id === 'liftB1' || g.id === 'liftB2' ? 'elevDing' : 'door', { gain: 0.8 });
    this.fadeTarget = 0;
    this.traveling = false;
    if (g.id === 'liftB1') toast(this.o.root, '♛ 地下2階 JIRO GRAND CASINO へようこそ', 'good', 3200);
    else if (g.id === 'vipIn') toast(this.o.root, r.gate?.paidToday && pay ? `👑 VIP HIGH ROLLER へようこそ（本日の入場料 ${yen(GRAND.vipFee)} をお支払いいただきました）` : '👑 VIP HIGH ROLLER へようこそ', 'good', 3600);
  }

  /** サーバーが移した位置を入れる（暗転の間に届いていれば） */
  private applyTravelPos(): void {
    const p = this.travelPos;
    this.travelPos = null;
    if (!p) return;
    this.pos = { x: p.x, z: p.z };
    this.conn.corrected(p.x, p.z);
  }

  /** 扉の案内（条件と、最後に確かめた総資産） */
  private gateCard(g: UgGateDef): { title: string; lines: string[]; note: string } {
    const info = g.need ? this.gateInfo[g.need] : undefined;
    const mine = info ? [`あなたの総資産 ${yen(info.value)}${info.value < info.need ? `（あと ${yen(info.need - info.value)}）` : ''}`] : [];
    switch (g.id) {
      case 'liftB1':
        // 隠しエレベーターは案内を出さない（secret）
        return { title: '', lines: [], note: '' };
      case 'vipIn':
        return {
          title: '👑 VIP HIGH ROLLER',
          lines: [`総資産 ${yen(GRAND.vipMinAssets)} 以上の方専用`, `入場料 ${yen(GRAND.vipFee)}（日本時間の1日ごと・その日のうちは出入り自由・返金なし）`, ...mine],
          note: info?.paidToday ? '本日の入場料はお支払い済みです' : '「入る」で総資産を確かめ、入場料をお支払いいただきます',
        };
      case 'liftB2':
        return { title: '🛗 エレベーター', lines: ['地下1階（闇取引所）へ戻ります'], note: '地上へは、地下1階のエレベーターから戻れます' };
      case 'vipOut':
        return { title: '🚪 高級カジノへ戻る', lines: ['今日のうちは、入場料を払わずにまた入れます'], note: '' };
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
    c.enabled = this.welcomed && !this.leaving && !this.traveling && !this.shop && !this.intel && !this.sabotage && !this.bar && !this.craft && !this.trade?.ui && !this.isDown();
    c.update();
    this.updateDrunk(dt);
    let moving = false;
    // 席を立った・台にめり込んだ: いちばん近い歩ける所へ出す（椅子にめり込んで動けなくなっていた。オーナーの指摘 2026-12-02）
    if (!this.atTable() && this.lounge === null && this.welcomed) {
      const out = ugEscape(this.pos, BALANCE.player.radius);
      if (out !== this.pos) this.pos = out;
    }
    // ラウンジのソファに座っている間: 歩こうとしたら立つ（統合カジノ G9）
    if (this.lounge !== null && c.enabled && (Math.abs(c.forward) > 0.2 || Math.abs(c.strafe) > 0.2)) void this.standLounge();
    // 席に座っている間は歩かない（見回すのはできる）
    if (c.enabled && !this.atTable() && this.lounge === null) {
      const speed = BALANCE.player.walkSpeed;
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      const rx = -Math.cos(c.yaw);
      const rz = Math.sin(c.yaw);
      let dx = (fx * c.forward + rx * c.strafe) * speed * dt;
      let dz = (fz * c.forward + rz * c.strafe) * speed * dt;
      // 酔うと千鳥足（まっすぐ歩けない・向きも流れる）
      if (this.drunk.power > 0.02) {
        const w = stagger(this.drunk.power, t, dx, dz);
        dx = w.dx;
        dz = w.dz;
        c.yaw += w.turn * dt;
      }
      if (Math.abs(dx) + Math.abs(dz) > 1e-5) {
        moving = true;
        this.pos = ugMove(this.pos, dx, dz, BALANCE.player.radius);
      }
    }
    if (this.welcomed && !this.leaving && !this.traveling) this.conn.updatePos(dt, this.pos.x, this.pos.z, c.yaw, moving);
    this.updateLevel();
    if (this.doorTimer > 0) {
      this.doorTimer -= dt;
      if (this.doorTimer <= 0) this.scene.elevatorOpen = false;
    }
    this.scene.setCamera(this.pos.x, this.pos.z, c.yaw, c.pitch, moving, dt, this.seated ? EYE_SEAT : this.lounge !== null ? EYE_SOFA : undefined);
    this.gestBtn.hidden = this.lounge !== null || this.isDown();
    this.tableUi?.tick();
    this.updateBgm(dt, t);
    if (this.welcomed && !this.leaving && !this.exited) {
      this.amb.update(dt, this.ear(), !!this.atTable());
      this.sfx.warm();
    }
    this.scene.update(t, dt);
    // チンチロの台に座っている間は、地下の部屋の代わりに座卓と丼を描く
    if (this.tableUi?.draw) this.tableUi.draw(dt);
    else if (this.craft) this.craft.draw(dt, (st) => this.scene.renderOther(() => st.render(), dt));
    else this.scene.render(dt);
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

  /** 階・場所が変わったら、描く階と上の見出しを変える */
  private updateLevel(): void {
    const lv = ugLevelOf(this.pos);
    if (lv !== this.level) {
      this.level = lv;
      this.scene.setLevel(lv);
      this.menu.levelChanged();
      this.syncMembers();
    }
    const area = ugAreaAt(this.pos);
    if (area && area !== this.area) {
      this.area = area;
      const tag = area === 'vip' ? 'vip' : lv === 2 ? 'grand' : 'b1';
      this.el.dataset.ugLevel = tag;
      this.titleEl.textContent = `${tag === 'vip' ? '👑 VIP HIGH ROLLER' : tag === 'grand' ? '♛ 地下2階 GRAND CASINO' : '🥃 地下'} · ${this.o.companyName}`;
    }
  }

  private updateFocus(): void {
    const eye: [number, number, number] = [this.pos.x, EYE, this.pos.z];
    const dir = this.scene.viewDir();
    let best: UgTarget | null = null;
    let bestD = Infinity;
    for (const tg of this.targets) {
      if (tg.level !== this.level) continue;
      if (tg.show !== undefined) {
        const x = this.scene.showcase.list[tg.show];
        if (!x) continue;
        tg.name = x.w.name;
      }
      const d = rayBox(eye, dir, tg.box);
      if (d < bestD && d < 6) {
        bestD = d;
        best = tg;
      }
    }
    // ほかのプレイヤー（近くにいる人。取引）
    for (const mm of this.members.values()) {
      if (mm.pid === this.myId || ugLevelOf(mm) !== this.level) continue;
      const box: Box = { id: mm.pid, min: [mm.x - 0.3, 0, mm.z - 0.3], max: [mm.x + 0.3, 1.8, mm.z + 0.3] };
      const d = rayBox(eye, dir, box);
      if (d < bestD && d < 6) {
        bestD = d;
        best = { id: `player:${mm.pid}`, kind: 'player', name: mm.name, box, reach: 1.8, pid: mm.pid, level: this.level };
      }
    }
    // 視線が当たっていなくても、台のすぐそばなら台を選ぶ（スマホで狙いやすく）
    if (!best) {
      for (const tg of this.targets) {
        if (tg.kind !== 'table' || tg.level !== this.level) continue;
        if (distToBox(this.pos, tg.box) < 0.7) best = tg;
      }
    }
    const inReach = !!best && distToBox(this.pos, best.box) <= best.reach && !this.atTable() && this.lounge === null && !this.traveling && !this.isDown();
    this.focus = inReach ? best : null;
    const shown = best && !best.secret ? best : null;
    this.crosshair.hidden = this.focusLabel.hidden = this.isDown();
    this.crosshair.className = `crosshair${shown ? (inReach ? ' active' : ' far') : ''}`;
    this.focusLabel.textContent = shown ? shown.name : '';
    const f = this.focus;
    if (this.lounge !== null && !this.leaving) {
      // ラウンジに座っている間は「立つ」だけ
      this.actBtn.hidden = false;
      this.actBtn.replaceChildren(h('span', { class: 'act-icon' }, '🚶'), h('span', { class: 'act-label' }, '立つ'));
      this.actBtn.setAttribute('aria-label', '立つ');
      this.actBtn.dataset.ugLounge = String(this.lounge);
    } else if (!f || this.leaving) {
      delete this.actBtn.dataset.ugLounge;
      this.actBtn.hidden = true;
    } else {
      delete this.actBtn.dataset.ugLounge;
      this.actBtn.hidden = false;
      const [icon, label] =
        f.kind === 'elevator'
          ? ['🛗', '地上へ']
          : f.kind === 'gate'
            ? GATE_ACT[f.gate!.id]
            : f.kind === 'table'
              ? ['🎲', '参加']
              : f.kind === 'merchant'
                ? ['💼', '取引']
                : f.kind === 'player'
                  ? ['🤝', '取引を申し込む']
                  : f.kind === 'npc' || f.kind === 'detective' || f.kind === 'demon'
                    ? ['💬', '話す']
                    : f.kind === 'lounge'
                      ? ['🛋️', '座る']
                      : f.kind === 'work'
                        ? ['🍸', '見る']
                      : ['🥃', '話す'];
      this.actBtn.replaceChildren(h('span', { class: 'act-icon' }, icon), h('span', { class: 'act-label' }, label));
      this.actBtn.setAttribute('aria-label', label);
    }
    // 扉の案内（条件）
    const gt = f?.kind === 'gate' && !f.secret ? f.gate! : null;
    if (gt) {
      if (this.cardFor !== `gate:${gt.id}`) {
        this.cardFor = `gate:${gt.id}`;
        const info = this.gateCard(gt);
        this.card.replaceChildren(
          h('div', { class: 'ug-card-title' }, info.title),
          ...info.lines.map((l) => h('div', { class: 'ug-card-line' }, l)),
          ...(info.note ? [h('div', { class: 'ug-card-note' }, info.note)] : []),
        );
        this.card.dataset.ugGateCard = gt.id;
        this.card.hidden = false;
      }
      return;
    }
    delete this.card.dataset.ugGateCard;
    // バーの展示の案内
    const work = f?.kind === 'work' ? this.scene.showcase.list[f.show!] : undefined;
    if (work) {
      const key = `work:${work.w.id}:${work.w.st?.[1] ?? 0}`;
      if (this.cardFor !== key) {
        this.cardFor = key;
        this.card.replaceChildren(
          h('div', { class: 'ug-card-title' }, work.w.name),
          h('div', { class: 'ug-card-seats' }, `${showNote(work)} ・ ${work.w.by}`),
          h('div', { class: 'ug-card-line ug-card-rank' }, rankBadge(work.w.s), h('b', null, `${scoreText(work.w.s)}点`), h('span', null, starLine(work.w))),
          h('div', { class: 'ug-card-line' }, partsLine(work.w.parts)),
          h('div', { class: 'ug-card-note' }, `「見る」から 1 杯 ${yenStr(BAR.price)} で頼めます`),
        );
        this.card.hidden = false;
      }
      return;
    }
    // 台の案内
    const tbl = f?.kind === 'table' ? f.table! : null;
    if (!tbl) {
      this.card.hidden = true;
      this.cardFor = null;
    } else if (this.cardFor !== tbl.id) {
      this.cardFor = tbl.id;
      if (tbl.game === 'selection') this.bgm.prepare('gambit');
      if (tbl.game === 'nimzero') this.bgm.prepare('nim');
      const info = tableInfo(tbl);
      this.card.replaceChildren(
        h('div', { class: 'ug-card-title' }, info.title),
        h('div', { class: 'ug-card-seats' }, `参加 ${seatsOf(this.tables.get(tbl.id)).filter((x) => x).length} / ${tbl.seats.length} 人`),
        ...info.lines.map((l) => h('div', { class: 'ug-card-line' }, l)),
        h('div', { class: 'ug-card-note' }, tbl.game === 'holdem' ? '「参加」で持ち込みの額を決めて座ります' : tbl.game === 'mahjong' ? `「参加」で預かり金 ${yenStr((tbl.mjRate ?? 1000) * 100)} を預けて座ります` : tbl.game === 'slot' ? '「参加」でコインを買って座ります（立つときに精算）' : tbl.game === 'chinchiro' ? '「参加」で座り、勝負ごとに賭けます（負けの残りが払えなければツケ）' : tbl.game === 'roulette' ? '「参加」で座り、盤にチップを置いて賭けます（賭けたときに払う）' : tbl.game === 'baccarat' ? '「参加」で座り、プレイヤー・バンカー・タイに賭けます（賭けた側のカードは自分で絞る）' : tbl.game === 'sicbo' ? '「参加」で座り、盤にチップを置いて 3 つのサイコロの出目に賭けます（賭けたときに払う）' : tbl.game === 'craps' ? '「参加」で座り、盤にチップを置いて賭けます。シューターの番は画面をはじいて投げます' : tbl.game === 'pitfall' ? '「参加」で賭け金を払って座ります（相手が待っていればその額。勝てば 2 人分）' : tbl.game === 'selection' ? '「参加」で、座る・観戦するを選びます（最初の人が賭けるものを決める）' : tbl.game === 'nimzero' ? '「参加」で、座る・観戦するを選びます（4 人そろうと始まります）' : '「参加」で席に座ります'),
      );
      this.card.hidden = false;
    }
  }

  // ───────────── 地下のバー（docs/BAR_PLAN.md。2026-12-24） ─────────────

  /** 届いた時刻を付ける（酔い・倒れている残りの秒数を、画面の時計で減らすため） */
  private stamped(v: UgMemberView): UgMemberView & { rx: number } {
    return { ...v, rx: performance.now() / 1000 };
  }

  /** 自分の様子が届いた: 酔い・倒れている残り・手のグラス */
  private mine(): void {
    const v = this.members.get(this.myId) as (UgMemberView & { rx?: number }) | undefined;
    if (!v) return;
    this.drunk.set(v.dk, v.dn, v.rx ?? performance.now() / 1000);
    this.glass = v.gl ? { look: v.gl[0], left: v.gl[1] } : null;
  }

  private isDown(): boolean {
    return this.drunk.downSec(performance.now() / 1000) > 0;
  }

  /** 制作の工程は、作品を残すまで少し長く待つ */
  private requestBar(op: BarOp, ms = op.k === 'step' ? 25_000 : 10_000): Promise<Extract<UgServerMsg, { t: 'res' }>> {
    const rid = `d${Date.now().toString(36)}${(++this.ridSeq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(rid);
        resolve({ t: 'res', rid, ok: false, reason: '応答がありません。通信を確かめてください' });
      }, ms);
      this.pending.set(rid, (r) => {
        window.clearTimeout(timer);
        // 作品が増えた・減った・★ が付いた: 覚えておいた答えを捨てる
        if (r.ok && (r.bar?.work || op.k === 'drop' || op.k === 'star' || op.k === 'buy')) this.barSeen.clear();
        if (r.ok && r.bar?.work) this.showAt = -Infinity;
        resolve(r);
      });
      this.conn.bar(rid, op);
    });
  }

  /** バーの作品・展示・順位の問い合わせ（答えが来なければ null） */
  private barWait = new Map<BarAsk, ((a: BarAnswer | null) => void)[]>();
  /** 同じ問い合わせは 1 分、前の答えを使う（通信と D1 の読み取りを減らす） */
  private barSeen = new Map<BarAsk, { at: number; a: BarAnswer }>();
  private askBar(v: BarAsk): Promise<BarAnswer | null> {
    const had = this.barSeen.get(v);
    if (had && performance.now() - had.at < 60_000) return Promise.resolve(had.a);
    return new Promise((resolve) => {
      const l = this.barWait.get(v);
      if (l) l.push(resolve);
      else {
        this.barWait.set(v, [resolve]);
        this.conn.barAsk(v);
      }
      window.setTimeout(() => {
        if (this.barWait.get(v)?.includes(resolve)) this.onBarAnswer(v, null);
      }, 10_000);
    });
  }

  private onBarAnswer(v: BarAsk, a: BarAnswer | null): void {
    const l = this.barWait.get(v) ?? [];
    this.barWait.delete(v);
    // 取り分の知らせは 1 回だけ（覚えておいた答えには残さない）
    if (a) this.barSeen.set(v, { at: performance.now(), a: a.v === 'inv' ? { ...a, paid: undefined } : a });
    if (a?.v === 'show') this.scene.showcase.setItems(a.items);
    for (const f of l) f(a);
  }

  /** バーテンダーに話しかける: 注文の画面を開く */
  private openBar(level: UgLevel, look?: BarShowItem): void {
    if (this.bar || this.craft || this.isDown()) return;
    this.closeRate();
    this.o.controls.releaseAll();
    const ui: BarUi = new BarUi(
      level === 2 ? 'GRAND BAR' : '地下のバー',
      {
        send: (op) => this.requestBar(op),
        money: () => this.money,
        drunk: () => {
          const now = performance.now() / 1000;
          return { level: this.drunk.level(now), soberSec: this.drunk.soberSec(now) };
        },
        holding: () => this.glass?.left ?? 0,
        onMix: (sec) => {
          this.mixing = true;
          this.scene.mixDrink(level, sec);
          this.sfx.play('ice', { gain: 1.4 });
          this.sfx.play('brShake', { delay: 0.3 });
        },
        onServe: () => {
          this.sfx.play('pour', { gain: 1.2 });
          this.sfx.play('brServe', { delay: 0.5 });
        },
        photo: (look, w) => drinkPortrait(this.o.renderer, look, w),
        root: this.o.root,
        ask: (v) => this.askBar(v),
        onCraft: (v) => this.openCraft(v),
        onBuy: (w) => (this.rate = { w, seen: false }),
        sfx: (k) => this.sfx.play(k === 'cash' ? 'cash' : k === 'glass' ? 'glass' : k === 'tick' ? 'uiTick' : 'uiOpen'),
        look,
      },
      () => {
        this.mixing = false;
        if (this.bar === ui) this.bar = null;
      },
    );
    this.bar = ui;
    this.el.append(ui.el);
  }

  /** 自分で作る: 一人称の制作の画面 */
  private openCraft(v: CraftView): void {
    if (this.craft) return;
    this.bar?.close();
    this.closeRate();
    this.o.controls.releaseAll();
    this.gestPanel.hidden = true;
    if (this.bgmPanel) this.toggleBgmPanel();
    const ui = new CraftUi(
      new CraftStage(this.o.renderer),
      v,
      {
        send: (st) => this.requestBar({ k: 'step', st }),
        quit: () => this.requestBar({ k: 'quit' }),
        taste: async (id) => {
          const r = await this.requestBar({ k: 'taste', id });
          if (r.ok) {
            this.sfx.play('pour', { gain: 1.2 });
            this.sfx.play('brServe', { delay: 0.4 });
          }
          return r;
        },
        photo: (look, w) => drinkPortrait(this.o.renderer, look, w),
        garnish: (id, w) => garnishPortrait(this.o.renderer, id, w),
        sfx: (id, gain) => this.sfx.play(id, gain === undefined ? {} : { gain }),
        root: this.o.root,
      },
      (again) => {
        if (this.craft !== ui) return;
        this.craft = null;
        this.el.classList.remove('ug-seated', 'ug-stage', 'ug-crafting');
        if (again) this.openBar(this.level, undefined);
        if (again) this.bar?.openCraft();
      },
    );
    this.craft = ui;
    this.el.classList.add('ug-seated', 'ug-stage', 'ug-crafting');
    this.el.append(ui.el);
    ui.mounted();
  }

  // ── 他人の作品の評価（★）: 飲み終えたら聞く。答えなくてもよい ──

  private updateRate(down: boolean): void {
    const r = this.rate;
    if (!r) return;
    if (this.glass) {
      r.seen = true;
      return;
    }
    if (!r.seen || down || this.bar || this.craft || this.mixing || this.rateEl) return;
    const w = r.w;
    this.rate = null;
    const send = async (n: number) => {
      this.closeRate();
      const a = await this.requestBar({ k: 'star', id: w.id, n });
      toast(this.o.root, a.ok ? `「${w.name}」に ★${n} を付けました` : (a.reason ?? '評価できませんでした'), a.ok ? 'good' : 'warn', 2600);
    };
    this.rateEl = h(
      'div',
      { class: 'ug-rate', 'data-ug-rate': w.id },
      h('b', null, `「${w.name}」は いかがでしたか`),
      h('span', null, [1, 2, 3, 4, 5].map((n) => h('button', { type: 'button', 'data-ug-star': String(n), 'aria-label': `★${n}`, onmouseenter: () => this.paintRate(n), onclick: () => void send(n) }, '★'))),
      h('button', { class: 'x', type: 'button', 'aria-label': '評価しない', onclick: () => this.closeRate() }, '✕'),
    );
    this.el.append(this.rateEl);
    const el = this.rateEl;
    window.setTimeout(() => this.rateEl === el && this.closeRate(), 30_000);
  }
  private paintRate(n: number): void {
    this.rateEl?.querySelectorAll('[data-ug-star]').forEach((b, i) => b.classList.toggle('on', i < n));
  }
  private closeRate(): void {
    this.rateEl?.remove();
    this.rateEl = null;
  }

  /** バーのそばに来たら、展示の作品を 1 度だけ読む（10 分ごと） */
  private updateShow(): void {
    if (!this.welcomed || this.leaving || this.level !== 1 || this.craft) return;
    const c = UG_MAP.bar.center;
    if (Math.hypot(this.pos.x - c.x, this.pos.z - c.z) > 9) return;
    const now = performance.now();
    if (now - this.showAt < 10 * 60_000) return;
    this.showAt = now;
    // 読めなかったら 1 分後にもう一度
    void this.askBar('show').then((a) => {
      if (!a) this.showAt = now - 9 * 60_000;
    });
  }

  /** 1 口飲む・飲み干す */
  private async sip(all: boolean): Promise<void> {
    if (this.sipping || this.isDown()) return;
    this.sipping = true;
    const lounge = !this.glass;
    this.scene.sip();
    this.sfx.play('brSip', { delay: 0.35 });
    if (all) this.sfx.play('brSip', { delay: 0.95 });
    const r = await this.requestBar({ k: 'sip', ...(all ? { all: true } : {}) });
    if (!r.ok) toast(this.o.root, r.reason ?? '飲めませんでした', 'warn', 2500);
    else if (lounge) {
      const left = r.bar?.left ?? 0;
      this.champ = { left, next: left > 0 ? 0 : performance.now() / 1000 + BAR.champRefillMs / 1000 };
    }
    // 飲む動きが終わるまでは次を飲めない（一気に何口も押せないように）
    window.setTimeout(() => (this.sipping = false), 1200);
  }

  private async putGlass(): Promise<void> {
    if (this.sipping) return;
    this.sipping = true;
    this.sfx.play('cup');
    await this.requestBar({ k: 'put' });
    this.sipping = false;
  }

  /** 毎フレーム: 酔いの強さ・手のグラス・飲むボタン・倒れている間の画面・しゃっくり・音のこもり */
  private updateDrunk(dt: number): void {
    const now = performance.now() / 1000;
    const d = this.drunk;
    d.update(now, dt);
    const down = d.downSec(now);
    if (down > 0 && !this.wasDown) {
      this.wasDown = true;
      this.sfx.play('brThud', { delay: 0.55 });
      this.o.controls.releaseAll();
      this.gestPanel.hidden = true;
      this.bar?.close();
      this.shop?.remove();
      this.shop = null;
    } else if (down <= 0 && this.wasDown) {
      this.wasDown = false;
      toast(this.o.root, '……目が覚めた。まだ頭がくらくらする', 'info', 3500);
    }
    const s = this.scene.drunk;
    s.power = d.power;
    s.down = d.down;
    s.lid = d.lid;
    s.falling = down > 0;
    // 一人称のグラス: バーの酒、なければラウンジのシャンパン
    const fl = this.lounge !== null && this.scene.vip.hasFlute(this.myId);
    if (fl && this.champ.left <= 0 && this.champ.next > 0 && now >= this.champ.next) {
      this.champ = { left: BAR.sips, next: 0 };
      this.sfx.play('glass');
      toast(this.o.root, '🥂 ウェイター「新しいグラスをお持ちしました」', 'good', 2600);
    }
    const g = this.glass && !this.mixing ? this.glass : fl ? { look: CHAMP_LOOK, left: this.champ.left } : null;
    this.scene.setGlass(g);
    this.renderGlassBar(g, fl && !this.glass, down > 0, now);
    this.updateRate(down > 0);
    this.updateShow();
    // 上の帯: 酔い具合と、しらふに戻るまで
    const lv = d.level(now);
    const st = drunkStage(lv);
    const text = st === 'sober' ? '' : `${DRUNK_STAGE[st].icon} ${DRUNK_STAGE[st].name} ${minSec(d.soberSec(now))}`;
    if (text !== this.drunkText) {
      this.drunkText = text;
      this.drunkEl.hidden = text === '';
      this.drunkEl.textContent = text;
      this.drunkEl.dataset.stage = st;
    }
    // 倒れている間
    this.downEl.hidden = down <= 0;
    if (down > 0) {
      const left = `${Math.ceil(down)}`;
      if (this.downEl.dataset.left !== left) {
        this.downEl.dataset.left = left;
        this.downEl.replaceChildren(h('b', null, '💤 酔いつぶれてしまった'), h('span', null, `起き上がるまで あと${left}秒`));
      }
    }
    // しゃっくり（酔いが回ってから、ときどき）
    if (d.power > 0.3 && down <= 0 && this.welcomed && !this.leaving) {
      if (this.hicAt === 0) this.hicAt = now + 6 + Math.random() * 10;
      else if (now >= this.hicAt) {
        this.hicAt = now + (14 - 7 * Math.min(1, d.power)) * (0.6 + Math.random() * 0.9);
        this.scene.hiccup();
        this.sfx.play('brHic', { gain: 0.5 + 0.4 * Math.min(1, d.power) });
      }
    } else this.hicAt = 0;
    // 酔うほど音楽がこもり、倒れると遠くに聞こえる
    this.bgm.setMuffle(Math.max(0, (d.power - 0.45) * 0.55) * (1 - d.down) + 0.92 * d.down);
    // 賭けの画面は少し揺れるだけ（読み違えないように。設定の演出「なし」では揺らさない）
    const ui = this.tableUi?.el;
    if (ui) {
      const k = this.fxLevel() === 'off' ? 0 : Math.min(1, d.power) * this.scene.motion;
      if (k > 0.02) ui.style.transform = `translate(${(sway(now * 0.9, 2) * 5 * k).toFixed(1)}px, ${(sway(now * 0.7, 9) * 4 * k).toFixed(1)}px) rotate(${(sway(now * 0.6, 4) * 0.45 * k).toFixed(2)}deg) scale(${(1 + 0.012 * k).toFixed(4)})`;
      else if (ui.style.transform) ui.style.transform = '';
    }
  }

  /** 「飲む・飲み干す・置く」のボタン（様子が変わったときだけ作り直す） */
  private renderGlassBar(g: { look: string; left: number } | null, champ: boolean, down: boolean, now: number): void {
    const wait = champ && this.champ.left <= 0 ? Math.max(0, Math.ceil(this.champ.next - now)) : 0;
    const show = !!g && !down && !this.leaving && !this.traveling && !this.bar && !this.craft && !this.atTable() && this.gestPanel.hidden;
    const key = show ? `${champ ? 'c' : 'g'}:${g!.left}:${wait}` : '';
    if (key === this.glassKey) return;
    this.glassKey = key;
    this.glassBar.hidden = !show;
    if (!show) return;
    if (g!.left <= 0) {
      this.glassBar.replaceChildren(h('span', { class: 'ug-glass-wait' }, `🥂 次のグラスまで ${wait}秒`));
      return;
    }
    const btn = (icon: string, label: string, act: () => void, id: string) => {
      const b = h('button', { class: 'act ug-glass-btn', type: 'button', 'data-ug-sip': id, 'aria-label': label }, h('span', { class: 'act-icon' }, icon), h('span', { class: 'act-label' }, label));
      b.addEventListener('click', act);
      return b;
    };
    this.glassBar.replaceChildren(
      ...(champ ? [] : [btn('🫳', '置く', () => void this.putGlass(), 'put')]),
      ...(g!.left > 1 ? [btn('🍻', '飲み干す', () => void this.sip(true), 'all')] : []),
      btn(champ ? '🥂' : '🍸', `飲む ${g!.left}/${BAR.sips}`, () => void this.sip(false), 'one'),
    );
  }

  // ───────────── VIP の探偵（統合修正 v2.0 VIP-001〜003） ─────────────

  private requestIntel(op: IntelOp): Promise<Extract<UgServerMsg, { t: 'res' }>> {
    const rid = `i${Date.now().toString(36)}${(++this.ridSeq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(rid);
        resolve({ t: 'res', rid, ok: false, reason: '応答がありません。通信を確かめてください（頼めていれば、もう一度話しかけると報告書に出ます）' });
      }, 10_000);
      this.pending.set(rid, (r) => {
        window.clearTimeout(timer);
        resolve(r);
      });
      this.conn.intel(rid, op);
    });
  }

  /** 探偵（客に紛れた紳士）に話しかける: 依頼の画面を開く。お金・報告・秘匿はサーバーが決める */
  private openIntel(id: string): void {
    if (this.intel) return;
    this.o.controls.releaseAll();
    this.sfx.play('uiOpen');
    this.scene.vip.guestSay(id, '……どうぞ、お掛けにならずに。話は小声で', 'nod');
    const ui: IntelUi = new IntelUi(
      this.o.root,
      { send: (op) => this.requestIntel(op), sfx: (k) => this.sfx.play(k === 'cash' ? 'cash' : k === 'paper' ? 'page' : 'uiOpen') },
      () => {
        if (this.intel === ui) this.intel = null;
      },
    );
    this.intel = ui;
    this.el.append(ui.el);
    void ui.load();
  }

  // ───────────── VIP の緑色の魔人（統合修正 v2.0 VIP-005・006） ─────────────

  private requestSabotage(op: SabotageOp): Promise<Extract<UgServerMsg, { t: 'res' }>> {
    const rid = `s${Date.now().toString(36)}${(++this.ridSeq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(rid);
        resolve({ t: 'res', rid, ok: false, reason: '応答がありません。通信を確かめてください（頼めていれば、もう一度話しかけると依頼の記録に出ます）' });
      }, 10_000);
      this.pending.set(rid, (r) => {
        window.clearTimeout(timer);
        resolve(r);
      });
      this.conn.sabotage(rid, op);
    });
  }

  /** 緑色の魔人（ローブ姿の客）に話しかける: 依頼の画面を開く。お金・成功・実行はサーバーが決める */
  private openSabotage(id: string): void {
    if (this.sabotage) return;
    this.o.controls.releaseAll();
    this.sfx.play('uiOpen');
    this.sfx.play('dmChuckle', { delay: 0.15 });
    this.scene.vip.guestSay(id, '……ククク。誰を泣かせたい？', 'nod');
    const ui: SabotageUi = new SabotageUi(
      this.o.root,
      { send: (op) => this.requestSabotage(op), sfx: (k) => this.sfx.play(k === 'cash' ? 'cash' : k === 'laugh' ? 'dmLaugh' : 'uiOpen') },
      () => {
        if (this.sabotage === ui) this.sabotage = null;
      },
    );
    this.sabotage = ui;
    this.el.append(ui.el);
    void ui.load();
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
      case 'super':
        return `保管庫に ${a.superNukes ?? 0}発`;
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
      const ok = await confirmDialog(this.o.root, '闇取引所で買う', `${it.name}${qty > 1 ? `を${qty}${it.kind === 'ammo' || it.kind === 'missile' || it.kind === 'super' ? '発' : '個'}` : 'を'} ${yenStr(total)}で買います。買った物は地上の保管庫（エレベーターの横）に入ります。`, '買う', true);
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

  /** 部屋のシックボーの台の音（座っていない人。シェーカーが震え始めた・止まった） */
  private sicboAmbient(id: string, kind: 'shake' | 'settled'): void {
    if (!this.welcomed || this.leaving || this.seated === id) return;
    const def = UG_MAP.tables.find((x) => x.id === id);
    if (!def) return;
    const at = { ...this.ear() };
    const o = { ambient: true, maxDist: 12 };
    if (kind === 'shake') {
      this.sfx.playAt('sbMotor', def.pos, at, { ...o, gain: 0.7 });
      for (let i = 0; i < 9; i++) this.sfx.playAt('sbGlass', def.pos, at, { ...o, delay: 0.1 + i * 0.22 + Math.random() * 0.12, gain: 0.25 + Math.random() * 0.3 });
    } else this.sfx.playAt('sbLamp', def.pos, at, { ...o, gain: 0.6 });
  }

  /** 部屋のクラップスの台の音（座っていない人。投げた・奥の壁に当たった・止まった） */
  private crapsAmbient(id: string, kind: 'release' | 'wall' | 'settled'): void {
    if (!this.welcomed || this.leaving || this.seated === id) return;
    const def = UG_MAP.tables.find((x) => x.id === id);
    if (!def) return;
    const at = { ...this.ear() };
    const o = { ambient: true, maxDist: 12 };
    if (kind === 'release') for (let i = 0; i < 3; i++) this.sfx.playAt('crFelt', def.pos, at, { ...o, delay: 0.25 + i * 0.12, gain: 0.5 - i * 0.12 });
    else if (kind === 'wall') for (const [d, g] of [[0, 0.7], [0.05, 0.55]] as const) this.sfx.playAt('crWall', def.pos, at, { ...o, delay: d, gain: g });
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
    // ルーレット: 座っている台の音は台の画面が鳴らす（玉の動きに合わせる）。ほかの人には、回し始めと止まるときの音を台の所から小さく
    if (v.game === 'roulette' && prev.game === 'roulette') {
      if (this.seated === v.id) return;
      const def = UG_MAP.tables.find((x) => x.id === v.id);
      if (def && v.phase === 'spinning' && prev.phase !== 'spinning') {
        const at = { ...this.ear() };
        this.sfx.playAt('rlLaunch', def.pos, at, { gain: 0.8, ambient: true, maxDist: 12 });
        this.sfx.playAt('rlRoll', def.pos, at, { gain: 0.7, ambient: true, maxDist: 12 });
        this.sfx.playAt('rlDrop', def.pos, at, { delay: 5.6, gain: 0.6, ambient: true, maxDist: 12 });
        for (const [d, g] of [[7.0, 0.7], [7.45, 0.5], [7.8, 0.35]] as const) this.sfx.playAt('rlClack', def.pos, at, { delay: d, gain: g, ambient: true, maxDist: 12 });
      }
      return;
    }
    // バカラ: 座っている台の音は台の画面が鳴らす（配る・めくる・絞る）。ほかの人には、配る音と結果のめくる音を台の所から小さく
    if (v.game === 'baccarat' && prev.game === 'baccarat') {
      if (this.seated === v.id) return;
      const def = UG_MAP.tables.find((x) => x.id === v.id);
      if (!def) return;
      const at = { ...this.ear() };
      if (v.phase === 'deal' && prev.phase !== 'deal') for (const d of [0.25, 0.85, 1.45, 2.05]) this.sfx.playAt('card', def.pos, at, { delay: d, gain: 0.7, ambient: true, maxDist: 12 });
      if (v.phase === 'third' && prev.phase !== 'third') this.sfx.playAt('card', def.pos, at, { delay: 0.15, gain: 0.7, ambient: true, maxDist: 12 });
      if (v.phase === 'settle' && prev.phase !== 'settle') for (const d of [0, 0.2]) this.sfx.playAt('flip', def.pos, at, { delay: d, gain: 0.7, ambient: true, maxDist: 12 });
      if (v.phase === 'shuffle' && prev.phase !== 'shuffle') this.sfx.playAt('shuffle', def.pos, at, { gain: 0.6, ambient: true, maxDist: 12 });
      return;
    }
    // シックボー: 座っている台の音は台の画面が鳴らす（サイコロが当たる時に合わせる）。ほかの人には部屋のシェーカーに合わせて（sicboAmbient）
    if (v.game === 'sicbo') return;
    // クラップス: 座っている台の音は台の画面が鳴らす（サイコロが当たる時に合わせる）。ほかの人には部屋の台に合わせて（crapsAmbient）
    if (v.game === 'craps') return;
    // ピットフォール: 音は座っている 2 人の画面だけが鳴らす（洞窟の環境音と 1 歩ごとの音）
    if (v.game === 'pitfall') return;
    // SELECTION POKER: 座っている・観戦している台の音は台の画面が鳴らす。ほかの人には、カードとチップの音を台の所から小さく
    if (v.game === 'selection' && prev.game === 'selection') {
      const def = UG_MAP.tables.find((x) => x.id === v.id);
      if (!def || this.atTable() === v.id) return;
      for (const c of spCues(prev, v)) if (DISTANT_OK.has(c.id)) this.sfx.playAt(c.id, def.pos, this.ear(), { delay: c.delay, gain: (c.gain ?? 1) * 0.7, ambient: true, maxDist: 14 });
      return;
    }
    // ニム零式: 同じ（ほかの人には、札とチップの音だけを台の所から小さく）
    if (v.game === 'nimzero' && prev.game === 'nimzero') {
      const def = UG_MAP.tables.find((x) => x.id === v.id);
      if (!def || this.atTable() === v.id) return;
      for (const c of nzCues(prev, v)) if (DISTANT_OK.has(c.id)) this.sfx.playAt(c.id, def.pos, this.ear(), { delay: c.delay, gain: (c.gain ?? 1) * 0.7, ambient: true, maxDist: 14 });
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

  /** いる部屋・座った台から曲を選ぶ。スロットのボーナス中は盛り上げた版（BIG はさらに）、ルーレットは玉が回っている間 */
  private updateBgm(dt: number, t: number): void {
    const at = this.atTable();
    const game = at ? (UG_MAP.tables.find((x) => x.id === at)?.game ?? null) : null;
    const space = this.welcomed && !this.leaving && !this.exited ? bgmSpaceFor(ugAreaAt(this.pos), game) : null;
    this.bgm.update(space, dt, t);
    const v = this.seated ? this.tables.get(this.seated) : undefined;
    const slot = v?.game === 'slot' && v.bonus ? (v.bonus.kind === 'big' ? 2 : 1) : 0;
    const energy = this.tableUi?.bgmEnergy?.() ?? slot;
    this.bgm.setEnergy(energy);
    if (this.el.dataset.bgmEnergy !== String(energy)) this.el.dataset.bgmEnergy = String(energy);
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
    this.menu.close();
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
    this.bar?.close();
    this.craft?.dispose();
    this.craft = null;
    this.menu.dispose();
    this.bw.dispose();
    this.tableUi?.dispose?.();
    this.bgm.dispose();
    this.slotSound.dispose();
    this.sfx.dispose();
    this.scene.dispose();
    this.el.remove();
    this.o.root.classList.remove('ug-mode');
  }
}

/** スロットのコインを買う額を選ぶ（円。coin 円で 1 枚: 地下 1 階は ¥100、地下 2 階の高額台は ¥10,000。最低 min。選ばなければ null） */
function coinDialog(root: HTMLElement, title: string, min: number, coin: number, money: number, note: string): Promise<number | null> {
  return new Promise((resolve) => {
    const presets = [min, min * 5, min * 10, min * 50].filter((x, i, a) => a.indexOf(x) === i);
    let amount = Math.min(Math.max(min, presets[1] ?? min), Math.max(min, Math.floor(money / coin) * coin));
    const coins = h('span', { class: 'slx-buy-coins' });
    const input = h('input', { class: 'bj-amount', type: 'number', min: String(min), step: String(coin), value: String(amount), 'data-slot-amount': '' }) as HTMLInputElement;
    const show = () => (coins.textContent = `= ${(Math.floor(amount / coin)).toLocaleString('ja-JP')}枚`);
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
      resolve(v === null ? null : Math.floor(v / coin) * coin);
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

/** ピットフォールの賭け金を決める（最低 min・上限なし。選ばなければ null） */
function pfStakeDialog(root: HTMLElement, name: string, min: number, money: number, rules: string): Promise<number | null> {
  return new Promise((resolve) => {
    let amount = Math.max(min, Math.min(money, min));
    const input = h('input', { class: 'bj-amount', type: 'number', min: String(min), step: String(min), value: String(amount), 'data-pf-stake-input': '', oninput: (ev: Event) => (amount = Math.floor(Number((ev.target as HTMLInputElement).value) || 0)) }) as HTMLInputElement;
    const set = (n: number) => {
      amount = n;
      input.value = String(n);
    };
    const done = (v: number | null) => {
      overlay.remove();
      resolve(v);
    };
    const pick = (k: number) => h('button', { class: 'mini', onclick: () => set(min * k) }, yenShort(min * k));
    const overlay = h(
      'div',
      { class: 'modal-overlay' },
      h(
        'div',
        { class: 'modal' },
        h('h3', null, `🕳 ${name}`),
        h('p', { class: 'modal-body' }, `賭け金を決めて座り、相手を待ちます（会社のお金から。最低 ${yenStr(min)}・上限なし・手数料なし）。相手は同じ額で座ります。相手が来る前なら、席を立つと全額返ります。所持金 ${yenStr(money)}`),
        h('p', { class: 'modal-body' }, rules),
        h('div', { class: 'row wrap' }, input, pick(1), pick(5), pick(10), pick(100)),
        h('div', { class: 'row end wrap' }, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'やめる'), h('button', { class: 'btn primary', 'data-pf-stake-ok': '', onclick: () => done(amount) }, '払って座る')),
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

/** せりふを選ぶ種（pid から。どの画面でも同じ人には同じ言い回し） */
function hashSeed(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** まだ座っているか（麻雀・ニム零式の対局中・ピットフォールの攻略中・SELECTION POKER の勝負中に席を立った人は、決まるまで席が残るが座っていない扱い） */
function stillSeated(v: UgTableView, myId: string): boolean {
  if (v.game === 'mahjong' || v.game === 'pitfall' || v.game === 'selection' || v.game === 'nimzero') return v.seats.some((x) => x?.pid === myId && !x.leaving);
  return seatsOf(v).some((x) => x?.pid === myId);
}

/** 台の席（スロットは 1 席） */
function seatsOf(v: UgTableView | undefined): ({ pid: string } | null)[] {
  if (!v) return [];
  return v.game === 'slot' ? [v.seat] : v.seats;
}
