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
//
// 地下 2 階（統合カジノの計画 docs/GRAND_CASINO_PLAN.md。オーナーの回答 2026-12-11）:
//   闇取引所の東の棚の一部が「棚に見える扉」の隠しエレベーター。資産の条件を満たす人だけ乗れる（サーバーが確かめて位置を移す）
//   地下 2 階は同じ地図の、地下 1 階と重ならない所（z を UG_B2_Z ずらす）。歩いてはつながっていない（行き来はエレベーターだけ）
//   南: エレベーターホール → 北へ高級カジノ「JIRO GRAND CASINO」→ 北の壁の扉の奥に VIP HIGH ROLLER（扉もサーバーが確かめて位置を移す）
//   VIP（統合カジノ G9）: 西にラウンジ（ソファ・シャンパンのバー・ウェイター）、中央から東に専用の台（ルーレット・BJ・ポーカー）と専属ディーラー

import type { Vec2 } from '../types';
import type { SlotModelId } from './slot';

export interface UgRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export type UgArea = 'lobby' | 'lounge' | 'hall' | 'casino' | 'mahjong' | 'market' | 'corridor' | 'slots' | 'chinchiro' | 'grand' | 'vip';

/** 歩ける床（部屋と通路）。重なっていてよい（つながっている所は重ねる） */
export interface UgFloor extends UgRect {
  id: string;
  area: UgArea;
  /** 天井の高さ（描画用） */
  h: number;
  /** 地下何階か（なければ 1） */
  level?: UgLevel;
  /** false: 見えるが歩けない床（エレベーターのかご。壁は作らず、開いた扉の奥に見える） */
  walk?: false;
}

/** 地下何階か */
export type UgLevel = 1 | 2;

/** 地下 2 階の床は、地下 1 階から z をこれだけずらした所に置く（地下 1 階は z −11〜37） */
export const UG_B2_Z = 100;

/** 階を移る扉（隠しエレベーター・VIP の扉）。乗る・入ると、サーバーが条件を確かめてから位置を移す */
export type UgGateId = 'liftB1' | 'liftB2' | 'vipIn' | 'vipOut';

export interface UgGateDef {
  id: UgGateId;
  /** 近づいたときに出す名前 */
  name: string;
  /** 扉（操作する所。ぶつかる箱の床の形） */
  door: UgRect;
  /** 扉の高さ（狙う箱） */
  doorH: number;
  /** 扉の縁からどこまで近づけば操作できるか（サーバーは少し甘く見る） */
  reach: number;
  /** 出る所と向き */
  to: Vec2;
  yaw: number;
  /** 条件: grand = 高級カジノ（総資産）、vip = VIP（総資産と 1 日ごとの入場料）、null = なし */
  need: 'grand' | 'vip' | null;
  level: UgLevel;
}

export type UgGame = 'blackjack' | 'holdem' | 'mahjong' | 'slot' | 'chinchiro' | 'roulette' | 'baccarat' | 'sicbo' | 'craps' | 'pitfall' | 'selection' | 'nimzero';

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
  /** ブラックジャック・チンチロ・ルーレット・バカラ: 最低賭け金（ルーレットは内側の合計・外側の 1 か所の最低。バカラはプレイヤー・バンカーの最低。タイはその 1/10） */
  minBet?: number;
  /** ポーカー（テキサスホールデム）: ブラインド */
  blinds?: [number, number];
  /** 麻雀: 東風戦か半荘戦 */
  length?: 'tonpu' | 'hanchan';
  /** 麻雀: レート（1,000 点あたりの円。預かり金はその 100 倍。オーナーの指示 2026-12-02: 卓ごとに固定） */
  mjRate?: number;
  /** スロット: 機種 */
  slotModel?: SlotModelId;
  /** 専属ディーラー（VIP の台。統合カジノ G9 2026-12-15。オーナーの決定: 名前つき・座ると会社名で挨拶・大きく勝つと拍手。決まりは変えない） */
  host?: UgHost;
  /** スロット: 1 コインの円（統合カジノ G4: 地下 2 階の高額台は ¥10,000。ないときは ¥100） */
  coinYen?: number;
}

export type VipGuestKind = 'tycoon' | 'socialite' | 'investor' | 'executive' | 'detective' | 'broker' | 'demon';

export interface UgNpcDef {
  id: string;
  /** concierge: 高級カジノの VIP の受付（立っているだけ）。waiter: VIP のラウンジのウェイター（統合カジノ G9。座った人にシャンパンを運ぶ） */
  role: 'bartender' | 'merchant' | 'dealer' | 'concierge' | 'waiter' | 'guest';
  /** VIP の客の種類（統合修正 v2.0 VIP-004。富豪・社交界の婦人・投資家・実業家・探偵〔客に紛れている〕・闇商人・緑色の魔人〔ローブ姿。VIP-005〕） */
  guest?: VipGuestKind;
  /** 立ち話をしている（向かい合って話す動き） */
  chat?: boolean;
  name: string;
  pos: Vec2;
  yaw: number;
  /** ディーラーなら受け持つ台 */
  tableId?: string;
}

