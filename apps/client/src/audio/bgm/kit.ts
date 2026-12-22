// 地下カジノの BGM の楽器（統合演出設計書 2・9。すべてオリジナルの合成で、音声ファイルは使わない）。
//
// 減衰する楽器（ピアノ・エレピ・ウッドベース・ギター・琴・琵琶・揚琴・ベル・エレキベース・クラビネット・ドラム）と金管の短い音は、音の高さごとに 1 回だけ JS で波形を作って
// AudioBuffer にしまい、鳴らすときは再生するだけにする（1 音 = 再生の節 1 つ + 音量の節 1 つ。スマホでも軽い）。
// 伸ばす楽器（サックス・尺八風の笛・二胡風の弓・パッド・シンセベース・シンセの粒・持続音）は、その場で発振器を組む。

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
  /** 音の高さを少しずらす（セント。揚琴の 2 本の弦） */
  cents?: number;
  /** 弾き方の雑音を変える（同じ高さの 2 本目の弦） */
  seed?: number;
}

/** 弦をはじく音（Karplus-Strong。小数の遅延は線形補間） */
function renderKs(m: number, sr: number, o: KsOpt): Float32Array {
  const f = mtof(m) * Math.pow(2, (o.cents ?? 0) / 1200);
  const P = sr / f - 0.5;
  const N = Math.floor(P);
  const frac = P - N;
  const len = Math.floor(sr * o.len);
  const d = new Float32Array(len);
  const exc = noiseArr(N + 2, m * 13 + 5 + (o.seed ?? 0) * 101);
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

/**
 * 琵琶（シックボーの曲。統合カジノ G7）: 義甲（つけ爪）で駒の近くを弾く、明るく硬い音。弾いた瞬間の「パッ」という爪の音があり、
 * ギターより早く消える（輪指のトレモロは、この短い音を細かく弾き直して作る）
 */
function renderPipa(m: number, sr: number): Float32Array {
  const d = renderKs(m, sr, { t60: clamp(1.8 - (m - 57) * 0.035, 0.7, 1.8), bright: 0.88, pos: 0.075, tone: 0.88, len: 1.5 });
  const n = noiseArr(Math.floor(sr * 0.004), m * 17 + 3);
  biquad(n, sr, 'highpass', 2600, 0.7);
  normalize(n, 1);
  for (let i = 0; i < n.length; i++) d[i]! += n[i]! * 0.14 * (1 - i / n.length);
  return edges(normalize(d, 0.5), sr, 0.4);
}

/**
 * 揚琴（シックボーの曲。統合カジノ G7）: 竹のばちで打つ。1 つの音に 2 本の弦があり、少しずれて揺れる澄んだ響きが長く残る。
 * ばちが当たる瞬間は硬く、すぐ丸くなる
 */
function renderYangqin(m: number, sr: number): Float32Array {
  const o: KsOpt = { t60: clamp(3 - (m - 60) * 0.04, 1.3, 3), bright: 0.5, pos: 0.12, bump: 0.35, tone: 0.8, len: 2.4 };
  const a = renderKs(m, sr, { ...o, cents: -2.5 });
  const b = renderKs(m, sr, { ...o, cents: 2.5, seed: 7 });
  const d = new Float32Array(a.length);
  for (let i = 0; i < d.length; i++) d[i] = a[i]! + b[i]!;
  const n = noiseArr(Math.floor(sr * 0.003), m * 19 + 7);
  biquad(n, sr, 'highpass', 3500, 0.7);
  normalize(n, 1);
  for (let i = 0; i < n.length; i++) d[i]! += n[i]! * 0.12 * (1 - i / n.length);
  return edges(normalize(d, 0.5), sr, 0.4);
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

export type DrumId = 'kickSoft' | 'kickE' | 'brushTap' | 'brushSwish' | 'ride' | 'hatPedal' | 'hatC' | 'hatO' | 'rim' | 'clap' | 'tick' | 'tomLow' | 'scrape' | 'tanggu' | 'woodBlock' | 'bo' | 'snare' | 'crash' | 'cowbell' | 'scratch';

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
    case 'scrape': {
      // チチャーラ（タンゴ。駒の向こうを弓でこする、ギーッという音）: 帯域の雑音を、弓が引っかかっては滑る細かい刻みで揺らす
      const len = L(0.2);
      const d = noiseArr(len, 101);
      biquad(d, sr, 'bandpass', 2300, 1.6);
      let ph = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        ph += (58 + 14 * Math.sin(t * 37)) / sr;
        const stick = Math.pow(1 - (ph % 1), 3);
        const a = Math.min(1, t / 0.012) * Math.exp(-Math.max(0, t - 0.05) / 0.05);
        d[i]! *= (0.3 + stick) * a;
      }
      return edges(normalize(d, 0.4), sr, 0.3);
    }
    case 'tanggu': {
      // 堂鼓（中国の太鼓。統合カジノ G7）: 皮を強く張った小さめの太鼓。高めの音がすぐ下がり、ばちが皮を打つ「パン」という音
      const len = L(0.5);
      const d = new Float32Array(len);
      let ph = 0,
        ph2 = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const f = 116 + 64 * Math.exp(-t / 0.03);
        ph += (TAU * f) / sr;
        ph2 += (TAU * f * 1.59) / sr;
        d[i] = (Math.sin(ph) + 0.35 * Math.sin(ph2) * Math.exp(-t / 0.05)) * Math.exp(-t / 0.15);
      }
      const n = noiseArr(L(0.025), 131);
      biquad(n, sr, 'bandpass', 1400, 0.9);
      normalize(n, 1);
      for (let i = 0; i < n.length; i++) d[i]! += n[i]! * 0.35 * Math.exp(-i / (0.005 * sr));
      return edges(normalize(d, 0.55), sr, 0.3);
    }
    case 'woodBlock': {
      // 梆子（拍子木。統合カジノ G7）: 硬い木を打つ「コッ」という短い音
      const len = L(0.12);
      const d = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        d[i] = Math.sin(TAU * 1180 * t) * Math.exp(-t / 0.02) + 0.45 * Math.sin(TAU * 2950 * t) * Math.exp(-t / 0.008);
      }
      const n = noiseArr(L(0.004), 141);
      biquad(n, sr, 'highpass', 3000, 0.7);
      normalize(n, 1);
      for (let i = 0; i < n.length; i++) d[i]! += n[i]! * 0.25 * (1 - i / n.length);
      return edges(normalize(d, 0.4), sr, 0.1);
    }
    case 'bo': {
      // 鈸（中国のシンバル。統合カジノ G7）: ざらついた金属の「シャーン」。打った瞬間が強く、残りは少し短め
      const len = L(1.3);
      const d = metal(len, sr, 410, 151);
      biquad(d, sr, 'highpass', 1500, 0.7);
      const n = noiseArr(len, 153);
      biquad(n, sr, 'bandpass', 4200, 0.6);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        d[i] = d[i]! * (0.3 * Math.exp(-t / 0.4) + 0.5 * Math.exp(-t / 0.03)) + n[i]! * (0.6 * Math.exp(-t / 0.3) + 0.5 * Math.exp(-t / 0.02));
      }
      biquad(d, sr, 'lowpass', 10000, 0.7);
      return edges(normalize(d, 0.4), sr, 0.3);
    }
    case 'snare': {
      // ファンクのスネア（統合カジノ G8）: 強く張った皮の「タン」（胴の 2 つの音がすぐ下がる）と、響き線のざらついた「シャッ」。
      // 小さく叩けばゴーストノート
      const len = L(0.32);
      const d = new Float32Array(len);
      let p1 = 0,
        p2 = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        p1 += (TAU * (185 + 70 * Math.exp(-t / 0.008))) / sr;
        p2 += (TAU * (335 + 50 * Math.exp(-t / 0.008))) / sr;
        d[i] = (Math.sin(p1) * 0.8 + Math.sin(p2) * 0.42) * Math.exp(-t / 0.055);
      }
      const n = noiseArr(len, 161);
      biquad(n, sr, 'highpass', 1700, 0.7);
      biquad(n, sr, 'lowpass', 9500, 0.7);
      normalize(n, 1);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        d[i]! += n[i]! * (0.62 * Math.exp(-t / 0.12) + 0.5 * Math.exp(-t / 0.004));
      }
      return edges(normalize(d, 0.5), sr, 0.2);
    }
    case 'crash': {
      // クラッシュシンバル（統合カジノ G8）: 打った瞬間の明るい「ジャーン」が長く残る（鈸より澄んで、高い）
      const len = L(2.2);
      const d = metal(len, sr, 470, 171);
      biquad(d, sr, 'highpass', 2600, 0.7);
      const n = noiseArr(len, 173);
      biquad(n, sr, 'highpass', 4200, 0.6);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        d[i] = d[i]! * (0.2 * Math.exp(-t / 0.9) + 0.4 * Math.exp(-t / 0.025)) + n[i]! * (0.5 * Math.exp(-t / 0.75) + 0.5 * Math.exp(-t / 0.015));
      }
      biquad(d, sr, 'lowpass', 12500, 0.7);
      return edges(normalize(d, 0.36), sr, 0.3);
    }
    case 'cowbell': {
      // カウベル（統合カジノ G8）: 2 つの四角波（ずれた 2 つの高さ）を帯域で絞った「カン」
      const len = L(0.32);
      const a = blepOsc(len, sr, 587, true);
      const b = blepOsc(len, sr, 845, true);
      const d = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        d[i] = (a[i]! + b[i]!) * (0.75 * Math.exp(-t / 0.012) + 0.4 * Math.exp(-t / 0.09));
      }
      biquad(d, sr, 'bandpass', 1900, 0.75);
      return edges(normalize(d, 0.35), sr, 0.2);
    }
    case 'scratch': {
      // ミュートしたカッティング（統合カジノ G8）: 左手で弦を軽く押さえてかき鳴らす「チャッ」。4 本の弦の短い響きを少しずつずらして重ねる
      const len = L(0.09);
      const d = new Float32Array(len);
      const n = noiseArr(len, 181);
      [165, 220, 294, 392].forEach((f, k) => {
        const D = Math.max(1, Math.round(sr / f));
        const off = L(0.0025 * k);
        const ex = L(0.004);
        const y = new Float32Array(len);
        for (let i = off; i < len; i++) y[i] = (i - off < ex ? n[i]! : 0) + (i - D >= off ? y[i - D]! * 0.5 : 0);
        for (let i = 0; i < len; i++) d[i]! += y[i]!;
      });
      biquad(d, sr, 'bandpass', 1800, 0.8);
      for (let i = 0; i < len; i++) d[i]! *= Math.exp(-i / (0.02 * sr));
      return edges(normalize(d, 0.4), sr, 0.2);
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

/**
 * 弦のスタッカート（タンゴの刻み。統合カジノ G5）: 少しずつずらしたのこぎり波 3 本（奏者が 2 ms ずつずれて入る）と弓が弦をかむ雑音。
 * はじめは明るく、すぐ暗くなる。0.1 秒で弓を止めて素早く消える。毎回発振器を作ると重いので、高さごとに作っておく
 */
function renderStacc(m: number, sr: number): Float32Array {
  const len = Math.floor(sr * 0.3);
  const f = mtof(m);
  const d = new Float32Array(len);
  [-10, 0, 9].forEach((c, k) => {
    const o = blepOsc(len, sr, f * Math.pow(2, c / 1200), false);
    const off = Math.floor(sr * 0.002 * k);
    for (let i = off; i < len; i++) d[i]! += o[i - off]!;
  });
  const n = noiseArr(Math.floor(sr * 0.03), 111 + m);
  biquad(n, sr, 'bandpass', 3000, 0.8);
  for (let i = 0; i < n.length; i++) d[i]! += n[i]! * 0.8 * Math.exp(-i / (0.006 * sr));
  // svfLowpass は 1 サンプルに 2 回まわすので、渡す値の約 2 倍で切れる（約 2.3〜4.9 kHz）
  svfLowpass(d, sr, 0.8, (i) => 1150 + 1300 * Math.exp(-i / (0.03 * sr)));
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    d[i]! *= t < 0.006 ? t / 0.006 : t < 0.1 ? 1 - (t - 0.006) * 1.6 : (1 - 0.094 * 1.6) * Math.exp(-(t - 0.1) / 0.028);
  }
  return edges(normalize(d, 0.45), sr, 1);
}

