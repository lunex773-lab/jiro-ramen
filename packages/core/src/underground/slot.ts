// 地下カジノのスロット（オーナーの指示 2026-12-02・スロットシステム詳細設計書 v1.0）。
// 日本のパチスロの A タイプ風の 3 リール・中段 1 ライン。名前・図柄・ランプ・音はオリジナル（実在機種のものは使わない）。
//
// ■ 決まったこと（オーナーの判断）
//   - 1 コイン = ¥100。機種は STANDARD（BET 10）・PREMIUM（30）・HIGH ROLLER（50）。座るときにコインを買い、立つときに精算
//   - 設定 1〜6（機械割 97・98・99・101・102・105%。ジャックポットの 1% を含む）。日本時間の 0・6・12・18 時に台ごとに抽選
//     （設定 1: 35%・2: 25%・3: 15%・4: 12%・5: 8%・6: 5%。設定は公開しない）
//   - ボーナスの重さは実機並み・天井なし。ボーナス中も BET を使い、払い出しの合計が上限（BET に比例）で終わる
//   - 告知ランプ「JIRO!」: 当たりの 7 割はそのゲームで光る（第 3 停止 8 割・レバー 2 割）。3 割は 3〜10 ゲーム遅れて光る
//   - 7・BAR は目押し（すべりは最大 4 コマ）でそろえる。そろうまで当たりは持ち越す（席を立っても台に残る）
//   - 小役（ベル・チェリー・スイカ・リプレイ）は、どこで押しても必ずそろう（腕で当たりは変わらない）
//   - ジャックポット: 市場ごとの基金。BET を払うゲームごとに BET の 1% を積み、確率 = 積み立て ÷ 基金で抽選（平均で積み立てた分が戻る）。
//     当たると基金をまるごと払い、カジノが出す初期基金（1 万コイン）に戻す
//   - 統合カジノ G4（2026-12-11）: 地下 2 階の高額台は 1 コイン ¥10,000（台ごとの coin）。確率・設定・配当の枚数は同じ。
//     ジャックポットの基金は地下 2 階だけの別の基金（初期 1 万コイン = ¥1億）。どちらの基金も BET の 1% を積む決まりは同じ
//
// ■ 確率はすべて 65536 分の重み（実機と同じ形）。機械割は slotRtp で理論値を計算し、テストで大量の試行と比べる
import type { Rand } from './blackjack';

export type SlotSym = 'R7' | 'B7' | 'BAR' | 'BELL' | 'CHERRY' | 'MELON' | 'REPLAY';
export type SlotRole = 'miss' | 'replay' | 'bell' | 'cherry' | 'melon' | 'big' | 'reg';
export type SlotModelId = 'standard' | 'premium' | 'high_roller';
export type SlotBonusKind = 'big' | 'reg';

export const SLOT = {
  /** 1 リールのコマ数 */
  reelLen: 21,
  /** リールの回転（1 分あたり。実機と同じ約 80 回転） */
  rpm: 80,
  /** 押してから滑るのは最大 4 コマ */
  slide: 4,
  /** 1 コイン = ¥100 */
  coinYen: 100,
  /** 次のレバーまでの最短の間（実機のウェイト 4.1 秒） */
  waitMs: 4100,
  /** 止めないまま放置したら自動で止める（7・BAR は狙わない） */
  autoStopMs: 30_000,
  /** 何もしないまま座っていたら精算して席を空ける */
  idleMs: 10 * 60_000,
  /** 通信が切れても席とボーナスの続きを取っておく */
  awayMs: 5 * 60_000,
  /** 座るときに買う最低の枚数（BET の何回分か） */
  minBuyBets: 10,
  /** ジャックポットの初期基金（コイン。カジノが出す） */
  jpSeedCoins: 10_000,
  /** 告知: 遅れて光る割合・遅れるゲーム数・レバーで光る割合（そのゲームで光るもののうち） */
  lateRatio: 0.3,
  lateMin: 3,
  lateMax: 10,
  preRatio: 0.2,
  /** 設定の抽選（設定 1〜6 の重み） */
  settingWeights: [35, 25, 15, 12, 8, 5],
  /** 設定を入れ替える間隔（時間）。日本時間で区切る */
  blockHours: 6,
  /** データカウンターの履歴（新しい順） */
  histMax: 20,
} as const;

