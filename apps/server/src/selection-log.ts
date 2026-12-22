// SELECTION POKER の対戦履歴（D1 の selection_games。2026-12-22）。1 勝負に 1 行。同じ記録は何度書いても 1 行（主キーに時刻と勝負の鍵）

import type { SpGameRecord } from '@jiro/core';

/** 残す期間 */
export const SP_LOG_KEEP_MS = 90 * 86_400_000;
/** 画面に出す数 */
export const SP_LOG_SHOW = 20;

/** 書く。prune なら古い行も消す（毎回は消さない: 探すだけでも読み出しになる） */
export async function writeSelectionGame(db: D1Database, marketId: string, g: SpGameRecord, prune: boolean): Promise<void> {
  const st = [db.prepare('INSERT OR IGNORE INTO selection_games (market_id, at, id, data) VALUES (?, ?, ?, ?)').bind(marketId, g.at, g.id, JSON.stringify(g))];
  if (prune) st.push(db.prepare('DELETE FROM selection_games WHERE market_id = ? AND at < ?').bind(marketId, g.at - SP_LOG_KEEP_MS));
  await db.batch(st);
}

/** この市場の最近の勝負（新しい順） */
export async function readSelectionGames(db: D1Database, marketId: string, limit: number = SP_LOG_SHOW): Promise<SpGameRecord[]> {
  const r = await db.prepare('SELECT data FROM selection_games WHERE market_id = ? ORDER BY at DESC, id DESC LIMIT ?').bind(marketId, limit).all<{ data: string }>();
  const out: SpGameRecord[] = [];
  for (const x of r.results) {
    try {
      out.push(JSON.parse(x.data) as SpGameRecord);
    } catch {
      // 読めない行は飛ばす
    }
  }
  return out;
}
