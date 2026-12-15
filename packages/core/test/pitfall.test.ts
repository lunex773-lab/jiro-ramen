// ピットフォール（2026-12-15。docs/PITFALL_PLAN.md）の決まり: 盤・罠の種類（通常・ステルス・フェイクを別々に）・4 方向の警告（1 回だけ）・
// 最短経路（20 手以内）・自動で置く・進行（座る・置く・数える・攻略・時間切れ・決着・もう一度・立つ・切断）・お金・罠が様子に漏れないこと
import { describe, expect, it } from 'vitest';
import {
  PF,
  pfAgain,
  pfAutoFill,
  pfAway,
  pfCell,
  pfConfirm,
  pfDraft,
  pfDraftProblem,
  pfLabel,
  pfMove,
  pfNeighbors,
  pfNewTable,
  pfPlacementProblem,
  pfRefundAll,
  pfRoundResults,
  pfShortestPath,
  pfSit,
  pfSitProblem,
  pfStand,
  pfStep,
  pfTick,
  pfView,
  pfWarns,
  type PfDir,
  type PfPlacement,
  type PfTable,
} from '../src/underground/pitfall';

/** 座標の名前からマス（A1 → 0） */
const C = (s: string) => pfCell('ABCDEFGH'.indexOf(s[0]!), Number(s.slice(1)) - 1);
const P = (normal: string[], stealth: string, fake: string): PfPlacement => ({ normal: normal.map(C), stealth: C(stealth), fake: C(fake) });

/** 決まった乱数（同じ並び） */
function seeded(seed: number) {
  let x = seed >>> 0 || 1;
  return (n: number) => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x % n;
  };
}

// 罠が隅の外れにある、ふつうの盤（スタートの隣は光らない）
const FAR = P(['A5', 'B7', 'D2', 'F3', 'G5', 'C8'], 'E6', 'H2');
let uidN = 0;
const uid = () => `u${++uidN}`;

/** 2 人が座って、それぞれ置いて、攻略が始まった台（board0 は席 0 が席 1 のために置いた盤） */
function started(board0: PfPlacement = FAR, board1: PfPlacement = FAR, stake = 100_000): { t: PfTable; now: number } {
  const t = pfNewTable('gpf1', PF.minBetDefault);
  let now = 1_000_000;
  expect(pfSit(t, 'a', 'A社', stake, 'ka', now)).toEqual({ seat: 0 });
  expect(pfSit(t, 'b', 'B社', stake, 'kb', now)).toEqual({ seat: 1 });
  expect(t.phase).toBe('placing');
  expect(pfConfirm(t, 'a', board0, now)).toBeNull();
  expect(pfConfirm(t, 'b', board1, now)).toBeNull();
  expect(t.phase).toBe('countdown');
  now += PF.countMs;
  expect(pfTick(t, now, seeded(1), uid)).toBe(true);
  expect(t.phase).toBe('attack');
  return { t, now };
}

/** 道順を進む（seq は続きから）。最後の結果を返す */
function walk(t: PfTable, pid: string, dirs: string, now: number) {
  const run = t.runs[t.seats.findIndex((s) => s?.pid === pid)]!;
  let r = null as ReturnType<typeof pfMove> | null;
  for (const d of dirs) r = pfMove(t, pid, d as PfDir, run.seq + 1, now);
  return r!;
}

