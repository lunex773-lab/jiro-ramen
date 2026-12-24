// 自分で作るカクテルの、画面に依らない計算（docs/BAR_PLAN.md 2 回目）

import { describe, expect, it } from 'vitest';
import { barLiquid, BAR_LIQUIDS, CRAFT, craftRecord, holdForMl, mixTarget, nextStage, parseCraftStep, pouredMl, pourRate, scoreCraft, type CraftStep } from '@jiro/core';
import { BeatRec, beatFeel, countUp, firstMl, gridFor, HoldRec, nudgeMl, SHELF_CATS, shelfOf, soFar, suggestTech, SwingReader, TurnReader } from '../src/underground/craft-logic';

describe('押している操作の記録', () => {
  it('画面で見えている量と、サーバーが数える量が同じになる（注ぎ足しても）', () => {
    const seed = 12345;
    const plan = 45;
    const h = new HoldRec();
    let now = 98_765.4;
    expect(h.press(now)).toBe(true);
    expect(h.press(now)).toBe(false);
    now += holdForMl(seed, 0, plan) * 0.7;
    h.release(now);
    // 8 秒ながめてから注ぎ足す: 記録は縮む
    now += 8000;
    h.press(now);
    now += 480;
    h.release(now);
    expect(h.t).toHaveLength(4);
    expect(h.t[2]! - h.t[1]!).toBeLessThan(300);
    const shown = h.pour(now + 5000).amount * pourRate(seed, 0, plan);
    expect(shown).toBeCloseTo(pouredMl(seed, 0, plan, h.t), 6);
    expect(shown).toBeGreaterThan(plan * 0.6);
    expect(parseCraftStep({ s: 'pour', h: [h.t] })).toEqual({ s: 'pour', h: [h.t] });
  });

  it('押せる回数には上限がある。長さの合計は、押していた分だけ', () => {
    const h = new HoldRec();
    let now = 0;
    for (let i = 0; i < CRAFT.maxHolds; i++) {
      expect(h.press(now)).toBe(true);
      now += 200;
      expect(h.release(now)).toBe(true);
      now += 1000;
    }
    expect(h.open).toBe(false);
    expect(h.press(now)).toBe(false);
    expect(h.total(now)).toBe(200 * CRAFT.maxHolds);
    expect(new HoldRec().pour(5).amount).toBe(0);
  });
});

describe('混ぜる手', () => {
  it('近すぎる手は 1 回に数え、記録はサーバーが受け取れる形になる', () => {
    const b = new BeatRec();
    let now = 5000.3;
    b.beat(now);
    expect(b.beat(now + 40)).toBe(false);
    for (let i = 0; i < 20; i++) b.beat((now += 330));
    expect(b.b).toHaveLength(21);
    expect(b.sec).toBeCloseTo(6.6, 1);
    expect(b.since(now + 100)).toBeCloseTo(100, 0);
    expect(parseCraftStep({ s: 'mix', b: b.b })).not.toBeNull();
    for (let i = 0; i < 200; i++) b.beat((now += 300));
    expect(b.b.length).toBe(CRAFT.maxBeats);
  });

  it('指を往復させると、折り返すたびに 1 回', () => {
    const s = new SwingReader();
    s.start(100);
    let n = 0;
    for (const y of [110, 130, 160, 150, 120, 90, 100, 140, 170, 165, 168, 172]) if (s.move(y)) n++;
    // 下へ → 上へ（1）→ 下へ（2）。小さなふるえは数えない
    expect(n).toBe(2);
  });

  it('指を回すと、1 周するたびに 1 回（どちら回りでも）', () => {
    for (const dir of [1, -1]) {
      const t = new TurnReader();
      t.start();
      let n = 0;
      for (let i = 0; i <= 75; i++) if (t.move(Math.cos((i / 24) * Math.PI * 2 * dir) * 60, Math.sin((i / 24) * Math.PI * 2 * dir) * 60)) n++;
      expect(n).toBe(3);
      expect(t.move(3, 2)).toBe(false);
    }
  });

  it('早い・遅いの見立て', () => {
    expect(beatFeel(340, 340)).toBe('good');
    expect(beatFeel(300, 340)).toBe('ok');
    expect(beatFeel(240, 340)).toBe('early');
    expect(beatFeel(460, 340)).toBe('late');
  });
});

