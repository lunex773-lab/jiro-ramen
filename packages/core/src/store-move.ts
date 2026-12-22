// 店を会社から会社へ移す（SELECTION POKER の店舗の卓。2026-12-22。計画 docs/SELECTION_POKER_PLAN.md 5）。
//
// ■ 店の評価額（storeValue）: 設備の売値 ＋ 在庫（届く予定の荷物も）＋ 直近 7 日の店の営業利益の平均 × 30（赤字は 0）
// ■ 移すときに直すもの（adoptStore。中身の値打ち・評判・営業の設定・従業員・日報は変えない）
//   ・id: 会社の状態の番号（nextId）は会社ごとに数えるので、別の会社の店をそのまま入れると id がぶつかる（従業員の取り違え・
//     受け取りの確かめ verify.ts の誤り）。店の中の id をすべて「種類＋番号~印」に付け直す（印は市場で 1 つずつ増える。番号には「~」が
//     入らないので、端末が閉店後に作った id ともぶつからない）
//   ・日付: 会社ごとに営業日の番号が違う。届く日・期限・採用日・けが・シフトの日などを、受け取る会社の日付にそろえる
// ■ 端末の閉店後の変更（まだサーバーに届いていないもの）
//   異動・設備の売買・発注などを手元でした店をサーバーの中身で渡すと、二重になったり消えたりする。端末は地下に入るときに店ごとの中身の印
//   （storeDigest）を送り、サーバーの中身と違う店は、その日は賭けられない（market-link.ts ugEnter）

import { autoStoreName, closeStoreEstimate } from './sim/stores';
import { FIRST_STORE_ID } from './sim/company';
import { shiftGameDays } from './sim/rebase';
import type { GameState, Id, StoreEntry } from './types';

/** 店を賭けられる最低の評価額 */
export const STAKE_MIN_VALUE = 10_000_000;

export interface StoreValue {
  /** 設備の売値 */
  equipment: number;
  /** 在庫と届く予定の荷物 */
  stock: number;
  /** 直近 7 日の店の営業利益の平均（1 日あたり。赤字は負） */
  profit: number;
  total: number;
}

/** 店の評価額（円。中身は変えない） */
export function storeValue(s: GameState, entry: StoreEntry): StoreValue {
  const est = closeStoreEstimate(s, entry.id);
  const hist = (entry.id === s.company.activeStoreId ? s.history : (entry.snapshot?.history ?? [])).slice(-7);
  const profit = hist.length > 0 ? Math.round(hist.reduce((a, r) => a + r.operatingProfit, 0) / hist.length) : 0;
  const equipment = est?.equipmentValue ?? 0;
  const stock = est?.stockValue ?? 0;
  return { equipment, stock, profit, total: equipment + stock + Math.max(0, profit) * 30 };
}

/** 賭けられない理由（home: 本店 / active: 今入っている店 / broken: 壊れた・復旧工事中 / works: 工事中 / changed: 閉店後に手を加えた / low: 評価額が低い） */
export type StakeBlock = 'home' | 'active' | 'broken' | 'works' | 'changed' | 'low';

export const STAKE_BLOCK_TEXT: Record<StakeBlock, string> = {
  home: '本店は賭けられません',
  active: '今入っている店は賭けられません',
  broken: '壊れている・復旧工事中の店は賭けられません',
  works: '工事中の店は賭けられません',
  changed: '閉店後に手を加えた店は、次の営業日を終えるまで賭けられません',
  low: '評価額が ¥10,000,000 に届いていません',
};

/**
 * この店を賭けられない理由（賭けられるなら null）。changed は端末とサーバーで中身が違う店の id（ugEnter が調べたもの）。
 * 今入っている店（端末・サーバーのどちらも）は賭けられないので、会社の最後の 1 店がなくなることはない
 */
export function stakeProblem(s: GameState, entry: StoreEntry, changed: readonly Id[] = []): StakeBlock | null {
  if (entry.propertyId === 'home' || entry.id === FIRST_STORE_ID) return 'home';
  if (entry.id === s.company.activeStoreId || !entry.snapshot) return 'active';
  if (entry.wreck || entry.strikeHit) return 'broken';
  if (entry.snapshot.closedForConstruction > 0) return 'works';
  if (changed.includes(entry.id)) return 'changed';
  if (storeValue(s, entry).total < STAKE_MIN_VALUE) return 'low';
  return null;
}

// ───────────────────────── 中身の印 ─────────────────────────

/**
 * 店の値打ちに関わる中身の印（従業員・設備・在庫・届く予定・店長・施設など）。端末とサーバーで同じ中身なら同じになる。
 * 方針・営業時間・店名など、店と一緒に移っても困らないものは入れない。プレイヤーがいる店は 'active'
 */
