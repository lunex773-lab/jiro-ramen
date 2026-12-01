// 核ミサイルの演出（じろ8。core の sim/missile.ts の strikeFx）。空からミサイルが落ちてきて、
//   シェルターがない店: 店に衝突 → 白い閃光 → キノコ雲と衝撃波 → 店と街の破片が吹き飛ぶ（店の中は爆発事故の焼け跡の見た目を使う）
//   シェルターがある店: 半球のシェルターが店を包み、ミサイルはシェルターの上で爆発する。シェルターは起動中のあいだ残る
// 経過時間は営業の sim 秒（等速。演出の間は倍速にできない）。

import * as THREE from 'three';

const IMPACT = 4;

function mat(color: string, emissive?: string, opacity = 1): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...(emissive ? { emissive, emissiveIntensity: 1.6 } : {}), ...(opacity < 1 ? { transparent: true, opacity, depthWrite: false } : {}) });
}

export class MissileFx {
  readonly group = new THREE.Group();
  private missile = new THREE.Group();
  private flame: THREE.Mesh;
  private dome: THREE.Mesh;
  private domeMat: THREE.MeshStandardMaterial;
  private flash: THREE.Mesh;
  private flashMat: THREE.MeshBasicMaterial;
  private cloud = new THREE.Group();
  private stem: THREE.Mesh;
  private cap: THREE.Mesh;
  private capRing: THREE.Mesh;
  private cloudMat: THREE.MeshStandardMaterial;
  private ring: THREE.Mesh;
  private ringMat: THREE.MeshBasicMaterial;
  private debris: THREE.InstancedMesh;
  private debrisVel: THREE.Vector3[] = [];
  private tmp = new THREE.Object3D();
  private disposables: { dispose(): void }[] = [];

