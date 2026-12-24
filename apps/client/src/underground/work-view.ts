// カクテルの作品の見せ方（docs/BAR_PLAN.md 2 回目 2026-12-24）: 写真・評価の印・得点の内訳・材料・★。
// 制作の結果・インベントリ・順位・展示・注文の画面で、同じ部品を使う

import { barGarnish, barGlass, barIce, barLiquid, BAR_BOARDS, BAR_SCORE_MAX, BAR_SCORE_NAME, BAR_SHOW_NAME, barStrength, BAR_TECH_NAME, BAR_WORK, decodeLook, jstParts, SCORE_PARTS, workLike, workRank, workStars, type BarBoardRow, type BarMakerRow, type BarRank, type BarShowItem, type BarWork } from '@jiro/core';
import { h } from '../ui/dom';

/** 評価の日本語（指示書の 7 段階の英語に添える） */
export const RANK_JP: Record<BarRank, string> = { LEGENDARY: '伝説', MASTERPIECE: '傑作', EXCELLENT: '極上', GREAT: '秀逸', GOOD: '良作', NORMAL: '並', POOR: '不出来' };

const num = (n: number): string => n.toLocaleString('ja-JP');
export const scoreText = (s: number): string => s.toFixed(2);

export function rankBadge(s: number): HTMLElement {
  const r = workRank({ s });
  return h('span', { class: `wk-rank r-${r.toLowerCase()}`, 'data-work-rank': r }, h('b', null, r), h('small', null, RANK_JP[r]));
}

/** 日本時間の「2026/12/24 21:05」 */
export function workDate(ms: number): string {
  const p = jstParts(ms);
  const z = (n: number) => String(n).padStart(2, '0');
  return `${p.year}/${p.month}/${p.day} ${z(p.hour)}:${z(p.minute)}`;
}

export function starLine(w: Pick<BarWork, 'st'>): string {
  const v = workStars(w);
  return v === null ? '★ 評価なし' : `★ ${v.toFixed(1)}（${num(w.st![1])}人）`;
}

/** 写真を描く係。1 コマに 2 枚ずつ描く（50 作品を一度に描くと画面が止まるため） */
export class PhotoQueue {
  private q: { el: HTMLElement; look: string; w: number; ml?: number }[] = [];
  private raf = 0;

  constructor(private draw: (look: string, w: number, ml?: number) => HTMLCanvasElement | null) {}

  /** 写真の枠（描けるまでは空の枠） */
  frame(look: string, w: number, cls = 'wk-photo', ml?: number): HTMLElement {
    const el = h('span', { class: cls });
    this.q.push({ el, look, w, ml });
    if (!this.raf) this.raf = requestAnimationFrame(() => this.run());
    return el;
  }
  private run(): void {
    this.raf = 0;
    let n = 0;
    while (this.q.length > 0 && n < 2) {
      const x = this.q.shift()!;
      // 画面を閉じて外れた枠は描かない
      if (!x.el.isConnected) continue;
      const c = this.draw(x.look, x.w, x.ml);
      if (c) x.el.append(c);
      n++;
    }
    if (this.q.length > 0) this.raf = requestAnimationFrame(() => this.run());
  }
  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.q = [];
  }
}

/** 一覧の 1 枚（写真・名前・評価・得点） */
export function workTile(w: BarWork, photos: PhotoQueue, onclick: () => void, note?: string): HTMLElement {
  const r = workRank(w);
  return h(
    'button',
    { class: `wk-tile r-${r.toLowerCase()}`, type: 'button', 'data-work': w.id, onclick },
    photos.frame(w.look, 150, undefined, w.ml),
    h('span', { class: 'wk-tile-text' }, note ? h('em', { class: 'wk-note' }, note) : null, h('b', { class: 'wk-tile-name' }, w.name), h('small', { class: 'wk-tile-by' }, w.me ? 'あなたの作品' : w.by), h('span', { class: 'wk-tile-score' }, h('i', null, r), h('b', null, scoreText(w.s)))),
  );
}

/** 展示の理由の札 */
export const showNote = (x: BarShowItem): string => `${BAR_SHOW_NAME[x.tag]}${x.rank ? ` ${x.rank}位` : ''}`;

/** 得点の内訳（配点の順の横棒） */
export function scoreBars(sp: readonly number[]): HTMLElement {
  return h(
    'div',
    { class: 'wk-bars', 'data-work-bars': '' },
    SCORE_PARTS.map((k, i) => {
      const v = sp[i] ?? 0;
      const max = BAR_SCORE_MAX[k];
      return h('div', { class: 'wk-bar' }, h('span', null, BAR_SCORE_NAME[k]), h('i', null, h('u', { style: `width:${Math.min(100, (v / max) * 100).toFixed(1)}%` })), h('b', null, v.toFixed(1), h('small', null, `/${max}`)));
    }),
    (sp[6] ?? 0) < 0 ? h('div', { class: 'wk-bar taste', 'data-work-taste': '' }, h('span', null, '味の減点'), h('small', null, '組み合わせが悪い・酒が薄い'), h('b', null, sp[6]!.toFixed(1))) : null,
  );
}

