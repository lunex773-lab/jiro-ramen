// 地下 2 階のピットフォール（2026-12-15。計画 docs/PITFALL_PLAN.md。オーナーの文書「TRAP GRID」Version 1.0・2.0 と質問への回答）。
//
// ■ 決まり
//   ・2 人の勝負。盤は横 8（列 A〜H）・縦 10（2026-12-16 オーナーの手描きの図）: 手前の 1 行がスタートの行、奥の 1 行がゴールの行、
//     間の 8×8（行 1〜8）が罠の場所。こまはスタートの行の左端から始まり、ゴールの行のどのマスに入ってもゴール。
//     上下左右に 1 マスずつ動く（その場にとどまることはできない。戻るのは自由。スタートの行の中も歩ける）
//   ・それぞれが相手用の盤に罠を 7 個置く: 通常の穴 5（2026-12-16 に 6 から変更）・ステルスの穴 1・フェイクの穴 1。1 マスに 1 個、
//     罠の場所（行 1〜8）にだけ置ける（スタートとゴールの行には置けない）
//   ・置ける形は、通常とステルスを通れない・フェイクを通れるとして、スタートからゴールまでの最短が **20 手以内**（BFS）のものだけ
//   ・置く時間は **60 秒**。置き終わらなければ、置いた分は残して残りを暗号の乱数で置き、確定する（オーナーの回答）
//   ・2 人とも確定したら 3 秒数えて、**同時に**相手の盤を攻略する。時間は **120 秒**（サーバーが数える。切れていても進む）
//   ・通常かフェイクの穴の **上下左右**（4 方向。Version 2.0）のマスに入ると、そのマスが **1 度だけ** 光る（何度入っても 2 度目は光らない。
//     穴がいくつ隣にあっても同じ光。始まった時にスタートのマスも調べる）。ステルスの穴は光らせない。光は攻略している本人にだけ見せる
//   ・通常かステルスの穴を踏むと落ちて失敗。フェイクは沈むだけで続けられ、床と同じに扱う（踏むたびに数え、隣の穴で 1 度だけ光る。オーナーの回答）
//   ・**先にゴールした人の勝ち**で、その時点で勝負を終えて両方の罠を公開する（オーナーの回答）。片方が失敗しても、もう片方はゴールか失敗まで続け、
//     ゴールすれば勝ち、失敗（落ちる・時間切れ・途中で立つ）なら引き分け。同時に始めるので「両方ゴール」にはならない
//   ・賭け金は **同じ額**（先に座った人が決める。最低 ¥100,000・上限なし）。座る時に払い、勝った人が 2 人分、引き分けはそれぞれに返す（場代なし）
//   ・途中で席を立つ・地下から出る: 置いている間（数えている間も）は勝負を中止してその人に返す（残った人は払ったまま次の相手を待つ）。
//     攻略中は失敗（落ちたのと同じ）
//   ・勝負のあと 30 秒の間に 2 人とも「もう一度」を押したら（押す時に同じ額を払う）次の勝負。押さなかった人は席を立つ
//   ・相手がいないときは座って待つだけ。待っている人が 60 秒切れたままなら返して席を立たせる
// この決まりは純粋な関数で、お金は「戻す」の指示（BjMoney）として返し、地下のサーバーが市場の会社のお金を動かしてから当てる（鍵つきで一度だけ）。
// 罠の場所は、結果が出るまで様子（pfView）にだれの分も入れない（置いた本人の置き途中の形だけは本人に返す）

import type { BjMoney, Rand } from './blackjack';

export const PF = {
  /** 盤の横（列 A〜H）と縦（行 0 はスタートの行・1〜8 は罠の場所・9 はゴールの行） */
  w: 8,
  h: 10,
  /** スタート（スタートの行の左端）。ゴールはいちばん奥の行のどこでも（pfIsGoal） */
  start: 0,
  /** 罠の数 */
  normal: 5,
  stealth: 1,
  fake: 1,
  /** スタートからゴールまでの最短（手）の上限 */
  maxPath: 20,
  minBetDefault: 100_000,
  /** 罠を置く時間 */
  placeMs: 60_000,
  /** 置き終わってから始まるまで（3・2・1） */
  countMs: 3_000,
  /** 攻略の時間（Version 2.0: 120 秒） */
  attackMs: 120_000,
  /** 結果のあと「もう一度」を待つ時間 */
  againMs: 30_000,
  /** 1 人で待っている人が切れたまま席を立たせるまで */
  awayMs: 60_000,
  /** 結果に出す歩いた道の上限（120 秒で動ける数より十分多い） */
  pathMax: 800,
  /** 賭け金の上限（通信の決まりの上限。2 人分を足しても安全な整数） */
  maxBet: 1e13,
} as const;

