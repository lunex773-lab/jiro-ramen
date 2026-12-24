// 地下のバーの作品の読み書き（D1。docs/BAR_PLAN.md。2026-12-24）。
// 1 杯の制作で書くのは 5 行ほど（作品・期間ごとの自己最高・制作者）。順位は書いた行の並びをそのまま読むだけで、見るたびに数え直さない

import { arrangeShow, BAR_WORK, barOldScopes, barScopes, pushBest, workFor, type BarBoard, type BarBoardRow, type BarMakerRow, type BarShowItem, type BarShowTag, type BarWork } from '@jiro/core';

/** 作品と、作者の pid・作った市場（端末へは送らない） */
export interface StoredWork {
  w: BarWork;
  maker: string;
  market: string;
}

interface WorkLine {
  id: string;
  maker: string;
  market_id: string;
  star_sum: number;
  star_n: number;
  orders: number;
  data: string;
}
const COLS = 'w.id, w.maker, w.market_id, w.star_sum, w.star_n, w.orders, w.data';

function fromLine(x: WorkLine): StoredWork | null {
  try {
    const d = JSON.parse(x.data) as Omit<BarWork, 'id'>;
    return { w: { ...d, id: x.id, ...(x.star_n > 0 ? { st: [x.star_sum, x.star_n] as [number, number] } : {}), ...(x.orders > 0 ? { or: x.orders } : {}) }, maker: x.maker, market: x.market_id };
  } catch {
    return null;
  }
}
const lines = (r: D1Result | undefined): StoredWork[] => ((r?.results ?? []) as WorkLine[]).flatMap((x) => fromLine(x) ?? []);

/** 作品の id: 時刻（36 進 9 桁）＋でたらめな 6 桁 */
export function newWorkId(now: number): string {
  const r = crypto.getRandomValues(new Uint32Array(2));
  return now.toString(36).padStart(9, '0') + (((r[0]! * 4294967296 + r[1]!) % 36 ** 6) + 36 ** 6).toString(36).slice(1);
}

/** 自分の作品（新しい順）・作った数・頼まれた回数の合計 */
export interface Inventory {
  works: StoredWork[];
  made: number;
}
export async function readInventory(db: D1Database, maker: string): Promise<Inventory> {
  const [w, m] = await db.batch([
    db.prepare(`SELECT ${COLS} FROM bar_works w WHERE w.maker = ? AND w.kept = 1 ORDER BY w.id DESC LIMIT ?`).bind(maker, BAR_WORK.keep + 10),
    db.prepare('SELECT made FROM bar_makers WHERE maker = ?').bind(maker),
  ]);
  return { works: lines(w), made: ((m?.results ?? [])[0] as { made?: number } | undefined)?.made ?? 0 };
}

export async function readWork(db: D1Database, id: string): Promise<StoredWork | null> {
  const x = await db.prepare(`SELECT ${COLS} FROM bar_works w WHERE w.id = ?`).bind(id).first<WorkLine>();
  return x ? fromLine(x) : null;
}

