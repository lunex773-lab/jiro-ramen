// 共通市場（コミュニティ）の Durable Object（docs/MARKET_RANKING_PLAN.md）。1つの市場 = 1つの MarketRoom。
// 市場の経済の状態（企業・店舗・お金・同期の状態機械）はここだけが確定する（サーバー権威）。
//
// 時間: プレイヤーは端末で1日ずつ営業し、日の始め（day/start）に条件をもらい、日の終わり（day/commit）に状態を送る。
// JST の0時に期間を締め、いちばん進んだ企業の日付まで、遅れた企業を自動営業でそろえる（core の runSync）。
// 0時のアラームで同期を始め、続きがあればアラームで続け、全社がそろったら期間ごとの集計を D1 に書いてから期間を終える。
// 要求が来たときにも同期が残っていれば先に進める（アラームが遅れても、時計はサーバーの時刻だけで決まる）。
// Durable Object は要求を1つずつ処理するので、同じ日を二度計算しない（D1 への書き込みを待つ間も、同期の状態で操作を断る）。
//
// 保存: 市場の共通部分（企業の状態を除く）と、企業ごとの状態を、それぞれ固定長の断片に分けて SQLite に保存する。
// 変わった部分だけを書く（日の確定では、その企業と共通部分だけ）。読み込むときはチェックサムで確かめる。

import { DurableObject } from 'cloudflare:workers';
import {
  checkpointProblem,
  checksum,
  contestEnter,
  contestVote,
  ensureContests,
  commitDay,
  createMarket,
  exportCompany,
  finishSync,
  importCompany,
  joinMarket,
  launchMissile,
  jstDateKey,
  marketAction,
  marketCredit,
  marketCreditAck,
  marketCatchUp,
  marketCreditInbox,
  marketView,
  migrateMarket,
  MARKET_SCHEMA,
  nextJstMidnight,
  nextSyncAt,
  periodSummary,
  playerCompany,
  restoreCompany,
  retireCompany,
  runSync,
  startDay,
  syncPending,
  blackMarketBuy,
  intelOp,
  parseIntelOp,
  refreshIntel,
  type IntelBook,
  parseSabotageOp,
  refreshSabotage,
  sabotageOp,
  type SabotageBook,
  casinoMoney,
  giveShapeProblem,
  tradeExecute,
  ugEnter,
  ugGateCheck,
  ugLeave,
  ugRenew,
  ugJackpotNews,
  updateMarketSettings,
  validCheckpoint,
  validateState,
  ensureStocks,
  parseStockOp,
  stockOp,
  stockView,
  stockDetail,
  runAuction,
  dueAuction,
  nextAuctionAt,
  orderStockKeys,
  marketLive,
  type StockMarket,
  type Action,
  type ActionResult,
  type CheckpointMeta,
  type CommunitySettings,
  type CreditOp,
  type ExportedCompany,
  type MarketSettingsPatch,
  type GameState,
  type MarketCompany,
  type MarketState,
  type MarketView,
  type TradeGive,
} from '@jiro/core';
import type { Env } from './env';
import { RidCache, repairSplit, splitText } from './checkpoint';
import { HttpError, STATE_BODY_LIMITS, unpackStateBody } from './http';
import { grantCommunityRewards, grantFinalRewards, rankStatements } from './rank-store';
import { ensureSchema } from './schema';
import { isObj, log, safeJsonParse } from './util';
import { audit } from './audit';

const CHUNK_CHARS = 64 * 1024;
/**
 * 会社の状態のうち、これより大きい項目は別に保存する（2026-12-02: 無料枠の書き込み行数を抑える）。
 * 前は会社の状態をまるごと 1 つの断片の列にして、保存のたびに全部消して書き直していた（地下の札の延長・カジノの 1 回の賭けでも）。
 * 今は項目ごとに分け、小さい項目はまとめて 1 つにし、変わった断片だけを書き直す
 */
const BIG_FIELD_CHARS = 4096;
/** 断片の目印（同じ中身かどうかを見る） */
const chunkSig = (c: string) => `${checksum(c)}:${c.length}`;
/** 同期の集計を D1 に書けなかったときに、やり直すまでの時間 */
const RETRY_MS = 60_000;
/**
 * 1回の呼び出し（要求・アラーム）で自動営業する企業・日の数。Free の CPU 時間（1回あたりの上限）に収めるため小分けにし、
 * 続きはすぐ次のアラームで進める（結果は一度に計算したときと同じ）。計測: 1社1日 約0.6〜1.7ミリ秒（docs/MARKET_RANKING_REPORT.md 6章）
 */
export const SYNC_STEP_BUDGET = 4;
/** 小分けの途中は数回に1回だけ保存する（保存の書き込み行数を抑える。止まっても、保存した所から計算し直せば同じ結果） */
const SYNC_SAVE_EVERY = 5;
/** 同期を進めている最中に来たアラームを、かけ直すまでの時間 */
const ALARM_BUSY_RETRY_MS = 500;

export interface MarketMeta {
  marketId: string;
  code: string;
  name: string;
  ownerId: string;
  createdAt: number;
}

/** 画面に出す時計（サーバーの時刻。端末の時計は使わない） */
export interface MarketClock {
  serverNow: number;
  /** 次の JST の0時 */
  nextMidnight: number;
  /** 次に同期を始める時刻（同期することがなければ null） */
  nextSyncAt: number | null;
  /** 0時を過ぎて同期が済んでいない（新しい日は始められない） */
  syncPending: boolean;
}

/** Worker から渡される本人の情報（Durable Object は Worker からしか呼べないので信用してよい） */
export const MARKET_IDENTITY = { playerId: 'X-Jiro-Player-Id', name: 'X-Jiro-Player-Name' } as const;

function json(v: unknown, status = 200): Response {
  return new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

/** 日の確定・途中のセーブの本文を JSON の文字列にする（gzip なら圧縮を戻す）。読めなければエラーの応答 */
async function bodyText(req: Request): Promise<string | Response> {
  try {
    return await unpackStateBody(req, STATE_BODY_LIMITS);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.code, message: e.message }, e.status);
    throw e;
  }
}

/**
 * 企業の状態と株式・探偵の記録を除いた市場（共通部分として保存する形）。株式は別の塊（'stocks'）、探偵の報告と店の秘匿は 'intel'、
 * 緑色の魔人の工作の依頼は 'sabotage' に保存する
 */
type MarketShell = Omit<MarketState, 'companies' | 'stocks' | 'intel' | 'sabotage'> & { companies: Omit<MarketCompany, 'state'>[] };

