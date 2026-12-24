// 自分で作るカクテルの、画面に依らない計算（docs/BAR_PLAN.md 2 回目）

import { describe, expect, it } from 'vitest';
import { barLiquid, BAR_LIQUIDS, CRAFT, craftRecord, mixTarget, nextStage, parseCraftStep, perfectRecord, pouredMl, scoreCraft, SERVE, serveSlide, tiltFlow, tiltForMl, type CraftStep } from '@jiro/core';
import { BeatRec, countUp, dragTilt, firstMl, FlickRec, gridFor, HoldRec, keyTiltAt, mixFeel, nudgeMl, SHELF_CATS, shelfOf, suggestTech, SwingReader, TiltRec, TurnReader } from '../src/underground/craft-logic';

describe('押している長さ（冷やす・縁・ミキサー）', () => {
  it('押し直した分は足す', () => {
    const h = new HoldRec();
    expect(h.press(100)).toBe(true);
    expect(h.press(120)).toBe(false);
    expect(h.release(600)).toBe(true);
    expect(h.release(700)).toBe(false);
    h.press(5000);
    expect(h.total(5250)).toBe(750);
    h.release(5300);
    expect(h.total(99_999)).toBe(800);
    expect(h.count).toBe(2);
  });
});

describe('手で傾ける記録', () => {
  /** 60fps で ms の間、傾きを f(経った ms) にする（null = 離している） */
  const run = (r: TiltRec, from: number, ms: number, f: (t: number) => number | null): number => {
    for (let t = 0; t <= ms; t += 1000 / 60) {
      const v = f(t);
      if (v === null) r.release();
      else r.hold(v);
      r.tick(from + t);
    }
    return from + ms + 1000 / 60;
  };

  it('画面で見えている量と、サーバーが数える量が同じになる（注ぎ足しても）', () => {
    const r = new TiltRec();
    let now = run(r, 98_765.4, 1500, (t) => Math.min(0.7, t / 900));
    expect(r.used).toBe(true);
    expect(r.still).toBe(false);
    now = run(r, now, 400, () => null);
    expect(r.still).toBe(true);
    // 8 秒ながめてから注ぎ足す: 記録は縮む
    const n = r.h[r.h.length - 2]!;
    now = run(r, now + 8000, 500, () => 0.4);
    expect(r.h[r.h.length - 2]! - n).toBeLessThan(1200);
    now = run(r, now, 400, () => null);
    const sent = r.done(now);
    expect(sent[sent.length - 1]).toBe(0);
    expect(pouredMl(7, 0, 45, sent)).toBeCloseTo(pouredMl(7, 0, 45, r.h, r.at(now)), 6);
    expect(pouredMl(7, 0, 45, sent)).toBeGreaterThan(10);
    expect(parseCraftStep({ s: 'pour', h: [sent] })).toEqual({ s: 'pour', h: [sent] });
  });

  it('深く傾けるほど、たくさん出る。傾けないと出ない', () => {
    const ml = [0.1, 0.42, 0.65, 1].map((v) => {
      const r = new TiltRec();
      const now = run(r, 0, 1000, () => v);
      return pouredMl(7, 0, 45, r.done(now));
    });
    expect(ml[0]).toBe(0);
    expect(ml[1]!).toBeGreaterThan(1);
    expect(ml[2]!).toBeGreaterThan(ml[1]! * 1.5);
    expect(ml[3]!).toBeGreaterThan(ml[2]! * 1.3);
  });

  it('長く細かく震わせても、記録はサーバーが受け取れる長さに収まる', () => {
    const r = new TiltRec();
    let now = 0;
    for (let i = 0; i < 40; i++) {
      now = run(r, now, 1200, (t) => 0.5 + 0.45 * Math.sin(t / 40 + i));
      now = run(r, now, 300, () => null);
    }
    const h = r.done(now);
    expect(h.length / 2).toBeLessThanOrEqual(CRAFT.maxTilts);
    expect(h[h.length - 1]).toBe(0);
    expect(parseCraftStep({ s: 'strain', h })).not.toBeNull();
  });

  it('スペースで傾ける深さは、描画の速さ（1 秒に 60 コマでも、1 コマも出なくても）で変わらない', () => {
    const peak = (frame: number) => {
      const r = new TiltRec();
      for (let t = 0; t < 1200; t += frame) {
        r.hold(keyTiltAt(0, t));
        r.tick(t);
      }
      // 離したとき
      r.hold(keyTiltAt(0, 1200));
      r.tick(1200);
      return Math.max(...r.h.filter((_, i) => i % 2 === 1));
    };
    for (const frame of [1000 / 60, 100, 333, 700, 2000]) {
      expect(peak(frame)).toBeGreaterThanOrEqual(15);
      expect(peak(frame)).toBeLessThanOrEqual(16);
    }
    expect(keyTiltAt(0.5, 5000)).toBe(1);
  });

  it('離したあとの起き上がりも、描画の速さによらない。1 コマも描かれなくても、記録は同じ', () => {
    const go = (frame: number) => {
      const r = new TiltRec();
      let f = frame;
      const frames = (to: number) => {
        for (; f <= to; f += frame) r.tick(f);
      };
      // 指: 0.3 秒で 0.85 まで引き、0.8 秒で離す
      for (let t = 8; t <= 304; t += 8) {
        frames(1000 + t);
        r.hold((0.85 * t) / 304);
        r.tick(1000 + t);
      }
      frames(1800);
      r.tick(1800);
      r.release();
      for (; f <= 5000; f += frame) r.tick(f);
      expect(r.still).toBe(true);
      expect(parseCraftStep({ s: 'strain', h: r.done(5000) })).not.toBeNull();
      return pouredMl(1, 0, 45, r.h, r.at(5000));
    };
    const smooth = go(1000 / 60);
    expect(smooth).toBeGreaterThan(5);
    for (const frame of [50, 333, 1000, 2400]) expect(Math.abs(go(frame) - smooth) / smooth).toBeLessThan(0.03);
  });

  it('下か左へ引くと傾く。戻すと起き上がる', () => {
    expect(dragTilt(0, 100, 200)).toBe(0.5);
    expect(dragTilt(-100, 0, 200)).toBe(0.5);
    expect(dragTilt(0, -50, 200, 0.5)).toBe(0.25);
    expect(dragTilt(0, -500, 200, 0.5)).toBe(0);
    expect(dragTilt(-300, 300, 200)).toBe(1);
    expect(tiltFlow(0)).toBe(0);
  });
});