/** 出来た作品を残し、自己最高・制作者の数を直す。二度書いても数は増えない。更新した順位の種類を返す */
export async function writeWork(db: D1Database, w: BarWork, maker: string, marketId: string, now: number): Promise<BarBoard[]> {
  const sc = barScopes(w.at);
  const boards: [BarBoard, string][] = [['all', sc.all], ['week', sc.week], ['month', sc.month]];
  const [had, mk, best] = await db.batch([
    db.prepare('SELECT id FROM bar_works WHERE id = ?').bind(w.id),
    db.prepare('SELECT top FROM bar_makers WHERE maker = ?').bind(maker),
    db.prepare('SELECT scope, total FROM bar_best WHERE maker = ? AND scope IN (?, ?, ?)').bind(maker, sc.all, sc.week, sc.month),
  ]);
  const total = Math.round(w.s * 100);
  const old = new Map(((best?.results ?? []) as { scope: string; total: number }[]).map((x) => [x.scope, x.total]));
  const up = boards.filter(([, k]) => total > (old.get(k) ?? -1)).map(([b]) => b);
  // 前の書き込みは済んでいた（答えだけが届かなかった）
  if ((had?.results ?? []).length > 0) return boards.filter(([, k]) => old.get(k) === total).map(([b]) => b);
  let top: number[] = [];
  try {
    top = JSON.parse(((mk?.results ?? [])[0] as { top?: string } | undefined)?.top ?? '[]') as number[];
  } catch {
    // 壊れていれば数え直し
  }
  top = pushBest(top, w.s);
  const sum = Math.round(top.reduce((s, v) => s + v, 0) * 100);
  const { id, me: _me, st: _st, or: _or, ...data } = w;
  const st = [
    db.prepare('INSERT INTO bar_works (id, maker, market_id, data) VALUES (?, ?, ?, ?)').bind(id, maker, marketId, JSON.stringify(data)),
    db
      .prepare('INSERT INTO bar_makers (maker, name, made, top, top_sum) VALUES (?, ?, 1, ?, ?) ON CONFLICT(maker) DO UPDATE SET name = excluded.name, made = made + 1, top = excluded.top, top_sum = excluded.top_sum')
      .bind(maker, w.by, JSON.stringify(top), sum),
  ];
  for (const [b, k] of boards) {
    if (!up.includes(b)) continue;
    st.push(
      db
        .prepare('INSERT INTO bar_best (maker, scope, work, total, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(maker, scope) DO UPDATE SET work = excluded.work, total = excluded.total, at = excluded.at WHERE excluded.total > bar_best.total')
        .bind(maker, k, id, total, w.at),
    );
  }
  await db.batch(st);
  // 古い週・月の順位と、順位から外れた「捨てた作品」の片付け（たまに。自分の分だけ）
  if (Math.random() < 0.1) await tidyWorks(db, maker, now);
  return up;
}

/** 2 つ前より古い週・月の順位を消し、もうどの順位にもない「捨てた作品」を消す */
export async function tidyWorks(db: D1Database, maker: string, now: number): Promise<void> {
  const o = barOldScopes(now);
  await db.batch([
    db.prepare("DELETE FROM bar_best WHERE scope >= 'W' AND scope < ?").bind(o.week),
    db.prepare("DELETE FROM bar_best WHERE scope >= 'M' AND scope < ?").bind(o.month),
    db.prepare('DELETE FROM bar_reviews WHERE work IN (SELECT id FROM bar_works WHERE maker = ? AND kept = 0 AND id NOT IN (SELECT work FROM bar_best WHERE maker = ?))').bind(maker, maker),
    db.prepare('DELETE FROM bar_works WHERE maker = ? AND kept = 0 AND id NOT IN (SELECT work FROM bar_best WHERE maker = ?)').bind(maker, maker),
  ]);
}

/** 自分の作品を捨てる。順位に載っていれば、インベントリから外すだけ（順位と展示には残る）。捨てたものがなければ false */
export async function dropWork(db: D1Database, id: string, maker: string): Promise<boolean> {
  const [gone, hid] = await db.batch([
    db.prepare('DELETE FROM bar_works WHERE id = ? AND maker = ? AND kept = 1 AND id NOT IN (SELECT work FROM bar_best WHERE maker = ?)').bind(id, maker, maker),
    db.prepare('UPDATE bar_works SET kept = 0 WHERE id = ? AND maker = ? AND kept = 1').bind(id, maker),
  ]);
  if ((gone?.meta.changes ?? 0) > 0) {
    await db.prepare('DELETE FROM bar_reviews WHERE work = ?').bind(id).run();
    return true;
  }
  return (hid?.meta.changes ?? 0) > 0;
}

/** 頼まれた: 作品の回数と、作者の取り分（作った市場の会社へ、作者が次に来たときに払う） */
export async function countOrder(db: D1Database, x: StoredWork): Promise<void> {
  await db.batch([
    db.prepare('UPDATE bar_works SET orders = orders + 1 WHERE id = ?').bind(x.w.id),
    db.prepare('INSERT INTO bar_royalty (maker, market_id, orders) VALUES (?, ?, 1) ON CONFLICT(maker, market_id) DO UPDATE SET orders = orders + 1').bind(x.maker, x.market),
  ]);
}

