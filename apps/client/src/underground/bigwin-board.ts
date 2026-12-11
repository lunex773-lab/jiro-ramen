// 統合カジノ G3（2026-12-11）: 大型モニターに出す大当たり（高級カジノの北の壁・地下 1 階のバーの上）。
// ふだんは看板と最近の大当たり 3 件。新しい大当たりが来ると、ランクの文字・会社名・金額を点滅させて出す（MEGA WIN 以上は長く）。
// 描き直すのは変わったときと、点滅の間だけ（1 秒に 6 回。iPhone の重さ）

import * as THREE from 'three';
import { BIGWIN_LABEL, UG_GAME_NAME, yenShort, type BigWin } from '@jiro/core';

/** ランクの色（金・紫・虹の代わりの赤金・JP は金） */
export const BIGWIN_COLOR: Record<BigWin['k'], [string, string]> = {
  big: ['#ffe9a0', '#d9a640'],
  mega: ['#f3c8ff', '#b46cff'],
  jackpot: ['#fff1b0', '#ff5a3c'],
  jp: ['#fff6c8', '#ffb300'],
};

export interface BigWinBoardOptions {
  /** 上の看板の文字 */
  title: string;
  /** 看板の下の小さな文字 */
  sub: string;
  /** キャンバスの大きさ（画面の縦横の比に合わせる） */
  w: number;
  h: number;
  /** 台の場所の言い方（地下 2 階を知らない人には隠す） */
  place(w: BigWin): string;
}

export class BigWinBoard {
  readonly tex: THREE.CanvasTexture;
  private cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private wins: BigWin[] = [];
  private flash: { w: BigWin; at: number; dur: number } | null = null;
  private lastDraw = -1;

  constructor(private o: BigWinBoardOptions) {
    this.cv = document.createElement('canvas');
    this.cv.width = o.w;
    this.cv.height = o.h;
    this.ctx = this.cv.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.draw(0);
  }

  /** 最近の大当たり（入ったとき） */
  setWins(list: readonly BigWin[]): void {
    this.wins = [...list].sort((a, b) => b.at - a.at).slice(0, 3);
    if (!this.flash) this.draw(0);
  }

  /** 新しい大当たり（t は描画の時計。秒） */
  push(w: BigWin, t: number): void {
    if (!this.wins.some((x) => x.id === w.id)) this.wins = [w, ...this.wins].slice(0, 3);
    this.flash = { w, at: t, dur: w.k === 'big' ? 10 : 16 };
    this.draw(t);
  }

  /** 毎フレーム（点滅の間だけ描き直す） */
  update(t: number): void {
    if (!this.flash) return;
    if (t - this.flash.at > this.flash.dur) {
      this.flash = null;
      this.draw(t);
      return;
    }
    if (t - this.lastDraw >= 1 / 6) this.draw(t);
  }

  dispose(): void {
    this.tex.dispose();
  }

  private draw(t: number): void {
    this.lastDraw = t;
    const c = this.ctx;
    const W = this.cv.width;
    const H = this.cv.height;
    c.save();
    if (this.flash) this.drawFlash(c, W, H, t);
    else this.drawIdle(c, W, H);
    c.restore();
    this.tex.needsUpdate = true;
  }

