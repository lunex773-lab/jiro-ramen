// 自分で作るカクテルの画面（docs/BAR_PLAN.md 2 回目 2026-12-24）: バーテンダーの一人称で、材料 → 注ぐ → 混ぜる → グラス → 氷 → 飾り → 提供。
// 3D は craft-stage、記録の計算は craft-logic と core の bar-craft。ここは工程の進行・操作・説明を受け持つ。
// 端末が送るのは「いつ押して、いつ離したか」だけ。点と作品はサーバーが決める（工程が済むたびに 1 回送る）。
// 操作は指・マウス・キーボード（スペースで押す）。スマホは横でも縦でも遊べる

import {
  BAR_CAT_NAME,
  BAR_GARNISHES,
  BAR_GLASSES,
  BAR_ICES,
  BAR_TECH_NAME,
  barAffinity,
  barGarnish,
  barGlass,
  barLiquid,
  barMix,
  chillTarget,
  CRAFT,
  decoAngle,
  encodeLook,
  mixTarget,
  nextStage,
  pouredMl,
  pouredParts,
  pourRate,
  rimTarget,
  servePower,
  serveTarget,
  workRank,
  type BarLiquidCat,
  type BarLook,
  type BarRes,
  type BarTech,
  type BarWork,
  type CraftStage as StageId,
  type CraftStep,
  type CraftView,
} from '@jiro/core';
import type { SfxId } from '../audio/casino-synth';
import { toView, viewRect } from '../game/orientation';
import { confirmDialog, h, replace } from '../ui/dom';
import { beatFeel, BeatRec, countUp, firstMl, gridFor, HoldRec, MIX_NAME, nudgeMl, SHELF_CATS, shelfOf, soFar, STAGE_NAME, stageList, suggestTech, SwingReader, TurnReader } from './craft-logic';
import type { CraftStage, Rect } from './craft-stage';
import { rankBadge, scoreBars, scoreText } from './work-view';

export interface CraftAnswer {
  ok: boolean;
  reason?: string;
  bar?: BarRes;
}

export interface CraftOps {
  send(st: CraftStep): Promise<CraftAnswer>;
  quit(): Promise<CraftAnswer>;
  /** 出来た作品を飲む（無料） */
  taste(id: string): Promise<CraftAnswer>;
  photo(look: string, w: number): HTMLCanvasElement | null;
  garnish(id: string, w: number): HTMLCanvasElement | null;
  sfx(id: SfxId, gain?: number): void;
  root: HTMLElement;
}

/** いまの工程で「押す・離す・動かす」が何をするか */
interface Act {
  down(e?: PointerEvent): void;
  up(e?: PointerEvent): void;
  move?(e: PointerEvent): void;
}

const FLAVOR_NAME = ['甘み', '酸味', '苦み', '果実', '草花', 'こく', '香ばしさ', '清涼感'];
const TECH_NOTE: Record<BarTech, string> = { shake: '果汁・乳・卵に', stir: '酒だけの一杯に', build: 'グラスで直接', blend: '氷ごと砕く' };
const BOARD_NAME = { all: '世界最高得点', week: '週間', month: '月間', made: '制作数', maker: '制作者' } as const;

/** 棚の札の名前（リキュールの棚では「〜リキュール」を省く） */
export const shelfName = (name: string): string => name.replace(/(の)?(リキュール|果汁|シロップ)$/, '') || name;

export class CraftUi {
  readonly el: HTMLElement;
  private view: HTMLElement;
  private panel: HTMLElement;
  private dots: HTMLElement;
  private title: HTMLElement;
  private clock: HTMLElement;
  private quitBtn: HTMLButtonElement;
  private seed: number;
  private steps: CraftStep[];
  private stageId: StageId | null = 'mat';
  private act: Act | null = null;
  private pressed = false;
  private pointer: number | null = null;
  private tickFn: ((now: number) => void) | null = null;
  private busy = false;
  private closed = false;
  private over = false;
  private deadline: number;
  private watch: ResizeObserver;
  private relayout: (() => void) | null = null;
  private loopAt = 0;
  private lastRect = '';

  // 材料の工程
  private cat: BarLiquidCat = 'base';
  private parts: [string, number][] = [];
  private tech: BarTech | null = null;

