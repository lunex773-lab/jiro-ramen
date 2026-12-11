// 地下カジノの BGM の楽器（統合演出設計書 2・9。すべてオリジナルの合成で、音声ファイルは使わない）。
//
// 減衰する楽器（ピアノ・エレピ・ウッドベース・ギター・琴・ベル・ドラム）は、音の高さごとに 1 回だけ JS で波形を作って
// AudioBuffer にしまい、鳴らすときは再生するだけにする（1 音 = 再生の節 1 つ + 音量の節 1 つ。スマホでも軽い）。
// 伸ばす楽器（サックス・尺八風の笛・パッド・シンセベース・シンセの粒・持続音）は、その場で発振器を組む。

export type Rand = () => number;

export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const TAU = Math.PI * 2;

/** 決まった乱数（試験で同じ曲を作り直せるように） */
export function seeded(seed: number): Rand {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

export const pick = <T>(r: Rand, a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
export const chance = (r: Rand, p: number) => r() < p;
export const between = (r: Rand, lo: number, hi: number) => lo + (hi - lo) * r();

// ───────────── 波形を作る（JS） ─────────────

/** 1 極のローパス（係数 a: 0〜1。小さいほど暗い） */
function onePole(d: Float32Array, a: number): void {
  let y = 0;
  for (let i = 0; i < d.length; i++) {
    y += a * (d[i]! - y);
    d[i] = y;
  }
}

/** RBJ の双 2 次フィルター（波形を作るとき用） */
function biquad(d: Float32Array, sr: number, type: 'lowpass' | 'highpass' | 'bandpass', f: number, q: number): void {
  const w = (TAU * f) / sr;
  const cs = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  let b0: number, b1: number, b2: number;
  if (type === 'lowpass') {
    b0 = (1 - cs) / 2;
    b1 = 1 - cs;
    b2 = b0;
  } else if (type === 'highpass') {
    b0 = (1 + cs) / 2;
    b1 = -(1 + cs);
    b2 = b0;
  } else {
    b0 = al;
    b1 = 0;
    b2 = -al;
  }
  const a0 = 1 + al;
  const a1 = -2 * cs;
  const a2 = 1 - al;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < d.length; i++) {
    const x = d[i]!;
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    d[i] = y;
  }
}

function normalize(d: Float32Array, peak: number): Float32Array {
  let m = 0;
  for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]!));
  if (m > 0) {
    const k = peak / m;
    for (let i = 0; i < d.length; i++) d[i]! *= k;
  }
  return d;
}

/** 立ち上がり（ms）と、終わりのフェード（クリック音を防ぐ） */
function edges(d: Float32Array, sr: number, attackMs: number): Float32Array {
  const a = Math.max(1, Math.floor((sr * attackMs) / 1000));
  for (let i = 0; i < a && i < d.length; i++) d[i]! *= i / a;
  const r = Math.min(d.length, Math.floor(sr * 0.03));
  for (let i = 0; i < r; i++) d[d.length - 1 - i]! *= i / r;
  return d;
}

/** 決まった白色雑音（波形を作るとき用。同じ高さの音は同じ響きになる） */
function noiseArr(n: number, seed: number): Float32Array {
  const r = seeded(seed);
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
  return d;
}

/** ピアノ（弦の不協和性・2 段の減衰・2 本の弦のうなり・ハンマーの雑音。柔らかめのフェルトの音） */
function renderPiano(m: number, sr: number): Float32Array {
  const f0 = mtof(m);
  const tau1 = clamp(3.4 * Math.pow(2, -(m - 48) / 18), 0.6, 5.5);
  const len = Math.floor(sr * Math.min(4.2, tau1 * 1.9 + 0.3));
  const d = new Float32Array(len);
  const B = 0.00018 + 0.000012 * Math.max(0, m - 36);
  const bright = clamp(1 - (m - 60) / 60, 0.45, 1.2);
  for (let n = 1; n <= 12; n++) {
    const fn = f0 * n * Math.sqrt(1 + B * n * n);
    if (fn > sr * 0.42) break;
    const amp = Math.pow(n, -1.2) * Math.exp(-(n - 1) * (0.28 / bright));
    const tSlow = tau1 / (1 + 0.5 * (n - 1));
    const tFast = Math.max(0.05, tSlow * 0.14);
    const strings = n <= 3 ? [-0.00045, 0.00045] : [0];
    for (const det of strings) {
      const w = (TAU * fn * (1 + det)) / sr;
      const c = Math.cos(w);
      const s = Math.sin(w);
      let re = 1,
        im = 0;
      let eF = 0.62,
        eS = 0.38;
      const kF = Math.exp(-1 / (tFast * sr));
      const kS = Math.exp(-1 / (tSlow * sr));
      const a = amp / strings.length;
      for (let i = 0; i < len; i++) {
        const nr = re * c - im * s;
        im = re * s + im * c;
        re = nr;
        d[i]! += im * a * (eF + eS);
        eF *= kF;
        eS *= kS;
      }
    }
  }
  // ハンマーが当たる音（ごく短い雑音）
  const hl = Math.floor(sr * 0.006);
  const hn = noiseArr(hl, m * 7 + 1);
  onePole(hn, 0.35);
  for (let i = 0; i < hl; i++) d[i]! += hn[i]! * 0.05 * (1 - i / hl);
  return edges(normalize(d, 0.5), sr, 1.5);
}

