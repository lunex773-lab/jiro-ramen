// VIP HIGH ROLLER（統合カジノ G9 2026-12-15）: 専属ディーラーの反応・せりふ、ラウンジの席の見つけ方
import { describe, expect, it } from 'vitest';
import { UG_MAP, VIP_HOST, ugIsVipTable, ugLoungeNear, ugLoungeSeatAt, ugTable, vipCheer, vipHostLine, vipTableUnit } from '../src';

describe('VIP の専属ディーラー', () => {
  it('VIP の台だけが専属ディーラーの台（高級カジノ・地下 1 階の台は違う）', () => {
    expect(['vrl1', 'vbj1', 'vpk1'].every((id) => ugIsVipTable(ugTable(id)))).toBe(true);
    expect(['gbj1', 'grl1', 'gpk1', 'bj1', 'pk1'].some((id) => ugIsVipTable(ugTable(id)))).toBe(false);
    expect(ugIsVipTable(undefined)).toBe(false);
  });

  it('大きな勝ち（台の最低額の 5 倍以上）で拍手、勝ちはうなずく、負け・引き分けは何もしない。ポーカーは大きい方のブラインドで数える', () => {
    const bj = ugTable('vbj1')!;
    const pk = ugTable('vpk1')!;
    expect(vipTableUnit(bj)).toBe(100_000_000);
    expect(vipTableUnit(pk)).toBe(100_000_000);
    expect(VIP_HOST.clapMul).toBe(5);
    expect(vipCheer(bj, 500_000_000)).toBe('clap');
    expect(vipCheer(bj, 499_999_999)).toBe('nod');
    expect(vipCheer(bj, 150_000_000)).toBe('nod');
    expect(vipCheer(bj, 0)).toBe(null);
    expect(vipCheer(bj, -100_000_000)).toBe(null);
    expect(vipCheer(pk, 600_000_000)).toBe('clap');
  });

  it('せりふは会社名を入れ、ディーラーごとに言い回しが違う。知らない名前は標準のせりふ', () => {
    for (const t of UG_MAP.tables.filter((x) => x.host)) {
      for (const k of ['greet', 'clap', 'bye'] as const) {
        for (let seed = 0; seed < 4; seed++) {
          const s = vipHostLine(t.host!.name, k, '金持ち亭', seed);
          expect(s).toContain('金持ち亭様');
          expect(s).not.toContain('{n}');
        }
      }
    }
    expect(vipHostLine('エレナ', 'greet', 'A', 0)).not.toBe(vipHostLine('ルカ', 'greet', 'A', 0));
    expect(vipHostLine('だれか', 'bye', 'A', 7)).toBe('A様、ありがとうございました。');
  });
});

describe('VIP のラウンジ', () => {
  it('座っている位置から席の番号がわかる（ずれていれば -1）', () => {
    UG_MAP.vip.lounge.forEach((s, i) => expect(ugLoungeSeatAt({ x: s.x, z: s.z })).toBe(i));
    expect(ugLoungeSeatAt({ x: UG_MAP.vip.lounge[0]!.x + 0.3, z: UG_MAP.vip.lounge[0]!.z })).toBe(-1);
    expect(ugLoungeSeatAt({ x: 0, z: 0 })).toBe(-1);
  });

  it('席の近く（立つ所か座る所から 2.2m 以内）でないと座れない', () => {
    const s = UG_MAP.vip.lounge[3]!;
    expect(ugLoungeNear(3, s.stand)).toBe(true);
    expect(ugLoungeNear(3, { x: s.stand.x + 2.1, z: s.stand.z })).toBe(true);
    expect(ugLoungeNear(3, { x: s.stand.x + 4, z: s.stand.z + 3 })).toBe(false);
    expect(ugLoungeNear(99, s.stand)).toBe(false);
    expect(ugLoungeNear(-1, s.stand)).toBe(false);
  });
});