describe('混ぜる手', () => {
  it('近すぎる手は 1 回に数え、記録はサーバーが受け取れる形になる', () => {
    const b = new BeatRec();
    let now = 5000.3;
    b.beat(now);
    expect(b.beat(now + 30)).toBe(false);
    for (let i = 0; i < 20; i++) b.beat((now += 330));
    expect(b.b).toHaveLength(21);
    expect(b.sec).toBeCloseTo(6.6, 1);
    expect(b.since(now + 100)).toBeCloseTo(100, 0);
    expect(b.pace()).toBeCloseTo(330, -1);
    expect(parseCraftStep({ s: 'mix', b: b.b, a: b.a })).not.toBeNull();
    for (let i = 0; i < 200; i++) b.beat((now += 300), 9999);
    expect(b.b.length).toBe(CRAFT.maxBeats);
    expect(parseCraftStep({ s: 'mix', b: b.b, a: b.a })).not.toBeNull();
  });

  it('指を往復させると、折り返すたびに 1 回（縦でも横でもななめでも）。時刻は、いちばん端に着いたとき', () => {
    for (const [ux, uy] of [[0, 1], [1, 0], [0.7, -0.7]] as const) {
      const s = new SwingReader();
      s.start(300 + 100 * ux, 300 + 100 * uy, 0);
      const got: { t: number; len: number }[] = [];
      [110, 130, 160, 150, 120, 90, 100, 140, 170, 165, 168, 172].forEach((d, i) => {
        const r = s.move(300 + d * ux, 300 + d * uy, (i + 1) * 20);
        if (r) got.push(r);
      });
      // 100 → 160（折り返し）→ 90（折り返し）→ 172。小さなふるえは数えない
      expect(got.map((g) => g.t)).toEqual([60, 120]);
      const k = Math.hypot(ux, uy);
      expect(got[0]!.len).toBeCloseTo(60 * k, 0);
      expect(got[1]!.len).toBeCloseTo(70 * k, 0);
    }
  });

  it('指を回すと、4 分の 1 周するたびに 1 回（どちら回りでも）。大きさも分かる', () => {
    for (const dir of [1, -1]) {
      const t = new TurnReader();
      t.start();
      const got: number[] = [];
      for (let i = 0; i <= 75; i++) {
        const r = t.move(Math.cos((i / 24) * Math.PI * 2 * dir) * 60, Math.sin((i / 24) * Math.PI * 2 * dir) * 60);
        if (r) got.push(r.r);
      }
      expect(got).toHaveLength(12);
      for (const r of got) expect(r).toBeCloseTo(60, 5);
      expect(t.move(3, 2)).toBeNull();
    }
  });

  it('早い・遅いの見立て', () => {
    expect(mixFeel(220, 220)).toBe('good');
    expect(mixFeel(170, 220)).toBe('fast');
    expect(mixFeel(290, 220)).toBe('slow');
    expect(mixFeel(0, 220)).toBe('');
  });
});

