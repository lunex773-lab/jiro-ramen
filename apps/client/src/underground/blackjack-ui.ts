// 地下のブラックジャックの画面（地下の計画 2026-12-01。オーナーの指示 2026-12-02: 写真を参考に全画面の台の画面。台は緑の羅紗）。
// 上にディーラーのカードと合計、羅紗に「BLACKJACK PAYS 3 TO 2」、手前の弧に 4 席（カード・合計・WIN/LOSE/DRAW・名前と賭け金）。
// 下に賭けるチップと操作のボタン。決まりと勝ち負けはサーバーが決める
import { BJ, cardLabel, cardPoint, type BjAction, type BjView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';
import { avatar, chipTag, playingCard, yenShort } from './casino-ui';
import { FxLayer, TableAnim, type FxLevel } from './casino-anim';

export interface BjUiOps {
  bet(amount: number): void;
  /** 操作を送る（答えが来るまでボタンを止めるため、終わりを返す） */
  act(action: BjAction, amount?: number): Promise<void> | void;
  leave(): void;
  /** 会社の今の所持金 */
  money(): number;
}

const PHASE_LABEL: Record<BjView['phase'], string> = {
  idle: '待っています',
  betting: '賭けてください',
  insurance: 'インシュランス',
  playing: 'プレイ中',
  dealer: 'ディーラーの番',
  settle: '精算',
};

/** 結果の大きな文字と、下の小さな説明 */
const RESULT_BIG: Record<string, [string, string, string]> = {
  win: ['WIN', '', 'win'],
  blackjack: ['BLACKJACK', '', 'win'],
  push: ['DRAW', '引き分け', 'draw'],
  lose: ['LOSE', '', 'lose'],
  bust: ['LOSE', 'バースト', 'lose'],
  // サレンダーは 2026-12-15 になくした。その前に始まった勝負の結果を出すためだけに残す
  surrender: ['SURRENDER', '半分を返す', 'draw'],
};

/** 4 席の場所（台の手前の弧。左から 0〜3） */
const SPOTS: [number, number][] = [
  [12, 39],
  [37, 46],
  [63, 46],
  [88, 39],
];

const cardOf = (c: number | null) => playingCard(c === null ? null : cardLabel(c));

export class BlackjackUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private timer: HTMLElement;
  private moneyEl: HTMLElement;
  private view: BjView | null = null;
  private amount = 0;
  private lastKey = '';
  /** 動き（配る・めくる・チップ・結果。統合演出設計書 4 章。オーナーの判断 2026-12-03） */
  private anim: TableAnim;
  private fx: FxLayer;
  /** この描画で出したカード（あとで配る順に並べて動きを付ける） */
  private deals: { el: HTMLElement; key: string; order: number; up: boolean }[] = [];
  /** 送った操作の答えを待っている（続けて押すと、分ける前の手に操作が届いてしまうので止める。2026-12-09） */
  private busy = false;

  constructor(
    private myId: string,
    private ops: BjUiOps,
    fxLevel: () => FxLevel = () => 'normal',
  ) {
    this.timer = h('span', { class: 'cas-timer' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.body = h('div', { class: 'cas-body' });
    this.el = h('div', { class: 'cas cas-bj', 'data-bj-panel': '' }, this.body);
    this.anim = new TableAnim(fxLevel);
    this.fx = new FxLayer(this.el, fxLevel);
  }

  /** カード（key で覚える。order は本物の配り方の順: 1 枚目を席の順に・ディーラー、2 枚目を…） */
  private card(c: number | null, key: string, order: number): HTMLElement {
    const el = cardOf(c);
    this.deals.push({ el, key, order, up: c !== null });
    return el;
  }

  /** 新しく出たカードを、配る順に少しずつずらして山から配る。伏せたカードが表になったらめくる */
  private dealAll(shoe: () => Element | null): void {
    const fresh = this.deals.filter((d) => this.anim.fresh(d.key)).sort((a, b) => a.order - b.order);
    const delay = new Map(fresh.map((d, n) => [d.key, n * 0.16]));
    for (const d of this.deals) {
      this.anim.enter(d.el, d.key, 'deal', { delay: delay.get(d.key) ?? 0, dur: 0.34, from: shoe });
      this.anim.face(d.el, d.key, d.up, { delay: delay.get(d.key) !== undefined ? (delay.get(d.key) ?? 0) + 0.3 : 0 });
    }
    this.deals = [];
  }

  /** 操作を送り、答えが来るまでボタンを止める */
  private send(a: BjAction, amount?: number): void {
    if (this.busy) return;
    const p = this.ops.act(a, amount);
    if (!p) return;
    this.busy = true;
    this.render();
    void p.finally(() => {
      this.busy = false;
      this.render();
    });
  }

  /** 台の様子が変わった */
  update(v: BjView): void {
    this.view = v;
    if (this.amount === 0) this.amount = v.minBet;
    this.render();
  }

  /** 残り時間と所持金（毎フレーム） */
  tick(): void {
    const v = this.view;
    if (!v) return;
    const left = Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
    const show = v.phase === 'betting' || v.phase === 'insurance' || v.phase === 'playing';
    const text = show ? `⏱ ${left}` : '';
    if (this.timer.textContent !== text) this.timer.textContent = text;
    const m = yenStr(this.ops.money());
    if (this.moneyEl.textContent !== m) this.moneyEl.textContent = m;
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    const mineIdx = v.seats.findIndex((s) => s?.pid === this.myId);
    const me = mineIdx >= 0 ? v.seats[mineIdx]! : null;
    const myTurn = v.phase === 'playing' && v.turn?.seat === mineIdx;
    const hand = myTurn && me ? me.hands[v.turn!.hand] : null;
    // 同じ様子なら作り直さない（入力中の金額を消さない）
    const key = JSON.stringify([v.phase, v.round, v.turn, v.dealer, v.seats, v.log, this.amount, this.busy]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.anim.begin();
    this.deals = [];
    const shoeEl = h('div', { class: 'bjx-shoe' }, h('div', { class: 'pc back' }));
    const trayEl = h('div', { class: 'bjx-tray' }, h('div', { class: 'pc back' }));
    const shoe = () => shoeEl;
    // 配る順: 席のカード（左から）→ ディーラー。1 枚目は席・ディーラー・席・ディーラーの順に近い
    const seatEls = v.seats.map((s, i) => this.spot(v, i, mineIdx));
    const dealer = h(
      'div',
      { class: 'bjx-dealer-spot' },
      h('div', { class: 'bjx-cards fan' }, v.dealer.length > 0 ? v.dealer.map((c, i) => this.card(c, `d:${v.round}:${i}`, i * 5 + 4)) : h('div', { class: 'pc ghost' })),
      v.dealerTotal !== null ? h('div', { class: `cas-total${v.dealerTotal > 21 ? ' bust' : ''}`, 'data-bj-dealer-total': '' }, String(v.dealerTotal)) : null,
    );
    // 羅紗は画面いっぱい（飾り）。カード・席は iPhone の安全な範囲の中（横持ちのとき、左右のカメラの切り欠きの下に入らないように）
    const felt = h('div', { class: 'bjx-felt' });
    const stage = h(
      'div',
      { class: 'cas-safe' },
      shoeEl,
      trayEl,
      arcText(),
      dealer,
      seatEls,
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
        step: '1000',
        value: String(this.amount),
        'data-bj-amount': '',
        'aria-label': '賭け金',
        onchange: (ev: Event) => set(Number((ev.target as HTMLInputElement).value) || v.minBet),
      }) as HTMLInputElement;
      controls.push(
        h(
          'div',
          { class: 'cas-bar' },
          h('span', { class: 'cas-bar-label' }, `賭け金（${yenShort(v.minBet)}〜・上限なし）`),
          input,
          h('button', { class: 'cas-coin c1', onclick: () => set(this.amount + 1000) }, '+1千'),
          h('button', { class: 'cas-coin c2', onclick: () => set(this.amount + 10_000) }, '+1万'),
          h('button', { class: 'cas-coin c3', onclick: () => set(this.amount + 100_000) }, '+10万'),
          h('button', { class: 'cas-coin c4', onclick: () => set(this.amount * 2) }, '×2'),
          h('button', { class: 'cas-btn ghost', onclick: () => set(v.minBet) }, 'クリア'),
          h('button', { class: 'cas-btn yellow', 'data-bj-bet': '', onclick: () => this.ops.bet(this.amount) }, `賭ける ${yenShort(this.amount)}`),
        ),
      );
    }
    if (me && v.phase === 'insurance' && me.bet > 0 && !me.insured) {
      const half = Math.floor(me.bet / 2);
      controls.push(
        h(
          'div',
          { class: 'cas-bar' },
          h('span', { class: 'cas-bar-label' }, 'ディーラーの表が A。インシュランス（ディーラーが BJ なら掛けた額の3倍が戻る）'),
          h('button', { class: 'cas-btn yellow', disabled: this.busy, 'data-bj-act': 'insurance', onclick: () => this.send('insurance', half) }, `掛ける ${yenShort(half)}`),
          h('button', { class: 'cas-btn', disabled: this.busy, 'data-bj-act': 'noInsurance', onclick: () => this.send('noInsurance') }, '掛けない'),
        ),
      );
    }
    if (hand && me) {
      const two = hand.cards.length === 2;
      // ネットの一般的な決まり（オーナーの判断 2026-12-15）: スプリットは 1 回だけ。A を分けた手は 1 枚ずつで終わる（サーバーが終わらせる）。サレンダーはない
      const canSplit = two && cardPoint(hand.cards[0]!) === cardPoint(hand.cards[1]!) && me.hands.length < BJ.maxHands;
      const btn = (a: BjAction, label: string, cls: string, enabled = true) => h('button', { class: `cas-btn ${cls}`, disabled: this.busy || !enabled, 'data-bj-act': a, onclick: () => this.send(a) }, label);
      controls.push(
        h(
          'div',
          { class: 'cas-bar' },
          btn('hit', 'ヒット', 'yellow big'),
          btn('stand', 'スタンド', 'yellow big'),
          btn('double', `ダブル ${yenShort(hand.bet)}`, 'blue', two),
          btn('split', `スプリット ${yenShort(hand.bet)}`, 'blue', canSplit),
        ),
      );
    }
    if (controls.length === 0 && v.phase !== 'settle') {
      const msg = !me ? '' : v.phase === 'betting' ? 'ほかの人が賭けるのを待っています' : v.phase === 'playing' ? 'ほかの人の番です' : v.phase === 'dealer' ? (v.dealer[1] === null ? 'ディーラーが伏せたカードをめくります' : 'ディーラーがカードを 1 枚ずつ引きます') : v.phase === 'idle' ? '次の勝負を待っています' : '';
      if (msg) controls.push(h('div', { class: 'cas-bar' }, h('span', { class: 'cas-bar-label' }, msg)));
    }

    replace(
      this.body,
      felt,
      stage,
      h(
        'div',
        { class: 'cas-top' },
        h('div', { class: 'cas-info' }, h('b', null, '🃏 ブラックジャック'), h('span', null, `最低 ${yenShort(v.minBet)}`), h('span', { class: 'cas-phase', 'data-bj-phase': v.phase }, PHASE_LABEL[v.phase]), this.timer),
        h('div', { class: 'cas-right' }, this.moneyEl, h('button', { class: 'cas-btn small ghost', 'data-bj-leave': '', onclick: () => this.ops.leave() }, me?.leaving ? 'この勝負で立ちます' : '席を立つ')),
      ),
      // 精算の結果は下の帯に（席の結果の文字にかぶらないように）
      h('div', { class: 'cas-controls' }, v.phase === 'settle' && v.log.length > 0 ? h('div', { class: 'cas-bar cas-log-bar one', 'data-bj-log': '', title: v.log.join('\n') }, v.log.join(' ／ ')) : null, controls),
    );
    this.dealAll(shoe);
    this.anim.end(this.el);
    this.chipFlights(v, trayEl);
    this.tick();
  }

  /** チップの動き（一度だけ）: 賭けたら席から賭けの輪へ、配当はディーラーの皿から席へ、負けは席から皿へ */
  private chipFlights(v: BjView, tray: Element): void {
    v.seats.forEach((s, i) => {
      if (!s) return;
      const spot = this.body.querySelector(`[data-bj-seat="${i}"]`);
      const av = spot?.querySelector('.cas-av') ?? null;
      const ring = spot?.querySelector('.bjx-ring, .bjx-hands') ?? null;
      if (s.bet > 0 && this.anim.once(`betfx:${v.round}:${i}`)) this.fx.chips(av, ring, 3);
      s.hands.forEach((hd, k) => {
        if (!hd.result || !this.anim.once(`payfx:${v.round}:${i}:${k}`)) return;
        if (hd.payout > 0) this.fx.chips(tray, av, 5, 0.45);
        else if (hd.result === 'lose' || hd.result === 'bust') this.fx.chips(ring, tray, 3, 0.45, 'dim');
      });
    });
  }

  /** 1 席（カード・合計・結果・名前と賭け金） */
  private spot(v: BjView, i: number, mineIdx: number): HTMLElement {
    const s = v.seats[i];
    const [x, y] = SPOTS[i] ?? [50, 50];
    const style = `left:${x}%;top:${y}%`;
    if (!s) return h('div', { class: 'bjx-spot empty', style }, h('div', { class: 'bjx-ring' }), h('small', null, '空席'));
    const hands = s.hands.length > 0 ? s.hands : null;
    return h(
      'div',
      { class: `bjx-spot${i === mineIdx ? ' mine' : ''}${v.turn?.seat === i ? ' turn' : ''}`, style, 'data-bj-seat': String(i) },
      hands
        ? h(
            'div',
            { class: `bjx-hands n${hands.length}` },
            hands.map((hd, k) => {
              const r = hd.result ? RESULT_BIG[hd.result] : null;
              const kk = `${v.round}:${i}:${k}`;
              const res = r ? h('div', { class: `bjx-res ${r[2]}${r[0].length > 5 ? ' long' : ''}` }, r[0], r[1] ? h('small', null, r[1]) : null) : null;
              if (res) this.anim.enter(res, `res:${kk}`, 'stamp', { delay: 0.15, dur: 0.42 });
              const pay = hd.payout > 0 ? h('small', { class: 'bjx-pay' }, `+${yenShort(hd.payout)}`) : null;
              if (pay) this.anim.enter(pay, `pay:${kk}`, 'pop', { delay: 0.55, dur: 0.4 });
              const cards = h('div', { class: 'bjx-cards fan' }, hd.cards.map((c, n) => this.card(c, `s:${kk}:${n}`, n * 5 + i + k * 0.5)));
              // ブラックジャック: 手札に控えめな金色の光を走らせる（設計書 4-4）
              if (hd.result === 'blackjack') this.anim.enter(cards, `bjsweep:${kk}`, 'sweep', { delay: 0.2, dur: 1.2 });
              const handEl = h(
                'div',
                { class: `bjx-hand${v.turn?.seat === i && v.turn.hand === k ? ' active' : ''}${hd.result === 'blackjack' ? ' bj' : ''}` },
                res,
                h('div', { class: `cas-total${hd.total > 21 ? ' bust' : hd.total === 21 ? ' gold' : ''}` }, `${hd.soft && hd.total <= 21 ? 'S' : ''}${hd.total}`),
                cards,
                hd.doubled ? h('small', { class: 'bjx-tag' }, 'ダブル') : null,
                pay,
              );
              return handEl;
            }),
          )
        : h('div', { class: 'bjx-ring' }, s.bet > 0 ? chipTag(s.bet) : null),
      h(
        'div',
        { class: 'bjx-who' },
        avatar(s.name),
        h('div', { class: 'bjx-plate' }, h('b', null, `${s.name}${s.away ? '（切断中）' : ''}`), h('span', null, s.bet > 0 ? `賭け ${yenShort(s.bet)}${s.insurance > 0 ? `・保険 ${yenShort(s.insurance)}` : ''}` : v.phase === 'betting' ? '賭け待ち' : '見送り'), s.leaving ? h('small', null, 'この勝負で立つ') : null),
      ),
    );
  }
}

/** 羅紗の弧の文字（BLACKJACK PAYS 3 TO 2・ディーラーは 17 以上で止まる） */
function arcText(): Element {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'bjx-arc');
  svg.setAttribute('viewBox', '0 0 1000 260');
  svg.innerHTML =
    '<defs><path id="bjArcS" d="M 230 30 Q 500 130 770 30"/><path id="bjArcB" d="M 90 85 Q 500 230 910 85"/><path id="bjArcI" d="M 200 150 Q 500 290 800 150"/></defs>' +
    '<path d="M 60 40 Q 500 190 940 40" class="bjx-arc-line"/><path d="M 60 100 Q 500 250 940 100" class="bjx-arc-line"/>' +
    '<text class="bjx-arc-small"><textPath href="#bjArcS" startOffset="50%" text-anchor="middle">Dealer must stand on all 17s</textPath></text>' +
    '<text class="bjx-arc-big"><textPath href="#bjArcB" startOffset="50%" text-anchor="middle">BLACKJACK PAYS 3 TO 2</textPath></text>' +
    '<text class="bjx-arc-small"><textPath href="#bjArcI" startOffset="50%" text-anchor="middle">INSURANCE PAYS 2 TO 1</textPath></text>';
  return svg;
}
