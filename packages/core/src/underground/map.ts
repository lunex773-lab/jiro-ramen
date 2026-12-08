// 地下（地下の計画 2026-12-01。docs/UNDERGROUND_PLAN.md）の地図: 床・障害物・施設・ゲーム台・NPC の場所。
// クライアントの描画と移動、サーバーの移動の確かめで共通に使う（単位は m。y は上）。
//
// 中央の地下バーから東・西・北へ通路が伸びる（オーナーの設計書 4-2）:
//   南: エレベーターと入口のロビー（エレベーターの扉は +z を向く）。ロビーの東に休憩・交流スペース
//   中央: 地下バー（島形のカウンターの中にバーテンダー）
//   東: カジノ（ブラックジャック 2 台・テキサスホールデム 3 台）
//   西: 麻雀（東風戦の卓・半荘戦の卓）
//   北の端: 闇取引所（商人）
//   カジノの南: スロットコーナー（3 機種 × 3 台。奥の壁にジャックポットの大きな表示）
//   カジノの北: チンチロの畳の小部屋（3 卓。オーナーの指示 2026-12-08: 賭場の雰囲気。カジノから短い通路で入る）
// 西の通路の南・北と、ホールの北東・北西は空けてあり、施設を足せる

import type { Vec2 } from '../types';
import type { SlotModelId } from './slot';

export interface UgRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export type UgArea = 'lobby' | 'lounge' | 'hall' | 'casino' | 'mahjong' | 'market' | 'corridor' | 'slots' | 'chinchiro';

/** 歩ける床（部屋と通路）。重なっていてよい（つながっている所は重ねる） */
export interface UgFloor extends UgRect {
  id: string;
  area: UgArea;
  /** 天井の高さ（描画用） */
  h: number;
}

export type UgGame = 'blackjack' | 'holdem' | 'mahjong' | 'slot' | 'chinchiro';

export interface UgTableDef {
  id: string;
  game: UgGame;
  /** 台の名前（画面に出す） */
  name: string;
  /** 台の中心と向き（yaw: 席の側から見て、ディーラーの方向。0 は +z） */
  pos: Vec2;
  yaw: number;
  /** 台の大きさ（ぶつかる箱。描画もこの大きさ） */
  w: number;
  d: number;
  /** 席（4 つ。プレイヤーが座る所）と、ディーラーの立つ所（麻雀はなし） */
  seats: Vec2[];
  dealer: Vec2 | null;
  /** ブラックジャック・チンチロ: 最低賭け金 */
  minBet?: number;
  /** ポーカー（テキサスホールデム）: ブラインド */
  blinds?: [number, number];
  /** 麻雀: 東風戦か半荘戦 */
  length?: 'tonpu' | 'hanchan';
  /** 麻雀: レート（1,000 点あたりの円。預かり金はその 100 倍。オーナーの指示 2026-12-02: 卓ごとに固定） */
  mjRate?: number;
  /** スロット: 機種 */
  slotModel?: SlotModelId;
}

export interface UgNpcDef {
  id: string;
  role: 'bartender' | 'merchant' | 'dealer';
  name: string;
  pos: Vec2;
  yaw: number;
  /** ディーラーなら受け持つ台 */
  tableId?: string;
}

const yawTo = (from: Vec2, to: Vec2) => Math.atan2(to.x - from.x, to.z - from.z);

/** 台の向き（yaw）に合わせて、台の中心からの相対位置を回す（a: 左右、b: 前後。+b はディーラーの方） */
function local(pos: Vec2, yaw: number, a: number, b: number): Vec2 {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  return { x: pos.x + fx * b - fz * a, z: pos.z + fz * b + fx * a };
}

function bjTable(id: string, name: string, pos: Vec2, yaw: number, minBet: number): UgTableDef {
  // 半円の台: 平らな側にディーラー、丸い側に 4 席
  const seats = [-1.2, -0.42, 0.42, 1.2].map((a, i) => local(pos, yaw, a, -0.95 - (i === 0 || i === 3 ? -0.25 : 0)));
  return { id, game: 'blackjack', name, pos, yaw, w: 2.4, d: 1.25, seats, dealer: local(pos, yaw, 0, 0.95), minBet };
}