export type PfTrapKind = 'normal' | 'stealth' | 'fake';
export type PfDir = 'u' | 'd' | 'l' | 'r';

/** 罠の置き方（置いている途中は数が足りなくてよい。stealth・fake は置いていなければ null） */
export interface PfPlacement {
  normal: number[];
  stealth: number | null;
  fake: number | null;
}

// ───────────────────────── 盤 ─────────────────────────

export const pfX = (c: number): number => c % PF.w;
export const pfY = (c: number): number => Math.floor(c / PF.w);
export const pfCell = (x: number, y: number): number => y * PF.w + x;
/** マスの数（スタートとゴールの行を含む） */
export const PF_CELLS = PF.w * PF.h;
export const pfIsCell = (c: unknown): c is number => typeof c === 'number' && Number.isInteger(c) && c >= 0 && c < PF_CELLS;
/** ゴールの行（いちばん奥）のマス */
export const pfIsGoal = (c: number): boolean => pfY(c) === PF.h - 1;
/** 罠を置ける場所（スタートとゴールの行の間の 8×8） */
export const pfIsTrapCell = (c: unknown): c is number => pfIsCell(c) && pfY(c) >= 1 && pfY(c) <= PF.h - 2;

/** 座標の名前（罠の場所は A1〜H8。スタートとゴールの行は「スタート」「ゴール」） */
export function pfLabel(c: number): string {
  const y = pfY(c);
  if (y === 0) return 'スタート';
  if (y === PF.h - 1) return 'ゴール';
  return `${'ABCDEFGH'[pfX(c)]}${y}`;
}

/** 動いた先（盤の外なら null）。「上」は奥（行 +1）、「右」は列 +1 */
export function pfStep(c: number, dir: PfDir): number | null {
  const x = pfX(c) + (dir === 'r' ? 1 : dir === 'l' ? -1 : 0);
  const y = pfY(c) + (dir === 'u' ? 1 : dir === 'd' ? -1 : 0);
  return x < 0 || y < 0 || x >= PF.w || y >= PF.h ? null : pfCell(x, y);
}

/** 上下左右の隣（盤の外は入れない） */
export function pfNeighbors(c: number): number[] {
  const out: number[] = [];
  for (const d of ['u', 'd', 'l', 'r'] as const) {
    const n = pfStep(c, d);
    if (n !== null) out.push(n);
  }
  return out;
}

export function pfEmpty(): PfPlacement {
  return { normal: [], stealth: null, fake: null };
}

export function pfCopy(p: PfPlacement): PfPlacement {
  return { normal: [...p.normal], stealth: p.stealth, fake: p.fake };
}

/** そのマスの罠 */
export function pfTrapAt(p: PfPlacement, c: number): PfTrapKind | null {
  if (p.stealth === c) return 'stealth';
  if (p.fake === c) return 'fake';
  return p.normal.includes(c) ? 'normal' : null;
}

/** そのマスに入ると光るか（上下左右に通常かフェイクの穴がある。ステルスは数えない） */
export function pfWarns(p: PfPlacement, c: number): boolean {
  return pfNeighbors(c).some((n) => n === p.fake || p.normal.includes(n));
}

/** スタートからゴールの行までの最短の手数（通常・ステルスは通れない、フェイクは通れる）。行けなければ null */
export function pfShortestPath(p: PfPlacement): number | null {
  const blocked = new Set<number>([...p.normal, ...(p.stealth !== null ? [p.stealth] : [])]);
  if (blocked.has(PF.start)) return null;
  const dist = new Array<number>(PF_CELLS).fill(-1);
  dist[PF.start] = 0;
  const queue: number[] = [PF.start];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i]!;
    if (pfIsGoal(c)) return dist[c]!;
    for (const n of pfNeighbors(c)) {
      if (dist[n] !== -1 || blocked.has(n)) continue;
      dist[n] = dist[c]! + 1;
      queue.push(n);
    }
  }
  return null;
}

