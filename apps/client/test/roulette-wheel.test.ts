// ルーレットのホイールと玉（G5 2026-12-11）:
// 玉は締め切りの後に回り、サーバーの出目のポケットに止まる。合図（落ちる・跳ねる・止まる）は 1 回ずつ。
// 地下の 3D の台（画面を開いていない人にも見える方）は合図を受け取らないので、受け取る人がいなくても進むこと
// （以前は `onEvent?.(x++)` の形で、受け取る人がいないと次へ進まず、画面が固まった）
import { beforeAll, describe, expect, it, vi } from 'vitest';

type Wheel = typeof import('../src/underground/roulette-wheel');
let W: Wheel;

beforeAll(async () => {
  // テストは画面が無いので、絵を描くキャンバスだけ用意する（描かない）
  (globalThis as { document?: unknown }).document ??= {
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  };
  W = await import('../src/underground/roulette-wheel');
});

function run(wheel: InstanceType<Wheel['RouletteWheel']>, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 60) wheel.update(1 / 60);
}

/** 回る中心に対する玉の角度（ポケットの角度と比べる） */
function ballPhi(wheel: InstanceType<Wheel['RouletteWheel']>): number {
  const p = wheel.ball.position;
  const a = Math.atan2(p.x, p.z) - wheel.rotorAngle();
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function near(a: number, b: number): number {
  const d = a - b;
  return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
}

describe('ルーレットのホイール', () => {
  it('合図を受け取る人がいなくても玉は進み、出目のポケットに止まる', () => {
    for (const n of [0, 17, 32, 26]) {
      const wheel = new W.RouletteWheel({ seg: 24 });
      wheel.spin(n, W.rlSeed(`grl1:${n}`));
      expect(wheel.spinning()).toBe(true);
      run(wheel, W.BALL_T.settle + 0.5);
      expect(wheel.spinning()).toBe(false);
      expect(wheel.restingNumber()).toBe(n);
      expect(near(ballPhi(wheel), W.pocketAngle(n))).toBeLessThan(W.POCKET * 0.3);
      wheel.dispose();
    }
  });

  it('合図は時刻の順に 1 回ずつ。途中から見たときは過ぎた合図を出さない', () => {
    const wheel = new W.RouletteWheel({ seg: 24 });
    const seen: string[] = [];
    wheel.onEvent = (e) => seen.push(e.kind);
    wheel.spin(5, W.rlSeed('grl1:9'));
    run(wheel, W.BALL_T.settle + 0.5);
    expect(seen[0]).toBe('launch');
    expect(seen.filter((k) => k === 'drop')).toHaveLength(1);
    expect(seen.filter((k) => k === 'clack').length).toBeGreaterThan(0);
    expect(seen.at(-1)).toBe('settle');
    expect(seen.filter((k) => k === 'settle')).toHaveLength(1);

    const late: string[] = [];
    wheel.onEvent = (e) => late.push(e.kind);
    wheel.spin(5, W.rlSeed('grl1:10'), W.BALL_T.drop + 0.2);
    run(wheel, W.BALL_T.settle);
    expect(late).not.toContain('launch');
    expect(late).not.toContain('drop');
    expect(late.at(-1)).toBe('settle');
    expect(wheel.restingNumber()).toBe(5);
    wheel.dispose();
  });

  it('コマが飛ぶ重い端末でも、玉は実際の時間に追いつく（合図も 1 回ずつ）', () => {
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const wheel = new W.RouletteWheel({ seg: 24 });
      const got: string[] = [];
      wheel.onEvent = (e) => got.push(e.kind);
      wheel.spin(17, W.rlSeed('grl1:slow'));
      // 1 秒に 2 コマ
      for (let i = 0; i < 17; i++) {
        now += 500;
        wheel.update(0.5);
      }
      expect(now - 1000).toBeGreaterThan(W.BALL_T.settle * 1000);
      expect(wheel.restingNumber()).toBe(17);
      expect(got.filter((k) => k === 'settle')).toHaveLength(1);
      expect(near(ballPhi(wheel), W.pocketAngle(17))).toBeLessThan(W.POCKET * 0.5);
      wheel.dispose();
    } finally {
      clock.mockRestore();
    }
  });

  it('止まった後に開いた人には、玉をそのポケットに置くだけ', () => {
    const wheel = new W.RouletteWheel({ seg: 24 });
    wheel.spin(11, 1, W.BALL_T.settle + 1);
    expect(wheel.spinning()).toBe(false);
    expect(wheel.restingNumber()).toBe(11);
    run(wheel, 1);
    expect(near(ballPhi(wheel), W.pocketAngle(11))).toBeLessThan(W.POCKET * 0.05);
    wheel.dispose();
  });
});
