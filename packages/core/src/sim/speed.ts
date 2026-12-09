// ゲームの速度（倍速）の決まり（オーナーの判断 2026-11-13）。
// 店で決まったイベントが起きている間は倍速を解除する（設定でオフにできる。初期はオン）。起きたら解除し、終わるまでその速さより上げられない。
// 解除するイベントはオーナーが選んだもの（UFO・金色覚醒・横バウンス・クマ・YouTuber・テレビ取材・撮影や取材の許可の確認待ち）。
// 設定の画面にはイベントの名前を出さない（ネタバレになる。オーナーの指示 2026-11-13）。
// 解除したときの速さは設定で等倍か2倍。それより遅く遊んでいるとき（×1 で 2倍を選んだ など）は、そのまま。
// 爆発事故の火事・武器の事件の間は、設定に関係なくいつも等倍（armory.ts の speedLocked。オーナーの指示 2026-11-11）。

import type { ChaosKind, Customer, GameState, SpecialKind } from '../types';
import { speedLocked } from './armory';

/** 倍速を解除するイベントの種類 */
export type SlowEventKey = 'ufo' | 'golden' | 'bounce' | 'bear' | 'youtuber' | 'tv' | 'request';

/** 解除するイベント（オーナーが選んだもの。2026-11-13） */
export const SLOW_EVENT_KEYS: readonly SlowEventKey[] = ['ufo', 'golden', 'bounce', 'bear', 'youtuber', 'tv', 'request'];

/** 倍速の解除の設定。speed = 解除したときの速さ（1 か 2） */
export interface EventSlowConfig {
  on: boolean;
  speed?: number;
}

/** 倍速の上限（今の速さがこれより上なら、これに下げる） */
export interface SpeedLimit {
  cap: number;
  /** 何が起きているか（知らせに使う。起きているときだけ出る） */
  label: string;
  /** 画面に出す理由 */
  reason: string;
  /** 爆発事故・武器の事件（設定に関係なく等倍。速さのボタンは押せない） */
  hard: boolean;
}

/** 珍客イベントのうち、解除するもの（鼻ほじり・口論は解除しない） */
const CHAOS_KEY: Partial<Record<ChaosKind, SlowEventKey>> = { ufo: 'ufo', golden: 'golden', bounce: 'bounce', bear: 'bear' };

/** 店にいる珍しい客のうち、解除するもの（覆面調査員・珍しいお客さん・鼻ほじり・口論は解除しない） */
const SPECIAL_KEY: Partial<Record<SpecialKind, SlowEventKey>> = {
  youtuber: 'youtuber',
  tv_performer: 'tv',
  tv_camera: 'tv',
  tv_staff: 'tv',
  alien: 'ufo',
  golden: 'golden',
  dancer: 'bounce',
  bear: 'bear',
};

const LABEL: Record<SlowEventKey, string> = {
  ufo: '珍客イベント',
  golden: '珍客イベント',
  bounce: '珍客イベント',
  bear: '珍客イベント',
  youtuber: 'YouTuber',
  tv: 'テレビ取材',
  request: '確認を待っています',
};

const gone = (c: Customer) => c.state === 'left' || c.state === 'abandoned' || c.state === 'dead';

/** 店で今起きている、倍速を解除するイベント（確認の順） */
export function activeSlowEvents(s: GameState): SlowEventKey[] {
  if (s.phase !== 'prep' && s.phase !== 'open' && s.phase !== 'closing') return [];
  const out: SlowEventKey[] = [];
  const add = (k: SlowEventKey | undefined) => {
    if (k && !out.includes(k)) out.push(k);
  };
  const ev = s.events;
  if (ev?.requests && ev.requests.length > 0) add('request');
  for (const run of ev?.chaos?.active ?? []) add(CHAOS_KEY[run.kind]);
  for (const c of s.customers) {
    if (gone(c) || !c.special) continue;
    add(SPECIAL_KEY[c.special.kind]);
  }
  return out;
}

/** 店で起きている、倍速を解除するイベント（なければ null） */
export function eventSpeedLock(s: GameState): string | null {
  const k = activeSlowEvents(s)[0];
  return k ? LABEL[k] : null;
}

/** 解除したときの速さ（1 か 2） */
export function slowSpeedOf(cfg: EventSlowConfig): number {
  return cfg.speed === 2 ? 2 : 1;
}

/** 今の倍速の上限（上限がなければ null） */
export function speedLimit(s: GameState, cfg: EventSlowConfig | boolean): SpeedLimit | null {
  if (speedLocked(s)) {
    const label = s.events?.accident ? '事故' : '事件';
    return { cap: 1, label, reason: `${label}の間は倍速にできません`, hard: true };
  }
  const c: EventSlowConfig = typeof cfg === 'boolean' ? { on: cfg } : cfg;
  if (!c.on) return null;
  const label = eventSpeedLock(s);
  if (!label) return null;
  const cap = slowSpeedOf(c);
  return { cap, label, reason: cap <= 1 ? `${label}の間は倍速にできません（設定で変えられます）` : `${label}の間は×${cap}までです（設定で変えられます）`, hard: false };
}

