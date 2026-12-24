// 自分で作るカクテルの画面（docs/BAR_PLAN.md 2 回目 2026-12-24）: バーテンダーの一人称で、材料 → 注ぐ → 混ぜる → グラス → 氷 → 飾り → 提供。
// 3D は craft-stage、記録の計算は craft-logic と core の bar-craft。ここは工程の進行・操作・説明を受け持つ。
// 端末が送るのは手の動きの記録だけ。点と作品はサーバーが決める（工程が済むたびに 1 回送る）。
// 瓶を傾ける・振る・回す・注ぎ移す・はじいて出す、のどれも、絵の上の指（マウス）の動きのとおりに動く（オーナーの決定 2026-12-24）。
// キーボードはスペースだけで遊べる（押している間だけ傾く・1 回押すごとに 1 手）。スマホは横でも縦でも遊べる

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
  craftResult,
  decoAngle,
  draftRecord,
  encodeLook,
  glassLevel,
  glassRoom,
  MEASURE_ROOM,
  mixTarget,
  nextStage,
  potRoom,
  pouredMl,
  pourResult,
  rimTarget,
  SERVE,
  serveSlide,
  serveTarget,
  STRAIN,
  strainAt,
  TILT_MAX,
  tiltFlow,
  VESSEL_ML,
  VESSEL_NAME,
  workRank,
  type BarLiquidCat,
  type BarLook,
  type BarRes,
  type BarTech,
  type BarWork,
  type CraftRecord,
  type CraftStage as StageId,
  type CraftStep,
  type CraftView,
} from '@jiro/core';
import type { SfxId } from '../audio/casino-synth';
import { toView, viewRect } from '../game/orientation';
import { confirmDialog, h, replace } from '../ui/dom';
import { BeatRec, countUp, dragTilt, keyTiltAt, firstMl, FlickRec, gridFor, HoldRec, MIX_NAME, mixFeel, nudgeMl, SHELF_CATS, shelfOf, STAGE_NAME, stageList, suggestTech, SwingReader, TiltRec, TurnReader } from './craft-logic';
import type { CraftStage, Liquid, Rect } from './craft-stage';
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
  photo(look: string, w: number, ml?: number): HTMLCanvasElement | null;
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
  private tickFn: ((now: number, dt: number) => void) | null = null;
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
    this.view.addEventListener('pointermove', (e) => {
      // 1 コマの間にまとめられた動きも、1 つずつ読む（速く振っても、折り返しを取りこぼさない）
      const all = e.getCoalescedEvents?.() ?? [];
      for (const p of all.length > 1 ? all : [e]) this.act?.move?.(p);
    });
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
    const r = this.rec;
    this.stageId = nextStage(this.steps);
    if (this.steps.length > 0) {
      this.parts = r.parts.map(([id, ml]) => [id, ml]);
      this.tech = r.tech;
      this.stage.setPot(r.tech);
      if (this.steps.some((x) => x.s === 'glass')) this.stage.setGlass(r.glass);
      if (r.tilts.length > 0) {
        if (r.tech === 'build') this.showDrink();
        else this.stage.setLayers(this.poured().map(([id, ml]) => ({ color: barLiquid(id)?.color ?? '#fff', cloud: barLiquid(id)?.cloud ?? 0, share: this.share(ml) })), this.mixed());
      }
    }
    this.enter(true);
  }

  /** 今までの工程の記録（まだの工程は空） */
  private get rec(): CraftRecord {
    return draftRecord({ seed: this.seed, steps: this.steps });
  }
  private poured(): [string, number][] {
    return pourResult(this.rec).parts.filter(([, ml]) => ml > 0);
  }
  /** 材料 1 つの、器の中での厚み（器の容量を 1 とする） */
  private share(ml: number): number {
    const t = this.rec.tech;
    return ml / (t === 'build' ? 300 : VESSEL_ML[t]);
  }
  /** 混ざったあとの色と濁り */
  private mixed(): Liquid {
    return barMix(this.poured(), this.rec.tech, 'none');
  }
  /** 今のグラスの中身を見せる（色は混ざったあとの色） */
  private showDrink(r: CraftRecord = this.rec): void {
    const res = craftResult(r);
    this.stage.setDrink({ glass: r.glass, color: res.color, cloud: res.cloud, ice: r.ice, garnish: [], fizz: res.fizz }, res.fill);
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
    else if (st === 'strain') this.strain(instant);
    else if (st === 'deco') this.deco(instant);
    else this.serve(instant);
    this.layout(true);
  }

  private header(): void {
    const s = this.rec;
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
      const big = Math.max(...BAR_GLASSES.map((g) => g.ml));
      const over = tech === 'build' ? (total() > big ? 'いちばん大きなグラスからも、あふれます' : null) : total() > VESSEL_ML[tech] ? `${VESSEL_NAME[tech]}に入りきらず、あふれます` : null;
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
        m ? h('div', { class: `craft-sum${over ? ' over' : ''}`, 'data-craft-sum': '' }, h('span', null, `合計 ${total()}ml${tech === 'build' ? '' : ` / ${VESSEL_ML[tech]}ml`}`), h('span', null, `${(m.abv * 100).toFixed(0)}度`)) : null,
        over ? h('p', { class: 'craft-warn' }, over) : null,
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
    const s = this.rec;
    const tilts: number[][] = [];
    let i = 0;
    let rec = new TiltRec();
    let dumping = false;
    let spilt = false;
    this.stage.setRow(s.parts.map(([id]) => id));
    if (s.tech === 'build') this.stage.setDrink({ glass: s.glass, color: '#e8f2f4', cloud: 0, ice: s.ice, garnish: [], fizz: false }, 0);
    this.stage.takeBottle(s.parts[0]![0]);
    this.stage.go('pour', instant);

    const next = this.go('次の材料へ', () => commit());
    next.disabled = true;
    const now1 = h('div', { class: 'craft-now', 'data-craft-now': '' });
    const rows = h('div', { class: 'craft-rows pour' });
    const paintRows = () => {
      const done = pourResult({ ...s, tilts });
      replace(rows, s.parts.map(([id, ml], k) => {
        const got = tilts[k] ? done.parts[k]![1] : null;
        const lost = tilts[k] ? done.over[k]! + done.spill[k]! : 0;
        const off = got === null ? 0 : Math.abs(got - ml) / ml;
        return h('div', { class: `craft-row${k === i ? ' now' : ''}${got !== null ? ' done' : ''}`, 'data-craft-part': id }, h('i', { style: `background:${barLiquid(id)!.color}` }), h('span', null, barLiquid(id)!.name, lost > 0.5 ? h('small', { class: 'spilt' }, `${lost.toFixed(0)}ml こぼれた`) : null), h('b', null, got === null ? `${ml}` : got.toFixed(1), h('small', null, 'ml')), got === null ? null : h('em', { class: off <= 0.015 ? 'a' : off <= 0.05 ? 'b' : 'c' }, off <= 0.015 ? '◎' : off <= 0.05 ? '○' : '△'));
      }));
    };
    const paint = () => {
      paintRows();
      const [id, ml] = s.parts[i]!;
      this.paint(`${barLiquid(id)!.name} ${ml}ml`, i === 0 ? '絵の上で指を下（か左）へ引くと、瓶が傾きます。深いほど太く出ます。金の線で起こしましょう。' : '金の線まで。深く傾けるほど、太く出ます。', [rows, now1], [next]);
      // 材料が多いときも、いま注ぐ行が見えるように
      const body = this.panel.querySelector<HTMLElement>('.craft-body');
      const row = rows.children[i] as HTMLElement | undefined;
      if (body && row && i > 0) body.scrollTop = Math.max(0, row.offsetTop + row.offsetHeight - body.offsetTop - body.clientHeight + 8);
    };
    const commit = () => {
      if (!rec.used || !rec.still || dumping) return;
      dumping = true;
      this.setAct(null);
      tilts.push(rec.done(performance.now()));
      paintRows();
      next.disabled = true;
      const so = { ...s, tilts };
      const got = pourResult(so);
      const l = barLiquid(s.parts[i]![0])!;
      const res = s.tech === 'build' ? craftResult(so) : null;
      this.o.sfx('pour', 0.9);
      if (got.spill[i]! > 0.5) this.spilled(s.tech === 'build' ? 'グラス' : VESSEL_NAME[s.tech]);
      this.stage.dump({ color: l.color, cloud: l.cloud, share: this.share(got.parts[i]![1]) }, res ? { look: { glass: s.glass, color: res.color, cloud: res.cloud, ice: s.ice, garnish: [], fizz: res.fizz }, fill: res.fill } : null, got.spill[i]!, () => {
        if (this.closed) return;
        dumping = false;
        i++;
        rec = new TiltRec();
        spilt = false;
        if (i >= s.parts.length) return void this.finish({ s: 'pour', h: tilts }, () => s.tech !== 'build' && this.stage.setMixColor(this.mixed()));
        this.stage.takeBottle(s.parts[i]![0]);
        this.o.sfx('brCork', 0.8);
        this.tiltAct(() => rec);
        paint();
      });
    };
    this.tickFn = (now) => {
      if (dumping || i >= s.parts.length) return;
      const [, ml] = s.parts[i]!;
      this.keyTilt(rec, now);
      rec.tick(now);
      const out = pouredMl(this.seed, i, ml, rec.h, rec.at(now));
      const flow = tiltFlow(rec.h[rec.h.length - 1] ?? 0);
      const over = Math.max(0, out - ml * MEASURE_ROOM);
      this.stage.setPour(rec.tilt / TILT_MAX, flow, out / ml, over);
      this.loop(flow > 0, 'pour', 820, now, 0.35 + 0.75 * Math.sqrt(flow));
      if (over > 0.3 && !spilt) {
        spilt = true;
        this.spilled('計量グラス');
      }
      next.disabled = this.busy || !rec.used || !rec.still || out < 0.1;
      const t = rec.full(now) ? 'もう注ぎ足せません' : over > 0.3 ? `${over.toFixed(0)}ml こぼれました` : rec.used && rec.still ? '足りなければ、もう一度傾けて足せます' : '';
      if (now1.textContent !== t) now1.textContent = t;
    };
    this.o.sfx('brCork', 0.8);
    this.tiltGuide();
    this.tiltAct(() => rec);
    paint();
  }
  /** 傾ける動きの手本（触ったら消える） */
  private tiltGuide(): void {
    replace(this.view, [h('div', { class: 'craft-guide tilt', 'aria-hidden': 'true' }, h('i'))]);
  }

  /** 傾ける操作: 押した所から下（か左）へ引いた分だけ傾く。離すと起き上がる */
  private tiltAct(rec: () => TiltRec): void {
    let from: { x: number; y: number; k: number } | null = null;
    this.key0 = null;
    this.setAct({
      down: (e) => {
        this.view.querySelector('.craft-guide')?.classList.add('off');
        if (!e) {
          this.key0 = { at: performance.now(), k: rec().tilt / TILT_MAX };
          return;
        }
        from = { ...toView(e.clientX, e.clientY), k: rec().tilt / TILT_MAX };
        rec().hold(from.k);
      },
      move: (e) => {
        if (!from || !this.pressed) return;
        const p = toView(e.clientX, e.clientY);
        const r = viewRect(this.view);
        rec().hold(dragTilt(p.x - from.x, p.y - from.y, Math.min(230, Math.max(120, Math.min(r.width, r.height) * 0.55)), from.k));
        rec().tick(e.timeStamp);
      },
      up: (e) => {
        from = null;
        // 描画が遅くて次のコマの前に離しても、離した時刻まで傾けていたことにする
        const now = e?.timeStamp ?? performance.now();
        this.keyTilt(rec(), now);
        this.key0 = null;
        rec().tick(now);
        rec().release();
      },
    });
  }
  /** スペースを押し始めた時刻と、そのときの傾き（0〜1） */
  private key0: { at: number; k: number } | null = null;
  /** スペースを押している間は、少しずつ深く傾く（押した時間で決める。描画の遅い端末でも同じ速さ） */
  private keyTilt(rec: TiltRec, now: number): void {
    if (this.key0) rec.hold(keyTiltAt(this.key0.k, now - this.key0.at));
  }
  /** こぼした */
  private spilled(where: string): void {
    this.o.sfx('brSpill');
    this.hint(`${where}からあふれて、こぼれています`);
  }

  // ───────────────────────── 3 混ぜる ─────────────────────────

  private mix(instant: boolean): void {
    const s = this.rec;
    const want = mixTarget(this.seed, s.tech, s.parts);
    this.stage.go(s.tech, instant);
    const bar = h('i');
    const gauge = h('div', { class: 'craft-gauge', 'data-craft-gauge': '' }, h('u', { style: 'left:73.5%;width:7%' }), bar);
    // 目盛りの右の端は、ちょうどよい長さの 1.3 倍
    const at = (sec: number) => Math.min(1, sec / (want.sec * 1.3));
    const show = (sec: number) => {
      bar.style.width = `${(at(sec) * 100).toFixed(1)}%`;
      this.stage.setMixed(sec / want.sec);
    };
    if (s.tech === 'blend') return this.blend(want.sec, gauge, show);

    const shake = s.tech === 'shake';
    let rec = new BeatRec();
    const swing = new SwingReader();
    const turn = new TurnReader();
    const feel = h('b', { class: 'craft-feel', 'data-craft-feel': '', role: 'status' });
    // 指の動きの手本（振る = 上下、回す = 円）。ちょうどよい速さで動き、始めたら消える
    const guide = h('div', { class: `craft-guide ${shake ? 'swing' : 'turn'}`, 'aria-hidden': 'true', 'data-beat': String(Math.round(want.beat)) }, h('i', { style: `animation-duration:${Math.round(want.beat * (shake ? 1 : 4))}ms` }));
    replace(this.view, [guide]);
    const stop = this.go('ここで止める', () => end());
    let ended = false;
    let from = { x: 0, y: 0 };
    let slow = 0;
    const end = () => {
      if (ended || rec.b.length < 4) return;
      ended = true;
      void this.finish({ s: 'mix', b: [...rec.b], a: [...rec.a] });
    };
    /** 1 手（折り返し・4 分の 1 周） */
    const beat = (t: number, size: number) => {
      if (ended || this.busy || !rec.beat(t, size)) return;
      guide.classList.add('off');
      if (shake) this.o.sfx('brJolt', Math.min(1.1, 0.45 + size / 180));
      else if (rec.b.length % 3 === 1) this.o.sfx('brStir', s.tech === 'build' ? 0.6 : 0.8);
      const f = mixFeel(rec.pace(), want.beat);
      const small = size < 55;
      feel.dataset.feel = small && f ? 'small' : f;
      feel.textContent = !f ? '' : small ? 'もっと大きく' : f === 'good' ? 'よい調子' : f === 'fast' ? '速すぎます' : 'もう少し速く';
    };
    /** 絵の大きさから、ちょうどよい振り幅・回す大きさ（px） */
    const ideal = () => {
      const r = viewRect(this.view);
      return Math.min(150, Math.max(56, Math.min(r.width, r.height) * (shake ? 0.32 : 0.2)));
    };
    const center = () => {
      const c = this.stage.potScreen();
      const r = viewRect(this.el);
      return { x: r.left + (c.x / Math.max(1, this.el.clientWidth)) * r.width, y: r.top + (c.y / Math.max(1, this.el.clientHeight)) * r.height };
    };
    let side = 1;
    this.setAct({
      down: (e) => {
        if (!e) {
          // キーボード: 1 回押すごとに 1 手
          side = -side;
          if (shake) this.stage.setShake(0, side);
          else {
            const a = (rec.b.length * Math.PI) / 2;
            this.stage.setStir(Math.cos(a) * 0.9, Math.sin(a) * 0.9);
          }
          return beat(performance.now(), 100);
        }
        const p = toView(e.clientX, e.clientY);
        from = p;
        swing.start(p.x, p.y, e.timeStamp);
        turn.start();
        if (rec.b.length === 0) beat(e.timeStamp, 100);
      },
      up: () => shake && this.stage.setShake(0, 0),
      move: (e) => {
        if (!this.pressed) return;
        const p = toView(e.clientX, e.clientY);
        const w = ideal();
        if (shake) {
          this.stage.setShake((p.x - from.x) / w, (p.y - from.y) / w);
          const k = swing.move(p.x, p.y, e.timeStamp);
          if (k) beat(k.t, (k.len / w) * 100);
          return;
        }
        const c = center();
        this.stage.setStir((p.x - c.x) / w, (p.y - c.y) / w);
        const k = turn.move(p.x - c.x, p.y - c.y);
        if (k) beat(e.timeStamp, (k.r / w) * 100);
      },
    });
    this.tickFn = (now) => {
      const since = rec.since(now);
      // 帯は、手が動いている間だけなめらかに伸びる
      const sec = rec.sec + (rec.b.length > 1 ? Math.min(since, want.beat * 1.2) / 1000 : 0);
      slow += (sec - slow) * 0.3;
      show(slow);
      stop.disabled = this.busy || rec.b.length < 4;
      if (ended) return;
      if (rec.sec >= 2 && since > 1500) end();
      // 触っただけ・試しに動かしただけなら、始めからやり直せる
      else if (rec.b.length > 0 && rec.sec < 2 && since > 1200 && !this.pressed) {
        rec = new BeatRec();
        feel.textContent = '';
        guide.classList.remove('off');
      }
    };
    const how = shake ? '絵の上で指を往復させると、そのとおりに振れます。' : '絵の上で円を描くと、スプーンが付いてきます。';
    this.paint(s.tech === 'build' ? '軽く混ぜる' : `${MIX_NAME[s.tech]}する`, `${how}同じ速さで、なめらかに。帯が金の所に来たら手を止めます。`, [feel, gauge], [stop]);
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
        void this.finish({ s: 'mix', b: [0, len], a: [] });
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
    const s = this.rec;
    const ids = BAR_GLASSES.map((g) => g.id);
    const build = s.tech === 'build';
    const ml = barMix(build ? s.parts : this.poured(), s.tech, 'none').ml;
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
        g ? h('p', { class: 'craft-say' }, k > 1 ? '全部入れると、あふれてしまいます' : k > 0.72 ? '氷を入れると、あふれるかもしれません' : k < 0.3 ? '少し、さびしい量に見えそうです' : 'ちょうどよく収まります') : null,
      ], [go]);
    };
    this.relayout = cells;
    side();
  }

  // ───────────────────────── 5 氷と冷やし ─────────────────────────

  private ice(instant: boolean): void {
    const s = this.rec;
    const ml = barMix(s.tech === 'build' ? s.parts : this.poured(), s.tech, 'none').ml;
    const want = chillTarget(this.seed);
    const rec = new HoldRec();
    let sel = 'none';
    let shown = false;
    const empty = (ice: string): BarLook => ({ glass: s.glass, color: '#e8f2f4', cloud: 0, ice, garnish: [], fizz: false });
    this.stage.setGlass(s.glass);
    const room = h('p', { class: 'craft-say', 'data-craft-room': '' });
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
      const left = s.tech === 'build' ? potRoom('build', s.glass, sel) * 1.02 : glassRoom(s.glass, sel);
      room.textContent = `中身 ${Math.round(ml)}ml ／ 入るのは ${Math.round(left)}ml${ml > left ? '。あふれます' : ' まで'}`;
      room.classList.toggle('bad', ml > left);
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
    this.paint('氷とグラスの冷やし', '霜が金の輪に届くまで、冷気を当てます。', [room, pics], [hold, go]);
  }

  // ───────────────────────── グラスへ注ぎ移す ─────────────────────────

  private strain(instant: boolean): void {
    const s = this.rec;
    const poured = this.poured();
    const total = barMix(poured, s.tech, 'none').ml;
    const room = glassRoom(s.glass, s.ice);
    const m = barMix(poured, s.tech, s.ice);
    const look: BarLook = { glass: s.glass, color: m.color, cloud: m.cloud, ice: s.ice, garnish: [], fizz: m.fizz };
    const rec = new TiltRec();
    let spilt = false;
    let wildAt = 0;
    let idle = 0;
    let sent = false;
    this.stage.setMixColor(m);
    this.stage.setMixed(1);
    this.stage.setDrink(look, 0);
    this.stage.startStrain(m, total / VESSEL_ML[s.tech as 'shake']);
    this.stage.go('strain', instant);
    const inGlass = h('b', { 'data-craft-in': '' });
    const inPot = h('b', { 'data-craft-pot': '' });
    const bar = h('i');
    const go = this.go('これでよし', () => {
      if (sent || !rec.used || !rec.still) return;
      sent = true;
      void this.finish({ s: 'strain', h: rec.done(performance.now()) });
    });
    go.disabled = true;
    this.tiltGuide();
    this.tiltAct(() => rec);
    this.tickFn = (now, dt) => {
      this.keyTilt(rec, now);
      rec.tick(now);
      const v = rec.h[rec.h.length - 1] ?? 0;
      const r = strainAt(rec.h, total, room, rec.at(now));
      const left = total > 0 ? 1 - r.out / total : 0;
      const over = r.glass >= room - 0.01;
      const flow = left > 0 ? tiltFlow(v) : 0;
      const wild = flow > 0 && v >= STRAIN.wild;
      this.stage.setStrain({ tilt: rec.tilt / TILT_MAX, flow, left, look, level: glassLevel(s.glass, s.ice, r.glass), spill: r.spill, over, wild });
      this.loop(flow > 0, 'pour', 820, now, 0.35 + 0.75 * Math.sqrt(flow));
      if (over && flow > 0 && !spilt) {
        spilt = true;
        this.spilled('グラス');
      } else if (wild && now > wildAt) {
        wildAt = now + 2400;
        this.o.sfx('brSpill', 0.8);
        this.hint('勢いがよすぎて、はねています');
      }
      const t1 = `${r.glass.toFixed(0)}ml${r.spill > 0.5 ? `（${r.spill.toFixed(0)}ml こぼれた）` : ''}`;
      if (inGlass.textContent !== t1) inGlass.textContent = t1;
      const t2 = `${Math.max(0, total - r.out).toFixed(0)}ml`;
      if (inPot.textContent !== t2) inPot.textContent = t2;
      bar.style.width = `${Math.min(100, (r.glass / room) * 100).toFixed(1)}%`;
      // ほとんど何も入っていなくても、器が空なら先へ進める
      go.disabled = this.busy || !rec.used || !rec.still || (r.glass < 1 && left > 0);
      // 空になって、器を立てたら、次へ
      idle = left <= 0 && rec.still ? idle + dt : 0;
      if (idle > 650 && !sent) go.click();
    };
    this.paint('グラスへ注ぐ', `絵の上で指を下（か左）へ引くと、${VESSEL_NAME[s.tech as 'shake']}が傾きます。縁を超えるとあふれ、傾けすぎるとはねます。`, [
      h('div', { class: 'craft-sum' }, h('span', null, 'グラス ', inGlass), h('span', null, '残り ', inPot)),
      h('div', { class: 'craft-gauge fill' }, bar),
    ], [go]);
  }

  // ───────────────────────── 6 飾り ─────────────────────────

  private deco(instant: boolean): void {
    const done: [string, number, number][] = [];
    let cur: string | null = null;
    let rim: HoldRec | null = null;
    let off = { x: 0, y: 0 };
    let start: { x: number; y: number; at: number; far: boolean } | null = null;
    // カメラが動いている間に選んだもの（止まったら手に取る。早いタップを捨てない）
    let queued: string | null = null;
    const want = rimTarget(this.seed);
    this.stage.clearDeco();
    this.pool();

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
        rim = new HoldRec();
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

    this.showDrink();
    this.stage.go('deco', instant);
    paint();
  }
  /** グラスのまわりにこぼした分（続きからでも同じに見せる） */
  private pool(): void {
    const r = this.rec;
    const p = pourResult(r);
    const pot = barMix(p.parts, r.tech, 'none').ml;
    const ml = r.tech === 'build' ? p.spill.reduce((a, v) => a + v, 0) : strainAt(r.strain, pot, glassRoom(r.glass, r.ice)).spill;
    this.stage.setPool(ml, craftResult(r));
  }

  /** 画面の点を、3D の画面の画素へ（縦持ちのスマホでは、表示ごと 90° 回っている） */
  private toStage(e: PointerEvent): { x: number; y: number } {
    const r = viewRect(this.el);
    const p = toView(e.clientX, e.clientY);
    return { x: ((p.x - r.left) / Math.max(1, r.width)) * this.el.clientWidth, y: ((p.y - r.top) / Math.max(1, r.height)) * this.el.clientHeight };
  }

  // ───────────────────────── 7 提供 ─────────────────────────

  private serve(instant: boolean): void {
    const target = serveTarget(this.seed);
    this.showDrink();
    this.pool();
    this.stage.setCoaster(target);
    this.stage.go('serve', instant);
    this.stage.setPush(0);
    const rec = new FlickRec();
    let from: number | null = null;
    let done = false;
    let keyAt = 0;
    const guide = h('div', { class: 'craft-guide flick', 'aria-hidden': 'true', 'data-target': target.toFixed(3) }, h('i'));
    replace(this.view, [guide]);
    /** 指をこれだけ（px）動かすと、手の届く所まで進む */
    const range = () => Math.min(210, Math.max(104, viewRect(this.view).height * 0.36));
    const power = h('i');
    const gauge = h('div', { class: 'craft-gauge power', 'data-craft-gauge': '', hidden: true }, power);
    const fire = (t: number) => {
      if (done || from === null) return;
      from = null;
      const p = rec.done(t);
      if (!FlickRec.flicked(p)) {
        this.stage.setPush(0);
        guide.classList.remove('off');
        return void this.hint('奥へ向かって、すばやくはじいてください');
      }
      done = true;
      this.o.sfx('brSlide');
      this.slid = false;
      this.stage.slide(serveSlide(p).stop, () => {
        this.slid = true;
        this.reveal?.();
      });
      void this.finish({ s: 'serve', p });
    };
    this.setAct({
      down: (e) => {
        if (done) return;
        if (!e) {
          // キーボード: 押している間に強さをため、離すとはじく
          keyAt = performance.now();
          gauge.hidden = false;
          return;
        }
        from = toView(e.clientX, e.clientY).y;
        guide.classList.add('off');
        rec.start(e.timeStamp);
      },
      move: (e) => {
        if (done || from === null || !this.pressed) return;
        const m = ((from - toView(e.clientX, e.clientY).y) / range()) * SERVE.reach;
        const out = rec.move(e.timeStamp, m);
        this.stage.setPush(rec.at);
        if (out) fire(e.timeStamp);
      },
      up: (e) => {
        if (keyAt > 0) {
          const v = this.keyPower(performance.now() - keyAt) * 3;
          keyAt = 0;
          from = 0;
          rec.start(0);
          for (let t = 20; t <= 80; t += 20) rec.move(t, (v * t) / 1000);
          return fire(80);
        }
        if (e) return fire(e.timeStamp);
        from = null;
        this.stage.setPush(0);
      },
    });
    this.tickFn = (now) => {
      if (keyAt > 0) power.style.width = `${(this.keyPower(now - keyAt) * 100).toFixed(1)}%`;
    };
    this.paint('お客様へ', 'グラスを指で奥へはじき、コースターの上に止めます。離すときの速さで、すべる長さが決まります。', [gauge], []);
  }
  /** キーボードではじく強さ（1.6 秒で行ったり来たり） */
  private keyPower(ms: number): number {
    const k = (ms / 1600) % 2;
    return k <= 1 ? k : 2 - k;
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
    const pic = this.o.photo(w.look, 360, w.ml);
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
  private loop(on: boolean, id: SfxId, ms: number, now: number, gain = 1): void {
    if (!on) {
      this.loopAt = 0;
      return;
    }
    if (now < this.loopAt) return;
    this.loopAt = now + ms;
    this.o.sfx(id, gain);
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
        this.failed({ s: 'serve', p: [] }, '10 分を過ぎたので、制作は終わりになりました');
        void this.o.quit();
      }
    }
    this.tickFn?.(now, Math.min(120, dt * 1000));
    this.stage.update(Math.min(0.05, dt));
    render(this.stage);
  }
}