/**
 * バンドネオンの短い音（速い走句・合いの手。統合カジノ G5）: bandoneon() と同じ作り（のこぎり波＋細い四角波・蛇腹の押し出し・ボタンの音）を
 * 伸ばしたまま作っておき、長さは鳴らすときに切る（0.2 秒まで）。短い音を毎回発振器で作ると重いので
 */
function renderReed(m: number, sr: number): Float32Array {
  const len = Math.floor(sr * 0.26);
  const f = mtof(m);
  const a = blepOsc(len, sr, f * Math.pow(2, -3 / 1200), false);
  const b = blepOsc(len, sr, f * Math.pow(2, 4 / 1200), true);
  const d = new Float32Array(len);
  // 四角波は向きを逆にして足す（WebAudio の発振器と同じく、のこぎり波と基音の向きをそろえる。逆だと低い音が打ち消し合って細くなる）
  for (let i = 0; i < len; i++) d[i] = a[i]! - b[i]! * 0.42;
  // bandoneon() のローパスと同じ所で切る（svfLowpass は渡す値の約 2 倍で切れるので半分を渡す）
  const top = Math.min(8000, 1500 + f * 3.63) / 2;
  svfLowpass(d, sr, 1.1, (i) => {
    const t = i / sr;
    return t < 0.025 ? top * (0.5 + (0.5 * t) / 0.025) : top * (0.75 + 0.25 * Math.exp(-(t - 0.025) / 0.2));
  });
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    d[i]! *= t < 0.02 ? (1.22 * t) / 0.02 : 1 + 0.22 * Math.exp(-(t - 0.02) / 0.07);
  }
  // 音の大きさはリードの音だけで決める（ボタンの雑音は後から小さく足す）
  normalize(d, 0.42);
  const n = noiseArr(Math.floor(sr * 0.03), 121 + m);
  biquad(n, sr, 'bandpass', 1900, 1.1);
  normalize(n, 1);
  for (let i = 0; i < n.length; i++) d[i]! += n[i]! * 0.05 * Math.exp(-i / (0.008 * sr));
  return edges(d, sr, 1);
}