/** 置いている途中の形として正しくなければ理由（数・重なり・スタートとゴールの行・盤の外） */
export function pfDraftProblem(p: PfPlacement): string | null {
  if (!Array.isArray(p.normal) || p.normal.length > PF.normal) return `通常の穴は ${PF.normal} 個までです`;
  const all = [...p.normal, ...(p.stealth !== null ? [p.stealth] : []), ...(p.fake !== null ? [p.fake] : [])];
  if (!all.every(pfIsCell)) return '盤の外には置けません';
  if (!all.every(pfIsTrapCell)) return 'スタートとゴールの行には置けません';
  if (new Set(all).size !== all.length) return '1 マスに置ける罠は 1 個です';
  return null;
}

/** 確定できる形でなければ理由（数がそろっていない・ゴールまでの道がない・20 手を超える） */
export function pfPlacementProblem(p: PfPlacement): string | null {
  const bad = pfDraftProblem(p);
  if (bad) return bad;
  if (p.normal.length !== PF.normal || p.stealth === null || p.fake === null) return `罠を全部置いてください（通常 ${PF.normal}・ステルス ${PF.stealth}・フェイク ${PF.fake}）`;
  const d = pfShortestPath(p);
  if (d === null) return 'スタートからゴールまでの道がありません（フェイクは通れる・通常とステルスは通れないとして調べます）';
  if (d > PF.maxPath) return `ゴールまでの最短が ${d} 手です（${PF.maxPath} 手以内にしてください）`;
  return null;
}

/** 置いた分（正しい分だけ）を残し、残りを乱数で置いて確定できる形にする。置いた分では道ができなければ、全部を置き直す */
export function pfAutoFill(draft: PfPlacement, rand: Rand): PfPlacement {
  const base = pfDraftProblem(draft) === null ? pfCopy(draft) : pfEmpty();
  const fill = (from: PfPlacement): PfPlacement => {
    const p = pfCopy(from);
    const used = new Set<number>([...p.normal, ...(p.stealth !== null ? [p.stealth] : []), ...(p.fake !== null ? [p.fake] : [])]);
    const pick = (): number => {
      const free: number[] = [];
      for (let c = 0; c < PF_CELLS; c++) if (pfIsTrapCell(c) && !used.has(c)) free.push(c);
      const c = free[rand(free.length)]!;
      used.add(c);
      return c;
    };
    while (p.normal.length < PF.normal) p.normal.push(pick());
    if (p.stealth === null) p.stealth = pick();
    if (p.fake === null) p.fake = pick();
    return p;
  };
  for (let i = 0; i < 200; i++) {
    const p = fill(base);
    if (pfPlacementProblem(p) === null) return p;
  }
  for (;;) {
    const p = fill(pfEmpty());
    if (pfPlacementProblem(p) === null) return p;
  }
}

// ───────────────────────── 台 ─────────────────────────

/**
 * idle: だれもいない / waiting: 1 人が払って待っている / placing: 罠を置いている / countdown: 3 秒数えている /
 * attack: 攻略している / result: 結果（「もう一度」を待つ）
 */
export type PfPhase = 'idle' | 'waiting' | 'placing' | 'countdown' | 'attack' | 'result';

export interface PfSeat {
  pid: string;
  name: string;
  /** 切れた時刻（つながっていれば null） */
  awaySince: number | null;
  /** この勝負の賭け金を払った鍵（払っていなければ null） */
  paidKey: string | null;
  /** 結果のあと「もう一度」を押した（払った） */
  again: boolean;
  /** 攻略中に席を立った（結果で席を空ける） */
  leaving: boolean;
}

/** 席 i の人が相手のために置く盤 */
export interface PfBoard {
  /** 置いている途中の形（下書き）。確定したらその形 */
  draft: PfPlacement;
  /** 確定した形 */
  placed: PfPlacement | null;
  /** 時間切れでサーバーが残りを置いた */
  auto: boolean;
}

export type PfRunStatus = 'playing' | 'goal' | 'fell' | 'timeout' | 'left' | 'stopped';

/** 1 歩の出来事（画面の演出に使う。seq は攻略の通し番号。0 は始まり） */
export interface PfEvent {
  seq: number;
  cell: number;
  glow: boolean;
  fake: boolean;
  fell: boolean;
  goal: boolean;
}

