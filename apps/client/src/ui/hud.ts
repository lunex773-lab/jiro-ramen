// 店内 HUD（設計書 19.1 店舗内HUD・注文状況・調理状況、19.3 通知）。
// 同じ画面に大量のボタンを常時出さず、注視対象と手の状態に応じて操作候補を変える（設計書 5.1）。

import {
  BALANCE,
  bowlsOnAssembly,
  currentTutorialStep,
  bowlStageLabel,
  callToShort,
  EQUIPMENT,
  listVerbs,
  MENU,
  noodleDonenessLabel,
  orderById,
  stockOf,
  type GameState,
  type Notice,
  type Order,
  type Target,
  type VerbInfo,
  waitingOrders,
  bowlForOrder,
  noodlesStartedFor,
  isBowlComplete,
  INGREDIENTS,
  COMPLAINT_CAUSE_LABEL,
  WEEKDAY_LABEL,
  weekdayOf,
  gameDate,
  calendarDemand,
  seasonName,
  clockMinuteAt,
  clockText as clockLabel,
  SEC_PER_MIN,
  todayHours,
  WEAPONS,
  ammoOf,
  weaponUseProblem,
  speedLocked,
  GAME_SPEEDS,
  GOALS,
  SPEED_GOAL,
  unlockedSpeeds,
  PREP_RECIPES,
  PREP_STATION_STATE_LABEL,
  prepStationViews,
  prepAmountText,
  prepScales,
} from '@jiro/core';
import type { GameHost } from '../game/host';
import { targetName, type FocusResult } from '../game/targeting';
import { h, replace, stars, toast, yenStr } from './dom';
import { openArmoryPanel, type LaunchMissile } from './armory-panel';
import { showRoomCode } from './room-code';
import { verbFace } from './verb-face';

export interface HudCallbacks {
  onMenu(): void;
  onOpenShop(): void;
  onHelp(): void;
  /** 手に持った武器を照準の先へ使う（FPS 式。オーナーの判断 2026-11-13） */
  onFire?(): void;
  /** 地下へのエレベーターに乗る（地下の計画 2026-12-01。乗れるかは画面が決める） */
  onElevator?(): void;
  /** まんぷく証券に入る（docs/STOCK_PLAN.md 12 章） */
  onSecurities?(): void;
  /** 閉店後（店に残っている間）: 「お店を閉める」で営業報告の画面を開く（オーナーの指示 2026-12-02） */
  onResults?(): void;
  /** そのボタンの文字（まだ開いていない日は「お店を閉める」、開いたあと店に戻ったら「営業報告へ」） */
  resultsLabel?(): string;
  /** 共通市場: 保管庫から核ミサイルを撃つ（地下の計画 2026-12-01） */
  onLaunchMissile?: LaunchMissile;
}

export function clockText(s: GameState): string {
  // 2つ目以降の枠の前（中休み）は、次の開店の時刻を出す（じろ1 5.1）
  if (s.phase === 'prep') {
    const next = (s.sessionIdx ?? 0) > 0 ? todayHours(s).sessions[s.sessionIdx ?? 0] : undefined;
    return next ? `中休み（${clockLabel(next.open)}開店）` : '仕込み中';
  }
  if (s.phase === 'closing') return s.breakPending ? '中休みの準備' : '閉店作業中';
  if (s.phase === 'closed') return '閉店';
  if (s.phase === 'bankrupt') return '破産';
  // 営業の時刻は、その日の営業時間の枠から（日をまたぐと「翌1:30」）。分は切り捨て
  return clockLabel(Math.floor(clockMinuteAt(todayHours(s), s.openT)));
}

/** SNS バズの残り時間（ゲーム内の分）。バズっていなければ null */
export function buzzLeftMinutes(s: GameState): number | null {
  const b = s.events?.buzz;
  if (!b || s.phase !== 'open' || s.openT >= b.endT) return null;
  return Math.max(1, Math.ceil((b.endT - s.openT) / SEC_PER_MIN));
}

/** 速さのボタンを押したときの次の速さ（使える速さの中で。いちばん速いものの次は ×1） */
export function nextSpeed(cur: number, allowed: readonly number[]): number {
  for (const v of allowed) if (v > cur) return v;
  return 1;
}

export class Hud {
  readonly el: HTMLElement;
  private top: HTMLElement;
  private rail: HTMLElement;
  private notices: HTMLElement;
  private focusLabel: HTMLElement;
  /** 照準の下: 押せない理由・「近づいてください」 */
  private focusReason: HTMLElement;
  private detail: HTMLElement;
  private actions: HTMLElement;
  private workBar: HTMLElement;
  private workFill: HTMLElement;
  private workLabel: HTMLElement;
  private hand: HTMLElement;
  /** 武器を持っている間いつも出る「撃つ・振る・投げる」ボタン（FPS 式） */
  private fireBtn: HTMLButtonElement;
  private fireIcon: HTMLElement;
  private fireLabel: HTMLElement;
  private fireBadge: HTMLElement;
  private lastFireKey = '';
  private cta: HTMLElement;
  private crosshair: HTMLElement;
  /** 上部中央（初心者向けの案内） */
  private center: HTMLElement;
  private lastTopKey = '';
  /** 次の速さの解放の条件を知らせたか（1回だけ） */
  private speedHinted = false;
  private lastRailKey = '';
  private lastActionsKey = '';
  private lastDetailKey = '';
  /** 詳細パネルを押している最中は中身を差し替えない（タップが外れるため） */
  private detailPressed = false;
  private lastNoticeId = '';
  private lastCtaKey = '';
  private seenNotices = new Set<string>();
  private verbs: VerbInfo[] = [];
  private focus: Target | null = null;
  /** 注視対象に手が届くか */
  private reachable = true;
  /** 長押しの進み具合の輪を出しているボタン */
  private ringBtn: HTMLElement | null = null;
  /** 作り置きの丸ボタン（操作ごと） */
  private actBtns = new Map<string, ActButton>();
  /** 丸ボタンを押している最中か */
  private actPressed = false;
  private workShown = false;
  /** 長押し中の動詞 */
  private holding: string | null = null;
  /** 自分で仕込むときの量（レシピごとの倍率。オーナーの指示 2026-11-12: 仕込むときに量を選べる） */
  private prepMult = new Map<string, number>();
  private acc = 0;

