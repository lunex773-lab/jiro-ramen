// 高級カジノのニム零式の画面（2026-12-23。docs/NIM_ZERO_PLAN.md）。
//   1. 4 人（長い名前・大きな額）の各場面で、文字・札・ボタンが重ならず、安全な範囲からはみ出さない（iPhone の横持ち・PC）
//   2. 決まり（core の本物）と同じ順番で様子を送り、操作が正しく送られる（FOLD の確認・CALL・RAISE の額・ツケの確認・札の提出・もう一度・席に戻る）
//   3. 秘密: ほかの人の手札・上限・ツケは様子に入らない。検証は、この端末で計算して突き合わせる
// 市場につないで 4 人で通す試験は market.spec.ts と、サーバーの nim.test.ts
import type { Page } from '@playwright/test';
import { NZ, nzAgain, nzAway, nzBet, nzCharged, nzCharges, nzGameRecord, nzGameView, nzNewTable, nzPayoutsDone, nzPlay, nzPrepared, nzProof, nzSit, nzStand, nzTick, nzView, type NzAct, type NzAction, type NzTable, type NzView } from '@jiro/core';
import { expect, test } from './fixtures';

/* eslint-disable @typescript-eslint/no-explicit-any */
const NAMES = ['大盛りラーメン大富豪亭', '復活の濃厚とんこつピストルズ', '深夜営業まんぷく亭', 'とても長い名前の会社株式会社'];
const M = 1_000_000;
const CASH = 60 * M;

/** 決まった種の乱数（手札と抽選がいつも同じ） */
function seeded(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
}

/** サーバーの代わりに 1 台を進める。u1 が席 me。最初の人は席 2（u3） */
class Table {
  t: NzTable = nzNewTable('gnz1');
  now = Date.now();
  rand = seeded(20261223);
  limits = [380 * M, 12_345 * M, 260 * M, 1_200 * M];