const yawTo = (from: Vec2, to: Vec2) => Math.atan2(to.x - from.x, to.z - from.z);

/** 緑色の魔人の立つ所（VIP の部屋の北東の角） */
const DEMON_AT = (V: number): Vec2 => ({ x: 10.2, z: V + 12.9 });

/** VIP の客の位置（V は VIP の部屋の南の壁の z） */
function vipGuests(V: number): UgNpcDef[] {
  const tycoon = { x: 0.4, z: V + 11.6 };
  const socialite = { x: 1.2, z: V + 12.3 };
  const investor = { x: 3.4, z: V + 2.8 };
  const executive = { x: -5.6, z: V + 3.4 };
  return [
    { id: 'vipTycoon', role: 'guest', guest: 'tycoon', name: '富豪', pos: tycoon, yaw: yawTo(tycoon, socialite), chat: true },
    { id: 'vipSocialite', role: 'guest', guest: 'socialite', name: '社交界の婦人', pos: socialite, yaw: yawTo(socialite, tycoon), chat: true },
    // ルーレットの台を眺める
    { id: 'vipInvestor', role: 'guest', guest: 'investor', name: '投資家', pos: investor, yaw: yawTo(investor, { x: 6.4, z: V + 4.2 }) },
    // ラウンジを眺める
    { id: 'vipExecutive', role: 'guest', guest: 'executive', name: '実業家', pos: executive, yaw: yawTo(executive, { x: -9.4, z: V + 6.5 }) },
    { id: 'vipDetective', role: 'guest', guest: 'detective', name: '紳士', pos: { x: -1.5, z: V + 12.9 }, yaw: Math.PI },
    { id: 'vipBroker', role: 'guest', guest: 'broker', name: '闇商人', pos: { x: 9.9, z: V + 1.5 }, yaw: -Math.PI / 2 },
    // 緑色の魔人（統合修正 v2.0 VIP-005・Q24）: 北東の角の鉢植えのそばに、ローブで顔を隠して立っている。話しかけると工作を引き受ける
    { id: 'vipDemon', role: 'guest', guest: 'demon', name: '緑色の魔人', pos: DEMON_AT(V), yaw: yawTo(DEMON_AT(V), { x: 6, z: V + 8.4 }) },
  ];
}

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

function slotTable(id: string, name: string, pos: Vec2, model: SlotModelId, o: { yaw?: number; coinYen?: number } = {}): UgTableDef {
  // スロット台（地下 1 階は前が +z を向く。椅子は台の前）。yaw は椅子から台の向き（π: 台の前は +z、π/2: 台の前は −x）
  const yaw = o.yaw ?? Math.PI;
  return { id, game: 'slot', name, pos, yaw, w: 0.8, d: 0.6, seats: [local(pos, yaw, 0, -0.85)], dealer: null, slotModel: model, ...(o.coinYen ? { coinYen: o.coinYen } : {}) };
}

/** 統合カジノ G4: 地下 2 階の高額スロットの 1 コイン（オーナーの決定 Q11） */
export const UG_GRAND_SLOT_COIN = 10_000;

function chinchiroTable(id: string, name: string, pos: Vec2, minBet: number): UgTableDef {
  // 畳の上の低い卓（座卓）。奥（+z）に親（ディーラー）、手前と左右に子の 4 席（座布団）。丼は卓の真ん中
  const yaw = 0;
  const seats = [local(pos, yaw, -1.25, -0.2), local(pos, yaw, -0.45, -0.95), local(pos, yaw, 0.45, -0.95), local(pos, yaw, 1.25, -0.2)];
  return { id, game: 'chinchiro', name, pos, yaw, w: 1.7, d: 1.0, seats, dealer: local(pos, yaw, 0, 0.95), minBet };
}

/** ルーレット台（統合カジノ G5）: ホイールの位置（台の中心からの左右 a。席から見て左の端）。ディーラーはその横・台の奥。描画と同じ値 */
export const UG_RL_WHEEL_A = -1.15;

function rouletteTable(id: string, name: string, pos: Vec2, yaw: number, minBet: number): UgTableDef {
  // 長い台: 席から見て左の端にホイール、残りに賭けの盤（0 がホイールの側）。ディーラーは奥（ホイールの横）、手前の長い辺に 4 席
  const seats = [-0.65, 0.05, 0.75, 1.45].map((a) => local(pos, yaw, a, -1.0));
  return { id, game: 'roulette', name, pos, yaw, w: 3.6, d: 1.3, seats, dealer: local(pos, yaw, UG_RL_WHEEL_A + 0.8, 0.95), minBet };
}

