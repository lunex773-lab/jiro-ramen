// 地下のバーの画面の計算（2026-12-24。docs/BAR_PLAN.md）: 千鳥足・酔いの時計・カメラの揺れ・グラスの 3D・残り時間の文字
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BAR, BAR_CLASSICS, BAR_GLASSES, classicDrink, decodeLook, drink, drunkPower } from '@jiro/core';
import { DrunkClock, drunkCamera, stagger, sway } from '../src/underground/drunk-fx';
import { createDrink, createDrinkFrom, createShaker, glassLip } from '../src/render/models/drink';

// 絵の素材（映り込み）は canvas に描く。試験では何も描かない canvas で代える
(globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };

const boxOf = (g: THREE.Object3D) => {
  g.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(g);
};

describe('千鳥足', () => {
  it('しらふ・止まっている人は動かさない（止まっている間に位置の通信を増やさない）', () => {
    for (let t = 0; t < 60; t += 0.37) {
      expect(stagger(1.25, t, 0, 0)).toEqual({ dx: 0, dz: 0, turn: 0 });
      expect(stagger(0, t, 0.03, 0.01)).toEqual({ dx: 0.03, dz: 0.01, turn: 0 });
    }
  });
  it('どんなに酔っても、しらふの速さを超えない（サーバーの速さの確かめに引っかからない）。後ろ向きには進まない', () => {
    for (const p of [0.1, 0.4, 0.8, 1, 1.25]) {
      for (let t = 0; t < 400; t += 0.05) {
        const w = stagger(p, t, 0, 0.05);
        const v = Math.hypot(w.dx, w.dz);
        expect(v).toBeLessThanOrEqual(0.05 + 1e-12);
        expect(v).toBeGreaterThan(0.05 * 0.4);
        expect(w.dz).toBeGreaterThan(-0.02);
      }
    }
  });
  it('酔うほど大きくそれる。左右どちらかに流れ続けない', () => {
    const drift = (p: number) => {
      let x = 0;
      let abs = 0;
      const n = 60 * 240;
      for (let i = 0; i < n; i++) {
        const w = stagger(p, i / 60, 0, 1 / 60);
        x += w.dx;
        abs += Math.abs(w.dx);
      }
      return { x: x / (n / 60), abs: abs / (n / 60) };
    };
    const a = drift(0.25);
    const b = drift(0.6);
    const c = drift(1);
    expect(b.abs).toBeGreaterThan(a.abs * 1.8);
    expect(c.abs).toBeGreaterThan(b.abs * 1.5);
    expect(Math.abs(c.x)).toBeLessThan(0.12);
  });
  it('カメラの揺れは、しらふで 0。酔うほど大きいが、ひっくり返るほどではない', () => {
    const max = (p: number) => {
      let m = 0;
      for (let t = 0; t < 300; t += 0.1) {
        const c = drunkCamera(p, t);
        m = Math.max(m, Math.abs(c.roll), Math.abs(c.pitch), Math.abs(c.yaw), Math.abs(c.y));
        expect(Math.abs(sway(t, 3))).toBeLessThanOrEqual(1);
      }
      return m;
    };
    expect(max(0)).toBe(0);
    expect(max(0.9)).toBeGreaterThan(max(0.4) * 2);
    expect(max(1.25)).toBeLessThan(0.3);
  });
});

