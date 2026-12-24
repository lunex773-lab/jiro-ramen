// 地下 1 階のバーの展示（docs/BAR_PLAN.md 2 回目 2026-12-24）: カウンターの西と東に 4 つずつ、ガラスのドームに入ったカクテル。
// 並ぶ作品はサーバーが選ぶ（世界の上位・週間の上位・高評価・新着・気まぐれ）。画像は使わず、作品の見た目から同じ 3D を作る。
// 近づいたときに 1 度だけ問い合わせ、作品のない台は出さない

import * as THREE from 'three';
import { BAR_SHOW_NAME, barLiquid, decodeLook, UG_MAP, workRank, type BarRank, type BarShowItem } from '@jiro/core';
import { createDrink, mlFill, std } from '../render/models/drink';
import { canvasTexture } from '../render/models/textures';

const TOP = 1.08;
/** 飾りは本物より大きく（通路から見えるように） */
const K = 1.45;
const DOME = { r: 0.13, h: 0.4 };
const RANK_COLOR: Record<BarRank, string> = { LEGENDARY: '#ff9df2', MASTERPIECE: '#ffd34a', EXCELLENT: '#ffb14a', GREAT: '#8fd6ff', GOOD: '#9be3a4', NORMAL: '#e6d6b8', POOR: '#b9a582' };

/** 展示の台の場所（西の辺 4 つ・東の辺 4 つ。北から）。face = 札の向き */
export function showSpots(): { x: number; z: number; face: 1 | -1 }[] {
  const c = UG_MAP.bar.counter;
  const T = UG_MAP.bar.counterT;
  const zs = [8.5, 9.5, 10.5, 11.5];
  return [...zs.map((z) => ({ x: c.x0 + T / 2, z, face: -1 as const })), ...zs.map((z) => ({ x: c.x1 - T / 2, z, face: 1 as const }))];
}

/** 台 i の、狙うための箱（カウンターの箱より少し外へ出して、バーテンダーより先に当たるように） */
export function showBox(i: number): { min: [number, number, number]; max: [number, number, number] } {
  const s = showSpots()[i]!;
  const c = UG_MAP.bar.counter;
  const x0 = s.face < 0 ? c.x0 - 0.03 : s.x - 0.16;
  const x1 = s.face < 0 ? s.x + 0.16 : c.x1 + 0.03;
  return { min: [x0, 0.95, s.z - 0.22], max: [x1, 1.72, s.z + 0.22] };
}

export class BarShowcase {
  readonly group = new THREE.Group();
  private spins: THREE.Object3D[] = [];
  private own: { dispose(): void }[] = [];
  private items: BarShowItem[] = [];
  private key = '';

  get list(): readonly BarShowItem[] {
    return this.items;
  }

