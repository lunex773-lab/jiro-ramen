// 統合カジノ G3（2026-12-11。オーナーの指示「場所ごとに作る」）: 大当たりの知らせの画面の演出。
// - 当てた本人: 全画面（ランクの文字・金額が数え上がる・紙吹雪・ファンファーレ）。タップで閉じる
// - ほかの人: いる場所で形を変える
//     ホール・台の部屋・高級カジノ … ランクごとのバナー（高級カジノではファンファーレ。ほかはチャイム）
//     VIP HIGH ROLLER           … 金のカード（右から）
//     通路・ロビー・休憩所・闇取引所 … 館内放送（文字が流れる帯とチャイム）
// - 同時に来たら順番に出す（待っている間は今の知らせを短くする）。1 つの大当たりは 1 回だけ（ID で見分ける）
// - 地下 2 階の大当たりは、地下 2 階に行ったことのない人には場所をぼかす（隠しエレベーターは秘密）

import { BIGWIN_LABEL, UG_GAME_NAME, ugTable, type BigWin, type UgArea } from '@jiro/core';
import type { SfxId } from '../audio/casino-synth';
import { h } from '../ui/dom';

export type BigWinStyle = 'banner' | 'card' | 'pa';

/** 台の場所の言い方（地下 2 階を知らない人には「どこかの特別な台」） */
export function bigWinPlace(w: BigWin, knowsB2: boolean): string {
  const game = UG_GAME_NAME[w.game];
  if (w.lv === 2 && !knowsB2) return `どこかの特別な台・${game}`;
  const t = ugTable(w.tb);
  const name = t ? (w.game === 'slot' ? `スロット ${t.name}` : t.name) : game;
  return `${w.lv === 2 ? '地下2階' : '地下1階'} ${name}`;
}

/** いる場所ごとの知らせの形 */
export function bigWinStyleFor(area: UgArea | null): BigWinStyle {
  if (area === 'vip') return 'card';
  if (area === 'corridor' || area === 'lobby' || area === 'lounge' || area === 'market') return 'pa';
  return 'banner';
}

const yenFull = (n: number) => `¥${Math.floor(n).toLocaleString('ja-JP')}`;

/** 知らせを出す長さ（秒） */
const NOTICE_SEC: Record<BigWin['k'], number> = { big: 6, mega: 8, jackpot: 10, jp: 8 };
/** 本人の全画面の長さ（秒。タップで早く閉じられる） */
const FULL_SEC: Record<BigWin['k'], number> = { big: 7, mega: 9, jackpot: 12, jp: 9 };
/** 待っている知らせがあるときの短い長さ（秒） */
const QUEUED_SEC = 3.5;
const QUEUE_MAX = 4;
/** 本人の全画面を出すまでの間（台の結果を先に見せる） */
const FULL_DELAY_MS = 1200;

export interface BigWinFxOptions {
  /** 知らせを入れる所（地下の画面） */
  root: HTMLElement;
  myId(): string;
  /** 地下 2 階に行ったことがある・今いる */
  knowsB2(): boolean;
  /** 今いる場所 */
  area(): UgArea | null;
  play(id: SfxId): void;
  duck(level: number, sec: number): void;
}

export class BigWinFx {
  private notice: HTMLElement | null = null;
  private noticeTimer = 0;
  private noticeEnd = 0;
  private queue: BigWin[] = [];
  private full: HTMLElement | null = null;
  private fullTimer = 0;
  private fullDelay = 0;
  private raf = 0;
  private seen = new Set<string>();

  constructor(private o: BigWinFxOptions) {}

  /** 大当たりの知らせ。本人なら全画面（true を返す） */
  show(w: BigWin): boolean {
    if (this.seen.has(w.id)) return false;
    this.seen.add(w.id);
    if (this.seen.size > 64) this.seen.delete(this.seen.values().next().value!);
    if (w.k !== 'jp' && w.pid && w.pid === this.o.myId()) {
      // 台の結果の演出を少し見せてから
      window.clearTimeout(this.fullDelay);
      this.fullDelay = window.setTimeout(() => this.showFull(w), FULL_DELAY_MS);
      return true;
    }
    if (this.notice) {
      if (this.queue.length >= QUEUE_MAX) this.queue.shift();
      this.queue.push(w);
      // 今の知らせを短くして次へ
      const left = this.noticeEnd - performance.now();
      if (left > QUEUED_SEC * 1000) this.schedule(QUEUED_SEC * 1000);
      return false;
    }
    this.showNotice(w);
    return false;
  }

  /** いま出している知らせの形（試験用） */
  get current(): BigWinStyle | null {
    return (this.notice?.dataset.bwStyle as BigWinStyle | undefined) ?? null;
  }

  dispose(): void {
    window.clearTimeout(this.noticeTimer);
    window.clearTimeout(this.fullTimer);
    window.clearTimeout(this.fullDelay);
    cancelAnimationFrame(this.raf);
    this.notice?.remove();
    this.full?.remove();
    this.notice = null;
    this.full = null;
    this.queue = [];
  }

  // ───────────── ほかの人の知らせ ─────────────