/** エレクトリックピアノ（FM。弾いた瞬間の金属の響きと、丸い持続） */
function renderRhodes(m: number, sr: number): Float32Array {
  const f = mtof(m);
  const tau = clamp(2.4 * Math.pow(2, -(m - 48) / 22), 0.7, 3);
  const len = Math.floor(sr * Math.min(4, tau * 2.3 + 0.2));
  const d = new Float32Array(len);
  const tine = f * 7.1 < sr * 0.42;
  let pc = 0,
    pm = 0,
    pt = 0;
  const wc = (TAU * f) / sr;
  const wt = (TAU * f * 7.1) / sr;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const idx = 0.22 + 1.5 * Math.exp(-t / 0.16);
    const env = Math.exp(-t / tau);
    let y = Math.sin(pc + idx * Math.sin(pm)) * env;
    y += 0.07 * Math.sin(2 * pc) * env;
    if (tine) y += 0.12 * Math.sin(pt) * Math.exp(-t / 0.035);
    d[i] = y;
    pc += wc;
    pm += wc;
    pt += wt;
  }
  return edges(normalize(d, 0.5), sr, 2);
}

interface KsOpt {
  /** 60 dB 減衰するまでの秒 */
  t60: number;
  /** 弾いた瞬間の明るさ（雑音のローパスの係数 0〜1） */
  bright: number;
  /** 弾く位置（0〜0.5。駒に近いほど硬い音） */
  pos: number;
  /** 最初の山の形（ウッドベースの指弾き）を混ぜる量 */
  bump?: number;
  /** できた音の明るさ（1 極ローパス。1 = そのまま） */
  tone: number;
  len: number;
}

/** 弦をはじく音（Karplus-Strong。小数の遅延は線形補間） */
function renderKs(m: number, sr: number, o: KsOpt): Float32Array {
  const f = mtof(m);
  const P = sr / f - 0.5;
  const N = Math.floor(P);
  const frac = P - N;
  const len = Math.floor(sr * o.len);
  const d = new Float32Array(len);
  const exc = noiseArr(N + 2, m * 13 + 5);
  onePole(exc, o.bright);
  const bump = o.bump ?? 0;
  for (let i = 0; i < N; i++) exc[i] = exc[i]! * (1 - bump) + bump * Math.pow(Math.sin((Math.PI * i) / N), 2);
  const off = Math.max(1, Math.round(o.pos * N));
  for (let i = N - 1; i >= off; i--) exc[i] = exc[i]! - exc[i - off]!;
  let mean = 0;
  for (let i = 0; i < N; i++) mean += exc[i]!;
  mean /= N;
  for (let i = 0; i < N && i < len; i++) d[i] = exc[i]! - mean;
  const g = Math.min(0.99995, Math.pow(10, -3 / (o.t60 * f)) / Math.cos((Math.PI * f) / sr));
  let prev = 0;
  for (let i = N + 1; i < len; i++) {
    const x = d[i - N]! * (1 - frac) + d[i - N - 1]! * frac;
    d[i] = g * 0.5 * (x + prev);
    prev = x;
  }
  if (o.tone < 1) onePole(d, o.tone);
  return edges(normalize(d, 0.5), sr, 1);
}

/** ベル・ガラスの音（FM。倍音がずれた澄んだ響き） */
function renderBell(m: number, sr: number): Float32Array {
  const f = mtof(m);
  const tau = clamp(2.6 * Math.pow(2, -(m - 72) / 24), 0.9, 3.5);
  const len = Math.floor(sr * Math.min(5, tau * 2.6));
  const d = new Float32Array(len);
  let pc = 0,
    pm = 0,
    p2 = 0;
  const wc = (TAU * f) / sr;
  const wm = (TAU * f * 3.5) / sr;
  const w2 = (TAU * f * 2.76) / sr;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const idx = 0.15 + 2.2 * Math.exp(-t / 0.5);
    d[i] = Math.sin(pc + idx * Math.sin(pm)) * Math.exp(-t / tau) + 0.15 * Math.sin(p2) * Math.exp(-t / (tau * 0.4));
    pc += wc;
    pm += wm;
    p2 += w2;
  }
  return edges(normalize(d, 0.45), sr, 3);
}