/** 席 i の人の攻略（相手の置いた盤を進む） */
export interface PfRun {
  pos: number;
  /** 受け付けた最後の移動の番号 */
  seq: number;
  moves: number;
  /** 光ったマス（2 度は光らせない） */
  warned: number[];
  /** 歩いた道（スタートから。結果で見せる） */
  path: number[];
  fakeSteps: number;
  warnings: number;
  status: PfRunStatus;
  /** 終わった時の、始まりからのミリ秒 */
  ms: number | null;
  /** 落ちたマス */
  failCell: number | null;
  last: PfEvent;
}

export interface PfResult {
  /** 勝った席（引き分け・中止は −1） */
  winner: number;
  reason: 'goal' | 'fail';
  /** 席ごとの人と増減（結果の時点。席を立った人も残す） */
  pids: [string, string];
  names: [string, string];
  nets: [number, number];
}

export interface PfTable {
  id: string;
  minBet: number;
  phase: PfPhase;
  /** 勝負の番号（鍵・収支の印） */
  round: number;
  /** この台の賭け金（先に座った人が決める。だれもいなければ 0） */
  stake: number;
  seats: [PfSeat | null, PfSeat | null];
  boards: [PfBoard, PfBoard];
  runs: [PfRun | null, PfRun | null];
  /** 置き終わり・始まり・時間切れ・「もう一度」の締め切り（ms） */
  deadline: number;
  /** 攻略が始まった時刻 */
  startAt: number;
  result: PfResult | null;
  /** 返す・払うお金（地下のサーバーが当てて、済んだら消す） */
  payouts: BjMoney[];
  log: string[];
}

export function pfNewTable(id: string, minBet: number): PfTable {
  return { id, minBet, phase: 'idle', round: 0, stake: 0, seats: [null, null], boards: [newBoard(), newBoard()], runs: [null, null], deadline: 0, startAt: 0, result: null, payouts: [], log: [] };
}

function newBoard(): PfBoard {
  return { draft: pfEmpty(), placed: null, auto: false };
}

export function pfSeatOf(t: PfTable, pid: string): number {
  return t.seats.findIndex((s) => s?.pid === pid);
}

const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

/** 座れないなら理由（amount は払う賭け金。だれもいなければ自分で決め、1 人待っていればその額） */
export function pfSitProblem(t: PfTable, pid: string, amount: number): string | null {
  if (pfSeatOf(t, pid) >= 0) return 'もう座っています';
  if (!Number.isInteger(amount) || amount <= 0 || amount > PF.maxBet) return '金額が不正です';
  if (t.phase === 'idle') return amount < t.minBet ? `賭け金は ${yen(t.minBet)} からです` : null;
  if (t.phase === 'waiting') return amount !== t.stake ? `この台の賭け金は ${yen(t.stake)} です（額が変わりました）` : null;
  return '勝負中です（終わるまでお待ちください）';
}

/** 座る（払ったあとで呼ぶ。key は払った鍵）。2 人そろったら置き始める */
export function pfSit(t: PfTable, pid: string, name: string, amount: number, key: string, now: number): { seat: number } | { error: string } {
  const bad = pfSitProblem(t, pid, amount);
  if (bad) return { error: bad };
  const i = t.phase === 'idle' ? 0 : t.seats[0] ? 1 : 0;
  t.seats[i] = { pid, name, awaySince: null, paidKey: key, again: false, leaving: false };
  if (t.phase === 'idle') {
    t.stake = amount;
    t.phase = 'waiting';
    t.deadline = 0;
    t.log = [`${name} が ${yen(amount)} の勝負の相手を待っています`];
  } else startPlacing(t, now);
  return { seat: i };
}

function startPlacing(t: PfTable, now: number): void {
  t.round += 1;
  t.phase = 'placing';
  t.deadline = now + PF.placeMs;
  t.boards = [newBoard(), newBoard()];
  t.runs = [null, null];
  t.result = null;
  for (const s of t.seats) if (s) s.again = false;
  t.log = [`${t.seats[0]!.name} 対 ${t.seats[1]!.name}（${yen(t.stake)}）: 相手の盤に罠を置いてください`];
}

/** 置いている途中の形を受け取る（時間切れのときに使う） */
export function pfDraft(t: PfTable, pid: string, p: PfPlacement): string | null {
  const i = pfSeatOf(t, pid);
  if (i < 0) return '席に座っていません';
  if (t.phase !== 'placing') return '今は罠を置けません';
  if (t.boards[i]!.placed) return 'もう確定しています';
  const bad = pfDraftProblem(p);
  if (bad) return bad;
  t.boards[i]!.draft = pfCopy(p);
  return null;
}