  private drawIdle(c: CanvasRenderingContext2D, W: number, H: number): void {
    const bg = c.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#120c04');
    bg.addColorStop(1, '#050302');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = '#b08d57';
    c.lineWidth = 6;
    c.strokeRect(8, 8, W - 16, H - 16);
    const gold = c.createLinearGradient(0, 0, 0, H * 0.3);
    gold.addColorStop(0, '#fff6d8');
    gold.addColorStop(0.5, '#e8c066');
    gold.addColorStop(1, '#9a7020');
    c.fillStyle = gold;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `900 ${Math.round(H * 0.17)}px "Times New Roman", serif`;
    c.fillText(this.o.title, W / 2, H * 0.17);
    c.fillStyle = '#e8dcc0';
    c.font = `600 ${Math.round(H * 0.075)}px sans-serif`;
    c.fillText(this.o.sub, W / 2, H * 0.32);
    c.fillStyle = 'rgba(176, 141, 87, 0.6)';
    c.fillRect(W * 0.08, H * 0.4, W * 0.84, 2);
    const rows = this.wins;
    const rowH = H * 0.17;
    if (rows.length === 0) {
      c.fillStyle = '#9b8c70';
      c.font = `600 ${Math.round(H * 0.08)}px sans-serif`;
      c.fillText('大当たりを待っています…', W / 2, H * 0.66);
      return;
    }
    c.font = `700 ${Math.round(H * 0.07)}px sans-serif`;
    c.fillStyle = '#c9b48a';
    c.textAlign = 'left';
    c.fillText('最近の大当たり', W * 0.08, H * 0.47);
    rows.forEach((w, i) => {
      const y = H * 0.6 + i * rowH;
      const [hi, lo] = BIGWIN_COLOR[w.k];
      c.textAlign = 'left';
      c.fillStyle = lo;
      c.font = `900 ${Math.round(H * 0.08)}px "Arial Black", sans-serif`;
      c.fillText(BIGWIN_LABEL[w.k], W * 0.08, y);
      c.fillStyle = '#f4ecd8';
      c.font = `700 ${Math.round(H * 0.075)}px sans-serif`;
      c.fillText(fit(c, `${w.name}・${w.k === 'jp' ? 'スロット' : UG_GAME_NAME[w.game]}`, W * 0.4), W * 0.36, y);
      c.textAlign = 'right';
      c.fillStyle = hi;
      c.font = `900 ${Math.round(H * 0.085)}px sans-serif`;
      c.fillText(`¥${yenShort(w.yen)}`, W * 0.92, y);
    });
  }

  private drawFlash(c: CanvasRenderingContext2D, W: number, H: number, t: number): void {
    const f = this.flash!;
    const w = f.w;
    const [hi, lo] = BIGWIN_COLOR[w.k];
    const on = Math.floor((t - f.at) * 3) % 2 === 0;
    const bg = c.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, W * 0.6);
    bg.addColorStop(0, on ? '#3a2408' : '#1e1204');
    bg.addColorStop(1, '#050302');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    // 光の筋
    c.globalAlpha = 0.18;
    c.fillStyle = lo;
    const rot = (t - f.at) * 0.6;
    for (let i = 0; i < 12; i++) {
      const a = rot + (i * Math.PI) / 6;
      c.beginPath();
      c.moveTo(W / 2, H / 2);
      c.lineTo(W / 2 + Math.cos(a) * W, H / 2 + Math.sin(a) * W);
      c.lineTo(W / 2 + Math.cos(a + 0.18) * W, H / 2 + Math.sin(a + 0.18) * W);
      c.closePath();
      c.fill();
    }
    c.globalAlpha = 1;
    c.strokeStyle = on ? hi : lo;
    c.lineWidth = 10;
    c.strokeRect(8, 8, W - 16, H - 16);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const g = c.createLinearGradient(0, H * 0.1, 0, H * 0.45);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.4, hi);
    g.addColorStop(1, lo);
    c.fillStyle = g;
    c.font = `900 ${Math.round(H * 0.3)}px "Arial Black", sans-serif`;
    c.shadowColor = 'rgba(0,0,0,0.8)';
    c.shadowBlur = 12;
    c.fillText(BIGWIN_LABEL[w.k], W / 2, H * 0.28);
    c.shadowBlur = 0;
    c.fillStyle = '#fff8e8';
    c.font = `800 ${Math.round(H * 0.1)}px sans-serif`;
    c.fillText(fit(c, `${w.name}　${this.o.place(w)}`, W * 0.9), W / 2, H * 0.56);
    c.fillStyle = hi;
    c.font = `900 ${Math.round(H * 0.17)}px sans-serif`;
    c.fillText(`¥${Math.floor(w.yen).toLocaleString('ja-JP')}`, W / 2, H * 0.78);
  }
}

/** 幅に収まるように後ろを「…」にする */
function fit(c: CanvasRenderingContext2D, s: string, max: number): string {
  if (c.measureText(s).width <= max) return s;
  let t = s;
  while (t.length > 1 && c.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}
