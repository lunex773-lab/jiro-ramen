// 隠し扉と武器庫（じろ1 5.12。オーナーの判断: 本物の武器・血の表現あり）。
// 武器の形（手に持つ・棚に並べる）と、店の右の横の壁の外の物置（壁と同じ見た目の隠し扉・中の武器の棚）
import * as THREE from 'three';
import { ARMORY_DEPTH, armoryRect, CELL, ELEVATOR_DEPTH, ELEVATOR_DOOR_H, ELEVATOR_DOOR_W, elevatorRect, STORE_WALL_T, WEAPON_IDS, type StageDef } from '@jiro/core';
import { buildingMat, CEILING_Y } from './shop';
import { cached, GeoBuilder, meshesFromMerged, type Disposable } from './common';
import { MAT, plastic } from './materials';

type Parts = { geo: THREE.BufferGeometry; mat: THREE.Material }[];

function std(key: string, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return cached('weaponmat:' + key, () => new THREE.MeshStandardMaterial(p));
}

const WM = {
  blade: () => std('blade', { color: '#d8dde2', metalness: 0.9, roughness: 0.18 }),
  gunMetal: () => std('gunMetal', { color: '#2b2d31', metalness: 0.7, roughness: 0.35 }),
  wood: () => std('wood', { color: '#6b4426', roughness: 0.6 }),
  grip: () => plastic('#151515', 0.8),
  wrap: () => std('wrap', { color: '#2a2440', roughness: 0.9 }),
  alu: () => std('bat', { color: '#c9ccd2', metalness: 0.75, roughness: 0.3 }),
  rust: () => std('pipe', { color: '#6d6a66', metalness: 0.55, roughness: 0.6 }),
  bomb: () => std('bomb', { color: '#1c1c1e', metalness: 0.2, roughness: 0.55 }),
  fuse: () => std('fuse', { color: '#c8b48a', roughness: 0.9 }),
  // 店の横の壁と同じ色（shop.ts の腰板・しっくい・見切り）
  wainscot: () => std('wainscot', { color: '#6a4a30', roughness: 0.6 }),
  plaster: () => MAT.plaster(),
  trim: () => MAT.woodLight(),
  seam: () => std('seam', { color: '#4b3a2c', roughness: 0.85 }),
  dark: () => std('closet', { color: '#141110', roughness: 1 }),
  board: () => std('board', { color: '#4d4237', roughness: 0.85 }),
  // 通りに面した端は店の正面と同じ色（shop.ts の facade）
  facade: () => std('facade', { color: '#3b3330', roughness: 0.8 }),
};

/** 武器の形（握る位置が原点。先は -z 方向） */
export function weaponParts(id: string): Parts {
  return cached('weapon:' + id, () => {
    const b = new GeoBuilder();
    switch (id) {
      case 'katana':
        b.box(WM.wrap(), 0.035, 0.035, 0.26, { z: 0.02 });
        b.cyl(WM.gunMetal(), 0.045, 0.045, 0.012, 12, { z: -0.115, rx: Math.PI / 2 });
        b.box(WM.blade(), 0.008, 0.03, 0.7, { z: -0.47 });
        break;
      case 'knife':
        b.box(WM.wood(), 0.025, 0.03, 0.12, { z: 0.02 });
        b.box(WM.blade(), 0.005, 0.04, 0.2, { z: -0.14, y: 0.005 });
        break;
      case 'bat':
        b.cyl(WM.grip(), 0.018, 0.018, 0.2, 10, { z: 0.08, rx: -Math.PI / 2 });
        b.cyl(WM.alu(), 0.034, 0.02, 0.55, 12, { z: -0.02, rx: -Math.PI / 2 });
        break;
      case 'pipe':
        b.cyl(WM.rust(), 0.022, 0.022, 0.75, 10, { z: 0.15, rx: -Math.PI / 2 });
        break;
      case 'pistol':
        b.box(WM.grip(), 0.03, 0.1, 0.045, { y: -0.04, rx: 0.25 });
        b.box(WM.gunMetal(), 0.032, 0.04, 0.19, { y: 0.02, z: -0.06 });
        break;
      case 'shotgun':
        b.box(WM.wood(), 0.04, 0.07, 0.28, { y: -0.02, z: 0.12 });
        b.box(WM.gunMetal(), 0.04, 0.05, 0.16, { y: 0.01, z: -0.08 });
        b.cyl(WM.gunMetal(), 0.014, 0.014, 0.55, 10, { y: 0.02, z: -0.15, rx: -Math.PI / 2 });
        b.box(WM.wood(), 0.04, 0.035, 0.18, { y: -0.015, z: -0.28 });
        break;
      case 'bomb':
      default:
        b.add(WM.bomb(), new THREE.SphereGeometry(0.07, 14, 10), { y: 0.0 });
        b.cyl(WM.gunMetal(), 0.022, 0.022, 0.03, 10, { y: 0.06 });
        b.cyl(WM.fuse(), 0.004, 0.004, 0.06, 6, { y: 0.09, rz: 0.3 });
        break;
    }
    return b.merged();
  });
}

