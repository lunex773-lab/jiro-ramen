// E2E の共通の準備: 偶然の爆発事故（初回は1日1.0%）を止める印をページに付ける（何日も営業するテストが偶然で失敗しないように）。
// 爆発のテストは開発用の欄から強制で起こすので影響しない。localStorage を消して読み直しても、ページを開くたびに付け直す
import { test as base, expect } from '@playwright/test';

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('jiro.test.noRandomAccident', '1');
      } catch {
        // 使えないときは何もしない
      }
    });
    // iPhone の安全な範囲（切り欠き・ホームバー）を真似る: SAFE_AREA="上,右,下,左"（px）。env(safe-area-inset-*) はブラウザでは 0 なので、変数を上書きする
    const sa = process.env.SAFE_AREA;
    if (sa) {
      const [t, r, b, l] = sa.split(',').map((x) => Number(x) || 0);
      await page.addInitScript((css) => {
        const add = () => {
          const st = document.createElement('style');
          st.textContent = css;
          document.head.appendChild(st);
        };
        if (document.head) add();
        else document.addEventListener('DOMContentLoaded', add);
      }, `:root, .app { --sat: ${t}px !important; --sar: ${r}px !important; --sab: ${b}px !important; --sal: ${l}px !important; }`);
    }
    await use(page);
  },
});

export { expect };
export type { Locator, Page, Request, WebSocketRoute } from '@playwright/test';