function pokerTable(id: string, name: string, pos: Vec2, yaw: number, blinds: [number, number]): UgTableDef {
  // 楕円の台: 長い辺の片側にディーラー、ほかの 3 辺に 6 席（オーナーの指示 2026-12-02: 最大 6 人）。
  // 席は台のぶつかる範囲（＋人の半径）の外に置く（立ったときに台にめり込まない）
  const seats = [
    local(pos, yaw, -1.9, 0.25),
    local(pos, yaw, -1.3, -1.0),
    local(pos, yaw, -0.45, -1.2),
    local(pos, yaw, 0.45, -1.2),
    local(pos, yaw, 1.3, -1.0),
    local(pos, yaw, 1.9, 0.25),
  ];
  return { id, game: 'holdem', name, pos, yaw, w: 3.0, d: 1.5, seats, dealer: local(pos, yaw, 0, 1.15), blinds };
}

function slotTable(id: string, name: string, pos: Vec2, model: SlotModelId): UgTableDef {
  // スロット台（前は +z を向く。椅子は台の前）。yaw は椅子から台の向き
  const yaw = Math.PI;
  return { id, game: 'slot', name, pos, yaw, w: 0.8, d: 0.6, seats: [local(pos, yaw, 0, -0.85)], dealer: null, slotModel: model };
}

function chinchiroTable(id: string, name: string, pos: Vec2, minBet: number): UgTableDef {
  // 畳の上の低い卓（座卓）。奥（+z）に親（ディーラー）、手前と左右に子の 4 席（座布団）。丼は卓の真ん中
  const yaw = 0;
  const seats = [local(pos, yaw, -1.25, -0.2), local(pos, yaw, -0.45, -0.95), local(pos, yaw, 0.45, -0.95), local(pos, yaw, 1.25, -0.2)];
  return { id, game: 'chinchiro', name, pos, yaw, w: 1.7, d: 1.0, seats, dealer: local(pos, yaw, 0, 0.95), minBet };
}

function mahjongTable(id: string, name: string, pos: Vec2, length: 'tonpu' | 'hanchan', mjRate: number): UgTableDef {
  // 正方形の全自動卓。東南西北の 4 席（席の順は反時計回り）
  const seats = [local(pos, 0, 0, -0.95), local(pos, 0, 0.95, 0), local(pos, 0, 0, 0.95), local(pos, 0, -0.95, 0)];
  return { id, game: 'mahjong', name, pos, yaw: 0, w: 1.05, d: 1.05, seats, dealer: null, length, mjRate };
}