/**
 * 倍速にできない理由（できるなら null）。爆発事故・武器の事件はいつも。events が true（または設定）なら、珍しいことが起きている間も。
 * 解除したときの速さを2倍にしている設定では、×2 までは理由を返さない
 */
export function speedLockReason(s: GameState, events: EventSlowConfig | boolean): string | null {
  const l = speedLimit(s, events);
  return l && l.cap <= 1 ? l.reason : null;
}

// ───────────────────────── 倍速の段階と解放（オーナーの判断 2026-12-08） ─────────────────────────

/** 倍速の段階（×1 → ×2 → ×3 → ×5 → ×10。10倍速はオーナーの指示 2026-12-08） */
export const GAME_SPEEDS = [1, 2, 3, 5, 10] as const;

/**
 * 各倍速を使えるようにする実績（オーナーの判断 2026-12-08 案B）。
 * ×2 = 初めての黒字、×3 = 評判店（★3.0）、×5 = 鍛えられた厨房（累計300杯）、×10 = 名店の仲間入り（★4.0・1日70杯）。
 * 実績を見て決めるので、前から達成している人はすぐ使える
 */
export const SPEED_GOAL: Readonly<Record<number, string>> = { 2: 'black_day', 3: 'rep3', 5: 'served300', 10: 'rep4' };

/** その倍速を使えるか */
export function speedUnlocked(s: GameState, sp: number): boolean {
  if (sp === 1) return true;
  const goal = SPEED_GOAL[sp];
  return !!goal && s.career.goalsDone.includes(goal);
}

/** 使える倍速（遅い順。×1 はいつも） */
export function unlockedSpeeds(s: GameState): number[] {
  return GAME_SPEEDS.filter((sp) => speedUnlocked(s, sp));
}

/** 使える倍速のうち、sp 以下でいちばん速いもの（前に遊んだ速さを続けるとき） */
export function allowedSpeed(s: GameState, sp: number): number {
  let best = 1;
  for (const v of unlockedSpeeds(s)) if (v <= sp) best = v;
  return best;
}

// ───────────────────────── 10倍速の間のトラブルの知らせ（オーナーの判断 2026-12-08、2026-12-09 に変更） ─────────────────────────

/**
 * この速さより速い（10倍速）とき、トラブルが起きたら知らせる。速さは変えない
 * （2026-12-08 は5倍速に戻していた。オーナーの指示 2026-12-09「通知だけ行い強制解除はやめよう」）
 */
export const RUSH_NOTICE_ABOVE = 5;

/** 10倍速の間に知らせるトラブルの種類（オーナーが選んだもの: 設備の故障・在庫切れ・お客さんのトラブル・従業員のトラブル） */
export type RushTrouble = 'breakdown' | 'stockout' | 'customer' | 'staff';

export const RUSH_TROUBLE_LABEL: Record<RushTrouble, string> = {
  breakdown: '設備の故障',
  stockout: '在庫切れ',
  customer: 'お客さんのトラブル',
  staff: '従業員のトラブル',
};

/** 知らせ（注意・危険のもの）の種類から、きっかけを決める。知らせの code の「:」の前で見る */
const NOTICE_TROUBLE: Readonly<Record<string, RushTrouble>> = {
  broken: 'breakdown',
  stock: 'stockout',
  complaint: 'customer',
  linger: 'customer',
  messy: 'customer',
  smoke: 'customer',
  chaos: 'customer',
  argue: 'staff',
  abandon: 'staff',
  absent: 'staff',
  late: 'staff',
  quit: 'staff',
  injured: 'staff',
  stuck: 'staff',
  mgrAbsent: 'staff',
};

/** どこまで見たか（端末が持つ。状態には入れない） */
export interface TroubleMark {
  day: number;
  breakdowns: number;
  stockouts: number;
  noticeId: string | null;
}

export function troubleMark(s: GameState): TroubleMark {
  return { day: s.day, breakdowns: s.today.breakdowns, stockouts: s.today.stockouts, noticeId: s.notices.at(-1)?.id ?? null };
}

/**
 * mark のあとに、10倍速の間に知らせるトラブルが起きたか（起きていなければ null）。故障・在庫切れは日の数字で、
 * トラブルは新しく出た知らせ（注意・危険）で見る。知らせの「よい知らせ」（修理の完了・珍客の来店など）は数えない
 */
export function troubleSince(s: GameState, mark: TroubleMark): RushTrouble | null {
  const sameDay = mark.day === s.day;
  if (s.today.breakdowns > (sameDay ? mark.breakdowns : 0)) return 'breakdown';
  if (s.today.stockouts > (sameDay ? mark.stockouts : 0)) return 'stockout';
  for (let i = s.notices.length - 1; i >= 0; i--) {
    const n = s.notices[i]!;
    if (n.id === mark.noticeId) break;
    if (n.level !== 'warn' && n.level !== 'danger') continue;
    const k = NOTICE_TROUBLE[n.code.split(':')[0]!];
    if (k) return k;
  }
  return null;
}
