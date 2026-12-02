// 地下のカジノの画面で共通の部品（オーナーの指示 2026-12-02: 写真を参考に、全画面の台の画面にする）。
// トランプ（角に数字とマーク・まん中に大きいマーク・裏は模様）・名前の頭文字の丸いアイコン・チップの印
import { h } from '../ui/dom';

/** "♠A" のような名前から、トランプの札を作る（null は裏） */
export function playingCard(label: string | null, extra = ''): HTMLElement {
  if (label === null) return h('div', { class: `pc back${extra}` }, h('div', { class: 'pc-pat' }));
  const suit = label.slice(0, 1);
  const rank = label.slice(1);
  const red = suit === '♥' || suit === '♦';
  return h(
    'div',
    { class: `pc${red ? ' red' : ''}${extra}`, title: label, 'data-card': label },
    h('span', { class: 'pc-c' }, h('b', null, rank), h('i', null, suit)),
    h('span', { class: 'pc-m' }, suit),
  );
}

/** 名前の頭文字の丸いアイコン（顔の絵の代わり。名前から色を決める） */
export function avatar(name: string, extra = ''): HTMLElement {
  let hsh = 0;
  for (const ch of name) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hsh % 360;
  const initial = [...name.replace(/^(株式会社|有限会社)/, '').trim()][0] ?? '?';
  return h('div', { class: `cas-av${extra}`, style: `--av-h:${hue}` }, initial);
}

/** 金額を短く（¥1.2万・¥350万・¥1.5億） */
export function yenShort(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 100_000_000) return `${sign}¥${trim(a / 100_000_000)}億`;
  if (a >= 10_000) return `${sign}¥${trim(a / 10_000)}万`;
  return `${sign}¥${a.toLocaleString('ja-JP')}`;
}

function trim(n: number): string {
  return n >= 100 ? Math.round(n).toLocaleString('ja-JP') : (Math.round(n * 10) / 10).toString();
}

/** チップの印（金額つき） */
export function chipTag(amount: number, extra = ''): HTMLElement {
  return h('div', { class: `cas-chip${extra}` }, h('span', { class: 'cas-chip-dot' }), yenShort(amount));
}
