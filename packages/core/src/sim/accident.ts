// 爆発事故（設計書 E）と、事故当日の仕込み開始時点へのリセット。
//
// 営業日・抽選の定義:
//   - 1営業日 = nextDay で仕込み（prep）が始まってから、閉店の精算まで
//   - 抽選はゲーム内の営業時間の10分ごと（オーナーの判断 2026-11-13）。1回の確率は、その日の営業時間の10分の数から逆算し、
//     1日の合計がいつも accidentChance（初回 1.0%）になるようにする（10分ごとに1%では4時間で約21%/日になり上がりすぎるため）。
//     10分ごとの抽選は「開店の操作（openShop）の中で」その日の分をまとめて行う（events の乱数は1日1回だけ使い、
//     その値を種にした別の乱数で各10分を引く。ほかのイベントの乱数の並びを変えない）。抽選した日を events.accidentDrawDay に記録し、
//     同じ日に二度抽選しない。開店のあとに保存して読み直しても、開店の操作は二度と行われないので再抽選しない
//   - 当たったら、最初に当たった10分の時刻に起きるように予約する（accidentPlan）
//
// 仕込み開始時点の控え（prepSnapshot）:
//   - nextDay で仕込みが始まる瞬間と、新しいキャリアの1日目に作る。それ以外（事故のあとの探索中を含む）では作らない
//   - 状態の中に持つので、ローカル・クラウド・ルームのどの保存にも状態と一緒に入る
//   - 控えがない日（このバージョンより前のセーブを途中から続けた日）は抽選しない
//
// 復元（resetAccident）は控えの値で丸ごと置き換える（足し引きしない）ので、二重に実行しても経済の値は変わらない。
// 事故が起きているときだけ受け付け、復元すると事故の記録が消えるので、2回目の要求は何もせずに失敗する。

import { openDurationOf, SEC_PER_MIN } from './hours';
import { BALANCE } from '../data/balance';
import { STAGES } from '../data/stages';
import { equipmentCenter } from '../geometry';
import { FIRE_LINES } from '../data/events';
import type { AccidentState, GameState, Id, ShopEvents } from '../types';
import { dist, newId, rand } from '../util';
import { defOf } from './equipment';
import { ensureEvents, evRand, finishEvent, noteDraw, noteFire, restoreEvent, takeForced } from './events';
import { dropHand } from './interact';
import { eventSayTime, sayEvent } from './customers';
import { emit, notify, type SimCtx } from './notices';
import { cash } from './economy';

const X = BALANCE.events.explosion;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ───────────────────────── 仕込み開始時点の控え ─────────────────────────

/** その日の仕込み開始時点の控えを作る（nextDay と新規キャリアの1日目からだけ呼ぶ） */
export function takePrepSnapshot(s: GameState): void {
  // 会社（ほかの店の中身）は控えに入れない（事故はプレイヤーがいる店だけのこと。控えも軽くなる）
  const { prepSnapshot: _snap, history: _history, reviews: _reviews, players: _players, company: _company, ...rest } = s;
  s.prepSnapshot = { day: s.day, state: clone(rest) };
}

/** 今日の控えがあるか */
export function hasPrepSnapshot(s: GameState): boolean {
  return !!s.prepSnapshot && s.prepSnapshot.day === s.day && typeof s.prepSnapshot.state === 'object' && s.prepSnapshot.state !== null;
}

// ───────────────────────── 抽選と発生 ─────────────────────────

/** 爆発事故を抽選できる日か（理由を返す。できるなら null） */
function accidentBlocked(s: GameState): string | null {
  if (s.tutorial) return 'チュートリアル中は起きません';
  if (s.day < X.minDay) return `${X.minDay}日目から起きます`;
  if (!hasPrepSnapshot(s)) return '今日の仕込み開始時点の記録がないため起きません（次の営業日から）';
  return null;
}

/**
 * 今、爆発事故を強制的に起こせるか（開発用の欄 ?debug=1 からの強制発生）。起こせなければ理由。読むだけ
 */
export function explosionUnavailable(s: GameState): string | null {
  const blocked = accidentBlocked(s);
  if (blocked) return blocked;
  if (s.events?.accident) return 'すでに事故が起きています';
  if (s.phase !== 'prep' && s.phase !== 'open') return '仕込み中か営業中に起こせます';
  return null;
}

/**
 * その日の爆発の確率。まだ一度も爆発が起きていなければ初回の確率（1.0%）、一度起きたあとは通常の確率（0.001%）。
 * ひとりの経営・共同経営・オンライン市場で同じ（オーナーの指示 2026-11-12）
 */
