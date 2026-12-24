// 自分で作るカクテルと、作品の画面（docs/BAR_PLAN.md 2 回目 2026-12-24）:
//   1. 制作の全工程（いちばん多い材料・長い名前）で、文字・ボタン・計器が重ならず、画面からはみ出さない（iPhone の横持ち・PC）
//   2. 途中の工程から始めても（通信が切れて戻ったとき）、その工程の画面が出る
//   3. インベントリ・おすすめ・展示・順位・くわしい画面も同じく崩れない
// 市場につないで通す試験は market.spec.ts「地下のバー（2回目）」と、サーバーの bar-craft.test.ts
import type { Page } from '@playwright/test';
import { arrangeShow, BAR_CLASSICS, BAR_LIQUIDS, craftOrder, craftRecord, makeWork, nextStage, perfectRecord, workFor, type BarAnswer, type BarTech, type BarWork, type CraftStep } from '@jiro/core';
import { expect, test } from './fixtures';

/* eslint-disable @typescript-eslint/no-explicit-any */
const LONG = 'とても長い名前のラーメン株式会社大宮店';

async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${test.info().project.name}-${name}.png` });
}

/** 名前の長い材料を 7 つ（上限）使う 1 杯の、ちょうどよい操作 */
function steps(tech: BarTech): CraftStep[] {
  const long = [...BAR_LIQUIDS].sort((a, b) => b.name.length - a.name.length || a.id.localeCompare(b.id)).slice(0, 7);
  const r = perfectRecord({ parts: long.map((l, i) => [l.id, 10 + i]), tech, ice: 'crushed', glass: 'hurricane', garnish: ['orangeslice', 'cinnamon', 'saltrim'] }, 4242);
  const all: Record<string, CraftStep> = {
    mat: { s: 'mat', tech, parts: r.parts },
    pour: { s: 'pour', h: r.holds },
    mix: { s: 'mix', b: r.beats },
    glass: { s: 'glass', glass: r.glass },
    ice: { s: 'ice', ice: r.ice, chill: r.chill },
    deco: { s: 'deco', g: r.deco },
    serve: { s: 'serve', hold: r.serve },
  };
  return craftOrder(tech, r.parts).map((s) => all[s]!);
}

/** 描く道具（本物の World の画面）を 1 度だけ用意する */
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('.app');
  await page.evaluate(async () => {
    const w = window as any;
    const app = document.querySelector('.app')!;
    app.replaceChildren();
    const cv = document.createElement('canvas');
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    const over = document.createElement('div');
    const ui = document.createElement('div');
    ui.className = 'ug-ui';
    app.append(cv, over, ui);
    const { World } = await import(/* @vite-ignore */ '/src/render/world.ts' as string);
    w.__r = new World(cv, over, 'low').renderer;
    w.__ui = ui;
  });
}

/** 制作の画面を、済んだ工程から始める */
async function craft(page: Page, done: CraftStep[], work?: { work: BarWork; tip: string }): Promise<void> {
  await page.evaluate(
    async ({ done, work }) => {
      const w = window as any;
      w.__stop?.();
      const { CraftStage } = await import(/* @vite-ignore */ '/src/underground/craft-stage.ts' as string);
      const { CraftUi } = await import(/* @vite-ignore */ '/src/underground/craft-ui.ts' as string);
      const P = await import(/* @vite-ignore */ '/src/render/drink-portrait.ts' as string);
      const ui = new CraftUi(
        new CraftStage(w.__r),
        { seed: 4242, steps: done, left: 45_000 },
        {
          send: async () => ({ ok: true, ...(work ? { bar: { ...work, best: ['week', 'month', 'all'] } } : {}) }),
          quit: async () => ({ ok: true }),
          taste: async () => ({ ok: true }),
          photo: (l: string, n: number) => P.drinkPortrait(w.__r, l, n),
          garnish: (id: string, n: number) => P.garnishPortrait(w.__r, id, n),
          sfx() {},
          root: document.querySelector('.app'),
        },
        () => {},
      );
      w.__ui.replaceChildren(ui.el);
      ui.mounted();
      let on = true;
      let last = performance.now();
      const loop = () => {
        if (!on) return;
        const n = performance.now();
        ui.draw(Math.min(0.1, (n - last) / 1000), (st: any) => st.render());
        last = n;
        requestAnimationFrame(loop);
      };
      loop();
      w.__stop = () => ((on = false), ui.dispose());
    },
    { done, work },
  );
}

/** 作品の画面を出す */
async function works(page: Page, kind: string, ans: Record<string, BarAnswer>, first?: BarWork): Promise<void> {
  await page.evaluate(
    async ({ kind, ans, first }) => {
      const w = window as any;
      w.__stop?.();
      w.__stop = undefined;
      const { WorksPane } = await import(/* @vite-ignore */ '/src/underground/works-ui.ts' as string);
      const P = await import(/* @vite-ignore */ '/src/render/drink-portrait.ts' as string);
      const pane = new WorksPane(kind, {
        root: document.querySelector('.app'),
        ask: async (v: string) => (ans as any)[v],
        photo: (l: string, n: number) => P.drinkPortrait(w.__r, l, n),
        tick() {},
        drop: async () => ({ ok: true }),
        ...(first ? { first } : {}),
        bar: { why: () => '', drink() {} },
      });
      const panel = document.createElement('div');
      panel.className = 'modal ug-shop bar-panel';
      const head = document.createElement('div');
      head.className = 'ug-shop-head bar-head';
      head.innerHTML = '<h3>🍸 地下のバー</h3><span class="ug-shop-money">所持金 ¥987,654,321,000</span><button class="btn ghost">閉じる</button>';
      const body = document.createElement('div');
      body.className = 'bar-body';
      body.append(pane.el);
      panel.append(head, body);
      const back = document.createElement('div');
      back.className = 'modal-overlay ug-shop-overlay';
      back.append(panel);
      w.__ui.replaceChildren(back);
    },
    { kind, ans, first },
  );
}

/** 文字・ボタンどうしの重なり・切れ・はみ出し（スクロールで隠れている所は除く） */
function problems(page: Page, root: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const root = document.querySelector<HTMLElement>(sel)!;
    const out = new Set<string>();
    const seen = (e: Element) => {
      const r = e.getBoundingClientRect();
      let [l, t, rt, b] = [r.left, r.top, r.right, r.bottom];
      for (let p = e.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowY === 'visible') continue;
        const c = p.getBoundingClientRect();
        [l, t, rt, b] = [Math.max(l, c.left), Math.max(t, c.top), Math.min(rt, c.right), Math.min(b, c.bottom)];
        if (p === root) break;
      }
      return { l, t, r: rt, b, full: r };
    };
    const own = (e: Element) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim() !== '');
    const sticky = root.querySelector('.wk-acts');
    const els = [...root.querySelectorAll<HTMLElement>('*')]
      .filter((e) => (own(e) || e.matches('button, .craft-gauge, .craft-ring')) && getComputedStyle(e).visibility !== 'hidden')
      .map((e) => ({ e, r: seen(e) }))
      .filter(({ r }) => r.r - r.l > 1 && r.b - r.t > 1);
    const name = (e: Element) => `${e.className || e.tagName}:${(e.textContent ?? '').slice(0, 14)}`;
    els.forEach(({ e: a, r: ra }, i) => {
      // 会社の名前は、長ければ「…」で省く（くわしい画面では全部出る）
      const cs = getComputedStyle(a);
      if (own(a) && a.scrollWidth > a.clientWidth + 1 && cs.display !== 'inline' && cs.textOverflow !== 'ellipsis') out.add(`cut ${name(a)}`);
      if (ra.full.left < -1 || ra.full.right > innerWidth + 1) out.add(`out ${name(a)}`);
      for (const { e: b, r: rb } of els.slice(i + 1)) {
        if (a.contains(b) || b.contains(a)) continue;
        // 下に貼り付くボタンの行は、流れてくる文を隠す（背景が不透明）
        if (sticky && sticky.contains(a) !== sticky.contains(b)) continue;
        if (Math.min(ra.r, rb.r) - Math.max(ra.l, rb.l) > 2 && Math.min(ra.b, rb.b) - Math.max(ra.t, rb.t) > 3) out.add(`${name(a)} × ${name(b)}`);
      }
    });
    return [...out];
  }, root);
}

test('自分で作る: 全工程の画面（材料 7 つ・長い名前）と出来上がりの札で、文字・ボタンが重ならない', async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  const el = page.locator('[data-craft]');
  const check = async (what: string) => {
    expect(await problems(page, '.craft'), what).toEqual([]);
    await shot(page, `craftui-${what}`);
  };
  // 材料: 5 つの棚
  await craft(page, []);
  for (const cat of ['base', 'liqueur', 'juice', 'syrup', 'mixer']) {
    await el.locator(`[data-craft-cat="${cat}"]`).click();
    await expect(el.locator('[data-craft-liquid]').first()).toBeVisible();
    await check(`mat-${cat}`);
  }
  // 途中から始めると、その工程の画面になる
  for (const tech of ['shake', 'build', 'stir', 'blend'] as const) {
    const all = steps(tech);
    for (let i = tech === 'shake' || tech === 'build' ? 1 : 2; i < (tech === 'shake' || tech === 'build' ? all.length : 3); i++) {
      const done = all.slice(0, i);
      const at = nextStage(done)!;
      await craft(page, done);
      await expect(el).toHaveAttribute('data-craft', at);
      await expect(el.locator('[data-craft-panel] button').first()).toBeVisible();
      await check(`${tech}-${at}`);
    }
  }
  // 出来上がり
  const all = steps('shake');
  const rec = craftRecord({ seed: 4242, steps: all }, 30)!;
  const made = makeWork('w1', LONG, rec, Date.now());
  await craft(page, all.slice(0, -1), { work: workFor(made.work, true), tip: made.tip });
  const push = el.locator('[data-craft-hold="serve"]');
  await expect(push).toBeEnabled();
  const b = (await push.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.up();
  await expect(el.locator('[data-craft-result]')).toBeVisible();
  await expect(el.locator('[data-craft-score]')).toHaveText(made.work.s.toFixed(2));
  await expect(el.locator('[data-craft-end="taste"]')).toBeVisible();
  await page.waitForTimeout(600);
  await check('result');
});

test('作品の画面: インベントリ・おすすめ・展示・順位・くわしい画面で、文字・ボタンが重ならない', async ({ page }) => {
  test.setTimeout(150_000);
  await open(page);
  const list = BAR_CLASSICS.slice(0, 14).map((c, i) => ({ ...makeWork(`w${i}`, i % 2 ? LONG : 'ライバル亭', { ...perfectRecord(c, 50 + i), serve: 150 + i * 70 }, Date.now() - i * 40 * 86_400_000).work, st: [4 * (99_000 + i), 99_000 + i] as [number, number], or: 12_345 }));
  const other = list.map((w) => workFor(w, false));
  const row = (rank: number, by: string, me = false) => ({ rank, by, ...(me ? { me: true as const } : {}), v: 123_456, made: 98_765, top: 99.87 });
  const board = (v: 'all' | 'week' | 'month'): BarAnswer => ({ v, rows: other.map((w, i) => ({ rank: i + 1, w })), mine: { rank: 123_456, w: workFor(list[1]!, true) } });
  const makers = (v: 'made' | 'maker'): BarAnswer => ({ v, rows: list.map((_, i) => row(i + 1, i % 2 ? LONG : 'ライバル亭')), mine: row(123_456, LONG, true) });
  const ans: Record<string, BarAnswer> = {
    inv: { v: 'inv', works: list.map((w) => workFor(w, true)), made: 12_345, orders: 98_765, paid: 987_654_000 },
    show: { v: 'show', items: arrangeShow({ top: other.slice(0, 3), week: other.slice(3, 6), fame: other.slice(6, 7), new: other.slice(7, 10), pick: other }) },
    all: board('all'),
    week: board('week'),
    month: board('month'),
    made: makers('made'),
    maker: makers('maker'),
  };
  const check = async (what: string) => {
    await page.waitForTimeout(400);
    expect(await problems(page, '.bar-panel'), what).toEqual([]);
    await shot(page, `works-${what}`);
  };
  await works(page, 'inv', ans);
  await expect(page.locator('[data-work]')).toHaveCount(list.length);
  await check('inv');
  await page.locator('[data-work]').nth(1).click({ timeout: 20_000 });
  await expect(page.locator('.wk-detail')).toBeVisible();
  await check('mine');
  for (const kind of ['rec', 'show'] as const) {
    await works(page, kind, ans);
    await expect(page.locator('[data-work]').first()).toBeVisible();
    await check(kind);
  }
  await works(page, 'show', ans, other[3]);
  await expect(page.locator('.wk-detail')).toBeVisible();
  await check('other');
  await works(page, 'board', ans);
  for (const v of ['all', 'week', 'month', 'made', 'maker']) {
    await page.locator(`[data-works-board="${v}"]`).click();
    await expect(page.locator(`[data-works-rows="${v}"]`)).toBeVisible();
    await check(`board-${v}`);
  }
});
