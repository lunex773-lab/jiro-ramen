// 月間ラーメン大賞（じろ8。core の contest.ts）: 共通市場の画面の「🏆 大賞」。
// 1〜24日は出品（メニュー・値段・おすすめのコール・ひとこと。1社1杯）、25日〜月末は投票（1人1票・自分には入れられない）。
// 翌月1日に発表し、大賞の会社はその月の間 全店の来客 +5%。
import { CALL_KEYS, CALLS, callToShort, isUnlocked, MENU, type CallLevels, type ContestEntry, type ContestView, type GameState } from '@jiro/core';
import { h, yenStr } from './dom';
import { cardHead } from './kit';

export interface ContestOps {
  enter(menuId: string, call: CallLevels, comment: string): Promise<void>;
  vote(companyId: string): Promise<void>;
}

const monthLabel = (m: string) => `${Number(m.slice(0, 4))}年${Number(m.slice(5, 7))}月`;

function entryRow(e: ContestEntry, extra: (HTMLElement | string | null)[] = []): HTMLElement {
  return h(
    'div',
    { class: 'trow contest-entry', 'data-contest-entry': e.companyId },
    h(
      'div',
      { class: 'tname' },
      h('span', null, `${e.companyName}${e.ai ? '（AI）' : ''}`),
      h('small', null, `${MENU[e.menuId]?.name ?? e.menuId} ${yenStr(e.price)}・おすすめ「${callToShort(e.call)}」`),
      e.comment ? h('small', { class: 'contest-comment' }, `「${e.comment}」`) : null,
    ),
    ...extra,
  );
}

/** 出品のフォーム（メニュー・おすすめのコール・ひとこと） */
function entryForm(s: GameState, v: ContestView, ops: ContestOps): HTMLElement {
  const menus = Object.keys(s.prices).filter((id) => MENU[id] && isUnlocked(s, MENU[id]!.unlock));
  let menuId = v.mine?.menuId && menus.includes(v.mine.menuId) ? v.mine.menuId : (menus[0] ?? 'small');
  const call: CallLevels = { ...(v.mine?.call ?? { yasai: 1, ninniku: 1, abura: 1, karame: 0, ichimi: 0 }) };
  const comment = h('input', { type: 'text', maxLength: 30, placeholder: 'ひとこと（30字まで）', value: v.mine?.comment ?? '', 'data-contest-comment': '' });
  return h(
    'div',
    { class: 'contest-form' },
    h(
      'div',
      { class: 'kv' },
      h('span', null, 'メニュー'),
      h(
        'select',
        { 'data-contest-menu': '', onchange: (ev: Event) => (menuId = (ev.target as HTMLSelectElement).value) },
        menus.map((id) => h('option', { value: id, selected: id === menuId }, `${MENU[id]!.name}（${yenStr(s.prices[id] ?? 0)}）`)),
      ),
    ),
    CALL_KEYS.map((k) =>
      h(
        'div',
        { class: 'kv' },
        h('span', null, `おすすめの${CALLS[k].name}`),
        h(
          'select',
          { 'data-contest-call': k, onchange: (ev: Event) => (call[k] = Number((ev.target as HTMLSelectElement).value)) },
          CALLS[k].levels.map((l) => h('option', { value: String(l.value), selected: l.value === call[k] }, l.label)),
        ),
      ),
    ),
    comment,
    h('button', { class: 'btn primary', 'data-contest-enter': '', onclick: () => void ops.enter(menuId, { ...call }, comment.value) }, v.mine ? '出品を出し直す' : 'この一杯を出品する'),
    h('p', { class: 'note' }, '値段は今の店の値段で出品します。出し直すと入れ替わります（1社1杯）。'),
  );
}

/** 月間ラーメン大賞のカード */
export function contestCard(v: ContestView | undefined, s: GameState | null, myCompanyId: string | null, ops: ContestOps): HTMLElement {
  if (!v) return h('section', { class: 'card wide' }, h('p', { class: 'note' }, 'ラーメン大賞の様子を読み込めませんでした'));
  const pct = Math.round(v.bonus * 100);
  const head = cardHead(
    `🏆 月間ラーメン大賞 — ${monthLabel(v.month)}`,
    `毎月1〜${v.entryUntilDay}日に各社が自慢の一杯（メニュー・値段・おすすめのコール・ひとこと）を出品し、${v.entryUntilDay + 1}日〜月末にプレイヤーが投票します（1人1票・自分の会社には入れられない・変えられる）。翌月1日に発表し、大賞の会社はその月の間、全店の来客が +${pct}% になります。同票なら先に出品した会社。票が入らなければ大賞はありません。`,
  );
  const last = v.last;
  const lastCard = last
    ? h(
        'div',
        { class: 'contest-last', 'data-contest-last': '' },
        h('h4', null, `${monthLabel(last.month)}の大賞`),
        last.winnerId
          ? h('p', { class: 'contest-winner' }, `🥇 ${last.winnerName}（${last.tally[last.winnerId] ?? 0}票）${last.winnerId === myCompanyId ? `　あなたの会社です！ 今月は全店の来客 +${pct}%` : ''}`)
          : h('p', { class: 'note' }, '票が入らなかったため、大賞はありませんでした'),
        last.entries.length > 0
          ? h('div', { class: 'table' }, [...last.entries].sort((a, b) => (last.tally[b.companyId] ?? 0) - (last.tally[a.companyId] ?? 0)).map((e) => entryRow(e, [h('b', null, `${last.tally[e.companyId] ?? 0}票`)])))
          : null,
      )
    : null;
  const award = v.awardNow ? h('p', { class: 'chip-st good', 'data-contest-award': '' }, `🏆 大賞の効果: 今月は全店の来客 +${pct}%`) : null;
  const phaseNote =
    v.phase === 'entry'
      ? h('p', { class: 'note', 'data-contest-phase': 'entry' }, `いまは出品の期間です（${v.entryUntilDay}日まで）。投票は${v.entryUntilDay + 1}日からです。`)
      : h('p', { class: 'note', 'data-contest-phase': 'vote' }, 'いまは投票の期間です（月末まで）。気に入った一杯に1票入れてください。');
  const entries = h(
    'div',
    { class: 'table' },
    v.entries.length === 0
      ? h('p', { class: 'note' }, 'まだ出品がありません')
      : v.entries.map((e) => {
          const mine = e.companyId === myCompanyId;
          const voted = v.myVote === e.companyId;
          const btn =
            v.phase === 'vote' && !mine
              ? h('button', { class: `mini ${voted ? 'on' : ''}`, 'data-contest-vote': e.companyId, onclick: () => void ops.vote(e.companyId) }, voted ? '✓ 投票した' : '投票する')
              : mine
                ? h('span', { class: 'chip-st info' }, 'あなたの出品')
                : null;
          return entryRow(e, [btn]);
        }),
  );
  return h(
    'section',
    { class: 'card wide contest', 'data-contest': v.month },
    head,
    award,
    phaseNote,
    v.phase === 'entry' && s && s.phase !== 'bankrupt' ? entryForm(s, v, ops) : null,
    h('h4', null, `今月の出品（${v.entries.length}杯）`),
    entries,
    lastCard,
  );
}