const W = 65536;
const w = (d: number) => Math.round(W / d);

/** リール配列（左・中・右。各 21 コマ。止まった位置の図柄が中段に来る。上段は +1、下段は −1） */
export const SLOT_REELS: readonly (readonly SlotSym[])[] = [
  ['R7', 'BELL', 'REPLAY', 'CHERRY', 'BELL', 'MELON', 'REPLAY', 'BAR', 'BELL', 'REPLAY', 'CHERRY', 'BELL', 'B7', 'REPLAY', 'BELL', 'MELON', 'CHERRY', 'BELL', 'REPLAY', 'BAR', 'BELL'],
  ['R7', 'REPLAY', 'BELL', 'MELON', 'REPLAY', 'BELL', 'BAR', 'REPLAY', 'BELL', 'CHERRY', 'REPLAY', 'BELL', 'B7', 'REPLAY', 'BELL', 'MELON', 'REPLAY', 'BELL', 'BAR', 'BELL', 'REPLAY'],
  ['R7', 'BELL', 'REPLAY', 'BELL', 'MELON', 'REPLAY', 'BELL', 'BAR', 'REPLAY', 'BELL', 'CHERRY', 'REPLAY', 'B7', 'BELL', 'REPLAY', 'BELL', 'MELON', 'REPLAY', 'BAR', 'BELL', 'REPLAY'],
];

export interface SlotModel {
  id: SlotModelId;
  name: string;
  /** 1 ゲームの BET（コイン） */
  bet: number;
  /** 小役の払い出し（コイン） */
  pay: { bell: number; cherry: number; melon: number };
  /** ボーナス中の 1 ゲーム: 当たると bonusPay 枚（重み bonusHit / 65536） */
  bonusPay: number;
  bonusHit: number;
  /** ボーナスの上限（払い出しの合計。BET に比例） */
  bigCap: number;
  regCap: number;
  /** 通常のゲームの重み（/65536）。bell・big・reg は設定 1〜6 */
  weights: { replay: number; cherry: number; melon: number; bell: readonly number[]; big: readonly number[]; reg: readonly number[] };
  /** 性格（画面の説明） */
  note: string;
}

/**
 * 3 機種の数値（ベルの重さは、設定ごとの機械割に合うように理論式で解いた値。docs/CHANGELOG と slotRtp のテストを参照）。
 * BIG は払い出し BET×104（HIGH ROLLER は ×180）・REG は BET×40 で終わる。ボーナス中は 1 ゲームで BET を払い、15/16 で BET×5 が出る
 */
function model(id: SlotModelId, name: string, bet: number, bigMul: number, note: string, wt: SlotModel['weights']): SlotModel {
  return {
    id,
    name,
    bet,
    pay: { bell: (bet * 26) / 10, cherry: (bet * 7) / 10, melon: (bet * 47) / 10 },
    bonusPay: bet * 5,
    bonusHit: 61440,
    bigCap: bet * bigMul,
    regCap: bet * 40,
    weights: wt,
    note,
  };
}

export const SLOT_MODELS: Record<SlotModelId, SlotModel> = {
  standard: model('standard', 'STANDARD', 10, 104, 'BIG と REG がほどよく当たる標準の台', {
    replay: w(7.3),
    cherry: w(36),
    melon: w(1024),
    bell: [11027, 11002, 10865, 10927, 10803, 10940],
    big: [280, 275, 270, 262, 258, 250].map(w),
    reg: [420, 390, 350, 320, 290, 255].map(w),
  }),
  premium: model('premium', 'PREMIUM', 30, 104, 'REG が多く、当たりが軽い台', {
    replay: w(7.3),
    cherry: w(32),
    melon: w(820),
    bell: [10767, 10724, 10678, 10741, 10658, 10758],
    big: [330, 322, 315, 305, 298, 285].map(w),
    reg: [250, 240, 228, 215, 205, 188].map(w),
  }),
  high_roller: model('high_roller', 'HIGH ROLLER', 50, 180, '当たりは重いが BIG が大きい、荒い台', {
    replay: w(7.3),
    cherry: w(40),
    melon: w(1260),
    bell: [10919, 10885, 10684, 10744, 10669, 10702],
    big: [430, 420, 405, 390, 380, 360].map(w),
    reg: [720, 680, 620, 570, 530, 470].map(w),
  }),
};

