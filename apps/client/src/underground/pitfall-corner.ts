// 地下 2 階の部屋のピットフォールの台（2026-12-15。docs/PITFALL_PLAN.md。オーナーの決定: 東の壁ぎわ・洞窟風）。
//   ・足もとの岩の床・岩の台と横 8・縦 10 の石の盤（手前のスタートの行・奥の金のゴールの行・ところどころの穴）・石の腰掛け 2 つ
//   ・東の壁の洞窟の入口（岩のアーチ・奥へ下りる階段の絵）と、上の看板「PITFALL ピットフォール」
//   ・入口の両わきのたいまつ（炎がゆらぐ）・天井の岩とつらら・壁ぎわの石筍と小石
// 動くのは炎・入口の奥の光（勝負の間は強く脈打つ）・盤の警告の光（攻略の間だけ、ときどき石が光る）。
// 点光源は増やさない（iPhone の重さ。明るさは光る素材と加算のぼかしで見せる）。座った人は台の画面（pitfall-stage.ts）を見る

import * as THREE from 'three';
import { PF, UG_MAP, ugLevelOf, type PfView, type UgTableDef } from '@jiro/core';
import { GeoBuilder, meshesFromMerged } from '../render/models/common';
import { signMat } from './grand-scene';
import { PFM, pfGlowTex } from './pitfall-art';

/** 決まった種の乱数 */
function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 位置で決まるでこぼこ（同じ位置の頂点は同じだけ動くので、面が割れない） */
function bump(x: number, y: number, z: number, seed: number): number {
  return Math.sin(x * 7.1 + seed) * Math.cos(y * 6.3 + seed * 1.7) * Math.sin(z * 5.7 + seed * 0.6) + 0.5 * Math.sin((x + y + z) * 11.3 + seed);
}

/** ごつごつした岩（20 面体をでこぼこにする。面ごとの陰で岩らしく） */
function rockGeo(r: number, seed: number, amt = 0.28): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = 1 + bump(x / r, y / r, z / r, seed) * amt;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** 横だけでこぼこの柱（台の脚・腰掛け。y は底） */
function lumpCyl(rTop: number, rBot: number, h: number, seed: number, amt = 0.12): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, 11, 3);
  const p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 1 + bump(Math.cos(a) * 2, y * 2, Math.sin(a) * 2, seed) * amt;
    p.setXYZ(i, x * k, y, z * k);
  }
  g.translate(0, h / 2, 0);
  g.computeVertexNormals();
  return g;
}

/** 縁がぎざぎざの平らな面（岩の床・天井の岩・壁の岩肌）。上（+y）を向く */
function patchGeo(rx: number, rz: number, seed: number): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  const p = g.attributes.position!;
  const r = rng(seed);
  const rim: number[] = [];
  for (let i = 0; i < 49; i++) rim.push(0.86 + r() * 0.2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const d = Math.hypot(x, z);
    if (d > 0.99) {
      const a = (Math.atan2(z, x) + Math.PI * 2) % (Math.PI * 2);
      const k = rim[Math.round((a / (Math.PI * 2)) * 48) % 48]!;
      p.setXYZ(i, x * k * rx, 0, z * k * rz);
    } else p.setXYZ(i, x * rx, 0, z * rz);
  }
  g.computeVertexNormals();
  return g;
}

interface Torch {
  flame: THREE.Mesh;
  core: THREE.Mesh;
  glow: THREE.Sprite;
  seed: number;
}

interface Entry {
  def: UgTableDef;
  torches: Torch[];
  gateGlow: THREE.Mesh;
  tileGlow: THREE.Mesh;
  /** 盤の石の位置（台の上） */
  tiles: THREE.Vector3[];
  phase: PfView['phase'];
  glowT: number;
  glowAt: number;
}

/** 盤の石の間隔・大きさ（台の上の飾りの盤。縦 10 マスが岩の台 1.86 m に収まる大きさ） */
const TT = 0.176;
const TSZ = 0.162;
const TOP = 0.8;

export class PitfallCorner {
  /** 地下 2 階の入れ物に入れる */
  readonly group = new THREE.Group();
  private tables = new Map<string, Entry>();
  private time = 0;
  private owned: { dispose(): void }[] = [];

