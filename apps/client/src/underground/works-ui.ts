// 作品の画面（docs/BAR_PLAN.md 2 回目 2026-12-24）: 自分の作品（インベントリ）・飾られた作品・おすすめ・順位。
// バーの画面と、☰ カジノメニューの「インベントリ」で同じ部品を使う（☰ では見る・捨てるだけ。飲む・頼むのはバーで）

import { BAR, BAR_BOARDS, BAR_WORK, workRank, workStars, type BarAnswer, type BarAsk, type BarBoard, type BarBoardRow, type BarShowItem, type BarWork } from '@jiro/core';
import { confirmDialog, h, replace, yenStr } from '../ui/dom';
import { boardNote, boardRow, makerRow, PhotoQueue, showNote, workDetail, workTile } from './work-view';

export type WorksView = 'inv' | 'rec' | 'show' | 'board';

export interface WorksOps {
  root: HTMLElement;
  ask(v: BarAsk): Promise<BarAnswer | null>;
  photo(look: string, w: number, ml?: number): HTMLCanvasElement | null;
  tick(): void;
  /** 作品を捨てる */
  drop(id: string): Promise<{ ok: boolean; reason?: string }>;
  /** 最初に出す作品（展示の台から開いたとき） */
  first?: BarWork;
  /** バーで飲む・頼む（☰ メニューには無い）。why = できない理由（できるなら空） */
  bar?: { why(w: BarWork): string; drink(w: BarWork): void };
}

type Sort = 'new' | 'score' | 'star';
const SORT_NAME: Record<Sort, string> = { new: '新しい順', score: '得点順', star: '評価順' };

/** おすすめ: 評価・得点のよい他人の作品から 3 つ（同じ点なら展示の順） */
export function pickRecommended(items: readonly BarShowItem[], n = 3): BarShowItem[] {
  const v = (x: BarShowItem) => x.w.s + (workStars(x.w) ?? 3) * 4 + Math.min(10, x.w.or ?? 0);
  return items
    .map((x, i) => ({ x, i }))
    .filter(({ x }) => !x.w.me)
    .sort((a, b) => v(b.x) - v(a.x) || a.i - b.i)
    .slice(0, n)
    .map(({ x }) => x);
}

export function sortWorks(list: readonly BarWork[], by: Sort): BarWork[] {
  const l = [...list];
  if (by === 'score') l.sort((a, b) => b.s - a.s || b.at - a.at);
  else if (by === 'star') l.sort((a, b) => (workStars(b) ?? 0) - (workStars(a) ?? 0) || b.s - a.s);
  else l.sort((a, b) => b.at - a.at);
  return l;
}

type BoardAnswer = Exclude<BarAnswer, { v: 'inv' | 'show' }>;
const isMakers = (a: BoardAnswer): a is Extract<BoardAnswer, { v: 'made' | 'maker' }> => a.v === 'made' || a.v === 'maker';

export class WorksPane {
  readonly el: HTMLElement;
  private photos: PhotoQueue;
  private sort: Sort = 'new';
  private board: BarBoard = 'all';
  private seq = 0;
  private gone = false;
  /** くわしい画面を閉じたときに戻す所 */
  private back: (() => void) | null = null;

  constructor(
    readonly kind: WorksView,
    private o: WorksOps,
  ) {
    this.photos = new PhotoQueue((look, w, ml) => o.photo(look, w, ml));
    this.el = h('div', { class: 'works', 'data-works': kind });
    void this.load();
  }

  dispose(): void {
    this.gone = true;
    this.photos.dispose();
  }

  /** くわしい画面から一覧へ戻る（一覧にいたら false） */
  goBack(): boolean {
    if (!this.back) return false;
    const b = this.back;
    this.back = null;
    b();
    return true;
  }