  constructor(
    readonly stage: CraftStage,
    v: CraftView,
    private o: CraftOps,
    private onClose: (again: boolean) => void,
  ) {
    this.seed = v.seed;
    this.steps = [...v.steps];
    this.deadline = performance.now() + v.left;
    this.view = h('div', { class: 'craft-view', 'data-craft-view': '' });
    this.panel = h('div', { class: 'craft-panel', 'data-craft-panel': '' });
    this.dots = h('ol', { class: 'craft-dots', 'aria-label': '工程' });
    this.title = h('b', { class: 'craft-title' });
    this.clock = h('span', { class: 'craft-clock', hidden: true, 'data-craft-clock': '' });
    this.quitBtn = h('button', { class: 'craft-quit', type: 'button', 'data-craft-quit': '', onclick: () => void this.askQuit() }, 'やめる') as HTMLButtonElement;
    this.el = h('div', { class: 'craft', 'data-craft': '' }, h('div', { class: 'craft-head' }, this.title, this.dots, this.clock, this.quitBtn), this.view, this.panel);
    this.view.addEventListener('pointerdown', (e) => this.onDown(e));
    this.view.addEventListener('pointermove', (e) => this.act?.move?.(e));
    for (const ev of ['pointerup', 'pointercancel'] as const) this.view.addEventListener(ev, (e) => this.onUp(e));
    // 長押しの文字の選択・メニューを出さない
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.key, true);
    window.addEventListener('keyup', this.key, true);
    window.addEventListener('blur', this.blur);
    this.watch = new ResizeObserver(() => this.layout());
    this.watch.observe(this.view);
    this.resume();
  }

  /** 画面を閉じる（制作の回は、そのまま） */
  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    window.removeEventListener('keydown', this.key, true);
    window.removeEventListener('keyup', this.key, true);
    window.removeEventListener('blur', this.blur);
    this.watch.disconnect();
    this.el.remove();
    this.stage.dispose();
  }

  private close(again = false): void {
    if (this.closed) return;
    this.dispose();
    this.onClose(again);
  }

  private async askQuit(): Promise<void> {
    if (this.over) return this.close();
    if (this.busy) return;
    this.release();
    const ok = await confirmDialog(this.o.root, '制作をやめますか？', '途中のカクテルは捨てられます。代金の 3 万円は戻りません。', 'やめる', true, '続ける');
    if (!ok || this.closed || this.over) return;
    await this.o.quit();
    this.close();
  }

  // ───────────────────────── 操作 ─────────────────────────

  private onDown(e: PointerEvent): void {
    if (!this.act || this.pointer !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    this.pointer = e.pointerId;
    try {
      this.view.setPointerCapture(e.pointerId);
    } catch {
      // 指がもう離れている
    }
    this.press(e);
  }
  private onUp(e: PointerEvent): void {
    if (this.pointer !== e.pointerId) return;
    this.pointer = null;
    this.release(e);
  }
  private press(e?: PointerEvent): void {
    if (this.pressed || !this.act) return;
    this.pressed = true;
    this.act.down(e);
  }
  private release(e?: PointerEvent): void {
    if (!this.pressed) return;
    this.pressed = false;
    this.act?.up(e);
  }
  private blur = () => this.release();
  private key = (e: KeyboardEvent) => {
    if (e.code !== 'Space' || !this.act || (e.target instanceof HTMLInputElement)) return;
    // 確認の窓が開いている間は、窓のボタンのもの
    if (this.o.root.querySelector(':scope > .modal-overlay')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'keyup') this.release();
    else if (!e.repeat) this.press();
  };

  private setAct(a: Act | null): void {
    this.release();
    this.pointer = null;
    this.act = a;
    this.view.classList.toggle('live', !!a);
  }

  /** 押している間はたらく大きなボタン（画面の絵を押しても同じ） */
  private holdBtn(label: string, id: string): HTMLButtonElement {
    const b = h('button', { class: 'craft-hold', type: 'button', 'data-craft-hold': id }, label) as HTMLButtonElement;
    b.addEventListener('pointerdown', (e) => {
      if (b.disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      try {
        b.setPointerCapture(e.pointerId);
      } catch {
        // 指がもう離れている
      }
      this.press();
    });
    for (const ev of ['pointerup', 'pointercancel'] as const) b.addEventListener(ev, () => this.release());
    return b;
  }

  // ───────────────────────── 進行 ─────────────────────────

  /** 済んだ工程から、続きを始める（はじめは材料から） */
  private resume(): void {
    const s = soFar(this.steps);
    this.stageId = nextStage(this.steps);
    if (this.steps.length > 0) {
      this.parts = s.parts.map(([id, ml]) => [id, ml]);
      this.tech = s.tech;
      this.stage.setPot(s.tech);
      if (s.glass) this.stage.setGlass(s.glass);
      if (s.holds.length > 0) {
        const poured = this.poured();
        if (s.tech === 'build') this.stage.setDrink(this.lookOf(poured), this.fillOf(poured));
        else this.stage.setLayers(poured.map(([id, ml]) => ({ color: barLiquid(id)?.color ?? '#fff', share: this.share(ml) })), this.mixColor());
      }
    }
    this.enter(true);
  }

  private get so() {
    return soFar(this.steps);
  }
  private poured(): [string, number][] {
    const s = this.so;
    return pouredParts({ seed: this.seed, parts: s.parts, holds: s.holds }).filter(([, ml]) => ml > 0);
  }
  /** 材料 1 つの、器の中での厚み */
  private share(ml: number): number {
    return (ml / Math.max(170, this.so.parts.reduce((s, [, v]) => s + v, 0) * 1.2)) * 0.8;
  }
  private mixColor(): string {
    const s = this.so;
    return barMix(this.poured(), s.tech, 'none').color;
  }
  private lookOf(parts: readonly (readonly [string, number])[], glass = this.so.glass ?? 'rocks', ice = this.so.ice): BarLook {
    const m = barMix(parts, this.so.tech, ice);
    return { glass, color: m.color, cloud: m.cloud, ice, garnish: [], fizz: m.fizz };
  }
  private fillOf(parts: readonly (readonly [string, number])[], glass = this.so.glass ?? 'rocks', ice = this.so.ice): number {
    return barMix(parts, this.so.tech, ice).ml / (barGlass(glass)?.ml ?? 200);
  }

  /** 工程が済んだ: サーバーへ送り、受け取られたら次へ */
  private async finish(st: CraftStep, then?: () => void): Promise<void> {
    if (this.busy || this.closed) return;
    this.busy = true;
    this.setAct(null);
    this.tickFn = null;
    this.el.classList.add('sending');
    const r = await this.o.send(st);
    if (this.closed) return;
    this.busy = false;
    this.el.classList.remove('sending');
    // 答えだけが届かなかったとき: 送り直すと「順番が違う」になる = もう受け取られている
    if (!r.ok && !(r.reason === '工程の順番が違います' && st.s !== 'serve')) return this.failed(st, r.reason ?? 'うまく伝わりませんでした', then);
    this.steps.push(st);
    this.stageId = nextStage(this.steps);
    if (r.bar?.work) return this.result(r.bar);
    then?.();
    if (this.stageId) this.enter(false);
  }

  private failed(st: CraftStep, why: string, then?: () => void): void {
    const ended = /終わり/.test(why) || /お返しします/.test(why);
    if (ended) this.over = true;
    this.paint(ended ? '制作は終わりました' : 'つながりませんでした', why, [
      ended
        ? h('button', { class: 'craft-go', type: 'button', 'data-craft-close': '', onclick: () => this.close() }, '閉じる')
        : h('button', { class: 'craft-go', type: 'button', 'data-craft-retry': '', onclick: () => void this.finish(st, then) }, 'もう一度送る'),
    ]);
  }

  private enter(instant: boolean): void {
    const st = this.stageId;
    if (!st) return;
    this.el.dataset.craft = st;
    this.setAct(null);
    this.tickFn = null;
    this.relayout = null;
    this.loopAt = 0;
    replace(this.view, []);
    this.header();
    if (st === 'mat') this.mat(instant);
    else if (st === 'pour') this.pour(instant);
    else if (st === 'mix') this.mix(instant);
    else if (st === 'glass') this.glass(instant);
    else if (st === 'ice') this.ice(instant);
    else if (st === 'deco') this.deco(instant);
    else this.serve(instant);
    this.layout(true);
  }

  private header(): void {
    const s = this.so;
    const list = this.steps.length > 0 ? stageList(s.tech, s.parts) : stageList(this.tech ?? 'shake', this.parts);
    const at = this.stageId ? list.indexOf(this.stageId) : list.length;
    const name = (x: StageId) => (x === 'mix' ? MIX_NAME[this.steps.length > 0 ? s.tech : (this.tech ?? 'shake')] : STAGE_NAME[x]);
    this.title.textContent = this.stageId ? `${at + 1}/${list.length} ${name(this.stageId)}` : '出来上がり';
    replace(this.dots, list.map((x, i) => h('li', { class: i < at ? 'done' : i === at ? 'now' : '', title: name(x) })));
  }

  /** 右（縦画面では下）の板: 見出し・説明・中身 */
  private paint(head: string, note: string | null, body: (HTMLElement | null)[], foot: (HTMLElement | null)[] = []): void {
    replace(this.panel, [
      h('div', { class: 'craft-body' }, h('b', { class: 'craft-h' }, head), note ? h('p', { class: 'craft-note' }, note) : null, ...body),
      foot.length > 0 ? h('div', { class: 'craft-foot' }, ...foot) : null,
    ]);
  }

  private go(label: string, act: () => void, id = 'next'): HTMLButtonElement {
    return h('button', { class: 'craft-go', type: 'button', 'data-craft-go': id, onclick: () => !this.busy && act() }, label) as HTMLButtonElement;
  }

  // ───────────────────────── 1 材料と技法 ─────────────────────────

  private mat(instant: boolean): void {
    const tabs = h('div', { class: 'craft-tabs', role: 'tablist' });
    const grid = h('div', { class: 'craft-shelf', 'data-craft-shelf': '' });
    replace(this.view, [tabs, grid]);
    this.stage.go('shelf', instant);
    const total = () => this.parts.reduce((s, [, ml]) => s + ml, 0);

    const shelf = () => {
      const ids = shelfOf(this.cat);
      const r = this.rectOf(grid);
      const g = gridFor(ids.length, r.w, r.h);
      grid.style.gridTemplateColumns = `repeat(${g.cols}, 1fr)`;
      grid.style.gridTemplateRows = `repeat(${g.rows}, 1fr)`;
      this.stage.setShelf('bottle', ids, g, r);
      replace(grid, ids.map((id) => {
        const l = barLiquid(id)!;
        const on = this.parts.some(([p]) => p === id);
        return h('button', { class: `craft-cell${on ? ' on' : ''}`, type: 'button', 'aria-pressed': on ? 'true' : 'false', 'data-craft-liquid': id, 'aria-label': l.name, onclick: () => pick(id) }, h('span', null, shelfName(l.name)), l.abv > 0 ? h('small', null, `${Math.round(l.abv * 100)}度`) : null);
      }));
      this.stage.setPicked(new Set(this.parts.map(([p]) => p)));
      replace(tabs, SHELF_CATS.map((c) => h('button', { class: `craft-tab${c === this.cat ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': c === this.cat ? 'true' : 'false', 'data-craft-cat': c, onclick: () => {
        if (c === this.cat) return;
        this.cat = c;
        this.o.sfx('uiTick');
        shelf();
      } }, BAR_CAT_NAME[c])));
    };
    const pick = (id: string) => {
      const i = this.parts.findIndex(([p]) => p === id);
      if (i >= 0) {
        this.parts.splice(i, 1);
        this.o.sfx('cup');
      } else {
        if (this.parts.length >= CRAFT.maxParts) return void this.hint(`材料は ${CRAFT.maxParts} 種類までです`);
        const ml = Math.min(firstMl(id), CRAFT.maxTotal - total());
        if (ml < CRAFT.minMl) return void this.hint(`合計は ${CRAFT.maxTotal}ml までです`);
        this.parts.push([id, ml]);
        this.o.sfx('glass');
      }
      sync();
    };
    const sync = () => {
      for (const b of grid.querySelectorAll<HTMLElement>('[data-craft-liquid]')) {
        const on = this.parts.some(([p]) => p === b.dataset.craftLiquid);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
      this.stage.setPicked(new Set(this.parts.map(([p]) => p)));
      side();
      this.header();
    };
    const nudge = (id: string, dir: 1 | -1) => {
      const p = this.parts.find(([x]) => x === id);
      if (!p) return;
      p[1] = nudgeMl(id, p[1], dir, total() - p[1]);
      this.o.sfx('uiTick', 0.7);
      side();
    };
    const side = () => {
      const tech = this.tech ?? suggestTech(this.parts);
      const m = this.parts.length > 0 ? barMix(this.parts, tech, 'none') : null;
      const top = Math.max(1, ...(m?.flavor ?? [1]));
      const go = this.go('この材料で作る', () => {
        const t = this.tech ?? suggestTech(this.parts);
        this.tech = t;
        void this.finish({ s: 'mat', tech: t, parts: this.parts.map(([id, ml]) => [id, ml]) }, () => this.stage.setPot(t));
      });
      go.disabled = this.parts.length === 0;
      const techs = m ? h('div', { class: 'craft-techs', role: 'radiogroup', 'aria-label': '作り方' }, (Object.keys(BAR_TECH_NAME) as BarTech[]).map((t) =>
        h('button', { class: t === tech ? 'on' : '', type: 'button', role: 'radio', 'aria-checked': t === tech ? 'true' : 'false', 'data-craft-tech': t, onclick: () => {
          this.tech = t;
          this.o.sfx('uiTick');
          side();
          this.header();
        } }, h('b', null, BAR_TECH_NAME[t]), h('small', null, TECH_NOTE[t])))) : null;
      const scroll = this.panel.querySelector('.craft-body')?.scrollTop ?? 0;
      this.paint(this.parts.length === 0 ? '棚から材料を選ぶ' : 'レシピ', this.parts.length === 0 ? '瓶をタップして、1〜7 種類。組み合わせも量も自由です。' : null, [
        h('div', { class: 'craft-rows' }, this.parts.map(([id, ml]) =>
          h('div', { class: 'craft-row', 'data-craft-part': id },
            h('i', { style: `background:${barLiquid(id)!.color}` }),
            h('span', null, barLiquid(id)!.name),
            h('button', { type: 'button', 'aria-label': `${barLiquid(id)!.name}を減らす`, 'data-craft-minus': id, onclick: () => nudge(id, -1) }, '−'),
            h('b', null, `${ml}`, h('small', null, 'ml')),
            h('button', { type: 'button', 'aria-label': `${barLiquid(id)!.name}を増やす`, 'data-craft-plus': id, onclick: () => nudge(id, 1) }, '＋'),
            h('button', { class: 'x', type: 'button', 'aria-label': `${barLiquid(id)!.name}を外す`, onclick: () => pick(id) }, '✕')))),
        m ? h('p', { class: 'craft-say' }, this.advice()) : null,
        m ? h('div', { class: 'craft-sum' }, h('span', null, `合計 ${total()}ml`), h('span', null, `${(m.abv * 100).toFixed(0)}度`)) : null,
        m ? h('div', { class: 'craft-flavor' }, m.flavor.map((v, i) => h('span', { title: FLAVOR_NAME[i]! }, h('i', { style: `height:${Math.round((v / top) * 100)}%` }), h('small', null, FLAVOR_NAME[i]!)))) : null,
      ], [techs, go]);
      const body = this.panel.querySelector('.craft-body');
      if (body) body.scrollTop = scroll;
    };
    this.relayout = shelf;
    side();
  }

  /** 材料の相性のひとこと */
  private advice(): string {
    const p = this.parts;
    if (p.length < 2) return '相性のよい材料を、もう 1 つ合わせてみましょう';
    let worst = { v: 1, a: '', b: '' };
    let sum = 0;
    let n = 0;
    for (let i = 0; i < p.length; i++)
      for (let j = i + 1; j < p.length; j++) {
        const v = barAffinity(p[i]![0], p[j]![0]);
        sum += v;
        n++;
        if (v < worst.v) worst = { v, a: p[i]![0], b: p[j]![0] };
      }
    const nm = (id: string) => barLiquid(id)?.name ?? '';
    if (worst.v < -0.2) return `${nm(worst.a)}と${nm(worst.b)}は、けんかしそうです`;
    const avg = sum / n;
    return avg > 0.72 ? 'これは、とてもよい取り合わせです' : avg > 0.5 ? 'まとまりのある取り合わせです' : 'まとまりが、もう少し欲しいところです';
  }

  // ───────────────────────── 2 注ぐ ─────────────────────────

  private pour(instant: boolean): void {
    const s = this.so;
    const holds: number[][] = [];
    let i = 0;
    let rec = new HoldRec();
    let dumping = false;
    this.stage.setRow(s.parts.map(([id]) => id));
    if (s.tech === 'build') this.stage.setDrink({ ...this.lookOf([['soda', 1]]), color: '#e8f2f4', fizz: false }, 0);
    this.stage.takeBottle(s.parts[0]![0]);
    this.stage.go('pour', instant);

    const hold = this.holdBtn('押している間 注ぐ', 'pour');
    const next = this.go('次の材料へ', () => commit());
    const left = h('small', { class: 'craft-left' });
    const rows = h('div', { class: 'craft-rows pour' });
    const paintRows = () =>
      replace(rows, s.parts.map(([id, ml], k) => {
        const got = holds[k] ? pouredMl(this.seed, k, ml, holds[k]!) : null;
        const off = got === null ? 0 : Math.abs(got - ml) / ml;
        return h('div', { class: `craft-row${k === i ? ' now' : ''}${got !== null ? ' done' : ''}`, 'data-craft-part': id }, h('i', { style: `background:${barLiquid(id)!.color}` }), h('span', null, barLiquid(id)!.name), h('b', null, got === null ? `${ml}` : got.toFixed(1), h('small', null, 'ml')), got === null ? null : h('em', { class: off <= 0.03 ? 'a' : off <= 0.1 ? 'b' : 'c' }, off <= 0.03 ? '◎' : off <= 0.1 ? '○' : '△'));
      }));
    const paint = () => {
      paintRows();
      const [id, ml] = s.parts[i]!;
      this.paint(`${barLiquid(id)!.name} を ${ml}ml`, '金の線で止めます。離しても、少し垂れます。', [rows, left], [hold, next]);
      // 材料が多いときも、いま注ぐ行が見えるように
      const body = this.panel.querySelector<HTMLElement>('.craft-body');
      const row = rows.children[i] as HTMLElement | undefined;
      if (body && row && i > 0) body.scrollTop = Math.max(0, row.offsetTop + row.offsetHeight - body.offsetTop - body.clientHeight + 8);
    };
    const commit = () => {
      if (rec.down || rec.count === 0 || dumping) return;
      dumping = true;
      this.setAct(null);
      const [id, ml] = s.parts[i]!;
      holds.push([...rec.t]);
      const got = pouredMl(this.seed, i, ml, rec.t);
      paintRows();
      next.disabled = hold.disabled = true;
      const so = s.parts.slice(0, i + 1).map(([p, q], k) => [p, pouredMl(this.seed, k, q, holds[k]!)] as [string, number]);
      const l = barLiquid(id)!;
      this.o.sfx('pour', 0.9);
      this.stage.dump({ color: l.color, share: this.share(got) }, s.tech === 'build' ? { look: this.lookOf(so), fill: this.fillOf(so) } : null, () => {
        if (this.closed) return;
        dumping = false;
        i++;
        rec = new HoldRec();
        if (i >= s.parts.length) return void this.finish({ s: 'pour', h: holds }, () => s.tech !== 'build' && this.stage.setMixColor(this.mixColor()));
        this.stage.takeBottle(s.parts[i]![0]);
        this.o.sfx('brCork', 0.8);
        arm();
        paint();
      });
    };
    const arm = () =>
      this.setAct({
        down: () => {
          if (!rec.press(performance.now())) this.hint('注ぎ足しは 4 回までです');
        },
        up: () => void rec.release(performance.now()),
      });
    this.tickFn = (now) => {
      if (dumping || i >= s.parts.length) return;
      const [, ml] = s.parts[i]!;
      const p = rec.pour(now);
      this.stage.setPour(p.tilt, (p.amount * pourRate(this.seed, i, ml)) / ml);
      this.loop(p.tilt > 0.1, 'pour', 820, now);
      const still = !rec.down && p.tilt === 0;
      next.disabled = this.busy || rec.count === 0 || !still;
      hold.disabled = !rec.open;
      hold.classList.toggle('on', rec.down);
      const t = rec.count === 0 ? '' : `注ぎ足し あと ${CRAFT.maxHolds - rec.count} 回`;
      if (left.textContent !== t) left.textContent = t;
    };
    this.o.sfx('brCork', 0.8);
    arm();
    paint();
  }

  // ───────────────────────── 3 混ぜる ─────────────────────────

  private mix(instant: boolean): void {
    const s = this.so;
    const parts = s.parts;
    const want = mixTarget(this.seed, s.tech, parts);
    this.stage.go(s.tech, instant);
    const bar = h('i');
    const gauge = h('div', { class: 'craft-gauge', 'data-craft-gauge': '' }, h('u', { style: 'left:72.5%;width:10%' }), bar);
    // 目盛りの右の端は、ちょうどよい長さの 1.3 倍
    const at = (sec: number) => Math.min(1, sec / (want.sec * 1.3));
    const show = (sec: number) => {
      bar.style.width = `${(at(sec) * 100).toFixed(1)}%`;
      this.stage.setMixed(sec / want.sec);
    };
    if (s.tech === 'blend') return this.blend(want.sec, gauge, show);

    const rec = new BeatRec();
    const swing = new SwingReader();
    const turn = new TurnReader();
    const feel = h('b', { class: 'craft-feel', 'data-craft-feel': '' });
    const ring = h('div', { class: 'craft-ring', 'data-beat': String(Math.round(want.beat)), 'aria-hidden': 'true' }, h('i'), h('b'));
    replace(this.view, [ring]);
    const inner = ring.firstElementChild as HTMLElement;
    const verb = s.tech === 'shake' ? '振る' : s.tech === 'stir' ? '回す' : '持ち上げる';
    const btn = h('button', { class: 'craft-hold', type: 'button', 'data-craft-hold': 'beat' }, `${verb}（タップで 1 回）`) as HTMLButtonElement;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      beat();
    });
    // キーボードで選んで押したとき（マウス・指は上の pointerdown で数えた）
    btn.addEventListener('click', (e) => e.detail === 0 && beat());
    const stop = this.go('ここで止める', () => end());
    let ended = false;
    const end = () => {
      if (ended || rec.b.length < 2) return;
      ended = true;
      void this.finish({ s: 'mix', b: [...rec.b] });
    };
    const beat = () => {
      if (ended || this.busy) return;
      const now = performance.now();
      const gap = rec.since(now);
      if (!rec.beat(now)) return;
      this.stage.beat();
      this.o.sfx(s.tech === 'shake' ? 'brJolt' : 'brStir', s.tech === 'build' ? 0.8 : 1);
      if (rec.b.length > 1) {
        const f = beatFeel(gap, want.beat);
        feel.dataset.feel = f;
        feel.textContent = f === 'good' ? 'ぴったり' : f === 'ok' ? 'よい調子' : f === 'early' ? '少し早い' : '少し遅い';
      }
      show(rec.sec);
    };
    this.setAct({
      down: (e) => {
        if (e) swing.start(toView(e.clientX, e.clientY).y), turn.start();
        beat();
      },
      up: () => undefined,
      move: (e) => {
        if (!this.pressed) return;
        const p = toView(e.clientX, e.clientY);
        const r = viewRect(this.view);
        if (s.tech === 'stir') {
          if (turn.move(p.x - r.left - r.width / 2, p.y - r.top - r.height / 2)) beat();
        } else if (swing.move(p.y)) beat();
      },
    });
    const idle = Math.max(1600, want.beat * 1.9);
    this.tickFn = (now) => {
      const since = rec.since(now);
      // 縮む輪が金の輪に重なったときに、次の 1 回
      const k = rec.b.length === 0 ? 1 : Math.min(1.25, since / want.beat);
      inner.style.transform = `scale(${(1.9 - 0.9 * k).toFixed(3)})`;
      ring.classList.toggle('hit', rec.b.length > 0 && Math.abs(k - 1) < 0.1);
      stop.disabled = this.busy || rec.b.length < 2;
      if (!ended && rec.sec >= 2.5 && since > idle) end();
    };
    const how = s.tech === 'shake' ? '指を上下に振るか、タップ。' : s.tech === 'stir' ? '指で円を描くか、タップ。' : '指を上下に動かすか、タップ。';
    this.paint(s.tech === 'build' ? '軽く混ぜる' : `${MIX_NAME[s.tech]}する`, `${how}縮む輪が金の輪に重なる間合いで。帯が金の所に来たら止めます。`, [feel, gauge], [btn, stop]);
    show(0);
  }

  private blend(sec: number, gauge: HTMLElement, show: (s: number) => void): void {
    let from = 0;
    let done = false;
    const hold = this.holdBtn('押している間 回す', 'blend');
    this.setAct({
      down: () => {
        if (done) return;
        from = performance.now();
        this.loopAt = 0;
        this.stage.setSpin(true);
      },
      up: () => {
        if (done || from === 0) return;
        const len = Math.round(performance.now() - from);
        this.stage.setSpin(false);
        from = 0;
        if (len < 500) {
          show(0);
          this.hint('押し続けて、なめらかになるまで回します');
          return;
        }
        done = true;
        void this.finish({ s: 'mix', b: [0, len] });
      },
    });
    this.tickFn = (now) => {
      hold.classList.toggle('on', from > 0);
      if (from === 0) return;
      this.loop(true, 'brBlend', 960, now);
      show((now - from) / 1000);
      if (now - from > sec * 3000) this.release();
    };
    this.paint('ミキサーで回す', '押し続けて、帯が金の所に来たら離します。やり直しはできません。', [gauge], [hold]);
    show(0);
  }

  // ───────────────────────── 4 グラス ─────────────────────────

  private glass(instant: boolean): void {
    const s = this.so;
    const ids = BAR_GLASSES.map((g) => g.id);
    const build = s.tech === 'build';
    const ml = build ? s.parts.reduce((a, [, v]) => a + v, 0) : barMix(this.poured(), s.tech, 'none').ml;
    let sel: string | null = null;
    const grid = h('div', { class: 'craft-shelf', 'data-craft-shelf': '' });
    replace(this.view, [grid]);
    this.stage.setPicked(new Set());
    this.stage.go('shelf', instant);
    const cells = () => {
      const r = this.rectOf(grid);
      const g = gridFor(ids.length, r.w, r.h, 0.8);
      grid.style.gridTemplateColumns = `repeat(${g.cols}, 1fr)`;
      grid.style.gridTemplateRows = `repeat(${g.rows}, 1fr)`;
      this.stage.setShelf('glass', ids, g, r);
      replace(grid, BAR_GLASSES.map((x) => h('button', { class: `craft-cell${sel === x.id ? ' on' : ''}`, type: 'button', 'aria-pressed': sel === x.id ? 'true' : 'false', 'data-craft-glass': x.id, onclick: () => {
        sel = x.id;
        this.o.sfx('glass');
        this.stage.setPicked(new Set([x.id]));
        for (const b of grid.querySelectorAll<HTMLElement>('.craft-cell')) b.classList.toggle('on', b.dataset.craftGlass === sel);
        side();
      } }, h('span', null, x.name), h('small', null, `${x.ml}ml`))));
    };
    const side = () => {
      const g = sel ? barGlass(sel) : null;
      const k = g ? ml / g.ml : 0;
      const go = this.go('このグラスにする', () => sel && void this.finish({ s: 'glass', glass: sel }, () => this.stage.setGlass(sel!)));
      go.disabled = !g;
      this.paint(g ? g.name : 'グラスを選ぶ', g ? null : '一杯の量と、作りに似合う形を。', [
        h('div', { class: 'craft-sum' }, h('span', null, `中身 ${Math.round(ml)}ml`), g ? h('span', null, `容量 ${g.ml}ml`) : null),
        g ? h('div', { class: 'craft-gauge fill' }, h('i', { style: `width:${Math.min(100, k * 100).toFixed(0)}%` })) : null,
        g ? h('p', { class: 'craft-say' }, k > 1 ? 'このままでは、あふれてしまいます' : k > 0.92 ? '氷を入れると、あふれそうです' : k < 0.3 ? '少し、さびしい量に見えそうです' : 'ちょうどよく収まります') : null,
      ], [go]);
    };
    this.relayout = cells;
    side();
  }

  // ───────────────────────── 5 氷と冷やし ─────────────────────────

  private ice(instant: boolean): void {
    const s = this.so;
    const want = chillTarget(this.seed);
    const rec = new HoldRec(99);
    let sel = 'none';
    let shown = false;
    const empty = (ice: string): BarLook => ({ glass: s.glass ?? 'rocks', color: '#e8f2f4', cloud: 0, ice, garnish: [], fizz: false });
    this.stage.setGlass(s.glass ?? 'rocks');
    this.stage.setDrink(empty('none'), 0);
    this.stage.go('ice', instant);
    const hold = this.holdBtn('押している間 冷気を当てる', 'chill');
    const go = this.go('これでよし', () => {
      if (rec.down) return;
      void this.finish({ s: 'ice', ice: sel, chill: Math.min(20_000, rec.total(performance.now())) });
    });
    const pics = h('div', { class: 'craft-ices', role: 'radiogroup', 'aria-label': '氷' }, BAR_ICES.map((x) => {
      const pic = this.o.photo(encodeLook({ ...empty(x.id), glass: 'rocks' }), 96);
      return h('button', { type: 'button', role: 'radio', 'data-craft-ice': x.id, onclick: () => {
        sel = x.id;
        this.o.sfx('ice');
        this.stage.setDrink(empty(x.id), 0);
        mark();
      } }, pic, h('span', null, x.name));
    }));
    const mark = () => {
      for (const b of pics.querySelectorAll<HTMLElement>('[data-craft-ice]')) {
        const on = b.dataset.craftIce === sel;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }
    };
    this.setAct({ down: () => void rec.press(performance.now()), up: () => void rec.release(performance.now()) });
    this.tickFn = (now) => {
      const k = rec.total(now) / want;
      this.stage.setFrost(k, rec.down);
      this.loop(rec.down, 'brFrost', 760, now);
      hold.classList.toggle('on', rec.down);
      go.disabled = this.busy || rec.down;
      if (k > 1.15 && !shown) {
        shown = true;
        this.hint('冷やしすぎて、霜が水になってきました');
      }
    };
    mark();
    this.paint('氷とグラスの冷やし', '氷を選び、霜が縁の金の輪に届くまで冷気を当てます。', [pics], [hold, go]);
  }

  // ───────────────────────── 6 飾り ─────────────────────────

  private deco(instant: boolean): void {
    const s = this.so;
    const poured = this.poured();
    const done: [string, number, number][] = [];
    let cur: string | null = null;
    let rim: HoldRec | null = null;
    let off = { x: 0, y: 0 };
    let start: { x: number; y: number; at: number; far: boolean } | null = null;
    // カメラが動いている間に選んだもの（止まったら手に取る。早いタップを捨てない）
    let queued: string | null = null;
    const want = rimTarget(this.seed);
    const look = this.lookOf(poured);
    const fill = this.fillOf(poured);
    this.stage.clearDeco();

    const pics = h('div', { class: 'craft-garns' }, BAR_GARNISHES.map((g) => h('button', { type: 'button', 'data-craft-garnish': g.id, onclick: () => take(g.id) }, this.o.garnish(g.id, 88), h('span', null, g.name))));
    const paint = () => {
      for (const b of pics.querySelectorAll<HTMLButtonElement>('button')) {
        const id = b.dataset.craftGarnish!;
        b.classList.toggle('on', (queued ?? cur) === id);
        const used = done.some(([x]) => x === id);
        b.classList.toggle('used', used);
        b.disabled = used || done.length >= CRAFT.maxGarnish || (!!rim && rim.count > 0) || (!!barGarnish(id)?.rim && done.some(([x]) => barGarnish(x)?.rim));
      }
      const g = cur ? barGarnish(cur) : null;
      const end = this.go(done.length === 0 && !cur ? '飾らずに仕上げる' : '飾りを終える', () => {
        this.stage.setMark(null);
        this.stage.carryDeco(null);
        void this.finish({ s: 'deco', g: done });
      }, 'deco');
      end.disabled = !!rim && rim.count > 0;
      if (g?.rim) {
        this.paint(`${g.name}を縁に付ける`, '押し続けてグラスを回し、ちょうど 1 周で止めます。', [], [this.holdBtn('押している間 回す', 'rim'), this.go('これでよし', () => finishRim(), 'rim')]);
        return;
      }
      this.paint(g ? `${g.name}を置く` : '飾りを選ぶ', g ? '絵の上で動かし、光る輪に重ねて離します。' : `${CRAFT.maxGarnish} つまで。飾らなくてもかまいません。`, [pics], [end]);
    };
    const take = (id: string) => {
      if (this.busy) return;
      if (this.stage.moving) {
        queued = id;
        for (const b of pics.querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('on', b.dataset.craftGarnish === id);
        return;
      }
      queued = null;
      cur = id;
      rim = null;
      this.o.sfx('uiTick');
      if (barGarnish(id)?.rim) {
        rim = new HoldRec(99);
        this.stage.carryDeco(null);
        this.stage.setMark(null);
        this.setAct({ down: () => void rim?.press(performance.now()), up: () => void rim?.release(performance.now()) });
      } else {
        this.stage.setMark(decoAngle(this.seed, done.length));
        this.stage.carryDeco(id);
        this.setAct({ down: grab, up: drop, move: drag });
      }
      paint();
    };
    /** 指で触っているときは、指に隠れないように少し上に持つ */
    const lift = (e: PointerEvent) => (e.pointerType === 'mouse' ? 0 : 42);
    const drag = (e: PointerEvent) => {
      if (!cur || (e.pointerType !== 'mouse' && !this.pressed)) return;
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) start.far = true;
      const p = this.toStage(e);
      const r = this.stage.moveCarry(p.x, p.y - lift(e));
      if (r) off = r;
    };
    const grab = (e?: PointerEvent) => {
      if (!e) return;
      start = { x: e.clientX, y: e.clientY, at: performance.now(), far: e.pointerType === 'mouse' };
      drag(e);
    };
    const drop = (e?: PointerEvent) => {
      const st = start;
      start = null;
      if (!e || e.type === 'pointercancel' || !cur || !st) return;
      if (!st.far && performance.now() - st.at < 260) return void this.hint('押したまま動かし、光る輪に重ねて離します');
      // グラスから大きく外れた所では置かない
      if (Math.hypot(off.x, off.y) > 1.6) return void this.hint('光る輪の近くで離してください');
      done.push([cur, Math.round(off.x * 1000), Math.round(off.y * 1000)]);
      this.stage.dropCarry();
      this.stage.setMark(null);
      this.o.sfx('brPlace');
      const d = Math.hypot(off.x, off.y);
      this.hint(d < 0.08 ? 'ぴったり決まりました' : d < 0.25 ? 'きれいに飾れました' : '少しずれました');
      cur = null;
      this.setAct(null);
      paint();
    };
    const finishRim = () => {
      if (!rim || !cur || rim.down || rim.count === 0) return;
      done.push([cur, Math.min(20_000, rim.total(performance.now())), 0]);
      this.o.sfx('brPlace');
      rim = null;
      cur = null;
      this.setAct(null);
      paint();
    };
    this.tickFn = (now) => {
      if (queued && !this.stage.moving) take(queued);
      if (!rim || !cur) return;
      const before = rim.count;
      this.stage.setRim(cur, rim.total(now) / want);
      this.loop(rim.down, 'brRim', 430, now);
      const go = this.panel.querySelector<HTMLButtonElement>('[data-craft-go="rim"]');
      if (go) go.disabled = rim.down || before === 0;
      this.panel.querySelector('[data-craft-hold]')?.classList.toggle('on', rim.down);
    };

    // シェイカーなどから、グラスへ移す
    if (s.tech === 'build') {
      this.stage.setDrink(look, fill);
      this.stage.go('deco', instant);
      paint();
      return;
    }
    if (instant) {
      this.stage.setDrink(look, fill);
      this.stage.go('deco', true);
      paint();
      return;
    }
    this.stage.go('strain');
    this.paint('グラスに注ぐ', fill > 1 ? 'あふれた分はこぼれてしまいます。' : null, []);
    this.o.sfx('pour');
    this.stage.strain(look, fill, () => {
      if (this.closed) return;
      this.stage.go('deco');
      paint();
    });
  }

  /** 画面の点を、3D の画面の画素へ（縦持ちのスマホでは、表示ごと 90° 回っている） */
  private toStage(e: PointerEvent): { x: number; y: number } {
    const r = viewRect(this.el);
    const p = toView(e.clientX, e.clientY);
    return { x: ((p.x - r.left) / Math.max(1, r.width)) * this.el.clientWidth, y: ((p.y - r.top) / Math.max(1, r.height)) * this.el.clientHeight };
  }

  // ───────────────────────── 7 提供 ─────────────────────────

  private serve(instant: boolean): void {
    const poured = this.poured();
    const target = serveTarget(this.seed);
    this.stage.setDrink(this.lookOf(poured), this.fillOf(poured));
    this.stage.setCoaster(target);
    this.stage.go('serve', instant);
    this.stage.setPull(0);
    let from = 0;
    let done = false;
    const power = h('i');
    const gauge = h('div', { class: 'craft-gauge power', 'data-craft-gauge': '', 'data-target': target.toFixed(3) }, h('u', { style: `left:${(target * 100 - 3).toFixed(1)}%;width:6%` }), power);
    const hold = this.holdBtn('押してため、離して出す', 'serve');
    this.setAct({
      down: () => {
        if (!done) from = performance.now();
      },
      up: () => {
        if (done || from === 0) return;
        const ms = Math.min(30_000, Math.round(performance.now() - from));
        from = 0;
        if (ms < 60) return;
        done = true;
        hold.disabled = true;
        const p = servePower(ms);
        power.style.width = `${(p * 100).toFixed(1)}%`;
        this.o.sfx('brSlide');
        this.slid = false;
        this.stage.slide(p, () => {
          this.slid = true;
          this.reveal?.();
        });
        void this.finish({ s: 'serve', hold: ms });
      },
    });
    this.tickFn = (now) => {
      hold.classList.toggle('on', from > 0);
      if (from === 0 || done) return;
      const p = servePower(now - from);
      power.style.width = `${(p * 100).toFixed(1)}%`;
      this.stage.setPull(p);
      if (now - from > 28_000) this.release();
    };
    this.paint('お客様へ', '力の帯は行ったり来たりします。金の印で離すと、コースターの上に止まります。', [gauge], [hold]);
  }

  private slid = true;
  private reveal: (() => void) | null = null;

  // ───────────────────────── 出来上がり ─────────────────────────

  private result(r: BarRes): void {
    this.over = true;
    this.setAct(null);
    this.quitBtn.hidden = true;
    this.clock.hidden = true;
    const w = r.work!;
    this.reveal = () => {
      this.reveal = null;
      window.setTimeout(() => !this.closed && this.card(w, r), 420);
    };
    if (this.slid) this.reveal();
  }

  private card(w: BarWork, r: BarRes): void {
    this.stageId = null;
    this.header();
    this.el.dataset.craft = 'result';
    const rank = workRank(w);
    const num = h('b', { class: 'craft-score', 'data-craft-score': scoreText(w.s) }, '0.00');
    const badge = rankBadge(w.s);
    const pic = this.o.photo(w.look, 360);
    if (pic) pic.className = 'wk-pic';
    const best = (r.best ?? []).filter((b) => b === 'all' || b === 'week' || b === 'month').map((b) => BOARD_NAME[b]);
    const again = (label: string, id: string, act: () => void, cls = '') => h('button', { class: `craft-go ${cls}`, type: 'button', 'data-craft-end': id, onclick: act }, label);
    const card = h(
      'div',
      { class: `craft-card r-${rank.toLowerCase()} counting`, 'data-craft-result': w.id },
      h('div', { class: 'craft-card-pic' }, pic, h('div', { class: 'craft-card-score' }, num, badge)),
      h(
        'div',
        { class: 'craft-card-main' },
        h('b', { class: 'wk-name', 'data-work-name': '' }, w.name),
        h('span', { class: 'wk-en' }, w.en),
        h('p', { class: 'wk-say' }, w.say),
        w.sp ? scoreBars(w.sp) : null,
        r.tip ? h('p', { class: 'craft-tip' }, h('b', null, 'バーテンダー'), `「${r.tip}」`) : null,
        best.length > 0 ? h('p', { class: 'craft-best' }, `🏅 自己最高を更新（${best.join('・')}）`) : null,
        h('div', { class: 'craft-ends' }, again('飲む（無料）', 'taste', () => void this.taste(w.id)), again('もう一杯作る', 'again', () => this.close(true), 'sub'), again('閉じる', 'close', () => this.close(), 'sub')),
      ),
    );
    replace(this.view, []);
    replace(this.panel, []);
    this.el.append(card);
    this.o.sfx('uiOpen', 0.7);
    const from = performance.now();
    const sec = 1.6;
    this.tickFn = (now) => {
      const t = (now - from) / 1000;
      num.textContent = scoreText(countUp(w.s, t, sec));
      if (t < sec) return;
      this.tickFn = null;
      card.classList.remove('counting');
      this.o.sfx(w.s >= 95 ? 'brRank3' : w.s >= 80 ? 'brRank2' : 'brRank1');
    };
  }

  private async taste(id: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const r = await this.o.taste(id);
    this.busy = false;
    if (this.closed) return;
    if (!r.ok) return void this.hint(r.reason ?? '飲めませんでした');
    this.close();
  }

  // ───────────────────────── 共通 ─────────────────────────

  private hintEl: HTMLElement | null = null;
  private hintTimer = 0;
  /** 短い知らせ（絵の上に 2 秒） */
  private hint(text: string): void {
    this.hintEl?.remove();
    this.hintEl = h('div', { class: 'craft-hint', role: 'status', 'data-craft-hint': '' }, text);
    this.el.append(this.hintEl);
    window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hintEl?.remove(), 2200);
  }

  /** 押している間くり返す音 */
  private loop(on: boolean, id: SfxId, ms: number, now: number): void {
    if (!on) {
      this.loopAt = 0;
      return;
    }
    if (now < this.loopAt) return;
    this.loopAt = now + ms;
    this.o.sfx(id);
  }

  private rectOf(el: HTMLElement): Rect {
    const a = viewRect(el);
    const b = viewRect(this.el);
    // 酔って画面が傾いていても、割合で直す
    const k = this.el.clientWidth / Math.max(1, b.width);
    return { x: (a.left - b.left) * k, y: (a.top - b.top) * k, w: Math.max(40, a.width * k), h: Math.max(40, a.height * k) };
  }

  /** 画面の大きさが変わった・工程が変わった */
  private layout(force = false): void {
    if (this.closed || !this.el.isConnected) return;
    const grid = this.view.querySelector<HTMLElement>('.craft-shelf');
    const r = this.rectOf(grid ?? this.view);
    const key = `${this.stageId}|${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}`;
    if (!force && key === this.lastRect) return;
    this.lastRect = key;
    this.stage.setFocus(r);
    this.relayout?.();
  }

  /** 画面に付いたあとに 1 度だけ（大きさが決まってから棚を並べる） */
  mounted(): void {
    this.layout(true);
  }

  draw(dt: number, render: (stage: CraftStage) => void): void {
    if (this.closed) return;
    const now = performance.now();
    const left = this.deadline - now;
    if (!this.over) {
      const show = left < 3 * 60_000;
      if (this.clock.hidden === show) this.clock.hidden = !show;
      if (show) {
        const s = Math.max(0, Math.ceil(left / 1000));
        const t = `あと ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        if (this.clock.textContent !== t) this.clock.textContent = t;
      }
      if (left <= 0 && !this.busy) {
        this.over = true;
        this.setAct(null);
        this.tickFn = null;
        this.failed({ s: 'serve', hold: 0 }, '10 分を過ぎたので、制作は終わりになりました');
        void this.o.quit();
      }
    }
    this.tickFn?.(now);
    this.stage.update(Math.min(0.05, dt));
    render(this.stage);
  }
}