export type DrumId = 'kickSoft' | 'kickE' | 'brushTap' | 'brushSwish' | 'ride' | 'hatPedal' | 'hatC' | 'hatO' | 'rim' | 'clap' | 'tick' | 'tomLow';

/** 金属の響き（四角波を 6 つ。シンバル・ハイハット） */
function metal(len: number, sr: number, base: number, seed: number): Float32Array {
  const ratios = [1, 1.483, 1.8, 2.546, 2.63, 3.897];
  const d = new Float32Array(len);
  const r = seeded(seed);
  for (const k of ratios) {
    const w = (base * k) / sr;
    let ph = r();
    for (let i = 0; i < len; i++) {
      d[i]! += ph % 1 < 0.5 ? 1 : -1;
      ph += w;
    }
  }
  return d;
}

export function renderDrum(id: DrumId, sr: number): Float32Array {
  const L = (s: number) => Math.floor(sr * s);
  const env = (d: Float32Array, tau: number, from = 0) => {
    for (let i = 0; i < d.length; i++) d[i]! *= i < from ? 1 : Math.exp(-(i - from) / (tau * sr));
    return d;
  };
  switch (id) {
    case 'kickSoft':
    case 'kickE': {
      const soft = id === 'kickSoft';
      const d = new Float32Array(L(soft ? 0.45 : 0.55));
      let ph = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        const f = soft ? 50 + 45 * Math.exp(-t / 0.025) : 44 + 100 * Math.exp(-t / 0.04);
        ph += (TAU * f) / sr;
        const a = Math.exp(-t / (soft ? 0.13 : 0.24));
        d[i] = soft ? Math.sin(ph) * a : Math.tanh(1.6 * Math.sin(ph) * a);
      }
      const c = noiseArr(L(0.004), 11);
      onePole(c, 0.3);
      for (let i = 0; i < c.length; i++) d[i]! += c[i]! * (soft ? 0.12 : 0.2);
      return edges(normalize(d, 0.6), sr, 0.5);
    }
    case 'brushTap': {
      const d = noiseArr(L(0.16), 21);
      biquad(d, sr, 'bandpass', 3800, 0.6);
      return edges(normalize(env(d, 0.03), 0.4), sr, 0.5);
    }
    case 'brushSwish': {
      const d = noiseArr(L(0.5), 31);
      biquad(d, sr, 'bandpass', 2600, 0.5);
      const rise = L(0.14);
      for (let i = 0; i < d.length; i++) d[i]! *= i < rise ? Math.pow(Math.sin(((i / rise) * Math.PI) / 2), 2) : Math.exp(-(i - rise) / (0.11 * sr));
      return edges(normalize(d, 0.3), sr, 1);
    }
    case 'ride': {
      const len = L(1.7);
      const d = metal(len, sr, 540, 41);
      biquad(d, sr, 'highpass', 3000, 0.7);
      const n = noiseArr(len, 43);
      biquad(n, sr, 'highpass', 6000, 0.7);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        d[i] = d[i]! * (0.25 * Math.exp(-t / 0.9) + 0.5 * Math.exp(-t / 0.02)) + n[i]! * 0.35 * Math.exp(-t / 0.35);
      }
      biquad(d, sr, 'lowpass', 11000, 0.7);
      return edges(normalize(d, 0.35), sr, 0.5);
    }
    case 'hatPedal':
    case 'hatC':
    case 'hatO': {
      const tau = id === 'hatO' ? 0.16 : id === 'hatC' ? 0.022 : 0.03;
      const len = L(id === 'hatO' ? 0.6 : 0.14);
      const d = metal(len, sr, 760, id === 'hatPedal' ? 51 : 53);
      const n = noiseArr(len, 55);
      for (let i = 0; i < len; i++) d[i] = d[i]! * 0.5 + n[i]! * 0.6;
      biquad(d, sr, 'highpass', id === 'hatPedal' ? 4500 : 7000, 0.8);
      return edges(normalize(env(d, tau), 0.35), sr, 0.3);
    }
    case 'rim': {
      const len = L(0.08);
      const d = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        d[i] = (Math.sin(TAU * 1650 * t) * 0.7 + Math.sin(TAU * 480 * t) * 0.5) * Math.exp(-t / 0.011);
      }
      const n = noiseArr(len, 61);
      biquad(n, sr, 'highpass', 2500, 0.7);
      for (let i = 0; i < len; i++) d[i]! += n[i]! * 0.5 * Math.exp(-i / (0.005 * sr));
      return edges(normalize(d, 0.45), sr, 0.2);
    }
    case 'clap': {
      const len = L(0.38);
      const d = noiseArr(len, 71);
      biquad(d, sr, 'bandpass', 1150, 0.9);
      const bursts = [0, 0.011, 0.022].map((s) => L(s));
      for (let i = 0; i < len; i++) {
        let a = 0;
        for (const b of bursts) if (i >= b) a = Math.max(a, Math.exp(-(i - b) / (0.005 * sr)));
        const tail = i >= bursts[2]! ? 0.55 * Math.exp(-(i - bursts[2]!) / (0.09 * sr)) : 0;
        d[i]! *= Math.max(a, tail);
      }
      return edges(normalize(d, 0.4), sr, 0.2);
    }
    case 'tick': {
      const len = L(0.035);
      const d = new Float32Array(len);
      for (let i = 0; i < len; i++) d[i] = Math.sin((TAU * 4300 * i) / sr) * Math.exp(-i / (0.004 * sr));
      const n = noiseArr(len, 81);
      biquad(n, sr, 'highpass', 5000, 0.7);
      for (let i = 0; i < len; i++) d[i]! += n[i]! * 0.4 * Math.exp(-i / (0.002 * sr));
      return edges(normalize(d, 0.35), sr, 0.1);
    }
    case 'tomLow': {
      const len = L(0.8);
      const d = new Float32Array(len);
      let ph = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        ph += (TAU * (82 + 28 * Math.exp(-t / 0.07))) / sr;
        d[i] = Math.sin(ph) * Math.exp(-t / 0.3);
      }
      const n = noiseArr(L(0.03), 91);
      onePole(n, 0.25);
      for (let i = 0; i < n.length; i++) d[i]! += n[i]! * 0.2 * (1 - i / n.length);
      return edges(normalize(d, 0.55), sr, 0.5);
    }
  }
}

