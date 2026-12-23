// 音声ファイルの曲（SELECTION POKER の、オーナーが作った曲。2026-12-22）: 途切れない予約・頭への戻り方・読み込みの遅れと失敗
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilePlayer, SEAM, chunkAt, type FileTrack } from '../src/audio/bgm/file-track';
import { GAMBIT, GREEN_FELT, type Composer } from '../src/audio/bgm/tracks';

interface Started {
  url: string;
  at: number;
  offset: number;
  dur: number;
  ramps: [string, number, number][];
  stopped: boolean;
}

/** 予約した音を記録するだけの再生環境 */
function fakeCtx() {
  const started: Started[] = [];
  const ctx = {
    currentTime: 0,
    createGain() {
      const ramps: [string, number, number][] = [];
      return {
        ramps,
        gain: { setValueAtTime: (v: number, t: number) => ramps.push(['set', v, t]), linearRampToValueAtTime: (v: number, t: number) => ramps.push(['ramp', v, t]) },
        connect: (x: unknown) => x,
        disconnect() {},
      };
    },
    createBufferSource() {
      let ramps: [string, number, number][] = [];
      let rec: Started | null = null;
      return {
        buffer: null as unknown as { url: string },
        onended: null,
        connect(g: { ramps: [string, number, number][] }) {
          ramps = g.ramps;
          return g;
        },
        start(at: number, offset: number, dur: number) {
          rec = { url: this.buffer.url, at, offset, dur, ramps, stopped: false };
          started.push(rec);
        },
        stop() {
          if (rec) rec.stopped = true;
        },
      };
    },
    decodeAudioData: async (b: ArrayBuffer) => ({ url: new TextDecoder().decode(b) }),
  };
  return { ctx: ctx as unknown as BaseAudioContext & { currentTime: number }, started };
}

const track = (name: string, n = 3): FileTrack => ({ urls: Array.from({ length: n }, (_, i) => `/${name}-${i}.mp3`), chunk: 16, pad: 0.1, loopAt: 40, seconds: 45 });

let net: { calls: string[]; fail: (url: string, n: number) => boolean; wait: Promise<void> | null };
beforeEach(() => {
  net = { calls: [], fail: () => false, wait: null };
  vi.stubGlobal('fetch', async (url: string) => {
    net.calls.push(url);
    const bad = net.fail(url, net.calls.filter((u) => u === url).length);
    if (net.wait) await net.wait;
    return { ok: !bad, status: bad ? 503 : 200, arrayBuffer: async () => new TextEncoder().encode(url).buffer };
  });
});
afterEach(() => vi.unstubAllGlobals());

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

/** 本番と同じく 0.1 秒ごとに予約する（from〜to 秒） */
async function play(p: FilePlayer, ctx: { currentTime: number }, from: number, to: number) {
  for (let t = from; t < to; t += 0.1) {
    ctx.currentTime = t;
    p.schedule(t + 0.35, t);
    await settle();
  }
}
const noFallback = (): Composer => {
  throw new Error('合成の曲に替わった');
};