describe('ピットフォール: 盤', () => {
  it('8×8・A1〜H8・上は奥（行 +1）・右は列 +1・盤の外は null・隣は上下左右だけ', () => {
    expect(PF.size).toBe(8);
    expect(pfLabel(PF.start)).toBe('A1');
    expect(pfLabel(PF.goal)).toBe('H8');
    expect(pfLabel(C('D5'))).toBe('D5');
    expect(pfStep(C('A1'), 'u')).toBe(C('A2'));
    expect(pfStep(C('A1'), 'r')).toBe(C('B1'));
    expect(pfStep(C('A1'), 'l')).toBeNull();
    expect(pfStep(C('A1'), 'd')).toBeNull();
    expect(pfStep(C('H8'), 'u')).toBeNull();
    expect(pfStep(C('H8'), 'r')).toBeNull();
    expect(pfNeighbors(C('D4')).map(pfLabel).sort()).toEqual(['C4', 'D3', 'D5', 'E4']);
    expect(pfNeighbors(C('A1')).map(pfLabel).sort()).toEqual(['A2', 'B1']);
  });

  it('警告は上下左右の 4 方向だけ（斜めは光らない）。通常とフェイクは光らせ、ステルスは光らせない', () => {
    const p = P(['D4'], 'F6', 'B7');
    // 通常 D4 の上下左右
    for (const c of ['C4', 'E4', 'D3', 'D5']) expect(pfWarns(p, C(c)), c).toBe(true);
    // 斜めは光らない
    for (const c of ['C3', 'E5', 'C5', 'E3']) expect(pfWarns(p, C(c)), c).toBe(false);
    // ステルス F6 の隣は光らない
    for (const c of ['E6', 'G6', 'F5', 'F7']) expect(pfWarns(p, C(c)), c).toBe(false);
    // フェイク B7 の隣は通常と同じに光る
    for (const c of ['A7', 'C7', 'B6', 'B8']) expect(pfWarns(p, C(c)), c).toBe(true);
  });

  it('最短経路: 通常とステルスは通れない・フェイクは通れる。どの形でも 14 手以上', () => {
    expect(pfShortestPath({ normal: [], stealth: null, fake: null })).toBe(14);
    expect(pfShortestPath(FAR)).toBe(14);
    // A2・B1 を通常とステルスでふさぐと行けない
    expect(pfShortestPath({ normal: [C('A2')], stealth: C('B1'), fake: null })).toBeNull();
    // 片方がフェイクなら通れる
    expect(pfShortestPath({ normal: [C('A2')], stealth: null, fake: C('B1') })).toBe(14);
    // 3 行目を A3〜G3 でふさいでも、1 行目を右へ出て H 列を上れば 14 手（右と上だけで進める）
    expect(pfShortestPath({ normal: ['A3', 'B3', 'C3', 'D3', 'E3', 'F3'].map(C), stealth: C('G3'), fake: null })).toBe(14);
  });

  it('道のない形・数の足りない形・重なり・スタートとゴール・盤の外は確定できない', () => {
    expect(pfPlacementProblem(FAR)).toBeNull();
    // A2 と B2（ステルス）・C1 で囲むと道がない
    const closed = P(['A2', 'C1', 'D2', 'E3', 'F4', 'G5'], 'B2', 'H1');
    expect(pfShortestPath(closed)).toBeNull();
    expect(pfPlacementProblem(closed)).toMatch(/道がありません/);
    expect(pfPlacementProblem({ ...FAR, normal: FAR.normal.slice(0, 5) })).toMatch(/全部置いて/);
    expect(pfPlacementProblem({ ...FAR, stealth: null })).toMatch(/全部置いて/);
    expect(pfPlacementProblem({ ...FAR, stealth: FAR.normal[0]! })).toMatch(/1 個/);
    expect(pfPlacementProblem({ ...FAR, fake: PF.start })).toMatch(/スタートとゴール/);
    expect(pfPlacementProblem({ ...FAR, fake: PF.goal })).toMatch(/スタートとゴール/);
    expect(pfDraftProblem({ normal: [64], stealth: null, fake: null })).toMatch(/盤の外/);
    expect(pfDraftProblem({ normal: [-1], stealth: null, fake: null })).toMatch(/盤の外/);
    expect(pfDraftProblem({ normal: [1, 2, 3, 4, 5, 6, 7], stealth: null, fake: null })).toMatch(/6 個まで/);
    expect(pfDraftProblem({ normal: [1.5], stealth: null, fake: null })).toMatch(/盤の外/);
    expect(pfDraftProblem({ normal: [], stealth: 3, fake: 3 })).toMatch(/1 個/);
  });

  it('回り道: 罠 7 個（通常 6・ステルス 1）でふさげるのは 18 手まで（探索の最長）。20 手以内の決まりは守りとして残す', () => {
    // ゴールの下 H7 をふさぎ、G8 からしか入れない形（焼きなましで見つけた最長）
    const p = P(['H7', 'D8', 'E6', 'F5', 'E7', 'G7'], 'G4', 'A2');
    expect(pfShortestPath(p)).toBe(18);
    expect(pfPlacementProblem(p)).toBeNull();
    // フェイクは通れるので、同じマスをフェイクにすると道は短くなる
    expect(pfShortestPath(P(['H7', 'D8', 'E6', 'F5', 'E7', 'A2'], 'G4', 'G7'))).toBeLessThan(18);
    expect(PF.maxPath).toBe(20);
  });

  it('自動で置く: 置いた分は残し、残りを置いて確定できる形にする（乱数を変えても毎回）', () => {
    const draft: PfPlacement = { normal: [C('D4'), C('E5')], stealth: C('F6'), fake: null };
    for (let s = 1; s <= 300; s++) {
      const p = pfAutoFill(draft, seeded(s));
      expect(pfPlacementProblem(p), String(s)).toBeNull();
      expect(p.normal).toEqual(expect.arrayContaining([C('D4'), C('E5')]));
      expect(p.stealth).toBe(C('F6'));
    }
    // 置いた分でスタートがふさがれる形（A2 通常・B1 ステルス）は、全部を置き直す
    const blocked: PfPlacement = { normal: [C('A2')], stealth: C('B1'), fake: null };
    for (let s = 1; s <= 50; s++) expect(pfPlacementProblem(pfAutoFill(blocked, seeded(s)))).toBeNull();
    // 正しくない下書き（重なり）も、全部を置き直す
    expect(pfPlacementProblem(pfAutoFill({ normal: [5, 5], stealth: null, fake: null }, seeded(9)))).toBeNull();
  });
});

