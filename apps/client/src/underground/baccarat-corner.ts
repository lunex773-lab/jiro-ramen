// 地下 2 階の部屋のバカラの台の動く物（統合カジノ G6 2026-12-12）。台（羅紗・縁・掲示板の枠）は grand-scene.ts、ここは動く物だけ:
//   ・羅紗の上のカード: 締め切ると伏せて配られ、絞りが終わる（次の段階・精算になる）とめくれる。3 枚目は横向き
//   ・罫線の電光掲示板: 勝負が終わるたびに描き直す（1 勝負に 1 回だけ。軽い）
// 座った人は台の画面（baccarat-ui.ts）を見る（部屋は描かない）

import * as THREE from 'three';
import { bcCounts, bcDecodeRoad, UG_BC_BOARD, UG_MAP, type BcView } from '@jiro/core';
import { cardImage } from './baccarat-cards';
import { drawRoads, ROAD_BOARD } from './baccarat-road-view';

/** カードを置く所（台の中心からの a・b。プレイヤーは席から見て左、バンカーは右。ディーラーの前）と大きさ（大きめのカード） */
export const BC_CARD_SPOT = { pa: -0.34, ba: 0.34, b: 0.38, w: 0.075, h: 0.105 } as const;
/** 掲示板の画面（台の上の高さ・大きさ） */
export const BC_BOARD_SCREEN = { y: 1.36, w: 0.62, h: 0.4 } as const;

interface Slot {
  mesh: THREE.Mesh;
  tex: THREE.CanvasTexture;
  ctx: CanvasRenderingContext2D;
  /** 描いている絵（'b' は裏・'' は無し） */
  drawn: string;
}

interface Entry {
  slots: Slot[];
  board: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; key: string; name: string; minBet: number };
}

/** 台の向きで、中心からの a（左右）・b（ディーラーへ）を部屋の座標に */
function at(pos: { x: number; z: number }, yaw: number, a: number, b: number): { x: number; z: number } {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  return { x: pos.x + fx * b - fz * a, z: pos.z + fz * b + fx * a };
}

export class BaccaratCorner {
  readonly group = new THREE.Group();
  private tables = new Map<string, Entry>();
  private owned: { dispose(): void }[] = [];

