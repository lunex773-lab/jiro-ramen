// 地下のバーの画面（2026-12-24。docs/BAR_PLAN.md）: いちばん長い名前・大きな額でも、文字・ボタンが重ならず、画面からはみ出さない（iPhone の横持ち・PC）。
// 市場につないで通す試験は market.spec.ts と、サーバーの bar.test.ts
import type { Page } from '@playwright/test';
import { BAR_CLASSICS, classicDrink, type BarOp } from '@jiro/core';
import { expect, test } from './fixtures';

/* eslint-disable @typescript-eslint/no-explicit-any */
async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${test.info().project.name}-${name}.png` });
}

/** 画面を 1 枚だけ出す（市場につながない）。送った操作は window.__ops にたまる */
async function mount(page: Page, o: { money: number; level: number; holding?: number; answer?: any }): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('.app');
  await page.evaluate(async (o) => {
    const w = window as any;
    const holder = document.createElement('div');
    holder.className = 'ug-ui';
    document.querySelector('.app')!.appendChild(holder);
    w.__ops = [];
    const { BarUi } = await import(/* @vite-ignore */ '/src/underground/bar-ui.ts' as string);
    const ui = new BarUi(
      'GRAND BAR',
      {
        send: async (op: any) => (w.__ops.push(op), { t: 'res', rid: 'x', ...o.answer }),
        money: () => o.money,
        drunk: () => ({ level: o.level, soberSec: (o.level / 8) * 60 }),
        holding: () => o.holding ?? 0,
        onMix() {},
        onServe() {},
        photo: () => null,
        root: document.querySelector('.app'),
        ask: async () => null,
        onCraft() {},
        onBuy() {},
        sfx() {},
      },
      () => (w.__closed = true),
    );
    holder.appendChild(ui.el);
  }, o);
}

/** 文字・ボタンどうしの重なりと、はみ出し */
function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('.bar-panel')!;
    const pr = root.getBoundingClientRect();
    const out: string[] = [];
    if (pr.left < 0 || pr.top < 0 || pr.right > innerWidth || pr.bottom > innerHeight) out.push(`panel out ${Math.round(pr.top)}..${Math.round(pr.bottom)} / ${innerHeight}`);
    const body = root.querySelector('.bar-body')!;
    if (body.scrollWidth > body.clientWidth + 1) out.push('body scrolls sideways');
    if (body.scrollHeight > body.clientHeight + 1) out.push(`body scrolls ${body.scrollHeight - body.clientHeight}px`);
    const els = [...root.querySelectorAll<HTMLElement>('h3, .ug-shop-money, .btn, .bar-gauge > *, .bar-say, .bar-title > *, .bar-mood, .bar-foot > *, p.bar-foot, .bar-photo, .bar-name, .bar-en, .bar-facts > *, .bar-error, .bar-item, .bar-item-text > *, .bar-steps li, .bar-notes li')].filter((e) => e.getBoundingClientRect().width > 0);
    const name = (e: Element) => `${e.className || e.tagName}:${(e.textContent ?? '').slice(0, 12)}`;
    els.forEach((a, i) => {
      if (a.scrollWidth > a.clientWidth + 1 && getComputedStyle(a).display !== 'inline') out.push(`cut ${name(a)}`);
      const ra = a.getBoundingClientRect();
      if (ra.left < pr.left - 1 || ra.right > pr.right + 1) out.push(`out ${name(a)}`);
      for (const b of els.slice(i + 1)) {
        if (a.contains(b) || b.contains(a)) continue;
        const rb = b.getBoundingClientRect();
        if (Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left) > 2 && Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top) > 2) out.push(`${name(a)} × ${name(b)}`);
      }
    });
    return out;
  });
}

test('バーの画面: 6 つの用件と、おまかせ注文の 5 つの気分が並び、泥酔・大金・お金が足りない・グラスが残っているときも崩れない', async ({ page }) => {
  await mount(page, { money: 987_654_321_000, level: 0 });
  await expect(page.locator('[data-bar-item]')).toHaveCount(6);
  expect(await problems(page)).toEqual([]);
  await shot(page, 'barui-home');
  // 自分で作る: 始める前の説明
  await page.locator('[data-bar-item="craft"]').click();
  await expect(page.locator('[data-bar-craft]')).toBeEnabled();
  expect(await problems(page)).toEqual([]);
  await shot(page, 'barui-craft');
  await page.locator('[data-bar-back]').click();
  await page.locator('[data-bar-item="order"]').click();
  await expect(page.locator('[data-bar-order]')).toHaveCount(5);
  await expect(page.locator('[data-bar-gauge]')).toHaveAttribute('data-stage', 'sober');
  expect(await problems(page)).toEqual([]);
  await shot(page, 'barui-menu');
  await page.locator('[data-bar-close]').click();
  expect(await page.evaluate(() => (window as any).__closed)).toBe(true);
  await mount(page, { money: 987_654_321_000, level: 85, holding: 2 });
  await expect(page.locator('[data-bar-gauge]')).toHaveAttribute('data-stage', 'wasted');
  await expect(page.locator('[data-bar-return]')).toBeVisible();
  expect(await problems(page)).toEqual([]);
  await page.locator('[data-bar-item="order"]').click();
  await expect(page.locator('[data-bar-order="strong"]')).toBeDisabled();
  expect(await problems(page)).toEqual([]);
  await shot(page, 'barui-wasted');
  await mount(page, { money: 29_999, level: 40 });
  await page.locator('[data-bar-item="craft"]').click();
  await expect(page.locator('[data-bar-craft]')).toBeDisabled();
  await page.locator('[data-bar-back]').click();
  await page.locator('[data-bar-item="order"]').click();
  await expect(page.locator('[data-bar-order="any"]')).toBeDisabled();
  await expect(page.locator('.bar-foot')).toHaveText('お金が足りません');
  expect(await problems(page)).toEqual([]);
});

test('出された 1 杯の画面: いちばん長い名前・説明でも重ならず、受け取るボタンが画面の中にある。断られたら理由が出て、注文に戻る', async ({ page }) => {
  const longest = [...BAR_CLASSICS].sort((a, b) => b.name.length + b.say.length - a.name.length - a.say.length)[0]!;
  await mount(page, { money: 1_234_567, level: 30, answer: { ok: true, money: 1_204_567, bar: { drink: classicDrink(longest), left: 3 } } });
  await page.locator('[data-bar-item="order"]').click();
  await page.locator('[data-bar-order="sweet"]').click();
  // 二度押しても、注文は 1 回だけ
  await expect(page.locator('[data-bar-mixing]')).toBeVisible();
  await expect(page.locator('[data-bar-drink]')).toHaveAttribute('data-bar-drink', longest.name, { timeout: 8000 });
  expect(await problems(page)).toEqual([]);
  const take = (await page.locator('[data-bar-take]').boundingBox())!;
  expect(take.y + take.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await shot(page, 'barui-served');
  expect((await page.evaluate(() => (window as any).__ops)) as BarOp[]).toEqual([{ k: 'order', mood: 'sweet' }]);
  await mount(page, { money: 1_234_567, level: 0, answer: { ok: false, reason: '市場につながりませんでした。もう一度ご注文ください' } });
  await page.locator('[data-bar-item="order"]').click();
  await page.locator('[data-bar-order="any"]').click();
  await expect(page.locator('[data-bar-error]')).toContainText('もう一度ご注文ください');
  await expect(page.locator('[data-bar-order]')).toHaveCount(5);
  expect(await problems(page)).toEqual([]);
});