describe('はじいて出す', () => {
  const flick = (v: number, ms = 90, wait = 0): number[] => {
    const f = new FlickRec();
    f.start(1000);
    for (let t = 8; t <= ms; t += 8) if (f.move(1000 + t, (v * t) / 1000)) return f.done(1000 + t);
    return f.done(1000 + ms + wait);
  };
  it('速くはじくほど遠くまですべる。送った記録は、サーバーが受け取れる', () => {
    const a = serveSlide(flick(1.2)).stop;
    const b = serveSlide(flick(2)).stop;
    expect(b).toBeGreaterThan(a * 1.3);
    for (const p of [flick(1.2), flick(2), flick(9)]) expect(parseCraftStep({ s: 'serve', p })).toEqual({ s: 'serve', p });
  });
  it('手の届く所まで来たら離れる。置いただけ・引いただけ・止めてから離したのは、はじいたことにならない', () => {
    const f = new FlickRec();
    f.start(0);
    expect(f.move(50, SERVE.reach / 2)).toBe(false);
    expect(f.move(90, SERVE.reach + 0.05)).toBe(true);
    expect(f.at).toBe(SERVE.reach);
    expect(FlickRec.flicked(flick(1.4))).toBe(true);
    expect(FlickRec.flicked(flick(0))).toBe(false);
    expect(FlickRec.flicked(flick(-1.4))).toBe(false);
    expect(FlickRec.flicked(flick(1.4, 90, 900))).toBe(false);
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
  it('済んだ工程の次から始まる。最後までの記録は採点できる', () => {
    const seed = 77;
    const parts: [string, number][] = [['gin', 45], ['lemon', 15], ['sugar', 10]];
    const t = mixTarget(seed, 'shake', parts);
    const beats = Array.from({ length: Math.round((t.sec * 1000) / t.beat) + 1 }, (_, i) => Math.round(i * t.beat));
    const best = perfectRecord({ parts, tech: 'shake', ice: 'none', glass: 'coupe', garnish: ['lemonpeel'] }, seed);
    const steps: CraftStep[] = [
      { s: 'mat', tech: 'shake', parts },
      { s: 'pour', h: parts.map(([, ml], i) => tiltForMl(seed, i, ml)) },
      { s: 'mix', b: beats, a: beats.map(() => 100) },
      { s: 'glass', glass: 'coupe' },
      { s: 'ice', ice: 'none', chill: 3000 },
    ];
    expect(nextStage(steps)).toBe('strain');
    steps.push({ s: 'strain', h: best.strain });
    expect(nextStage(steps)).toBe('deco');
    steps.push({ s: 'deco', g: best.deco }, { s: 'serve', p: best.serve });
    const r = scoreCraft(craftRecord({ seed, steps }, 20)!);
    expect(r.total).toBeGreaterThan(55);
  });

  it('点の数え上げは、終わりで本当の点になる', () => {
    expect(countUp(87.65, 0, 1.6)).toBe(0);
    expect(countUp(87.65, 0.8, 1.6)).toBeGreaterThan(60);
    expect(countUp(87.65, 9, 1.6)).toBe(87.65);
    expect(barLiquid('gin')).toBeTruthy();
  });
});
