// 全国のカジノ収支ランキング（統合カジノ G10 2026-12-15。docs/GRAND_CASINO_PLAN.md 18 章）。
// 書く: 地下のサーバー（市場ごとの UndergroundRoom）が 1 日 1 回、前に書いたあとに遊んだ人の今週・先週・生涯の合計を D1 の casino_agg に書く。
//   値は合計なので同じ行を何度書いても同じ。市場の種類（新規 fresh・育成 grown）は D1 の communities から書くときに入れる。
// 読む: ☰ メニューの問い合わせ。上位は期間と種類ごとに数分だけ地下のサーバーに置く（D1 の読み出しを減らす）。自分の行と順位は毎回読む。

import { CSNAT, csNatRows, type CasinoStatRow, type CsBoard, type CsRankRow } from '@jiro/core';

/** 1 回の batch に入れる文の数（D1 の 1 回の batch を大きくしすぎない） */
const BATCH = 50;

/** 書く文（その人の今週・先週・生涯。遊んでいない期間は書かない） */
export function casinoAggStatements(db: D1Database, marketId: string, rows: Iterable<CasinoStatRow>, now: number): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const r of rows) {
    for (const x of csNatRows(r)) {
      out.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO casino_agg (scope_key, market_id, player_id, entry, name, net, games, updated_at)
             VALUES (?, ?, ?, COALESCE((SELECT entry FROM communities WHERE market_id = ?), 'grown'), ?, ?, ?, ?)`,
          )
          .bind(x.scope, marketId, r.pid, marketId, r.name.slice(0, 40), x.net, x.games, now),
      );
    }
  }
  return out;
}

/** 書く（文が多ければ分けて）。書いた行の数を返す */
export async function writeCasinoAgg(db: D1Database, marketId: string, rows: Iterable<CasinoStatRow>, now: number): Promise<number> {
  const st = casinoAggStatements(db, marketId, rows, now);
  for (let i = 0; i < st.length; i += BATCH) await db.batch(st.slice(i, i + BATCH));
  return st.length;
}

/** 市場の種類（コミュニティの行がなければ育成） */
export async function marketBoard(db: D1Database, marketId: string): Promise<CsBoard> {
  const r = await db.prepare('SELECT entry FROM communities WHERE market_id = ?').bind(marketId).first<{ entry: string }>();
  return r?.entry === 'fresh' ? 'fresh' : 'grown';
}

interface AggLine {
  market_id: string;
  player_id: string;
  name: string;
  net: number;
  games: number;
}

/** 上位と載っている数（同じ純収支は同じ順位: 1, 2, 2, 4。並びは純収支・ゲームの数・名前） */
export interface NatBoard {
  lines: (CsRankRow & { mid: string; pid: string })[];
  total: number;
  at: number;
}

export async function readNatBoard(db: D1Database, scope: string, board: CsBoard, now: number, top: number = CSNAT.top): Promise<NatBoard> {
  const [list, cnt] = await db.batch([
    db.prepare('SELECT market_id, player_id, name, net, games FROM casino_agg WHERE scope_key = ? AND entry = ? ORDER BY net DESC, games DESC, name ASC LIMIT ?').bind(scope, board, top),
    db.prepare('SELECT COUNT(*) AS n FROM casino_agg WHERE scope_key = ? AND entry = ?').bind(scope, board),
  ]);
  const rows = (list?.results ?? []) as AggLine[];
  const lines: NatBoard['lines'] = [];
  rows.forEach((x, i) => {
    const prev = lines[i - 1];
    lines.push({ rank: prev && prev.net === x.net ? prev.rank : i + 1, name: x.name, net: x.net, games: x.games, mid: x.market_id, pid: x.player_id });
  });
  const n = ((cnt?.results ?? [])[0] as { n?: number } | undefined)?.n ?? lines.length;
  return { lines, total: n, at: now };
}

/** 本人（この市場の会社）の行と順位（載っていなければ null） */
export async function readNatMine(db: D1Database, scope: string, board: CsBoard, marketId: string, pid: string): Promise<CsRankRow | null> {
  const me = await db.prepare('SELECT net, games, name FROM casino_agg WHERE scope_key = ? AND market_id = ? AND player_id = ?').bind(scope, marketId, pid).first<{ net: number; games: number; name: string }>();
  if (!me) return null;
  const above = await db.prepare('SELECT COUNT(*) AS n FROM casino_agg WHERE scope_key = ? AND entry = ? AND net > ?').bind(scope, board, me.net).first<{ n: number }>();
  return { rank: (above?.n ?? 0) + 1, name: me.name, net: me.net, games: me.games, me: true };
}