/** 帯域を制限したのこぎり波・四角波（PolyBLEP。折り返しの雑音を抑える） */
function blepOsc(len: number, sr: number, f: number, square: boolean): Float32Array {
  const d = new Float32Array(len);
  const dt = f / sr;
  const blep = (t: number) => {
    if (t < dt) {
      const x = t / dt;
      return x + x - x * x - 1;
    }
    if (t > 1 - dt) {
      const x = (t - 1) / dt;
      return x * x + x + x + 1;
    }
    return 0;
  };
  let ph = 0;
  for (let i = 0; i < len; i++) {
    let y: number;
    if (square) {
      y = ph < 0.5 ? 1 : -1;
      y += blep(ph);
      y -= blep((ph + 0.5) % 1);
    } else y = 2 * ph - 1 - blep(ph);
    d[i] = y;
    ph += dt;
    if (ph >= 1) ph -= 1;
  }
  return d;
}

/** 共鳴するローパス（状態変数フィルター）。cutoff(i) で 1 サンプルごとに周波数を決める */
function svfLowpass(d: Float32Array, sr: number, q: number, cutoff: (i: number) => number): void {
  let low = 0,
    band = 0;
  const damp = 1 / q;
  for (let i = 0; i < d.length; i++) {
    const f = 2 * Math.sin((Math.PI * Math.min(cutoff(i), sr * 0.2)) / sr);
    // 2 回まわして安定させる
    for (let k = 0; k < 2; k++) {
      low += f * band;
      const high = d[i]! - low - damp * band;
      band += f * high;
    }
    d[i] = low;
  }
}

/** シンセの粒（四角波・のこぎり波 → すぐ閉じるローパス）。明るさ 0〜1 は 5 段にまとめてしまう */
export function renderPluck(m: number, sr: number, bright: number, square: boolean): Float32Array {
  const len = Math.floor(sr * 0.5);
  const d = blepOsc(len, sr, mtof(m), square);
  const top = 400 + 3200 * bright;
  const tau = (0.05 + 0.05 * bright) * sr;
  svfLowpass(d, sr, 1.4, (i) => 280 + (top - 280) * Math.exp(-i / tau));
  for (let i = 0; i < len; i++) d[i]! *= Math.exp(-i / (0.09 * sr));
  return edges(normalize(d, 0.45), sr, 2);
}

/** シンセベース（のこぎり波 → 共鳴するローパスがすぐ閉じる ＋ 正弦波）。開き 0〜1 は 5 段にまとめる */
export function renderSynthBass(m: number, sr: number, open: number): Float32Array {
  const len = Math.floor(sr * 0.6);
  const f = mtof(m);
  const d = blepOsc(len, sr, f, false);
  const top = 160 + 300 + 1500 * open;
  const floor = 140 + 150 * open;
  svfLowpass(d, sr, 4, (i) => floor + (top - floor) * Math.exp(-i / (0.07 * sr)));
  const w = (TAU * f) / sr;
  for (let i = 0; i < len; i++) d[i] = d[i]! * 0.8 + Math.sin(w * i) * 0.9;
  return edges(normalize(d, 0.55), sr, 3);
}