/** 地下の地図（1 つだけ。どの市場の地下も同じ形） */
export const UG_MAP = (() => {
  const floors: UgFloor[] = [
    { id: 'lobby', area: 'lobby', x0: -2.5, z0: -5, x1: 2.5, z1: 0.5, h: 3.2 },
    { id: 'lounge', area: 'lounge', x0: 3.5, z0: -6, x1: 10, z1: 0.5, h: 3.2 },
    { id: 'hall', area: 'hall', x0: -10, z0: 0, x1: 10, z1: 20, h: 4.6 },
    { id: 'corrEast', area: 'corridor', x0: 9.5, z0: 8, x1: 14.5, z1: 12, h: 3.2 },
    { id: 'casino', area: 'casino', x0: 14, z0: 1, x1: 32, z1: 19, h: 4.2 },
    { id: 'corrWest', area: 'corridor', x0: -14.5, z0: 8, x1: -9.5, z1: 12, h: 3.2 },
    { id: 'mahjong', area: 'mahjong', x0: -28, z0: 3, x1: -14, z1: 17, h: 3.6 },
    { id: 'corrNorth', area: 'corridor', x0: -2, z0: 19.5, x1: 2, z1: 28.5, h: 3.2 },
    { id: 'market', area: 'market', x0: -7, z0: 28, x1: 7, z1: 36, h: 3.4 },
    // スロットコーナー（オーナーの指示 2026-12-02: カジノの南に専用の部屋）。カジノから短い通路で入る
    { id: 'corrSouth', area: 'corridor', x0: 21, z0: -2, x1: 25, z1: 1.5, h: 3.2 },
    { id: 'slots', area: 'slots', x0: 15, z0: -10.5, x1: 31, z1: -1.5, h: 3.8 },
    // チンチロの畳の小部屋（オーナーの指示 2026-12-08: カジノの北。低い天井・裸電球・ふすま）。カジノの北の壁のまん中から短い通路で入る
    { id: 'corrChin', area: 'corridor', x0: 21.5, z0: 18.5, x1: 24.5, z1: 23.5, h: 3.0 },
    { id: 'chinchiro', area: 'chinchiro', x0: 16, z0: 23, x1: 30, z1: 31, h: 2.9 },
  ];
  const elevator = {
    /** かご（ロビーの南の壁の向こう） */
    car: { x0: -0.75, z0: -6.6, x1: 0.75, z1: -5 } as UgRect,
    /** 扉の前（乗る操作をする所） */
    door: { x: 0, z: -5 } as Vec2,
    /** 降りたところ（ここに出る） */
    spawn: { x: 0, z: -3.8 } as Vec2,
    yaw: 0,
  };
  const bar = {
    /** 島形のカウンター（この中にバーテンダー。プレイヤーは入れない） */
    counter: { x0: -3.2, z0: 7.4, x1: 3.2, z1: 12.6 } as UgRect,
    center: { x: 0, z: 10 } as Vec2,
  };
  const market = {
    counter: { x0: -3, z0: 32.6, x1: 3, z1: 33.6 } as UgRect,
    merchant: { x: 0, z: 34.6 } as Vec2,
  };
  const tables: UgTableDef[] = [
    // 掛け金の下限は台ごとに 1 桁ずつ上げる（オーナーの指示 2026-12-02。ポーカーの 3 卓と同じ考え方）
    bjTable('bj1', 'ブラックジャック ¥1,000〜', { x: 18.6, z: 5.2 }, -Math.PI / 2, 1000),
    bjTable('bj2', 'ブラックジャック ¥10,000〜', { x: 18.6, z: 14.8 }, -Math.PI / 2, 10_000),
    pokerTable('pk1', 'ポーカー ¥1,000/2,000', { x: 27.4, z: 4.4 }, Math.PI / 2, [1000, 2000]),
    pokerTable('pk2', 'ポーカー ¥10,000/20,000', { x: 27.4, z: 10 }, Math.PI / 2, [10_000, 20_000]),
    pokerTable('pk3', 'ポーカー ¥100,000/200,000', { x: 27.4, z: 15.6 }, Math.PI / 2, [100_000, 200_000]),
    // 麻雀は東風戦・半荘戦 × レート 3 段階の 6 卓（オーナーの指示 2026-12-02）。手前の列が東風戦、奥の列が半荘戦。左から ¥1,000・¥10,000・¥100,000
    mahjongTable('mj1', '麻雀 東風戦 ¥1,000', { x: -25.2, z: 6.6 }, 'tonpu', 1000),
    mahjongTable('mj2', '麻雀 半荘戦 ¥1,000', { x: -25.2, z: 13.4 }, 'hanchan', 1000),
    mahjongTable('mj3', '麻雀 東風戦 ¥10,000', { x: -21, z: 6.6 }, 'tonpu', 10_000),
    mahjongTable('mj4', '麻雀 半荘戦 ¥10,000', { x: -21, z: 13.4 }, 'hanchan', 10_000),
    mahjongTable('mj5', '麻雀 東風戦 ¥100,000', { x: -16.8, z: 6.6 }, 'tonpu', 100_000),
    mahjongTable('mj6', '麻雀 半荘戦 ¥100,000', { x: -16.8, z: 13.4 }, 'hanchan', 100_000),
    // チンチロ 3 卓（オーナーの指示 2026-12-08: 最低の賭け金 ¥1,000・¥10,000・¥100,000）。入口から見て左から
    chinchiroTable('ch1', 'チンチロ ¥1,000〜', { x: 19, z: 27.6 }, 1000),
    chinchiroTable('ch2', 'チンチロ ¥10,000〜', { x: 23, z: 28.2 }, 10_000),
    chinchiroTable('ch3', 'チンチロ ¥100,000〜', { x: 27, z: 27.6 }, 100_000),
    // スロット 3 機種 × 3 台（オーナーの指示 2026-12-02）。入口に近い列から STANDARD・PREMIUM・HIGH ROLLER
    ...(['standard', 'premium', 'high_roller'] as const).flatMap((model, row) =>
      [21.4, 23, 24.6].map((x, i) =>
        slotTable(`sl${row * 3 + i + 1}`, `${model === 'standard' ? 'STANDARD' : model === 'premium' ? 'PREMIUM' : 'HIGH ROLLER'} ${i + 1}番台`, { x, z: -4.3 - row * 2.5 }, model),
      ),
    ),
  ];
  const npcs: UgNpcDef[] = [
    { id: 'bartender', role: 'bartender', name: 'バーテンダー', pos: { x: 0, z: 10 }, yaw: Math.PI },
    { id: 'merchant', role: 'merchant', name: '商人', pos: market.merchant, yaw: Math.PI },
    ...tables
      .filter((t) => t.dealer)
      .map((t): UgNpcDef => ({ id: `dealer:${t.id}`, role: 'dealer', name: 'ディーラー', pos: t.dealer!, yaw: yawTo(t.dealer!, t.pos), tableId: t.id })),
  ];
  // ぶつかる物: カウンター・台・柱・休憩所のソファ・闇取引所の棚
  const obstacles: UgRect[] = [
    bar.counter,
    market.counter,
    ...tables.map((t) => tableRect(t)),
    // ホールの柱
    ...[
      [-6.5, 4],
      [6.5, 4],
      [-6.5, 16],
      [6.5, 16],
    ].map(([x, z]) => ({ x0: x! - 0.35, z0: z! - 0.35, x1: x! + 0.35, z1: z! + 0.35 })),
    // 休憩所のソファ（L 字）と低いテーブル
    { x0: 4, z0: -5.6, x1: 9.6, z1: -4.7 },
    { x0: 8.7, z0: -5.6, x1: 9.6, z1: -1.2 },
    { x0: 5.6, z0: -3.9, x1: 7.6, z1: -2.6 },
    // 闇取引所の両側の棚
    { x0: -7, z0: 29, x1: -6.2, z1: 35 },
    { x0: 6.2, z0: 29, x1: 7, z1: 35 },
  ];
  // スロットコーナーの奥の壁の、ジャックポットの大きな表示
  const slots = { board: { x: 23, z: -10.4, y: 3.08, w: 6.4, h: 1.2 } };
  return { floors, elevator, bar, market, tables, npcs, obstacles, slots };
})();