/** 手に持つ武器（一人称の手元・人物の手で共用） */
export function createWeapon(id: string): THREE.Object3D {
  const g = meshesFromMerged(weaponParts(id));
  return g;
}

export interface ArmoryModel extends Disposable {
  group: THREE.Group;
  setOpen(open: boolean, dt: number): void;
  /** 地下へのエレベーターの扉（地下の計画 2026-12-01） */
  setElevatorOpen(open: boolean, dt: number): void;
}

/**
 * 武器の保管庫と地下へのエレベーター（地下の計画 2026-12-01。オーナーの判断: 保管庫はエレベーターの横）と、店の右の横の壁の外の「ふかし壁」。
 *  - ふかし壁: 横の壁ぜんぶを同じ厚み・見た目（下は腰板、上はしっくい、0.8m ごとの縦の継ぎ目）。じろ1 5.12 の隠し扉はなくなった
 *  - 保管庫: 店の右隣の建物の、右の通りに面した側面。建物の壁と同じ色の隠し扉で、開くと中に武器の棚がある（外から見て保管庫とわからない）
 *  - エレベーター: 保管庫の隣。暗い鉄の引き戸（業務用の扉のように見せる）と、呼び出しボタン。開くと暖かい明かりのかご
 * 建物の箱は shop.ts が、保管庫とかごの所をあけて作る
 */
