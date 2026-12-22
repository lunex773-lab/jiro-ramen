// 高級カジノの SELECTION POKER の画面（2026-12-22。docs/SELECTION_POKER_PLAN.md）。
//   1. 6 人（長い名前・大きな額）の各場面で、文字・札・ボタンが重ならず、安全な範囲からはみ出さない（iPhone の横持ち・PC）
//   2. 決まり（core の本物）と同じ順番で様子を送り、操作が正しく送られる（交換の位置・BET と RAISE・ツケの確認・チョイス・観戦で操作が出ない）
// 市場につないで座るところからの通しは market.spec.ts
import type { Page } from '@playwright/test';
import { SP, spBid, spChoose, spCharged, spCharges, spConsent, spEnd, spExchange, spNewTable, spReady, spSetLots, spSit, spStand, spTick, spView, spWinnersOf, type SpAction, type SpChoice, type SpStoreBlocked, type SpStoreLot, type SpTable, type SpView } from '@jiro/core';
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

const PLACES = ['千代田区・駅前の大通り', '新宿区・歓楽街', '渋谷区・学生街', '港区・オフィス街', '台東区・下町の商店街', '足立区・住宅地'];
/** 席 i の人が賭けられる店（n 店。評価額の低い順。名前は長め） */
function lotsOf(i: number, n: number): SpStoreLot[] {
  return Array.from({ length: n }, (_, k) => {
    const equipment = (8 + k * 5 + i * 2) * M;
    const stock = (k + 1) * 1_234_567;
    const profit = k % 3 === 2 ? -420_000 : (k + 1) * 380_000;
    return { id: `s${i}-${k}`, name: k === 0 ? `${NAMES[i]!.slice(0, 9)} ${k + 1}号店` : `${NAMES[i]!.slice(0, 5)} ${PLACES[(i + k) % 6]!.slice(0, 4)}店`, place: PLACES[(i + k) % 6]!, seats: [8, 12, 16, 20, 22][k % 5]!, staff: 2 + k, rep: 3 + (k % 3) * 0.6, value: equipment + stock + Math.max(0, profit) * 30, equipment, stock, profit };
  });
}
const BLOCKED: SpStoreBlocked[] = [
  { id: 'home', name: '大盛りラーメン大富豪亭 本店', why: 'home' },
  { id: 'act', name: '新宿三丁目店', why: 'active' },
  { id: 'chg', name: '池袋東口店', why: 'changed' },
];

