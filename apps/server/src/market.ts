// 共通市場（コミュニティ）の Durable Object（docs/MARKET_RANKING_PLAN.md）。1つの市場 = 1つの MarketRoom。
// 市場の経済の状態（企業・店舗・お金・同期の状態機械）はここだけが確定する（サーバー権威）。
//
// 時間: プレイヤーは端末で1日ずつ営業し、日の始め（day/start）に条件をもらい、日の終わり（day/commit）に状態を送る。
// JST の0時に期間を締め、いちばん進んだ企業の日付まで、遅れた企業を自動営業でそろえる（core の runSync）。
// 0時のアラームで同期を始め、続きがあればアラームで続け、全社がそろったら期間ごとの集計を D1 に書いてから期間を終える。
// 要求が来たときにも同期が残っていれば先に進める（アラームが遅れても、時計はサーバーの時刻だけで決まる）。
// Durable Object は要求を1つずつ処理するので、同じ日を二度計算しない（D1 への書き込みを待つ間も、同期の状態で操作を断る）。
//
// 保存: 市場の項目・企業ごとの記録・企業ごとの状態を、それぞれ別の行にして SQLite に保存する（形 v2。CHUNK_CHARS の説明）。
// 変わった行だけを書く。読み込むときはチェックサムで確かめる。

