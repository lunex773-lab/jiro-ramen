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
    // VIP の専用の台（G9）は別のテスト
    const b2 = UG_MAP.tables.filter((t) => ugLevelOf(t.pos) === 2 && ugAreaAt(t.pos) === 'grand');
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
    const rl = UG_MAP.tables.filter((t) => t.game === 'roulette' && ugAreaAt(t.pos) !== 'vip');
    expect(rl.map((t) => [t.id, t.minBet, t.seats.length, t.pos])).toEqual([['grl1', 1_000_000, 4, { x: -4.5, z: UG_B2_Z + 9.5 }]]);
    const t = rl[0]!;
    expect(ugLevelOf(t.pos)).toBe(2);
    expect(ugAreaAt(t.pos)).toBe('grand');
    // 置いた所は予約から外した（G6 のバカラ・G7 のシックボー・G8 のクラップス・ピットフォール・SELECTION POKER・ニム零式も置いて、空きはなくなった）
    expect(UG_MAP.grand.spots.some((p) => p.x === t.pos.x && p.z === t.pos.z)).toBe(false);
    expect(UG_MAP.grand.spots).toHaveLength(0);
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

  it('SELECTION POKER（2026-12-22）: 高級カジノの 3 段目の西に 1 台・6 席・参加費 ¥10,000,000。赤い通路をふさがず、どの席にも歩いて行ける', () => {
    const sp = UG_MAP.tables.filter((t) => t.game === 'selection');
    expect(sp.map((t) => [t.id, t.minBet, t.seats.length, t.pos])).toEqual([['gsp1', 10_000_000, 6, { x: -4.5, z: UG_B2_Z + 23 }]]);
    const t = sp[0]!;
    expect(ugAreaAt(t.pos)).toBe('grand');
    expect(UG_MAP.grand.spots.some((p) => p.x === t.pos.x && p.z === t.pos.z)).toBe(false);
    for (const p of [...t.seats, t.dealer!]) expect(p.x).toBeLessThan(-1.5 - R);
    // 台は敷物（±2.1 × ±2.45）の中
    const box = tableRect(t);
    expect(box.x0 >= t.pos.x - 2.1 && box.x1 <= t.pos.x + 2.1 && box.z0 >= t.pos.z - 2.45 && box.z1 <= t.pos.z + 2.45).toBe(true);
    // 席どうしは近すぎない
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) expect(Math.hypot(t.seats[i]!.x - t.seats[j]!.x, t.seats[i]!.z - t.seats[j]!.z)).toBeGreaterThan(0.9);
    const ok = reachable(ugGate('liftB1')!.to);
    const G = 0.2;
    for (const p of t.seats) expect(ok.has(`${Math.round(p.x / G)},${Math.round(p.z / G)}`), `${p.x},${p.z}`).toBe(true);
  });

  it('高級カジノの西側の台（オーナーの指示 2026-12-23）: SELECTION POKER とポーカーも、ディーラーは台の西で中央の通路（x = 0）を向き、席は通路の側。どの席にも歩いて行ける', () => {
    const ok = reachable(ugGate('liftB1')!.to);
    const G = 0.2;
    for (const id of ['gsp1', 'gpk1', 'gbj1', 'gbj2', 'grl1', 'gsb1']) {
      const t = UG_MAP.tables.find((x) => x.id === id)!;
      const npc = UG_MAP.npcs.find((n) => n.tableId === id)!;
      expect(npc.pos, id).toEqual(t.dealer);
      // 台の真西に立ち、向き（sin yaw, cos yaw）は +x
      expect(npc.pos.x, id).toBeLessThan(t.pos.x);
      expect(Math.sin(npc.yaw), id).toBeGreaterThan(0.8);
      if (id !== 'grl1') expect(Math.sin(npc.yaw), id).toBeCloseTo(1, 6);
      // 席はどれもディーラーより通路の側
      for (const p of t.seats) expect(p.x - npc.pos.x, id).toBeGreaterThan(0.8);
      // 座れる所まで歩ける（席のある升目か、そのとなり。升目の丸めで BJ の席は台の縁の升目に入ることがある）
      const near = (p: { x: number; z: number }) => [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => ok.has(`${Math.round(p.x / G) + i},${Math.round(p.z / G) + j}`)));
      for (const p of t.seats) expect(near(p), `${id} ${p.x},${p.z}`).toBe(true);
    }
  });

  it('ニム零式（2026-12-23）: 高級カジノの 3 段目の東（SELECTION POKER の向かい）に 1 台・4 席・参加費 ¥10,000,000。赤い通路をふさがず、どの席にも歩いて行ける', () => {
    const nz = UG_MAP.tables.filter((t) => t.game === 'nimzero');
    expect(nz.map((t) => [t.id, t.minBet, t.seats.length, t.dealer, t.pos])).toEqual([['gnz1', 10_000_000, 4, null, { x: 4.5, z: UG_B2_Z + 23 }]]);
    const t = nz[0]!;
    expect(ugAreaAt(t.pos)).toBe('grand');
    // 台は敷物（±2.1 × ±2.4）の中。席は通路にかからず、四方に 1 つずつ
    const box = tableRect(t);
    expect(box.x0 >= t.pos.x - 2.1 && box.x1 <= t.pos.x + 2.1 && box.z0 >= t.pos.z - 2.4 && box.z1 <= t.pos.z + 2.4).toBe(true);
    for (const p of t.seats) expect(p.x).toBeGreaterThan(1.5 + R);
    // 次の番号の席は、座っている人から見て左（上から見て時計回り）
    for (let i = 0; i < 4; i++) {
      const a = t.seats[i]!;
      const b = t.seats[(i + 1) % 4]!;
      const fx = t.pos.x - a.x;
      const fz = t.pos.z - a.z;
      // 前が (fx, fz) のとき、左は (fz, −fx)
      expect((b.x - t.pos.x) * fz - (b.z - t.pos.z) * fx).toBeGreaterThan(0);
    }
    const ok = reachable(ugGate('liftB1')!.to);
    const G = 0.2;
    for (const p of t.seats) expect(ok.has(`${Math.round(p.x / G)},${Math.round(p.z / G)}`), `${p.x},${p.z}`).toBe(true);
  });

  it('高級カジノのバカラ（統合カジノ G6・オーナーの決定 2026-12-11）: 1 台・最低 ¥1,000,000・4 席。中央の手前の東（ルーレットの向かい）で、赤い通路をふさがない。席には歩いて行ける', () => {
    const bc = UG_MAP.tables.filter((t) => t.game === 'baccarat' && ugAreaAt(t.pos) !== 'vip');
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
    const sb = UG_MAP.tables.filter((t) => t.game === 'sicbo' && ugAreaAt(t.pos) !== 'vip');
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
    const cr = UG_MAP.tables.filter((t) => t.game === 'craps' && ugAreaAt(t.pos) !== 'vip');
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

  it('ピットフォール（オーナーの決定 2026-12-15）: 1 台・最低 ¥100,000・2 席（向かい合わせ）。高級カジノの東の壁ぎわ（2 段目の東・スロットの奥）で、スロット・柱・バー・クラップスとぶつからない。席には歩いて行ける', () => {
    const pf = UG_MAP.tables.filter((t) => t.game === 'pitfall');
    expect(pf.map((t) => [t.id, t.minBet, t.seats.length, t.pos, t.dealer])).toEqual([['gpf1', 100_000, 2, { x: 11.5, z: UG_B2_Z + 16.5 }, null]]);
    const t = pf[0]!;
    expect(ugLevelOf(t.pos)).toBe(2);
    expect(ugAreaAt(t.pos)).toBe('grand');
    expect(UG_MAP.grand.spots.some((p) => p.x === t.pos.x && p.z === t.pos.z)).toBe(false);
    const grand = UG_MAP.floors.find((f) => f.id === 'grand')!;
    const box = tableRect(t);
    // 台は東の壁（洞窟の門）の手前。壁との間は 1m 以上（人が通れる）
    expect(box.x1).toBeLessThan(grand.x1 - 1);
    // ほかの台・柱・バーと重ならない（0.6m 以上あける）
    const gap = (a: { x0: number; z0: number; x1: number; z1: number }, b: typeof a) => Math.max(a.x0 - b.x1, b.x0 - a.x1, a.z0 - b.z1, b.z0 - a.z1);
    for (const o of UG_MAP.tables) if (o.id !== t.id && ugAreaAt(o.pos) === 'grand') expect(gap(box, tableRect(o)), o.id).toBeGreaterThan(0.6);
    for (const p of UG_MAP.grand.pillars) expect(gap(box, { x0: p.x - 0.45, z0: p.z - 0.45, x1: p.x + 0.45, z1: p.z + 0.45 })).toBeGreaterThan(0.6);
    expect(gap(box, UG_MAP.grand.bar)).toBeGreaterThan(0.6);
    // 2 席は台の南と北（向かい合わせ）。高級カジノの中で、歩ける所
    const [s0, s1] = t.seats as [Vec2, Vec2];
    expect(s0.x).toBeCloseTo(t.pos.x);
    expect(s1.x).toBeCloseTo(t.pos.x);
    expect(s0.z).toBeLessThan(box.z0);
    expect(s1.z).toBeGreaterThan(box.z1);
    for (const p of t.seats) expect(p.x > grand.x0 && p.x < grand.x1 && p.z > grand.z0 && p.z < grand.z1).toBe(true);
    // 地下 2 階に着いた所から、どちらの席にも歩いて行ける
    const ok = reachable(ugGate('liftB1')!.to);
    const G = 0.2;
    for (const p of t.seats) expect(ok.has(`${Math.round(p.x / G)},${Math.round(p.z / G)}`), `${p.x},${p.z}`).toBe(true);
  });

  it('VIP の専用の台（統合カジノ G9・オーナーの決定 2026-12-15）: BJ・ルーレットは最低 ¥1億、ポーカーはブラインド ¥5,000万/1億。台ごとに名前のある専属ディーラー。どの席にも VIP の入口から歩いて行ける', () => {
    const vip = UG_MAP.tables.filter((t) => ugAreaAt(t.pos) === 'vip');
    expect(vip.map((t) => [t.id, t.game, t.minBet ?? null, t.blinds ?? null, t.seats.length])).toEqual([
      ['vrl1', 'roulette', 100_000_000, null, 4],
      ['vbj1', 'blackjack', 100_000_000, null, 4],
      ['vpk1', 'holdem', null, [50_000_000, 100_000_000], 6],
    ]);
    // 名前は台ごとに違い、ディーラーの NPC の名前にもなる。地下 1 階・高級カジノの台には専属ディーラーはいない
    expect(new Set(vip.map((t) => t.host?.name)).size).toBe(3);
    for (const t of vip) expect(UG_MAP.npcs.find((n) => n.id === `dealer:${t.id}`)?.name).toBe(t.host!.name);
    expect(UG_MAP.tables.filter((t) => ugAreaAt(t.pos) !== 'vip' && t.host)).toEqual([]);
    const ok = reachable(ugGate('vipIn')!.to);
    const G = 0.2;
    const boxes = vip.map((t) => tableRect(t));
    for (const t of vip) {
      expect(ugLevelOf(t.pos)).toBe(2);
      // 台・ディーラー・席は VIP の部屋の中で、壁・ラウンジの家具にかからない
      for (const p of [...t.seats, t.dealer!]) expect(ugAreaAt(p), t.id).toBe('vip');
      for (const p of t.seats) expect(near(ok, p, 0.9), `${t.id} ${p.x},${p.z}`).toBe(true);
      // ディーラーは台の向こうに立てる（人の半径だけ空いている）
      expect(UG_MAP.obstacles.filter((o) => o !== tableRect(t) && t.dealer!.x > o.x0 - R && t.dealer!.x < o.x1 + R && t.dealer!.z > o.z0 - R && t.dealer!.z < o.z1 + R).length, t.id).toBe(0);
    }
    // 台どうしは重ならず、入口からまっすぐ北の紋章までの通路（x −1.5〜1.5）をふさがない
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        expect(a.x1 < b.x0 || b.x1 < a.x0 || a.z1 < b.z0 || b.z1 < a.z0).toBe(true);
      }
      expect(boxes[i]!.x1 < -1.5 || boxes[i]!.x0 > 1.5).toBe(true);
    }
    // 後で決める台の場所（敷物だけ）も、ほかの台・家具とは離れている
    for (const p of UG_MAP.vip.spots) {
      expect(ugAreaAt(p)).toBe('vip');
      for (const b of boxes) expect(p.x < b.x0 - 1.6 || p.x > b.x1 + 1.6 || p.z < b.z0 - 1.6 || p.z > b.z1 + 1.6).toBe(true);
      expect(ugWalkable(p, 1.2)).toBe(true);
    }
  });

  it('VIP のラウンジ（統合カジノ G9）: 7 席。座る所はソファ・椅子の上で、立つ所は歩ける所（VIP の入口から行ける）。ウェイターの道は家具を通らない', () => {
    const seats = UG_MAP.vip.lounge;
    expect(seats.length).toBe(7);
    const furniture = [...UG_MAP.vip.sofas, ...UG_MAP.vip.armchairs];
    const inRect = (p: Vec2, r: { x0: number; z0: number; x1: number; z1: number }, pad = 0) => p.x > r.x0 - pad && p.x < r.x1 + pad && p.z > r.z0 - pad && p.z < r.z1 + pad;
    const ok = reachable(ugGate('vipIn')!.to);
    const G = 0.2;
    for (const [i, s] of seats.entries()) {
      // 座る所はどれかのソファ・椅子の上（ほかの席と 0.8m 以上離れている）
      expect(furniture.some((r) => inRect(s, r)), `${i}`).toBe(true);
      for (const [j, o] of seats.entries()) if (j !== i) expect(Math.hypot(o.x - s.x, o.z - s.z)).toBeGreaterThan(0.8);
      // 正面（yaw の向き）に立つ所がある（座る所から 0.5〜1.3m）
      const d = Math.hypot(s.stand.x - s.x, s.stand.z - s.z);
      expect(d).toBeGreaterThan(0.5);
      expect(d).toBeLessThan(1.3);
      const dot = (Math.sin(s.yaw) * (s.stand.x - s.x) + Math.cos(s.yaw) * (s.stand.z - s.z)) / d;
      expect(dot, `${i}`).toBeGreaterThan(0.9);
      expect(ugWalkable(s.stand, R), `${i}`).toBe(true);
      expect(ok.has(`${Math.round(s.stand.x / G)},${Math.round(s.stand.z / G)}`), `${i}`).toBe(true);
      // ウェイターの道: 待つ所から始まり、席の立つ所で終わる。どの区間も家具・台・壁を通らない（体の半径 0.2m）
      expect(s.route[0]).toEqual(UG_MAP.vip.waiter.home);
      expect(s.route[s.route.length - 1]).toEqual(s.stand);
      for (let k = 0; k + 1 < s.route.length; k++) {
        const a = s.route[k]!;
        const b = s.route[k + 1]!;
        const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05);
        for (let m = 0; m <= n; m++) {
          const p = { x: a.x + ((b.x - a.x) * m) / n, z: a.z + ((b.z - a.z) * m) / n };
          expect(ugWalkable(p, 0.2), `${i} ${p.x.toFixed(2)},${p.z.toFixed(2)}`).toBe(true);
        }
      }
    }
    // ウェイターは VIP のラウンジに立っている
    const w = UG_MAP.npcs.find((n) => n.role === 'waiter')!;
    expect(w.pos).toEqual(UG_MAP.vip.waiter.home);
    expect(ugAreaAt(w.pos)).toBe('vip');
    expect(ugWalkable(w.pos, 0.2)).toBe(true);
  });

  it('だれも家具・壁の中に立っていない（オーナーの指摘 2026-12-23: 地下 1 階のバーテンダーが酒棚に埋もれていた）', () => {
    const body = 0.2;
    const hit = (p: Vec2, r: { x0: number; z0: number; x1: number; z1: number }) => p.x > r.x0 - body && p.x < r.x1 + body && p.z > r.z0 - body && p.z < r.z1 + body;
    const { counter: c, counterT: T, shelf } = UG_MAP.bar;
    // バーの島は「カウンターの 4 辺」と「中央の酒棚」に分けて見る（その間は、バーテンダーの歩ける通路）
    const island = [
      { x0: c.x0, z0: c.z0, x1: c.x1, z1: c.z0 + T },
      { x0: c.x0, z0: c.z1 - T, x1: c.x1, z1: c.z1 },
      { x0: c.x0, z0: c.z0, x1: c.x0 + T, z1: c.z1 },
      { x0: c.x1 - T, z0: c.z0, x1: c.x1, z1: c.z1 },
      shelf,
    ];
    const solid = [...UG_MAP.obstacles.filter((o) => o !== c), ...island];
    for (const n of UG_MAP.npcs) {
      expect(solid.filter((r) => hit(n.pos, r)), n.id).toEqual([]);
      // 体の四方が、どれかの床の上（= 壁にかかっていない）
      for (const [dx, dz] of [[-body, 0], [body, 0], [0, -body], [0, body]] as const) expect(ugAreaAt({ x: n.pos.x + dx, z: n.pos.z + dz }), n.id).not.toBeNull();
    }
    // バーテンダーは、エレベーターから来る人の正面（酒棚の手前）で、こちらを向く
    const b = UG_MAP.npcs.find((n) => n.id === 'bartender')!;
    expect(b.pos.z).toBeLessThan(shelf.z0);
    expect(Math.cos(b.yaw)).toBeCloseTo(-1, 6);
  });
});
