// 緑色の魔人の声（残りの課題 d。オーナーの判断 2026-12-16「合成の声の音」）。
//   言葉は話さず、笑い・うなり・怒鳴り・うめきのような「声っぽい音」を、その場で波形として作る（音のファイルは使わない）。
//   作り方: 声帯の音（低い基本周波数ののこぎり波＋半分の高さのうなり）を、母音の 3 つの共鳴（フォルマント）に通す。
//   体の大きな魔人なので共鳴を低めにずらし、少し歪ませて凄みを出す。どの端末でも同じ波形（乱数は種つき）
export type DemonVoiceKind = 'chuckle' | 'laugh' | 'growl' | 'shout' | 'cackle' | 'roar' | 'groan';

export const DEMON_VOICE_KINDS: readonly DemonVoiceKind[] = ['chuckle', 'laugh', 'growl', 'shout', 'cackle', 'roar', 'groan'];

type Vowel = 'a' | 'i' | 'u' | 'e' | 'o';

/** 母音の共鳴（成人男性の目安。Hz・帯域幅 Hz） */
const FORMANTS: Record<Vowel, readonly [number, number][]> = {
  a: [
    [750, 90],
    [1150, 110],
    [2500, 160],
  ],
  i: [
    [290, 60],
    [2150, 120],
    [2900, 180],
  ],
  u: [
    [340, 70],
    [1250, 110],
    [2300, 160],
  ],
  e: [
    [460, 70],
    [1850, 120],
    [2550, 170],
  ],
  o: [
    [500, 80],
    [850, 90],
    [2450, 160],
  ],
};

/** 共鳴の高さの倍率（体が大きい = 低い） */
const TRACT = 0.84;

interface Syl {
  /** 始まり（秒） */
  at: number;
  dur: number;
  /** 母音（2 つなら始めから終わりへ移る） */
  v: Vowel | [Vowel, Vowel];
  /** 声の高さ（始め → 終わり。Hz） */
  f0: [number, number];
  gain: number;
  /** 子音: h = 息、k = 破裂、g = 低い濁った立ち上がり */
  c?: 'h' | 'k' | 'g';
  /** 喉を鳴らすうなり（0〜1。ゆっくりした振幅の揺れと、半分の高さの音） */
  rough?: number;
  /** 息の混ざり（0〜1） */
  breath?: number;
}

const PATTERNS: Record<DemonVoiceKind, () => Syl[]> = {
  // VIP で話しかけたとき「ククク……」: 短く低い含み笑い
  chuckle: () =>
    [0, 0.17, 0.34, 0.53].map((at, i) => ({ at, dur: 0.11 + (i === 3 ? 0.12 : 0), v: 'u' as Vowel, f0: [105 - i * 4, 92 - i * 5] as [number, number], gain: 0.8 - i * 0.08, c: 'k' as const, rough: 0.35, breath: 0.45 })),
  // 正体を見せたときの高笑い「フハハハハ……ハァ」
  laugh: () => {
    const out: Syl[] = [{ at: 0, dur: 0.22, v: 'u', f0: [120, 135], gain: 0.55, c: 'h', rough: 0.3, breath: 0.6 }];
    for (let i = 0; i < 6; i++) out.push({ at: 0.32 + i * 0.21, dur: 0.11, v: 'a', f0: [150 - i * 8, 132 - i * 9], gain: 1 - i * 0.05, c: 'h', rough: 0.25, breath: 0.25 });
    out.push({ at: 0.32 + 6 * 0.21, dur: 0.6, v: ['a', 'o'], f0: [118, 70], gain: 0.85, c: 'h', rough: 0.5, breath: 0.35 });
    return out;
  },
  // 店に入ってくるときの低いうなり「グルルル……」
  growl: () => [{ at: 0, dur: 1.25, v: ['u', 'o'], f0: [62, 70], gain: 0.9, c: 'g', rough: 1, breath: 0.25 }],
  // 営業妨害の怒鳴り声「ドケェェ！」
  shout: () => [
    { at: 0, dur: 0.13, v: 'o', f0: [150, 165], gain: 0.9, c: 'g', rough: 0.4, breath: 0.15 },
    { at: 0.17, dur: 0.62, v: ['e', 'e'], f0: [190, 150], gain: 1, c: 'k', rough: 0.55, breath: 0.2 },
    { at: 0.95, dur: 0.12, v: 'o', f0: [150, 160], gain: 0.85, c: 'g', rough: 0.4, breath: 0.15 },
    { at: 1.12, dur: 0.5, v: ['e', 'a'], f0: [185, 140], gain: 0.95, c: 'k', rough: 0.55, breath: 0.2 },
  ],
  // 強盗でお金をつかんだときの笑い「ヒャハハハ！」
  cackle: () => {
    const out: Syl[] = [{ at: 0, dur: 0.22, v: ['i', 'a'], f0: [230, 205], gain: 0.9, c: 'h', rough: 0.2, breath: 0.3 }];
    for (let i = 0; i < 4; i++) out.push({ at: 0.3 + i * 0.16, dur: 0.08, v: 'a', f0: [205 - i * 10, 185 - i * 10], gain: 0.85 - i * 0.05, c: 'h', rough: 0.2, breath: 0.25 });
    return out;
  },
  // 店を打ち壊すときの雄たけび「ウオォォォー！」
  roar: () => [{ at: 0, dur: 1.5, v: ['u', 'o'], f0: [95, 125], gain: 1, c: 'g', rough: 0.85, breath: 0.3 }],
  // 追い返されたときのうめき「グワァァ……」
  groan: () => [
    { at: 0, dur: 0.18, v: 'u', f0: [140, 150], gain: 0.8, c: 'g', rough: 0.4, breath: 0.2 },
    { at: 0.18, dur: 1.1, v: ['a', 'o'], f0: [150, 55], gain: 0.9, rough: 0.7, breath: 0.45 },
  ],
};

