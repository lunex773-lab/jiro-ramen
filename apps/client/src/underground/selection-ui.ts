// 高級カジノの SELECTION POKER の画面（2026-12-22。docs/SELECTION_POKER_PLAN.md。オーナーの指示書: 黒・深紅・金、6 人卓、スマホ対応、
// 交換・BET・RAISE・チョイス・公開・精算の演出、観戦、所持金・賭け額・行動の表示。ほかの人の所持金と債務は出さない）。
// 決まりと勝ち負けはサーバーが決める。手札は公開まで本人にしか届かない。
//   ・自分は手前のまん中、ほかの 5 席は台の周り。まん中に場の合計・最高額・残り時間
//   ・店舗の卓は、参加する前に賭けてもよい店を選び（持ち込み）、おたがいの店の数と評価額の合計を見て承諾してから配る。積むのは店の数
//   ・ほかの人の賭けた額は結果まで、ほかの人の店の中身はずっと届かない（2026-12-22 オーナーの指示）。ベットの間に見えるのは最高額だけ
//   ・下の操作: 参加 → 交換（札を押して選ぶ）→ BET / RAISE・終了 → チョイス（大きな 2 枚の札）→ 公開（席の順に 1 人ずつ）→ 結果の表
import { heCardLabel, SP, SP_HAND_NAMES, spScore, STAKE_BLOCK_TEXT, STAKE_MIN_VALUE, UG_GAME_NAME, type SpAction, type SpChoice, type SpGameRecord, type SpMode, type SpSeatView, type SpStoreLot, type SpView } from '@jiro/core';
import type { SfxId } from '../audio/casino-synth';
import { h, replace, yenStr } from '../ui/dom';
import { avatar, chipTag, playingCard, yenShort } from './casino-ui';
import { countUp, FxLayer, TableAnim, type FxLevel } from './casino-anim';
import { spBidRange, spCanBid, spCues, spDefaultBid, spFitBid, spLeaders, spLotsValue, spLotteryAt, spLotterySeats, spMoved, spMyBid, spOpened, spPickedLots, spSplit, spStarted, spStoreDelta } from './selection-logic';

export interface SelectionUiOps {
  act(a: SpAction): Promise<boolean>;
  /** 席を立つ（座っているとき） */
  leave(): void;
  /** 観戦をやめる */
  close(): void;
  /** 観戦中に「座る」 */
  sit(): void;
  /** 会社の今の所持金（自分だけ） */
  money(): number;
  /** この地下の対戦履歴（読めなければ null） */
  history(): Promise<SpGameRecord[] | null>;
  play(id: SfxId, o?: { delay?: number; gain?: number }): void;
  say(text: string): void;
}

const PHASE: Record<SpView['phase'], [string, string]> = {
  idle: ['OPEN TABLE', '席が空いています'],
  lobby: ['NEXT ROUND', '参加を待っています'],
  consent: ['AGREEMENT', '店の確認'],
  exchange: ['CHANGE', '交換'],
  bet: ['BETTING', 'ベット'],
  tie: ['TIE BREAK', '追加入札'],
  closing: ['CLOSED', 'ベット終了'],
  choice: ['THE CHOICE', 'チョイス'],
  reveal: ['SHOWDOWN', '公開'],
  result: ['RESULT', '結果'],
};
const ACT: Record<string, string> = { bet: 'BET', raise: 'RAISE', end: '終了' };
export const SP_CHOICE_NAME: Record<SpChoice, string> = { strong: 'STRONGER', weak: 'WEAKER' };
const CHOICE_SUB: Record<SpChoice, string> = { strong: '強い手が勝つ', weak: '弱い手が勝つ' };
export const SP_MODE_NAME: Record<SpMode, string> = { money: 'お金', store: '店舗' };

/** 自分から見た席の場所（0 = 自分・手前のまん中、時計回り） */
const SEAT_POS = ['pos-me', 'pos-left', 'pos-top pos-tl', 'pos-top pos-tc', 'pos-top pos-tr', 'pos-right'];

/** 積む額のチップ（円・色・チップに書く字） */
const COINS: [number, string, string][] = [
  [1_000_000, 'c1', '100万'],
  [5_000_000, 'c2', '500万'],
  [10_000_000, 'c3', '1千万'],
  [50_000_000, 'c4', '5千万'],
  [100_000_000, 'c5', '1億'],
];

/** 賭けの量の書き方（お金の卓は円、店舗の卓は店の数） */
const amount = (mode: SpMode | null, n: number) => (mode === 'store' ? `${n}店` : yenShort(n));
/** 店の評価額（1 店） */
const stars = (n: number) => `★${n.toFixed(1)}`;

const card = (c: number | null, extra = '') => playingCard(c === null ? null : heCardLabel(c), extra);

/** 王冠の印（WEAKER は逆さ） */
export function spEmblem(choice: SpChoice): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 64 52');
  s.setAttribute('class', `sp-emblem ${choice}`);
  s.setAttribute('aria-hidden', 'true');
  const g = document.createElementNS(ns, 'g');
  if (choice === 'weak') g.setAttribute('transform', 'rotate(180 32 26)');
  const add = (tag: string, a: Record<string, string>) => {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(a)) e.setAttribute(k, v);
    g.append(e);
  };
  add('path', { d: 'M9 38 L4 13 L19 23 L32 5 L45 23 L60 13 L55 38 Z', class: 'sp-em-body' });
  add('rect', { x: '9', y: '41', width: '46', height: '6', rx: '1.5', class: 'sp-em-body' });
  for (const [x, y] of [['4', '11'], ['32', '4'], ['60', '11']] as const) add('circle', { cx: x, cy: y, r: '3.6', class: 'sp-em-body' });
  add('path', { d: 'M32 20 L37 28 L32 36 L27 28 Z', class: 'sp-em-gem' });
  s.append(g);
  return s;
}

/** ツケの説明（座る前の画面・ルール・積むときの確認で同じ言葉を使う） */
export const SP_TSUKE_NOTE = '所持金で足りない分はツケ（会社の未払金）になります。利息はありませんが、次の営業日の支払いで払い、払えなければ破産します。勝ってもツケは自動では消えません。';