  tick(): this {
    this.now = Math.max(this.now, this.t.deadline);
    nzTick(this.t, this.now, this.rand, () => 'm1');
    return this;
  }
  sit(n = 4): this {
    for (let i = 0; i < n; i++) nzSit(this.t, `u${i + 1}`, NAMES[i]!, 1_000 * M, this.now);
    return this;
  }
  /** 手札を配る段階まで（手札は決めておく） */
  deal(hands = [[1, 3, 0, 2], [2, 2, 1, 0], [3, 1, 1, 2], [3, 0, 3, 1]]): this {
    if (this.t.phase === 'idle') this.sit();
    if (this.t.phase === 'lobby' || this.t.phase === 'result') this.tick();
    expect(this.t.phase).toBe('prep');
    nzPayoutsDone(this.t, this.t.payouts.map((p) => p.key));
    if (this.t.round === 1) this.t.first = 2;
    nzPrepared(this.t, this.limits.map((limit, i) => ({ pid: `u${i + 1}`, limit, cash: i === 0 ? CASH : limit })), this.now, this.rand);
    hands.forEach((h, i) => {
      const s = this.t.seats[i]!;
      s.hand = s.hand.map((c, k) => ({ p: c.p, v: h[k]! }));
    });
    expect(this.t.phase).toBe('deal');
    return this;
  }
  bet(...acts: [NzAct, number?][]): this {
    if (this.t.phase === 'deal') this.tick();
    for (const [a, to] of acts) expect(nzBet(this.t, this.t.seats[this.t.turn]!.pid, a, to, this.t.seq, this.now), `${a} ${to}`).toBeNull();
    return this;
  }
  charge(): this {
    expect(this.t.phase).toBe('closing');
    nzCharged(this.t, nzCharges(this.t).map((c) => ({ pid: c.pid, paid: c.amount, owed: c.pid === 'u1' ? Math.max(0, c.amount - CASH) : 0 })), this.now);
    this.now += NZ.introMs + 100;
    return this;
  }
  play(...vs: number[]): this {
    for (const v of vs) {
      const s = this.t.seats[this.t.turn]!;
      const c = s.hand.find((x) => x.v === v);
      expect(c, `${s.name} の手札に ${v}`).toBeTruthy();
      expect(nzPlay(this.t, s.pid, c!.p, this.t.seq, this.now)).toBeNull();
    }
    return this;
  }
  /** RAISE 2 回・1 人 FOLD の賭け（u3 → u4 → u1 → u2 の順） */
  fight(): this {
    return this.bet(['raise', 30 * M], ['call'], ['raise', 85 * M], ['fold'], ['call'], ['call']).charge();
  }
  view(pid: string | null = 'u1', watchers = 3): NzView {
    return nzView(this.t, pid, this.now, watchers);
  }
}
const at = (to: string): Table => {
  const w = new Table();
  switch (to) {
    case 'lobby':
      return w.sit(3);
    case 'deal':
      w.deal();
      w.now += NZ.lotteryMs + 1500;
      return w;
    case 'lottery':
      return w.deal();
    case 'bet':
      return w.deal().bet(['raise', 30 * M], ['call']);
    case 'bet-other':
      return w.deal().bet(['raise', 30 * M]);
    case 'closing':
      return w.deal().bet(['raise', 30 * M], ['call'], ['raise', 85 * M], ['fold'], ['call'], ['call']);
    // u3 → u4 → u1（u2 は FOLD）。1 + 3 = 4 で u1 の番
    case 'play':
      return w.deal().fight().play(1, 3);
    // 8 まで来て u1 の番（1・3・1・3・0 = 8）
    case 'tense':
      return w.deal().fight().play(1, 3, 1, 3, 0);
    case 'fall':
      return w.deal().fight().play(1, 3, 1, 3, 0, 3);
    case 'win':
      return w.deal().fight().play(1, 3, 1, 1, 3, 0, 3).tick();
    case 'result':
      return w.deal().fight().play(1, 3, 1, 3, 0, 3).tick();
    case 'final': {
      w.deal().fight().play(1, 3, 1, 1, 3, 0, 3).tick();
      w.deal([[0, 0, 1, 1], [1, 1, 1, 0], [0, 0, 0, 1], [0, 1, 1, 1]]).bet(['call'], ['call'], ['call'], ['call']).charge();
      while (w.t.phase === 'play') w.play(w.t.seats[w.t.turn]!.hand[0]!.v);
      expect(w.t.rounds.length === 1 && w.t.loser < 0).toBe(true);
      w.tick();
      w.deal().bet(['fold'], ['fold'], ['raise', 11 * M], ['fold']);
      while (w.t.phase !== 'final') w.t.phase === 'closing' ? w.charge() : w.tick();
      return w;
    }
  }
  throw new Error(to);
};

/** 画面を 1 枚だけ出す（市場につながない）。操作は window.__nzOps にたまる */
async function mount(page: Page, view: NzView, fx = 'off'): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('.app');
  await page.evaluate(
    async ({ view, money, fx }: { view: any; money: number; fx: string }) => {
      document.querySelectorAll('.cas').forEach((e) => e.remove());
      const holder = document.createElement('div');
      holder.className = 'ug-ui ug-seated';
      document.querySelector('.app')!.appendChild(holder);
      const w = window as any;
      w.__nzOps = [];
      w.__nzSfx = [];
      w.__nzFx = fx;
      const { NimUi } = await import(/* @vite-ignore */ '/src/underground/nim-ui.ts' as string);
      const ui = new NimUi(
        {
          act: async (a: unknown) => (w.__nzOps.push(a), w.__nzOk ?? true),
          leave: () => w.__nzOps.push('leave'),
          close: () => w.__nzOps.push('close'),
          sit: () => w.__nzOps.push('sit'),
          money: () => money,
          history: async () => w.__nzHist ?? [],
          stats: async () => w.__nzMe ?? null,
          proof: async (n: number) => w.__nzProofs?.[n] ?? null,
          play: (id: string) => w.__nzSfx.push(id),
          say() {},
        },
        () => w.__nzFx,
      );
      w.__nz = ui;
      holder.appendChild(ui.el);
      // いま届いたことにする（端末の時計とのずれは様子の now から直す）
      w.__nzView = (v: any) => {
        const d = Date.now() - v.now;
        ui.update({ ...v, now: v.now + d, startAt: v.startAt + d, deadline: v.deadline ? v.deadline + d : 0 });
      };
      w.__nzView(view);
      const loop = () => {
        ui.tick();
        requestAnimationFrame(loop);
      };
      loop();
    },
    { view, money: CASH, fx },
  );
  await page.waitForTimeout(250);
}

