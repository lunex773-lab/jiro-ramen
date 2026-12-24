// カクテルの写真（地下のバー）: 見た目の短い文字から、いつでも同じ絵を作る。
// 保存も通信もしない（docs/BAR_PLAN.md）。ゲームの画面と同じ WebGL の画面の隅に描いて、すぐ 2D の絵に写し取る
// （次のコマで画面全体が描き直されるので、途中の絵は見えない）

import * as THREE from 'three';
import { barGarnish, decodeLook } from '@jiro/core';
import { createDrink, createGarnish, glassLip, glassRim, mlFill } from './models/drink';
import { canvasTexture } from './models/textures';

interface Stage {
  scene: THREE.Scene;
  cam: THREE.PerspectiveCamera;
  slot: THREE.Group;
  glow: THREE.MeshBasicMaterial;
}
let stage: Stage | null = null;
const cache = new Map<string, HTMLCanvasElement>();
const KEEP = 140;

/** 黒い石のカウンターと、ぼけたバーの灯り */
function makeStage(): Stage {
  const scene = new THREE.Scene();
  scene.background = canvasTexture(
    256,
    320,
    (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#1a0f08');
      g.addColorStop(0.45, '#3c2211');
      g.addColorStop(0.62, '#1c110a');
      g.addColorStop(1, '#1c110a');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      // ぼけた灯り
      for (const [x, y, r, col] of [
        [34, 60, 30, '255,196,110'],
        [84, 104, 18, '255,150,70'],
        [206, 52, 34, '255,206,130'],
        [226, 128, 20, '255,120,80'],
        [150, 34, 16, '255,220,170'],
        [172, 140, 13, '180,210,255'],
        [18, 150, 15, '255,170,90'],
      ] as const) {
        const b = c.createRadialGradient(x, y, 0, x, y, r);
        b.addColorStop(0, `rgba(${col},0.55)`);
        b.addColorStop(0.75, `rgba(${col},0.3)`);
        b.addColorStop(1, `rgba(${col},0)`);
        c.fillStyle = b;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      }
    },
    { mipmaps: false },
  );
  // 磨いた石のカウンター（手前が明るく、奥は闇に溶ける）
  const stone = canvasTexture(256, 256, (c, w) => {
    const g = c.createRadialGradient(w / 2, w / 2, 4, w / 2, w / 2, w / 2);
    g.addColorStop(0, '#6b4526');
    g.addColorStop(0.28, '#3b2414');
    g.addColorStop(0.7, '#1c110a');
    g.addColorStop(1, 'rgba(28,17,10,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, w);
  });
  const top = new THREE.Mesh(new THREE.CircleGeometry(0.5, 40), new THREE.MeshBasicMaterial({ map: stone, transparent: true, depthWrite: false }));
  top.rotation.x = -Math.PI / 2;
  top.renderOrder = -2;
  scene.add(top);
  // 酒を通った光の色（グラスの足もとの光だまり）
  const pool = canvasTexture(128, 128, (c, w) => {
    const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.4)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, w);
  });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.2), new THREE.MeshBasicMaterial({ map: pool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }));
  glow.rotation.x = -Math.PI / 2;
  glow.position.set(0.02, 0.0005, 0.035);
  glow.renderOrder = -1;
  scene.add(glow);
  scene.add(new THREE.HemisphereLight('#fff0d8', '#3a2414', 1.5));
  const key = new THREE.DirectionalLight('#fff2dc', 2.6);
  key.position.set(0.5, 0.9, 0.7);
  const back = new THREE.DirectionalLight('#ffc27a', 2.4);
  back.position.set(-0.6, 0.5, -0.8);
  scene.add(key, back);
  const slot = new THREE.Group();
  scene.add(slot);
  const cam = new THREE.PerspectiveCamera(26, 0.8, 0.01, 5);
  return { scene, cam, slot, glow: glow.material };
}

