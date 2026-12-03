// 地下カジノの環境音（オーナーの判断 2026-12-03: 環境音も作る）。設計書 1-3「常時鳴り続ける効果音」は禁止なので、
// 場所ごとに「ときどき 1 回だけ」鳴らす。近いほど大きく、向きで左右に振る（CasinoSfx.playAt）。
// - バー: グラスの触れ合う音・氷・注ぐ音
// - 休憩所: カップを受け皿に置く音・新聞をめくる音
// - カジノの部屋: ディーラーがチップをそろえる・カードを切る音（座っていないとき）
// ほかの台で起きたこと（カード・チップ・牌）は、台の様子の変わり目から鳴らす（mode.ts と casino-cues.ts）

import { UG_MAP, type Vec2 } from '@jiro/core';
import type { CasinoSfx } from '../audio/casino-sfx';
import type { SfxId } from '../audio/casino-synth';

interface Spot {
  id: string;
  center: Vec2;
  /** これより遠ければ鳴らさない */
  range: number;
  /** 次に鳴らすまでの秒数の幅 */
  every: [number, number];
  sounds: SfxId[];
  /** 鳴る位置のばらつき（中心から） */
  spread: number;
  gain: number;
  /** 座っている間は鳴らさない */
  standingOnly?: boolean;
}

const BJ_PK = UG_MAP.tables.filter((t) => t.game === 'blackjack' || t.game === 'holdem');

const SPOTS: Spot[] = [
  { id: 'bar', center: UG_MAP.bar.center, range: 12, every: [5, 11], sounds: ['glass', 'glass', 'ice', 'pour'], spread: 2.4, gain: 1 },
  { id: 'rest', center: { x: 6.8, z: -3.4 }, range: 9, every: [8, 16], sounds: ['cup', 'page', 'cup'], spread: 1.6, gain: 0.9 },
  // カジノの部屋の真ん中（台はこの周り。鳴らすときは台の 1 つの所から）
  { id: 'casino', center: { x: 23, z: 10 }, range: 13, every: [7, 14], sounds: ['chips', 'shuffle', 'chips'], spread: 0, gain: 0.7, standingOnly: true },
];

export class CasinoAmbience {
  private timers = new Map<string, number>();

  constructor(
    private sfx: CasinoSfx,
    private rand: () => number = Math.random,
  ) {
    for (const s of SPOTS) this.timers.set(s.id, this.wait(s) * 0.5);
  }

  private wait(s: Spot): number {
    return s.every[0] + this.rand() * (s.every[1] - s.every[0]);
  }

  /** 毎フレーム。ear は聞く人の位置と向き */
  update(dt: number, ear: { x: number; z: number; yaw: number }, seated: boolean): void {
    for (const s of SPOTS) {
      const left = (this.timers.get(s.id) ?? 0) - dt;
      if (left > 0) {
        this.timers.set(s.id, left);
        continue;
      }
      this.timers.set(s.id, this.wait(s));
      if (seated && s.standingOnly) continue;
      if (Math.hypot(s.center.x - ear.x, s.center.z - ear.z) > s.range) continue;
      const id = s.sounds[Math.floor(this.rand() * s.sounds.length)]!;
      const at =
        s.id === 'casino'
          ? BJ_PK[Math.floor(this.rand() * BJ_PK.length)]!.pos
          : { x: s.center.x + (this.rand() * 2 - 1) * s.spread, z: s.center.z + (this.rand() * 2 - 1) * s.spread };
      this.sfx.playAt(id, at, ear, { gain: s.gain, ambient: true, maxDist: s.range + 2, rate: 0.96 + this.rand() * 0.08 });
    }
  }
}