const send = (page: Page, v: NzView) => page.evaluate((v) => (window as any).__nzView(v), v);
const ops = (page: Page): Promise<(NzAction | string)[]> => page.evaluate(() => (window as any).__nzOps);
const sfx = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).__nzSfx);

async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${test.info().project.name}-${name}.png` });
}

/** 見える部品どうしの重なりと、安全な範囲からのはみ出し */
function overlaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('[data-nz-panel]')!;
    const sel = '.nz-card, .cas-chip, .nz-name, .nz-net, .nz-act, .cas-av, .nz-won, .nz-gauge, .nz-stake:not(.off), .nz-last:not(.off) span, .nz-line, .nz-b, .nz-p small, .nz-backs small, .nz-empty, .cas-btn, .cas-coin, .cas-info, .cas-money, .cas-bar-label, .nz-clock, .nz-betinfo > span, .nz-amt, .nz-raise.none, .nz-board, .nz-owed';
    const els = [...root.querySelectorAll<HTMLElement>(sel)].filter((e) => {
      const r = e.getBoundingClientRect();
      if (getComputedStyle(e).visibility === 'hidden') return false;
      if (r.width === 0 || r.height === 0 || e.textContent === '') return r.width > 0 && r.height > 0 && e.matches('.cas-coin, .nz-card');
      // 結果の表の下に隠れている部品は数えない
      const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
      const over = top?.closest('.nz-board');
      return !over || over.contains(e);
    });
    const name = (e: Element) => {
      const seat = e.closest('[data-nz-seat]');
      return `${e.className.toString().split(' ')[0]}${seat ? `@${seat.getAttribute('data-nz-seat')}` : ''}:${(e.textContent ?? '').slice(0, 14)}`;
    };
    const res: string[] = [];
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const a = els[i]!;
        const b = els[j]!;
        if (a.contains(b) || b.contains(a)) continue;
        if (a.classList.contains('nz-card') && b.classList.contains('nz-card') && a.closest('.nz-backs, .nz-trail') && a.closest('.nz-backs, .nz-trail') === b.closest('.nz-backs, .nz-trail')) continue;
        // 履歴の札には、出した人のしるしが少しかかる
        if (a.closest('.nz-p') && a.closest('.nz-p') === b.closest('.nz-p')) continue;
        const over = [a, b].find((x) => x.closest('.nz-board'));
        const under = over === a ? b : a;
        if (over && !under.closest('.nz-seat.mine, .cas-controls, .cas-top')) continue;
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

const SCENES: [string, string, string | null][] = [
  ['4 人を待つ', 'lobby', 'u1'],
  ['最初の人の抽選', 'lottery', 'u1'],
  ['手札の確認', 'deal', 'u1'],
  ['賭ける（自分の番）', 'bet', 'u1'],
  ['賭ける（ほかの人の番）', 'bet-other', 'u1'],
  ['賭け金の確定', 'closing', 'u1'],
  ['札を出す（自分の番）', 'play', 'u1'],
  ['合計 8', 'tense', 'u1'],
  ['降りた人から見た札の番', 'tense', 'u2'],
  ['決着', 'fall', 'u1'],
  ['ラウンドの結果', 'result', 'u1'],
  ['ラウンドの結果（勝ち）', 'win', 'u1'],
  ['総合結果', 'final', 'u1'],
  ['観戦（待っている）', 'lobby', null],
  ['観戦（賭ける）', 'bet', null],
  ['観戦（札の番）', 'tense', null],
  ['観戦（総合結果）', 'final', null],
];

for (const [label, key, pid] of SCENES) {
  test(`ニム零式の画面が重ならない: ${label}`, async ({ page }) => {
    const w = at(key);
    await mount(page, w.view(pid));
    await page.waitForTimeout(300);
    if (key === 'play' && pid === 'u1') await page.locator('[data-nz-card="0"]').click();
    if (key === 'tense' && pid === 'u1') await page.locator('[data-nz-card="3"]').click();
    await shot(page, `nz-${key}${pid === null ? '-watch' : pid === 'u1' ? '' : `-${pid}`}`);
    const bad = (await overlaps(page)).filter((o) => !/^cas-av@(\d):.* × (nz-name|cas-chip|nz-net)@\1/.test(o));
    expect(bad, bad.join('\n')).toEqual([]);
  });
}

test('ニム零式の操作: FOLD の確認・CALL・RAISE の額・ツケの確認・札の提出・もう一度が正しく送られる', async ({ page }) => {
  const w = at('bet');
  await mount(page, w.view());
  const el = page.locator('[data-nz-panel]');
  // はじめの額は、いまの 1 人の賭け金の 1 単位上
  await expect(el.locator('[data-nz-amount]')).toHaveValue('3100');
  await expect(el.locator('[data-nz-raise]')).toHaveAttribute('data-nz-raise', String(31 * M));
  await el.locator('[data-nz-coin="10000000"]').click();
  await expect(el.locator('[data-nz-amount]')).toHaveValue('4100');
  await el.locator('[data-nz-minus]').click();
  await expect(el.locator('[data-nz-amount]')).toHaveValue('4000');
  // 打った額は単位に丸め、残っている全員が払える額（いちばん少ない人の 2.6 億）を超えない
  await el.locator('[data-nz-amount]').fill('4560');
  await el.locator('[data-nz-amount]').blur();
  await expect(el.locator('[data-nz-amount]')).toHaveValue('4500');
  await el.locator('[data-nz-raise]').click();
  expect(await ops(page)).toEqual([{ k: 'bet', a: 'raise', to: 45 * M, seq: w.t.seq }]);
  await el.locator('[data-nz-max]').click();
  await expect(el.locator('[data-nz-amount]')).toHaveValue('26000');
  await expect(el.locator('[data-nz-plus]')).toBeDisabled();
  // 所持金（6,000 万）を超える分はツケ。もう一度押して確かめてから送る
  await el.locator('[data-nz-raise]').click();
  await expect(el.locator('[data-nz-raise]')).toContainText('ツケで RAISE');
  await expect(el.locator('.nz-betinfo')).toContainText('¥2億 がツケ（未払金）になります');
  expect(await ops(page)).toHaveLength(1);
  await page.waitForTimeout(400);
  await el.locator('[data-nz-raise]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'bet', a: 'raise', to: 260 * M, seq: w.t.seq });
  // CALL は 3,000 万（所持金で足りるので確かめない）
  await el.locator('[data-nz-call]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'bet', a: 'call', seq: w.t.seq });
  // FOLD は必ず確かめる。すぐ続けて押した 2 回目は数えない
  const n = (await ops(page)).length;
  await el.locator('[data-nz-fold]').dblclick();
  expect(await ops(page)).toHaveLength(n);
  await expect(el.locator('.nz-betinfo')).toContainText('参加費など ¥1,000万 は戻りません');
  await page.waitForTimeout(400);
  await el.locator('[data-nz-fold]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'bet', a: 'fold', seq: w.t.seq });

  // RAISE を使い切ったら押せない（FOLD と CALL はできる）
  const r = new Table().deal().bet(['raise', 11 * M], ['raise', 12 * M]);
  r.t.raises = NZ.raises;
  await send(page, r.view());
  await expect(el.locator('[data-nz-raise]')).toBeDisabled();
  await expect(el.locator('.nz-raise.none')).toContainText('4 回まで');
  await expect(el.locator('[data-nz-call]')).toBeEnabled();

  // 札: 番でないときも先に選べるが、提出のボタンは番の人にだけ出る
  const p = at('tense');
  const other = new Table().deal().fight().play(1);
  await send(page, other.view());
  await el.locator('[data-nz-card="0"]').click();
  await expect(el.locator('[data-nz-submit]')).toHaveCount(0);
  await expect(el.locator('.cas-bar')).toContainText('0 を選んでいます');
  await send(page, p.view());
  const submit = el.locator('[data-nz-submit]');
  await expect(el.locator('.nz-card-b.bad')).toHaveCount(2);
  await el.locator('[data-nz-card="3"]').click();
  await expect(submit).toHaveText('3 を提出する');
  await expect(submit).toHaveClass(/danger/);
  await el.locator('[data-nz-card="0"]').click();
  await expect(submit).not.toHaveClass(/danger/);
  await submit.click();
  const zero = p.t.seats[0]!.hand.find((c) => c.v === 0)!;
  expect((await ops(page)).at(-1)).toEqual({ k: 'play', p: zero.p, seq: p.t.seq });

  // 総合結果: 自分の現金・負債・合計。もう一度は、お金の移動が済んでから
  const f = at('final');
  await send(page, f.view());
  await expect(el.locator('[data-nz-totalrow]')).toHaveCount(4);
  await expect(el.locator('[data-nz-again]')).toBeDisabled();
  nzPayoutsDone(f.t, f.t.payouts.map((x) => x.key));
  await send(page, f.view());
  const mine = f.view().totals.find((x) => x.seat === 0)!;
  await expect(el.locator('[data-nz-mine]')).toHaveAttribute('data-nz-mine', String(mine.net));
  const m = f.view().mine!;
  expect(m.cash - m.debt).toBe(mine.net);
  await expect(el.locator('[data-nz-cash]')).toHaveAttribute('data-nz-cash', String(m.cash));
  await expect(el.locator('[data-nz-debt]')).toHaveText('+¥25,000,000');
  await el.locator('[data-nz-again]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'again', on: true });
  expect(nzAgain(f.t, 'u1', true, 1_000 * M, f.now)).toBeNull();
  await send(page, f.view());
  await el.locator('[data-nz-unagain]').click();
  expect((await ops(page)).at(-1)).toEqual({ k: 'again', on: false });
});

test('ニム零式の秘密と観戦: ほかの人の手札・上限・ツケは様子に入らない。途中からの観戦・席を離れた人・切断の表示', async ({ page }) => {
  const w = at('tense');
  const v = w.view(null);
  expect([v.hand, v.limit, v.cash, v.owed, v.cap, v.me]).toEqual([null, 0, 0, 0, 0, -1]);
  // 様子の中の札の位置は、場に出た札だけ（残りの手札の位置・数字はどこにもない）
  const text = JSON.stringify(w.view('u3'));
  expect(text).not.toContain(String(w.limits[0]));
  expect(text).not.toContain(String(w.limits[1]));
  expect(w.view('u3').seats.every((s) => !('hand' in s!))).toBe(true);
  await mount(page, v);
  const el = page.locator('[data-nz-panel]');
  await expect(el.locator('[data-nz-watching]')).toBeVisible();
  await expect(el.locator('[data-nz-watchers]')).toHaveText('観戦 3 人');
  await expect(el.locator('[data-nz-total]')).toHaveText('8');
  await expect(el.locator('[data-nz-plays] .nz-p')).toHaveCount(5);
  await expect(el.locator('[data-nz-card], [data-nz-submit], [data-nz-betbox], [data-nz-leave], [data-nz-money]')).toHaveCount(0);
  await expect(el.locator('[data-nz-left]')).toHaveCount(4);
  await el.locator('[data-nz-close]').click();
  expect(await ops(page)).toEqual(['close']);
  // 待っている卓なら、観戦の画面から座れる
  await send(page, at('lobby').view(null));
  await el.locator('[data-nz-sit]').click();
  expect((await ops(page)).at(-1)).toBe('sit');
  // 切断した人・席を立った人
  nzAway(w.t, 'u4', true, w.now);
  await send(page, w.view());
  await expect(el.locator('[data-nz-seat="3"] .nz-act')).toContainText('切断中');
  nzStand(w.t, 'u1', w.now);
  await send(page, w.view());
  await expect(el.locator('[data-nz-submit]')).toHaveCount(0);
  await el.locator('[data-nz-back]').click();
  expect((await ops(page)).at(-1)).toBe('sit');
});

test('ニム零式のシャッフルの検証・ルール・戦績と履歴が開く', async ({ page }) => {
  const w = new Table().deal();
  await mount(page, w.view());
  const el = page.locator('[data-nz-panel]');
  w.fight();
  await send(page, w.view());
  w.play(1, 3, 1, 3, 0);
  await send(page, w.view());
  w.play(3).tick();
  await send(page, w.view());
  const good = nzProof(w.t, 1, 'u1')!;
  // 受け取った封印を変えた・数字を変えた・届かなかった、のどれも見抜く
  const bad = { ...good, open: good.open.map((o, i) => (i === 0 ? { ...o, v: (o.v + 1) % 4 } : o)) };
  const open = async (proof: unknown) => {
    await page.evaluate((p) => ((window as any).__nzProofs = { 1: p }), proof);
    await el.locator('[data-nz-proof]').click();
  };
  await open(bad);
  await expect(el.locator('[data-nz-proofrow="ng"]')).toContainText('一致しません');
  await el.locator('[data-nz-sheet-close]').click();
  await open(null);
  await expect(el.locator('[data-nz-proofrow="none"]')).toBeVisible();
  await el.locator('[data-nz-sheet-close]').click();
  // 手札は試験のために差し替えてあるので、差し替える前の数字に戻して確かめる
  expect(good.open.length).toBe(new Set([...w.t.rounds[0]!.plays.map((x) => x.p), ...good.open.filter((o) => o.mine).map((o) => o.p)]).size);
  await el.locator('[data-nz-help]').click();
  await expect(el.locator('[data-nz-sheet]')).toContainText('払えなければ破産します');
  await expect(el.locator('[data-nz-sheet]')).toContainText('合計を 10 以上にした人が負け');
  await page.waitForTimeout(200);
  await shot(page, 'nz-help');
  await el.locator('[data-nz-sheet-close]').click();
  const f = at('final');
  const g = nzGameView(nzGameRecord(f.t, Date.now() - 3_600_000)!, 'u1');
  expect(JSON.stringify(g)).not.toContain('"pid"');
  await page.evaluate(
    (g) => {
      const w = window as any;
      w.__nzHist = [g];
      w.__nzMe = { week: '2026-12-21', nz: { m: 12, r: 36, w: 14, l: 9, d: 2, f: 11, bet: 1_234_000_000, got: 1_456_500_000, wk: '2026-12-21', wr: 9, wNet: -45_000_000 } };
    },
    g as any,
  );
  await el.locator('[data-nz-stats]').click();
  await expect(el.locator('[data-nz-statg]')).toContainText('+¥2億2,250万');
  await expect(el.locator('[data-nz-statg]')).toContainText('12 局・36 ラウンド');
  await el.locator('[data-nz-game] summary').click();
  await expect(el.locator('.nz-game-r')).toHaveCount(3);
  await expect(el.locator('.nz-game-r').first()).toContainText('RAISE ¥8,500万');
  await page.waitForTimeout(200);
  await shot(page, 'nz-stats');
});

test('ニム零式の演出: 札が飛んで合計が 1 つずつ増え、10 に届くと敗北の演出。音が鳴り、曲が張りつめる', async ({ page }) => {
  test.setTimeout(60_000);
  const w = at('closing');
  await mount(page, w.view(), 'normal');
  const el = page.locator('[data-nz-panel]');
  w.charge();
  w.now -= NZ.introMs;
  await send(page, w.view());
  await expect(page.locator('[data-nz-big="lock"]')).toBeVisible();
  await page.waitForTimeout(500);
  await shot(page, 'nz-fx-lock');
  w.now += NZ.introMs + 100;
  w.play(1, 3, 1, 3);
  await send(page, w.view());
  // 合計は 0 から 1 つずつ
  await expect(el.locator('[data-nz-total]')).toHaveText('8', { timeout: 5000 });
  expect(await page.evaluate(() => (window as any).__nz.bgmEnergy())).toBe(1);
  w.play(0);
  await send(page, w.view());
  await page.waitForTimeout(450);
  await shot(page, 'nz-fx-zero');
  w.play(3);
  await send(page, w.view());
  await expect(page.locator('[data-nz-big="fall"]')).toBeVisible({ timeout: 4000 });
  await page.waitForTimeout(350);
  await shot(page, 'nz-fx-fall');
  await expect(el.locator('[data-nz-total]')).toHaveText('11');
  const ids = await sfx(page);
  for (const id of ['nzLock', 'nzPlace', 'nzCount', 'nzZero', 'nzTense', 'nzFall']) expect(ids, id).toContain(id);
  // 勝った人の画面: 収支が数え上がる
  const x = at('fall');
  await send(page, x.view('u3'));
  x.tick();
  await send(page, x.view('u3'));
  await expect(page.locator('.nz-big.win')).toBeVisible();
  await page.waitForTimeout(700);
  await shot(page, 'nz-fx-win');
  await expect(page.locator('.nz-big.win')).toHaveCount(0, { timeout: 6000 });
});

test('ニム零式の参加の確認: 参加費・ツケ・席の様子が出て、座る・観戦・やめるを選べる', async ({ page }) => {
  await mount(page, at('lobby').view(null));
  const open = (v: NzView | null) =>
    page.evaluate(async (v) => {
      const { nimDialog } = await import(/* @vite-ignore */ '/src/underground/nim-ui.ts' as string);
      (window as any).__nzPick = 'まだ';
      void nimDialog(document.querySelector('.app') as HTMLElement, 'ニム零式', v ?? undefined).then((x: unknown) => ((window as any).__nzPick = x));
    }, v);
  const d = page.locator('[data-nz-dialog]');
  const pick = () => page.evaluate(() => (window as any).__nzPick);
  await open(at('lobby').view(null));
  await expect(d).toContainText('参加費 ¥10,000,000 × 3 ラウンド');
  await expect(d).toContainText('払えなければ破産します');
  await expect(d.locator('[data-nz-state]')).toHaveText('4 人そろうのを待っています（あと 1 人）');
  await page.waitForTimeout(300);
  await shot(page, 'nz-dialog');
  // 下のボタンは、背の低い画面でも見えている
  for (const b of ['cancel', 'watch', 'join']) await expect(d.locator(`[data-nz-${b}]`)).toBeInViewport({ ratio: 1 });
  await d.locator('[data-nz-join]').click();
  expect(await pick()).toBe('sit');
  await open(at('bet').view(null));
  await expect(d.locator('[data-nz-join]')).toBeDisabled();
  await d.locator('[data-nz-watch]').click();
  expect(await pick()).toBe('watch');
  await open(null);
  await expect(d.locator('[data-nz-watch]')).toBeDisabled();
  await d.locator('[data-nz-cancel]').click();
  expect(await pick()).toBeNull();
});

test('ニム零式の曲（オーナーが作った曲。2026-12-23）: 本物のファイルが読め、つなぎ目で同じ音が重なり、途切れず、音割れしない', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p);
    const { GREEN_FELT } = (await load('/src/audio/bgm/tracks.ts')) as any;
    const { renderBgm } = (await load('/src/audio/bgm/engine.ts')) as any;
    const sr = 44100;
    const ctx = new OfflineAudioContext(2, sr, sr);
    const bufs: AudioBuffer[] = await Promise.all(GREEN_FELT.urls.map(async (u: string) => ctx.decodeAudioData(await (await fetch(u)).arrayBuffer())));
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
    const out: AudioBuffer = await renderBgm('nim', 36);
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
  // 始まりの 24 秒は、6 秒ごとの一打の余韻だけの静かな所（もとの曲から）。途切れると 0 になる
  expect(r.min).toBeGreaterThan(0.004);
  expect(r.avg).toBeGreaterThan(0.05);
});
