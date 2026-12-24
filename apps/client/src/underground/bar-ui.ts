// 地下のバーの画面（docs/BAR_PLAN.md。2026-12-24）: バーテンダーに話しかけると開く。
//   おまかせ注文: 気分を選ぶ → 代金を払う → バーテンダーが作る → 出された 1 杯の写真・名前・強さ
//   今の酔い具合（あとどれだけ飲むと倒れるか・しらふに戻るまで）も出す
// お金・出る酒・酔いはサーバーが決める。画面は頼むだけ（同じ注文は rid で一度だけ）

import { BAR, BAR_MOODS, barStrength, DRUNK_STAGE, drunkStage, type BarDrink, type BarMood, type BarOp, type UgServerMsg } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';

type Res = Extract<UgServerMsg, { t: 'res' }>;

export interface BarUiOps {
  send(op: BarOp): Promise<Res>;
  money(): number;
  /** 体に残っている量（g）と、しらふに戻るまでの秒数 */
  drunk(): { level: number; soberSec: number };
  /** 手に持っているグラスの残りの口数（持っていなければ 0） */
  holding(): number;
  /** バーテンダーが作り始めた（sec 秒かけて）・グラスを出した */
  onMix(sec: number): void;
  onServe(d: BarDrink): void;
  /** 写真（作れなければ null） */
  photo(look: string): HTMLCanvasElement | null;
  sfx(kind: 'open' | 'cash' | 'glass'): void;
}

/** 作る秒数（シェイカーの音と合わせる） */
export const MIX_SEC = 2.6;

const GREET: Record<'sober' | 'tipsy' | 'drunk' | 'wasted', readonly string[]> = {
  sober: ['いらっしゃいませ。今夜は、どのような気分でいらっしゃいますか。', 'ようこそ。お顔を拝見して、一杯お作りいたしましょうか。', 'いらっしゃいませ。棚の酒は、どれも自慢の品でございます。'],
  tipsy: ['ご機嫌はいかがですか。もう一杯、お作りいたしましょうか。', 'よい飲みっぷりでいらっしゃいます。次はどうなさいますか。'],
  drunk: ['少し、頬が赤くなっていらっしゃいますね。ゆっくりまいりましょう。', '足もとにお気をつけて。……まだお飲みになりますか。'],
  wasted: ['お客様、そろそろお休みになったほうが……。それでも、とおっしゃるなら。', 'これ以上は、床でお休みいただくことになりますが……よろしいのですね。'],
};