describe('ピットフォール: 罠の種類（別々に）', () => {
  it('通常の穴: 隣で 1 度光り、踏むと落ちて失敗。落ちたマスを覚える', () => {
    const b = P(['A3', 'C5', 'D2', 'F3', 'G5', 'C8'], 'E6', 'H2');
    const { t, now } = started(FAR, b);
    // 席 0（a）は席 1 の置いた盤 b を進む。A2 は A3 の隣で光る
    expect(walk(t, 'a', 'u', now + 100)).toEqual({ ok: true });
    const r = t.runs[0]!;
    expect(r.last).toMatchObject({ cell: C('A2'), glow: true, fell: false, fake: false });
    expect(r.warnings).toBe(1);
    walk(t, 'a', 'u', now + 200);
    expect(r.status).toBe('fell');
    expect(r.failCell).toBe(C('A3'));
    expect(r.ms).toBe(200);
    expect(r.last).toMatchObject({ cell: C('A3'), fell: true });
    // 落ちたあとは動けない
    expect(pfMove(t, 'a', 'u', r.seq + 1, now + 300)).toEqual({ ok: false, error: '攻略は終わっています' });
    // 相手はまだ攻略中（勝負は続く）
    expect(t.phase).toBe('attack');
  });

  it('ステルスの穴: 隣に入っても光らない。踏むと落ち、落ちた知らせは通常の穴と同じ形（区別できない）', () => {
    const normal = P(['A3', 'C5', 'D2', 'F3', 'G5', 'C8'], 'E6', 'H2');
    const stealth = P(['E3', 'C5', 'D2', 'F3', 'G5', 'C8'], 'A3', 'H2');
    const x = started(FAR, normal);
    const y = started(FAR, stealth);
    walk(x.t, 'a', 'u', x.now + 100);
    walk(y.t, 'a', 'u', y.now + 100);
    // A2 はステルス A3 の隣だが光らない
    expect(y.t.runs[0]!.last.glow).toBe(false);
    expect(y.t.runs[0]!.warnings).toBe(0);
    walk(x.t, 'a', 'u', x.now + 200);
    walk(y.t, 'a', 'u', y.now + 200);
    expect(y.t.runs[0]!.status).toBe('fell');
    // 落ちた知らせ（画面の演出のもと）は通常と同じ
    expect(y.t.runs[0]!.last).toEqual(x.t.runs[0]!.last);
    expect(pfView(y.t, 'a', y.now).run!.last).toEqual(pfView(x.t, 'a', x.now).run!.last);
  });

  it('フェイクの穴: 隣は通常と同じに光る。踏んでも落ちず続けられ、踏むたびに数える。床と同じに隣の穴で 1 度だけ光る', () => {
    // フェイク A3・通常 A5（A4 はどちらの隣でもある）・B3 は通常の隣（フェイク A3 の右隣の B3 は C3 通常の隣）
    const b = P(['A5', 'C3', 'D6', 'F2', 'G4', 'E8'], 'H3', 'A3');
    const { t, now } = started(FAR, b);
    const r = t.runs[0]!;
    walk(t, 'a', 'u', now + 10);
    // A2 はフェイク A3 の隣 → 光る（通常と同じ光）
    expect(r.last).toMatchObject({ cell: C('A2'), glow: true });
    walk(t, 'a', 'u', now + 20);
    // A3（フェイク）: 落ちない・沈む演出。A3 の隣に通常の穴はない（A4 は床・B3 は床・A2）→ 光らない
    expect(r.status).toBe('playing');
    expect(r.last).toMatchObject({ cell: C('A3'), fake: true, fell: false, glow: false });
    expect(r.fakeSteps).toBe(1);
    // 戻ってもう一度踏む: 2 回と数える
    walk(t, 'a', 'du', now + 30);
    expect(r.fakeSteps).toBe(2);
    expect(r.last).toMatchObject({ cell: C('A3'), fake: true });
    expect(r.moves).toBe(4);
    // フェイクのマスが通常の穴の隣なら光る（1 度だけ）: 別の盤で B2 を通常にしてフェイクを A2 に
    const b2 = P(['B2', 'C5', 'D6', 'F2', 'G4', 'E8'], 'H3', 'A2');
    const y = started(FAR, b2);
    walk(y.t, 'a', 'u', y.now + 10);
    expect(y.t.runs[0]!.last).toMatchObject({ cell: C('A2'), fake: true, glow: true });
    walk(y.t, 'a', 'du', y.now + 20);
    expect(y.t.runs[0]!.last).toMatchObject({ cell: C('A2'), fake: true, glow: false });
    expect(y.t.runs[0]!.fakeSteps).toBe(2);
    expect(y.t.runs[0]!.warnings).toBe(2);
  });
});

