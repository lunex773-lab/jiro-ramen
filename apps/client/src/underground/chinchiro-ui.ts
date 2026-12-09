// 地下のチンチロの台の画面（オーナーの指示 2026-12-08: チンチロも作りたい。アニメーションも）。
// まん中は 3D の座卓と丼（chinchiro-stage.ts。サイコロを投げ込み、ションベンは丼の外へ飛ぶ）。上に親（ディーラー）、下に子の 4 席。
// 子が全員振ってから親が最後に振る（オーナーの指示 2026-12-09）。勝ち負けは、親のサイコロが止まってから席ごとに出す。
// 役は、サイコロが止まってから大きな文字で知らせる（ピンゾロ・ゾロ目・シゴロは金色、ヒフミ・ションベンは赤）。
// 決まりと勝ち負けはサーバーが決める（出目もサーバーの乱数。端末は出目に向かって転がす動きを見せるだけ）
import * as THREE from 'three';
import { CH, chHandLabel, type ChHand, type ChThrow, type ChView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';
import { avatar, chipTag, yenShort } from './casino-ui';
import { FxLayer, TableAnim, type FxLevel } from './casino-anim';
import { DiceStage } from './chinchiro-stage';
import { hashSeed } from './chinchiro-physics';
import type { SfxId } from '../audio/casino-synth';
import type { PlayOpts } from '../audio/casino-sfx';

export interface ChUiOps {
  bet(amount: number): void;
  roll(): void;
  leave(): void;
  /** 会社の今の所持金 */
  money(): number;
}

const PHASE_LABEL: Record<ChView['phase'], string> = {
  idle: '待っています',
  betting: '賭けてください',
  players: '子の番',
  dealer: '親が振ります',
  settle: '精算',
};

const DIE_CHAR = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
/** 子の席から投げるときの左右（席 0 は左） */
const LANES = [-0.8, -0.3, 0.3, 0.8];

/** チップのボタンの字（¥ を付けない短い形: 1千・1万・10万） */
function coinLabel(v: number): string {
  return v >= 10_000 ? yenShort(v).replace('¥', '') : `${v / 1000}千`;
}

/** 役の大きな文字の色（big: 金、bad: 赤、me: 白、none: 灰） */
function tone(hd: ChHand): 'big' | 'bad' | 'me' | 'none' {
  if (hd.kind === 'pinzoro' || hd.kind === 'zorome' || hd.kind === 'shigoro') return 'big';
  if (hd.kind === 'hifumi' || hd.kind === 'shonben') return 'bad';
  if (hd.kind === 'me') return 'me';
  return 'none';
}

/** 役の説明（大きな文字の下）。勝ち負けは親が振ったあとに席ごとに出す（倍率は掛け算: 勝った役 × 負けた方のヒフミ 2） */
function handNote(hd: ChHand): string {
  switch (hd.kind) {
    case 'pinzoro':
      return '勝てば 5 倍';
    case 'zorome':
      return '勝てば 3 倍';
    case 'shigoro':
      return '勝てば 2 倍';
    case 'hifumi':
      return '負ければ倍率が 2 倍';
    case 'shonben':
      return 'サイコロが丼の外へ';
    case 'menashi':
      return '3 回振って目が出ず';
    case 'me':
      return '';
  }
}

export class ChinchiroUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private timer: HTMLElement;
  private moneyEl: HTMLElement;
  private callEl: HTMLElement;
  private view: ChView | null = null;
  private amount = 0;
  private lastKey = '';
  private anim: TableAnim;
  private fx: FxLayer;
  private stage: DiceStage;
  /** 動きを付けた最後の振り（seq） */
  private shownSeq = 0;
  /** 止まって役を見せた振り（これより後の振りの役は、まだ見せない） */
  private revealedSeq = 0;
  /** 転がしている振り（止まったら役を見せる） */
  private rollingThrow: { t: ChThrow; dealer: boolean; name: string; mine: boolean } | null = null;
  private phase: ChView['phase'] | null = null;
  /** 最後に鳴らした当たりの時刻（振りの始めからの秒） */
  private lastImpact = -1;

  constructor(
    private myId: string,
    private ops: ChUiOps,
    renderer: THREE.WebGLRenderer,
    private sound: (id: SfxId, o?: PlayOpts) => void,
    fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.timer = h('span', { class: 'cas-timer' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.body = h('div', { class: 'cas-body' });
    this.callEl = h('div', { class: 'chx-call', 'aria-live': 'polite' });
    this.el = h('div', { class: 'cas cas-ch', 'data-ch-panel': '' }, this.body, this.callEl);
    this.anim = new TableAnim(fxLevel);
    this.fx = new FxLayer(this.el, fxLevel);
    this.stage = new DiceStage(renderer);
    this.stage.onImpact = (i) => {
      // 小さな当たりと、続けざまの当たりは鳴らさない（音が詰まらないように。強い当たりは鳴らす）
      if (i.s < 0.12 || (i.t - this.lastImpact < 0.05 && i.s < 0.6)) return;
      this.lastImpact = i.t;
      const g = 0.25 + i.s * 0.75;
      if (i.on === 'table') this.sound('diceTable', { gain: g });
      else this.sound('diceBowl', { gain: g * (i.on === 'die' ? 0.7 : 1), rate: i.on === 'die' ? 1.15 : 0.95 + i.s * 0.1 });
    };
    this.stage.onSettled = () => this.settled();
  }

  /** 台の様子が変わった */
  update(v: ChView): void {
    const first = this.view === null;
    this.view = v;
    if (this.amount === 0) this.amount = v.minBet;
    if (v.phase === 'betting' && this.phase !== 'betting') {
      // 次の勝負（賭けの受け付け）: サイコロを片付ける
      this.stage.clear();
      this.rollingThrow = null;
      this.callEl.replaceChildren();
    }
    this.phase = v.phase;
    // 新しい振り（seq が増えた）: いちばん新しい振りを転がす。画面を開いたときは、止まった形で置く
    const all = this.throwsOf(v);
    const latest = all[all.length - 1];
    if (latest && latest.t.seq > this.shownSeq) {
      const instant = first;
      this.shownSeq = latest.t.seq;
      // 前の振りがまだ転がっていたら、その役は見せたことにする
      this.revealedSeq = Math.max(this.revealedSeq, latest.t.seq - 1);
      this.rollingThrow = latest;
      this.lastImpact = -1;
      this.stage.throwDice(
        { dice: latest.t.dice, out: latest.t.out, from: latest.dealer ? 'far' : 'near', lane: latest.dealer ? 0 : (LANES[latest.seat] ?? 0), seed: hashSeed(`${v.id}:${latest.t.seq}`) },
        instant,
      );
      if (instant) {
        this.revealedSeq = latest.t.seq;
        this.rollingThrow = null;
      }
    }
    this.render();
  }

  /** この勝負の振り（seq の順。子 → 親） */
  private throwsOf(v: ChView): { t: ChThrow; dealer: boolean; seat: number; name: string; mine: boolean }[] {
    const out: { t: ChThrow; dealer: boolean; seat: number; name: string; mine: boolean }[] = [];
    for (const t of v.dealer.throws) out.push({ t, dealer: true, seat: -1, name: '親', mine: false });
    v.seats.forEach((s, i) => {
      if (!s) return;
      for (const t of s.throws) out.push({ t, dealer: false, seat: i, name: s.name, mine: s.pid === this.myId });
    });
    return out.sort((a, b) => a.t.seq - b.t.seq);
  }

  /** サイコロが止まった: 役を大きく見せる・音 */
  private settled(): void {
    const r = this.rollingThrow;
    this.rollingThrow = null;
    if (!r) return;
    this.revealedSeq = Math.max(this.revealedSeq, r.t.seq);
    const hd = r.t.hand;
    const tn = tone(hd);
    // 目なしの途中（あと振れる）は小さく
    const v = this.view;
    const seat = v?.seats.find((s) => s?.throws.some((x) => x.seq === r.t.seq));
    const final = r.dealer ? !!v?.dealer.hand && v.dealer.throws[v.dealer.throws.length - 1]?.seq === r.t.seq : !!seat?.hand && seat.throws[seat.throws.length - 1]?.seq === r.t.seq;
    const label = hd.kind === 'menashi' && !final ? `目なし（あと${CH.maxThrows - (r.dealer ? (v?.dealer.throws.length ?? 0) : (seat?.throws.length ?? 0))}回）` : chHandLabel(hd);
    const note = final ? handNote(hd) : '';
    const call = h('div', { class: `chx-call-in t-${tn}${final ? '' : ' small'}`, 'data-ch-call': hd.kind }, h('small', null, r.dealer ? '親（ディーラー）' : r.name), h('b', null, label), note ? h('span', null, note) : null);
    this.callEl.replaceChildren(call);
    this.anim.begin();
    this.anim.enter(call, `call:${r.t.seq}`, final ? 'stampbig' : 'stamp', { dur: final ? 0.55 : 0.35 });
    window.setTimeout(() => call.classList.add('out'), tn === 'big' ? 2300 : 1500);
    if (tn === 'big') {
      this.sound('chinBig', { gain: r.mine || r.dealer ? 1 : 0.8 });
      this.fx.flash('gold');
    } else if (tn === 'bad') this.sound('chinBad', { gain: r.mine || r.dealer ? 1 : 0.8 });
    this.lastKey = '';
    this.render();
  }

  /** 残り時間と所持金（毎フレーム） */
  tick(): void {
    const v = this.view;
    if (!v) return;
    const left = Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
    const mineIdx = v.seats.findIndex((s) => s?.pid === this.myId);
    const show = v.phase === 'betting' || (v.phase === 'players' && v.turn === mineIdx && Date.now() >= v.rollingUntil);
    const text = show ? `⏱ ${left}` : '';
    if (this.timer.textContent !== text) this.timer.textContent = text;
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
    // 自分の番の「振る」ボタンは、サイコロが止まったら押せる
    const btn = this.body.querySelector<HTMLButtonElement>('[data-ch-roll]');
    if (btn) btn.disabled = Date.now() < v.rollingUntil || this.stage.rolling();
  }

  /** 3D の台を描く（地下の部屋の代わりに） */
  draw(dt: number): void {
    this.stage.update(dt);
    this.stage.render();
  }

  dispose(): void {
    this.stage.dispose();
    this.fx.clear();
  }

  /** 見せてよい振り（止まって役を見せたもの） */
  private seen(t: ChThrow): boolean {
    return t.seq <= this.revealedSeq;
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    const mineIdx = v.seats.findIndex((s) => s?.pid === this.myId);
    const me = mineIdx >= 0 ? v.seats[mineIdx]! : null;
    const key = JSON.stringify([v.phase, v.round, v.turn, v.dealer, v.seats, v.log, this.amount, this.revealedSeq]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.anim.begin();
    const dealerSeen = v.dealer.throws.filter((t) => this.seen(t));
    const dealerHand = v.dealer.hand && dealerSeen.length === v.dealer.throws.length ? v.dealer.hand : null;
    const dealer = h(
      'div',
      { class: `chx-dealer${v.phase === 'dealer' ? ' turn' : ''}`, 'data-ch-dealer': '' },
      h('div', { class: 'chx-who' }, h('div', { class: 'cas-av chx-oya' }, '親'), h('div', { class: 'chx-plate' }, h('b', null, '親（ディーラー）'), h('span', null, '子と1人ずつ勝負'))),
      dealerSeen.length > 0 ? h('div', { class: 'chx-row' }, this.throwRow(dealerSeen), dealerHand ? h('div', { class: `chx-hand t-${tone(dealerHand)}`, 'data-ch-dealer-hand': dealerHand.kind }, chHandLabel(dealerHand)) : null) : null,
      v.phase === 'betting' || v.phase === 'idle'
        ? h('div', { class: 'chx-rules' }, '子が全員振ってから親が最後に振る・ピンゾロ5倍・ゾロ目3倍・シゴロ2倍・目は数で勝負', h('br'), `ヒフミで負けると倍率×2（最大${CH.maxMult}倍）・払えない負けはツケ・勝ちから寺銭5%`)
        : null,
    );
    const seats = h(
      'div',
      { class: 'chx-seats' },
      v.seats.map((s, i) => this.seat(v, i, mineIdx)),
    );
    const controls: (HTMLElement | null)[] = [];
    if (me && v.phase === 'betting' && me.bet === 0) {
      const set = (n: number) => {
        this.amount = Math.max(v.minBet, Math.floor(n));
        this.lastKey = '';
        this.render();
      };
      const input = h('input', {
        class: 'cas-amount',
        type: 'number',
        min: String(v.minBet),
        step: String(v.minBet),
        value: String(this.amount),
        'data-ch-amount': '',
        'aria-label': '賭け金',
        onchange: (ev: Event) => set(Number((ev.target as HTMLInputElement).value) || v.minBet),
      }) as HTMLInputElement;
      controls.push(
        h(
          'div',
          { class: 'cas-bar' },
          h('span', { class: 'cas-bar-label' }, `賭け金（${yenShort(v.minBet)}〜）・負けは最大 ${yenShort(this.amount * CH.maxMult)}（${CH.maxMult}倍。払えない分はツケ）`),
          input,
          h('button', { class: 'cas-coin c1', onclick: () => set(this.amount + v.minBet) }, `+${coinLabel(v.minBet)}`),
          h('button', { class: 'cas-coin c3', onclick: () => set(this.amount + v.minBet * 10) }, `+${coinLabel(v.minBet * 10)}`),
          h('button', { class: 'cas-coin c4', onclick: () => set(this.amount * 2) }, '×2'),
          h('button', { class: 'cas-btn ghost', onclick: () => set(v.minBet) }, 'クリア'),
          h('button', { class: 'cas-btn yellow', 'data-ch-bet': '', onclick: () => this.ops.bet(this.amount) }, `賭ける ${yenShort(this.amount)}`),
        ),
      );
    }
    const myTurn = v.phase === 'players' && v.turn === mineIdx && me && !me.hand;
    if (myTurn) {
      const left = CH.maxThrows - me.throws.length;
      controls.push(
        h(
          'div',
          { class: 'cas-bar chx-rollbar' },
          h('button', { class: 'cas-btn yellow big chx-roll', 'data-ch-roll': '', disabled: Date.now() < v.rollingUntil, onclick: () => this.ops.roll() }, '🎲 振る'),
          h('span', { class: 'cas-bar-label' }, me.throws.length === 0 ? '丼にサイコロを投げ込みます（目が出るまで3回まで）' : `目なし。あと${left}回振れます`),
        ),
      );
    }
    if (controls.length === 0 && v.phase !== 'settle') {
      const msg = !me
        ? ''
        : v.phase === 'betting'
          ? me.bet > 0
            ? 'ほかの人が賭けるのを待っています'
            : ''
          : v.phase === 'dealer'
            ? me.bet > 0
              ? '親が最後に振ります'
              : '親が振っています'
            : v.phase === 'players'
              ? me.bet > 0 && me.hand
                ? 'ほかの人が振るのを待っています（親は最後）'
                : me.bet > 0
                  ? 'あなたの番を待っています'
                  : 'この勝負は見送り'
              : '次の勝負を待っています';
      if (msg) controls.push(h('div', { class: 'cas-bar' }, h('span', { class: 'cas-bar-label' }, msg)));
    }
    const settleLog = v.phase === 'settle' && v.log.length > 0 ? h('div', { class: 'cas-bar cas-log-bar one', 'data-ch-log': '', title: v.log.join('\n') }, v.log.join(' ／ ')) : null;
    replace(
      this.body,
      h('div', { class: 'cas-safe chx-stage' }, dealer, seats),
      h(
        'div',
        { class: 'cas-top' },
        h('div', { class: 'cas-info' }, h('b', null, '🎲 チンチロ'), h('span', null, `最低 ${yenShort(v.minBet)}`), h('span', { class: 'cas-phase', 'data-ch-phase': v.phase }, PHASE_LABEL[v.phase]), this.timer),
        h('div', { class: 'cas-right' }, this.moneyEl, h('button', { class: 'cas-btn small ghost', 'data-ch-leave': '', onclick: () => this.ops.leave() }, me?.leaving ? 'この勝負で立ちます' : '席を立つ')),
      ),
      h('div', { class: 'cas-controls' }, settleLog, controls),
    );
    this.anim.end(this.el);
    this.chipFlights(v);
    this.tick();
  }

  /** 振った目の並び（小さなサイコロの字） */
  private throwRow(list: ChThrow[]): HTMLElement {
    return h(
      'div',
      { class: 'chx-throws' },
      list.map((t) =>
        h(
          'span',
          { class: `chx-throw${t.out >= 0 ? ' out' : ''}`, title: chHandLabel(t.hand) },
          t.dice.map((d, i) => h('i', { class: `${d === 1 ? 'red' : ''}${i === t.out ? ' gone' : ''}` }, DIE_CHAR[d] ?? '')),
        ),
      ),
    );
  }

  /** チップの動き（一度だけ）: 賭けたら手元から卓へ、勝ちは親から手元へ、負けは手元から親へ */
  private chipFlights(v: ChView): void {
    const dealerAv = this.body.querySelector('.chx-oya');
    v.seats.forEach((s, i) => {
      if (!s) return;
      const spot = this.body.querySelector(`[data-ch-seat="${i}"]`);
      const av = spot?.querySelector('.cas-av') ?? null;
      if (s.bet > 0 && this.anim.once(`betfx:${v.round}:${i}`)) this.fx.chips(av, dealerAv, 3);
      // 勝ち負けを見せてから（サイコロが止まる前に音とチップが飛ばないように）
      if (s.result && spot?.querySelector('.chx-res') && this.anim.once(`payfx:${v.round}:${i}`)) {
        if (s.result === 'win') this.fx.chips(dealerAv, av, 4 + Math.min(4, s.mult), 0.3);
        else if (s.result === 'lose') this.fx.chips(av, dealerAv, 3, 0.3, 'dim');
        if (s.pid === this.myId) this.sound(s.result === 'win' ? 'win' : s.result === 'push' ? 'push' : 'collect', { delay: 0.2, gain: s.result === 'lose' ? 0.6 : 1 });
      }
    });
  }

  /** 1 席（名前・賭け金・振った目・役・勝ち負け）。勝ち負けは札の横（卓の側）に出す */
  private seat(v: ChView, i: number, mineIdx: number): HTMLElement {
    const s = v.seats[i];
    if (!s) return h('div', { class: 'chx-seat empty' }, h('small', null, '空席'));
    const seen = s.throws.filter((t) => this.seen(t));
    const hand = s.hand && seen.length === s.throws.length ? s.hand : null;
    // 勝ち負けは、最後に振る親のサイコロが止まってから（その人の振りも見せたあと）
    const shown = !!s.result && v.dealer.throws.every((t) => this.seen(t)) && (s.throws.length === 0 || !!hand);
    const tsuke = s.tsuke ?? 0;
    const res = shown
      ? h(
          'div',
          { class: `chx-res ${s.result === 'win' ? 'win' : s.result === 'lose' ? 'lose' : 'draw'}`, 'data-ch-res': s.result ?? '' },
          s.result === 'win' ? 'WIN' : s.result === 'lose' ? 'LOSE' : 'DRAW',
          h('small', null, s.result === 'push' ? '引き分け' : `${s.net > 0 ? '+' : '−'}${yenShort(Math.abs(s.net))}${s.mult > 1 ? `（${s.mult}倍）` : ''}`),
          tsuke > 0 ? h('small', { class: 'chx-tsuke', 'data-ch-tsuke': String(tsuke) }, `うちツケ ${yenShort(tsuke)}`) : null,
        )
      : null;
    if (res) this.anim.enter(res, `res:${v.round}:${i}`, 'stamp', { delay: 0.15, dur: 0.42 });
    const turn = v.phase === 'players' && v.turn === i;
    const status = s.bet > 0 ? null : h('span', null, v.phase === 'betting' ? '賭け待ち' : '見送り');
    return h(
      'div',
      { class: `chx-seat${i === mineIdx ? ' mine' : ''}${turn ? ' turn' : ''}`, 'data-ch-seat': String(i) },
      h(
        'div',
        { class: 'chx-who' },
        avatar(s.name),
        h(
          'div',
          { class: 'chx-plate' },
          h('b', null, `${s.name}${s.away ? '（切断中）' : ''}`),
          status,
          s.bet > 0 ? chipTag(s.bet, ' small') : null,
          s.leaving ? h('small', null, 'この勝負で立つ') : null,
        ),
      ),
      seen.length > 0 || hand ? h('div', { class: 'chx-row' }, this.throwRow(seen), hand ? h('div', { class: `chx-hand t-${tone(hand)}` }, chHandLabel(hand)) : null) : null,
      res,
    );
  }
}
