// 高級カジノの SELECTION POKER の画面（2026-12-22。docs/SELECTION_POKER_PLAN.md）。
//   1. 6 人（長い名前・大きな額）の各場面で、文字・札・ボタンが重ならず、安全な範囲からはみ出さない（iPhone の横持ち・PC）
//   2. 決まり（core の本物）と同じ順番で様子を送り、操作が正しく送られる（交換の位置・BET と RAISE・ツケの確認・チョイス・観戦で操作が出ない）
// 市場につないで座るところからの通しは market.spec.ts
import type { Page } from '@playwright/test';
import { SP, spBid, spChoose, spCharged, spCharges, spEnd, spExchange, spNewTable, spReady, spSit, spStand, spTick, spView, type SpAction, type SpChoice, type SpTable, type SpView } from '@jiro/core';
import { expect, test } from './fixtures';

/* eslint-disable @typescript-eslint/no-explicit-any */
const NAMES = ['大盛りラーメン大富豪亭', '復活の濃厚とんこつピストルズ', '深夜営業まんぷく亭', '食欲マシマシ亭', 'ラーメン二郎風の店・本店', 'とても長い名前の会社株式会社'];
const M = 1_000_000;

/** 決まった種の乱数（手札と抽選がいつも同じ） */
function seeded(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n) => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return Math.floor((a / 4294967296) * n);
  };
}

const LIMITS = [380 * M, 95 * M, 12_345 * M, 260 * M, 88 * M, 1_200 * M];

/** 6 人（または n 人）で場面 to まで進めた卓。u1 は席 me */
function make(to: string, o: { n?: number; choice?: SpChoice; chooser?: number; tie?: boolean } = {}): { t: SpTable; now: number } {
  const n = o.n ?? 6;
  const rand = seeded(20261222);
  const t = spNewTable('gsp1');
  let now = Date.now();
  for (let i = 0; i < n; i++) spSit(t, `u${i + 1}`, NAMES[i]!, 'money', now);
  if (to === 'lobby') {
    spReady(t, 'u2', LIMITS[1]!, LIMITS[1]!, now, rand);
    spReady(t, 'u3', LIMITS[2]!, LIMITS[2]!, now, rand);
    return { t, now };
  }
  for (let i = 0; i < n; i++) spReady(t, `u${i + 1}`, LIMITS[i]!, i === 0 ? 120 * M : LIMITS[i]!, now, rand);
  if (to === 'exchange') {
    spExchange(t, 'u2', [0, 1, 2], now, rand);
    spExchange(t, 'u4', [], now, rand);
    return { t, now };
  }
  for (let i = 0; i < n; i++) spExchange(t, `u${i + 1}`, [[1, 3], [0, 1, 2], [4], [], [0, 1, 2, 3, 4], [2, 3]][i]!, now, rand);
  spBid(t, 'u2', 'raise', 35 * M, now, rand);
  spBid(t, 'u3', 'raise', 120 * M, now, rand);
  spBid(t, 'u4', 'bet', 60 * M, now, rand);
  spEnd(t, 'u5', now, rand);
  if (to === 'bet') return { t, now };
  if (to === 'tsuke') return { t, now };
  if (o.tie) {
    spBid(t, 'u1', 'bet', 120 * M, now, rand);
    for (const p of ['u1', 'u2', 'u3', 'u4', 'u6']) spEnd(t, p, now, rand);
    if (to === 'tie') return { t, now };
    for (const p of ['u1', 'u3']) spEnd(t, p, now, rand);
  } else {
    if (o.chooser === 0) spBid(t, 'u1', 'raise', 150 * M, now, rand);
    for (let i = 0; i < n; i++) spEnd(t, `u${i + 1}`, now, rand);
  }
  if (to === 'closing') return { t, now };
  spCharged(t, spCharges(t).map((c) => ({ pid: c.pid, paid: c.amount, owed: c.pid === 'u1' ? Math.max(0, c.amount - 120 * M) : 0 })), now, rand);
  if (to === 'choice') return { t, now };
  spChoose(t, t.seats[t.chooser]!.pid, o.choice ?? 'strong', now);
  if (to === 'reveal') {
    now += SP.revealBaseMs + SP.revealEachMs * 2 + 900;
    return { t, now };
  }
  now = t.deadline + 1;
  spTick(t, now, rand);
  return { t, now };
}

