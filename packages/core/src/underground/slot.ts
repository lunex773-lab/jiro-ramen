// 地下カジノのスロット（オーナーの指示 2026-12-02・スロットシステム詳細設計書 v1.0）。
// 日本のパチスロの A タイプ風の 3 リール・中段 1 ライン（統合修正 v2.0 で中段＋斜め 2 ライン・1〜3BET。下の PHASE 3）。名前・図柄・ランプ・音はオリジナル（実在機種のものは使わない）。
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
//   - 統合修正 v2.0 PHASE 3（2026-12-16・オーナーの判断 Q5〜Q7）: 中段＋斜め 2 ライン（右下がり・右上がり）が 1〜3BET のどれでも有効。
//     BET は機種の基本の BET × 1〜3。役の抽選は 1 ゲーム 1 回で、停止制御は抽選した役だけを 3 ラインのどこかにそろえ、ほかの役はどのラインにもそろえない。
//     同じ役が複数のラインにそろっても払い出しは 1 回で、払い出しに BET の倍率を掛ける（機械割は変わらない。BIG・REG・機械割は今の値のまま）。
//     ボーナスの大きさ（上限・ボーナス中の BET と払い出し）は、当たりを引いたゲームの倍率で決まる（当たったあとに BET を上げても増えない）。
//     リプレイは当たったゲームと同じ倍率で次の 1 ゲームを回す。最近 10 ゲームの記録（BET・払い出し・そろった役とライン）を台に残す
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
  /** BET の倍率（1〜3BET。統合修正 v2.0 SLOT-003） */
  mults: [1, 2, 3],
  /** 最近のゲームの記録（新しい順） */
  logMax: 10,
} as const;

const W = 65536;
const w = (d: number) => Math.round(W / d);

/** リール配列（左・中・右。各 21 コマ。止まった位置の図柄が中段に来る。上段は +1、下段は −1） */
export const SLOT_REELS: readonly (readonly SlotSym[])[] = [
  ['R7', 'BELL', 'REPLAY', 'CHERRY', 'BELL', 'MELON', 'REPLAY', 'BAR', 'BELL', 'REPLAY', 'CHERRY', 'BELL', 'B7', 'REPLAY', 'BELL', 'MELON', 'CHERRY', 'BELL', 'REPLAY', 'BAR', 'BELL'],
  ['R7', 'REPLAY', 'BELL', 'MELON', 'REPLAY', 'BELL', 'BAR', 'REPLAY', 'BELL', 'CHERRY', 'REPLAY', 'BELL', 'B7', 'REPLAY', 'BELL', 'MELON', 'REPLAY', 'BELL', 'BAR', 'BELL', 'REPLAY'],
  ['R7', 'BELL', 'REPLAY', 'BELL', 'MELON', 'REPLAY', 'BELL', 'BAR', 'REPLAY', 'BELL', 'CHERRY', 'REPLAY', 'B7', 'BELL', 'REPLAY', 'BELL', 'MELON', 'REPLAY', 'BAR', 'BELL', 'REPLAY'],
];

/**
 * 有効ライン（統合修正 v2.0 SLOT-002。オーナーの判断 Q7: 1〜3BET のどれでも 3 本とも有効）。
 * rows は左・中・右のリールの段（+1 = 上段・0 = 中段・−1 = 下段。止まった位置のコマが中段）
 */