import { DurableObject } from 'cloudflare:workers';
import {
  checkpointProblem,
  checkMoney,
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
  startSkip,
  SP,
  spMarketCharge,
  NZ,
  NZ_CHARGE,
  nzMarketLimits,
  spMarketLimit,
  spMarketMove,
  spMarketStores,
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
  bankIngest,
  bankOf,
  awayMoney,
  bankOp,
  checkpointOwn,
  bankRatePush,
  bankView,
  parseBankOp,
  type BankLog,
  type BankState,
  giveShapeProblem,
  tradeExecute,
  ugEnter,
  ugInside,
  ugGateCheck,
  ugLeave,
  ugRenew,
  ugJackpotNews,
  updateMarketSettings,
  validCheckpoint,
  validateState,
  oldStocks,
  retireStocks,
  type OldStocks,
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
import { NpcFeeReader, type NpcFees } from './secret-config';
import { isObj, log, safeJsonParse } from './util';
import { audit } from './audit';

/**
 * 保存の形 v2（2026-12-22: 無料枠の書き込み行数。docs/CLOUDFLARE_OPTIMIZATION_PLAN.md）。
 * 無料枠は大きさに関係なく 1 行を 1 と数える（アカウント全体で 1 日 10 万行）。前の形（v1）は 64K 文字の断片と塊ごとの見出しの行で、
 * 市場の共通部分（全社の記録。約 1.5MB）を保存のたびにほぼ全部書き直していた（日の始めだけで 25 行）。
 * v2 は 1 行に見出しと最初の断片を入れ、断片は最大 512K 文字（UTF-8 で最大 1.5MB。1 行の上限 2MB の中）。
 * 共通部分は市場の項目と会社ごとの記録（1 社 1 行）に分け、変わった行だけを書く
 */
const CHUNK_CHARS = 512 * 1024;
/** この長さ以上の項目は別の行にする（短い項目はまとめて 1 行） */
const BIG_FIELD_CHARS = 64 * 1024;
/** 2 つ目からの断片の行のキー: 塊のキー＋CONT＋番号（範囲で読む・消すときの上限は CONT_END） */
const CONT = '\u0001';
const CONT_END = '\u0002';
/** 断片の目印（同じ中身かどうかを見る） */
const chunkSig = (c: string) => `${checksum(c)}:${c.length}`;
type Row2 = { k: string; h: string; d: string };
type Rows = Map<string, Row2>;
/** 同期の集計を D1 に書けなかったときに、やり直すまでの時間 */
const RETRY_MS = 60_000;
/**
 * 1回の呼び出し（要求・アラーム）で自動営業する企業・日の数。Free の CPU 時間（1回あたりの上限）に収めるため小分けにし、
 * 続きはすぐ次のアラームで進める（結果は一度に計算したときと同じ）。計測: 1社1日 約0.6〜1.7ミリ秒（docs/MARKET_RANKING_REPORT.md 6章）
 */
export const SYNC_STEP_BUDGET = 4;
/**
 * 小分けの途中は数回に1回だけ保存する（保存の書き込み行数を抑える。止まっても、保存した所から計算し直せば同じ結果）。
 * 店の多い会社は 1 回の保存で会社ごとに 10 行以上になる。5 回ごと（20 社・日）では、本番の 6 社・175 店の市場で 1 社 1 日あたり約 3.4 行、
 * 1,000 日まとめて進めた日は 0 時の計算だけで約 1.7 万行（無料枠の 17%）になるため、25 回ごと（100 社・日。計算し直しても 10 秒ほど）にした
 */
const SYNC_SAVE_EVERY = 25;
/** 同期を進めている最中に来たアラームを、かけ直すまでの時間 */
const ALARM_BUSY_RETRY_MS = 500;

export interface MarketMeta {
  marketId: string;
  code: string;
  name: string;
  ownerId: string;
  createdAt: number;
  /** JIRO BANK: 地下のサーバーから今週の実績を受け取った（この記録が始まる前からある市場だけ、開業のときに 1 回取りに行く） */
  bank?: 1;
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

/** 銀行の操作の返事（同じ要求 ID には同じ返事をする） */
type BankAnswer = { ok: true; text: string; pending?: boolean } | { ok: false; reason: string };
/** 銀行の画面の接続（本人。Worker が確かめて付ける）と、接続の数の上限（同じ人） */
const BANK_SOCKETS_PER_PLAYER = 3;
/** 銀行の接続に覚えておくもの（最後に知らせた年利） */
interface BankSocket {
  pid: string;
  bp: number;
}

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
  /** 保存してある塊の目印（見出しと、2 つ目からの断片）。同じものは書き直さない。トランザクションが失敗したら捨てる */
  private stored = new Map<string, { hdr: string; sums: string[] }>();
  /** 項目ごとに分けた塊の、別の行にしてある長い項目 */
  private bigKeys = new Map<string, string[]>();
  /** 最後に保存した会社の状態の版 */
  private savedVersions = new Map<string, number>();
  /** store2 の表がある */
  private hasTable = false;
  /** 古い形（v1）から読んだ市場で、まだ新しい形に書き写していない */
  private fromV1 = false;
  /** 保存に失敗して、メモリの中身が保存してあるものより進んでいる（次の要求の前に読み直す） */
  private stale = false;
  /** 処理している最中の要求の数（途中の要求が持っている市場を、読み直しで差し替えない） */
  private inflight = 0;
  private feeReader: NpcFeeReader | null = null;
  /** 前の版の株式の記録（まだ精算していない市場だけ） */
  private oldStocks: OldStocks | null = null;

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

  /** 探偵・魔人の仕事が変わる境目の額（公開しない設定。読めなければ null = 引き受けない） */
  private async npcFees(now: number): Promise<NpcFees | null> {
    try {
      return await (this.feeReader ??= new NpcFeeReader(this.env.DB)).read(now);
    } catch (e) {
      log('error', 'npc_fees_failed', { marketId: this.meta?.marketId, error: String(e) });
      return null;
    }
  }

  // ───────────────────────── 保存（v2: store2 の表。1 行 = キー・見出し・断片） ─────────────────────────
  //
  // キー: meta / m:（市場の短い項目）・m:<項目>（長い項目）/ c:<会社>（会社の記録。状態を除く）/
  //       s:<会社>:（会社の状態の短い項目）・s:<会社>:<項目>（長い項目）/ cp:<会社>（途中のセーブ）/ x:<人>（操作の重複を防ぐ記録）/
  //       stocks・stockLog・stockCandles / intel / sabotage / bank・bankLog

  private load(): void {
    this.corrupt = false;
    this.market = null;
    this.meta = null;
    this.fromV1 = false;
    this.stale = false;
    this.cids = new Map();
    this.dirtyCompanies.clear();
    this.forget();
    this.hasTable = this.tableExists('store2');
    if (this.hasTable && this.sql.exec('SELECT 1 FROM store2 WHERE k = ?', 'meta').toArray().length > 0) this.loadV2();
    // 古い形（v1）。読めたら新しい形に書き写す（古い表は消さない）
    else if (this.tableExists('kv')) this.loadV1();
  }

  private tableExists(name: string): boolean {
    return this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", name).toArray().length > 0;
  }

  /** 覚えている「保存してある中身の目印」を捨てる（次は全部書き直す） */
  private forget(): void {
    this.stored.clear();
    this.bigKeys.clear();
    this.savedVersions.clear();
  }

  private loadV2(): void {
    const meta = this.parse(this.readBlob('meta'));
    if (!isObj(meta)) {
      this.fail('market_bad_format');
      return;
    }
    this.meta = meta as unknown as MarketMeta;
    const top = this.readObj('m:', this.range('m:', 'm;'));
    if (!top || top.schema !== MARKET_SCHEMA || !Array.isArray(top.companies)) {
      this.fail('market_bad_format');
      return;
    }
    const metas = this.range('c:', 'c;');
    const companies: MarketCompany[] = [];
    for (const id of top.companies as string[]) {
      const c = this.parse(this.assemble(`c:${id}`, metas));
      // 会社ごとに読む（全社の文字列を一度に持たない: メモリ）
      const state = this.readObj(`s:${id}:`, this.range(`s:${id}:`, `s:${id};`));
      if (!isObj(c) || !state) {
        this.fail('market_company_corrupt');
        return;
      }
      companies.push({ ...c, state } as unknown as MarketCompany);
    }
    const market = { ...top, companies } as unknown as MarketState;
    if (!this.loadBooks(market, (k) => this.readBlob(k))) return;
    const x = this.range('x:', 'x;');
    for (const k of x.keys()) if (!k.includes(CONT)) this.cids.set(k.slice(2), RidCache.from(this.parse(this.assemble(k, x)), 100));
    this.market = market;
    for (const c of companies) this.savedVersions.set(c.id, c.progress.stateVersion);
  }

  /** 探偵・魔人・銀行の記録を読んで市場に付ける（ない市場はそのまま。壊れていれば false） */
  private loadBooks(market: MarketState, read: (key: string) => string | null | undefined): boolean {
    // 株式（2026-12 に廃止）: まだ精算していない市場だけ、前の版の記録を読んで精算の用意をする（精算は settleOldStocks。
    // 'stocks'・'stockLog'・'stockCandles' の行は、記録としてそのまま残す。読むのはこの 1 回だけ）
    this.oldStocks = null;
    if (!market.stocksRetired) {
      const text = read('stocks');
      if (text !== undefined) {
        this.oldStocks = oldStocks(this.parse(text));
        if (!this.oldStocks) {
          this.fail('market_stocks_corrupt');
          return false;
        }
      }
    }
    // 探偵の報告と店の秘匿の契約（統合修正 v2.0 VIP-001〜003）。初めて頼んだときに作る
    const intelText = read('intel');
    if (intelText !== undefined) {
      const ib = this.parse(intelText);
      if (!isObj(ib) || !Array.isArray(ib.reports) || !Array.isArray(ib.hides)) {
        this.fail('market_intel_corrupt');
        return false;
      }
      market.intel = ib as unknown as IntelBook;
    }
    // 緑色の魔人の工作の依頼（統合修正 v2.0 VIP-005・006）。初めて頼んだときに作る
    const sabText = read('sabotage');
    if (sabText !== undefined) {
      const sb = this.parse(sabText);
      if (!isObj(sb) || !Array.isArray(sb.jobs) || !isObj(sb.robbed)) {
        this.fail('market_sabotage_corrupt');
        return false;
      }
      market.sabotage = sb as unknown as SabotageBook;
    }
    // JIRO BANK（docs/BANK_PLAN.md）は 2 つの塊: 'bank'（残高・資金の区分・集計）・'bankLog'（取引と利息の記録。お金が動いたときだけ変わる）
    const bankText = read('bank');
    if (bankText !== undefined) {
      const bk = this.parse(bankText);
      const bl = this.parse(read('bankLog') ?? undefined);
      if (!isObj(bk) || !isObj(bk.accounts) || !Array.isArray(bk.hours)) {
        this.fail('market_bank_corrupt');
        return false;
      }
      market.bank = bk as unknown as BankState;
      // 記録は残高の計算に使わないので、読めなければ空から始める
      if (isObj(bl) && isObj(bl.tx) && isObj(bl.interest)) market.bankLog = bl as unknown as BankLog;
      else log('error', 'market_bank_log_missing', { marketId: this.meta?.marketId });
    }
    return true;
  }

  private fail(kind: string): void {
    this.corrupt = true;
    this.market = null;
    log('error', kind, { marketId: this.meta?.marketId });
  }

  /** JSON を読む（読めなければ null） */
  private parse(text: string | null | undefined): unknown {
    if (text === null || text === undefined) return null;
    try {
      return safeJsonParse(text);
    } catch {
      return null;
    }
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
      this.forget();
      throw e;
    }
  }

  /** キーが lo 以上 hi 未満の行 */
  private range(lo: string, hi: string): Rows {
    const out: Rows = new Map();
    for (const r of this.sql.exec<Row2>('SELECT k, h, d FROM store2 WHERE k >= ? AND k < ?', lo, hi)) out.set(r.k, r);
    return out;
  }

  /** 1 つの塊を読む（なければ undefined、壊れていれば null） */
  private readBlob(key: string): string | null | undefined {
    const head = this.sql.exec<Row2>('SELECT k, h, d FROM store2 WHERE k = ?', key).toArray()[0];
    if (!head) return undefined;
    const rows = (this.parse(head.h) as { n?: number } | null)?.n === 1 ? (new Map() as Rows) : this.range(key + CONT, key + CONT_END);
    rows.set(key, head);
    return this.assemble(key, rows);
  }

  /** 読んだ行から塊を組み立て、長さとチェックサムを確かめる（ない・合わないなら null） */
  private assemble(key: string, rows: Rows): string | null {
    const head = rows.get(key);
    const hdr = head ? this.parse(head.h) : null;
    if (!head || !isObj(hdr) || typeof hdr.n !== 'number') return null;
    const parts = [head.d];
    for (let i = 1; i < hdr.n; i++) {
      const r = rows.get(`${key}${CONT}${i}`);
      if (!r) return null;
      parts.push(r.d);
    }
    const text = parts.length === 1 ? head.d : parts.join('');
    if (text.length !== hdr.len || checksum(text) !== hdr.sum) return null;
    this.stored.set(key, { hdr: head.h, sums: parts.map((p, i) => (i === 0 ? '' : chunkSig(p))) });
    return text;
  }

  private put(k: string, h: string, d: string): void {
    this.exec('INSERT INTO store2 (k, h, d) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET h = excluded.h, d = excluded.d', k, h, d);
  }

  /** 塊を書く。前と同じ中身なら書かない。長い塊は、変わった断片だけ（最初の断片は見出しと同じ行なので、変われば必ず書く） */
  private writeBlob(key: string, text: string): void {
    // 絵文字（サロゲートペア）の途中では切らない（切ると保存で化け、読み直せなくなる）
    const chunks = text === '' ? [''] : splitText(text, CHUNK_CHARS);
    const hdr = JSON.stringify({ n: chunks.length, len: text.length, sum: checksum(text) });
    const prev = this.stored.get(key);
    if (prev && prev.hdr === hdr) return;
    const sums = chunks.map((c, i) => (i === 0 ? '' : chunkSig(c)));
    // 何が書いてあるかわからない: 続きの断片が残っていれば消してから書く
    if (!prev) this.exec('DELETE FROM store2 WHERE k > ? AND k < ?', key + CONT, key + CONT_END);
    this.put(key, hdr, chunks[0]!);
    for (let i = 1; i < chunks.length; i++) if (prev?.sums[i] !== sums[i]) this.put(`${key}${CONT}${i}`, '', chunks[i]!);
    for (let i = chunks.length; i < (prev?.sums.length ?? 0); i++) this.exec('DELETE FROM store2 WHERE k = ?', `${key}${CONT}${i}`);
    this.stored.set(key, { hdr, sums });
  }

  private deleteBlob(key: string): void {
    this.exec('DELETE FROM store2 WHERE k = ?', key);
    this.exec('DELETE FROM store2 WHERE k > ? AND k < ?', key + CONT, key + CONT_END);
    this.stored.delete(key);
  }

  /** 項目ごとに分けた塊を読む（壊れていれば null）。項目は保存したときと同じ順に並べる（JSON にしたときに同じ文字列になるように） */
  private readObj(prefix: string, rows: Rows): Record<string, unknown> | null {
    const o = this.parse(this.assemble(prefix, rows));
    if (!isObj(o) || !Array.isArray(o.o) || !Array.isArray(o.b) || !isObj(o.v)) return null;
    const big = new Set(o.b as string[]);
    const out: Record<string, unknown> = {};
    for (const k of o.o as string[]) {
      if (!big.has(k)) {
        out[k] = o.v[k];
        continue;
      }
      const t = this.assemble(prefix + k, rows);
      if (t === null) return null;
      out[k] = this.parse(t);
    }
    this.bigKeys.set(prefix, [...big]);
    return out;
  }

  /** 項目ごとに分けて書く（長い項目は 1 つずつ、短い項目はまとめて 1 つ。変わった行だけ） */
  private writeObj(prefix: string, entries: [string, unknown][]): void {
    const order: string[] = [];
    const big: string[] = [];
    const small: string[] = [];
    for (const [k, v] of entries) {
      const t = JSON.stringify(v) as string | undefined;
      if (t === undefined) continue;
      order.push(k);
      if (t.length >= BIG_FIELD_CHARS) {
        big.push(k);
        this.writeBlob(prefix + k, t);
      } else small.push(`${JSON.stringify(k)}:${t}`);
    }
    this.writeBlob(prefix, `{"o":${JSON.stringify(order)},"b":${JSON.stringify(big)},"v":{${small.join(',')}}}`);
    // 前は長かったが短くなった（またはなくなった）項目の行は消す
    for (const k of this.bigKeys.get(prefix) ?? []) if (!big.includes(k)) this.deleteBlob(prefix + k);
    this.bigKeys.set(prefix, big);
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
   * 前は操作した人の会社だけを保存していたため、サーバーが読み直すと借り手に入ったお金が消えていた。変わった企業があれば true
   */
  private markChanged(before: Map<string, number>): boolean {
    let any = false;
    for (const c of this.market?.companies ?? []) {
      if (before.get(c.id) === c.progress.stateVersion) continue;
      this.dirtyCompanies.add(c.id);
      any = true;
    }
    return any;
  }

  /**
   * 変わった部分を 1 つのトランザクションで保存する。会社の状態は、印を付けた会社と、最後に保存したときから版が変わった会社だけ
   * （0 時の計算で全社を文字列にしない）。extra は同じトランザクションで書くもの（途中のセーブの中身）
   */
  private save(extra?: () => void): void {
    if (!this.market || !this.meta || this.destroyed) return;
    // 書けたら下ろす。途中で失敗したら（無料枠の上限など）立ったまま残り、次の要求の前に読み直す
    this.stale = true;
    const m = this.market;
    if (this.fromV1) this.markAll();
    for (const c of m.companies) if (this.savedVersions.get(c.id) !== c.progress.stateVersion) this.dirtyCompanies.add(c.id);
    const dirty = m.companies.filter((c) => this.dirtyCompanies.has(c.id));
    // 残高と台帳の合計の確かめ（食い違いを記録するだけ。お金は変えない）
    for (const c of dirty) {
      const diff = checkMoney(c);
      if (diff !== 0) log('warn', 'market_money_mismatch', { marketId: m.id, companyId: c.id, kind: c.kind, day: c.state.day, version: c.progress.stateVersion, money: c.state.money, diff });
    }
    // 市場の項目（会社は id の並びだけ。探偵・魔人・銀行は別の塊）
    const top = Object.entries(m).filter(([k]) => k !== 'intel' && k !== 'sabotage' && k !== 'bank' && k !== 'bankLog');
    const entries = top.map(([k, v]): [string, unknown] => [k, k === 'companies' ? m.companies.map((c) => c.id) : v]);
    this.tx(() => {
      if (!this.hasTable) this.exec('CREATE TABLE IF NOT EXISTS store2 (k TEXT NOT NULL PRIMARY KEY, h TEXT NOT NULL, d TEXT NOT NULL) WITHOUT ROWID');
      if (this.fromV1) this.copyV1Checkpoints();
      this.writeBlob('meta', JSON.stringify(this.meta));
      this.writeObj('m:', entries);
      for (const { state: _s, ...c } of m.companies) this.writeBlob(`c:${c.id}`, JSON.stringify(c));
      for (const c of dirty) this.writeObj(`s:${c.id}:`, Object.entries(c.state));
      if (m.intel) this.writeBlob('intel', JSON.stringify(m.intel));
      if (m.sabotage) this.writeBlob('sabotage', JSON.stringify(m.sabotage));
      if (m.bank) this.writeBlob('bank', JSON.stringify(m.bank));
      if (m.bankLog) this.writeBlob('bankLog', JSON.stringify(m.bankLog));
      for (const [id, c] of this.cids) this.writeBlob(`x:${id}`, JSON.stringify(c.entries()));
      extra?.();
    });
    this.hasTable = true;
    this.fromV1 = false;
    for (const c of dirty) this.savedVersions.set(c.id, c.progress.stateVersion);
    this.dirtyCompanies.clear();
    this.stale = false;
  }

  /**
   * 保存に失敗した要求の中身を、メモリに残さない（保存してあるものを読み直す）。
   * 残すと、保存していないのに次の要求に「もう済んでいる」と答え、Durable Object が休んだときに消える
   * （無料枠の上限のとき。オーナーの報告 2026-12-23）。上限のあいだは読み直しも失敗し、その要求もエラーになる
   */
  private reloadIfStale(): void {
    if (this.stale && this.inflight === 0 && !this.syncBusy && !this.destroyed) this.load();
  }

  // ───────────────────────── 古い形（v1: kv と chunks の表）から読む ─────────────────────────
  //
  // 前の版は、市場の共通部分（'shell'）と会社の状態を 64K 文字の断片に分けて chunks に、見出しを kv に保存していた。
  // 読んだあと新しい形に書き写す（save）。古い表は消さない（オーナーの判断 2026-12-17）。
  // 書き写しに失敗しても（無料枠の上限など）読んだまま動かし、次の保存でもう一度書き写す

  private loadV1(): void {
    const m = this.v1Get('meta');
    this.meta = m ? (JSON.parse(m) as MarketMeta) : null;
    if (!this.meta) return;
    const market = this.v1Get('market') !== null ? this.readV1Whole() : this.readV1();
    if (!market) return;
    this.market = market;
    this.fromV1 = true;
    try {
      const w = this.rowsWritten;
      // 廃止した株式の記録もそのまま写す（精算はこのあと settleOldStocks）
      this.save(() => {
        for (const k of ['stocks', 'stockLog', 'stockCandles']) {
          const text = this.v1Blob(k);
          if (text) this.writeBlob(k, text);
        }
      });
      log('info', 'market_storage_v2', { marketId: this.meta.marketId, rows: this.rowsWritten - w });
    } catch (e) {
      // 読んだ中身は保存してあるものと同じ（形が古いだけ）なので、読み直さない
      this.stale = false;
      log('warn', 'market_storage_v2_failed', { marketId: this.meta.marketId, error: String(e) });
    }
  }

  private readV1(): MarketState | null {
    const shellText = this.v1Blob('shell');
    if (shellText === undefined) return null;
    const shell = this.parse(shellText);
    if (!isObj(shell) || shell.schema !== MARKET_SCHEMA || !Array.isArray(shell.companies)) {
      this.fail('market_bad_format');
      return null;
    }
    const companies: MarketCompany[] = [];
    for (const c of shell.companies as Omit<MarketCompany, 'state'>[]) {
      const state = this.v1Company(c.id);
      if (!isObj(state)) {
        this.fail('market_company_corrupt');
        return null;
      }
      companies.push({ ...c, state: state as unknown as GameState });
    }
    const market = { ...shell, companies } as unknown as MarketState;
    if (!this.loadBooks(market, (k) => this.v1Blob(k))) return null;
    const cids = this.parse(this.v1Blob('cids'));
    if (isObj(cids)) for (const [k, v] of Object.entries(cids)) this.cids.set(k, RidCache.from(v, 100));
    return market;
  }

  /** いちばん古い形（schema 1。市場をまるごと 1 つの断片の列に保存していた） */
  private readV1Whole(): MarketState | null {
    const h = JSON.parse(this.v1Get('market')!) as { n: number; sum: string; length: number };
    const rows = this.sql.exec<{ data: string }>('SELECT data FROM market_chunks ORDER BY idx').toArray();
    const text = rows.map((r) => r.data).join('');
    if (rows.length !== h.n || text.length !== h.length || checksum(text) !== h.sum) {
      this.fail('market_corrupt');
      return null;
    }
    const raw = this.parse(text);
    const m = isObj(raw) && isObj(raw.market) ? migrateMarket(raw.market as Record<string, unknown>, this.now()) : null;
    if (!m) {
      this.fail('market_bad_format');
      return null;
    }
    if (isObj(raw) && isObj(raw.cids)) for (const [k, v] of Object.entries(raw.cids)) this.cids.set(k, RidCache.from(v, 100));
    log('info', 'market_migrated', { marketId: this.meta?.marketId });
    return m;
  }

  private v1Get(k: string): string | null {
    return this.sql.exec<{ v: string }>('SELECT v FROM kv WHERE k = ?', k).toArray()[0]?.v ?? null;
  }

  /** 古い形の塊（なければ undefined、壊れていれば null） */
  private v1Blob(key: string): string | null | undefined {
    const h = this.v1Get(`blob:${key}`);
    if (!h) return undefined;
    const hdr = JSON.parse(h) as { n: number; sum: string; length: number };
    const parts = this.sql
      .exec<{ data: string }>('SELECT data FROM chunks WHERE key = ? ORDER BY idx', key)
      .toArray()
      .map((r) => r.data);
    const text = parts.join('');
    if (parts.length !== hdr.n) return null;
    if (text.length === hdr.length && checksum(text) === hdr.sum) return text;
    // 前の版の区切りで絵文字が化けただけなら直して読む（化けたのはその 1 文字だけ）
    const fixed = repairSplit(parts, hdr.length);
    if (fixed !== null) log('warn', 'blob_repaired', { marketId: this.meta?.marketId, key });
    return fixed;
  }

  /** 古い形の会社の状態（項目ごとの形。なければ、もっと古いまるごと 1 つの形）。壊れていれば null */
  private v1Company(id: string): Record<string, unknown> | null {
    const man = this.v1Get(`cs:${id}`);
    if (man === null) {
      const state = this.parse(this.v1Blob(`company:${id}`));
      return isObj(state) ? state : null;
    }
    const m = this.parse(man);
    const small = this.parse(this.v1Blob(`cs:${id}:`));
    if (!isObj(m) || !Array.isArray(m.order) || !Array.isArray(m.big) || !isObj(small)) return null;
    const big = new Set(m.big as string[]);
    const out: Record<string, unknown> = {};
    for (const k of m.order as string[]) {
      if (!big.has(k)) {
        out[k] = small[k];
        continue;
      }
      const t = this.v1Blob(`cs:${id}:${k}`);
      if (typeof t !== 'string') return null;
      out[k] = this.parse(t);
    }
    return out;
  }

  /** 途中のセーブを新しい場所に写す（古い形は 2 つの場所に交互に書いていた。使えるものだけ） */
  private copyV1Checkpoints(): void {
    for (const c of this.market!.companies) {
      const cp = validCheckpoint(c);
      if (!cp) continue;
      const text = this.v1Blob(`cp:${c.id}:${cp.slot ?? 0}`);
      if (typeof text === 'string' && text.length === cp.length && checksum(text) === cp.sum) this.writeBlob(`cp:${c.id}`, text);
    }
  }

  // ───────────────────────── 同期（0時） ─────────────────────────

  private async ensureAlarm(now: number): Promise<void> {
    if (!this.market) return;
    const at = nextSyncAt(this.market, now);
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
      // 特例の一括の自動営業: 1 日も進めていない保存の中身を控える（進めた分はまだ保存していない）
      if (m.sync?.skip && !this.skipBackedUp(m.sync.skip.id)) this.backupBeforeSkip(m.sync.skip.id);
      if (step.status === 'more') {
        // 自動営業した会社は版が進んでいるので、保存のときに見つかる（全社を文字列にしない: CPU）
        this.syncSteps++;
        if (this.syncSteps % SYNC_SAVE_EVERY === 0) this.save();
        await this.ctx.storage.setAlarm(Date.now());
        return;
      }
      // ranking: 全社がそろった（貸し借りの精算などで、ほかの会社も変わる）。
      // 期間ごとの集計を D1 へ（同じ行を同じ値で書き直すので、二重に書いても同じ）
      this.markAll();
      this.save();
      const skipped = !!m.sync?.skip;
      try {
        // 特例は順位に数えないので、期間の集計は書かない（会社の破産だけを一覧に写す）
        if (skipped) await this.writeStatuses(now);
        else await this.writePeriod(step.periodId, now);
      } catch (e) {
        log('error', 'market_period_write_failed', { marketId: this.meta?.marketId, period: step.periodId, error: String(e) });
        await this.ctx.storage.setAlarm(now + RETRY_MS);
        return;
      }
      finishSync(m, now);
      this.markAll();
      this.save();
      if (skipped) this.ctx.waitUntil(this.auditSkip('market_skip_done', m));
      // 次の期間が残っていれば、すぐ続ける
      if (syncPending(m, now)) await this.ctx.storage.setAlarm(Date.now());
      else await this.ensureAlarm(now);
    } finally {
      this.syncBusy = false;
    }
  }

  /** プレイヤーの企業の状態（破産など）と名前を、D1 の一覧に写す文（変わったものだけ書く） */
  private companyStatusStatements(now: number): D1PreparedStatement[] {
    const m = this.market!;
    return m.companies
      .filter((c) => c.kind === 'player' && c.ownerId)
      .map((c) =>
        this.env.DB
          .prepare('UPDATE market_companies SET status = ?, name = ?, updated_at = ? WHERE market_id = ? AND company_id = ? AND (status != ? OR name != ?)')
          .bind(c.status, c.name, now, m.id, c.id, c.status, c.name),
      );
  }

  private async writeStatuses(now: number): Promise<void> {
    const stmts = this.companyStatusStatements(now);
    if (stmts.length === 0) return;
    await ensureSchema(this.env.DB);
    await this.env.DB.batch(stmts);
  }

  // ───────────────────────── 特例の一括の自動営業（core の market-skip.ts。2026-12-30 の 1 回だけ） ─────────────────────────

  /** 特例を始める（定時の処理から。何度呼んでも 1 度だけ動く。止まっていれば続きを進める） */
  private async skip(id: string, days: number): Promise<Response> {
    const now = this.now();
    // しばらく開かれていない市場: 銀行の開業と前の版の株の精算を、進める前に済ませる
    await this.openBank(now);
    this.settleOldStocks(now);
    const m = this.market;
    if (!m) return json({ error: 'market_not_found', message: '市場が見つかりません' }, 404);
    const r = startSkip(m, id, days, now);
    if (r === 'started') {
      this.markAll();
      this.save();
      await this.auditSkip('market_skip_start', m);
    }
    if (r === 'started' || r === 'running') await this.ctx.storage.setAlarm(Date.now());
    else await this.ensureAlarm(now);
    return json({ ok: true, state: r, sync: m.sync ? { status: m.sync.status, targetDate: m.sync.targetDate, autoDays: m.sync.autoDays } : null, commonMarketDate: m.commonMarketDate });
  }

  private skipBackedUp(id: string): boolean {
    if (!this.tableExists('store2_before_skip')) return false;
    return this.sql.exec('SELECT 1 FROM store2_before_skip WHERE k = ?', `skip:${id}`).toArray().length > 0;
  }

  /** 保存してある市場を、まるごと別の表に控える（オーナーが結果を見て「戻して」と言えるように。確かめが済んだら消す） */
  private backupBeforeSkip(id: string): void {
    this.tx(() => {
      this.exec('DROP TABLE IF EXISTS store2_before_skip');
      this.exec('CREATE TABLE store2_before_skip (k TEXT NOT NULL PRIMARY KEY, h TEXT NOT NULL, d TEXT NOT NULL) WITHOUT ROWID');
      this.exec('INSERT INTO store2_before_skip SELECT k, h, d FROM store2');
      this.exec('INSERT INTO store2_before_skip (k, h, d) VALUES (?, ?, ?)', `skip:${id}`, '', String(this.now()));
    });
  }

  /** 特例の始めと終わりの会社ごとの様子を監査記録に残す（市場の外から進み具合を確かめる） */
  private async auditSkip(kind: 'market_skip_start' | 'market_skip_done', m: MarketState): Promise<void> {
    const base = m.sync?.skip?.base ?? Infinity;
    const companies = m.companies.filter((c) => c.status === 'active' || (c.bankruptDay !== null && c.bankruptDay > base));
    await audit(this.env.DB, {
      kind,
      detail: { m: m.id.slice(0, 8), day: m.commonMarketDate, auto: m.sync?.autoDays, c: companies.map((c) => [c.id, c.status[0], c.progress.lastProcessedGameDate, Math.round(c.state.money / 1e4), c.state.company.stores.length]) },
    });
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
    stmts.push(...this.companyStatusStatements(now));
    await db.batch(stmts);
    // その日で週・月・年が終わるなら、コミュニティ内の上位に称号（同じ順位で二度は渡さない）
    await grantCommunityRewards(db, m.id, periodId, now);
    // 競争期間の最後の日なら、大会の上位3社に称号
    if (m.settings.endsAt !== null && periodId >= jstDateKey(m.settings.endsAt - 1)) await grantFinalRewards(db, m.id, m.name, now);
  }

  /**
   * 前の版の株式を 1 回だけ精算する（オーナーの判断 2026-12-25: 預かりは全額返し、株は最後の株価で発行した会社が買い取る）。
   * 済んだ印と会社のお金は同じ保存に入る（途中で止まれば、次にもう一度最初から）
   */
  private settleOldStocks(now: number): void {
    const old = this.oldStocks;
    if (!old || !this.market || this.syncBusy || syncPending(this.market, now)) return;
    this.oldStocks = null;
    const before = this.versions();
    const r = retireStocks(this.market, old, now);
    if (!r) return;
    this.markChanged(before);
    this.save();
    log('info', 'market_stocks_retired', { marketId: this.meta?.marketId, ...r });
    this.ctx.waitUntil(audit(this.env.DB, { kind: 'stock_retire', detail: { marketId: this.meta?.marketId, ...r } }));
  }

  /** 市場のデータをすべて消す（アラームも止める）。0時の集計を書いている最中は断る（消したあとに集計が書き戻されないように） */
  private async destroy(): Promise<Response> {
    if (this.syncBusy) return json({ error: 'market_syncing', message: '0時の計算中です。少しあとでもう一度お試しください' }, 409);
    this.destroyed = true;
    try {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
    } catch (e) {
      // 消せなかった（無料枠の上限など）: 市場はまだあるので、使えるまま残す
      this.destroyed = false;
      this.stale = true;
      throw e;
    }
    this.stale = false;
    this.forget();
    this.hasTable = false;
    this.market = null;
    this.meta = null;
    this.cids.clear();
    this.dirtyCompanies.clear();
    return json({ ok: true });
  }

  override async alarm(): Promise<void> {
    this.reloadIfStale();
    if (!this.market || this.corrupt || this.destroyed) return;
    // 要求の処理で同期を進めている最中なら、少しあとにかけ直す（アラームは一度動くと消えるので、そのまま返すと続きが止まる）
    if (this.syncBusy) {
      await this.ctx.storage.setAlarm(Date.now() + ALARM_BUSY_RETRY_MS);
      return;
    }
    const now = this.now();
    await this.openBank(now);
    await this.advanceSync(now);
    this.settleOldStocks(this.now());
  }

  // ───────────────────────── JIRO BANK（docs/BANK_PLAN.md） ─────────────────────────

  /**
   * 前からある市場の銀行の開業（1 回だけ）: 地下のサーバーから、今週のカジノの実績とまだ届いていない決済を受け取る。
   * つながらなければ、次に銀行を開いたとき・次のアラームでもう一度（地下のサーバーが自分で送ってきたときも、番号で二重に数えない）
   */
  private async openBank(now: number): Promise<void> {
    if (!this.meta || !this.market || this.meta.bank) return;
    try {
      const res = await this.env.UNDERGROUND.get(this.env.UNDERGROUND.idFromName(this.meta.marketId)).fetch('https://underground/internal/bank');
      const batch = res.ok ? ((await res.json()) as unknown) : null;
      // 待っている間に市場が消された・別の要求が済ませた
      if (!isObj(batch) || typeof batch.e !== 'string' || !Array.isArray(batch.ev) || !this.meta || !this.market || this.meta.bank) return;
      const { b, log: book } = bankOf(this.market, now);
      const r = bankIngest(b, book, batch.e, batch.ev, now);
      this.meta.bank = 1;
      this.save();
      log('info', 'bank_opened', { marketId: this.meta.marketId, added: r.added, sum: b.sum, bp: b.bp });
    } catch (e) {
      log('warn', 'bank_open_failed', { marketId: this.meta?.marketId, error: String(e) });
    }
  }

  /** 地下のサーバーから届いた決済のまとまりを数える（保存は呼んだ側）。返事は「ここまで受け取った」（形が違えば null） */
  private takeSettles(v: unknown, now: number): { ack: { e: string; n: number }; changed: boolean } | null {
    if (!isObj(v) || typeof v.e !== 'string' || v.e.length === 0 || v.e.length > 64 || !Array.isArray(v.ev) || v.ev.length > 2000) return null;
    const { b, log: book } = bankOf(this.market!, now);
    const r = bankIngest(b, book, v.e, v.ev, now);
    if (r.bad > 0) log('error', 'bank_bad_settles', { marketId: this.meta?.marketId, bad: r.bad });
    return { ack: { e: v.e, n: r.ack }, changed: r.added > 0 || r.bad > 0 };
  }

  /** 銀行の画面を開いている人のうち、最後に知らせた年利と違う人にだけ、今の金利を送る。to はもう一度読み直してほしい人（送金を受け取った） */
  private pushBank(to?: string): void {
    const msg = this.market ? bankRatePush(this.market) : null;
    if (!msg) return;
    for (const ws of this.ctx.getWebSockets('bank')) {
      try {
        const a = ws.deserializeAttachment() as BankSocket | null;
        if (!a) continue;
        if (a.bp !== msg.bp) {
          ws.send(JSON.stringify(msg));
          ws.serializeAttachment({ ...a, bp: msg.bp } satisfies BankSocket);
        }
        if (to !== undefined && a.pid === to) ws.send('{"t":"me"}');
      } catch {
        // 切れかけの接続（閉じる知らせがあとで来る）
      }
    }
  }

  /** 銀行の画面の接続（金利が変わったときだけ、サーバーから送る。休止しても切れない） */
  private bankSocket(req: Request, playerId: string): Response {
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket required', { status: 426 });
    const mine = this.ctx.getWebSockets(`b:${playerId}`);
    for (const old of mine.slice(0, Math.max(0, mine.length - BANK_SOCKETS_PER_PLAYER + 1))) old.close(1000, 'replaced');
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], ['bank', `b:${playerId}`]);
    pair[1].serializeAttachment({ pid: playerId, bp: this.market?.bank?.bp ?? -1 } satisfies BankSocket);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** 端末からは何も受け取らない（送ってきた接続は閉じる） */
  override webSocketMessage(ws: WebSocket): void {
    ws.close(1008, 'no messages');
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      // もう閉じている
    }
  }

  override webSocketError(): void {
    // 閉じる知らせで片付く
  }

  /** 銀行の様子（自分の口座の中身つき） */
  private bankFor(playerId: string, now: number) {
    const c = playerCompany(this.market!, playerId);
    return { ...bankView(this.market!, c?.id ?? null, now), ...(c?.openDay ? { busy: true, hand: awayMoney(this.market!, c) } : {}) };
  }

  // ───────────────────────── HTTP（Worker からの内部呼び出し） ─────────────────────────

  override async fetch(req: Request): Promise<Response> {
    this.reloadIfStale();
    this.inflight++;
    try {
      return await this.handle(req);
    } finally {
      this.inflight--;
    }
  }

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/internal/init' && req.method === 'POST') return this.init(await req.json());
    // 市場を消す（作った人だけ。Worker が確かめてから呼ぶ）。何度呼んでもよい
    if (url.pathname === '/internal/destroy' && req.method === 'POST') return this.destroy();
    if (this.destroyed) return json({ error: 'market_not_found', message: '市場が見つかりません' }, 404);
    if (this.corrupt) return json({ error: 'market_corrupt', message: '市場のデータが壊れているため開けません' }, 503);
    if (!this.meta || !this.market) return json({ error: 'market_not_found', message: '市場が見つかりません' }, 404);
    // 特例の一括の自動営業（Worker の定時の処理から）
    if (url.pathname === '/internal/skip' && req.method === 'POST') {
      const body = (await req.json()) as { id: string; days: number };
      return this.skip(body.id, body.days);
    }
    const playerId = req.headers.get(MARKET_IDENTITY.playerId);
    if (!playerId) return json({ error: 'unauthorized', message: '本人の情報がありません' }, 401);
    const now = this.now();
    // 0時を過ぎて同期が残っていれば、先に進める（アラームが遅れても同じ結果）
    if (syncPending(this.market, now)) await this.advanceSync(now);
    const m = this.market;
    // 月間ラーメン大賞の月の区切り（過ぎた月の発表・AI 企業の出品。じろ8）
    if (ensureContests(m, now)) this.save();
    // 前の版の株式の精算（1 回だけ）
    this.settleOldStocks(now);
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
    // JIRO BANK（docs/BANK_PLAN.md）: 様子（銀行の画面を開いたときだけ）・金利の知らせの接続・操作（要求 ID で一度だけ）
    if (url.pathname === '/internal/bank/ws') return this.bankSocket(req, playerId);
    if (url.pathname === '/internal/bank' && req.method === 'GET') {
      await this.openBank(now);
      return json(this.bankFor(playerId, now));
    }
    if (url.pathname === '/internal/bank' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      const op = isObj(body) ? parseBankOp(body.op) : null;
      const rid = isObj(body) && typeof body.rid === 'string' && body.rid.length > 0 && body.rid.length <= 64 ? body.rid : null;
      if (!isObj(body) || !op || !rid) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      if (this.syncBusy || syncPending(m, now)) return json({ ok: false, reason: '0時の計算中です。少しあとでもう一度お試しください' });
      const c = playerCompany(m, playerId);
      if (!c) return json({ ok: false, reason: 'この市場に会社がありません' });
      if (ugInside(c, now)) return json({ ok: false, reason: '地下にいる間は利用できません。地上に戻ってからお試しください' });
      const cache = this.cids.get(playerId) ?? new RidCache(100);
      const key = `bnk:${rid}`;
      let res = cache.get(key) as BankAnswer | undefined;
      let sent: { to: string; amount: number } | null = null;
      if (!res) {
        const before = this.versions();
        // 店の版（since）が付いていなければ、店を開いていない端末（市場の画面）からの操作
        const r = bankOp(m, c, op, now, typeof body.device === 'number' ? body.device : undefined, body.since === undefined && body.device === undefined);
        res = r.ok ? { ok: true, text: r.text, ...(r.pending ? { pending: true } : {}) } : { ok: false, reason: r.reason };
        const changed = this.markChanged(before);
        if (!r.ok && changed) this.save();
        if (r.ok) {
          cache.set(key, res);
          this.cids.set(playerId, cache);
          this.save();
          const dest = op.k === 'transfer' ? m.companies.find((x) => x.id === op.to) : undefined;
          if (op.k === 'transfer' && dest) sent = { to: dest.id, amount: op.amount };
          this.pushBank(dest?.ownerId ?? undefined);
        }
      }
      // 端末は 1 回の通信で追いつける: 営業中なら届け物、そうでなければ会社の状態の差分と、新しい様子
      const since = typeof body.since === 'number' && Number.isInteger(body.since) ? body.since : null;
      return json({
        ...res,
        view: this.bankFor(playerId, now),
        ...(c.openDay ? { inbox: marketCreditInbox(m, playerId) } : since !== null ? { sync: marketCatchUp(m, playerId, since) } : {}),
        ...(sent ? { sent } : {}),
      });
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
      // 端末の店ごとの中身の印（閉店後に手を加えた店を見つける。SELECTION POKER の店舗の卓。store-move.ts）
      const before = this.versions();
      const r = ugEnter(m, playerId, now, deviceMoney, isObj(body) && isObj(body.stores) ? body.stores : undefined);
      this.markChanged(before);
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
      // JIRO BANK: 相乗りしてきたカジノの決済（同じ保存に入れる）
      const bank = body.bank !== undefined ? this.takeSettles(body.bank, now) : null;
      const paid = r.ok && !r.duplicate && !!c;
      if (paid) this.dirtyCompanies.add(c.id);
      if (paid || bank?.changed) this.save();
      if (bank) this.pushBank();
      return json(bank ? { ...r, bank: bank.ack } : r);
    }
    // JIRO BANK: 相乗りできなかったカジノの決済のまとまり（地下の DO から。docs/BANK_PLAN.md 6 章）
    if (url.pathname === '/internal/underground/bank' && req.method === 'POST') {
      const bank = this.takeSettles(safeJsonParse(await req.text()), now);
      if (!bank) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      if (bank.changed) this.save();
      this.pushBank();
      return json({ ok: true, bank: bank.ack });
    }
    // SELECTION POKER（地下の DO から。2026-12-22）: 1 勝負に出せる上限を確かめる（読むだけ）・締めで全員の賭け金を一度に引く（key で二重にしない）
    if (url.pathname === '/internal/underground/selection' && req.method === 'POST') {
      const body = safeJsonParse(await req.text());
      if (!isObj(body)) return json({ error: 'bad_request', message: '形式が不正です' }, 400);
      if (body.op === 'limit' && typeof body.ownerId === 'string') return json(spMarketLimit(m, body.ownerId, now));
      // ニム零式（2026-12-23）: ラウンドの前に、4 人の上限をまとめて調べる（読むだけ）。締めは下の charge（game: 'nim'）
      if (body.op === 'limits' && Array.isArray(body.owners) && body.owners.length <= NZ.seats) return json({ ok: true, rows: nzMarketLimits(m, body.owners.filter((x): x is string => typeof x === 'string'), now) });
      // 店舗の卓: 賭けられる店を調べる（読むだけ）・負けた人の店を勝った人へ移す（key で二重にしない。営業中の会社があれば、終わってから続ける）
      if (body.op === 'stores' && typeof body.ownerId === 'string') return json(spMarketStores(m, body.ownerId, now));
      if (body.op === 'move' && typeof body.key === 'string' && body.key.length <= 120 && typeof body.to === 'string' && Array.isArray(body.from) && body.from.length < SP.seats) {
        if (this.syncBusy) return json({ ok: false, reason: '0時の計算中です' });
        const from: { pid: string; stores: string[] }[] = [];
        for (const f of body.from) if (isObj(f) && typeof f.pid === 'string' && Array.isArray(f.stores)) from.push({ pid: f.pid, stores: f.stores.filter((x): x is string => typeof x === 'string') });
        const r = spMarketMove(m, { key: body.key, to: body.to, from }, now);
        if (r.moved > 0 || r.queued) {
          for (const o of [body.to, ...from.map((f) => f.pid)]) {
            const c = playerCompany(m, o);
            if (c) this.dirtyCompanies.add(c.id);
          }
          this.save();
        }
        return json(r);
      }
      if (body.op === 'charge' && typeof body.key === 'string' && body.key.length <= 120 && Array.isArray(body.rows) && body.rows.length <= SP.seats) {
        const rows: { ownerId: string; amount: number; stores?: string[] }[] = [];
        for (const r of body.rows) if (isObj(r) && typeof r.ownerId === 'string' && typeof r.amount === 'number') rows.push({ ownerId: r.ownerId, amount: r.amount, ...(Array.isArray(r.stores) ? { stores: r.stores.filter((x): x is string => typeof x === 'string') } : {}) });
        const r = body.game === 'nim' ? spMarketCharge(m, body.key, rows, now, NZ_CHARGE) : spMarketCharge(m, body.key, rows, now);
        if (r.changed.length > 0) {
          for (const id of r.changed) this.dirtyCompanies.add(id);
          this.save();
        }
        return json({ ok: true, rows: r.rows });
      }
      return json({ error: 'bad_request', message: '形式が不正です' }, 400);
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
      const fees = await this.npcFees(now);
      if (!fees) return json({ ok: false, reason: '探偵は席を外しています。少しあとでもう一度お試しください' });
      if (op.k !== 'view' && this.syncBusy) return json({ ok: false, reason: '0時の計算中です。少しあとでもう一度お試しください' });
      // 期限の切れた秘匿・いなくなった会社の報告を片づける（変わったら保存する）
      const changed = refreshIntel(m, now);
      const r = intelOp(m, body.ownerId, op, body.key, now, fees.intel);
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
      const fees = await this.npcFees(now);
      if (!fees) return json({ ok: false, reason: '魔人は姿を消しています。少しあとでもう一度お試しください' });
      if (op.k !== 'view' && this.syncBusy) return json({ ok: false, reason: '0時の計算中です。少しあとでもう一度お試しください' });
      const before = this.versions();
      // 実行の前に店・会社がなくなった依頼を取り消す（料金を返す。変わったら保存する）
      const changed = refreshSabotage(m, now);
      const rand = crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
      const r = sabotageOp(m, body.ownerId, op, body.key, now, rand, fees.sabotage);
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
      const v = this.viewFor(playerId, now);
      const c = playerCompany(m, playerId);
      const tag = c && v.mine ? this.stateTag(c) : null;
      if (!v.mine || !tag) return json(v);
      // 端末が同じ中身を持っていれば、会社の状態は送らない（20 秒ごとの読み直しで、店の多い会社は毎回 数 MB だった）
      const { state, ...mine } = v.mine;
      return json({ ...v, mine: { ...mine, stateTag: tag, ...(url.searchParams.get('have') === tag ? {} : { state }) } });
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
      const before = this.versions();
      const r = startDay(m, playerId, now, body.token, body.baseVersion);
      // 残っていた届け物を会社の状態に入れて片付けた（断るときも保存する）
      const settled = this.markChanged(before);
      if (!r.ok) {
        if (settled) this.save();
        return json({ error: r.code, message: r.reason }, 409);
      }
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
   * 営業の途中のセーブ（じろ7 4）。中身と目印（版・チェックサム）を同じトランザクションで書く。
   * 書いている途中で止まっても、前の正しいセーブが中身も目印も残る。読むときはチェックサムで確かめる
   * （前は 2 つの場所へ交互に書いていた。中身がほぼ全部変わるので、書く行が多かった）
   */
  private async checkpoint(req: Request, m: MarketState, playerId: string, now: number): Promise<Response> {
    const c = playerCompany(m, playerId);
    if (req.method === 'GET') {
      const cp = c ? validCheckpoint(c) : null;
      if (!c || !cp) return json({ ok: false, code: 'none', message: '続きのセーブはありません' });
      // 古い形（v1）から読んで、まだ書き写せていないときは古い場所から
      const text = this.fromV1 ? this.v1Blob(`cp:${c.id}:${cp.slot ?? 0}`) : this.readBlob(`cp:${c.id}`);
      if (typeof text !== 'string' || text.length !== cp.length || checksum(text) !== cp.sum) return json({ ok: false, code: 'corrupt', message: '途中のセーブが読めませんでした' });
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
    const meta: CheckpointMeta = { ...req2, savedAt: now, day: gs.day, phase: gs.phase, sum: body.sum, length: stateText.length, own: checkpointOwn(m, c, gs) };
    const prev = c.checkpoint;
    c.checkpoint = meta;
    try {
      this.save(() => this.writeBlob(`cp:${c.id}`, stateText));
    } catch (e) {
      c.checkpoint = prev;
      throw e;
    }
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
      bank: 1,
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

  /**
   * 会社の状態の中身の目印: 保存してある行の見出し（長さとチェックサム）から作る（中身が同じなら同じ。DO が起き直しても変わらない）。
   * まだ保存していない・変わったかもしれないときは null（状態をまるごと送る）
   */
  private stateTag(c: MarketCompany): string | null {
    const prefix = `s:${c.id}:`;
    const big = this.bigKeys.get(prefix);
    if (!big || this.fromV1 || this.dirtyCompanies.has(c.id) || this.savedVersions.get(c.id) !== c.progress.stateVersion) return null;
    const hdrs = ['', ...big].map((k) => this.stored.get(prefix + k)?.hdr);
    return hdrs.includes(undefined) ? null : checksum(`${this.meta?.marketId}|${prefix}|${hdrs.join('|')}`);
  }

  viewFor(playerId: string, now: number): MarketView & { clock: MarketClock; code: string; isOwner: boolean; joined: boolean; today: string } {
    const m = this.market!;
    return { ...marketView(m, playerId, now), clock: this.clock(now), code: this.meta!.code, isOwner: this.meta!.ownerId === playerId, joined: !!playerCompany(m, playerId), today: jstDateKey(now) };
  }
}