/** 台のぶつかる箱（台の向きに合わせる。向きは 90° 単位） */
export function tableRect(t: Pick<UgTableDef, 'pos' | 'yaw' | 'w' | 'd'>): UgRect {
  const side = Math.abs(Math.sin(t.yaw)) > 0.5;
  const hw = (side ? t.d : t.w) / 2;
  const hd = (side ? t.w : t.d) / 2;
  return { x0: t.pos.x - hw, z0: t.pos.z - hd, x1: t.pos.x + hw, z1: t.pos.z + hd };
}

export function ugTable(id: string): UgTableDef | undefined {
  return UG_MAP.tables.find((t) => t.id === id);
}

const inside = (p: Vec2, r: UgRect, pad = 0) => p.x > r.x0 - pad && p.x < r.x1 + pad && p.z > r.z0 - pad && p.z < r.z1 + pad;

/** 床の上か（どれかの床の中） */
export function ugOnFloor(p: Vec2): boolean {
  return UG_MAP.floors.some((f) => p.x >= f.x0 && p.x <= f.x1 && p.z >= f.z0 && p.z <= f.z1);
}

/** どの場所か（床が重なる所は先に書いた方） */
export function ugAreaAt(p: Vec2): UgArea | null {
  return UG_MAP.floors.find((f) => p.x >= f.x0 && p.x <= f.x1 && p.z >= f.z0 && p.z <= f.z1)?.area ?? null;
}

/**
 * 半径 radius の人が立てるか: 体の周りの 8 点と中心がすべて床の上で、ぶつかる物に重ならない
 * （床をつないだ所でも引っかからないように、床ごとに縮めずに床全体で確かめる）
 */