// ───────────────────────── 理論値 ─────────────────────────

/**
 * 機械割の理論値（完全攻略: 当たりは次のはずれのゲームでそろえる）。base は台の払い出しだけ、total はジャックポットの 1% を足したもの。
 * 1 回の当たりのまとまり = 当たるまでの通常ゲーム（平均 1/p）＋そろえるまでの持ち越しゲーム（平均 1/(はずれ＋ボーナスの重み)）＋ボーナス。
 * リプレイのゲームは BET を払わない。持ち越し中のボーナスの抽選は、はずれと同じ扱い（重ねて当たらない）
 */
export function slotRtp(id: SlotModelId, setting: number): { base: number; total: number; big: number; reg: number; bell: number } {
  const m = SLOT_MODELS[id];
  const s = setting - 1;
  const pB = m.weights.big[s]! / W;
  const pR = m.weights.reg[s]! / W;
  const pr = m.weights.replay / W;
  const pc = m.weights.cherry / W;
  const pm = m.weights.melon / W;
  const pb = m.weights.bell[s]! / W;
  const pMiss = 1 - (pB + pR + pr + pc + pm + pb);
  // 小役（BET 単位）
  const small = (pb * m.pay.bell + pc * m.pay.cherry + pm * m.pay.melon) / m.bet;
  const pBon = pB + pR;
  const free = 1 / pBon;
  const held = 1 / (pMiss + pBon);
  const games = (cap: number) => Math.ceil(cap / m.bonusPay) / (m.bonusHit / W);
  const num = (free + held) * small + ((pB / pBon) * m.bigCap + (pR / pBon) * m.regCap) / m.bet;
  const den = (free + held) * (1 - pr) + (pB / pBon) * games(m.bigCap) + (pR / pBon) * games(m.regCap);
  const base = num / den;
  return { base, total: base + 0.01, big: 1 / pB, reg: 1 / pR, bell: 1 / pb };
}

// ───────────────────────── 抽選 ─────────────────────────

/** 通常のゲームの内部の当たり（重みの順に引く） */
export function slotLottery(id: SlotModelId, setting: number, rand: Rand): SlotRole {
  const m = SLOT_MODELS[id];
  const s = Math.min(5, Math.max(0, setting - 1));
  let r = rand(W);
  const table: [SlotRole, number][] = [
    ['big', m.weights.big[s]!],
    ['reg', m.weights.reg[s]!],
    ['melon', m.weights.melon],
    ['cherry', m.weights.cherry],
    ['bell', m.weights.bell[s]!],
    ['replay', m.weights.replay],
  ];
  for (const [role, wt] of table) {
    if (r < wt) return role;
    r -= wt;
  }
  return 'miss';
}

/** 設定の抽選（重み 35・25・15・12・8・5） */
export function slotPickSetting(rand: Rand): number {
  const total = SLOT.settingWeights.reduce((a, x) => a + x, 0);
  let r = rand(total);
  for (let i = 0; i < SLOT.settingWeights.length; i++) {
    if (r < SLOT.settingWeights[i]!) return i + 1;
    r -= SLOT.settingWeights[i]!;
  }
  return 1;
}

/** 設定の区間（日本時間の 0・6・12・18 時で区切る通し番号） */
export function slotBlock(now: number): number {
  return Math.floor((now + 9 * 3600_000) / (SLOT.blockHours * 3600_000));
}

