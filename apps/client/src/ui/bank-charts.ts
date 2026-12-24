// JIRO BANK のグラフ（SVG。年利の推移の階段の線・カジノの純利益の棒）。横幅に合わせて描き、指やマウスを置いた所の値を出す。
// 色は黒い地で見分けられることを確かめた 2 色（金 = 黒字と年利・青 = 赤字）。文字は色で区別しない

import type { BankRatePoint } from '@jiro/core';
import { h } from './dom';
import { rateStr, whenJst, yenFull } from './bank';

const NS = 'http://www.w3.org/2000/svg';
const HOUR = 3_600_000;

type Attrs = Record<string, string | number>;
function s(tag: string, a: Attrs, text?: string): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(a)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

/** 短い額（1.2億・3,400万。軸の目盛り用） */
export function yenShort(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  const f = (v: number, u: string) => `${sign}${(v >= 100 || Number.isInteger(v) ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('ja-JP')}${u}`;
  return a >= 1e12 ? f(a / 1e12, '兆') : a >= 1e8 ? f(a / 1e8, '億') : a >= 1e4 ? f(a / 1e4, '万') : f(a, '');
}

/** 1・2・5 の刻みで、0 から max までの切りのよい目盛りの幅 */
export function niceStep(max: number, count: number): number {
  const raw = Math.max(1, max) / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const k of [1, 2, 5, 10]) if (k * p >= raw) return k * p;
  return 10 * p;
}

interface Plot {
  w: number;
  h: number;
  l: number;
  r: number;
  t: number;
  b: number;
}

