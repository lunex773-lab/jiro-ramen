// 対人戦の対戦履歴（D1）: SELECTION POKER の selection_games（2026-12-22）・ニム零式の nim_games（2026-12-23）。
// 1 勝負（1 対局）に 1 行。同じ記録は何度書いても 1 行（主キーに時刻と勝負の鍵）

import type { NzGameRecord, SpGameRecord } from '@jiro/core';

/** 残す期間 */
export const SP_LOG_KEEP_MS = 90 * 86_400_000;
/** 画面に出す数 */
export const SP_LOG_SHOW = 20;

type LogTable = 'selection_games' | 'nim_games';

async function write(db: D1Database, table: LogTable, marketId: string, g: { id: string; at: number }, prune: boolean): Promise<void> {
  const st = [db.prepare(`INSERT OR IGNORE INTO ${table} (market_id, at, id, data) VALUES (?, ?, ?, ?)`).bind(marketId, g.at, g.id, JSON.stringify(g))];
  if (prune) st.push(db.prepare(`DELETE FROM ${table} WHERE market_id = ? AND at < ?`).bind(marketId, g.at - SP_LOG_KEEP_MS));
  await db.batch(st);
}

async function read<T>(db: D1Database, table: LogTable, marketId: string, limit: number): Promise<T[]> {
  const r = await db.prepare(`SELECT data FROM ${table} WHERE market_id = ? ORDER BY at DESC, id DESC LIMIT ?`).bind(marketId, limit).all<{ data: string }>();
  const out: T[] = [];
  for (const x of r.results) {
    try {
      out.push(JSON.parse(x.data) as T);
    } catch {
      // 読めない行は飛ばす
    }
  }
  return out;
}

/** 書く。prune なら古い行も消す（毎回は消さない: 探すだけでも読み出しになる） */
export const writeSelectionGame = (db: D1Database, marketId: string, g: SpGameRecord, prune: boolean) => write(db, 'selection_games', marketId, g, prune);
/** この市場の最近の勝負（新しい順） */
export const readSelectionGames = (db: D1Database, marketId: string, limit: number = SP_LOG_SHOW) => read<SpGameRecord>(db, 'selection_games', marketId, limit);

/** ニム零式の対局 */
export const writeNimGame = (db: D1Database, marketId: string, g: NzGameRecord, prune: boolean) => write(db, 'nim_games', marketId, g, prune);
export const readNimGames = (db: D1Database, marketId: string, limit: number = SP_LOG_SHOW) => read<NzGameRecord>(db, 'nim_games', marketId, limit);
