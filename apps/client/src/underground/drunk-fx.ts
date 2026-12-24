// 酔いの画面（docs/BAR_PLAN.md 2026-12-24）: 景色が波打ち、二重に見え、にじみ、倒れると暗くぼやける。
// 描き終えた画面を 1 枚写し取って、ゆがめて描き直す（しらふのときは何もしないので、重さは変わらない）。
// 場面を別の絵に描き直す方法だと、酔った瞬間にすべての素材のシェーダーを作り直して画面が止まるので使わない

import * as THREE from 'three';
import { BAR, drunkPower } from '@jiro/core';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tex;
uniform float p;      // 酔いの強さ 0〜1.25
uniform float down;   // 倒れている 0〜1
uniform float lid;    // まぶた 0〜1
uniform float t;
uniform float asp;
varying vec2 vUv;

vec2 bend(vec2 uv) {
  vec2 c = uv - 0.5;
  float q = p * p;
  // ゆっくり近づいたり離れたりする
  float breath = 1.0 - 0.035 * p - 0.03 * q * sin(t * 0.9);
  // 中心のまわりに、ねじれる
  float r = length(c * vec2(asp, 1.0));
  float a = q * 0.16 * sin(t * 0.55) * (0.35 + r);
  float s = sin(a), k = cos(a);
  c = vec2((c.x * asp * k - c.y * s) / asp, c.x * asp * s + c.y * k) * breath;
  // 波（大きくゆっくり・細かく速く）
  vec2 w = vec2(
    sin(c.y * 7.0 + t * 1.15) + 0.45 * sin(c.y * 15.0 - t * 1.9),
    cos(c.x * 6.0 + t * 0.95) + 0.45 * cos(c.x * 13.0 + t * 1.5));
  return 0.5 + c + w * (0.006 * p + 0.0115 * q);
}

vec3 look(vec2 uv) {
  uv = clamp(uv, vec2(0.002), vec2(0.998));
  // 色のずれ（端ほど大きい）
  vec2 e = (uv - 0.5) * 0.012 * p;
  return vec3(texture2D(tex, uv + e).r, texture2D(tex, uv).g, texture2D(tex, uv - e).b);
}