  constructor(
    private root: HTMLElement,
    private host: GameHost,
    private cb: HudCallbacks,
  ) {
    this.top = h('div', { class: 'hud-top' });
    this.rail = h('div', { class: 'hud-rail' });
    this.notices = h('div', { class: 'hud-notices' });
    this.crosshair = h('div', { class: 'crosshair' });
    this.focusLabel = h('div', { class: 'focus-label' });
    this.focusReason = h('div', { class: 'focus-reason' });
    this.detail = h('div', { class: 'hud-detail' });
    this.actions = h('div', { class: 'hud-actions' });
    this.workFill = h('div', { class: 'work-fill' });
    this.workLabel = h('div', { class: 'work-label' });
    this.workBar = h('div', { class: 'work-bar' }, this.workLabel, h('div', { class: 'work-track' }, this.workFill));
    this.hand = h('div', { class: 'hud-hand' });
    this.fireIcon = h('span', { class: 'fire-icon', 'aria-hidden': 'true' });
    this.fireLabel = h('span', { class: 'fire-label', 'aria-hidden': 'true' });
    this.fireBadge = h('span', { class: 'fire-badge', 'aria-hidden': 'true' });
    this.fireBtn = h('button', { class: 'fire-btn', 'data-fire': '', hidden: true }, this.fireIcon, this.fireLabel, this.fireBadge) as HTMLButtonElement;
    this.fireBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.fireBtn.classList.contains('disabled')) return;
      this.fireBtn.classList.add('pressed');
      this.cb.onFire?.();
    });
    const fireUp = () => this.fireBtn.classList.remove('pressed');
    this.fireBtn.addEventListener('pointerup', fireUp);
    this.fireBtn.addEventListener('pointercancel', fireUp);
    this.fireBtn.addEventListener('pointerleave', fireUp);
    this.cta = h('div', { class: 'hud-cta' });
    // 横向きの画面: 上に状態の行、左の列に伝票と通知、上部中央に手に持っている物、右の列に詳細と丸い操作ボタン（右手の親指で押す）、
    // 下に案内の帯（小さく横長。チュートリアルの案内も同じ場所）と開店ボタン。左半分は移動スティック用に空けておく
    const left = h('div', { class: 'hud-left' }, this.rail, this.notices);
    this.center = h('div', { class: 'hud-center' }, this.hand);
    const right = h('div', { class: 'hud-right' }, this.detail, this.fireBtn, this.actions);
    this.el = h('div', { class: 'hud' }, this.top, left, this.center, right, this.crosshair, this.focusLabel, this.focusReason, this.workBar, this.cta);
    // HUD 上のタッチを 3D 操作に渡さない
    for (const el of [this.top, this.rail, this.detail, this.actions, this.cta, this.notices]) {
      el.addEventListener('pointerdown', (e) => e.stopPropagation());
    }
    this.detail.addEventListener('pointerdown', () => (this.detailPressed = true));
    const release = () => (this.detailPressed = false);
    this.detail.addEventListener('pointerup', release);
    this.detail.addEventListener('pointercancel', release);
    this.detail.addEventListener('pointerleave', release);
    root.appendChild(this.el);
  }

  /** 初心者向けの案内（下の帯）を置く */
  attachHint(el: HTMLElement): void {
    this.el.appendChild(el);
  }

  get currentVerbs(): VerbInfo[] {
    return this.verbs;
  }

  setFocus(f: FocusResult | null): void {
    this.focus = f?.target ?? null;
    this.reachable = f?.reachable ?? true;
  }

  /** 毎フレーム呼ぶ（DOM 更新は間引く） */
  update(dt: number): void {
    this.acc += dt;
    const s = this.host.state;
    this.updateWork(s);
    if (this.acc < 0.1) return;
    this.acc = 0;
    this.updateTop(s);
    this.updateRail(s);
    this.updateNotices(s);
    this.updateFocus(s);
    this.updateHand(s);
    this.updateFire(s);
    this.updateCta(s);
  }

  /** 武器を持っている間の「撃つ・振る・投げる」ボタン（照準の先へ使う。弾の数・使えない理由も出す） */
  private updateFire(s: GameState): void {
    const me = this.me();
    const w = me && me.hand.kind === 'weapon' ? WEAPONS[me.hand.weaponId] : undefined;
    const show = !!me && !!w && (s.phase === 'prep' || s.phase === 'open' || s.phase === 'closing');
    const ammo = w?.kind === 'gun' ? ammoOf(s, w.id) : null;
    const reason = show && me ? weaponUseProblem(s, me) : null;
    // 続けて使える間隔の待ちは押せないことにしない（押しても次の間隔まで出ないだけ）
    const blocked = reason !== null && reason !== '少し待ってください';
    const key = `${show}|${w?.id ?? ''}|${ammo ?? ''}|${blocked ? reason : ''}`;
    if (key === this.lastFireKey) return;
    this.lastFireKey = key;
    this.fireBtn.hidden = !show;
    if (!show || !w) return;
    const icon = w.kind === 'gun' ? '🔫' : w.kind === 'bomb' ? '💣' : w.id === 'knife' ? '🔪' : w.id === 'katana' ? '🗡️' : '🏏';
    this.fireIcon.textContent = icon;
    this.fireLabel.textContent = w.verb;
    this.fireBadge.textContent = ammo !== null ? `弾${ammo}` : '';
    this.fireBtn.classList.toggle('disabled', blocked);
    const label = `${w.name}で${w.verb}（照準の先へ）`;
    this.fireBtn.setAttribute('aria-label', label);
    this.fireBtn.title = blocked ? `${label}: ${reason}` : `${label}${this.root.closest('.touch') ? '' : '（F キー・左クリック）'}`;
  }

  private me() {
    return this.host.state.players.find((p) => p.id === this.host.playerId);
  }

  /** 上部の表示は一度だけ作り、文字だけ更新する（押している最中のボタンを差し替えない） */
  private topParts: {
    day: HTMLElement;
    clock: HTMLElement;
    money: HTMLElement;
    rep: HTMLElement;
    repStars: HTMLElement;
    repNum: HTMLElement;
    queue: HTMLElement;
    buzz: HTMLElement;
    speed: HTMLElement;
  } | null = null;

  private menuBtn: HTMLElement | null = null;
  private tutorialUi: 'menu' | 'open' | null = null;

  /** チュートリアルで押してほしいボタンを目立たせる */
  setTutorialHighlight(ui: 'menu' | 'open' | null): void {
    this.tutorialUi = ui;
    this.menuBtn?.classList.toggle('tut-pulse', ui === 'menu');
    this.cta.querySelector('.btn.primary')?.classList.toggle('tut-pulse', ui === 'open');
  }

  private buildTop(): NonNullable<Hud['topParts']> {
    const parts = {
      day: h('div', { class: 'day' }),
      clock: h('div', { class: 'clock' }),
      money: h('div', { class: 'money' }),
      rep: h('div', { class: 'rep' }),
      repStars: h('span', { class: 'rep-stars' }),
      repNum: h('span', { class: 'rep-num' }),
      queue: h('div', { class: 'queue', title: '行列（店外 / 店内）' }),
      buzz: h('div', { class: 'buzz', title: 'SNSでバズっています（しばらくお客さんが増えます）' }),
      speed:
        this.host.mode === 'local'
          ? h(
              'button',
              {
                class: 'chip',
                title: 'ゲーム速度',
                onclick: () => {
                  // 爆発事故・人を襲った事件の間は等倍。珍しいことが起きている間は設定の速さ（等倍か2倍）まで
                  const lim = this.host.speedLimit();
                  // ×1 → ×2 → ×3 → ×5 → ×10 → ×1（オーナーの指示で5倍速・10倍速を足した）。実績で使えるようになった速さだけ
                  // （オーナーの判断 2026-12-08 案B）。上限を超える速さは飛ばして ×1 へ
                  const s = this.host.state;
                  const allowed = unlockedSpeeds(s);
                  let next = nextSpeed(this.host.speed, allowed);
                  if (lim && next > lim.cap) {
                    next = 1;
                    toast(this.root, lim.reason, 'info', 2200);
                  } else if (next === 1 && !this.speedHinted) {
                    // いちばん速い速さから ×1 に戻るとき、次の速さの解放の条件を1回だけ知らせる
                    const locked = GAME_SPEEDS.find((v) => !allowed.includes(v));
                    const goal = locked ? GOALS.find((g) => g.id === SPEED_GOAL[locked]) : null;
                    if (locked && goal) {
                      this.speedHinted = true;
                      toast(this.root, `×${locked}は実績「${goal.name}」（${goal.description}）で使えるようになります`, 'info', 3200);
                    }
                  }
                  this.host.speed = next;
                  this.lastTopKey = '';
                },
              },
            )
          : h('button', { class: 'chip conn', title: '参加コードを表示', onclick: () => showRoomCode(this.root, this.host) }),
    };
    parts.rep.append(parts.repStars, parts.repNum);
    replace(
      this.top,
      h('div', { class: 'top-left' }, parts.day, parts.clock),
      h(
        'div',
        { class: 'top-right' },
        parts.buzz,
        parts.money,
        parts.rep,
        parts.queue,
        parts.speed,
        h('button', { class: 'chip', onclick: () => this.cb.onHelp(), title: '操作説明' }, '?'),
        (this.menuBtn = h('button', { class: 'chip menu', onclick: () => this.cb.onMenu(), title: '経営メニュー (Tab)' }, '☰ 経営')),
      ),
    );
    this.setTutorialHighlight(this.tutorialUi);
    return parts;
  }

  private updateTop(s: GameState): void {
    const buzz = buzzLeftMinutes(s);
    const key = `${s.day}|${s.phase}|${clockText(s)}|${s.money}|${s.reputation.toFixed(2)}|${s.queue.length}|${s.insideQueue.length}|${this.host.speed}|${this.host.conn}|${this.host.peers.length}|${buzz}|${this.host.speedLimit()?.reason ?? ''}`;
    if (key === this.lastTopKey) return;
    this.lastTopKey = key;
    const t = (this.topParts ??= this.buildTop());
    // 暦（1日目 = 4月1日）と曜日（シフトは曜日ごと・客の多さも曜日と季節で変わる）。0日目は練習の日なので出さない
    if (s.day > 0) {
      const g = gameDate(s.day);
      t.day.textContent = `${s.day}日目 ${g.month}/${g.date}（${WEEKDAY_LABEL[weekdayOf(s.day)]}）`;
      const f = calendarDemand(s.day);
      t.day.title = `${seasonName(s.day)}・客の多さ ${f >= 1.03 ? '多い日' : f <= 0.97 ? '少ない日' : 'ふつう'}（曜日と季節で変わる）`;
    } else {
      t.day.textContent = `${s.day}日目`;
    }
    t.clock.className = `clock ${s.phase}`;
    t.clock.textContent = clockText(s);
    t.money.className = `money ${s.money < 0 ? 'neg' : ''}`;
    t.money.textContent = yenStr(s.money);
    t.rep.title = `評判 ${s.reputation.toFixed(2)}`;
    // 幅の狭い画面では星の代わりに数字を出す（CSS で切り替え）
    t.repStars.textContent = stars(s.reputation);
    t.repNum.textContent = `★${s.reputation.toFixed(1)}`;
    t.queue.textContent = `🚶${s.queue.length}/${s.insideQueue.length}`;
    t.buzz.textContent = buzz !== null ? `📱 バズ中 あと${buzz}分` : '';
    t.buzz.hidden = buzz === null;
    if (this.host.mode === 'local') {
      t.speed.textContent = `×${this.host.speed}`;
      const lim = this.host.speedLimit();
      // 爆発事故・武器の事件は押せない。珍しいことの間は押すと理由を出す
      (t.speed as HTMLButtonElement).disabled = !!lim?.hard && speedLocked(s);
      t.speed.classList.toggle('locked', !!lim);
      t.speed.title = lim?.reason ?? 'ゲーム速度';
    }
    else {
      t.speed.className = `chip conn ${this.host.conn}`;
      // 参加コードは常に出す（押すと大きく表示してコピーできる）
      const code = this.host.roomCode ? `コード ${this.host.roomCode}` : '';
      t.speed.textContent = this.host.conn === 'online' ? `${code} ・ ${this.host.peers.filter((p) => p.connected).length}人` : `${connLabel(this.host.conn)} ${code}`;
    }
  }

  private updateRail(s: GameState): void {
    const orders = waitingOrders(s);
    const key = orders
      .map((o) => `${o.id}:${o.callRevealed ? 1 : 0}:${Math.floor((s.t - o.createdAt) / 5)}:${orderProgress(s, o)}`)
      .join(',');
    if (key === this.lastRailKey) return;
    this.lastRailKey = key;
    replace(
      this.rail,
      orders.slice(0, 12).map((o) => {
        const seat = s.seats.find((x) => x.id === o.seatId);
        const wait = Math.floor(s.t - o.createdAt);
        const prog = orderProgress(s, o);
        const level = wait > 90 ? 'late' : wait > 55 ? 'warn' : '';
        return h(
          'div',
          { class: `ticket ${level}` },
          h('div', { class: 'ticket-seat' }, `${(seat?.index ?? 0) + 1}番`),
          h('div', { class: 'ticket-menu' }, MENU[o.menuId]?.short ?? '?'),
          h('div', { class: 'ticket-call' }, o.callRevealed ? callToShort(o.call) : 'コール？'),
          h('div', { class: 'ticket-prog' }, prog),
          h('div', { class: 'ticket-wait' }, `${wait}秒`),
        );
      }),
    );
  }

  private updateNotices(s: GameState): void {
    // 店内の知らせは今日の分だけ（前の日の核ミサイルの知らせなどが残り続けていた。オーナーの判断 2026-12-16）
    const list = s.notices.filter((n) => n.day === s.day).slice(-4);
    const key = list.map((n) => n.id).join(',');
    for (const n of s.notices) {
      if (this.seenNotices.has(n.id)) continue;
      this.seenNotices.add(n.id);
      if (n.level === 'danger' || n.level === 'good') toast(this.root, n.text, n.level, 3500);
    }
    if (key === this.lastNoticeId) return;
    this.lastNoticeId = key;
    replace(
      this.notices,
      list.map((n: Notice) => h('div', { class: `notice ${n.level}` }, n.text)),
    );
  }

  private updateFocus(s: GameState): void {
    const me = this.me();
    if (!me) return;
    const t = this.focus;
    // 手が届かない物は名前だけ出し、近づくよう案内する
    const far = !!t && !this.reachable;
    this.verbs = t && !far ? listVerbs(s, me.id, t.id) : [];
    const name = t ? targetName(s, t) : '';
    if (this.focusLabel.textContent !== name) this.focusLabel.textContent = name;
    this.crosshair.classList.toggle('active', !!t && !far);
    this.crosshair.classList.toggle('far', far);
    // 操作ボタンは押せるものだけ出す。押せるものがないときは、何か持っているか設備を見ているときだけ、理由を照準の下に小さく出す
    // （空いた席を見ただけで「下げる丼がありません」などが出ると邪魔なため）
    // クレームの対応（最大5つ）は先に出す
    // お客さんへの対応（クレーム・居座り・食べ方・喫煙）は先に出す
    const urgent = (v: string) => Number(/^(complaint_|linger_|manner_|smoke_|film_|nose_|quarrel_)/.test(v));
    // 武器の棚の「持つ・買う・弾を買う」は棚の一覧で選ぶ（ボタンに入りきらないため）
    const inPanel = (v: string) => /^(weapon:|buy_weapon:|buy_ammo:)/.test(v);
    const enabled = this.verbs.filter((v) => v.enabled && !inPanel(v.verb)).sort((a, b) => urgent(b.verb) - urgent(a.verb));
    const shown = enabled.slice(0, 5);
    const first = this.verbs[0];
    const explain = me.hand.kind !== 'none' || t?.kind === 'equipment';
    const reason = far ? '近づいてください' : enabled.length === 0 && explain && first?.reason ? `${first.label}: ${first.reason}` : '';
    if (this.focusReason.textContent !== reason) this.focusReason.textContent = reason;
    const key = `${t?.id ?? ''}|${shown.map((v) => `${v.verb}:${v.label}:${v.enabled}:${v.reason}${v.verb.startsWith('prep:') ? `:${this.prepMult.get(v.verb.slice(5)) ?? 1}` : ''}`).join('|')}|${me.work?.verb ?? ''}`;
    // 押している間は変えない（指の下のボタンが変わると、押したことにならない）
    if (key !== this.lastActionsKey && !this.actPressed) {
      this.lastActionsKey = key;
      this.renderActions(shown);
    }
    this.updateDetail(s, t);
  }

  /**
   * 小さな丸い操作ボタン（絵文字＋短い名前。正式な名前は読み上げ名）を並べる。
   * ボタンは操作ごとに作り置きして中身だけ書き換える（作り直すと、押した瞬間に入れ替わってタップが外れることがある）
   */
  private renderActions(shown: VerbInfo[]): void {
    const keep = new Set(shown.map((v) => v.verb));
    for (const [verb, b] of this.actBtns) {
      if (keep.has(verb)) continue;
      b.el.remove();
      this.actBtns.delete(verb);
    }
    shown.forEach((v, i) => {
      let b = this.actBtns.get(v.verb);
      if (!b) {
        b = this.makeActButton(v);
        this.actBtns.set(v.verb, b);
      }
      b.v = v;
      this.fillActButton(b, i);
      if (this.actions.children[i] !== b.el) this.actions.insertBefore(b.el, this.actions.children[i] ?? null);
    });
  }

  private makeActButton(v: VerbInfo): ActButton {
    const icon = h('span', { class: 'act-icon', 'aria-hidden': 'true' });
    const label = h('span', { class: 'act-label', 'aria-hidden': 'true' });
    const badge = h('span', { class: 'act-badge', 'aria-hidden': 'true' });
    const keyHint = h('span', { class: 'act-key', 'aria-hidden': 'true' });
    const el = h('button', { class: 'act', 'data-verb': v.verb }, icon, label, badge, keyHint) as HTMLButtonElement;
    const b: ActButton = { el, v, icon, label, badge, keyHint };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!b.v.enabled) return;
      el.setPointerCapture?.(e.pointerId);
      this.actPressed = true;
      this.press(b.v, true);
    });
    const up = (e: PointerEvent) => {
      e.stopPropagation();
      if (!this.actPressed) return;
      this.actPressed = false;
      this.press(b.v, false);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
    return b;
  }

  private fillActButton(b: ActButton, i: number): void {
    const v = b.v;
    const f = verbFace(v.verb, v.label);
    // 変わったときだけ書き換わる（長押しの輪の working は setRing が受け持つ）
    b.el.classList.toggle('disabled', !v.enabled);
    b.el.classList.toggle('hold', v.hold);
    b.el.classList.toggle('primary', i === 0);
    const title = v.enabled ? (v.hold ? `${v.label}（長押し ${v.duration.toFixed(1)}秒）` : v.label) : `${v.label}: ${v.reason ?? ''}`;
    if (b.el.getAttribute('aria-label') !== v.label) b.el.setAttribute('aria-label', v.label);
    if (b.el.title !== title) b.el.title = title;
    if (b.icon.textContent !== f.icon) b.icon.textContent = f.icon;
    if (b.label.textContent !== f.short) b.label.textContent = f.short;
    // 仕込みは選んだ量をボタンの隅に出す（×2 など）
    const pm = v.verb.startsWith('prep:') ? (this.prepMult.get(v.verb.slice(5)) ?? 1) : 1;
    const badge = pm !== 1 ? `×${pm}` : (f.badge ?? '');
    if (b.badge.textContent !== badge) b.badge.textContent = badge;
    const key = !this.root.closest('.touch') && i < 6 ? (i === 0 ? 'E' : String(i + 1)) : '';
    if (b.keyHint.textContent !== key) b.keyHint.textContent = key;
  }

  /** 操作ボタン・キーの押下/解放 */
  press(v: VerbInfo, down: boolean): void {
    if (!this.focus) return;
    if (down) {
      if (this.holding) return;
      // 武器の棚を見る: 棚の一覧を開く（買う・持つはそこで。じろ2）
      if (v.verb === 'armory_look') {
        const me = this.me();
        if (me) openArmoryPanel(this.root, this.host, me.id, this.cb.onLaunchMissile);
        return;
      }
      if (v.verb === 'elevator') {
        this.cb.onElevator?.();
        return;
      }
      if (v.verb === 'securities') {
        this.cb.onSecurities?.();
        return;
      }
      this.holding = v.verb;
      const args = v.verb.startsWith('prep:') ? { mult: this.prepMult.get(v.verb.slice(5)) ?? 1 } : argsFor(this.host.state, v.verb, this.focus);
      void this.host.act({ type: 'interact', targetId: this.focus.id, verb: v.verb, args }).then((r) => {
        if (!r.ok && r.reason) toast(this.root, r.reason, 'warn', 1800);
        if (!v.hold) this.holding = null;
        // 押した結果（手に持った物・ボタン）をすぐ出す（いつもの 0.1 秒ごとの更新を待たない）
        this.acc = 1;
      });
    } else {
      if (this.holding === null) return;
      const me = this.me();
      if (v.hold && me?.work && me.work.verb === this.holding) {
        // 長押しを途中で離したら中断（設計書 5.1 長押し）
        void this.host.act({ type: 'cancelWork' });
      }
      this.holding = null;
    }
  }

  pressIndex(i: number, down: boolean): void {
    const enabled = this.verbs.filter((v) => v.enabled);
    const v = enabled[i];
    if (v) this.press(v, down);
    else if (!down) this.holding = null;
  }

  private updateWork(s: GameState): void {
    const me = s.players.find((p) => p.id === this.host.playerId);
    const w = me?.work;
    // 表示の切り替えは変わったときだけ（毎フレーム書き換えると、そのたびに画面の再計算が起きる）
    if (this.workShown !== !!w) {
      this.workShown = !!w;
      this.workBar.style.display = w ? 'block' : 'none';
    }
    if (!w) {
      this.setRing(null, 0);
      return;
    }
    const p = Math.min(1, w.progress / Math.max(0.01, w.duration));
    this.workFill.style.width = `${(p * 100).toFixed(1)}%`;
    // 押している丸ボタンの周りにも進み具合の輪を出す
    this.setRing(this.actions.querySelector<HTMLElement>(`.act[data-verb="${CSS.escape(w.verb)}"]`), p);
    const label = this.verbs.find((v) => v.verb === w.verb)?.label ?? '作業中';
    if (this.workLabel.textContent !== label) this.workLabel.textContent = label;
  }

  private setRing(btn: HTMLElement | null, p: number): void {
    if (this.ringBtn && this.ringBtn !== btn) {
      this.ringBtn.classList.remove('working');
      this.ringBtn.style.removeProperty('--p');
    }
    this.ringBtn = btn;
    if (!btn) return;
    btn.classList.add('working');
    btn.style.setProperty('--p', p.toFixed(3));
  }

  private updateHand(s: GameState): void {
    const me = this.me();
    if (!me) return;
    let text = '';
    const hd = me.hand;
    if (hd.kind === 'bowl') {
      const b = s.bowls.find((x) => x.id === hd.bowlId);
      const o = orderById(s, b?.orderId);
      const seat = o ? s.seats.find((x) => x.id === o.seatId) : undefined;
      text = `丼: ${seat ? `${seat.index + 1}番席 ` : ''}${o ? MENU[o.menuId]?.short ?? '' : ''} ${bowlStageLabel(b?.contents ?? null)}${b?.contents ? ` ${Math.round(b.contents.heat)}℃` : ''}`;
    } else if (hd.kind === 'clean') text = `きれいな丼 ×${hd.bowlIds.length}`;
    else if (hd.kind === 'dirty') text = `下げた丼 ×${hd.bowlIds.length}`;
    else if (hd.kind === 'mop') text = 'モップ';
    else if (hd.kind === 'lostItem') {
      const item = s.lostItems.find((l) => l.id === (hd as { lostItemId: string }).lostItemId);
      text = `忘れ物（${item?.kind ?? ''}）`;
    } else if (hd.kind === 'trash') text = 'ゴミ';
    else if (hd.kind === 'weapon') text = WEAPONS[hd.weaponId]?.name ?? '武器';
    const label = text ? `✋ ${text}` : '';
    if (this.hand.textContent === label) return;
    this.hand.textContent = label;
    this.hand.style.display = text ? 'block' : 'none';
  }

  private updateCta(s: GameState): void {
    // チュートリアル中は「開店」の手順になるまで開店ボタンを出さない
    const tutStep = s.tutorial && !s.tutorial.finished ? currentTutorialStep(s)?.id ?? '' : '';
    const key = `${s.phase}|${this.host.isHost}|${s.paused}|${tutStep}|${s.sessionIdx ?? 0}|${s.breakPending ? 1 : 0}|${s.phase === 'closed' ? (this.cb.resultsLabel?.() ?? '') : ''}`;
    if (key === this.lastCtaKey) return;
    this.lastCtaKey = key;
    if (s.paused) {
      replace(this.cta, h('div', { class: 'cta-info' }, 'ホストの再接続を待っています（一時停止中）'));
    } else if (s.phase === 'prep' && tutStep && tutStep !== 'open') {
      replace(this.cta);
    } else if (s.phase === 'prep' && !this.host.isHost) {
      // 共同経営のゲストは開店できない（開店はホストの操作）
      replace(this.cta, h('div', { class: 'cta-info' }, 'ホストが開店するのを待っています。今のうちに仕込みをしましょう'));
    } else if (s.phase === 'prep') {
      // 中休み（2つ目以降の営業の枠の前）は、次の枠の時刻を出す（じろ1 5.1）
      const next = (s.sessionIdx ?? 0) > 0 ? todayHours(s).sessions[s.sessionIdx ?? 0] : undefined;
      replace(
        this.cta,
        // 高さの低い画面（スマホの横向き）では案内と重複するので説明を省く
        h('div', { class: 'cta-info redundant' }, next ? `中休みです。仕込みをして、準備ができたら${clockLabel(next.open)}からの営業を始めましょう` : '開店前の仕込み時間です。準備ができたら開店しましょう'),
        h('button', { class: 'btn big primary', onclick: () => this.cb.onOpenShop() }, next ? `🏮 開店する（${clockLabel(next.open)}〜）` : '🏮 開店する'),
      );
    } else if (s.phase === 'closing') {
      replace(
        this.cta,
        h(
          'div',
          { class: 'cta-info' },
          s.breakPending
            ? 'この営業の枠は終わりです。お客さんに提供を済ませると中休みになります'
            : '営業時間終了。並んでいるお客さんと店内のお客さんに提供を済ませましょう（外の行列は約45分で解散します）',
        ),
      );
    } else if (s.phase === 'closed' && this.cb.onResults) {
      // 閉店後は店に残る（オーナーの指示 2026-12-02）: 「お店を閉める」で営業報告の画面へ（開いたあと店に戻ったら「営業報告へ」）
      replace(this.cta, h('button', { class: 'btn big primary', 'data-open-results': '', onclick: () => this.cb.onResults?.() }, this.cb.resultsLabel?.() ?? '🔒 お店を閉める'));
    } else {
      replace(this.cta);
    }
    this.setTutorialHighlight(this.tutorialUi);
  }

  private updateDetail(s: GameState, t: Target | null): void {
    let key = t ? t.id : '';
    let content: HTMLElement | null = null;
    if (t?.kind === 'equipment') {
      const e = t.e;
      const def = EQUIPMENT[e.type];
      const statusTxt = e.status !== 'normal' ? ` [${({ worn: '劣化', faulty: '不調', broken: '故障', repairing: '修理中' } as Record<string, string>)[e.status] ?? ''}]` : '';
      if (def?.role === 'assembly') {
        const list = bowlsOnAssembly(s, e);
        key += list.map((x) => `${x.bowl.id}:${x.bowl.orderId}:${x.bowl.contents?.steps.join('')}:${Math.round(x.bowl.contents?.heat ?? 0) >> 2}`).join(',');
        content = h(
          'div',
          null,
          h('div', { class: 'detail-title' }, `盛り付け台${statusTxt}`),
          e.bowlSlots.map((id, i) => {
            const b = s.bowls.find((x) => x.id === id);
            if (!b) return h('div', { class: 'slot empty' }, `${i + 1}: 空き`);
            const o = orderById(s, b.orderId);
            const seat = o ? s.seats.find((x) => x.id === o.seatId) : undefined;
            const done = isBowlComplete(b.contents);
            return h(
              'div',
              { class: `slot ${done ? 'done' : ''}` },
              h('span', { class: 'slot-main' }, `${i + 1}: ${seat ? `${seat.index + 1}番 ` : '未割当 '}${o ? MENU[o.menuId]?.short ?? '' : ''}`),
              h('span', { class: 'slot-sub' }, `${bowlStageLabel(b.contents)}${b.contents ? ` ${Math.round(b.contents.heat)}℃` : ''}${o && !o.callRevealed ? ' コール？' : o ? ` ${callToShort(o.call)}` : ''}`),
              h(
                'button',
                {
                  class: 'mini',
                  onclick: () => this.actWith('bowl_take', { slot: i }),
                },
                '持つ',
              ),
              b.contents && b.contents.steps.length > 0
                ? h('button', { class: 'mini danger', onclick: () => this.actWith('bowl_discard', { slot: i }) }, '捨てる')
                : null,
            );
          }),
        );
      } else if (def?.role === 'boiler') {
        key += e.slots.map((x) => (x ? `${Math.floor(x.elapsed)}:${x.grams}` : '-')).join(',');
        content = h(
          'div',
          null,
          h('div', { class: 'detail-title' }, `麺釜${statusTxt}（理想 ${BALANCE.cooking.noodleIdeal}秒）`),
          e.slots.map((x, i) => {
            if (!x) return h('div', { class: 'slot empty' }, `テボ${i + 1}: 空き`);
            const label = noodleDonenessLabel(x.elapsed, x.ideal);
            const o = orderById(s, x.orderId);
            const seat = o ? s.seats.find((y) => y.id === o.seatId) : undefined;
            const cls = label === 'ちょうど' ? 'good' : label === 'ゆですぎ' ? 'bad' : label === '柔らかめ' ? 'warn' : '';
            return h(
              'div',
              { class: `slot ${cls}` },
              h('span', { class: 'slot-main' }, `テボ${i + 1}: ${x.grams}g ${seat ? `(${seat.index + 1}番)` : ''}`),
              h('span', { class: 'slot-sub' }, `${Math.floor(x.elapsed)}/${x.ideal}秒 ${label}`),
            );
          }),
        );
      } else if (def?.role === 'soup') {
        const st = this.prepStationLine(s, e.id);
        key += `${e.soupL.toFixed(1)}:${e.process?.elapsed.toFixed(0)}:${this.prepKey(def.role)}:${st.key}`;
        content = h(
          'div',
          null,
          h('div', { class: 'detail-title' }, `${def.name}${statusTxt}`),
          st.el,
          h('div', { class: 'slot' }, `スープ ${e.soupL.toFixed(1)} / ${def.capacity}L ・品質 ${Math.round(e.soupQuality * 100)}`),
          e.process ? h('div', { class: 'slot' }, `炊いています… 残り${Math.ceil(e.process.duration - e.process.elapsed)}秒`) : null,
          this.prepAmountRows(s, def.role),
        );
      } else if (def && (def.role === 'pot' || def.role === 'prep' || def.role === 'veg' || def.role === 'noodle_maker')) {
        // 仕込みの設備: 工程の残りと、自分で仕込むときの量（オーナーの指示 2026-11-12）
        const st = this.prepStationLine(s, e.id);
        key += `${e.process ? Math.floor(e.process.elapsed) : '-'}:${this.prepKey(def.role)}:${st.key}`;
        content = h(
          'div',
          null,
          h('div', { class: 'detail-title' }, `${def.name}${statusTxt}`),
          st.el,
          e.process ? h('div', { class: 'slot' }, `${PREP_RECIPES[e.process.recipeId]?.name ?? '工程'}… 残り${Math.ceil(e.process.duration - e.process.elapsed)}秒`) : null,
          this.prepAmountRows(s, def.role),
        );
      } else if (def?.role === 'topping') {
        const items: [string, string, string][] = [
          ['yasai', 'ヤサイ', 'g'], ['buta', '豚', '枚'], ['garlic', 'ニンニク', 'g'], ['abura', 'アブラ', 'g'], ['ichimi', '唐辛子', 'g'], ['tare', 'タレ', 'ml'],
        ];
        key += items.map(([id]) => Math.floor(stockOf(s, id))).join(',');
        content = h(
          'div',
          null,
          h('div', { class: 'detail-title' }, `トッピング台${statusTxt}`),
          items.map(([id, name, unit]) => h('div', { class: 'slot' }, `${name}: ${Math.floor(stockOf(s, id))}${unit}`)),
        );
      } else if (e.process) {
        key += `${Math.floor(e.process.elapsed)}`;
        content = h('div', null, h('div', { class: 'detail-title' }, `${def?.name ?? ''}${statusTxt}`), h('div', { class: 'slot' }, `工程中… 残り${Math.ceil(e.process.duration - e.process.elapsed)}秒`));
      } else if (def?.role === 'fridge' || def?.role === 'freezer') {
        const raw = ['noodle', 'pork_raw', 'pork_block', 'bones', 'backfat_raw', 'moyashi', 'cabbage', 'garlic_raw', 'homemade_noodle'];
        key += raw.map((id) => Math.floor(stockOf(s, id))).join(',');
        content = h(
          'div',
          null,
          h('div', { class: 'detail-title' }, `${def.name}${statusTxt}`),
          raw.filter((id) => stockOf(s, id) > 0).map((id) => h('div', { class: 'slot' }, `${INGREDIENTS[id]?.name}: ${Math.floor(stockOf(s, id)).toLocaleString('ja-JP')}${INGREDIENTS[id]?.unit}`)),
        );
      } else if (statusTxt) {
        content = h('div', null, h('div', { class: 'detail-title' }, `${def?.name ?? ''}${statusTxt}`), h('div', { class: 'slot' }, '経営メニュー → 設備 から修理を依頼できます'));
      }
    } else if (t?.kind === 'customer') {
      key += `${t.c.state}:${t.c.smoke?.warned}:${t.c.smoke?.ignored}`;
      content = h(
        'div',
        null,
        h('div', { class: 'detail-title' }, '店の前の喫煙'),
        h('div', { class: 'slot bad' }, '禁煙の張り紙の前でタバコを吸っています。並んでいるお客さんが嫌がります'),
        t.c.smoke?.ignored ? h('div', { class: 'slot' }, `聞き流されました（${t.c.smoke.ignored}回）。もう一度声をかけられます`) : null,
      );
    } else if (t?.kind === 'seat' && (t.seat.customerId || t.seat.dirt > 0.05)) {
      // 空いていてきれいな席は何も出さない
      const c = s.customers.find((x) => x.id === t.seat.customerId);
      const o = s.orders.find((x) => x.seatId === t.seat.id && x.customerId === t.seat.customerId);
      key += `${c?.state}:${o?.status}:${o?.callRevealed}:${Math.floor(t.seat.dirt * 10)}:${c ? Math.floor(c.patience / 10) : ''}:${c?.complaint?.id ?? ''}:${c?.complaint?.tried.length ?? 0}:${c?.messy?.count ?? ''}:${c?.messy?.calmed ?? ''}:${c?.botheredBy?.length ?? 0}:${c?.special?.film?.filming ?? ''}:${c?.special?.film?.permission ?? ''}`;
      const cp = c && c.state === 'complaint' ? c.complaint : null;
      // 団体・居座り・食べ方（第2版 Phase 3）
      const lead = c?.group ? s.customers.find((x) => x.group?.id === c.group!.id && x.group.leader) : null;
      const lg = lead?.group?.linger;
      const lingering = !!c && c.state === 'afterMeal' && !!lg && s.t < lg.until;
      const waiting = s.queue.length + s.insideQueue.length;
      const bothered = !!c && !c.messy && (c.botheredBy?.length ?? 0) > 0 && (c.state === 'eating' || c.state === 'seated');
      content = h(
        'div',
        null,
        h('div', { class: 'detail-title' }, `${t.seat.index + 1}番席`),
        c ? h('div', { class: 'slot' }, `${o ? MENU[o.menuId]?.name : '注文待ち'}${o?.status === 'served' ? '（食事中）' : ''}`) : h('div', { class: 'slot empty' }, '空席'),
        o ? h('div', { class: 'slot' }, o.callRevealed ? `コール: ${callToShort(o.call)}` : 'コール: まだ聞いていません') : null,
        c && c.state === 'complaint' ? h('div', { class: 'slot bad' }, cp ? `クレーム（${COMPLAINT_CAUSE_LABEL[cp.cause]}）: ${cp.text}` : `クレーム: ${c.complaintReason}`) : null,
        cp?.cause === 'unreasonable' ? h('div', { class: 'slot' }, '無理な要求は ✋断る か 💬説明 でもかまいません') : null,
        c?.group && c.group.size > 1 ? h('div', { class: 'slot' }, `${c.group.size}人連れ`) : null,
        c && c.state === 'afterMeal' && !lingering ? h('div', { class: 'slot' }, '食べ終わって連れを待っている') : null,
        lingering ? h('div', { class: `slot ${waiting > 0 ? 'bad' : 'warn'}` }, `食べ終わっても話し込んでいる${waiting > 0 ? `（${waiting}人が席を待っています）` : ''}`) : null,
        c?.messy && c.messy.count > 0 ? h('div', { class: `slot ${c.messy.calmed ? '' : 'bad'}` }, c.messy.calmed ? '食べ方を改めてくれた' : `食べ方が汚い（${c.messy.count}回こぼした）。☝️注意・🧻周りを拭く・🚪退店を促す`) : null,
        bothered ? h('div', { class: 'slot warn' }, '隣の客の食べ方を嫌がっている（💺別の席へ移ってもらえます）') : null,
        // YouTuber の撮影・テレビ取材の出演者（第2版 11・12）
        c?.special?.film?.filming === 'filming'
          ? h('div', { class: `slot ${c.special.film.permission === 'permitted' ? 'good' : 'bad'}` }, c.special.film.permission === 'permitted' ? '🎥 撮影中（許可済み）' : '📵 許可なく撮影している（📋ルールを説明・📵やめるよう伝える・🚪退店）')
          : null,
        c?.special?.kind === 'tv_performer' ? h('div', { class: 'slot good' }, '📺 テレビ取材の出演者。食べ終えてもらえば取材は成功') : null,
        t.seat.dirt > 0.05 ? h('div', { class: 'slot warn' }, `カウンターの汚れ ${Math.round(t.seat.dirt * 100)}%`) : null,
      );
    }
    if (key === this.lastDetailKey || this.detailPressed) return;
    this.lastDetailKey = key;
    if (content) {
      replace(this.detail, content);
      this.detail.style.display = 'block';
    } else {
      replace(this.detail);
      this.detail.style.display = 'none';
    }
  }

  /** 仕込みの台の状態の1行（統合修正 v2.0 FIX-002: 台ごとの状態・担当・進み具合） */
  private prepStationLine(s: GameState, id: string): { key: string; el: HTMLElement | null } {
    const v = prepStationViews(s).find((x) => x.id === id);
    if (!v) return { key: '', el: null };
    const who = v.state === 'PREPARING' ? `${v.recipeName ?? ''}・${v.actorName ?? '自動'}${v.progress !== null ? ` ${Math.round(v.progress * 100)}%` : ''}` : v.state === 'COMPLETED' ? `${v.recipeName ?? ''}` : v.reason ?? (v.heading ? `${v.actorName ?? ''}が向かっています` : '');
    const text = `状態: ${PREP_STATION_STATE_LABEL[v.state]}${who ? `（${who}）` : ''}`;
    return { key: text, el: h('div', { class: `slot pstate-line ${v.state.toLowerCase()}`, 'data-prep-state': v.state }, text) };
  }

  /** 仕込みの量の選択の印（変わったら説明の欄を描き直す） */
  private prepKey(role: string): string {
    return Object.values(PREP_RECIPES)
      .filter((r) => r.station === role)
      .map((r) => this.prepMult.get(r.id) ?? 1)
      .join(',');
  }

  /** 設備の仕込みのレシピごとに、量を選ぶボタン（選んだ量で「仕込む」ボタンが仕込む） */
  private prepAmountRows(s: GameState, role: string): HTMLElement | null {
    const list = Object.values(PREP_RECIPES).filter((r) => r.station === role && prepScales(r).length > 1 && (!r.unlock || s.career.unlocked.includes(r.unlock)));
    if (list.length === 0) return null;
    return h(
      'div',
      { class: 'prep-amount', 'data-prep-amount': role },
      list.map((r) => {
        const cur = this.prepMult.get(r.id) ?? 1;
        return h(
          'div',
          { class: 'slot prep-amount-row' },
          h('span', { class: 'slot-main' }, r.name),
          h(
            'span',
            { class: 'chips' },
            prepScales(r).map((m) =>
              h(
                'button',
                {
                  class: `mini ${m === cur ? 'on' : 'ghost'}`,
                  'data-prep-mult': `${r.id}:${m}`,
                  onclick: () => {
                    this.prepMult.set(r.id, m);
                    this.lastDetailKey = '';
                    this.acc = 1;
                  },
                },
                prepAmountText(r, m).replace(/^\S+ /, ''),
              ),
            ),
          ),
        );
      }),
    );
  }

  private actWith(verb: string, args: Record<string, number>): void {
    if (!this.focus) return;
    void this.host.act({ type: 'interact', targetId: this.focus.id, verb, args }).then((r) => {
      if (!r.ok && r.reason) toast(this.root, r.reason, 'warn', 1800);
    });
  }

  dispose(): void {
    this.el.remove();
  }
}

interface ActButton {
  el: HTMLButtonElement;
  /** 今このボタンが表す操作（押したときに読む） */
  v: VerbInfo;
  icon: HTMLElement;
  label: HTMLElement;
  badge: HTMLElement;
  keyHint: HTMLElement;
}

function connLabel(c: string): string {
  return ({ connecting: '接続中…', reconnecting: '再接続中…', paused: '一時停止', closed: '切断', online: 'オンライン', local: '' } as Record<string, string>)[c] ?? c;
}

/** 注文の進み具合（丼・麺・完成） */
function orderProgress(s: GameState, o: Order): string {
  const b = bowlForOrder(s, o.id);
  if (b && isBowlComplete(b.contents)) return '完成';
  const parts: string[] = [];
  if (b) parts.push('丼');
  if (noodlesStartedFor(s, o.id)) parts.push('麺');
  return parts.join('・') || '—';
}

/** 動詞の追加引数 */
function argsFor(s: GameState, verb: string, _t: Target): Record<string, number> | undefined {
  if (verb === 'bowls_take') {
    const need = waitingOrders(s).filter((o) => !bowlForOrder(s, o.id)).length;
    return { count: Math.max(1, Math.min(6, need || 4)) };
  }
  return undefined;
}
