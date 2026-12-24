// 緑色の魔人の工作（統合修正 v2.0 VIP-005・VIP-006）の設定値。市場の側（../sabotage.ts）と店の側（../sim/sabotage.ts）の両方が使う。
// オーナーの判断（2026-12-16）:
//   Q12 依頼者は伏せる（被害を受けた会社には「緑色の魔人による工作」と被害だけ。失敗しても伏せる）
//   Q14 成功率は 30%〜85%
//   頼む人が決めるのは額だけ（2026-12-25）。額に応じて L1 営業妨害 → L2 強盗 → L3 破壊 になり、同じ工作の中では額が大きいほど成功しやすい。
//   境目の額・成功率は、画面にもサーバーの返事にも出さない（本番の境目は D1 の secret_config に置く。ここの既定の額とは違う）
//   Q16 強盗で奪うのは直近に確定した営業日の売上（同じ日は二度奪えない）
//   Q17 奪った売上は依頼者の会社に入る
//   Q18 営業妨害: 来客 −30%・7 営業日・評判 −0.3
//   Q19 強盗のけが人: 店の従業員の 1/4〜1/2（最低 1 人）が 7 日療養（武器のけがと同じ）。治療費なし
//   Q20 破壊: 再建費 = 物件の初期費用＋その広さまでの改装費の合計。払うと 7 営業日の工事のあと再開。設備は全部壊れ、在庫は燃える
//   Q21 秘匿中の店は選べない。核シェルターは魔人には効かない
//   Q22 1 店につき実行待ちは 1 件まで。実行されたら 3 営業日はその店への依頼を受けない
//   Q23 失敗も狙われた会社に知らせる（依頼者は伏せる。料金は戻らない）
//   Q24 魔人は被害の店でだけ動く（営業中の店に現れ、ローブを脱いで自分で工作する）。あわせて知らせのカード

export type SabotageLevel = 1 | 2 | 3;
export const SABOTAGE_LEVELS: readonly SabotageLevel[] = [1, 2, 3];

export const SABOTAGE = {
  /** 工作が変わる境目の額（L1・L2・L3 が始まる額）の既定（開発・試験用。本番は D1 の値） */
  defaultFees: [1_000_000_000, 5_000_000_000, 30_000_000_000] as readonly number[],
  /** 1 回に払える額の上限 */
  maxFee: 500_000_000_000,
  /** L3 は、始まる額のこの倍で成功率がいちばん高くなる（L1・L2 は次の工作の始まる額で） */
  topMult: 10,
  /** 成功率: その工作の始まる額で minRate、次の工作の手前で maxRate（その間は額に比例） */
  minRate: 0.3,
  maxRate: 0.85,
  /** 実行されたあと、その店への依頼を受けない営業日の数 */
  cooldownDays: 3,
  /** 営業時間の中で魔人が現れる割合の範囲 */
  atFrom: 0.2,
  atTo: 0.7,
  /** L1 営業妨害 */
  harass: { mult: 0.7, days: 7, reputation: 0.3 },
  /** L2 強盗: けが人の割合（従業員の数に掛ける）と療養の日数 */
  rob: { injuredMin: 0.25, injuredMax: 0.5, injuryDays: 7 },
  /** L3 破壊: 再建の工事の営業日の数・再建費の下限（1 店目の小さな店は改装費が 0 円なので） */
  wreck: { rebuildDays: 7, minCost: 500_000, conditionAfter: 5 },
  /** 再建を待つ間の休業の日数（払うまで工事が始まらない） */
  wreckHold: 9_999,
  /** 依頼した会社ごとに残す記録の数・実行待ちの全体の上限 */
  keepHistory: 30,
  maxPending: 400,
  /** 強盗で奪った日の記録（店ごと） */
  keepRobbed: 10,
  /** 強盗で奪う日を探す、確定した営業日の数（売上のある、まだ奪っていない一番新しい日） */
  lootLookback: 7,
  /** 店の中の演出（秒。s.t）: 歩く速さ・逃げる速さ・ローブを脱ぐ・正体を見せる・工作・消える */
  fx: {
    walkSpeed: 1.3,
    runSpeed: 2.6,
    /** 入ってくるのにかける時間の上限（道が長い店は速く歩く） */
    maxInSec: 9,
    disrobeSec: 1.3,
    revealSec: 1.2,
    /** 工作をしている時間（内容ごと） */
    actSec: { 1: 5, 2: 3.2, 3: 5 } as Readonly<Record<SabotageLevel, number>>,
    /** 失敗: 追い返されてから消えるまで */
    failSec: 2.4,
    fadeSec: 1.0,
    /** 店舗破壊: 工作のあと、その日の営業を終えるまで */
    wreckEndSec: 9,
  },
} as const;

/** 魔人の言葉（店の中。吹き出し） */
export const DEMON_LINES = {
  reveal: 'フハハハハ……！',
  harass: ['この店のスープは残り物の使い回しだぞ〜！', '厨房でネズミを見たってよ〜！', 'ここのラーメンを食うと腹をこわすぞ〜！'],
  rob: ['金を出せぇっ！', '売上はいただいていくぜ！'],
  wreck: ['ぶっ壊してやる！', 'ガハハハ！ 跡形もなくしてやる！'],
  fail: ['な、なにぃっ！？', 'お、覚えてろ……！'],
} as const;

export const SABOTAGE_INFO: Readonly<Record<SabotageLevel, { name: string; icon: string; brief: string }>> = {
  1: { name: '営業妨害', icon: '🌫', brief: `店に現れて客を脅し、悪い噂を広める。${SABOTAGE.harass.days}営業日のあいだ来客 −${Math.round((1 - SABOTAGE.harass.mult) * 100)}%・評判 −${SABOTAGE.harass.reputation}` },
  2: { name: '強盗', icon: '💰', brief: `店に押し入り、直近に確定した1日の売上を奪う（依頼者の会社に入る）。従業員の1/4〜1/2がけがで${SABOTAGE.rob.injuryDays}日休む` },
  3: { name: '店舗破壊', icon: '💥', brief: `建物を壊す。再建費を払うまで営業できず、払うと${SABOTAGE.wreck.rebuildDays}営業日の工事。設備は壊れ、在庫は燃える` },
};

/** 額に応じた段（境目の額は小さい順。1 つ目に足りなければ 0） */
export function feeLevel(fee: number, fees: readonly number[]): number {
  let lv = 0;
  for (const x of fees) if (fee >= x) lv++;
  return lv;
}

/** 払った額の成功率（足りない額は 0） */
export function sabotageRate(fee: number, fees: readonly number[] = SABOTAGE.defaultFees): number {
  const lv = feeLevel(fee, fees);
  if (lv === 0) return 0;
  const lo = fees[lv - 1]!;
  const hi = fees[lv] ?? lo * SABOTAGE.topMult;
  const k = Math.max(0, Math.min(1, (fee - lo) / (hi - lo)));
  return SABOTAGE.minRate + (SABOTAGE.maxRate - SABOTAGE.minRate) * k;
}