void main() {
  vec2 uv = bend(vUv);
  // 二重に見える（ほろ酔いを過ぎてから）
  float dbl = smoothstep(0.25, 1.0, p);
  vec2 d = vec2(cos(t * 0.7), 0.35 * sin(t * 1.1)) * 0.024 * dbl;
  vec3 col = mix(look(uv + d), look(uv - d), 0.5 - 0.12 * sin(t * 0.8) * dbl);
  // ぼやけ（ピントが行ったり来たり。倒れるともっと）
  float blur = 0.0075 * smoothstep(0.5, 1.15, p) * (0.55 + 0.45 * sin(t * 1.35)) + 0.016 * down;
  if (blur > 0.0006) {
    vec3 sum = col * 2.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7854 + 0.3;
      float rr = blur * (mod(float(i), 2.0) < 0.5 ? 1.0 : 0.55);
      sum += texture2D(tex, clamp(uv + (mod(float(i), 2.0) < 0.5 ? d : -d) + vec2(cos(a) / asp, sin(a)) * rr, vec2(0.002), vec2(0.998))).rgb;
    }
    col = sum / 10.0;
  }
  // 灯りがにじむ・色が濃くなる・ほてった赤み
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col += col * smoothstep(0.55, 1.0, lum) * 0.35 * min(p, 1.0);
  col = mix(vec3(lum), col, 1.0 + 0.28 * min(p, 1.0) - 0.55 * down);
  col *= mix(vec3(1.0), vec3(1.06, 0.98, 0.94), min(p, 1.0));
  // まわりが暗くなる（脈に合わせて）
  float v = length((vUv - 0.5) * vec2(1.05, 1.15));
  float pulse = 0.5 + 0.5 * sin(t * 2.4);
  col *= 1.0 - smoothstep(0.32, 0.85, v) * (0.5 * smoothstep(0.3, 1.1, p) + 0.12 * pulse * smoothstep(0.7, 1.1, p) + 0.3 * down);
  col *= 1.0 - 0.22 * down;
  // まぶた（上下から閉じる。縁はやわらかい）
  float y = abs(vUv.y - 0.5) * 2.0 + 0.1 * (1.0 - 4.0 * (vUv.x - 0.5) * (vUv.x - 0.5)) * -1.0;
  float open = 1.25 - lid * 1.45;
  col *= 1.0 - smoothstep(open - 0.22, open + 0.02, y);
  gl_FragColor = vec4(col, 1.0);
}`;

export interface DrunkLook {
  /** 強さ 0〜1.25 */
  power: number;
  /** 倒れている 0〜1 */
  down: number;
  /** まぶた 0〜1（1 = 閉じている） */
  lid: number;
}

export class DrunkFx {
  private tex: THREE.FramebufferTexture | null = null;
  private mat: THREE.ShaderMaterial | null = null;
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private size = new THREE.Vector2();
  private zero = new THREE.Vector2(0, 0);
  private t = 0;

  constructor(private renderer: THREE.WebGLRenderer) {}

  /** 今の画面（描き終えたばかり）をゆがめて描き直す */
  apply(l: DrunkLook, dt: number): void {
    // 時計は、しらふのときは進めない
    if (l.power < 0.004 && l.down < 0.004 && l.lid < 0.004) return;
    this.t += dt * (0.75 + 0.35 * Math.min(1, l.power));
    this.renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.floor(this.size.x));
    const h = Math.max(1, Math.floor(this.size.y));
    if (!this.tex || this.tex.image.width !== w || this.tex.image.height !== h) {
      this.tex?.dispose();
      this.tex = new THREE.FramebufferTexture(w, h);
      this.tex.minFilter = THREE.LinearFilter;
      this.tex.magFilter = THREE.LinearFilter;
    }
    if (!this.mat) {
      this.mat = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { tex: { value: null }, p: { value: 0 }, down: { value: 0 }, lid: { value: 0 }, t: { value: 0 }, asp: { value: 1 } },
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
      const m = new THREE.Mesh(g, this.mat);
      m.frustumCulled = false;
      this.scene.add(m);
    }
    this.renderer.copyFramebufferToTexture(this.tex, this.zero);
    const u = this.mat.uniforms;
    u.tex!.value = this.tex;
    u.p!.value = l.power;
    u.down!.value = l.down;
    u.lid!.value = l.lid;
    u.t!.value = this.t;
    u.asp!.value = w / h;
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.render(this.scene, this.cam);
    this.renderer.autoClear = auto;
  }

  dispose(): void {
    this.tex?.dispose();
    this.mat?.dispose();
    for (const o of this.scene.children) (o as THREE.Mesh).geometry?.dispose();
  }
}

/** 0〜1 を行き来する、くり返しの分からない揺れ（-1〜1） */
export function sway(t: number, seed: number): number {
  return Math.sin(t * 0.83 + seed) * 0.5 + Math.sin(t * 1.37 + seed * 2.3) * 0.32 + Math.sin(t * 2.21 + seed * 4.1) * 0.18;
}

/** カメラの揺れ（酔いの強さから）。roll・pitch・yaw はラジアン、x・y は m、stoop = 目線の下がり */
export function drunkCamera(power: number, t: number): { roll: number; pitch: number; yaw: number; y: number } {
  const k = Math.min(1.1, power);
  const q = k * k;
  return {
    roll: sway(t * 0.8, 1) * (0.03 * k + 0.13 * q),
    pitch: sway(t * 0.65, 3) * (0.012 * k + 0.055 * q),
    yaw: sway(t * 0.55, 5) * (0.015 * k + 0.07 * q),
    y: -0.05 * q + sway(t * 0.9, 7) * 0.025 * q,
  };
}

/**
 * 千鳥足: 歩こうとした向き（前後・左右の速さ）を、酔いで曲げる。止まっている人は動かさない（位置の通信を増やさない）。
 * 速さは決して速くしない（サーバーの速さの確かめに引っかからないように）
 */
export function stagger(power: number, t: number, dx: number, dz: number): { dx: number; dz: number; turn: number } {
  const k = Math.min(1.1, power);
  if (k < 0.02 || (dx === 0 && dz === 0)) return { dx, dz, turn: 0 };
  const q = k * k;
  // 進む向きが左右にそれる（ときどき大きくよろける）
  const lurch = Math.max(0, Math.sin(t * 0.9 + Math.sin(t * 0.37) * 2)) ** 6 * Math.sign(Math.sin(t * 0.31));
  const a = sway(t * 1.5, 11) * (0.12 * k + 0.62 * q) + lurch * 0.8 * q;
  const slow = 1 - 0.12 * k - 0.3 * q * (0.6 + 0.4 * sway(t * 1.1, 13));
  const s = Math.sin(a);
  const c = Math.cos(a);
  return { dx: (dx * c - dz * s) * slow, dz: (dx * s + dz * c) * slow, turn: sway(t * 0.7, 17) * 0.55 * q + lurch * 0.5 * q };
}

/** 端末の側の酔いの様子: サーバーから届いた残りの秒数を、画面の時計で減らしながら持つ */
export class DrunkClock {
  private soberAt = 0;
  private downAt = 0;
  /** 画面に出している強さ（飲んでも急には変わらず、数秒かけて回ってくる） */
  power = 0;
  down = 0;
  lid = 0;
  private wake = 0;
  private last: number | null = null;

  /** サーバーの様子（残りの秒数）。now は秒 */
  set(dk: number | undefined, dn: number | undefined, now: number): void {
    this.soberAt = now + (dk ?? 0);
    this.downAt = now + (dn ?? 0);
  }

  level(now: number): number {
    return (Math.max(0, this.soberAt - now) / 60) * BAR.gramsPerMin;
  }
  downSec(now: number): number {
    return Math.max(0, this.downAt - now);
  }

  /**
   * now は画面の時計（秒）。進めるのは実際にたった時間（コマの時間は 0.1 秒で頭打ちなので、それで進めると、
   * 描画の遅い端末では酔いが回る前に覚めてしまい、倒れる・起き上がるのも遅れる）
   */
  update(now: number): void {
    const dt = Math.max(0, now - (this.last ?? now));
    this.last = now;
    const goal = drunkPower(this.level(now));
    const step = dt * (goal > this.power ? 0.16 : 0.3);
    this.power += Math.sign(goal - this.power) * Math.min(Math.abs(goal - this.power), step);
    const isDown = this.downSec(now) > 0;
    // 倒れるのは 1.1 秒、起き上がるのは 2.4 秒
    const dGoal = isDown ? 1 : 0;
    this.down += Math.sign(dGoal - this.down) * Math.min(Math.abs(dGoal - this.down), dt / (isDown ? 1.1 : 2.4));
    // まぶた: 倒れると重く閉じ、ときどき薄目を開ける。起き上がるときは何度かまばたき
    if (isDown) this.wake = 2.6;
    else this.wake = Math.max(0, this.wake - dt);
    const lidGoal = isDown ? 0.5 + 0.38 * Math.sin(now * 0.9 - 0.6) : this.wake > 0 ? 0.55 * Math.abs(Math.sin(this.wake * 3.2)) * Math.min(1, this.wake) : 0;
    this.lid += (lidGoal - this.lid) * Math.min(1, dt * 3.5);
    if (this.lid < 0.003 && lidGoal === 0) this.lid = 0;
  }
}
