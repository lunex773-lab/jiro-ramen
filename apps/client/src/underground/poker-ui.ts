// 地下のポーカー（テキサスホールデム・ポットリミット。地下の計画 2026-12-01。オーナーの指示 2026-12-02: 名前は「ポーカー」、
// 写真を参考に全画面の台の画面、最大 6 人）。紫の背景に緑の楕円の台。自分は手前のまん中、ほかの 5 席は台の周り。
// 各席: 頭文字のアイコン・名前と持ちチップ・カード（ほかの人は裏）・D／SB／BB の印・この回の操作の吹き出し・出したチップ。
// 下の操作: チェック/フォールドの予約・フォールド・チェック/コール・ベット/レイズ（33%・50%・POT・オールイン・−/＋・スライダー）。
// 決まりと勝ち負けはサーバーが決める
import { heCardLabel, type HeAction, type HeView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';
import { avatar, chipTag, playingCard, yenShort } from './casino-ui';
import { FxLayer, TableAnim, type FxLevel } from './casino-anim';

export interface PokerUiOps {
  act(action: HeAction, amount?: number): void;
  add(amount: number): void;
  leave(): void;
  /** 会社の今の所持金 */
  money(): number;
}

const PHASE_LABEL: Record<HeView['phase'], string> = {
  waiting: '次の手を待っています',
  preflop: 'プリフロップ',
  flop: 'フロップ',
  turn: 'ターン',
  river: 'リバー',
  showdown: 'ショーダウン',
};

const ACT_LABEL: Record<string, string> = { fold: 'フォールド', check: 'チェック', call: 'コール', bet: 'ベット', raise: 'レイズ', allin: 'オールイン' };

/**
 * 自分から見た席の場所（0 = 自分・手前のまん中、時計回り）。重ならないように、上の段の 3 席は上の帯の下に上の端をそろえ、
 * 左右の 2 席は画面の内側の端をそろえる（名前が長くても安全な範囲からはみ出さない。オーナーの指示 2026-12-02）
 */
const SEAT_POS: string[] = [
  'pos-me',
  'pos-left',
  'pos-top pos-tl',
  'pos-top pos-tc',
  'pos-top pos-tr',
  'pos-right',
];

const cardOf = (c: number | null, extra = '') => playingCard(c === null ? null : heCardLabel(c), extra);

export class PokerUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private timer: HTMLElement;
  private moneyEl: HTMLElement;
  private view: HeView | null = null;
  private raiseTo = 0;
  private addOpen = false;
  private addAmount = 0;
  /** チェック/フォールドの予約（自分の番が来たら、チェックできればチェック、できなければフォールド） */
  private preCF = false;
  private preHand = -1;
  private lastKey = '';
  /** 動き（配る・ボードを開く・めくる・チップ・フォールド・ポット。統合演出設計書 5 章。オーナーの判断 2026-12-03） */
  private anim: TableAnim;
  private fx: FxLayer;
  private deals: { el: HTMLElement; key: string; order: number; up: boolean }[] = [];
  /** 前の描画の、席ごとの出したチップの場所（回が変わってチップを集めるとき、そこからポットへ飛ばす） */
  private betRects = new Map<number, DOMRect>();
  private prevView: HeView | null = null;

  constructor(
    private myId: string,
    private ops: PokerUiOps,
    fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.timer = h('span', { class: 'pk-clock' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.body = h('div', { class: 'cas-body' });
    this.el = h('div', { class: 'cas cas-pk', 'data-he-panel': '' }, this.body);
    this.anim = new TableAnim(fxLevel);
    this.fx = new FxLayer(this.el, fxLevel);
  }

  private card(c: number | null, extra: string, key: string, order: number): HTMLElement {
    const el = cardOf(c, extra);
    this.deals.push({ el, key, order, up: c !== null });
    return el;
  }

  update(v: HeView): void {
    this.view = v;
    if (v.hand !== this.preHand) {
      this.preHand = v.hand;
      this.preCF = false;
    }
    // 予約した操作: 自分の番が来たら送る
    if (this.preCF && v.options) {
      this.preCF = false;
      this.ops.act(v.options.canCheck ? 'check' : 'fold');
    }
    this.render();
  }

  tick(): void {
    const v = this.view;
    if (!v) return;
    const left = Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
    const text = v.toAct !== null ? String(left).padStart(2, '0') : '';
    if (this.timer.textContent !== text) this.timer.textContent = text;
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    const key = JSON.stringify([v.phase, v.hand, v.toAct, v.board, v.seats, v.options, v.log, this.raiseTo, this.preCF, this.addOpen, this.addAmount]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.anim.begin();
    this.deals = [];
    // 前の描画の出したチップの場所（回が変わってチップを集めるとき用）
    this.betRects.clear();
    this.body.querySelectorAll('[data-he-seat]').forEach((el) => {
      const b = el.querySelector('.pk-bet');
      if (b) this.betRects.set(Number((el as HTMLElement).dataset.heSeat), b.getBoundingClientRect());
    });
    const n = v.seats.length;
    const mineIdx = v.seats.findIndex((s) => s?.pid === this.myId);
    const me = mineIdx >= 0 ? v.seats[mineIdx]! : null;
    const base = mineIdx >= 0 ? mineIdx : 0;
    const o = v.options;
    if (o && (this.raiseTo < o.minTo || this.raiseTo > o.maxTo)) this.raiseTo = o.minTo;
    if (this.addAmount <= 0) this.addAmount = v.minBuyIn;
    const live = v.seats.filter((s) => s?.inHand).length;

    // 台（ポット・ボード）
    const table = h(
      'div',
      { class: 'pk-table' },
      h('div', { class: 'pk-rim' }),
      h('div', { class: 'pk-pot', 'data-he-pot': '' }, `Pot : ${yenStr(v.pot)}`),
      h(
        'div',
        { class: 'pk-board' },
        [0, 1, 2, 3, 4].map((k) => (v.board[k] !== undefined ? this.card(v.board[k]!, ' mid', `b:${v.hand}:${k}`, 100 + k) : h('div', { class: 'pc slot mid' }))),
      ),
      v.phase === 'waiting' ? h('div', { class: 'pk-wait' }, live < 2 && v.seats.filter((s) => s).length < 2 ? '2人そろうと始まります' : '次の手を配ります…') : null,
    );

    // 席（出したチップ・D／SB／BB の印は、その席の中に出す。ほかの席や台の上のものと重ならないように）
    const seats = v.seats.map((s, i) => {
      const r = (i - base + n) % n;
      const pos = SEAT_POS[r] ?? 'pos-top pos-tc';
      if (!s) return h('div', { class: `pk-seat empty ${pos}` }, h('div', { class: 'pk-empty' }, '空席'));
      const mine = i === mineIdx;
      const acting = v.toAct === i;
      const marks = [
        i === v.button && v.phase !== 'waiting' ? h('span', { class: 'pk-d' }, 'D') : null,
        s.blind ? h('span', { class: `pk-blind ${s.blind}` }, s.blind.toUpperCase()) : null,
        s.allIn ? h('span', { class: 'pk-blind allin' }, 'ALL IN') : null,
        s.leaving ? h('span', { class: 'pk-blind' }, 'この手で立つ') : null,
      ].filter((x) => x);
      // 配る順: 1 枚目を席の順に、2 枚目を席の順に
      const hole = s.inHand || s.hole.some((c) => c !== null) ? h('div', { class: `pk-hole${mine ? ' big' : ''}` }, s.hole.map((c, k) => this.card(c, mine ? ' big' : ' sm', `h:${v.hand}:${i}:${k}`, k * 10 + r))) : null;
      if (hole && s.folded) this.anim.enter(hole, `fold:${v.hand}:${i}`, 'fold', { dur: 0.45 });
      const who = h(
        'div',
        { class: 'pk-who' },
        h('div', { class: 'pk-avwrap' }, avatar(s.name), acting ? h('div', { class: 'pk-timer' }, this.timer) : null),
        h('div', { class: 'pk-plate' }, h('b', { class: 'pk-stack' }, yenShort(s.stack)), h('span', { class: 'pk-name' }, `${s.name}${s.away ? '（切断中）' : ''}`)),
        mine ? null : hole,
      );
      const betEl = s.bet > 0 ? h('div', { class: 'pk-bet' }, chipTag(s.bet)) : null;
      if (betEl) this.anim.enter(betEl, `bet:${v.hand}:${i}:${s.bet}`, 'chipin', { dur: 0.32 });
      const wonEl = s.won > 0 ? h('div', { class: 'pk-won' }, `+${yenShort(s.won)}`) : null;
      if (wonEl) this.anim.enter(wonEl, `won:${v.hand}:${i}`, 'pop', { delay: 0.5, dur: 0.45 });
      const handNameEl = !mine && s.handName ? h('div', { class: 'pk-handname' }, s.handName) : null;
      if (handNameEl) this.anim.enter(handNameEl, `hn:${v.hand}:${i}`, 'pop', { delay: 0.3, dur: 0.35 });
      const info = h('div', { class: 'pk-info' }, marks, betEl, handNameEl, wonEl);
      const act = s.act ? h('div', { class: `pk-act ${s.act}` }, ACT_LABEL[s.act] ?? s.act) : null;
      if (act) this.anim.enter(act, `act:${v.hand}:${i}:${s.act}:${s.committed}`, 'pop', { dur: 0.28 });
      if (mine) {
        // 自分: 左に大きいカードと今の役、右に名前の札。操作の吹き出し・印・チップは名前の札の上
        return h(
          'div',
          { class: `pk-seat mine ${pos}${acting ? ' acting' : ''}${s.folded ? ' folded' : ''}`, 'data-he-seat': String(i) },
          h('div', { class: 'pk-mycards' }, hole, v.myHand ? h('div', { class: 'pk-handname', 'data-he-myhand': '' }, v.myHand) : null),
          h('div', { class: 'pk-myside' }, act, info, who),
        );
      }
      return h('div', { class: `pk-seat ${pos}${acting ? ' acting' : ''}${s.folded ? ' folded' : ''}`, 'data-he-seat': String(i) }, act, who, info);
    });

    // 操作
    const bar: (HTMLElement | null)[] = [];
    if (me && o) {
      const step = v.bb;
      const clamp = (x: number) => Math.max(o.minTo, Math.min(o.maxTo, Math.round(x / v.sb) * v.sb));
      const setTo = (x: number) => {
        this.raiseTo = clamp(x);
        this.lastKey = '';
        this.render();
      };
      // 33%・50%・POT は、コールしたあとのポットに対する割合（POT は上限）
      const frac = (f: number) => setTo(v.currentBet + (o.maxTo - v.currentBet) * f);
      const allInTo = me.bet + me.stack;
      bar.push(
        h(
          'div',
          { class: 'pk-actions' },
          h('button', { class: 'cas-btn fold', 'data-he-act': 'fold', onclick: () => this.ops.act('fold') }, 'フォールド'),
          o.canCheck
            ? h('button', { class: 'cas-btn yellow', 'data-he-act': 'check', onclick: () => this.ops.act('check') }, 'チェック')
            : h('button', { class: 'cas-btn yellow', 'data-he-act': 'call', onclick: () => this.ops.act('call') }, 'コール', h('small', null, yenShort(o.toCall))),
          o.canRaise ? h('button', { class: 'cas-btn yellow', 'data-he-act': 'raise', onclick: () => this.ops.act('raise', this.raiseTo) }, v.currentBet > 0 ? 'レイズ' : 'ベット', h('small', null, yenShort(this.raiseTo))) : null,
          !o.canRaise && allInTo <= o.maxTo ? h('button', { class: 'cas-btn pink', 'data-he-act': 'allin', onclick: () => this.ops.act('allin') }, 'オールイン', h('small', null, yenShort(me.stack))) : null,
        ),
      );
      if (o.canRaise) {
        const slider = h('input', {
          class: 'pk-slider',
          type: 'range',
          min: String(o.minTo),
          max: String(o.maxTo),
          step: String(v.sb),
          value: String(this.raiseTo),
          'aria-label': 'ベット・レイズの額',
          oninput: (ev: Event) => {
            this.raiseTo = clamp(Number((ev.target as HTMLInputElement).value));
            const b = this.el.querySelector('[data-he-act="raise"] small');
            if (b) b.textContent = yenShort(this.raiseTo);
            const f = this.el.querySelector('[data-he-raise-to]') as HTMLInputElement | null;
            if (f) f.value = String(this.raiseTo);
          },
          onchange: () => {
            this.lastKey = '';
            this.render();
          },
        }) as HTMLInputElement;
        bar.push(
          h(
            'div',
            { class: 'pk-size' },
            h(
              'div',
              { class: 'pk-size-row' },
              h('button', { class: 'cas-btn sq blue', 'aria-label': '減らす', onclick: () => setTo(this.raiseTo - step) }, '−'),
              h('button', { class: 'cas-btn sq navy', onclick: () => frac(0.33) }, '33%'),
              h('button', { class: 'cas-btn sq navy', onclick: () => frac(0.5) }, '50%'),
              h('button', { class: 'cas-btn sq navy', 'data-he-pot-max': '', onclick: () => setTo(o.maxTo) }, 'POT'),
              allInTo <= o.maxTo ? h('button', { class: 'cas-btn sq navy', 'data-he-act': 'allin', onclick: () => this.ops.act('allin') }, 'オールイン') : null,
              h('button', { class: 'cas-btn sq pink', 'aria-label': '増やす', onclick: () => setTo(this.raiseTo + step) }, '＋'),
            ),
            h(
              'div',
              { class: 'pk-size-row' },
              slider,
              h('input', {
                class: 'cas-amount small',
                type: 'number',
                min: String(o.minTo),
                max: String(o.maxTo),
                step: String(v.sb),
                value: String(this.raiseTo),
                'data-he-raise-to': '',
                'aria-label': 'レイズ後の合計の額',
                onchange: (ev: Event) => setTo(Number((ev.target as HTMLInputElement).value) || o.minTo),
              }),
            ),
          ),
        );
      }
    } else if (me && me.inHand && !me.folded && !me.allIn && v.phase !== 'showdown' && v.phase !== 'waiting') {
      bar.push(
        h(
          'label',
          { class: `pk-pre${this.preCF ? ' on' : ''}`, 'data-he-precf': '' },
          h('input', {
            type: 'checkbox',
            checked: this.preCF,
            onchange: (ev: Event) => {
              this.preCF = (ev.target as HTMLInputElement).checked;
              this.lastKey = '';
              this.render();
            },
          }),
          h('span', null, 'チェック', h('br'), 'フォールド'),
        ),
        h('span', { class: 'cas-bar-label' }, 'ほかの人の番です（予約すると、自分の番でチェック・できなければフォールド）'),
      );
    }
    // 足しチップ（手の合間・自分が手に入っていないとき）
    const canAdd = !!me && (v.phase === 'waiting' || v.phase === 'showdown' || !me.inHand);

    replace(
      this.body,
      // 台と席は iPhone の安全な範囲の中（横持ちのとき、左右のカメラの切り欠きの下に入らないように）
      h('div', { class: 'cas-safe' }, table, seats),
      h(
        'div',
        { class: 'cas-top' },
        h('div', { class: 'cas-info' }, h('b', null, '♠ ポーカー'), h('span', null, `SB/BB ${yenShort(v.sb)}/${yenShort(v.bb)}`), h('span', { class: 'cas-phase', 'data-he-phase': v.phase }, PHASE_LABEL[v.phase])),
        h(
          'div',
          { class: 'cas-right' },
          this.moneyEl,
          canAdd ? h('button', { class: 'cas-btn small', 'data-he-add-open': '', onclick: () => ((this.addOpen = !this.addOpen), (this.lastKey = ''), this.render()) }, '＋チップ') : null,
          h('button', { class: 'cas-btn small ghost', 'data-he-leave': '', onclick: () => this.ops.leave() }, me?.leaving ? 'この手で立ちます' : '席を立つ'),
        ),
      ),
      canAdd && this.addOpen
        ? h(
            'div',
            { class: 'pk-add' },
            h('span', null, '足しチップ（会社のお金から）'),
            h('input', { class: 'cas-amount', type: 'number', min: '1', step: String(v.bb), value: String(this.addAmount), 'data-he-add-amount': '', onchange: (ev: Event) => (this.addAmount = Math.floor(Number((ev.target as HTMLInputElement).value) || 0)) }),
            h('button', { class: 'cas-btn yellow small', 'data-he-add': '', onclick: () => ((this.addOpen = false), this.ops.add(this.addAmount)) }, '足す'),
          )
        : null,
      // ショーダウンの結果は下の帯に（台のカードにかぶらないように）
      h('div', { class: 'cas-controls pk-bar' }, v.phase === 'showdown' && v.log.length > 0 ? h('div', { class: 'cas-bar cas-log-bar', 'data-he-log': '' }, v.log.map((l) => h('div', null, l))) : null, bar),
    );
    this.dealAll();
    const potEl = this.body.querySelector('[data-he-pot]');
    if (potEl) this.anim.enter(potEl as HTMLElement, `pot:${v.hand}:${v.pot}`, 'bump', { dur: 0.3 });
    this.anim.end(this.el);
    this.chipFlights(v, potEl);
    this.prevView = v;
    this.tick();
  }

  /** 新しく出たカード: 手札は台のまん中から配る（順に）、ボードは順に開く（フロップは 3 枚を順に）。ショーダウンで表になったらめくる */
  private dealAll(): void {
    const board = () => this.body.querySelector('.pk-board');
    const fresh = this.deals.filter((d) => this.anim.fresh(d.key)).sort((a, b) => a.order - b.order);
    const delay = new Map(fresh.map((d, n) => [d.key, d.order >= 100 ? n * 0.2 : n * 0.09]));
    for (const d of this.deals) {
      const isBoard = d.key.startsWith('b:');
      this.anim.enter(d.el, d.key, isBoard ? 'flipin' : 'deal', { delay: delay.get(d.key) ?? 0, dur: isBoard ? 0.36 : 0.3, from: isBoard ? undefined : board });
      this.anim.face(d.el, d.key, d.up, { delay: 0.1 });
    }
    this.deals = [];
  }

  /** チップの動き（一度だけ）: 回が変わると出したチップをポットへ、勝った人へポットから、オールインは席からポットへ */
  private chipFlights(v: HeView, pot: Element | null): void {
    const p = this.prevView;
    if (!p || p.hand !== v.hand) return;
    v.seats.forEach((s, i) => {
      const q = p.seats[i];
      if (!s || !q || s.pid !== q.pid) return;
      const seatEl = this.body.querySelector(`[data-he-seat="${i}"]`);
      const av = seatEl?.querySelector('.cas-av') ?? null;
      // 回が変わってチップを集めた
      if (q.bet > 0 && s.bet === 0 && this.betRects.has(i) && this.anim.once(`collect:${v.hand}:${i}:${p.phase}`)) this.fx.chipsFrom(this.betRects.get(i)!, pot, 3);
      if (s.allIn && !q.allIn && this.anim.once(`allin:${v.hand}:${i}`)) this.fx.chips(av, pot, 7);
      if (s.won > 0 && q.won === 0 && this.anim.once(`wonfx:${v.hand}:${i}`)) this.fx.chips(pot, av, 7, 0.2);
      // フォールド: 伏せたカードを台のまん中へ（ほかの人。自分のカードは手元で暗くなる）
      if (s.folded && !q.folded && s.pid !== this.myId && this.anim.once(`foldfx:${v.hand}:${i}`)) this.fx.cards(seatEl?.querySelector('.pk-who') ?? null, pot, 2);
    });
  }
}