export type Inst = 'piano' | 'rhodes' | 'bass' | 'guitar' | 'koto' | 'bell';

export const INST_SR: Record<Inst, number> = { piano: 32000, rhodes: 24000, bass: 24000, guitar: 32000, koto: 32000, bell: 32000 };

/** 楽器の 1 音の波形（試験でも使う） */
export function renderInst(inst: Inst, m: number, sr: number): Float32Array {
  switch (inst) {
    case 'piano':
      return renderPiano(m, sr);
    case 'rhodes':
      return renderRhodes(m, sr);
    case 'bass':
      return renderKs(m, sr, { t60: clamp(1.9 - (m - 28) * 0.03, 0.9, 1.9), bright: 0.09, pos: 0.18, bump: 0.55, tone: 0.32, len: 1.9 });
    case 'guitar':
      return renderKs(m, sr, { t60: clamp(2.6 - (m - 50) * 0.03, 1.2, 2.6), bright: 0.22, pos: 0.24, tone: 0.42, len: 2.6 });
    case 'koto':
      return renderKs(m, sr, { t60: clamp(3.4 - (m - 60) * 0.04, 1.6, 3.4), bright: 0.55, pos: 0.11, tone: 0.7, len: 3.4 });
    case 'bell':
      return renderBell(m, sr);
  }
}

/** 作った波形をしまっておく（多すぎたら古いものから捨てる。スマホのメモリのため） */
export class SampleBank {
  private map = new Map<string, AudioBuffer>();
  private samples = 0;
  private static readonly MAX_SAMPLES = 4_000_000;

  constructor(private ctx: BaseAudioContext) {}

  private put(key: string, d: Float32Array, sr: number): AudioBuffer {
    const b = this.ctx.createBuffer(1, d.length, sr);
    b.getChannelData(0).set(d);
    this.map.set(key, b);
    this.samples += d.length;
    for (const [k, v] of this.map) {
      if (this.samples <= SampleBank.MAX_SAMPLES) break;
      if (k === key) continue;
      this.map.delete(k);
      this.samples -= v.length;
    }
    return b;
  }

  note(inst: Inst, m: number): AudioBuffer {
    const mi = Math.round(m);
    const key = `${inst}:${mi}`;
    const hit = this.map.get(key);
    if (hit) {
      // よく使うものを後ろへ（捨てるのは前から）
      this.map.delete(key);
      this.map.set(key, hit);
      return hit;
    }
    const sr = INST_SR[inst];
    return this.put(key, renderInst(inst, mi, sr), sr);
  }

  /** シンセの粒（明るさは 5 段） */
  pluck(m: number, bright: number, square: boolean): AudioBuffer {
    const b = Math.round(clamp(bright, 0, 1) * 4);
    const key = `p:${square ? 'q' : 's'}:${Math.round(m)}:${b}`;
    const hit = this.map.get(key);
    if (hit) return hit;
    return this.put(key, renderPluck(Math.round(m), 32000, b / 4, square), 32000);
  }

  /** シンセベース（開きは 5 段） */
  synthBass(m: number, open: number): AudioBuffer {
    const o = Math.round(clamp(open, 0, 1) * 4);
    const key = `sb:${Math.round(m)}:${o}`;
    const hit = this.map.get(key);
    if (hit) return hit;
    return this.put(key, renderSynthBass(Math.round(m), 24000, o / 4), 24000);
  }

  drum(id: DrumId): AudioBuffer {
    const key = `d:${id}`;
    const hit = this.map.get(key);
    if (hit) return hit;
    const sr = id === 'kickSoft' || id === 'kickE' || id === 'tomLow' ? 24000 : 32000;
    return this.put(key, renderDrum(id, sr), sr);
  }
}

// ───────────── 鳴らす（WebAudio の節） ─────────────

/** 曲が使う出口と道具 */
export interface TrackEnv {
  ctx: BaseAudioContext;
  /** 乾いた音の出口（曲ごと。切り替えのフェードはここで掛かる） */
  out: AudioNode;
  /** 残響へ送る出口（曲ごと） */
  verb: AudioNode;
  bank: SampleBank;
  rand: Rand;
  /** 2 秒の白色雑音（息・風の音） */
  noise: AudioBuffer;
  /** 低負荷（画質「低」）: 重ねる音を減らす */
  lowLoad: boolean;
  /** 試験用: この名前の通り道だけ鳴らす（楽器ごとの音量の釣り合いを測る） */
  solo?: string;
}

export interface ChOpt {
  /** 楽器の名前（試験で 1 つだけ鳴らすとき） */
  name: string;
  gain: number;
  pan?: number;
  /** 残響へ送る量 */
  verb?: number;
  /** ローパス（Hz） */
  lp?: number;
  /** 山を足す（フォルマント。サックスなど） */
  peaks?: [number, number, number][];
  /** やまびこ（ディレイ）へ送る */
  delay?: { node: AudioNode; send: number };
}