/** 店舗の卓を、場面 to まで進める。u1 は席 me。n 人・1 人 per 店ずつ持ち込む */
function makeStore(to: string, o: { n?: number; per?: number; tie?: boolean; win?: boolean } = {}): { t: SpTable; now: number } {
  const n = o.n ?? 6;
  const per = o.per ?? 5;
  const rand = seeded(20261222);
  const t = spNewTable('gsp1');
  let now = Date.now();
  for (let i = 0; i < n; i++) spSit(t, `u${i + 1}`, NAMES[i]!, 'store', now);
  if (to === 'loading') return { t, now };
  for (let i = 0; i < n; i++) spSetLots(t, `u${i + 1}`, lotsOf(i, per), i === 0 ? BLOCKED : []);
  const ready = (i: number) => spReady(t, `u${i + 1}`, LIMITS[i]!, i === 0 ? 4 * M : LIMITS[i]!, now, rand, lotsOf(i, Math.max(1, per - i % 2)).map((x) => x.id));
  if (to === 'lobby') {
    for (let i = 1; i < 3; i++) expect(ready(i)).toBeNull();
    return { t, now };
  }
  for (let i = 0; i < n; i++) expect(ready(i)).toBeNull();
  if (t.phase === 'lobby') spTick(t, t.deadline + 1, rand);
  expect(t.phase).toBe('consent');
  if (to === 'consent') {
    spConsent(t, 'u2', true, now, rand);
    return { t, now };
  }
  for (let i = 0; i < n; i++) expect(spConsent(t, `u${i + 1}`, true, now, rand)).toBeNull();
  for (let i = 0; i < n; i++) spExchange(t, `u${i + 1}`, [], now, rand);
  expect(spBid(t, 'u2', 'raise', 2, now, rand)).toBeNull();
  if (n > 2) {
    expect(spBid(t, 'u3', 'raise', 3, now, rand)).toBeNull();
    spEnd(t, 'u4', now, rand);
  }
  if (to === 'bet') return { t, now };
  if (o.tie) {
    expect(spBid(t, 'u1', 'bet', 3, now, rand)).toBeNull();
    for (let i = 0; i < n; i++) spEnd(t, `u${i + 1}`, now, rand);
    return { t, now };
  }
  expect(spBid(t, 'u1', 'raise', 4, now, rand)).toBeNull();
  for (let i = 0; i < n; i++) spEnd(t, `u${i + 1}`, now, rand);
  spCharged(t, spCharges(t).map((c) => ({ pid: c.pid, paid: c.amount, owed: c.pid === 'u1' ? c.amount - 4 * M : 0, stores: c.stores ?? [] })), now, rand);
  if (to === 'choice') return { t, now };
  // u1 が勝つ（または負ける）ほうを選ぶ
  const hands = t.seats.slice(0, n).map((s) => s!.hand);
  const best = (c: SpChoice) => spWinnersOf(hands, c).includes(0);
  const pick: SpChoice = (o.win ?? true) === best('strong') ? 'strong' : 'weak';
  spChoose(t, 'u1', pick, now);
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
      // 送って見る一覧の中で、今は見えていない所にある部品は数えない
      const box = e.closest('[data-scroll]')?.getBoundingClientRect();
      if (box && (r.top < box.top - 1 || r.bottom > box.bottom + 1 || r.left < box.left - 1 || r.right > box.right + 1)) return false;
      // 上に重ねて出す札（チョイス・結果の表）の下に隠れている部品は数えない
      const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
      const over = top?.closest('.sp-board, .sp-choice, .sp-lots');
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
        const over = [a, b].find((x) => x.closest('.sp-board, .sp-choice, .sp-lots'));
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
  ['店舗の卓: 店を選ぶ', 'store-lots', () => makeStore('lobby'), 'u1'],
  ['店舗の卓: 店を選ぶ（12 店）', 'store-lots-many', () => makeStore('lobby', { per: 12 }), 'u1'],
  ['店舗の卓: 調べている', 'store-loading', () => makeStore('loading'), 'u1'],
  ['店舗の卓: 承諾（6 人）', 'store-consent', () => makeStore('consent'), 'u1'],
  ['店舗の卓: 承諾（2 人）', 'store-consent-2', () => makeStore('consent', { n: 2, per: 2 }), 'u1'],
  ['店舗の卓: 承諾（観戦）', 'store-consent-watch', () => makeStore('consent'), null],
  ['店舗の卓: ベット', 'store-bet', () => makeStore('bet'), 'u1'],
  ['店舗の卓: 追加入札', 'store-tie', () => makeStore('tie', { tie: true }), 'u1'],
  ['店舗の卓: チョイス', 'store-choice', () => makeStore('choice'), 'u1'],
  ['店舗の卓: 結果', 'store-result', () => makeStore('result'), 'u1'],
  ['店舗の卓: 観戦（ベット）', 'store-watch-bet', () => makeStore('bet'), null],
  ['店舗の卓: 結果（負け）', 'store-result-lose', () => makeStore('result', { win: false }), 'u1'],
  ['店舗の卓: 結果（観戦）', 'store-result-watch', () => makeStore('result'), null],
  ['抽選', 'lottery', lottery, 'u1'],
];