describe('酔いの時計', () => {
  it('残りの秒数から今の強さを決め、飲んだ量に比例して長く続く', () => {
    const c = new DrunkClock();
    c.set(120, undefined, 1000);
    expect(c.level(1000)).toBeCloseTo(16);
    expect(c.level(1060)).toBeCloseTo(8);
    expect(c.level(1200)).toBe(0);
    expect(c.downSec(1000)).toBe(0);
    // ふつうの 1 杯（16g）で約 2 分、2 倍飲めば 2 倍長い
    const one = drink(null, 16, 0).soberAt;
    expect(one).toBe(120_000);
    expect(drink(null, 32, 0).soberAt).toBe(one * 2);
  });
  it('酔いは数秒かけて回り、時間がたてば完全に 0 に戻る（しらふのときは画面を描き直さない）', () => {
    const c = new DrunkClock();
    c.set((80 / BAR.gramsPerMin) * 60, undefined, 0);
    c.update(0);
    expect(c.power).toBeLessThan(0.01);
    for (let i = 1; i <= 60 * 8; i++) c.update(i / 60);
    expect(c.power).toBeCloseTo(drunkPower(c.level(8)), 1);
    for (let t = 8; t < 640; t += 0.1) c.update(t);
    expect(c.power).toBe(0);
    expect(c.down).toBe(0);
    expect(c.lid).toBe(0);
  });
  it('倒れると 1 秒あまりで床へ、時間が来ると起き上がる。まぶたは閉じきらず、起きたら開く', () => {
    const c = new DrunkClock();
    c.set(700, 30, 0);
    for (let i = 1; i <= 90; i++) c.update(i / 60);
    expect(c.down).toBe(1);
    let open = 1;
    for (let i = 91; i < 30 * 60; i++) {
      c.update(i / 60);
      if (i > 240) open = Math.min(open, c.lid);
      expect(c.lid).toBeLessThan(0.95);
    }
    expect(open).toBeLessThan(0.3);
    for (let i = 30 * 60; i <= 35 * 60; i++) c.update(i / 60);
    expect(c.down).toBe(0);
    expect(c.lid).toBe(0);
    expect(c.power).toBeGreaterThan(0.8);
  });
  it('描画の遅い端末（1 秒に 1〜2 コマ）でも、酔いの回り・倒れる・起き上がるは同じ時間で進む', () => {
    const run = (step: number, sec: number) => {
      const c = new DrunkClock();
      c.update(0);
      c.set((60 / BAR.gramsPerMin) * 60, 10, 0);
      for (let t = step; t <= sec + 1e-9; t += step) c.update(t);
      return c;
    };
    for (const step of [0.7, 1]) {
      const at = Math.floor(5 / step) * step;
      expect(run(step, at).power).toBeCloseTo(run(1 / 60, at).power, 1);
      expect(run(step, at).power).toBeGreaterThan(0.6);
      expect(run(step, 7 * step).down).toBe(1);
      expect(run(step, 14).down).toBe(0);
    }
  });
});

describe('グラスの 3D', () => {
  it('30 種類すべて作れ、手に持てる大きさ。液はグラスの中に収まる', () => {
    expect(BAR_CLASSICS.length).toBeGreaterThanOrEqual(30);
    for (const c of BAR_CLASSICS) {
      const l = decodeLook(classicDrink(c).look)!;
      const s = boxOf(createDrink(l, 1)).getSize(new THREE.Vector3());
      expect(s.y, c.id).toBeGreaterThan(0.05);
      expect(s.y, c.id).toBeLessThan(0.36);
      expect(Math.max(s.x, s.z), c.id).toBeLessThan(0.24);
    }
  });
  it('飲むと液が減る。空・壊れた文字でも止まらない', () => {
    const look = classicDrink(BAR_CLASSICS[0]!).look;
    const meshes = (n: number) => {
      let k = 0;
      createDrinkFrom(`drink:${look}:${n}`).traverse((o) => (k += (o as THREE.Mesh).isMesh ? 1 : 0));
      return k;
    };
    expect(meshes(3)).toBeGreaterThan(0);
    expect(meshes(0)).toBeLessThan(meshes(3));
    expect(createDrinkFrom('drink:これは壊れている:3').children.length).toBe(0);
    expect(createDrinkFrom('drink:').children.length).toBe(0);
  });
  it('飲み口は、どのグラスでも縁の高さ。シェイカーはまん中が原点（両手で持つ）', () => {
    for (const g of BAR_GLASSES) {
      const lip = glassLip(g.id);
      expect(lip.r, g.id).toBeGreaterThan(0.015);
      expect(lip.y, g.id).toBeGreaterThan(0.04);
    }
    const b = boxOf(createShaker());
    expect(Math.abs(b.max.y + b.min.y)).toBeLessThan(0.02);
  });
});