export function createArmory(stage: StageDef): ArmoryModel {
  const H = CEILING_Y;
  const LOW = 0.9;
  const group = new THREE.Group();
  group.name = 'armory';
  const b = new GeoBuilder();
  // ── 店の右の横の壁の外のふかし壁（見た目だけ） ──
  const fx0 = stage.w * CELL + STORE_WALL_T;
  const fw = ARMORY_DEPTH;
  const fcx = fx0 + fw / 2;
  const fx1 = fx0 + fw;
  const zFront = -STORE_WALL_T;
  const zBack = stage.d * CELL + STORE_WALL_T;
  b.box(WM.wainscot(), fw, LOW, zBack - zFront, { x: fcx, y: LOW / 2, z: (zFront + zBack) / 2 });
  b.box(WM.plaster(), fw, H - LOW, zBack - zFront, { x: fcx, y: LOW + (H - LOW) / 2, z: (zFront + zBack) / 2, uv: 1.5 });
  // 通りから見える端は店の正面の続きに見せる
  b.box(WM.facade(), fw + 0.01, H + 0.02, 0.02, { x: fcx, y: (H + 0.02) / 2, z: zFront - 0.01 });
  // 腰板の上の見切りと、縦の継ぎ目（0.8m ごと）
  b.box(WM.trim(), 0.04, 0.04, zBack - zFront, { x: fx1 + 0.005, y: LOW + 0.02, z: (zFront + zBack) / 2 });
  for (let z = 0; z < zBack - 0.05; z += 0.8) b.box(WM.seam(), 0.012, H - 0.02, 0.012, { x: fx1 + 0.004, y: H / 2, z });

  // ── 保管庫（右隣の建物の右の側面の中） ──
  const r = armoryRect(stage);
  const doorZ0 = r.z0 + 0.2;
  const doorZ1 = r.z1 - 0.2;
  const doorH = 2.0;
  const w = r.x1 - r.x0;
  const wall = buildingMat(1);
  // 扉の左右の壁の面（建物と同じ色）と、中の暗い奥・側面・天井・武器の棚
  b.box(wall, 0.06, doorH, doorZ0 - r.z0, { x: r.x1 - 0.03, y: doorH / 2, z: (r.z0 + doorZ0) / 2 });
  b.box(wall, 0.06, doorH, r.z1 - doorZ1, { x: r.x1 - 0.03, y: doorH / 2, z: (doorZ1 + r.z1) / 2 });
  // 中の面は壁の面より奥で止める（閉じているとき、扉の縁に暗い線が見えないように）
  const iw = w - 0.07;
  const icx = r.x0 + iw / 2;
  b.box(WM.dark(), 0.02, doorH, r.z1 - r.z0, { x: r.x0 + 0.01, y: doorH / 2, z: (r.z0 + r.z1) / 2 });
  b.box(WM.dark(), iw, 0.02, doorZ1 - doorZ0, { x: icx, y: doorH - 0.02, z: (doorZ0 + doorZ1) / 2 });
  b.box(WM.dark(), iw, 0.02, doorZ1 - doorZ0, { x: icx, y: 0.01, z: (doorZ0 + doorZ1) / 2 });
  for (const z of [doorZ0 + 0.01, doorZ1 - 0.01]) b.box(WM.dark(), iw, doorH - 0.02, 0.02, { x: icx, y: doorH / 2, z });
  b.box(WM.board(), 0.03, 1.4, doorZ1 - doorZ0 - 0.06, { x: r.x0 + 0.05, y: 1.05, z: (doorZ0 + doorZ1) / 2 });

  // ── エレベーター（保管庫の隣。かごは建物の中） ──
  const e = elevatorRect(stage);
  const ez = (e.z0 + e.z1) / 2;
  const EW = ELEVATOR_DOOR_W;
  const EH = ELEVATOR_DOOR_H;
  const ex = e.x1;
  // 枠（壁から少し出る）と、扉の上の細い庇
  b.box(EM.frame(), 0.06, EH + 0.08, 0.08, { x: ex + 0.01, y: (EH + 0.08) / 2, z: ez - EW / 2 - 0.04 });
  b.box(EM.frame(), 0.06, EH + 0.08, 0.08, { x: ex + 0.01, y: (EH + 0.08) / 2, z: ez + EW / 2 + 0.04 });
  b.box(EM.frame(), 0.06, 0.08, EW + 0.16, { x: ex + 0.01, y: EH + 0.04, z: ez });
  b.box(EM.frame(), 0.04, 0.03, EW, { x: ex + 0.005, y: 0.015, z: ez });
  // 呼び出しボタン（扉の手前の壁。小さく光る）
  b.box(EM.frame(), 0.02, 0.22, 0.1, { x: ex + 0.01, y: 1.15, z: e.z0 - 0.16 });
  b.cyl(EM.button(), 0.018, 0.018, 0.012, 12, { x: ex + 0.025, y: 1.15, z: e.z0 - 0.16, rz: Math.PI / 2 });
  // かご: 床・奥・左右・天井（暖かい明かり）と真ちゅうの手すり
  const cw = EW + 0.2;
  const cd = ELEVATOR_DEPTH - 0.08;
  const cx0 = ex - 0.06 - cd;
  b.box(EM.floor(), cd, 0.03, cw, { x: cx0 + cd / 2, y: 0.015, z: ez });
  b.box(EM.panel(), 0.03, EH + 0.2, cw, { x: cx0, y: (EH + 0.2) / 2, z: ez });
  for (const sz of [-1, 1]) b.box(EM.panel(), cd, EH + 0.2, 0.03, { x: cx0 + cd / 2, y: (EH + 0.2) / 2, z: ez + sz * (cw / 2) });
  b.box(EM.ceiling(), cd, 0.03, cw, { x: cx0 + cd / 2, y: EH + 0.2, z: ez });
  b.box(EM.light(), cd * 0.7, 0.01, cw * 0.6, { x: cx0 + cd / 2, y: EH + 0.185, z: ez });
  b.box(EM.brass(), 0.03, 0.03, cw - 0.1, { x: cx0 + 0.06, y: 0.95, z: ez });
  for (const sz of [-1, 1]) b.box(EM.brass(), cd - 0.1, 0.03, 0.03, { x: cx0 + cd / 2, y: 0.95, z: ez + sz * (cw / 2 - 0.06) });
  // 扉の上の壁（かごの天井との間をふさぐ。建物と同じ色）
  b.box(wall, 0.04, 0.2, EW + 0.2, { x: ex - 0.02, y: EH + 0.08 + 0.1, z: ez });
  // 扉の上の階の表示（消えている小窓）
  b.box(EM.indicator(), 0.01, 0.06, 0.24, { x: ex + 0.045, y: EH + 0.2, z: ez });
  // 扉の上の壁付けの灯り（夜に灯る。オーナーの指示 2026-12-02: 店の周りを少し明るく）
  b.box(EM.frame(), 0.05, 0.05, 0.36, { x: ex + 0.03, y: EH + 0.5, z: ez });
  b.box(EM.frame(), 0.2, 0.03, 0.3, { x: ex + 0.12, y: EH + 0.47, z: ez });
  b.box(EM.light(), 0.16, 0.012, 0.24, { x: ex + 0.13, y: EH + 0.452, z: ez });
  const shell = meshesFromMerged(b.merged());
  group.add(shell);

  // 棚の武器（壁に掛ける。先を上に）
  const n = WEAPON_IDS.length;
  WEAPON_IDS.forEach((id, i) => {
    const m = createWeapon(id);
    const z = doorZ0 + 0.06 + ((doorZ1 - doorZ0 - 0.12) * (i + 0.5)) / n;
    // 先を上にして壁に掛ける（爆弾は下の段に置く）。刃・銃の横の面が通りから見えるように
    m.position.set(r.x0 + 0.12, id === 'bomb' ? 0.45 : 0.75, z);
    m.rotation.order = 'YXZ';
    m.rotation.set(id === 'bomb' ? 0 : Math.PI / 2, Math.PI / 2, 0);
    group.add(m);
  });
  // 保管庫の隠し扉（蝶番は手前の縁）。建物の壁と同じ色・同じ面で、縁も見えない
  const hinge = new THREE.Group();
  hinge.position.set(r.x1 - 0.03, 0, doorZ0);
  const db = new GeoBuilder();
  const dw = doorZ1 - doorZ0;
  db.box(wall, 0.05, doorH, dw, { y: doorH / 2, z: dw / 2 });
  hinge.add(meshesFromMerged(db.merged()));
  group.add(hinge);
  // エレベーターの引き戸（2 枚。開くと左右の壁の中へ入る）
  const leaf = (sz: number) => {
    const g = new THREE.Group();
    const lb = new GeoBuilder();
    lb.box(EM.door(), 0.04, EH, EW / 2, { y: EH / 2, z: (sz * EW) / 4 });
    lb.box(EM.doorEdge(), 0.045, EH, 0.012, { y: EH / 2, z: sz * 0.006 });
    g.add(meshesFromMerged(lb.merged()));
    g.position.set(ex - 0.03, 0, ez);
    group.add(g);
    return g;
  };
  const leafL = leaf(-1);
  const leafR = leaf(1);
  let angle = 0;
  let slide = 0;
  return {
    group,
    setOpen(open: boolean, dt: number) {
      // 通りの側へ開く（蝶番は手前の縁。targeting.ts の開いた扉の箱と同じ所）
      const target = open ? Math.PI * 0.55 : 0;
      angle += (target - angle) * Math.min(1, dt * 6);
      hinge.rotation.y = angle;
    },
    setElevatorOpen(open: boolean, dt: number) {
      const target = open ? EW / 2 - 0.02 : 0;
      const d = target - slide;
      slide += Math.sign(d) * Math.min(Math.abs(d), dt * 0.7);
      leafL.position.z = ez - slide;
      leafR.position.z = ez + slide;
    },
    dispose() {
      // 形と素材は共有（cached）なので捨てない
    },
  };
}

