// ピットフォールの台に座った人の 3D（2026-12-15。docs/PITFALL_PLAN.md。オーナーの決定: 洞窟を斜め上から・盤の全体がいつも見える）。
// 地下の部屋の代わりにこの小さな場面だけを描く（ほかの台と同じ。端末を重くしない）。
//   ・岩の床と壁・つらら・4 本のたいまつ（炎はゆらぐ。時間が少ないほど赤く速く）・ときどき落ちる水のしずく（波紋と音）
//   ・8×8 の石の盤（縁に A〜H・1〜8、手前の左に START、奥の右にゴールの金色の出口）
//   ・探検家のこま（ランタンの明かりを持つ。1 マスずつ跳ねて動く）
//   ・警告の光（0.6 秒でふくらみ、ゆっくり消える。印は残さない）・落ちる（ひび → 崩れて落ちる → 穴）・フェイク（沈んで戻る）・ゴール（金の光）
//   ・置いている間は自分の置いた罠の印、結果では罠の正体（穴・ステルス・フェイク）と歩いた道を見せる
// どこに描くか（画面の四角）は台の画面（pitfall-ui.ts）が決める

import * as THREE from 'three';
import { PF, pfTrapAt, pfX, pfY, type PfPlacement } from '@jiro/core';
import { PFM, pfCrackTex, pfGlowTex, pfHoleTex, pfLabelTex, pfMarkTex, pfRockTex } from './pitfall-art';

export interface FocusRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PfStageMode = 'place' | 'attack' | 'result' | 'idle';

/** 1 歩の出来事（core の PfEvent と同じ形） */
export interface PfStageEvent {
  cell: number;
  glow: boolean;
  fake: boolean;
  fell: boolean;
  goal: boolean;
}

/** マスの間隔・石の大きさ・厚み（m） */
const T = 0.42;
const TS = 0.385;
const TH = 0.1;
/** 盤の縁の外までの半分の幅 */
const HALF = 4 * T;

export const pfCellPos = (c: number): { x: number; z: number } => ({ x: (pfX(c) - 3.5) * T, z: (3.5 - pfY(c)) * T });

interface Tile {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  /** 警告の光の時刻（-1 は光っていない） */
  glowT: number;
  /** フェイクが沈んだ時刻 */
  sinkT: number;
  /** 落ちた時刻（-1 は落ちていない） */
  fallT: number;
  crack: THREE.Mesh | null;
  mark: THREE.Mesh | null;
  hole: THREE.Mesh | null;
  halo: THREE.Mesh | null;
}

interface Bit {
  m: THREE.Mesh;
  v: THREE.Vector3;
  life: number;
}

interface Drop {
  m: THREE.Mesh;
  x: number;
  z: number;
  y: number;
  vy: number;
  ring: THREE.Mesh;
  ringT: number;
}

interface Cam {
  px: number;
  py: number;
  pz: number;
  lx: number;
  ly: number;
  lz: number;
}

/** 画面に必ず入れる所（盤・縁の 1〜8 と A〜H・START）。カメラの向きを決めてから、これを全部フォーカスの四角に写して収める */
const FIT_PTS: THREE.Vector3[] = (() => {
  const out: THREE.Vector3[] = [];
  for (const x of [-HALF - 0.24, HALF + 0.06]) for (const z of [-HALF - 0.06, HALF + 0.4]) for (const y of [-0.12, 0.12]) out.push(new THREE.Vector3(x, y, z));
  return out;
})();
const FIT_V = new THREE.Vector3();

const TILE_GEO = new THREE.BoxGeometry(TS, TH, TS);
const FLAT_GEO = new THREE.PlaneGeometry(TS * 0.94, TS * 0.94).rotateX(-Math.PI / 2);
const HALO_GEO = new THREE.PlaneGeometry(T * 2.3, T * 2.3).rotateX(-Math.PI / 2);

