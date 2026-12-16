// 緑色の魔人（統合修正 v2.0 VIP-005・006。オリジナルの見た目）。
//   人物モデル（look 'demon'）に、ローブ（体をおおう外套と頭のフード）・角・光る目を付ける。
//   VIP の部屋ではローブを着て立っているだけ。工作の日は被害の店に入ってきて、ローブを脱ぎ捨て（飛んでいく）、自分で暴れる。
//   ローブ・フードは人物の group と頭（headAnchor）に付くので、VIP の客の動き（vip-life）もそのまま使える。
import * as THREE from 'three';
import { createCharacter, type CharacterAct, type CharacterModel, type CharacterPose } from './character';
import { cached, clamp, type Disposable } from './common';

/** 魔人の動き（core の DemonPose.act ＋ VIP で立っているだけの idle） */
export type DemonAct = 'idle' | 'walk' | 'run' | 'disrobe' | 'laugh' | 'shout' | 'grab' | 'smash' | 'repelled';

export interface DemonModel extends Disposable {
  /** 人物モデル（group を置く。VIP の客の動きにも渡せる） */
  character: CharacterModel;
  /**
   * 店の中の演出: 動き・ローブ（0 = 着ている、0〜1 = 脱いで飛んでいく途中、1 = 脱いだ）・見え方（1 → 0 で床へ沈んで消える）。
   * 位置と向きは呼び出し側が character.group に置く
   */
  update(act: DemonAct, robe: number, alpha: number, t: number, dt: number): void;
}

const S = 1.12; // 魔人の背の高さの倍率（character.ts の look 'demon' と同じ）
const ROBE = '#141c11';
const ROBE_IN = '#0a0e08';
const TRIM = '#7a6630';
const EYE = '#d8ff4a';

/** 外套（首から床まで。少し裾が広がる）。原点は足元 */
function cloakGeo(): THREE.BufferGeometry {
  return cached('demon:cloak', () => {
    const pts = [
      new THREE.Vector2(0.001, 1.66 * S),
      new THREE.Vector2(0.085, 1.66 * S),
      new THREE.Vector2(0.2, 1.6 * S),
      new THREE.Vector2(0.27, 1.52 * S),
      new THREE.Vector2(0.3, 1.36 * S),
      new THREE.Vector2(0.31, 1.05 * S),
      new THREE.Vector2(0.35, 0.6 * S),
      new THREE.Vector2(0.42, 0.12),
      new THREE.Vector2(0.45, 0.02),
    ];
    const g = new THREE.LatheGeometry(pts, 22);
    g.computeVertexNormals();
    return g;
  });
}

/** フード（頭の中心が原点。顔の前は開ける。+Z が前） */
function hoodGeo(): THREE.BufferGeometry {
  return cached('demon:hood', () => {
    const r = 0.142 * S;
    const gap = 1.55;
    // three の球: phi = π/2 が +Z。顔の前（+Z）を gap だけ開ける
    const g = new THREE.SphereGeometry(r, 18, 12, Math.PI / 2 + gap / 2, Math.PI * 2 - gap, 0, Math.PI * 0.78);
    g.scale(1, 1.16, 1.08);
    g.translate(0, 0.012 * S, -0.012 * S);
    g.computeVertexNormals();
    return g;
  });
}

/** 先のとがったフードの後ろ（頭の後ろへ垂れる） */
function hoodTipGeo(): THREE.BufferGeometry {
  return cached('demon:hoodtip', () => {
    const g = new THREE.ConeGeometry(0.07 * S, 0.2 * S, 10, 1, true);
    g.rotateX(-2.2);
    g.translate(0, 0.07 * S, -0.15 * S);
    return g;
  });
}

