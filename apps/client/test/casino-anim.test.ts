// 地下カジノの台の画面の動き（オーナーの判断 2026-12-03）: 描き直しても動きが続く・座った最初は動かさない・
// 設定の「標準／短く／なし」・裏から表でめくる・一度だけの演出・タップで飛ばす・リールの揺れ・和了の強さ
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fxScale, TableAnim, type FxLevel } from '../src/underground/casino-anim';
import { reelBounce } from '../src/underground/slot-ui';
import { tierOf } from '../src/underground/mahjong-ui';

/** 動きを付ける要素の代わり（classList と style だけ） */
function fakeEl() {
  const classes = new Set<string>();
  const vars = new Map<string, string>();
  return {
    classes,
    classList: { add: (...c: string[]) => c.forEach((x) => classes.add(x)) },
    style: { animationDuration: '', animationDelay: '', setProperty: (k: string, v: string) => vars.set(k, v) },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }),
  } as unknown as HTMLElement & { classes: Set<string> };
}
const root = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) } as unknown as HTMLElement;

let now = 1000;
function clock() {
  vi.spyOn(performance, 'now').mockImplementation(() => now);
}
afterEach(() => vi.restoreAllMocks());

/** 1 回の描画（begin → 要素を出す → end） */
function frame(a: TableAnim, fn: () => void) {
  a.begin();
  fn();
  a.end(root);
}

describe('台の画面の動き（TableAnim）', () => {
  it('座った最初の描画では動かさず、そのあと初めて出た物だけ動く', () => {
    clock();
    const a = new TableAnim(() => 'normal');
    const old = fakeEl();
    frame(a, () => a.enter(old, 'c1', 'deal'));
    expect(old.classes.size).toBe(0);
    const again = fakeEl();
    const card = fakeEl();
    frame(a, () => {
      a.enter(again, 'c1', 'deal');
      a.enter(card, 'c2', 'deal', { dur: 0.3, delay: 0.2 });
    });
    expect(again.classes.size).toBe(0);
    expect([...card.classes]).toEqual(['fx', 'fx-deal']);
    expect(card.style.animationDuration).toBe('300ms');
    expect(card.style.animationDelay).toBe('200ms');
  });

  it('動きの途中で描き直されたら、続きから（遅れが負になる）。終わったら動かさない', () => {
    clock();
    const a = new TableAnim(() => 'normal');
    frame(a, () => undefined);
    frame(a, () => a.enter(fakeEl(), 'c', 'deal', { dur: 0.3 }));
    now += 120;
    const mid = fakeEl();
    frame(a, () => a.enter(mid, 'c', 'deal', { dur: 0.3 }));
    expect(mid.style.animationDelay).toBe('-120ms');
    expect(mid.classes.has('fx-deal')).toBe(true);
    now += 500;
    const done = fakeEl();
    frame(a, () => a.enter(done, 'c', 'deal', { dur: 0.3 }));
    expect(done.classes.size).toBe(0);
  });

  it('設定: 短くは半分の長さ、なしは動かさない', () => {
    clock();
    const lv: { v: FxLevel } = { v: 'short' };
    const a = new TableAnim(() => lv.v);
    frame(a, () => undefined);
    const s = fakeEl();
    frame(a, () => a.enter(s, 'x', 'pop', { dur: 0.4, delay: 0.2 }));
    expect(s.style.animationDuration).toBe('200ms');
    expect(s.style.animationDelay).toBe('100ms');
    lv.v = 'off';
    const o = fakeEl();
    frame(a, () => a.enter(o, 'y', 'pop'));
    expect(o.classes.size).toBe(0);
    expect(a.once('z')).toBe(false);
    expect([fxScale('normal'), fxScale('short'), fxScale('off')]).toEqual([1, 0.5, 0]);
  });

  it('裏から表になったらめくる（はじめから表なら、めくらない）', () => {
    clock();
    const a = new TableAnim(() => 'normal');
    frame(a, () => {
      a.face(fakeEl(), 'hole', false);
      a.face(fakeEl(), 'up', true);
    });
    const hole = fakeEl();
    const up = fakeEl();
    frame(a, () => {
      a.face(hole, 'hole', true);
      a.face(up, 'up', true);
    });
    expect(hole.classes.has('fx-flip')).toBe(true);
    expect(up.classes.size).toBe(0);
  });

  it('一度だけの演出は 1 回だけ。座った最初の描画では出さない。タップで飛ばすと動きが終わる', () => {
    clock();
    const a = new TableAnim(() => 'normal');
    expect(a.once('early')).toBe(false);
    frame(a, () => undefined);
    expect(a.once('chips')).toBe(true);
    expect(a.once('chips')).toBe(false);
    frame(a, () => a.enter(fakeEl(), 'r:1:yaku0', 'yakuin', { delay: 2, dur: 0.3 }));
    expect(a.running('r:1:yaku0')).toBe(true);
    a.skip('r:1');
    expect(a.running('r:1:yaku0')).toBe(false);
    const after = fakeEl();
    frame(a, () => a.enter(after, 'r:1:yaku0', 'yakuin'));
    expect(after.classes.size).toBe(0);
  });
});

describe('スロットと麻雀の演出の決まり', () => {
  it('リールが止まるときの揺れは短く、小さく、最後は 0。演出が「なし」なら揺れない', () => {
    expect(reelBounce(-1, 1)).toBe(0);
    expect(reelBounce(300, 1)).toBe(0);
    const mid = [30, 60, 90, 120].map((t) => Math.abs(reelBounce(t, 1)));
    expect(Math.max(...mid)).toBeGreaterThan(0.03);
    expect(Math.max(...mid)).toBeLessThan(0.2);
    expect(reelBounce(60, 0)).toBe(0);
    // 短くは半分の時間で終わる
    expect(reelBounce(150, 0.5)).toBe(0);
  });

  it('和了の強さ: ふつう・満貫・跳満・倍満・三倍満・役満', () => {
    expect(tierOf({ yakuman: 0, limit: null })).toBe(0);
    expect(tierOf({ yakuman: 0, limit: '満貫' })).toBe(1);
    expect(tierOf({ yakuman: 0, limit: '跳満' })).toBe(2);
    expect(tierOf({ yakuman: 0, limit: '倍満' })).toBe(3);
    expect(tierOf({ yakuman: 0, limit: '三倍満' })).toBe(4);
    expect(tierOf({ yakuman: 1, limit: null })).toBe(5);
  });
});