describe('ピットフォール: 警告は 1 回だけ', () => {
  it('同じマスは何度入っても 2 度目は光らない。穴が 2 つ隣にあっても光は 1 回', () => {
    // B2 は A2（通常）と B3（通常）の両方の隣。スタート A1 は A2 の隣なので始まりで光る
    const b = P(['A2', 'B3', 'D6', 'F2', 'G4', 'E8'], 'H3', 'H6');
    const { t, now } = started(FAR, b);
    const r = t.runs[0]!;
    expect(r.last).toMatchObject({ seq: 0, cell: PF.start, glow: true });
    expect(r.warnings).toBe(1);
    walk(t, 'a', 'r', now + 10);
    // B1 は A2 の隣ではない（斜め）・B2 の下: B2 は床。B1 の隣は A1・C1・B2 → 光らない
    expect(r.last).toMatchObject({ cell: C('B1'), glow: false });
    walk(t, 'a', 'u', now + 20);
    expect(r.last).toMatchObject({ cell: C('B2'), glow: true });
    expect(r.warnings).toBe(2);
    walk(t, 'a', 'du', now + 30);
    expect(r.last).toMatchObject({ cell: C('B2'), glow: false });
    walk(t, 'a', 'dl', now + 40);
    expect(r.last).toMatchObject({ cell: PF.start, glow: false });
    expect(r.warnings).toBe(2);
  });

  it('始まった時にスタートのマスも調べる（隣に穴がなければ光らない）', () => {
    const { t } = started(FAR, FAR);
    expect(t.runs[0]!.last).toMatchObject({ seq: 0, cell: PF.start, glow: false });
    const glow = P(['B1', 'C5', 'D6', 'F2', 'G4', 'E8'], 'H3', 'H6');
    const y = started(FAR, glow);
    expect(y.t.runs[0]!.last).toMatchObject({ seq: 0, glow: true });
    // 光は攻略している本人だけ: 席 1（b）は席 0 の置いた FAR を進むので光らない
    expect(y.t.runs[1]!.last.glow).toBe(false);
  });
});

describe('ピットフォール: 移動', () => {
  it('盤の外は断り（番号も手数も進まない）。同じ番号は 1 回だけ（2 度目は何もしない）。飛んだ番号は断る', () => {
    const { t, now } = started();
    const r = t.runs[0]!;
    expect(pfMove(t, 'a', 'd', 1, now)).toEqual({ ok: false, error: '盤の外には出られません' });
    expect(pfMove(t, 'a', 'l', 1, now)).toEqual({ ok: false, error: '盤の外には出られません' });
    expect(r.seq).toBe(0);
    expect(r.moves).toBe(0);
    expect(pfMove(t, 'a', 'u', 1, now)).toEqual({ ok: true });
    expect(pfMove(t, 'a', 'u', 1, now)).toEqual({ ok: true, dup: true });
    expect(r.pos).toBe(C('A2'));
    expect(r.moves).toBe(1);
    expect(pfMove(t, 'a', 'u', 3, now)).toEqual({ ok: false, error: '操作の順番が合いません' });
    expect(pfMove(t, 'a', 'u', 0, now)).toEqual({ ok: false, error: '操作の番号が不正です' });
    expect(pfMove(t, 'a', 'u', 1.5, now)).toEqual({ ok: false, error: '操作の番号が不正です' });
    expect(pfMove(t, 'x', 'u', 1, now)).toEqual({ ok: false, error: '席に座っていません' });
    // 戻るのは自由（その場にとどまる操作はない）
    expect(pfMove(t, 'a', 'd', 2, now)).toEqual({ ok: true });
    expect(r.pos).toBe(PF.start);
  });

  it('置いている間・数えている間は動けない', () => {
    const t = pfNewTable('gpf1', PF.minBetDefault);
    pfSit(t, 'a', 'A社', 100_000, 'ka', 0);
    pfSit(t, 'b', 'B社', 100_000, 'kb', 0);
    expect(pfMove(t, 'a', 'u', 1, 0)).toEqual({ ok: false, error: '今は動けません' });
    pfConfirm(t, 'a', FAR, 0);
    pfConfirm(t, 'b', FAR, 0);
    expect(t.phase).toBe('countdown');
    expect(pfMove(t, 'a', 'u', 1, 10)).toEqual({ ok: false, error: '今は動けません' });
  });
});

