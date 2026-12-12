// バカラのカードの絵（統合カジノ G6 2026-12-12）。絞る画面・台の上のカード・部屋の 3D のカードで同じ絵を使う。
// マーク（♠♥♦♣）は字ではなく形で描く（端末によって絵文字になったり形が違ったりしないように）。
// 数字の札は本物と同じマークの並び（2〜10）、A は大きなマーク 1 つ、絵札（J・Q・K）は上下が逆さに対になった枠の絵（オリジナル）。
// 裏は白い縁・ワインの赤に金の格子・まん中の楕円に「JG」（JIRO GRAND）の紋。
// 描いた札は大きさごとに覚えておき、何度も描かない（絞っている間は毎フレーム重ねて描くため）

/** 札の縦横の比（本物のトランプ 63 × 88 mm） */
export const CARD_RATIO = 1.4;

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
/** 札の番号の並び（core の cardLabel と同じ: ♠ ♥ ♦ ♣） */
type Suit = 0 | 1 | 2 | 3;

export function cardSuit(c: number): Suit {
  return (Math.floor(c / 13) % 4) as Suit;
}
export function cardRank(c: number): string {
  return RANKS[c % 13]!;
}
export function isRed(c: number): boolean {
  const s = cardSuit(c);
  return s === 1 || s === 2;
}

const INK_RED = '#c8102e';
const INK_BLACK = '#14131a';

/** マークの形（中心 0,0・高さ 1 ほど） */
export function suitPath(ctx: CanvasRenderingContext2D, s: Suit, x: number, y: number, size: number, flip = false): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, flip ? -size : size);
  ctx.beginPath();
  switch (s) {
    case 1: // ハート
      ctx.moveTo(0, 0.5);
      ctx.bezierCurveTo(-0.16, 0.33, -0.5, 0.12, -0.5, -0.14);
      ctx.bezierCurveTo(-0.5, -0.37, -0.33, -0.5, -0.24, -0.5);
      ctx.bezierCurveTo(-0.1, -0.5, -0.02, -0.41, 0, -0.29);
      ctx.bezierCurveTo(0.02, -0.41, 0.1, -0.5, 0.24, -0.5);
      ctx.bezierCurveTo(0.33, -0.5, 0.5, -0.37, 0.5, -0.14);
      ctx.bezierCurveTo(0.5, 0.12, 0.16, 0.33, 0, 0.5);
      break;
    case 2: // ダイヤ（辺を少しへこませる）
      ctx.moveTo(0, -0.52);
      ctx.quadraticCurveTo(0.14, -0.22, 0.39, 0);
      ctx.quadraticCurveTo(0.14, 0.22, 0, 0.52);
      ctx.quadraticCurveTo(-0.14, 0.22, -0.39, 0);
      ctx.quadraticCurveTo(-0.14, -0.22, 0, -0.52);
      break;
    case 0: // スペード
      ctx.moveTo(0, -0.52);
      ctx.bezierCurveTo(0.16, -0.3, 0.5, -0.12, 0.5, 0.12);
      ctx.bezierCurveTo(0.5, 0.31, 0.35, 0.41, 0.22, 0.41);
      ctx.bezierCurveTo(0.12, 0.41, 0.06, 0.37, 0.03, 0.31);
      ctx.quadraticCurveTo(0.05, 0.45, 0.17, 0.52);
      ctx.lineTo(-0.17, 0.52);
      ctx.quadraticCurveTo(-0.05, 0.45, -0.03, 0.31);
      ctx.bezierCurveTo(-0.06, 0.37, -0.12, 0.41, -0.22, 0.41);
      ctx.bezierCurveTo(-0.35, 0.41, -0.5, 0.31, -0.5, 0.12);
      ctx.bezierCurveTo(-0.5, -0.12, -0.16, -0.3, 0, -0.52);
      break;
    case 3: // クラブ（丸 3 つと軸）
      ctx.arc(0, -0.25, 0.235, 0, Math.PI * 2);
      ctx.moveTo(-0.03, 0.1);
      ctx.arc(-0.255, 0.1, 0.235, 0, Math.PI * 2);
      ctx.moveTo(0.49, 0.1);
      ctx.arc(0.255, 0.1, 0.235, 0, Math.PI * 2);
      ctx.moveTo(-0.12, -0.05);
      ctx.lineTo(0.12, -0.05);
      ctx.lineTo(0.12, 0.2);
      ctx.lineTo(-0.12, 0.2);
      ctx.closePath();
      ctx.moveTo(0.04, 0.22);
      ctx.quadraticCurveTo(0.06, 0.44, 0.18, 0.52);
      ctx.lineTo(-0.18, 0.52);
      ctx.quadraticCurveTo(-0.06, 0.44, -0.04, 0.22);
      ctx.closePath();
      break;
  }
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 札の形（角の丸い四角）の道 */
export function cardShape(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  roundRect(ctx, x, y, w, h, w * 0.07);
}