/** 材料・作り方・外観 */
export function workRecipe(w: BarWork): HTMLElement {
  const l = decodeLook(w.look);
  const secret = w.parts.every(([, ml]) => ml === 0);
  const fact = (k: string, v: string) => h('div', { class: 'wk-fact' }, h('dt', null, k), h('dd', null, v));
  return h(
    'dl',
    { class: 'wk-recipe', 'data-work-recipe': '' },
    h('div', { class: 'wk-fact wk-parts' }, h('dt', null, '材料'), h('dd', null, w.parts.map(([id, ml]) => h('span', null, barLiquid(id)?.name ?? id, ml > 0 ? h('b', null, `${ml.toFixed(1)}ml`) : null)), secret ? h('small', null, '分量は作者の秘密') : null)),
    fact('技法', BAR_TECH_NAME[w.tech]),
    l ? fact('グラス', barGlass(l.glass)?.name ?? '') : null,
    l ? fact('氷', barIce(l.ice)?.name ?? '') : null,
    l && l.garnish.length > 0 ? fact('飾り', l.garnish.map((g) => barGarnish(g)?.name ?? '').join('・')) : null,
    fact('仕上がり', `${w.ml}ml ・ ${(w.abv * 100).toFixed(1)}度 ・ ${w.temp.toFixed(1)}℃`),
  );
}

/** 作品のくわしい画面。actions = 下に並べるボタン */
export function workDetail(w: BarWork, photo: HTMLElement | null, actions: (HTMLElement | null)[], lead?: HTMLElement | null): HTMLElement {
  const n = barStrength(w.grams);
  const like = workLike(w);
  return h(
    'div',
    { class: 'wk-detail', 'data-work-detail': w.id },
    h('div', { class: 'wk-side' }, photo ?? h('span', { class: 'wk-photo' }), h('div', { class: 'wk-score' }, rankBadge(w.s), h('b', { 'data-work-score': '' }, scoreText(w.s), h('small', null, '点')))),
    h(
      'div',
      { class: 'wk-main' },
      lead ?? null,
      h('b', { class: 'wk-name', 'data-work-name': '' }, w.name),
      h('span', { class: 'wk-en' }, w.en),
      h('p', { class: 'wk-say' }, w.say),
      h('div', { class: 'wk-meta' }, h('span', null, `作 ${w.by}${w.me ? '（あなた）' : ''}`), h('span', null, workDate(w.at)), h('span', { 'data-work-stars': '' }, starLine(w)), (w.or ?? 0) > 0 ? h('span', null, `注文 ${num(w.or ?? 0)}回`) : null, h('span', { class: `bar-strong s${n}` }, '強さ ', h('i', null, '●'.repeat(n)), '○'.repeat(5 - n)), like ? h('span', null, `${like}の系譜`) : null),
      workRecipe(w),
      w.sp ? scoreBars(w.sp) : null,
      h('div', { class: 'wk-acts' }, actions),
    ),
  );
}

const MEDAL = ['🥇', '🥈', '🥉'];

/** 作品の順位の 1 行 */
export function boardRow(r: BarBoardRow, photos: PhotoQueue, onclick: () => void): HTMLElement {
  return h(
    'button',
    { class: `wk-row${r.w.me ? ' me' : ''}`, type: 'button', 'data-work-row': String(r.rank), onclick },
    h('span', { class: 'wk-row-rank' }, r.rank <= 3 ? MEDAL[r.rank - 1]! : String(r.rank)),
    photos.frame(r.w.look, 100, 'wk-photo small', r.w.ml),
    h('span', { class: 'wk-row-text' }, h('b', null, r.w.name), h('small', null, `${r.w.by}${r.w.me ? '（あなた）' : ''}`)),
    h('span', { class: `wk-row-score r-${workRank(r.w).toLowerCase()}` }, h('b', null, scoreText(r.w.s)), h('small', null, workRank(r.w))),
  );
}

/** 制作数・制作者の順位の 1 行 */
export function makerRow(r: BarMakerRow, kind: 'made' | 'maker'): HTMLElement {
  return h(
    'div',
    { class: `wk-row${r.me ? ' me' : ''}`, 'data-work-row': String(r.rank) },
    h('span', { class: 'wk-row-rank' }, r.rank <= 3 ? MEDAL[r.rank - 1]! : String(r.rank)),
    h('span', { class: 'wk-row-text' }, h('b', null, `${r.by}${r.me ? '（あなた）' : ''}`), h('small', null, kind === 'made' ? `最高 ${scoreText(r.top)}点` : `${num(r.made)}作 ・ 最高 ${scoreText(r.top)}点`)),
    h('span', { class: 'wk-row-score' }, h('b', null, kind === 'made' ? `${num(r.v)}作` : scoreText(r.v)), h('small', null, kind === 'made' ? '' : `上位${BAR_WORK.best}作の合計`)),
  );
}

export const boardNote = (k: keyof typeof BAR_BOARDS): string => BAR_BOARDS[k].note;
