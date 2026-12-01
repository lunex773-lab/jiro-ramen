// 大きな本文（共通市場の日の確定・途中のセーブ = 会社の状態）を gzip で圧縮して送る。
// 店が多い・営業日が長い会社の状態は数 MB になり、そのまま送るとサーバーの上限を超えて受け取られず、
// その日の営業がやり直しになっていた。JSON はよく縮む（店が40ほどの会社で約13分の1）。
// 圧縮できない古いブラウザ（CompressionStream がない）は、今までどおり JSON のまま送る。

/** サーバーの GZIP_JSON（apps/server/src/http.ts）と同じ */
export const GZIP_JSON = 'application/x-jiro-json-gzip';

/** 送る本文（送信待ちとして端末に残せる形。gzip なら中身は base64） */
export interface PackedBody {
  enc: 'json' | 'gzip';
  data: string;
}

/** 圧縮できる環境か */
export function canGzip(): boolean {
  return typeof CompressionStream === 'function' && typeof Response === 'function' && typeof Blob === 'function';
}

/** JSON の文字列を送る形にする（圧縮できれば gzip。失敗したら JSON のまま） */
export async function packJson(text: string): Promise<PackedBody> {
  if (!canGzip()) return { enc: 'json', data: text };
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    const buf = new Uint8Array(await new Response(stream).arrayBuffer());
    return { enc: 'gzip', data: toBase64(buf) };
  } catch {
    return { enc: 'json', data: text };
  }
}

/** fetch に渡す本文と Content-Type */
export function bodyOf(p: PackedBody): { body: BodyInit; contentType: string } {
  if (p.enc === 'gzip') return { body: fromBase64(p.data), contentType: GZIP_JSON };
  return { body: p.data, contentType: 'application/json' };
}

/** 送る本文の大きさ（バイトの目安。画面の表示・テスト用） */
export function packedSize(p: PackedBody): number {
  return p.enc === 'gzip' ? Math.floor((p.data.length * 3) / 4) : p.data.length;
}

function toBase64(buf: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) s += String.fromCharCode(...buf.subarray(i, i + CHUNK));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
