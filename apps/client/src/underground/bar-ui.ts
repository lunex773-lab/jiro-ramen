// 地下のバーの画面（docs/BAR_PLAN.md。2026-12-24）: バーテンダーに話しかけると開く。
//   おまかせ注文: 気分を選ぶ → 代金を払う → バーテンダーが作る → 出された 1 杯の写真・名前・強さ
//   自分で作る: 代金を払って、一人称の制作の画面（craft-ui）へ
//   おすすめ作品・作品を見る・ランキング・インベントリ: 作品の画面（works-ui）。自分の作品は無料、他人の作品は 1 杯の代金で飲める
//   今の酔い具合（あとどれだけ飲むと倒れるか・しらふに戻るまで）も出す
// お金・出る酒・酔いはサーバーが決める。画面は頼むだけ（同じ注文は rid で一度だけ）

import { BAR, BAR_MOODS, barStrength, DRUNK_STAGE, drunkStage, type BarAnswer, type BarAsk, type BarDrink, type BarMood, type BarOp, type BarShowItem, type BarWork, type CraftView, type UgServerMsg } from '@jiro/core';
import { h, replace, yenStr } from '../ui/dom';
import { WorksPane, type WorksView } from './works-ui';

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
  photo(look: string, w: number): HTMLCanvasElement | null;
  root: HTMLElement;
  ask(v: BarAsk): Promise<BarAnswer | null>;
  /** 制作が始まった（画面を閉じて、制作の画面を開く） */
  onCraft(v: CraftView): void;
  /** 他人の作品を頼んだ（飲み終えたら評価を聞く） */
  onBuy(w: BarWork): void;
  /** 展示の作品から開いた（くわしい画面を最初に出す） */
  look?: BarShowItem;
  sfx(kind: 'open' | 'cash' | 'glass' | 'tick'): void;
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
  private pane: WorksPane | null = null;
  private backBtn: HTMLButtonElement;

  constructor(
    private place: string,
    private o: BarUiOps,
    private onClose: () => void,
  ) {
    this.body = h('div', { class: 'bar-body' });
    this.moneyEl = h('span', { class: 'ug-shop-money', 'data-bar-money': '' });
    this.gauge = h('div', { class: 'bar-gauge', 'data-bar-gauge': '' });
    this.backBtn = h('button', { class: 'btn ghost bar-back', type: 'button', hidden: true, 'data-bar-back': '', 'aria-label': '戻る', onclick: () => this.back() }, '‹') as HTMLButtonElement;
    this.el = h(
      'div',
      { class: 'modal-overlay ug-shop-overlay', 'data-bar': '' },
      h(
        'div',
        { class: 'modal ug-shop bar-panel' },
        h('div', { class: 'ug-shop-head bar-head' }, this.backBtn, h('h3', null, `🍸 ${place}`), this.moneyEl, h('button', { class: 'btn ghost', 'data-bar-close': '', onclick: () => this.close() }, '閉じる')),
        this.gauge,
        this.body,
      ),
    );
    this.renderGauge();
    if (o.look) this.works('show', undefined, o.look);
    else this.home();
    this.timer = window.setInterval(() => this.renderGauge(), 500);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    window.clearInterval(this.timer);
    this.pane?.dispose();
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

  /** 飲み物を頼めない理由（頼めるなら空） */
  private why(price: number): string {
    return this.o.holding() > 0 ? 'お手もとのグラスを空けるか、お返しください' : this.o.money() < price ? 'お金が足りません' : '';
  }

  private set(kids: (HTMLElement | null)[], back: boolean): void {
    this.pane?.dispose();
    this.pane = null;
    this.backBtn.hidden = !back;
    replace(this.body, kids);
    this.body.scrollTop = 0;
  }

  private back(): void {
    if (this.busy) return;
    this.o.sfx('tick');
    if (this.pane?.goBack()) return;
    this.home();
  }

  /** 話しかけたとき: 6 つの用件 */
  private home(): void {
    const lines = GREET[drunkStage(this.o.drunk().level)];
    const left = this.o.holding();
    const item = (id: string, icon: string, name: string, note: string, act: () => void) =>
      h('button', { class: 'bar-item', type: 'button', 'data-bar-item': id, onclick: () => {
        if (this.busy) return;
        this.o.sfx('tick');
        act();
      } }, h('span', { class: 'bar-mood-icon' }, icon), h('span', { class: 'bar-item-text' }, h('b', null, name), h('small', null, note)));
    this.set([
      this.say(lines[Math.floor(Math.random() * lines.length)]!),
      h(
        'div',
        { class: 'bar-items' },
        item('order', '🎩', 'おまかせ注文', `気分に合わせて ${yenStr(BAR.price)}`, () => this.menu()),
        item('craft', '🍸', '自分で作る', `あなただけの一杯を ${yenStr(BAR.price)}`, () => this.craft()),
        item('rec', '✨', 'おすすめ作品', 'バーテンダーの見立てで', () => this.works('rec', 'こちらなど、いかがでしょう。')),
        item('show', '🖼️', '作品を見る', '飾り棚のカクテル', () => this.works('show', '世界中のお客様がお作りになった、自慢の棚でございます。')),
        item('board', '🏆', 'ランキング', '得点・週間・月間・制作者', () => this.works('board')),
        item('inv', '🎒', 'インベントリ', '自分の作品（飲むのは無料）', () => this.works('inv')),
      ),
      left > 0
        ? h('div', { class: 'bar-foot' }, h('span', null, `グラスに あと${left}口 残っています`), h('button', { class: 'btn', 'data-bar-return': '', onclick: () => void this.giveBack() }, 'グラスを返す'))
        : h('p', { class: 'note bar-foot' }, 'グラスは3口。飲んだ量と強さに比例して酔いが回り、飲みすぎると倒れます。'),
    ], false);
  }

  /** 作品の画面 */
  private works(kind: WorksView, line?: string, first?: BarShowItem): void {
    this.set([line ? this.say(line) : null], true);
    this.pane = new WorksPane(kind, {
      root: this.o.root,
      ask: (v) => this.o.ask(v),
      photo: (look, w) => this.o.photo(look, w),
      tick: () => this.o.sfx('tick'),
      drop: (id) => this.o.send({ k: 'drop', id }),
      bar: { why: (w) => this.why(w.me ? 0 : BAR.price), drink: (w) => void this.drinkWork(w) },
      first: first?.w,
    });
    this.body.append(this.pane.el);
  }

  /** 「もう一杯作る」から開いたとき */
  openCraft(): void {
    this.craft();
  }

  /** 自分で作る: 始める前の確かめ */
  private craft(): void {
    const why = this.why(BAR.price);
    this.set([
      this.say('カウンターの内側へどうぞ。棚の酒も道具も、ご自由にお使いください。'),
      h('ol', { class: 'bar-steps' }, ['材料と作り方', '注ぐ', '混ぜる', 'グラスと氷', '飾り', '提供'].map((x) => h('li', null, x))),
      h('ul', { class: 'bar-notes' },
        h('li', null, '制作は 2〜3 分。組み合わせ・分量・手つき・見た目を 100 点満点で採点し、名前が付きます'),
        h('li', null, '出来た作品はインベントリに残り、何度でも無料で飲めます'),
        h('li', null, '途中でやめると、代金は戻りません（通信が切れたときは、10 分以内なら続きから）')),
      h('div', { class: 'bar-foot' }, h('span', null, why), h('button', { class: 'btn primary', type: 'button', disabled: !!why, 'data-bar-craft': '', onclick: () => void this.startCraft() }, `作り始める ${yenStr(BAR.price)}`)),
    ], true);
  }

  private async startCraft(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.set([this.say('かしこまりました。ただいま、ご用意いたします。'), h('div', { class: 'bar-mixing' }, h('span', { class: 'bar-shaker' }, '🍸'), h('span', null, '道具を並べています'))], false);
    const r = await this.o.send({ k: 'craft' });
    this.busy = false;
    if (this.closed) return;
    if (!r.ok || !r.bar?.craft) {
      this.craft();
      this.body.prepend(h('p', { class: 'bar-error', role: 'alert', 'data-bar-error': '' }, r.reason ?? '始められませんでした'));
      return;
    }
    this.o.sfx('cash');
    const v = r.bar.craft;
    this.close();
    this.o.onCraft(v);
  }

  /** 注文の画面 */
  private menu(): void {
    const why = this.why(BAR.price);
    const btn = (mood: BarMood | null, icon: string, name: string, note: string) =>
      h(
        'button',
        { class: 'bar-mood', type: 'button', disabled: !!why, title: why, 'data-bar-order': mood ?? 'any', onclick: () => void this.order(mood) },
        h('span', { class: 'bar-mood-icon' }, icon),
        h('span', { class: 'bar-mood-name' }, name),
        h('small', null, note),
      );
    this.set([
      this.say('かしこまりました。どのようなご気分で？'),
      h('div', { class: 'bar-title' }, h('b', null, 'おまかせ注文'), h('span', null, `1杯 ${yenStr(BAR.price)}`)),
      h('div', { class: 'bar-moods' }, btn(null, '🎩', '何でも', 'バーテンダーの見立てで'), ...(Object.keys(BAR_MOODS) as BarMood[]).map((m) => btn(m, BAR_MOODS[m].icon, BAR_MOODS[m].name, BAR_MOODS[m].note))),
      why ? h('p', { class: 'note bar-foot' }, why) : null,
    ], true);
  }

  private async giveBack(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    await this.o.send({ k: 'put' });
    this.busy = false;
    this.o.sfx('glass');
    if (!this.closed) this.home();
  }

  /** 作品を飲む・頼む */
  private async drinkWork(w: BarWork): Promise<void> {
    await this.make(w.me ? { k: 'taste', id: w.id } : { k: 'buy', id: w.id }, w.me ? 'あなたの作品でございますね。そのままの味で、お作りいたします。' : `「${w.name}」でございますね。かしこまりました。`, () => this.home(), !w.me);
    if (!w.me && this.lastOk) this.o.onBuy(w);
  }
  private lastOk = false;

  private async order(mood: BarMood | null): Promise<void> {
    await this.make({ k: 'order', mood }, mood === 'strong' ? 'かしこまりました。……お強いのをお作りいたします。' : 'かしこまりました。少々お待ちくださいませ。', () => this.menu(), true);
  }

  /** 頼む → 作る（シェイカーの音）→ 出す。断られたら fail の画面に理由を出す */
  private async make(op: BarOp, line: string, fail: () => void, paid: boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.lastOk = false;
    const from = performance.now();
    this.set([this.say(line), h('div', { class: 'bar-mixing', 'data-bar-mixing': '' }, h('span', { class: 'bar-shaker' }, '🍸'), h('span', null, 'お作りしています'))], false);
    const r = await this.o.send(op);
    if (!r.ok || !r.bar?.drink) {
      this.busy = false;
      if (this.closed) return;
      fail();
      this.body.prepend(h('p', { class: 'bar-error', role: 'alert', 'data-bar-error': '' }, r.reason ?? '注文できませんでした'));
      return;
    }
    this.lastOk = true;
    if (paid) this.o.sfx('cash');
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
    const pic = this.o.photo(d.look, 360);
    if (pic) pic.className = 'bar-photo';
    this.set([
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
    ], false);
  }
}
