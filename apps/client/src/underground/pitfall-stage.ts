// ピットフォールの台に座った人の 3D（2026-12-15。docs/PITFALL_PLAN.md。オーナーの決定: 洞窟を斜め上から・盤の全体がいつも見える）。
// 地下の部屋の代わりにこの小さな場面だけを描く（ほかの台と同じ。端末を重くしない）。
//   ・岩の床と壁・つらら・4 本のたいまつ（炎はゆらぐ。時間が少ないほど赤く速く）・ときどき落ちる水のしずく（波紋と音）
//   ・横 8・縦 10 の石の盤（2026-12-16）: 手前の 1 行はスタートの行（緑がかった石・こまは左端から。ほんのり緑に光って消えるを
//     くり返す）、間の 8×8 は罠の場所（縁に A〜H・1〜8）、奥の 1 行はゴールの行（金色の石。どのマスに入ってもゴール）
//   ・ゴールの出口は宝物庫（2026-12-16）: 岩のアーチの中に金貨の山・王冠・開いた宝箱・金の延べ棒・宝石・杯。きらめきが瞬き、
//     ゴールするとこまのまわりから金貨が噴き上がる
//   ・探検家のこま（ランタンの明かりを持つ。1 マスずつ跳ねて動く）
//   ・警告の光（0.6 秒でふくらみ、ゆっくり消える。印は残さない）・落ちる（ひび → 崩れて落ちる → 穴）・フェイク（沈んで戻る）・ゴール（金の光）
//   ・置いている間は自分の置いた罠の印、結果では罠の正体（穴・ステルス・フェイク）と歩いた道を見せる
// どこに描くか（画面の四角）は台の画面（pitfall-ui.ts）が決める

import * as THREE from 'three';
import { PF, PF_CELLS, pfCell, pfTrapAt, pfX, pfY, type PfPlacement } from '@jiro/core';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PFM, pfCrackTex, pfGlowTex, pfHoleTex, pfLabelTex, pfMarkTex, pfRockTex, pfStarTex } from './pitfall-art';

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
/** 盤の縁までの半分の幅（左右）と奥行き（手前と奥） */
const HALF_X = (PF.w / 2) * T;
const HALF_Z = (PF.h / 2) * T;
/** スタートの行・ゴールの行の z */
const START_Z = ((PF.h - 1) / 2) * T;
const GOAL_Z = -START_Z;

export const pfCellPos = (c: number): { x: number; z: number } => ({ x: (pfX(c) - (PF.w - 1) / 2) * T, z: ((PF.h - 1) / 2 - pfY(c)) * T });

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
  /** 大きさ（消える前に小さくする） */
  s: number;
  /** 床の高さ（金貨は床で跳ねる。石のかけらは穴へ落ちるのでなし） */
  floor?: number;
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

/** スタートの行が緑に脈打つ周期（秒） */
const START_PULSE = 2.6;
const EM_START = new THREE.Color('#3be27a');
const EM_WARN = new THREE.Color('#ff8a24');
/** 宝物庫の奥の壁の前の面の z（盤の奥の縁から 1.15 m 奥） */
const VAULT_BACK = -HALF_Z - 1.15;
/** 宝石の色（赤・青・緑・紫） */
const VAULT_GEMS = ['#ff2a4a', '#2f7dff', '#22e07c', '#b44cff'];
/** きらめく所（x・床からの高さ・奥の壁からの距離） */
const VAULT_SPARKS: [number, number, number][] = [
  [0.02, 0.5, 0.46],
  [-0.22, 0.27, 0.36],
  [0.27, 0.25, 0.34],
  [-0.12, 0.33, 0.58],
  [0.4, 0.14, 0.62],
  [-0.62, 0.2, 0.52],
  [0.7, 0.17, 0.55],
  [-0.98, 0.33, 0.66],
  [1.0, 0.33, 0.6],
  [0.5, 0.16, 0.98],
  [-0.5, 0.12, 0.98],
  [-0.34, 0.16, 0.86],
  [0.2, 0.05, 0.95],
  [-0.8, 0.04, 1.02],
  [0.85, 0.04, 1.05],
  [0.0, 0.08, 0.8],
];
/** 画面に入れる宝物庫の高さ（王冠の上） */
const VAULT_FIT_Y = 0.36;
/** 崩れた岩 */
const VAULT_ROCK = new THREE.DodecahedronGeometry(1, 0);