export function accidentChance(s: GameState): number {
  const first = !((s.events?.stats.explosion?.fired ?? 0) > 0);
  return first ? X.firstChancePerDay : X.chancePerDay;
}

/**
 * その日の10分ごとの抽選の時刻（営業の秒。開店から10分・20分…閉店の前まで）と、1回の確率。
 * 1回の確率 p は、1日の確率 P と抽選の回数 n から 1 − (1 − P)^(1/n)（n 回のどれかで当たる確率が P になる）
 */
export function accidentChecks(s: GameState): { times: number[]; perCheck: number } {
  const slot = X.checkEveryMin * SEC_PER_MIN;
  const open = openDurationOf(s);
  const times: number[] = [];
  for (let t = slot; t < open - 1e-6; t += slot) times.push(t);
  // 営業が10分より短い日は、真ん中で1回
  if (times.length === 0) times.push(open / 2);
  const P = accidentChance(s);
  const perCheck = P >= 1 ? 1 : 1 - Math.pow(1 - P, 1 / times.length);
  return { times, perCheck };
}

/** 開店の操作の中で1日1回だけ呼ぶ（その日の10分ごとの抽選をまとめて行う） */
export function drawAccident(s: GameState): void {
  const ev = ensureEvents(s);
  if (ev.accidentDrawDay === s.day) return;
  ev.accidentDrawDay = s.day;
  ev.accidentPlan = null;
  if (accidentBlocked(s)) return;
  const forced = takeForced(s, 'explosion');
  if (forced) {
    ev.accidentPlan = { id: newId(s, 'ev'), day: s.day, atOpenT: 3 };
    ev.forced.push('explosion'); // 発生したときに「強制」として記録する
    return;
  }
  noteDraw(s, 'explosion');
  // events の乱数は1日1回だけ使い、その値を種にして10分ごとに引く
  const local = { rng: Math.floor(evRand(s) * 4294967296) >>> 0 };
  const { times, perCheck } = accidentChecks(s);
  const at = times.find(() => rand(local) < perCheck);
  if (at === undefined) return;
  ev.accidentPlan = { id: newId(s, 'ev'), day: s.day, atOpenT: at };
}

/** テスト用の強制発生（営業中ならすぐに予兆、仕込み中なら開店の3秒後） */
export function forceAccident(s: GameState, ctx: SimCtx): { ok: boolean; reason?: string } {
  const blocked = explosionUnavailable(s);
  if (blocked) return { ok: false, reason: blocked };
  const ev = ensureEvents(s);
  if (s.phase === 'open') {
    ev.accidentPlan = { id: newId(s, 'ev'), day: s.day, atOpenT: s.openT };
    ev.forced.push('explosion');
    startWarning(s, ctx, ev);
    return { ok: true };
  }
  if (s.phase === 'prep') {
    if (!ev.forced.includes('explosion')) ev.forced.push('explosion');
    // 今日の抽選を済ませていれば、予約を直接入れる
    if (ev.accidentDrawDay === s.day) ev.accidentPlan = { id: newId(s, 'ev'), day: s.day, atOpenT: 3 };
    return { ok: true };
  }
  return { ok: false, reason: '仕込み中か営業中に起こせます' };
}

/** 異常を起こす設備（寸胴 → 麺釜 → 何でも） */
function accidentSource(s: GameState): { id: Id | null; pos: { x: number; z: number } } {
  const placed = s.equipment.filter((e) => e.placed && defOf(e).w > 0);
  const e = placed.find((x) => defOf(x).role === 'soup') ?? placed.find((x) => defOf(x).role === 'boiler') ?? placed[0];
  if (!e) {
    const st = STAGES[s.career.stage]!;
    return { id: null, pos: { x: st.playerSpawn.x, z: st.playerSpawn.z } };
  }
  return { id: e.id, pos: equipmentCenter(e) };
}

function startWarning(s: GameState, ctx: SimCtx, ev: ShopEvents): void {
  const plan = ev.accidentPlan;
  if (!plan) return;
  const src = accidentSource(s);
  ev.accident = { id: plan.id, day: s.day, stage: 'warning', t: 0, sourceId: src.id, pos: src.pos, burning: src.id ? [{ id: src.id, at: 0 }] : [], panicked: {} };
  ev.accident.nextSpread = nextSpreadAt(s, ev.accident);
  ev.accidentPlan = null;
  const forced = takeForced(s, 'explosion');
  const rec = noteFire(s, 'explosion', forced, { chance: forced ? null : accidentChance(s), happening: true });
  ev.accident.eventId = rec.id;
  notify(s, ctx, 'accident', 'danger', '🔥 寸胴から火が出た！ガスのにおいがする…');
  emit(ctx, { type: 'accidentWarning', targetId: src.id ?? undefined, pos: src.pos });
}