  constructor() {
    this.group.name = 'missile-fx';
    // ミサイル（白い胴・赤い先・尾翼）と炎
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 6, 16), mat('#e9ecef'));
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.6, 16), mat('#b8322b'));
    nose.position.y = 3.8;
    const fins = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.2, 0.12), mat('#5a5f66'));
    fins.position.y = -2.6;
    const fins2 = fins.clone();
    fins2.rotation.y = Math.PI / 2;
    this.flame = new THREE.Mesh(new THREE.ConeGeometry(0.6, 4, 12), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.85 }));
    this.flame.position.y = -5;
    this.flame.rotation.x = Math.PI;
    this.missile.add(body, nose, fins, fins2, this.flame);
    this.group.add(this.missile);
    // シェルター（半球）
    this.domeMat = mat('#7fd3ff', '#1d5f8a', 0.28);
    this.domeMat.side = THREE.DoubleSide;
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), this.domeMat);
    this.group.add(this.dome);
    // 閃光
    this.flashMat = new THREE.MeshBasicMaterial({ color: '#fffdf0', transparent: true, opacity: 0, depthWrite: false });
    this.flash = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), this.flashMat);
    this.group.add(this.flash);
    // キノコ雲（柱・かさ・かさの輪）
    this.cloudMat = mat('#6b5a4a', '#ff7a2a');
    this.stem = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.4, 1, 20, 1, true), this.cloudMat);
    this.cap = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 14), this.cloudMat);
    this.capRing = new THREE.Mesh(new THREE.TorusGeometry(1, 0.35, 12, 32), this.cloudMat);
    this.capRing.rotation.x = Math.PI / 2;
    this.cloud.add(this.stem, this.cap, this.capRing);
    this.group.add(this.cloud);
    // 地面を走る衝撃波
    this.ringMat = new THREE.MeshBasicMaterial({ color: '#f2e6d0', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 64), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.2;
    this.group.add(this.ring);
    // 吹き飛ぶ破片（店と街の）
    const n = 90;
    this.debris = new THREE.InstancedMesh(new THREE.BoxGeometry(0.6, 0.4, 0.8), mat('#4a3f38'), n);
    this.debris.frustumCulled = false;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2;
      const sp = 8 + rnd() * 22;
      this.debrisVel.push(new THREE.Vector3(Math.cos(a) * sp, 6 + rnd() * 18, Math.sin(a) * sp));
    }
    this.group.add(this.debris);
    this.disposables.push(this.domeMat, this.flashMat, this.cloudMat, this.ringMat);
    this.group.visible = false;
  }

  /**
   * 毎フレーム。e: 演出の経過秒（null = 今日の演出なし）、shelter: 今いる店がシェルターで守られたか、shelterUp: シェルターが起動中（残す）。
   * center: 店の真ん中（地面）、radius: 店を包む大きさ
   */
  update(e: number | null, shelter: boolean, shelterUp: boolean, center: THREE.Vector3, radius: number): void {
    const show = e !== null && e < 40;
    this.group.visible = show || shelterUp;
    if (!this.group.visible) return;
    const R = radius;
    // シェルター（起動中ずっと。着弾の前に立ち上がる）
    const domeOn = shelterUp || (show && shelter);
    this.dome.visible = domeOn;
    if (domeOn) {
      const rise = e === null ? 1 : Math.min(1, Math.max(0, (e - 0.5) / 1.5));
      this.dome.scale.set(R, R * Math.max(0.02, rise), R);
      this.dome.position.copy(center);
      const pulse = e !== null && e >= IMPACT && e < IMPACT + 2 ? 1 - (e - IMPACT) / 2 : 0;
      this.domeMat.opacity = 0.22 + 0.5 * pulse;
      this.domeMat.emissiveIntensity = 0.6 + 3 * pulse;
    }
    if (!show || e === null) {
      this.missile.visible = this.flash.visible = this.cloud.visible = this.ring.visible = this.debris.visible = false;
      return;
    }
    // ミサイル: 高い空から斜めに落ちてくる
    const hitY = shelter ? center.y + R : center.y + 0.5;
    // カメラの遠い面（80m）の中に収まるように
    const start = new THREE.Vector3(center.x + 18, 62, center.z - 40);
    const end = new THREE.Vector3(center.x, hitY, center.z);
    this.missile.visible = e < IMPACT;
    if (this.missile.visible) {
      const k = Math.pow(Math.min(1, e / IMPACT), 1.6);
      this.missile.position.lerpVectors(start, end, k);
      const dir = end.clone().sub(start).normalize();
      this.missile.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI));
      this.flame.scale.set(1, 0.8 + 0.4 * Math.sin(e * 40), 1);
    }
    const after = e - IMPACT;
    // 閃光
    this.flash.visible = after >= 0 && after < 1.6;
    if (this.flash.visible) {
      const s = 4 + after * 30;
      this.flash.scale.set(s, s, s);
      this.flash.position.copy(end);
      this.flashMat.opacity = Math.max(0, 1 - after / 1.6);
    }
    // キノコ雲
    this.cloud.visible = after >= 0;
    if (this.cloud.visible) {
      const g = Math.min(1, after / 9);
      const h = 5 + 24 * g;
      this.stem.scale.set(0.9 + 1.3 * g, h, 0.9 + 1.3 * g);
      this.stem.position.set(0, h / 2, 0);
      const cr = 7 + 11 * g;
      this.cap.scale.set(cr, cr * 0.55, cr);
      this.cap.position.set(0, h, 0);
      this.capRing.scale.set(cr * 0.9, cr * 0.9, cr * 0.9);
      this.capRing.position.set(0, h - cr * 0.25, 0);
      this.cloud.position.copy(end);
      this.cloud.position.y = shelter ? center.y : 0;
      // 燃える橙 → 煙の灰色
      this.cloudMat.emissiveIntensity = Math.max(0.05, 2.4 * (1 - after / 6));
      this.cloudMat.color.set(after < 3 ? '#8a5a3a' : '#6b6660');
    }
    // 衝撃波
    this.ring.visible = after >= 0 && after < 4;
    if (this.ring.visible) {
      const rr = 2 + after * 22;
      this.ring.scale.set(rr, rr, rr);
      this.ring.position.set(center.x, 0.2, center.z);
      this.ringMat.opacity = Math.max(0, 0.8 * (1 - after / 4));
    }
    // 破片（シェルターがない店だけ）
    this.debris.visible = !shelter && after >= 0 && after < 6;
    if (this.debris.visible) {
      const t = after;
      this.debrisVel.forEach((v, i) => {
        this.tmp.position.set(center.x + (v.x / 6) + v.x * t * 0.9, Math.max(0.2, 1 + v.y * t - 4.9 * t * t), center.z + (v.z / 6) + v.z * t * 0.9);
        this.tmp.rotation.set(t * (3 + (i % 5)), t * (2 + (i % 3)), 0);
        this.tmp.scale.setScalar(0.4 + (i % 4) * 0.2);
        this.tmp.updateMatrix();
        this.debris.setMatrixAt(i, this.tmp.matrix);
      });
      this.debris.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const d of this.disposables) d.dispose();
  }
}

/** 着弾までの秒（core の BALANCE.missile.fxImpactSec と同じ） */
export const MISSILE_IMPACT_SEC = IMPACT;