export function storeDigest(entry: StoreEntry): string {
  const p = entry.snapshot;
  if (!p) return 'active';
  const sum = (list: readonly { qty: number; unitCost: number }[]) => Math.round(list.reduce((a, l) => a + l.qty * l.unitCost, 0));
  const text = [
    p.stage,
    p.closedForConstruction,
    entry.managerId ?? '',
    entry.wreck ? `${entry.wreck.id}/${entry.wreck.paidDay ?? ''}` : '',
    entry.strikeHit?.strikeId ?? '',
    entry.shelter?.status ?? '',
    (entry.amenities ?? []).map((a) => a.id).join(','),
    p.employees.map((e) => `${e.id}/${e.profile.employment ?? 'full'}/${e.profile.wage}/${e.profile.hourly ?? 0}`).join(','),
    p.equipment.map((e) => `${e.id}/${Math.round(e.condition)}`).join(','),
    sum(p.inventory),
    sum(p.deliveries),
  ].join('|');
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2246822519);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

/** 会社の全部の店の印（端末が地下に入るときに送る） */
export function storeDigests(s: GameState): Record<Id, string> {
  return Object.fromEntries(s.company.stores.map((e) => [e.id, storeDigest(e)]));
}

/** 端末の印と中身が違う店（端末にない店・どちらかでプレイヤーがいる店も）。印が届いていなければ全部 */
export function changedStores(s: GameState, digests: Record<Id, unknown> | null): Id[] {
  return s.company.stores.filter((e) => !digests || digests[e.id] !== storeDigest(e)).map((e) => e.id);
}

// ───────────────────────── id の付け直し ─────────────────────────

/** newId が作る id（種類の英字＋番号）と、前に移ったときに付け直した id。席（seat0〜）は店の中の決まった番号なので付け直さない */
const ID_FORM = /^([A-Za-z]+)\d+(?:~[0-9a-z]+)?$/;

function collectIds(v: unknown, out: Map<string, string>, tag: string): void {
  if (Array.isArray(v)) {
    for (const x of v) collectIds(x, out, tag);
    return;
  }
  if (!v || typeof v !== 'object') return;
  const o = v as Record<string, unknown>;
  if (typeof o.id === 'string' && !out.has(o.id)) {
    const f = ID_FORM.exec(o.id);
    if (f && f[1] !== 'seat') out.set(o.id, `${f[1]}${out.size + 1}~${tag}`);
  }
  for (const x of Object.values(o)) collectIds(x, out, tag);
}

function replaceIds(v: unknown, map: ReadonlyMap<string, string>): unknown {
  if (typeof v === 'string') return map.get(v) ?? v;
  if (Array.isArray(v)) return v.map((x) => replaceIds(x, map));
  if (!v || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) o[k] = replaceIds(o[k], map);
  return o;
}

/** 見た目の番号がない前の版の従業員は、見た目が id から決まる（端末の staff-look.ts と同じ式）。id を付け直しても顔が変わらないように番号を入れる */
function lookOfId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1_000_000;
}

export interface AdoptOpts {
  /** 付け直す id の印（市場で 1 つずつ増える番号。36 進） */
  tag: string;
  /** 受け取る会社の日付 − 渡す会社の日付 */
  dayShift: number;
  /** 渡す会社・受け取る会社の屋号（自動で付いた店名は、受け取る会社の屋号に直す） */
  fromShop: string;
  toShop: string;
}

/** 渡す会社の店（プレイヤーがいない店）から、受け取る会社に入れる店を作る（元の店は書き換えない） */
export function adoptStore(entry: StoreEntry, opts: AdoptOpts): StoreEntry {
  if (!entry.snapshot) throw new Error('プレイヤーがいる店は移せません');
  const e = JSON.parse(JSON.stringify(entry)) as StoreEntry;
  const p = e.snapshot!;
  for (const x of p.employees) x.profile.look ??= lookOfId(x.id);
  // 閉店後なので客はいない（念のため空にする）
  p.customers = [];
  p.orders = [];
  p.queue = [];
  p.insideQueue = [];
  if (opts.dayShift !== 0) {
    shiftGameDays(e, opts.dayShift);
    e.openedDay = Math.max(0, e.openedDay);
    p.history = p.history.filter((r) => r.day >= 1);
  }
  const ids = new Map<string, string>([[e.id, `store1~${opts.tag}`]]);
  collectIds(p, ids, opts.tag);
  e.snapshot = replaceIds(p, ids) as StoreEntry['snapshot'];
  e.managerId = e.managerId === null ? null : (ids.get(e.managerId) ?? null);
  if (e.deputies) e.deputies = e.deputies.map((d) => ({ ...d, employeeId: ids.get(d.employeeId) ?? d.employeeId }));
  const auto = autoStoreName(opts.fromShop, entry) === entry.name;
  e.id = ids.get(entry.id)!;
  if (auto) e.name = autoStoreName(opts.toShop, e) ?? e.name;
  return e;
}