  constructor() {
    const grand = UG_MAP.floors.find((f) => f.id === 'grand');
    if (!grand) return;
    for (const t of UG_MAP.tables) {
      if (t.game !== 'pitfall' || ugLevelOf(t.pos) !== 2) continue;
      this.tables.set(t.id, this.build(t, grand.x1, grand.h));
    }
  }

  private build(t: UgTableDef, wallX: number, ceil: number): Entry {
    const b = new GeoBuilder();
    const P = t.pos;
    const r = rng(t.id.length * 97 + Math.round(P.z * 13));
    // ── 足もとの岩の床（台から壁まで） ──
    b.add(PFM.rockFloor(), patchGeo(wallX - P.x + 0.6, 2.7, 11), { x: P.x + (wallX - P.x) * 0.42, y: 0.012, z: P.z, uv: 1.4 });
    // ── 岩の台と横 8・縦 10 の石の盤 ──
    b.add(PFM.rock(), lumpCyl(0.56, 0.74, 0.66, 3), { x: P.x, y: 0, z: P.z, uv: 0.9 });
    b.box(PFM.stoneDark(), 1.86, 0.15, 1.86, { x: P.x, y: TOP - 0.075, z: P.z, uv: 0.8 });
    b.box(PFM.rock(), 1.96, 0.06, 1.96, { x: P.x, y: TOP - 0.16, z: P.z, uv: 0.9 });
    const tiles: THREE.Vector3[] = [];
    // 盤は東の壁（洞窟の入口）に向けて、スタートの行が手前（西）・ゴールの行が奥（東）。穴は罠の場所（行 1〜8）だけ
    const holes = new Set([21, 30, 44, 53, 58]);
    for (let y = 0; y < PF.h; y++) {
      for (let x = 0; x < PF.w; x++) {
        const c = y * PF.w + x;
        const px = P.x + (y - (PF.h - 1) / 2) * TT;
        const pz = P.z + (x - (PF.w - 1) / 2) * TT;
        tiles.push(new THREE.Vector3(px, TOP + 0.03, pz));
        if (holes.has(c)) {
          b.box(PFM.deep(), TSZ, 0.004, TSZ, { x: px, y: TOP + 0.002, z: pz });
          continue;
        }
        const mat = y === 0 ? this.startMat() : y === PF.h - 1 ? PFM.goal() : PFM.stone();
        b.box(mat, TSZ, 0.028, TSZ, { x: px, y: TOP + 0.014, z: pz, uv: 0.4 });
      }
    }
    // ── 石の腰掛け（席の位置） ──
    t.seats.forEach((s, i) => {
      b.add(PFM.rock(), lumpCyl(0.23, 0.29, 0.46, 20 + i, 0.1), { x: s.x, y: 0, z: s.z, uv: 0.7 });
      b.cyl(PFM.stoneDark(), 0.25, 0.25, 0.05, 14, { x: s.x, y: 0.45, z: s.z, uv: 0.6 });
    });
    // ── 東の壁の洞窟の入口 ──
    const gx = wallX;
    const gz = P.z;
    // 壁の岩肌（アーチのまわり）
    b.add(PFM.rock(), patchGeo(2.5, 2.3, 31).rotateZ(Math.PI / 2), { x: gx - 0.012, y: 2.05, z: gz, uv: 1.2 });
    // 奥へ下りる穴の絵（アーチの形。外は透明）
    b.add(PFM.gate(), new THREE.PlaneGeometry(2.2, 2.7), { x: gx - 0.02, y: 1.35, z: gz, ry: -Math.PI / 2 });
    // 岩のアーチ（両わきの柱と上の半円）
    const arch: [number, number, number][] = [];
    for (let y = 0.25; y <= 1.65; y += 0.46) for (const s of [-1, 1]) arch.push([s * 1.28, y, 0.36 + r() * 0.08]);
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI - (i / 8) * Math.PI;
      arch.push([Math.cos(a) * 1.3, 1.6 + Math.sin(a) * 1.3, i === 4 ? 0.48 : 0.34 + r() * 0.08]);
    }
    arch.forEach(([dz, y, rad], i) => b.add(PFM.rock(), rockGeo(rad, 40 + i), { x: gx - 0.12 - r() * 0.08, y, z: gz + dz, ry: r() * 6, uv: 0.8 }));
    // 壁ぎわの石筍と小石（入口の両わき。歩く所に出ないよう壁から 0.6 m まで）
    for (let i = 0; i < 6; i++) {
      const s = i % 2 === 0 ? -1 : 1;
      const z = gz + s * (1.75 + r() * 1.1);
      const hgt = 0.35 + r() * 0.6;
      b.add(PFM.rock(), new THREE.ConeGeometry(0.1 + r() * 0.08, hgt, 7), { x: gx - 0.2 - r() * 0.35, y: hgt / 2, z, uv: 0.6 });
    }
    for (let i = 0; i < 10; i++) {
      const z = gz + (r() - 0.5) * 5.4;
      if (Math.abs(z - gz) < 1.0) continue;
      b.add(PFM.rockDark(), rockGeo(0.06 + r() * 0.1, 60 + i, 0.35), { x: gx - 0.15 - r() * 0.45, y: 0.04, z, uv: 0.5 });
    }
    // 看板（アーチの上。古い木の板）
    b.box(PFM.wood(), 0.07, 0.86, 2.86, { x: gx - 0.05, y: 3.55, z: gz });
    b.box(signMat('pitfall:' + t.id, [{ text: 'PITFALL', size: 120, color: '#ffb35a' }, { text: `ピットフォール ¥${(t.minBet ?? 0).toLocaleString('ja-JP')}〜`, size: 60, color: '#f3dcae' }], 1024, 300, '#140c06'), 2.7, 0.76, 0.02, { x: gx - 0.095, y: 3.55, z: gz, ry: -Math.PI / 2 });
    for (const s of [-1, 1]) b.box(PFM.iron(), 0.05, 0.05, 0.05, { x: gx - 0.11, y: 3.86, z: gz + s * 1.25 });
    // たいまつの台（炎は動かすので別）
    const torchAt = [-1.95, 1.95].map((dz) => new THREE.Vector3(gx - 0.17, 2.28, gz + dz));
    for (const p of torchAt) {
      b.box(PFM.iron(), 0.22, 0.05, 0.05, { x: gx - 0.11, y: 1.95, z: p.z });
      b.cyl(PFM.wood(), 0.03, 0.022, 0.44, 7, { x: p.x, y: 1.86, z: p.z });
      b.cyl(PFM.iron(), 0.075, 0.045, 0.1, 9, { x: p.x, y: 2.24, z: p.z });
    }
    // ── 天井の岩とつらら ──
    const cx = P.x + (wallX - P.x) * 0.45;
    b.add(PFM.rockDark(), patchGeo(wallX - P.x + 0.4, 2.6, 51).rotateX(Math.PI), { x: cx, y: ceil - 0.24, z: gz, uv: 1.4 });
    for (let i = 0; i < 16; i++) {
      const x = P.x - 1.6 + r() * (wallX - P.x + 1.4);
      const z = gz + (r() - 0.5) * 4.6;
      const len = 0.25 + r() * (Math.abs(x - P.x) < 1.2 && Math.abs(z - gz) < 1.4 ? 0.5 : 1.1);
      const mat = i % 4 === 0 ? PFM.ice() : PFM.stoneDark();
      b.add(mat, new THREE.ConeGeometry(0.05 + r() * 0.1, len, 7).rotateX(Math.PI), { x, y: ceil - 0.24 - len / 2, z, uv: 0.5 });
    }
    this.group.add(meshesFromMerged(b.merged(), { cast: false, receive: true }));
    // ── 動く物: たいまつの炎・入口の奥の光・盤の警告の光 ──
    const glowTex = pfGlowTex();
    const torches: Torch[] = torchAt.map((p, i) => {
      const flame = new THREE.Mesh(this.own(new THREE.ConeGeometry(0.07, 0.26, 8)), PFM.flame());
      flame.position.set(p.x, p.y + 0.15, p.z);
      const core = new THREE.Mesh(this.own(new THREE.ConeGeometry(0.035, 0.14, 7)), PFM.flameCore());
      core.position.set(p.x, p.y + 0.1, p.z);
      const glow = new THREE.Sprite(this.own(new THREE.SpriteMaterial({ map: glowTex, color: '#ff9a3c', transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending })));
      glow.position.set(p.x - 0.05, p.y + 0.16, p.z);
      glow.scale.setScalar(1.1);
      this.group.add(flame, core, glow);
      return { flame, core, glow, seed: i * 2.3 + 0.7 };
    });
    const gateGlow = new THREE.Mesh(
      this.own(new THREE.PlaneGeometry(1.7, 1.7)),
      this.own(new THREE.MeshBasicMaterial({ map: glowTex, color: '#ff7a2a', transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending })),
    );
    gateGlow.position.set(gx - 0.04, 0.95, gz);
    gateGlow.rotation.y = -Math.PI / 2;
    const tileGlow = new THREE.Mesh(
      this.own(new THREE.PlaneGeometry(TT * 2.2, TT * 2.2).rotateX(-Math.PI / 2)),
      this.own(new THREE.MeshBasicMaterial({ map: glowTex, color: '#ff9a2a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })),
    );
    tileGlow.visible = false;
    this.group.add(gateGlow, tileGlow);
    return { def: t, torches, gateGlow, tileGlow, tiles, phase: 'idle', glowT: -1, glowAt: 0 };
  }

  private startMat(): THREE.MeshStandardMaterial {
    // スタートの行は緑の石（台の画面と同じ。ほんのり緑に光って消えるをくり返す）
    const m = (this.start ??= new THREE.MeshStandardMaterial({ color: '#7fa486', emissive: '#2fd06a', emissiveIntensity: 0, roughness: 0.6 }));
    return m;
  }
  private start: THREE.MeshStandardMaterial | null = null;

  private own<T extends { dispose(): void }>(o: T): T {
    this.owned.push(o);
    return o;
  }

  /** 台の様子（勝負の間は入口の奥の光が強く脈打ち、攻略の間は盤の石がときどき光る） */
  setView(v: PfView): void {
    const e = this.tables.get(v.id);
    if (e) e.phase = v.phase;
  }

  update(dt: number): void {
    this.time += dt;
    const now = this.time;
    if (this.start) this.start.emissiveIntensity = (0.5 - 0.5 * Math.cos((now / 2.6) * Math.PI * 2)) ** 1.6 * 0.55;
    for (const e of this.tables.values()) {
      const play = e.phase === 'placing' || e.phase === 'countdown' || e.phase === 'attack';
      for (const tc of e.torches) {
        const f = 1 + Math.sin(now * 9 + tc.seed * 1.7) * 0.12 + Math.sin(now * 23 + tc.seed) * 0.07;
        tc.flame.scale.set(1, f, 1);
        tc.core.scale.set(1, 0.9 + (f - 1) * 1.4, 1);
        (tc.glow.material as THREE.SpriteMaterial).opacity = 0.45 + (f - 1) * 1.3;
      }
      const gm = e.gateGlow.material as THREE.MeshBasicMaterial;
      gm.opacity = play ? 0.55 + Math.sin(now * 3.2) * 0.2 : 0.32 + Math.sin(now * 0.9) * 0.08;
      // 攻略の間: 盤の石がときどき警告の光で光る（だれかが光るマスを踏んだように見せる。本当の盤とは関係ない飾り）
      const tm = e.tileGlow.material as THREE.MeshBasicMaterial;
      if (e.phase === 'attack' && e.glowT < 0 && now >= e.glowAt) {
        const p = e.tiles[Math.floor(Math.random() * e.tiles.length)]!;
        e.tileGlow.position.copy(p);
        e.glowT = now;
      }
      if (e.glowT >= 0) {
        const x = now - e.glowT;
        const k = x < 0.5 ? Math.sin((x / 0.5) * (Math.PI / 2)) ** 2 : Math.max(0, 1 - (x - 0.7) / 1.1);
        tm.opacity = k * 0.9;
        e.tileGlow.visible = k > 0.01;
        if (x > 1.8) {
          e.glowT = -1;
          e.glowAt = now + 1.2 + Math.random() * 2.4;
        }
      } else e.tileGlow.visible = false;
    }
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.start?.dispose();
    this.owned = [];
  }
}
