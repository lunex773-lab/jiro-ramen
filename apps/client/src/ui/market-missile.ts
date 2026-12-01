// 核ミサイルと核シェルター（じろ8。core の market-missile.ts・sim/missile.ts）: 共通市場の画面の「☢ 核」。
// 向かっている核ミサイルの警報、自分の店の核シェルター（2億円）、ライバル企業の店を選んで撃つ（5億円。その都道府県の店すべてが対象で、
// 自分の店も巻き込まれる）、最近の発射の記録。
import { PREFECTURES, shelterState, storeDisplayName, type GameState, type StrikeView } from '@jiro/core';
import { confirmDialog, h, yenStr } from './dom';
import { cardHead } from './kit';

export interface MissileOps {
  launch(companyId: string, storeId: string): Promise<void>;
  shelter(storeId: string): Promise<void>;
}

const SHELTER_LABEL = { none: 'なし', ready: '🛡 備えあり', active: '🛡 起動中' } as const;

export function missileCards(root: HTMLElement, v: StrikeView | undefined, s: GameState | null, cityCode: string | null, ops: MissileOps): HTMLElement[] {
  if (!v) return [h('section', { class: 'card wide' }, h('p', { class: 'note' }, '核ミサイルの様子を読み込めませんでした'))];
  const out: HTMLElement[] = [];
  // 警報
  if (v.incoming.length > 0) {
    out.push(
      h(
        'section',
        { class: 'card wide bad', 'data-strike-alerts': '' },
        h('h4', null, '☢ 核ミサイル警報'),
        v.incoming.map((a) =>
          h('p', { class: 'strike-alert' }, `${a.attackerName}が${a.prefName}に撃った核ミサイルが、${a.daysLeft <= 0 ? '次の営業日の営業中' : `あと${a.daysLeft}営業日（${a.day}日目）の営業中`}に ${a.stores.join('・')} に着弾します。シェルターのない店は${v.closeDays}営業日休業し、設備が壊れます。`),
        ),
      ),
    );
  }
  // 自分の店の核シェルター
  if (s) {
    out.push(
      h(
        'section',
        { class: 'card wide', 'data-shelters': '' },
        cardHead(`🛡 核シェルター（1店 ${yenStr(v.shelterPrice)}）`, `店ごとに備えます。核ミサイルを1発防ぎ、そのあと7日のあいだ起動したまま営業して（来客は変わりません）、なくなります。狙われる前から備えられます。`),
        s.company.stores.map((e) => {
          const st = shelterState(e, s.day);
          return h(
            'div',
            { class: 'kv', 'data-shelter': e.id },
            h('span', null, storeDisplayName(s, e)),
            st === 'none'
              ? h(
                  'button',
                  {
                    class: 'mini',
                    'data-shelter-buy': e.id,
                    disabled: s.money < v.shelterPrice,
                    onclick: async () => {
                      if (await confirmDialog(root, '核シェルター', `${storeDisplayName(s, e)}に核シェルターを備えます（${yenStr(v.shelterPrice)}）。核ミサイルを1発防ぎます。`, '備える')) await ops.shelter(e.id);
                    },
                  },
                  `備える ${yenStr(v.shelterPrice)}`,
                )
              : h('b', null, SHELTER_LABEL[st]),
          );
        }),
      ),
    );
  }
  // 撃つ
  const myPrefNames = (pref: string) => {
    if (!s) return [];
    return s.company.stores.filter((e) => (e.location ?? cityCode ?? '').slice(0, 2) === pref).map((e) => storeDisplayName(s, e));
  };
  const byCompany = new Map<string, StrikeView['targets']>();
  for (const t of v.targets) byCompany.set(t.companyId, [...(byCompany.get(t.companyId) ?? []), t]);
  out.push(
    h(
      'section',
      { class: 'card wide', 'data-missile-targets': '' },
      cardHead(
        `☢ 核ミサイルを撃つ（${yenStr(v.price)}）`,
        `ライバル企業の店を選ぶと、その店の都道府県にある店すべて（あなたの店も）が対象になります。それぞれの会社の${v.delayDays}営業日後の営業中に着弾し、相手には撃った会社の名前で知らせます。シェルターのない店は${v.closeDays}営業日休業し、設備が壊れます。営業中は撃てません（その日を送ってから）。`,
      ),
      !s ? h('p', { class: 'note' }, '市場で営業している会社だけが撃てます') : null,
      [...byCompany.entries()].map(([, list]) =>
        h(
          'div',
          { class: 'missile-company' },
          h('h4', null, `${list[0]!.companyName}${list[0]!.kind === 'ai' ? '（AI）' : ''}`),
          list.map((t) =>
            h(
              'div',
              { class: 'kv', 'data-missile-target': t.storeId },
              h('span', null, `${t.storeName}（${t.prefName || '場所不明'}）${t.shelter !== 'none' ? ` ${SHELTER_LABEL[t.shelter]}` : ''}`),
              s
                ? h(
                    'button',
                    {
                      class: 'mini danger',
                      'data-missile-launch': t.storeId,
                      disabled: s.money < v.price || !t.prefName,
                      onclick: async () => {
                        const mine = myPrefNames(t.pref);
                        const prefName = PREFECTURES[t.pref] ?? t.prefName;
                        const body = `${t.companyName}の${t.storeName}を狙って核ミサイルを撃ちます（${yenStr(v.price)}）。${prefName}の店すべてが対象です。${mine.length > 0 ? `⚠ あなたの店（${mine.join('・')}）も巻き込まれます。` : ''}元に戻せません。`;
                        if (await confirmDialog(root, '☢ 核ミサイルを撃つ', body, '撃つ', true)) await ops.launch(t.companyId, t.storeId);
                      },
                    },
                    '☢ 撃つ',
                  )
                : null,
            ),
          ),
        ),
      ),
    ),
  );
  // 最近の発射
  out.push(
    h(
      'section',
      { class: 'card wide', 'data-missile-news': '' },
      h('h4', null, '最近の発射'),
      v.news.length === 0
        ? h('p', { class: 'note' }, 'まだ核ミサイルは撃たれていません')
        : v.news.map((n) => h('div', { class: 'kv' }, h('span', null, `${new Date(n.launchedAt).toLocaleDateString('ja-JP')} ${n.attackerName}`), h('b', null, `${n.prefName}（${n.targetStoreName}を狙って）`))),
    ),
  );
  return out;
}
