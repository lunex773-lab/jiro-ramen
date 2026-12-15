// 地下の地図（地下の計画 2026-12-01）: エレベーターを降りた所から、すべての台・商人・バー・エレベーターへ歩いて行ける
import { describe, expect, it } from 'vitest';
import { BALANCE, UG_B2_Z, UG_BC_BOARD, UG_CR_TABLE, UG_GRAND_SLOT_COIN, UG_SB_SHAKER, UG_MAP, tableRect, ugAreaAt, ugEscape, ugGate, ugLevelOf, ugMove, ugWalkable, ugWalls, type Vec2 } from '../src';

const R = BALANCE.player.radius;

/** 0.2m の格子で、降りた所から歩いて行ける所（地下 2 階・VIP は扉で移った先から。歩いてはつながっていない） */
function reachable(start: Vec2 = UG_MAP.elevator.spawn): Set<string> {
  const key = (x: number, z: number) => `${x},${z}`;
  const G = 0.2;
  const sx = Math.round(start.x / G);
  const sz = Math.round(start.z / G);
  const seen = new Set<string>([key(sx, sz)]);
  const q: [number, number][] = [[sx, sz]];
  while (q.length) {
    const [x, z] = q.pop()!;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx!;
      const nz = z + dz!;
      const k = key(nx, nz);
      if (seen.has(k)) continue;
      if (!ugWalkable({ x: nx * G, z: nz * G }, R)) continue;
      seen.add(k);
      q.push([nx, nz]);
    }
  }
  return seen;
}

function near(set: Set<string>, p: Vec2, within: number): boolean {
  for (const k of set) {
    const [x, z] = k.split(',').map(Number);
    if (Math.hypot(x! * 0.2 - p.x, z! * 0.2 - p.z) <= within) return true;
  }
  return false;
}