/** 確定する（変えられない）。2 人とも確定したら数え始める */
export function pfConfirm(t: PfTable, pid: string, p: PfPlacement, now: number): string | null {
  const i = pfSeatOf(t, pid);
  if (i < 0) return '席に座っていません';
  if (t.phase !== 'placing') return '今は罠を置けません';
  if (t.boards[i]!.placed) return 'もう確定しています';
  const bad = pfPlacementProblem(p);
  if (bad) return bad;
  t.boards[i]!.draft = pfCopy(p);
  t.boards[i]!.placed = pfCopy(p);
  if (t.boards[0].placed && t.boards[1].placed) startCount(t, now);
  return null;
}

function startCount(t: PfTable, now: number): void {
  t.phase = 'countdown';
  t.deadline = now + PF.countMs;
  t.log = ['罠を置き終わりました。まもなく攻略が始まります'];
}

function newRun(board: PfPlacement): PfRun {
  const glow = pfWarns(board, PF.start);
  return {
    pos: PF.start,
    seq: 0,
    moves: 0,
    warned: glow ? [PF.start] : [],
    path: [PF.start],
    fakeSteps: 0,
    warnings: glow ? 1 : 0,
    status: 'playing',
    ms: null,
    failCell: null,
    last: { seq: 0, cell: PF.start, glow, fake: false, fell: false, goal: false },
  };
}

function startAttack(t: PfTable, now: number): void {
  t.phase = 'attack';
  t.startAt = now;
  t.deadline = now + PF.attackMs;
  // 席 i の人は、相手（1 − i）が置いた盤を進む
  t.runs = [newRun(t.boards[1].placed!), newRun(t.boards[0].placed!)];
  t.log = ['攻略開始！ 光ったマスの隣には穴があります'];
}

/** 相手の盤（席 i の人が進む盤） */
function boardFor(t: PfTable, i: number): PfPlacement {
  return t.boards[1 - i]!.placed!;
}

export type PfMoveResult = { ok: true; dup?: boolean } | { ok: false; error: string };

/** 1 マス動く。seq は 1 から 1 ずつ増やす（同じ番号は 1 回だけ受け付け、2 度目は何もせずに受け付けたことにする。飛んだ番号は断る） */
export function pfMove(t: PfTable, pid: string, dir: PfDir, seq: number, now: number): PfMoveResult {
  const i = pfSeatOf(t, pid);
  if (i < 0) return { ok: false, error: '席に座っていません' };
  const run = t.runs[i];
  if (!run || (t.phase !== 'attack' && t.phase !== 'result')) return { ok: false, error: '今は動けません' };
  if (!Number.isInteger(seq) || seq < 1) return { ok: false, error: '操作の番号が不正です' };
  if (seq <= run.seq) return { ok: true, dup: true };
  if (t.phase !== 'attack' || run.status !== 'playing') return { ok: false, error: '攻略は終わっています' };
  if (seq !== run.seq + 1) return { ok: false, error: '操作の順番が合いません' };
  if (now >= t.deadline) return { ok: false, error: '時間切れです' };
  const to = pfStep(run.pos, dir);
  if (to === null) return { ok: false, error: '盤の外には出られません' };
  const board = boardFor(t, i);
  run.seq = seq;
  run.moves += 1;
  run.pos = to;
  if (run.path.length < PF.pathMax) run.path.push(to);
  const trap = pfTrapAt(board, to);
  const ev: PfEvent = { seq, cell: to, glow: false, fake: trap === 'fake', fell: trap === 'normal' || trap === 'stealth', goal: pfIsGoal(to) };
  run.last = ev;
  if (ev.fell) {
    run.status = 'fell';
    run.ms = now - t.startAt;
    run.failCell = to;
  } else {
    if (ev.fake) run.fakeSteps += 1;
    // フェイクのマスも床と同じ: 隣に穴があり、まだ光っていなければ 1 度だけ光る
    if (!run.warned.includes(to) && pfWarns(board, to)) {
      run.warned.push(to);
      run.warnings += 1;
      ev.glow = true;
    }
    if (ev.goal) {
      run.status = 'goal';
      run.ms = now - t.startAt;
    }
  }
  if (run.status !== 'playing') afterRunEnd(t, now);
  return { ok: true };
}