/** 決まった種の乱数（宝物庫の並びがいつも同じになる） */
function vaultRng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 金貨の山（半球をでこぼこにした形。底は平ら） */
function moundGeo(r: () => number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 24, 9, 0, Math.PI * 2, 0, Math.PI / 2);
  const p = g.attributes.position as THREE.BufferAttribute;
  const ph = r() * 10;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = Math.sin(x * 9 + z * 7 + ph) * 0.045 + Math.sin(x * 17 - z * 13 + y * 5) * 0.025;
    // 山の裾は広く（積もった金貨が流れる）、てっぺんは少しとがる
    const k = 1 + n * Math.min(1, y * 4);
    p.setXYZ(i, x * k, y > 0.001 ? y ** 0.85 * k : 0, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** 画面に必ず入れる所（盤・縁の 1〜8 と A〜H・START・GOAL）。カメラの向きを決めてから、これを全部フォーカスの四角に写して収める */
const FIT_PTS: THREE.Vector3[] = (() => {
  const out: THREE.Vector3[] = [];
  for (const x of [-HALF_X - 0.24, HALF_X + 0.06]) for (const z of [-HALF_Z - 0.3, HALF_Z + 0.4]) for (const y of [-0.12, 0.12]) out.push(new THREE.Vector3(x, y, z));
  return out;
})();
const FIT_V = new THREE.Vector3();
/** 攻略と結果の間は、宝物庫の金貨の山のてっぺん（王冠）まで収める（罠を置く間は盤を大きく見せるために収めない。なめらかに切り替える） */
const FIT_VAULT = new THREE.Vector3();

const TILE_GEO = new THREE.BoxGeometry(TS, TH, TS);
const FLAT_GEO = new THREE.PlaneGeometry(TS * 0.94, TS * 0.94).rotateX(-Math.PI / 2);
const HALO_GEO = new THREE.PlaneGeometry(T * 2.3, T * 2.3).rotateX(-Math.PI / 2);
/** ゴールの行の全体をおおう光 */
const GOAL_GEO = new THREE.PlaneGeometry(HALF_X * 2 + 0.7, T * 2).rotateX(-Math.PI / 2);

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
  /** 0: 盤だけを収める（置く間）〜 1: 宝物庫まで収める（攻略・結果） */
  private fitK = 0;
  private vaultBack: THREE.Mesh | null = null;
  private startLine: THREE.MeshBasicMaterial | null = null;
  private startHalo: THREE.MeshBasicMaterial | null = null;
  private sparks: THREE.Points | null = null;
  private raycaster = new THREE.Raycaster();
  private look = new THREE.Vector3();
  /** 水のしずくが落ちた（pan: −1 左〜1 右。台の画面が音を鳴らす） */
  onDrip: ((pan: number) => void) | null = null;

  constructor(private renderer: THREE.WebGLRenderer) {
    const sc = this.scene;
    sc.background = new THREE.Color('#07090b');
    // 盤が縦に長いので、奥のゴールの行まで霧で暗くならないように
    sc.fog = new THREE.Fog('#07090b', 4.4, 10.5);
    this.buildCave();
    this.buildBoard();
    // 明かり: 洞窟の冷たい空気・上からの弱い光（盤が読めるように）・たいまつの暖かい光 2 つ（4 本の炎の間）
    sc.add(new THREE.HemisphereLight('#8aa0b8', '#1a120c', 0.55));
    const key = new THREE.DirectionalLight('#cfd8e6', 0.55);
    key.position.set(-1.2, 4, 2.2);
    sc.add(key);
    for (const [x, z] of [
      [-HALF_X - 0.3, HALF_Z + 0.3],
      [HALF_X + 0.3, -HALF_Z - 0.3],
    ] as const) {
      const l = new THREE.PointLight('#ff9a48', 5.5, 6.5, 1.6);
      l.position.set(x, 0.9, z);
      sc.add(l);
      this.lights.push(l);
    }
    // ゴールの行と宝物庫の金の光（宝物庫の前から、ゴールの行と宝を照らす）
    this.goalLight = new THREE.PointLight('#ffc860', 2.4, 3.6, 1.5);
    this.goalLight.position.set(0, 0.6, VAULT_BACK + 0.75);
    sc.add(this.goalLight);
    const glowMat = new THREE.MeshBasicMaterial({ map: pfGlowTex(), color: '#ffd77a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.owned.push(glowMat);
    this.goalGlow = new THREE.Mesh(GOAL_GEO, glowMat);
    this.goalGlow.position.set(0, 0.03, GOAL_Z);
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
    // 転がる岩（盤のまわりの床。盤が縦に長いので奥と手前へ離す。手前のカメラの側には置かない）
    const boulderGeo = this.own(new THREE.DodecahedronGeometry(1, 0));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.3;
      if (Math.sin(a) > 0.3) continue;
      const r = 2.35 + ((i * 7) % 5) / 6 + Math.abs(Math.sin(a)) * 0.55;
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
      const x = sx * (HALF_X + 0.3);
      const z = sz * (HALF_Z + 0.3);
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
    const slabGeo = this.own(new THREE.BoxGeometry(HALF_X * 2 + 0.34, 0.36, HALF_Z * 2 + 0.34));
    const slab = new THREE.Mesh(slabGeo, PFM.rockDark());
    slab.position.y = -TH - 0.18;
    sc.add(slab);
    const groutGeo = this.own(new THREE.PlaneGeometry(HALF_X * 2, HALF_Z * 2).rotateX(-Math.PI / 2));
    const grout = new THREE.Mesh(groutGeo, this.own(new THREE.MeshStandardMaterial({ color: '#0d0907', roughness: 1 })));
    grout.position.y = -TH + 0.002;
    sc.add(grout);
    const stone = PFM.stone();
    for (let c = 0; c < PF_CELLS; c++) {
      // 石ごとに少しだけ色を変える（同じ石が並んで見えないように）。スタートの行は緑がかった石、ゴールの行は金色の石
      const k = 0.86 + (((c * 37) % 11) / 11) * 0.22;
      const y = pfY(c);
      const color = y === 0 ? new THREE.Color(k * 0.74, k * 0.98, k * 0.78) : y === PF.h - 1 ? new THREE.Color(k * 1.08, k * 0.86, k * 0.46) : new THREE.Color(k, k * 0.98, k * 0.95);
      const mat = this.own(new THREE.MeshStandardMaterial({ map: stone.map, roughness: 0.82, color, emissive: '#ff8a24', emissiveIntensity: 0 }));
      const mesh = new THREE.Mesh(TILE_GEO, mat);
      const p = pfCellPos(c);
      mesh.position.set(p.x, -TH / 2, p.z);
      mesh.rotation.y = ((c * 7) % 4) * (Math.PI / 2);
      mesh.userData.cell = c;
      sc.add(mesh);
      this.tiles.push({ mesh, mat, glowT: -1, sinkT: -1, fallT: -1, crack: null, mark: null, hole: null, halo: null });
    }
    // スタートの行と罠の場所、罠の場所とゴールの行の境の線（石の間の目地に光る細い線）
    const lineGeo = this.own(new THREE.PlaneGeometry(HALF_X * 2, 0.026).rotateX(-Math.PI / 2));
    for (const [z, color] of [
      [START_Z - T / 2, '#7fe08c'],
      [GOAL_Z + T / 2, '#ffc94a'],
    ] as const) {
      const lm = this.own(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75 }));
      const line = new THREE.Mesh(lineGeo, lm);
      line.position.set(0, -0.02, z);
      sc.add(line);
      if (z > 0) this.startLine = lm;
    }
    // スタートのマス（こまが始まる左端）の下の緑の光（スタートの行といっしょに脈打つ）
    this.startHalo = this.own(new THREE.MeshBasicMaterial({ map: pfGlowTex(), color: '#7fe08c', transparent: true, opacity: 0.38, depthWrite: false, blending: THREE.AdditiveBlending }));
    const startGlow = new THREE.Mesh(HALO_GEO, this.startHalo);
    const sp = pfCellPos(PF.start);
    startGlow.position.set(sp.x, 0.006, sp.z);
    startGlow.scale.setScalar(0.62);
    sc.add(startGlow);
    // 縁の文字（手前に A〜H、左に罠の場所の 1〜8）・START・GOAL
    const labelGeo = this.own(new THREE.PlaneGeometry(0.34, 0.17).rotateX(-Math.PI / 2));
    const label = (text: string, x: number, z: number, color?: string, scale = 1) => {
      const m = this.own(new THREE.MeshBasicMaterial({ map: pfLabelTex(text, color), transparent: true, depthWrite: false }));
      const mesh = new THREE.Mesh(labelGeo, m);
      mesh.position.set(x, 0.003, z);
      mesh.scale.setScalar(scale);
      sc.add(mesh);
    };
    for (let i = 0; i < PF.w; i++) label('ABCDEFGH'[i]!, pfCellPos(pfCell(i, 0)).x, HALF_Z + 0.09, '#e9d4a8', 0.62);
    for (let y = 1; y <= PF.h - 2; y++) label(String(y), -HALF_X - 0.09, pfCellPos(pfCell(0, y)).z, '#e9d4a8', 0.62);
    label('START', 0, HALF_Z + 0.26, '#9ff0a6', 1.25);
    label('GOAL', 0, -HALF_Z - 0.085, '#ffd77a', 0.9);
    this.buildVault();
  }

  /**
   * ゴールの出口の宝物庫（2026-12-16。オーナーの決定: 宝の宝庫のように）: 盤の奥の岩のアーチの中に金貨の山・王冠・
   * 開いた宝箱 2 つ・金の延べ棒・宝石・杯。こぼれた金貨が盤の手前まで散らばり、きらめきが瞬く。
   * 端末を重くしないように、同じ素材の物は 1 つの形にまとめる（描く回数は 10 回ほど）
   */
  private buildVault(): void {
    const sc = this.scene;
    const r = vaultRng(17);
    const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const tmp = new THREE.Object3D();
    const put = (mat: THREE.Material, geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, parent?: THREE.Matrix4) => {
      tmp.position.set(x, y, z);
      tmp.rotation.set(rx, ry, rz);
      tmp.scale.set(sx, sy, sz);
      tmp.updateMatrix();
      const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(parent ? new THREE.Matrix4().multiplyMatrices(parent, tmp.matrix) : tmp.matrix);
      // 形をまとめるので、どの形も同じ属性（位置・向き・UV）にそろえる
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      let list = buckets.get(mat);
      if (!list) buckets.set(mat, (list = []));
      list.push(g);
    };
    const rock = PFM.rockDark();
    const gold = PFM.gold();
    const pile = PFM.goldPile();
    const wood = PFM.chest();
    const box = new THREE.BoxGeometry(1, 1, 1);
    const floorY = -0.1;
    const zf = -HALF_Z - 0.17;
    // 床（盤の土台の続き）と奥の壁・岩の柱・アーチ
    put(rock, box, 0, floorY - 0.18, zf - 0.55, 0, 0, 0, HALF_X * 2 + 0.34, 0.36, 1.1);
    put(rock, box, 0, 0.3, VAULT_BACK - 0.12, 0, 0, 0, 3.0, 0.8, 0.24);
    for (const sx of [-1, 1]) {
      put(rock, box, sx * 1.22, 0.16, VAULT_BACK + 0.08, 0, sx * 0.12, 0, 0.3, 0.52, 0.34);
      // 柱のまわりの崩れた岩
      put(rock, VAULT_ROCK, sx * 1.42, floorY + 0.05, VAULT_BACK + 0.32, 0.4, sx, 0.3, 0.11, 0.08, 0.1);
    }
    const arch = new THREE.TorusGeometry(1.22, 0.15, 7, 22, Math.PI);
    put(rock, arch, 0, 0.42, VAULT_BACK + 0.08, 0, 0, 0, 1, 0.3, 1.15);
    // 金貨の山（真ん中の大きな山と左右の小さな山・手前へ広がる金貨のじゅうたん）
    const mound = moundGeo(r);
    put(pile, mound, 0, floorY, VAULT_BACK + 0.42, 0, 0.3, 0, 0.78, 0.36, 0.42);
    put(pile, mound, -0.64, floorY, VAULT_BACK + 0.5, 0, 1.1, 0, 0.36, 0.19, 0.3);
    put(pile, mound, 0.68, floorY, VAULT_BACK + 0.52, 0, 2.2, 0, 0.32, 0.16, 0.27);
    put(pile, mound, 0, floorY, zf - 0.4, 0, 0, 0, 1.08, 0.055, 0.28);
    // 王冠（山のてっぺん。ふちがぎざぎざの金の輪）
    const crown = new THREE.CylinderGeometry(0.085, 0.072, 0.075, 16, 1, true);
    const cp = crown.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < cp.count; i++) if (cp.getY(i) > 0 && i % 2 === 0) cp.setY(i, cp.getY(i) + 0.05);
    crown.computeVertexNormals();
    put(gold, crown, 0.02, floorY + 0.38, VAULT_BACK + 0.44, 0.12, 0.4, -0.16, 1.3);
    put(gold, new THREE.CylinderGeometry(0.075, 0.075, 0.012, 16), 0.02, floorY + 0.336, VAULT_BACK + 0.44, 0.12, 0.4, -0.16, 1.3);
    // 宝箱（左右に 1 つずつ。ふたが開いて中から金があふれる）
    const lidGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.36, 12, 1, false, 0, Math.PI);
    const fill = moundGeo(r);
    for (const [x, z, ry] of [
      [-0.98, zf - 0.5, 0.55],
      [1.0, zf - 0.55, -0.5],
    ] as const) {
      tmp.position.set(x, floorY, z);
      tmp.rotation.set(0, ry, 0);
      tmp.scale.setScalar(1);
      tmp.updateMatrix();
      const m = tmp.matrix.clone();
      put(wood, box, 0, 0.1, 0, 0, 0, 0, 0.36, 0.2, 0.24, m);
      // 金具（縦の帯 2 本・上の縁・下の縁・前の錠前）
      for (const bx of [-0.13, 0.13]) put(gold, box, bx, 0.1, 0, 0, 0, 0, 0.034, 0.206, 0.246, m);
      put(gold, box, 0, 0.19, 0, 0, 0, 0, 0.366, 0.026, 0.248, m);
      put(gold, box, 0, 0.012, 0, 0, 0, 0, 0.366, 0.024, 0.248, m);
      put(gold, box, 0, 0.15, 0.122, 0, 0, 0, 0.06, 0.075, 0.012, m);
      // ふた（後ろの縁で開いて、後ろへ倒れる。縁にも金具）
      const lid = new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeTranslation(0, 0.2, -0.12).multiply(new THREE.Matrix4().makeRotationX(-1.75)));
      put(wood, lidGeo, 0, 0, 0.12, 0, 0, Math.PI / 2, 1, 1.06, 1.09, lid);
      for (const bx of [-0.13, 0.13]) put(gold, lidGeo, bx, 0, 0.12, 0, 0, Math.PI / 2, 1.06, 0.1, 1.13, lid);
      // 中の金（箱からあふれて盛り上がる）
      put(pile, fill, 0, 0.19, 0.0, 0, 0, 0, 0.175, 0.12, 0.118, m);
    }
    // 金の延べ棒（山の左右の手前に積む）
    const bar = new THREE.BoxGeometry(0.13, 0.042, 0.062);
    const bp = bar.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < bp.count; i++) if (bp.getY(i) > 0) bp.setXYZ(i, bp.getX(i) * 0.78, bp.getY(i), bp.getZ(i) * 0.7);
    bar.computeVertexNormals();
    const stack = (x: number, z: number, ry: number, rows: number[]) => {
      tmp.position.set(x, floorY, z);
      tmp.rotation.set(0, ry, 0);
      tmp.scale.setScalar(1);
      tmp.updateMatrix();
      const m = tmp.matrix.clone();
      rows.forEach((n, layer) => {
        for (let i = 0; i < n; i++) put(gold, bar, (i - (n - 1) / 2) * 0.076, 0.021 + layer * 0.042, 0, 0, 0, 0, 1, 1, 1, m);
      });
    };
    stack(0.5, zf - 0.22, -0.35, [3, 2, 1]);
    stack(-0.5, zf - 0.2, 0.45, [2, 1]);
    // 杯（金貨の山の左の前）
    const cup = new THREE.LatheGeometry(
      [
        [0, 0],
        [0.04, 0],
        [0.035, 0.01],
        [0.008, 0.02],
        [0.008, 0.07],
        [0.035, 0.085],
        [0.045, 0.13],
        [0.04, 0.13],
        [0.03, 0.09],
        [0, 0.085],
      ].map(([a, b]) => new THREE.Vector2(a, b)),
      12,
    );
    put(gold, cup, -0.34, floorY, zf - 0.33, 0, 0, 0.1);
    // こぼれた金貨（手前ほどまばら。盤の縁の先まで）
    const coin = new THREE.CylinderGeometry(0.032, 0.032, 0.007, 12);
    for (let i = 0; i < 70; i++) {
      const fr = r();
      const x = (r() * 2 - 1) * (1.35 - fr * 0.5);
      const z = zf - 0.02 - (1 - fr) * 0.55 - r() * 0.12;
      const lean = r() < 0.3 ? 0.4 + r() * 0.5 : r() * 0.15;
      put(gold, coin, x, floorY + 0.004 + lean * 0.03, z, lean, r() * Math.PI, 0);
    }
    // 宝石（赤・青・緑・紫。山と宝箱の上に）
    const gem = new THREE.OctahedronGeometry(0.042, 0);
    const spots: [number, number, number][] = [
      [-0.2, 0.2, 0.34],
      [0.25, 0.18, 0.32],
      [0.05, 0.28, 0.3],
      [-0.45, 0.07, 0.48],
      [0.5, 0.06, 0.47],
      [-0.6, 0.12, 0.62],
      [0.7, 0.1, 0.62],
      [0.3, 0.02, 0.72],
      [-0.15, 0.02, 0.75],
      [0.85, 0.02, 0.85],
      [-0.85, 0.02, 0.86],
      [0.1, 0.03, 0.88],
    ];
    const gemMats = VAULT_GEMS.map((c) => this.own(new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.55, roughness: 0.15, metalness: 0.2, flatShading: true })));
    spots.forEach(([x, y, dz], i) => put(gemMats[i % gemMats.length]!, gem, x, floorY + y + 0.03, VAULT_BACK + dz, r() * 3, r() * 3, 0, 1, 1.35, 1));
    put(gemMats[0]!, gem, 0.03, floorY + 0.385, VAULT_BACK + 0.55, 0, 0.4, 0, 0.6, 0.8, 0.6);
    // 箱の中の宝石
    put(gemMats[1]!, gem, -0.95, floorY + 0.27, zf - 0.47, 0.3, 0.5, 0);
    put(gemMats[2]!, gem, 0.97, floorY + 0.27, zf - 0.53, 0.2, 1.2, 0);
    // まとめて置く
    for (const [mat, list] of buckets) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      sc.add(new THREE.Mesh(this.own(merged), mat));
    }
    for (const g of [box, arch, mound, crown, lidGeo, fill, bar, cup, coin, gem]) g.dispose();
    // アーチの奥の金色の光（暗い洞窟の中で宝物庫だけが明るい）
    const back = new THREE.Mesh(
      this.own(new THREE.PlaneGeometry(2.6, 1.3)),
      this.own(new THREE.MeshBasicMaterial({ map: pfGlowTex(), color: '#ffb54a', transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })),
    );
    back.position.set(0, 0.32, VAULT_BACK + 0.02);
    sc.add(back);
    this.vaultBack = back;
    // きらめき（星が瞬く。1 回で描く点の集まり。色を明るくしたり暗くしたりする）
    const n = VAULT_SPARKS.length;
    const sg = this.own(new THREE.BufferGeometry());
    sg.setAttribute('position', new THREE.Float32BufferAttribute(VAULT_SPARKS.flatMap(([x, y, dz]) => [x, floorY + y, VAULT_BACK + dz]), 3));
    sg.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n * 3).fill(0), 3));
    this.sparks = new THREE.Points(sg, this.own(new THREE.PointsMaterial({ map: pfStarTex(), size: 0.3, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })));
    this.sparks.renderOrder = 5;
    sc.add(this.sparks);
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
    if (ev.goal) {
      this.goalT = this.time;
      this.coinBurst(ev.cell);
    }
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
    const x = Math.floor(at.x / T + PF.w / 2);
    const y = Math.floor(PF.h / 2 - at.z / T);
    return x >= 0 && x < PF.w && y >= 0 && y < PF.h ? pfCell(x, y) : null;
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
    // スタートの行: 緑にほんのり光って消えるをくり返す（2.6 秒ごと。消えている間を少し長く）
    const pulse = (0.5 - 0.5 * Math.cos((now / START_PULSE) * Math.PI * 2)) ** 1.6;
    if (this.startLine) this.startLine.opacity = 0.35 + pulse * 0.6;
    if (this.startHalo) this.startHalo.opacity = 0.12 + pulse * 0.4;
    // 石: 警告の光（0.6 秒でふくらみ、0.25 秒おいて 1.2 秒で消える）・フェイクが沈んで戻る・落ちる
    for (let c = 0; c < this.tiles.length; c++) {
      const t = this.tiles[c]!;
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
      // 警告の光は橙。スタートの行の石は光っていない間だけ緑に脈打つ
      if (c < PF.w && e <= 0.01) {
        t.mat.emissive.copy(EM_START);
        t.mat.emissiveIntensity = pulse * 0.12;
      } else {
        if (c < PF.w) t.mat.emissive.copy(EM_WARN);
        t.mat.emissiveIntensity = e * 1.6;
      }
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
    (this.goalGlow.material as THREE.MeshBasicMaterial).opacity = 0.3 + Math.sin(now * 2.2) * 0.08 + gx * 0.6;
    this.goalGlow.scale.set(1 + gx * 0.15, 1, 1 + gx * 1.2);
    this.goalLight.intensity = 2.4 + Math.sin(now * 2.2) * 0.3 + gx * 5;
    // 宝物庫: 奥の光がゆっくり息をし、きらめきが順に瞬く（ゴールしたら一斉に強く）
    if (this.vaultBack) (this.vaultBack.material as THREE.MeshBasicMaterial).opacity = 0.42 + Math.sin(now * 1.3) * 0.07 + gx * 0.45;
    if (this.sparks) {
      const col = this.sparks.geometry.attributes.color as THREE.BufferAttribute;
      for (let i = 0; i < col.count; i++) {
        const k = Math.max(0, Math.sin(now * (1.1 + (i % 5) * 0.31 + gx * 4) + i * 2.399)) ** 10 * (1 + gx) + gx * 0.35;
        col.setXYZ(i, k, k * 0.9, k * 0.62);
      }
      col.needsUpdate = true;
    }
    this.updateBits(dt);
    this.updateDrips(dt);
    // カメラ
    const wantK = this.mode === 'place' ? 0 : 1;
    this.fitK = this.cur ? this.fitK + (wantK - this.fitK) * Math.min(1, dt * 2.4) : wantK;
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
      this.bits.push({ m, v: new THREE.Vector3(Math.cos(a) * 0.35, 0.6 + ((i * 3) % 4) * 0.2, Math.sin(a) * 0.35), life: 1.4, s: m.scale.x });
    }
  }

  /** ゴール: こまのまわりから金貨が噴き上がって、まわりの石に散らばる */
  private coinGeo: THREE.BufferGeometry | null = null;
  private coinBurst(cell: number): void {
    this.coinGeo ??= this.own(new THREE.CylinderGeometry(0.036, 0.036, 0.008, 12));
    const p = pfCellPos(cell);
    for (let i = 0; i < 32; i++) {
      const m = new THREE.Mesh(this.coinGeo, PFM.gold());
      const a = (i / 32) * Math.PI * 2 + Math.random() * 0.3;
      const sp = 0.35 + Math.random() * 0.55;
      m.position.set(p.x, 0.12, p.z);
      m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      this.scene.add(m);
      this.bits.push({ m, v: new THREE.Vector3(Math.cos(a) * sp, 1.9 + Math.random() * 1.1, Math.sin(a) * sp * 0.8), life: 1.5 + Math.random() * 0.5, s: 1, floor: 0.004 });
    }
  }

  private updateBits(dt: number): void {
    for (const b of this.bits) {
      b.life -= dt;
      b.v.y -= 9.8 * dt;
      b.m.position.addScaledVector(b.v, dt);
      if (b.floor !== undefined && b.m.position.y < b.floor && b.v.y < 0) {
        // 床で跳ねて、だんだん止まる
        b.m.position.y = b.floor;
        b.v.y *= -0.32;
        b.v.x *= 0.5;
        b.v.z *= 0.5;
      }
      const spin = b.floor !== undefined && b.v.lengthSq() < 0.04 ? 0 : 1;
      b.m.rotation.x += dt * 6 * spin;
      b.m.rotation.y += dt * 4 * spin;
      if (b.life < 0.3) b.m.scale.setScalar(Math.max(0.01, b.life / 0.3) * b.s);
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
    // 宝物庫の点は、置く間は盤の奥の縁（収める範囲の中）に重ね、攻略・結果では王冠の上へ動かす
    const k = this.fitK;
    FIT_VAULT.set(0, THREE.MathUtils.lerp(0.12, VAULT_FIT_Y, k), THREE.MathUtils.lerp(-HALF_Z - 0.3, VAULT_BACK + 0.4, k));
    for (let i = 0; i <= FIT_PTS.length; i++) {
      FIT_V.copy(FIT_PTS[i] ?? FIT_VAULT).applyMatrix4(cam.matrixWorldInverse);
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