function baccaratTable(id: string, name: string, pos: Vec2, yaw: number, minBet: number): UgTableDef {
  // 半円の台（統合カジノ G6）: 平らな側の真ん中にディーラーとシュー、丸い側に 4 席。平らな側の角に罫線の電光掲示板
  const seats = [-1.25, -0.45, 0.45, 1.25].map((a, i) => local(pos, yaw, a, -1.0 - (i === 0 || i === 3 ? -0.25 : 0)));
  return { id, game: 'baccarat', name, pos, yaw, w: 2.8, d: 1.4, seats, dealer: local(pos, yaw, 0, 1.05), minBet };
}

/** シックボーの電動シェーカー（ガラスのドーム）の位置（統合カジノ G7。台の中心からの a・b。ディーラーの前の真ん中。描画と同じ値） */
export const UG_SB_SHAKER = { a: 0, b: 0.46 } as const;

function sicboTable(id: string, name: string, pos: Vec2, yaw: number, minBet: number): UgTableDef {
  // 長方形の台（統合カジノ G7）: 奥の長い辺の真ん中にディーラーと電動シェーカー、手前の長い辺に 4 席。賭けの盤は台いっぱい
  const seats = [-1.05, -0.35, 0.35, 1.05].map((a) => local(pos, yaw, a, -1.0));
  return { id, game: 'sicbo', name, pos, yaw, w: 3.0, d: 1.4, seats, dealer: local(pos, yaw, 0, 1.05), minBet };
}

/** クラップスの台（統合カジノ G8）: 楕円の桶の形。長さ w（席の並ぶ向き）・奥行き d。サイコロは席から台の反対の端の壁へ投げる。描画と同じ値 */
export const UG_CR_TABLE = { w: 3.6, d: 1.5 } as const;

function crapsTable(id: string, name: string, pos: Vec2, yaw: number, minBet: number): UgTableDef {
  // 長い桶の形の台（統合カジノ G8）: 手前の長い辺に 4 席（左の 2 席は右の端へ、右の 2 席は左の端へ投げる）、奥の長い辺の真ん中にディーラー（スティックマン）
  const seats = [-1.3, -0.45, 0.45, 1.3].map((a) => local(pos, yaw, a, -1.05));
  return { id, game: 'craps', name, pos, yaw, w: UG_CR_TABLE.w, d: UG_CR_TABLE.d, seats, dealer: local(pos, yaw, 0, 1.1), minBet };
}

/** ピットフォールの台（2026-12-15）: 岩の台（上に横 8・縦 10 の石の盤）。描画と同じ値 */
export const UG_PF_TABLE = { w: 1.7, d: 1.7 } as const;

export function pitfallTable(id: string, name: string, pos: Vec2, minBet: number): UgTableDef {
  // 向かい合わせの 2 席（南と北）。ディーラーはいない（2 人の勝負）。yaw は東の壁（洞窟の門）の向き
  const yaw = Math.PI / 2;
  const seats = [local(pos, yaw, -1.25, 0), local(pos, yaw, 1.25, 0)];
  return { id, game: 'pitfall', name, pos, yaw, w: UG_PF_TABLE.w, d: UG_PF_TABLE.d, seats, dealer: null, minBet };
}

/** SELECTION POKER の台（2026-12-22）: 大きな楕円の台。描画と同じ値 */
export const UG_SP_TABLE = { w: 3.4, d: 1.7 } as const;

function selectionTable(id: string, name: string, pos: Vec2, yaw: number, ante: number): UgTableDef {
  // 楕円の台: 奥の長い辺の真ん中にディーラー、ほかの 3 辺に 6 席（左の端から反時計回り）。minBet は参加費
  const seats = [
    local(pos, yaw, -2.1, 0.25),
    local(pos, yaw, -1.45, -1.2),
    local(pos, yaw, -0.5, -1.35),
    local(pos, yaw, 0.5, -1.35),
    local(pos, yaw, 1.45, -1.2),
    local(pos, yaw, 2.1, 0.25),
  ];
  return { id, game: 'selection', name, pos, yaw, w: UG_SP_TABLE.w, d: UG_SP_TABLE.d, seats, dealer: local(pos, yaw, 0, 1.25), minBet: ante };
}

/** ニム零式の台（2026-12-23）: 黒い八角形の台（まん中に合計を出す柱）。描画と同じ値 */
export const UG_NZ_TABLE = { w: 2.0, d: 2.0 } as const;