describe('材料の棚', () => {
  it('すべての材料が、どれか 1 つの棚に並ぶ。初めの分量は決まりの中', () => {
    const all = SHELF_CATS.flatMap(shelfOf);
    expect([...all].sort()).toEqual(BAR_LIQUIDS.map((l) => l.id).sort());
    for (const id of all) {
      expect(firstMl(id)).toBeGreaterThanOrEqual(CRAFT.minMl);
      expect(firstMl(id)).toBeLessThanOrEqual(CRAFT.maxMl);
    }
  });

  it('分量の増減: 5ml 刻み・少ない量は 1ml 刻み・上限と合計を超えない', () => {
    expect(nudgeMl('gin', 45, 1, 0)).toBe(50);
    expect(nudgeMl('gin', 42, 1, 0)).toBe(45);
    expect(nudgeMl('gin', 42, -1, 0)).toBe(40);
    expect(nudgeMl('gin', 5, -1, 0)).toBe(4);
    expect(nudgeMl('gin', 1, -1, 0)).toBe(1);
    expect(nudgeMl('gin', 4, 1, 0)).toBe(5);
    expect(nudgeMl('bitters', 6, 1, 0)).toBe(7);
    expect(nudgeMl('soda', 150, 1, 0)).toBe(CRAFT.maxMl);
    expect(nudgeMl('soda', 100, 1, CRAFT.maxTotal - 102)).toBe(102);
  });

  it('似合う技法の見込み', () => {
    expect(suggestTech([['gin', 60], ['dryverm', 10]])).toBe('stir');
    expect(suggestTech([['gin', 45], ['tonic', 120]])).toBe('build');
    expect(suggestTech([['whiterum', 45], ['lime', 15], ['sugar', 10]])).toBe('shake');
    expect(suggestTech([['vodka', 30], ['coffeeliq', 20], ['cream', 20]])).toBe('shake');
  });

  it('並べ方: 画面の形に合わせて段を変え、全部入る', () => {
    for (const [n, w, h] of [[12, 560, 280], [20, 560, 280], [12, 390, 420], [20, 390, 420], [8, 950, 700]] as const) {
      const g = gridFor(n, w, h);
      expect(g.cols * g.rows).toBeGreaterThanOrEqual(n);
      // 指で押せる大きさ
      expect(w / g.cols).toBeGreaterThan(44);
      expect(h / g.rows).toBeGreaterThan(60);
    }
  });
});

describe('続きから', () => {
  it('済んだ工程から中身を読む。最後までの記録は採点できる', () => {
    const seed = 77;
    const parts: [string, number][] = [['gin', 45], ['lemon', 15], ['sugar', 10]];
    const t = mixTarget(seed, 'shake', parts);
    const beats = Array.from({ length: Math.round((t.sec * 1000) / t.beat) + 1 }, (_, i) => Math.round(i * t.beat));
    const steps: CraftStep[] = [
      { s: 'mat', tech: 'shake', parts },
      { s: 'pour', h: parts.map(([, ml], i) => [0, holdForMl(seed, i, ml)]) },
      { s: 'mix', b: beats },
      { s: 'glass', glass: 'coupe' },
      { s: 'ice', ice: 'none', chill: 3000 },
    ];
    const s = soFar(steps);
    expect(s).toMatchObject({ tech: 'shake', glass: 'coupe', ice: 'none', chill: 3000 });
    expect(s.holds).toHaveLength(3);
    expect(nextStage(steps)).toBe('deco');
    steps.push({ s: 'deco', g: [['lemonpeel', 0, 0]] }, { s: 'serve', hold: 700 });
    expect(scoreCraft(craftRecord({ seed, steps }, 20)!).total).toBeGreaterThan(70);
  });

  it('点の数え上げは、終わりで本当の点になる', () => {
    expect(countUp(87.65, 0, 1.6)).toBe(0);
    expect(countUp(87.65, 0.8, 1.6)).toBeGreaterThan(60);
    expect(countUp(87.65, 9, 1.6)).toBe(87.65);
    expect(barLiquid('gin')).toBeTruthy();
  });
});