  constructor() {
    const cardGeo = new THREE.PlaneGeometry(BC_CARD_SPOT.w, BC_CARD_SPOT.h);
    cardGeo.rotateX(-Math.PI / 2);
    this.owned.push(cardGeo);
    for (const t of UG_MAP.tables) {
      if (t.game !== 'baccarat') continue;
      const slots: Slot[] = [];
      // p0 p1 p2 b0 b1 b2。3 枚目は横向きで外側
      for (const side of [-1, 1]) {
        const base = side < 0 ? BC_CARD_SPOT.pa : BC_CARD_SPOT.ba;
        for (let i = 0; i < 3; i++) {
          const cv = document.createElement('canvas');
          cv.width = 96;
          cv.height = 134;
          const tex = new THREE.CanvasTexture(cv);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = 4;
          const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, transparent: true, alphaTest: 0.5 });
          const mesh = new THREE.Mesh(cardGeo, mat);
          // 2 枚は並べ、3 枚目はその外側に横向き（席から見て）
          const a = i < 2 ? base + (i - 0.5) * (BC_CARD_SPOT.w + 0.012) : base + side * (BC_CARD_SPOT.w + 0.018 + BC_CARD_SPOT.h / 2);
          const p = at(t.pos, t.yaw, a, BC_CARD_SPOT.b);
          mesh.position.set(p.x, 0.836 + i * 0.0005, p.z);
          mesh.rotation.y = t.yaw + Math.PI + (i === 2 ? Math.PI / 2 : 0);
          mesh.visible = false;
          this.group.add(mesh);
          this.owned.push(mat, tex);
          slots.push({ mesh, tex, ctx: cv.getContext('2d')!, drawn: '' });
        }
      }
      // 罫線の電光掲示板（台の角の柱の上。席の側を向く）
      const cv = document.createElement('canvas');
      cv.width = 512;
      cv.height = 330;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
      const geo = new THREE.PlaneGeometry(BC_BOARD_SCREEN.w, BC_BOARD_SCREEN.h);
      const screen = new THREE.Mesh(geo, mat);
      const bp = at(t.pos, t.yaw, UG_BC_BOARD.a, UG_BC_BOARD.b - 0.026);
      screen.position.set(bp.x, BC_BOARD_SCREEN.y, bp.z);
      // 画面の正面（+z）を席の側（-b）に向ける
      screen.rotation.y = t.yaw + Math.PI;
      this.group.add(screen);
      this.owned.push(geo, mat, tex);
      const entry: Entry = { slots, board: { tex, ctx: cv.getContext('2d')!, key: '', name: t.name, minBet: t.minBet ?? 0 } };
      this.tables.set(t.id, entry);
      this.drawBoard(entry, '', 1, 0);
    }
  }

  /** 台の様子が届いた: カードを置く・めくる・片付ける、罫線を描き直す */
  setView(v: BcView): void {
    const e = this.tables.get(v.id);
    if (!e) return;
    // 絞りの間は伏せたまま（座った人が自分の画面で絞る）。次の段階でその段階の札をめくる
    const upTo = v.phase === 'third' ? 4 : v.phase === 'settle' ? 6 : 0;
    const order = [0, 1, 2, 3, 4, 5];
    for (const i of order) {
      const side = i < 3 ? v.player : v.banker;
      const k = i % 3;
      const card = side[k];
      const slot = e.slots[i]!;
      if (card === undefined || v.phase === 'betting' || v.phase === 'idle' || v.phase === 'shuffle') {
        slot.mesh.visible = false;
        slot.drawn = '';
        continue;
      }
      // めくる: 最初の 2 枚は 3 枚目の段階か精算で、3 枚目は精算で
      const up = v.phase === 'settle' || (upTo >= 4 && k < 2);
      this.paintSlot(slot, up ? card : null);
      slot.mesh.visible = true;
    }
    this.drawBoard(e, v.roads, v.shoeNo, v.shoeLeft);
  }

  private paintSlot(s: Slot, card: number | null): void {
    const key = card === null ? 'b' : String(card);
    if (s.drawn === key) return;
    s.drawn = key;
    const c = s.ctx;
    c.clearRect(0, 0, 96, 134);
    c.drawImage(cardImage(card, 96, 134), 0, 0);
    s.tex.needsUpdate = true;
  }

  /** 掲示板の絵（記録が変わったときだけ描く） */
  private drawBoard(e: Entry, roads: string, shoeNo: number, shoeLeft: number): void {
    const b = e.board;
    const key = `${roads}|${shoeNo}`;
    if (key === b.key) return;
    b.key = key;
    const c = b.ctx;
    const W = 512;
    const H = 330;
    c.fillStyle = '#0b0806';
    c.fillRect(0, 0, W, H);
    // 上の帯: 台の名前と勝ちの数
    const rs = bcDecodeRoad(roads);
    const n = bcCounts(rs);
    c.fillStyle = '#e8c464';
    c.font = "700 22px Georgia, 'Times New Roman', serif";
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText('BACCARAT', 12, 22);
    c.font = '600 14px Arial, sans-serif';
    c.fillStyle = '#cbbd9c';
    c.fillText(`MIN ¥${b.minBet.toLocaleString('en-US')} · SHOE ${shoeNo} · ${shoeLeft}`, 140, 22);
    const chip = (x: number, label: string, color: string, val: number) => {
      c.fillStyle = color;
      c.beginPath();
      c.arc(x, 22, 11, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#fff';
      c.font = '800 13px Arial, sans-serif';
      c.textAlign = 'center';
      c.fillText(label, x, 23);
      c.textAlign = 'left';
      c.font = '800 17px Arial, sans-serif';
      c.fillText(String(val), x + 15, 23);
    };
    chip(372, 'B', '#d0202a', n.B);
    chip(420, 'P', '#1f5fd0', n.P);
    chip(468, 'T', '#16944a', n.T);
    const cell = Math.floor((H - 52) / 12);
    const cols = Math.floor((W - 16) / cell);
    drawRoads(c, { x: Math.floor((W - cols * cell) / 2), y: 46, w: cols * cell, h: cell * 12 }, rs, ROAD_BOARD);
    b.tex.needsUpdate = true;
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.tables.clear();
    this.group.clear();
  }
}