function nimTable(id: string, name: string, pos: Vec2, ante: number): UgTableDef {
  // 四方に 1 人ずつの 4 席。隣の番号は、座っている人から見て左の席（上から見て時計回り）。ディーラーはいない（まん中の柱が合計を出す）。minBet は参加費
  const seats = [local(pos, 0, 0, -1.4), local(pos, 0, -1.4, 0), local(pos, 0, 0, 1.4), local(pos, 0, 1.4, 0)];
  return { id, game: 'nimzero', name, pos, yaw: 0, w: UG_NZ_TABLE.w, d: UG_NZ_TABLE.d, seats, dealer: null, minBet: ante };
}

/** バカラの罫線の電光掲示板の位置（統合カジノ G6。台の中心からの a・b。台の平らな側〔ディーラーの側〕の角に立てる。描画と同じ値） */
export const UG_BC_BOARD = { a: 1.15, b: 0.48 } as const;

function mahjongTable(id: string, name: string, pos: Vec2, length: 'tonpu' | 'hanchan', mjRate: number): UgTableDef {
  // 正方形の全自動卓。東南西北の 4 席（席の順は反時計回り）
  const seats = [local(pos, 0, 0, -0.95), local(pos, 0, 0.95, 0), local(pos, 0, 0, 0.95), local(pos, 0, -0.95, 0)];
  return { id, game: 'mahjong', name, pos, yaw: 0, w: 1.05, d: 1.05, seats, dealer: null, length, mjRate };
}

/** VIP の台の専属ディーラー（統合カジノ G9） */
export interface UgHost {
  /** 名前（頭の上・挨拶に出す） */
  name: string;
  /** 見た目（女性の体つき・髪） */
  female: boolean;
}

/**
 * VIP のラウンジのソファ・ひじ掛け椅子の席（統合カジノ G9。オーナーの決定: 座ってくつろぐ＋無料の酒）。
 * 座るとサーバーが席へ位置を移し、立つと stand へ出す。ウェイターは route をたどってシャンパンを運ぶ（端末の演出。お金は動かない）
 */
export interface UgLoungeSeat {
  /** 座る所（腰の位置）と向き（体の正面） */
  x: number;
  z: number;
  yaw: number;
  /** 立った時に出る所（歩ける所） */
  stand: Vec2;
  /** ウェイターの道（待つ所から、席の前でグラスを渡す所まで。最後の点が渡す所） */
  route: Vec2[];
}

