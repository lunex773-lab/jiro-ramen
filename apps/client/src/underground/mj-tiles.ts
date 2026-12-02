// 麻雀の牌の絵（オーナーの指示 2026-12-02: 写真のような本物らしい牌）。牌の面を SVG で描く（萬子は漢数字と赤い「萬」、
// 筒子は輪の模様、索子は竹の棒、字牌は漢字。白は青い枠、發は緑、中は赤。赤ドラは赤で描く）。裏はオレンジ。
// 同じ種類の絵は一度だけ作って使い回す
import { isRed, kindOf, tileLabel } from '@jiro/core';
import { h } from '../ui/dom';

const W = 60;
const H = 80;
const NUM = ['一', '二', '三', '四', '伍', '六', '七', '八', '九'];
const C_BLUE = '#1f4c9a';
const C_GREEN = '#1f7a3e';
const C_RED = '#cf2222';
const C_INK = '#1a1a22';

const cache = new Map<string, string>();

/** 筒子の輪（外の色・白・まん中の点） */
function ring(x: number, y: number, r: number, color: string): string {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/><circle cx="${x}" cy="${y}" r="${(r * 0.66).toFixed(2)}" fill="#fff"/><circle cx="${x}" cy="${y}" r="${(r * 0.4).toFixed(2)}" fill="${color}"/><circle cx="${x}" cy="${y}" r="${(r * 0.14).toFixed(2)}" fill="#fff"/>`;
}

/** 索子の竹（節の線と白い光） */
function stick(x: number, y: number, hgt: number, color: string, wd = 7): string {
  const x0 = x - wd / 2;
  const y0 = y - hgt / 2;
  return (
    `<rect x="${x0}" y="${y0}" width="${wd}" height="${hgt}" rx="${wd / 2}" fill="${color}"/>` +
    `<rect x="${x0 - 0.6}" y="${y - 1}" width="${wd + 1.2}" height="2" rx="1" fill="${color}" stroke="#fff" stroke-width="0.6"/>` +
    `<rect x="${x - 0.8}" y="${y0 + 2}" width="1.6" height="${hgt - 4}" rx="0.8" fill="rgba(255,255,255,0.55)"/>`
  );
}

const PIN: [number, number, number, string][][] = [
  [[30, 40, 22, C_RED]],
  [[30, 22, 12, C_GREEN], [30, 58, 12, C_BLUE]],
  [[15, 15, 9.5, C_BLUE], [30, 40, 9.5, C_RED], [45, 65, 9.5, C_GREEN]],
  [[18, 22, 10.5, C_BLUE], [42, 22, 10.5, C_GREEN], [18, 58, 10.5, C_GREEN], [42, 58, 10.5, C_BLUE]],
  [[16, 17, 9, C_BLUE], [44, 17, 9, C_GREEN], [30, 40, 9, C_RED], [16, 63, 9, C_GREEN], [44, 63, 9, C_BLUE]],
  [[18, 14, 8.5, C_GREEN], [42, 14, 8.5, C_GREEN], [18, 42, 8.5, C_RED], [42, 42, 8.5, C_RED], [18, 65, 8.5, C_RED], [42, 65, 8.5, C_RED]],
  [[13, 11, 7.5, C_GREEN], [30, 19, 7.5, C_GREEN], [47, 27, 7.5, C_GREEN], [18, 47, 8, C_RED], [42, 47, 8, C_RED], [18, 67, 8, C_RED], [42, 67, 8, C_RED]],
  [[18, 11, 8, C_BLUE], [42, 11, 8, C_BLUE], [18, 30, 8, C_BLUE], [42, 30, 8, C_BLUE], [18, 50, 8, C_BLUE], [42, 50, 8, C_BLUE], [18, 69, 8, C_BLUE], [42, 69, 8, C_BLUE]],
  [[13, 15, 8, C_BLUE], [30, 15, 8, C_BLUE], [47, 15, 8, C_BLUE], [13, 40, 8, C_RED], [30, 40, 8, C_RED], [47, 40, 8, C_RED], [13, 65, 8, C_GREEN], [30, 65, 8, C_GREEN], [47, 65, 8, C_GREEN]],
];

const SOU: [number, number, number, boolean?][][] = [
  [],
  [[30, 22, 26], [30, 58, 26]],
  [[30, 22, 26], [20, 58, 26], [40, 58, 26]],
  [[20, 22, 26], [40, 22, 26], [20, 58, 26], [40, 58, 26]],
  [[16, 22, 26], [44, 22, 26], [30, 40, 22, true], [16, 58, 26], [44, 58, 26]],
  [[14, 22, 26], [30, 22, 26], [46, 22, 26], [14, 58, 26], [30, 58, 26], [46, 58, 26]],
  [[30, 13, 18, true], [14, 41, 20], [30, 41, 20], [46, 41, 20], [14, 66, 20], [30, 66, 20], [46, 66, 20]],
  [[11, 22, 26], [23, 22, 26], [37, 22, 26], [49, 22, 26], [11, 58, 26], [23, 58, 26], [37, 58, 26], [49, 58, 26]],
  [[14, 14, 20], [30, 14, 20, true], [46, 14, 20], [14, 40, 20], [30, 40, 20, true], [46, 40, 20], [14, 66, 20], [30, 66, 20, true], [46, 66, 20]],
];

function face(kind: number, red: boolean): string {
  const key = `${kind}${red ? 'r' : ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let body = '';
  if (kind < 9) {
    // 萬子: 漢数字（赤五は赤）と赤い「萬」
    body = `<text x="30" y="34" text-anchor="middle" font-size="30" font-weight="900" font-family="'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP',serif" fill="${red ? C_RED : C_INK}">${NUM[kind]}</text><text x="30" y="72" text-anchor="middle" font-size="31" font-weight="900" font-family="'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP',serif" fill="${C_RED}">萬</text>`;
  } else if (kind < 18) {
    const n = kind - 9;
    body = PIN[n]!.map(([x, y, r, c]) => ring(x, y, r, red ? C_RED : c)).join('');
  } else if (kind < 27) {
    const n = kind - 18;
    if (n === 0) {
      // 一索: 大きな竹と赤い飾り
      body = `${stick(30, 40, 54, C_GREEN, 12)}<circle cx="30" cy="16" r="5" fill="${C_RED}"/><circle cx="30" cy="64" r="5" fill="${C_RED}"/>`;
    } else body = SOU[n]!.map(([x, y, hg, mid]) => stick(x, y, hg, red ? C_RED : mid ? C_RED : C_GREEN)).join('');
  } else {
    const hk = kind - 27;
    if (hk === 4) body = `<rect x="12" y="14" width="36" height="52" rx="3" fill="none" stroke="${C_BLUE}" stroke-width="3.5"/><rect x="17" y="19" width="26" height="42" rx="2" fill="none" stroke="${C_BLUE}" stroke-width="1.5"/>`;
    else {
      const ch = ['東', '南', '西', '北', '', '發', '中'][hk]!;
      const col = hk === 5 ? C_GREEN : hk === 6 ? C_RED : C_INK;
      body = `<text x="30" y="56" text-anchor="middle" font-size="40" font-weight="900" font-family="'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP',serif" fill="${col}">${ch}</text>`;
    }
  }
  const svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;
  cache.set(key, svg);
  return svg;
}

/** 牌（null は裏）。extra は大きさ・向きのクラス（' sm' ' md' ' lg' ' side' など） */
export function mtile(tile: number | null, extra = ''): HTMLElement {
  if (tile === null) return h('div', { class: `mt back${extra}` });
  const el = h('div', { class: `mt${extra}`, title: tileLabel(tile), 'data-kind': String(kindOf(tile)) });
  el.innerHTML = face(kindOf(tile), isRed(tile));
  return el;
}