/** 追加入札でもだれも上げず、抽選で決まった直後 */
function lottery(): { t: SpTable; now: number } {
  const { t, now } = make('tie', { tie: true });
  for (let k = 0; k < 9 && t.phase === 'tie'; k++) spTick(t, t.deadline + 1, seeded(5));
  spCharged(t, spCharges(t).map((c) => ({ pid: c.pid, paid: c.amount, owed: 0 })), now, seeded(5));
  expect([t.phase, !!t.lottery]).toEqual(['choice', true]);
  return { t, now };
}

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
  // 見えるのは最高額だけ。だれの額かは出ない（席にも名前にも）
  await expect(el.locator('[data-sp-top]')).toHaveText('最高額 ¥200,000,000');
  await expect(el.locator('[data-sp-topme]')).toHaveCount(0);
  await expect(el.locator('[data-sp-sealed]')).toBeVisible();
  for (let i = 1; i < 6; i++) await expect(el.locator(`[data-sp-seat="${i}"] [data-sp-bid]`)).toHaveText('？');
  await expect(el.locator('.sp-seat.top, .sp-seat:not(.mine) .sp-act.bet, .sp-seat:not(.mine) .sp-act.raise')).toHaveCount(0);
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
  // 全員の賭けた額は、ここで明かされる
  for (const x of r.t.result!.rows) await expect(el.locator(`[data-sp-row="${x.pid}"] .b`)).toHaveText(/^¥[\d.,]+(万|億)$/);
  await expect(el.locator('[data-sp-pot]')).toHaveAttribute('data-sp-pot', String(r.t.result!.pot));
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