/** 画面を 1 枚だけ出す（市場につながない）。操作は window.__spOps にたまる */
async function mount(page: Page, view: SpView, money = 120 * M): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('.app');
  await page.evaluate(
    async ({ view, money }: { view: any; money: number }) => {
      document.querySelectorAll('.cas').forEach((e) => e.remove());
      const holder = document.createElement('div');
      holder.className = 'ug-ui ug-seated';
      document.querySelector('.app')!.appendChild(holder);
      const w = window as any;
      w.__spOps = [];
      w.__spSfx = [];
      const { SelectionUi } = await import(/* @vite-ignore */ '/src/underground/selection-ui.ts' as string);
      const ui = new SelectionUi(
        {
          act: async (a: unknown) => (w.__spOps.push(a), w.__spOk ?? true),
          leave: () => w.__spOps.push('leave'),
          close: () => w.__spOps.push('close'),
          sit: () => w.__spOps.push('sit'),
          money: () => money,
          history: async () => w.__spHist ?? [],
          play: (id: string) => w.__spSfx.push(id),
          say() {},
        },
        () => w.__spFx ?? 'off',
      );
      w.__sp = ui;
      holder.appendChild(ui.el);
      // 端末の時計とのずれは様子の now から直す。いま届いたことにする
      w.__spView = (v: any) => {
        const d = Date.now() - v.now;
        ui.update({ ...v, now: v.now + d, startAt: v.startAt + d, deadline: v.deadline ? v.deadline + d : 0 });
      };
      w.__spView(view);
      const loop = () => {
        ui.tick();
        requestAnimationFrame(loop);
      };
      loop();
    },
    { view, money },
  );
  await page.waitForTimeout(250);
}

const send = (page: Page, v: SpView) => page.evaluate((v) => (window as any).__spView(v), v);
const ops = (page: Page): Promise<(SpAction | string)[]> => page.evaluate(() => (window as any).__spOps);

async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${test.info().project.name}-${name}.png` });
}

/** 見える部品どうしの重なりと、安全な範囲からのはみ出し */
function overlaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('[data-sp-panel]')!;
    const sel = '.pc, .cas-chip, .sp-name, .sp-act, .cas-av, .sp-hand, .sp-won, .sp-drew, .sp-pot, .sp-ring:not(.off), .sp-line, .sp-top, .sp-verdict, .sp-empty, .cas-btn, .cas-coin, .cas-info, .cas-money, .sp-total, .cas-bar-label, .sp-pick, .sp-choice-t, .sp-board, .sp-owed';
    const els = [...root.querySelectorAll<HTMLElement>(sel)].filter((e) => {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      // 上に重ねて出す札（チョイス・結果の表）の下に隠れている部品は数えない
      const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
      const over = top?.closest('.sp-board, .sp-choice');
      return !over || over.contains(e);
    });
    const name = (e: Element) => {
      const seat = e.closest('[data-sp-seat]');
      return `${e.className.toString().split(' ')[0]}${seat ? `@${seat.getAttribute('data-sp-seat')}` : ''}:${(e.textContent ?? '').slice(0, 14)}`;
    };
    const res: string[] = [];
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const a = els[i]!;
        const b = els[j]!;
        if (a.contains(b) || b.contains(a)) continue;
        if (a.classList.contains('pc') && b.classList.contains('pc') && a.closest('.sp-cards') === b.closest('.sp-cards')) continue;
        // 結果の表・チョイスは、台の上に重ねて出す（わざと。自分の札と操作には重ねない）
        const over = [a, b].find((x) => x.closest('.sp-board, .sp-choice'));
        const under = over === a ? b : a;
        if (over && !under.closest('.sp-seat.mine, .cas-controls, .cas-top')) continue;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ox > 2 && oy > 2) res.push(`${name(a)} × ${name(b)} (${Math.round(ox)}×${Math.round(oy)})`);
      }
    }
    for (const e of els) {
      const r = e.getBoundingClientRect();
      if (r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.top < -1) res.push(`OUT ${name(e)} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
    }
    return res;
  });
}

