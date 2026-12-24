// 公開しない設定（D1 の secret_config）: 探偵・魔人の仕事が変わる境目の額（オーナーの判断 2026-12-25: 境目は隠す）
import { INTEL, SABOTAGE } from '@jiro/core';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrations } from '../src/schema';
import { DEFAULT_NPC_FEES, NPC_FEES_KEY, NpcFeeReader, parseNpcFees } from '../src/secret-config';

const put = (v: string) => env.DB.prepare('INSERT OR REPLACE INTO secret_config (k, v, updated_at) VALUES (?, ?, 0)').bind(NPC_FEES_KEY, v).run();
const T0 = 1_800_000_000_000;

describe('境目の額の設定', () => {
  beforeAll(() => applyMigrations(env.DB));
  afterEach(async () => void (await env.DB.prepare('DELETE FROM secret_config').run()));

  it('行がなければ既定の額、あればその額を使う。10 分は読み直さない', async () => {
    const r = new NpcFeeReader(env.DB);
    expect(await r.read(T0)).toEqual(DEFAULT_NPC_FEES);
    const own = { intel: [1_000, 2_000, 3_000, 4_000], sabotage: [10_000, 20_000, 30_000] };
    await put(JSON.stringify(own));
    expect(await r.read(T0 + 9 * 60_000)).toEqual(DEFAULT_NPC_FEES);
    expect(await r.read(T0 + 11 * 60_000)).toEqual(own);
    expect(await new NpcFeeReader(env.DB).read(T0)).toEqual(own);
  });

  it('形の違う設定は投げる（既定の額で黙って引き受けない）', async () => {
    const intel = [...INTEL.defaultFees];
    const sabotage = [...SABOTAGE.defaultFees];
    expect(parseNpcFees(JSON.stringify({ intel, sabotage }))).toEqual({ intel, sabotage });
    const bad = [
      '',
      'x',
      '{}',
      { intel },
      { intel: intel.slice(1), sabotage },
      { intel: [2, 1, 3, 4], sabotage },
      { intel: [1, 1, 3, 4], sabotage },
      { intel: [0, 1, 2, 3], sabotage },
      { intel: [1, 2, 3, 4.5], sabotage },
      { intel: [1, 2, 3, INTEL.maxFee + 1], sabotage },
      { intel, sabotage: [1, 2, SABOTAGE.maxFee + 1] },
      { intel, sabotage: ['1', 2, 3] },
    ];
    for (const b of bad) expect(() => parseNpcFees(typeof b === 'string' ? b : JSON.stringify(b)), JSON.stringify(b)).toThrow();
    await put('{"intel":[1]}');
    await expect(new NpcFeeReader(env.DB).read(T0)).rejects.toThrow();
  });
});
