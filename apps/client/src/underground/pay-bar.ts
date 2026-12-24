// 払う額だけを決めるバー（探偵・緑色の魔人。オーナーの判断 2026-12-25: どの額で何が起きるかは隠す）。
//   左端は引き受けてもらえるいちばん低い額、右端は所持金（1 回に払える上限まで）。目盛りは上 2 桁（1.0億・1.1億…9.9億・10億・11億…）
//   目盛りの間隔・色・文字のどれも、仕事が変わる境目の手がかりにならないようにする（どの額でも同じ見た目）
import { h } from '../ui/dom';
import { yenShort } from './casino-ui';

/** 選べる額（小さい順）。min 〜 max の、上 2 桁の額。min と、丸めた max を必ず含む。払えなければ空 */
export function payStops(min: number, max: number): number[] {
  if (!(min > 0) || max < min) return [];
  const out = [min];
  for (let p = 10 ** Math.floor(Math.log10(min)); p <= max; p *= 10) {
    for (let k = 10; k < 100; k++) {
      const v = (p / 10) * k;
      if (v > min && v <= max) out.push(v);
    }
  }
  return out;
}

export interface PayBar {
  el: HTMLElement;
  /** 選んでいる額（払えなければ null） */
  value(): number | null;
}

export function payBar(o: { min: number; max: number; money: number; value: number | null; tone: 'gold' | 'green'; onChange(v: number): void }): PayBar {
  const stops = payStops(o.min, Math.min(o.max, o.money));
  const last = Math.max(0, stops.length - 1);
  // 前に選んだ額に近い所から（お金が減っていたら右端まで）
  let i = 0;
  if (o.value !== null) while (i < last && stops[i + 1]! <= o.value) i++;
  const out = h('b', { class: 'pay-out', 'data-pay-out': '' });
  const input = h('input', {
    type: 'range',
    min: '0',
    max: String(last),
    step: '1',
    value: String(i),
    disabled: stops.length < 2,
    'data-pay-range': '',
    'aria-label': '払う額',
    oninput: (ev: Event) => set(Number((ev.target as HTMLInputElement).value) || 0),
  }) as HTMLInputElement;
  const minus = h('button', { class: 'btn mini pay-step', 'data-pay-step': '-1', 'aria-label': '少し下げる', onclick: () => set(i - 1) }, '−') as HTMLButtonElement;
  const plus = h('button', { class: 'btn mini pay-step', 'data-pay-step': '1', 'aria-label': '少し上げる', onclick: () => set(i + 1) }, '＋') as HTMLButtonElement;
  const show = (): void => {
    const v = stops[i];
    out.textContent = v === undefined ? '足りません' : yenShort(v);
    input.value = String(i);
    input.setAttribute('aria-valuetext', out.textContent);
    minus.disabled = i <= 0;
    plus.disabled = i >= last;
  };
  const set = (n: number): void => {
    i = Math.max(0, Math.min(last, Math.round(n)));
    show();
    if (stops[i] !== undefined) o.onChange(stops[i]!);
  };
  show();
  const el = h(
    'div',
    { class: `pay-bar ${o.tone}`, 'data-pay-bar': '' },
    h('div', { class: 'pay-head' }, h('span', null, '払う額'), out),
    h('div', { class: 'pay-row' }, minus, input, plus),
    h(
      'div',
      { class: 'pay-ends' },
      h('small', null, yenShort(o.min)),
      h('small', null, stops.length === 0 ? `${yenShort(o.min)}から頼めます` : yenShort(stops[last]!)),
    ),
  );
  return { el, value: () => stops[i] ?? null };
}