describe('ピットフォール: 勝敗とお金', () => {
  const RIGHT_UP = 'rrrrrrruuuuuuu';

  it('先にゴールした人の勝ち: その時点で終わり、相手は止まる。勝った人に 2 人分。罠と道を 2 人に公開する', () => {
    const { t, now } = started(FAR, P(['A2', 'C5', 'D6', 'F4', 'G6', 'E8'], 'B3', 'H6'));
    // 席 0（a）は 1 行目を右へ、H 列を上る: 罠のない道（相手の置いた盤: A2・C5・D6・F4・G6・E8・B3・H6）→ H6 はフェイク
    const r = walk(t, 'a', RIGHT_UP, now + 9_000);
    expect(r).toEqual({ ok: true });
    expect(t.runs[0]!.status).toBe('goal');
    expect(t.runs[0]!.ms).toBe(9_000);
    expect(t.runs[0]!.fakeSteps).toBe(1);
    expect(t.runs[1]!.status).toBe('stopped');
    expect(t.phase).toBe('result');
    expect(t.result).toMatchObject({ winner: 0, reason: 'goal', nets: [100_000, -100_000] });
    expect(t.payouts).toEqual([{ key: `pf:gpf1:1:win:a`, pid: 'a', amount: 200_000, memo: expect.stringContaining('勝ち') }]);
    expect(pfRoundResults(t)).toEqual([
      { pid: 'a', name: 'A社', net: 100_000 },
      { pid: 'b', name: 'B社', net: -100_000 },
    ]);
    const va = pfView(t, 'a', now);
    expect(va.result!.boards![1]).toEqual(t.boards[1]!.placed);
    expect(va.result!.runs![0].path).toHaveLength(15);
    expect(va.result!.runs![0].path[14]).toBe(PF.goal);
    // 見ている人には盤と道は渡さない
    const vx = pfView(t, 'x', now);
    expect(vx.result!.boards).toBeNull();
    expect(vx.result!.runs).toBeNull();
    // 終わったあとの移動は断る（同じ番号の送り直しは受け付けたことにする）
    expect(pfMove(t, 'b', 'u', 1, now + 9_001)).toEqual({ ok: false, error: '攻略は終わっています' });
    expect(pfMove(t, 'a', 'u', 14, now + 9_001)).toEqual({ ok: true, dup: true });
  });

  it('片方が落ちても、もう片方がゴールすれば勝ち。両方失敗（落ちる・時間切れ）は引き分けで、それぞれに返す', () => {
    const trap = P(['A2', 'C5', 'D6', 'F4', 'G6', 'E8'], 'B3', 'H6');
    const x = started(FAR, trap);
    walk(x.t, 'a', 'u', x.now + 1000);
    expect(x.t.runs[0]!.status).toBe('fell');
    expect(x.t.phase).toBe('attack');
    walk(x.t, 'b', RIGHT_UP, x.now + 50_000);
    expect(x.t.result).toMatchObject({ winner: 1, reason: 'goal' });
    expect(x.t.payouts.map((p) => [p.pid, p.amount])).toEqual([['b', 200_000]]);

    // 片方が落ち、もう片方が時間切れ: 引き分け
    const y = started(FAR, trap);
    walk(y.t, 'a', 'u', y.now + 1000);
    walk(y.t, 'b', 'rr', y.now + 2000);
    expect(pfTick(y.t, y.now + PF.attackMs - 1, seeded(1), uid)).toBe(false);
    expect(pfTick(y.t, y.now + PF.attackMs, seeded(1), uid)).toBe(true);
    expect(y.t.runs[1]!.status).toBe('timeout');
    expect(y.t.runs[1]!.ms).toBe(PF.attackMs);
    expect(y.t.result).toMatchObject({ winner: -1, reason: 'fail', nets: [0, 0] });
    expect(y.t.payouts.map((p) => [p.pid, p.amount])).toEqual([
      ['a', 100_000],
      ['b', 100_000],
    ]);
    // 両方が時間切れも引き分け
    const z = started();
    pfTick(z.t, z.now + PF.attackMs, seeded(1), uid);
    expect(z.t.runs.map((r) => r!.status)).toEqual(['timeout', 'timeout']);
    expect(z.t.result!.winner).toBe(-1);
    // 時間切れのあとは動けない
    expect(pfMove(z.t, 'a', 'u', 1, z.now + PF.attackMs)).toEqual({ ok: false, error: '攻略は終わっています' });
  });

  it('切れていても時計は進む（戻れば続きから・時間を過ぎたら時間切れ）', () => {
    const { t, now } = started();
    walk(t, 'a', 'uu', now + 1000);
    pfAway(t, 'a', true, now + 2000);
    expect(pfView(t, 'b', now).seats[0]!.away).toBe(true);
    // 戻ると同じ位置から
    pfAway(t, 'a', false, now + 30_000);
    expect(pfView(t, 'a', now + 30_000).run).toMatchObject({ pos: C('A3'), seq: 2, moves: 2 });
    expect(walk(t, 'a', 'u', now + 30_100)).toEqual({ ok: true });
    // 時間を過ぎると動けない
    expect(pfMove(t, 'a', 'u', 4, now + PF.attackMs)).toEqual({ ok: false, error: '時間切れです' });
  });

  it('賭け金: 先に座った人が決める（最低 ¥100,000）。後から来た人は同じ額でだけ座れる。勝負中は座れない', () => {
    const t = pfNewTable('gpf1', PF.minBetDefault);
    expect(pfSitProblem(t, 'a', 99_999)).toMatch(/¥100,000 から/);
    expect(pfSitProblem(t, 'a', 100_000.5)).toBe('金額が不正です');
    expect(pfSitProblem(t, 'a', PF.maxBet + 1)).toBe('金額が不正です');
    expect(pfSit(t, 'a', 'A社', 5_000_000, 'ka', 0)).toEqual({ seat: 0 });
    expect(t.phase).toBe('waiting');
    expect(t.stake).toBe(5_000_000);
    expect(pfSitProblem(t, 'a', 5_000_000)).toBe('もう座っています');
    expect(pfSitProblem(t, 'b', 100_000)).toMatch(/¥5,000,000 です/);
    expect(pfSit(t, 'b', 'B社', 5_000_000, 'kb', 0)).toEqual({ seat: 1 });
    expect(t.phase).toBe('placing');
    expect(t.deadline).toBe(PF.placeMs);
    expect(pfSitProblem(t, 'c', 5_000_000)).toMatch(/勝負中/);
  });
});