/** 隠しエレベーターの扉（闇取引所の東の棚のまん中。棚 x 6.2〜7 のうち z 31.05〜32.95） */
const HIDDEN = { x0: 6.2, z0: 31.05, x1: 7, z1: 32.95 };
const B2 = UG_B2_Z;
/** VIP の部屋の南の壁（入口の扉のある所） */
const V = B2 + 29;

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
    // 隠しエレベーターのかご（闇取引所の東の壁の奥。棚の扉が開くと見える。歩けない）
    { id: 'liftB1Car', area: 'market', x0: 7, z0: HIDDEN.z0 + 0.1, x1: 8.7, z1: HIDDEN.z1 - 0.1, h: 2.5, walk: false },
    // ── 地下 2 階 ──
    // エレベーターホール（着く所）。北で高級カジノにつながる
    { id: 'b2Hall', area: 'grand', x0: -4, z0: B2 + 0, x1: 4, z1: B2 + 6, h: 3.8, level: 2 },
    // 高級カジノ（30m × 22m・天井 6m）
    { id: 'grand', area: 'grand', x0: -15, z0: B2 + 5.5, x1: 15, z1: B2 + 27.5, h: 6, level: 2 },
    // VIP HIGH ROLLER（24m × 14m。高級カジノとは壁で分かれ、扉で行き来する。統合カジノ G9 で 16m × 10m から広げた〔オーナーの決定 2026-12-15〕）
    { id: 'vip', area: 'vip', x0: -12, z0: V, x1: 12, z1: V + 14, h: 4.5, level: 2 },
    // 地下 2 階のエレベーターのかご（ホールの南の壁の奥。歩けない。幅は扉の枠に合わせる）
    { id: 'liftB2Car', area: 'grand', x0: -0.62, z0: B2 - 1.6, x1: 0.62, z1: B2, h: 2.5, level: 2, walk: false },
    // VIP の扉の奥の短い通路（両側の扉が開くと見える。歩けない。行き来は扉の操作でサーバーが位置を移す）
    { id: 'vipPass', area: 'vip', x0: -1.1, z0: B2 + 27.5, x1: 1.1, z1: B2 + 29, h: 3.0, level: 2, walk: false },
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
    /** カウンターの厚み（この内側が、バーテンダーの歩ける通路） */
    counterT: 0.55,
    /** 島の中央の酒棚（床から人の背より高い箱。瓶は四方に 0.12 張り出す） */
    shelf: { x0: -0.8, z0: 8.9, x1: 0.8, z1: 11.1 } as UgRect,
    center: { x: 0, z: 10 } as Vec2,
    /** バーテンダーの立つ所: 酒棚の前、手前のカウンターの内側（エレベーターから来る人の正面） */
    bartender: { x: 0, z: 8.38 } as Vec2,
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
    // ── 地下 2 階: 高級カジノの高額テーブル（統合カジノ G4 2026-12-11。オーナーの決定 Q11: 決まり・確率は地下 1 階と同じ） ──
    // 西の列に BJ 2 台とポーカー 1 卓（入口に近い方から）。ディーラーはどれも西の壁を背に、中央の通路を向く（ポーカーの向きはオーナーの指示 2026-12-23）
    bjTable('gbj1', 'ブラックジャック ¥100,000〜', { x: -11.5, z: B2 + 9.5 }, -Math.PI / 2, 100_000),
    bjTable('gbj2', 'ブラックジャック ¥1,000,000〜', { x: -11.5, z: B2 + 16.5 }, -Math.PI / 2, 1_000_000),
    pokerTable('gpk1', 'ポーカー ¥1,000,000/2,000,000', { x: -11.5, z: B2 + 23 }, -Math.PI / 2, [1_000_000, 2_000_000]),
    // 中央の手前の西にルーレット 1 台（統合カジノ G5 2026-12-11。オーナーの決定: 1 台・最低 ¥1,000,000・手前の西）。
    // ディーラーは西（BJ の側）、席は東（赤い通路の側）。ホイールは北の端（席から見て左）
    rouletteTable('grl1', 'ルーレット ¥1,000,000〜', { x: -4.5, z: B2 + 9.5 }, -Math.PI / 2, 1_000_000),
    // 中央の手前の東にバカラ 1 台（統合カジノ G6 2026-12-11。オーナーの決定: 1 台・最低 ¥1,000,000・手前の東〔ルーレットの向かい〕）。
    // ディーラーは東（スロットの側）、席は西（赤い通路の側）
    baccaratTable('gbc1', 'バカラ ¥1,000,000〜', { x: 4.5, z: B2 + 9.5 }, Math.PI / 2, 1_000_000),
    // 中央の 2 段目の西にシックボー 1 台（統合カジノ G7 2026-12-15。オーナーの決定: 1 台・4 席・どの賭けも 1 か所 ¥1,000,000 から・2 段目の西〔ルーレットの奥〕）。
    // ディーラーは西（BJ の側）、席は東（赤い通路の側）。2 段目の東はクラップス（G8）のために空けておく
    sicboTable('gsb1', 'シックボー ¥1,000,000〜', { x: -4.5, z: B2 + 16.5 }, -Math.PI / 2, 1_000_000),
    // 中央の 2 段目の東にクラップス 1 台（統合カジノ G8 2026-12-15。オーナーの決定: 1 台・4 席・どの賭けも 1 か所 ¥1,000,000 から・2 段目の東〔シックボーの向かい〕）。
    // ディーラーは東（スロットの側）、席は西（赤い通路の側）
    crapsTable('gcr1', 'クラップス ¥1,000,000〜', { x: 4.5, z: B2 + 16.5 }, Math.PI / 2, 1_000_000),
    // 東の壁ぞいの中段（スロットの南）にピットフォール 1 台（2026-12-15。オーナーの決定: 2 人の勝負・同じ額を賭ける・最低 ¥100,000・洞窟風）
    pitfallTable('gpf1', 'ピットフォール ¥100,000〜', { x: 11.5, z: B2 + 16.5 }, 100_000),
    // 中央の 3 段目の西（ポーカーの隣）に SELECTION POKER 1 台（2026-12-22。オーナーの指示書: 2〜6 人の対人戦・参加費 ¥10,000,000）。
    // ディーラーは西で中央の通路を向き、席は東（赤い通路の側。オーナーの指示 2026-12-23。手前のルーレット・シックボーと同じ向き）
    selectionTable('gsp1', 'SELECTION POKER 参加費 ¥10,000,000', { x: -4.5, z: B2 + 23 }, -Math.PI / 2, 10_000_000),
    // 中央の 3 段目の東（SELECTION POKER の向かい）にニム零式 1 台（2026-12-23。オーナーの設計書: 4 人固定・3 ラウンド・参加費 ¥10,000,000）
    nimTable('gnz1', 'ニム零式 参加費 ¥10,000,000', { x: 4.5, z: B2 + 23 }, 10_000_000),
    // 東の壁ぞいに高額スロット 3 機種 × 1 台（1 コイン ¥10,000。オーナーの決定 2026-12-11）。台の前は西（中央）を向く
    ...(['standard', 'premium', 'high_roller'] as const).map((model, i) =>
      slotTable(`gsl${i + 1}`, `GRAND ${model === 'standard' ? 'STANDARD' : model === 'premium' ? 'PREMIUM' : 'HIGH ROLLER'}`, { x: 14.45, z: B2 + 8.4 + i * 1.6 }, model, { yaw: Math.PI / 2, coinYen: UG_GRAND_SLOT_COIN }),
    ),
    // ── VIP HIGH ROLLER の専用の台（統合カジノ G9 2026-12-15。オーナーの決定: BJ・ルーレットは最低 ¥1億、ポーカーはブラインド ¥5,000万/1億。
    // 決まり・確率は地下 2 階と同じ。ほかの台は後で決める〔西の奥に敷物だけ〕）。台ごとに名前のある専属ディーラー ──
    // 東の列（ディーラーは東の酒の壁を背に、席は西〔中央の通路の側〕）: 手前にルーレット（ホイールは入口の側）、奥に BJ
    { ...rouletteTable('vrl1', 'VIP ルーレット ¥100,000,000〜', { x: 6.4, z: V + 4.2 }, Math.PI / 2, 100_000_000), host: { name: 'ルカ', female: false } },
    { ...bjTable('vbj1', 'VIP ブラックジャック ¥100,000,000〜', { x: 6.4, z: V + 10.4 }, Math.PI / 2, 100_000_000), host: { name: 'エレナ', female: true } },
    // 西の列（ディーラーはラウンジの側を背に、席は東）: ポーカー
    { ...pokerTable('vpk1', 'VIP ポーカー ¥50,000,000/100,000,000', { x: -3.6, z: V + 6.6 }, -Math.PI / 2, [50_000_000, 100_000_000]), host: { name: 'ヴィクター', female: false } },
  ];
  // 地下 2 階: 高級カジノのバー（北東の角）と VIP の扉
  const grand = {
    /** バーのカウンター（北の壁ぞい） */
    bar: { x0: 8.6, z0: B2 + 24.6, x1: 14.2, z1: B2 + 25.8 } as UgRect,
    /** 大型モニター（北の壁の西。大当たりの知らせを出す所） */
    monitor: { x: -8, z: B2 + 27.45, y: 3.7, w: 8, h: 2.3 },
    /** 高額スロットのジャックポットの表示（東の壁。台の上。統合カジノ G4） */
    slotBoard: { x: 14.95, z: B2 + 10, y: 3.05, w: 4.4, h: 0.82 },
    /** これから台を置く所（オーナーの決定 2026-12-11 の配置: 中央の 2 列 × 3 段と東の中段。手前の西は G5 のルーレット、手前の東は G6 のバカラ、2 段目の西は G7 のシックボー、2 段目の東は G8 のクラップス、東の中段はピットフォール〔2026-12-15〕、3 段目の西は SELECTION POKER、3 段目の東はニム零式〔2026-12-23〕）。もう空きはない */
    spots: [] as Vec2[],
    /** 鉢植え（四隅の 2 つと VIP の扉の両わき。よけて歩く） */
    plants: [
      { x: -14.3, z: B2 + 6.3 },
      { x: 14.3, z: B2 + 6.3 },
      { x: -14.3, z: B2 + 26.8 },
      { x: -5.4, z: B2 + 26.9 },
      { x: 5.4, z: B2 + 26.9 },
    ] as Vec2[],
    /** VIP の扉（北の壁のまん中）と、VIP の中の扉（VIP の南の壁） */
    vipDoor: { x0: -1.1, z0: B2 + 27.3, x1: 1.1, z1: B2 + 27.5 } as UgRect,
    vipDoorIn: { x0: -1.1, z0: B2 + 29, x1: 1.1, z1: B2 + 29.2 } as UgRect,
    /** シャンデリア（中央の通路の上） */
    chandeliers: [
      { x: 0, z: B2 + 10.5 },
      { x: 0, z: B2 + 16.5 },
      { x: 0, z: B2 + 22.5 },
    ] as Vec2[],
    /** 柱 */
    pillars: [
      { x: -7.5, z: B2 + 12 },
      { x: 7.5, z: B2 + 12 },
      { x: -7.5, z: B2 + 21 },
      { x: 7.5, z: B2 + 21 },
    ] as Vec2[],
  };
  // VIP HIGH ROLLER（統合カジノ G9 で 24m × 14m に広げた）: 西にラウンジ（ソファ・ひじ掛け椅子・シャンパンのバー）、中央から東に台
  const lounge = (x: number, z: number, yaw: number, stand: Vec2, route: Vec2[]): UgLoungeSeat => ({ x, z, yaw, stand, route });
  /** ウェイターの待つ所（シャンパンのバーの東の端）と、ラウンジの北の通り道 */
  const wHome = { x: -8.3, z: V + 12.9 };
  const wTop = { x: -8.3, z: V + 11.0 };
  const wWest = { x: -10.6, z: V + 11.0 };
  const vip = {
    /** ソファ（ボルドーの革）: 西の壁ぞいの長いソファ（背は西）と、南の 2 人がけ（背は南） */
    sofas: [
      { x0: -11.95, z0: V + 4.2, x1: -11.05, z1: V + 10.0 },
      { x0: -10.9, z0: V + 3.0, x1: -8.3, z1: V + 3.9 },
    ] as UgRect[],
    /** ひじ掛け椅子 2 脚（東の側。背は東、ソファの方を向く） */
    armchairs: [
      { x0: -7.95, z0: V + 5.25, x1: -7.15, z1: V + 6.05 },
      { x0: -7.95, z0: V + 7.75, x1: -7.15, z1: V + 8.55 },
    ] as UgRect[],
    /** 黒い大理石の低いテーブル（ソファと椅子の間） */
    table: { x0: -10.2, z0: V + 5.2, x1: -8.7, z1: V + 8.6 } as UgRect,
    /** シャンパンのバー（北西の角）: カウンターと、北の壁の棚 */
    bar: { x0: -11.9, z0: V + 12.5, x1: -8.7, z1: V + 13.3 } as UgRect,
    barShelf: { x0: -11.9, z0: V + 13.55, x1: -8.7, z1: V + 14 } as UgRect,
    /** 東の壁の酒の棚（台のディーラーの背中の側） */
    shelf: { x0: 11.35, z0: V + 2.4, x1: 11.95, z1: V + 12 } as UgRect,
    /** ラウンジの席（7 つ）。0〜2: 西のソファ（南から）、3〜4: 南の 2 人がけ、5〜6: ひじ掛け椅子 */
    lounge: [
      ...[5.2, 7.1, 9.0].map((dz) => lounge(-11.45, V + dz, Math.PI / 2, { x: -10.62, z: V + dz }, [wHome, wTop, wWest, { x: -10.62, z: V + dz }])),
      ...[-10.25, -8.95].map((x) => lounge(x, V + 3.5, 0, { x, z: V + 4.5 }, [wHome, wTop, wWest, { x: -10.62, z: V + 4.5 }, { x, z: V + 4.5 }])),
      ...[5.65, 8.15].map((dz) => lounge(-7.65, V + dz, -Math.PI / 2, { x: -8.32, z: V + dz }, [wHome, wTop, { x: -8.32, z: V + dz }])),
    ] as UgLoungeSeat[],
    /** ウェイター（シャンパンを運ぶ。立っている所と向き） */
    waiter: { home: wHome, yaw: Math.PI },
    /** これから台を置く所（オーナーの決定 2026-12-15: ほかの台は後で決める。敷物だけ先に敷く） */
    spots: [{ x: -3.6, z: V + 11.7 }] as Vec2[],
    /** 鉢植え（よけて歩く）: ラウンジと台の間・入口の両わき・東の角 */
    plants: [
      { x: -5.6, z: V + 0.7 },
      { x: -5.6, z: V + 13.3 },
      { x: -2.1, z: V + 0.55 },
      { x: 2.1, z: V + 0.55 },
      { x: 11.4, z: V + 0.7 },
      { x: 11.4, z: V + 13.3 },
    ] as Vec2[],
    /** シャンデリア: 中央の大きな 1 つと、ラウンジ・台の上の小さな 2 つ */
    chandeliers: [
      { x: 0, z: V + 7, s: 1.0 },
      { x: -9.4, z: V + 7, s: 0.62 },
      { x: 6.4, z: V + 7.3, s: 0.62 },
    ] as { x: number; z: number; s: number }[],
  };
  const gates: UgGateDef[] = [
    { id: 'liftB1', name: '隠しエレベーター', door: { x0: HIDDEN.x0 - 0.1, z0: HIDDEN.z0, x1: HIDDEN.x1, z1: HIDDEN.z1 }, doorH: 2.3, reach: 1.2, to: { x: 0, z: B2 + 1.4 }, yaw: 0, need: 'grand', level: 1 },
    { id: 'liftB2', name: 'エレベーター（地下1階 闇取引所へ）', door: { x0: -0.85, z0: B2 - 0.15, x1: 0.85, z1: B2 + 0.1 }, doorH: 2.2, reach: 1.4, to: { x: 5.3, z: (HIDDEN.z0 + HIDDEN.z1) / 2 }, yaw: -Math.PI / 2, need: null, level: 2 },
    { id: 'vipIn', name: 'VIP HIGH ROLLER', door: grand.vipDoor, doorH: 2.6, reach: 1.4, to: { x: 0, z: B2 + 30.3 }, yaw: 0, need: 'vip', level: 2 },
    { id: 'vipOut', name: '高級カジノへ', door: grand.vipDoorIn, doorH: 2.6, reach: 1.4, to: { x: 0, z: B2 + 26.2 }, yaw: Math.PI, need: null, level: 2 },
  ];
  const npcs: UgNpcDef[] = [
    { id: 'bartender', role: 'bartender', name: 'バーテンダー', pos: bar.bartender, yaw: Math.PI },
    { id: 'merchant', role: 'merchant', name: '商人', pos: market.merchant, yaw: Math.PI },
    { id: 'grandBartender', role: 'bartender', name: 'バーテンダー', pos: { x: 11.4, z: B2 + 26.7 }, yaw: Math.PI },
    { id: 'concierge', role: 'concierge', name: 'VIP 受付', pos: { x: 2.7, z: B2 + 26.7 }, yaw: Math.PI },
    { id: 'vipWaiter', role: 'waiter', name: 'ウェイター', pos: vip.waiter.home, yaw: vip.waiter.yaw },
    // VIP の客（統合修正 v2.0 VIP-004）: 部屋のあちこちで社交する。北の中央で富豪と婦人が立ち話をし、探偵はそのそばの壁ぎわの紳士に紛れて聞き耳を立てる。
    // 投資家はルーレットを、実業家はラウンジを眺め、闇商人は南東の角にいる（台の席・ラウンジの席・ウェイターの道はふさがない）
    ...vipGuests(V),
    ...tables
      .filter((t) => t.dealer)
      .map((t): UgNpcDef => ({ id: `dealer:${t.id}`, role: 'dealer', name: t.host?.name ?? 'ディーラー', pos: t.dealer!, yaw: yawTo(t.dealer!, t.pos), tableId: t.id })),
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
    // 闇取引所の両側の棚（東の棚のまん中は隠しエレベーターの扉）
    { x0: -7, z0: 29, x1: -6.2, z1: 35 },
    { x0: 6.2, z0: 29, x1: 7, z1: 35 },
    // ── 地下 2 階 ──
    grand.bar,
    ...grand.pillars.map((p) => ({ x0: p.x - 0.45, z0: p.z - 0.45, x1: p.x + 0.45, z1: p.z + 0.45 })),
    ...grand.plants.map((p) => ({ x0: p.x - 0.32, z0: p.z - 0.32, x1: p.x + 0.32, z1: p.z + 0.32 })),
    // VIP の扉の両わきのベルベットのロープの柱
    { x0: -1.95, z0: B2 + 26.75, x1: -1.65, z1: B2 + 27.05 },
    { x0: 1.65, z0: B2 + 26.75, x1: 1.95, z1: B2 + 27.05 },
    ...vip.sofas,
    ...vip.armchairs,
    vip.table,
    vip.bar,
    vip.barShelf,
    vip.shelf,
    ...vip.plants.map((p) => ({ x0: p.x - 0.32, z0: p.z - 0.32, x1: p.x + 0.32, z1: p.z + 0.32 })),
  ];
  // スロットコーナーの奥の壁の、ジャックポットの大きな表示
  const slots = { board: { x: 23, z: -10.4, y: 3.08, w: 6.4, h: 1.2 } };
  return { floors, elevator, bar, market, tables, npcs, obstacles, slots, gates, grand, vip, hidden: HIDDEN };
})();