/** 爆発。店は壊滅し、店員と客は動かなくなり、プレイヤーは気を失う。営業処理はここで止まる */
function blast(s: GameState, ctx: SimCtx, ev: ShopEvents): void {
  const acc = ev.accident!;
  acc.stage = 'destroyed';
  acc.t = 0;
  if (acc.eventId) finishEvent(s, acc.eventId, `店が爆発した（燃えた設備 ${acc.burning?.length ?? 0}台）`);
  for (const p of s.players) dropHand(s, p, ctx);
  for (const e of s.employees) {
    dropHand(s, e, ctx);
    e.ai.steps = [];
    e.ai.taskId = null;
    e.ai.path = [];
  }
  ev.buzz = null;
  // 画面の演出（閃光・暗転）の邪魔をしないよう、通知はトーストの出ない info にする
  notify(s, ctx, 'accident', 'info', '店が爆発した');
  emit(ctx, { type: 'explosion', targetId: acc.sourceId ?? undefined, pos: acc.pos });
}

/** step から（営業処理の前）: 予約の時刻になったら予兆を始め、予兆が終わったら爆発させる */
export function updateAccident(s: GameState, dt: number, ctx: SimCtx): void {
  const ev = s.events;
  if (!ev) return;
  if (ev.accidentPlan && !ev.accident && s.phase === 'open' && ev.accidentPlan.day === s.day && s.openT >= ev.accidentPlan.atOpenT) startWarning(s, ctx, ev);
  const acc = ev.accident;
  if (acc?.stage === 'warning') {
    acc.t += dt;
    spreadFire(s, ctx, acc);
    panic(s, acc);
    if (acc.t >= X.warningSec) blast(s, ctx, ev);
  }
}

/** 燃える設備（置いてあって大きさのあるもの） */
function flammable(s: GameState) {
  return s.equipment.filter((e) => e.placed && defOf(e).w > 0);
}

/** 次の1台に燃え移る予兆の経過秒（すべて燃えていれば Infinity） */
function nextSpreadAt(s: GameState, acc: AccidentState): number {
  const total = flammable(s).length;
  const lit = acc.burning?.length ?? 0;
  if (lit >= total) return Infinity;
  const first = acc.sourceId ? 1 : 0;
  const k = lit - first + 1;
  const n = Math.max(1, total - first);
  return X.warningSec * X.spreadEndFrac * Math.pow(k / n, 1 / X.spreadPower);
}

/**
 * 火が設備から設備へ燃え移る（乱数を使わず、燃えている設備にいちばん近い設備から）。
 * 初めはゆっくり、だんだん速く燃え広がり、爆発の少し前には店の設備のすべてに火が回る
 */
function spreadFire(s: GameState, ctx: SimCtx, acc: AccidentState): void {
  const burning = (acc.burning ??= []);
  acc.nextSpread ??= nextSpreadAt(s, acc);
  while (acc.t >= acc.nextSpread) {
    const at = acc.nextSpread;
    const on = new Set(burning.map((b) => b.id));
    const lit = s.equipment.filter((e) => on.has(e.id));
    const from = lit.length > 0 ? lit.map((e) => equipmentCenter(e)) : [acc.pos];
    let best: { id: Id; d: number } | null = null;
    for (const e of flammable(s)) {
      if (on.has(e.id)) continue;
      const c = equipmentCenter(e);
      const d = Math.min(...from.map((p) => dist(p, c)));
      if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) < 1e-9 && e.id < best.id)) best = { id: e.id, d };
    }
    if (!best) {
      acc.nextSpread = Infinity;
      return;
    }
    burning.push({ id: best.id, at });
    acc.nextSpread = nextSpreadAt(s, acc);
    if (burning.length >= 4 && !acc.panicked?.['notice:spread']) {
      (acc.panicked ??= {})['notice:spread'] = 1;
      notify(s, ctx, 'accident', 'danger', '🔥 火がほかの設備に燃え移っている！');
    }
  }
}