export class MarketRoom extends DurableObject<Env> {
  private sql: SqlStorage;
  meta: MarketMeta | null = null;
  market: MarketState | null = null;
  private corrupt = false;
  /** 市場を消した（この Durable Object はもう使わない） */
  private destroyed = false;
  private cids = new Map<string, RidCache>();
  /** 状態が変わった企業（保存するもの。共通部分は毎回保存する） */
  private dirtyCompanies = new Set<string>();
  /** 同期を進めている最中（D1 への書き込みを待つ間に、二重に進めない） */
  private syncBusy = false;
  private syncSteps = 0;
  /** テスト用: サーバーの時刻のずれ（ミリ秒） */
  skewMs = 0;
  /** テスト用: この DO が書いた行の数（無料枠の書き込み行数の確かめ） */
  rowsWritten = 0;
  /** 保存してある断片の目印（キーごと）。同じ断片は書き直さない。トランザクションが失敗したら捨てる */
  private stored = new Map<string, { hdr: string; sums: string[] }>();
  /** kv に書いてある値（同じ値は書き直さない） */
  private kvCache = new Map<string, string>();
  /** 古い形（状態をまるごと 1 つ）で保存してある会社。次に保存するとき項目ごとの形にして、古い方を消す */
  private legacyCompanies = new Set<string>();
  /** 前の版の区切りで絵文字が化けていた断片（読んだあと、正しく保存し直す） */
  private repaired = new Set<string>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    void ctx.blockConcurrencyWhile(async () => {
      this.load();
    });
  }

  now(): number {
    return Date.now() + this.skewMs;
  }

  // ───────────────────────── 保存 ─────────────────────────

  private load(): void {
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS chunks (key TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (key, idx))');
    this.corrupt = false;
    this.market = null;
    this.stored.clear();
    this.kvCache.clear();
    this.legacyCompanies.clear();
    this.repaired.clear();
    const m = this.kvGet('meta');
    this.meta = m ? (JSON.parse(m) as MarketMeta) : null;
    if (!this.meta) return;
    // 古い形（市場をまるごと1つの断片の列に保存していた）
    if (this.kvGet('market') !== null) {
      this.loadLegacy();
      return;
    }
    const shellText = this.readBlob('shell');
    if (shellText === null) return;
    const shell = safeJsonParse(shellText);
    if (!isObj(shell) || shell.schema !== MARKET_SCHEMA || !Array.isArray(shell.companies)) {
      this.fail('market_bad_format');
      return;
    }
    const companies: MarketCompany[] = [];
    for (const c of shell.companies as Omit<MarketCompany, 'state'>[]) {
      const state = this.readCompany(c.id);
      if (!isObj(state)) {
        this.fail('market_company_corrupt');
        return;
      }
      companies.push({ ...c, state: state as unknown as GameState });
    }
    this.market = { ...(shell as unknown as MarketShell), companies } as MarketState;
    // 株式（docs/STOCK_PLAN.md）。古い市場にはない（要求のときに ensureStocks で作る）
    // 株式は 3 つの塊: 'stocks'（銘柄・注文・投資家。注文のたびに変わる）・'stockLog'（約定・出来事）・'stockCandles'（日足。成立のときだけ変わる）
    const stocksText = this.readBlob('stocks');
    if (stocksText !== null) {
      const sm = safeJsonParse(stocksText);
      const logText = this.readBlob('stockLog');
      const lg = logText === null ? {} : safeJsonParse(logText);
      const cdText = this.readBlob('stockCandles');
      const cd = cdText === null ? null : safeJsonParse(cdText);
      if (!isObj(sm) || !isObj(lg) || (cd !== null && !isObj(cd))) {
        this.fail('market_stocks_corrupt');
        return;
      }
      // 前の版（1 つの塊）なら、そのまま
      if (isObj(lg) && Array.isArray(lg.trades)) sm.trades = lg.trades;
      if (isObj(lg) && Array.isArray(lg.events)) sm.events = lg.events;
      if (cd) sm.candles = cd;
      this.market.stocks = orderStockKeys(sm as unknown as StockMarket);
    }
    // 探偵の報告と店の秘匿の契約（統合修正 v2.0 VIP-001〜003）。古い市場にはない（初めて頼んだときに作る）
    const intelText = this.readBlob('intel');
    if (intelText !== null) {
      const ib = safeJsonParse(intelText);
      if (!isObj(ib) || !Array.isArray(ib.reports) || !Array.isArray(ib.hides)) {
        this.fail('market_intel_corrupt');
        return;
      }
      this.market.intel = ib as unknown as IntelBook;
    }
    // 緑色の魔人の工作の依頼（統合修正 v2.0 VIP-005・006）。古い市場にはない（初めて頼んだときに作る）
    const sabText = this.readBlob('sabotage');
    if (sabText !== null) {
      const sb = safeJsonParse(sabText);
      if (!isObj(sb) || !Array.isArray(sb.jobs) || !isObj(sb.robbed)) {
        this.fail('market_sabotage_corrupt');
        return;
      }
      this.market.sabotage = sb as unknown as SabotageBook;
    }
    const cids = this.readBlob('cids');
    const raw = cids === null ? {} : safeJsonParse(cids);
    this.cids = new Map(Object.entries(isObj(raw) ? raw : {}).map(([k, v]) => [k, RidCache.from(v, 100)]));
    // 化けていた断片があった: 読めたので、正しく保存し直す（会社の断片なら、その会社を書き直す）
    if (this.repaired.size > 0) {
      for (const c of this.market.companies) {
        if ([...this.repaired].some((k) => k === `company:${c.id}` || k.startsWith(`cs:${c.id}:`))) this.dirtyCompanies.add(c.id);
      }
      log('warn', 'market_repaired', { marketId: this.meta?.marketId, keys: [...this.repaired] });
      this.save();
      this.repaired.clear();
    }
  }

  /** 古い形の市場（schema 1）を読み、新しい形にして保存し直す（データは消さない） */
  private loadLegacy(): void {
    const h = JSON.parse(this.kvGet('market')!) as { n: number; sum: string; length: number };
    const rows = this.sql.exec<{ idx: number; data: string }>("SELECT idx, data FROM market_chunks ORDER BY idx").toArray();
    const text = rows.map((r) => r.data).join('');
    if (rows.length !== h.n || text.length !== h.length || checksum(text) !== h.sum) {
      this.fail('market_corrupt');
      return;
    }
    const raw = safeJsonParse(text);
    const m = isObj(raw) && isObj(raw.market) ? migrateMarket(raw.market as Record<string, unknown>, this.now()) : null;
    if (!m) {
      this.fail('market_bad_format');
      return;
    }
    this.market = m;
    this.cids = new Map(Object.entries(isObj(raw) && isObj(raw.cids) ? raw.cids : {}).map(([k, v]) => [k, RidCache.from(v, 100)]));
    this.markAll();
    this.save();
    this.tx(() => {
      this.exec("DELETE FROM kv WHERE k = 'market'");
      this.exec('DROP TABLE IF EXISTS market_chunks');
    });
    this.kvCache.delete('market');
    log('info', 'market_migrated', { marketId: this.meta?.marketId });
  }

  private fail(kind: string): void {
    this.corrupt = true;
    this.market = null;
    log('error', kind, { marketId: this.meta?.marketId });
  }

  /** 書き込みの SQL（書いた行の数を数える） */
  private exec(q: string, ...args: SqlStorageValue[]): void {
    const cur = this.sql.exec(q, ...args);
    cur.toArray();
    this.rowsWritten += cur.rowsWritten;
  }

  /** まとめて書く。失敗したら（書いていないので）覚えている目印を捨て、次は全部書き直す */
  private tx(fn: () => void): void {
    try {
      this.ctx.storage.transactionSync(fn);
    } catch (e) {
      this.stored.clear();
      this.kvCache.clear();
      throw e;
    }
  }

  private kvGet(k: string): string | null {
    const row = this.sql.exec<{ v: string }>('SELECT v FROM kv WHERE k = ?', k).toArray()[0];
    if (row) this.kvCache.set(k, row.v);
    return row ? row.v : null;
  }

  private kvPut(k: string, v: string): void {
    if (this.kvCache.get(k) === v) return;
    this.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v);
    this.kvCache.set(k, v);
  }

  /** 断片に分けた値を読む（チェックサムが合わなければ null） */
  private readBlob(key: string): string | null {
    const h = this.kvGet(`blob:${key}`);
    if (!h) return null;
    const hdr = JSON.parse(h) as { n: number; sum: string; length: number };
    const rows = this.sql.exec<{ data: string }>('SELECT data FROM chunks WHERE key = ? ORDER BY idx', key).toArray();
    const text = rows.map((r) => r.data).join('');
    if (rows.length !== hdr.n) return null;
    if (text.length !== hdr.length || checksum(text) !== hdr.sum) {
      // 前の版の区切りで絵文字が化けただけなら直して読む（化けたのはその 1 文字だけ）。目印は覚えず、次の保存で全部書き直す
      const fixed = repairSplit(rows.map((r) => r.data), hdr.length);
      if (fixed === null) return null;
      this.repaired.add(key);
      log('warn', 'blob_repaired', { marketId: this.meta?.marketId, key });
      return fixed;
    }
    this.stored.set(key, { hdr: h, sums: rows.map((r) => chunkSig(r.data)) });
    return text;
  }

  /** 断片に分けて書く。前と同じ中身なら書かない。前に書いた断片のうち、変わったものだけを書き直す */
  private writeBlob(key: string, text: string): void {
    // 絵文字（サロゲートペア）の途中では切らない（切ると保存で化け、読み直せなくなる）
    const chunks = splitText(text, CHUNK_CHARS);
    const hdr = JSON.stringify({ n: chunks.length, sum: checksum(text), length: text.length });
    const prev = this.stored.get(key);
    if (prev && prev.hdr === hdr) return;
    const sums = chunks.map(chunkSig);
    if (!prev) {
      // 何が書いてあるかわからない: 全部書き直す
      this.exec('DELETE FROM chunks WHERE key = ?', key);
      chunks.forEach((c, i) => this.exec('INSERT INTO chunks (key, idx, data) VALUES (?, ?, ?)', key, i, c));
    } else {
      chunks.forEach((c, i) => {
        if (i >= prev.sums.length) this.exec('INSERT INTO chunks (key, idx, data) VALUES (?, ?, ?)', key, i, c);
        else if (prev.sums[i] !== sums[i]) this.exec('UPDATE chunks SET data = ? WHERE key = ? AND idx = ?', c, key, i);
      });
      if (prev.sums.length > chunks.length) this.exec('DELETE FROM chunks WHERE key = ? AND idx >= ?', key, chunks.length);
    }
    this.kvPut(`blob:${key}`, hdr);
    this.stored.set(key, { hdr, sums });
  }

  private deleteBlob(key: string): void {
    this.exec('DELETE FROM chunks WHERE key = ?', key);
    this.exec('DELETE FROM kv WHERE k = ?', `blob:${key}`);
    this.stored.delete(key);
    this.kvCache.delete(`blob:${key}`);
  }

  /** 会社の状態を読む（項目ごとの形。なければ古い形）。壊れていれば null */
  private readCompany(id: string): Record<string, unknown> | null {
    const man = this.kvGet(`cs:${id}`);
    if (man === null) {
      const st = this.readBlob(`company:${id}`);
      const state = st === null ? null : safeJsonParse(st);
      if (isObj(state)) this.legacyCompanies.add(id);
      return isObj(state) ? state : null;
    }
    const m = safeJsonParse(man);
    if (!isObj(m) || !Array.isArray(m.order) || !Array.isArray(m.big)) return null;
    const smallText = this.readBlob(`cs:${id}:`);
    const small = smallText === null ? null : safeJsonParse(smallText);
    if (!isObj(small)) return null;
    const big = new Set(m.big as string[]);
    const out: Record<string, unknown> = {};
    // 保存したときと同じ順に並べる（まるごと JSON にしたときに同じ文字列になるように）
    for (const k of m.order as string[]) {
      if (big.has(k)) {
        const t = this.readBlob(`cs:${id}:${k}`);
        if (t === null) return null;
        out[k] = safeJsonParse(t);
      } else out[k] = small[k];
    }
    return out;
  }

  /** 会社の状態を項目ごとに書く（大きい項目は 1 つずつ、小さい項目はまとめて 1 つ。変わった断片だけ書き直す） */
  private writeCompany(c: MarketCompany): void {
    const st = c.state as unknown as Record<string, unknown>;
    const order: string[] = [];
    const big: string[] = [];
    const small: string[] = [];
    for (const k of Object.keys(st)) {
      const t = JSON.stringify(st[k]);
      if (t === undefined) continue;
      order.push(k);
      if (t.length >= BIG_FIELD_CHARS) {
        big.push(k);
        this.writeBlob(`cs:${c.id}:${k}`, t);
      } else small.push(`${JSON.stringify(k)}:${t}`);
    }
    this.writeBlob(`cs:${c.id}:`, `{${small.join(',')}}`);
    // 前は大きかったが小さくなった（またはなくなった）項目の断片は消す
    const prevText = this.kvCache.get(`cs:${c.id}`);
    const prev = prevText === undefined ? null : safeJsonParse(prevText);
    if (isObj(prev) && Array.isArray(prev.big)) for (const k of prev.big as string[]) if (!big.includes(k)) this.deleteBlob(`cs:${c.id}:${k}`);
    this.kvPut(`cs:${c.id}`, JSON.stringify({ order, big }));
    if (this.legacyCompanies.delete(c.id)) this.deleteBlob(`company:${c.id}`);
  }

  private markAll(): void {
    for (const c of this.market?.companies ?? []) this.dirtyCompanies.add(c.id);
  }

  /** 企業ごとの状態の版（操作のあとで、状態が変わった企業を見つけるため） */
  private versions(): Map<string, number> {
    return new Map((this.market?.companies ?? []).map((c) => [c.id, c.progress.stateVersion]));
  }

  /**
   * 操作の前と版が変わった企業を保存の対象にする。日の確定や操作で、操作した人以外の会社のお金が動くことがある
   * （企業間の貸し借り: 貸し手の日の確定で、承認済みの貸し出しのお金が借り手に入る など）。
   * 前は操作した人の会社だけを保存していたため、サーバーが読み直すと借り手に入ったお金が消えていた
   */
  private markChanged(before: Map<string, number>): void {
    for (const c of this.market?.companies ?? []) if (before.get(c.id) !== c.progress.stateVersion) this.dirtyCompanies.add(c.id);
  }

  /** 変わった部分を1つのトランザクションで保存する */
  private save(): void {
    if (!this.market || !this.meta || this.destroyed) return;
    const m = this.market;
    // サーバーが会社の状態を動かした差分の記録（m.journals。company-money.ts）は共通部分の最後に入る。差分を足すと会社の版も変わるので
    // 共通部分はどのみち書き直す。最後に足すので、書き直す断片は増えない（別の塊にすると、お金を動かすたびに 2〜3 行増えた）
    // 探偵の報告・店の秘匿（統合修正 v2.0 VIP-001〜003）も別の塊（頼んだときだけ変わる。共通部分に入れると 0 時のたびに書き直す断片が増える）
    // 緑色の魔人の工作の依頼（統合修正 v2.0 VIP-005・006）も別の塊（頼んだとき・実行したときだけ変わる）
    const { stocks, intel, sabotage, ...rest } = m;
    const shell: MarketShell = { ...rest, companies: m.companies.map(({ state: _s, ...r }) => r) };
    const shellText = JSON.stringify(shell);
    // 株式は別の塊（変わっていなければ書かない。売買のたびに共通部分を書き直さない）。注文のたびに変わる所と、
    // 成立のときだけ変わる所（約定・出来事・日足）を分け、注文で書き直す行を少なくする
    let stocksText: string | null = null;
    let stockLogText: string | null = null;
    let candlesText: string | null = null;
    if (stocks) {
      const { trades, events, candles, ...core } = stocks;
      stocksText = JSON.stringify(core);
      stockLogText = JSON.stringify({ trades, events });
      candlesText = JSON.stringify(candles);
    }
    const companies = [...this.dirtyCompanies].map((id) => m.companies.find((c) => c.id === id)).filter((c): c is MarketCompany => !!c);
    this.tx(() => {
      for (const c of companies) this.writeCompany(c);
      // 共通部分（企業の進行・同期の状態・地下の札）。変わった断片だけ書き直す
      this.writeBlob('shell', shellText);
      if (stocksText !== null) this.writeBlob('stocks', stocksText);
      if (stockLogText !== null) this.writeBlob('stockLog', stockLogText);
      if (candlesText !== null) this.writeBlob('stockCandles', candlesText);
      if (intel) this.writeBlob('intel', JSON.stringify(intel));
      if (sabotage) this.writeBlob('sabotage', JSON.stringify(sabotage));
      this.writeBlob('cids', JSON.stringify(Object.fromEntries([...this.cids.entries()].map(([k, c]) => [k, c.entries()]))));
      this.kvPut('meta', JSON.stringify(this.meta));
    });
    this.dirtyCompanies.clear();
  }

  // ───────────────────────── 同期（0時） ─────────────────────────

  private async ensureAlarm(now: number): Promise<void> {
    if (!this.market) return;
    const sync = nextSyncAt(this.market, now);
    // 株の注文があれば、次の成立の時刻にも起きる（注文がなければ起きない。無料枠の要求の数）
    const auction = this.auctionWanted(now) ? nextAuctionAt(now) : null;
    const at = sync === null ? auction : auction === null ? sync : Math.min(sync, auction);
    if (at === null) return;
    const cur = await this.ctx.storage.getAlarm();
    if (cur === null || cur > at) await this.ctx.storage.setAlarm(at);
  }

  /**
   * 同期を小分けの1つ分進める（core の runSync）。全社がそろったら集計を D1 に書いてから期間を終える。
   * 何度呼んでも同じ結果。D1 に書けなければ ranking のまま残し、少しあとにやり直す
   */
  async advanceSync(now: number): Promise<void> {
    if (!this.market || this.corrupt || this.syncBusy || this.destroyed) return;
    this.syncBusy = true;
    try {
      const m = this.market;
      // 1回の呼び出しでは小分けの1つだけ進める（CPU 時間の上限）。続きはすぐ次のアラームで
      const step = runSync(m, now, SYNC_STEP_BUDGET);
      if (step.status === 'idle') {
        await this.ensureAlarm(now);
        return;
      }
      if (step.status === 'waiting') {
        this.save();
        await this.ctx.storage.setAlarm(step.until);
        return;
      }
      // 自動営業した企業の状態は変わっている
      this.markAll();
      if (step.status === 'more') {
        this.syncSteps++;
        if (this.syncSteps % SYNC_SAVE_EVERY === 0) this.save();
        await this.ctx.storage.setAlarm(Date.now());
        return;
      }
      // ranking: 期間ごとの集計を D1 へ（同じ行を同じ値で書き直すので、二重に書いても同じ）
      this.save();
      try {
        await this.writePeriod(step.periodId, now);
      } catch (e) {
        log('error', 'market_period_write_failed', { marketId: this.meta?.marketId, period: step.periodId, error: String(e) });
        await this.ctx.storage.setAlarm(now + RETRY_MS);
        return;
      }
      finishSync(m, now);
      this.markAll();
      this.save();
      // 次の期間が残っていれば、すぐ続ける
      if (syncPending(m, now)) await this.ctx.storage.setAlarm(Date.now());
      else await this.ensureAlarm(now);
    } finally {
      this.syncBusy = false;
    }
  }

  private async writePeriod(periodId: string, now: number): Promise<void> {
    const m = this.market!;
    const db = this.env.DB;
    await ensureSchema(db);
    const rows = periodSummary(m, periodId);
    const run = m.sync!;
    const stmts = rows.map((r) =>
      db
        .prepare(
          `INSERT OR REPLACE INTO company_periods (market_id, company_id, period, entry, kind, player_id, name, days, manual_days, auto_days, flagged_days,
            net_sales, operating_profit, final_profit, served, customers, satisfaction_sum, satisfaction_count, market_net_sales, money_end, debt_end, stores, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          m.id,
          r.companyId,
          periodId,
          m.settings.entry,
          r.kind,
          r.ownerId,
          r.name,
          r.days,
          r.manualDays,
          r.autoDays,
          r.flaggedDays,
          Math.round(r.netSales),
          Math.round(r.operatingProfit),
          Math.round(r.finalProfit),
          r.served,
          r.customers,
          r.satisfactionSum,
          r.satisfactionCount,
          Math.round(r.marketNetSales),
          Math.round(r.moneyEnd),
          Math.round(r.debtEnd),
          r.stores,
          now,
        ),
    );
    stmts.push(
      db
        .prepare('INSERT OR REPLACE INTO sync_runs (market_id, period, target_date, auto_days, expired_days, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(m.id, periodId, run.targetDate, run.autoDays, run.expiredDays, run.startedAt, now),
    );
    // ランキングの集計（追加の数値と、企業ごとの週・月・年・累計の作り直し）
    stmts.push(...rankStatements(db, m.id, m.settings.entry, rows, periodId, now));
    // プレイヤーの企業の状態（破産など）
    for (const c of m.companies) {
      if (c.kind !== 'player' || !c.ownerId) continue;
      stmts.push(
        db
          .prepare('UPDATE market_companies SET status = ?, name = ?, updated_at = ? WHERE market_id = ? AND company_id = ? AND (status != ? OR name != ?)')
          .bind(c.status, c.name, now, m.id, c.id, c.status, c.name),
      );
    }
    await db.batch(stmts);
    // その日で週・月・年が終わるなら、コミュニティ内の上位に称号（同じ順位で二度は渡さない）
    await grantCommunityRewards(db, m.id, periodId, now);
    // 競争期間の最後の日なら、大会の上位3社に称号
    if (m.settings.endsAt !== null && periodId >= jstDateKey(m.settings.endsAt - 1)) await grantFinalRewards(db, m.id, m.name, now);
  }

  /** 次の成立の時刻に起きる必要があるか（注文があるか、AI の投資家が動く市場。動いていない市場は起きない: 無料枠） */
  private auctionWanted(now = this.now()): boolean {
    const m = this.market;
    if (!m?.stocks) return false;
    return m.stocks.orders.length > 0 || m.stocks.tobs.length > 0 || (m.stocks.investors.length > 0 && marketLive(m, now));
  }

  /**
   * 株の売買をまとめて成立させる（時刻が来ていれば。0時の計算中はしない）。お金の動いた会社を保存し、
   * 成立した値段と経営権の移り変わりを監査記録に 1 行で残す
   */
  private runStockAuction(now: number): void {
    const m = this.market;
    // 注文がなければ成立させない（書き込みをしない。前の時刻の成立をあとで行っても、その時刻より後の注文は出さない）
    if (!m || !this.auctionWanted(now) || syncPending(m, now) || this.syncBusy || dueAuction(m.stocks, now) === null) return;
    const before = this.versions();
    const r = runAuction(m, now);
    if (!r) return;
    this.markChanged(before);
    this.save();
    if (r.prints.length > 0 || r.controlChanges.length > 0) {
      this.ctx.waitUntil(audit(this.env.DB, { kind: 'stock_auction', detail: { marketId: this.meta?.marketId, at: r.at, prints: r.prints, control: r.controlChanges } }));
    }
  }

  /** 市場のデータをすべて消す（アラームも止める）。0時の集計を書いている最中は断る（消したあとに集計が書き戻されないように） */
  private async destroy(): Promise<Response> {
    if (this.syncBusy) return json({ error: 'market_syncing', message: '0時の計算中です。少しあとでもう一度お試しください' }, 409);
    this.destroyed = true;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.stored.clear();
    this.kvCache.clear();
    this.legacyCompanies.clear();
    this.market = null;
    this.meta = null;
    this.cids.clear();
    this.dirtyCompanies.clear();
    return json({ ok: true });
  }

  override async alarm(): Promise<void> {
    if (!this.market || this.corrupt || this.destroyed) return;
    // 要求の処理で同期を進めている最中なら、少しあとにかけ直す（アラームは一度動くと消えるので、そのまま返すと続きが止まる）
    if (this.syncBusy) {
      await this.ctx.storage.setAlarm(Date.now() + ALARM_BUSY_RETRY_MS);
      return;
    }
    const now = this.now();
    this.runStockAuction(now);
    await this.advanceSync(now);
  }

  // ───────────────────────── HTTP（Worker からの内部呼び出し） ─────────────────────────

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/internal/init' && req.method === 'POST') return this.init(await req.json());
    // 市場を消す（作った人だけ。Worker が確かめてから呼ぶ）。何度呼んでもよい
    if (url.pathname === '/internal/destroy' && req.method === 'POST') return this.destroy();
    if (this.destroyed) return json({ error: 'market_not_found', message: '市場が見つかりません' }, 404);
    if (this.corrupt) return json({ error: 'market_corrupt', message: '市場のデータが壊れているため開けません' }, 503);
    if (!this.meta || !this.market) return json({ error: 'market_not_found', message: '市場が見つかりません' }, 404);
    const playerId = req.headers.get(MARKET_IDENTITY.playerId);
    if (!playerId) return json({ error: 'unauthorized', message: '本人の情報がありません' }, 401);
    const now = this.now();
    // 0時を過ぎて同期が残っていれば、先に進める（アラームが遅れても同じ結果）
    if (syncPending(this.market, now)) await this.advanceSync(now);
    const m = this.market;
    // 月間ラーメン大賞の月の区切り（過ぎた月の発表・AI 企業の出品。じろ8）
    if (ensureContests(m, now)) this.save();
    // 株式市場（古い市場には読み込んだときに足す。AI 企業の上場。docs/STOCK_PLAN.md）
    if (ensureStocks(m, now)) this.save();
    // 成立の時刻が過ぎていれば先に成立させる（アラームが遅れても同じ結果）
    this.runStockAuction(now);
    if (url.pathname === '/internal/join' && req.method === 'POST') {
      const body = (await req.json()) as { companyName?: unknown };
      const r = joinMarket(m, playerId, typeof body.companyName === 'string' ? body.companyName : '', now);
      if (!r.ok) return json({ error: 'join_refused', message: r.reason ?? '参加できません' }, 409);
      this.markAll();
      this.save();
      return json({ ok: true, companyId: r.company!.id, companyName: r.company!.name });
    }
    // 育てた会社を別の市場へ移す（出す・入れる・戻す）と引退（仕様書 6.2。オーナーの判断 15・16）
    if (url.pathname === '/internal/export' && req.method === 'POST') {
      const r = exportCompany(m, playerId, now);
      if (!r.ok) return json({ error: 'export_refused', message: r.reason ?? '移せません' }, 409);
      this.save();
      return json({ ok: true, company: r.company });
    }
    if (url.pathname === '/internal/import' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      if (!isObj(body) || !isObj(body.company)) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const r = importCompany(m, playerId, body.company as unknown as ExportedCompany, now);
      if (!r.ok) return json({ error: 'import_refused', message: r.reason ?? '参加できません' }, 409);
      this.markAll();
      this.save();
      return json({ ok: true, companyId: r.company!.id, companyName: r.company!.name });
    }
    if (url.pathname === '/internal/restore' && req.method === 'POST') {
      const ok = restoreCompany(m, playerId);
      this.save();
      return json({ ok });
    }
    if (url.pathname === '/internal/retire' && req.method === 'POST') {
      const before = m.companies.find((x) => x.kind === 'player' && x.ownerId === playerId && (x.status === 'active' || x.status === 'bankrupt'));
      if (this.syncBusy) return json({ error: 'market_syncing', message: '0時の計算中です。少しあとでもう一度お試しください' }, 409);
      const r = retireCompany(m, playerId, now);
      if (!r.ok) return json({ error: 'retire_refused', message: r.reason ?? '引退できません' }, 409);
      // 企業間の借金を返した相手の会社の状態も変わる
      this.markAll();
      this.save();
      return json({ ok: true, companyId: before?.id ?? null });
    }
    // 設定を変える（作った人だけ。Worker が確かめてから呼ぶ）
    if (url.pathname === '/internal/settings' && req.method === 'POST') {
      if (this.syncBusy) return json({ error: 'market_syncing', message: '0時の計算中です。少しあとでもう一度お試しください' }, 409);
      const body = safeJsonParse(await req.text());
      if (!isObj(body)) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const r = updateMarketSettings(m, body as MarketSettingsPatch, { by: playerId, now });
      if (!r.ok) return json({ error: 'settings_refused', message: r.reason ?? '変えられません' }, 409);
      this.markAll();
      this.save();
      return json({ ok: true, name: m.name, settings: m.settings, changed: r.changed });
    }
    // ミサイル（じろ8。統合修正 v2.0: 弾道ミサイルZ・核ミサイル超）: 撃つ（撃った会社の保管庫・AI 企業のシェルターなど、いくつもの会社の状態が変わる）。
    // DO の中は 1 つずつ動くので、同じ兵器を二重に撃つことはない（保管庫の数は launchMissile が確かめて減らす）
    if (url.pathname === '/internal/missile' && req.method === 'POST') {
      if (this.syncBusy) return json({ error: 'market_syncing', message: '0時の計算中です。少しあとでもう一度お試しください' }, 409);
      const body = safeJsonParse(await req.text());
      const superNuke = isObj(body) && body.weapon === 'super';
      const area = isObj(body) ? (superNuke ? body.region : body.pref) : undefined;
      if (typeof area !== 'string') return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const r = launchMissile(m, playerId, area, now, superNuke ? 'super' : 'z');
      if (!r.ok) return json({ ok: false, reason: r.reason });
      this.markAll();
      this.save();
      const me = playerCompany(m, playerId);
      return json({
        ok: true,
        strikeId: r.strike.id,
        prefName: r.strike.prefName,
        targets: Object.keys(r.strike.schedule).length,
        missiles: me?.state.armory?.missiles ?? 0,
        superNukes: me?.state.armory?.superNukes ?? 0,
        stateVersion: me?.progress.stateVersion ?? null,
      });
    }
    // 株式（docs/STOCK_PLAN.md）: 様子（証券の画面を開いたときだけ）と操作（要求 ID で一度だけ）
    if (url.pathname === '/internal/stocks' && req.method === 'GET') {
      const cid = url.searchParams.get('c');
      // 全体と詳しい様子をまとめて（端末の読み直しを 1 回の通信にする）
      if (cid && url.searchParams.get('all') === '1') return json({ ...stockView(m, playerId, now), detail: stockDetail(m, playerId, cid, now) });
      if (cid) {
        const d = stockDetail(m, playerId, cid, now);
        return d ? json(d) : json({ error: 'not_found', message: 'その銘柄はありません' }, 404);
      }
      return json(stockView(m, playerId, now));
    }
    if (url.pathname === '/internal/stocks' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      const op = isObj(body) ? parseStockOp(body.op) : null;
      const rid = isObj(body) && typeof body.rid === 'string' && body.rid.length <= 64 ? body.rid : null;
      if (!op || !rid) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const cache = this.cids.get(playerId) ?? new RidCache(100);
      const key = `stk:${rid}`;
      const done = cache.get(key);
      if (done) return json(done);
      const before = this.versions();
      const r = stockOp(m, playerId, op, now, this.syncBusy || syncPending(m, now));
      const res = r.ok ? { ok: true, data: { text: r.text } } : { ok: false, reason: r.reason };
      if (r.ok) {
        cache.set(key, res);
        this.cids.set(playerId, cache);
        this.markChanged(before);
        this.save();
        await this.ensureAlarm(now);
      }
      // 端末で営業中なら、お金の預かり・返金の届け物をすぐ渡す（端末がすぐ入れて返事をする。60 秒の見回りを待たない）
      const me = playerCompany(m, playerId);
      return json(me?.openDay ? { ...res, inbox: marketCreditInbox(m, playerId) } : res);
    }
    // 月間ラーメン大賞（じろ8）: 出品（会社の今の値段で）・投票（プレイヤー1人1票）
    if (url.pathname === '/internal/contest' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      if (!isObj(body) || !isObj(body.op)) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const op = body.op;
      const c = playerCompany(m, playerId);
      let r: { ok: true } | { ok: false; reason: string };
      if (op.kind === 'enter') {
        if (!c) return json({ error: 'not_member', message: 'この市場に会社がありません' }, 409);
        r = contestEnter(m, c, { menuId: op.menuId, call: op.call, comment: op.comment }, now);
      } else if (op.kind === 'vote') {
        r = contestVote(m, playerId, c?.id ?? null, op.companyId, now);
      } else return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      if (r.ok) this.save();
      return json(r.ok ? { ok: true } : { ok: false, reason: r.reason });
    }
    // 地下（地下の計画 2026-12-01）: 入る（札を付ける）・札を延ばす・出る（札を外す）。札の期限の中は次の日を始められない
    if (url.pathname === '/internal/underground/enter' && req.method === 'POST') {
      // 端末の今の所持金（閉店後に手元で使った分を含む。地下の画面に地上と同じ所持金を出す。company-money.ts）
      const body = safeJsonParse(await req.text());
      const deviceMoney = isObj(body) && typeof body.money === 'number' ? body.money : undefined;
      const r = ugEnter(m, playerId, now, deviceMoney);
      if (!r.ok) return json({ error: 'underground_refused', message: r.reason }, 409);
      this.dirtyCompanies.add(r.companyId);
      this.save();
      return json(r);
    }
    if (url.pathname === '/internal/underground/renew' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      const ids = isObj(body) && Array.isArray(body.companyIds) ? body.companyIds.filter((x): x is string => typeof x === 'string').slice(0, 32) : [];
      // 札は共通部分にある。会社の状態は変わらないので書かない（前は 30 秒ごとに会社の状態をまるごと書き直していた）
      ugRenew(m, ids, now);
      this.save();
      return json({ ok: true });
    }
    // 隠しエレベーター・VIP の扉の条件（地下の DO から。統合カジノ 2026-12-11）: 総資産を計算して返す。VIP は pay なら今日の入場料を払う（日付で一度だけ）
    if (url.pathname === '/internal/underground/gate' && req.method === 'POST') {
      if (this.syncBusy) return json({ ok: false, code: 'state', reason: '0時の計算中です。少しあとでもう一度お試しください' });
      const body = safeJsonParse(await req.text());
      if (!isObj(body) || typeof body.ownerId !== 'string' || (body.kind !== 'grand' && body.kind !== 'vip')) return json({ ok: false, code: 'state', reason: '形式が不正です' });
      const r = ugGateCheck(m, body.ownerId, body.kind, body.pay === true, now);
      if (r.ok && r.charged) {
        const c = playerCompany(m, body.ownerId);
        if (c) this.dirtyCompanies.add(c.id);
        this.save();
      }
      return json(r);
    }
    // スロットのジャックポット・大当たりの知らせ（地下の DO から。地上の市場の画面に出す）
    if (url.pathname === '/internal/underground/jackpot' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      if (!isObj(body) || typeof body.name !== 'string' || typeof body.yen !== 'number' || typeof body.at !== 'number') return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      // 大当たり（MEGA WIN 以上。統合カジノ G3）は種類・ゲーム・階つき。地下 2 階のスロットのジャックポット（G4）も階つき
      const extra = (body.k === 'jp' || body.k === 'mega' || body.k === 'jackpot') && typeof body.game === 'string' ? { k: body.k as 'jp' | 'mega' | 'jackpot', game: body.game, lv: body.lv === 2 ? (2 as const) : (1 as const) } : undefined;
      ugJackpotNews(m, body.name, body.yen, body.at, extra);
      this.save();
      return json({ ok: true });
    }
    // カジノのお金（地下の DO から。負は賭け金、正は配当・返金。key で二重にしない。ifKey は払う途中で止まったときの取り消し）
    if (url.pathname === '/internal/underground/money' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      if (!isObj(body) || typeof body.ownerId !== 'string' || typeof body.delta !== 'number' || typeof body.key !== 'string' || typeof body.memo !== 'string') return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const r = casinoMoney(m, body.ownerId, body.delta, body.key, body.memo.slice(0, 80), now, typeof body.ifKey === 'string' ? body.ifKey : undefined, body.partial === true, body.tsuke === true);
      const c = playerCompany(m, body.ownerId);
      if (r.ok && !r.duplicate && c) {
        this.dirtyCompanies.add(c.id);
        this.save();
      }
      return json(r);
    }
    // プレイヤー間取引（地下の DO から。両方の会社を一度に動かす。key で二重にしない）
    if (url.pathname === '/internal/underground/trade' && req.method === 'POST') {
      if (this.syncBusy) return json({ ok: false, reason: '0時の計算中です。少しあとでもう一度お試しください' });
      const body = safeJsonParse(await req.text());
      if (!isObj(body) || typeof body.a !== 'string' || typeof body.b !== 'string' || typeof body.key !== 'string' || giveShapeProblem(body.aGive) || giveShapeProblem(body.bGive)) return json({ ok: false, reason: '取引の形が不正です' });
      const r = tradeExecute(m, body.a, body.aGive as TradeGive, body.b, body.bGive as TradeGive, body.key, now);
      if (r.ok && !r.duplicate) {
        for (const o of [body.a, body.b]) {
          const c = playerCompany(m, o);
          if (c) this.dirtyCompanies.add(c.id);
        }
        this.save();
      }
      return json(r);
    }
    // 闇取引所で買う（地下の DO から。会社は地下にいる札の付いた会社。key で二重に払わない）
    if (url.pathname === '/internal/underground/buy' && req.method === 'POST') {
      if (this.syncBusy) return json({ ok: false, reason: '0時の計算中です。少しあとでもう一度お試しください' });
      const body = safeJsonParse(await req.text());
      if (!isObj(body) || typeof body.ownerId !== 'string' || typeof body.item !== 'string' || typeof body.qty !== 'number' || typeof body.key !== 'string') return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const r = blackMarketBuy(m, body.ownerId, body.item, body.qty, body.key, now);
      const c = playerCompany(m, body.ownerId);
      if (r.ok && !r.duplicate && c) {
        this.dirtyCompanies.add(c.id);
        this.save();
      }
      return json(r);
    }
    // VIP の探偵への依頼（統合修正 v2.0 VIP-001〜003。地下の DO から。探偵のそばかは地下の DO が確かめる）:
    // 様子を見る・調査を頼む・店を秘匿する。会社は地下にいて今日の VIP の入場料を払った会社。key で二重に払わない
    if (url.pathname === '/internal/underground/intel' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      const op = isObj(body) ? parseIntelOp(body.op) : null;
      if (!isObj(body) || typeof body.ownerId !== 'string' || typeof body.key !== 'string' || body.key.length > 120 || !op) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      if (op.k !== 'view' && this.syncBusy) return json({ ok: false, reason: '0時の計算中です。少しあとでもう一度お試しください' });
      // 期限の切れた秘匿・いなくなった会社の報告を片づける（変わったら保存する）
      const changed = refreshIntel(m, now);
      const r = intelOp(m, body.ownerId, op, body.key, now);
      const c = playerCompany(m, body.ownerId);
      const paid = r.ok && op.k !== 'view' && !r.duplicate;
      if (paid && c) this.dirtyCompanies.add(c.id);
      if (paid || changed) this.save();
      return json(r);
    }
    // VIP の緑色の魔人への工作の依頼（統合修正 v2.0 VIP-005・006。地下の DO から。魔人のそばかは地下の DO が確かめる）:
    // 様子を見る・頼む。会社は地下にいて今日の VIP の入場料を払った会社。key で二重に払わない。成功するかはここで暗号の乱数で決める（Q15）
    if (url.pathname === '/internal/underground/sabotage' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      const op = isObj(body) ? parseSabotageOp(body.op) : null;
      if (!isObj(body) || typeof body.ownerId !== 'string' || typeof body.key !== 'string' || body.key.length > 120 || !op) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      if (op.k !== 'view' && this.syncBusy) return json({ ok: false, reason: '0時の計算中です。少しあとでもう一度お試しください' });
      const before = this.versions();
      // 実行の前に店・会社がなくなった依頼を取り消す（料金を返す。変わったら保存する）
      const changed = refreshSabotage(m, now);
      const rand = crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
      const r = sabotageOp(m, body.ownerId, op, body.key, now, rand);
      const paid = r.ok && op.k !== 'view' && !r.duplicate;
      const me = playerCompany(m, body.ownerId);
      if (paid && me) this.dirtyCompanies.add(me.id);
      this.markChanged(before);
      if (paid || changed) this.save();
      return json(r);
    }
    // 本人の「地下から出る」: その人の会社の「地下にいる」札を外す（地下の DO で席を立たせたあと）
    if (url.pathname === '/internal/underground/release' && req.method === 'POST') {
      const c = playerCompany(m, playerId);
      if (c?.underground) {
        ugLeave(m, c.id);
        this.dirtyCompanies.add(c.id);
        this.save();
      }
      return json({ ok: true });
    }
    if (url.pathname === '/internal/underground/leave' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      if (isObj(body) && typeof body.companyId === 'string') {
        ugLeave(m, body.companyId);
        this.dirtyCompanies.add(body.companyId);
        this.save();
      }
      return json({ ok: true });
    }
    if (url.pathname === '/internal/view' && req.method === 'GET') {
      return json(this.viewFor(playerId, now));
    }
    if (url.pathname === '/internal/act' && req.method === 'POST') {
      const body = (await req.json()) as { cid?: unknown; action?: unknown };
      if (typeof body.cid !== 'string' || !isObj(body.action)) return json({ error: 'bad_request', message: '操作の形式が不正です' }, 400);
      const cache = this.cids.get(playerId) ?? new RidCache(100);
      const prev = cache.get(body.cid);
      if (prev) return json({ ...prev, duplicate: true });
      const before = this.versions();
      const r: ActionResult = marketAction(m, playerId, body.action as unknown as Action, now);
      cache.set(body.cid, r);
      this.cids.set(playerId, cache);
      const c = playerCompany(m, playerId);
      if (c) this.dirtyCompanies.add(c.id);
      this.markChanged(before);
      this.save();
      return json(r);
    }
    // 企業間の貸し借り（申し込む・承認する・断る・取り消す・前倒しで返す）。同じ操作の ID は一度だけ
    if (url.pathname === '/internal/credit' && req.method === 'POST') {
      if (this.syncBusy) return json({ error: 'market_syncing', message: '0時の計算中です。少しあとでもう一度お試しください' }, 409);
      const body = (await req.json()) as { cid?: unknown; op?: unknown };
      if (typeof body.cid !== 'string' || !isObj(body.op)) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const cache = this.cids.get(playerId) ?? new RidCache(100);
      const prev = cache.get(body.cid);
      if (prev) return json({ ...prev, duplicate: true });
      const r = marketCredit(m, playerId, body.op as unknown as CreditOp, now);
      // 自分の端末が営業中なら、受け取るお金（届け物）も返す（すぐ入れられる）
      const out = r.ok ? { ok: true, creditId: r.credit.id, status: r.credit.status, inbox: marketCreditInbox(m, playerId) } : { ok: false, reason: r.reason };
      cache.set(body.cid, out as ActionResult);
      this.cids.set(playerId, cache);
      // 貸し手・借り手の両方の会社の状態が変わる
      this.markAll();
      this.save();
      return json(out);
    }
    // 企業間の貸し借り: 端末で営業中の会社への届け物（すぐ反映。オーナーの判断 2026-11-13）
    if (url.pathname === '/internal/credit/inbox' && req.method === 'GET') {
      // since（端末が持っている会社の状態の版）があれば、そこから今の版までのサーバーの差分も返す（company-money.ts。
      // 地下から戻った・版が進んでいた端末が、まるごと読み直さずに追いつく。届け物と同じ 1 回の通信で）
      const since = Number(url.searchParams.get('since'));
      const sync = url.searchParams.has('since') && Number.isInteger(since) ? marketCatchUp(m, playerId, since) : null;
      return json({ ok: true, inbox: marketCreditInbox(m, playerId), ...(sync ? { sync } : {}) });
    }
    if (url.pathname === '/internal/credit/ack' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      const acks = isObj(body) && Array.isArray(body.acks) ? body.acks : null;
      if (!acks || acks.length > 50 || !acks.every((a) => isObj(a) && typeof a.id === 'string' && a.id.length <= 128 && typeof a.applied === 'boolean')) {
        return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      }
      const before = this.versions();
      const r = marketCreditAck(m, playerId, acks as { id: string; applied: boolean }[], now);
      // 相手の会社の状態（お金）も変わる
      this.markChanged(before);
      this.save();
      return json(r.ok ? { ok: true } : { error: 'not_member', message: r.reason }, r.ok ? 200 : 409);
    }
    if (url.pathname === '/internal/day/start' && req.method === 'POST') {
      const body = (await req.json()) as { token?: unknown; baseVersion?: unknown };
      if (typeof body.token !== 'string' || typeof body.baseVersion !== 'number') return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const r = startDay(m, playerId, now, body.token, body.baseVersion);
      if (!r.ok) return json({ error: r.code, message: r.reason }, 409);
      const c = playerCompany(m, playerId);
      if (c) this.dirtyCompanies.add(c.id);
      this.save();
      await this.ensureAlarm(now);
      return json({ ok: true, ticket: r.ticket, clock: this.clock(now) });
    }
    if (url.pathname === '/internal/checkpoint') return this.checkpoint(req, m, playerId, now);
    if (url.pathname === '/internal/day/commit' && req.method === 'POST') {
      const text = await bodyText(req);
      if (typeof text !== 'string') return text;
      const body = safeJsonParse(text);
      if (!isObj(body) || typeof body.token !== 'string' || !isObj(body.state)) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      const c = playerCompany(m, playerId);
      const before = this.versions();
      const r = commitDay(m, playerId, now, body.token, body.state as unknown as GameState);
      if (c) this.dirtyCompanies.add(c.id);
      // 日の確定で、営業中に承認された貸し出し・返済のお金が相手の会社にも入る
      this.markChanged(before);
      this.save();
      // 0時の締めを待っていたなら、この日が届いたので先へ進める
      if (m.sync && m.sync.status !== 'done') await this.advanceSync(now);
      return json({ ...r, companyId: c?.id ?? null, clock: this.clock(now) });
    }
    return json({ error: 'not_found', message: '見つかりません' }, 404);
  }

  /**
   * 営業の途中のセーブ（じろ7 4）。中身は会社ごとに2つの場所へ交互に書き、書き終えてから目印（版・チェックサム）を変える。
   * 書いている途中で止まっても、前の正しいセーブは残る（目印が指すのは前の場所のまま）。読むときはチェックサムで確かめる
   */
  private async checkpoint(req: Request, m: MarketState, playerId: string, now: number): Promise<Response> {
    const c = playerCompany(m, playerId);
    if (req.method === 'GET') {
      const cp = c ? validCheckpoint(c) : null;
      if (!c || !cp) return json({ ok: false, code: 'none', message: '続きのセーブはありません' });
      const text = this.readBlob(`cp:${c.id}:${cp.slot ?? 0}`);
      if (text === null || text.length !== cp.length || checksum(text) !== cp.sum) return json({ ok: false, code: 'corrupt', message: '途中のセーブが読めませんでした' });
      return json({ ok: true, meta: cp, stateText: text });
    }
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    const text = await bodyText(req);
    if (typeof text !== 'string') return text;
    const body = safeJsonParse(text);
    if (
      !isObj(body) || !Number.isInteger(body.rev) || (body.rev as number) < 1 || !Number.isInteger(body.baseVersion) ||
      typeof body.token !== 'string' || typeof body.sum !== 'string' || typeof body.stateText !== 'string'
    ) {
      return json({ error: 'bad_request', message: '形式が不正です' }, 400);
    }
    const stateText = body.stateText;
    // 送るあいだに壊れていないか（端末が計算したチェックサムと同じか）
    if (checksum(stateText) !== body.sum) return json({ error: 'corrupt', message: '送るあいだに中身が変わりました。もう一度保存してください' }, 400);
    const state = safeJsonParse(stateText);
    if (!isObj(state) || validateState(state).length > 0) return json({ error: 'bad_state', message: '状態の形が不正です' }, 400);
    const req2 = { rev: body.rev as number, baseVersion: body.baseVersion as number, token: body.token };
    const bad = checkpointProblem(c, req2, state as unknown as GameState);
    if (bad || !c) return json({ error: bad?.code ?? 'not_member', message: bad?.reason ?? '参加していません' }, 409);
    const gs = state as unknown as GameState;
    // 今の目印が指していない方の場所に書く
    const cur = c.checkpoint;
    const slot = cur && (cur.slot === 0 || cur.slot === 1) ? 1 - cur.slot : 0;
    const meta: CheckpointMeta = { ...req2, savedAt: now, day: gs.day, phase: gs.phase, sum: body.sum, length: stateText.length, slot };
    // 中身を（今の目印が指していない方の場所に）書き終えてから、目印を変える。
    // 間で止まっても、目印は前の場所の正しいセーブを指したまま
    this.tx(() => this.writeBlob(`cp:${c.id}:${slot}`, stateText));
    c.checkpoint = meta;
    this.save();
    return json({ ok: true, rev: meta.rev, savedAt: now });
  }

  private init(body: unknown): Response {
    if (this.meta) return json({ ok: true, existing: true });
    if (!isObj(body) || typeof body.marketId !== 'string' || typeof body.code !== 'string' || typeof body.ownerId !== 'string') return json({ error: 'bad_request' }, 400);
    const now = this.now();
    this.meta = {
      marketId: body.marketId,
      code: body.code,
      name: typeof body.name === 'string' ? body.name.slice(0, 30) : '市場',
      ownerId: body.ownerId,
      createdAt: now,
    };
    const seed = typeof body.seed === 'number' ? body.seed >>> 0 : (crypto.getRandomValues(new Uint32Array(1))[0]! >>> 0);
    this.market = createMarket({
      id: body.marketId,
      name: this.meta.name,
      seed,
      now,
      settings: isObj(body.settings) ? (body.settings as Partial<CommunitySettings>) : {},
      creator: { ownerId: body.ownerId, companyName: typeof body.companyName === 'string' ? body.companyName : '' },
    });
    this.markAll();
    this.save();
    const me = playerCompany(this.market, body.ownerId);
    return json({ ok: true, companyId: me?.id ?? null, settings: this.market.settings });
  }

  clock(now: number): MarketClock {
    const m = this.market!;
    return { serverNow: now, nextMidnight: nextJstMidnight(now), nextSyncAt: nextSyncAt(m, now), syncPending: syncPending(m, now) };
  }

  viewFor(playerId: string, now: number): MarketView & { clock: MarketClock; code: string; isOwner: boolean; joined: boolean; today: string } {
    const m = this.market!;
    return { ...marketView(m, playerId, now), clock: this.clock(now), code: this.meta!.code, isOwner: this.meta!.ownerId === playerId, joined: !!playerCompany(m, playerId), today: jstDateKey(now) };
  }
}
