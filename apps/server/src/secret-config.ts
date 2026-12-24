// 公開しない設定（D1 の secret_config）。探偵・緑色の魔人の仕事が変わる境目の額（オーナーの判断 2026-12-25: 境目は隠す）。
// このリポジトリは公開なので、本番の値はプログラムにも変更履歴にも書かない。行がなければ core の既定の額を使う（開発・試験）。
// 市場の DO が依頼のときだけ読み、DO の中に TTL のあいだ覚えておく（D1 の読み取りは 1 市場あたり 10 分に 1 回まで）。
import { INTEL, SABOTAGE } from '@jiro/core';
import { isObj, safeJsonParse } from './util';

export interface NpcFees {
  /** 探偵: LEVEL 1〜4 が始まる額 */
  intel: readonly number[];
  /** 魔人: 営業妨害・強盗・店舗破壊が始まる額 */
  sabotage: readonly number[];
}

export const NPC_FEES_KEY = 'npc_fees';
const TTL_MS = 10 * 60_000;

export const DEFAULT_NPC_FEES: NpcFees = { intel: INTEL.defaultFees, sabotage: SABOTAGE.defaultFees };

/** 小さい順の正の整数が n 個で、上限を超えない（だめなら null） */
function feeList(v: unknown, n: number, max: number): number[] | null {
  if (!Array.isArray(v) || v.length !== n) return null;
  const a = v as unknown[];
  return a.every((x, i) => typeof x === 'number' && Number.isInteger(x) && x > (i === 0 ? 0 : (a[i - 1] as number)) && x <= max) ? (a as number[]) : null;
}

/** 設定の文字を読む。形が違えば投げる（既定の額で黙って引き受けない） */
export function parseNpcFees(text: string): NpcFees {
  const o = safeJsonParse(text);
  const intel = isObj(o) ? feeList(o.intel, INTEL.defaultFees.length, INTEL.maxFee) : null;
  const sabotage = isObj(o) ? feeList(o.sabotage, SABOTAGE.defaultFees.length, SABOTAGE.maxFee) : null;
  if (!intel || !sabotage) throw new Error('secret_config npc_fees の形が不正です');
  return { intel, sabotage };
}

/** 境目の額を読む役（DO ごとに 1 つ） */
export class NpcFeeReader {
  private got: { at: number; fees: NpcFees } | null = null;

  constructor(private db: D1Database) {}

  async read(now: number): Promise<NpcFees> {
    if (this.got && now - this.got.at < TTL_MS && now >= this.got.at) return this.got.fees;
    const row = await this.db.prepare('SELECT v FROM secret_config WHERE k = ?').bind(NPC_FEES_KEY).first<{ v: string }>();
    const fees = row ? parseNpcFees(row.v) : DEFAULT_NPC_FEES;
    this.got = { at: now, fees };
    return fees;
  }
}
