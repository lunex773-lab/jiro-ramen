// 自分で作るカクテルの「手」（craft.spec.ts・market.spec.ts）: 絵の上の指の動きを、本物と同じポインターの出来事で作る。
// 本物の指と同じく 8ms ごとに動く。画面が遅れて間があいた分は、本物のブラウザーがまとめて届けるのと同じように、そのときの時刻を付けて順に出す
import { expect, type Locator } from '@playwright/test';

// スマホを縦に持つと、ゲームは画面全体を 90° 回して描く（game/orientation.ts）。指の道すじも同じだけ回す
const view = (el: Locator) => el.locator('[data-craft-view]');

/** 指を置いて、道すじ path（絵の大きさに対する割合 [ms, x, y]）のとおりに動かす。lift = 最後に離す */
async function drag(el: Locator, path: readonly (readonly [number, number, number])[], lift = true): Promise<void> {
  await view(el).evaluate(
    async (v, { path, lift }) => {
      const O = await import(/* @vite-ignore */ '/src/game/orientation.ts' as string);
      return new Promise<void>((ok) => {
        const r = O.viewRect(v);
        const at = (t: number): [number, number] => {
          let i = path.findIndex((p) => p[0] >= t);
          if (i < 0) i = path.length - 1;
          const b = path[i]!;
          const a = path[Math.max(0, i - 1)]!;
          const k = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 1;
          return [r.left + r.width * (a[1] + (b[1] - a[1]) * k), r.top + r.height * (a[2] + (b[2] - a[2]) * k)];
        };
        const fire = (type: string, t: number) => {
          const [x, y] = at(t);
          const c = O.isRotated() ? { clientX: O.viewSize().height - y, clientY: x } : { clientX: x, clientY: y };
          const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', ...c });
          Object.defineProperty(e, 'timeStamp', { value: t0 + t });
          v.dispatchEvent(e);
        };
        const t0 = performance.now();
        const end = path[path.length - 1]![0];
        fire('pointerdown', 0);
        let last = 0;
        const tm = window.setInterval(() => {
          const t = Math.min(end, performance.now() - t0);
          while (last + 8 < t) fire('pointermove', (last += 8));
          if (t < end) return;
          fire('pointermove', end);
          window.clearInterval(tm);
          if (lift) fire('pointerup', end);
          ok();
        }, 8);
      });
    },
    { path, lift },
  );
}
/** 指を離す */
export async function lift(el: Locator): Promise<void> {
  await view(el).evaluate((v) => v.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch' })));
}

/** 下へ引いて傾けたまま（離さない）。depth = 引く長さ（絵の高さに対する割合） */
export const tilt = (el: Locator, depth: number, ms = 300): Promise<void> => drag(el, [[0, 0.4, 0.2], [ms, 0.4, 0.2 + depth]], false);

/** 傾けて ms 待ち、離す */
export async function pour(el: Locator, depth: number, ms: number): Promise<void> {
  await drag(el, [[0, 0.4, 0.2], [260, 0.4, 0.2 + depth], [260 + ms, 0.4, 0.2 + depth]]);
}

/** 混ぜる: 振る（縦の往復）か、回す（円）。目当ての速さ（手本の data-beat）で sec 秒。帯が止まる所まで来たら手を止める */
export async function mix(el: Locator, how: 'swing' | 'turn', sec = 0): Promise<void> {
  await view(el).evaluate(
    async (v, { how, sec }) => {
      const O = await import(/* @vite-ignore */ '/src/game/orientation.ts' as string);
      return new Promise<void>((ok) => {
        const root = v.closest<HTMLElement>('[data-craft]')!;
        const beat = Number(v.querySelector<HTMLElement>('[data-beat]')!.dataset.beat);
        const r = O.viewRect(v);
        const m = Math.min(r.width, r.height);
        const w = Math.min(150, Math.max(56, m * (how === 'swing' ? 0.32 : 0.2)));
        const fire = (type: string, t: number) => {
          const a = (Math.PI * t) / beat;
          const [x, y] = how === 'swing' ? [0, -Math.cos(a) * w * 0.5] : [Math.cos(a / 2) * w, Math.sin(a / 2) * w];
          const [px, py] = [r.left + r.width / 2 + x, r.top + r.height * 0.5 + y];
          const c = O.isRotated() ? { clientX: O.viewSize().height - py, clientY: px } : { clientX: px, clientY: py };
          const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', ...c });
          Object.defineProperty(e, 'timeStamp', { value: t0 + t });
          v.dispatchEvent(e);
        };
        const t0 = performance.now();
        fire('pointerdown', 0);
        let last = 0;
        const tm = window.setInterval(() => {
          const t = performance.now() - t0;
          const bar = root.querySelector<HTMLElement>('[data-craft-gauge] i');
          const full = !bar || parseFloat(bar.style.width) >= 76;
          if (!full && (sec === 0 || t < sec * 1000)) {
            while (last + 8 < t) fire('pointermove', (last += 8));
            return;
          }
          window.clearInterval(tm);
          // sec を決めたときは、手を置いたまま返す（写真のため）
          if (sec === 0 || full) fire('pointerup', t);
          ok();
        }, 8);
      });
    },
    { how, sec },
  );
}

/** グラスを奥へはじく。はじいたと見なされるまで（遅い機械では出来事がまばらになる） */
export async function flick(el: Locator): Promise<void> {
  await expect(async () => {
    if ((await el.locator('.craft-guide.flick').count()) > 0) await drag(el, [[0, 0.5, 0.85], [100, 0.5, 0.55]]);
    await expect(el.locator('.craft-guide.flick')).toHaveClass(/off/, { timeout: 400 });
  }).toPass({ timeout: 20_000 });
}