const SCENES: [string, string, () => { t: SpTable; now: number }, string | null][] = [
  ['参加を待つ', 'lobby', () => make('lobby'), 'u1'],
  ['交換', 'exchange', () => make('exchange'), 'u1'],
  ['ベット', 'bet', () => make('bet'), 'u1'],
  ['追加入札', 'tie', () => make('tie', { tie: true }), 'u1'],
  ['チョイス（自分）', 'choice-me', () => make('choice', { chooser: 0 }), 'u1'],
  ['チョイス（ほかの人）', 'choice-other', () => make('choice'), 'u1'],
  ['公開（STRONGER）', 'reveal-strong', () => make('reveal'), 'u1'],
  ['公開（WEAKER）', 'reveal-weak', () => make('reveal', { choice: 'weak' }), 'u1'],
  ['結果', 'result', () => make('result', { chooser: 0 }), 'u1'],
  ['観戦（ベット）', 'watch-bet', () => make('bet'), null],
  ['観戦（公開）', 'watch-reveal', () => make('reveal'), null],
];

for (const [label, key, build, pid] of SCENES) {
  test(`SELECTION POKER の画面が重ならない: ${label}`, async ({ page }) => {
    const { t, now } = build();
    const v = spView(t, pid, now);
    await mount(page, v);
    await page.waitForTimeout(300);
    await shot(page, `sp-${key}`);
    const bad = (await overlaps(page)).filter((o) => !/^cas-av@(\d):.* × sp-name@\1/.test(o));
    expect(bad, bad.join('\n')).toEqual([]);
  });
}