/** のこぎり波（PolyBLEP）。高さを 1 サンプルごとに変えられる（金管の吹き始めのしゃくり） */
function blepSawVar(len: number, sr: number, freqAt: (i: number) => number, ph0: number): Float32Array {
  const d = new Float32Array(len);
  let ph = ph0;
  for (let i = 0; i < len; i++) {
    const dt = freqAt(i) / sr;
    let y = 2 * ph - 1;
    if (ph < dt) {
      const x = ph / dt;
      y -= x + x - x * x - 1;
    } else if (ph > 1 - dt) {
      const x = (ph - 1) / dt;
      y -= x * x + x + x + 1;
    }
    d[i] = y;
    ph += dt;
    if (ph >= 1) ph -= 1;
  }
  return d;
}

/**
 * 金管の短い音（クラップスの曲の「バッ」という合いの手・リフ。統合カジノ G8）: のこぎり波 2 本（少しずらす）。少し低くから入り、
 * 吹いた瞬間に明るく開いて（「ブワッ」）、少し暗く落ち着く。伸ばしたまま作っておき、長さは鳴らすときに切る（0.9 秒まで）
 */
function renderBrass(m: number, sr: number): Float32Array {
  const len = Math.floor(sr * 0.9);
  const f = mtof(m);
  const d = new Float32Array(len);
  [-6, 5].forEach((c, k) => {
    const fc = f * Math.pow(2, c / 1200);
    const o = blepSawVar(len, sr, (i) => fc * Math.pow(2, (-38 * Math.exp(-i / (0.016 * sr))) / 1200), k * 0.37);
    for (let i = 0; i < len; i++) d[i]! += o[i]!;
  });
  const top = Math.min(9000, f * 7 + 1500);
  // svfLowpass は渡す値の約 2 倍で切れるので半分を渡す
  svfLowpass(d, sr, 1.15, (i) => {
    const t = i / sr;
    return (t < 0.028 ? f * 1.3 + (top - f * 1.3) * (t / 0.028) : top * (0.62 + 0.38 * Math.exp(-(t - 0.028) / 0.12))) / 2;
  });
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    d[i]! *= t < 0.012 ? t / 0.012 : 1 + 0.28 * Math.exp(-(t - 0.012) / 0.06);
  }
  normalize(d, 0.42);
  // 息の雑音（吹き始め）
  const n = noiseArr(Math.floor(sr * 0.04), 191 + m);
  biquad(n, sr, 'bandpass', Math.min(5000, f * 3), 1.1);
  normalize(n, 1);
  for (let i = 0; i < n.length; i++) d[i]! += n[i]! * 0.04 * Math.exp(-i / (0.012 * sr));
  return edges(d, sr, 1);
}