test('SELECTION POKER の店舗の卓の操作: 店を選ぶ・承諾・店の数で BET と RAISE・結果・次の店が正しく送られる', async ({ page }) => {
  test.setTimeout(60_000);
  // 座ると、賭けられる店を 1 回だけ調べる
  const a = makeStore('loading');
  await mount(page, spView(a.t, 'u1', a.now));
  const el = page.locator('[data-sp-panel]');
  await expect(el.locator('[data-sp-lots]')).toContainText('賭けられる店を調べています');
  await expect.poll(() => ops(page)).toEqual([{ k: 'stores' }]);
  await send(page, spView(a.t, 'u1', a.now));
  expect(await ops(page)).toHaveLength(1);

  // 選ぶまで参加できない。選んだ店の数と評価額、参加費がツケになる分
  const l = makeStore('lobby');
  await send(page, spView(l.t, 'u1', l.now));
  await expect(el.locator('[data-sp-lot]')).toHaveCount(5);
  const go = el.locator('[data-sp-ready]');
  await expect(go).toBeDisabled();
  await el.locator('[data-sp-lot="s0-2"]').click();
  await el.locator('[data-sp-lot="s0-0"]').click();
  await el.locator('[data-sp-lot="s0-1"]').click();
  await el.locator('[data-sp-lot="s0-1"]').click();
  await expect(el.locator('[data-sp-picked]')).toHaveAttribute('data-sp-picked', '2');
  await expect(el.locator('[data-sp-lot="s0-0"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(go).toHaveText('2店で参加する');
  await el.locator('[data-sp-blocked] summary').click();
  await expect(el.locator('[data-sp-blocked]')).toContainText('本店は賭けられません');
  await go.click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'ready', on: true, stores: ['s0-0', 's0-2'] });

  // 承諾: 自分の店は中身まで、ほかの人の店は数と評価額の合計だけ。断る・承諾
  const c = makeStore('consent');
  await send(page, spView(c.t, 'u1', c.now));
  await expect(el.locator('[data-sp-stake]')).toHaveCount(6);
  await expect(el.locator('[data-sp-stake="0"] .you')).toHaveText('あなた');
  await expect(el.locator('[data-sp-stake="0"] .sp-lot')).toHaveCount(5);
  await expect(el.locator('[data-sp-consent] .sp-lot')).toHaveCount(5);
  await expect(el.locator('[data-sp-stake="1"] footer')).toHaveText(/^🏬 4店評価額の合計 ¥[\d.,]+(万|億)$/);
  await expect(el.locator('[data-sp-consent]')).toContainText('従業員・設備・在庫ごと勝った人のものになります');
  await expect(el.locator('[data-sp-accept]')).toContainText('最大 5店を失う可能性があります');
  // 下のボタンは画面の中
  for (const k of ['accept', 'decline']) {
    const b = (await el.locator(`[data-sp-${k}]`).boundingBox())!;
    expect(b.y + b.height, k).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  }
  await el.locator('[data-sp-decline]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'consent', yes: false });
  await el.locator('[data-sp-accept]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'consent', yes: true });
  // 本人のほかには、店の中身は様子に入らない（座っている人にも、見ている人にも）
  const w = spView(c.t, null, c.now);
  expect(w.seats.every((s) => !s || s.stake.length === 0)).toBe(true);
  expect([w.lots, w.blocked]).toEqual([null, []]);
  // ほかの人の様子に、自分の賭けられない店・賭けなかった店は入らない
  expect(JSON.stringify(spView(c.t, 'u2', c.now))).not.toContain('池袋東口店');
  expect(JSON.stringify(spView(c.t, 'u2', c.now))).not.toContain('"s0-');

  // ベット: はじめは最高（3 店）より 1 店多い RAISE。並ぶと BET。店の札を押すとその店まで
  const b = makeStore('bet');
  await send(page, spView(b.t, 'u1', b.now));
  const bid = el.locator('[data-sp-bidbtn]');
  await expect(bid).toHaveAttribute('data-sp-bidbtn', 'raise');
  await expect(bid).toContainText('4店');
  await el.locator('[data-sp-even]').click();
  await expect(bid).toHaveAttribute('data-sp-bidbtn', 'bet');
  await bid.click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'bid', kind: 'bet', to: 3 });
  await el.locator('[data-sp-max]').click();
  await expect(el.locator('.sp-stake.on')).toHaveCount(5);
  // 最後に選ばれた店の札が見えている
  const five = (await el.locator('[data-sp-stakebtn="5"]').boundingBox())!;
  const strip = (await el.locator('.sp-stakes').boundingBox())!;
  expect(five.x + five.width).toBeLessThanOrEqual(strip.x + strip.width + 1);
  // 操作のボタンが、枠からはみ出さない
  const inner = await el.locator('[data-sp-bidbox]').evaluate((e) => {
    const b = e.getBoundingClientRect();
    return [...e.querySelectorAll('.sp-bidrow > *')].filter((x) => x.getBoundingClientRect().left < b.left || x.getBoundingClientRect().right > b.right).map((x) => x.className);
  });
  expect(inner).toEqual([]);
  // − と ＋ は広い画面だけ（スマホは店の札を押す）
  if (test.info().project.name === 'desktop') {
    await expect(el.locator('[data-sp-plus]')).toBeDisabled();
    await el.locator('[data-sp-minus]').click();
  } else await el.locator('[data-sp-stakebtn="4"]').click();
  await expect(bid).toContainText('4店');
  await el.locator('[data-sp-stakebtn="5"]').click();
  await bid.click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'bid', kind: 'raise', to: 5 });
  expect(spBid(b.t, 'u1', 'raise', 4, b.now, seeded(1))).toBeNull();
  await send(page, spView(b.t, 'u1', b.now));
  await expect(el.locator('.sp-stake.in')).toHaveCount(4);
  // 自分の数と最高の数だけが出る。ほかの人は持ち込んだ数だけ
  await expect(el.locator('[data-sp-seat="0"] [data-sp-bid]')).toHaveAttribute('data-sp-bid', '4');
  await expect(el.locator('[data-sp-seat="1"] [data-sp-bid]')).toHaveText('🏬 ？/4店');
  await expect(el.locator('[data-sp-top]')).toHaveText('最高 4店あなたも最高額');
  await expect(el.locator('[data-sp-sealed]')).toBeVisible();
  await expect(el.locator('[data-sp-potstores]')).toHaveCount(0);

  // 結果: 手に入れた店・店の増減・ツケ。「次の店を選ぶ」で、もう一度調べてから選ぶ
  const r = makeStore('result', { n: 2 });
  await send(page, spView(r.t, 'u1', r.now));
  await expect(el.locator('[data-sp-gotstores]')).toHaveAttribute('data-sp-gotstores', '2');
  await expect(el.locator('[data-sp-taken]')).toHaveAttribute('data-sp-taken', '2');
  await expect(el.locator('[data-sp-row="u1"] [data-sp-storedelta]')).toHaveText('+2店');
  await expect(el.locator('[data-sp-row="u2"] [data-sp-storedelta]')).toHaveText('−2店');
  await expect(el.locator('[data-sp-potstores]')).toHaveAttribute('data-sp-potstores', '6');
  // 手に入れた店の中身は勝った人だけ。負けた人には自分の失った店、見ている人には数と評価額の合計だけ
  const lostName = r.t.seats[1]!.stake[0]!.name;
  await expect(el.locator('[data-sp-taken]')).toContainText(lostName);
  await send(page, spView(r.t, 'u2', r.now));
  await expect(el.locator('[data-sp-lost]')).toHaveAttribute('data-sp-lost', '2');
  await expect(el.locator('[data-sp-lost]')).toContainText(lostName);
  await shot(page, 'sp-store-lost');
  const seen = spView(r.t, null, r.now);
  expect(JSON.stringify(seen)).not.toMatch(/"s\d-/);
  await send(page, seen);
  await expect(el.locator('.sp-taken')).toHaveText(/^2店（評価額 ¥[\d.,]+(万|億)）が .+ に移りました$/);
  await send(page, spView(r.t, 'u1', r.now));
  await expect(el.locator('[data-sp-owed]')).toContainText('あなたのツケ ¥6,000,000');
  const n = (await ops(page)).length;
  await el.locator('[data-sp-nextstores]').click();
  await expect(el.locator('[data-sp-lots]')).toBeVisible();
  await expect(el.locator('[data-sp-board]')).toHaveCount(0);
  await expect.poll(async () => (await ops(page)).slice(n)).toEqual([{ k: 'stores' }]);
  await shot(page, 'sp-store-next');
});