export function ugWalkable(p: Vec2, radius: number): boolean {
  if (!ugOnFloor(p)) return false;
  for (const [dx, dz] of [
    [radius, 0],
    [-radius, 0],
    [0, radius],
    [0, -radius],
    [radius * 0.71, radius * 0.71],
    [-radius * 0.71, radius * 0.71],
    [radius * 0.71, -radius * 0.71],
    [-radius * 0.71, -radius * 0.71],
  ]) {
    if (!ugOnFloor({ x: p.x + dx!, z: p.z + dz! })) return false;
  }
  return !UG_MAP.obstacles.some((o) => inside(p, o, radius));
}

/**
 * 歩けない所（台・椅子の位置にめり込んだ。ゲームの席を立った直後など）から、いちばん近い歩ける所へ出す（歩ければそのまま）。
 * 0.1m 刻みで 2m まで、16 方向を探す。見つからなければそのまま
 */
export function ugEscape(p: Vec2, radius: number): Vec2 {
  if (ugWalkable(p, radius)) return p;
  for (let r = 0.1; r <= 2.0001; r += 0.1) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const q = { x: p.x + Math.sin(a) * r, z: p.z + Math.cos(a) * r };
      if (ugWalkable(q, radius)) return q;
    }
  }
  return p;
}

/** ぶつかりを考えて動く（軸ごとに試して壁沿いに滑る。大きく動くときは細かく刻む） */
export function ugMove(from: Vec2, dx: number, dz: number, radius: number): Vec2 {
  const len = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(len / 0.1));
  let p = { x: from.x, z: from.z };
  for (let i = 0; i < steps; i++) {
    const tx = { x: p.x + dx / steps, z: p.z };
    if (ugWalkable(tx, radius)) p = tx;
    const tz = { x: p.x, z: p.z + dz / steps };
    if (ugWalkable(tz, radius)) p = tz;
  }
  return p;
}

/** 壁（床の縁のうち、外が床でない所）。描画用。n は床の内側を向く向き */
export interface UgWall {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  nx: number;
  nz: number;
  /** 天井の高さ（その床の） */
  h: number;
}

/** 床の縁から壁を作る（0.1m 刻みで外側が床かどうかを見て、続いている所を 1 枚の壁にまとめる） */
export function ugWalls(): UgWall[] {
  const out: UgWall[] = [];
  const STEP = 0.1;
  for (const f of UG_MAP.floors) {
    const edges: { a: Vec2; b: Vec2; out: Vec2 }[] = [
      { a: { x: f.x0, z: f.z0 }, b: { x: f.x1, z: f.z0 }, out: { x: 0, z: -1 } },
      { a: { x: f.x0, z: f.z1 }, b: { x: f.x1, z: f.z1 }, out: { x: 0, z: 1 } },
      { a: { x: f.x0, z: f.z0 }, b: { x: f.x0, z: f.z1 }, out: { x: -1, z: 0 } },
      { a: { x: f.x1, z: f.z0 }, b: { x: f.x1, z: f.z1 }, out: { x: 1, z: 0 } },
    ];
    for (const e of edges) {
      const len = Math.hypot(e.b.x - e.a.x, e.b.z - e.a.z);
      const n = Math.round(len / STEP);
      let run: number | null = null;
      const flush = (end: number) => {
        if (run === null) return;
        const t0 = run / n;
        const t1 = end / n;
        out.push({
          x0: e.a.x + (e.b.x - e.a.x) * t0,
          z0: e.a.z + (e.b.z - e.a.z) * t0,
          x1: e.a.x + (e.b.x - e.a.x) * t1,
          z1: e.a.z + (e.b.z - e.a.z) * t1,
          nx: -e.out.x,
          nz: -e.out.z,
          h: f.h,
        });
        run = null;
      };
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const p = { x: e.a.x + (e.b.x - e.a.x) * t + e.out.x * 0.05, z: e.a.z + (e.b.z - e.a.z) * t + e.out.z * 0.05 };
        // 外側が床でなく、内側（床の中）は床 → 壁
        const wall = !ugOnFloor(p);
        if (wall && run === null) run = i;
        if (!wall) flush(i);
      }
      flush(n);
    }
  }
  return out;
}
