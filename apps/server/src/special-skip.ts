// 特例: 2026-12-30 の朝 7 時 30 分（日本時間）から、2 つの市場を無人で 3000 日先へ進める（オーナーの指示 2026-12-30。この 1 回だけ。済んだら消す）。
// 進め方は core の market-skip.ts、市場ごとの処理は market.ts の skip。ここは時刻と市場を決めて起こすだけ。
// 定時の処理は 7:00〜9:50 の 10 分ごとに来る: 7:30 より前は何もしない。市場は 1 度だけ始め、途中で止まっていれば（無料枠の上限など）続きを進める。

import { jstDateKey, jstMidnight } from '@jiro/core';
import type { Env } from './env';
import { log } from './util';

export const SPECIAL_SKIP = {
  /** wrangler.jsonc の triggers と同じ文字列（UTC） */
  cron: '*/10 22,23,0 * * *',
  /** この日（日本時間）だけ動く */
  date: '2026-12-30',
  /** その日の 0 時から、始める時刻まで（7:30） */
  fromMs: 7.5 * 3_600_000,
  id: '2026-12-30',
  days: 3000,
  /** 受験生・Earth114514 */
  marketIds: ['d731c40d-578c-4163-8d45-d5fced391f81', '6a2059e7-c4c2-4363-b567-2222a7560617'],
};
/** 定時の処理がほんの少し早く来ても、7:30 の回で始める */
const EARLY_MS = 60_000;

export async function runSpecialSkip(env: Env, now: number, cfg: Omit<typeof SPECIAL_SKIP, 'cron'> = SPECIAL_SKIP): Promise<void> {
  if (jstDateKey(now) !== cfg.date || now + EARLY_MS < jstMidnight(cfg.date) + cfg.fromMs) return;
  // 片方が失敗しても、もう片方は進める
  await Promise.all(
    cfg.marketIds.map(async (marketId) => {
      try {
        const res = await env.MARKETS.get(env.MARKETS.idFromName(marketId)).fetch('https://market/internal/skip', { method: 'POST', body: JSON.stringify({ id: cfg.id, days: cfg.days }) });
        log(res.ok ? 'info' : 'error', 'special_skip', { marketId, status: res.status, body: (await res.text()).slice(0, 300) });
      } catch (e) {
        log('error', 'special_skip_failed', { marketId, error: String(e) });
      }
    }),
  );
}