/** だれかの攻略が終わった: ゴールならその人の勝ちで終わり。2 人とも失敗なら引き分け。片方がまだなら続ける */
function afterRunEnd(t: PfTable, now: number): void {
  const runs = t.runs as [PfRun, PfRun];
  const goal = runs.findIndex((r) => r.status === 'goal');
  if (goal >= 0) {
    const other = runs[1 - goal]!;
    if (other.status === 'playing') other.status = 'stopped';
    finish(t, goal, 'goal', now);
  } else if (runs.every((r) => r.status !== 'playing')) finish(t, -1, 'fail', now);
}

const RUN_TEXT: Record<PfRunStatus, string> = { playing: '攻略中', goal: 'ゴール', fell: '落下', timeout: '時間切れ', left: '途中で退席', stopped: '相手が先にゴール' };

function finish(t: PfTable, winner: number, reason: PfResult['reason'], now: number): void {
  const s = t.seats as [PfSeat, PfSeat];
  const nets: [number, number] = winner < 0 ? [0, 0] : winner === 0 ? [t.stake, -t.stake] : [-t.stake, t.stake];
  t.result = { winner, reason, pids: [s[0].pid, s[1].pid], names: [s[0].name, s[1].name], nets };
  if (winner >= 0) t.payouts.push({ key: `pf:${t.id}:${t.round}:win:${s[winner]!.pid}`, pid: s[winner]!.pid, amount: t.stake * 2, memo: `ピットフォール: 勝ち（${yen(t.stake)} × 2）` });
  else for (const x of s) t.payouts.push({ key: `pf:${t.id}:${t.round}:draw:${x.pid}`, pid: x.pid, amount: t.stake, memo: 'ピットフォール: 引き分け（賭け金を返す）' });
  for (const x of s) x.paidKey = null;
  t.phase = 'result';
  t.deadline = now + PF.againMs;
  const runs = t.runs as [PfRun, PfRun];
  t.log = [winner >= 0 ? `${s[winner]!.name} の勝ち（${yen(t.stake * 2)}）` : '引き分け（賭け金を返します）', ...s.map((x, k) => `${x.name}: ${RUN_TEXT[runs[k]!.status]}`)];
  // 攻略中に立った人は、ここで席を空ける
  for (let k = 0; k < 2; k++) if (t.seats[k]?.leaving) t.seats[k] = null;
  afterResultSeats(t);
}

/** 結果のあとに席が変わった: 1 人も残っていなければ空ける。残った人が払っていれば待つ（相手が立った） */
function afterResultSeats(t: PfTable): void {
  if (t.phase !== 'result') return;
  const left = t.seats.filter((s): s is PfSeat => !!s);
  if (left.length === 0) return reset(t);
  if (left.length === 1 && left[0]!.again) toWaiting(t);
}

function toWaiting(t: PfTable): void {
  // 残った人を席 0 に寄せる（払ったまま次の相手を待つ）
  const s = t.seats[0] ?? t.seats[1]!;
  s.again = false;
  t.seats = [s, null];
  t.phase = 'waiting';
  t.deadline = 0;
  t.boards = [newBoard(), newBoard()];
  t.runs = [null, null];
  t.log = [`${s.name} が ${yen(t.stake)} の勝負の相手を待っています`];
}

function reset(t: PfTable): void {
  t.phase = 'idle';
  t.stake = 0;
  t.seats = [null, null];
  t.deadline = 0;
  t.boards = [newBoard(), newBoard()];
  t.runs = [null, null];
  t.log = [];
}

/** 結果のあとの「もう一度」が押せないなら理由 */
export function pfAgainProblem(t: PfTable, pid: string): string | null {
  const i = pfSeatOf(t, pid);
  if (i < 0) return '席に座っていません';
  if (t.phase !== 'result') return '今は押せません';
  if (t.seats[i]!.again) return 'もう押しています';
  return null;
}

/** 「もう一度」（払ったあとで呼ぶ）。2 人とも押したら次の勝負 */
export function pfAgain(t: PfTable, pid: string, key: string, now: number): string | null {
  const bad = pfAgainProblem(t, pid);
  if (bad) return bad;
  const s = t.seats[pfSeatOf(t, pid)]!;
  s.again = true;
  s.paidKey = key;
  if (t.seats[0]?.again && t.seats[1]?.again) startPlacing(t, now);
  else afterResultSeats(t);
  return null;
}