/** 幅に合わせて描く箱。at(x) は、横の位置に合う点の値（なければ null） */
function box(cls: string, label: string, height: number, draw: (p: Plot) => { svg: SVGElement[]; at: (x: number) => { x: number; y: number; big: string; small: string } | null }): HTMLElement {
  const tip = h('div', { class: 'jb-tip', hidden: true }, h('b', null, ''), h('small', null, ''));
  const hit = h('div', { class: 'jb-hit', tabindex: '0', role: 'img', 'aria-label': label });
  const holder = h('div', { class: 'jb-plot' });
  const el = h('div', { class: `jb-chart ${cls}`, style: { height: `${height}px` } }, holder, hit, tip);
  let at: ReturnType<typeof draw>['at'] = () => null;
  let hair: SVGElement | null = null;
  let dot: SVGElement | null = null;
  let plot: Plot | null = null;
  let last = 0;
  const show = (x: number) => {
    const r = plot ? at(x) : null;
    if (!r || !plot) return hide();
    last = r.x;
    hair?.setAttribute('transform', `translate(${r.x} 0)`);
    dot?.setAttribute('transform', `translate(${r.x} ${r.y})`);
    hair?.setAttribute('visibility', 'visible');
    dot?.setAttribute('visibility', 'visible');
    (tip.firstElementChild as HTMLElement).textContent = r.big;
    (tip.lastElementChild as HTMLElement).textContent = r.small;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(plot.w - tw, r.x + (r.x > plot.w * 0.6 ? -tw - 10 : 10)))}px`;
  };
  const hide = () => {
    tip.hidden = true;
    hair?.setAttribute('visibility', 'hidden');
    dot?.setAttribute('visibility', 'hidden');
  };
  // offsetX は、画面ごと回しているとき（縦向きのスマホ）も、箱の中の位置になる
  hit.addEventListener('pointermove', (e) => show(e.offsetX));
  hit.addEventListener('pointerdown', (e) => show(e.offsetX));
  hit.addEventListener('pointerleave', hide);
  hit.addEventListener('focus', () => plot && show(plot.w - plot.r));
  hit.addEventListener('blur', hide);
  hit.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    show(last + (e.key === 'ArrowLeft' ? -1 : 1) * Math.max(6, (plot?.w ?? 0) / 40));
  });
  const paint = () => {
    const w = el.clientWidth;
    if (w < 40 || w === plot?.w) return;
    plot = { w, h: height, l: 44, r: 12, t: 24, b: 22 };
    const out = draw(plot);
    at = out.at;
    hair = s('line', { x1: 0, x2: 0, y1: plot.t, y2: height - plot.b, class: 'hair', visibility: 'hidden' });
    dot = s('circle', { r: 4.5, class: 'dot', visibility: 'hidden' });
    const root = s('svg', { width: w, height, viewBox: `0 0 ${w} ${height}` });
    root.append(...out.svg, hair, dot);
    holder.replaceChildren(root);
  };
  new ResizeObserver(paint).observe(el);
  return el;
}

function grid(p: Plot, ticks: number[], y: (v: number) => number, label: (v: number) => string): SVGElement[] {
  return ticks.flatMap((v) => [s('line', { x1: p.l, x2: p.w - p.r, y1: y(v), y2: y(v), class: v === 0 ? 'base' : 'grid' }), s('text', { x: p.l - 6, y: y(v) + 3.5, class: 'tick end' }, label(v))]);
}

/** 年利の推移（階段の線。変わった時刻で段になる） */
export function rateChart(rates: BankRatePoint[], from: number, to: number): HTMLElement {
  const first = rates.filter((r) => r.at <= from).at(-1);
  const pts = [...(first ? [{ ...first, at: from }] : []), ...rates.filter((r) => r.at > from && r.at <= to)];
  if (pts.length === 0 || to <= from) return h('p', { class: 'jb-empty' }, '金利の記録は、これからここに出ます');
  const last = pts.at(-1)!;
  const max = Math.max(100, ...pts.map((r) => r.bp));
  const step = max <= 100 ? 25 : max <= 200 ? 50 : 100;
  const top = Math.ceil(max / step) * step;
  return box('jb-c-rate', `年利の推移。${whenJst(from)} から今まで。今の年利 ${rateStr(last.bp)}`, 190, (p) => {
    const x = (t: number) => p.l + ((t - from) / (to - from)) * (p.w - p.l - p.r);
    const y = (bp: number) => p.t + (1 - bp / top) * (p.h - p.t - p.b);
    let d = `M${x(Math.max(from, pts[0]!.at))} ${y(pts[0]!.bp)}`;
    for (const r of pts.slice(1)) d += `H${x(r.at)}V${y(r.bp)}`;
    d += `H${x(to)}`;
    const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
    return {
      svg: [
        ...grid(p, ticks, y, (v) => `${v / 100}%`),
        s('path', { d: `${d}V${y(0)}H${x(Math.max(from, pts[0]!.at))}Z`, class: 'wash' }),
        s('path', { d, class: 'line' }),
        s('circle', { cx: x(to), cy: y(last.bp), r: 4.5, class: 'dot' }),
        s('text', { x: p.w - p.r - 8, y: y(last.bp) - 9, class: 'val end' }, rateStr(last.bp)),
        s('text', { x: p.l, y: p.h - 6, class: 'tick' }, whenJst(from)),
        s('text', { x: p.w - p.r, y: p.h - 6, class: 'tick end' }, '今'),
      ],
      at: (px) => {
        const t = from + ((Math.min(p.w - p.r, Math.max(p.l, px)) - p.l) / (p.w - p.l - p.r)) * (to - from);
        const r = pts.filter((q) => q.at <= t).at(-1) ?? pts[0]!;
        return { x: x(t), y: y(r.bp), big: rateStr(r.bp), small: `${whenJst(t)}・7 日間の純利益 ${yenShort(r.sum)}円` };
      },
    };
  });
}

/** 1 時間ごとの純利益を 6 時間ずつまとめる（古い順） */
export function profitBuckets(hours: readonly [number, number, number][], now: number, windowHours: number, size = 6): { from: number; to: number; net: number; n: number }[] {
  const cur = Math.floor(now / HOUR);
  const start = cur - windowHours + 1;
  const out = Array.from({ length: Math.ceil(windowHours / size) }, (_, i) => ({ from: (start + i * size) * HOUR, to: Math.min(cur + 1, start + (i + 1) * size) * HOUR, net: 0, n: 0 }));
  for (const [hr, net, n] of hours) {
    const b = out[Math.floor((hr - start) / size)];
    if (!b || hr < start) continue;
    b.net += net;
    b.n += n;
  }
  return out;
}

/** 直近 7 日間のカジノの純利益（6 時間ごとの棒。0 より上が黒字・下が赤字） */
export function profitChart(hours: readonly [number, number, number][], now: number, windowHours: number): HTMLElement {
  const bs = profitBuckets(hours, now, windowHours);
  const hi = Math.max(0, ...bs.map((b) => b.net));
  const lo = Math.min(0, ...bs.map((b) => b.net));
  if (hi === 0 && lo === 0) return h('p', { class: 'jb-empty' }, '直近 7 日間のカジノの純利益はまだありません');
  const step = niceStep(hi - lo, 4);
  const top = Math.ceil(hi / step) * step;
  const bottom = Math.floor(lo / step) * step;
  const total = bs.reduce((a, b) => a + b.net, 0);
  return box('jb-c-profit', `直近 7 日間のカジノの純利益（6 時間ごと）。合計 ${yenFull(total)}`, 190, (p) => {
    const y = (v: number) => p.t + ((top - v) / (top - bottom)) * (p.h - p.t - p.b);
    const slot = (p.w - p.l - p.r) / bs.length;
    const bw = Math.min(24, Math.max(2, slot - 2));
    const cx = (i: number) => p.l + slot * (i + 0.5);
    const ticks: number[] = [];
    for (let v = bottom; v <= top + step / 2; v += step) ticks.push(Math.round(v));
    const bar = (b: { net: number }, i: number): SVGElement[] => {
      if (b.net === 0) return [];
      const y0 = y(0);
      const y1 = y(b.net);
      const len = Math.max(1, Math.abs(y1 - y0));
      const r = Math.min(4, bw / 2, len);
      const k = b.net > 0 ? -1 : 1;
      const x0 = cx(i) - bw / 2;
      return [s('path', { d: `M${x0} ${y0}v${k * (len - r)}q0 ${k * r} ${r} ${k * r}h${bw - 2 * r}q${r} 0 ${r} ${-k * r}v${-k * (len - r)}z`, class: b.net > 0 ? 'pos' : 'neg' })];
    };
    // 日付の目盛りは、日本時間の 0 時をまたぐ所
    const days = bs.flatMap((b, i) => {
      const d0 = Math.ceil((b.from + 9 * HOUR) / (24 * HOUR)) * 24 * HOUR - 9 * HOUR;
      return d0 >= b.from && d0 < b.to ? [{ t: d0, x: p.l + slot * i + ((d0 - b.from) / (b.to - b.from)) * slot }] : [];
    });
    return {
      svg: [
        ...grid(p, ticks, y, yenShort),
        ...bs.flatMap(bar),
        ...days.filter((d, i) => (days.length * 34 > p.w ? i % 2 === 0 : true) && d.x < p.w - p.r - 14).map((d) => s('text', { x: d.x, y: p.h - 6, class: 'tick' }, whenJst(d.t).split(' ')[0]!)),
      ],
      at: (px) => {
        const i = Math.min(bs.length - 1, Math.max(0, Math.floor((px - p.l) / slot)));
        const b = bs[i]!;
        return { x: cx(i), y: y(b.net), big: yenFull(b.net), small: `${whenJst(b.from)}〜${whenJst(b.to).split(' ')[1]}・${b.n.toLocaleString('ja-JP')} 回の勝負` };
      },
    };
  });
}