test('SELECTION POKER の店舗の卓: 調べられなかったらやり直せる。賭けられる店がなければ理由。負けた演出・ルール・履歴', async ({ page }) => {
  test.setTimeout(60_000);
  const a = makeStore('loading');
  await mount(page, spView(a.t, null, a.now));
  await page.evaluate(() => ((window as any).__spOk = false));
  await send(page, spView(a.t, 'u1', a.now));
  const el = page.locator('[data-sp-panel]');
  await expect(el.locator('[data-sp-lotsretry]')).toBeVisible();
  await shot(page, 'sp-store-retry');
  await page.evaluate(() => ((window as any).__spOk = true));
  await el.locator('[data-sp-lotsretry]').click();
  expect(await ops(page)).toEqual([{ k: 'stores' }, { k: 'stores' }]);
  spSetLots(a.t, 'u1', [], BLOCKED);
  await send(page, spView(a.t, 'u1', a.now));
  await expect(el.locator('[data-sp-lots]')).toContainText('賭けられる店がありません');
  await expect(el.locator('[data-sp-ready]')).toBeDisabled();
  await el.locator('[data-sp-help]').click();
  await expect(el.locator('.sp-storerule')).toContainText('賭けた店の数がいちばん多い人が、勝ち方を選びます');
  await el.locator('.sp-storerule').scrollIntoViewIfNeeded();
  await shot(page, 'sp-store-help');
  await el.locator('[data-sp-sheet-close]').click();
  await page.evaluate(() => {
    (window as any).__spHist = [{ id: 'g1', at: Date.now() - 3_600_000, mode: 'store', pot: 20_000_000, choice: 'weak', chooser: '深夜営業まんぷく亭', lottery: false, moved: 2, movedValue: 84_000_000, rows: [{ name: '深夜営業まんぷく亭', bid: 3, hand: [0, 13, 5, 7, 22], handName: 'ワンペア', win: true, net: 10_000_000 }, { name: '食欲マシマシ亭', bid: 2, hand: [1, 3, 5, 7, 9], handName: 'フラッシュ', win: false, net: -10_000_000 }] }];
  });
  await el.locator('[data-sp-hist]').click();
  await expect(el.locator('[data-sp-game="g1"]')).toContainText('2店（¥8,400万）が移動');
  await expect(el.locator('[data-sp-game="g1"]')).toContainText('3店');
  await shot(page, 'sp-store-history');
  await el.locator('[data-sp-sheet-close]').click();

  // 負け: 失った店の数を大きく出す。勝ち: 手に入れた店の数
  await page.evaluate(() => ((window as any).__spFx = 'normal'));
  for (const win of [false, true]) {
    const c = makeStore('choice', { n: 2 });
    await send(page, spView(c.t, 'u1', c.now));
    const r = makeStore('result', { n: 2, win });
    expect(r.t.result!.winners.includes(0)).toBe(win);
    // 公開の途中 → 結果
    const v = spView(r.t, 'u1', r.now);
    await send(page, { ...v, phase: 'reveal' });
    await send(page, v);
    await expect(page.locator(win ? '.sp-big-st' : '.sp-lose').first()).toContainText(win ? '2店を獲得' : '−4店');
    await page.waitForTimeout(500);
    await shot(page, `sp-store-fx-${win ? 'win' : 'lose'}`);
  }
});