/** マークの並び（札の幅・高さの割合。y が 0.5 より下のマークは逆さ） */
const PIPS: Record<number, [number, number][]> = {
  2: [[0.5, 0.2], [0.5, 0.8]],
  3: [[0.5, 0.2], [0.5, 0.5], [0.5, 0.8]],
  4: [[0.32, 0.2], [0.68, 0.2], [0.32, 0.8], [0.68, 0.8]],
  5: [[0.32, 0.2], [0.68, 0.2], [0.5, 0.5], [0.32, 0.8], [0.68, 0.8]],
  6: [[0.32, 0.2], [0.68, 0.2], [0.32, 0.5], [0.68, 0.5], [0.32, 0.8], [0.68, 0.8]],
  7: [[0.32, 0.2], [0.68, 0.2], [0.5, 0.35], [0.32, 0.5], [0.68, 0.5], [0.32, 0.8], [0.68, 0.8]],
  8: [[0.32, 0.2], [0.68, 0.2], [0.5, 0.35], [0.32, 0.5], [0.68, 0.5], [0.5, 0.65], [0.32, 0.8], [0.68, 0.8]],
  9: [[0.32, 0.2], [0.68, 0.2], [0.32, 0.4], [0.68, 0.4], [0.5, 0.5], [0.32, 0.6], [0.68, 0.6], [0.32, 0.8], [0.68, 0.8]],
  10: [[0.32, 0.2], [0.68, 0.2], [0.5, 0.3], [0.32, 0.4], [0.68, 0.4], [0.32, 0.6], [0.68, 0.6], [0.5, 0.7], [0.32, 0.8], [0.68, 0.8]],
};

