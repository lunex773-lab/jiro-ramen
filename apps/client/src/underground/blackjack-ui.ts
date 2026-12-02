// 地下のブラックジャックの画面（地下の計画 2026-12-01）。台に座っている間、画面の下に出す。
// ディーラー（バーテンダー）のカード・各席の手・賭け金・操作のボタン・残り時間・精算の結果。決まりと勝ち負けはサーバーが決める
import { BJ, cardLabel, cardPoint, type BjAction, type BjView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';

export interface BjUiOps {
  bet(amount: number): void;
  act(action: BjAction, amount?: number): void;
  leave(): void;
}

const PHASE_LABEL: Record<BjView['phase'], string> = {
  idle: '待っています',
  betting: '賭けてください',
  insurance: 'インシュランス',
  playing: 'プレイ中',
  dealer: 'ディーラーの番',
  settle: '精算',
};

function cardEl(c: number | null): HTMLElement {
  if (c === null) return h('span', { class: 'bj-card back' }, '🂠');
  const label = cardLabel(c);
  const red = label.startsWith('♥') || label.startsWith('♦');
  return h('span', { class: `bj-card${red ? ' red' : ''}` }, label);
}

export class BlackjackUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private timer: HTMLElement;
  private view: BjView | null = null;
  private amount = 0;
  private lastKey = '';

  constructor(
    private myId: string,
    private ops: BjUiOps,
  ) {
    this.timer = h('span', { class: 'bj-timer' });
    this.body = h('div', { class: 'bj-body' });
    this.el = h('div', { class: 'bj-panel', 'data-bj-panel': '' }, this.body);
  }

  /** 台の様子が変わった */
  update(v: BjView): void {
    this.view = v;
    if (this.amount === 0) this.amount = v.minBet;
    this.render();
  }

  /** 残り時間（毎フレーム） */
  tick(): void {
    const v = this.view;
    if (!v) return;
    const left = Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
    const show = v.phase === 'betting' || v.phase === 'insurance' || v.phase === 'playing';
    const text = show ? `残り ${left}秒` : '';
    if (this.timer.textContent !== text) this.timer.textContent = text;
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    const mineIdx = v.seats.findIndex((s) => s?.pid === this.myId);
    const me = mineIdx >= 0 ? v.seats[mineIdx]! : null;
    const myTurn = v.phase === 'playing' && v.turn?.seat === mineIdx;
    const hand = myTurn && me ? me.hands[v.turn!.hand] : null;
    // 同じ様子なら作り直さない（入力中の金額を消さない）
    const key = JSON.stringify([v.phase, v.round, v.turn, v.dealer, v.seats, v.log]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    const dealer = h(
      'div',
      { class: 'bj-dealer' },
      h('span', { class: 'bj-who' }, '🍸 ディーラー'),
      h('span', { class: 'bj-cards' }, v.dealer.map(cardEl)),
      v.dealerTotal !== null ? h('b', { class: 'bj-total' }, String(v.dealerTotal)) : null,
    );
    const seats = h(
      'div',
      { class: 'bj-seats' },
      v.seats.map((s, i) =>
        s
          ? h(
              'div',
              { class: `bj-seat${i === mineIdx ? ' mine' : ''}${v.turn?.seat === i ? ' turn' : ''}`, 'data-bj-seat': String(i) },
              h('div', { class: 'bj-name' }, `${s.name}${s.away ? '（切断中）' : ''}${s.leaving ? '（この勝負で立つ）' : ''}`),
              s.bet > 0 ? h('div', { class: 'bj-bet' }, `賭け ${yenStr(s.bet)}${s.insurance > 0 ? `・保険 ${yenStr(s.insurance)}` : ''}`) : h('div', { class: 'bj-bet muted' }, v.phase === 'betting' ? '賭け待ち' : '見送り'),
              s.hands.map((hd, k) =>
                h(
                  'div',
                  { class: `bj-hand${v.turn?.seat === i && v.turn.hand === k ? ' active' : ''}` },
                  h('span', { class: 'bj-cards' }, hd.cards.map(cardEl)),
                  h('b', { class: 'bj-total' }, `${hd.soft && hd.total <= 21 ? 'ソフト' : ''}${hd.total}`),
                  hd.doubled ? h('small', null, 'ダブル') : null,
                  hd.result ? h('small', { class: `bj-result ${hd.result}` }, RESULT_SHORT[hd.result] + (hd.payout > 0 ? ` ${yenStr(hd.payout)}` : '')) : null,
                ),
              ),
            )
          : h('div', { class: 'bj-seat empty' }, '空席'),
      ),
    );
    const controls: (HTMLElement | null)[] = [];
    if (me && v.phase === 'betting' && me.bet === 0) {
      const input = h('input', { class: 'bj-amount', type: 'number', min: String(v.minBet), step: '1000', value: String(this.amount), 'data-bj-amount': '', oninput: (ev: Event) => (this.amount = Math.max(0, Math.floor(Number((ev.target as HTMLInputElement).value) || 0))) }) as HTMLInputElement;
      const set = (n: number) => {
        this.amount = Math.max(v.minBet, n);
        input.value = String(this.amount);
      };
      controls.push(
        h(
          'div',
          { class: 'bj-bet-row' },
          h('span', null, `賭け金（${yenStr(v.minBet)}〜・上限なし）`),
          input,
          h('button', { class: 'mini', onclick: () => set(this.amount + 1000) }, '+1千'),
          h('button', { class: 'mini', onclick: () => set(this.amount + 10_000) }, '+1万'),
          h('button', { class: 'mini', onclick: () => set(this.amount + 100_000) }, '+10万'),
          h('button', { class: 'mini', onclick: () => set(this.amount * 2) }, '×2'),
          h('button', { class: 'mini ghost', onclick: () => set(v.minBet) }, 'クリア'),
          h('button', { class: 'btn primary', 'data-bj-bet': '', onclick: () => this.ops.bet(this.amount) }, '賭ける'),
        ),
      );
    }
    if (me && v.phase === 'insurance' && me.bet > 0 && !me.insured) {
      const half = Math.floor(me.bet / 2);
      controls.push(
        h(
          'div',
          { class: 'bj-act-row' },
          h('span', null, 'ディーラーの表が A です。インシュランス（ディーラーが BJ なら掛けた額の3倍が戻る）'),
          h('button', { class: 'btn', 'data-bj-act': 'insurance', onclick: () => this.ops.act('insurance', half) }, `掛ける ${yenStr(half)}`),
          h('button', { class: 'btn ghost', 'data-bj-act': 'noInsurance', onclick: () => this.ops.act('noInsurance') }, '掛けない'),
        ),
      );
    }
    if (hand && me) {
      const two = hand.cards.length === 2;
      const canSplit = two && cardPoint(hand.cards[0]!) === cardPoint(hand.cards[1]!) && me.hands.length < BJ.maxHands && !(me.hands.length > 1 && cardPoint(hand.cards[0]!) === 1);
      const btn = (a: BjAction, label: string, enabled = true) => h('button', { class: `btn${a === 'hit' || a === 'stand' ? ' primary' : ''}`, disabled: !enabled, 'data-bj-act': a, onclick: () => this.ops.act(a) }, label);
      controls.push(
        h(
          'div',
          { class: 'bj-act-row' },
          btn('hit', 'ヒット'),
          btn('stand', 'スタンド'),
          btn('double', `ダブル ${yenStr(hand.bet)}`, two),
          btn('split', `スプリット ${yenStr(hand.bet)}`, canSplit),
          btn('surrender', 'サレンダー', two && me.hands.length === 1),
        ),
      );
    }
    replace(
      this.body,
      h('div', { class: 'bj-head' }, h('b', null, '🃏 ブラックジャック'), h('span', { class: 'bj-phase' }, PHASE_LABEL[v.phase]), this.timer, h('button', { class: 'mini ghost', 'data-bj-leave': '', onclick: () => this.ops.leave() }, me?.leaving ? 'この勝負で立ちます' : '席を立つ')),
      dealer,
      seats,
      ...controls,
      v.phase === 'settle' && v.log.length > 0 ? h('div', { class: 'bj-log', 'data-bj-log': '' }, v.log.map((l) => h('div', null, l))) : null,
    );
    this.tick();
  }
}

const RESULT_SHORT: Record<string, string> = { win: '勝ち', blackjack: 'BJ!', push: '引き分け', lose: '負け', bust: 'バスト', surrender: 'サレンダー' };