test('SELECTION POKER の曲（オーナーが作った曲。2026-12-22）: 本物のファイルが読め、つなぎ目で同じ音が重なり、途切れず、音割れしない', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p);
    const { GAMBIT } = (await load('/src/audio/bgm/tracks.ts')) as any;
    const { renderBgm } = (await load('/src/audio/bgm/engine.ts')) as any;
    const sr = 44100;
    const ctx = new OfflineAudioContext(2, sr, sr);
    const bufs: AudioBuffer[] = await Promise.all(GAMBIT.urls.map(async (u: string) => ctx.decodeAudioData(await (await fetch(u)).arrayBuffer())));
    // となりのファイルの余分（前後 0.1 秒ずつ）に、同じ音が同じ時刻で入っている（相関 1 に近い）
    const same = bufs.slice(1).map((b, i) => {
      const x = bufs[i]!.getChannelData(0).subarray(sr * 16, sr * 16.19);
      const y = b.getChannelData(0).subarray(0, sr * 0.19);
      let xy = 0;
      let xx = 0;
      let yy = 0;
      for (let k = 0; k < y.length; k++) {
        xy += x[k]! * y[k]!;
        xx += x[k]! * x[k]!;
        yy += y[k]! * y[k]!;
      }
      return xy / Math.sqrt(xx * yy);
    });
    // 本番と同じ道（音量・出口）で描く: 0.1 秒ごとの大きさと、いちばん大きな値
    const out: AudioBuffer = await renderBgm('gambit', 36);
    const d = out.getChannelData(0);
    let peak = 0;
    for (const v of d) peak = Math.max(peak, Math.abs(v));
    const rms: number[] = [];
    for (let i = Math.floor(sr * 0.3); i + 4410 <= d.length; i += 4410) {
      let s = 0;
      for (let k = i; k < i + 4410; k++) s += d[k]! * d[k]!;
      rms.push(Math.sqrt(s / 4410));
    }
    return { n: bufs.length, secs: bufs.map((b) => b.duration), same, peak, min: Math.min(...rms), avg: rms.reduce((a, b) => a + b, 0) / rms.length };
  });
  expect(r.n).toBe(11);
  for (const s of r.secs.slice(0, -1)) expect(s).toBeGreaterThan(16.12);
  for (const c of r.same) expect(c).toBeGreaterThan(0.98);
  expect(r.peak).toBeGreaterThan(0.2);
  expect(r.peak).toBeLessThan(0.98);
  // いちばん静かな所は 25.5 秒の、曲にもとからある間（0.0085。もとの曲を同じ音量にした値と同じ）。途切れると 0 になる
  expect(r.min).toBeGreaterThan(0.006);
  expect(r.avg).toBeGreaterThan(0.05);
});
