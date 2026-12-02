// 地下の麻雀の卓（地下の計画 2026-12-01。オーナーの判断: 人間 4 人・東風戦と半荘戦・ネット麻雀の標準のルール）。
//   ・25,000 点持ち 30,000 点返し（オカはトップへ）・ウマ 10-20・飛びあり（0 点未満で終了）
//   ・喰いタン・後付けあり・赤ドラ各 1 枚・裏ドラ・カンドラ・ダブロンなし（頭ハネ）・数え役満あり
//   ・一発・流し満貫あり。途中流局（九種九牌・四風連打・四家立直・四開槓・三家和）あり。喰い替えなし。パオ（大三元・大四喜）あり
//   ・親は和了かテンパイで連荘。誰も 30,000 点に届かなければ延長（東風は南入・半荘は西入。延長は誰かが 30,000 点以上になった局で終わり）。
//     オーラス（と延長）の親が和了・テンパイでトップかつ 30,000 点以上なら終わり（和了りやめ）。同点は起家に近い方が上。終局の供託はトップへ
//   ・1,000 点 = ¥1,000。参加のとき ¥100,000 を預かり、精算で差額を返す（地下のサーバーが会社のお金で動かす）
//   ・時間切れ（切れている人も）: 自分の番はツモ切り、鳴き・ロンは見送り
// 山はサーバーだけが持ち、混ぜるのは暗号の乱数。手牌は本人だけに送る

import { isKokushi13Wait, isWinShape, waitsOf } from './hand';
import { countsOf, doraFromIndicator, isTermOrHonor, KINDS, kindOf, newWall, sortTiles } from './tiles';
import { ceil100, scoreWin, type Meld, type WinResult } from './yaku';

export const MJ = {
  startPoints: 25_000,
  returnPoints: 30_000,
  /** ウマ（千点。1 位〜4 位） */
  uma: [20, 10, -10, -20],
  /** 1 点 = 1 円（1,000 点 = ¥1,000）。卓のレートの決まりの値（rate が 1,000 の卓） */
  yenPerPoint: 1,
  /** レートが 1,000（1,000 点 = ¥1,000）の卓の預かり金。預かり金はレートの 100 倍（mjDeposit） */
  deposit: 100_000,
  turnSec: 20,
  callSec: 8,
  resultSec: 10,
  /** 切れている人は待たずにすぐ自動で（秒） */
  awayActSec: 1,
} as const;

export type MjPhase = 'waiting' | 'turn' | 'call' | 'result' | 'ended';

export interface MjRiver {
  tile: number;
  /** リーチの宣言牌（横向き） */
  riichi: boolean;
  /** 鳴かれた */
  called: boolean;
}

export interface MjPlayer {
  pid: string;
  name: string;
  points: number;
  hand: number[];
  melds: Meld[];
  river: MjRiver[];
  riichi: boolean;
  doubleRiichi: boolean;
  ippatsu: boolean;
  /** リーチ後にロンを見送った（この局はロンできない） */
  riichiFuriten: boolean;
  /** この巡でロンを見送った（次の自分のツモまでロンできない） */
  tempFuriten: boolean;
  /** 喰い替えで捨てられない牌の種類（鳴いた直後） */
  kuikae: number[];
  /** パオ（責任払い）の相手と役 */
  pao: { seat: number; yaku: string } | null;
  awaySince: number | null;
  /** 席を立つと言った（対局の途中は自動で続ける） */
  leaving: boolean;
}

export type MjCall = 'ron' | 'pon' | 'kan' | 'chi' | 'pass';

export interface MjHandResult {
  kind: 'win' | 'draw' | 'abort';
  /** 和了の人（ロンが複数なら頭ハネの 1 人） */
  winners: { seat: number; tsumo: boolean; from: number | null; result: WinResult; hand: number[]; melds: Meld[]; winTile: number; points: number }[];
  /** 流局の理由（荒牌・九種九牌 など） */
  reason: string | null;
  /** テンパイの人（荒牌流局） */
  tenpai: number[];
  /** 点の動き（席ごと） */
  deltas: number[];
  doraIndicators: number[];
  uraIndicators: number[];
}

export interface MjTable {
  id: string;
  length: 'tonpu' | 'hanchan';
  /** レート: 1,000 点あたりの円（オーナーの指示 2026-12-02: 卓ごとに固定。前の保存にはないので 1,000） */
  rate?: number;
  phase: MjPhase;
  seats: (MjPlayer | null)[];
  /** 起家（最初の親）の席 */
  firstDealer: number;
  /** 場（0 東・1 南・2 西・3 北）と局（0〜3）・本場・供託 */
  round: number;
  hand: number;
  honba: number;
  riichiSticks: number;
  /** 山（サーバーだけ） */
  live: number[];
  dead: number[];
  doraIndicators: number[];
  uraIndicators: number[];
  kans: { seat: number }[];
  turn: number;
  /** 今の人がツモった牌（鳴いたあとは null） */
  drawn: number | null;
  /** 嶺上牌でツモった */
  rinshan: boolean;
  /** 最初の 1 巡（鳴きがない間）。ダブル立直・天和・地和・九種九牌・四風連打 */
  firstRound: boolean;
  /** 最初の 1 巡に打った牌の種類（四風連打） */
  firstDiscards: number[];
  /** 鳴き・ロンを待っている捨て牌 */
  pending: { seat: number; tile: number; kakan: boolean; riichi: boolean } | null;
  /** 鳴き・ロンの答え（席 → 答え） */
  responses: Record<number, { call: MjCall; tiles?: number[] }>;
  /** 鳴ける人と、できること */
  options: Record<number, MjCallOption>;
  deadline: number;
  /** 局の結果（画面に出す） */
  result: MjHandResult | null;
  /** 終局の順位と精算（円） */
  final: { seat: number; pid: string; name: string; points: number; rank: number; score: number; yen: number }[] | null;
  /** 延長（南入・西入）に入った */
  extended: boolean;
  /** 次の局（終局なら null） */
  nextHand: { round: number; hand: number } | null;
  game: number;
  log: string[];
}