/** エレキベース（指弾き。統合カジノ G8）: ウッドベースより明るく芯のある音。少しだけ歪ませて中域を出す */
function renderEbass(m: number, sr: number): Float32Array {
  const d = renderKs(m, sr, { t60: clamp(2.4 - (m - 28) * 0.03, 1.2, 2.4), bright: 0.34, pos: 0.16, bump: 0.3, tone: 0.55, len: 1.6 });
  for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i]! * 2.6);
  return edges(normalize(d, 0.5), sr, 1);
}

/** スラップのプル（ポップ。統合カジノ G8）: 弦を引っぱって指板に当てる、硬く明るい「ペチッ」 */
function renderPop(m: number, sr: number): Float32Array {
  const d = renderKs(m, sr, { t60: clamp(1.4 - (m - 40) * 0.02, 0.7, 1.4), bright: 0.9, pos: 0.05, tone: 0.95, len: 1 });
  const n = noiseArr(Math.floor(sr * 0.003), m * 23 + 9);
  biquad(n, sr, 'highpass', 2200, 0.7);
  normalize(n, 1);
  for (let i = 0; i < n.length; i++) d[i]! += n[i]! * 0.3 * (1 - i / n.length);
  for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i]! * 1.8);
  return edges(normalize(d, 0.5), sr, 0.3);
}

/**
 * クラビネット（統合カジノ G8）: 弦の端をゴムのついた鍵で打つ、鼻にかかった硬い音。駒の近くを打ち、
 * 拾う所（ピックアップ）の位置で、ある倍音が打ち消される（くし形のフィルター）
 */