  setItems(items: readonly BarShowItem[]): void {
    const spots = showSpots();
    const l = items.slice(0, spots.length);
    const key = l.map((x) => `${x.w.id}:${x.tag}:${x.rank ?? ''}`).join('|');
    this.items = l;
    if (key === this.key) return;
    this.key = key;
    this.clear();
    if (l.length === 0) return;
    const brass = std('bar-brass', { color: '#c9a24a', metalness: 0.7, roughness: 0.3 });
    const black = std('show-black', { color: '#0d0907', roughness: 0.3, metalness: 0.2 });
    const base = this.mine(new THREE.CylinderGeometry(DOME.r + 0.018, DOME.r + 0.03, 0.05, 32));
    const ring = this.mine(new THREE.TorusGeometry(DOME.r + 0.004, 0.007, 8, 36).rotateX(Math.PI / 2));
    const knob = this.mine(new THREE.SphereGeometry(0.014, 12, 10));
    const dome = this.mine(new THREE.CylinderGeometry(DOME.r, DOME.r, DOME.h - DOME.r, 32, 1, true).translate(0, (DOME.h - DOME.r) / 2, 0));
    const cap = this.mine(new THREE.SphereGeometry(DOME.r, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, DOME.h - DOME.r, 0));
    const glass = this.mine(new THREE.MeshStandardMaterial({ color: '#eaf4ff', transparent: true, opacity: 0.09, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide }));
    const plate = this.mine(new THREE.PlaneGeometry(0.36, 0.115));
    const pool = this.mine(new THREE.CircleGeometry(DOME.r, 28).rotateX(-Math.PI / 2));
    l.forEach((it, i) => {
      const s = spots[i]!;
      const g = new THREE.Group();
      g.position.set(s.x, TOP, s.z);
      const add = (geo: THREE.BufferGeometry, m: THREE.Material, y: number) => {
        const o = new THREE.Mesh(geo, m);
        o.position.y = y;
        g.add(o);
        return o;
      };
      add(base, black, 0.025);
      add(ring, brass, 0.052);
      add(knob, brass, 0.05 + DOME.h + 0.01);
      const rank = workRank(it.w);
      // 台の面は、評価の色にほのかに光る
      const lit = this.mine(new THREE.MeshBasicMaterial({ color: RANK_COLOR[rank], transparent: true, opacity: 0.32, toneMapped: false }));
      add(pool, lit, 0.0515);
      add(dome, glass, 0.05).renderOrder = 6;
      add(cap, glass, 0.05).renderOrder = 6;
      const look = decodeLook(it.w.look);
      if (look) {
        const d = createDrink(look, mlFill(look, it.w.ml));
        const box = new THREE.Box3().setFromObject(d);
        // 背の高いグラスも、ドームの中に収める
        const k = Math.min(K, (DOME.h - 0.05) / Math.max(0.05, box.max.y), (DOME.r * 0.92) / Math.max(0.02, box.max.x, -box.min.x, box.max.z, -box.min.z));
        d.scale.setScalar(k);
        const spin = new THREE.Group();
        spin.position.y = 0.053;
        spin.add(d);
        g.add(spin);
        this.spins.push(spin);
      }
      const sign = new THREE.Mesh(plate, this.mine(new THREE.MeshBasicMaterial({ map: this.sign(it, rank), toneMapped: false })));
      sign.position.set(s.face * (UG_MAP.bar.counterT / 2 + 0.062), -0.085, 0);
      sign.rotation.y = (s.face * Math.PI) / 2;
      g.add(sign);
      this.group.add(g);
    });
  }

  /** 金の札: 展示の理由・名前・作者・得点 */
  private sign(it: BarShowItem, rank: BarRank): THREE.Texture {
    const t = canvasTexture(512, 164, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#1d130b');
      g.addColorStop(1, '#0b0705');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      c.strokeStyle = '#d4aa5c';
      c.lineWidth = 6;
      c.strokeRect(6, 6, w - 12, h - 12);
      c.textBaseline = 'middle';
      c.textAlign = 'left';
      c.fillStyle = '#d4aa5c';
      c.font = '700 24px sans-serif';
      c.fillText(`${BAR_SHOW_NAME[it.tag]}${it.rank ? ` ${it.rank}位` : ''}`, 24, 34, w - 48);
      c.fillStyle = '#fff2d6';
      c.font = '800 42px sans-serif';
      c.fillText(it.w.name, 24, 80, w - 48);
      c.font = '700 26px sans-serif';
      c.fillStyle = '#c9b48a';
      c.fillText(it.w.by, 24, 130, w - 230);
      c.textAlign = 'right';
      c.fillStyle = RANK_COLOR[rank];
      c.font = '900 34px sans-serif';
      c.fillText(it.w.s.toFixed(2), w - 24, 128, 180);
    });
    this.own.push(t);
    return t;
  }

  private mine<T extends { dispose(): void }>(x: T): T {
    this.own.push(x);
    return x;
  }

  /** 近くにいるときだけ描く・ゆっくり回す */
  update(dt: number, eye: { x: number; z: number }): void {
    const c = UG_MAP.bar.center;
    this.group.visible = Math.hypot(eye.x - c.x, eye.z - c.z) < 11;
    if (!this.group.visible) return;
    for (const s of this.spins) s.rotation.y += dt * 0.35;
  }

  private clear(): void {
    this.group.clear();
    this.spins = [];
    for (const o of this.own) o.dispose();
    this.own = [];
  }
  dispose(): void {
    this.clear();
    this.key = '';
  }
}

/** 札・一覧に出す材料の短い文（3 つまで） */
export const partsLine = (parts: readonly (readonly [string, number])[]): string => {
  const n = parts.map(([id]) => barLiquid(id)?.name ?? '');
  return n.length > 3 ? `${n.slice(0, 3).join('・')} ほか` : n.join('・');
};