/** 角（ゆるく反って後ろへ伸びる。根元から先へ細くなる 3 つの円すい台）。右の角（左は鏡に映す） */
function hornGeo(): THREE.BufferGeometry {
  return cached('demon:horn', () => {
    const parts: THREE.BufferGeometry[] = [];
    const seg = [
      { r0: 0.022, r1: 0.016, len: 0.06, rx: -0.35, rz: -0.55 },
      { r0: 0.016, r1: 0.01, len: 0.06, rx: -0.85, rz: -0.35 },
      { r0: 0.01, r1: 0.001, len: 0.06, rx: -1.35, rz: -0.15 },
    ];
    const at = new THREE.Vector3(0, 0, 0);
    for (const sg of seg) {
      const c = new THREE.CylinderGeometry(sg.r1 * S, sg.r0 * S, sg.len * S, 8, 1);
      c.translate(0, (sg.len * S) / 2, 0);
      const e = new THREE.Euler(sg.rx, 0, sg.rz);
      c.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(e));
      c.translate(at.x, at.y, at.z);
      parts.push(c);
      at.add(new THREE.Vector3(0, sg.len * S, 0).applyEuler(e));
    }
    const out = mergeGeos(parts);
    return out;
  });
}

function mergeGeos(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let count = 0;
  const flat = parts.map((p) => {
    const q = p.index ? p.toNonIndexed() : p;
    count += q.attributes.position!.count;
    return q;
  });
  const pos = new Float32Array(count * 3);
  let o = 0;
  for (const q of flat) {
    pos.set(q.attributes.position!.array as Float32Array, o);
    o += q.attributes.position!.count * 3;
  }
  for (const p of parts) p.dispose();
  for (const q of flat) if (!parts.includes(q)) q.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function robeMat(): THREE.MeshStandardMaterial {
  // ほんの少し緑に光らせ、暗い所（VIP の隅）でも形が分かるように（2026-12-16）
  return cached('demon:robeMat', () => new THREE.MeshStandardMaterial({ color: ROBE, emissive: '#10200b', emissiveIntensity: 1, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }));
}
function robeInMat(): THREE.MeshStandardMaterial {
  return cached('demon:robeInMat', () => new THREE.MeshStandardMaterial({ color: ROBE_IN, roughness: 1, metalness: 0, side: THREE.BackSide }));
}
function trimMat(): THREE.MeshStandardMaterial {
  return cached('demon:trimMat', () => new THREE.MeshStandardMaterial({ color: TRIM, roughness: 0.45, metalness: 0.6 }));
}
function hornMat(): THREE.MeshStandardMaterial {
  return cached('demon:hornMat', () => new THREE.MeshStandardMaterial({ color: '#2a241c', roughness: 0.35, metalness: 0.15 }));
}
function eyeMat(): THREE.MeshBasicMaterial {
  return cached('demon:eyeMat', () => new THREE.MeshBasicMaterial({ color: EYE }));
}

/** 緑の煙（ローブを脱ぐとき・沈んで消えるとき）の丸いぼかし */
function smokeTex(): THREE.Texture {
  return cached('demon:smokeTex', () => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    grd.addColorStop(0, 'rgba(150,255,120,0.85)');
    grd.addColorStop(0.45, 'rgba(70,170,60,0.45)');
    grd.addColorStop(1, 'rgba(20,60,20,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

/** ローブの一式（外套・裾の飾り・留め金・フード）。worn = 体に付ける物（フードは頭へ）、fly = 脱いで飛ぶ物（1 つの group） */
function buildRobe(mats: { robe: THREE.Material; inner: THREE.Material; trim: THREE.Material }): { body: THREE.Object3D[]; hood: THREE.Object3D[] } {
  const cloak = new THREE.Mesh(cloakGeo(), mats.robe);
  cloak.castShadow = true;
  const inner = new THREE.Mesh(cloakGeo(), mats.inner);
  inner.scale.set(0.985, 1, 0.985);
  const hem = new THREE.Mesh(
    cached('demon:hem', () => new THREE.TorusGeometry(0.445, 0.014, 6, 28).rotateX(Math.PI / 2)),
    mats.trim,
  );
  hem.position.y = 0.045;
  const clasp = new THREE.Mesh(
    cached('demon:clasp', () => new THREE.SphereGeometry(0.022, 10, 8)),
    mats.trim,
  );
  clasp.position.set(0, 1.585 * S, 0.17);
  const hood = new THREE.Mesh(hoodGeo(), mats.robe);
  hood.castShadow = true;
  const tip = new THREE.Mesh(hoodTipGeo(), mats.robe);
  return { body: [cloak, inner, hem, clasp], hood: [hood, tip] };
}

const ACT: Partial<Record<DemonAct, CharacterAct>> = {
  disrobe: 'surprise',
  laugh: 'laugh',
  shout: 'argue',
  repelled: 'scared',
};

/** 魔人を作る（seed は見た目の小さな違い。VIP の 1 人と、店に来る 1 人） */
export function createDemon(seed: number): DemonModel {
  const character = createCharacter({ kind: 'customer', seed, look: 'demon' });
  const g = character.group;
  const s = S;
  // 体に付けるローブ（共有の材質）
  const worn = buildRobe({ robe: robeMat(), inner: robeInMat(), trim: trimMat() });
  const robeGroup = new THREE.Group();
  robeGroup.name = 'demon-robe';
  for (const o of worn.body) robeGroup.add(o);
  g.add(robeGroup);
  const hoodGroup = new THREE.Group();
  for (const o of worn.hood) hoodGroup.add(o);
  character.headAnchor.add(hoodGroup);
  // 角（フードの間は隠す）
  const horns = new THREE.Group();
  for (const sx of [1, -1]) {
    const m = new THREE.Mesh(hornGeo(), hornMat());
    m.position.set(sx * 0.052 * s, 0.075 * s, 0.03 * s);
    m.scale.x = sx;
    horns.add(m);
  }
  character.headAnchor.add(horns);
  // 光る目（フードの影の中でも光る）
  const eyes = new THREE.Group();
  for (const sx of [1, -1]) {
    const e = new THREE.Mesh(cached('demon:eye', () => new THREE.SphereGeometry(1, 8, 6)), eyeMat());
    e.position.set(sx * 0.037 * s, 0.012 * s, 0.108 * s * 0.9 + 0.006);
    e.scale.set(0.013 * s, 0.0075 * s, 0.006 * s);
    e.rotation.z = sx * -0.25;
    eyes.add(e);
  }
  character.headAnchor.add(eyes);

  // 脱いで飛んでいくローブ（自分だけの材質: 消えるときに透かす）。必要になったら作る
  let fly: { group: THREE.Group; mats: THREE.Material[] } | null = null;
  const makeFly = () => {
    const robe = new THREE.MeshStandardMaterial({ color: ROBE, roughness: 0.92, side: THREE.DoubleSide, transparent: true });
    const inner = new THREE.MeshStandardMaterial({ color: ROBE_IN, roughness: 1, side: THREE.BackSide, transparent: true });
    const trim = new THREE.MeshStandardMaterial({ color: TRIM, roughness: 0.45, metalness: 0.6, transparent: true });
    const parts = buildRobe({ robe, inner, trim });
    const grp = new THREE.Group();
    grp.name = 'demon-robe-fly';
    // 回転の中心を胸の高さにする（飛びながら回る）
    const pivot = new THREE.Group();
    pivot.position.y = 1.1 * s;
    for (const o of parts.body) {
      o.position.y -= 1.1 * s;
      pivot.add(o);
    }
    for (const o of parts.hood) {
      o.position.y += 1.59 * s - 1.1 * s;
      pivot.add(o);
    }
    grp.add(pivot);
    g.add(grp);
    return { group: grp, mats: [robe, inner, trim] };
  };

  // 緑の煙（脱ぐとき・沈むとき）
  const smokeMat = new THREE.SpriteMaterial({ map: smokeTex(), transparent: true, depthWrite: false, opacity: 0 });
  const smoke: THREE.Sprite[] = [];
  const smokeGroup = new THREE.Group();
  for (let i = 0; i < 7; i++) {
    const sp = new THREE.Sprite(smokeMat);
    const a = (i / 7) * Math.PI * 2;
    sp.position.set(Math.sin(a) * 0.35, 0.25 + (i % 3) * 0.45, Math.cos(a) * 0.35);
    sp.scale.setScalar(0.7);
    smoke.push(sp);
    smokeGroup.add(sp);
  }
  smokeGroup.visible = false;
  g.add(smokeGroup);

  const body = g.children.find((c) => (c as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh | undefined;
  let lastAtk = -1;
  let robeShown = true;

  const setRobe = (on: boolean) => {
    if (robeShown === on) return;
    robeShown = on;
    robeGroup.visible = on;
    hoodGroup.visible = on;
    horns.visible = !on;
  };
  setRobe(true);
  horns.visible = false;

  const model: DemonModel = {
    character,
    update(act, robe, alpha, t, dt) {
      // ローブ: 0 は着ている。脱ぎはじめたら体のローブを消し、飛ぶローブを動かす
      setRobe(robe <= 0);
      if (robe > 0 && robe < 1) {
        fly ??= makeFly();
        fly.group.visible = true;
        const k = clamp(robe, 0, 1);
        const e = k * k * (3 - 2 * k);
        const pivot = fly.group.children[0]!;
        // 肩から持ち上がり（はじめの 3 割）、後ろ上へ大きく飛んで回り、薄れて消える
        fly.group.position.set(0.25 * e, 0.35 * Math.min(1, k / 0.3) + 2.1 * e * e, -1.3 * e);
        pivot.rotation.set(-1.4 * e, 2.6 * e, 0.6 * e);
        const op = 1 - clamp((k - 0.55) / 0.45, 0, 1);
        for (const m of fly.mats) (m as THREE.MeshStandardMaterial).opacity = op;
      } else if (fly) fly.group.visible = false;
      // 体の動き
      let pose: CharacterPose = 'stand';
      let tt = t;
      let speed = 1;
      if (act === 'walk') pose = 'walk';
      else if (act === 'run') {
        pose = 'walk';
        tt = t * 1.8;
      } else if (act === 'idle') speed = 0;
      const a = ACT[act] ?? null;
      character.setAct(a);
      if (act === 'grab' || act === 'smash') {
        // 券売機のお金をわしづかみ（突き出す）・店を打ち壊す（振り下ろす）を繰り返す
        const every = act === 'grab' ? 0.62 : 0.55;
        const n = Math.floor(t / every);
        if (n !== lastAtk) {
          lastAtk = n;
          character.attack(act === 'grab' ? 'stab' : 'swing');
        }
      }
      character.update(pose, tt, dt, speed);
      // 消えるとき: 床へ沈む（緑の煙の中へ）
      const sink = (1 - clamp(alpha, 0, 1)) * 2.0 * s;
      if (body) body.position.y = -sink;
      robeGroup.position.y = -sink;
      // 煙: ローブを脱ぐ間と、沈む間
      const puff = robe > 0 && robe < 1 ? Math.sin(Math.PI * clamp(robe, 0, 1)) : alpha < 1 ? Math.sin(Math.PI * clamp(1 - alpha, 0, 1)) : 0;
      smokeGroup.visible = puff > 0.01;
      if (smokeGroup.visible) {
        smokeMat.opacity = 0.75 * puff;
        for (let i = 0; i < smoke.length; i++) {
          const sp = smoke[i]!;
          const a2 = (i / smoke.length) * Math.PI * 2 + t * 0.9;
          const r = 0.32 + 0.25 * puff;
          sp.position.set(Math.sin(a2) * r, 0.2 + (i % 3) * 0.5 + Math.sin(t * 2 + i) * 0.08, Math.cos(a2) * r);
          sp.scale.setScalar(0.55 + 0.5 * puff);
        }
      }
      // 目の光は少し脈打つ
      const glow = 0.85 + 0.15 * Math.sin(t * 6);
      for (const e of eyes.children) e.scale.set(0.013 * s * glow, 0.0075 * s * glow, 0.006 * s);
    },
    dispose() {
      if (fly) for (const m of fly.mats) m.dispose();
      smokeMat.dispose();
      character.dispose();
    },
  };
  return model;
}