function renderClav(m: number, sr: number): Float32Array {
  const s = renderKs(m, sr, { t60: clamp(1.2 - (m - 55) * 0.015, 0.6, 1.2), bright: 0.95, pos: 0.035, tone: 0.97, len: 0.9 });
  const k = Math.max(1, Math.round(sr * 0.00055));
  const d = new Float32Array(s.length);
  for (let i = 0; i < s.length; i++) d[i] = Math.tanh((s[i]! - (i >= k ? s[i - k]! : 0)) * 2);
  return edges(normalize(d, 0.5), sr, 0.4);
}

export type Inst = 'piano' | 'rhodes' | 'bass' | 'guitar' | 'nylon' | 'koto' | 'bell' | 'stacc' | 'reed' | 'pipa' | 'yangqin' | 'ebass' | 'pop' | 'fgtr' | 'clav' | 'brass';

// ナイロン弦のギターは高い倍音が少ないので 24 kHz（波形が小さく、作るのも速い）
export const INST_SR: Record<Inst, number> = { piano: 32000, rhodes: 24000, bass: 24000, guitar: 32000, nylon: 24000, koto: 32000, bell: 32000, stacc: 32000, reed: 32000, pipa: 32000, yangqin: 32000, ebass: 24000, pop: 32000, fgtr: 32000, clav: 32000, brass: 32000 };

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
    case 'nylon':
      // ナイロン弦（ボサノバ。統合カジノ G6）: 指の腹で穴の近くを弾く、丸くて柔らかい音。低い弦ほど長く鳴る
      return renderKs(m, sr, { t60: clamp(3.2 - (m - 45) * 0.045, 1.3, 3.2), bright: 0.13, pos: 0.27, bump: 0.3, tone: 0.4, len: 2.4 });
    case 'koto':
      return renderKs(m, sr, { t60: clamp(3.4 - (m - 60) * 0.04, 1.6, 3.4), bright: 0.55, pos: 0.11, tone: 0.7, len: 3.4 });
    case 'bell':
      return renderBell(m, sr);
    case 'stacc':
      return renderStacc(m, sr);
    case 'reed':
      return renderReed(m, sr);
    case 'pipa':
      return renderPipa(m, sr);
    case 'yangqin':
      return renderYangqin(m, sr);
    case 'ebass':
      return renderEbass(m, sr);
    case 'pop':
      return renderPop(m, sr);
    case 'fgtr':
      // ファンクのカッティングのギター（統合カジノ G8）: シングルコイルの明るく細い音。短く切って弾く
      return renderKs(m, sr, { t60: clamp(1.4 - (m - 52) * 0.02, 0.7, 1.4), bright: 0.72, pos: 0.1, tone: 0.82, len: 1 });
    case 'clav':
      return renderClav(m, sr);
    case 'brass':
      return renderBrass(m, sr);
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
    const sr = id === 'kickSoft' || id === 'kickE' || id === 'tomLow' || id === 'tanggu' ? 24000 : 32000;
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
  /** 仕上がった曲（音声ファイル）の出口（曲ごと。コンプレッサーを通さず、もとの音のまま出す） */
  raw: AudioNode;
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
  /** ワウ（動かせる山。ファンクのカッティング。統合カジノ G8） */
  wah?: boolean;
}

