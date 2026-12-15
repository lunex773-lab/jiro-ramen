// VIP HIGH ROLLER の専用の台・専属ディーラー・ラウンジ（統合カジノ G9 2026-12-15。docs/GRAND_CASINO_PLAN.md 17 章）。
// オーナーの決定: 台は BJ・ルーレット（最低 ¥1億）とポーカー（ブラインド ¥5,000万/1億）。決まり・確率は地下 2 階と同じ。
// 専属ディーラーは名前つきで、座ると会社名で挨拶・大きく勝つと拍手（決まりは変えない。だれでも座れる）。
// ラウンジはソファに座ってくつろぎ、ウェイターが無料のシャンパンを運ぶ（お金は動かない）。

import type { Vec2 } from '../types';
import { UG_MAP, ugAreaAt, type UgTableDef } from './map';

/** 専属ディーラーの決まり（オーナーに聞かずに決めた値。変えられる） */
export const VIP_HOST = {
  /** 大きな勝ち: 1 回の勝負の純粋な勝ち（戻った額 − 賭けた額）が台の最低額（ポーカーは大きい方のブラインド）のこの倍以上で拍手 */
  clapMul: 5,
  /** 挨拶・拍手の吹き出しを出す秒数 */
  lineSec: 5,
} as const;

/** VIP の部屋の台か */
export function ugIsVipTable(t: Pick<UgTableDef, 'pos'> | undefined): boolean {
  return !!t && ugAreaAt(t.pos) === 'vip';
}

/** 台の 1 単位（最低の賭け金。ポーカーは大きい方のブラインド） */
export function vipTableUnit(t: Pick<UgTableDef, 'minBet' | 'blinds'>): number {
  return t.minBet ?? t.blinds?.[1] ?? 0;
}

/** 勝負の結果へのディーラーの反応: clap = 大きな勝ち（拍手）、nod = 勝ち（うなずく）、null = 何もしない */
export function vipCheer(t: Pick<UgTableDef, 'minBet' | 'blinds'>, net: number): 'clap' | 'nod' | null {
  const unit = vipTableUnit(t);
  if (unit > 0 && net >= unit * VIP_HOST.clapMul) return 'clap';
  return net > 0 ? 'nod' : null;
}

export type VipLineKind = 'greet' | 'clap' | 'bye';

/** ディーラーごとの言い回し（決まった 3 人。名前で選ぶ。ほかは標準） */
const LINES: Record<string, Record<VipLineKind, readonly string[]>> = {
  エレナ: {
    greet: ['{n}様、ようこそいらっしゃいました。今宵のお相手を務めます、エレナでございます。', '{n}様、お待ちしておりました。どうぞごゆっくり。'],
    clap: ['お見事です、{n}様！', '{n}様、素晴らしい勝負でございました。'],
    bye: ['{n}様、ありがとうございました。またのお越しを。'],
  },
  ルカ: {
    greet: ['{n}様、ようこそ。ルカがお相手いたします。', '{n}様、ボンソワール。今夜もよい玉が回りますように。'],
    clap: ['ブラボー、{n}様！', 'おめでとうございます、{n}様。見事な読みです。'],
    bye: ['{n}様、ありがとうございました。またお待ちしております。'],
  },
  ヴィクター: {
    greet: ['{n}様、ようこそ。ディーラーのヴィクターです。よい手が入りますように。', '{n}様、お席へどうぞ。今夜の卓をお楽しみください。'],
    clap: ['見事な一手です、{n}様。', 'おめでとうございます、{n}様。大きなポットでした。'],
    bye: ['{n}様、ありがとうございました。またの勝負を。'],
  },
};
const DEFAULT_LINES: Record<VipLineKind, readonly string[]> = {
  greet: ['{n}様、ようこそいらっしゃいました。'],
  clap: ['おめでとうございます、{n}様！'],
  bye: ['{n}様、ありがとうございました。'],
};

/** 専属ディーラーのせりふ（name は会社名。seed で言い回しを選ぶ） */
export function vipHostLine(host: string, kind: VipLineKind, name: string, seed = 0): string {
  const list = (LINES[host] ?? DEFAULT_LINES)[kind];
  const s = list[Math.abs(Math.floor(seed)) % list.length]!;
  return s.replace('{n}', name);
}

/** その位置がラウンジのどの席か（座っている人の位置。なければ -1） */
export function ugLoungeSeatAt(p: Vec2): number {
  return UG_MAP.vip.lounge.findIndex((s) => Math.abs(s.x - p.x) < 0.05 && Math.abs(s.z - p.z) < 0.05);
}

/** ラウンジの席に座れる所まで近づいているか（立つ所から 2.2m 以内。サーバーは少し甘く見る） */
export function ugLoungeNear(seat: number, p: Vec2, slack = 0): boolean {
  const s = UG_MAP.vip.lounge[seat];
  if (!s) return false;
  return Math.hypot(s.stand.x - p.x, s.stand.z - p.z) <= 2.2 + slack || Math.hypot(s.x - p.x, s.z - p.z) <= 2.2 + slack;
}
