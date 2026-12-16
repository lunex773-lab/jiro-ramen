// 核ミサイルの知らせ（じろ8。地下の計画 2026-12-01 でオーナーの判断により変えた）: 市場の画面の「☢ 核」欄は廃止し、
// 誰かが撃ったら市場の画面の上の目立つ所に「○○亭が東京都に核ミサイルを発射」と撃った会社の名前で知らせる。
// 自分の店に向かっているものは警報として出す。核ミサイルは地下の闇取引所で買い、地上の保管庫から撃つ。
// 核シェルターは経営メニューの「会社」で備える。
// 統合修正 v2.0 WAR-002/003: 兵器の名前（弾道ミサイルZ・核ミサイル超）・撃った会社・地域・日時を出す
import { strikeWeaponName, type StrikeView } from '@jiro/core';
import { h } from './dom';

/** 最近の発射の知らせを出す期間（これより古いものは出さない） */
const NEWS_MS = 7 * 86_400_000;

/**
 * ✕で閉じた発射の知らせ（この端末だけ。オーナーの判断 2026-12-16）。着弾が済んだ知らせはサーバーが送らない。
 * 保存できない端末（プライベートの窓など）では、閉じたのはその画面の間だけ
 */
const HIDDEN_KEY = 'jiro.strikeNewsHidden';
const hiddenMem = new Set<string>();
const newsKey = (x: { id: string; launchedAt: number }) => `${x.id}@${x.launchedAt}`;
/** 撃った日時（端末の時刻で「12/16 21:05」） */
function whenStr(at: number): string {
  const d = new Date(at);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function hiddenNews(): Set<string> {
  const out = new Set(hiddenMem);
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(list)) for (const k of list) if (typeof k === 'string') out.add(k);
  } catch {
    // 読めなくても、画面の間だけ閉じたものは覚えている
  }
  return out;
}
function hideNews(key: string): void {
  hiddenMem.add(key);
  try {
    const list = [...hiddenNews()].slice(-40);
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(list));
  } catch {
    // 保存できなくても閉じる
  }
}

export function strikeBanner(v: StrikeView | undefined, now: number): HTMLElement | null {
  if (!v) return null;
  const hidden = hiddenNews();
  const news = v.news.filter((x) => now - x.launchedAt <= NEWS_MS && !hidden.has(newsKey(x))).slice(0, 3);
  if (news.length === 0 && v.incoming.length === 0) return null;
  const banner: HTMLElement = h(
    'section',
    { class: 'strike-banner', 'data-strike-banner': '', role: 'alert' },
    news.length > 0
      ? h(
          'div',
          { 'data-missile-news': '' },
          news.map((x) => {
            const row: HTMLElement = h(
              'p',
              { class: 'strike-news', 'data-strike-news': x.id },
              h(
                'span',
                null,
                `${x.weapon === 'super' ? '☢' : '🚀'} ${x.attackerName}が${x.prefName}に${strikeWeaponName(x.weapon)}を発射しました（${whenStr(x.launchedAt)}。${x.prefName}に店がある会社すべて${x.targets !== undefined ? `〔${x.targets}社〕` : ''}に、各社の${v.delayDays}営業日後に着弾）`,
              ),
              h(
                'button',
                {
                  class: 'strike-close',
                  'data-strike-close': x.id,
                  'aria-label': 'この知らせを閉じる',
                  title: '閉じる',
                  onclick: () => {
                    hideNews(newsKey(x));
                    const box = row.parentElement;
                    row.remove();
                    if (box && box.childElementCount === 0) box.remove();
                    if (banner.childElementCount === 0) banner.remove();
                  },
                },
                '✕',
              ),
            );
            return row;
          }),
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
              `⚠ ${a.attackerName}が${a.prefName}に撃った${strikeWeaponName(a.weapon)}が、${a.daysLeft <= 0 ? '次の営業日の営業中' : `あと${a.daysLeft}営業日（${a.day}日目）の営業中`}に あなたの ${a.stores.join('・')} に着弾します。${
                a.weapon === 'super'
                  ? `シェルターでは防げません（シェルターのある店は休業と壊れる設備が半分）。シェルターのない店は${v.closeDays}営業日休業し、設備が壊れます。`
                  : `シェルター（経営メニューの「会社」）のない店は${v.closeDays}営業日休業し、設備が壊れます。`
              }`,
            ),
          ),
        )
      : null,
  );
  return banner;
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