/** 火に気づいたお客さんと従業員が騒ぐ（立ち上がって火の方を見る・セリフ。店からは出ない） */
function panic(s: GameState, acc: AccidentState): void {
  if (acc.t < X.noticeSec) return;
  const said = (acc.panicked ??= {});
  const late = acc.t >= X.warningSec * 0.55;
  const window = Math.max(1, X.warningSec * 0.5);
  const people: { id: Id; kind: 'customer' | 'staff' }[] = [
    ...s.customers.filter((c) => c.pos.z >= 0.05).map((c) => ({ id: c.id, kind: 'customer' as const })),
    ...s.employees.filter((e) => e.presentToday).map((e) => ({ id: e.id, kind: 'staff' as const })),
  ];
  people.forEach((p, i) => {
    const n = said[p.id] ?? 0;
    if (n >= 2) return;
    // 気づく時刻を人ごとにずらす（いっせいに話さない）
    const at = X.noticeSec + ((i * 0.9) % window) + (n === 1 ? X.warningSec * 0.45 : 0);
    if (acc.t < at || (n === 1 && !late)) return;
    said[p.id] = n + 1;
    const pool = p.kind === 'customer' ? (n === 0 ? FIRE_LINES.customer : FIRE_LINES.customerLate) : n === 0 ? FIRE_LINES.staff : FIRE_LINES.staffLate;
    const line = pool[Math.floor(evRand(s) * pool.length) % pool.length]!;
    if (p.kind === 'customer') {
      const c = s.customers.find((x) => x.id === p.id);
      if (c) sayEvent(c, s, line, 2.5);
    } else {
      const e = s.employees.find((x) => x.id === p.id);
      if (e) e.say = { text: line, until: s.t + eventSayTime(line, 2.5), kind: 'event' };
    }
  });
}

/** 火に気づいて騒いでいる間（従業員は新しい仕事を始めない。画面では立ち上がって火の方を見る） */
export function accidentPanic(s: GameState): boolean {
  const acc = s.events?.accident;
  return !!acc && acc.stage === 'warning' && acc.t >= X.noticeSec;
}

/** 壊滅している間の step: 事故の経過時間だけを進める（売上・客・従業員・在庫は変えない） */
export function stepHalted(s: GameState, dt: number): void {
  const acc = s.events?.accident;
  if (acc) acc.t = Math.min(acc.t + dt, 1e6);
}

/** 気を失っている（爆発から faintSec 秒まで） */
export function accidentFainted(s: GameState): boolean {
  const acc = s.events?.accident;
  return !!acc && acc.stage === 'destroyed' && acc.t < X.faintSec;
}

// ───────────────────────── リセット ─────────────────────────

/**
 * 事故当日の仕込み開始時点に戻す。
 * 戻すもの: 店・設備・在庫・客と注文・当日の売上と支出・従業員・当日のイベント・時刻と営業日の進行（控えの中身）
 * 戻さないもの: 前日までの日報・口コミ（控えと同じ）、プレイヤーの顔ぶれ、ID の連番、乱数、イベントの発生記録、状態の版番号、会社（ほかの店）
 */
