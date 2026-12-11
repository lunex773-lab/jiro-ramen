// 統合カジノ G3（2026-12-11。設計書 12 章・計画 docs/GRAND_CASINO_PLAN.md）: 大当たりの通知。
//
// ■ 決まり（オーナーの回答 Q13 と 2026-12-11 の指示）
//   ・1 回の純粋な勝ち（戻った額 − 賭けた額）で判定する。1 回 = ブラックジャック・チンチロは 1 勝負、ポーカーは 1 手、麻雀は 1 対局
//   ・地下 1 階のゲームは ¥1億 以上、地下 2 階（高級カジノ・VIP）のゲームは ¥10億 以上で通知する
//   ・ランク: BIG WIN ¥1億〜・MEGA WIN ¥10億〜・JACKPOT ¥100億〜（演出の大きさが変わる）
//   ・スロットのジャックポット（JP）は金額にかかわらず別枠で必ず通知する（今までどおり「JIRO JACKPOT」）
//   ・地下にいる全員へ一度だけ（イベント ID で重ねない）。MEGA WIN 以上と JP は地上の市場の画面にも残す
//   ・最近の 20 件を地下のサーバーに残し、☰ メニューと大型モニターに出す
//   ・スロットの座ってから立つまでの収支は通知しない（スロットは JP で知らせる）

import type { UgGame, UgLevel } from './map';

export type BigWinRank = 'big' | 'mega' | 'jackpot';
/** 通知の種類（ランク、またはスロットのジャックポット） */
export type BigWinKind = BigWinRank | 'jp';

export const BIGWIN = {
  /** ランク（大きい順） */
  ranks: [
    { id: 'jackpot', min: 10_000_000_000, label: 'JACKPOT' },
    { id: 'mega', min: 1_000_000_000, label: 'MEGA WIN' },
    { id: 'big', min: 100_000_000, label: 'BIG WIN' },
  ] as const satisfies readonly { id: BigWinRank; min: number; label: string }[],
  /** 通知する最低の勝ち（階ごと） */
  floorMin: { 1: 100_000_000, 2: 1_000_000_000 } as Record<UgLevel, number>,
  /** 地上の市場の画面にも残す最低の勝ち（MEGA WIN 以上。JP はいつも） */
  marketMin: 1_000_000_000,
  /** 地下のサーバーに残す件数 */
  keep: 20,
  /** 入ったときに送る件数（大型モニター用） */
  welcome: 5,
} as const;

/** 通知の見出し */
export const BIGWIN_LABEL: Record<BigWinKind, string> = { big: 'BIG WIN', mega: 'MEGA WIN', jackpot: 'JACKPOT', jp: 'JIRO JACKPOT' };

/** 1 件の大当たり（地下のサーバーが `bw` に最近の 20 件を残す） */
export interface BigWin {
  /** イベント ID（台・勝負・人で決まる。同じ ID は一度だけ） */
  id: string;
  k: BigWinKind;
  pid: string;
  /** 会社名 */
  name: string;
  game: UgGame;
  /** 台の ID（名前は端末が地図から出す） */
  tb: string;
  /** 純粋な勝ち（円）。JP は当たった額 */
  yen: number;
  /** 台のある階 */
  lv: UgLevel;
  at: number;
}

/** 金額のランク（BIG WIN に届かなければ null） */
export function bigWinRank(yen: number): BigWinRank | null {
  for (const r of BIGWIN.ranks) if (yen >= r.min) return r.id;
  return null;
}

/** この階のゲームのこの勝ちを通知するか（するならランク） */
export function bigWinFor(level: UgLevel, net: number, game: UgGame): BigWinRank | null {
  if (game === 'slot') return null;
  if (!Number.isFinite(net) || net < BIGWIN.floorMin[level]) return null;
  return bigWinRank(net);
}

/** 地上の市場の画面にも残すか */
export function bigWinToMarket(w: Pick<BigWin, 'k' | 'yen'>): boolean {
  return w.k === 'jp' || w.yen >= BIGWIN.marketMin;
}

/** 記録に足す（新しい順・最大 20 件）。同じ ID がもうあれば足さない（false） */
export function bigWinPush(list: BigWin[], w: BigWin): boolean {
  if (list.some((x) => x.id === w.id)) return false;
  list.unshift(w);
  list.sort((a, b) => b.at - a.at);
  list.length = Math.min(list.length, BIGWIN.keep);
  return true;
}

/** 読み込んだ記録を整える（壊れた行は捨てる） */
export function bigWinList(v: unknown): BigWin[] {
  if (!Array.isArray(v)) return [];
  const kinds: readonly string[] = ['big', 'mega', 'jackpot', 'jp'];
  return v
    .filter((x): x is BigWin => !!x && typeof x === 'object' && typeof x.id === 'string' && kinds.includes(x.k) && typeof x.name === 'string' && typeof x.yen === 'number' && typeof x.at === 'number')
    .slice(0, BIGWIN.keep);
}

/** 円を「1.2億」「35億」「1,200万」の短い形に（モニター・告知の小さな文字） */
export function yenShort(yen: number): string {
  const v = Math.floor(Math.abs(yen));
  if (v >= 100_000_000) {
    const oku = v / 100_000_000;
    const s = oku >= 100 ? Math.floor(oku).toLocaleString('ja-JP') : (Math.floor(oku * 10) / 10).toLocaleString('ja-JP');
    return `${s}億`;
  }
  if (v >= 10_000) return `${Math.floor(v / 10_000).toLocaleString('ja-JP')}万`;
  return v.toLocaleString('ja-JP');
}