/** 楽器ごとの通り道（音量・定位・残響・ディレイ）。音符はここへつなぐ */
export class Ch {
  readonly input: GainNode;
  readonly level: GainNode;
  readonly filter: BiquadFilterNode | null;
  /** ワウの山（frequency を曲が動かす） */
  readonly wah: BiquadFilterNode | null;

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
    this.wah = null;
    if (o.wah) {
      const f = c.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = 900;
      f.gain.value = 11;
      f.Q.value = 2.6;
      node.connect(f);
      node = f;
      this.wah = f;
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

export interface BrassOpt {
  /** 伸ばしたあと、音の高さを落として消える（フォール。半音いくつ分） */
  fall?: number;
  /** 小さく入って、だんだん大きく明るくなる（クレッシェンド。セクションの長い和音） */
  swell?: boolean;
}

/**
 * 金管の長い音（クラップスの曲。統合カジノ G8）: のこぎり波 2 本 → 明るさの変わるローパス。少し低くから入り、伸ばすと遅れてビブラート。
 * フォールは最後に音の高さを落としながら消える（ラスベガスのショーの金管の決め）。短い音は作っておいた波形（'brass'）を使う
 */
export function brass(env: TrackEnv, ch: Ch, m: number, t: number, dur: number, vel: number, o: BrassOpt = {}): void {
  const c = env.ctx;
  const f = mtof(m);
  const d = Math.max(0.1, dur);
  const fall = o.fall ?? 0;
  const fallT = fall > 0 ? 0.34 : 0;
  const end = t + d + fallT + 0.45;
  const top = Math.min(8000, f * (3.5 + vel * 4) + 900);
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 1.05;
  const peak = 0.15 * vel;
  const g = c.createGain();
  if (o.swell) {
    lp.frequency.setValueAtTime(top * 0.3, t);
    lp.frequency.linearRampToValueAtTime(top, t + d * 0.9);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak * 0.3, t + 0.08);
    g.gain.linearRampToValueAtTime(peak, t + d * 0.92);
    g.gain.setTargetAtTime(0, t + d, 0.05);
  } else {
    lp.frequency.setValueAtTime(f * 1.3, t);
    lp.frequency.linearRampToValueAtTime(top, t + 0.03);
    lp.frequency.setTargetAtTime(top * 0.72, t + 0.04, 0.18);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak * 1.2, t + 0.015);
    g.gain.setTargetAtTime(peak, t + 0.02, 0.06);
    g.gain.setValueAtTime(peak, t + d);
    if (fall > 0) g.gain.linearRampToValueAtTime(0, t + d + fallT);
    else g.gain.setTargetAtTime(0, t + d, 0.04);
  }
  lp.connect(g).connect(ch.input);
  let depth: GainNode | null = null;
  if (d > 0.6) {
    const lfo = c.createOscillator();
    lfo.frequency.value = 5.4 + (env.rand() - 0.5) * 0.4;
    depth = c.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(0, t + Math.min(0.35, d * 0.4));
    depth.gain.linearRampToValueAtTime(13, t + Math.min(0.9, d * 0.85));
    lfo.connect(depth);
    lfo.start(t);
    lfo.stop(end);
  }
  [-6, 5].forEach((det, k) => {
    if (k === 1 && env.lowLoad) return;
    const osc = c.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = f;
    osc.detune.setValueAtTime(det - (o.swell ? 0 : 35), t);
    osc.detune.linearRampToValueAtTime(det, t + 0.05);
    if (fall > 0) {
      osc.detune.setValueAtTime(det, t + d);
      osc.detune.exponentialRampToValueAtTime(det - fall * 100, t + d + fallT);
    }
    if (depth) depth.connect(osc.detune);
    osc.connect(lp);
    osc.start(t);
    osc.stop(end);
  });
}

/**
 * ミュート（ハーマン・ミュート）をつけたトランペット（VIP の曲。統合カジノ G9）: のこぎり波 2 本 → 低い音を削る → 鼻にかかった細い山（1.4 kHz と 3 kHz）→ 高い音を丸める。
 * 息で少し低くからそっと入り、ビブラートはほとんどかけない（長く伸ばした音の終わりにわずかに）。かすれた息の音を少し足す
 */
export function mutedTrumpet(env: TrackEnv, ch: Ch, m: number, t: number, dur: number, vel: number): void {
  const c = env.ctx;
  const f = mtof(m);
  const d = Math.max(0.12, dur);
  const end = t + d + 0.4;
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = Math.max(480, f * 1.15);
  hp.Q.value = 0.8;
  const nose = c.createBiquadFilter();
  nose.type = 'peaking';
  nose.frequency.value = 1400;
  nose.Q.value = 2.4;
  nose.gain.value = 10;
  const buzz = c.createBiquadFilter();
  buzz.type = 'peaking';
  buzz.frequency.value = 3000;
  buzz.Q.value = 3;
  buzz.gain.value = 5;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 0.7;
  const top = 3600 + vel * 2000;
  lp.frequency.setValueAtTime(1500, t);
  lp.frequency.linearRampToValueAtTime(top, t + 0.05);
  lp.frequency.setTargetAtTime(top * 0.78, t + 0.06, 0.3);
  const peak = 0.12 * vel;
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.035);
  // 伸ばす音は少し引いてから、終わりへ向けてわずかにふくらむ
  if (d > 0.7) {
    g.gain.setTargetAtTime(peak * 0.78, t + 0.05, 0.18);
    g.gain.setValueAtTime(peak * 0.8, t + d * 0.55);
    g.gain.linearRampToValueAtTime(peak * 0.92, t + d);
  } else g.gain.setTargetAtTime(peak * 0.88, t + 0.05, 0.1);
  g.gain.setTargetAtTime(0, t + d, 0.06);
  hp.connect(nose).connect(buzz).connect(lp).connect(g).connect(ch.input);
  let depth: GainNode | null = null;
  if (d > 1.1) {
    const lfo = c.createOscillator();
    lfo.frequency.value = 5 + (env.rand() - 0.5) * 0.4;
    depth = c.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.setValueAtTime(0, t + d * 0.6);
    depth.gain.linearRampToValueAtTime(7, t + d);
    lfo.connect(depth);
    lfo.start(t);
    lfo.stop(end);
  }
  const scoop = 30 + env.rand() * 30;
  [-4, 4].forEach((det, k) => {
    if (k === 1 && env.lowLoad) return;
    const osc = c.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = f;
    osc.detune.setValueAtTime(det - scoop, t);
    osc.detune.linearRampToValueAtTime(det, t + 0.06);
    if (depth) depth.connect(osc.detune);
    osc.connect(hp);
    osc.start(t);
    osc.stop(end);
  });
  // 息（ミュートの中でかすれる音）
  const n = c.createBufferSource();
  n.buffer = env.noise;
  n.loop = true;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 2600;
  bp.Q.value = 1.4;
  const ng = c.createGain();
  ng.gain.setValueAtTime(0, t);
  ng.gain.linearRampToValueAtTime(0.03 * vel, t + 0.02);
  ng.gain.setTargetAtTime(0.008 * vel, t + 0.05, 0.12);
  ng.gain.setTargetAtTime(0, t + d, 0.05);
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