export interface MjCallOption {
  ron: boolean;
  pon: boolean;
  kan: boolean;
  /** チーできる組み合わせ（手の牌 2 枚） */
  chi: number[][];
}

// ───────────────────────── 卓・席 ─────────────────────────

/** 卓のレート（1,000 点あたりの円） */
export function mjRate(t: Pick<MjTable, 'rate'>): number {
  return t.rate ?? 1000;
}

/** 卓の預かり金（レートの 100 倍。1,000 点 = ¥1,000 なら ¥100,000） */
export function mjDeposit(t: Pick<MjTable, 'rate'>): number {
  return mjRate(t) * 100;
}

export function mjNewTable(id: string, length: 'tonpu' | 'hanchan', rate = 1000): MjTable {
  return {
    id,
    length,
    rate,
    phase: 'waiting',
    seats: [null, null, null, null],
    firstDealer: 0,
    round: 0,
    hand: 0,
    honba: 0,
    riichiSticks: 0,
    live: [],
    dead: [],
    doraIndicators: [],
    uraIndicators: [],
    kans: [],
    turn: 0,
    drawn: null,
    rinshan: false,
    firstRound: true,
    firstDiscards: [],
    pending: null,
    responses: {},
    options: {},
    deadline: 0,
    result: null,
    final: null,
    extended: false,
    nextHand: null,
    game: 0,
    log: [],
  };
}