test('SELECTION POKER の操作: 交換の位置・BET と RAISE の切り替え・ツケの確認・終了・チョイス・次の参加が正しく送られる', async ({ page }) => {
  const { t, now } = make('exchange');
  await mount(page, spView(t, 'u1', now));
  const el = page.locator('[data-sp-panel]');
  // 交換: 札を押して選び、もう一度押すと戻る。選んだ位置だけを送る
  await expect(el.locator('[data-sp-swap]')).toHaveText('交換しない');
  await el.locator('[data-sp-card="3"]').click();
  await el.locator('[data-sp-card="1"]').click();
  await el.locator('[data-sp-card="4"]').click();
  await el.locator('[data-sp-card="4"]').click();
  await expect(el.locator('[data-sp-swap]')).toHaveText('2 枚を交換');
  await expect(el.locator('.sp-card-b.picked')).toHaveCount(2);
  await el.locator('[data-sp-swap]').click();
  expect(await ops(page)).toEqual([{ k: 'swap', idx: [1, 3] }]);

  // ベット: はじめは最高額を 1 単位超える額（RAISE）。並ぶ額にすると BET
  const b = make('bet');
  await send(page, spView(b.t, 'u1', b.now));
  const go = el.locator('[data-sp-bidbtn]');
  await expect(el.locator('[data-sp-amount]')).toHaveValue('12100');
  await expect(go).toHaveAttribute('data-sp-bidbtn', 'raise');
  await el.locator('[data-sp-min]').click();
  await expect(el.locator('[data-sp-amount]')).toHaveValue('1100');
  await expect(go).toHaveAttribute('data-sp-bidbtn', 'bet');
  await el.locator('[data-sp-coin="10000000"]').click();
  await expect(el.locator('[data-sp-amount]')).toHaveValue('2100');
  await go.click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'bid', kind: 'bet', to: 21 * M });
  // 額を打つ: 単位に丸め、上限（3億8,000万）を超えない
  await el.locator('[data-sp-amount]').fill('9999999');
  await el.locator('[data-sp-amount]').blur();
  await expect(el.locator('[data-sp-amount]')).toHaveValue('38000');
  await expect(el.locator('.sp-total small')).toHaveText('うちツケ ¥2.6億');
  // ツケになる額は、もう一度押して確かめてから送る
  const n = (await ops(page)).length;
  await go.click();
  await expect(go).toContainText('ツケ ¥2.6億 で確定');
  await expect(go).toContainText('払えなければ破産');
  expect(await ops(page)).toHaveLength(n);
  await expect(go).toBeEnabled();
  await go.click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'bid', kind: 'raise', to: 380 * M });

  // ほかの人が最高額を上げて RAISE が BET に変わった直後は押せない（権利を取れない額を積む押し間違いを防ぐ）
  await el.locator('[data-sp-over]').click();
  await expect(el.locator('[data-sp-amount]')).toHaveValue('12100');
  spBid(b.t, 'u6', 'raise', 200 * M, b.now, seeded(1));
  await send(page, spView(b.t, 'u1', b.now));
  await expect(go).toHaveAttribute('data-sp-bidbtn', 'bet');
  await expect(go).toBeDisabled();
  await expect(go).toBeEnabled({ timeout: 3000 });
  await expect(el.locator('.sp-top')).toContainText('¥200,000,000（とても長い名前の会社株式会社）');
  await el.locator('[data-sp-end]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'end' });
  // 終わったら、もう積む操作は出ない
  spEnd(b.t, 'u1', b.now, seeded(1));
  await send(page, spView(b.t, 'u1', b.now));
  await expect(el.locator('[data-sp-bidbox]')).toHaveCount(0);

  // チョイス: 権利のある人にだけ 2 枚の札。残り時間も見える
  const c = make('choice', { chooser: 0 });
  await send(page, spView(c.t, 'u1', c.now));
  await expect(el.locator('[data-sp-pick]')).toHaveCount(2);
  await expect(el.locator('.sp-choice-clock [data-sp-clock]')).toHaveText(/^1[345]$/);
  await el.locator('[data-sp-pick="weak"]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'choose', choice: 'weak' });
  await send(page, spView(make('choice').t, 'u1', c.now));
  await expect(el.locator('[data-sp-pick]')).toHaveCount(0);

  // 結果: 表に全員の役・賭け・収支。ツケの額は自分のものだけ。次も参加を押せる
  const r = make('result', { chooser: 0 });
  await send(page, spView(r.t, 'u1', r.now));
  await expect(el.locator('[data-sp-row]')).toHaveCount(6);
  await expect(el.locator('[data-sp-owed]')).toContainText('あなたのツケ ¥30,000,000（次の営業日に支払い');
  await el.locator('[data-sp-ready]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'ready', on: true });
  await el.locator('[data-sp-board-close]').click();
  await expect(el.locator('[data-sp-board]')).toHaveCount(0);
  await send(page, spView(r.t, 'u2', r.now));
  await expect(el.locator('[data-sp-owed]')).toHaveCount(0);
});

test('SELECTION POKER の観戦と秘密: ほかの人の手札・上限・ツケは様子に入らず、観戦では操作が出ない。ルールと履歴が開く', async ({ page }) => {
  const { t, now } = make('bet');
  const w = spView(t, null, now);
  // 様子そのものに入っていない（画面で隠しているだけではない）
  expect(w.hole).toBeNull();
  expect([w.limit, w.cash, w.owed]).toEqual([0, 0, 0]);
  expect(w.seats.every((s) => s === null || s.hand === null)).toBe(true);
  const other = spView(t, 'u2', now);
  expect(JSON.stringify(other)).not.toContain(String(LIMITS[0]));
  await mount(page, w);
  const el = page.locator('[data-sp-panel]');
  await expect(el.locator('[data-sp-watching]')).toBeVisible();
  await expect(el.locator('[data-sp-bidbox], [data-sp-swap], [data-sp-pick], [data-sp-leave], [data-sp-money]')).toHaveCount(0);
  await expect(el.locator('.pc[data-card]')).toHaveCount(0);
  await el.locator('[data-sp-help]').click();
  await expect(el.locator('[data-sp-sheet]')).toContainText('払えなければ破産します');
  await expect(el.locator('.sp-rank li')).toHaveCount(20);
  await shot(page, 'sp-help');
  await el.locator('[data-sp-sheet-close]').click();
  await page.evaluate(() => {
    (window as any).__spHist = [
      { id: 'g1', at: Date.now() - 3_600_000, mode: 'money', pot: 245_000_000, choice: 'weak', chooser: '深夜営業まんぷく亭', lottery: false, rows: [{ name: '大盛りラーメン大富豪亭', bid: 10_000_000, net: 235_000_000, hand: [0, 1, 2, 3, 18], handName: '役なし', win: true }, { name: '深夜営業まんぷく亭', bid: 120_000_000, net: -120_000_000, hand: [12, 25, 38, 3, 4], handName: 'スリーカード', win: false }] },
      { id: 'g2', at: Date.now() - 7_200_000, mode: 'money', pot: 20_000_000, choice: 'strong', chooser: '食欲マシマシ亭', lottery: true, rows: [{ name: '食欲マシマシ亭', bid: 10_000_000, net: 10_000_000, hand: [12, 25, 38, 3, 4], handName: 'スリーカード', win: true }, { name: '大盛りラーメン大富豪亭', bid: 10_000_000, net: -10_000_000, hand: [5, 9, 22, 3, 18], handName: '役なし', win: false }] },
    ];
  });
  await el.locator('[data-sp-hist]').click();
  await expect(el.locator('[data-sp-game]')).toHaveCount(2);
  await expect(el.locator('[data-sp-game="g2"]')).toContainText('食欲マシマシ亭（抽選） が選択');
  await shot(page, 'sp-history');
  await el.locator('[data-sp-sheet-close]').click();
  await el.locator('[data-sp-close]').click();
  expect(await ops(page)).toEqual(['close']);
  // 公開の段階では、開いた人だけが表になる
  const r = make('reveal');
  await send(page, spView(r.t, null, r.now));
  await expect(el.locator('.pc[data-card]')).toHaveCount(15);
});

test('SELECTION POKER の演出: 勝ち方の宣言・公開・総取りが動き、音が鳴る', async ({ page }) => {
  test.setTimeout(60_000);
  const c = make('choice', { chooser: 0 });
  await mount(page, spView(c.t, 'u1', c.now));
  await page.evaluate(() => ((window as any).__spFx = 'normal'));
  const el = page.locator('[data-sp-panel]');
  const rand = seeded(3);
  spChoose(c.t, 'u1', 'weak', c.now);
  await send(page, spView(c.t, 'u1', c.now));
  await expect(el.locator('[data-sp-big="weak"]')).toBeVisible();
  await page.waitForTimeout(700);
  await shot(page, 'sp-fx-weak');
  await expect(el.locator('[data-sp-big]')).toHaveCount(0, { timeout: 8000 });
  // 1 人ずつ開く（自分のはじめから表の 5 枚を除く）
  await expect.poll(() => el.locator('.sp-seat:not(.mine) .pc[data-card]').count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(5);
  spTick(c.t, c.t.deadline + 1, rand);
  const win = c.t.result!.winners[0]!;
  await send(page, spView(c.t, `u${win + 1}`, c.t.startAt));
  await page.waitForTimeout(900);
  await shot(page, 'sp-fx-win');
  const sfx = await page.evaluate(() => (window as any).__spSfx as string[]);
  for (const id of ['spWeak', 'flip', 'pot', 'spWin']) expect(sfx, id).toContain(id);
  spStand(c.t, 'u1', c.now, rand);
});
