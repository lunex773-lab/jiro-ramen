// 保存の断片の区切り（2026-12-08 のバグ）: 区切りが絵文字（サロゲートペア）の真ん中に来ると、SQLite に保存したときに片割れが
// 化け（実行環境により 1〜3 個の U+FFFD）、読み直すとチェックサムが合わず「市場のデータが壊れているため開けません」になっていた
// （株の取引が成立して記録が伸びたあとに起きた）。区切りはペアの途中にしない。前の版で化けた断片は、その 1 文字を「〓」にして読み、
// 正しく保存し直す
import { checksum, playerCompany, type MarketState } from '@jiro/core';
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { decodeCheckpoint, encodeCheckpoint, repairSplit, splitText } from '../src/checkpoint';
import type { MarketRoom } from '../src/market';
import { callJson, newPlayer } from './helpers';

type Room = {
  market: MarketState | null;
  corrupt: boolean;
  dirtyCompanies: Set<string>;
  ctx: DurableObjectState;
  save(): void;
  load(): void;
};

const CHUNK = 64 * 1024;
/** 化けた文字（U+FFFD） */
const BAD = String.fromCharCode(0xfffd);

async function newMarket(name: string) {
  const a = await newPlayer(name);
  const r = await callJson<{ marketId: string }>('/api/v1/market/create', { token: a.token, body: { name: `${name}の市場`, companyName: `${name}亭` } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { a, marketId: r.body.marketId, stub: env.MARKETS.get(env.MARKETS.idFromName(r.body.marketId)) };
}

/** JSON にしたとき、64K の区切りがちょうど 🔥 の真ん中に来る文字列（先頭の " を 1 文字と数える） */
const straddling = () => `${'a'.repeat(CHUNK - 2)}🔥${'b'.repeat(200)}`;

describe('保存の断片の区切り', () => {
  it('splitText は絵文字の途中で切らず、つなげると元に戻る', () => {
    const text = `x${'🍜'.repeat(40)}y`;
    for (const size of [1, 2, 3, 5, 8]) {
      const parts = splitText(text, size);
      expect(parts.join('')).toBe(text);
      for (const p of parts) {
        const last = p.charCodeAt(p.length - 1);
        expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
        expect(p.length).toBeLessThanOrEqual(Math.max(size, 2));
      }
    }
    expect(splitText('', 4)).toEqual([]);
  });

  it('区切りに絵文字がかかっても、市場は保存して読み直せる（中身もそのまま）', async () => {
    const { a, stub } = await newMarket('区切り');
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const c = playerCompany(room.market!, a.playerId)!;
      (c.state as unknown as Record<string, unknown>).zzNote = straddling();
      room.dirtyCompanies.add(c.id);
      room.save();
      room.load();
      expect(room.corrupt).toBe(false);
      expect((playerCompany(room.market!, a.playerId)!.state as unknown as Record<string, unknown>).zzNote).toBe(straddling());
    });
  });

  it('前の版で区切りの絵文字が化けた市場も開ける（その 1 文字だけ「〓」になる）。読んだあとは正しく保存し直す', async () => {
    const { a, marketId, stub } = await newMarket('化けた');
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const c = playerCompany(room.market!, a.playerId)!;
      (c.state as unknown as Record<string, unknown>).zzNote = straddling();
      room.dirtyCompanies.add(c.id);
      room.save();
      // 前の版の保存を再現する: 同じ中身を、ペアの途中で切った断片で書き直す（SQLite が片割れを化けさせる）
      const sql = room.ctx.storage.sql;
      const key = `cs:${c.id}:zzNote`;
      const text = JSON.stringify(straddling());
      const old: string[] = [];
      for (let i = 0; i < text.length; i += CHUNK) old.push(text.slice(i, i + CHUNK));
      room.ctx.storage.transactionSync(() => {
        sql.exec('DELETE FROM chunks WHERE key = ?', key);
        old.forEach((d, i) => sql.exec('INSERT INTO chunks (key, idx, data) VALUES (?, ?, ?)', key, i, d));
        sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', `blob:${key}`, JSON.stringify({ n: old.length, sum: checksum(text), length: text.length }));
      });
      const rows = sql.exec<{ data: string }>('SELECT data FROM chunks WHERE key = ? ORDER BY idx', key).toArray();
      // 化けている（前の版で開けなくなっていた形）
      expect(rows[0]!.data.endsWith(BAD)).toBe(true);
      expect(rows[1]!.data.startsWith(BAD)).toBe(true);
      expect(checksum(rows.map((r) => r.data).join(''))).not.toBe(checksum(text));
      room.load();
      expect(room.corrupt).toBe(false);
      // 化けた絵文字 1 文字だけが「〓」になり、ほかはそのまま
      const note = (playerCompany(room.market!, a.playerId)!.state as unknown as Record<string, unknown>).zzNote as string;
      expect(note).toBe(`${'a'.repeat(CHUNK - 2)}〓${'b'.repeat(200)}`);
      // 保存し直してある: 断片のチェックサムが合う
      const hdr = JSON.parse(sql.exec<{ v: string }>('SELECT v FROM kv WHERE k = ?', `blob:${key}`).toArray()[0]!.v) as { sum: string };
      const now = sql
        .exec<{ data: string }>('SELECT data FROM chunks WHERE key = ? ORDER BY idx', key)
        .toArray()
        .map((r) => r.data)
        .join('');
      expect(checksum(now)).toBe(hdr.sum);
      // もう一度読んでも同じ
      room.load();
      expect(room.corrupt).toBe(false);
    });
    // 市場の画面を開ける
    const v = await callJson<{ mine: { state: { money: number } } | null }>(`/api/v1/market/${marketId}`, { token: a.token });
    expect(v.status).toBe(200);
    expect(v.body.mine).not.toBeNull();
  });

  it('化けた跡のない食い違い（本当に壊れている）は、今までどおり開かない', async () => {
    const { a, stub } = await newMarket('本当に壊れた');
    await runInDurableObject(stub, async (x: MarketRoom) => {
      const room = x as unknown as Room;
      const c = playerCompany(room.market!, a.playerId)!;
      (c.state as unknown as Record<string, unknown>).zzNote = 'z'.repeat(5000);
      room.dirtyCompanies.add(c.id);
      room.save();
      room.ctx.storage.sql.exec("UPDATE chunks SET data = replace(data, 'zzz', 'zzy') WHERE key = ?", `cs:${c.id}:zzNote`);
      room.load();
      expect(room.corrupt).toBe(true);
    });
  });

  it('repairSplit: 片割れが 1 個ずつ・3 個ずつ化けた場合を直し、跡がなければ直さない。ルームのチェックポイントも同じ', () => {
    const text = JSON.stringify({ v: 1, seq: 1, savedAt: 0, note: 'x🔥y', rids: {} });
    const cut = text.indexOf('🔥') + 1;
    const want = `${text.slice(0, cut - 1)}〓${text.slice(cut + 1)}`;
    for (const n of [1, 3]) {
      const bad = [text.slice(0, cut - 1) + BAD.repeat(n), BAD.repeat(n) + text.slice(cut + 1)];
      expect(repairSplit(bad, text.length)).toBe(want);
    }
    expect(repairSplit([text.slice(0, 5), text.slice(5)], text.length)).toBeNull();
    // ルームのチェックポイント: 区切りで切らない。化けたものはチェックサムの段階では止めない（中身の形の検証へ進む）
    const enc = encodeCheckpoint({ v: 1, seq: 1, savedAt: 0, state: { schema: 0 } as never, rids: {} }, 7);
    expect(enc.chunks.join('').length).toBe(enc.length);
    const r = decodeCheckpoint([text.slice(0, cut - 1) + BAD.repeat(3), BAD.repeat(3) + text.slice(cut + 1)], checksum(text), text.length);
    expect(r.ok ? '' : r.error).not.toBe('チェックサムが一致しません');
    expect(r.ok ? '' : r.error).not.toMatch(/長さが一致しません/);
  });
});