describe('地下の地図', () => {
  const set = new Set([...reachable(), ...reachable(ugGate('liftB1')!.to), ...reachable(ugGate('vipIn')!.to)]);
  it('降りた所に立て、広い（大規模）', () => {
    expect(ugWalkable(UG_MAP.elevator.spawn, R)).toBe(true);
    // 歩ける所が 600㎡ 以上
    expect(set.size * 0.04).toBeGreaterThan(600);
  });
  it('すべての台の席・商人のカウンター・バーのカウンター・エレベーターの扉へ歩いて近づける', () => {
    for (const t of UG_MAP.tables) for (const s of t.seats) expect(near(set, s, 0.9), `${t.id}`).toBe(true);
    expect(near(set, { x: 0, z: UG_MAP.market.counter.z0 }, 0.8)).toBe(true);
    const c = UG_MAP.bar.counter;
    for (const p of [
      { x: c.x0, z: (c.z0 + c.z1) / 2 },
      { x: c.x1, z: (c.z0 + c.z1) / 2 },
      { x: 0, z: c.z0 },
      { x: 0, z: c.z1 },
    ])
      expect(near(set, p, 0.7)).toBe(true);
    expect(near(set, UG_MAP.elevator.door, 0.8)).toBe(true);
  });
  it('壁は抜けられない。通路のつなぎ目には壁がない', () => {
    // ホールから東の通路へ歩いて入れる
    const p = ugMove({ x: 8, z: 10 }, 5, 0, R);
    expect(p.x).toBeGreaterThan(12.5);
    // ホールの南の壁（ロビー以外）は抜けられない
    const q = ugMove({ x: -6, z: 1 }, 0, -3, R);
    expect(q.z).toBeGreaterThan(0);
    const walls = ugWalls();
    expect(walls.length).toBeGreaterThan(10);
    // 東の通路の口（x=10, z 8〜12）に壁がない
    expect(walls.some((w) => w.x0 === 10 && w.x1 === 10 && Math.max(w.z0, w.z1) > 8.2 && Math.min(w.z0, w.z1) < 11.8)).toBe(false);
  });

  it('どの台の席を立っても、近くの歩ける所へ出て動ける（椅子にめり込んで動けなくなっていた。オーナーの指摘 2026-12-02）', () => {
    const r = BALANCE.player.radius;
    for (const t of UG_MAP.tables) {
      for (const seat of t.seats) {
        const out = ugEscape(seat, r);
        expect(ugWalkable(out, r), `${t.id}`).toBe(true);
        expect(Math.hypot(out.x - seat.x, out.z - seat.z)).toBeLessThan(1);
        // 出たあと、少なくともどこかの向きへ歩ける
        const moved = [0, 1, 2, 3].some((k) => {
          const a = (k * Math.PI) / 2;
          const q = ugMove(out, Math.sin(a) * 0.5, Math.cos(a) * 0.5, r);
          return Math.hypot(q.x - out.x, q.z - out.z) > 0.3;
        });
        expect(moved, `${t.id}`).toBe(true);
      }
    }
  });

  it('掛け金の下限は台ごとに 1 桁ずつ上がる（オーナーの指示 2026-12-02）: ブラックジャック ¥1,000・¥10,000、ポーカー BB ¥2,000・¥20,000・¥200,000', () => {
    const b1 = UG_MAP.tables.filter((t) => ugLevelOf(t.pos) === 1);
    const bj = b1.filter((t) => t.game === 'blackjack').map((t) => t.minBet);
    expect(bj).toEqual([1000, 10_000]);
    const pk = b1.filter((t) => t.game === 'holdem').map((t) => t.blinds![1]);
    expect(pk).toEqual([2000, 20_000, 200_000]);
    expect(UG_MAP.tables.find((t) => t.id === 'bj2')!.name).toContain('¥10,000');
    // 地下 1 階のスロットは 1 コイン ¥100（台に値段を持たない）
    expect(b1.filter((t) => t.game === 'slot').every((t) => t.coinYen === undefined)).toBe(true);
  });

  it('高級カジノの高額テーブル（統合カジノ G4・オーナーの決定 Q11）: BJ ¥100,000・¥1,000,000、ポーカー ¥1,000,000/2,000,000、1 コイン ¥10,000 のスロット 3 機種 × 1 台。どれも地下 2 階の高級カジノの中', () => {
    const b2 = UG_MAP.tables.filter((t) => ugLevelOf(t.pos) === 2);
    expect(b2.filter((t) => t.game === 'blackjack').map((t) => [t.id, t.minBet, t.seats.length])).toEqual([
      ['gbj1', 100_000, 4],
      ['gbj2', 1_000_000, 4],
    ]);
    expect(b2.filter((t) => t.game === 'holdem').map((t) => [t.id, t.blinds, t.seats.length])).toEqual([['gpk1', [1_000_000, 2_000_000], 6]]);
    const sl = b2.filter((t) => t.game === 'slot');
    expect(sl.map((t) => [t.slotModel, t.coinYen])).toEqual([
      ['standard', UG_GRAND_SLOT_COIN],
      ['premium', UG_GRAND_SLOT_COIN],
      ['high_roller', UG_GRAND_SLOT_COIN],
    ]);
    expect(UG_GRAND_SLOT_COIN).toBe(10_000);
    const grand = UG_MAP.floors.find((f) => f.id === 'grand')!;
    for (const t of b2) {
      expect(t.pos.x > grand.x0 && t.pos.x < grand.x1 && t.pos.z > grand.z0 && t.pos.z < grand.z1, t.id).toBe(true);
      // 席とディーラーの立つ所も高級カジノの中（VIP やエレベーターホールにはみ出さない）
      for (const p of [...t.seats, ...(t.dealer ? [t.dealer] : [])]) expect(p.x > grand.x0 && p.x < grand.x1 && p.z > grand.z0 && p.z < grand.z1, t.id).toBe(true);
    }
    // 高額スロットは東の壁ぞいで、椅子は台の西（中央の側）
    for (const t of sl) expect(t.seats[0]!.x).toBeLessThan(t.pos.x);
    // これから台を置く所（G6〜G8）は、台・柱とぶつからない
    for (const p of UG_MAP.grand.spots) expect(ugWalkable(p, R), `${p.x},${p.z}`).toBe(true);
  });

  it('高級カジノのルーレット（統合カジノ G5・オーナーの決定 2026-12-11）: 1 台・最低 ¥1,000,000・4 席。中央の手前の西（BJ の側）で、赤い通路（x −1.5〜1.5）をふさがない。席には歩いて行ける', () => {
    const rl = UG_MAP.tables.filter((t) => t.game === 'roulette');
    expect(rl.map((t) => [t.id, t.minBet, t.seats.length, t.pos])).toEqual([['grl1', 1_000_000, 4, { x: -4.5, z: UG_B2_Z + 9.5 }]]);
    const t = rl[0]!;
    expect(ugLevelOf(t.pos)).toBe(2);
    expect(ugAreaAt(t.pos)).toBe('grand');
    // 置いた所は予約から外した（G6 のバカラ・G7 のシックボー・G8 のクラップスも置いて、残り 3 か所）
    expect(UG_MAP.grand.spots.some((p) => p.x === t.pos.x && p.z === t.pos.z)).toBe(false);
    expect(UG_MAP.grand.spots).toHaveLength(3);
    // 台・席・ディーラーは赤い通路にかからない。台は敷物（±2.1 × ±2.4）の中
    const box = tableRect(t);
    expect(box.x1).toBeLessThan(-1.5 - R);
    for (const p of [...t.seats, t.dealer!]) expect(p.x).toBeLessThan(-1.5 - R);
    expect(box.x0 >= t.pos.x - 2.1 && box.x1 <= t.pos.x + 2.1 && box.z0 >= t.pos.z - 2.4 && box.z1 <= t.pos.z + 2.4).toBe(true);
    // 席は通路の側（東）、ディーラーは BJ の側（西）
    for (const p of t.seats) expect(p.x).toBeGreaterThan(t.pos.x);
    expect(t.dealer!.x).toBeLessThan(t.pos.x);
    // 地下 2 階に着いた所から、どの席にも歩いて行ける
    const ok = reachable(ugGate('liftB1')!.to);
    const G = 0.2;
    for (const p of t.seats) expect(ok.has(`${Math.round(p.x / G)},${Math.round(p.z / G)}`), `${p.x},${p.z}`).toBe(true);
  });

  it('高級カジノのバカラ（統合カジノ G6・オーナーの決定 2026-12-11）: 1 台・最低 ¥1,000,000・4 席。中央の手前の東（ルーレットの向かい）で、赤い通路をふさがない。席には歩いて行ける', () => {
    const bc = UG_MAP.tables.filter((t) => t.game === 'baccarat');
    expect(bc.map((t) => [t.id, t.minBet, t.seats.length, t.pos])).toEqual([['gbc1', 1_000_000, 4, { x: 4.5, z: UG_B2_Z + 9.5 }]]);
    const t = bc[0]!;
    const rl = UG_MAP.tables.find((x) => x.id === 'grl1')!;
    expect(t.pos.z).toBe(rl.pos.z);
    expect(t.pos.x).toBe(-rl.pos.x);
    expect(ugAreaAt(t.pos)).toBe('grand');
    expect(UG_MAP.grand.spots.some((p) => p.x === t.pos.x && p.z === t.pos.z)).toBe(false);
    // 台・席・ディーラーは赤い通路にかからない。台は敷物（±2.1 × ±2.4）の中。罫線の掲示板は台の箱の中
    const box = tableRect(t);
    expect(box.x0).toBeGreaterThan(1.5 + R);
    for (const p of [...t.seats, t.dealer!]) expect(p.x).toBeGreaterThan(1.5 + R);
    expect(box.x0 >= t.pos.x - 2.1 && box.x1 <= t.pos.x + 2.1 && box.z0 >= t.pos.z - 2.4 && box.z1 <= t.pos.z + 2.4).toBe(true);
    expect(Math.abs(UG_BC_BOARD.a)).toBeLessThan(t.w / 2);
    expect(Math.abs(UG_BC_BOARD.b)).toBeLessThan(t.d / 2);
    // 席は通路の側（西）、ディーラーはスロットの側（東）
    for (const p of t.seats) expect(p.x).toBeLessThan(t.pos.x);
    expect(t.dealer!.x).toBeGreaterThan(t.pos.x);
    // 半円の台なので、両端の席は BJ と同じく台の角の近く。どの席にも 0.5m まで歩いて近づける
    for (const p of t.seats) expect(near(set, p, 0.5), `${p.x},${p.z}`).toBe(true);
  });

  it('高級カジノのシックボー（統合カジノ G7・オーナーの決定 2026-12-15）: 1 台・最低 ¥1,000,000・4 席。中央の 2 段目の西（ルーレットの奥）で、赤い通路をふさがない。2 段目の東は空けておく。席には歩いて行ける', () => {
    const sb = UG_MAP.tables.filter((t) => t.game === 'sicbo');
    expect(sb.map((t) => [t.id, t.minBet, t.seats.length, t.pos])).toEqual([['gsb1', 1_000_000, 4, { x: -4.5, z: UG_B2_Z + 16.5 }]]);
    const t = sb[0]!;
    const rl = UG_MAP.tables.find((x) => x.id === 'grl1')!;
    expect(t.pos.x).toBe(rl.pos.x);
    expect(t.pos.z).toBeGreaterThan(rl.pos.z);
    expect(ugLevelOf(t.pos)).toBe(2);
    expect(ugAreaAt(t.pos)).toBe('grand');
    // 置いた所は予約から外した。2 段目の東は G8 のクラップス
    expect(UG_MAP.grand.spots.some((p) => p.x === t.pos.x && p.z === t.pos.z)).toBe(false);
    expect(UG_MAP.tables.find((x) => x.pos.x === -t.pos.x && x.pos.z === t.pos.z)?.game).toBe('craps');
    // 台・席・ディーラーは赤い通路にかからない。台は敷物（±2.1 × ±2.4）の中。電動シェーカーは台の上
    const box = tableRect(t);
    expect(box.x1).toBeLessThan(-1.5 - R);
    for (const p of [...t.seats, t.dealer!]) expect(p.x).toBeLessThan(-1.5 - R);
    expect(box.x0 >= t.pos.x - 2.1 && box.x1 <= t.pos.x + 2.1 && box.z0 >= t.pos.z - 2.4 && box.z1 <= t.pos.z + 2.4).toBe(true);
    expect(Math.abs(UG_SB_SHAKER.a)).toBeLessThan(t.w / 2);
    expect(Math.abs(UG_SB_SHAKER.b)).toBeLessThan(t.d / 2);
    // ルーレットの台とは重ならない
    const r = tableRect(rl);
    expect(box.z0).toBeGreaterThan(r.z1);
    // 席は通路の側（東）、ディーラーは BJ の側（西）
    for (const p of t.seats) expect(p.x).toBeGreaterThan(t.pos.x);
    expect(t.dealer!.x).toBeLessThan(t.pos.x);
    // 地下 2 階に着いた所から、どの席にも歩いて行ける
    const ok = reachable(ugGate('liftB1')!.to);
    const G = 0.2;
    for (const p of t.seats) expect(ok.has(`${Math.round(p.x / G)},${Math.round(p.z / G)}`), `${p.x},${p.z}`).toBe(true);
  });

  it('高級カジノのクラップス（統合カジノ G8・オーナーの決定 2026-12-15）: 1 台・最低 ¥1,000,000・4 席。中央の 2 段目の東（シックボーの向かい）で、赤い通路をふさがない。席には歩いて行ける', () => {
    const cr = UG_MAP.tables.filter((t) => t.game === 'craps');
    expect(cr.map((t) => [t.id, t.minBet, t.seats.length, t.pos])).toEqual([['gcr1', 1_000_000, 4, { x: 4.5, z: UG_B2_Z + 16.5 }]]);
    const t = cr[0]!;
    const sb = UG_MAP.tables.find((x) => x.id === 'gsb1')!;
    const bc = UG_MAP.tables.find((x) => x.id === 'gbc1')!;
    expect(t.pos.x).toBe(-sb.pos.x);
    expect(t.pos.z).toBe(sb.pos.z);
    expect(t.pos.x).toBe(bc.pos.x);
    expect(ugLevelOf(t.pos)).toBe(2);
    expect(ugAreaAt(t.pos)).toBe('grand');
    expect([t.w, t.d]).toEqual([UG_CR_TABLE.w, UG_CR_TABLE.d]);
    expect(UG_MAP.grand.spots.some((p) => p.x === t.pos.x && p.z === t.pos.z)).toBe(false);
    // 台・席・ディーラーは赤い通路にかからない。台は敷物（±2.1 × ±2.4）の中。バカラの台とは重ならない
    const box = tableRect(t);
    expect(box.x0).toBeGreaterThan(1.5 + R);
    for (const p of [...t.seats, t.dealer!]) expect(p.x).toBeGreaterThan(1.5 + R);
    expect(box.x0 >= t.pos.x - 2.1 && box.x1 <= t.pos.x + 2.1 && box.z0 >= t.pos.z - 2.4 && box.z1 <= t.pos.z + 2.4).toBe(true);
    expect(box.z0).toBeGreaterThan(tableRect(bc).z1);
    // 席は通路の側（西）、ディーラーはスロットの側（東）。席は台の長い辺に並ぶ（両端の 2 席ずつが反対の端へ投げる）
    for (const p of t.seats) expect(p.x).toBeLessThan(t.pos.x);
    expect(t.dealer!.x).toBeGreaterThan(t.pos.x);
    for (const p of t.seats) expect(Math.abs(p.z - t.pos.z)).toBeLessThan(t.w / 2);
    // 地下 2 階に着いた所から、どの席にも歩いて行ける
    const ok = reachable(ugGate('liftB1')!.to);
    const G = 0.2;
    for (const p of t.seats) expect(ok.has(`${Math.round(p.x / G)},${Math.round(p.z / G)}`), `${p.x},${p.z}`).toBe(true);
  });
});