/** 作者の取り分を払う。pay は同じ鍵なら一度だけ払う決まり。途中で止まっても、次に同じ回数の分をやり直す。払った額を返す */
export async function claimRoyalty(db: D1Database, maker: string, marketId: string, pay: (yen: number, key: string, n: number) => Promise<boolean>): Promise<{ yen: number; orders: number }> {
  const r = await db.prepare('SELECT orders, paid, claim FROM bar_royalty WHERE maker = ? AND market_id = ?').bind(maker, marketId).first<{ orders: number; paid: number; claim: number | null }>();
  if (!r) return { yen: 0, orders: 0 };
  const to = r.claim ?? r.orders;
  if (to <= r.paid) return { yen: 0, orders: r.orders };
  if (r.claim === null) await db.prepare('UPDATE bar_royalty SET claim = ? WHERE maker = ? AND market_id = ? AND claim IS NULL').bind(to, maker, marketId).run();
  const n = to - r.paid;
  if (!(await pay(n * BAR_WORK.royalty, `bar:roy:${maker}:${to}`, n))) return { yen: 0, orders: r.orders };
  await db.prepare('UPDATE bar_royalty SET paid = ?, claim = NULL WHERE maker = ? AND market_id = ?').bind(to, maker, marketId).run();
  return { yen: n * BAR_WORK.royalty, orders: r.orders };
}

/** ★ を付ける（付け直すと前の分を引く）。作品の新しい合計と人数 */
export async function rateWork(db: D1Database, id: string, pid: string, star: number): Promise<[number, number] | null> {
  const prev = '(SELECT star FROM bar_reviews WHERE work = ?1 AND pid = ?2)';
  const r = await db.batch([
    db.prepare(`UPDATE bar_works SET star_sum = star_sum + ?3 - COALESCE(${prev}, 0), star_n = star_n + (CASE WHEN ${prev} IS NULL THEN 1 ELSE 0 END) WHERE id = ?1`).bind(id, pid, star),
    // 少ない人数の満点が上に来すぎないように、★3 が 3 人いるものとして平均する
    db.prepare('UPDATE bar_works SET fame = ((star_sum + 9) * 1000) / (star_n + 3) WHERE id = ?1').bind(id),
    db.prepare('INSERT OR REPLACE INTO bar_reviews (work, pid, star) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM bar_works WHERE id = ?1)').bind(id, pid, star),
    db.prepare('SELECT star_sum, star_n FROM bar_works WHERE id = ?1').bind(id),
  ]);
  const x = (r[3]?.results ?? [])[0] as { star_sum: number; star_n: number } | undefined;
  return x ? [x.star_sum, x.star_n] : null;
}

// ───────────────────────── 順位・展示 ─────────────────────────

export type BoardData = { kind: 'work'; key: string; rows: StoredWork[] } | { kind: 'maker'; col: 'made' | 'top_sum'; rows: MakerLine[] };
interface MakerLine {
  maker: string;
  name: string;
  made: number;
  top: string;
  top_sum: number;
}

export async function readBoard(db: D1Database, b: BarBoard, now: number): Promise<BoardData> {
  if (b === 'made' || b === 'maker') {
    const col = b === 'made' ? 'made' : 'top_sum';
    const r = await db.prepare(`SELECT maker, name, made, top, top_sum FROM bar_makers ORDER BY ${col} DESC LIMIT ?`).bind(BAR_WORK.top).all<MakerLine>();
    return { kind: 'maker', col, rows: r.results };
  }
  const key = barScopes(now)[b];
  const r = await db.prepare(`SELECT ${COLS} FROM bar_best b JOIN bar_works w ON w.id = b.work WHERE b.scope = ? ORDER BY b.total DESC, b.at ASC LIMIT ?`).bind(key, BAR_WORK.top).all<WorkLine>();
  return { kind: 'work', key, rows: r.results.flatMap((x) => fromLine(x) ?? []) };
}

export const boardRows = (d: Extract<BoardData, { kind: 'work' }>, pid: string): BarBoardRow[] => d.rows.map((x, i) => ({ rank: i + 1, w: workFor(x.w, x.maker === pid) }));
const makerRow = (x: MakerLine, rank: number, col: 'made' | 'top_sum', me: boolean): BarMakerRow => {
  let best = 0;
  try {
    best = (JSON.parse(x.top) as number[])[0] ?? 0;
  } catch {
    // 読めなければ 0
  }
  return { rank, by: x.name, ...(me ? { me: true as const } : {}), v: col === 'made' ? x.made : x.top_sum / 100, made: x.made, top: best };
};
/** 制作数・制作者の順位（同じ値は同じ順位） */
export function makerRows(d: Extract<BoardData, { kind: 'maker' }>, pid: string): BarMakerRow[] {
  let rank = 0;
  return d.rows.map((x, i) => {
    if (i === 0 || d.rows[i - 1]![d.col] !== x[d.col]) rank = i + 1;
    return makerRow(x, rank, d.col, x.maker === pid);
  });
}