/** 席を立つ（地下から出るときも）。uid は返すお金の鍵に付ける、二度と出ない印 */
export function pfStand(t: PfTable, pid: string, uid: string, now: number): void {
  const i = pfSeatOf(t, pid);
  if (i < 0) return;
  const s = t.seats[i]!;
  const refund = (x: PfSeat, why: string) => {
    if (x.paidKey) t.payouts.push({ key: `pf:${t.id}:back:${x.pid}:${uid}`, pid: x.pid, amount: t.stake, memo: `ピットフォール: ${why}（賭け金を返す）` });
    x.paidKey = null;
  };
  if (t.phase === 'waiting') {
    refund(s, '席を立った');
    return reset(t);
  }
  if (t.phase === 'placing' || t.phase === 'countdown') {
    // 置いている間は中止: 立った人に返し、残った人は払ったまま次の相手を待つ
    refund(s, '置いている間に席を立った（中止）');
    t.seats[i] = null;
    toWaiting(t);
    t.log = [`${s.name} が席を立ったので中止しました`, ...t.log];
    return;
  }
  if (t.phase === 'attack') {
    // 攻略中は失敗（落ちたのと同じ）。席は結果で空ける
    s.leaving = true;
    const run = t.runs[i];
    if (run && run.status === 'playing') {
      run.status = 'left';
      run.ms = now - t.startAt;
      afterRunEnd(t, now);
    }
    return;
  }
  if (t.phase === 'result') {
    // 「もう一度」を押して払っていたら返す
    if (s.again) refund(s, '次の勝負の前に席を立った');
    t.seats[i] = null;
    afterResultSeats(t);
  }
}

/** 切れた・戻った */
export function pfAway(t: PfTable, pid: string, away: boolean, now: number): void {
  const s = t.seats[pfSeatOf(t, pid)];
  if (s) s.awaySince = away ? (s.awaySince ?? now) : null;
}

/** 時間で進める（置く時間の終わり・数え終わり・時間切れ・「もう一度」の締め切り・待っている人の切断）。変わったら true */
export function pfTick(t: PfTable, now: number, rand: Rand, uid: () => string): boolean {
  if (t.phase === 'waiting') {
    const s = t.seats[0] ?? t.seats[1];
    if (s && s.awaySince !== null && now - s.awaySince >= PF.awayMs) {
      pfStand(t, s.pid, uid(), now);
      return true;
    }
    return false;
  }
  if (now < t.deadline) return false;
  if (t.phase === 'placing') {
    for (const b of t.boards) {
      if (b.placed) continue;
      b.placed = pfAutoFill(b.draft, rand);
      b.draft = pfCopy(b.placed);
      b.auto = true;
    }
    startCount(t, now);
    return true;
  }
  if (t.phase === 'countdown') {
    startAttack(t, now);
    return true;
  }
  if (t.phase === 'attack') {
    for (const r of t.runs) {
      if (r && r.status === 'playing') {
        r.status = 'timeout';
        r.ms = PF.attackMs;
      }
    }
    afterRunEnd(t, now);
    return true;
  }
  if (t.phase === 'result') {
    // 押さなかった人は席を立つ（払っていないので返すものはない）
    for (let k = 0; k < 2; k++) if (t.seats[k] && !t.seats[k]!.again) t.seats[k] = null;
    const left = t.seats.filter(Boolean).length;
    if (left === 0) reset(t);
    else toWaiting(t);
    return true;
  }
  return false;
}

/** 入れ終わったお金を消す */
export function pfPayoutsDone(t: PfTable, keys: readonly string[]): void {
  t.payouts = t.payouts.filter((p) => !keys.includes(p.key));
}

/** 地下のサーバーが止まって戻った: 途中の勝負は中止し、払った賭け金を全員に返して台を空ける（結果の配当はそのまま払う） */
export function pfRefundAll(t: PfTable, uid: string): void {
  for (const s of t.seats) if (s?.paidKey) t.payouts.push({ key: `pf:${t.id}:abort:${s.pid}:${uid}`, pid: s.pid, amount: t.stake, memo: 'ピットフォール: 勝負の中止（賭け金を返す）' });
  reset(t);
  t.result = null;
}

