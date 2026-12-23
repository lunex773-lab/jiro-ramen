// 高級カジノのニム零式の画面（2026-12-23。docs/NIM_ZERO_PLAN.md。オーナーの設計書: 黒×金、4 人・3 ラウンド、合計 10 以上にした人が負け）。
// 決まり・合計・勝ち負け・お金はサーバーが決める。手札は本人にしか届かない。
//   ・まん中に合計の大きな数字と 10 の目盛りの輪。左に賭け金、右に直近の札、下に場の履歴
//   ・自分は手前、左 → 向かい → 右の順に時計回り（番もこの順に回る）
//   ・下の操作: 手札を確かめる → FOLD / CALL / RAISE → 札を選んで「提出する」→ ラウンドの結果 → 3 ラウンドの総合結果
//   ・観戦は同じ画面（手札の所に賭けの履歴が出る。手札は届かない）
import { NZ, nzVerify, UG_GAME_NAME, type CsMe, type NzAction, type NzGameRecord, type NzProof, type NzSeatView, type NzView } from '@jiro/core';
import type { SfxId } from '../audio/casino-synth';
import { h, replace, yenStr } from '../ui/dom';
import { avatar } from './casino-ui';
import { countUp, FxLayer, TableAnim, type FxLevel } from './casino-anim';
import { NZ_ACT, NZ_COUNT, NZ_LAND, NZ_TENSE, nzClock, nzCues, nzEndText, nzFitRaise, nzGameNets, nzInLottery, nzIntroLeft, nzLoses, nzLotteryAt, nzMyTurn, nzOutcome, nzPlace, nzRaiseRange, nzRunning, nzSplit, nzSums, nzTense, nzYen } from './nim-logic';

export type NimHistory = (NzGameRecord & { me: number })[];

export interface NimUiOps {
  act(a: NzAction): Promise<boolean>;
  /** 席を立つ（座っているとき） */
  leave(): void;
  /** 観戦をやめる・画面を閉じる */
  close(): void;
  /** 座る・席に戻る */
  sit(): void;
  /** 会社の今の所持金（自分だけ） */
  money(): number;
  /** この地下の対戦履歴・自分の成績・シャッフルの検証のデータ（読めなければ null） */
  history(): Promise<NimHistory | null>;
  stats(): Promise<CsMe | null>;
  proof(round: number): Promise<NzProof | null>;
  play(id: SfxId, o?: { delay?: number; gain?: number; rate?: number }): void;
  say(text: string): void;
}

const PHASE: Record<NzView['phase'], [string, string]> = {
  idle: ['OPEN TABLE', '席が空いています'],
  lobby: ['WAITING', '4 人そろうのを待っています'],
  prep: ['PREPARING', '準備中'],
  deal: ['HAND CHECK', '手札確認'],
  bet: ['BETTING', 'ベッティング'],
  closing: ['LOCKING', '賭け金の確定'],
  play: ['DUEL', '対戦'],
  fall: ['VERDICT', '決着'],
  result: ['ROUND RESULT', 'ラウンド結果'],
  final: ['FINAL RESULT', '総合結果'],
};
/** 自分から見た席の場所（時計回り） */
const POS = ['pos-me', 'pos-left', 'pos-top', 'pos-right'];

/** 上乗せするチップ（円・色・チップに書く字） */
const COINS: [number, string, string][] = [
  [1_000_000, 'c1', '100万'],
  [5_000_000, 'c2', '500万'],
  [10_000_000, 'c3', '1千万'],
  [50_000_000, 'c4', '5千万'],
];