/**
 * 二胡風の弓の旋律（シックボーの曲。統合カジノ G7）: のこぎり波と三角波（弓でこする 1 本の弦）→ 明るさの変わるローパス。
 * 鼻にかかった胴の響きは通り道（Ch の peaks）で足す。from（前の音）があって 5 度以内なら、そこから指を滑らせて入る（滑音）。
 * なければ少し下からしゃくって入る。伸ばすと遅れて深いビブラート（指で弦を押す強さの揺れ）。弓の雑音も少し
 */
export function erhu(env: TrackEnv, ch: Ch, m: number, t: number, dur: number, vel: number, from: number | null = null): void {
  const c = env.ctx;
  const f = mtof(m);
  const d = Math.max(0.08, dur);
  const end = t + d + 0.6;
  const top = Math.min(7000, 1700 + f * 2.2 + vel * 900);
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 0.8;
  lp.frequency.setValueAtTime(top * 0.45, t);
  lp.frequency.linearRampToValueAtTime(top, t + 0.08);
  lp.frequency.setTargetAtTime(top * 0.8, t + 0.1, 0.3);
  const g = envGain(c, t, 0.15 * vel, 0.07, d, 0.16);
  lp.connect(g).connect(ch.input);
  const slide = from !== null && from !== m && Math.abs(from - m) <= 7;
  const bend = slide ? (from! - m) * 100 : -55;
  const bendT = slide ? Math.min(0.17, d * 0.35) : 0.07;
  let depth: GainNode | null = null;
  if (d > 0.4) {
    const lfo = c.createOscillator();
    lfo.frequency.value = 6 + (env.rand() - 0.5) * 0.6;
    depth = c.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(0, t + Math.min(0.3, d * 0.35));
    depth.gain.linearRampToValueAtTime(24, t + Math.min(0.85, d * 0.8));
    lfo.connect(depth);
    lfo.start(t);
    lfo.stop(end);
  }
  ([
    ['sawtooth', 1],
    ['triangle', 0.5],
  ] as const).forEach(([type, a], k) => {
    if (k === 1 && env.lowLoad) return;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.setValueAtTime(bend, t);
    o.detune.setTargetAtTime(0, t + 0.01, bendT / 3);
    if (depth) depth.connect(o.detune);
    const og = c.createGain();
    og.gain.value = a;
    o.connect(og).connect(lp);
    o.start(t);
    o.stop(end);
  });
  // 弓の雑音（弾き始めが強い）
  const n = c.createBufferSource();
  n.buffer = env.noise;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = Math.min(5000, f * 4);
  bp.Q.value = 1;
  const ng = envGain(c, t, 0.04 * vel, 0.02, Math.min(0.12, d * 0.5), 0.1);
  n.connect(bp).connect(ng).connect(ch.input);
  n.start(t, env.rand() * 1.4);
  n.stop(Math.min(end, t + 0.5));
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
  /** ビブラートの深さ（セント。0 ならビブラートを作らない＝スタッカート向け） */
  vib?: number;
  /** 奏者ごとの弓の入りのずれ（秒。スタッカートはそろえる） */
  spread?: number;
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
  const vib = o.vib ?? 7;
  let depth: GainNode | null = null;
  if (vib > 0) {
    const lfo = c.createOscillator();
    lfo.frequency.value = 5.2 + (env.rand() - 0.5) * 0.5;
    depth = c.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(0, t + Math.min(0.35, dur * 0.3));
    depth.gain.linearRampToValueAtTime(vib, t + Math.min(1.1, dur * 0.7));
    lfo.connect(depth);
    lfo.start(t);
    lfo.stop(end);
  }
  const dets = env.lowLoad ? [0] : [-10, 0, 9];
  const spread = o.spread ?? 0.025;
  for (const m of ms) {
    for (const d of dets) {
      const osc = c.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = mtof(m);
      osc.detune.value = d + (env.rand() - 0.5) * 4;
      if (depth) depth.connect(osc.detune);
      osc.connect(lp);
      // 奏者ごとに弓の入りが少しずれる
      osc.start(t + env.rand() * spread);
      osc.stop(end);
    }
  }
}

