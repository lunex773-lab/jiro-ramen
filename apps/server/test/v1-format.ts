// 市場の Durable Object の古い保存の形（v1。2026-12-17 までの版）を作る。移行の試験で、本番にある形をそのまま再現する。
// 書き方は前の版の market.ts（save・writeBlob・writeCompany）と同じ: kv に見出し、chunks に 64K 文字の断片
import { checksum, type MarketState } from '@jiro/core';
import { splitText } from '../src/checkpoint';

export const V1_CHUNK = 64 * 1024;
const V1_BIG = 4096;

export interface V1Room {
  market: MarketState | null;
  meta: unknown;
  cids: Map<string, { entries(): unknown }>;
  ctx: DurableObjectState;
  load(): void;
}

export interface V1Options {
  /** 途中のセーブの中身（会社の id → 文字列）。目印（checkpoint）の slot の場所に書く */
  checkpoints?: Map<string, string>;
  /** 会社の状態をまるごと 1 つの塊にした、もっと古い形で書く会社 */
  whole?: ReadonlySet<string>;
  /** 廃止した株式の記録（前の版の形。stocks・stockLog・stockCandles の 3 つの塊） */
  stocks?: { trades: unknown; events: unknown; candles: unknown } & Record<string, unknown>;
}

export function v1Blob(sql: SqlStorage, key: string, text: string, chunks = splitText(text, V1_CHUNK)): void {
  sql.exec('DELETE FROM chunks WHERE key = ?', key);
  chunks.forEach((c, i) => sql.exec('INSERT INTO chunks (key, idx, data) VALUES (?, ?, ?)', key, i, c));
  v1Put(sql, `blob:${key}`, JSON.stringify({ n: chunks.length, sum: checksum(text), length: text.length }));
}

function v1Put(sql: SqlStorage, k: string, v: string): void {
  sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v);
}

/** 今の市場を古い形だけで保存した状態にする（新しい形の表は消す）。このあと load() すると移行する */
export function toV1(room: V1Room, o: V1Options = {}): void {
  const m = room.market!;
  const sql = room.ctx.storage.sql;
  room.ctx.storage.transactionSync(() => {
    sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS chunks (key TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (key, idx))');
    sql.exec('DELETE FROM kv');
    sql.exec('DELETE FROM chunks');
    for (const c of m.companies) {
      if (o.whole?.has(c.id)) {
        v1Blob(sql, `company:${c.id}`, JSON.stringify(c.state));
        continue;
      }
      const order: string[] = [];
      const big: string[] = [];
      const small: string[] = [];
      for (const [k, v] of Object.entries(c.state)) {
        const t = JSON.stringify(v) as string | undefined;
        if (t === undefined) continue;
        order.push(k);
        if (t.length >= V1_BIG) {
          big.push(k);
          v1Blob(sql, `cs:${c.id}:${k}`, t);
        } else small.push(`${JSON.stringify(k)}:${t}`);
      }
      v1Blob(sql, `cs:${c.id}:`, `{${small.join(',')}}`);
      v1Put(sql, `cs:${c.id}`, JSON.stringify({ order, big }));
    }
    for (const [id, text] of o.checkpoints ?? []) v1Blob(sql, `cp:${id}:${m.companies.find((c) => c.id === id)!.checkpoint!.slot ?? 0}`, text);
    const { intel, sabotage, ...rest } = m;
    v1Blob(sql, 'shell', JSON.stringify({ ...rest, companies: m.companies.map(({ state: _s, ...r }) => r) }));
    if (o.stocks) {
      const { trades, events, candles, ...core } = o.stocks;
      v1Blob(sql, 'stocks', JSON.stringify(core));
      v1Blob(sql, 'stockLog', JSON.stringify({ trades, events }));
      v1Blob(sql, 'stockCandles', JSON.stringify(candles));
    }
    if (intel) v1Blob(sql, 'intel', JSON.stringify(intel));
    if (sabotage) v1Blob(sql, 'sabotage', JSON.stringify(sabotage));
    v1Blob(sql, 'cids', JSON.stringify(Object.fromEntries([...room.cids.entries()].map(([k, c]) => [k, c.entries()]))));
    v1Put(sql, 'meta', JSON.stringify(room.meta));
    sql.exec('DROP TABLE IF EXISTS store2');
  });
}
