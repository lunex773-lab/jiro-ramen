// 地下 2 階の部屋のシックボーの台の動く物（統合カジノ G7 2026-12-15）: 電動シェーカーと、当たりの所が下から光る羅紗。
// 台（漆の土台・革の縁・木の天板・札・吊り灯）は grand-scene.ts。歩いている人にも、台の様子（締め切り → 震えて跳ねる → 止まる → 光る）が見える。
// 座った人は台の画面（sicbo-stage.ts）の近くの眺めを見る（部屋は描かない）

import * as THREE from 'three';
import { SB, sbWinningSpots, UG_MAP, type SbView } from '@jiro/core';
import { canvasTexture } from '../render/models/textures';
import { drawSicboFelt, SB_FELT, SB_SHAKER_AT } from './sicbo-layout';
import { SicboShaker } from './sicbo-shaker';
import { sbSeed } from './sicbo-physics';

/** 部屋の台の天板の高さ（grand-scene.ts の sicboTableGeo と同じ） */
export const SB_TABLE_TOP = 0.822;

const FELT_W = 1024;
const FELT_H = Math.round((FELT_W * (SB_FELT.b1 - SB_FELT.b0)) / (SB_FELT.a1 - SB_FELT.a0));

interface Entry {
  shaker: SicboShaker;
  felt: THREE.CanvasTexture;
  mat: THREE.MeshStandardMaterial;
  minBet: number;
  litKey: string;
  round: number;
  phase: SbView['phase'] | null;
  /** 光らせる出目（止まってから） */
  lit: readonly number[] | null;
}

export class SicboCorner {
  /** 地下 2 階の入れ物に入れる */
  readonly group = new THREE.Group();
  private tables = new Map<string, Entry>();
  private owned: { dispose(): void }[] = [];
  /** シェーカーが震え始めた・止まった（部屋の音） */
  onShake: ((id: string, kind: 'shake' | 'settled') => void) | null = null;

  constructor() {
    for (const t of UG_MAP.tables) {
      if (t.game !== 'sicbo') continue;
      const fx = Math.sin(t.yaw);
      const fz = Math.cos(t.yaw);
      const at = (a: number, b: number) => ({ x: t.pos.x + fx * b - fz * a, z: t.pos.z + fz * b + fx * a });
      // 羅紗（台の向きに合わせる。絵の上がディーラーの側）
      const felt = canvasTexture(FELT_W, FELT_H, (c) => drawSicboFelt(c, FELT_W, FELT_H, t.minBet ?? SB.minBetDefault, null), { mipmaps: true });
      const geo = new THREE.PlaneGeometry(SB_FELT.a1 - SB_FELT.a0, SB_FELT.b1 - SB_FELT.b0);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({ map: felt, roughness: 0.92, color: '#ffffff', emissive: new THREE.Color('#ffffff'), emissiveMap: felt, emissiveIntensity: 0 });
      const mesh = new THREE.Mesh(geo, mat);
      const fp = at((SB_FELT.a0 + SB_FELT.a1) / 2, (SB_FELT.b0 + SB_FELT.b1) / 2);
      mesh.position.set(fp.x, SB_TABLE_TOP + 0.001, fp.z);
      mesh.rotation.y = t.yaw + Math.PI;
      this.group.add(mesh);
      this.owned.push(geo, mat, felt);
      // 電動シェーカー（台座の下が天板）
      const shaker = new SicboShaker({ detail: 'low' });
      const sp = at(SB_SHAKER_AT.a, SB_SHAKER_AT.b);
      shaker.group.position.set(sp.x, SB_TABLE_TOP + 0.05, sp.z);
      shaker.group.rotation.y = t.yaw + Math.PI;
      this.group.add(shaker.group);
      const e: Entry = { shaker, felt, mat, minBet: t.minBet ?? SB.minBetDefault, litKey: '', round: -1, phase: null, lit: null };
      shaker.onPhase = (p) => {
        if (p === 'shake') this.onShake?.(t.id, 'shake');
        if (p === 'settled') {
          this.onShake?.(t.id, 'settled');
          this.light(e, e.lit);
        }
      };
      this.tables.set(t.id, e);
    }
  }

  /** 当たりの所を光らせる（null で消す）。変わったときだけ羅紗を描き直す */
  private light(e: Entry, dice: readonly number[] | null): void {
    const ids = dice ? sbWinningSpots(dice) : null;
    const key = ids ? ids.join(',') : '';
    e.shaker.setLit(!!ids);
    // 光った所（明るい黄色）だけが目立つように、羅紗の絵をそのまま少し光らせる（暗い赤はほとんど変わらない）
    e.mat.emissiveIntensity = ids ? 0.5 : 0;
    if (key === e.litKey) return;
    e.litKey = key;
    const c = (e.felt.image as HTMLCanvasElement).getContext('2d');
    if (!c) return;
    drawSicboFelt(c, FELT_W, FELT_H, e.minBet, ids ? new Set(ids) : null);
    e.felt.needsUpdate = true;
  }

  /** 台の様子が届いた: 締め切った勝負なら、同じ出目に向かってサイコロを振る（途中から見たら残りの時間から） */
  setView(v: SbView): void {
    const e = this.tables.get(v.id);
    if (!e) return;
    const first = e.phase === null;
    const live = !first && e.phase === 'betting' && v.phase === 'rolling';
    e.phase = v.phase;
    if ((v.phase === 'rolling' || v.phase === 'settle') && v.dice && e.round !== v.round) {
      e.round = v.round;
      e.lit = v.dice;
      this.light(e, null);
      const elapsed = v.phase === 'settle' ? 99 : live ? 0 : Math.max(0, (SB.rollMs - (v.deadline - Date.now())) / 1000);
      // 振る前の目は前の出目（履歴。精算のあとに届いたなら 2 番目）
      const prev = (v.phase === 'settle' ? v.history[1] : v.history[0]) ?? null;
      e.shaker.start({ dice: v.dice, prev, seed: sbSeed(v.id, v.round) }, elapsed);
      if (e.shaker.settled()) this.light(e, v.dice);
    } else if (v.phase === 'betting' || v.phase === 'idle') {
      e.lit = null;
      this.light(e, null);
      if (first && v.history.length > 0) e.shaker.rest(v.history[0]!);
    }
  }

  update(dt: number): void {
    for (const e of this.tables.values()) e.shaker.update(dt);
  }

  dispose(): void {
    for (const e of this.tables.values()) e.shaker.dispose();
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.tables.clear();
    this.group.clear();
  }
}