export class SelectionUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private ring: HTMLElement;
  private clock: HTMLElement;
  private moneyEl: HTMLElement;
  private view: SpView | null = null;
  private anim: TableAnim;
  private fx: FxLayer;
  private lastKey = '';
  /** 端末の時計とサーバーの時計のずれ（届いた様子の now から。いちばん遅れの少ないもの） */
  private skew: number | null = null;
  /** 交換で選んでいる札の位置 */
  private picks = new Set<number>();
  /** 積む累計の額 */
  private to = 0;
  private toFor = '';
  /** 送っている途中（二重に押させない） */
  private busy = false;
  /** 最高額が変わって BET / RAISE が入れ替わった直後は押せない（金額だけ積んで権利を取れない押し間違いを防ぐ） */
  private flipUntil = 0;
  private lastKind: 'bet' | 'raise' | null = null;
  /** ツケになる額の確認を済ませた勝負 */
  private tsukeAsk = false;
  private tsukeOk = -1;
  private opened = 0;
  private lotSeat = -1;
  private boardHidden = false;
  private sheet: HTMLElement | null = null;
  private lastSec = -1;
  private stopCount: (() => void) | null = null;
  /** 店舗の卓: 持ち込む店として選んでいるもの（勝負が変わっても、まだ賭けられる店は選んだまま） */
  private storePicks = new Set<string>();
  /** 店舗の卓: 賭けられる店をもう調べた段階・調べられなかった・結果の間に店を選ぶ画面を開いている・賭けられない店を開いている */
  private lotsFor = '';
  private lotsFail = false;
  private pickOpen = false;
  private blockedOpen = false;
  private shownTo = -1;

  constructor(
    private ops: SelectionUiOps,
    private fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.clock = h('b', { class: 'sp-clock', 'data-sp-clock': '' });
    this.ring = h('div', { class: 'sp-ring' }, this.clock);
    this.moneyEl = h('span', { class: 'cas-money', 'data-sp-money': '' });
    this.body = h('div', { class: 'cas-body' });
    this.el = h('div', { class: 'cas cas-sp', 'data-sp-panel': '' }, h('div', { class: 'sp-bg' }), this.body);
    this.anim = new TableAnim(fxLevel);
    this.fx = new FxLayer(this.el, fxLevel);
  }

  /** 盛り上げた曲（追加入札・チョイス・公開の間） */
  bgmEnergy(): number {
    const p = this.view?.phase;
    return p === 'tie' || p === 'closing' || p === 'choice' || p === 'reveal' ? 1 : 0;
  }

  dispose(): void {
    this.stopCount?.();
    this.fx.clear();
  }

  private now(): number {
    return Date.now() + (this.skew ?? 0);
  }

  update(v: SpView): void {
    const prev = this.view;
    const skew = v.now - Date.now();
    this.skew = this.skew === null ? skew : Math.max(this.skew, skew);
    this.view = v;
    if (!prev || prev.round !== v.round || prev.phase !== v.phase) {
      if (v.phase !== 'exchange') this.picks.clear();
      if (v.phase === 'exchange' && prev?.phase !== 'exchange') this.picks.clear();
      this.tsukeAsk = false;
      this.lastSec = -1;
      this.lotSeat = -1;
      if (v.phase !== 'result') {
        this.boardHidden = false;
        this.pickOpen = false;
      }
    }
    for (const c of spCues(prev, v)) {
      this.ops.play(c.id, { delay: c.delay, gain: c.gain });
      if (c.say) this.ops.say(c.say);
    }
    // 積む額: 積める段階に入ったとき・自分が積んだときに決め直す。ほかの人が最高額を上げても、選んだ額は変えない
    if (spCanBid(v)) {
      const k = `${v.round}:${v.phase}:${v.tie?.n ?? 0}:${spMyBid(v)}`;
      if (this.toFor !== k) {
        this.toFor = k;
        this.to = spDefaultBid(v);
        this.lastKind = null;
      }
      const kind = this.to > v.top ? 'raise' : 'bet';
      if (this.lastKind && this.lastKind !== kind) this.flipUntil = performance.now() + 700;
      this.lastKind = kind;
    }
    this.opened = spOpened(v, this.now());
    this.render();
    this.effects(prev, v);
    // 店舗の卓に座って待っている: 賭けられる店を 1 回だけ調べる（調べるたびに市場のサーバーを呼ぶので、段階ごとに 1 回）
    if (v.mode === 'store' && v.phase === 'lobby' && v.me >= 0 && !v.seats[v.me]!.ready && !v.lots && this.lotsFor !== `${v.round}`) {
      this.lotsFor = `${v.round}`;
      void this.askLots();
    }
  }

  /** 店舗の卓: 賭けられる店を市場で調べてもらう（答えは台の様子に入って来る） */
  private async askLots(): Promise<void> {
    this.lotsFail = false;
    const ok = await this.act({ k: 'stores' });
    this.lotsFail = !ok;
    this.render();
  }

  tick(): void {
    const v = this.view;
    if (!v) return;
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
    const now = this.now();
    // 残り時間
    const total = Math.max(1, v.deadline - v.startAt);
    const left = v.deadline > 0 ? Math.max(0, v.deadline - now) : 0;
    const show = v.deadline > 0 && v.phase !== 'reveal';
    const sec = Math.ceil(left / 1000);
    const text = show ? String(sec) : '';
    if (this.clock.textContent !== text) this.clock.textContent = text;
    this.ring.style.setProperty('--p', show ? String(Math.min(1, left / total)) : '0');
    this.ring.classList.toggle('hot', show && sec <= 5);
    this.ring.classList.toggle('off', !show);
    if (show && sec !== this.lastSec) {
      if (sec <= 5 && sec >= 1 && this.lastSec > sec && this.mustAct(v)) this.ops.play('spTick', { gain: 0.5 + (5 - sec) * 0.1 });
      this.lastSec = sec;
    }
    // 公開: 時間で 1 人ずつ開く
    const n = spOpened(v, now);
    if (n !== this.opened) {
      for (let k = this.opened; k < n; k++) this.ops.play('flip', { gain: v.order[k] === v.me ? 1 : 0.85 });
      this.opened = n;
      this.render();
    }
    // 抽選: 光る席が回る
    if (v.phase === 'choice' && v.lottery) {
      const at = spLotteryAt(spLotterySeats(v), v.chooser, now - v.startAt);
      const done = now - v.startAt >= SP.lotteryMs - 900;
      const s = done ? 100 + at : at;
      if (s !== this.lotSeat) {
        this.lotSeat = s;
        if (!done) this.ops.play('spTick', { gain: 0.8 });
        this.render();
      }
    }
    if (this.flipUntil > 0 && performance.now() >= this.flipUntil) {
      this.flipUntil = 0;
      this.render();
    }
  }

  /** 今、自分が決めないといけない（残り 5 秒の音） */
  private mustAct(v: SpView): boolean {
    const s = v.seats[v.me];
    if (!s) return false;
    if (v.phase === 'exchange') return s.inRound && !s.decided;
    if (v.phase === 'choice') return v.chooser === v.me;
    if (v.phase === 'consent') return s.ready && !s.consent;
    return spCanBid(v);
  }

  private inLottery(v: SpView): boolean {
    return v.phase === 'choice' && !!v.lottery && this.now() - v.startAt < SP.lotteryMs - 900;
  }

  private async act(a: SpAction): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    this.render();
    try {
      return await this.ops.act(a);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  // ───────────── 描画 ─────────────

  private render(): void {
    const v = this.view;
    if (!v) return;
    const lot = this.inLottery(v);
    const key = JSON.stringify([v.phase, v.round, v.mode, v.seats, v.me, v.hole, v.fresh, v.limit, v.cash, v.owed, v.top, v.pot, v.tie, v.chooser, v.lottery, v.choice, v.order, v.result, v.log, v.deadline > 0, [...this.picks], this.to, this.busy, this.flipUntil > 0, this.tsukeAsk, this.opened, lot ? this.lotSeat : -9, this.boardHidden, v.lots, v.blocked, [...this.storePicks], this.lotsFail, this.pickOpen, this.blockedOpen]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.anim.begin();
    this.el.dataset.spPhase = v.phase;
    this.el.classList.toggle('weak', v.choice === 'weak');
    this.el.classList.toggle('strong', v.choice === 'strong');
    this.el.classList.toggle('watch', v.me < 0);
    this.el.classList.toggle('store', v.mode === 'store');
    // 店の一覧は、描き直しても見ていた所のまま
    const scrolls = [...this.el.querySelectorAll<HTMLElement>('[data-scroll]')].map((e) => [e.dataset.scroll!, e.scrollLeft, e.scrollTop] as const);
    const base = v.me >= 0 ? v.me : 0;
    const n = v.seats.length;
    const leaders = v.phase === 'result' && v.result ? v.result.winners : spLeaders(v, this.opened);
    const seats = v.seats.map((s, i) => this.seat(v, s, i, (i - base + n) % n, leaders, lot));
    replace(
      this.body,
      this.header(v),
      h('div', { class: 'cas-safe' }, h('div', { class: 'sp-table' }, h('div', { class: 'sp-rim' }), h('div', { class: 'sp-word' }, 'SELECTION')), this.center(v, lot), seats, this.choicePanel(v, lot), this.board(v), this.storePicker(v), this.consentPanel(v)),
      h('div', { class: 'cas-controls', 'data-sp-controls': '' }, this.controls(v)),
    );
    for (const [k, left, top] of scrolls) if (left > 0 || top > 0) this.el.querySelector(`[data-scroll="${k}"]`)?.scrollTo(left, top);
    // 店舗の卓: 賭ける数を変えたら、最後に選ばれた店の札まで送る
    if (this.shownTo !== this.to) {
      this.shownTo = this.to;
      const last = [...this.el.querySelectorAll<HTMLElement>('.sp-stake.on')].at(-1);
      const strip = last?.parentElement;
      if (last && strip) strip.scrollLeft = Math.max(Math.min(strip.scrollLeft, last.offsetLeft), last.offsetLeft + last.offsetWidth - strip.clientWidth);
    }
    this.anim.end(this.el);
    this.tick();
  }

  private header(v: SpView): HTMLElement {
    const [en, ja] = PHASE[v.phase];
    return h(
      'div',
      { class: 'cas-top' },
      h(
        'div',
        { class: 'cas-info sp-info' },
        h('b', { class: 'sp-brand' }, UG_GAME_NAME.selection),
        v.mode ? h('span', { class: `sp-mode ${v.mode}`, 'data-sp-mode': v.mode }, v.mode === 'store' ? '🏬 店舗の卓' : '💴 お金の卓') : null,
        h('span', { class: 'cas-phase' }, v.round > 0 ? `第 ${v.round} 戦・${ja}` : ja),
        v.me < 0 ? h('span', { class: 'sp-watching', 'data-sp-watching': '' }, '👁 観戦中') : null,
        h('i', { class: 'sp-en' }, en),
      ),
      h(
        'div',
        { class: 'cas-right' },
        h('button', { class: 'cas-btn ghost small', type: 'button', 'data-sp-help': '', onclick: () => this.openHelp() }, 'ルール'),
        h('button', { class: 'cas-btn ghost small', type: 'button', 'data-sp-hist': '', onclick: () => void this.openHistory() }, '履歴'),
        v.me >= 0 ? this.moneyEl : null,
        // 勝負の途中で席を立った人は、画面を閉じるだけ（席は結果まで残る）
        v.me >= 0 && !v.seats[v.me]!.leaving
          ? h('button', { class: 'cas-btn ghost small', type: 'button', 'data-sp-leave': '', onclick: () => this.ops.leave() }, '席を立つ')
          : h('button', { class: 'cas-btn ghost small', type: 'button', 'data-sp-close': '', onclick: () => this.ops.close() }, v.me >= 0 ? '画面を閉じる' : '観戦をやめる'),
      ),
    );
  }

  /** 台のまん中: 今の段階・残り時間・場の合計・最高額 */
  private center(v: SpView, lot: boolean): HTMLElement {
    const inRound = spStarted(v);
    const store = v.mode === 'store';
    const ready = v.seats.filter((s) => s?.ready).length;
    let line = '';
    if (v.phase === 'lobby') line = v.deadline > 0 ? `参加 ${ready} 人・まもなく始まります` : `参加 ${ready} 人（2 人から始まります）`;
    else if (v.phase === 'consent') line = `店の数と評価額を確認しています（承諾 ${v.seats.filter((s) => s?.ready && s.consent).length} / ${ready} 人）`;
    else if (v.phase === 'exchange') line = v.seats[v.me]?.inRound && !v.seats[v.me]!.decided ? '取り替える札を選んでください' : 'ほかの人の交換を待っています';
    else if (v.phase === 'bet') line = store ? '賭けた店がいちばん多い人が、勝ち方を選びます' : '最高額の人が、勝ち方を選びます';
    else if (v.phase === 'tie') line = `${store ? '同じ数' : '同額'} ${v.tie?.count ?? 0} 人・追加入札 ${v.tie?.n ?? 1} / ${SP.tieRounds} 回目`;
    else if (v.phase === 'closing') line = store ? '参加費を集め、賭けた店を確かめています…' : '賭け金を集めています…';
    else if (v.phase === 'choice') line = lot ? `${store ? '同じ数' : '同額'}の ${v.lottery} 人から、抽選でチョイス権を決めます` : `${v.seats[v.chooser]?.name ?? ''} が勝ち方を選んでいます`;
    else if (v.phase === 'reveal' && v.choice) line = CHOICE_SUB[v.choice];
    else if (v.phase === 'result' && v.result) line = v.result.winners.length > 1 ? `共同勝利（${v.result.winners.length} 人で等分${store ? '・店は元の持ち主へ' : ''}）` : '総取り';
    // だれの額かは出さない（自分が最高額にいるかどうかだけ、自分に出す）
    const top = inRound && v.top > 0 && (v.phase === 'bet' || v.phase === 'tie' || v.phase === 'closing');
    const sealed = inRound && v.phase !== 'exchange' && v.phase !== 'result';
    const total = v.phase === 'result' && store && v.result ? v.result.rows.reduce((a, x) => a + x.bid, 0) : null;
    const potEl = inRound
      ? h(
          'div',
          { class: 'sp-pot', 'data-sp-pot': String(v.pot ?? '') },
          h('small', null, 'POT'),
          h('b', null, yenStr(v.pot ?? v.antes)),
          total !== null ? h('b', { class: 'st', 'data-sp-potstores': String(total) }, `🏬 ${total}店`) : null,
          sealed ? h('b', { class: 'st', 'data-sp-sealed': '', title: 'だれがいくら賭けたかは、結果で明かします' }, store ? '＋ 🏬 ？店' : '＋ 賭け金 ？') : null,
        )
      : null;
    if (potEl) this.anim.enter(potEl, `pot:${v.round}:${v.pot}:${total}`, 'bump', { dur: 0.3 });
    const verdict = (v.phase === 'reveal' || v.phase === 'result') && v.choice ? h('div', { class: `sp-verdict ${v.choice}`, 'data-sp-choice': v.choice }, spEmblem(v.choice), h('b', null, SP_CHOICE_NAME[v.choice])) : null;
    if (verdict) this.anim.enter(verdict, `verdict:${v.round}`, 'stampbig', { delay: 2.0, dur: 0.5 });
    return h(
      'div',
      { class: 'sp-center' },
      potEl,
      // 残り時間は、チョイスの札の間・下の帯（結果・店を選ぶ・承諾）に出すこともある
      verdict ?? (this.picking(v, lot) || (v.phase === 'consent' && v.seats[v.me]?.ready) || this.choosingStores(v) ? null : this.ring),
      h('div', { class: 'sp-line', 'data-sp-line': '' }, line),
      top ? h('div', { class: 'sp-top', 'data-sp-top': String(v.top) }, store ? '最高 ' : '最高額 ', h('b', null, store ? `${v.top}店` : yenStr(v.top)), v.me >= 0 && spMyBid(v) === v.top ? h('i', { class: 'me', 'data-sp-topme': '' }, v.phase === 'tie' ? 'あなたも並んでいます' : 'あなたも最高額') : null) : null,
    );
  }

  private seat(v: SpView, s: SpSeatView | null, i: number, r: number, leaders: number[], lot: boolean): HTMLElement {
    const pos = SEAT_POS[r]!;
    if (!s) return h('div', { class: `sp-seat empty ${pos}` }, h('div', { class: 'sp-empty' }, '空席'));
    const mine = i === v.me;
    const store = v.mode === 'store';
    const inRound = spStarted(v);
    const playing = inRound && s.inRound;
    const at = v.order.indexOf(i);
    const open = at >= 0 && at < this.opened;
    const opening = v.phase === 'reveal' && at >= 0 && at === this.opened - 1;
    const lead = leaders.includes(i);
    const chooser = v.chooser === i && !lot;
    const lotOn = lot && this.lotSeat === i;
    // 最高額の印は自分にだけ付く（ほかの人の額は届かない）
    const top = mine && (v.phase === 'bet' || v.phase === 'tie') && playing && v.top > 0 && s.bid === v.top;

    // 札（自分は大きく、ほかの人は裏。公開で表になる）
    let cards: HTMLElement | null = null;
    if (playing) {
      const own = mine ? v.hole : null;
      const list: (number | null)[] = own ?? (open && s.hand ? s.hand : [null, null, null, null, null]);
      const picking = mine && v.phase === 'exchange' && !s.decided && !this.busy;
      const from = () => this.el.querySelector('.sp-center');
      cards = h(
        'div',
        { class: `sp-cards${mine ? ' big' : open ? ' open' : ''}`, ...(mine ? { 'data-sp-hole': '' } : {}) },
        list.map((c, k) => {
          const el = card(c, mine ? ' big' : ' sm');
          // 配る・取り替えて来た札（自分は来た位置、ほかの人は枚数だけ）。公開のときは裏から表へめくる
          const swapped = v.phase === 'exchange' ? false : mine ? v.fresh.includes(k) : k < (s.drew ?? 0);
          this.anim.enter(el, `c:${v.round}:${i}:${k}:${swapped ? 1 : 0}`, 'deal', { from, dur: 0.34, delay: swapped ? 0.35 + k * 0.08 : 0.5 + (k * 6 + r) * 0.06 });
          if (!mine) this.anim.face(el, `f:${v.round}:${i}:${k}`, c !== null, { delay: k * 0.09 });
          if (swapped && mine && (v.phase === 'bet' || v.phase === 'tie')) el.classList.add('fresh');
          if (!mine) return el;
          const b = h('button', { class: `sp-card-b${this.picks.has(k) ? ' picked' : ''}`, type: 'button', 'data-sp-card': String(k), disabled: !picking, 'aria-pressed': String(this.picks.has(k)), 'aria-label': `${heCardLabel(c ?? 0)} を取り替える` }, el);
          b.addEventListener('click', () => this.togglePick(k));
          return b;
        }),
      );
    }
    const name = h('span', { class: 'sp-name' }, `${s.name}${s.away ? '（切断中）' : ''}`);
    // 行動状態
    let state = '';
    let cls = '';
    if (v.phase === 'consent' && s.ready) (state = s.consent ? '承諾' : '確認中'), (cls = s.consent ? 'ready' : '');
    else if (!inRound) {
      state = s.ready ? '参加' : '待機';
      cls = s.ready ? 'ready' : 'idle';
    } else if (!s.inRound) state = '見学';
    else if (s.out) (state = '失格'), (cls = 'out');
    else if (v.phase === 'exchange') (state = s.decided ? '交換を決定' : '交換中'), (cls = s.decided ? 'end' : '');
    else if (v.phase === 'bet' || v.phase === 'tie') {
      // ほかの人は、積んだかどうか・（追加入札では）並んでいるかどうかを出さない
      if (v.phase === 'tie' && !mine) state = '';
      else if (v.phase === 'tie' && !v.tie?.mine) (state = '終了'), (cls = 'end');
      else if (s.done) (state = '終了'), (cls = 'end');
      else if (s.act) (state = ACT[s.act]!), (cls = s.act);
      else state = mine ? '考え中' : 'ベット中';
    } else if (v.phase === 'closing') (state = '終了'), (cls = 'end');
    else if (chooser) (state = 'チョイス権'), (cls = 'choice');
    if (s.leaving) state = state ? `${state}・退席` : '退席';
    const badge = state ? h('div', { class: `sp-act ${cls}`, 'data-sp-act': state }, state) : null;
    if (badge && (cls === 'bet' || cls === 'raise' || cls === 'end' || cls === 'choice')) this.anim.enter(badge, `act:${v.round}:${v.phase}:${i}:${state}:${s.bid}`, 'pop', { dur: 0.28 });
    // 額が届いていない（結果まで伏せられている）人は「？」。店舗の卓は、持ち込んだ数だけ分かる
    const own = s.brought?.n ?? 0;
    const bidEl = !playing
      ? null
      : s.bid === null
        ? h('div', { class: 'sp-bid', 'data-sp-bid': '', title: '賭けた量は、結果で明かします' }, store ? h('span', { class: 'sp-stchip hid' }, `🏬 ？/${own}店`) : h('div', { class: 'cas-chip hid' }, h('span', { class: 'cas-chip-dot' }), '？'))
        : h('div', { class: 'sp-bid', 'data-sp-bid': String(s.bid) }, store ? h('span', { class: `sp-stchip${s.bid > 0 ? '' : ' zero'}` }, v.phase === 'result' ? `🏬 ${s.bid}店` : `🏬 ${s.bid}/${own}店`) : chipTag(s.bid));
    if (bidEl) this.anim.enter(bidEl, `bid:${v.round}:${i}:${s.bid}`, 'chipin', { dur: 0.32 });
    const drew = playing && s.drew !== null && v.phase !== 'exchange' && !open ? h('span', { class: 'sp-drew' }, s.drew === 0 ? '交換なし' : `${s.drew}枚交換`) : null;
    const hn = mine && v.hole ? spScore(v.hole).name : open ? s.handName : null;
    const hand = playing && hn ? h('div', { class: `sp-hand${lead && open ? ' lead' : ''}`, ...(mine ? { 'data-sp-myhand': '' } : {}) }, hn) : null;
    if (hand && !mine) this.anim.enter(hand, `hn:${v.round}:${i}`, 'pop', { delay: 0.5, dur: 0.35 });
    const got = v.phase === 'result' && v.result && store ? spStoreDelta(v.result, i) : 0;
    const won = v.phase === 'result' && v.result?.shares[i] ? h('div', { class: 'sp-won' }, `+${yenShort(v.result.shares[i]!)}${got > 0 ? `・+${got}店` : ''}`) : null;
    if (won) this.anim.enter(won, `won:${v.round}:${i}`, 'pop', { delay: 1.1, dur: 0.45 });
    const crown = lead && open ? h('div', { class: `sp-crown${v.phase === 'result' ? ' win' : ''}` }, spEmblem(v.choice ?? 'strong')) : top ? h('div', { class: 'sp-crown top' }, '◆') : null;
    if (crown && lead) this.anim.enter(crown, `crown:${v.round}:${i}:${v.phase}`, 'pop', { delay: v.phase === 'result' ? 0.2 : 0.7, dur: 0.35 });
    const klass = `sp-seat ${pos}${mine ? ' mine' : ''}${top ? ' top' : ''}${(chooser && v.phase === 'choice') || lotOn ? ' chooser' : ''}${opening ? ' opening' : ''}${v.phase === 'result' && playing ? (leaders.includes(i) ? ' win' : ' lose') : ''}${lead && open ? ' lead' : ''}${inRound && !s.inRound ? ' out' : ''}`;
    const who = h('div', { class: 'sp-who' }, h('div', { class: 'sp-avwrap' }, avatar(s.name), crown), h('div', { class: 'sp-plate' }, name, playing ? bidEl : null));
    if (mine) return h('div', { class: klass, 'data-sp-seat': String(i) }, h('div', { class: 'sp-mycards' }, cards, hand), h('div', { class: 'sp-myside' }, badge, who, h('div', { class: 'sp-sub' }, drew, won)));
    return h('div', { class: klass, 'data-sp-seat': String(i) }, h('div', { class: 'sp-row' }, who, badge), cards, h('div', { class: 'sp-sub' }, drew, hand, won));
  }

  private togglePick(k: number): void {
    const v = this.view;
    if (!v || v.phase !== 'exchange' || v.seats[v.me]?.decided) return;
    if (this.picks.has(k)) this.picks.delete(k);
    else this.picks.add(k);
    this.ops.play('flip', { gain: 0.6 });
    this.render();
  }

  // ───────────── 操作 ─────────────

  private controls(v: SpView): (HTMLElement | null)[] {
    const s = v.seats[v.me];
    if (!s) {
      const free = v.seats.some((x) => !x);
      return [h('div', { class: 'cas-bar sp-bar' }, h('span', { class: 'cas-bar-label' }, v.phase === 'idle' ? 'だれもいません' : '手札は公開まで見えません'), h('button', { class: 'cas-btn gold', type: 'button', 'data-sp-sit': '', disabled: !free, onclick: () => this.ops.sit() }, free ? 'この卓に座る' : '満席です'))];
    }
    if (v.phase === 'consent') return this.consentControls(v, s);
    if (v.mode === 'store' && !s.ready && (v.phase === 'lobby' || v.phase === 'result')) return this.storeControls(v);
    if (v.phase === 'lobby' || v.phase === 'result') {
      // 結果の表を出している間は、表の下に出す
      const next = v.phase === 'result';
      return [
        h(
          'div',
          { class: 'cas-bar sp-bar' },
          next ? h('div', { class: 'sp-next', title: '次の勝負まで' }, this.ring) : null,
          s.ready
            ? h('span', { class: 'cas-bar-label' }, next ? '次の勝負に参加します' : 'ほかの人を待っています')
            : h('span', { class: 'cas-bar-label' }, `参加費 ${yenShort(v.ante)}・勝てば全員分`),
          s.ready
            ? h('button', { class: 'cas-btn ghost', type: 'button', 'data-sp-unready': '', disabled: this.busy, onclick: () => void this.act({ k: 'ready', on: false }) }, '取り消す')
            : h('button', { class: 'cas-btn gold big', type: 'button', 'data-sp-ready': '', disabled: this.busy, onclick: () => void this.act({ k: 'ready', on: true }) }, next ? '次も参加する' : '参加する'),
          next && this.boardHidden && !this.pickOpen ? h('button', { class: 'cas-btn ghost', type: 'button', onclick: () => this.toggleBoard(false) }, '結果の表') : null,
        ),
      ];
    }
    if (s.leaving) return [h('div', { class: 'cas-bar sp-bar' }, h('span', { class: 'cas-bar-label' }, '席を立ちました。この勝負の結果までは残ります'))];
    if (!s.inRound) return [h('div', { class: 'cas-bar sp-bar' }, h('span', { class: 'cas-bar-label' }, 'この勝負は見学です（次の勝負から参加できます）'))];
    if (v.phase === 'exchange') {
      if (s.decided) return [h('div', { class: 'cas-bar sp-bar' }, h('span', { class: 'cas-bar-label' }, '交換を決めました。全員が決めると配ります'))];
      const n = this.picks.size;
      return [
        h(
          'div',
          { class: 'cas-bar sp-bar' },
          h('span', { class: 'cas-bar-label' }, '札を押して選ぶ（1 回だけ）'),
          n > 0 ? h('button', { class: 'cas-btn ghost', type: 'button', onclick: () => (this.picks.clear(), this.render()) }, '選び直す') : null,
          h('button', { class: `cas-btn big ${n > 0 ? 'crimson' : 'gold'}`, type: 'button', 'data-sp-swap': String(n), disabled: this.busy, onclick: () => void this.act({ k: 'swap', idx: [...this.picks].sort((a, b) => a - b) }) }, n > 0 ? `${n} 枚を交換` : '交換しない'),
        ),
      ];
    }
    if (spCanBid(v)) return [v.mode === 'store' ? this.storeBid(v) : this.bidPanel(v)];
    if (v.phase === 'bet') return [h('div', { class: 'cas-bar sp-bar' }, h('span', { class: 'cas-bar-label' }, spMyBid(v) >= v.limit ? (v.mode === 'store' ? '持ち込んだ店を全部賭けました。勝敗には最後まで残ります' : '出せる上限まで賭けました。勝敗には最後まで残ります') : 'ベットを終了しました。勝敗には最後まで残ります'))];
    if (v.phase === 'tie') return [h('div', { class: 'cas-bar sp-bar' }, h('span', { class: 'cas-bar-label' }, v.tie?.mine ? '追加入札を終えました' : `${v.mode === 'store' ? '同じ数' : '同額'}の人が追加入札をしています`))];
    return [];
  }

  /** ベット: チップで足す・そろえる・上限・終了。押すボタンは、最高額を超えるなら RAISE、超えないなら BET */
  private bidPanel(v: SpView): HTMLElement {
    const my = spMyBid(v);
    const { min, max } = spBidRange(v);
    const kind = this.to > v.top ? 'raise' : 'bet';
    const { tsuke } = spSplit(v, this.to);
    const set = (n: number) => {
      this.to = spFitBid(v, n);
      this.lastKind = this.to > v.top ? 'raise' : 'bet';
      this.tsukeAsk = false;
      this.render();
    };
    const input = h('input', {
      class: 'cas-amount sp-amount',
      type: 'text',
      inputmode: 'numeric',
      value: String(Math.floor(this.to / 10_000)),
      'data-sp-amount': '',
      'aria-label': '賭け金の合計（万円）',
      onchange: (e: Event) => set(Math.round(Number((e.target as HTMLInputElement).value.replace(/[^0-9]/g, '')) * 10_000)),
    });
    const locked = this.busy || this.flipUntil > 0;
    return h(
      'div',
      { class: 'sp-bidbox', 'data-sp-bidbox': '' },
      h(
        'div',
        { class: 'sp-bidrow' },
        COINS.map(([n, c, label]) => h('button', { class: `cas-coin ${c}`, type: 'button', 'data-sp-coin': String(n), 'aria-label': `${label}円を足す`, disabled: this.to >= max, onclick: () => set(this.to + n) }, label)),
        h('div', { class: 'sp-quick' }, h('button', { class: 'cas-btn ghost sq', type: 'button', 'data-sp-min': '', onclick: () => set(min) }, '最小'), v.top > my ? h('button', { class: 'cas-btn ghost sq', type: 'button', 'data-sp-even': '', onclick: () => set(v.top) }, '並ぶ') : null, h('button', { class: 'cas-btn ghost sq', type: 'button', 'data-sp-over': '', onclick: () => set(v.top + v.unit) }, '超える'), h('button', { class: 'cas-btn ghost sq', type: 'button', 'data-sp-max': '', onclick: () => set(max) }, '上限')),
      ),
      h(
        'div',
        { class: 'sp-bidrow' },
        h('div', { class: 'sp-total' }, h('span', { class: 'sp-in' }, '合計 ', input, ' 万円'), h('small', { class: tsuke > 0 ? 'warn' : '' }, tsuke > 0 ? `うちツケ ${yenShort(tsuke)}` : `今 ${yenShort(my)} → +${yenShort(this.to - my).slice(1)}`)),
        h(
          'button',
          { class: `cas-btn big ${tsuke > 0 && this.tsukeAsk ? 'danger' : kind === 'raise' ? 'crimson' : 'gold'}`, type: 'button', 'data-sp-bidbtn': kind, disabled: locked, onclick: () => void this.bid(v, kind) },
          tsuke > 0 && this.tsukeAsk ? `ツケ ${yenShort(tsuke)} で確定` : kind === 'raise' ? 'RAISE' : 'BET',
          h('small', null, tsuke > 0 && this.tsukeAsk ? '払えなければ破産' : `${yenShort(this.to)}${kind === 'raise' ? '・チョイス権へ' : ''}`),
        ),
        h('button', { class: 'cas-btn fold', type: 'button', 'data-sp-end': '', disabled: this.busy, onclick: () => void this.act({ k: 'end' }) }, '終了', h('small', null, 'もう積まない')),
      ),
    );
  }

  // ───────────── 店舗の卓 ─────────────

  /** 店の札（選ぶ・見る） */
  private lotBody(x: SpStoreLot): (HTMLElement | null)[] {
    return [
      h('b', { class: 'nm' }, x.name),
      h('span', { class: 'v' }, yenShort(x.value)),
      h('span', { class: 'pl' }, `📍${x.place || '地域なし'}`),
      h('span', { class: 'rp' }, stars(x.rep)),
      h('span', { class: 'in' }, `${x.seats}席・👥${x.staff}人`),
      h('span', { class: `pf${x.profit < 0 ? ' neg' : ''}` }, `利益 ${x.profit < 0 ? '−' : ''}${yenShort(Math.abs(x.profit))}/日`),
      h('span', { class: 'bd' }, `設備 ${yenShort(x.equipment)}・在庫 ${yenShort(x.stock)}`),
    ];
  }

  /** 店を選ぶ画面が出ている（参加する前。結果の間は、押したら開く） */
  private choosingStores(v: SpView): boolean {
    const s = v.seats[v.me];
    return v.mode === 'store' && !!s && !s.ready && !s.leaving && (v.phase === 'lobby' || (v.phase === 'result' && this.pickOpen));
  }

  private storePicker(v: SpView): HTMLElement | null {
    if (!this.choosingStores(v)) return null;
    const lots = v.lots;
    const others = v.seats.filter((x) => x?.ready);
    const el = h(
      'div',
      { class: 'sp-lots', 'data-sp-lots': '' },
      h(
        'div',
        { class: 'sp-lots-t' },
        h('b', null, '賭けてもよい店を選ぶ'),
        h('span', null, '選んだ店の数が、この勝負で賭けられる上限です。評価額の低い店から順に賭けます'),
        others.length > 0 ? h('small', { 'data-sp-others': String(others.length) }, `参加 ${others.length}人: ${others.map((x) => x!.name).join('・')}`) : null,
        v.phase === 'result' ? h('button', { class: 'cas-btn ghost sq', type: 'button', 'aria-label': '閉じる', onclick: () => this.openPicker(false) }, '✕') : null,
      ),
      h(
        'div',
        { class: 'sp-lots-g', 'data-scroll': 'lots' },
        lots === null
          ? h('div', { class: 'sp-lots-none' }, this.lotsFail ? '賭けられる店を調べられませんでした' : '賭けられる店を調べています…', this.lotsFail ? h('button', { class: 'cas-btn ghost small', type: 'button', 'data-sp-lotsretry': '', disabled: this.busy, onclick: () => void this.askLots() }, 'もう一度') : null)
          : lots.length === 0
            ? h('div', { class: 'sp-lots-none' }, `賭けられる店がありません。評価額 ${yenShort(STAKE_MIN_VALUE)} 以上の支店が必要です`)
            : lots.map((x) => {
                const on = this.storePicks.has(x.id);
                return h('button', { class: `sp-lot${on ? ' on' : ''}`, type: 'button', 'data-sp-lot': x.id, 'aria-pressed': String(on), disabled: this.busy, onclick: () => this.toggleLot(x.id) }, h('i', { class: 'ck' }, on ? '✓' : ''), ...this.lotBody(x));
              }),
        v.blocked.length > 0
          ? h(
              'details',
              { class: 'sp-blocked', open: this.blockedOpen, 'data-sp-blocked': String(v.blocked.length), ontoggle: (e: Event) => (this.blockedOpen = (e.target as HTMLDetailsElement).open) },
              h('summary', null, `賭けられない店 ${v.blocked.length}店`),
              v.blocked.map((x) => h('div', null, h('b', null, x.name), h('span', null, STAKE_BLOCK_TEXT[x.why]))),
            )
          : null,
      ),
    );
    this.anim.enter(el, `lots:${v.round}:${v.phase}`, 'pop', { dur: 0.25 });
    return el;
  }

  private toggleLot(id: string): void {
    if (this.storePicks.has(id)) this.storePicks.delete(id);
    else this.storePicks.add(id);
    this.ops.play('chip', { gain: 0.6 });
    this.render();
  }

  private openPicker(on: boolean): void {
    this.pickOpen = on;
    this.render();
    // 店の持ち主が変わっているので、もう一度調べる
    if (on) void this.askLots();
  }

  /** 参加する前の下の操作 */
  private storeControls(v: SpView): (HTMLElement | null)[] {
    const next = v.phase === 'result';
    if (next && !this.pickOpen) {
      return [
        h(
          'div',
          { class: 'cas-bar sp-bar' },
          h('div', { class: 'sp-next', title: '次の勝負まで' }, this.ring),
          h('span', { class: 'cas-bar-label' }, `参加費 ${yenShort(v.ante)}・賭ける店を選んで参加`),
          h('button', { class: 'cas-btn gold big', type: 'button', 'data-sp-nextstores': '', disabled: this.busy, onclick: () => this.openPicker(true) }, '次の店を選ぶ'),
          this.boardHidden ? h('button', { class: 'cas-btn ghost', type: 'button', onclick: () => this.toggleBoard(false) }, '結果の表') : null,
        ),
      ];
    }
    const picked = spPickedLots(v, this.storePicks);
    const short = Math.max(0, v.ante - Math.max(0, this.ops.money()));
    return [
      h(
        'div',
        { class: 'cas-bar sp-bar' },
        next || v.deadline > 0 ? h('div', { class: 'sp-next', title: next ? '次の勝負まで' : '参加の残り時間' }, this.ring) : null,
        h(
          'span',
          { class: 'cas-bar-label', 'data-sp-picked': String(picked.length) },
          picked.length > 0 ? `${picked.length}店・評価額 ${yenShort(spLotsValue(picked))} ＋ 参加費 ${yenShort(v.ante)}` : `参加費 ${yenShort(v.ante)} ＋ 店`,
          short > 0 ? h('small', { class: 'sp-short' }, `（うち ${yenShort(short)} はツケ）`) : null,
        ),
        h(
          'button',
          { class: 'cas-btn gold big', type: 'button', 'data-sp-ready': '', disabled: this.busy || picked.length === 0, onclick: () => void this.act({ k: 'ready', on: true, stores: picked.map((x) => x.id) }) },
          picked.length > 0 ? `${picked.length}店で参加する` : '店を選んでください',
        ),
      ),
    ];
  }

  /** 承諾する画面（座っている人だけ）。自分の店は中身まで、ほかの人の店は数と評価額の合計だけ（中身はサーバーから届かない） */
  private consentPanel(v: SpView): HTMLElement | null {
    if (v.phase !== 'consent' || v.me < 0) return null;
    const list = v.seats.flatMap((s, i) => (s?.ready ? [{ s, i }] : []));
    // 相手を先に（自分の店が多いと、スマホでは送らないと見えなくなるため）
    list.sort((a, b) => Number(a.i === v.me) - Number(b.i === v.me) || a.i - b.i);
    const sum = (s: SpSeatView) => [h('span', { class: 'n' }, `🏬 ${s.brought?.n ?? 0}店`), h('span', { class: 'sum' }, '評価額の合計 ', h('b', null, yenShort(s.brought?.value ?? 0)))];
    const el = h(
      'div',
      { class: 'sp-lots sp-consent', 'data-sp-consent': '' },
      h('div', { class: 'sp-lots-t' }, h('b', null, '賭ける店の確認'), h('span', null, '全員が承諾すると配ります。負けた人が賭けた店は、従業員・設備・在庫ごと勝った人のものになります。相手の店の中身は、手に入れるまで分かりません')),
      h(
        'div',
        { class: 'sp-consent-g', 'data-scroll': 'consent' },
        list.map(({ s, i }) =>
          h(
            'section',
            { class: `${i === v.me ? 'me' : 'they'}${s.consent ? ' ok' : ''}`, 'data-sp-stake': String(i) },
            h('header', null, h('b', null, s.name), i === v.me ? h('i', { class: 'you' }, 'あなた') : null, ...(i === v.me ? sum(s) : []), h('span', { class: `sp-act ${s.consent ? 'ready' : ''}` }, s.consent ? '承諾' : '確認中')),
            i === v.me ? h('div', { class: 'sp-mylots' }, s.stake.map((x, k) => h('div', { class: 'sp-lot see' }, h('i', { class: 'no' }, String(k + 1)), ...this.lotBody(x)))) : h('footer', null, sum(s)),
          ),
        ),
      ),
    );
    this.anim.enter(el, `consent:${v.startAt}`, 'pop', { dur: 0.3 });
    return el;
  }

  private consentControls(v: SpView, s: SpSeatView): (HTMLElement | null)[] {
    if (!s.ready) return [h('div', { class: 'cas-bar sp-bar' }, h('span', { class: 'cas-bar-label' }, 'この勝負は見学です（次の勝負から参加できます）'))];
    const ring = h('div', { class: 'sp-next', title: '承諾の残り時間' }, this.ring);
    if (s.consent) return [h('div', { class: 'cas-bar sp-bar' }, ring, h('span', { class: 'cas-bar-label' }, '承諾しました。ほかの人を待っています'), h('button', { class: 'cas-btn ghost', type: 'button', 'data-sp-unready': '', disabled: this.busy, onclick: () => void this.act({ k: 'ready', on: false }) }, '取り消す'))];
    return [
      h(
        'div',
        { class: 'cas-bar sp-bar' },
        ring,
        h('button', { class: 'cas-btn ghost', type: 'button', 'data-sp-decline': '', disabled: this.busy, onclick: () => void this.act({ k: 'consent', yes: false }) }, '断る'),
        h('button', { class: 'cas-btn crimson big', type: 'button', 'data-sp-accept': '', disabled: this.busy, onclick: () => void this.act({ k: 'consent', yes: true }) }, '承諾して勝負する', h('small', null, `最大 ${s.stake.length}店を失う可能性があります`)),
      ),
    ];
  }

  /** 店舗の卓のベット: 持ち込んだ店を評価額の低い順に並べ、何店まで賭けるかを選ぶ */
  private storeBid(v: SpView): HTMLElement {
    const s = v.seats[v.me]!;
    const my = spMyBid(v);
    const { min, max } = spBidRange(v);
    const kind = this.to > v.top ? 'raise' : 'bet';
    const set = (n: number) => {
      this.to = spFitBid(v, n);
      this.lastKind = this.to > v.top ? 'raise' : 'bet';
      this.render();
    };
    const locked = this.busy || this.flipUntil > 0;
    const sq = (id: string, label: string, to: number, off = false) => h('button', { class: 'cas-btn ghost sq', type: 'button', [`data-sp-${id}`]: '', disabled: off, onclick: () => set(to) }, label);
    return h(
      'div',
      { class: 'sp-bidbox store', 'data-sp-bidbox': '' },
      h(
        'div',
        { class: 'sp-stakes', 'data-scroll': 'stakes' },
        s.stake.map((x, k) =>
          h(
            'button',
            { class: `sp-stake${k < my ? ' in' : k < this.to ? ' on' : ''}`, type: 'button', 'data-sp-stakebtn': String(k + 1), disabled: k < my, 'aria-label': `${k + 1}店まで賭ける（${x.name}）`, onclick: () => set(k + 1) },
            h('b', null, x.name),
            h('span', null, yenShort(x.value)),
          ),
        ),
      ),
      h(
        'div',
        { class: 'sp-bidrow' },
        h('div', { class: 'sp-quick' }, sq('minus', '−', this.to - 1, this.to <= min), sq('plus', '＋', this.to + 1, this.to >= max), v.top > my ? sq('even', '並ぶ', v.top) : null, sq('over', '超える', v.top + 1, v.top >= max), sq('max', '全部', max)),
        h('div', { class: 'sp-total' }, h('span', { class: 'sp-in' }, `賭ける店 ${this.to} / ${max}店`), h('small', null, `評価額 ${yenShort(spLotsValue(s.stake.slice(0, this.to)))}`)),
        h('button', { class: `cas-btn big ${kind === 'raise' ? 'crimson' : 'gold'}`, type: 'button', 'data-sp-bidbtn': kind, disabled: locked, onclick: () => void this.bid(v, kind) }, kind === 'raise' ? 'RAISE' : 'BET', h('small', null, `${this.to}店${kind === 'raise' ? '・チョイス権へ' : ''}`)),
        h('button', { class: 'cas-btn fold', type: 'button', 'data-sp-end': '', disabled: this.busy, onclick: () => void this.act({ k: 'end' }) }, '終了', h('small', null, 'もう賭けない')),
      ),
    );
  }

  /** 結果: 持ち主が変わった店。中身が届くのは、手に入れた本人（全部）と、失った本人（自分の店だけ） */
  private takenStores(v: SpView): HTMLElement | null {
    const r = v.result!;
    const n = spMoved(r);
    if (r.winners.length > 1) return h('div', { class: 'sp-taken' }, '共同勝利のため、賭けた店は元の持ち主に戻りました');
    if (n === 0) return h('div', { class: 'sp-taken' }, '負けた人が賭けた店はありません');
    const worth = yenShort(r.storesValue ?? 0);
    if (r.stores) {
      return h(
        'div',
        { class: 'sp-taken', 'data-sp-taken': String(n) },
        h('b', null, `手に入れた店（評価額 ${worth}）`),
        h('div', { class: 'sp-taken-l', 'data-scroll': 'taken' }, r.stores.map((x) => h('span', null, `🏬 ${x.name} `, h('small', null, `${yenShort(x.value)}・📍${x.place || '地域なし'}・${stars(x.rep)}`)))),
      );
    }
    const lost = r.rows.find((x) => x.stores && x.stores.length > 0)?.stores ?? [];
    if (lost.length === 0) return h('div', { class: 'sp-taken' }, `${n}店（評価額 ${worth}）が ${r.rows.find((x) => x.seat === r.winners[0])?.name ?? ''} に移りました`);
    return h(
      'div',
      { class: 'sp-taken lost', 'data-sp-lost': String(lost.length) },
      h('b', null, `失った店（評価額 ${yenShort(spLotsValue(lost))}）`),
      h('div', { class: 'sp-taken-l', 'data-scroll': 'taken' }, lost.map((x) => h('span', null, `🏬 ${x.name} `, h('small', null, yenShort(x.value))))),
    );
  }

  private async bid(v: SpView, kind: 'bet' | 'raise'): Promise<void> {
    // ツケになるときは、1 勝負に 1 回だけ、もう一度押して確かめる（払えないと破産するため）
    if (v.mode !== 'store' && spSplit(v, this.to).tsuke > 0 && this.tsukeOk !== v.round) {
      if (!this.tsukeAsk) {
        this.tsukeAsk = true;
        this.flipUntil = performance.now() + 450;
        this.render();
        return;
      }
      this.tsukeOk = v.round;
    }
    this.tsukeAsk = false;
    const ok = await this.act({ k: 'bid', kind, to: this.to });
    // 断られた（最高額が先に変わったなど）: 今の様子から額を決め直す
    if (!ok && this.view && spCanBid(this.view)) {
      this.to = spDefaultBid(this.view);
      this.lastKind = null;
      this.render();
    }
  }

  /** 自分がチョイスする番 */
  private picking(v: SpView, lot: boolean): boolean {
    return v.phase === 'choice' && !lot && v.chooser === v.me && !v.seats[v.me]?.leaving;
  }

  /** チョイス: 権利のある人にだけ、大きな 2 枚の札（間に残り時間） */
  private choicePanel(v: SpView, lot: boolean): HTMLElement | null {
    if (!this.picking(v, lot)) return null;
    const one = (c: SpChoice) => {
      const b = h(
        'button',
        { class: `sp-pick ${c}`, type: 'button', 'data-sp-pick': c, disabled: this.busy, onclick: () => void this.act({ k: 'choose', choice: c }) },
        spEmblem(c),
        h('b', null, SP_CHOICE_NAME[c]),
        h('span', null, CHOICE_SUB[c]),
        h('small', null, c === 'strong' ? '役の強い人が総取り' : '役の順位も数字の比べ方も逆になる'),
      );
      this.anim.enter(b, `pick:${v.round}:${c}`, 'meld', { delay: c === 'strong' ? 0.15 : 0.3, dur: 0.4 });
      return b;
    };
    return h('div', { class: 'sp-choice', 'data-sp-choicepanel': '' }, h('div', { class: 'sp-choice-t' }, 'チョイス権はあなたです。勝ち方を選んでください'), h('div', { class: 'sp-choice-row' }, one('strong'), h('div', { class: 'sp-choice-clock' }, this.ring), one('weak')));
  }

  private toggleBoard(hidden: boolean): void {
    this.boardHidden = hidden;
    this.render();
  }

  /** 結果の表 */
  private board(v: SpView): HTMLElement | null {
    if (v.phase !== 'result' || !v.result || this.boardHidden || this.pickOpen) return null;
    const r = v.result;
    const store = v.mode === 'store';
    const rows = [...r.rows].sort((a, b) => b.net - a.net);
    const delta = (seat: number) => {
      const d = spStoreDelta(r, seat);
      return d > 0 ? `+${d}店` : d < 0 ? `−${-d}店` : '±0店';
    };
    const mine = r.rows.find((x) => x.seat === v.me && r.winners.includes(x.seat));
    const el = h(
      'div',
      { class: 'sp-board', 'data-sp-board': '' },
      h('div', { class: `sp-board-t ${r.choice}` }, spEmblem(r.choice), h('b', null, r.winners.map((i) => r.rows.find((x) => x.seat === i)?.name ?? '').join('・')), h('span', { class: 'sp-board-sum', 'data-sp-sum': '' }, h('small', null, r.winners.length > 1 ? '1 人の受け取り' : '総取り'), yenStr(r.shares[r.winners[0]!] ?? 0), store && spMoved(r) > 0 ? h('b', { class: 'st', 'data-sp-gotstores': String(spMoved(r)) }, ` ＋ 🏬${spMoved(r)}店`) : null), h('button', { class: 'cas-btn ghost sq', type: 'button', 'data-sp-board-close': '', 'aria-label': '表を閉じる', onclick: () => this.toggleBoard(true) }, '✕')),
      h(
        'table',
        null,
        h(
          'tbody',
          null,
          rows.map((x) =>
            h(
              'tr',
              { class: `${r.winners.includes(x.seat) ? 'win' : ''}${x.seat === v.me ? ' me' : ''}`, 'data-sp-row': x.pid },
              h('td', { class: 'n' }, x.name, x.seat === r.chooser ? h('i', { title: 'チョイス権' }, '◆') : null),
              h('td', { class: 'h' }, x.out ? '失格' : x.handName),
              h('td', { class: 'b' }, amount(v.mode, x.bid)),
              store ? h('td', { class: spStoreDelta(r, x.seat) < 0 ? 'minus' : spStoreDelta(r, x.seat) > 0 ? 'plus' : 'b', 'data-sp-storedelta': '' }, delta(x.seat)) : null,
              h('td', { class: x.net >= 0 ? 'plus' : 'minus' }, `${x.net >= 0 ? '+' : ''}${yenShort(x.net)}`),
            ),
          ),
        ),
      ),
      store ? this.takenStores(v) : null,
      v.owed > 0 ? h('div', { class: 'sp-owed', 'data-sp-owed': String(v.owed) }, `あなたのツケ ${yenStr(v.owed)}（次の営業日に支払い${mine ? '。勝っても自動では消えません' : ''}）`) : null,
    );
    this.anim.enter(el, `board:${v.round}`, 'pop', { delay: 2.4, dur: 0.35 });
    return el;
  }

  // ───────────── 演出 ─────────────

  private seatEl(i: number, inner = '.sp-avwrap'): Element | null {
    const s = this.el.querySelector(`[data-sp-seat="${i}"]`);
    return s?.querySelector(inner) ?? s;
  }

  private effects(p: SpView | null, v: SpView): void {
    if (!p) return;
    const center = this.el.querySelector('.sp-center');
    const pot = this.el.querySelector('.sp-pot') ?? center;
    if (v.phase === 'exchange' && p.phase !== 'exchange') v.seats.forEach((s, i) => s?.inRound && this.fx.chips(this.seatEl(i), pot, 3, 0.05));
    if (p.phase === 'exchange' && spStarted(v) && v.phase !== 'exchange') v.seats.forEach((s, i) => s?.drew && this.fx.cards(this.seatEl(i, '.sp-cards'), center, s.drew));
    if (p.phase === 'bet' || p.phase === 'tie') {
      const up = spMyBid(v) - spMyBid(p);
      if (up > 0) this.fx.chips(this.seatEl(v.me), pot, v.mode === 'store' ? 2 + up * 2 : up >= 50_000_000 ? 7 : 4);
      // 最高額が上がった: 自分なら自分の席に、ほかの人なら（だれかは分からないので）台のまん中に出す
      if (v.top > p.top) this.fx.burst(up > 0 && spMyBid(v) === v.top ? this.seatEl(v.me) : center, 'RAISE', 'sp-raise', 850);
    }
    if ((v.phase === 'bet' || v.phase === 'tie') && v.phase === p.phase && v.deadline > p.deadline + 500 && v.startAt === p.startAt) {
      const e = h('div', { class: 'sp-ext' }, '残り時間を延長');
      this.fx.show(e, 1100);
    }
    if (v.phase === 'tie' && (p.phase !== 'tie' || p.tie?.n !== v.tie?.n)) this.fx.burst(center, v.mode === 'store' ? '同じ数' : '同額', 'sp-tie', 1100);
    if (v.phase === 'choice' && p.phase !== 'choice' && !v.lottery) {
      this.fx.flash('sp-gold');
      this.fx.burst(this.seatEl(v.chooser), 'チョイス権', 'sp-right', 1300);
    }
    if (v.phase === 'reveal' && p.phase !== 'reveal' && v.choice) this.verdict(v.choice, v.seats[v.chooser]?.name ?? '');
    if (v.phase === 'result' && p.phase !== 'result' && v.result) {
      for (const w of v.result.winners) {
        this.fx.chips(pot, this.seatEl(w), 8, 0.35);
        this.fx.chips(pot, this.seatEl(w), 8, 0.6);
      }
      const mine = v.result.rows.find((r) => r.seat === v.me);
      if (mine && v.result.winners.includes(v.me)) this.winner(mine.won, spStoreDelta(v.result, v.me));
      else if (mine) this.fx.burst(null, spStoreDelta(v.result, v.me) < 0 ? `−${-spStoreDelta(v.result, v.me)}店` : yenShort(mine.net), 'sp-lose', 1700);
    }
  }

  /** STRONGER / WEAKER の全画面の演出（公開の前置きの間） */
  private verdict(c: SpChoice, who: string): void {
    if (this.fx.k === 0) return;
    this.fx.flash(c === 'strong' ? 'sp-red' : 'sp-dark');
    const box = h('div', { class: `sp-big ${c}`, 'data-sp-big': c }, h('div', { class: 'sp-big-rays' }), h('small', null, `${who} の選択`), spEmblem(c), h('b', null, SP_CHOICE_NAME[c]), h('span', null, CHOICE_SUB[c]));
    box.style.animationDuration = `${2300 * this.fx.k}ms`;
    this.fx.show(box, 2300);
  }

  /** 自分の勝ち: 金の光と数え上がる受け取り */
  private winner(won: number, stores = 0): void {
    if (this.fx.k === 0) return;
    this.fx.flash('sp-gold');
    const num = h('b', null, yenStr(0));
    const box = h('div', { class: 'sp-big win' }, h('div', { class: 'sp-big-rays' }), h('small', null, 'WINNER'), num, stores > 0 ? h('span', { class: 'sp-big-st' }, `🏬 ${stores}店を獲得`) : null, h('div', { class: 'sp-dust' }, Array.from({ length: 22 }, (_, i) => h('i', { style: `left:${(i * 41) % 100}%;animation-delay:${((i * 0.17) % 1.3) * this.fx.k}s` }))));
    box.style.animationDuration = `${2400 * this.fx.k}ms`;
    this.fx.show(box, 2400);
    this.stopCount?.();
    this.stopCount = countUp(num, 0, won, 1100 * this.fx.k, yenStr);
  }

  // ───────────── ルール・対戦履歴 ─────────────

  private openSheet(title: string, body: HTMLElement): void {
    this.sheet?.remove();
    const close = () => {
      this.sheet?.remove();
      this.sheet = null;
    };
    this.sheet = h('div', { class: 'sp-sheet', 'data-sp-sheet': '' }, h('div', { class: 'sp-sheet-in' }, h('div', { class: 'sp-sheet-t' }, h('b', null, title), h('button', { class: 'cas-btn ghost small', type: 'button', 'data-sp-sheet-close': '', onclick: close }, '閉じる')), body));
    this.el.append(this.sheet);
  }

  private openHelp(): void {
    this.openSheet('SELECTION POKER のルール', spRules());
  }

  private async openHistory(): Promise<void> {
    const body = h('div', { class: 'sp-hist' }, h('p', null, '読み込んでいます…'));
    this.openSheet('対戦履歴（この地下・最近 20 戦）', body);
    const games = await this.ops.history();
    if (!body.isConnected) return;
    replace(body, spHistoryNodes(games));
  }
}

/** 決まりの説明（台の「ルール」と、座る前の画面で使う） */
export function spRules(): HTMLElement {
  const li = (t: string) => h('li', null, t);
  return h(
    'div',
    { class: 'sp-rules' },
    h('p', null, '52 枚・5 枚の手札・2〜6 人。いちばん多く賭けた人が、強い手が勝つ STRONGER か、弱い手が勝つ WEAKER かを決めます。勝った人が全員の賭け金を受け取ります。フォールドもコールもなく、全員が最後まで勝敗に残ります。'),
    h(
      'ol',
      null,
      li(`参加: 参加費 ${yenStr(SP.ante)} を賭けます。2 人から始まります`),
      li('交換: 0〜5 枚を 1 回だけ取り替えます'),
      li('ベット: 全員が同時に積みます（100 万円単位）。最高額までは BET、最高額を超えるのは RAISE。最高額が変わると残り時間が延びます。「終了」を押すと、もう積めません。見えるのは最高額だけで、だれがいくら賭けたかは結果の表で明かします'),
      li('最高額が同じ人がいたら、その人たちだけで追加入札（3 回まで）。決まらなければ抽選です。だれが並んだかは伏せたまま進みます'),
      li('チョイス: 最高額の人が STRONGER か WEAKER を選びます（15 秒。選ばなければ STRONGER）'),
      li('公開: 1 人ずつ手札を開き、勝った人が総取り。同じ強さなら等分します'),
    ),
    h('div', { class: 'sp-rank' }, h('div', null, h('b', { class: 'strong' }, 'STRONGER（強い順）'), h('ol', null, [...SP_HAND_NAMES].reverse().map(li))), h('div', null, h('b', { class: 'weak' }, 'WEAKER（勝つ順）'), h('ol', null, SP_HAND_NAMES.map(li)))),
    h('p', null, 'WEAKER は、同じ役の中の数字の比べ方も逆です（いちばん有利なのは 7-5-4-3-2 の役なし。A は強い札なので不利）。'),
    h(
      'div',
      { class: 'sp-storerule' },
      h('b', null, '🏬 店舗の卓'),
      h(
        'ul',
        null,
        li(`参加費 ${yenStr(SP.ante)} のほかに、店を賭けます。参加するときに、賭けてもよい店を選びます（評価額 ${yenStr(STAKE_MIN_VALUE)} 以上。本店・最後の 1 店・今入っている店・壊れた店・工事中の店・今日の閉店後に手を加えた店は賭けられません）`),
        li('おたがいの店の数と評価額の合計を見て、全員が承諾したら配ります。相手の店の名前や中身は見えず、手に入れた人だけに明かされます。評価額は、設備を売った額＋在庫＋最近 7 日の 1 日あたりの利益の 30 日分です'),
        li('賭けた店の数がいちばん多い人が、勝ち方を選びます（評価額の低い店から順に賭けます）'),
        li('勝った人は、負けた人が賭けた店を従業員・設備・在庫ごと全部もらい、参加費も総取りします。賭けなかった店は動きません。共同勝利なら店は元の持ち主に戻り、お金だけ等分します'),
      ),
    ),
    h('p', { class: 'warn' }, SP_TSUKE_NOTE, 'ツケは会社の純資産の範囲までです。'),
    h('p', null, '通信が切れたとき・途中で席を立ったときは、ベット終了の扱いで最後まで勝敗に残ります。'),
  );
}

/** 対戦履歴の一覧 */
export function spHistoryNodes(games: SpGameRecord[] | null): HTMLElement[] {
  if (!games) return [h('p', null, '読み込めませんでした。少し待ってからもう一度開いてください')];
  if (games.length === 0) return [h('p', null, 'まだ対戦がありません')];
  return games.map((g) => {
    const d = new Date(g.at);
    const when = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return h(
      'div',
      { class: 'sp-game', 'data-sp-game': g.id },
      h('div', { class: 'sp-game-t' }, h('span', null, when), h('b', { class: g.choice }, SP_CHOICE_NAME[g.choice]), h('span', null, `${g.chooser}${g.lottery ? '（抽選）' : ''} が選択`), h('span', { class: 'sum' }, `${g.mode === 'store' ? '🏬' : '💴'} 合計 ${yenShort(g.pot)}${g.moved ? `・${g.moved}店（${yenShort(g.movedValue ?? 0)}）が移動` : ''}`)),
      g.rows.map((r) =>
        h(
          'div',
          { class: `sp-game-r${r.win ? ' win' : ''}` },
          h('span', { class: 'n' }, r.win ? '♛ ' : '', r.name),
          h('span', { class: 'sp-cards mini' }, r.hand.map((c) => card(c, ' xs'))),
          h('span', { class: 'h' }, r.handName),
          h('span', { class: 'b' }, amount(g.mode, r.bid)),
          h('span', { class: r.net >= 0 ? 'plus' : 'minus' }, `${r.net >= 0 ? '+' : ''}${yenShort(r.net)}`),
        ),
      ),
    );
  });
}

/**
 * 座る前の画面。だれもいなければ、賭けるもの（お金・店舗）を選ぶ。座っている人がいれば、その卓の賭けるもので座るか、観戦する。
 * 返すのは、座る（mode）・観戦・やめる（null）
 */
export function selectionDialog(root: HTMLElement, name: string, v: SpView | undefined): Promise<SpMode | 'watch' | null> {
  return new Promise((resolve) => {
    const done = (x: SpMode | 'watch' | null) => {
      overlay.remove();
      resolve(x);
    };
    const seated = v?.seats.filter((s) => s) ?? [];
    const full = seated.length >= SP.seats;
    const fixed = seated.length > 0 ? v?.mode ?? null : null;
    const one = (m: SpMode) => {
      return h(
        'button',
        { class: `sp-modecard ${m}`, type: 'button', 'data-sp-modepick': m, disabled: full, onclick: () => done(m) },
        h('i', null, m === 'money' ? '💴' : '🏬'),
        h('b', null, fixed !== null ? `${SP_MODE_NAME[m]}の卓に座る` : m === 'money' ? 'お金を賭ける' : '店舗を賭ける'),
        h('span', null, m === 'money' ? `参加費 ${yenShort(SP.ante)}・上乗せ 100 万円単位・純資産まで` : `参加費 ${yenShort(SP.ante)} と店舗。賭けた店の数でチョイス権を競い、負けると賭けた店を失う`),
        full ? h('small', null, '満席です') : null,
      );
    };
    const overlay = h(
      'div',
      { class: 'modal-overlay' },
      h(
        'div',
        { class: 'modal sp-modal', 'data-sp-dialog': '', 'aria-label': name },
        h('div', { class: 'sp-modal-t' }, spEmblem('strong'), h('h3', null, UG_GAME_NAME.selection), spEmblem('weak')),
        h(
          'div',
          { class: 'sp-modal-b' },
          h('p', { class: 'sp-lead' }, 'いちばん多く賭けた人が、強い手が勝つか弱い手が勝つかを決めます。勝った人が総取り。'),
          h('p', null, seated.length > 0 ? `いま ${seated.map((s) => s!.name).join('・')} が座っています（${seated.length} / ${SP.seats} 人）。` : 'だれもいません。最初に座る人が、賭けるものを選びます（全員が席を立つまで変わりません）。'),
          // 先に座った人がいれば、賭けるものは決まっている（選べない札は出さない）
          h('div', { class: 'sp-modes' }, ...(fixed !== null ? [one(fixed)] : [one('money'), one('store')])),
          h('details', { class: 'sp-details' }, h('summary', null, 'ルールとツケの説明'), spRules()),
        ),
        h('div', { class: 'sp-modal-f' }, h('button', { class: 'btn ghost', type: 'button', 'data-sp-cancel': '', onclick: () => done(null) }, 'やめる'), h('button', { class: 'btn', type: 'button', 'data-sp-watch': '', disabled: seated.length === 0, onclick: () => done('watch') }, '👁 観戦する')),
      ),
    );
    root.appendChild(overlay);
  });
}