/** 楽器ごとの通り道（音量・定位・残響・ディレイ）。音符はここへつなぐ */
export class Ch {
  readonly input: GainNode;
  readonly level: GainNode;
  readonly filter: BiquadFilterNode | null;

  constructor(env: TrackEnv, o: ChOpt) {
    const c = env.ctx;
    this.input = c.createGain();
    let node: AudioNode = this.input;
    this.filter = null;
    if (o.lp) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.lp;
      f.Q.value = 0.6;
      node.connect(f);
      node = f;
      this.filter = f;
    }
    for (const [freq, gain, q] of o.peaks ?? []) {
      const f = c.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = freq;
      f.gain.value = gain;
      f.Q.value = q;
      node.connect(f);
      node = f;
    }
    this.level = c.createGain();
    this.level.gain.value = env.solo && env.solo !== o.name ? 0 : o.gain;
    node.connect(this.level);
    let last: AudioNode = this.level;
    if (o.pan && typeof c.createStereoPanner === 'function') {
      const p = c.createStereoPanner();
      p.pan.value = o.pan;
      this.level.connect(p);
      last = p;
    }
    last.connect(env.out);
    if (o.verb) {
      const s = c.createGain();
      s.gain.value = o.verb;
      last.connect(s).connect(env.verb);
    }
    if (o.delay) {
      const s = c.createGain();
      s.gain.value = o.delay.send;
      last.connect(s).connect(o.delay.node);
    }
  }
}

/** テンポに合わせたやまびこ（フィードバックの中で高い音を削る）。出口は乾いた音と残響の両方 */
export function makeDelay(env: TrackEnv, time: number, feedback: number, lp: number, wet: number): AudioNode {
  const c = env.ctx;
  const input = c.createGain();
  const d = c.createDelay(2);
  d.delayTime.value = time;
  const fb = c.createGain();
  fb.gain.value = feedback;
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = lp;
  const out = c.createGain();
  out.gain.value = wet;
  input.connect(d);
  d.connect(f).connect(fb).connect(d);
  f.connect(out);
  out.connect(env.out);
  const vs = c.createGain();
  vs.gain.value = 0.4;
  out.connect(vs).connect(env.verb);
  return input;
}

export interface PlayOpt {
  /** 音量（0〜1） */
  gain: number;
  /** 何秒で離すか（なければ最後まで鳴らす） */
  dur?: number;
  /** 離したあと消えるまで（秒） */
  rel?: number;
  /** 再生の速さ（音の高さを少しずらす） */
  rate?: number;
  /** 始めに音の高さを曲げる（セント。琴の押し手・ベースのすべり） */
  bendFrom?: number;
  bendTime?: number;
}

/** しまってある波形を鳴らす */
export function play(env: TrackEnv, ch: Ch, buf: AudioBuffer, t: number, o: PlayOpt): void {
  const c = env.ctx;
  const src = c.createBufferSource();
  src.buffer = buf;
  if (o.rate) src.playbackRate.value = o.rate;
  if (o.bendFrom) {
    src.detune.setValueAtTime(o.bendFrom, t);
    src.detune.linearRampToValueAtTime(0, t + (o.bendTime ?? 0.1));
  }
  const g = c.createGain();
  g.gain.value = o.gain;
  src.connect(g).connect(ch.input);
  src.start(Math.max(0, t));
  const len = buf.duration / (o.rate ?? 1);
  if (o.dur !== undefined && o.dur < len) {
    const rel = o.rel ?? 0.15;
    g.gain.setValueAtTime(o.gain, t + o.dur);
    g.gain.setTargetAtTime(0, t + o.dur, rel / 4);
    src.stop(t + Math.min(len, o.dur + rel * 1.3));
  }
}

export function note(env: TrackEnv, ch: Ch, inst: Inst, m: number, t: number, o: PlayOpt): void {
  play(env, ch, env.bank.note(inst, m), t, o);
}

/** 打楽器（cut 秒で消す。長い響きの重なりを減らして軽くする） */
export function drum(env: TrackEnv, ch: Ch, id: DrumId, t: number, gain: number, cut?: number): void {
  play(env, ch, env.bank.drum(id), t, { gain, dur: cut, rel: 0.25 });
}

/** 和音をばらして弾く（ストラム・アルペジオの少しのずれ） */
export function chordNotes(env: TrackEnv, ch: Ch, inst: Inst, ms: number[], t: number, o: PlayOpt & { spread?: number }): void {
  ms.forEach((m, i) => note(env, ch, inst, m, t + i * (o.spread ?? 0.008) + env.rand() * 0.004, { ...o, gain: o.gain * between(env.rand, 0.85, 1) }));
}