export class PitfallStage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.05, 30);
  private owned: { dispose(): void }[] = [];
  private tiles: Tile[] = [];
  private mode: PfStageMode = 'idle';
  private focus: FocusRect = { x: 0, y: 0, w: 1, h: 1 };
  private cur: Cam | null = null;
  private time = 0;
  private torches: { flame: THREE.Mesh; core: THREE.Mesh; glow: THREE.Mesh; seed: number }[] = [];
  private lights: THREE.PointLight[] = [];
  private danger = 0;
  /** 探検家のこま */
  private token = new THREE.Group();
  private lantern: THREE.PointLight;
  private tokenCell: number | null = null;
  private hop: { from: THREE.Vector3; to: THREE.Vector3; cell: number; t: number } | null = null;
  private fallTok: { t: number } | null = null;
  private pendingFx: PfStageEvent | null = null;
  private bits: Bit[] = [];
  private drops: Drop[] = [];
  private nextDrip = 2;
  private tips: THREE.Vector3[] = [];
  private pathLine: THREE.Line | null = null;
  private pathDots: THREE.Mesh[] = [];
  private goalGlow: THREE.Mesh;
  private goalLight: THREE.PointLight;
  private goalT = -1;
  private raycaster = new THREE.Raycaster();
  private look = new THREE.Vector3();
  /** 水のしずくが落ちた（pan: −1 左〜1 右。台の画面が音を鳴らす） */
  onDrip: ((pan: number) => void) | null = null;

  constructor(private renderer: THREE.WebGLRenderer) {
    const sc = this.scene;
    sc.background = new THREE.Color('#07090b');
    sc.fog = new THREE.Fog('#07090b', 3.6, 9);
    this.buildCave();
    this.buildBoard();
    // 明かり: 洞窟の冷たい空気・上からの弱い光（盤が読めるように）・たいまつの暖かい光 2 つ（4 本の炎の間）
    sc.add(new THREE.HemisphereLight('#8aa0b8', '#1a120c', 0.55));
    const key = new THREE.DirectionalLight('#cfd8e6', 0.55);
    key.position.set(-1.2, 4, 2.2);
    sc.add(key);
    for (const [x, z] of [
      [-HALF - 0.3, HALF + 0.3],
      [HALF + 0.3, -HALF - 0.3],
    ] as const) {
      const l = new THREE.PointLight('#ff9a48', 5.5, 6.5, 1.6);
      l.position.set(x, 0.9, z);
      sc.add(l);
      this.lights.push(l);
    }
    // ゴールの出口の金の光
    const gp = pfCellPos(PF.goal);
    this.goalLight = new THREE.PointLight('#ffd27a', 1.6, 2.4, 1.5);
    this.goalLight.position.set(gp.x + 0.35, 0.5, gp.z - 0.35);
    sc.add(this.goalLight);
    const glowMat = new THREE.MeshBasicMaterial({ map: pfGlowTex(), color: '#ffd77a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.owned.push(glowMat);
    this.goalGlow = new THREE.Mesh(HALO_GEO, glowMat);
    this.goalGlow.position.set(gp.x, 0.03, gp.z);
    this.goalGlow.scale.setScalar(1.6);
    sc.add(this.goalGlow);
    // こま
    this.lantern = new THREE.PointLight('#ffc070', 0.9, 1.4, 1.8);
    this.buildToken();
    this.token.visible = false;
    sc.add(this.token);
  }

  // ───────────────────────── 作る ─────────────────────────

  private own<T extends { dispose(): void }>(x: T): T {
    this.owned.push(x);
    return x;
  }

  private buildCave(): void {
    const sc = this.scene;
    const rockTex = pfRockTex().clone();
    rockTex.needsUpdate = true;
    rockTex.wrapS = rockTex.wrapT = THREE.RepeatWrapping;
    rockTex.repeat.set(6, 6);
    this.own(rockTex);
    // 床（岩）
    const floorGeo = this.own(new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2));
    const floorMat = this.own(new THREE.MeshStandardMaterial({ map: rockTex, roughness: 1, color: '#7a6a5a' }));
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -0.46;
    sc.add(floor);
    // 壁（でこぼこの円筒の内側）
    const wallGeo = this.own(new THREE.CylinderGeometry(4.3, 4.9, 4.2, 40, 10, true));
    const pos = wallGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const a = Math.atan2(z, x);
      const n = Math.sin(a * 7 + y * 2.1) * 0.22 + Math.sin(a * 13 - y * 3.7) * 0.12 + Math.sin(a * 23 + y * 5.3) * 0.06;
      const k = 1 + n / 4.5;
      pos.setXYZ(i, x * k, y, z * k);
    }
    wallGeo.computeVertexNormals();
    const wallTex = pfRockTex().clone();
    wallTex.needsUpdate = true;
    wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping;
    wallTex.repeat.set(8, 2);
    this.own(wallTex);
    const wallMat = this.own(new THREE.MeshStandardMaterial({ map: wallTex, roughness: 1, side: THREE.BackSide, color: '#8a7866' }));
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.position.y = 1.6;
    sc.add(wall);
    // 天井から下がるつらら・床から立つ石筍（決まった並び）
    const coneGeo = this.own(new THREE.ConeGeometry(1, 1, 7));
    const iceMat = PFM.ice();
    const rockMat = PFM.rockDark();
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2 + Math.sin(i * 3.1) * 0.12;
      const rad = 2.7 + ((i * 37) % 10) / 10;
      const len = 0.35 + ((i * 53) % 7) / 9;
      // カメラの側（手前）のつららは、上から見ると手前に浮いた三角に見えるので下げない
      if (Math.sin(a) < 0.35) {
        const m = new THREE.Mesh(coneGeo, i % 3 === 0 ? iceMat : rockMat);
        m.scale.set(0.07 + ((i * 17) % 5) / 90, len, 0.07 + ((i * 29) % 5) / 90);
        m.rotation.x = Math.PI;
        m.position.set(Math.cos(a) * rad, 2.6 - len / 2, Math.sin(a) * rad);
        sc.add(m);
        this.tips.push(new THREE.Vector3(m.position.x, 2.6 - len, m.position.z));
      }
      if (i % 2 === 0) {
        const s = new THREE.Mesh(coneGeo, rockMat);
        const h = 0.2 + ((i * 41) % 6) / 14;
        s.scale.set(0.09, h, 0.09);
        s.position.set(Math.cos(a + 0.13) * (rad + 0.35), -0.46 + h / 2, Math.sin(a + 0.13) * (rad + 0.35));
        sc.add(s);
      }
    }
    // 転がる岩（盤のまわりの床）
    const boulderGeo = this.own(new THREE.DodecahedronGeometry(1, 0));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.3;
      const r = 2.35 + ((i * 7) % 5) / 6;
      const b = new THREE.Mesh(boulderGeo, PFM.rock());
      const s = 0.12 + ((i * 13) % 7) / 30;
      b.scale.set(s * 1.3, s * 0.8, s);
      b.rotation.set(i, i * 2, i * 0.5);
      b.position.set(Math.cos(a) * r, -0.46 + s * 0.4, Math.sin(a) * r);
      sc.add(b);
    }
    // たいまつ（盤の 4 隅。鉄の柱・皿・炎）
    const postGeo = this.own(new THREE.CylinderGeometry(0.025, 0.035, 1.25, 8));
    const bowlGeo = this.own(new THREE.CylinderGeometry(0.09, 0.05, 0.08, 10));
    const flameGeo = this.own(new THREE.ConeGeometry(0.07, 0.24, 8));
    const coreGeo = this.own(new THREE.ConeGeometry(0.035, 0.14, 8));
    const glowGeo = this.own(new THREE.PlaneGeometry(0.9, 0.9));
    let seed = 1;
    for (const [sx, sz] of [
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, -1],
    ] as const) {
      const x = sx * (HALF + 0.3);
      const z = sz * (HALF + 0.3);
      const post = new THREE.Mesh(postGeo, PFM.iron());
      post.position.set(x, -0.46 + 0.62, z);
      const bowl = new THREE.Mesh(bowlGeo, PFM.iron());
      bowl.position.set(x, 0.2, z);
      const flame = new THREE.Mesh(flameGeo, PFM.flame());
      flame.position.set(x, 0.35, z);
      const core = new THREE.Mesh(coreGeo, PFM.flameCore());
      core.position.set(x, 0.31, z);
      const gm = this.own(new THREE.MeshBasicMaterial({ map: pfGlowTex(), color: '#ff9a3a', transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
      const glow = new THREE.Mesh(glowGeo, gm);
      glow.position.set(x, 0.36, z);
      this.scene.add(post, bowl, flame, core, glow);
      this.torches.push({ flame, core, glow, seed: seed++ });
    }
  }

  private buildBoard(): void {
    const sc = this.scene;
    // 盤の土台（岩の台。石の間の目地は暗く）
    const slabGeo = this.own(new THREE.BoxGeometry(HALF * 2 + 0.34, 0.36, HALF * 2 + 0.34));
    const slab = new THREE.Mesh(slabGeo, PFM.rockDark());
    slab.position.y = -TH - 0.18;
    sc.add(slab);
    const groutGeo = this.own(new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2));
    const grout = new THREE.Mesh(groutGeo, this.own(new THREE.MeshStandardMaterial({ color: '#0d0907', roughness: 1 })));
    grout.position.y = -TH + 0.002;
    sc.add(grout);
    const stone = PFM.stone();
    for (let c = 0; c < PF.size * PF.size; c++) {
      // 石ごとに少しだけ色を変える（同じ石が並んで見えないように）
      const k = 0.86 + (((c * 37) % 11) / 11) * 0.22;
      const mat = this.own(new THREE.MeshStandardMaterial({ map: stone.map, roughness: 0.82, color: new THREE.Color(k, k * 0.98, k * 0.95), emissive: '#ff8a24', emissiveIntensity: 0 }));
      const mesh = new THREE.Mesh(TILE_GEO, mat);
      const p = pfCellPos(c);
      mesh.position.set(p.x, -TH / 2, p.z);
      mesh.rotation.y = ((c * 7) % 4) * (Math.PI / 2);
      mesh.userData.cell = c;
      sc.add(mesh);
      this.tiles.push({ mesh, mat, glowT: -1, sinkT: -1, fallT: -1, crack: null, mark: null, hole: null, halo: null });
    }
    // 縁の文字（手前に A〜H、左に 1〜8）・START・GOAL
    const labelGeo = this.own(new THREE.PlaneGeometry(0.34, 0.17).rotateX(-Math.PI / 2));
    const label = (text: string, x: number, z: number, color?: string, scale = 1) => {
      const m = this.own(new THREE.MeshBasicMaterial({ map: pfLabelTex(text, color), transparent: true, depthWrite: false }));
      const mesh = new THREE.Mesh(labelGeo, m);
      mesh.position.set(x, 0.003, z);
      mesh.scale.setScalar(scale);
      sc.add(mesh);
    };
    for (let i = 0; i < 8; i++) {
      label('ABCDEFGH'[i]!, (i - 3.5) * T, HALF + 0.09, '#e9d4a8', 0.62);
      label(String(i + 1), -HALF - 0.09, (3.5 - i) * T, '#e9d4a8', 0.62);
    }
    const s = pfCellPos(PF.start);
    label('START', s.x + 0.04, HALF + 0.26, '#9ff0a6', 1.25);
    const g = pfCellPos(PF.goal);
    label('GOAL', g.x, -HALF - 0.24, '#ffd77a', 0.95);
    // ゴールの出口（盤の奥の右の岩の門。中が金色に光る）
    const archMat = PFM.rock();
    const boxGeo = this.own(new THREE.BoxGeometry(1, 1, 1));
    const gx = g.x + 0.05;
    const gz = -HALF - 0.5;
    for (const [x, y, w, h] of [
      [gx - 0.3, 0.1, 0.16, 0.9],
      [gx + 0.3, 0.1, 0.16, 0.9],
      [gx, 0.6, 0.78, 0.18],
    ] as const) {
      const m = new THREE.Mesh(boxGeo, archMat);
      m.scale.set(w, h, 0.22);
      m.position.set(x, y - 0.1 + (h === 0.9 ? 0 : 0), gz);
      sc.add(m);
    }
    const doorMat = this.own(new THREE.MeshStandardMaterial({ color: '#6b4510', emissive: '#ffa31a', emissiveIntensity: 0.95, roughness: 1 }));
    const door = new THREE.Mesh(this.own(new THREE.PlaneGeometry(0.44, 0.68)), doorMat);
    door.position.set(gx, 0.18, gz + 0.02);
    sc.add(door);
  }

  private buildToken(): void {
    const g = this.token;
    const body = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.06, 0.085, 0.2, 10)), this.own(new THREE.MeshStandardMaterial({ color: '#6b4a2a', roughness: 0.8 })));
    body.position.y = 0.1;
    const head = new THREE.Mesh(this.own(new THREE.SphereGeometry(0.055, 12, 10)), this.own(new THREE.MeshStandardMaterial({ color: '#e2b48a', roughness: 0.7 })));
    head.position.y = 0.255;
    const hatMat = this.own(new THREE.MeshStandardMaterial({ color: '#c89a3a', roughness: 0.6 }));
    const brim = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.095, 0.095, 0.012, 16)), hatMat);
    brim.position.y = 0.29;
    const crown = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.05, 0.058, 0.06, 14)), hatMat);
    crown.position.y = 0.325;
    const lamp = new THREE.Mesh(this.own(new THREE.SphereGeometry(0.03, 10, 8)), PFM.flameCore());
    lamp.position.set(0.085, 0.15, 0.03);
    this.lantern.position.set(0.09, 0.22, 0.05);
    const shadow = new THREE.Mesh(this.own(new THREE.CircleGeometry(0.1, 16).rotateX(-Math.PI / 2)), this.own(new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.45, depthWrite: false })));
    shadow.position.y = 0.004;
    g.add(body, head, brim, crown, lamp, this.lantern, shadow);
  }

  // ───────────────────────── 操作 ─────────────────────────

  setFocus(rect: FocusRect): void {
    this.focus = rect;
  }

  setMode(mode: PfStageMode): void {
    this.mode = mode;
  }

  /** 0〜1: 時間が少ないほど 1（たいまつが赤く速くゆらぐ） */
  setDanger(k: number): void {
    this.danger = THREE.MathUtils.clamp(k, 0, 1);
  }

  /** 盤を元に戻す（落ちた石・ひび・光・印・道を消す） */
  resetBoard(): void {
    for (const t of this.tiles) {
      t.glowT = -1;
      t.sinkT = -1;
      t.fallT = -1;
      t.mesh.visible = true;
      t.mesh.position.y = -TH / 2;
      t.mesh.rotation.x = 0;
      t.mesh.rotation.z = 0;
      t.mat.emissiveIntensity = 0;
      t.mat.opacity = 1;
      t.mat.transparent = false;
      if (t.crack) t.crack.visible = false;
      if (t.hole) t.hole.visible = false;
      if (t.halo) t.halo.visible = false;
    }
    this.showTraps(null, 'mark');
    this.showPath(null, null);
    this.hop = null;
    this.fallTok = null;
    this.pendingFx = null;
    this.goalT = -1;
    this.token.scale.setScalar(1);
  }

  private overlay(t: Tile, key: 'mark' | 'hole' | 'crack', mat: THREE.Material, y: number): THREE.Mesh {
    let m = t[key];
    if (!m) {
      m = new THREE.Mesh(FLAT_GEO, mat);
      m.renderOrder = 2;
      const p = pfCellPos(this.tiles.indexOf(t));
      m.position.set(p.x, y, p.z);
      this.scene.add(m);
      t[key] = m;
    } else m.material = mat;
    m.visible = true;
    return m;
  }

  /** 罠の印（style mark: 置いている間の絵 / reveal: 結果の正体。通常とステルスは穴、フェイクは点線のひび）。null で消す */
  showTraps(p: PfPlacement | null, style: 'mark' | 'reveal'): void {
    for (let c = 0; c < this.tiles.length; c++) {
      const t = this.tiles[c]!;
      const kind = p ? pfTrapAt(p, c) : null;
      if (!kind) {
        if (t.mark) t.mark.visible = false;
        continue;
      }
      const tex = style === 'reveal' && kind !== 'fake' ? pfHoleTex(kind) : pfMarkTex(kind);
      this.overlay(t, 'mark', this.markMat(`${style}:${kind}`, tex), t.fallT >= 0 ? -TH + 0.004 : 0.003);
    }
  }

  private markMats = new Map<string, THREE.MeshBasicMaterial>();
  private markMat(key: string, tex: THREE.Texture): THREE.MeshBasicMaterial {
    let m = this.markMats.get(key);
    if (!m) {
      m = this.own(new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      this.markMats.set(key, m);
    }
    return m;
  }

  /** 歩いた道（光る点と線）。fail は落ちたマス */
  showPath(path: number[] | null, fail: number | null): void {
    if (this.pathLine) {
      this.scene.remove(this.pathLine);
      this.pathLine.geometry.dispose();
      (this.pathLine.material as THREE.Material).dispose();
      this.pathLine = null;
    }
    for (const d of this.pathDots) this.scene.remove(d);
    this.pathDots = [];
    if (!path || path.length === 0) return;
    const pts = path.map((c) => {
      const p = pfCellPos(c);
      return new THREE.Vector3(p.x, 0.012, p.z);
    });
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    this.pathLine = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#ffcf6a', transparent: true, opacity: 0.85 }));
    this.pathLine.renderOrder = 3;
    this.scene.add(this.pathLine);
    const dotMat = this.markMat('dot', pfGlowTex());
    dotMat.color.set('#ffb84a');
    dotMat.blending = THREE.AdditiveBlending;
    const seen = new Set<number>();
    for (const c of path) {
      if (seen.has(c)) continue;
      seen.add(c);
      const m = new THREE.Mesh(FLAT_GEO, dotMat);
      const p = pfCellPos(c);
      m.position.set(p.x, 0.008, p.z);
      m.scale.setScalar(c === fail ? 0.9 : 0.45);
      m.renderOrder = 3;
      this.scene.add(m);
      this.pathDots.push(m);
    }
  }

  /** こまをそのマスに置く（null は隠す） */
  setToken(cell: number | null): void {
    this.hop = null;
    this.fallTok = null;
    this.pendingFx = null;
    this.tokenCell = cell;
    this.token.visible = cell !== null;
    this.token.scale.setScalar(1);
    if (cell === null) return;
    const p = pfCellPos(cell);
    const t = this.tiles[cell]!;
    this.token.position.set(p.x, t.fallT >= 0 ? -0.6 : 0, p.z);
  }

  get tokenAt(): number | null {
    return this.tokenCell;
  }

  /** こまが跳ねている途中（次の 1 歩は着いてから） */
  get hopping(): boolean {
    return this.hop !== null;
  }

  /** 1 マス跳ねて動く（着いたら、待っている出来事を起こす） */
  hopTo(cell: number): void {
    const p = pfCellPos(cell);
    const from = this.token.position.clone();
    this.hop = { from, to: new THREE.Vector3(p.x, 0, p.z), cell, t: 0 };
    this.tokenCell = cell;
    this.token.visible = true;
    this.token.rotation.y = Math.atan2(p.x - from.x, p.z - from.z);
  }

  /** 1 歩の出来事（こまがそのマスへ跳ねている間は、着いてから） */
  fx(ev: PfStageEvent): void {
    if (this.hop && this.hop.cell === ev.cell) {
      this.pendingFx = ev;
      return;
    }
    this.runFx(ev);
  }

  /** 着いた・出来事を起こした（台の画面が音を鳴らす） */
  onFx: ((ev: PfStageEvent) => void) | null = null;
  /** こまが着いた（足音） */
  onLand: ((cell: number) => void) | null = null;

  private runFx(ev: PfStageEvent): void {
    const t = this.tiles[ev.cell];
    if (!t) return;
    if (ev.glow) t.glowT = this.time;
    if (ev.fake) t.sinkT = this.time;
    if (ev.fell && t.fallT < 0) {
      t.fallT = this.time;
      this.fallTok = { t: this.time };
    }
    if (ev.goal) this.goalT = this.time;
    this.onFx?.(ev);
  }

  /** 画面の点が指す盤のマス（なければ null） */
  pick(clientX: number, clientY: number): number | null {
    const el = this.renderer.domElement;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(
      this.tiles.map((t) => t.mesh),
      false,
    );
    const c = hits[0]?.object.userData.cell;
    if (typeof c === 'number') return c;
    // 石の間（目地）を押したときは、盤の面との交点から
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const at = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, at)) return null;
    const x = Math.floor(at.x / T + 4);
    const y = Math.floor(4 - at.z / T);
    return x >= 0 && x < 8 && y >= 0 && y < 8 ? y * 8 + x : null;
  }

  // ───────────────────────── 動かす ─────────────────────────

  private target(): Cam {
    // 置いている間は真上に近く（押しやすい）、攻略・結果は斜め上から（洞窟の奥行き）
    if (this.mode === 'place') return { px: 0, py: 4.6, pz: 1.9, lx: 0, ly: -0.1, lz: 0.12 };
    const sway = Math.sin(this.time * 0.13) * 0.06;
    return { px: sway, py: 3.5, pz: 3.0, lx: 0, ly: -0.15, lz: -0.12 };
  }

  update(dt: number): void {
    this.time += dt;
    const now = this.time;
    // たいまつ（時間が少ないほど速く赤く）
    const d = this.danger;
    for (const tc of this.torches) {
      const f = 1 + Math.sin(now * (9 + d * 9) + tc.seed * 1.7) * 0.12 + Math.sin(now * (23 + d * 14) + tc.seed) * 0.07;
      tc.flame.scale.set(1, f, 1);
      tc.core.scale.set(1, 0.9 + (f - 1) * 1.4, 1);
      tc.glow.quaternion.copy(this.camera.quaternion);
      (tc.glow.material as THREE.MeshBasicMaterial).opacity = 0.42 + (f - 1) * 1.4;
    }
    const flick = 1 + Math.sin(now * (11 + d * 10)) * 0.08 + Math.sin(now * 27.3) * 0.05;
    for (const l of this.lights) {
      l.intensity = 5.5 * flick * (1 - d * 0.18);
      l.color.setRGB(1, 0.6 - d * 0.22, 0.28 - d * 0.14);
    }
    this.lantern.intensity = 0.9 + Math.sin(now * 13) * 0.08;
    // 石: 警告の光（0.6 秒でふくらみ、0.25 秒おいて 1.2 秒で消える）・フェイクが沈んで戻る・落ちる
    for (const t of this.tiles) {
      let e = 0;
      if (t.glowT >= 0) {
        const x = now - t.glowT;
        e = x < 0.6 ? Math.sin((x / 0.6) * (Math.PI / 2)) ** 2 : x < 0.85 ? 1 : Math.max(0, 1 - (x - 0.85) / 1.2);
        if (x > 2.05) t.glowT = -1;
        if (!t.halo) {
          const hm = this.own(new THREE.MeshBasicMaterial({ map: pfGlowTex(), color: '#ff9a2a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
          t.halo = new THREE.Mesh(HALO_GEO, hm);
          const p = pfCellPos(this.tiles.indexOf(t));
          t.halo.position.set(p.x, 0.02, p.z);
          t.halo.renderOrder = 4;
          this.scene.add(t.halo);
        }
        t.halo.visible = e > 0.01;
        (t.halo.material as THREE.MeshBasicMaterial).opacity = e * 0.85;
        t.halo.scale.setScalar(0.7 + e * 0.35);
      } else if (t.halo) t.halo.visible = false;
      t.mat.emissiveIntensity = e * 1.6;
      let y = -TH / 2;
      if (t.sinkT >= 0) {
        const x = now - t.sinkT;
        // 0.12 秒で沈み、ばねのように戻る
        y -= x < 0.12 ? (x / 0.12) * 0.055 : 0.055 * Math.exp(-(x - 0.12) * 6) * Math.cos((x - 0.12) * 16);
        const ck = this.overlay(t, 'crack', this.crackMat(), 0.004);
        (ck.material as THREE.MeshBasicMaterial).opacity = 1;
        ck.visible = x < 0.9;
        ck.position.y = y + TH / 2 + 0.004;
        if (x > 1.2) {
          t.sinkT = -1;
          ck.visible = false;
        }
      }
      if (t.fallT >= 0) {
        const x = now - t.fallT;
        const ck = this.overlay(t, 'crack', this.crackMat(), 0.004);
        if (x < 0.35) {
          // ひびが入って震える
          t.mesh.position.x = pfCellPos(this.tiles.indexOf(t)).x + Math.sin(x * 90) * 0.008;
          ck.visible = true;
          ck.position.y = 0.004;
        } else {
          // 崩れて落ちる（まわりに石のかけら）
          if (!t.hole) {
            this.overlay(t, 'hole', this.markMat('hole:normal', pfHoleTex('normal')), -TH + 0.004);
            this.debris(this.tiles.indexOf(t));
          }
          ck.visible = false;
          const fx = x - 0.35;
          y = -TH / 2 - 4.9 * fx * fx;
          t.mesh.rotation.x = fx * 2.1;
          t.mesh.rotation.z = fx * 1.3;
          t.mesh.visible = y > -2.5;
        }
      }
      t.mesh.position.y = y;
    }
    // こま: 跳ねる・落ちる・ゴールで跳ぶ
    if (this.hop) {
      const h = this.hop;
      h.t += dt / 0.19;
      const k = Math.min(1, h.t);
      const e = k * k * (3 - 2 * k);
      this.token.position.lerpVectors(h.from, h.to, e);
      this.token.position.y = Math.sin(Math.PI * k) * 0.1;
      if (k >= 1) {
        this.hop = null;
        this.onLand?.(h.cell);
        if (this.pendingFx) {
          const ev = this.pendingFx;
          this.pendingFx = null;
          this.runFx(ev);
        }
      }
    }
    if (this.fallTok) {
      const x = now - this.fallTok.t - 0.3;
      if (x > 0) {
        this.token.position.y = -4.9 * x * x;
        this.token.scale.setScalar(Math.max(0.01, 1 - x * 0.8));
        this.token.visible = this.token.position.y > -2.2;
      }
    }
    if (this.goalT >= 0) {
      const x = now - this.goalT;
      if (!this.hop) this.token.position.y = Math.max(0, Math.sin(Math.min(1, x / 0.45) * Math.PI) * 0.22);
    }
    // ゴールの光: ふだんはゆっくり脈打つ。ゴールしたら大きく光る
    const gx = this.goalT >= 0 ? Math.max(0, 1 - (now - this.goalT) / 2.4) : 0;
    (this.goalGlow.material as THREE.MeshBasicMaterial).opacity = 0.35 + Math.sin(now * 2.2) * 0.1 + gx * 0.65;
    this.goalGlow.scale.setScalar(1.6 + gx * 1.6);
    this.goalLight.intensity = 1.6 + Math.sin(now * 2.2) * 0.25 + gx * 5;
    this.updateBits(dt);
    this.updateDrips(dt);
    // カメラ
    const tg = this.target();
    if (!this.cur) this.cur = { ...tg };
    else {
      const k = Math.min(1, dt * 2.4);
      for (const key of Object.keys(tg) as (keyof Cam)[]) this.cur[key] += (tg[key] - this.cur[key]) * k;
    }
  }

  private crackMatCache: THREE.MeshBasicMaterial | null = null;
  private crackMat(): THREE.MeshBasicMaterial {
    this.crackMatCache ??= this.own(new THREE.MeshBasicMaterial({ map: pfCrackTex(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    return this.crackMatCache;
  }

  private bitGeo: THREE.BufferGeometry | null = null;
  private debris(cell: number): void {
    this.bitGeo ??= this.own(new THREE.DodecahedronGeometry(0.03, 0));
    const p = pfCellPos(cell);
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(this.bitGeo, PFM.stoneDark());
      const a = (i / 12) * Math.PI * 2;
      m.position.set(p.x + Math.cos(a) * 0.12, 0.01, p.z + Math.sin(a) * 0.12);
      m.scale.setScalar(0.6 + ((i * 7) % 5) / 6);
      this.scene.add(m);
      this.bits.push({ m, v: new THREE.Vector3(Math.cos(a) * 0.35, 0.6 + ((i * 3) % 4) * 0.2, Math.sin(a) * 0.35), life: 1.4 });
    }
  }

  private updateBits(dt: number): void {
    for (const b of this.bits) {
      b.life -= dt;
      b.v.y -= 9.8 * dt;
      b.m.position.addScaledVector(b.v, dt);
      b.m.rotation.x += dt * 6;
      b.m.rotation.y += dt * 4;
    }
    const gone = this.bits.filter((b) => b.life <= 0);
    for (const b of gone) this.scene.remove(b.m);
    if (gone.length > 0) this.bits = this.bits.filter((b) => b.life > 0);
  }

  private dropGeo: THREE.BufferGeometry | null = null;
  private ringGeo: THREE.BufferGeometry | null = null;
  private updateDrips(dt: number): void {
    this.nextDrip -= dt;
    if (this.nextDrip <= 0 && this.tips.length > 0) {
      this.nextDrip = 2.4 + Math.random() * 4.2;
      const tip = this.tips[Math.floor(Math.random() * this.tips.length)]!;
      this.dropGeo ??= this.own(new THREE.SphereGeometry(0.018, 8, 6));
      this.ringGeo ??= this.own(new THREE.RingGeometry(0.8, 1, 24).rotateX(-Math.PI / 2));
      const m = new THREE.Mesh(this.dropGeo, PFM.ice());
      m.scale.set(1, 1.6, 1);
      m.position.copy(tip);
      const rm = new THREE.MeshBasicMaterial({ color: '#9fb6c8', transparent: true, opacity: 0, depthWrite: false });
      const ring = new THREE.Mesh(this.ringGeo, rm);
      ring.position.set(tip.x, -0.455, tip.z);
      ring.visible = false;
      this.scene.add(m, ring);
      this.drops.push({ m, x: tip.x, z: tip.z, y: tip.y, vy: 0, ring, ringT: -1 });
    }
    for (const d of this.drops) {
      if (d.ringT < 0) {
        d.vy -= 9.8 * dt;
        d.y += d.vy * dt;
        d.m.position.y = d.y;
        if (d.y <= -0.45) {
          d.ringT = 0;
          d.m.visible = false;
          d.ring.visible = true;
          // 左右: カメラから見た向き（盤の中心を 0 に）
          this.onDrip?.(THREE.MathUtils.clamp(d.x / 3, -1, 1));
        }
      } else {
        d.ringT += dt;
        const k = d.ringT / 0.9;
        d.ring.scale.setScalar(0.03 + k * 0.16);
        (d.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.7 * (1 - k));
      }
    }
    const gone = this.drops.filter((d) => d.ringT > 0.9);
    for (const d of gone) {
      this.scene.remove(d.m, d.ring);
      (d.ring.material as THREE.Material).dispose();
    }
    if (gone.length > 0) this.drops = this.drops.filter((d) => d.ringT <= 0.9);
  }

  render(): void {
    const el = this.renderer.domElement;
    const W = el.clientWidth || window.innerWidth;
    const H = el.clientHeight || window.innerHeight;
    const c = this.cur ?? this.target();
    const f = this.focus;
    const cam = this.camera;
    cam.aspect = W / Math.max(1, H);
    cam.position.set(c.px, c.py, c.pz);
    this.look.set(c.lx, c.ly, c.lz);
    cam.lookAt(this.look);
    cam.updateMatrixWorld();
    // 四角に収める: 盤の角をカメラから見た向き（奥行きで割った値）にして、その範囲が四角にちょうど入る焦点距離と中心のずれを決める
    // （近い手前の列ほど大きく写るので、距離からの目安ではなく実際に写した範囲で合わせる）
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const p of FIT_PTS) {
      FIT_V.copy(p).applyMatrix4(cam.matrixWorldInverse);
      const d = Math.max(0.05, -FIT_V.z);
      x0 = Math.min(x0, FIT_V.x / d);
      x1 = Math.max(x1, FIT_V.x / d);
      y0 = Math.min(y0, FIT_V.y / d);
      y1 = Math.max(y1, FIT_V.y / d);
    }
    const fw = Math.max(40, f.w);
    const fh = Math.max(40, f.h);
    // 1 の向きの差が何ピクセルになるか（四角の 96% に収める）
    const px = Math.min(fw / Math.max(1e-3, x1 - x0), fh / Math.max(1e-3, y1 - y0)) * 0.96;
    cam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(H / 2 / px)), 5, 120);
    // カメラの正面が写る画面の位置: 写した範囲の中心が四角の中心に来るように
    const ax = f.x + f.w / 2 - ((x0 + x1) / 2) * px;
    const ay = f.y + f.h / 2 + ((y0 + y1) / 2) * px;
    cam.setViewOffset(W, H, W / 2 - ax, H / 2 - ay, W, H);
    cam.updateProjectionMatrix();
    this.renderer.render(this.scene, cam);
  }

  dispose(): void {
    if (this.pathLine) {
      this.pathLine.geometry.dispose();
      (this.pathLine.material as THREE.Material).dispose();
    }
    for (const d of this.drops) (d.ring.material as THREE.Material).dispose();
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.scene.clear();
  }
}