/** 上位に入っていない自分の順位（作品がなければ null） */
export async function readMyRank(db: D1Database, d: BoardData, pid: string): Promise<BarBoardRow | BarMakerRow | null> {
  if (d.kind === 'maker') {
    const x = await db.prepare('SELECT maker, name, made, top, top_sum FROM bar_makers WHERE maker = ?').bind(pid).first<MakerLine>();
    if (!x) return null;
    const n = await db.prepare(`SELECT COUNT(*) AS n FROM bar_makers WHERE ${d.col} > ?`).bind(x[d.col]).first<{ n: number }>();
    return makerRow(x, (n?.n ?? 0) + 1, d.col, true);
  }
  const x = await db.prepare(`SELECT ${COLS}, b.total AS total, b.at AS bat FROM bar_best b JOIN bar_works w ON w.id = b.work WHERE b.maker = ? AND b.scope = ?`).bind(pid, d.key).first<WorkLine & { total: number; bat: number }>();
  const w = x ? fromLine(x) : null;
  if (!x || !w) return null;
  const n = await db.prepare('SELECT COUNT(*) AS n FROM bar_best WHERE scope = ? AND (total > ? OR (total = ? AND at < ?))').bind(d.key, x.total, x.total, x.bat).first<{ n: number }>();
  return { rank: (n?.n ?? 0) + 1, w: workFor(w.w, true) };
}

/** 展示する作品（世界上位・週間上位・高評価・新着・気まぐれ） */
export async function readShow(db: D1Database, now: number, rnd: number = Math.random()): Promise<{ tag: BarShowTag; rank?: number; w: StoredWork }[]> {
  const sc = barScopes(now);
  const board = `SELECT ${COLS} FROM bar_best b JOIN bar_works w ON w.id = b.work WHERE b.scope = ? ORDER BY b.total DESC, b.at ASC LIMIT ?`;
  const n = BAR_WORK.show;
  const [top, week, fame, fresh, first] = await db.batch([
    db.prepare(board).bind(sc.all, n),
    db.prepare(board).bind(sc.week, n),
    db.prepare(`SELECT ${COLS} FROM bar_works w WHERE w.star_n > 0 ORDER BY w.fame DESC LIMIT ?`).bind(n),
    db.prepare(`SELECT ${COLS} FROM bar_works w ORDER BY w.id DESC LIMIT ?`).bind(n),
    db.prepare('SELECT id FROM bar_works ORDER BY id LIMIT 1'),
  ]);
  // 気まぐれ: いちばん古い作品から今までの、でたらめな時刻の次に作られた作品
  const from = parseInt(((first?.results ?? [])[0] as { id?: string } | undefined)?.id?.slice(0, 9) ?? '', 36);
  let pick: StoredWork[] = [];
  if (Number.isFinite(from)) {
    const at = Math.floor(from + rnd * Math.max(0, now - from));
    pick = lines(await db.prepare(`SELECT ${COLS} FROM bar_works w WHERE w.id >= ? ORDER BY w.id LIMIT ?`).bind(at.toString(36).padStart(9, '0'), n).all());
  }
  const wrap = (l: StoredWork[]) => l.map((x) => ({ id: x.w.id, x }));
  return arrangeShow({ top: wrap(lines(top)), week: wrap(lines(week)), fame: wrap(lines(fame)), new: wrap(lines(fresh)), pick: wrap(pick) }).map((o) => ({ tag: o.tag, ...(o.rank ? { rank: o.rank } : {}), w: o.w.x }));
}
export const showItems = (l: { tag: BarShowTag; rank?: number; w: StoredWork }[], pid: string): BarShowItem[] => l.map((o) => ({ tag: o.tag, ...(o.rank ? { rank: o.rank } : {}), w: workFor(o.w.w, o.w.maker === pid) }));