/** 札の表を描く（x, y の位置に w × h） */
export function drawFace(ctx: CanvasRenderingContext2D, c: number, x: number, y: number, w: number, h: number): void {
  const s = cardSuit(c);
  const r = c % 13;
  const ink = isRed(c) ? INK_RED : INK_BLACK;
  ctx.save();
  cardShape(ctx, x, y, w, h);
  const bg = ctx.createLinearGradient(x, y, x + w * 0.3, y + h);
  bg.addColorStop(0, '#fffefa');
  bg.addColorStop(1, '#f2eee3');
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = Math.max(1, w * 0.012);
  ctx.strokeStyle = '#c9c1ad';
  ctx.stroke();
  ctx.clip();
  ctx.translate(x, y);
  // 角の数字とマーク（4 隅すべて。上の 2 つはそのまま、下の 2 つは逆さ。どの角を絞っても数字が見える）
  const idx = (flip: boolean, ix: number) => {
    ctx.save();
    if (flip) {
      ctx.translate(w, h);
      ctx.rotate(Math.PI);
    }
    ctx.fillStyle = ink;
    const fs = w * (r === 9 ? 0.17 : 0.2);
    ctx.font = `700 ${fs}px Georgia, 'Times New Roman', serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    if (r === 9) {
      // 10 は字を詰める
      ctx.save();
      ctx.translate(ix, h * 0.135);
      ctx.scale(0.82, 1);
      ctx.fillText('10', 0, 0);
      ctx.restore();
    } else ctx.fillText(RANKS[r]!, ix, h * 0.135);
    suitPath(ctx, s, ix, h * 0.195, w * 0.12);
    ctx.fill();
    ctx.restore();
  };
  for (const flip of [false, true]) {
    idx(flip, w * 0.115);
    idx(flip, w * 0.885);
  }
  ctx.fillStyle = ink;
  if (r === 0) {
    // A: まん中に大きなマーク（スペードは飾りの輪）
    if (s === 0) {
      ctx.save();
      ctx.strokeStyle = ink;
      ctx.lineWidth = w * 0.012;
      ctx.beginPath();
      ctx.ellipse(w / 2, h / 2, w * 0.3, w * 0.3, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = w * 0.005;
      ctx.beginPath();
      ctx.ellipse(w / 2, h / 2, w * 0.33, w * 0.33, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    suitPath(ctx, s, w / 2, h / 2, w * (s === 0 ? 0.42 : 0.36));
    ctx.fill();
  } else if (r <= 9) {
    const n = r + 1;
    const ps = w * (n >= 9 ? 0.19 : 0.21);
    for (const [px, py] of PIPS[n]!) {
      suitPath(ctx, s, w * px, h * (0.02 + py * 0.96), ps, py > 0.5);
      ctx.fill();
    }
  } else drawCourt(ctx, c, w, h);
  ctx.restore();
}

/** 絵札（オリジナルの意匠: 上下が対になった枠に大きな字・冠・帯。人物の絵は描かない） */
function drawCourt(ctx: CanvasRenderingContext2D, c: number, w: number, h: number): void {
  const s = cardSuit(c);
  const r = c % 13;
  const red = isRed(c);
  const ink = red ? INK_RED : INK_BLACK;
  const gold = '#c99a2e';
  const accent = red ? '#1f3f8f' : '#b3202e';
  const fx = w * 0.21;
  const fy = h * 0.1;
  const fw = w * 0.58;
  const fh = h * 0.8;
  // 枠（地は淡い金、金の線と色の線）
  ctx.save();
  roundRect(ctx, fx, fy, fw, fh, w * 0.03);
  const g = ctx.createLinearGradient(0, fy, 0, fy + fh);
  g.addColorStop(0, '#fbf1d6');
  g.addColorStop(0.5, '#f3e2b4');
  g.addColorStop(1, '#fbf1d6');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = w * 0.014;
  ctx.strokeStyle = gold;
  ctx.stroke();
  ctx.lineWidth = w * 0.006;
  ctx.strokeStyle = ink;
  roundRect(ctx, fx + w * 0.022, fy + w * 0.022, fw - w * 0.044, fh - w * 0.044, w * 0.02);
  ctx.stroke();
  // まん中の帯（斜めの線で上下を分ける）
  ctx.beginPath();
  ctx.moveTo(fx + w * 0.03, fy + fh * 0.56);
  ctx.lineTo(fx + fw - w * 0.03, fy + fh * 0.44);
  ctx.lineWidth = w * 0.01;
  ctx.strokeStyle = gold;
  ctx.stroke();
  // 上半分と、逆さの下半分
  for (const flip of [false, true]) {
    ctx.save();
    if (flip) {
      ctx.translate(w, h);
      ctx.rotate(Math.PI);
    }
    const cx = w / 2;
    // 冠（K は 5 つの山、Q は 3 つの山と玉、J は帽子の羽）
    const cy = h * 0.2;
    const cw = w * 0.3;
    ctx.fillStyle = gold;
    ctx.strokeStyle = '#7a5a12';
    ctx.lineWidth = w * 0.006;
    ctx.beginPath();
    if (r === 12) {
      ctx.moveTo(cx - cw / 2, cy + w * 0.07);
      for (let i = 0; i <= 4; i++) {
        const px = cx - cw / 2 + (cw * i) / 4;
        ctx.lineTo(px, cy - (i % 2 === 0 ? w * 0.05 : w * 0.0));
        if (i < 4) ctx.lineTo(px + cw / 8, cy + w * 0.03);
      }
      ctx.lineTo(cx + cw / 2, cy + w * 0.07);
    } else if (r === 11) {
      ctx.moveTo(cx - cw * 0.4, cy + w * 0.07);
      ctx.lineTo(cx - cw * 0.45, cy - w * 0.02);
      ctx.lineTo(cx - cw * 0.18, cy + w * 0.03);
      ctx.lineTo(cx, cy - w * 0.05);
      ctx.lineTo(cx + cw * 0.18, cy + w * 0.03);
      ctx.lineTo(cx + cw * 0.45, cy - w * 0.02);
      ctx.lineTo(cx + cw * 0.4, cy + w * 0.07);
    } else {
      ctx.moveTo(cx - cw * 0.4, cy + w * 0.07);
      ctx.quadraticCurveTo(cx - cw * 0.3, cy - w * 0.03, cx + cw * 0.1, cy - w * 0.02);
      ctx.quadraticCurveTo(cx + cw * 0.55, cy - w * 0.08, cx + cw * 0.45, cy - w * 0.12);
      ctx.quadraticCurveTo(cx + cw * 0.6, cy - w * 0.02, cx + cw * 0.4, cy + w * 0.07);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 冠の玉
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(cx, cy + w * 0.045, w * 0.018, 0, Math.PI * 2);
    ctx.fill();
    // 大きな字
    ctx.fillStyle = ink;
    ctx.font = `700 ${w * 0.3}px Georgia, 'Times New Roman', serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(RANKS[r]!, cx, h * 0.415);
    // 字の横のマーク
    suitPath(ctx, s, fx + w * 0.09, h * 0.33, w * 0.08);
    ctx.fill();
    suitPath(ctx, s, fx + fw - w * 0.09, h * 0.33, w * 0.08);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/** 札の裏を描く（白い縁・ワインの赤・金の格子・まん中の紋） */
export function drawBack(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  cardShape(ctx, x, y, w, h);
  ctx.fillStyle = '#fbf8f0';
  ctx.fill();
  ctx.lineWidth = Math.max(1, w * 0.012);
  ctx.strokeStyle = '#c9c1ad';
  ctx.stroke();
  const m = w * 0.065;
  roundRect(ctx, x + m, y + m, w - m * 2, h - m * 2, w * 0.035);
  const g = ctx.createRadialGradient(x + w / 2, y + h / 2, w * 0.1, x + w / 2, y + h / 2, h * 0.6);
  g.addColorStop(0, '#8e1426');
  g.addColorStop(1, '#5a0814');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.clip();
  // 金の格子（斜め）
  ctx.strokeStyle = 'rgba(226, 186, 96, 0.38)';
  ctx.lineWidth = Math.max(0.6, w * 0.006);
  const step = w * 0.075;
  ctx.beginPath();
  for (let k = -h; k < w + h; k += step) {
    ctx.moveTo(x + k, y);
    ctx.lineTo(x + k + h, y + h);
    ctx.moveTo(x + k, y + h);
    ctx.lineTo(x + k + h, y);
  }
  ctx.stroke();
  // 格子の交わる所の小さな点
  ctx.fillStyle = 'rgba(255, 226, 150, 0.5)';
  for (let i = 0; i * step < w + step; i++)
    for (let j = 0; j * step < h + step; j++) {
      const px = x + i * step + ((j % 2) * step) / 2;
      const py = y + (j * step) / 2;
      ctx.fillRect(px - w * 0.004, py - w * 0.004, w * 0.008, w * 0.008);
    }
  // 内側の金の枠
  ctx.strokeStyle = '#d9b25a';
  ctx.lineWidth = w * 0.012;
  roundRect(ctx, x + m * 1.6, y + m * 1.6, w - m * 3.2, h - m * 3.2, w * 0.025);
  ctx.stroke();
  // まん中の楕円の紋「JG」
  ctx.beginPath();
  ctx.ellipse(x + w / 2, y + h / 2, w * 0.2, w * 0.26, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#3e0510';
  ctx.fill();
  ctx.lineWidth = w * 0.016;
  ctx.strokeStyle = '#e2bd66';
  ctx.stroke();
  ctx.fillStyle = '#f0cf7c';
  ctx.font = `700 ${w * 0.17}px Georgia, 'Times New Roman', serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('JG', x + w / 2, y + h / 2 + w * 0.01);
  ctx.restore();
}

/** 描いた札を大きさごとに覚えておく（null は裏） */
const cache = new Map<string, HTMLCanvasElement>();

export function cardImage(c: number | null, w: number, h: number): HTMLCanvasElement {
  const W = Math.max(8, Math.round(w));
  const H = Math.max(8, Math.round(h));
  const key = `${c ?? 'b'}:${W}x${H}`;
  let cv = cache.get(key);
  if (cv) {
    // よく使うものを後ろへ（古いものから捨てる）
    cache.delete(key);
    cache.set(key, cv);
    return cv;
  }
  cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  if (c === null) drawBack(ctx, 0, 0, W, H);
  else drawFace(ctx, c, 0, 0, W, H);
  cache.set(key, cv);
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  return cv;
}

/** 札の点（バカラ: 10・絵札は 0） */
export function bcPoint(c: number): number {
  const r = c % 13;
  return r >= 9 ? 0 : r + 1;
}

/** 札の名前（読み上げ・説明） */
export function cardName(c: number): string {
  return `${['スペード', 'ハート', 'ダイヤ', 'クラブ'][cardSuit(c)]}の${cardRank(c)}`;
}
