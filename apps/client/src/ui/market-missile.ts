// 核ミサイルの知らせ（じろ8。地下の計画 2026-12-01 でオーナーの判断により変えた）: 市場の画面の「☢ 核」欄は廃止し、
// 誰かが撃ったら市場の画面の上の目立つ所に「○○亭が東京都に核ミサイルを発射」と撃った会社の名前で知らせる。
// 自分の店に向かっているものは警報として出す。核ミサイルは地下の闇取引所で買い、地上の保管庫から撃つ。
// 核シェルターは経営メニューの「会社」で備える
import type { StrikeView } from '@jiro/core';
import { h } from './dom';

/** 最近の発射の知らせを出す期間（これより古いものは出さない） */
const NEWS_MS = 7 * 86_400_000;

export function strikeBanner(v: StrikeView | undefined, now: number): HTMLElement | null {
  if (!v) return null;
  const news = v.news.filter((x) => now - x.launchedAt <= NEWS_MS).slice(0, 3);
  if (news.length === 0 && v.incoming.length === 0) return null;
  return h(
    'section',
    { class: 'strike-banner', 'data-strike-banner': '', role: 'alert' },
    news.length > 0
      ? h(
          'div',
          { 'data-missile-news': '' },
          news.map((x) => h('p', { class: 'strike-news' }, `☢ ${x.attackerName}が${x.prefName}に核ミサイルを発射しました（${x.prefName}に店がある会社すべてに、各社の${v.delayDays}営業日後に着弾）`)),
        )
      : null,
    v.incoming.length > 0
      ? h(
          'div',
          { 'data-strike-alerts': '' },
          v.incoming.map((a) =>
            h(
              'p',
              { class: 'strike-alert' },
              `⚠ ${a.attackerName}が${a.prefName}に撃った核ミサイルが、${a.daysLeft <= 0 ? '次の営業日の営業中' : `あと${a.daysLeft}営業日（${a.day}日目）の営業中`}に あなたの ${a.stores.join('・')} に着弾します。シェルター（経営メニューの「会社」）のない店は${v.closeDays}営業日休業し、設備が壊れます。`,
            ),
          ),
        )
      : null,
  );
}

/** 地下のスロットのジャックポットの知らせ（オーナーの指示 2026-12-02: 地上の市場の画面にも。最近 3 件）。
 *  統合カジノ G3（2026-12-11）: MEGA WIN（¥10億〜）・JACKPOT（¥100億〜）も残す。地下 2 階の台は「特別な台」とぼかす（隠しエレベーターは秘密） */
export function jackpotBanner(list: { name: string; yen: number; at: number; k?: 'jp' | 'mega' | 'jackpot'; game?: string; lv?: 1 | 2 }[] | undefined, now: number): HTMLElement | null {
  const items = (list ?? []).filter((x) => now - x.at <= NEWS_MS).slice(0, 3);
  if (items.length === 0) return null;
  const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
  return h(
    'section',
    { class: 'jp-banner', 'data-jackpot-banner': '' },
    items.map((x) => {
      if (x.k !== 'mega' && x.k !== 'jackpot') return h('p', null, `🎰 ${x.lv === 2 ? '地下の特別な台' : '地下のスロット'}で ${x.name} が JACKPOT ${yen(x.yen)} を当てました！`);
      const where = x.lv === 2 ? `地下の特別な台${x.game ? `（${x.game}）` : ''}` : `地下の${x.game ?? 'カジノ'}`;
      return h('p', { class: `jp-${x.k}`, 'data-jackpot-kind': x.k }, `${x.k === 'jackpot' ? '👑' : '💰'} ${where}で ${x.name} が ${x.k === 'jackpot' ? 'JACKPOT' : 'MEGA WIN'} ${yen(x.yen)} を獲得しました！`);
    }),
  );
}