/** これより短いバンドネオンの音は、作っておいた波形で鳴らす（秒） */
const REED_SHORT = 0.2;
/** 作っておいた短い音（ピーク 0.45）を、発振器で作る音と同じ大きさにする倍率（オフラインで描いて合わせた） */
const REED_GAIN = 0.52;

export interface BandoneonOpt {
  /** オクターブ下のリードも鳴らす（両手で重ねた厚い音） */
  oct?: boolean;
  /** 明るさ（0〜1。速い走句は明るく） */
  bright?: number;
}

/**
 * バンドネオン風（ルーレットのタンゴ。統合カジノ G5）: リード（のこぎり波と細い四角波を少しずらす）。
 * 蛇腹で押し出すように立ち上がって少し膨らんでから落ち着き、リードらしく素早く止まる。長い音は蛇腹の揺れ（小さな音量のゆれ）。
 * 音程のビブラートはかけない（リード楽器は音程が揺れない）。鼻にかかった山は通り道（Ch の peaks）で足す
 */
export function bandoneon(env: TrackEnv, ch: Ch, m: number, t: number, dur: number, vel: number, o: BandoneonOpt = {}): void {
  // 短い音は作っておいた波形で（同じ作り。発振器を毎回作らない）
  if (dur <= REED_SHORT && !o.oct) {
    play(env, ch, env.bank.note('reed', m), t, { gain: REED_GAIN * vel, dur: Math.max(0.03, dur), rel: 0.04 });
    return;
  }
  const c = env.ctx;
  const f = mtof(m);
  const d = Math.max(0.05, dur);
  const rel = d < 0.2 ? 0.045 : 0.08;
  const end = t + d + rel * 2.5;
  const br = o.bright ?? 0.55;
  const top = Math.min(8000, 1500 + f * (2.2 + br * 2.6));
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 1.1;
  lp.frequency.setValueAtTime(top * 0.5, t);
  lp.frequency.linearRampToValueAtTime(top, t + 0.025);
  lp.frequency.setTargetAtTime(top * 0.75, t + 0.04, 0.2);
  // 蛇腹の押し出し（立ち上がってから少し落ち着く）と、離すと素早く止まる
  const pk = 0.12 * vel;
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(pk * 1.22, t + 0.02);
  g.gain.setTargetAtTime(pk, t + 0.022, 0.07);
  g.gain.setTargetAtTime(0, t + d, rel / 3);
  let out: AudioNode = g;
  if (d > 0.45 && !env.lowLoad) {
    // 蛇腹の揺れ（遅れて始まる小さな音量のゆれ）
    const trem = c.createGain();
    trem.gain.value = 1;
    const lfo = c.createOscillator();
    lfo.frequency.value = 5.6 + (env.rand() - 0.5) * 0.6;
    const depth = c.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(0, t + 0.25);
    depth.gain.linearRampToValueAtTime(0.07, t + Math.min(0.9, d));
    lfo.connect(depth).connect(trem.gain);
    lfo.start(t);
    lfo.stop(end);
    g.connect(trem);
    out = trem;
  }
  lp.connect(g);
  out.connect(ch.input);
  const reeds: [number, OscillatorType, number, number][] = env.lowLoad
    ? [[f, 'sawtooth', 1, 0]]
    : [
        [f, 'sawtooth', 1, -3],
        [f, 'square', 0.42, 4],
        ...(o.oct ? ([[f / 2, 'sawtooth', 0.55, 2]] as [number, OscillatorType, number, number][]) : []),
      ];
  for (const [freq, type, a, det] of reeds) {
    const osc = c.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = det;
    const og = c.createGain();
    og.gain.value = a;
    osc.connect(og).connect(lp);
    osc.start(t);
    osc.stop(end);
  }
  // ボタンと空気の小さな音（押した瞬間だけ）
  const n = c.createBufferSource();
  n.buffer = env.noise;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1900;
  bp.Q.value = 1.1;
  const ng = envGain(c, t, 0.035 * vel, 0.004, 0.012, 0.03);
  n.connect(bp).connect(ng).connect(ch.input);
  n.start(t, env.rand() * 1.4);
  n.stop(t + 0.08);
}

/** 弦のスタッカートの和音（作っておいた波形。奏者ごとに 0〜4 ms ずれて入る） */
export function stacc(env: TrackEnv, ch: Ch, ms: number[], t: number, dur: number, vel: number): void {
  const g = (STACC_GAIN * vel) / Math.sqrt(ms.length);
  for (const m of ms) play(env, ch, env.bank.note('stacc', m), t + env.rand() * 0.004, { gain: g, dur: Math.max(0.05, dur), rel: 0.05 });
}
/** 作っておいたスタッカート（ピーク 0.45）を、発振器で作っていたときと同じ大きさにする倍率 */
const STACC_GAIN = 0.64;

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