describe('ピットフォール: 置く・時間切れ', () => {
  it('下書きは本人の様子にだけ戻る。確定したら変えられない。60 秒で置き終わらなければ残りを置いて確定する', () => {
    const t = pfNewTable('gpf1', PF.minBetDefault);
    pfSit(t, 'a', 'A社', 100_000, 'ka', 0);
    pfSit(t, 'b', 'B社', 100_000, 'kb', 0);
    const draft: PfPlacement = { normal: [C('D4'), C('E5')], stealth: null, fake: C('F6') };
    expect(pfDraft(t, 'a', draft)).toBeNull();
    expect(pfDraft(t, 'a', { normal: [PF.start], stealth: null, fake: null })).toMatch(/スタートとゴール/);
    expect(pfView(t, 'a', 0).mine).toEqual(draft);
    // 相手・見ている人には見えない
    expect(pfView(t, 'b', 0).mine).toEqual({ normal: [], stealth: null, fake: null });
    expect(pfView(t, 'x', 0).mine).toBeNull();
    expect(pfConfirm(t, 'b', FAR, 0)).toBeNull();
    expect(pfConfirm(t, 'b', FAR, 0)).toBe('もう確定しています');
    expect(pfDraft(t, 'b', draft)).toBe('もう確定しています');
    expect(pfView(t, 'a', 0).seats[1]!.ready).toBe(true);
    expect(pfTick(t, PF.placeMs - 1, seeded(3), uid)).toBe(false);
    expect(pfTick(t, PF.placeMs, seeded(3), uid)).toBe(true);
    expect(t.phase).toBe('countdown');
    const placed = t.boards[0]!.placed!;
    expect(t.boards[0]!.auto).toBe(true);
    expect(t.boards[1]!.auto).toBe(false);
    expect(pfPlacementProblem(placed)).toBeNull();
    expect(placed.normal).toEqual(expect.arrayContaining([C('D4'), C('E5')]));
    expect(placed.fake).toBe(C('F6'));
    expect(t.boards[1]!.placed).toEqual(FAR);
    pfTick(t, PF.placeMs + PF.countMs, seeded(3), uid);
    expect(t.phase).toBe('attack');
    expect(t.deadline).toBe(PF.placeMs + PF.countMs + PF.attackMs);
  });
});