/** 種つきの乱数（同じ声は同じ波形） */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

/** 2 次の共鳴フィルター（帯域通過。振幅は中心で 1） */
class Reson {
  private y1 = 0;
  private y2 = 0;
  private a1 = 0;
  private a2 = 0;
  private g = 0;
  set(freq: number, bw: number, sr: number): void {
    const r = Math.exp((-Math.PI * bw) / sr);
    const th = (2 * Math.PI * freq) / sr;
    this.a1 = 2 * r * Math.cos(th);
    this.a2 = -r * r;
    this.g = 1 - r;
  }
  run(x: number): number {
    const y = this.g * x + this.a1 * this.y1 + this.a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

const smooth = (x: number) => x * x * (3 - 2 * x);

/**
 * 魔人の声の波形を作る（sr = 1 秒のサンプル数）。最大の振幅は peak。最後は無音になる
 */
export function renderDemonVoice(kind: DemonVoiceKind, sr: number, peak = 0.5): Float32Array {
  const syls = PATTERNS[kind]();
  const end = Math.max(...syls.map((s) => s.at + s.dur)) + 0.12;
  const n = Math.ceil(end * sr);
  const out = new Float32Array(n);
  const r = rng(0xd3a + DEMON_VOICE_KINDS.indexOf(kind) * 7919);
  for (const s of syls) {
    const i0 = Math.floor(s.at * sr);
    const len = Math.floor(s.dur * sr);
    const res = [new Reson(), new Reson(), new Reson()];
    const nres = [new Reson(), new Reson(), new Reson()];
    const [va, vb] = Array.isArray(s.v) ? s.v : [s.v, s.v];
    let ph = r();
    let sub = r();
    const rough = s.rough ?? 0;
    const breath = s.breath ?? 0;
    const cLen = s.c === 'h' ? 0.045 : s.c === 'k' ? 0.018 : s.c === 'g' ? 0.03 : 0;
    const ci = Math.floor(cLen * sr);
    const rollHz = 26 + r() * 8;
    for (let j = 0; j < ci + len; j++) {
      const idx = i0 - ci + j;
      if (idx < 0 || idx >= n) continue;
      const inCons = j < ci;
      const k = inCons ? 0 : (j - ci) / Math.max(1, len);
      // 母音の共鳴（64 サンプルごとに合わせる）
      if (j % 64 === 0) {
        const m = smooth(k);
        for (let q = 0; q < 3; q++) {
          const fa = FORMANTS[va][q]!;
          const fb = FORMANTS[vb][q]!;
          const f = (fa[0] + (fb[0] - fa[0]) * m) * TRACT;
          const bw = fa[1] + (fb[1] - fa[1]) * m;
          res[q]!.set(f, bw * 1.3, sr);
          nres[q]!.set(f, bw * 2.2, sr);
        }
      }
      const noise = r() * 2 - 1;
      let x = 0;
      if (inCons) {
        // 子音: 息（h）・破裂（k）・低い濁り（g）
        const ck = j / Math.max(1, ci);
        if (s.c === 'k') x = noise * (1 - ck) * 1.6;
        else if (s.c === 'h') x = noise * Math.sin(Math.PI * ck) * 0.9;
        else {
          ph = (ph + (s.f0[0] * 0.7) / sr) % 1;
          x = (2 * ph - 1) * smooth(ck) * 0.5 + noise * 0.15;
        }
        let y = 0;
        for (let q = 0; q < 3; q++) y += nres[q]!.run(x) * (q === 0 ? 1 : q === 1 ? 0.7 : 0.4);
        out[idx]! += y * 3 * s.gain;
        continue;
      }
      // 声帯の音: のこぎり波（高さは始め → 終わり。少しふらつく）＋半分の高さのうなり
      const f0 = (s.f0[0] + (s.f0[1] - s.f0[0]) * k) * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * (j / sr)) + 0.01 * (r() - 0.5));
      ph = (ph + f0 / sr) % 1;
      sub = (sub + f0 / 2 / sr) % 1;
      const roll = 1 - rough * 0.55 * (0.5 + 0.5 * Math.sin(2 * Math.PI * rollHz * (j / sr)));
      const glot = (2 * ph - 1) * roll + (2 * sub - 1) * rough * 0.35;
      x = glot + noise * breath * 0.6;
      // 母音の 3 つの共鳴を足す（高い共鳴ほど小さく）
      let y = 0;
      for (let q = 0; q < 3; q++) y += res[q]!.run(x) * (q === 0 ? 1 : q === 1 ? 0.6 : 0.3);
      // 音量の形: 立ち上がり 25 ms・終わり 60 ms
      const t = j - ci;
      const env = Math.min(1, t / (0.025 * sr)) * Math.min(1, (len - t) / (0.06 * sr));
      out[idx]! += y * 3 * env * s.gain;
    }
  }
  // 少し歪ませて凄みを出し、最大を peak にそろえる。最後の 30 ms は消えていく
  let mx = 0;
  for (let i = 0; i < n; i++) {
    out[i] = Math.tanh(out[i]! * 1.8);
    mx = Math.max(mx, Math.abs(out[i]!));
  }
  const fade = Math.floor(0.03 * sr);
  const scale = mx > 0 ? peak / mx : 0;
  for (let i = 0; i < n; i++) {
    const tail = i >= n - fade ? (n - i) / fade : 1;
    out[i] = out[i]! * scale * tail;
  }
  return out;
}