/** 収支に入れる 1 勝負の結果（結果が出ていれば。2 人とも途中で立って台がすぐ空いたときも数える。勝負の印は round） */
export function pfRoundResults(t: PfTable): { pid: string; name: string; net: number }[] {
  if (!t.result) return [];
  const r = t.result;
  return [0, 1].map((k) => ({ pid: r.pids[k]!, name: r.names[k]!, net: r.nets[k]! }));
}

// ───────────────────────── 画面に出す形 ─────────────────────────

/** 自分の攻略（相手の盤のどこにいるか。光ったマスの一覧は送らない: 印は残さない決まり） */
export interface PfRunView {
  pos: number;
  seq: number;
  moves: number;
  status: PfRunStatus;
  ms: number | null;
  fakeSteps: number;
  warnings: number;
  last: PfEvent;
}

/** 結果で見せる 1 人分 */
export interface PfRunSummary {
  status: PfRunStatus;
  ms: number | null;
  moves: number;
  fakeSteps: number;
  warnings: number;
  failCell: number | null;
  path: number[];
}

export interface PfView {
  id: string;
  game: 'pitfall';
  minBet: number;
  phase: PfPhase;
  round: number;
  stake: number;
  deadline: number;
  startAt: number;
  /** この様子を作ったサーバーの時刻（端末の時計とのずれを直す） */
  now: number;
  /** leaving: 攻略中に席を立った（失敗。結果で席が空く。その人の画面は閉じてよい） */
  seats: ({ pid: string; name: string; away: boolean; ready: boolean; again: boolean; leaving: boolean } | null)[];
  /** 見ている人の席（座っていなければ −1） */
  me: number;
  /** 自分が相手のために置いている形（置いている間だけ。本人にだけ） */
  mine: PfPlacement | null;
  /** 自分が確定した（または時間切れで置かれた） */
  placed: boolean;
  /** 自分の攻略（攻略中・結果。本人にだけ） */
  run: PfRunView | null;
  /** 結果（席の 2 人には両方の盤の罠と歩いた道も） */
  result: { winner: number; reason: PfResult['reason']; names: [string, string]; nets: [number, number]; runs: [PfRunSummary, PfRunSummary] | null; boards: [PfPlacement, PfPlacement] | null } | null;
  log: string[];
}

function summary(r: PfRun): PfRunSummary {
  return { status: r.status, ms: r.ms, moves: r.moves, fakeSteps: r.fakeSteps, warnings: r.warnings, failCell: r.failCell, path: [...r.path] };
}

/** 見る人ごとの様子。罠の場所は結果が出るまで入れない */
export function pfView(t: PfTable, pid: string | null, now: number): PfView {
  const me = pid ? pfSeatOf(t, pid) : -1;
  // 結果の盤と道は、その勝負をした 2 人にだけ（席を立った人にも、結果の段階の間は渡す）
  const player = !!pid && !!t.result && t.result.pids.includes(pid);
  const run = me >= 0 ? t.runs[me] : null;
  const showRun = !!run && (t.phase === 'attack' || t.phase === 'result');
  const runs = t.runs as [PfRun | null, PfRun | null];
  return {
    id: t.id,
    game: 'pitfall',
    minBet: t.minBet,
    phase: t.phase,
    round: t.round,
    stake: t.stake,
    deadline: t.deadline,
    startAt: t.startAt,
    now,
    seats: t.seats.map((s, k) => (s ? { pid: s.pid, name: s.name, away: s.awaySince !== null, ready: !!t.boards[k]!.placed, again: s.again, leaving: s.leaving } : null)),
    me,
    mine: me >= 0 && t.phase === 'placing' ? pfCopy(t.boards[me]!.draft) : null,
    placed: me >= 0 && !!t.boards[me]!.placed,
    run: showRun ? { pos: run!.pos, seq: run!.seq, moves: run!.moves, status: run!.status, ms: run!.ms, fakeSteps: run!.fakeSteps, warnings: run!.warnings, last: { ...run!.last } } : null,
    result:
      t.phase === 'result' && t.result
        ? {
            winner: t.result.winner,
            reason: t.result.reason,
            names: [...t.result.names],
            nets: [...t.result.nets],
            runs: player && runs[0] && runs[1] ? [summary(runs[0]), summary(runs[1])] : null,
            boards: player && t.boards[0].placed && t.boards[1].placed ? [pfCopy(t.boards[0].placed), pfCopy(t.boards[1].placed)] : null,
          }
        : null,
    log: [...t.log],
  };
}
