// 地下のテキサスホールデムの画面（地下の計画 2026-12-01。ポットリミット）。卓に座っている間、画面の下に出す。
// ボード・ポット・各席のチップと出した額・自分のホールカード・操作（フォールド・チェック／コール・レイズ・オールイン）・足しチップ。
// 決まりと勝ち負けはサーバーが決める
import { heCardLabel, type HeAction, type HeView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';

export interface HeUiOps {
  act(action: HeAction, amount?: number): void;
  add(amount: number): void;
  leave(): void;
}

const PHASE_LABEL: Record<HeView['phase'], string> = {
  waiting: '次の手を待っています（2人そろうと始まる）',
  preflop: 'プリフロップ',
  flop: 'フロップ',
  turn: 'ターン',
  river: 'リバー',
  showdown: 'ショーダウン',
};

function cardEl(c: number | null): HTMLElement {
  if (c === null) return h('span', { class: 'bj-card back' }, '🂠');
  const label = heCardLabel(c);
  const red = label.startsWith('♥') || label.startsWith('♦');
  return h('span', { class: `bj-card${red ? ' red' : ''}` }, label);
}

export class HoldemUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private timer: HTMLElement;
  private view: HeView | null = null;
  private raiseTo = 0;
  private addAmount = 0;
  private lastKey = '';

  constructor(
    private myId: string,
    private ops: HeUiOps,
  ) {
    this.timer = h('span', { class: 'bj-timer' });
    this.body = h('div', { class: 'bj-body' });
    this.el = h('div', { class: 'bj-panel he-panel', 'data-he-panel': '' }, this.body);
  }

  update(v: HeView): void {
    this.view = v;
    this.render();
  }

  tick(): void {
    const v = this.view;
    if (!v) return;
    const left = Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
    const text = v.toAct !== null ? `残り ${left}秒` : '';
    if (this.timer.textContent !== text) this.timer.textContent = text;
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    const key = JSON.stringify([v.phase, v.hand, v.toAct, v.board, v.seats, v.options, v.log]);
    if (key === this.lastKey) return;
    this.lastKey = key;
    const mineIdx = v.seats.findIndex((s) => s?.pid === this.myId);
    const me = mineIdx >= 0 ? v.seats[mineIdx]! : null;
    const o = v.options;
    if (o && (this.raiseTo < o.minTo || this.raiseTo > o.maxTo)) this.raiseTo = o.minTo;
    if (this.addAmount <= 0) this.addAmount = v.minBuyIn;
    const board = h(
      'div',
      { class: 'bj-dealer' },
      h('span', { class: 'bj-who' }, '🎴 ボード'),
      h('span', { class: 'bj-cards' }, v.board.length > 0 ? v.board.map(cardEl) : h('small', null, '—')),
      h('b', { class: 'bj-total', 'data-he-pot': '' }, `ポット ${yenStr(v.pot)}`),
    );
    const seats = h(
      'div',
      { class: 'bj-seats' },
      v.seats.map((s, i) =>
        s
          ? h(
              'div',
              { class: `bj-seat${i === mineIdx ? ' mine' : ''}${v.toAct === i ? ' turn' : ''}${s.folded ? ' folded' : ''}`, 'data-he-seat': String(i) },
              h('div', { class: 'bj-name' }, `${i === v.button ? 'Ⓓ ' : ''}${s.name}${s.away ? '（切断中）' : ''}${s.leaving ? '（この手で立つ）' : ''}`),
              h('div', { class: 'bj-bet' }, `チップ ${yenStr(s.stack)}${s.bet > 0 ? `・出した ${yenStr(s.bet)}` : ''}${s.allIn ? '・オールイン' : ''}${s.folded ? '・フォールド' : ''}`),
              s.inHand ? h('div', { class: 'bj-hand' }, h('span', { class: 'bj-cards' }, s.hole.map(cardEl)), s.handName ? h('small', null, s.handName) : null) : null,
              s.won > 0 ? h('small', { class: 'bj-result win' }, `+${yenStr(s.won)}`) : null,
            )
          : h('div', { class: 'bj-seat empty' }, '空席'),
      ),
    );
    const controls: (HTMLElement | null)[] = [];
    if (o && me) {
      const input = h('input', { class: 'bj-amount', type: 'number', min: String(o.minTo), max: String(o.maxTo), step: String(v.bb), value: String(this.raiseTo), 'data-he-raise-to': '', oninput: (ev: Event) => (this.raiseTo = Math.floor(Number((ev.target as HTMLInputElement).value) || 0)) }) as HTMLInputElement;
      const set = (n: number) => {
        this.raiseTo = Math.max(o.minTo, Math.min(o.maxTo, n));
        input.value = String(this.raiseTo);
      };
      const allInTo = me.bet + me.stack;
      controls.push(
        h(
          'div',
          { class: 'bj-act-row' },
          h('button', { class: 'btn', 'data-he-act': 'fold', onclick: () => this.ops.act('fold') }, 'フォールド'),
          o.canCheck
            ? h('button', { class: 'btn primary', 'data-he-act': 'check', onclick: () => this.ops.act('check') }, 'チェック')
            : h('button', { class: 'btn primary', 'data-he-act': 'call', onclick: () => this.ops.act('call') }, `コール ${yenStr(o.toCall)}`),
          allInTo <= o.maxTo ? h('button', { class: 'btn danger', 'data-he-act': 'allin', onclick: () => this.ops.act('allin') }, `オールイン ${yenStr(me.stack)}`) : null,
        ),
      );
      if (o.canRaise) {
        controls.push(
          h(
            'div',
            { class: 'bj-bet-row' },
            h('button', { class: 'btn primary', 'data-he-act': 'raise', onclick: () => this.ops.act('raise', this.raiseTo) }, v.currentBet > 0 ? 'レイズ' : 'ベット'),
            input,
            h('button', { class: 'mini', onclick: () => set(o.minTo) }, '最低'),
            h('button', { class: 'mini', onclick: () => set(Math.round((o.minTo + o.maxTo) / 2)) }, '半分'),
            h('button', { class: 'mini', 'data-he-pot-max': '', onclick: () => set(o.maxTo) }, 'ポット'),
            h('small', null, `合計 ${yenStr(o.minTo)}〜${yenStr(o.maxTo)}`),
          ),
        );
      }
    }
    // 足しチップ（手の合間・自分が手に入っていないとき）
    if (me && (v.phase === 'waiting' || v.phase === 'showdown' || !me.inHand)) {
      const add = h('input', { class: 'bj-amount', type: 'number', min: '1', step: String(v.bb), value: String(this.addAmount), 'data-he-add-amount': '', oninput: (ev: Event) => (this.addAmount = Math.floor(Number((ev.target as HTMLInputElement).value) || 0)) }) as HTMLInputElement;
      controls.push(h('div', { class: 'bj-bet-row' }, h('span', null, '足しチップ（会社のお金から）'), add, h('button', { class: 'btn', 'data-he-add': '', onclick: () => this.ops.add(this.addAmount) }, '足す')));
    }
    replace(
      this.body,
      h(
        'div',
        { class: 'bj-head' },
        h('b', null, `♠ ホールデム ${yenStr(v.sb)}/${yenStr(v.bb)}`),
        h('span', { class: 'bj-phase', 'data-he-phase': v.phase }, PHASE_LABEL[v.phase]),
        this.timer,
        h('button', { class: 'mini ghost', 'data-he-leave': '', onclick: () => this.ops.leave() }, me?.leaving ? 'この手で立ちます' : '席を立つ（チップを戻す）'),
      ),
      board,
      seats,
      ...controls,
      v.log.length > 0 ? h('div', { class: 'bj-log', 'data-he-log': '' }, v.log.map((l) => h('div', null, l))) : null,
    );
    this.tick();
  }
}