export const SLOT_LINES: readonly { id: 'mid' | 'down' | 'up'; name: string; rows: readonly [number, number, number] }[] = [
  { id: 'mid', name: '中段', rows: [0, 0, 0] },
  { id: 'down', name: '右下がり', rows: [1, 0, -1] },
  { id: 'up', name: '右上がり', rows: [-1, 0, 1] },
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

export type SlotKind = 'big' | 'reg' | 'bell' | 'replay' | 'melon' | 'cherry';
const KIND_BIT: Record<SlotKind, number> = { big: 1, reg: 2, bell: 4, replay: 8, melon: 16, cherry: 32 };
/** 抽選した役がそろえるもの（はずれ・BIG・REG の抽選のゲームは小役をそろえない） */
const ROLE_GOAL: Partial<Record<SlotRole, number>> = { bell: KIND_BIT.bell, replay: KIND_BIT.replay, melon: KIND_BIT.melon, cherry: KIND_BIT.cherry };

/** 1 本のラインの図柄（左・中・右）でそろったもの */
function lineKind(a: SlotSym, b: SlotSym, c: SlotSym): SlotKind | null {
  if (a === b && b === c) {
    if (a === 'R7' || a === 'B7') return 'big';
    if (a === 'BAR') return 'reg';
    if (a === 'BELL') return 'bell';
    if (a === 'REPLAY') return 'replay';
    if (a === 'MELON') return 'melon';
  }
  // チェリーは左のリールだけで成立（左のリールの 3 段は、どれもどれかのラインに乗る）
  if (a === 'CHERRY') return 'cherry';
  return null;
}

/** そろったもの（3 本のラインのビットの和。どのラインかは問わない） */
function maskOf(s0: number, s1: number, s2: number): number {
  let m = 0;
  for (const L of SLOT_LINES) {
    const k = lineKind(slotSym(0, s0 + L.rows[0]), slotSym(1, s1 + L.rows[1]), slotSym(2, s2 + L.rows[2]));
    if (k) m |= KIND_BIT[k];
  }
  return m;
}

/** 1 本のラインだけのそろったもの */
function lineMaskOf(line: number, s0: number, s1: number, s2: number): number {
  const L = SLOT_LINES[line]!;
  const k = lineKind(slotSym(0, s0 + L.rows[0]), slotSym(1, s1 + L.rows[1]), slotSym(2, s2 + L.rows[2]));
  return k ? KIND_BIT[k] : 0;
}

/**
 * 止まった位置で 3 本のラインにそろったもの（なければ null）。lines はそろったライン（0 = 中段・1 = 右下がり・2 = 右上がり）。
 * 停止制御で 1 ゲームにそろうのは抽選した 1 つの役だけ。同じ役が複数のラインにそろっても払い出しは 1 回
 */
export function slotLine(stops: readonly number[]): { kind: SlotKind; sym: SlotSym; lines: number[] } | null {
  let hit: { kind: SlotKind; sym: SlotSym; lines: number[] } | null = null;
  for (let i = 0; i < SLOT_LINES.length; i++) {
    const L = SLOT_LINES[i]!;
    const syms = [0, 1, 2].map((r) => slotSym(r, stops[r]! + L.rows[r]!)) as [SlotSym, SlotSym, SlotSym];
    const kind = lineKind(...syms);
    if (!kind) continue;
    if (hit === null || KIND_BIT[kind] < KIND_BIT[hit.kind]) hit = { kind, sym: kind === 'cherry' ? 'CHERRY' : syms[0], lines: [i] };
    else if (hit.kind === kind) hit.lines.push(i);
  }
  return hit;
}

// 停止制御の表: 3 本のリールの止まる位置の全部（21×21×21）で、3 ラインにそろうもの。
// 「ここで止めたら、残りのリールをどこかで止めて、そろうものをちょうど goal にできるか」を、止まったリールの数ごとに先に数えておく
const NN = 21;
let OUT: Uint8Array | null = null;
function outTable(): Uint8Array {
  if (OUT) return OUT;
  const o = new Uint8Array(NN * NN * NN);
  for (let a = 0; a < NN; a++) for (let b = 0; b < NN; b++) for (let c = 0; c < NN; c++) o[(a * NN + b) * NN + c] = maskOf(a, b, c);
  return (OUT = o);
}
interface Feas {
  any: boolean;
  /** 1 本だけ止まっている: [reel * NN + pos] */
  one: Uint8Array;
  /** 2 本止まっている: [pair * NN * NN + posA * NN + posB]（pair: 0 = 左と中・1 = 左と右・2 = 中と右） */
  two: Uint8Array;
}
const FEAS = new Map<string, Feas>();
/** goal: そろうものの全体。line: そのうえで、このラインに goal の役がそろうこと（目押しで中段を先に狙う） */
function feasOf(goal: number, line: number | null): Feas {
  const key = `${goal}:${line ?? '-'}`;
  const hit = FEAS.get(key);
  if (hit) return hit;
  const out = outTable();
  const f: Feas = { any: false, one: new Uint8Array(3 * NN), two: new Uint8Array(3 * NN * NN) };
  for (let a = 0; a < NN; a++)
    for (let b = 0; b < NN; b++)
      for (let c = 0; c < NN; c++) {
        if (out[(a * NN + b) * NN + c] !== goal) continue;
        if (line !== null && lineMaskOf(line, a, b, c) !== goal) continue;
        f.any = true;
        f.one[a] = 1;
        f.one[NN + b] = 1;
        f.one[2 * NN + c] = 1;
        f.two[a * NN + b] = 1;
        f.two[NN * NN + a * NN + c] = 1;
        f.two[2 * NN * NN + b * NN + c] = 1;
      }
  FEAS.set(key, f);
  return f;
}
/** 止まった位置（null はまだ回っている）から、そろうものをちょうど goal にできるか */
function feasible(goal: number, stops: readonly (number | null)[], line: number | null = null): boolean {
  const known = [0, 1, 2].filter((r) => stops[r] !== null && stops[r] !== undefined);
  if (known.length === 3) {
    const [a, b, c] = stops as number[];
    return outTable()[(a! * NN + b!) * NN + c!] === goal && (line === null || lineMaskOf(line, a!, b!, c!) === goal);
  }
  const f = feasOf(goal, line);
  if (known.length === 0) return f.any;
  if (known.length === 1) return f.one[known[0]! * NN + stops[known[0]!]!] === 1;
  const [r1, r2] = known as [number, number];
  const pair = r1 === 0 ? (r2 === 1 ? 0 : 1) : 2;
  return f.two[pair * NN * NN + stops[r1]! * NN + stops[r2]!] === 1;
}

// すべり 4 コマ以内で止める表（敵対的に数える）。止まった位置（各リール 0〜20、まだ回っているリールは 21）ごとに、
// 「残りのリールを、どの順で・どこで押されても、4 コマ以内のすべりで最後にそろうものを accept にできるか」を 1 にする。
// はずれ（何もそろえない）と目押し（何もそろえないか 7・BAR だけ）は、この表の 1 の位置だけを渡り歩くので、すべりが 4 コマを超えない
const NS = NN + 1;
const SAFE = new Map<number, Uint8Array>();
/** accept: 3 本とも止まったときに許す、そろうもののビット（0 = 何もそろわない。7・BAR の目押しは 0 か当たりのビット） */
function safeOf(alt: number): Uint8Array {
  const hit = SAFE.get(alt);
  if (hit) return hit;
  const out = outTable();
  const ok = new Uint8Array(NS * NS * NS);
  const idx = (a: number, b: number, c: number) => (a * NS + b) * NS + c;
  for (let a = 0; a < NN; a++)
    for (let b = 0; b < NN; b++)
      for (let c = 0; c < NN; c++) {
        const m = out[(a * NN + b) * NN + c]!;
        ok[idx(a, b, c)] = m === 0 || (alt !== 0 && m === alt) ? 1 : 0;
      }
  // 止まっている本数の多い順（2 本 → 1 本 → 0 本）に、残りのどのリールをどこで押しても 4 コマ以内に 1 の位置があるか
  for (const stoppedCount of [2, 1, 0])
    for (let a = 0; a < NS; a++)
      for (let b = 0; b < NS; b++)
        for (let c = 0; c < NS; c++) {
          const st = [a, b, c];
          if (st.filter((x) => x < NN).length !== stoppedCount) continue;
          let good = true;
          for (let r = 0; r < 3 && good; r++) {
            if (st[r]! < NN) continue;
            for (let pr = 0; pr < NN && good; pr++) {
              let any = false;
              for (let s = 0; s <= SLOT.slide && !any; s++) {
                const nx = [...st];
                nx[r] = (pr + s) % NN;
                if (ok[idx(nx[0]!, nx[1]!, nx[2]!)]) any = true;
              }
              if (!any) good = false;
            }
          }
          ok[idx(a, b, c)] = good ? 1 : 0;
        }
  SAFE.set(alt, ok);
  return ok;
}
function safe(alt: number, stops: readonly (number | null)[]): boolean {
  const v = [0, 1, 2].map((r) => (stops[r] === null || stops[r] === undefined ? NN : stops[r]!));
  return safeOf(alt)[(v[0]! * NS + v[1]!) * NS + v[2]!] === 1;
}

/**
 * 1 本のリールの止まる位置（停止制御）。press は押したときに中段にあったコマ。3 ライン（中段・右下がり・右上がり）を見る。
 * - 小役が当たっていれば、その役を 3 ラインのどれかにそろえる（必ずそろう。4 コマで届かなければ、もっと滑る）。ほかの役はどのラインにもそろえない
 * - 7・BAR は、当たり（align）があり、押した位置から 4 コマ以内でそろえられるならそろえる（目押し。中段を先に狙い、届かなければ斜め）。auto（自動停止）は狙わない
 * - それ以外は、どのラインにも何もそろわないように止める（蹴飛ばす。左のリールの見える 3 段にチェリーも出さない）。
 *   はずれと目押しは、残りのリールをどの順・どこで押されても 4 コマ以内で止められる位置だけを選ぶ（すべりは 4 コマを超えない）
 */
export function slotStopPos(reel: number, press: number, role: SlotRole, align: SlotBonusKind | null, stopped: readonly (number | null)[], auto = false): number {
  const p = mod(press);
  const goal = ROLE_GOAL[role] ?? 0;
  const at = (pos: number) => {
    const s = [...stopped] as (number | null)[];
    while (s.length < 3) s.push(null);
    s[reel] = pos;
    return s;
  };
  if (goal === 0) {
    const alt = align && !auto ? KIND_BIT[align] : 0;
    // 目押し: 当たりがあれば、ラインは中段から順に、4 コマ以内でそろえられる位置を探す
    if (alt !== 0)
      for (let line = 0; line < SLOT_LINES.length; line++)
        for (let s = 0; s <= SLOT.slide; s++) {
          const st = at(mod(p + s));
          if (safe(alt, st) && feasible(alt, st, line)) return mod(p + s);
        }
    // 何もそろえない（すべり 4 コマ以内）
    for (let s = 0; s <= SLOT.slide; s++) if (safe(alt, at(mod(p + s)))) return mod(p + s);
  }
  // 小役はその役だけ、はずれ（表の外に出たときだけ）は何もそろわない位置（近い順）
  for (let s = 0; s < SLOT.reelLen; s++) if (feasible(goal, at(mod(p + s)))) return mod(p + s);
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
  /** BET の倍率（1〜3。リプレイ・ボーナス中は決まった倍率。前の保存にはない） */
  mult?: number;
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
  /** 当たりを引いたゲームの BET の倍率（非公開。ボーナスの大きさ。前の保存にはない = 1） */
  flagMult?: number;
  lamp: boolean;
  /** ランプが遅れて光るゲーム数（data.games がこれになったら光る） */
  lampAt: number | null;
  /** ボーナス中（mult: ボーナスの BET の倍率。前の保存にはない = 1） */
  bonus: { kind: SlotBonusKind; cap: number; paid: number; games: number; mult?: number } | null;
  /** 次のゲームはリプレイ（BET なし） */
  replay: boolean;
  /** リプレイの BET の倍率（当たったゲームと同じ。前の保存にはない = 1） */
  replayMult?: number;
  /** 最近のゲームの記録（新しい順に logMax 件。統合修正 v2.0 SLOT-003） */
  log?: SlotLogEntry[];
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

/** 1 ゲームの記録（短い名前で保存を小さく） */
export interface SlotLogEntry {
  at: number;
  /** BET の倍率 */
  m: number;
  /** 払った BET（コイン。リプレイは 0） */
  b: number;
  /** 払い出し（コイン。ジャックポットを除く） */
  p: number;
  /** そろった役（なければ null） */
  k: SlotKind | null;
  /** そろったライン（ビット: 1 = 中段・2 = 右下がり・4 = 右上がり） */
  l: number;
  /** ボーナス中のゲーム */
  bn?: SlotBonusKind;
  /** ジャックポット（コイン） */
  j?: number;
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
  // 最近のゲームの記録は座った人ごと（前の人の記録は消す）
  delete m.log;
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
 * 次のゲームの BET（統合修正 v2.0 SLOT-003）。mult は選んだ倍率（1〜3）。
 * ボーナス中はボーナスの倍率、リプレイは当たったゲームの倍率（BET なし）で決まり、選んだ倍率は使わない（locked）
 */
export function slotNextBet(m: Pick<SlotMachine, 'model' | 'bonus' | 'replay' | 'replayMult'>, mult: number): { mult: number; coins: number; locked: 'bonus' | 'replay' | null } {
  const bet = SLOT_MODELS[m.model].bet;
  if (m.bonus) {
    const k = m.bonus.mult ?? 1;
    return { mult: k, coins: bet * k, locked: 'bonus' };
  }
  if (m.replay) return { mult: m.replayMult ?? 1, coins: 0, locked: 'replay' };
  const k = (SLOT.mults as readonly number[]).includes(mult) ? mult : 1;
  return { mult: k, coins: bet * k, locked: null };
}

/**
 * レバー: BET を払い（リプレイなら払わない）、ジャックポットと内部の当たりを抽選してリールを回す。
 * lampNow はレバーで光ったとき true（当たりのゲームの先の告知・遅れていた告知）
 */
export function slotSpin(m: SlotMachine, jp: SlotJackpot, now: number, rand: Rand, mult = 1): SlotResult<{ lampNow: boolean }> {
  const seat = m.seat;
  if (!seat) return { ok: false, reason: '座っていません' };
  if (m.spin) return { ok: false, reason: 'リールが回っています' };
  if (now - m.lastLever < SLOT.waitMs - 50) return { ok: false, reason: 'wait' };
  if (!(SLOT.mults as readonly number[]).includes(mult)) return { ok: false, reason: 'BET は 1〜3BET から選びます' };
  const model = SLOT_MODELS[m.model];
  const next = slotNextBet(m, mult);
  const paid = next.coins;
  if (seat.credits < paid) return { ok: false, reason: `コインが足りません（${next.mult}BET は ${paid}枚）` };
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
        // ボーナスの大きさは、当たりを引いたこのゲームの倍率で決まる
        if (next.mult !== 1) m.flagMult = next.mult;
        else delete m.flagMult;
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
  m.spin = { role, paid, bonusGame: !!m.bonus, at: now, from: [...m.reels], stops: [null, null, null], won, lamp, jp: jpCoins, ...(next.mult !== 1 ? { mult: next.mult } : {}) };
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
  // 払い出しは 1 回 × BET の倍率（同じ役が複数のラインにそろっても 1 回）
  const k = sp.mult ?? 1;
  let pay = 0;
  let bonusStart: SlotBonusKind | null = null;
  let bonusEnd: SlotBonusKind | null = null;
  let lampNow = false;
  let replay = false;
  if (sp.bonusGame && m.bonus) {
    const b = m.bonus;
    b.games += 1;
    if (line?.kind === 'bell') pay = Math.min(model.bonusPay * k, b.cap - b.paid);
    b.paid += pay;
    if (b.paid >= b.cap) {
      bonusEnd = b.kind;
      m.bonus = null;
    }
  } else if (line?.kind === 'big' || line?.kind === 'reg') {
    // そろった: ボーナスへ（ランプは消え、データに記録）
    const kind = line.kind;
    bonusStart = kind;
    // ボーナスの大きさは、当たりを引いたゲームの倍率（そろえたゲームの倍率ではない）
    const bk = m.flagMult ?? 1;
    m.flag = null;
    delete m.flagMult;
    m.lamp = false;
    m.lampAt = null;
    m.bonus = { kind, cap: (kind === 'big' ? model.bigCap : model.regCap) * bk, paid: 0, games: 0, ...(bk !== 1 ? { mult: bk } : {}) };
    m.cur[kind] += 1;
    m.cur.hist.unshift({ kind, g: m.cur.since });
    m.cur.hist = m.cur.hist.slice(0, SLOT.histMax);
    m.cur.since = 0;
  } else if (line) {
    if (line.kind === 'replay') replay = true;
    else pay = model.pay[line.kind as 'bell' | 'cherry' | 'melon'] * k;
  }
  if (replay) {
    m.replay = true;
    if (k !== 1) m.replayMult = k;
    else delete m.replayMult;
  }
  // 最近のゲームの記録
  const log = (m.log ??= []);
  log.unshift({
    at: now,
    m: k,
    b: sp.paid,
    p: pay,
    k: line?.kind ?? null,
    l: line ? line.lines.reduce((a, i) => a | (1 << i), 0) : 0,
    ...(sp.bonusGame && m.bonus ? { bn: m.bonus.kind } : sp.bonusGame && bonusEnd ? { bn: bonusEnd } : {}),
    ...(sp.jp > 0 ? { j: sp.jp } : {}),
  });
  if (log.length > SLOT.logMax) log.length = SLOT.logMax;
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
  bonus: { kind: SlotBonusKind; cap: number; paid: number; games: number; mult?: number } | null;
  replay: boolean;
  /** リプレイの BET の倍率（リプレイでないときは 1） */
  replayMult: number;
  /** 選べる BET の倍率（1〜3BET） */
  mults: number[];
  /** 最近のゲームの記録（新しい順。座っている本人にだけ。ほかの人には空） */
  log: SlotLogEntry[];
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
    replayMult: m.replay && !m.bonus ? (m.replayMult ?? 1) : 1,
    mults: [...SLOT.mults],
    // 最近のゲームの記録は座っている本人にだけ出す
    log: viewer !== null && m.seat?.pid === viewer ? (m.log ?? []).map((x) => ({ ...x })) : [],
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