  private async load(): Promise<void> {
    const n = ++this.seq;
    const v: BarAsk = this.kind === 'inv' ? 'inv' : this.kind === 'board' ? this.board : 'show';
    this.back = null;
    const tabs = this.kind === 'board' ? this.tabs() : null;
    replace(this.el, [tabs, h('div', { class: 'cm-empty', 'data-works-state': 'loading' }, '読み込み中…')]);
    const a = await this.o.ask(v);
    if (this.gone || n !== this.seq) return;
    if (!a) {
      replace(this.el, [this.kind === 'board' ? this.tabs() : null, h('div', { class: 'cm-empty', 'data-works-state': 'failed' }, '読み込めませんでした', h('button', { class: 'cm-retry', type: 'button', onclick: () => void this.load() }, 'もう一度'))]);
      return;
    }
    if (a.v === 'inv') this.inv(a);
    else if (a.v === 'show') {
      if (this.kind === 'rec') return this.rec(a.items);
      this.show(a.items);
      const f = this.o.first;
      delete this.o.first;
      if (f) this.detail(a.items.find((x) => x.w.id === f.id)?.w ?? f, () => this.show(a.items));
    }
    else this.boardView(a);
  }

  // ───────────── 自分の作品 ─────────────

  private inv(a: Extract<BarAnswer, { v: 'inv' }>): void {
    const grid = h('div', { class: 'wk-grid' });
    const paint = () => replace(grid, sortWorks(a.works, this.sort).map((w) => workTile(w, this.photos, () => this.detail(w, () => this.inv(a)))));
    const seg = h('div', { class: 'cm-seg' }, (Object.keys(SORT_NAME) as Sort[]).map((k) =>
      h('button', { class: `cm-seg-btn${k === this.sort ? ' on' : ''}`, type: 'button', 'data-works-sort': k, onclick: (e: Event) => {
        this.sort = k;
        this.o.tick();
        for (const b of seg.children) b.classList.toggle('on', b === e.currentTarget);
        paint();
      } }, SORT_NAME[k])));
    replace(this.el, [
      h('div', { class: 'wk-stat' }, h('span', { 'data-works-count': '' }, '作品 ', h('b', null, `${a.works.length}`), `/${BAR_WORK.keep}`), h('span', null, '作った数 ', h('b', null, a.made.toLocaleString('ja-JP'))), h('span', null, '頼まれた ', h('b', null, a.orders.toLocaleString('ja-JP')), '回')),
      a.paid ? h('p', { class: 'wk-paid', 'data-works-paid': '' }, `💴 作品が頼まれました。取り分 ${yenStr(a.paid)} を受け取りました`) : null,
      a.works.length > 1 ? seg : null,
      a.works.length > 0 ? grid : h('div', { class: 'cm-empty', 'data-works-state': 'empty' }, 'まだ作品がありません。地下 1 階のバーか、地下 2 階のバーで「自分で作る」を選ぶと、ここに残ります'),
    ]);
    // 払ったのは今回だけ（一覧へ戻ったときに、もう一度は出さない）
    delete a.paid;
    paint();
  }

  // ───────────── 飾られた作品・おすすめ ─────────────

  private show(items: BarShowItem[]): void {
    replace(this.el, [
      h('p', { class: 'wk-lead' }, `世界中の市場で作られたカクテルから。1杯 ${yenStr(BAR.price)}（うち ${yenStr(BAR_WORK.royalty)} が作者へ）`),
      items.length > 0 ? h('div', { class: 'wk-grid' }, items.map((x) => workTile(x.w, this.photos, () => this.detail(x.w, () => this.show(items)), showNote(x)))) : this.none(),
    ]);
  }

  private none(): HTMLElement {
    return h('div', { class: 'cm-empty', 'data-works-state': 'empty' }, 'まだ、お見せできる作品がございません。最初の一杯を、お作りになりませんか');
  }

  private rec(items: BarShowItem[]): void {
    const l = pickRecommended(items);
    if (l.length === 0) return replace(this.el, [this.none()]);
    const why = (x: BarShowItem) => {
      const st = workStars(x.w);
      return st !== null && st >= 4 ? 'お飲みになった方の評判が、たいへんよろしい一杯です' : workRank(x.w) === 'LEGENDARY' || workRank(x.w) === 'MASTERPIECE' ? 'これほどの出来は、めったにお目にかかれません' : x.tag === 'new' ? '出来たばかりの、新しい味でございます' : '棚の中でも、私の気に入りの一杯です';
    };
    replace(this.el, [
      h('div', { class: 'wk-recs' }, l.map((x) =>
        h('button', { class: `wk-rec r-${workRank(x.w).toLowerCase()}`, type: 'button', 'data-work': x.w.id, onclick: () => this.detail(x.w, () => this.rec(items)) },
          this.photos.frame(x.w.look, 220, undefined, x.w.ml),
          h('span', { class: 'wk-tile-text' }, h('em', { class: 'wk-note' }, showNote(x)), h('b', { class: 'wk-tile-name' }, x.w.name), h('small', { class: 'wk-tile-by' }, x.w.by), h('span', { class: 'wk-rec-say' }, `「${why(x)}」`), h('span', { class: 'wk-tile-score' }, h('i', null, workRank(x.w)), h('b', null, x.w.s.toFixed(2))))))),
    ]);
  }

