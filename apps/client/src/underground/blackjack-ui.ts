// 地下のブラックジャックの画面（地下の計画 2026-12-01。オーナーの指示 2026-12-02: 写真を参考に全画面の台の画面。台は緑の羅紗）。
// 上にディーラーのカードと合計、羅紗に「BLACKJACK PAYS 3 TO 2」、手前の弧に 4 席（カード・合計・WIN/LOSE/DRAW・名前と賭け金）。
// 下に賭けるチップと操作のボタン。決まりと勝ち負けはサーバーが決める
import { BJ, cardLabel, cardPoint, type BjAction, type BjView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';
import { avatar, chipTag, playingCard, yenShort } from './casino-ui';

export interface BjUiOps {
  bet(amount: number): void;
  act(action: BjAction, amount?: number): void;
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

  constructor(
    private myId: string,
    private ops: BjUiOps,
  ) {
    this.timer = h('span', { class: 'cas-timer' });
    this.moneyEl = h('span', { class: 'cas-money' });
    this.body = h('div', { class: 'cas-body' });
    this.el = h('div', { class: 'cas cas-bj', 'data-bj-panel': '' }, this.body);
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
    const key = JSON.stringify([v.phase, v.round, v.turn, v.dealer, v.seats, v.log, this.amount]);
    if (key === this.lastKey) return;
    this.lastKey = key;

    const dealer = h(
      'div',
      { class: 'bjx-dealer-spot' },
      h('div', { class: 'bjx-cards fan' }, v.dealer.length > 0 ? v.dealer.map((c) => cardOf(c)) : h('div', { class: 'pc ghost' })),
      v.dealerTotal !== null ? h('div', { class: 'cas-total', 'data-bj-dealer-total': '' }, String(v.dealerTotal)) : null,
    );
    // 羅紗は画面いっぱい（飾り）。カード・席は iPhone の安全な範囲の中（横持ちのとき、左右のカメラの切り欠きの下に入らないように）
    const felt = h('div', { class: 'bjx-felt' });
    const stage = h(
      'div',
      { class: 'cas-safe' },
      h('div', { class: 'bjx-shoe' }, h('div', { class: 'pc back' })),
      h('div', { class: 'bjx-tray' }, h('div', { class: 'pc back' })),
      arcText(),
      dealer,
      v.seats.map((s, i) => this.spot(v, i, mineIdx)),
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
          h('button', { class: 'cas-btn yellow', 'data-bj-act': 'insurance', onclick: () => this.ops.act('insurance', half) }, `掛ける ${yenShort(half)}`),
          h('button', { class: 'cas-btn', 'data-bj-act': 'noInsurance', onclick: () => this.ops.act('noInsurance') }, '掛けない'),
        ),
      );
    }
    if (hand && me) {
      const two = hand.cards.length === 2;
      const canSplit = two && cardPoint(hand.cards[0]!) === cardPoint(hand.cards[1]!) && me.hands.length < BJ.maxHands && !(me.hands.length > 1 && cardPoint(hand.cards[0]!) === 1);
      const btn = (a: BjAction, label: string, cls: string, enabled = true) => h('button', { class: `cas-btn ${cls}`, disabled: !enabled, 'data-bj-act': a, onclick: () => this.ops.act(a) }, label);
      controls.push(
        h(
          'div',
          { class: 'cas-bar' },
          btn('hit', 'ヒット', 'yellow big'),
          btn('stand', 'スタンド', 'yellow big'),
          btn('double', `ダブル ${yenShort(hand.bet)}`, 'blue', two),
          btn('split', `スプリット ${yenShort(hand.bet)}`, 'blue', canSplit),
          btn('surrender', 'サレンダー', 'ghost', two && me.hands.length === 1),
        ),
      );
    }
    if (controls.length === 0 && v.phase !== 'settle') {
      const msg = !me ? '' : v.phase === 'betting' ? 'ほかの人が賭けるのを待っています' : v.phase === 'playing' ? 'ほかの人の番です' : v.phase === 'dealer' ? 'ディーラーがカードを引いています' : v.phase === 'idle' ? '次の勝負を待っています' : '';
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
    this.tick();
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
              return h(
                'div',
                { class: `bjx-hand${v.turn?.seat === i && v.turn.hand === k ? ' active' : ''}` },
                r ? h('div', { class: `bjx-res ${r[2]}${r[0].length > 5 ? ' long' : ''}` }, r[0], r[1] ? h('small', null, r[1]) : null) : null,
                h('div', { class: `cas-total${hd.total > 21 ? ' bust' : hd.total === 21 ? ' gold' : ''}` }, `${hd.soft && hd.total <= 21 ? 'S' : ''}${hd.total}`),
                h('div', { class: 'bjx-cards fan' }, hd.cards.map((c) => cardOf(c))),
                hd.doubled ? h('small', { class: 'bjx-tag' }, 'ダブル') : null,
                hd.payout > 0 ? h('small', { class: 'bjx-pay' }, `+${yenShort(hd.payout)}`) : null,
              );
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