export function mjSeatOf(t: MjTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

/** 座れるか（預かり金を払ってから座らせる） */
export function mjSitProblem(t: MjTable, pid: string): string | null {
  if (mjSeatOf(t, pid) >= 0) return 'もう座っています';
  if (t.phase !== 'waiting') return '対局中です（終わるまで待ってください）';
  if (!t.seats.some((s) => s === null)) return '満席です（4人まで）';
  return null;
}

export function mjSit(t: MjTable, pid: string, name: string): number {
  const seat = t.seats.findIndex((s) => s === null);
  t.seats[seat] = newPlayer(pid, name);
  return seat;
}

function newPlayer(pid: string, name: string): MjPlayer {
  return { pid, name, points: MJ.startPoints, hand: [], melds: [], river: [], riichi: false, doubleRiichi: false, ippatsu: false, riichiFuriten: false, tempFuriten: false, kuikae: [], pao: null, awaySince: null, leaving: false };
}

/** 席を立つ。対局の前なら立って預かり金を返す（true）。対局中は自動で最後まで打つ（false） */
export function mjLeave(t: MjTable, pid: string): boolean {
  const i = mjSeatOf(t, pid);
  if (i < 0) return true;
  if (t.phase === 'waiting' || t.phase === 'ended') {
    t.seats[i] = null;
    return true;
  }
  t.seats[i]!.leaving = true;
  t.seats[i]!.awaySince ??= 0;
  return false;
}

export function mjAway(t: MjTable, pid: string, away: boolean, now: number): void {
  const p = t.seats[mjSeatOf(t, pid)];
  if (p && !p.leaving) p.awaySince = away ? (p.awaySince ?? now) : null;
}

/** 預かり金の鍵 */
export function mjKey(t: MjTable, pid: string, what: string): string {
  return `mj:${t.id}:${t.game}:${pid}:${what}`;
}

// ───────────────────────── 局の始まり ─────────────────────────

const dealerOf = (t: MjTable) => (t.firstDealer + t.hand) % 4;
const seatWind = (t: MjTable, seat: number) => 27 + ((seat - dealerOf(t) + 4) % 4);
const roundWind = (t: MjTable) => 27 + t.round;
const P = (t: MjTable, seat: number) => t.seats[seat]!;

/** 対局を始める（4 人そろったら。地下のサーバーが呼ぶ） */
export function mjStart(t: MjTable, now: number, rand: (n: number) => number): void {
  t.game += 1;
  t.firstDealer = rand(4);
  t.round = 0;
  t.hand = 0;
  t.honba = 0;
  t.riichiSticks = 0;
  t.extended = false;
  t.final = null;
  for (const s of t.seats) if (s) s.points = MJ.startPoints;
  startHand(t, now, rand);
}

function startHand(t: MjTable, now: number, rand: (n: number) => number): void {
  const wall = newWall(rand);
  t.dead = wall.slice(0, 14);
  t.live = wall.slice(14);
  t.doraIndicators = [t.dead[0]!];
  t.uraIndicators = [t.dead[1]!];
  t.kans = [];
  t.pending = null;
  t.responses = {};
  t.options = {};
  t.result = null;
  t.firstRound = true;
  t.firstDiscards = [];
  t.rinshan = false;
  t.log = [];
  for (const s of t.seats) {
    if (!s) continue;
    Object.assign(s, { hand: [], melds: [], river: [], riichi: false, doubleRiichi: false, ippatsu: false, riichiFuriten: false, tempFuriten: false, kuikae: [], pao: null });
  }
  const d = dealerOf(t);
  for (let k = 0; k < 13; k++) for (let i = 0; i < 4; i++) P(t, (d + i) % 4).hand.push(t.live.pop()!);
  t.turn = d;
  draw(t, now, false);
}

function draw(t: MjTable, now: number, rinshan: boolean): void {
  const p = P(t, t.turn);
  const tile = rinshan ? t.dead.splice(10 + (t.kans.length - 1), 1)[0] ?? t.live.pop()! : t.live.pop()!;
  p.hand.push(tile);
  p.tempFuriten = false;
  t.drawn = tile;
  t.rinshan = rinshan;
  t.phase = 'turn';
  t.deadline = now + (p.awaySince !== null ? MJ.awayActSec : MJ.turnSec) * 1000;
}

// ───────────────────────── 手の判定 ─────────────────────────

function closedCounts(p: MjPlayer): number[] {
  return countsOf(p.hand);
}

const menzen = (p: MjPlayer) => p.melds.every((m) => m.type === 'ankan');

function doraKinds(t: MjTable, indicators: number[]): number[] {
  return indicators.map(doraFromIndicator);
}

/** 和了の点数（役がなければ null） */
function evalWin(t: MjTable, seat: number, winTile: number, tsumo: boolean, extra: { chankan?: boolean; houtei?: boolean }): WinResult | null {
  const p = P(t, seat);
  const closed = tsumo ? [...p.hand] : [...p.hand, winTile];
  const counts = countsOf(closed);
  if (!isWinShape(counts)) return null;
  const noCalls = t.firstRound && t.seats.every((s) => !s || s.melds.length === 0);
  const firstDraw = tsumo && noCalls && p.river.length === 0;
  return scoreWin({
    closed,
    melds: p.melds,
    winTile,
    tsumo,
    seatWind: seatWind(t, seat),
    roundWind: roundWind(t),
    riichi: p.riichi,
    doubleRiichi: p.doubleRiichi,
    ippatsu: p.ippatsu,
    haitei: tsumo && t.live.length === 0 && !t.rinshan,
    houtei: !!extra.houtei,
    rinshan: tsumo && t.rinshan,
    chankan: !!extra.chankan,
    tenhou: firstDraw && seat === dealerOf(t),
    chiihou: firstDraw && seat !== dealerOf(t),
    dora: doraKinds(t, t.doraIndicators),
    ura: doraKinds(t, t.uraIndicators.slice(0, t.doraIndicators.length)),
    dealer: seat === dealerOf(t),
  });
}

/** フリテン（捨てた牌に待ちがある・見送った） */
function furiten(p: MjPlayer): boolean {
  if (p.riichiFuriten || p.tempFuriten) return true;
  const waits = waitsOf(closedCounts(p));
  const discarded = new Set(p.river.map((r) => kindOf(r.tile)));
  return waits.some((k) => discarded.has(k));
}

/** 自分の番にできること */
export interface MjTurnOptions {
  tsumo: boolean;
  /** リーチできる捨て牌 */
  riichi: number[];
  ankan: number[];
  kakan: number[];
  kyuushu: boolean;
  /** 捨てられない牌（喰い替え・リーチ中はツモ切りだけ） */
  discardable: number[];
}

export function mjTurnOptions(t: MjTable, seat: number): MjTurnOptions | null {
  if (t.phase !== 'turn' || t.turn !== seat) return null;
  const p = P(t, seat);
  const counts = closedCounts(p);
  const tsumo = t.drawn !== null && evalWin(t, seat, t.drawn, true, {}) !== null;
  const riichi: number[] = [];
  if (!p.riichi && menzen(p) && p.points >= 1000 && t.live.length >= 4 && t.drawn !== null) {
    for (const tile of p.hand) {
      const c = [...counts];
      c[kindOf(tile)]! -= 1;
      if (waitsOf(c).length > 0 && !riichi.some((x) => kindOf(x) === kindOf(tile))) riichi.push(tile);
    }
  }
  const ankan: number[] = [];
  const kakan: number[] = [];
  if (t.drawn !== null && t.live.length > 0 && t.kans.length < 4) {
    for (let k = 0; k < KINDS; k++) {
      if (counts[k] !== 4) continue;
      if (p.riichi) {
        // リーチ中は、待ちが変わらず、ツモった牌の暗槓だけ
        if (kindOf(t.drawn) !== k) continue;
        const before = [...counts];
        before[kindOf(t.drawn)]! -= 1;
        const after = [...counts];
        after[k] = 0;
        const w1 = waitsOf(before).join();
        const w2 = waitsOf(after).join();
        if (w1 !== w2 || w1 === '') continue;
      }
      ankan.push(k);
    }
    if (!p.riichi) for (const m of p.melds) if (m.type === 'pon' && counts[m.kind]! > 0) kakan.push(m.kind);
  }
  const noCalls = t.seats.every((s) => !s || s.melds.length === 0);
  const kyuushu = t.firstRound && noCalls && p.river.length === 0 && t.drawn !== null && counts.filter((n, k) => n > 0 && isTermOrHonor(k)).length >= 9;
  let discardable = p.riichi && t.drawn !== null ? [t.drawn] : p.hand.filter((x) => !p.kuikae.includes(kindOf(x)));
  if (discardable.length === 0) discardable = [...p.hand];
  return { tsumo, riichi, ankan, kakan, kyuushu, discardable };
}

// ───────────────────────── 自分の番の操作 ─────────────────────────

export type MjAction = { k: 'discard'; tile: number } | { k: 'riichi'; tile: number } | { k: 'tsumo' } | { k: 'ankan'; kind: number } | { k: 'kakan'; kind: number } | { k: 'kyuushu' } | { k: 'call'; call: MjCall; tiles?: number[] };

/** 操作する（できなければ理由） */
export function mjAct(t: MjTable, pid: string, a: MjAction, now: number, rand: (n: number) => number): string | null {
  const seat = mjSeatOf(t, pid);
  if (seat < 0) return '席に座っていません';
  if (a.k === 'call') return respond(t, seat, a.call, a.tiles, now, rand);
  const o = mjTurnOptions(t, seat);
  if (!o) return 'あなたの番ではありません';
  const p = P(t, seat);
  switch (a.k) {
    case 'tsumo': {
      if (!o.tsumo) return 'ツモ和了できません';
      win(t, now, [{ seat, tsumo: true, from: null, tile: t.drawn! }], {}, rand);
      return null;
    }
    case 'kyuushu':
      if (!o.kyuushu) return '九種九牌ではありません';
      abort(t, now, '九種九牌', rand);
      return null;
    case 'ankan': {
      if (!o.ankan.includes(a.kind)) return '暗槓できません';
      const tiles = p.hand.filter((x) => kindOf(x) === a.kind);
      p.hand = p.hand.filter((x) => kindOf(x) !== a.kind);
      p.melds.push({ type: 'ankan', kind: a.kind, tiles, from: null, called: null });
      afterKan(t, seat, now, rand);
      return null;
    }
    case 'kakan': {
      if (!o.kakan.includes(a.kind)) return '加槓できません';
      const tile = p.hand.find((x) => kindOf(x) === a.kind)!;
      // 槍槓: ほかの人がこの牌でロンできるか
      const opts = callOptions(t, seat, tile, { kakan: true });
      if (Object.keys(opts).length > 0) {
        t.pending = { seat, tile, kakan: true, riichi: false };
        t.options = opts;
        t.responses = {};
        t.phase = 'call';
        t.deadline = now + MJ.callSec * 1000;
        settleAwayCalls(t, now, rand);
        return null;
      }
      doKakan(t, seat, tile, now, rand);
      return null;
    }
    case 'discard':
    case 'riichi': {
      if (a.k === 'riichi' && !o.riichi.includes(a.tile)) {
        if (!o.riichi.some((x) => kindOf(x) === kindOf(a.tile)) || !p.hand.includes(a.tile)) return 'その牌ではリーチできません';
      }
      if (a.k === 'discard' && !o.discardable.includes(a.tile)) return p.riichi ? 'リーチ中はツモった牌を切ります' : p.kuikae.includes(kindOf(a.tile)) ? '喰い替えになるので切れません' : 'その牌は持っていません';
      discard(t, seat, a.tile, a.k === 'riichi', now, rand);
      return null;
    }
  }
}

function discard(t: MjTable, seat: number, tile: number, riichi: boolean, now: number, rand: (n: number) => number): void {
  const p = P(t, seat);
  p.hand.splice(p.hand.indexOf(tile), 1);
  p.river.push({ tile, riichi, called: false });
  p.kuikae = [];
  // 一発はリーチの次の自分の打牌まで
  if (p.ippatsu && !riichi) p.ippatsu = false;
  if (riichi) {
    p.riichi = true;
    p.doubleRiichi = t.firstRound && t.seats.every((s) => !s || s.melds.length === 0) && p.river.length === 1;
    p.ippatsu = true;
  }
  t.drawn = null;
  t.rinshan = false;
  if (t.firstRound) t.firstDiscards.push(kindOf(tile));
  const opts = callOptions(t, seat, tile, { houtei: t.live.length === 0 });
  t.pending = { seat, tile, kakan: false, riichi };
  if (Object.keys(opts).length > 0) {
    t.options = opts;
    t.responses = {};
    t.phase = 'call';
    t.deadline = now + MJ.callSec * 1000;
    settleAwayCalls(t, now, rand);
    return;
  }
  passDiscard(t, now, rand);
}

/** だれも鳴かなかった捨て牌: リーチの成立・途中流局・荒牌・次の人のツモ */
function passDiscard(t: MjTable, now: number, rand: (n: number) => number): void {
  const pd = t.pending!;
  t.pending = null;
  t.options = {};
  t.responses = {};
  const p = P(t, pd.seat);
  if (pd.riichi) {
    p.points -= 1000;
    t.riichiSticks += 1;
    if (t.seats.every((s) => s?.riichi)) {
      abort(t, now, '四家立直', rand);
      return;
    }
  }
  // 四風連打
  if (t.firstRound && t.firstDiscards.length === 4) {
    const k = t.firstDiscards[0]!;
    if (k >= 27 && k <= 30 && t.firstDiscards.every((x) => x === k) && t.seats.every((s) => !s || s.melds.length === 0)) {
      abort(t, now, '四風連打', rand);
      return;
    }
  }
  // 四開槓（2 人以上で 4 つ）
  if (t.kans.length === 4 && new Set(t.kans.map((x) => x.seat)).size > 1) {
    abort(t, now, '四開槓', rand);
    return;
  }
  if (t.live.length === 0) {
    exhaustiveDraw(t, now, rand);
    return;
  }
  t.turn = (pd.seat + 1) % 4;
  if (t.turn === dealerOf(t) && t.firstRound) t.firstRound = false;
  draw(t, now, false);
}

// ───────────────────────── 鳴き・ロン ─────────────────────────

function callOptions(t: MjTable, from: number, tile: number, extra: { kakan?: boolean; houtei?: boolean }): Record<number, MjCallOption> {
  const out: Record<number, MjCallOption> = {};
  const k = kindOf(tile);
  for (let i = 1; i <= 3; i++) {
    const seat = (from + i) % 4;
    const p = P(t, seat);
    const counts = closedCounts(p);
    const o: MjCallOption = { ron: false, pon: false, kan: false, chi: [] };
    // ロン（フリテンでない・役がある）
    const c = [...counts];
    c[k]! += 1;
    if (isWinShape(c) && !furiten(p) && evalWin(t, seat, tile, false, { chankan: extra.kakan, houtei: extra.houtei }) !== null) o.ron = true;
    // 槍槓（国士の暗槓ロンは扱わない）と河底のあとは鳴けない
    if (!extra.kakan && !extra.houtei && !p.riichi) {
      if (counts[k]! >= 2) o.pon = canDiscardAfter(p, [k], [p.hand.filter((x) => kindOf(x) === k).slice(0, 2)]);
      if (counts[k]! >= 3 && t.live.length > 0 && t.kans.length < 4) o.kan = true;
      if (i === 1 && k < 27) {
        const n = k % 9;
        const cands: number[][] = [];
        const pick = (a: number, b: number) => {
          const ta = p.hand.find((x) => kindOf(x) === a);
          const tb = p.hand.find((x) => kindOf(x) === b && x !== ta);
          if (ta !== undefined && tb !== undefined) cands.push([ta, tb]);
        };
        if (n >= 2) pick(k - 2, k - 1);
        if (n >= 1 && n <= 7) pick(k - 1, k + 1);
        if (n <= 6) pick(k + 1, k + 2);
        o.chi = cands.filter((pair) => canDiscardAfter(p, kuikaeOf(k, pair), [pair]));
      }
    }
    if (o.ron || o.pon || o.kan || o.chi.length > 0) out[seat] = o;
  }
  return out;
}

/** 喰い替えで捨てられない種類（チー・ポンした牌と、チーの筋の反対側） */
function kuikaeOf(k: number, pair: number[]): number[] {
  const ks = pair.map(kindOf).sort((a, b) => a - b);
  const out = [k];
  if (ks[0] === k + 1 && ks[1] === k + 2 && k % 9 <= 5) out.push(k + 3);
  if (ks[0] === k - 2 && ks[1] === k - 1 && k % 9 >= 3) out.push(k - 3);
  return out;
}

/** 鳴いたあとに捨てられる牌が残るか */
function canDiscardAfter(p: MjPlayer, banned: number[], used: number[][]): boolean {
  const rest = p.hand.filter((x) => !used[0]!.includes(x));
  return rest.some((x) => !banned.includes(kindOf(x)));
}

function respond(t: MjTable, seat: number, call: MjCall, tiles: number[] | undefined, now: number, rand: (n: number) => number): string | null {
  if (t.phase !== 'call' || !t.options[seat]) return '今は鳴けません';
  if (t.responses[seat]) return 'もう答えました';
  const o = t.options[seat]!;
  if (call === 'ron' && !o.ron) return 'ロンできません';
  if (call === 'pon' && !o.pon) return 'ポンできません';
  if (call === 'kan' && !o.kan) return 'カンできません';
  if (call === 'chi') {
    if (!tiles || !o.chi.some((c) => c.length === 2 && tiles.length === 2 && c.every((x) => tiles.includes(x)))) {
      // 同じ種類の別の牌（赤など）でもよい
      const kinds = (tiles ?? []).map(kindOf).sort().join();
      const match = o.chi.find((c) => c.map(kindOf).sort().join() === kinds);
      if (!match || !tiles || !tiles.every((x) => P(t, seat).hand.includes(x))) return 'その組み合わせではチーできません';
    }
  }
  t.responses[seat] = { call, tiles };
  resolveCalls(t, now, rand, false);
  return null;
}

/** 切れている人の答え（見送り） */
function settleAwayCalls(t: MjTable, now: number, rand: (n: number) => number): void {
  for (const s of Object.keys(t.options).map(Number)) {
    if (t.seats[s]!.awaySince !== null) t.responses[s] = { call: 'pass' };
  }
  resolveCalls(t, now, rand, false);
}

/** 鳴き・ロンを決める（全員が答えたか、締め切り） */
function resolveCalls(t: MjTable, now: number, rand: (n: number) => number, timeout: boolean): void {
  if (t.phase !== 'call' || !t.pending) return;
  const seats = Object.keys(t.options).map(Number);
  if (!timeout && !seats.every((s) => t.responses[s])) return;
  for (const s of seats) t.responses[s] ??= { call: 'pass' };
  const pd = t.pending;
  // ロンを見送った人はフリテン
  for (const s of seats) {
    if (t.options[s]!.ron && t.responses[s]!.call !== 'ron') {
      const p = P(t, s);
      if (p.riichi) p.riichiFuriten = true;
      else p.tempFuriten = true;
    }
  }
  const order = [1, 2, 3].map((i) => (pd.seat + i) % 4);
  const rons = order.filter((s) => t.responses[s]?.call === 'ron');
  if (rons.length >= 3) {
    abort(t, now, '三家和', rand);
    return;
  }
  if (rons.length > 0) {
    // 頭ハネ: 捨てた人から近い 1 人
    const s = rons[0]!;
    win(t, now, [{ seat: s, tsumo: false, from: pd.seat, tile: pd.tile }], { chankan: pd.kakan, houtei: t.live.length === 0 && !pd.kakan }, rand);
    return;
  }
  if (pd.kakan) {
    // 槍槓がなければ加槓が成立
    t.phase = 'turn';
    t.options = {};
    t.responses = {};
    t.pending = null;
    doKakan(t, pd.seat, pd.tile, now, rand);
    return;
  }
  const pk = order.find((s) => t.responses[s]?.call === 'pon' || t.responses[s]?.call === 'kan');
  const ch = order.find((s) => t.responses[s]?.call === 'chi');
  const caller = pk ?? ch;
  if (caller === undefined) {
    passDiscard(t, now, rand);
    return;
  }
  const r = t.responses[caller]!;
  const p = P(t, caller);
  const k = kindOf(pd.tile);
  // リーチの宣言牌が鳴かれても、リーチは成立
  if (pd.riichi) {
    P(t, pd.seat).points -= 1000;
    t.riichiSticks += 1;
  }
  P(t, pd.seat).river[P(t, pd.seat).river.length - 1]!.called = true;
  // 鳴きで一発と最初の 1 巡は消える
  for (const s of t.seats) if (s) s.ippatsu = false;
  t.firstRound = false;
  t.pending = null;
  t.options = {};
  t.responses = {};
  let used: number[];
  let type: Meld['type'];
  if (r.call === 'chi') {
    const want = (r.tiles ?? []).map(kindOf);
    used = [];
    for (const wk of want) {
      const x = p.hand.find((y) => kindOf(y) === wk && !used.includes(y))!;
      used.push(x);
    }
    type = 'chi';
    p.kuikae = kuikaeOf(k, used);
  } else if (r.call === 'pon') {
    // 赤があれば赤を残す（表示の都合で先に普通の牌を使う）
    used = sortTiles(p.hand.filter((x) => kindOf(x) === k)).reverse().slice(0, 2);
    type = 'pon';
    p.kuikae = [k];
  } else {
    used = p.hand.filter((x) => kindOf(x) === k).slice(0, 3);
    type = 'minkan';
    p.kuikae = [];
  }
  p.hand = p.hand.filter((x) => !used.includes(x));
  const tiles = [...used, pd.tile];
  const kind = type === 'chi' ? Math.min(...tiles.map(kindOf)) : k;
  p.melds.push({ type, kind, tiles, from: pd.seat, called: pd.tile });
  checkPao(t, caller, pd.seat, kind, type);
  t.turn = caller;
  if (type === 'minkan') {
    afterKan(t, caller, now, rand);
    return;
  }
  t.drawn = null;
  t.phase = 'turn';
  t.deadline = now + (p.awaySince !== null ? MJ.awayActSec : MJ.turnSec) * 1000;
}

/** パオ（大三元・大四喜の最後の面子を鳴かせた人） */
function checkPao(t: MjTable, seat: number, from: number, kind: number, type: Meld['type']): void {
  if (type === 'chi') return;
  const p = P(t, seat);
  const tri = (k: number) => p.melds.some((m) => m.type !== 'chi' && m.kind === k);
  if (kind >= 31 && [31, 32, 33].every(tri)) p.pao = { seat: from, yaku: '大三元' };
  if (kind >= 27 && kind <= 30 && [27, 28, 29, 30].every(tri)) p.pao = { seat: from, yaku: '大四喜' };
}

function doKakan(t: MjTable, seat: number, tile: number, now: number, rand: (n: number) => number): void {
  const p = P(t, seat);
  p.hand.splice(p.hand.indexOf(tile), 1);
  const m = p.melds.find((x) => x.type === 'pon' && x.kind === kindOf(tile))!;
  m.type = 'kakan';
  m.tiles.push(tile);
  afterKan(t, seat, now, rand);
}

/** 槓のあと: カンドラをめくり、嶺上牌をツモる（海底は 1 枚前へ） */
function afterKan(t: MjTable, seat: number, now: number, rand: (n: number) => number): void {
  void rand;
  t.kans.push({ seat });
  for (const s of t.seats) if (s) s.ippatsu = false;
  t.firstRound = false;
  const n = t.kans.length;
  if (t.dead[2 * n] !== undefined) {
    t.doraIndicators.push(t.dead[2 * n]!);
    t.uraIndicators.push(t.dead[2 * n + 1]!);
  }
  t.turn = seat;
  // 王牌は 14 枚のまま（山の最後の 1 枚を王牌へ）
  if (t.live.length > 0) t.live.shift();
  draw(t, now, true);
}

// ───────────────────────── 和了・流局 ─────────────────────────

function win(t: MjTable, now: number, ws: { seat: number; tsumo: boolean; from: number | null; tile: number }[], extra: { chankan?: boolean; houtei?: boolean }, rand: (n: number) => number): void {
  const deltas = [0, 0, 0, 0];
  const winners: MjHandResult['winners'] = [];
  const dealer = dealerOf(t);
  for (const w of ws) {
    const res = evalWin(t, w.seat, w.tile, w.tsumo, extra);
    if (!res) continue;
    const p = P(t, w.seat);
    const isDealer = w.seat === dealer;
    const base = res.base;
    const pao = p.pao && res.yaku.some((y) => y.name === p.pao!.yaku) ? p.pao.seat : null;
    let gained = 0;
    if (w.tsumo) {
      if (pao !== null) {
        const total = ceil100(base * (isDealer ? 6 : 4)) + t.honba * 300;
        deltas[pao]! -= total;
        gained += total;
      } else {
        for (let s = 0; s < 4; s++) {
          if (s === w.seat) continue;
          const pay = ceil100(base * (isDealer || s === dealer ? 2 : 1)) + t.honba * 100;
          deltas[s]! -= pay;
          gained += pay;
        }
      }
    } else {
      const total = ceil100(base * (isDealer ? 6 : 4));
      if (pao !== null && pao !== w.from) {
        const half = ceil100(total / 2);
        deltas[pao]! -= half;
        deltas[w.from!]! -= total - half + t.honba * 300;
      } else deltas[w.from!]! -= total + t.honba * 300;
      gained += total + t.honba * 300;
    }
    gained += t.riichiSticks * 1000;
    deltas[w.seat]! += gained;
    winners.push({ seat: w.seat, tsumo: w.tsumo, from: w.from, result: res, hand: sortTiles(w.tsumo ? p.hand : [...p.hand, w.tile]), melds: p.melds, winTile: w.tile, points: gained });
  }
  t.riichiSticks = 0;
  for (let s = 0; s < 4; s++) P(t, s).points += deltas[s]!;
  t.result = { kind: 'win', winners, reason: null, tenpai: [], deltas, doraIndicators: [...t.doraIndicators], uraIndicators: t.uraIndicators.slice(0, t.doraIndicators.length) };
  t.log = winners.map((w) => `${P(t, w.seat).name}: ${w.tsumo ? 'ツモ' : 'ロン'} ${w.result.yaku.map((y) => y.name).join('・')} ${w.result.limit ?? `${w.result.han}翻${w.result.fu}符`} +${w.points.toLocaleString('ja-JP')}`);
  const renchan = winners.some((w) => w.seat === dealer);
  endHand(t, now, renchan, rand);
}

function exhaustiveDraw(t: MjTable, now: number, rand: (n: number) => number): void {
  const deltas = [0, 0, 0, 0];
  const dealer = dealerOf(t);
  // 流し満貫（捨て牌がすべて么九牌で、鳴かれていない）
  const nagashi = [0, 1, 2, 3].filter((s) => {
    const p = P(t, s);
    return p.river.length > 0 && p.river.every((r) => isTermOrHonor(kindOf(r.tile)) && !r.called);
  });
  const tenpai = [0, 1, 2, 3].filter((s) => waitsOf(closedCounts(P(t, s))).length > 0);
  if (nagashi.length > 0) {
    for (const s of nagashi) {
      for (let o = 0; o < 4; o++) {
        if (o === s) continue;
        const pay = s === dealer || o === dealer ? 4000 : 2000;
        deltas[o]! -= pay;
        deltas[s]! += pay;
      }
    }
    t.log = nagashi.map((s) => `${P(t, s).name}: 流し満貫`);
  } else if (tenpai.length > 0 && tenpai.length < 4) {
    const get = 3000 / tenpai.length;
    const pay = 3000 / (4 - tenpai.length);
    for (let s = 0; s < 4; s++) deltas[s]! += tenpai.includes(s) ? get : -pay;
    t.log = [`荒牌流局（テンパイ: ${tenpai.map((s) => P(t, s).name).join('・')}）`];
  } else t.log = [tenpai.length === 4 ? '荒牌流局（全員テンパイ）' : '荒牌流局（全員ノーテン）'];
  for (let s = 0; s < 4; s++) P(t, s).points += deltas[s]!;
  t.result = { kind: 'draw', winners: [], reason: nagashi.length > 0 ? '流し満貫' : '荒牌流局', tenpai, deltas, doraIndicators: [...t.doraIndicators], uraIndicators: [] };
  t.honba += 1;
  endHand(t, now, tenpai.includes(dealer), rand, true);
}

function abort(t: MjTable, now: number, reason: string, rand: (n: number) => number): void {
  t.result = { kind: 'abort', winners: [], reason, tenpai: [], deltas: [0, 0, 0, 0], doraIndicators: [...t.doraIndicators], uraIndicators: [] };
  t.log = [`途中流局: ${reason}`];
  t.pending = null;
  t.options = {};
  t.responses = {};
  t.honba += 1;
  endHand(t, now, true, rand, true);
}

/** 局の終わり: 連荘・親流れ・終局の判定（drawn: 流局で、本場はもう足した） */
function endHand(t: MjTable, now: number, renchan: boolean, rand: (n: number) => number, drawn = false): void {
  void rand;
  if (!drawn) t.honba = renchan ? t.honba + 1 : 0;
  t.phase = 'result';
  t.deadline = now + MJ.resultSec * 1000;
  t.drawn = null;
  t.pending = null;
  t.nextHand = null;
  const lastRound = t.length === 'tonpu' ? 0 : 1;
  const maxRound = lastRound + 1;
  // 飛び
  if (t.seats.some((s) => s!.points < 0)) return;
  const returned = Math.max(...t.seats.map((s) => s!.points)) >= MJ.returnPoints;
  const allLast = t.round === lastRound && t.hand === 3;
  const inExtension = t.round > lastRound;
  // 延長は、だれかが 30,000 点以上になった局で終わり
  if (inExtension && returned) return;
  if (renchan) {
    // 和了りやめ: オーラスの親がトップで 30,000 点以上
    if (allLast && returned && ranking(t)[0] === dealerOf(t)) return;
    t.nextHand = { round: t.round, hand: t.hand };
    return;
  }
  let nh = t.hand + 1;
  let nr = t.round;
  if (nh === 4) {
    nh = 0;
    nr += 1;
  }
  if (allLast) {
    // オーラスが終わった: だれかが 30,000 点以上なら終わり。いなければ延長
    if (returned) return;
    t.extended = true;
  }
  if (nr > maxRound) return;
  t.nextHand = { round: nr, hand: nh };
}

/** 順位（点の多い順。同点は起家に近い方） */
function ranking(t: MjTable): number[] {
  return [0, 1, 2, 3].sort((a, b) => t.seats[b]!.points - t.seats[a]!.points || ((a - t.firstDealer + 4) % 4) - ((b - t.firstDealer + 4) % 4));
}

/** 終局の精算（円）。供託はトップへ。ウマ・オカ込み */
function finishGame(t: MjTable): void {
  const order = ranking(t);
  if (t.riichiSticks > 0) {
    P(t, order[0]!).points += t.riichiSticks * 1000;
    t.riichiSticks = 0;
  }
  const oka = ((MJ.returnPoints - MJ.startPoints) * 4) / 1000;
  t.final = order.map((seat, rank) => {
    const p = P(t, seat);
    const score = (p.points - MJ.returnPoints) / 1000 + MJ.uma[rank]! + (rank === 0 ? oka : 0);
    return { seat, pid: p.pid, name: p.name, points: p.points, rank: rank + 1, score: Math.round(score * 10) / 10, yen: Math.round(score * mjRate(t)) };
  });
  t.phase = 'ended';
  t.log = t.final.map((f) => `${f.rank}位 ${f.name}: ${f.points.toLocaleString('ja-JP')}点（${f.score > 0 ? '+' : ''}${f.score}）`);
}

/**
 * 時間を進める（地下のサーバーが 0.25 秒ごとに呼ぶ）。4 人そろったら始め、締め切り（切れている人はすぐ）にツモ切り・見送り、
 * 局の結果のあと次の局・終局
 */
export function mjTick(t: MjTable, now: number, rand: (n: number) => number): boolean {
  switch (t.phase) {
    case 'waiting':
      if (t.seats.every((s) => s && !s.leaving)) {
        mjStart(t, now, rand);
        return true;
      }
      return false;
    case 'turn': {
      const p = P(t, t.turn);
      const due = p.awaySince !== null ? Math.min(t.deadline, now) : t.deadline;
      if (now < due) return false;
      // ツモ切り（鳴いたあとは右端）
      const o = mjTurnOptions(t, t.turn)!;
      const tile = t.drawn !== null && o.discardable.includes(t.drawn) ? t.drawn : o.discardable[o.discardable.length - 1]!;
      discard(t, t.turn, tile, false, now, rand);
      return true;
    }
    case 'call':
      if (now >= t.deadline) {
        resolveCalls(t, now, rand, true);
        return true;
      }
      return false;
    case 'result':
      if (now < t.deadline) return false;
      if (!t.nextHand) {
        finishGame(t);
        return true;
      }
      t.round = t.nextHand.round;
      t.hand = t.nextHand.hand;
      t.nextHand = null;
      startHand(t, now, rand);
      return true;
    case 'ended':
      return false;
  }
}

/** 終局のあと（精算が済んだら）: 席を空けて次の対局を待つ。前の対局の順位（final）と精算の記録（log）は、次の対局が始まるまで見せる */
export function mjReset(t: MjTable): void {
  for (let i = 0; i < 4; i++) t.seats[i] = null;
  t.phase = 'waiting';
  t.result = null;
  t.pending = null;
  t.options = {};
  t.responses = {};
  t.drawn = null;
}

/** 途中で止まったときの中止: 対局をなかったことにする（預かり金は全員に返す） */
export function mjAbortGame(t: MjTable): string[] {
  const pids = t.seats.filter((s): s is MjPlayer => !!s).map((s) => s.pid);
  mjReset(t);
  t.final = null;
  t.log = pids.length > 0 && t.game > 0 ? ['対局は中止になりました（預かり金は全員に返しました）'] : [];
  return pids;
}

// ───────────────────────── 画面に出す形 ─────────────────────────

export interface MjView {
  id: string;
  game: 'mahjong';
  length: 'tonpu' | 'hanchan';
  /** レート（1,000 点あたりの円）と預かり金 */
  rate: number;
  deposit: number;
  phase: MjPhase;
  deadline: number;
  round: number;
  hand: number;
  honba: number;
  riichiSticks: number;
  dealer: number;
  turn: number;
  wallLeft: number;
  doraIndicators: number[];
  seats: ({ pid: string; name: string; points: number; wind: number; handCount: number; hand: number[] | null; melds: Meld[]; river: MjRiver[]; riichi: boolean; away: boolean; leaving: boolean } | null)[];
  /** 見ている人の手（ツモった牌は drawn） */
  myHand: number[] | null;
  drawn: number | null;
  /** 見ている人ができること */
  turnOptions: MjTurnOptions | null;
  callOption: MjCallOption | null;
  pendingTile: number | null;
  result: MjHandResult | null;
  final: MjTable['final'];
  log: string[];
  extended: boolean;
}

export function mjView(t: MjTable, viewer: string | null): MjView {
  const vs = viewer ? mjSeatOf(t, viewer) : -1;
  const started = t.phase !== 'waiting';
  const showAll = t.phase === 'result' || t.phase === 'ended';
  return {
    id: t.id,
    game: 'mahjong',
    length: t.length,
    rate: mjRate(t),
    deposit: mjDeposit(t),
    phase: t.phase,
    deadline: t.deadline,
    round: t.round,
    hand: t.hand,
    honba: t.honba,
    riichiSticks: t.riichiSticks,
    dealer: started ? dealerOf(t) : -1,
    turn: t.turn,
    wallLeft: t.live.length,
    doraIndicators: [...t.doraIndicators],
    seats: t.seats.map((s, i) =>
      s
        ? {
            pid: s.pid,
            name: s.name,
            points: s.points,
            wind: started ? seatWind(t, i) : 27 + i,
            handCount: s.hand.length,
            hand: showAll && (t.result?.winners.some((w) => w.seat === i) || t.result?.tenpai.includes(i)) ? sortTiles(s.hand) : null,
            melds: s.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
            river: s.river.map((r) => ({ ...r })),
            riichi: s.riichi,
            away: s.awaySince !== null,
            leaving: s.leaving,
          }
        : null,
    ),
    myHand: vs >= 0 && started ? sortTiles(t.seats[vs]!.hand.filter((x) => x !== t.drawn || t.turn !== vs)) : null,
    drawn: vs >= 0 && t.turn === vs && t.phase === 'turn' ? t.drawn : null,
    turnOptions: vs >= 0 ? mjTurnOptions(t, vs) : null,
    callOption: vs >= 0 && t.phase === 'call' && !t.responses[vs] ? (t.options[vs] ?? null) : null,
    pendingTile: t.pending?.tile ?? null,
    result: t.result,
    final: t.final,
    log: [...t.log],
    extended: t.extended,
  };
}