/** その場所が地下何階か（地下 2 階は z が UG_B2_Z の近くより北） */
export function ugLevelOf(p: Vec2): UgLevel {
  return p.z >= UG_B2_Z - 20 ? 2 : 1;
}

export function ugGate(id: string): UgGateDef | undefined {
  return UG_MAP.gates.find((g) => g.id === id);
}

/** 扉の縁までの水平の距離 */
export function ugGateDist(g: UgGateDef, p: Vec2): number {
  const dx = Math.max(g.door.x0 - p.x, 0, p.x - g.door.x1);
  const dz = Math.max(g.door.z0 - p.z, 0, p.z - g.door.z1);
  return Math.hypot(dx, dz);
}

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

/** 床の上か（どれかの歩ける床の中） */
export function ugOnFloor(p: Vec2): boolean {
  return UG_MAP.floors.some((f) => f.walk !== false && p.x >= f.x0 && p.x <= f.x1 && p.z >= f.z0 && p.z <= f.z1);
}

/** 壁を作らない所か（歩ける床と、エレベーターのかご） */
function ugInsideShell(p: Vec2): boolean {
  return UG_MAP.floors.some((f) => p.x >= f.x0 && p.x <= f.x1 && p.z >= f.z0 && p.z <= f.z1);
}

/** どの場所か（床が重なる所は先に書いた方） */
export function ugAreaAt(p: Vec2): UgArea | null {
  return UG_MAP.floors.find((f) => f.walk !== false && p.x >= f.x0 && p.x <= f.x1 && p.z >= f.z0 && p.z <= f.z1)?.area ?? null;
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
        // 外側が床（かごも含む）でなく、内側（床の中）は床 → 壁
        const wall = !ugInsideShell(p);
        if (wall && run === null) run = i;
        if (!wall) flush(i);
      }
      flush(n);
    }
  }
  return out;
}