/** 区間の始まりの日本時間の表示（例: 「12/02 18:00〜」） */
export function slotBlockLabel(block: number): string {
  const d = new Date(block * SLOT.blockHours * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:00〜`;
}

// ───────────────────────── 停止制御 ─────────────────────────

const mod = (n: number) => ((n % SLOT.reelLen) + SLOT.reelLen) % SLOT.reelLen;
export const slotSym = (reel: number, pos: number): SlotSym => SLOT_REELS[reel]![mod(pos)]!;

/** 中段にそろったもの（なければ null） */
export function slotLine(stops: readonly number[]): { kind: 'big' | 'reg' | 'bell' | 'replay' | 'melon' | 'cherry'; sym: SlotSym } | null {
  const [a, b, c] = [slotSym(0, stops[0]!), slotSym(1, stops[1]!), slotSym(2, stops[2]!)];
  if (a === b && b === c) {
    if (a === 'R7' || a === 'B7') return { kind: 'big', sym: a };
    if (a === 'BAR') return { kind: 'reg', sym: a };
    if (a === 'BELL') return { kind: 'bell', sym: a };
    if (a === 'REPLAY') return { kind: 'replay', sym: a };
    if (a === 'MELON') return { kind: 'melon', sym: a };
  }
  if (a === 'CHERRY') return { kind: 'cherry', sym: a };
  return null;
}

const SMALL_SYM: Partial<Record<SlotRole, SlotSym>> = { bell: 'BELL', replay: 'REPLAY', melon: 'MELON' };
const ALIGN_SYMS: Record<SlotBonusKind, readonly SlotSym[]> = { big: ['R7', 'B7'], reg: ['BAR'] };

/**
 * 1 本のリールの止まる位置（停止制御）。press は押したときに中段にあったコマ。
 * - 小役が当たっていれば、その図柄を中段に引き込む（必ずそろう。4 コマで届かなければ、もっと滑る）
 * - 7・BAR は、当たり（align）があり、押した位置から 4 コマ以内にあればそろえる（目押し）。auto（自動停止）は狙わない
 * - それ以外は、そろわないように止める（蹴飛ばす）。左のリールは、チェリーの当たりのとき以外はチェリーを中段に止めない
 */
export function slotStopPos(reel: number, press: number, role: SlotRole, align: SlotBonusKind | null, stopped: readonly (number | null)[], auto = false): number {
  const p = mod(press);
  const target = SMALL_SYM[role];
  if (target) {
    for (let s = 0; s < SLOT.reelLen; s++) if (slotSym(reel, p + s) === target) return mod(p + s);
  }
  if (role === 'cherry' && reel === 0) {
    for (let s = 0; s < SLOT.reelLen; s++) if (slotSym(0, p + s) === 'CHERRY') return mod(p + s);
  }
  const others = [0, 1, 2].filter((r) => r !== reel && stopped[r] !== null && stopped[r] !== undefined).map((r) => slotSym(r, stopped[r]!));
  // 目押し: 当たりの図柄が 4 コマ以内にあり、止まっているリールと同じ図柄なら引き込む
  if (align && !auto && !target && role !== 'cherry') {
    const syms = ALIGN_SYMS[align];
    for (let s = 0; s <= SLOT.slide; s++) {
      const sym = slotSym(reel, p + s);
      if (syms.includes(sym) && others.every((o) => o === sym)) return mod(p + s);
    }
  }
  // そろわないように止める
  const safe = (pos: number) => {
    const sym = slotSym(reel, pos);
    if (reel === 0 && sym === 'CHERRY' && role !== 'cherry') return false;
    if (others.length === 2 && others[0] === others[1] && others[0] === sym) return false;
    return true;
  };
  for (let s = 0; s <= SLOT.slide; s++) if (safe(p + s)) return mod(p + s);
  for (let s = SLOT.slide + 1; s < SLOT.reelLen; s++) if (safe(p + s)) return mod(p + s);
  return p;
}

// ───────────────────────── 台 ─────────────────────────

export interface SlotData {
  block: number;
  /** 通常のゲーム数（ボーナス中は数えない） */
  games: number;
  big: number;
  reg: number;
  /** 最後のボーナスからのゲーム数 */
  since: number;
  /** ボーナスの履歴（新しい順。g は当たるまでのゲーム数） */
  hist: { kind: SlotBonusKind; g: number }[];
}

export interface SlotSeat {
  pid: string;
  name: string;
  /** 台の中のコイン */
  credits: number;
  /** 最後に何かした時刻（放置の判定） */
  lastAct: number;
  /** 切れた時刻 */
  awaySince: number | null;
  /** 座ってから買ったコイン（立つときの収支に使う。統合カジノ G2 2026-12-11。前の保存にはない） */
  bought?: number;
  /** 座ってからレバーを引いた数 */
  spins?: number;
}

/** 回しているゲーム（内部の当たりは画面に出さない） */
export interface SlotSpin {
  role: SlotRole;
  /** BET を払ったか（リプレイのゲームは払わない） */
  paid: number;
  bonusGame: boolean;
  at: number;
  /** 回し始めたときのリールの位置（自動停止の位置を出すのに使う） */
  from: [number, number, number];
  stops: [number | null, number | null, number | null];
  /** そのゲームで当たったボーナス（ランプの光り方） */
  won: SlotBonusKind | null;
  lamp: 'pre' | 'post' | 'late' | null;
  /** ジャックポット（コイン。第 3 停止で払う） */
  jp: number;
}

export interface SlotMachine {
  id: string;
  model: SlotModelId;
  /** 1 コインの円（統合カジノ G4: 地下 2 階の高額台は ¥10,000。ないときは ¥100） */
  coin?: number;
  /** 設定（非公開） */
  setting: number;
  block: number;
  seat: SlotSeat | null;
  /** 持ち越している当たり（非公開。ランプが光っていれば、見えるのはランプだけ） */
  flag: SlotBonusKind | null;
  lamp: boolean;
  /** ランプが遅れて光るゲーム数（data.games がこれになったら光る） */
  lampAt: number | null;
  bonus: { kind: SlotBonusKind; cap: number; paid: number; games: number } | null;
  /** 次のゲームはリプレイ（BET なし） */
  replay: boolean;
  spin: SlotSpin | null;
  lastLever: number;
  /** 最後に止まった位置（観ている人にも見える） */
  reels: [number, number, number];
  /** 最後のゲームの払い出し */
  lastPay: number;
  cur: SlotData;
  prev: SlotData | null;
  /** 保存の区切り（10 ゲームごと・30 秒ごと・大事なことがあったとき増える） */
  ck: number;
  ckGames: number;
  ckAt: number;
}

export interface SlotJackpot {
  /** 基金（円。BET の 1% = BET の枚数と同じ円） */
  poolYen: number;
  wins: number;
  /** coins はその台のコイン、yen は円（G4 から。前の保存にはない） */
  last: { name: string; coins: number; at: number; machine: string; yen?: number } | null;
}

/** 基金を作る（coin: その基金の台の 1 コインの円。初期基金は 1 万コイン分） */
export function slotNewJackpot(coin: number = SLOT.coinYen): SlotJackpot {
  return { poolYen: SLOT.jpSeedCoins * coin, wins: 0, last: null };
}

/** その台の 1 コインの円（前の保存・地下 1 階の台は ¥100） */
export function slotCoin(m: Pick<SlotMachine, 'coin'>): number {
  return m.coin ?? SLOT.coinYen;
}

const newData = (block: number): SlotData => ({ block, games: 0, big: 0, reg: 0, since: 0, hist: [] });

export function slotNewMachine(id: string, modelId: SlotModelId, now: number, rand: Rand, coin?: number): SlotMachine {
  const block = slotBlock(now);
  return {
    id,
    model: modelId,
    ...(coin !== undefined && coin !== SLOT.coinYen ? { coin } : {}),
    setting: slotPickSetting(rand),
    block,
    seat: null,
    flag: null,
    lamp: false,
    lampAt: null,
    bonus: null,
    replay: false,
    spin: null,
    lastLever: 0,
    reels: [rand(SLOT.reelLen), rand(SLOT.reelLen), rand(SLOT.reelLen)],
    lastPay: 0,
    cur: newData(block),
    prev: null,
    ck: 0,
    ckGames: 0,
    ckAt: now,
  };
}

/** 区間が変わっていれば設定を入れ替え、データを前の区間へ送る（当たりの持ち越しはそのまま） */
export function slotRotate(m: SlotMachine, now: number, rand: Rand): boolean {
  const block = slotBlock(now);
  if (block === m.block) return false;
  // 何区間も空いたとき（誰も遊ばなかった）は、前の区間は空のデータ
  m.prev = block - m.block === 1 ? m.cur : newData(block - 1);
  const played = m.cur.games;
  m.block = block;
  m.setting = slotPickSetting(rand);
  m.cur = newData(block);
  // 遅れて光る告知は、残りのゲーム数のまま新しい区間へ
  if (m.lampAt !== null) m.lampAt = Math.max(0, m.lampAt - played);
  m.ck += 1;
  return true;
}

/** 区切りの保存の印を進める（10 ゲームごと・30 秒ごと） */
function checkpoint(m: SlotMachine, now: number, force = false): void {
  m.ckGames += 1;
  if (force || m.ckGames >= 10 || now - m.ckAt >= 30_000) {
    m.ck += 1;
    m.ckGames = 0;
    m.ckAt = now;
  }
}

export type SlotResult<T = object> = ({ ok: true } & T) | { ok: false; reason: string };

/** 座る（コインは先に買ってある） */
export function slotSit(m: SlotMachine, pid: string, name: string, coins: number, now: number): SlotResult {
  if (m.seat) return { ok: false, reason: 'ほかの人が座っています' };
  m.seat = { pid, name, credits: coins, lastAct: now, awaySince: null, bought: coins, spins: 0 };
  m.lastLever = 0;
  m.ck += 1;
  return { ok: true };
}

/** 立つ（回っているゲームは先に止めて精算する）。残りのコインを返す。当たりやボーナスの続きは台に残る */
export function slotLeave(m: SlotMachine, now: number): number {
  if (!m.seat) return 0;
  if (m.spin) slotFinish(m, now);
  const coins = m.seat.credits;
  m.seat = null;
  m.ck += 1;
  return coins;
}

/** コインを足す */
export function slotAddCoins(m: SlotMachine, coins: number, now: number): void {
  if (!m.seat) return;
  m.seat.credits += coins;
  if (m.seat.bought !== undefined) m.seat.bought += coins;
  m.seat.lastAct = now;
  m.ck += 1;
}

/** リールの位置（回し始めてから ms たったとき。1 分に rpm 回転） */
export function slotReelAt(from: number, ms: number): number {
  return mod(Math.floor(from + (ms / 60_000) * SLOT.rpm * SLOT.reelLen));
}

/**
 * レバー: BET を払い（リプレイなら払わない）、ジャックポットと内部の当たりを抽選してリールを回す。
 * lampNow はレバーで光ったとき true（当たりのゲームの先の告知・遅れていた告知）
 */
export function slotSpin(m: SlotMachine, jp: SlotJackpot, now: number, rand: Rand): SlotResult<{ lampNow: boolean }> {
  const seat = m.seat;
  if (!seat) return { ok: false, reason: '座っていません' };
  if (m.spin) return { ok: false, reason: 'リールが回っています' };
  if (now - m.lastLever < SLOT.waitMs - 50) return { ok: false, reason: 'wait' };
  const model = SLOT_MODELS[m.model];
  const free = m.replay && !m.bonus;
  const paid = free ? 0 : model.bet;
  if (seat.credits < paid) return { ok: false, reason: 'コインが足りません' };
  seat.credits -= paid;
  seat.lastAct = now;
  seat.spins = (seat.spins ?? 0) + 1;
  m.replay = false;
  m.lastLever = now;
  m.lastPay = 0;
  // ジャックポット: BET を払うゲームごとに BET の 1% を積み、積み立て ÷ 基金 の確率で当たる
  let jpCoins = 0;
  if (paid > 0) {
    const coin = slotCoin(m);
    const c = (paid * coin) / 100;
    jp.poolYen += c;
    if (rand(jp.poolYen) < c) {
      jpCoins = Math.floor(jp.poolYen / coin);
      jp.poolYen = SLOT.jpSeedCoins * coin + (jp.poolYen % coin);
      jp.wins += 1;
      jp.last = { name: seat.name, coins: jpCoins, at: now, machine: m.id, yen: jpCoins * coin };
    }
  }
  let role: SlotRole;
  let won: SlotBonusKind | null = null;
  let lamp: SlotSpin['lamp'] = null;
  let lampNow = false;
  if (m.bonus) {
    role = rand(W) < model.bonusHit ? 'bell' : 'miss';
  } else {
    m.cur.games += 1;
    m.cur.since += 1;
    role = slotLottery(m.model, m.setting, rand);
    if (role === 'big' || role === 'reg') {
      if (m.flag) role = 'miss';
      else {
        won = role;
        m.flag = role;
        // 告知: 3 割は遅れて光る。残りは第 3 停止（8 割）かレバー（2 割）
        if (rand(1000) < SLOT.lateRatio * 1000) {
          lamp = 'late';
          m.lampAt = m.cur.games + SLOT.lateMin + rand(SLOT.lateMax - SLOT.lateMin + 1);
        } else if (rand(1000) < SLOT.preRatio * 1000) {
          lamp = 'pre';
          m.lamp = true;
          lampNow = true;
        } else lamp = 'post';
      }
    }
    // 遅れていた告知
    if (m.flag && !m.lamp && m.lampAt !== null && m.cur.games >= m.lampAt) {
      m.lamp = true;
      m.lampAt = null;
      lampNow = true;
    }
  }
  m.spin = { role, paid, bonusGame: !!m.bonus, at: now, from: [...m.reels], stops: [null, null, null], won, lamp, jp: jpCoins };
  checkpoint(m, now, won !== null || jpCoins > 0 || lampNow);
  return { ok: true, lampNow };
}

export interface SlotGameEnd {
  line: ReturnType<typeof slotLine>;
  pay: number;
  jp: number;
  bonusStart: SlotBonusKind | null;
  bonusEnd: SlotBonusKind | null;
  lampNow: boolean;
  replay: boolean;
}

/** リールを 1 本止める。3 本止まったらゲームの結果を返す */
export function slotStop(m: SlotMachine, reel: number, press: number, now: number, auto = false): SlotResult<{ pos: number; end: SlotGameEnd | null }> {
  const sp = m.spin;
  if (!sp) return { ok: false, reason: 'リールが回っていません' };
  if (!Number.isInteger(reel) || reel < 0 || reel > 2) return { ok: false, reason: 'リールが不正です' };
  if (sp.stops[reel] !== null) return { ok: false, reason: 'もう止まっています' };
  if (!Number.isInteger(press) || press < 0 || press >= SLOT.reelLen) return { ok: false, reason: '位置が不正です' };
  if (m.seat) m.seat.lastAct = now;
  // そろえられる当たり: 持ち越し中（このゲームの抽選がはずれ）か、このゲームで当たった
  const align = sp.bonusGame ? null : sp.won ?? (sp.role === 'miss' ? m.flag : null);
  const pos = slotStopPos(reel, press, sp.role, align, sp.stops, auto);
  sp.stops[reel] = pos;
  if (sp.stops.some((s) => s === null)) return { ok: true, pos, end: null };
  return { ok: true, pos, end: finishGame(m, now) };
}

function finishGame(m: SlotMachine, now: number): SlotGameEnd {
  const sp = m.spin!;
  const model = SLOT_MODELS[m.model];
  const stops = sp.stops as [number, number, number];
  m.reels = [...stops];
  const line = slotLine(stops);
  let pay = 0;
  let bonusStart: SlotBonusKind | null = null;
  let bonusEnd: SlotBonusKind | null = null;
  let lampNow = false;
  let replay = false;
  if (sp.bonusGame && m.bonus) {
    const b = m.bonus;
    b.games += 1;
    if (line?.kind === 'bell') pay = Math.min(model.bonusPay, b.cap - b.paid);
    b.paid += pay;
    if (b.paid >= b.cap) {
      bonusEnd = b.kind;
      m.bonus = null;
    }
  } else if (line?.kind === 'big' || line?.kind === 'reg') {
    // そろった: ボーナスへ（ランプは消え、データに記録）
    const kind = line.kind;
    bonusStart = kind;
    m.flag = null;
    m.lamp = false;
    m.lampAt = null;
    m.bonus = { kind, cap: kind === 'big' ? model.bigCap : model.regCap, paid: 0, games: 0 };
    m.cur[kind] += 1;
    m.cur.hist.unshift({ kind, g: m.cur.since });
    m.cur.hist = m.cur.hist.slice(0, SLOT.histMax);
    m.cur.since = 0;
  } else if (line) {
    if (line.kind === 'replay') replay = true;
    else pay = model.pay[line.kind as 'bell' | 'cherry' | 'melon'];
  }
  if (replay) m.replay = true;
  // 第 3 停止で光る告知（そろわなかったとき）
  if (sp.lamp === 'post' && m.flag && !m.lamp) {
    m.lamp = true;
    lampNow = true;
  }
  if (m.seat) m.seat.credits += pay + sp.jp;
  m.lastPay = pay + sp.jp;
  const jp = sp.jp;
  m.spin = null;
  if (bonusStart || bonusEnd || lampNow || jp > 0) checkpoint(m, now, true);
  return { line, pay, jp, bonusStart, bonusEnd, lampNow, replay };
}

/** 回っているゲームを自動で止めて終える（放置・切断・精算・サーバーの再起動。7・BAR は狙わない） */
export function slotFinish(m: SlotMachine, now: number): SlotGameEnd | null {
  const sp = m.spin;
  if (!sp) return null;
  let end: SlotGameEnd | null = null;
  for (let r = 0; r < 3; r++) {
    if (sp.stops[r] !== null) continue;
    const press = slotReelAt(sp.from[r]!, now - sp.at);
    const res = slotStop(m, r, press, now, true);
    if (res.ok && res.end) end = res.end;
  }
  return end;
}

/** 放置: 回したまま 30 秒止めなければ自動で止める */
export function slotTick(m: SlotMachine, now: number): SlotGameEnd | null | false {
  if (m.spin && now - m.spin.at >= SLOT.autoStopMs) return slotFinish(m, now);
  return false;
}

// ───────────────────────── 画面に出す形 ─────────────────────────

export interface SlotView {
  id: string;
  game: 'slot';
  model: SlotModelId;
  /** idle: 止まっている・spin: 回っている・bonus: ボーナス中（止まっている） */
  phase: 'idle' | 'spin' | 'bonus';
  name: string;
  bet: number;
  /** 1 コインの円 */
  coin: number;
  bigCap: number;
  regCap: number;
  note: string;
  /** credits は座っている本人にだけ出す（ほかの人には null） */
  seat: { pid: string; name: string; credits: number | null; away: boolean } | null;
  lamp: boolean;
  bonus: { kind: SlotBonusKind; cap: number; paid: number; games: number } | null;
  replay: boolean;
  /** 回っているゲーム（止まったリールの位置だけ。内部の当たりは出さない） */
  spin: { at: number; from: [number, number, number]; stops: (number | null)[]; bonusGame: boolean } | null;
  reels: [number, number, number];
  lastPay: number;
  lastLever: number;
  cur: SlotData;
  prev: SlotData | null;
  /** 基金（この台のコインの枚数と円） */
  jp: { coins: number; yen: number; last: SlotJackpot['last'] };
}

export function slotView(m: SlotMachine, jp: SlotJackpot, viewer: string | null = null): SlotView {
  const model = SLOT_MODELS[m.model];
  const coin = slotCoin(m);
  return {
    id: m.id,
    game: 'slot',
    model: m.model,
    phase: m.spin ? 'spin' : m.bonus ? 'bonus' : 'idle',
    name: model.name,
    bet: model.bet,
    coin,
    bigCap: model.bigCap,
    regCap: model.regCap,
    note: model.note,
    seat: m.seat ? { pid: m.seat.pid, name: m.seat.name, credits: viewer === m.seat.pid ? m.seat.credits : null, away: m.seat.awaySince !== null } : null,
    lamp: m.lamp,
    bonus: m.bonus ? { ...m.bonus } : null,
    replay: m.replay && !m.bonus,
    spin: m.spin ? { at: m.spin.at, from: [...m.spin.from], stops: [...m.spin.stops], bonusGame: m.spin.bonusGame } : null,
    reels: [...m.reels],
    lastPay: m.lastPay,
    lastLever: m.lastLever,
    cur: { ...m.cur, hist: m.cur.hist.map((x) => ({ ...x })) },
    prev: m.prev ? { ...m.prev, hist: m.prev.hist.map((x) => ({ ...x })) } : null,
    jp: { coins: Math.floor(jp.poolYen / coin), yen: Math.floor(jp.poolYen / coin) * coin, last: jp.last },
  };
}

/** 保存が要る中身（お金・席・当たり・ボーナス・区切り）。これが変わったときだけ保存する */
export function slotSig(m: SlotMachine): unknown {
  return [m.ck, m.seat?.pid ?? null, m.flag, m.lamp, m.bonus?.kind ?? null, m.block];
}