/** エレベーターの素材（業務用に見える暗い鉄の扉と、中は地下のバーにつながる落ち着いたかご） */
const EM = {
  frame: () => std('elevFrame', { color: '#2c2d2f', metalness: 0.6, roughness: 0.45 }),
  door: () => std('elevDoor', { color: '#45474a', metalness: 0.65, roughness: 0.38 }),
  doorEdge: () => std('elevDoorEdge', { color: '#1d1e20', metalness: 0.5, roughness: 0.5 }),
  button: () => std('elevButton', { color: '#3a2a12', emissive: '#ffb347', emissiveIntensity: 0.9, roughness: 0.4 }),
  floor: () => std('elevFloor', { color: '#2e2219', roughness: 0.7 }),
  panel: () => std('elevPanel', { color: '#3b2a1e', roughness: 0.55, metalness: 0.1 }),
  ceiling: () => std('elevCeiling', { color: '#1a1512', roughness: 0.9 }),
  light: () => std('elevLight', { color: '#ffd9a0', emissive: '#ffcf8a', emissiveIntensity: 1.4, roughness: 0.6 }),
  brass: () => std('elevBrass', { color: '#b08d57', metalness: 0.85, roughness: 0.3 }),
  indicator: () => std('elevIndicator', { color: '#120d0a', emissive: '#5a1a0a', emissiveIntensity: 0.5, roughness: 0.4 }),
};