export function resetAccident(s: GameState, actorId: Id, accidentId: unknown, ctx: SimCtx): { ok: boolean; reason?: string } {
  const ev = s.events;
  const acc = ev?.accident;
  if (!ev || !acc) return { ok: false, reason: 'リセットする事故はありません' };
  if (typeof accidentId === 'string' && accidentId !== acc.id) return { ok: false, reason: 'この事故はすでにリセットされています' };
  if (acc.stage !== 'destroyed') return { ok: false, reason: 'まだ爆発していません' };
  if (acc.t < X.faintSec) return { ok: false, reason: 'まだ意識が戻っていません' };
  const actor = s.players.find((p) => p.id === actorId);
  const snap = s.prepSnapshot;
  if (!snap || snap.day !== acc.day || snap.day !== s.day || typeof snap.state !== 'object' || snap.state === null) {
    // 控えがない（起きないはずだが、進めなくならないように）: 事故を消して営業を続ける
    ev.accident = null;
    notify(s, ctx, 'accident', 'warn', '仕込み開始時点の記録が見つからないため、事故の前には戻せませんでした');
    emit(ctx, { type: 'accidentReset', actorId });
    return { ok: true };
  }
  const keep = {
    players: s.players,
    history: s.history,
    reviews: s.reviews,
    prepSnapshot: snap,
    company: s.company,
    version: s.version,
    nextId: Math.max(s.nextId, snap.state.nextId),
    rng: s.rng,
    paused: s.paused,
    // 共通市場の核ミサイル（じろ8）: 当たった・これから当たる記録は戻さない（戻すとサーバーが日を受け取らない）
    strikeOrder: s.strikeOrder ?? null,
    strikesTaken: s.strikesTaken ?? [],
    strikeAlerts: s.strikeAlerts ?? [],
    strikeFx: s.strikeFx ?? null,
    // 緑色の魔人の工作（統合修正 v2.0 VIP-005・006）: 指示は戻さない。今いる店で今日受けた工作は、被害（お金・従業員・設備）が
    // 戻るので記録からも外し、もう一度その時刻に来る（記録だけ残すと、奪われたお金のない強盗になりサーバーが日を受け取らない）
    ...sabotageKeep(s),
  };
  const kept = { rng: ev.rng, stats: ev.stats, resets: ev.resets + 1, log: ev.log, chaosRng: ev.chaos?.rng };
  if (acc.eventId) restoreEvent(s, acc.eventId, s.day, s.t);
  // サーバーが会社へ届けたお金（JIRO BANK の預け入れ・引き出し、企業間の貸し借りなど）は、もう相手に渡っているので戻さない（下で入れ直す）
  const snapCredits = new Set(snap.state.appliedCredits ?? []);
  const later = new Set((s.appliedCredits ?? []).filter((id) => !snapCredits.has(id)));
  const moved = s.transactions.filter((t) => t.key && later.has(t.key)).map((t) => ({ ...t }));
  const restored = clone(snap.state) as Partial<GameState>;
  for (const k of Object.keys(s) as (keyof GameState)[]) {
    if (!(k in restored) && !(k in keep)) delete (s as unknown as Record<string, unknown>)[k];
  }
  Object.assign(s, restored, keep);
  for (const t of moved) {
    cash(s, t.type, t.amount, t.memo, t.key!, true);
    if (t.type === 'bankDeposit' || t.type === 'bankWithdraw') s.bank = { dep: Math.max(0, (s.bank?.dep ?? 0) - t.amount), x: s.bank?.x ?? 0 };
    s.appliedCredits = [...(s.appliedCredits ?? []), t.key!].slice(-100);
  }
  const nev = ensureEvents(s);
  nev.rng = kept.rng;
  nev.stats = kept.stats;
  nev.resets = kept.resets;
  if (kept.log) nev.log = kept.log;
  // 珍客イベントの乱数も戻さない（じろ7 6）
  if (nev.chaos && kept.chaosRng !== undefined) nev.chaos.rng = kept.chaosRng;
  // 同じ日に二度抽選しない（控えは抽選の前の状態なので、ここで記録し直す）
  nev.accidentDrawDay = s.day;
  nev.accidentPlan = null;
  nev.accident = null;
  // プレイヤーは今の顔ぶれのまま、仕込みの開始時と同じ位置・手ぶらに戻す
  const st = STAGES[s.career.stage]!;
  s.players.forEach((p, i) => {
    p.pos = { x: st.playerSpawn.x + i * 0.6, z: st.playerSpawn.z };
    p.yaw = Math.PI;
    p.hand = { kind: 'none' };
    p.work = null;
  });
  for (const b of s.bowls) {
    if (b.loc.at === 'hand' && s.players.some((p) => b.loc.at === 'hand' && p.id === b.loc.actorId)) {
      b.loc = { at: 'rack' };
      b.state = 'clean';
      b.contents = null;
      b.orderId = null;
    }
  }
  const who = actor && s.players.length > 1 ? `${actor.name}さんが` : '';
  notify(s, ctx, 'accident', 'info', `${who}リセットしました。${s.day}日目の仕込みの開始時点に戻りました`);
  emit(ctx, { type: 'accidentReset', actorId, text: actor?.name });
  return { ok: true };
}


/** 爆発事故のリセットで残す、緑色の魔人の工作の記録（今いる店で今日受けたものは外し、店の印も戻す） */
function sabotageKeep(s: GameState): Pick<GameState, 'sabotageOrders' | 'sabotageLog' | 'sabotageFx'> {
  const activeId = s.company?.activeStoreId;
  const undo = new Set((s.sabotageLog ?? []).filter((x) => x.day === s.day && x.storeId === activeId).map((x) => x.id));
  for (const e of s.company?.stores ?? []) {
    if (e.wreck && undo.has(e.wreck.id)) delete e.wreck;
    if (e.harass && undo.has(e.harass.id)) delete e.harass;
  }
  return {
    sabotageOrders: s.sabotageOrders ?? [],
    sabotageLog: (s.sabotageLog ?? []).filter((x) => !undo.has(x.id)),
    sabotageFx: null,
  };
}