describe('ピットフォール: 立つ・もう一度・止まって戻る', () => {
  it('待っている間に立つと返す。置いている間に立つと中止して立った人に返し、残った人は払ったまま待つ', () => {
    const t = pfNewTable('gpf1', PF.minBetDefault);
    pfSit(t, 'a', 'A社', 300_000, 'ka', 0);
    pfStand(t, 'a', 'u1', 0);
    expect(t.phase).toBe('idle');
    expect(t.stake).toBe(0);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['a', 300_000]]);
    t.payouts = [];
    pfSit(t, 'a', 'A社', 300_000, 'ka2', 0);
    pfSit(t, 'b', 'B社', 300_000, 'kb', 0);
    pfConfirm(t, 'a', FAR, 0);
    pfStand(t, 'b', 'u2', 10);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['b', 300_000]]);
    expect(t.phase).toBe('waiting');
    expect(t.seats[0]).toMatchObject({ pid: 'a', paidKey: 'ka2' });
    expect(t.seats[1]).toBeNull();
    expect(t.stake).toBe(300_000);
    // 新しい相手が来れば、また置くところから
    pfSit(t, 'c', 'C社', 300_000, 'kc', 20);
    expect(t.phase).toBe('placing');
    expect(t.boards[0]!.placed).toBeNull();
  });

  it('数えている間に立っても中止（攻略の前なので返す）', () => {
    const t = pfNewTable('gpf1', PF.minBetDefault);
    pfSit(t, 'a', 'A社', 100_000, 'ka', 0);
    pfSit(t, 'b', 'B社', 100_000, 'kb', 0);
    pfConfirm(t, 'a', FAR, 0);
    pfConfirm(t, 'b', FAR, 0);
    pfStand(t, 'a', 'u3', 0);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['a', 100_000]]);
    expect(t.phase).toBe('waiting');
    expect(t.seats[0]!.pid).toBe('b');
  });

  it('攻略中に立つと失敗（落ちたのと同じ）。相手がゴールすれば相手の勝ち。席は結果で空く', () => {
    const { t, now } = started();
    pfStand(t, 'a', 'u4', now + 500);
    expect(t.runs[0]!.status).toBe('left');
    expect(t.seats[0]!.leaving).toBe(true);
    expect(t.phase).toBe('attack');
    walk(t, 'b', 'rrrrrrruuuuuuu', now + 8000);
    expect(t.result).toMatchObject({ winner: 1, names: ['A社', 'B社'] });
    expect(t.seats[0]).toBeNull();
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['b', 200_000]]);
    // 立った人にも、結果の間は盤と道を見せる
    expect(pfView(t, 'a', now).result!.boards).not.toBeNull();
  });

  it('攻略中に 2 人とも立つと引き分け（両方失敗）でそれぞれに返し、台は空く', () => {
    const { t, now } = started();
    pfStand(t, 'a', 'u5', now + 10);
    pfStand(t, 'b', 'u6', now + 20);
    expect(t.result!.winner).toBe(-1);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([
      ['a', 100_000],
      ['b', 100_000],
    ]);
    expect(t.phase).toBe('idle');
    // 台はすぐ空いても、収支には引き分けとして数える
    expect(pfRoundResults(t)).toEqual([
      { pid: 'a', name: 'A社', net: 0 },
      { pid: 'b', name: 'B社', net: 0 },
    ]);
  });

  it('もう一度: 2 人とも押したら同じ額で次の勝負。押さなかった人は 30 秒で席を立ち、押した人は払ったまま待つ', () => {
    const { t, now } = started();
    walk(t, 'a', 'rrrrrrruuuuuuu', now + 5000);
    expect(t.phase).toBe('result');
    expect(pfAgain(t, 'a', 'ka2', now + 6000)).toBeNull();
    expect(pfAgain(t, 'a', 'ka3', now + 6000)).toBe('もう押しています');
    expect(t.phase).toBe('result');
    expect(pfAgain(t, 'b', 'kb2', now + 7000)).toBeNull();
    expect(t.phase).toBe('placing');
    expect(t.round).toBe(2);
    expect(t.seats.map((s) => s!.paidKey)).toEqual(['ka2', 'kb2']);
    // 次の勝負: a だけが押す → 30 秒で b は席を立ち、a は待つ
    const n2 = now + 8000;
    pfConfirm(t, 'a', FAR, n2);
    pfConfirm(t, 'b', FAR, n2);
    pfTick(t, n2 + PF.countMs, seeded(1), uid);
    walk(t, 'b', 'rrrrrrruuuuuuu', n2 + PF.countMs + 9000);
    expect(t.result!.winner).toBe(1);
    pfAgain(t, 'a', 'ka4', n2 + 20_000);
    pfTick(t, t.deadline, seeded(1), uid);
    expect(t.phase).toBe('waiting');
    expect(t.seats).toEqual([expect.objectContaining({ pid: 'a', paidKey: 'ka4' }), null]);
    // だれも押さなければ台は空く
    const y = started();
    walk(y.t, 'a', 'rrrrrrruuuuuuu', y.now + 5000);
    pfTick(y.t, y.t.deadline, seeded(1), uid);
    expect(y.t.phase).toBe('idle');
    expect(y.t.seats).toEqual([null, null]);
  });

  it('もう一度を押して払ったあと、相手が立った: 押した人は待つ。押したあとに自分が立つと返す', () => {
    const { t, now } = started();
    walk(t, 'a', 'rrrrrrruuuuuuu', now + 5000);
    t.payouts = [];
    pfAgain(t, 'b', 'kb2', now + 6000);
    pfStand(t, 'a', 'u7', now + 6500);
    expect(t.phase).toBe('waiting');
    expect(t.seats[0]!.pid).toBe('b');
    pfStand(t, 'b', 'u8', now + 7000);
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['b', 100_000]]);
    expect(t.phase).toBe('idle');
    // 結果の間に押してから立つ
    const y = started();
    walk(y.t, 'a', 'rrrrrrruuuuuuu', y.now + 5000);
    y.t.payouts = [];
    pfAgain(y.t, 'a', 'ka9', y.now + 6000);
    pfStand(y.t, 'a', 'u9', y.now + 6500);
    expect(y.t.payouts.map((p) => [p.pid, p.amount])).toEqual([['a', 100_000]]);
  });

  it('1 人で待っている人が 60 秒切れたままなら返して席を立たせる', () => {
    const t = pfNewTable('gpf1', PF.minBetDefault);
    pfSit(t, 'a', 'A社', 100_000, 'ka', 0);
    pfAway(t, 'a', true, 1000);
    expect(pfTick(t, 1000 + PF.awayMs - 1, seeded(1), uid)).toBe(false);
    expect(pfTick(t, 1000 + PF.awayMs, seeded(1), uid)).toBe(true);
    expect(t.phase).toBe('idle');
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([['a', 100_000]]);
  });

  it('止まって戻った: 途中の勝負は中止して払った人全員に返し、台を空ける（結果の配当はそのまま）', () => {
    const { t } = started();
    pfRefundAll(t, 'r1');
    expect(t.payouts.map((p) => [p.pid, p.amount])).toEqual([
      ['a', 100_000],
      ['b', 100_000],
    ]);
    expect(t.phase).toBe('idle');
    const y = started();
    walk(y.t, 'a', 'rrrrrrruuuuuuu', y.now + 5000);
    pfAgain(y.t, 'b', 'kb2', y.now + 6000);
    pfRefundAll(y.t, 'r2');
    // 勝った配当（2 人分）と、もう一度を押して払った b への返金
    expect(y.t.payouts.map((p) => [p.pid, p.amount])).toEqual([
      ['a', 200_000],
      ['b', 100_000],
    ]);
  });
});