  private showNotice(w: BigWin): void {
    const area = this.o.area();
    const style = bigWinStyleFor(area);
    const place = bigWinPlace(w, this.o.knowsB2());
    const label = BIGWIN_LABEL[w.k];
    let el: HTMLElement;
    let sec = NOTICE_SEC[w.k];
    if (style === 'pa') {
      const text = `館内放送　ただいま ${place} にて、${w.name} 様が ${label} ${yenFull(w.yen)} を獲得されました。おめでとうございます！`;
      // 文字の長さに合わせて流す（最低 8 秒）
      sec = Math.max(8, Math.min(16, text.length * 0.16));
      el = h(
        'div',
        { class: `bw-notice bw-pa k-${w.k}`, role: 'status' },
        h('span', { class: 'bw-pa-icon', 'aria-hidden': 'true' }, '📢'),
        h('span', { class: 'bw-pa-track' }, h('span', { class: 'bw-pa-text', style: `animation-duration: ${sec}s` }, text)),
      );
    } else if (style === 'card') {
      el = h(
        'div',
        { class: `bw-notice bw-card k-${w.k}`, role: 'status' },
        h('small', { class: 'bw-card-head' }, 'VIP HIGH ROLLER ・ NEWS'),
        h('b', { class: 'bw-rank' }, label),
        h('span', { class: 'bw-who' }, `${w.name} 様`),
        h('b', { class: 'bw-yen' }, yenFull(w.yen)),
        h('small', { class: 'bw-place' }, place),
      );
    } else {
      el = h(
        'div',
        { class: `bw-notice bw-banner k-${w.k}`, role: 'status' },
        h('b', { class: 'bw-rank' }, label),
        h('span', { class: 'bw-line' }, h('span', { class: 'bw-who' }, w.name), h('b', { class: 'bw-yen' }, yenFull(w.yen))),
        h('small', { class: 'bw-place' }, place),
      );
    }
    el.dataset.bwNotice = w.k;
    el.dataset.bwStyle = style;
    el.dataset.bwId = w.id;
    this.o.root.append(el);
    this.notice = el;
    // 音: 高級カジノはファンファーレ（ランクで変える）。ほかはチャイム
    if (style === 'banner' && area === 'grand') {
      this.o.play(w.k === 'big' ? 'bigWin' : 'megaWin');
      this.o.duck(0.4, 3);
    } else {
      this.o.play('chime');
      this.o.duck(0.6, 2);
    }
    this.schedule(this.queue.length > 0 ? QUEUED_SEC * 1000 : sec * 1000);
  }

  private schedule(ms: number): void {
    window.clearTimeout(this.noticeTimer);
    this.noticeEnd = performance.now() + ms;
    this.noticeTimer = window.setTimeout(() => this.nextNotice(), ms);
  }

  private nextNotice(): void {
    const el = this.notice;
    this.notice = null;
    if (el) {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 350);
    }
    const w = this.queue.shift();
    if (w) this.showNotice(w);
  }

  // ───────────── 本人の全画面 ─────────────

  private showFull(w: BigWin): void {
    this.closeFull();
    const t = ugTable(w.tb);
    const yenEl = h('b', { class: 'bw-full-yen', 'data-bw-yen': '' }, yenFull(0));
    const confetti = h(
      'div',
      { class: 'bw-confetti', 'aria-hidden': 'true' },
      Array.from({ length: 36 }, (_, i) => {
        const colors = ['#ffd86b', '#fff3c4', '#ff6b5a', '#b46cff', '#6be0ff', '#ffffff'];
        const left = (i * 37) % 100;
        const delay = ((i * 0.173) % 2.4).toFixed(2);
        const dur = (2.4 + ((i * 0.29) % 1.6)).toFixed(2);
        return h('i', { style: `left:${left}%;background:${colors[i % colors.length]};animation-delay:-${delay}s;animation-duration:${dur}s` });
      }),
    );
    const el = h(
      'div',
      { class: `bw-full k-${w.k}`, role: 'alert', 'data-bw-full': w.k, 'data-bw-id': w.id },
      h('div', { class: 'bw-rays', 'aria-hidden': 'true' }),
      confetti,
      h(
        'div',
        { class: 'bw-full-box' },
        h('small', { class: 'bw-full-congrats' }, 'CONGRATULATIONS'),
        h('b', { class: 'bw-full-rank' }, BIGWIN_LABEL[w.k]),
        h('span', { class: 'bw-full-game' }, t?.name ?? UG_GAME_NAME[w.game]),
        yenEl,
        h('small', { class: 'bw-full-tap' }, 'タップで閉じる'),
      ),
    );
    el.addEventListener('click', () => this.closeFull());
    // 後ろの台に触らせない
    for (const ev of ['pointerdown', 'touchstart'] as const) el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    this.o.root.append(el);
    this.full = el;
    this.o.play(w.k === 'big' ? 'bigWin' : 'megaWin');
    this.o.duck(0.2, FULL_SEC[w.k] * 0.6);
    // 金額を数え上げる（2.2 秒。最後はぴったりの額）
    const start = performance.now();
    const total = Math.floor(w.yen);
    const step = () => {
      const p = Math.min(1, (performance.now() - start) / 2200);
      const e = 1 - Math.pow(1 - p, 3);
      yenEl.textContent = yenFull(p >= 1 ? total : total * e);
      if (p < 1) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
    this.fullTimer = window.setTimeout(() => this.closeFull(), FULL_SEC[w.k] * 1000);
  }

  private closeFull(): void {
    window.clearTimeout(this.fullTimer);
    cancelAnimationFrame(this.raf);
    const el = this.full;
    this.full = null;
    if (!el) return;
    el.classList.add('out');
    window.setTimeout(() => el.remove(), 300);
  }
}