describe('音声ファイルの曲', () => {
  it('ファイルをすき間なく、20ms だけ重ねて予約し、余韻に重ねて頭に戻る', async () => {
    const { ctx, started } = fakeCtx();
    const p = new FilePlayer(ctx, {} as AudioNode, track('loop'), 1, noFallback);
    await play(p, ctx, 0, 90);
    const at = started.map((s) => [s.url, Math.round(s.at * 1000) / 1000]);
    expect(at).toEqual([
      ['/loop-0.mp3', 1],
      ['/loop-1.mp3', 17],
      ['/loop-2.mp3', 33],
      ['/loop-0.mp3', 41],
      ['/loop-1.mp3', 57],
      ['/loop-2.mp3', 73],
      ['/loop-0.mp3', 81],
    ]);
    for (const s of started) expect(s.offset).toBe(0.1);
    // つなぎ目: 前が下がるのと次が上がるのが同じ時刻（足すと 1）
    const [a, b, c] = started;
    expect(a!.ramps).toEqual([['set', 1, 17], ['ramp', 0, 17 + SEAM]]);
    expect(b!.ramps.slice(0, 2)).toEqual([['set', 0, 17], ['ramp', 1, 17 + SEAM]]);
    expect(a!.at + a!.dur).toBeCloseTo(17 + SEAM, 6);
    // 最後のファイルは余韻の終わりまで（曲の長さ 45 秒 − 32 秒）
    expect(c!.dur).toBeCloseTo(13, 6);
    // 曲を繰り返しても、ファイルは 1 回ずつしか読まない
    expect(net.calls).toHaveLength(3);
  });

  it('聴いている分だけ読む（座ってすぐ立てば、頭の 2 本だけ）', async () => {
    const { ctx, started } = fakeCtx();
    const p = new FilePlayer(ctx, {} as AudioNode, track('short', 11), 0.45, noFallback);
    await play(p, ctx, 0, 3);
    expect(net.calls).toEqual(['/short-0.mp3', '/short-1.mp3']);
    p.dispose();
    expect(started.every((s) => s.stopped)).toBe(true);
    await play(p, ctx, 3, 30);
    expect(net.calls).toHaveLength(2);
    expect(started).toHaveLength(1);
  });

  it('読み込みが遅いときは、読めてから頭を流す。あとも同じだけずれて、すき間はできない', async () => {
    const { ctx, started } = fakeCtx();
    let go!: () => void;
    net.wait = new Promise<void>((r) => (go = r));
    const p = new FilePlayer(ctx, {} as AudioNode, track('slow'), 0.45, noFallback);
    await play(p, ctx, 0, 5);
    expect(started).toHaveLength(0);
    go();
    net.wait = null;
    await play(p, ctx, 5, 25);
    expect(started[0]!.at).toBeGreaterThan(5);
    expect(started[0]!.at).toBeLessThan(5.3);
    expect(started[1]!.at - started[0]!.at).toBeCloseTo(16, 6);
  });

  it('1 回失敗しても読み直して続ける', async () => {
    const { ctx, started } = fakeCtx();
    net.fail = (url, n) => url === '/retry-1.mp3' && n === 1;
    const p = new FilePlayer(ctx, {} as AudioNode, track('retry'), 0.45, noFallback);
    await play(p, ctx, 0, 30);
    expect(started.map((s) => s.url)).toEqual(['/retry-0.mp3', '/retry-1.mp3', '/retry-2.mp3']);
    expect(started[1]!.at).toBeCloseTo(16.45, 6);
  });

  it('何度やっても読めなければ、合成の曲に替える（無音のままにしない）', async () => {
    const { ctx, started } = fakeCtx();
    net.fail = () => true;
    const fb = { schedule: vi.fn(), setEnergy: vi.fn(), dispose: vi.fn() };
    const make = vi.fn(() => fb);
    const p = new FilePlayer(ctx, {} as AudioNode, track('gone'), 0.45, make);
    p.setEnergy(1);
    await play(p, ctx, 0, 12);
    expect(started).toHaveLength(0);
    expect(make).toHaveBeenCalledTimes(1);
    expect(fb.setEnergy).toHaveBeenCalledWith(1);
    expect(fb.schedule.mock.calls.length).toBeGreaterThan(10);
    // 読みに行くのは数回だけ（失敗を繰り返して通信を増やさない）
    expect(net.calls.length).toBeLessThanOrEqual(6);
    p.dispose();
    expect(fb.dispose).toHaveBeenCalled();
  });
});

describe('MILLIONTH SECOND GAMBIT', () => {
  it('11 本で 175 秒。頭に戻るのは最後のファイルの余韻の間で、拍（150 BPM）にそろう', () => {
    expect(GAMBIT.urls).toHaveLength(11);
    expect(GAMBIT.urls.every((u, i) => u.includes(String(i).padStart(2, '0')))).toBe(true);
    expect(Math.ceil(GAMBIT.seconds / GAMBIT.chunk)).toBe(11);
    expect(GAMBIT.loopAt).toBeGreaterThan(160);
    expect(GAMBIT.loopAt).toBeLessThan(GAMBIT.seconds);
    expect(GAMBIT.loopAt / (60 / 150)).toBeCloseTo(420, 9);
    expect(chunkAt(GAMBIT, 11)).toEqual({ i: 0, at: 168 });
    expect(chunkAt(GAMBIT, 23)).toEqual({ i: 1, at: 352 });
  });
  it('1 本 500KB まで・全部で 5MB まで', () => {
    const dir = new URL('../src/assets/bgm/gambit/', import.meta.url);
    const sizes = readdirSync(dir).map((f) => readFileSync(new URL(f, dir)).length);
    expect(Math.max(...sizes)).toBeLessThan(500_000);
    expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThan(5_000_000);
  });
});

describe('UNDER THE GREEN FELT（ニム零式の曲）', () => {
  it('11 本で 175 秒。頭に戻るのは最後のファイルの余韻の間で、6 秒ごとの一打（160 BPM の 16 拍）にそろう', () => {
    expect(GREEN_FELT.urls).toHaveLength(11);
    expect(GREEN_FELT.urls.every((u, i) => u.includes(String(i).padStart(2, '0')) && u !== GAMBIT.urls[i])).toBe(true);
    expect(Math.ceil(GREEN_FELT.seconds / GREEN_FELT.chunk)).toBe(11);
    expect(GREEN_FELT.loopAt).toBeGreaterThan(160);
    expect(GREEN_FELT.loopAt).toBeLessThan(GREEN_FELT.seconds);
    expect(GREEN_FELT.loopAt % 6).toBe(0);
    expect(GREEN_FELT.loopAt / (60 / 160)).toBeCloseTo(448, 9);
    expect(chunkAt(GREEN_FELT, 11)).toEqual({ i: 0, at: 168 });
  });
  it('1 本 500KB まで・全部で 5MB まで', () => {
    const dir = new URL('../src/assets/bgm/greenfelt/', import.meta.url);
    const sizes = readdirSync(dir).map((f) => readFileSync(new URL(f, dir)).length);
    expect(Math.max(...sizes)).toBeLessThan(500_000);
    expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThan(5_000_000);
  });
});