/** 「2分05秒」 */
export function minSec(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}分${String(s % 60).padStart(2, '0')}秒` : `${s}秒`;
}

export class BarUi {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private moneyEl: HTMLElement;
  private gauge: HTMLElement;
  private busy = false;
  private closed = false;
  private timer: number;

  constructor(
    private place: string,
    private o: BarUiOps,
    private onClose: () => void,
  ) {
    this.body = h('div', { class: 'bar-body' });
    this.moneyEl = h('span', { class: 'ug-shop-money', 'data-bar-money': '' });
    this.gauge = h('div', { class: 'bar-gauge', 'data-bar-gauge': '' });
    this.el = h(
      'div',
      { class: 'modal-overlay ug-shop-overlay', 'data-bar': '' },
      h(
        'div',
        { class: 'modal ug-shop bar-panel' },
        h('div', { class: 'ug-shop-head bar-head' }, h('h3', null, `🍸 ${place}`), this.moneyEl, h('button', { class: 'btn ghost', 'data-bar-close': '', onclick: () => this.close() }, '閉じる')),
        this.gauge,
        this.body,
      ),
    );
    this.renderGauge();
    this.menu();
    this.timer = window.setInterval(() => this.renderGauge(), 500);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    window.clearInterval(this.timer);
    this.el.remove();
    this.onClose();
  }

  /** 酔い具合（限界までの目もり） */
  private renderGauge(): void {
    this.moneyEl.textContent = `所持金 ${yenStr(this.o.money())}`;
    const { level, soberSec } = this.o.drunk();
    const st = drunkStage(level);
    this.gauge.dataset.stage = st;
    const pct = Math.min(100, (level / BAR.limit) * 100);
    replace(this.gauge, [
      h('span', { class: 'bar-gauge-name' }, `${DRUNK_STAGE[st].icon} ${DRUNK_STAGE[st].name}`),
      h('span', { class: 'bar-gauge-bar', role: 'img', 'aria-label': `酔い ${Math.round(pct)}%` }, h('i', { style: `width:${pct.toFixed(1)}%` })),
      h('small', null, soberSec > 0 ? `しらふまで ${minSec(soberSec)}` : '右の端を超えると倒れます'),
    ]);
  }

  private say(text: string): HTMLElement {
    return h('p', { class: 'bar-say', 'data-bar-say': '' }, h('b', null, 'バーテンダー'), `「${text}」`);
  }

  /** 注文の画面 */
  private menu(): void {
    const { level } = this.o.drunk();
    const lines = GREET[drunkStage(level)];
    const left = this.o.holding();
    const poor = this.o.money() < BAR.price;
    const why = left > 0 ? 'お手もとのグラスを空けるか、お返しください' : poor ? 'お金が足りません' : '';
    const btn = (mood: BarMood | null, icon: string, name: string, note: string) =>
      h(
        'button',
        { class: 'bar-mood', type: 'button', disabled: !!why, title: why, 'data-bar-order': mood ?? 'any', onclick: () => void this.order(mood) },
        h('span', { class: 'bar-mood-icon' }, icon),
        h('span', { class: 'bar-mood-name' }, name),
        h('small', null, note),
      );
    replace(this.body, [
      this.say(lines[Math.floor(Math.random() * lines.length)]!),
      h('div', { class: 'bar-title' }, h('b', null, 'おまかせ注文'), h('span', null, `1杯 ${yenStr(BAR.price)}`)),
      h('div', { class: 'bar-moods' }, btn(null, '🎩', '何でも', 'バーテンダーの見立てで'), ...(Object.keys(BAR_MOODS) as BarMood[]).map((m) => btn(m, BAR_MOODS[m].icon, BAR_MOODS[m].name, BAR_MOODS[m].note))),
      left > 0
        ? h('div', { class: 'bar-foot' }, h('span', null, `グラスに あと${left}口 残っています`), h('button', { class: 'btn', 'data-bar-return': '', onclick: () => void this.giveBack() }, 'グラスを返す'))
        : h('p', { class: 'note bar-foot' }, poor ? 'お金が足りません' : 'グラスは3口。飲んだ量と強さに比例して酔いが回り、飲みすぎると倒れます。'),
    ]);
  }

  private async giveBack(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    await this.o.send({ k: 'put' });
    this.busy = false;
    this.o.sfx('glass');
    if (!this.closed) this.menu();
  }

  private async order(mood: BarMood | null): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const from = performance.now();
    replace(this.body, [
      this.say(mood === 'strong' ? 'かしこまりました。……お強いのをお作りいたします。' : 'かしこまりました。少々お待ちくださいませ。'),
      h('div', { class: 'bar-mixing', 'data-bar-mixing': '' }, h('span', { class: 'bar-shaker' }, '🍸'), h('span', null, 'お作りしています')),
    ]);
    const r = await this.o.send({ k: 'order', mood });
    if (!r.ok || !r.bar?.drink) {
      this.busy = false;
      if (this.closed) return;
      this.menu();
      this.body.prepend(h('p', { class: 'bar-error', role: 'alert', 'data-bar-error': '' }, r.reason ?? '注文できませんでした'));
      return;
    }
    this.o.sfx('cash');
    this.o.onMix(MIX_SEC);
    const d = r.bar.drink;
    const wait = Math.max(0, MIX_SEC * 1000 - Math.min(400, performance.now() - from));
    await new Promise((res) => window.setTimeout(res, wait));
    this.busy = false;
    this.o.onServe(d);
    if (!this.closed) this.served(d);
  }

  /** 出された 1 杯 */
  private served(d: BarDrink): void {
    const n = barStrength(d.grams);
    const pic = this.o.photo(d.look);
    if (pic) pic.className = 'bar-photo';
    replace(this.body, [
      h(
        'div',
        { class: 'bar-card', 'data-bar-drink': d.name },
        pic ?? h('div', { class: 'bar-photo bar-photo-none' }, '🍸'),
        h(
          'div',
          { class: 'bar-card-text' },
          h('b', { class: 'bar-name' }, d.name),
          h('span', { class: 'bar-en' }, d.en),
          this.say(d.say),
          h(
            'div',
            { class: 'bar-facts' },
            h('span', null, `${d.ml}ml`),
            h('span', null, `${Math.round(d.abv * 100)}度`),
            h('span', { class: `bar-strong s${n}`, 'aria-label': `強さ ${n}` }, '強さ ', h('i', null, '●'.repeat(n)), '○'.repeat(5 - n)),
          ),
          h('button', { class: 'btn primary bar-take', 'data-bar-take': '', onclick: () => this.close() }, 'グラスを受け取る'),
        ),
      ),
    ]);
  }
}