  // ───────────── 順位 ─────────────

  private tabs(): HTMLElement {
    return h('div', { class: 'wk-tabs', role: 'tablist' }, (Object.keys(BAR_BOARDS) as BarBoard[]).map((b) =>
      h('button', { class: `cm-seg-btn${b === this.board ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': b === this.board ? 'true' : 'false', 'data-works-board': b, onclick: () => {
        if (b === this.board) return;
        this.board = b;
        this.o.tick();
        void this.load();
      } }, BAR_BOARDS[b].name)));
  }

  private boardView(a: BoardAnswer): void {
    const back = () => this.boardView(a);
    const gap = () => h('div', { class: 'cm-rank-gap' }, '⋮');
    let rows: HTMLElement[];
    if (isMakers(a)) {
      const kind = a.v;
      rows = [...a.rows.map((r) => makerRow(r, kind)), ...(a.mine ? [gap(), makerRow(a.mine, kind)] : [])];
    } else {
      const row = (r: BarBoardRow) => boardRow(r, this.photos, () => this.detail(r.w, back));
      rows = [...a.rows.map(row), ...(a.mine ? [gap(), row(a.mine)] : [])];
    }
    replace(this.el, [this.tabs(), h('p', { class: 'wk-lead' }, boardNote(a.v)), rows.length > 0 ? h('div', { class: 'wk-rows', 'data-works-rows': a.v }, rows) : h('div', { class: 'cm-empty', 'data-works-state': 'empty' }, 'まだ、だれの作品もありません')]);
  }

  // ───────────── くわしい画面 ─────────────

  private detail(w: BarWork, back: () => void): void {
    this.o.tick();
    const list = this.el.parentElement;
    const at = list?.scrollTop ?? 0;
    this.back = () => {
      back();
      if (list) list.scrollTop = at;
    };
    const bar = this.o.bar;
    const why = bar?.why(w) ?? '';
    const drink = bar ? (h('button', { class: 'btn primary', type: 'button', disabled: !!why, 'data-work-drink': '', onclick: () => bar.drink(w) }, w.me ? '飲む（無料）' : `この一杯を頼む ${yenStr(BAR.price)}`) as HTMLButtonElement) : null;
    const drop = w.me ? h('button', { class: 'btn ghost', type: 'button', 'data-work-drop': '', onclick: () => void this.drop(w) }, '捨てる') : null;
    replace(this.el, [
      workDetail(w, this.photos.frame(w.look, 320, undefined, w.ml), [
        drink,
        drop,
        h('button', { class: 'btn ghost', type: 'button', 'data-work-back': '', onclick: () => this.goBack() }, '戻る'),
      ]),
      bar && why ? h('p', { class: 'wk-lead' }, why) : !bar && w.me ? h('p', { class: 'wk-lead' }, '飲むのは、バーのカウンターでどうぞ（自分の作品は無料）') : null,
    ]);
    if (list) list.scrollTop = 0;
  }

  private async drop(w: BarWork): Promise<void> {
    const ok = await confirmDialog(this.o.root, '作品を捨てますか？', `「${w.name}」をインベントリから捨てます。元には戻せません（順位に載っている作品は、順位と展示には残ります）。`, '捨てる', true);
    if (!ok || this.gone) return;
    const r = await this.o.drop(w.id);
    if (this.gone) return;
    if (!r.ok) {
      this.el.prepend(h('p', { class: 'bar-error', role: 'alert' }, r.reason ?? '捨てられませんでした'));
      return;
    }
    void this.load();
  }
}