function envGain(c: BaseAudioContext, t: number, peak: number, attack: number, hold: number, rel: number): GainNode {
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.setValueAtTime(peak, t + Math.max(attack, hold));
  g.gain.setTargetAtTime(0, t + Math.max(attack, hold), rel / 4);
  return g;
}

/** 管楽器（サックス）: のこぎり波 2 本 → 明るさの変わるローパス。始めにしゃくり上げ、伸ばすとビブラート、息の雑音 */
export function sax(env: TrackEnv, ch: Ch, m: number, t: number, dur: number, vel: number): void {
  const c = env.ctx;
  const f = mtof(m);
  const end = t + dur + 0.5;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 0.9;
  lp.frequency.setValueAtTime(600, t);
  lp.frequency.linearRampToValueAtTime(1300 + vel * 1500, t + 0.07);
  lp.frequency.setTargetAtTime(1000 + vel * 700, t + 0.09, 0.25);
  const g = envGain(c, t, 0.16 * vel, 0.05, dur, 0.12);
  lp.connect(g).connect(ch.input);
  const lfo = dur > 0.45 ? c.createOscillator() : null;
  const depth = lfo ? c.createGain() : null;
  if (lfo && depth) {
    lfo.frequency.value = 5.1;
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(0, t + 0.28);
    depth.gain.linearRampToValueAtTime(9, t + 0.7);
    lfo.connect(depth);
    lfo.start(t);
    lfo.stop(end);
  }
  for (const det of [-5, 5]) {
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    o.detune.setValueAtTime(det - 45, t);
    o.detune.linearRampToValueAtTime(det, t + 0.07);
    if (depth) depth.connect(o.detune);
    o.connect(lp);
    o.start(t);
    o.stop(end);
  }
  // 息
  const n = c.createBufferSource();
  n.buffer = env.noise;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = Math.min(4000, f * 3);
  bp.Q.value = 1.2;
  const ng = envGain(c, t, 0.05 * vel, 0.03, dur * 0.6, 0.1);
  n.connect(bp).connect(ng).connect(ch.input);
  n.start(t, env.rand() * 1.4);
  n.stop(end);
}

/** 尺八風の笛: 正弦波＋三角波、息の雑音、始めは低めから上げる（メリ）、ゆっくりのビブラート */
export function flute(env: TrackEnv, ch: Ch, m: number, t: number, dur: number, vel: number, meri = 0): void {
  const c = env.ctx;
  const f = mtof(m);
  const end = t + dur + 0.8;
  const g = envGain(c, t, 0.17 * vel, 0.18, dur, 0.35);
  g.connect(ch.input);
  const lfo = c.createOscillator();
  lfo.frequency.value = 4.3;
  const depth = c.createGain();
  depth.gain.setValueAtTime(0, t);
  depth.gain.linearRampToValueAtTime(0, t + Math.min(0.5, dur * 0.4));
  depth.gain.linearRampToValueAtTime(14, t + Math.min(1.2, dur * 0.8));
  lfo.connect(depth);
  lfo.start(t);
  lfo.stop(end);
  ([
    ['sine', 1],
    ['triangle', 0.35],
  ] as const).forEach(([type, a]) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.setValueAtTime(-meri, t);
    o.detune.linearRampToValueAtTime(0, t + 0.3);
    depth.connect(o.detune);
    const og = c.createGain();
    og.gain.value = a;
    o.connect(og).connect(g);
    o.start(t);
    o.stop(end);
  });
  const n = c.createBufferSource();
  n.buffer = env.noise;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = Math.min(5000, f * 2);
  bp.Q.value = 0.9;
  const ng = envGain(c, t, 0.09 * vel, 0.08, dur * 0.3, 0.5);
  n.connect(bp).connect(ng).connect(ch.input);
  n.start(t, env.rand() * 1.2);
  n.stop(end);
}

export interface PadOpt {
  type?: OscillatorType;
  detune?: number;
  attack?: number;
  release?: number;
  gain: number;
  /** ローパス（Hz。動かすと 1 サンプルごとの計算になり重いので、決めた値のまま） */
  cutoff: number;
}

/** 持続する和音（のこぎり波 2 本ずつ → ゆっくり動くローパス） */
export function pad(env: TrackEnv, ch: Ch, ms: number[], t: number, dur: number, o: PadOpt): void {
  const c = env.ctx;
  const rel = o.release ?? 2.5;
  const end = t + dur + rel * 1.3;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 0.5;
  lp.frequency.value = o.cutoff;
  const g = envGain(c, t, o.gain / Math.sqrt(ms.length), o.attack ?? 1.5, dur, rel);
  lp.connect(g).connect(ch.input);
  const det = o.detune ?? 7;
  const voices = env.lowLoad ? [0] : [-det, det];
  for (const m of ms) {
    for (const d of voices) {
      const osc = c.createOscillator();
      osc.type = o.type ?? 'sawtooth';
      osc.frequency.value = mtof(m);
      osc.detune.value = d + (env.rand() - 0.5) * 3;
      osc.connect(lp);
      osc.start(t);
      osc.stop(end);
    }
  }
}

