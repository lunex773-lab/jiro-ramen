// VIP のラウンジのウェイター（統合カジノ G9）: 座った人の所へ歩いてシャンパンを渡す。
// 画面の処理は 1 コマ 0.1 秒までしか進まないので、重い端末（1 秒に数コマ）でも実際の時間に追いつくこと（2026-12-22）
import { beforeAll, describe, expect, it } from 'vitest';

type Vip = typeof import('../src/underground/vip-life');
let V: Vip;

beforeAll(async () => {
  // テストは画面が無いので、絵を描くキャンバスだけ用意する（描かない）
  (globalThis as { document?: unknown }).document ??= {
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  };
  V = await import('../src/underground/vip-life');
});

/** 座ってからシャンパンを受け取るまでの実際の秒数（interval = 1 コマの実際の秒数） */
function servedAfter(seat: number, interval: number): number {
  const vip = new V.VipLife();
  let at = -1;
  let t = 1000;
  vip.onServed = (s, pid) => {
    expect([s, pid]).toEqual([seat, 'p1']);
    at = t;
  };
  const step = () => {
    t += interval;
    vip.update(t, Math.min(0.1, interval), true);
  };
  step();
  const start = t;
  vip.setSeated(new Map([[seat, 'p1']]), new Set());
  while (at < 0 && t - start < 120) step();
  vip.dispose();
  return at < 0 ? Infinity : at - start;
}

describe('VIP のウェイター', () => {
  it('重い端末（1 秒に 2 コマ・1 コマ 1.3 秒）でも、軽い端末と同じころに届ける', () => {
    for (const seat of [0, 1]) {
      const normal = servedAfter(seat, 1 / 60);
      expect(normal).toBeGreaterThan(2);
      expect(normal).toBeLessThan(40);
      for (const slow of [0.5, 1.3]) expect(Math.abs(servedAfter(seat, slow) - normal), `席 ${seat}・1 コマ ${slow} 秒`).toBeLessThan(slow * 3 + 0.1);
    }
  });

  it('画面を長く離れて戻っても、一度に進むのは 2 秒ぶんまで（席まで飛ばない）', () => {
    const vip = new V.VipLife();
    vip.update(1000, 0.016, true);
    vip.setSeated(new Map([[0, 'p1']]), new Set());
    vip.update(1000.016, 0.016, true);
    const a = { ...vip.waiterPos };
    vip.update(1600, 0.1, true);
    const b = vip.waiterPos;
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThanOrEqual(V.WAITER.speed * 2 + 1e-6);
    expect(vip.hasFlute('p1')).toBe(false);
    vip.dispose();
  });
});