describe('ピットフォール: 罠が様子に漏れない', () => {
  /** 様子を JSON にして、その中に盤の罠の場所が入っていないかを、置き場所だけが違う 2 つの盤で比べる */
  it('攻略している本人・相手・見ている人のどの様子も、結果の前は置いた場所で変わらない', () => {
    // 席 1 の置いた盤（席 0 が進む）を 2 通り。スタートの隣は両方とも光らない形
    const b1 = P(['A5', 'B7', 'D2', 'F3', 'G5', 'C8'], 'E6', 'H2');
    const b2 = P(['C3', 'D7', 'E2', 'G3', 'F5', 'A8'], 'B6', 'H4');
    expect(pfWarns(b1, PF.start)).toBe(pfWarns(b2, PF.start));
    const x = started(FAR, b1);
    const y = started(FAR, b2);
    for (const who of ['a', 'b', 'x']) expect(JSON.stringify(pfView(x.t, who, 0)), who).toBe(JSON.stringify(pfView(y.t, who, 0)));
    // 置いている間: 相手の下書き・確定した形は、自分の様子に入らない
    const t1 = pfNewTable('gpf1', PF.minBetDefault);
    const t2 = pfNewTable('gpf1', PF.minBetDefault);
    for (const t of [t1, t2]) {
      pfSit(t, 'a', 'A社', 100_000, 'ka', 0);
      pfSit(t, 'b', 'B社', 100_000, 'kb', 0);
    }
    pfConfirm(t1, 'b', b1, 0);
    pfConfirm(t2, 'b', b2, 0);
    for (const who of ['a', 'x']) expect(JSON.stringify(pfView(t1, who, 0)), who).toBe(JSON.stringify(pfView(t2, who, 0)));
    pfConfirm(t1, 'a', FAR, 0);
    pfConfirm(t2, 'a', FAR, 0);
    for (const who of ['a', 'b', 'x']) expect(JSON.stringify(pfView(t1, who, 0)), who).toBe(JSON.stringify(pfView(t2, who, 0)));
  });

  it('相手の攻略の様子（位置・落ちた・光った）は、結果の前は自分の様子に入らない', () => {
    const x = started();
    const y = started();
    walk(x.t, 'b', 'rrr', x.now + 100);
    pfStand(x.t, 'b', 'u10', x.now + 200);
    // b が動いて立った台と、何もしていない台で、a の様子の中身は相手の席の「切れた」などを除いて同じ
    const va = pfView(x.t, 'a', 0);
    const vb = pfView(y.t, 'a', 0);
    expect(va.run).toEqual(vb.run);
    expect(JSON.stringify(va)).not.toContain('"pos":3');
    expect(va.result).toBeNull();
  });
});

// 下書きのまま「残りを自動で」の時に、20 手の上限を本当に守っているか（ばらばらの下書きでも）
describe('ピットフォール: 自動で置いた形はいつも決まりどおり', () => {
  it('乱数の下書き 500 通り', () => {
    const rand = seeded(77);
    for (let k = 0; k < 500; k++) {
      const used = new Set<number>([PF.start, PF.goal]);
      const pick = () => {
        let c: number;
        do c = rand(64);
        while (used.has(c));
        used.add(c);
        return c;
      };
      const n = rand(7);
      const draft: PfPlacement = { normal: Array.from({ length: n }, pick), stealth: rand(2) ? pick() : null, fake: rand(2) ? pick() : null };
      const p = pfAutoFill(draft, rand);
      expect(pfPlacementProblem(p)).toBeNull();
      expect(pfShortestPath(p)!).toBeLessThanOrEqual(PF.maxPath);
    }
  });
});
