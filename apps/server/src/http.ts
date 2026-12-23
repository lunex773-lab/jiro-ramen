// HTTP の共通処理: JSON 応答、エラー、CORS、サイズ制限つきの本文読み込み。

import { safeJsonParse } from './util';

/** 応答に変換されるエラー（status と機械可読なコードを持つ） */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
    readonly extra?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
  ) {
    super(message ?? code);
  }
}

const BASE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...headers } });
}

/** すでに JSON 文字列になっている本文をそのまま返す（大きなセーブの再変換を避ける） */
export function rawJson(text: string, status = 200): Response {
  return new Response(text, { status, headers: BASE_HEADERS });
}

/**
 * Cloudflare の無料枠の 1 日の上限に達したときのエラーなら、いつ戻るかが分かる応答にする（それ以外は null）。
 * 上限は UTC の 0 時 = 日本時間の朝 9 時に戻る。もとの文:
 * 「Exceeded allowed rows written in Durable Objects free tier.」「Your account has exceeded D1's free tier daily row write limit. …」
 */
export function dailyLimitError(e: unknown): HttpError | null {
  if (e instanceof HttpError || !/exceeded.*free tier/i.test(String((e as Error)?.message ?? e))) return null;
  return new HttpError(503, 'daily_limit', 'サーバーの1日の利用上限に達しました。朝9時（日本時間）を過ぎると、また使えます');
}

/**
 * エラー応答。クライアント（apps/client/src/net/api.ts）は body.error をそのまま画面に出すので、
 * error には日本語のメッセージを入れ、機械可読な種別は code に入れる。
 */
export function errorResponse(e: HttpError): Response {
  return json({ error: e.message, code: e.code, ...(e.extra ?? {}) }, e.status, e.headers ?? {});
}

// ───────────────────────── CORS ─────────────────────────

export function allowedOrigins(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
}

export function corsHeaders(origin: string | null, allowed: Set<string>): Record<string, string> {
  if (!origin || !allowed.has(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

/** 応答に CORS ヘッダーを付ける（WebSocket の 101 応答は作り直せないのでそのまま返す） */
export function withCors(res: Response, cors: Record<string, string>): Response {
  if (res.status === 101 || Object.keys(cors).length === 0) {
    if (res.status !== 101 && !res.headers.has('Vary')) {
      // 許可されないオリジンでもキャッシュが混ざらないように Vary を付ける
      const r = new Response(res.body, res);
      r.headers.set('Vary', 'Origin');
      return r;
    }
    return res;
  }
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
  return r;
}

// ───────────────────────── 本文 ─────────────────────────

/** 本文を最大 limit バイトまで読み、JSON として解釈する。超えたら 413 */
export async function readJson(req: Request, limit: number): Promise<unknown> {
  const text = await readJsonText(req, limit);
  try {
    return safeJsonParse(text);
  } catch {
    throw new HttpError(400, 'bad_json', 'JSON として読めません');
  }
}

/**
 * JSON の本文を、解釈せずに文字列のまま読む（大きな本文を Durable Object へそのまま渡すとき。Worker の CPU を使わない）。
 * Content-Type・大きさ・UTF-8 の確認は readJson と同じ
 */
export async function readJsonText(req: Request, limit: number): Promise<string> {
  const ct = req.headers.get('Content-Type') ?? '';
  if (!/^application\/json\b/i.test(ct)) throw new HttpError(415, 'unsupported_media_type', 'Content-Type: application/json で送信してください');
  return utf8(await readBytes(req, limit));
}

/** 本文を最大 limit バイトまで読む（超えたら 413） */
async function readBytes(req: Request, limit: number): Promise<Uint8Array> {
  const cl = req.headers.get('Content-Length');
  if (cl !== null && Number(cl) > limit) throw new HttpError(413, 'payload_too_large', `本文が大きすぎます（上限 ${limit} バイト）`);
  if (!req.body) throw new HttpError(400, 'bad_request', '本文がありません');
  return readStream(req.body, limit, () => new HttpError(413, 'payload_too_large', `本文が大きすぎます（上限 ${limit} バイト）`));
}

/** ストリームを最大 limit バイトまで読んで1つにまとめる（超えたら tooLarge() を投げる） */
async function readStream(stream: ReadableStream<Uint8Array>, limit: number, tooLarge: () => Error): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return buf;
}

function utf8(buf: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(buf);
  } catch {
    throw new HttpError(400, 'bad_request', 'UTF-8 として読めません');
  }
}

// ───────────────────────── 圧縮した本文（会社の状態） ─────────────────────────

/**
 * gzip で圧縮した JSON の Content-Type（共通市場の日の確定・途中のセーブ。端末が CompressionStream で圧縮して送る）。
 * 会社の状態は店が多いと数 MB になり、そのままでは上限を超えて受け取れず、その日の営業がやり直しになっていた
 */
export const GZIP_JSON = 'application/x-jiro-json-gzip';

/** 大きな本文の上限: json = 圧縮しない JSON、gzip = 圧縮した本文、expanded = 圧縮を戻したあとの JSON（バイト） */
export interface StateBodyLimits {
  json: number;
  gzip: number;
  expanded: number;
}

/**
 * 日の確定・途中のセーブの本文の上限。圧縮しない JSON は圧縮できない古い端末のため。
 * 戻したあとの上限は Durable Object のメモリ（128MB）に収まる大きさ（店が数百あっても届く）
 */
export const STATE_BODY_LIMITS: StateBodyLimits = { json: 8_000_000, gzip: 4_000_000, expanded: 16_000_000 };

/** Worker が Durable Object へ渡す本文（解釈しない。Content-Type と中身のバイト） */
export interface RawStateBody {
  contentType: string;
  bytes: Uint8Array;
}

/**
 * 会社の状態などの大きな本文を、解釈せずにバイトのまま読む（JSON か、gzip で圧縮した JSON）。
 * Worker の CPU を使わないよう、圧縮を戻すのは Durable Object（unpackStateBody）
 */
export async function readStateBody(req: Request, limits: StateBodyLimits): Promise<RawStateBody> {
  const ct = req.headers.get('Content-Type') ?? '';
  if (ct.toLowerCase().startsWith(GZIP_JSON)) return { contentType: GZIP_JSON, bytes: await readBytes(req, limits.gzip) };
  if (!/^application\/json\b/i.test(ct)) throw new HttpError(415, 'unsupported_media_type', 'Content-Type: application/json で送信してください');
  // 中身（UTF-8・JSON）は Durable Object が確かめる
  return { contentType: 'application/json', bytes: await readBytes(req, limits.json) };
}

/**
 * Durable Object で、Worker から渡された本文を JSON の文字列に戻す（gzip なら圧縮を戻す。戻した大きさは limits.expanded まで）。
 * 形が不正なら HttpError（400・413）
 */
export async function unpackStateBody(req: Request, limits: StateBodyLimits): Promise<string> {
  const ct = (req.headers.get('Content-Type') ?? '').toLowerCase();
  if (!req.body) throw new HttpError(400, 'bad_request', '本文がありません');
  if (!ct.startsWith(GZIP_JSON)) return utf8(await readStream(req.body, limits.json, () => new HttpError(413, 'payload_too_large', '本文が大きすぎます')));
  let bytes: Uint8Array;
  try {
    bytes = await readStream(req.body.pipeThrough(new DecompressionStream('gzip')), limits.expanded, () => new HttpError(413, 'payload_too_large', `圧縮を戻した本文が大きすぎます（上限 ${limits.expanded} バイト）`));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'bad_request', '圧縮された本文を戻せません');
  }
  return utf8(bytes);
}