export interface StringsOpt {
  gain: number;
  /** 弓の立ち上がり（秒） */
  attack?: number;
  release?: number;
  /** ローパス（Hz。pad と同じく決めた値のまま） */
  cutoff?: number;
  /** ビブラートの深さ（セント） */
  vib?: number;
}

/**
 * 弦楽合奏（高級カジノの曲。統合カジノ G4）: 少しずつ音程のずれたのこぎり波 3 本（低負荷は 1 本）→ ローパス。
 * 弓でゆっくり立ち上がり、少し遅れてビブラートが掛かる（ビブラートは 1 回の和音で 1 つを共有して軽くする）。胴鳴りの山は通り道（Ch の peaks）で足す
 */
export function strings(env: TrackEnv, ch: Ch, ms: number[], t: number, dur: number, o: StringsOpt): void {
  const c = env.ctx;
  const att = o.attack ?? 0.5;
  const rel = o.release ?? 1.2;
  const end = t + dur + rel * 1.4;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 0.6;
  lp.frequency.value = o.cutoff ?? 2800;
  const g = envGain(c, t, o.gain / Math.sqrt(ms.length), att, dur, rel);
  lp.connect(g).connect(ch.input);
  const lfo = c.createOscillator();
  lfo.frequency.value = 5.2 + (env.rand() - 0.5) * 0.5;
  const depth = c.createGain();
  depth.gain.setValueAtTime(0, t);
  depth.gain.linearRampToValueAtTime(0, t + Math.min(0.35, dur * 0.3));
  depth.gain.linearRampToValueAtTime(o.vib ?? 7, t + Math.min(1.1, dur * 0.7));
  lfo.connect(depth);
  lfo.start(t);
  lfo.stop(end);
  const dets = env.lowLoad ? [0] : [-10, 0, 9];
  for (const m of ms) {
    for (const d of dets) {
      const osc = c.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = mtof(m);
      osc.detune.value = d + (env.rand() - 0.5) * 4;
      depth.connect(osc.detune);
      osc.connect(lp);
      // 奏者ごとに弓の入りが少しずれる
      osc.start(t + env.rand() * 0.025);
      osc.stop(end);
    }
  }
}

/** 低い持続音（正弦波＋5 度上の三角波。ゆっくり膨らむ） */
export function drone(env: TrackEnv, ch: Ch, m: number, t: number, dur: number, gain: number): void {
  const c = env.ctx;
  const end = t + dur + 4;
  const g = envGain(c, t, gain, Math.min(3, dur * 0.4), dur, 3);
  g.connect(ch.input);
  ([
    [m, 'sine', 1],
    [m + 12, 'sine', 0.22],
    [m + 19, 'triangle', 0.08],
  ] as const).forEach(([mm, type, a]) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = mtof(mm);
    const og = c.createGain();
    og.gain.value = a;
    o.connect(og).connect(g);
    o.start(t);
    o.stop(end);
  });
}

/** シンセベース（作っておいた波形。dur 秒で離す） */
export function synthBass(env: TrackEnv, ch: Ch, m: number, t: number, dur: number, vel: number, open: number): void {
  play(env, ch, env.bank.synthBass(m, open), t, { gain: 0.55 * vel, dur, rel: 0.05 });
}

/** シンセの粒（機械的な音色） */
export function pluck(env: TrackEnv, ch: Ch, m: number, t: number, vel: number, bright: number, type: 'square' | 'sawtooth' = 'square'): void {
  play(env, ch, env.bank.pluck(m, bright, type === 'square'), t, { gain: 0.3 * vel });
}

/** 残響の響き（左右で違う、だんだん暗くなる雑音） */
export function reverbIR(ctx: BaseAudioContext, sec: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * sec);
  const pre = Math.floor(sr * 0.012);
  const b = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    const r = seeded(1234 + ch * 777);
    let y = 0;
    for (let i = pre; i < len; i++) {
      const x = i / len;
      const a = 0.75 - 0.6 * x;
      y += a * (r() * 2 - 1 - y);
      d[i] = y * Math.exp((-6.9 * (i - pre)) / (len - pre));
    }
  }
  return b;
}

/** 2 秒の白色雑音 */
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const b = ctx.createBuffer(1, sr * 2, sr);
  const d = b.getChannelData(0);
  const r = seeded(99);
  for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
  return b;
}