/** 写真（幅 w × 高さ w×1.25 の画素。同じ見た目なら作り置きを返す）。ml = 入っている量（自分で作った物）。読めない見た目なら null */
export function drinkPortrait(renderer: THREE.WebGLRenderer, look: string, w = 320, ml?: number): HTMLCanvasElement | null {
  const l = decodeLook(look);
  if (!l) return null;
  const fill = Math.round(mlFill(l, ml) * 20) / 20;
  return shoot(renderer, `${look}@${w}@${fill}`, w, Math.round(w * 1.25), l.color, () => {
    const d = createDrink(l, fill);
    d.rotation.y = 0.35;
    return d;
  }, (cam, box) => {
    const tall = Math.max(0.12, box.max.y);
    const dist = Math.max(tall, (box.max.x - box.min.x) * 1.15) * 3.05;
    cam.position.set(0, tall * 0.55 + dist * 0.3, dist);
    cam.lookAt(0, tall * 0.47, 0);
  });
}

/** 飾り 1 つの写真（正方形。制作の画面のボタン） */
export function garnishPortrait(renderer: THREE.WebGLRenderer, id: string, w = 96): HTMLCanvasElement | null {
  const def = barGarnish(id);
  if (!def) return null;
  return shoot(renderer, `garnish:${id}@${w}`, w, w, def.color, () => {
    if (!def.rim) {
      const g = createGarnish(id);
      g.position.y = 0.03;
      return g;
    }
    // 縁に付ける物は、グラスの口を写す
    const g = new THREE.Group();
    g.add(createDrink({ glass: 'coupe', color: '#e8d8b0', cloud: 0, ice: 'none', garnish: [], fizz: false }, 0.9));
    const rim = glassRim(id, 'coupe', Math.PI * 2);
    if (rim) g.add(rim);
    g.position.y = 0.03 - glassLip('coupe').y;
    return g;
  }, (cam, box) => {
    const c = box.getCenter(new THREE.Vector3());
    const size = def.rim ? 0.11 : Math.max(box.max.x - box.min.x, box.max.y - box.min.y, (box.max.z - box.min.z) * 0.8, 0.012);
    const y = def.rim ? 0.024 : c.y;
    cam.position.set(c.x, y + size * 1.25, c.z + size * 2.5);
    cam.lookAt(c.x, y, c.z);
  });
}

function shoot(renderer: THREE.WebGLRenderer, key: string, w: number, h: number, color: string, make: () => THREE.Object3D, aim: (cam: THREE.PerspectiveCamera, box: THREE.Box3) => void): HTMLCanvasElement | null {
  const hit = cache.get(key);
  if (hit) {
    // よく見る絵を残す（いちばん長く見ていない物から捨てる）
    cache.delete(key);
    cache.set(key, hit);
    return copy(hit);
  }
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  if (size.x < 8 || size.y < 8) return null;
  stage ??= makeStage();
  const { scene, cam, slot, glow } = stage;
  glow.color.set(color);
  // 画面より大きくは描けない
  const k = Math.min(1, size.x / w, size.y / h);
  const pw = Math.floor(w * k);
  const ph = Math.floor(h * k);
  slot.clear();
  const d = make();
  slot.add(d);
  slot.updateMatrixWorld(true);
  cam.aspect = w / h;
  aim(cam, new THREE.Box3().setFromObject(d));
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  // 今の描画の設定を覚えておいて戻す（three は CSS の画素で数えるので、比で割る）
  const pr = renderer.getPixelRatio();
  const vp = renderer.getViewport(new THREE.Vector4());
  const sc = renderer.getScissor(new THREE.Vector4());
  const st = renderer.getScissorTest();
  renderer.setViewport(0, 0, pw / pr, ph / pr);
  renderer.setScissor(0, 0, pw / pr, ph / pr);
  renderer.setScissorTest(true);
  renderer.render(scene, cam);
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  // WebGL の画面の左下に描いたので、上からの位置に直して写す
  cv.getContext('2d')?.drawImage(renderer.domElement, 0, size.y - ph, pw, ph, 0, 0, w, h);
  renderer.setViewport(vp);
  renderer.setScissor(sc);
  renderer.setScissorTest(st);
  slot.clear();
  if (cache.size >= KEEP) cache.delete(cache.keys().next().value!);
  cache.set(key, cv);
  return copy(cv);
}

/** 同じ絵を 2 か所に置けるように、写しを渡す */
function copy(src: HTMLCanvasElement): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = src.width;
  cv.height = src.height;
  cv.getContext('2d')?.drawImage(src, 0, 0);
  return cv;
}