/** ツケの説明（座る前の画面・ルールで同じ言葉を使う） */
export const NZ_TSUKE_NOTE = '所持金で足りない分はツケ（会社の未払金）になります。利息はありませんが、次の営業日の支払いで払い、払えなければ破産します。勝ってもツケは自動では消えません。';

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}¥${Math.abs(n).toLocaleString('ja-JP')}`;
const signedShort = (n: number) => `${n > 0 ? '+' : ''}${nzYen(n)}`;
const tone = (n: number) => (n > 0 ? 'plus' : n < 0 ? 'minus' : 'zero');

/** 数字の札（null は裏） */
export function nzCardEl(v: number | null, extra = ''): HTMLElement {
  if (v === null) return h('div', { class: `nz-card back${extra}` }, h('i', null, '零'));
  return h('div', { class: `nz-card n${v}${extra}`, 'data-nz-face': String(v) }, h('small', null, String(v)), h('b', null, String(v)), h('i', null, v === 0 ? '◇' : '◆'.repeat(v)));
}

const NS = 'http://www.w3.org/2000/svg';
const arc = (r: number, a0: number, a1: number) => {
  const p = (a: number) => `${(100 + r * Math.sin((a * Math.PI) / 180)).toFixed(2)} ${(100 - r * Math.cos((a * Math.PI) / 180)).toFixed(2)}`;
  return `M ${p(a0)} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${p(a1)}`;
};

/** まん中の輪: 10 の目盛り（合計）と、外側の残り時間。描き直しをまたいで同じ要素を使う */
class Gauge {
  readonly el: HTMLElement;
  private segs: SVGPathElement[] = [];
  private time: SVGPathElement;
  readonly num = h('b', { class: 'nz-num', 'data-nz-total': '' });
  readonly label = h('small', { class: 'nz-glabel' });
  readonly sub = h('span', { class: 'nz-gsub' });
  private last = '';

  constructor() {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 200 200');
    s.setAttribute('aria-hidden', 'true');
    const add = (d: string, cls: string) => {
      const e = document.createElementNS(NS, 'path');
      e.setAttribute('d', d);
      e.setAttribute('class', cls);
      s.append(e);
      return e;
    };
    add(arc(96, 0.01, 359.99), 'nz-tbase');
    this.time = add(arc(96, 0.01, 359.99), 'nz-time');
    this.time.setAttribute('pathLength', '1');
    for (let i = 0; i < NZ.bust; i++) this.segs.push(add(arc(82, i * 36 + 2.6, (i + 1) * 36 - 2.6), `nz-seg s${i + 1}`));
    this.el = h('div', { class: 'nz-gauge' }, s, h('div', { class: 'nz-gin' }, this.label, this.num, this.sub));
  }

  /** 目盛りを n まで光らせる */
  set(n: number): void {
    this.segs.forEach((e, i) => e.classList.toggle('on', i < n));
    this.el.classList.toggle('t8', n === 8);
    this.el.classList.toggle('t9', n === 9);
    this.el.classList.toggle('over', n >= NZ.bust);
  }

  text(label: string, num: string, sub: string, long = false): void {
    const k = `${label}|${num}|${sub}`;
    if (k === this.last) return;
    this.last = k;
    this.label.textContent = label;
    this.num.textContent = num;
    this.sub.textContent = sub;
    this.el.classList.toggle('long', long);
    this.el.classList.toggle('xl', num.length > 7);
  }

  clock(p: number | null, hot: boolean): void {
    this.time.style.strokeDasharray = `${p === null ? 0 : p} 1`;
    this.el.classList.toggle('hot', hot);
  }
}

export class NimUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private gauge = new Gauge();
  /** 残りの秒（操作の帯に出す。描き直しをまたいで同じ要素） */
  private clock = h('b', { class: 'nz-clock', 'data-nz-clock': '' });
  private moneyEl: HTMLElement;
  private view: NzView | null = null;
  private anim: TableAnim;
  private fx: FxLayer;
  private lastKey = '';
  /** 端末の時計とサーバーの時計のずれ（届いた様子の now から。いちばん遅れの少ないもの） */
  private skew: number | null = null;
  /** 選んでいる札（山の位置） */
  private pick: number | null = null;
  /** RAISE する総額 */
  private to = 0;
  private toFor = '';
  private busy = false;
  /** もう一度押して確かめている操作（FOLD・ツケになる CALL / RAISE） */
  private ask: 'fold' | 'call' | 'raise' | null = null;
  private askAt = 0;
  /** まん中に出ている合計（1 つずつ増える）と、次に増える時刻 */
  private shown = 0;
  private stepAt = 0;
  private lotSeat = -1;
  private boardHidden = false;
  private lastSec = -1;
  private introOn = false;
  private sheet: HTMLElement | null = null;
  private stopCount: (() => void) | null = null;
  private timers = new Set<number>();
  /** 見たラウンドの、配る前のハッシュ・場の札・自分の残りの手札（シャッフルの検証に使う） */
  private seen = new Map<string, { root: string; early: boolean; plays: { p: number; v: number }[]; hand: { p: number; v: number }[] }>();

  constructor(
    private ops: NimUiOps,
    private fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.moneyEl = h('span', { class: 'cas-money', 'data-nz-money': '' });
    this.body = h('div', { class: 'cas-body' });
    this.el = h('div', { class: 'cas cas-nz', 'data-nz-panel': '' }, h('div', { class: 'nz-bg' }), this.body);
    this.anim = new TableAnim(fxLevel);
    this.fx = new FxLayer(this.el, fxLevel);
  }

  /** 張りつめた曲（合計 8 以上の番・決着の間） */
  bgmEnergy(): number {
    return this.view && nzTense(this.view) ? 1 : 0;
  }

  dispose(): void {
    this.stopCount?.();
    for (const t of this.timers) window.clearTimeout(t);
    this.timers.clear();
    this.fx.clear();
  }

  private later(ms: number, fn: () => void): void {
    const t = window.setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }

  private now(): number {
    return Date.now() + (this.skew ?? 0);
  }

  update(v: NzView): void {
    const prev = this.view;
    const skew = v.now - Date.now();
    this.skew = this.skew === null ? skew : Math.max(this.skew, skew);
    this.view = v;
    if (!prev || prev.seq !== v.seq || prev.phase !== v.phase) this.ask = null;
    if (!prev || prev.no !== v.no || prev.round !== v.round || prev.phase !== v.phase) {
      this.lastSec = -1;
      this.lotSeat = -1;
      if (v.phase !== 'result' && v.phase !== 'final') this.boardHidden = false;
    }
    if (this.pick !== null && !v.hand?.some((c) => c.p === this.pick)) this.pick = null;
    this.remember(v);
    for (const c of nzCues(prev, v)) {
      this.ops.play(c.id, { delay: c.delay, gain: c.gain, rate: c.rate });
      if (c.say) this.ops.say(c.say);
    }
    // 上乗せの額: 自分の番になったら、いちばん少ない上乗せから
    if (nzMyTurn(v) && v.phase === 'bet' && this.toFor !== `${v.no}:${v.seq}`) {
      this.toFor = `${v.no}:${v.seq}`;
      this.to = nzFitRaise(v, 0);
    }
    // 合計: 札が場に着いてから 1 つずつ増やす
    if (!prev || prev.no !== v.no || prev.round !== v.round || v.total < this.shown || this.fx.k === 0) this.shown = v.total;
    else if (v.total > prev.total) this.stepAt = Math.max(this.stepAt, performance.now() + (NZ_LAND + 0.06) * 1000 * this.fx.k);
    this.render();
    this.effects(prev, v);
  }

  /** 配る前に見せられたハッシュと、場に出た札・自分の手札を覚えておく（あとの検証で、サーバーの言い分と突き合わせる） */
  private remember(v: NzView): void {
    if (v.round < 1 || !v.root) return;
    const k = `${v.no}:${v.round}`;
    let s = this.seen.get(k);
    if (!s) {
      if (v.phase === 'prep' || v.phase === 'idle' || v.phase === 'lobby') return;
      s = { root: v.root, early: v.phase === 'deal' || v.phase === 'bet', plays: [], hand: [] };
      this.seen.set(k, s);
      if (this.seen.size > 6) this.seen.delete(this.seen.keys().next().value!);
    }
    if (v.phase === 'final' || v.phase === 'prep') return;
    s.plays = v.plays.map((x) => ({ p: x.p, v: x.v }));
    s.hand = (v.hand ?? []).map((x) => ({ ...x }));
  }

  tick(): void {
    const v = this.view;
    if (!v) return;
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
    const now = this.now();
    const c = nzClock(v, now);
    const sec = c ? Math.ceil(c.left / 1000) : -1;
    const intro = nzIntroLeft(v, now) > 0;
    const text = c && !intro ? String(sec) : '';
    if (this.clock.textContent !== text) this.clock.textContent = text;
    const hot = !!c && !intro && sec <= 5 && (v.phase === 'bet' || v.phase === 'play');
    this.clock.classList.toggle('hot', hot);
    this.gauge.clock(c && v.phase !== 'fall' ? c.left / c.total : null, hot);
    if (hot && sec !== this.lastSec && sec >= 1 && nzMyTurn(v)) this.ops.play('spTick', { gain: 0.5 + (5 - sec) * 0.1 });
    this.lastSec = sec;
    // 合計を 1 つずつ増やす
    if (this.shown < v.total && performance.now() >= this.stepAt) {
      this.shown += 1;
      this.stepAt = performance.now() + NZ_COUNT * 1000 * this.fx.k;
      if (this.fx.k > 0) this.gauge.num.animate?.([{ scale: 1.32, filter: 'brightness(1.7)' }, { scale: 1, filter: 'none' }], { duration: 260 * this.fx.k, easing: 'ease-out' });
    }
    this.paint(v);
    // 1 ラウンド目の抽選: 光る席が回る
    const lot = nzInLottery(v, now) ? nzLotteryAt(this.inRound(v), v.first, now - v.startAt) : null;
    const s = lot ? lot.seat + (lot.done ? 100 : 0) : -1;
    if (s !== this.lotSeat) {
      this.lotSeat = s;
      if (lot && !lot.done) this.ops.play('spTick', { gain: 0.8 });
      if (lot?.done) this.ops.play('nzTurn', { gain: 0.8 });
      this.render();
    }
    if (intro !== this.introOn) {
      this.introOn = intro;
      this.render();
    }
    if (this.ask && performance.now() - this.askAt > 4000) {
      this.ask = null;
      this.render();
    }
  }

  private inRound(v: NzView): number[] {
    return v.seats.flatMap((s, i) => (s?.inRound ? [i] : []));
  }

  /** まん中の輪の中身 */
  private paint(v: NzView): void {
    const n = v.seats.filter((s) => s).length;
    const total = v.phase === 'play' || v.phase === 'fall' || v.phase === 'result';
    this.gauge.set(total ? this.shown : 0);
    if (total) this.gauge.text('TOTAL', String(this.shown), this.shown >= NZ.bust ? '敗北' : `あと ${NZ.bust - this.shown} で敗北`);
    else if (v.phase === 'bet' || v.phase === 'closing') this.gauge.text('1 人の賭け金', nzYen(v.top), v.phase === 'closing' ? '確定中…' : `RAISE 残り ${v.raises} 回`, true);
    else if (v.phase === 'idle' || v.phase === 'lobby') this.gauge.text('PLAYERS', `${n}/${NZ.seats}`, '4 人で開始');
    else if (v.phase === 'final') this.gauge.text('FINAL', '零', '全ラウンド終了');
    else this.gauge.text('ROUND', `${Math.max(1, v.round)}/${NZ.rounds}`, v.phase === 'prep' ? '準備中…' : '手札を確認');
    // 決着のあとの結果の間は、自分が負けた人にだけ赤を残す（勝った人・観戦は金）
    const calm = v.phase === 'result' && v.loser !== v.me;
    const lv = total && !calm ? this.shown : 0;
    this.el.classList.toggle('glory', v.phase === 'result' && !!v.result?.rows.some((x) => x.seat === v.me && x.win));
    this.el.classList.toggle('tense', lv >= NZ_TENSE && lv < NZ.bust);
    this.el.classList.toggle('t9', lv === 9);
    this.el.classList.toggle('over', lv >= NZ.bust);
  }

  private async act(a: NzAction): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    this.ask = null;
    this.render();
    try {
      return await this.ops.act(a);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  /** 1 回目は確かめるだけ、もう一度押したら実行（すぐ続けて押した分は数えない） */
  private confirm(kind: 'fold' | 'call' | 'raise', need: boolean, go: () => void): void {
    if (!need) return go();
    if (this.ask === kind) {
      if (performance.now() - this.askAt < 350) return;
      return go();
    }
    this.ask = kind;
    this.askAt = performance.now();
    this.render();
  }

  // ───────────── 描画 ─────────────

  private render(): void {
    const v = this.view;
    if (!v) return;
    const { now: _n, startAt: _s, deadline: _d, ...rest } = v;
    const key = JSON.stringify([rest, v.deadline > 0, this.pick, this.to, this.busy, this.ask, this.lotSeat, this.boardHidden, this.introOn]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.anim.begin();
    this.el.dataset.nzPhase = v.phase;
    this.el.dataset.nzRound = String(v.round);
    this.el.classList.toggle('watch', v.me < 0);
    this.el.classList.toggle('mybet', v.phase === 'bet' && nzMyTurn(v));
    replace(
      this.body,
      this.header(v),
      h(
        'div',
        { class: 'cas-safe' },
        h('div', { class: 'nz-table' }, h('div', { class: 'nz-felt' }), h('div', { class: 'nz-rim' })),
        h('div', { class: 'nz-mid' }, this.stake(v), this.gauge.el, this.lastCard(v)),
        h('div', { class: 'nz-under' }, this.trail(v), h('div', { class: 'nz-line', 'data-nz-line': '' }, this.line(v))),
        v.seats.map((s, i) => this.seat(v, s, i)),
        this.board(v),
      ),
      h('div', { class: 'cas-controls', 'data-nz-controls': '' }, this.controls(v)),
    );
    this.anim.end(this.el);
    this.paint(v);
  }

  private header(v: NzView): HTMLElement {
    const [en, ja] = PHASE[v.phase];
    const mine = (n: number) => v.totals.find((x) => x.seat === v.me && v.me >= 0)?.nets[n - 1] ?? null;
    const done = (n: number) => v.totals.some((x) => x.nets[n - 1] != null);
    const on = nzRunning(v) || v.phase === 'final';
    return h(
      'div',
      { class: 'cas-top' },
      h(
        'div',
        { class: 'cas-info nz-info' },
        h('b', { class: 'nz-brand' }, UG_GAME_NAME.nimzero),
        on
          ? h(
              'span',
              { class: 'nz-rounds', 'data-nz-round': String(v.round), 'aria-label': `ラウンド ${v.round} / ${NZ.rounds}` },
              Array.from({ length: NZ.rounds }, (_, k) => {
                const n = mine(k + 1);
                return h('i', { class: `${k + 1 === v.round && v.phase !== 'final' ? 'now' : ''}${done(k + 1) ? ' done' : ''}${n !== null ? ` ${tone(n)}` : ''}` }, String(k + 1));
              }),
            )
          : null,
        h('span', { class: 'cas-phase' }, v.round > 0 && nzRunning(v) ? `ラウンド ${v.round}/${NZ.rounds}・${ja}` : ja),
        v.me < 0 ? h('span', { class: 'nz-watching', 'data-nz-watching': '' }, '👁 観戦中') : null,
        v.watchers > 0 ? h('span', { class: 'nz-eyes', 'data-nz-watchers': String(v.watchers) }, `観戦 ${v.watchers} 人`) : null,
        h('i', { class: 'nz-en' }, en),
      ),
      h(
        'div',
        { class: 'cas-right' },
        h('button', { class: 'cas-btn ghost small', type: 'button', 'data-nz-help': '', onclick: () => this.openSheet('ニム零式のルール', nzRules()) }, 'ルール'),
        h('button', { class: 'cas-btn ghost small', type: 'button', 'data-nz-stats': '', onclick: () => void this.openStats() }, '戦績'),
        v.me >= 0 ? this.moneyEl : null,
        v.me >= 0 && !v.seats[v.me]!.leaving
          ? h('button', { class: 'cas-btn ghost small', type: 'button', 'data-nz-leave': '', onclick: () => this.ops.leave() }, '席を立つ')
          : h('button', { class: 'cas-btn ghost small', type: 'button', 'data-nz-close': '', onclick: () => this.ops.close() }, v.me >= 0 ? '画面を閉じる' : '観戦をやめる'),
      ),
    );
  }

  /** 左: 賭け金（全員の合計・賞金・途中の収支） */
  private stake(v: NzView): HTMLElement {
    if (!nzRunning(v) || v.phase === 'prep') return h('div', { class: 'nz-stake off' });
    const locked = v.phase !== 'deal' && v.phase !== 'bet' && v.phase !== 'closing';
    const el = h(
      'div',
      { class: `nz-stake${locked ? ' locked' : ''}`, 'data-nz-pot': String(v.pot) },
      h('small', null, locked ? '🔒 POT' : 'POT'),
      h('b', null, nzYen(v.pot)),
      h('span', null, `参加費 ${nzYen(v.ante)}`),
      v.bets.some((b) => b.a === 'raise') ? h('span', { class: 'up' }, `上乗せ +${nzYen(v.top - v.ante)}`) : null,
    );
    this.anim.enter(el, `pot:${v.no}:${v.round}:${v.pot}`, 'bump', { dur: 0.3 });
    return el;
  }

  /** 右: 直近に出た札 */
  private lastCard(v: NzView): HTMLElement {
    const x = v.plays.at(-1);
    if (!x || !(v.phase === 'play' || v.phase === 'fall' || v.phase === 'result')) return h('div', { class: 'nz-last off' });
    const el = nzCardEl(x.v, ' huge');
    this.anim.enter(el, `last:${v.no}:${v.round}:${v.plays.length}`, 'deal', { from: () => this.seatEl(x.s), dur: NZ_LAND });
    return h('div', { class: 'nz-last', 'data-nz-last': String(x.v) }, el, h('span', null, v.seats[x.s]?.name ?? '', x.auto ? h('i', null, '自動') : null));
  }

  /** 場の履歴（賭けの間は操作、札の番では出した札と、そのときの合計） */
  private trail(v: NzView): HTMLElement {
    const name = (i: number) => v.seats[i]?.name ?? '';
    const bets = () =>
      v.bets.map((b, k) => {
        const el = h('span', { class: `nz-b ${b.a}` }, avatar(name(b.s), ' xs'), `${NZ_ACT[b.a]}${b.a === 'fold' ? '' : ` ${nzYen(b.to)}`}`, b.auto ? h('i', null, '自動') : null);
        this.anim.enter(el, `b:${v.no}:${v.round}:${k}`, 'pop', { dur: 0.28 });
        return el;
      });
    if (v.phase === 'bet' || v.phase === 'closing') return h('div', { class: 'nz-trail bets', 'data-nz-bets': String(v.bets.length) }, bets());
    if (v.phase === 'play' || v.phase === 'fall' || v.phase === 'result') {
      const sums = nzSums(v.plays);
      return h(
        'div',
        { class: `nz-trail${v.plays.length > 10 ? ' many' : ''}`, 'data-nz-plays': String(v.plays.length) },
        v.plays.map((x, k) => {
          const el = h('span', { class: `nz-p${sums[k]! >= NZ.bust ? ' bust' : sums[k]! >= NZ_TENSE ? ' hot' : ''}`, title: `${name(x.s)}: ${x.v}（合計 ${sums[k]}）` }, avatar(name(x.s), ' xs'), nzCardEl(x.v, ' mini'), h('small', null, String(sums[k])));
          this.anim.enter(el, `p:${v.no}:${v.round}:${k}`, 'pop', { delay: NZ_LAND, dur: 0.25 });
          return el;
        }),
      );
    }
    return h('div', { class: 'nz-trail' });
  }

  private line(v: NzView): string {
    const n = v.seats.filter((s) => s).length;
    const who = v.seats[v.turn]?.name ?? '';
    const s = v.seats[v.me];
    switch (v.phase) {
      case 'idle':
        return '4 人そろうと始まります';
      case 'lobby':
        return v.deadline > 0 ? '4 人そろいました。まもなく 3 ラウンドの対局が始まります' : `${n} 人が座っています（あと ${NZ.seats - n} 人）`;
      case 'prep':
        return v.settling && v.round > 1 ? 'お金の移動を確かめて、次のラウンドの準備をしています' : '全員の上限を確かめています';
      case 'deal':
        if (nzInLottery(v, this.now())) return this.lotSeat >= 100 ? `最初の人は ${v.seats[v.first]?.name ?? ''}` : '最初の人を抽選で決めています';
        return s?.inRound ? '手札 4 枚を確かめてください。ほかの人には見えません' : `最初の人は ${v.seats[v.first]?.name ?? ''}`;
      case 'bet':
        return nzMyTurn(v) ? 'あなたの番です: 降りる・同意する・上乗せする' : `${who} が考えています${v.seats[v.turn]?.away ? '（通信が切れています）' : ''}`;
      case 'closing':
        return '全員の賭け金を確定しています';
      case 'play':
        if (this.introOn) return '賭け金が決まりました';
        return nzMyTurn(v) ? 'あなたの番です: 札を 1 枚選んで提出' : `${who} の番です${v.seats[v.turn]?.away ? '（通信が切れています）' : ''}`;
      case 'fall':
        return v.loser >= 0 ? `${v.seats[v.loser]?.name ?? ''} が合計 ${v.total} にしました` : `全員が出し切って合計 ${v.total}`;
      case 'result':
        return v.result ? nzEndText(v.result, (i) => v.seats[i]?.name ?? '') : '';
      case 'final':
        return v.cancelled ?? '3 ラウンドの対局が終わりました';
    }
  }

  private seat(v: NzView, s: NzSeatView | null, i: number): HTMLElement {
    const pos = POS[nzPlace(v, i)]!;
    if (!s) return h('div', { class: `nz-seat empty ${pos}` }, h('div', { class: 'nz-empty' }, '空席'));
    const mine = i === v.me;
    const run = nzRunning(v) && v.phase !== 'prep';
    const playing = run && s.inRound;
    const down = playing && (s.fold || s.out);
    const turn = v.turn === i && (v.phase === 'bet' || v.phase === 'play') && !this.introOn;
    const lit = this.lotSeat % 100 === i && this.lotSeat >= 0;
    const lost = v.loser === i && this.shown >= NZ.bust;
    const row = v.result?.rows.find((x) => x.seat === i);
    const out = row && v.result ? nzOutcome(v.result, row) : null;

    // 行動状態
    let state = '';
    let cls = '';
    if (out && !(out.k === 'fold' || out.k === 'out')) (state = out.text), (cls = out.k);
    else if (s.out) (state = '失格'), (cls = 'out');
    else if (playing && s.fold) (state = 'FOLD'), (cls = 'fold');
    else if (run && !s.inRound) state = '休み';
    else if (lost) (state = '敗北'), (cls = 'lose');
    else if (turn) (state = mine ? 'あなたの番' : v.phase === 'bet' ? '考え中' : '選んでいます'), (cls = 'turn');
    else if (v.phase === 'bet' && s.act) (state = NZ_ACT[s.act]), (cls = s.act);
    else if (v.phase === 'deal' && v.first === i && (this.lotSeat >= 100 || this.lotSeat < 0)) (state = '最初の人'), (cls = 'first');
    else if (v.phase === 'final') (state = s.again ? 'もう一度' : ''), (cls = 'call');
    else if (v.phase === 'lobby') state = '着席';
    if (s.leaving) state = `${state ? `${state}・` : ''}離席中`;
    else if (s.away) state = `${state ? `${state}・` : ''}切断中`;
    const badge = state ? h('div', { class: `nz-act ${cls}`, 'data-nz-act': state }, state) : null;
    if (badge && cls && cls !== 'turn') this.anim.enter(badge, `act:${v.no}:${v.round}:${v.phase}:${i}:${state}:${s.bet}`, 'pop', { dur: 0.28 });

    // 札（自分は表、ほかの人は残りの枚数だけ裏）
    let cards: HTMLElement | null = null;
    const from = () => this.gauge.el;
    if (playing && mine && v.hand) {
      const can = (v.phase === 'play' || v.phase === 'bet' || v.phase === 'deal') && !s.fold && !this.busy;
      cards = h(
        'div',
        { class: `nz-hand${down ? ' down' : ''}${turn && v.phase === 'play' ? ' go' : ''}`, 'data-nz-hand': String(v.hand.length) },
        v.hand.map((c, k) => {
          const el = nzCardEl(c.v, ' big');
          const wait = v.round === 1 ? NZ.lotteryMs / 1000 : 0.2;
          this.anim.enter(el, `h:${v.no}:${v.round}:${c.p}`, 'deal', { from, dur: 0.34, delay: wait + 0.45 + (k * 4 + nzPlace(v, i)) * 0.08 });
          const bad = v.phase === 'play' && nzLoses(v, c.v);
          const on = this.pick === c.p;
          return h('button', { class: `nz-card-b${on ? ' on' : ''}${bad ? ' bad' : ''}`, type: 'button', 'data-nz-card': String(c.v), 'data-nz-pos': String(c.p), 'aria-pressed': String(on), 'aria-label': `${c.v} の札を選ぶ${bad ? '（出すと負け）' : ''}`, disabled: !can || v.phase !== 'play', onclick: () => this.choose(c.p) }, el);
        }),
      );
    } else if (playing && !mine) {
      cards = h(
        'div',
        { class: `nz-backs${down ? ' down' : ''}`, 'data-nz-left': String(s.n) },
        Array.from({ length: s.n }, (_, k) => {
          const el = nzCardEl(null, ' sm');
          const wait = v.round === 1 ? NZ.lotteryMs / 1000 : 0.2;
          this.anim.enter(el, `o:${v.no}:${v.round}:${i}:${k}`, 'deal', { from, dur: 0.34, delay: wait + 0.45 + (k * 4 + nzPlace(v, i)) * 0.08 });
          return el;
        }),
        h('small', null, `${s.n} 枚`),
      );
    }
    const bet = playing ? h('div', { class: 'nz-bet', 'data-nz-bet': String(s.bet) }, h('span', { class: 'cas-chip' }, h('i', { class: 'cas-chip-dot' }), nzYen(s.bet))) : null;
    if (bet) this.anim.enter(bet, `bet:${v.no}:${v.round}:${i}:${s.bet}`, 'chipin', { dur: 0.32 });
    // 途中の収支（済んだラウンドの分）
    const t = v.totals.find((x) => x.seat === i && x.pid === s.pid);
    const net = t && t.nets.some((x) => x !== null) && v.phase !== 'result' && v.phase !== 'final' ? h('small', { class: `nz-net ${tone(t.net)}`, title: 'ここまでの収支' }, signedShort(t.net)) : null;
    const won = row && v.phase === 'result' && row.net !== 0 ? h('div', { class: `nz-won ${tone(row.net)}` }, signedShort(row.net)) : null;
    if (won) this.anim.enter(won, `won:${v.no}:${v.round}:${i}`, 'pop', { delay: 0.9, dur: 0.45 });
    const klass = `nz-seat ${pos}${mine ? ' mine' : ''}${turn ? ' turn' : ''}${lit ? ' lit' : ''}${down ? ' down' : ''}${lost ? ' lost' : ''}${out?.k === 'win' ? ' win' : ''}${s.away || s.leaving ? ' away' : ''}`;
    const who = h('div', { class: 'nz-who' }, h('div', { class: 'nz-avwrap' }, avatar(s.name)), h('div', { class: 'nz-plate' }, h('span', { class: 'nz-name' }, s.name), bet, net));
    if (mine) return h('div', { class: klass, 'data-nz-seat': String(i) }, h('div', { class: 'nz-myside' }, badge, who, won), cards);
    return h('div', { class: klass, 'data-nz-seat': String(i) }, h('div', { class: 'nz-row' }, who, badge), h('div', { class: 'nz-row' }, cards, won));
  }

  private choose(p: number): void {
    const v = this.view;
    if (!v || v.phase !== 'play') return;
    this.pick = this.pick === p ? null : p;
    this.ops.play('flip', { gain: 0.6 });
    this.render();
  }

  // ───────────── 操作 ─────────────

  private bar(...x: (HTMLElement | string | null)[]): HTMLElement[] {
    return [h('div', { class: 'cas-bar nz-bar' }, ...x.map((e) => (typeof e === 'string' ? h('span', { class: 'cas-bar-label' }, e) : e)))];
  }

  private controls(v: NzView): HTMLElement[] {
    const s = v.seats[v.me];
    const btn = (label: string, attr: string, cls: string, fn: () => void, off = false) => h('button', { class: `cas-btn ${cls}`, type: 'button', [attr]: '', disabled: off, onclick: fn }, label);
    if (!s) {
      const free = v.seats.some((x) => !x) && !nzRunning(v) && v.phase !== 'final';
      return this.bar(v.phase === 'idle' ? 'だれもいません' : nzRunning(v) ? '対局中です。手札は見えません' : '観戦しています', btn(free ? 'この卓に座る' : nzRunning(v) || v.phase === 'final' ? '次の対局から座れます' : '満席です', 'data-nz-sit', 'gold', () => this.ops.sit(), !free));
    }
    if (s.leaving) return this.bar('席を離れています。残りのラウンドは参加費を払って自動で FOLD します', btn('席に戻る', 'data-nz-back', 'gold big', () => this.ops.sit()));
    if (v.phase === 'idle' || v.phase === 'lobby') return this.bar(`参加費 ${nzYen(v.ante)} × 3 ラウンド・4 人そろうと自動で始まります`);
    if (v.phase === 'final') {
      const n = v.seats.filter((x) => x?.again).length;
      return this.bar(
        this.clock,
        s.again ? `もう一度（${n} / ${v.seats.filter((x) => x).length} 人）` : 'このまま待つと席が空きます',
        s.again ? btn('取り消す', 'data-nz-unagain', 'ghost', () => void this.act({ k: 'again', on: false }), this.busy) : btn('もう一度', 'data-nz-again', 'gold big', () => void this.act({ k: 'again', on: true }), this.busy || v.settling),
        this.boardHidden ? btn('結果の表', 'data-nz-showboard', 'ghost', () => this.toggleBoard(false)) : null,
      );
    }
    if (v.phase === 'result') return this.bar(this.clock, v.round < NZ.rounds ? `次はラウンド ${v.round + 1}` : 'このあと総合結果', this.boardHidden ? btn('結果の表', 'data-nz-showboard', 'ghost', () => this.toggleBoard(false)) : null);
    if (v.phase === 'prep') return this.bar(v.settling && v.round > 1 ? '前のラウンドのお金を確かめています…' : '準備しています…');
    if (!s.inRound) return this.bar('参加費を出せないため、このラウンドは休みです');
    if (s.out) return this.bar('拠出金が足りず失格になりました（拠出した分は賞金に入ります）');
    if (s.fold) return this.bar('FOLD しました。手札は伏せたまま、決着を待ちます');
    if (v.phase === 'deal') return this.bar(this.clock, `参加費 ${yenStr(v.ante)}（賭け金の確定で払います）`);
    if (v.phase === 'closing') return this.bar('賭け金を確定しています…');
    if (v.phase === 'bet') return nzMyTurn(v) ? [this.betPanel(v)] : this.bar(this.clock, s.act ? `${NZ_ACT[s.act]} しました（${nzYen(s.bet)}）。RAISE が入ったら、もう一度答えます` : '順番を待っています');
    if (v.phase === 'play') {
      if (this.introOn) return this.bar('賭け金が決まりました');
      const c = v.hand?.find((x) => x.p === this.pick);
      const bad = c ? nzLoses(v, c.v) : false;
      if (!nzMyTurn(v)) return this.bar(this.clock, c ? `${c.v} を選んでいます。番が来たら提出できます` : '次に出す札を先に選んでおけます');
      return this.bar(
        this.clock,
        c ? `合計 ${v.total + c.v} になります${bad ? '（敗北）' : ''}` : '札を押して選んでください',
        h('button', { class: `cas-btn big nz-submit ${bad ? 'danger' : 'gold'}`, type: 'button', 'data-nz-submit': c ? String(c.v) : '', disabled: !c || this.busy, onclick: () => c && void this.act({ k: 'play', p: c.p, seq: v.seq }) }, c ? `${c.v} を提出する` : '提出する'),
      );
    }
    return [];
  }

  /** 賭ける: FOLD・CALL・RAISE（額はチップで足す） */
  private betPanel(v: NzView): HTMLElement {
    const r = nzRaiseRange(v);
    const my = v.seats[v.me]!;
    const call = nzSplit(v, v.top);
    const raise = nzSplit(v, this.to);
    const set = (n: number) => {
      this.to = nzFitRaise(v, n);
      this.ask = null;
      this.render();
    };
    const send = (a: 'raise' | 'call' | 'fold') => () => void this.act(a === 'raise' ? { k: 'bet', a, to: this.to, seq: v.seq } : { k: 'bet', a, seq: v.seq });
    const input = h('input', { class: 'cas-amount nz-amount', type: 'text', inputmode: 'numeric', value: String(this.to / 10_000), 'data-nz-amount': '', 'aria-label': '上乗せしたあとの 1 人の賭け金（万円）', onchange: (e: Event) => set(Math.round(Number((e.target as HTMLInputElement).value.replace(/[^0-9]/g, '')) * 10_000)) });
    const note =
      this.ask === 'fold'
        ? h('span', { class: 'warn' }, `参加費など ${nzYen(my.bet)} は戻りません`)
        : this.ask === 'call'
          ? h('span', { class: 'warn' }, `${nzYen(call.tsuke)} がツケ（未払金）になります`)
          : this.ask === 'raise'
            ? h('span', { class: 'warn' }, `${nzYen(raise.tsuke)} がツケ（未払金）になります`)
            : h('span', null, `所持金 ${nzYen(v.cash)}・今の額 ${nzYen(my.bet)}・RAISE 残り ${v.raises} 回`);
    return h(
      'div',
      { class: 'nz-betbox', 'data-nz-betbox': '' },
      h('div', { class: 'nz-betinfo' }, this.clock, note),
      r
        ? h(
            'div',
            { class: 'nz-raise' },
            h('button', { class: 'cas-btn sq ghost', type: 'button', 'data-nz-minus': '', disabled: this.busy || this.to <= r.min, onclick: () => set(this.to - v.unit) }, '−'),
            h('label', { class: 'nz-amt' }, input, '万円'),
            h('button', { class: 'cas-btn sq ghost', type: 'button', 'data-nz-plus': '', disabled: this.busy || this.to >= r.max, onclick: () => set(this.to + v.unit) }, '＋'),
            COINS.map(([n, c, label]) => h('button', { class: `cas-coin ${c}`, type: 'button', 'data-nz-coin': String(n), 'aria-label': `${label}円 足す`, disabled: this.busy || this.to >= r.max, onclick: () => set(this.to + n) }, label)),
            h('button', { class: 'cas-btn sq ghost', type: 'button', 'data-nz-max': String(r.max), title: '残っている全員が払える額まで', disabled: this.busy, onclick: () => set(r.max) }, '上限'),
          )
        : h('div', { class: 'nz-raise none' }, v.raises <= 0 ? 'RAISE は 1 ラウンドに全員合わせて 4 回までです' : '残っている全員が払える額に達しています（これ以上は上乗せできません）'),
      h(
        'div',
        { class: 'nz-acts' },
        h('button', { class: `cas-btn fold${this.ask === 'fold' ? ' ask' : ''}`, type: 'button', 'data-nz-fold': '', disabled: this.busy, onclick: () => this.confirm('fold', true, send('fold')) }, this.ask === 'fold' ? '本当に降りる' : 'FOLD', h('small', null, this.ask === 'fold' ? 'もう一度押す' : '降りる')),
        h('button', { class: `cas-btn call${this.ask === 'call' ? ' ask' : ''}`, type: 'button', 'data-nz-call': String(v.top), disabled: this.busy, onclick: () => this.confirm('call', call.tsuke > 0, send('call')) }, this.ask === 'call' ? 'ツケで CALL' : 'CALL', h('small', null, `同意 ${nzYen(v.top)}`)),
        h('button', { class: `cas-btn gold${this.ask === 'raise' ? ' ask' : ''}`, type: 'button', 'data-nz-raise': r ? String(this.to) : '', disabled: this.busy || !r, onclick: () => this.confirm('raise', raise.tsuke > 0, send('raise')) }, this.ask === 'raise' ? 'ツケで RAISE' : 'RAISE', h('small', null, r ? `上乗せ ${nzYen(this.to)}` : 'できません')),
      ),
    );
  }

  private toggleBoard(hide: boolean): void {
    this.boardHidden = hide;
    this.render();
  }

  /** ラウンドの結果・3 ラウンドの総合結果 */
  private board(v: NzView): HTMLElement | null {
    if (this.boardHidden || (v.phase !== 'result' && v.phase !== 'final')) return null;
    const tools = h(
      'div',
      { class: 'nz-board-f' },
      h('button', { class: 'cas-btn ghost small', type: 'button', 'data-nz-proof': '', onclick: () => void this.openProof() }, '🔎 シャッフルの検証'),
      h('button', { class: 'cas-btn ghost small', type: 'button', 'data-nz-hideboard': '', onclick: () => this.toggleBoard(true) }, '場を見る'),
    );
    if (v.phase === 'final') {
      const mine = v.totals.find((x) => x.seat === v.me);
      const best = Math.max(...v.totals.map((x) => x.net));
      const el = h(
        'div',
        { class: 'nz-board final', 'data-nz-final': '' },
        h('div', { class: 'nz-board-t' }, h('small', null, 'FINAL RESULT'), h('b', null, '3 ラウンドの総合結果')),
        v.cancelled ? h('p', { class: 'nz-cancel' }, v.cancelled) : null,
        h(
          'table',
          null,
          h('thead', null, h('tr', null, h('th', null, ''), Array.from({ length: NZ.rounds }, (_, k) => h('th', null, `R${k + 1}`)), h('th', { class: 'l' }, '拠出'), h('th', { class: 'l' }, '獲得'), h('th', null, '合計収支'))),
          h(
            'tbody',
            null,
            v.totals.map((x) =>
              h(
                'tr',
                { class: `${x.seat === v.me ? 'me' : ''}${x.net === best && x.net > 0 ? ' win' : ''}`, 'data-nz-totalrow': String(x.seat) },
                h('td', { class: 'n' }, x.net === best && x.net > 0 ? '♛ ' : '', x.name),
                x.nets.map((n) => h('td', { class: n === null ? 'zero' : tone(n) }, n === null ? '—' : signedShort(n))),
                h('td', { class: 'l' }, nzYen(x.paid)),
                h('td', { class: 'l' }, nzYen(x.won)),
                h('td', { class: `sum ${tone(x.net)}` }, signedShort(x.net)),
              ),
            ),
          ),
        ),
        mine && v.mine
          ? h(
              'div',
              { class: 'nz-mine', 'data-nz-mine': String(mine.net) },
              h('div', null, h('small', null, '現金の増減'), h('b', { class: tone(v.mine.cash), 'data-nz-cash': String(v.mine.cash) }, signed(v.mine.cash))),
              h('div', null, h('small', null, '負債（ツケ）の増減'), h('b', { class: tone(-v.mine.debt), 'data-nz-debt': String(v.mine.debt) }, v.mine.debt > 0 ? `+¥${v.mine.debt.toLocaleString('ja-JP')}` : '±¥0')),
              h('div', { class: 'sum' }, h('small', null, '3 ラウンド合計収支'), h('b', { class: tone(mine.net) }, signed(mine.net))),
            )
          : null,
        v.settling ? h('p', { class: 'nz-cancel' }, 'お金の移動を確かめています…') : null,
        tools,
      );
      this.anim.enter(el, `final:${v.no}`, 'pop', { delay: 0.2, dur: 0.4 });
      return el;
    }
    const r = v.result;
    if (!r) return null;
    const me = r.rows.find((x) => x.seat === v.me);
    const el = h(
      'div',
      { class: 'nz-board', 'data-nz-board': String(r.n) },
      h('div', { class: 'nz-board-t' }, h('small', null, `ROUND ${r.n} / ${NZ.rounds}`), h('b', null, nzEndText(r, (i) => v.seats[i]?.name ?? '')), h('span', null, `賞金 ${nzYen(r.prize)}`)),
      h(
        'table',
        null,
        h('thead', null, h('tr', null, h('th', null, ''), h('th', null, '結果'), h('th', null, '拠出'), h('th', null, '獲得'), h('th', null, '収支'))),
        h(
          'tbody',
          null,
          r.rows.map((x) => {
            const o = nzOutcome(r, x);
            return h('tr', { class: `${x.seat === v.me ? 'me' : ''} ${o.k}`, 'data-nz-row': String(x.seat) }, h('td', { class: 'n' }, o.k === 'win' ? '♛ ' : '', x.name), h('td', { class: 'o' }, o.text), h('td', null, x.sat ? '—' : nzYen(x.paid)), h('td', null, x.sat ? '—' : nzYen(x.won)), h('td', { class: `sum ${tone(x.net)}` }, x.sat ? '—' : signedShort(x.net)));
          }),
        ),
      ),
      me?.owed ? h('p', { class: 'nz-owed', 'data-nz-owed': String(me.owed) }, `あなたのツケ ${yenStr(me.owed)}（次の営業日に支払い。勝っても自動では消えません）`) : null,
      tools,
    );
    this.anim.enter(el, `board:${v.no}:${v.round}`, 'pop', { delay: 1.9, dur: 0.35 });
    return el;
  }

  // ───────────── 演出 ─────────────

  private seatEl(i: number, inner = '.nz-avwrap'): Element | null {
    const s = this.el.querySelector(`[data-nz-seat="${i}"]`);
    return s?.querySelector(inner) ?? s;
  }

  private effects(p: NzView | null, v: NzView): void {
    if (!p) return;
    const g = this.gauge.el;
    const pot = this.el.querySelector('.nz-stake') ?? g;
    const k = this.fx.k;
    const same = p.no === v.no && p.round === v.round;
    if (v.phase === 'deal' && p.phase !== 'deal') {
      for (const i of this.inRound(v)) this.fx.chips(this.seatEl(i), pot, 3, 0.05);
      this.big('round', `ラウンド ${v.round} / ${NZ.rounds}`, `ROUND ${v.round}`, v.round === 1 ? '最初の人を抽選します' : `最初の人は ${v.seats[v.first]?.name ?? ''}`, 1500);
    }
    if (same) {
      for (const b of v.bets.slice(p.bets.length)) {
        if (b.a === 'raise') {
          this.fx.chips(this.seatEl(b.s), pot, b.to - v.ante >= 50_000_000 ? 7 : 4);
          this.fx.burst(this.seatEl(b.s), `RAISE ${nzYen(b.to)}`, 'nz-raise', 1000);
        } else if (b.a === 'call') this.fx.chips(this.seatEl(b.s), pot, 2);
        else this.fx.burst(this.seatEl(b.s), 'FOLD', 'nz-fold', 800);
      }
      for (const x of v.plays.slice(p.plays.length)) this.later((NZ_LAND + 0.06) * 1000 * k, () => this.fx.burst(this.el.querySelector('.nz-last') ?? g, `+${x.v}`, `nz-plus v${x.v}`, 800));
    }
    if (v.phase === 'play' && p.phase !== 'play') {
      this.fx.flash('nz-gold');
      this.big('lock', '賭け金、確定', yenStr(v.pot), `1 人 ${yenStr(v.top)}・ここからは降りられません`, 2500);
    }
    if (v.phase === 'fall' && p.phase !== 'fall') {
      const d = (NZ_LAND + 0.1 + (v.plays.at(-1)?.v ?? 0) * NZ_COUNT) * 1000 * k;
      if (v.loser >= 0)
        this.later(d, () => {
          this.fx.flash('nz-red');
          if (k > 0) this.body.animate?.([{ translate: '0 0' }, { translate: '-9px 4px' }, { translate: '8px -5px' }, { translate: '-5px 3px' }, { translate: '3px -1px' }, { translate: '0 0' }], { duration: 420 * k });
          this.big('fall', `合計 ${v.total}`, '敗北', v.loser === v.me ? 'あなたが 10 に届かせました' : v.seats[v.loser]?.name ?? '', 2900);
        });
      else this.later(700 * k, () => this.big('draw', `合計 ${v.total}`, '引き分け', '全員が出し切りました。残った人に拠出金を返します', 2900));
    }
    if (v.phase === 'result' && p.phase !== 'result' && v.result) {
      for (const x of v.result.rows)
        if (x.won > 0) {
          this.fx.chips(pot, this.seatEl(x.seat), 8, 0.3);
          if (x.net > 0) this.fx.chips(pot, this.seatEl(x.seat), 8, 0.55);
        }
      const me = v.result.rows.find((x) => x.seat === v.me);
      if (me?.win) this.winner(me.net);
      else if (me && me.net < 0) this.fx.burst(null, nzYen(me.net), 'nz-lose', 1600);
    }
    if (v.phase === 'final' && p.phase !== 'final') this.fx.flash('nz-gold');
  }

  /** 全画面の短い演出（ラウンドの始まり・賭け金の確定・敗北・引き分け） */
  private big(kind: string, top: string, main: string, sub: string, ms: number): void {
    if (this.fx.k === 0) return;
    const box = h('div', { class: `nz-big ${kind}`, 'data-nz-big': kind }, h('div', { class: 'nz-big-rays' }), h('small', null, top), h('b', null, main), h('span', null, sub), kind === 'fall' ? h('div', { class: 'nz-shards' }, Array.from({ length: 18 }, (_, i) => h('i', { style: `--a:${i * 20 + ((i * 7) % 11)}deg;--d:${28 + ((i * 13) % 34)}cqmin;--s:${8 + ((i * 5) % 14)}px` }))) : null);
    box.style.animationDuration = `${ms * this.fx.k}ms`;
    this.fx.show(box, ms);
  }

  /** 自分の勝ち: 金の光と数え上がる収支 */
  private winner(net: number): void {
    if (this.fx.k === 0) return;
    this.fx.flash('nz-gold');
    const num = h('b', null, yenStr(0));
    const box = h('div', { class: 'nz-big win' }, h('div', { class: 'nz-big-rays' }), h('small', null, 'WINNER'), num, h('span', null, '賞金の分け前'), h('div', { class: 'nz-dust' }, Array.from({ length: 22 }, (_, i) => h('i', { style: `left:${(i * 41) % 100}%;animation-delay:${((i * 0.17) % 1.3) * this.fx.k}s` }))));
    box.style.animationDuration = `${1900 * this.fx.k}ms`;
    this.fx.show(box, 1900);
    this.stopCount?.();
    this.stopCount = countUp(num, 0, net, 900 * this.fx.k, (n) => `+${yenStr(n)}`);
  }

  // ───────────── ルール・戦績・検証 ─────────────

  private openSheet(title: string, body: HTMLElement): void {
    this.sheet?.remove();
    const close = () => {
      this.sheet?.remove();
      this.sheet = null;
    };
    this.sheet = h('div', { class: 'nz-sheet', 'data-nz-sheet': '' }, h('div', { class: 'nz-sheet-in' }, h('div', { class: 'nz-sheet-t' }, h('b', null, title), h('button', { class: 'cas-btn ghost small', type: 'button', 'data-nz-sheet-close': '', onclick: close }, '閉じる')), body));
    this.el.append(this.sheet);
  }

  private async openStats(): Promise<void> {
    const stat = h('div', { class: 'nz-stats' }, h('p', null, '読み込んでいます…'));
    const hist = h('div', { class: 'nz-hist' });
    this.openSheet('ニム零式の戦績・収支', h('div', { class: 'nz-scroll' }, stat, h('h4', null, '対戦履歴（この地下・最近 20 局）'), hist));
    void this.ops.stats().then((m) => stat.isConnected && replace(stat, ...nzStatNodes(m)));
    const games = await this.ops.history();
    if (hist.isConnected) replace(hist, ...nzHistoryNodes(games));
  }

  /** シャッフルの検証: 配る前に見せられたハッシュと、終わってから届いた封印・札を、この端末で計算して突き合わせる */
  private async openProof(): Promise<void> {
    const v = this.view;
    if (!v) return;
    const body = h('div', { class: 'nz-scroll nz-proof' }, h('p', null, '確かめています…'));
    this.openSheet('シャッフルの検証', body);
    const rounds = v.phase === 'final' ? v.totals[0]?.nets.flatMap((_, k) => (v.totals.some((x) => x.nets[k] != null) ? [k + 1] : [])) ?? [] : [v.round];
    const out: HTMLElement[] = [
      h('p', null, '山は配る前に決まり、40 枚それぞれを「数字＋秘密の鍵」のハッシュ（SHA-256）で封印しています。その 40 個をまとめたハッシュは、手札を配る前に全員に見せています。ここでは、場に出た札とあなたの手札の鍵を受け取り、この端末で計算し直して、あとから札が変えられていないことを確かめます。ほかの人の伏せた札は明かされません。'),
    ];
    for (const n of rounds) {
      const seen = this.seen.get(`${v.no}:${n}`);
      const p = await this.ops.proof(n);
      if (!body.isConnected) return;
      if (!p || !seen) {
        out.push(h('div', { class: 'nz-proof-r', 'data-nz-proofrow': 'none' }, h('b', null, `ラウンド ${n}`), h('p', null, seen ? '検証のデータを受け取れませんでした。少し待ってからもう一度開いてください' : 'このラウンドは見ていないため、突き合わせられません')));
        continue;
      }
      const bad = nzVerify(p, seen.root, seen.plays, seen.hand);
      out.push(
        h(
          'div',
          { class: `nz-proof-r ${bad.length === 0 ? 'ok' : 'ng'}`, 'data-nz-proofrow': bad.length === 0 ? 'ok' : 'ng' },
          h('b', null, `${bad.length === 0 ? '✅' : '⚠️'} ラウンド ${n}: ${bad.length === 0 ? `一致しました（${p.open.length} 枚を確認）` : '一致しません'}`),
          bad.map((x) => h('p', { class: 'warn' }, x)),
          h('p', null, seen.early ? '配る前に見せられたハッシュ' : '見始めたときのハッシュ（途中から見たので、配る前のものではありません）'),
          h('code', null, seen.root),
          h('div', { class: 'nz-proof-c' }, p.open.map((o) => h('span', { class: o.mine ? 'mine' : '' }, `山の ${o.p + 1} 枚目 = ${o.v}`))),
        ),
      );
    }
    replace(body, ...out);
  }
}

/** 決まりの説明（台の「ルール」と、座る前の画面で使う） */
export function nzRules(): HTMLElement {
  const li = (t: string) => h('li', null, t);
  return h(
    'div',
    { class: 'nz-scroll nz-rules' },
    h('p', null, '0・1・2・3 の札が 10 枚ずつ、全部で 40 枚。4 人が 4 枚ずつ持ち、時計回りに 1 枚ずつ場に出します。合計を 10 以上にした人が負けです。3 ラウンドで 1 局です。'),
    h(
      'ol',
      null,
      li('手札確認: 4 枚が配られます。ほかの人の手札は最後まで見えません。使わない 24 枚も伏せたままです'),
      li(`ベッティング: 参加費 ${yenStr(NZ.ante)} に、上乗せ（${yenStr(NZ.unit)} 単位）を提案できます。FOLD は降りる（出した分は失い、賞金に入る）、CALL は同じ額で勝負、RAISE は上乗せ。RAISE が入ったら、残っている全員がもう一度答えます。1 ラウンドに全員合わせて ${NZ.raises} 回まで、残っている全員が払える額までです`),
      li('賭け金の確定: 全員の答えがそろうと、会社のお金から 1 度だけ引きます。ここからは降りられません'),
      li('対戦: 番の人が 1 枚選んで提出します。合計が 10 以上になった瞬間に決着です'),
      li('決着: 負けた人と FOLD した人の拠出金を、残った人で等分します（割り切れない 1 円は、最初の人から順に）。残りが 1 人になったら、その人の勝ちです'),
      li('全員が出し切っても 10 に届かなければ引き分け。残った人には拠出金を返し、FOLD した人の分は残った人で分けます'),
    ),
    h('p', null, '持ち時間は 30 秒。賭けの時間切れは FOLD、札の時間切れは手札から自動で 1 枚出します。1 ラウンド目の最初の人は抽選、次のラウンドからは時計回りに移ります。'),
    h('p', null, `通信が切れたら 30 秒待ちます。戻らないとき・席を立ったときは、残りのラウンドも参加費 ${yenStr(NZ.ante)} を払って自動で FOLD します（札の番なら自動で 1 枚）。途中で戻れば続きから打てます。`),
    h('p', { class: 'warn' }, NZ_TSUKE_NOTE, 'ツケは会社の純資産の範囲までです。'),
  );
}

/** 自分の成績 */
export function nzStatNodes(m: CsMe | null): HTMLElement[] {
  if (!m) return [h('p', null, '成績を読み込めませんでした。少し待ってからもう一度開いてください')];
  const s = m.nz;
  if (!s) return [h('p', null, 'まだ対局していません')];
  const box = (label: string, value: string, cls = '') => h('div', { class: `nz-stat ${cls}` }, h('small', null, label), h('b', null, value));
  const wk = s.wk === m.week;
  const life = s.got - s.bet;
  return [
    h(
      'div',
      { class: 'nz-statg', 'data-nz-statg': '' },
      box('参加', `${s.m} 局・${s.r} ラウンド`),
      box('勝利', `${s.w}`),
      box('敗北', `${s.l}`),
      box('引き分け / FOLD', `${s.d} / ${s.f}`),
      box('総賭け金', nzYen(s.bet)),
      box('総獲得額', nzYen(s.got)),
      box(`週間の損益（${wk ? s.wr : 0} ラウンド）`, signedShort(wk ? s.wNet : 0), tone(wk ? s.wNet : 0)),
      box('生涯の損益', signedShort(life), tone(life)),
    ),
  ];
}

/** 対戦履歴の一覧（ラウンドごとの結果・操作・札） */
export function nzHistoryNodes(games: NimHistory | null): HTMLElement[] {
  if (!games) return [h('p', null, '読み込めませんでした。少し待ってからもう一度開いてください')];
  if (games.length === 0) return [h('p', null, 'まだ対戦がありません')];
  const act: Record<string, string> = { r: 'RAISE', c: 'CALL', f: 'FOLD' };
  return games.map((g) => {
    const d = new Date(g.at);
    const when = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const nets = nzGameNets(g);
    const name = (s: number) => g.players[s]?.name ?? '';
    return h(
      'details',
      { class: 'nz-game', 'data-nz-game': g.id },
      h('summary', null, h('span', { class: 'at' }, when), h('span', { class: 'ps' }, g.players.map((p, s) => h('span', { class: s === g.me ? 'me' : '' }, p.name, ' ', h('b', { class: tone(nets[s]!) }, signedShort(nets[s]!)))))),
      g.rounds.map((r) =>
        h(
          'div',
          { class: 'nz-game-r' },
          h('b', null, `R${r.n}`),
          h('span', null, `${nzEndText(r, name)}・賞金 ${nzYen(r.prize)}`),
          h('small', null, r.rows.map((x) => `${name(x.s)} ${x.o === 'sat' ? '休み' : signedShort(x.won - x.paid)}`).join(' ／ ')),
          r.bets.length > 0 ? h('small', null, `賭け: ${r.bets.map(([s, a, to, auto]) => `${name(s)} ${act[a] ?? a}${a === 'f' ? '' : ` ${nzYen(to)}`}${auto ? '（自動）' : ''}`).join(' → ')}`) : null,
          r.plays.length > 0 ? h('small', null, `札: ${r.plays.map(([s, n, auto], k) => `${name(s)} ${n}${auto ? '（自動）' : ''}=${nzSums(r.plays.map((x) => ({ v: x[1] })))[k]}`).join(' → ')}`) : null,
        ),
      ),
      g.cancelled ? h('p', { class: 'warn' }, g.cancelled) : null,
    );
  });
}

/** 座る前の画面（参加の確認）。返すのは、座る（席に戻る）・観戦・やめる（null） */
export function nimDialog(root: HTMLElement, name: string, v: NzView | undefined): Promise<'sit' | 'watch' | null> {
  return new Promise((resolve) => {
    const done = (x: 'sit' | 'watch' | null) => {
      overlay.remove();
      resolve(x);
    };
    const seats = v?.seats ?? Array.from({ length: NZ.seats }, () => null);
    const n = seats.filter((s) => s).length;
    const back = !!v && v.me >= 0;
    const run = !!v && nzRunning(v);
    const can = back || (!run && v?.phase !== 'final' && n < NZ.seats);
    const state = run ? `ラウンド ${v.round} / ${NZ.rounds} の対局中` : v?.phase === 'final' ? '前の対局の結果を出しています' : n === 0 ? 'だれもいません' : `4 人そろうのを待っています（あと ${NZ.seats - n} 人）`;
    const overlay = h(
      'div',
      { class: 'modal-overlay' },
      h(
        'div',
        { class: 'modal nz-modal', 'data-nz-dialog': '', 'aria-label': name },
        h('div', { class: 'nz-modal-t' }, h('small', null, 'NIM ZERO'), h('h3', null, UG_GAME_NAME.nimzero)),
        h(
          'div',
          { class: 'nz-modal-b' },
          h('p', { class: 'nz-lead' }, '0〜3 の札を 1 枚ずつ。合計を 10 以上にした人が負け。残った人で賞金を分ける、4 人・3 ラウンドの頭脳戦。'),
          h(
            'div',
            { class: 'nz-tcard' },
            h('div', { class: 'nz-tcard-s' }, seats.map((s) => h('span', { class: s ? 'on' : '' }, s ? avatar(s.name) : h('i', null, '空'), h('small', null, s?.name ?? '空席')))),
            h('div', { class: 'nz-tcard-i' }, h('b', { 'data-nz-state': '' }, state), v && v.watchers > 0 ? h('span', null, `観戦 ${v.watchers} 人`) : null),
          ),
          h(
            'ul',
            { class: 'nz-terms' },
            h('li', null, h('b', null, `参加費 ${yenStr(NZ.ante)} × ${NZ.rounds} ラウンド`), h('span', null, `座るには、所持金と純資産の範囲で ${yenStr(NZ.ante * NZ.rounds)} を出せること。引かれるのは、ラウンドごとに賭け金が決まったとき`)),
            h('li', null, h('b', null, `上乗せ（RAISE）は ${yenStr(NZ.unit)} 単位`), h('span', null, `1 ラウンドに全員合わせて ${NZ.raises} 回・残っている全員が払える額まで。降りる（FOLD）と、出した分は失う`)),
            h('li', null, h('b', null, '始まったら 3 ラウンド'), h('span', null, '途中で席を立つと、残りのラウンドも参加費を払って自動で FOLD。戻れば続きから')),
          ),
          h('p', { class: 'warn' }, NZ_TSUKE_NOTE),
          h('details', { class: 'nz-details' }, h('summary', null, 'くわしいルール'), nzRules()),
        ),
        h(
          'div',
          { class: 'nz-modal-f' },
          h('button', { class: 'btn ghost', type: 'button', 'data-nz-cancel': '', onclick: () => done(null) }, 'やめる'),
          h('button', { class: 'btn', type: 'button', 'data-nz-watch': '', disabled: n === 0, onclick: () => done('watch') }, '👁 観戦する'),
          h('button', { class: 'btn nz-gold', type: 'button', 'data-nz-join': '', disabled: !can, onclick: () => done('sit') }, back ? '席に戻る' : can ? '参加して座る' : run || v?.phase === 'final' ? '対局中です' : '満席です'),
        ),
      ),
    );
    root.appendChild(overlay);
  });
}
