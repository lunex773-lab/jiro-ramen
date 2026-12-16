// 緑色の魔人による工作の知らせのカード（統合修正 v2.0 VIP-006）。被害を受けた店の会社だけに出す（依頼者の名前は出さない）。
//   成功: 何をされたか（来客の減少・奪われた額とけが人・壊された店と再建費）。失敗: 追い返した（被害はない）
//   見たカードは状態に印をつけ（セーブ・日の確定でほかの端末にも届く）、この端末にも覚えて、二度出さない（店の中の演出が終わってから出す）
import { SABOTAGE, SABOTAGE_INFO, type SabotageCard } from '@jiro/core';
import { h, yenStr } from './dom';
import { demonPortrait } from './demon-portrait';

const SEEN_KEY = 'jiro.sabotageSeen';
const KEEP = 80;

function readSeen(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** 見たカードか（scope = 市場の id か 'local'） */
export function sabotageSeen(scope: string, c: SabotageCard): boolean {
  return readSeen().includes(`${scope}:${c.id}:${c.storeId}`);
}

export function markSabotageSeen(scope: string, c: SabotageCard): void {
  try {
    const list = readSeen().filter((x) => x !== `${scope}:${c.id}:${c.storeId}`);
    list.push(`${scope}:${c.id}:${c.storeId}`);
    localStorage.setItem(SEEN_KEY, JSON.stringify(list.slice(-KEEP)));
  } catch {
    // 保存できない端末（プライベートモードなど）: 今の表示だけ
  }
}

/** カードの本文（被害の中身） */
export function sabotageLines(c: SabotageCard): string[] {
  const info = SABOTAGE_INFO[c.level];
  if (!c.success) return [`${c.storeName}に「${info.name}」を仕掛けてきましたが、追い返しました。`, '被害はありませんでした。'];
  if (c.level === 1) {
    const until = c.harassUntil !== undefined ? `${c.harassUntil}日目まで` : `${SABOTAGE.harass.days}営業日のあいだ`;
    return [`${c.storeName}に現れて客を脅し、悪い噂を広めました。`, `${until}来客が ${Math.round((1 - SABOTAGE.harass.mult) * 100)}% 減り、評判が ${SABOTAGE.harass.reputation} 下がりました。`];
  }
  if (c.level === 2) {
    const lines = [`${c.storeName}に押し入り、売上を奪っていきました。`];
    lines.push(c.robbed && c.robbed > 0 ? `奪われた額: ${yenStr(c.robbed)}` : '奪われたお金はありませんでした。');
    if (c.injured && c.injured > 0) lines.push(`従業員 ${c.injured}人 がけがをしました（${SABOTAGE.rob.injuryDays}日休みます）。`);
    return lines;
  }
  return [
    `${c.storeName}を打ち壊していきました。設備は壊れ、在庫は燃えました。`,
    `再建費 ${yenStr(c.rebuild ?? 0)} を払うまで営業できません。払うと ${SABOTAGE.wreck.rebuildDays}営業日の工事のあと再開します（会社のタブの店の詳細から払えます）。`,
  ];
}

/** 知らせのカードを出す（閉じると onClose） */
export function sabotageCardEl(c: SabotageCard, opts: { onClose: () => void; onCompany?: () => void }): HTMLElement {
  const info = SABOTAGE_INFO[c.level];
  const close = () => {
    el.remove();
    opts.onClose();
  };
  const el = h(
    'div',
    { class: 'modal-overlay sab-card-overlay', 'data-sab-card': c.id, 'data-sab-card-success': c.success ? '1' : '0' },
    h(
      'div',
      { class: `modal sab-card ${c.success ? 'hit' : 'miss'}`, role: 'alertdialog', 'aria-label': '緑色の魔人による工作' },
      h('button', { class: 'sab-card-x', 'aria-label': '閉じる', 'data-sab-card-close': '', onclick: close }, '✕'),
      h(
        'div',
        { class: 'sab-card-head' },
        h('div', { class: 'sab-card-face' }, demonPortrait({ hood: false, size: 92, mood: c.success ? 'grin' : 'sulk' })),
        h(
          'div',
          { class: 'sab-card-title' },
          h('small', null, `${c.day}日目`),
          h('h3', null, '👹 緑色の魔人による工作'),
          h('span', { class: `sab-card-kind lv${c.level}` }, `${info.icon} ${info.name}${c.success ? '' : '（失敗）'}`),
        ),
      ),
      h('div', { class: 'sab-card-body' }, sabotageLines(c).map((t) => h('p', null, t))),
      h(
        'div',
        { class: 'sab-card-actions' },
        c.success && c.level === 3 && opts.onCompany
          ? h(
              'button',
              {
                class: 'btn primary',
                'data-sab-card-company': '',
                onclick: () => {
                  close();
                  opts.onCompany?.();
                },
              },
              '会社のタブで再建する',
            )
          : null,
        h('button', { class: 'btn', onclick: close }, '閉じる'),
      ),
    ),
  );
  return el;
}
