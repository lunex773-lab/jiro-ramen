// 地下のプレイヤー間取引の画面（地下の計画 2026-12-01）。自分が渡す物（お金・武器・弾・爆弾）を決め、相手が渡す物を見て、
// 双方が承認すると成立する（中身を変えると承認はやり直し）。核ミサイルは渡せない
import { WEAPONS, type ArmorySummary, type TradeGive, type UgTradeView } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';

export interface TradeUiOps {
  offer(give: TradeGive): void;
  approve(): void;
  cancel(): void;
}

function giveText(g: TradeGive): string[] {
  const out: string[] = [];
  if (g.money > 0) out.push(`お金 ${yenStr(g.money)}`);
  for (const w of g.weapons) out.push(WEAPONS[w]?.name ?? w);
  for (const [id, n] of Object.entries(g.ammo)) if (n > 0) out.push(`${WEAPONS[id]?.name ?? id}の弾 ${n}発`);
  if (g.bombs > 0) out.push(`爆弾 ${g.bombs}個`);
  return out.length > 0 ? out : ['（なし）'];
}

export class TradeUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private draft: TradeGive = { money: 0, weapons: [], ammo: {}, bombs: 0 };
  private view: UgTradeView | null = null;

  constructor(
    private myId: string,
    private getMine: () => { money: number; armory: ArmorySummary },
    private ops: TradeUiOps,
  ) {
    this.body = h('div', { class: 'ug-trade-body' });
    this.el = h('div', { class: 'modal-overlay ug-shop-overlay', 'data-ug-trade': '' }, h('div', { class: 'modal ug-shop ug-trade' }, this.body));
  }

  update(v: UgTradeView): void {
    const first = !this.view;
    this.view = v;
    const mine = v.a.pid === this.myId ? v.a : v.b;
    if (first) this.draft = { money: mine.give.money, weapons: [...mine.give.weapons], ammo: { ...mine.give.ammo }, bombs: mine.give.bombs };
    this.render();
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    const mineSide = v.a.pid === this.myId ? v.a : v.b;
    const theirs = v.a.pid === this.myId ? v.b : v.a;
    const { money, armory } = this.getMine();
    const d = this.draft;
    const moneyIn = h('input', { class: 'bj-amount', type: 'number', min: '0', step: '1000', value: String(d.money), 'data-trade-money': '', oninput: (ev: Event) => (d.money = Math.max(0, Math.floor(Number((ev.target as HTMLInputElement).value) || 0))) });
    const weapons = armory.owned.map((w) =>
      h(
        'label',
        { class: 'ug-trade-check' },
        h('input', {
          type: 'checkbox',
          checked: d.weapons.includes(w),
          'data-trade-weapon': w,
          onchange: (ev: Event) => {
            const on = (ev.target as HTMLInputElement).checked;
            d.weapons = on ? [...new Set([...d.weapons, w])] : d.weapons.filter((x) => x !== w);
          },
        }),
        ` ${WEAPONS[w]?.name ?? w}`,
      ),
    );
    const ammo = Object.entries(armory.ammo)
      .filter(([, n]) => n > 0)
      .map(([id, n]) =>
        h(
          'label',
          { class: 'ug-trade-check' },
          `${WEAPONS[id]?.name ?? id}の弾（${n}発まで）`,
          h('input', { class: 'bj-amount', type: 'number', min: '0', max: String(n), value: String(d.ammo[id] ?? 0), oninput: (ev: Event) => (d.ammo = { ...d.ammo, [id]: Math.max(0, Math.min(n, Math.floor(Number((ev.target as HTMLInputElement).value) || 0))) }) }),
        ),
      );
    const bombs =
      armory.bombs > 0
        ? h('label', { class: 'ug-trade-check' }, `爆弾（${armory.bombs}個まで）`, h('input', { class: 'bj-amount', type: 'number', min: '0', max: String(armory.bombs), value: String(d.bombs), oninput: (ev: Event) => (d.bombs = Math.max(0, Math.min(armory.bombs, Math.floor(Number((ev.target as HTMLInputElement).value) || 0)))) }))
        : null;
    replace(
      this.body,
      h('div', { class: 'ug-shop-head' }, h('h3', null, `🤝 ${theirs.name}と取引`), h('button', { class: 'btn ghost', 'data-trade-cancel': '', onclick: () => this.ops.cancel() }, 'やめる')),
      h('p', { class: 'note' }, '渡す物を決めて「この内容にする」。双方が「承認」すると成立します（どちらかが中身を変えると、承認はやり直し）。ミサイル（弾道ミサイルZ・核ミサイル超）は渡せません。'),
      h(
        'div',
        { class: 'ug-trade-cols' },
        h(
          'section',
          { class: 'ug-trade-col' },
          h('h4', null, `あなたが渡す物${mineSide.approved ? '（承認済み）' : ''}`),
          h('div', { class: 'ug-trade-now', 'data-trade-mine': '' }, giveText(mineSide.give).join('・')),
          h('label', { class: 'ug-trade-check' }, `お金（${yenStr(money)}まで）`, moneyIn),
          weapons.length > 0 ? h('div', null, weapons) : h('small', null, '渡せる武器はありません'),
          ammo,
          bombs,
          h('div', { class: 'row wrap' }, h('button', { class: 'btn', 'data-trade-offer': '', onclick: () => this.ops.offer({ ...d, ammo: { ...d.ammo } }) }, 'この内容にする')),
        ),
        h(
          'section',
          { class: 'ug-trade-col' },
          h('h4', null, `${theirs.name}が渡す物${theirs.approved ? '（承認済み）' : ''}`),
          h('div', { class: 'ug-trade-now', 'data-trade-theirs': '' }, giveText(theirs.give).join('・')),
        ),
      ),
      h('div', { class: 'row end wrap' }, h('button', { class: 'btn primary', disabled: mineSide.approved, 'data-trade-approve': '', onclick: () => this.ops.approve() }, mineSide.approved ? '承認しました（相手を待っています）' : '承認する')),
    );
  }
}
