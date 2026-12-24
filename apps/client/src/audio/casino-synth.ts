// 地下カジノの効果音の波形（オリジナル。WebAudio の外で数値を作るので、試験でもそのまま測れる）。
// 統合演出設計書の方針: 上品・控えめ・安っぽい電子音にしない。カードは紙、チップは粘土、牌は樹脂の当たる音、勝ちは柔らかい鐘。
// 鳴らすたびに作らず、種類ごとに 1 回だけ作ってしまっておく（casino-sfx.ts）。よく鳴る音は 3 通り作り、続けても同じに聞こえないようにする

import { renderDemonVoice } from './demon-voice';

export type SfxId =
  // カード・チップ（ブラックジャック・ポーカー）
  | 'card'
  | 'flip'
  | 'chip'
  | 'chips'
  | 'collect'
  | 'knock'
  | 'stand'
  | 'fold'
  | 'allin'
  | 'pot'
  | 'shuffle'
  // 勝ち負け
  | 'win'
  | 'blackjack'
  | 'bust'
  | 'push'
  // 麻雀
  | 'tileDraw'
  | 'tileDiscard'
  | 'tilePlace'
  | 'riichi'
  | 'ron'
  | 'tsumo'
  | 'dora'
  | 'score'
  | 'mjShuffle'
  | 'mjDraw'
  | 'mjEnd'
  // チンチロ（サイコロが丼・卓に当たる。大きい役・悪い役）
  | 'diceBowl'
  | 'diceTable'
  | 'chinBig'
  | 'chinBad'
  // ルーレット（統合カジノ G5）: 玉を投げ入れる・溝を回る（1 回の回転の長さ）・斜面を落ちる・仕切りに当たる・数字が決まる
  | 'rlLaunch'
  | 'rlRoll'
  | 'rlDrop'
  | 'rlClack'
  | 'rlWin'
  // バカラ（統合カジノ G6）: 絞っている紙の音・開けた札を羅紗に置く音
  | 'bcPeel'
  | 'bcSlap'
  // シックボー（統合カジノ G7）: 電動シェーカーのモーター・サイコロがガラスのドーム・ビロードの床に当たる・当たりの所が光る
  | 'sbMotor'
  | 'sbGlass'
  | 'sbFloor'
  | 'sbLamp'
  // クラップス（統合カジノ G8）: 手の中でサイコロを振る・羅紗に落ちる・奥のゴムのピラミッドの壁に当たる・パックを置く
  | 'crShake'
  | 'crFelt'
  | 'crWall'
  | 'crPuck'
  // ピットフォール（2026-12-15）: 石の上の足音・警告の光・ひび・落ちる・フェイクが沈む・ゴール・罠を置く。洞窟の環境音（しずく・風・心臓の音）
  | 'pfStep'
  | 'pfGlow'
  | 'pfCrack'
  | 'pfFall'
  | 'pfSink'
  | 'pfGoal'
  | 'pfPlace'
  | 'pfDrip'
  | 'pfWind'
  | 'pfHeart'
  // 共用の場所・画面
  | 'elevDing'
  | 'door'
  | 'elevHum'
  | 'uiTick'
  | 'uiOpen'
  | 'uiConfirm'
  | 'cash'
  | 'gesture'
  // VIP の緑色の魔人の声（話しかけたときの含み笑い・依頼を引き受けたときの高笑い。2026-12-16）
  | 'dmChuckle'
  | 'dmLaugh'
  // 大当たり（統合カジノ G3）: BIG WIN・MEGA WIN 以上・館内放送のチャイム
  | 'bigWin'
  | 'megaWin'
  | 'chime'
  // 環境音（ときどき 1 回だけ鳴る。鳴り続ける音は作らない）
  | 'glass'
  | 'ice'
  | 'pour'
  | 'cup'
  | 'page'
  // SELECTION POKER（2026-12-22）: ベット開始・追加入札・最高額が変わる・チョイス権の銅鑼・STRONGER・WEAKER・勝ち・残り 5 秒の時計
  | 'spOpen'
  | 'spTie'
  | 'spRaise'
  | 'spGong'
  | 'spStrong'
  | 'spWeak'
  | 'spWin'
  | 'spTick'
  // ニム零式（2026-12-23）: 札を漆の台に置く・合計が 1 つ増える・0 が出た・8 か 9 になった・10 に届いて崩れる・賭け金の確定（金庫の錠）・自分の番
  | 'nzPlace'
  | 'nzCount'
  | 'nzZero'
  | 'nzTense'
  | 'nzFall'
  | 'nzLock'
  | 'nzTurn'
  // 地下のバー（2026-12-24）: シェイカーを振る・カウンターにグラスを滑らせて出す・飲む・倒れる・しゃっくり
  | 'brShake'
  | 'brServe'
  | 'brSip'
  | 'brThud'
  | 'brHic'
  // カクテルを自分で作る（2026-12-24 の 2 回目）: 栓を抜く・振る 1 回・回す 1 回・ミキサー・冷気・縁を回す・飾りを置く・グラスがすべる・評価の 3 段階
  | 'brCork'
  | 'brJolt'
  | 'brStir'
  | 'brBlend'
  | 'brFrost'
  | 'brRim'
  | 'brPlace'
  | 'brSlide'
  | 'brSpill'
  | 'brRank1'
  | 'brRank2'
  | 'brRank3';

export const SFX_IDS: readonly SfxId[] = [
  'card', 'flip', 'chip', 'chips', 'collect', 'knock', 'stand', 'fold', 'allin', 'pot', 'shuffle',
  'win', 'blackjack', 'bust', 'push',
  'tileDraw', 'tileDiscard', 'tilePlace', 'riichi', 'ron', 'tsumo', 'dora', 'score', 'mjShuffle', 'mjDraw', 'mjEnd',
  'diceBowl', 'diceTable', 'chinBig', 'chinBad',
  'rlLaunch', 'rlRoll', 'rlDrop', 'rlClack', 'rlWin',
  'bcPeel', 'bcSlap',
  'sbMotor', 'sbGlass', 'sbFloor', 'sbLamp',
  'crShake', 'crFelt', 'crWall', 'crPuck',
  'pfStep', 'pfGlow', 'pfCrack', 'pfFall', 'pfSink', 'pfGoal', 'pfPlace', 'pfDrip', 'pfWind', 'pfHeart',
  'elevDing', 'door', 'elevHum', 'uiTick', 'uiOpen', 'uiConfirm', 'cash', 'gesture',
  'dmChuckle', 'dmLaugh',
  'bigWin', 'megaWin', 'chime',
  'glass', 'ice', 'pour', 'cup', 'page',
  // 番号が音の種になるので、新しい音は必ず最後に足す（前の音を変えない）
  'spOpen', 'spTie', 'spRaise', 'spGong', 'spStrong', 'spWeak', 'spWin', 'spTick',
  'nzPlace', 'nzCount', 'nzZero', 'nzTense', 'nzFall', 'nzLock', 'nzTurn',
  'brShake', 'brServe', 'brSip', 'brThud', 'brHic',
  'brCork', 'brJolt', 'brStir', 'brBlend', 'brFrost', 'brRim', 'brPlace', 'brSlide', 'brSpill', 'brRank1', 'brRank2', 'brRank3',
];

/** よく続けて鳴る音は 3 通り作る */
export const SFX_VARIANTS: Partial<Record<SfxId, number>> = { card: 3, flip: 3, chip: 3, chips: 3, knock: 2, tileDraw: 3, tileDiscard: 3, glass: 2, ice: 2, cup: 2, diceBowl: 3, diceTable: 2, rlClack: 3, bcPeel: 3, bcSlap: 2, sbGlass: 3, sbFloor: 2, crFelt: 3, crWall: 3, pfStep: 3, pfDrip: 3, pfPlace: 2, nzPlace: 3, brHic: 3, brSip: 2, brCork: 2, brJolt: 3, brStir: 3, brPlace: 2, brSpill: 3 };

/** 作るときの標本化の周波数（鐘の倍音もこの半分より下に収まる） */
export const SFX_SR = 24000;

const TAU = Math.PI * 2;

/** 決まった種の乱数（同じ種なら同じ音） */
function rng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Buf {
  readonly d: Float32Array;
  constructor(
    readonly sr: number,
    sec: number,
  ) {
    this.d = new Float32Array(Math.max(1, Math.ceil(sr * sec)));
  }
  get len(): number {
    return this.d.length;
  }
  /** 減衰する正弦の束（打楽器・物の当たる音の芯）。f: 周波数、tau: 減衰の時定数（秒）、a: 大きさ。回転で作るので速い */
  modes(at: number, modes: [number, number, number][], gain = 1, attack = 0.0015): this {
    const s0 = Math.floor(at * this.sr);
    const atk = Math.max(1, Math.floor(attack * this.sr));
    for (const [f, tau, a] of modes) {
      if (f >= this.sr / 2) continue;
      const w = (TAU * f) / this.sr;
      const cw = Math.cos(w);
      const sw = Math.sin(w);
      const dk = Math.exp(-1 / (tau * this.sr));
      const n = Math.min(this.len - s0, Math.ceil(tau * 7 * this.sr));
      let re = 1;
      let im = 0;
      let env = a * gain;
      for (let i = 0; i < n; i++) {
        this.d[s0 + i]! += im * env * (i < atk ? i / atk : 1);
        const nr = re * cw - im * sw;
        im = re * sw + im * cw;
        re = nr;
        env *= dk;
      }
    }
    return this;
  }
  /** 帯域を絞った雑音（状態変数フィルター。どの周波数でも発散しない形）。中心の周波数は f0→f1 に動く。env は 0〜1 の時間の割合から大きさ */
  noise(at: number, dur: number, f0: number, f1: number, q: number, gain: number, env: (x: number) => number, r: () => number, mode: 'band' | 'low' | 'high' = 'band'): this {
    const s0 = Math.floor(at * this.sr);
    const n = Math.min(this.len - s0, Math.floor(dur * this.sr));
    const k = 1 / Math.max(0.5, q);
    let ic1 = 0;
    let ic2 = 0;
    for (let i = 0; i < n; i++) {
      const x = i / n;
      const fc = Math.min(f0 + (f1 - f0) * x, this.sr * 0.45);
      const g = Math.tan((Math.PI * fc) / this.sr);
      const a1 = 1 / (1 + g * (g + k));
      const a2 = g * a1;
      const a3 = g * a2;
      const v0 = r() * 2 - 1;
      const v3 = v0 - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1;
      ic2 = 2 * v2 - ic2;
      const y = mode === 'band' ? v1 : mode === 'low' ? v2 : v0 - k * v1 - v2;
      this.d[s0 + i]! += y * env(x) * gain;
    }
    return this;
  }
  /** 柔らかい鐘（チェレスタに近い。倍音がずれた正弦の束） */
  bell(at: number, f: number, gain: number, len = 1.2, bright = 1): this {
    return this.modes(
      at,
      [
        [f, len, 1],
        [f * 2.01, len * 0.5, 0.42 * bright],
        [f * 3.0, len * 0.32, 0.2 * bright],
        [f * 4.18, len * 0.2, 0.1 * bright],
        [f * 0.5, len * 0.8, 0.12],
      ],
      gain,
      0.003,
    );
  }
  /** 最後の大きさを peak にそろえ、始めと終わりをなめらかに */
  done(peak: number): Float32Array {
    let m = 0;
    for (const x of this.d) m = Math.max(m, Math.abs(x));
    const k = m > 0 ? peak / m : 0;
    const fadeOut = Math.min(this.len, Math.floor(this.sr * 0.012));
    for (let i = 0; i < this.len; i++) {
      let g = k;
      const j = this.len - 1 - i;
      if (j < fadeOut) g *= j / fadeOut;
      this.d[i] = this.d[i]! * g;
    }
    return this.d;
  }
}

const decay = (k: number) => (x: number) => Math.exp(-x * k);
const swell = (x: number) => Math.sin(Math.PI * Math.min(1, x)) ** 1.5;
const hit = (x: number) => (x < 0.04 ? x / 0.04 : Math.exp(-(x - 0.04) * 9));

/** 粘土のチップが 1 枚当たる音（at 秒に。v で少し音の高さを変える） */
function chipAt(b: Buf, at: number, gain: number, r: () => number): void {
  const k = 0.95 + r() * 0.1;
  b.modes(at, [
    [2860 * k, 0.018, 1],
    [4310 * k, 0.014, 0.65],
    [5920 * k, 0.01, 0.45],
    [7350 * k, 0.007, 0.25],
  ], gain);
  b.noise(at, 0.006, 5000, 5000, 0.8, gain * 0.5, decay(6), r, 'high');
}

/** 牌が卓に当たる音 */
function tileAt(b: Buf, at: number, gain: number, r: () => number, sharp = 1): void {
  const k = 0.96 + r() * 0.08;
  b.noise(at, 0.005, 6000, 6000, 0.7, gain * 0.7 * sharp, decay(5), r, 'high');
  b.modes(at, [
    [1650 * k, 0.025, 1],
    [2750 * k, 0.018, 0.7],
    [4100 * k, 0.012, 0.45],
    [220, 0.02, 0.5],
  ], gain);
  // 小さく 1 回はねる
  b.modes(at + 0.026 + r() * 0.006, [
    [1680 * k, 0.012, 0.6],
    [2800 * k, 0.009, 0.4],
  ], gain * 0.3);
}

/** 紙のカードが布の上をすべる音 */
function cardAt(b: Buf, at: number, gain: number, r: () => number, dur = 0.15, lo = 2500, hi = 4800): void {
  b.noise(at, dur, lo, hi, 1.4, gain, (x) => (x < 0.06 ? x / 0.06 : (1 - x) ** 1.6), r);
  b.modes(at + dur * 0.85, [[900 + r() * 120, 0.008, 1]], gain * 0.25);
}

/** 波形を作る（variant で少しずつ違う音。決まった数値なので、同じ引数なら同じ波形） */
export function renderSfx(id: SfxId, variant = 0, sr = SFX_SR): Float32Array {
  const r = rng(0x5eed + SFX_IDS.indexOf(id) * 977 + variant * 131);
  let b: Buf;
  switch (id) {
    case 'card':
      b = new Buf(sr, 0.2);
      cardAt(b, 0, 1, r);
      return b.done(0.42);
    case 'flip':
      b = new Buf(sr, 0.1);
      b.noise(0, 0.01, 3500, 3500, 0.8, 1, decay(5), r, 'high');
      b.noise(0.022, 0.014, 2800, 2800, 1, 0.6, decay(4), r);
      b.modes(0.022, [[1400 + r() * 100, 0.012, 0.5]]);
      return b.done(0.4);
    case 'chip':
      b = new Buf(sr, 0.13);
      chipAt(b, 0, 1, r);
      return b.done(0.4);
    case 'chips': {
      b = new Buf(sr, 0.3);
      let t = 0;
      for (let i = 0; i < 4; i++) {
        chipAt(b, t, 1 - i * 0.15, r);
        t += 0.035 + r() * 0.03;
      }
      return b.done(0.44);
    }
    case 'collect': {
      b = new Buf(sr, 0.55);
      b.noise(0, 0.32, 1300, 1900, 1.2, 0.25, swell, r);
      let t = 0.04;
      for (let i = 0; i < 8; i++) {
        chipAt(b, t, 0.7 + r() * 0.3, r);
        t += 0.025 + r() * 0.03;
      }
      return b.done(0.42);
    }
    case 'knock':
      b = new Buf(sr, 0.28);
      for (const t of [0, 0.13]) {
        b.modes(t, [[150 + r() * 15, 0.03, 1], [310, 0.015, 0.3]]);
        b.noise(t, 0.03, 700, 700, 0.8, 0.35, decay(5), r, 'low');
      }
      return b.done(0.5);
    case 'stand':
      b = new Buf(sr, 0.18);
      b.noise(0, 0.14, 900, 1500, 1, 1, swell, r);
      return b.done(0.22);
    case 'fold':
      b = new Buf(sr, 0.3);
      cardAt(b, 0, 1, r, 0.24, 1500, 2600);
      return b.done(0.3);
    case 'allin': {
      b = new Buf(sr, 1.3);
      // 低いふくらみ（控えめ）と、チップの山がまとめて押し出される音
      b.modes(0, [[82, 0.5, 1], [123, 0.35, 0.4]], 0.5, 0.18);
      b.noise(0, 0.55, 900, 1800, 1, 0.3, swell, r);
      let t = 0.05;
      for (let i = 0; i < 14; i++) {
        chipAt(b, t, 0.6 + r() * 0.4, r);
        t += 0.022 + r() * 0.03;
      }
      return b.done(0.55);
    }
    case 'pot': {
      b = new Buf(sr, 1.4);
      let t = 0;
      for (let i = 0; i < 10; i++) {
        chipAt(b, t, 0.6 + r() * 0.4, r);
        t += 0.03 + r() * 0.04;
      }
      b.bell(0.35, 1318.5, 0.45, 0.9);
      b.bell(0.47, 1760, 0.35, 0.9);
      return b.done(0.5);
    }
    case 'shuffle': {
      // カードを切る音（細かい紙の当たりがいくつも）
      b = new Buf(sr, 0.7);
      let t = 0;
      while (t < 0.55) {
        b.noise(t, 0.008, 3200, 3200, 1.2, 0.4 + 0.6 * Math.sin((Math.PI * t) / 0.55), decay(4), r);
        t += 0.007 + r() * 0.008;
      }
      b.noise(0.55, 0.06, 1800, 1200, 1, 0.8, decay(3), r);
      return b.done(0.3);
    }
    case 'win':
      // 勝ち: 長三和音の柔らかい鐘
      b = new Buf(sr, 1.6);
      [880, 1108.7, 1318.5].forEach((f, i) => b.bell(i * 0.09, f, 0.55, 1.1));
      return b.done(0.5);
    case 'blackjack':
      // ブラックジャック: 勝ちより明るく長い（金色の光と合わせる）。下に温かい低い鐘
      b = new Buf(sr, 2.4);
      b.bell(0, 293.7, 0.35, 1.8, 0.6);
      [1174.7, 1480, 1760, 2349.3].forEach((f, i) => b.bell(0.05 + i * 0.085, f, 0.5, 1.4));
      for (let i = 0; i < 6; i++) b.bell(0.45 + i * 0.07 + r() * 0.03, 2637 + r() * 900, 0.12, 0.5, 0.5);
      return b.done(0.58);
    case 'bust':
      // バースト: 柔らかく低い当たりと、下がる 2 つの音（責めない音）
      b = new Buf(sr, 1.0);
      b.modes(0, [[110, 0.08, 1], [220, 0.04, 0.3]], 0.6);
      b.bell(0.06, 392, 0.4, 0.5, 0.4);
      b.bell(0.24, 311.1, 0.4, 0.6, 0.4);
      return b.done(0.42);
    case 'push':
      b = new Buf(sr, 0.9);
      b.bell(0, 659.3, 0.4, 0.6, 0.5);
      b.bell(0.16, 659.3, 0.35, 0.6, 0.5);
      return b.done(0.34);
    case 'diceBowl': {
      // サイコロが丼（磁器）に当たる「チン」: 高く澄んだ、少し響く当たり
      b = new Buf(sr, 0.4);
      const k = 0.94 + r() * 0.12;
      b.noise(0, 0.004, 7000, 7000, 0.8, 0.5, decay(6), r, 'high');
      b.modes(0, [
        [3150 * k, 0.09, 1],
        [4720 * k, 0.06, 0.55],
        [6980 * k, 0.035, 0.35],
        [1880 * k, 0.05, 0.3],
        [9100 * k, 0.02, 0.15],
      ]);
      return b.done(0.42);
    }
    case 'diceTable': {
      // サイコロが卓（木）に落ちる「コトッ」
      b = new Buf(sr, 0.16);
      const k = 0.92 + r() * 0.16;
      b.noise(0, 0.006, 2500, 1500, 0.8, 0.6, decay(5), r);
      b.modes(0, [
        [520 * k, 0.03, 1],
        [1240 * k, 0.018, 0.5],
        [2350 * k, 0.01, 0.3],
      ]);
      b.modes(0.045 + r() * 0.01, [[540 * k, 0.015, 0.4], [1300 * k, 0.01, 0.2]], 0.5);
      return b.done(0.4);
    }
    case 'chinBig': {
      // 大きい役（ピンゾロ・ゾロ目・シゴロ）: 拍子木を 2 回打ち、澄んだ鐘が上がっていく
      b = new Buf(sr, 2.2);
      for (const at of [0, 0.16]) {
        b.noise(at, 0.006, 4200, 4200, 0.9, 0.7, decay(5), r, 'high');
        b.modes(at, [[1950, 0.03, 1], [3320, 0.018, 0.55], [880, 0.025, 0.4]], 0.9);
      }
      b.modes(0.34, [[96, 0.22, 1], [192, 0.1, 0.35]], 0.7);
      [880, 1046.5, 1318.5, 1760].forEach((f, i) => b.bell(0.36 + i * 0.09, f, 0.45, 1.2));
      return b.done(0.58);
    }
    case 'chinBad':
      // 悪い役（ヒフミ・ションベン）: 低く鈍い「ドン」と、下がっていく 2 つの音
      b = new Buf(sr, 1.1);
      b.modes(0, [[78, 0.25, 1], [156, 0.1, 0.4], [234, 0.05, 0.15]], 0.9);
      b.noise(0, 0.05, 500, 200, 0.8, 0.3, decay(4), r, 'low');
      b.bell(0.12, 349.2, 0.35, 0.55, 0.4);
      b.bell(0.32, 261.6, 0.35, 0.65, 0.4);
      return b.done(0.48);
    case 'rlLaunch': {
      // ディーラーが玉を指ではじいて溝へ入れる: 短い「シュッ」と、玉が縁に当たる小さな「コッ」
      b = new Buf(sr, 0.45);
      b.noise(0, 0.2, 1800, 4200, 1.2, 0.6, (x) => (x < 0.2 ? x / 0.2 : (1 - x) ** 2), r);
      b.modes(0.05, [[2950, 0.012, 1], [4600, 0.008, 0.5]], 0.5);
      b.modes(0.16, [[3300, 0.01, 1], [5200, 0.007, 0.4], [1100, 0.02, 0.3]], 0.35);
      return b.done(0.3);
    }
    case 'rlRoll': {
      // 玉が木の溝を回る音（BALL_T.drop の 5.6 秒）。速いうちは高く細かく、遅くなると低く大きく揺れる。
      // 1 周ごとの揺れ（近づいて遠ざかる）と、溝の細かいざらつき
      const len = 5.7;
      b = new Buf(sr, len);
      const n = b.len;
      // 帯域の雑音を 0.1 秒ずつ（中心の周波数を少しずつ下げる）
      const seg = 0.1;
      for (let t0 = 0; t0 < len - 0.02; t0 += seg) {
        const x = t0 / len;
        const f = 2600 - 1500 * x;
        b.noise(t0, seg + 0.012, f, f - 1500 * (seg / len), 1.6, 1, (u) => (u < 0.1 ? u / 0.1 : u > 0.9 ? (1 - u) / 0.1 : 1), r);
        b.noise(t0, seg + 0.012, 420 - 160 * x, 420 - 160 * (x + seg / len), 1.2, 0.5, (u) => (u < 0.1 ? u / 0.1 : u > 0.9 ? (1 - u) / 0.1 : 1), r);
      }
      // 溝のざらつき（小さな当たり。だんだんまばらに）
      let t = 0.05;
      while (t < len - 0.3) {
        const x = t / len;
        b.modes(t, [[3600 + r() * 900, 0.004, 1]], 0.12 + r() * 0.08);
        t += 0.012 + x * 0.05 + r() * 0.02;
      }
      // 大きさ: 立ち上がり・1 周ごとの揺れ（速さが落ちると揺れが遅く大きく）・終わりは斜面へ落ちる前に少し弱く
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const tt = i / sr;
        const x = tt / len;
        const lap = 3.2 - 2.2 * x;
        ph += (TAU * lap) / sr;
        const am = 1 - (0.18 + 0.3 * x) * (0.5 + 0.5 * Math.sin(ph));
        const env = Math.min(1, tt / 0.12) * (0.85 + 0.15 * (1 - x)) * (x > 0.94 ? Math.max(0, (1 - x) / 0.06) : 1);
        b.d[i] = b.d[i]! * am * env;
      }
      return b.done(0.3);
    }
    case 'rlDrop': {
      // 溝を外れて斜面を落ちる: ころころ転がる音と、だんだん速くなる小さな当たり（ダイヤの前まで）
      b = new Buf(sr, 0.75);
      b.noise(0, 0.7, 1500, 900, 1.3, 0.7, (x) => (x < 0.08 ? x / 0.08 : (1 - x) ** 1.2), r);
      let t = 0.04;
      let gap = 0.11;
      while (t < 0.62) {
        b.modes(t, [[2500 + r() * 600, 0.008, 1], [4100 + r() * 500, 0.005, 0.5], [900, 0.012, 0.3]], 0.35 + r() * 0.2);
        t += gap;
        gap *= 0.82;
      }
      return b.done(0.34);
    }
    case 'rlClack': {
      // 玉（樹脂）が金属の仕切り・ダイヤに当たる「カチッ」と、ポケットの木の底の「コッ」
      b = new Buf(sr, 0.22);
      const k = 0.93 + r() * 0.14;
      b.noise(0, 0.004, 7000, 7000, 0.8, 0.6, decay(6), r, 'high');
      b.modes(0, [
        [3420 * k, 0.025, 1],
        [5130 * k, 0.016, 0.6],
        [7480 * k, 0.01, 0.35],
        [1180 * k, 0.02, 0.45],
      ]);
      b.modes(0.004, [[640 * k, 0.03, 0.5], [1450 * k, 0.015, 0.25]], 0.7);
      return b.done(0.42);
    }
    case 'rlWin':
      // 数字が決まった: 柔らかい鐘を 2 つ（明るく、控えめに）
      b = new Buf(sr, 1.3);
      b.bell(0, 783.99, 0.45, 0.9, 0.6);
      b.bell(0.12, 1174.66, 0.4, 1.0, 0.5);
      return b.done(0.36);
    case 'sbMotor': {
      // 電動シェーカー（SB_SHAKE の 2.2 秒）: 継電器の「カチッ」、モーターの低いうなり（立ち上がって少し揺れ、最後に下がって止まる）と、
      // 台座が震えるざらつき。サイコロがガラスに当たる音は 1 つずつ別に鳴らす（sbGlass）
      const len = 2.45;
      b = new Buf(sr, len);
      b.modes(0, [[2400, 0.006, 1], [3900, 0.004, 0.5], [620, 0.01, 0.4]], 0.35);
      const n = b.len;
      const run = 2.2;
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        // 回転の速さ: 0.15 秒で上がり、回る間は少し揺れ、止めると 0.25 秒で下がる
        const up = Math.min(1, t / 0.15);
        const down = t < run ? 1 : Math.max(0, 1 - (t - run) / 0.25);
        const spd = up * (0.35 + 0.65 * down) * (1 + 0.025 * Math.sin(TAU * 5.3 * t));
        const f = 92 * spd;
        ph += (TAU * f) / sr;
        const hum = Math.sin(ph) * 0.55 + Math.sin(ph * 2) * 0.3 + Math.sin(ph * 3 + 0.4) * 0.16 + Math.sin(ph * 5) * 0.06;
        const env = Math.min(1, t / 0.05) * down * down;
        b.d[i]! += hum * env * 0.5;
      }
      // 台座のざらつき（帯域の雑音を 0.1 秒ずつ。止めると高さも下がる）
      for (let t0 = 0.03; t0 < len - 0.05; t0 += 0.1) {
        const k = t0 < run ? 1 : Math.max(0, 1 - (t0 - run) / 0.25);
        b.noise(t0, 0.112, 900 + 500 * k, 900 + 500 * k, 1.4, 0.22 * k, (u) => (u < 0.1 ? u / 0.1 : u > 0.9 ? (1 - u) / 0.1 : 1), r);
      }
      return b.done(0.3);
    }
    case 'sbGlass': {
      // サイコロ（樹脂）がガラスのドームに当たる「チン」: 高く澄み、ドームが少し鳴る（丼の磁器より薄く明るい）
      b = new Buf(sr, 0.32);
      const k = 0.92 + r() * 0.16;
      b.noise(0, 0.003, 8000, 8000, 0.8, 0.45, decay(6), r, 'high');
      b.modes(0, [
        [2280 * k, 0.07, 0.7],
        [3720 * k, 0.05, 1],
        [5480 * k, 0.03, 0.55],
        [7650 * k, 0.018, 0.3],
        [1340 * k, 0.03, 0.2],
      ]);
      return b.done(0.4);
    }
    case 'sbFloor': {
      // サイコロがビロードの床に落ちる「トッ」（布の下の板で鈍く短い）
      b = new Buf(sr, 0.12);
      const k = 0.9 + r() * 0.2;
      b.noise(0, 0.012, 1200, 700, 0.8, 0.5, decay(5), r, 'low');
      b.modes(0, [
        [330 * k, 0.022, 1],
        [780 * k, 0.012, 0.45],
        [1650 * k, 0.006, 0.2],
      ]);
      return b.done(0.4);
    }
    case 'sbLamp':
      // 当たりの所が光る: 小さな銅鑼の「ワーン」と、五音の音階（ド・レ・ミ・ソ・ラ）を上がる澄んだ鐘
      b = new Buf(sr, 2.1);
      b.modes(0, [[196, 1.1, 1], [263, 0.8, 0.5], [331, 0.6, 0.35], [415, 0.45, 0.2], [532, 0.3, 0.12]], 0.5, 0.012);
      b.noise(0, 0.25, 600, 300, 1, 0.12, decay(4), r);
      [1046.5, 1174.7, 1318.5, 1568, 1760].forEach((f, i) => b.bell(0.18 + i * 0.075, f, 0.32, 0.9, 0.6));
      return b.done(0.4);
    case 'crShake': {
      // 手の中でサイコロを振る「カラカラッ」: 樹脂のサイコロどうしと指輪に当たる短い音を 5 つ
      b = new Buf(sr, 0.42);
      for (let i = 0; i < 5; i++) {
        const at = i * 0.055 + r() * 0.02;
        const k = 0.9 + r() * 0.25;
        b.noise(at, 0.004, 5200, 5200, 0.9, 0.35, decay(6), r, 'high');
        b.modes(at, [[1850 * k, 0.018, 1], [3100 * k, 0.012, 0.5], [4700 * k, 0.008, 0.3]], 0.7 - i * 0.08);
      }
      return b.done(0.38);
    }
    case 'crFelt': {
      // サイコロが羅紗（下は板）に落ちる「トッ」: 布で鈍く、角が当たる小さな高い音
      b = new Buf(sr, 0.14);
      const k = 0.88 + r() * 0.24;
      b.noise(0, 0.014, 1500, 800, 0.8, 0.55, decay(5), r, 'low');
      b.modes(0, [
        [410 * k, 0.026, 1],
        [960 * k, 0.014, 0.45],
        [2150 * k, 0.006, 0.22],
      ]);
      return b.done(0.4);
    }
    case 'crWall': {
      // 奥の壁のゴムのピラミッドに当たる「ボコッ」: ゴムのはずむ低い音と、壁の板が少し鳴る
      b = new Buf(sr, 0.2);
      const k = 0.9 + r() * 0.2;
      b.noise(0, 0.02, 900, 500, 1, 0.5, decay(5), r, 'low');
      b.modes(0, [
        [240 * k, 0.045, 1],
        [520 * k, 0.03, 0.55],
        [1180 * k, 0.012, 0.3],
        [2600 * k, 0.005, 0.15],
      ]);
      return b.done(0.44);
    }
    case 'pfStep': {
      // 石の上の足音「ザッ」: ブーツの鈍い当たりと、砂利のこすれ
      b = new Buf(sr, 0.18);
      const k = 0.9 + r() * 0.2;
      b.noise(0, 0.05, 420 * k, 160, 1, 0.9, decay(5), r, 'low');
      b.modes(0, [[110 * k, 0.03, 1], [240 * k, 0.02, 0.4]], 0.6);
      b.noise(0.01, 0.09, 3200, 2400, 0.8, 0.22, swell, r, 'high');
      return b.done(0.3);
    }
    case 'pfGlow':
      // 警告の光「ふぉーん」: 洞窟に響く澄んだ低めの鐘 2 つ（少しずらして揺れる）と、空気の鳴り
      b = new Buf(sr, 1.6);
      b.bell(0, 523.25, 0.7, 1.1, 0.6);
      b.bell(0.004, 528, 0.5, 1.0, 0.5);
      b.bell(0.06, 784, 0.32, 0.8, 0.4);
      b.noise(0, 1.2, 2400, 1800, 3, 0.12, swell, r);
      return b.done(0.3);
    case 'pfCrack': {
      // 石にひびが入る「ピキピキッ」: 鋭い割れる音をいくつか続けて
      b = new Buf(sr, 0.42);
      for (let i = 0; i < 9; i++) {
        const at = i * 0.035 + r() * 0.02;
        b.noise(at, 0.006, 4800, 4800, 0.8, 0.6 + r() * 0.4, decay(6), r, 'high');
        b.modes(at, [[1300 + r() * 1400, 0.012, 1], [3200 + r() * 1500, 0.006, 0.5]], 0.5 + r() * 0.3);
      }
      b.noise(0.12, 0.25, 700, 300, 1, 0.3, decay(3), r, 'low');
      return b.done(0.4);
    }
    case 'pfFall':
      // 崩れて落ちる: 石が崩れる低い轟き・落ちていく風の音・遠い底に当たる鈍い音
      b = new Buf(sr, 1.7);
      b.noise(0, 0.9, 260, 70, 1, 1, decay(3), r, 'low');
      b.noise(0, 0.5, 1800, 900, 1.2, 0.45, decay(4), r);
      b.noise(0.15, 0.85, 1600, 260, 1.6, 0.4, swell, r);
      b.modes(1.15, [[62, 0.18, 1], [118, 0.1, 0.5], [240, 0.05, 0.25]], 0.55);
      b.noise(1.15, 0.3, 400, 120, 1, 0.3, decay(4), r, 'low');
      return b.done(0.5);
    case 'pfSink':
      // フェイクの石が沈む「ゴトン」: 下が空洞の鈍い音と、砂のこぼれる音
      b = new Buf(sr, 0.5);
      b.modes(0, [[150, 0.09, 1], [310, 0.05, 0.55], [640, 0.025, 0.25]]);
      b.noise(0, 0.03, 900, 500, 1, 0.5, decay(5), r, 'low');
      b.noise(0.05, 0.35, 5200, 3600, 0.9, 0.12, decay(3), r, 'high');
      return b.done(0.4);
    case 'pfGoal':
      // ゴール: 明るい鐘の和音を上へ（ド・ミ・ソ・ド）
      b = new Buf(sr, 2);
      for (const [i, f] of [523.25, 659.25, 783.99, 1046.5].entries()) b.bell(i * 0.09, f, 0.7, 1.4, 0.8);
      b.bell(0.36, 1318.5, 0.4, 1.2, 0.6);
      return b.done(0.42);
    case 'pfPlace': {
      // 罠を置く「コトッ」（小さな石を置く）
      b = new Buf(sr, 0.16);
      const k = 0.92 + r() * 0.16;
      b.modes(0, [[620 * k, 0.03, 1], [1340 * k, 0.018, 0.5], [2700 * k, 0.008, 0.25]]);
      b.noise(0, 0.008, 3000, 3000, 0.9, 0.3, decay(5), r);
      return b.done(0.3);
    }
    case 'pfDrip': {
      // 水のしずく「ピチョン」: 上へ滑る短い音と、洞窟の響き（遅れて小さく 2 回）
      b = new Buf(sr, 0.9);
      const f0 = 800 + r() * 300;
      const plip = (at: number, g: number) => {
        const s0 = Math.floor(at * sr);
        const n = Math.floor(0.05 * sr);
        let ph = 0;
        for (let i = 0; i < n && s0 + i < b.len; i++) {
          const x = i / n;
          ph += (TAU * (f0 + (f0 * 1.9 - f0) * x)) / sr;
          b.d[s0 + i]! += Math.sin(ph) * Math.exp(-x * 4) * g;
        }
      };
      plip(0, 1);
      plip(0.16, 0.32);
      plip(0.37, 0.12);
      return b.done(0.24);
    }
    case 'pfWind':
      // 洞窟を抜ける風「ヒュォォ」: 鳴りのある雑音がふくらんで消える（2 つの高さ）
      // 効果音の長さの上限 2.5 秒に収める
      b = new Buf(sr, 2.45);
      b.noise(0, 2.4, 380, 620, 5, 1, swell, r);
      b.noise(0.3, 2.0, 900, 700, 6, 0.4, swell, r);
      return b.done(0.16);
    case 'pfHeart':
      // 心臓の音「ドクン」: 低い 2 つの鼓動
      b = new Buf(sr, 0.55);
      b.modes(0, [[52, 0.1, 1], [84, 0.06, 0.5], [160, 0.02, 0.2]], 1, 0.008);
      b.modes(0.22, [[48, 0.09, 0.7], [78, 0.05, 0.35]], 1, 0.008);
      return b.done(0.5);
    case 'crPuck':
      // パックを数の箱に置く「コトン」（樹脂の円板が羅紗に当たる）
      b = new Buf(sr, 0.22);
      b.noise(0, 0.01, 2200, 1400, 0.9, 0.4, decay(5), r);
      b.modes(0, [[760, 0.04, 1], [1630, 0.022, 0.5], [2980, 0.01, 0.25]]);
      b.modes(0.06, [[780, 0.025, 0.35], [1660, 0.012, 0.15]], 0.6);
      return b.done(0.38);
    case 'bcPeel':
      // 札を曲げる紙の音（こすれる音がふくらんで消える。細かいぱりっという音を少し）
      b = new Buf(sr, 0.26);
      b.noise(0, 0.24, 1700 + r() * 300, 3600, 1.1, 1, swell, r);
      b.noise(0.02, 0.2, 5200, 6800, 0.9, 0.35, swell, r, 'high');
      for (let i = 0; i < 4; i++) b.noise(0.03 + r() * 0.17, 0.006, 4200, 4200, 1.6, 0.5, decay(6), r);
      return b.done(0.32);
    case 'bcSlap':
      // 開けた札を羅紗に置く（紙の面が布を打つ低い音と、縁の軽い音）
      b = new Buf(sr, 0.22);
      b.noise(0, 0.07, 900, 380, 0.9, 1, hit, r, 'low');
      b.modes(0, [[170 + r() * 20, 0.035, 0.8], [420, 0.015, 0.35]]);
      b.noise(0, 0.012, 4500, 4500, 0.8, 0.45, decay(6), r, 'high');
      b.noise(0.012, 0.09, 2600, 1800, 1.2, 0.25, decay(4), r);
      return b.done(0.5);
    case 'tileDraw':
      b = new Buf(sr, 0.07);
      b.modes(0, [[2200 * (0.96 + r() * 0.08), 0.01, 1], [3500, 0.007, 0.5]]);
      b.noise(0, 0.004, 5000, 5000, 0.8, 0.4, decay(5), r, 'high');
      return b.done(0.3);
    case 'tileDiscard':
      b = new Buf(sr, 0.14);
      tileAt(b, 0, 1, r);
      return b.done(0.5);
    case 'tilePlace':
      b = new Buf(sr, 0.3);
      for (const t of [0, 0.07, 0.14]) tileAt(b, t + r() * 0.01, 0.8, r, 0.7);
      return b.done(0.45);
    case 'riichi':
      // 点棒を置く木の音と、短い澄んだ鐘
      b = new Buf(sr, 1.0);
      b.modes(0, [[1900, 0.015, 1], [3100, 0.01, 0.6], [640, 0.02, 0.3]]);
      b.noise(0, 0.006, 4500, 4500, 0.8, 0.5, decay(5), r, 'high');
      b.bell(0.06, 1318.5, 0.5, 0.7);
      return b.done(0.48);
    case 'ron':
      // ロン: 太い木の当たり（太鼓に近い）と、澄んだ 5 度の鐘
      b = new Buf(sr, 1.6);
      b.modes(0, [[92, 0.16, 1], [184, 0.08, 0.45], [276, 0.05, 0.2]], 0.9);
      b.noise(0, 0.04, 900, 600, 0.8, 0.35, decay(4), r, 'low');
      b.bell(0.04, 880, 0.5, 1.1);
      b.bell(0.04, 1318.5, 0.38, 1.1);
      return b.done(0.6);
    case 'tsumo': {
      // ツモ: 牌を強く置く音と、上がっていく 3 つの鐘
      b = new Buf(sr, 1.5);
      tileAt(b, 0, 1, r, 1.3);
      [1046.5, 1318.5, 1568].forEach((f, i) => b.bell(0.08 + i * 0.1, f, 0.5, 1));
      return b.done(0.58);
    }
    case 'dora':
      b = new Buf(sr, 0.6);
      b.modes(0, [[2300, 0.01, 1]], 0.6);
      b.bell(0.03, 1568, 0.3, 0.45, 0.5);
      return b.done(0.3);
    case 'score': {
      // 点棒のやりとり（細い木の当たりがいくつか）
      b = new Buf(sr, 0.5);
      let t = 0;
      for (let i = 0; i < 6; i++) {
        b.modes(t, [[2600 + r() * 600, 0.008, 1], [5200, 0.005, 0.3]], 0.6 + r() * 0.3);
        t += 0.045 + r() * 0.04;
      }
      return b.done(0.3);
    }
    case 'mjShuffle': {
      // 全自動卓が牌を混ぜて積む（低い機械の音と、中で牌が当たる音。1.6 秒で終わる）
      b = new Buf(sr, 1.7);
      b.noise(0, 1.6, 260, 380, 1.2, 1, swell, r, 'low');
      let t = 0.1;
      while (t < 1.45) {
        tileAt(b, t, 0.08 + r() * 0.08, r, 0.4);
        t += 0.04 + r() * 0.09;
      }
      return b.done(0.24);
    }
    case 'mjDraw':
      b = new Buf(sr, 0.5);
      b.modes(0, [[180, 0.05, 1], [360, 0.02, 0.3]], 0.7);
      b.modes(0.18, [[160, 0.06, 1], [320, 0.02, 0.3]], 0.6);
      return b.done(0.32);
    case 'mjEnd':
      b = new Buf(sr, 2.2);
      [587.3, 740, 880, 1174.7].forEach((f, i) => b.bell(i * 0.16, f, 0.45, 1.4));
      return b.done(0.45);
    case 'elevDing':
      // エレベーターの到着の鐘（2 つの音）
      b = new Buf(sr, 1.6);
      b.bell(0, 1318.5, 0.5, 1.1, 0.5);
      b.bell(0.32, 1046.5, 0.5, 1.2, 0.5);
      return b.done(0.4);
    case 'door':
      // 重い扉がすべって開く・閉まる
      b = new Buf(sr, 1.0);
      b.noise(0, 0.85, 500, 800, 0.9, 1, swell, r, 'low');
      b.modes(0.86, [[95, 0.06, 1], [190, 0.03, 0.4]], 0.8);
      return b.done(0.3);
    case 'elevHum':
      // かごが動く低い音（2 秒で消える）
      b = new Buf(sr, 2.2);
      b.modes(0, [[72, 1.2, 1], [144, 0.8, 0.35], [216, 0.6, 0.12]], 1, 0.5);
      b.noise(0, 2.0, 180, 240, 1, 0.25, swell, r, 'low');
      return b.done(0.22);
    case 'bigWin': {
      // BIG WIN: 低く温かい鐘の上に、明るい長三和音が駆け上がり、きらめきが降る
      b = new Buf(sr, 2.4);
      b.modes(0, [[98, 0.35, 1], [196, 0.18, 0.35]], 0.5, 0.004);
      b.bell(0, 261.6, 0.35, 1.8, 0.6);
      [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => b.bell(0.04 + i * 0.09, f, 0.5, 1.3));
      for (let i = 0; i < 10; i++) b.bell(0.55 + i * 0.08 + r() * 0.03, 2093 + r() * 1400, 0.1, 0.5, 0.5);
      return b.done(0.58);
    }
    case 'megaWin': {
      // MEGA WIN 以上: 太鼓のような低い一打と、2 つの和音（属和音 → 主和音）のファンファーレ、長く降るきらめき
      b = new Buf(sr, 2.5);
      b.modes(0, [[62, 0.5, 1], [124, 0.25, 0.45], [186, 0.12, 0.2]], 0.7, 0.003);
      b.noise(0, 0.08, 900, 300, 0.8, 0.35, decay(4), r, 'low');
      [392, 493.9, 587.3, 784].forEach((f, i) => b.bell(0.02 + i * 0.05, f, 0.42, 0.7));
      b.modes(0.5, [[65.4, 0.45, 1], [130.8, 0.2, 0.4]], 0.6, 0.003);
      [523.3, 659.3, 784, 1046.5, 1568].forEach((f, i) => b.bell(0.5 + i * 0.06, f, 0.5, 1.5));
      for (let i = 0; i < 18; i++) b.bell(0.9 + i * 0.07 + r() * 0.03, 2349 + r() * 1800, 0.09, 0.45, 0.5);
      return b.done(0.6);
    }
    case 'chime':
      // 館内放送のチャイム（4 つの音で上がる。オリジナル）
      b = new Buf(sr, 2.2);
      [698.5, 880, 1046.5, 1396.9].forEach((f, i) => b.bell(i * 0.3, f, 0.45, 1.0, 0.45));
      return b.done(0.42);
    case 'uiTick':
      b = new Buf(sr, 0.03);
      b.modes(0, [[3000, 0.004, 1], [1500, 0.003, 0.3]]);
      return b.done(0.18);
    case 'uiOpen':
      b = new Buf(sr, 0.22);
      b.noise(0, 0.18, 600, 1900, 1.3, 1, swell, r);
      b.modes(0.1, [[1568, 0.03, 0.3]]);
      return b.done(0.2);
    case 'uiConfirm':
      b = new Buf(sr, 0.7);
      b.bell(0, 1568, 0.4, 0.4, 0.5);
      b.bell(0.08, 2093, 0.35, 0.5, 0.5);
      return b.done(0.28);
    case 'cash': {
      // お金を受け取る（硬貨が何枚か当たる音と、紙の音）
      b = new Buf(sr, 0.6);
      for (const t of [0, 0.07, 0.15]) b.modes(t + r() * 0.02, [[3200 + r() * 300, 0.06, 1], [5100 + r() * 400, 0.04, 0.6], [7700, 0.02, 0.3]], 0.6);
      b.noise(0.22, 0.2, 2200, 2600, 1, 0.3, swell, r);
      return b.done(0.32);
    }
    case 'dmChuckle':
      return renderDemonVoice('chuckle', sr, 0.45);
    case 'dmLaugh':
      return renderDemonVoice('laugh', sr, 0.5);
    case 'gesture':
      b = new Buf(sr, 0.25);
      b.noise(0, 0.2, 700, 1600, 1.2, 0.6, swell, r);
      b.modes(0.12, [[1175, 0.05, 0.4]]);
      return b.done(0.2);
    case 'glass':
      // グラスの触れ合う音（澄んで長く響く）
      b = new Buf(sr, 1.2);
      for (const t of [0, 0.05 + r() * 0.04]) {
        const k = 0.95 + r() * 0.1;
        b.modes(t, [[1820 * k, 0.32, 1], [3650 * k, 0.18, 0.5], [5400 * k, 0.09, 0.25]], 0.7);
      }
      return b.done(0.3);
    case 'ice': {
      b = new Buf(sr, 0.6);
      let t = 0;
      for (let i = 0; i < 5; i++) {
        b.modes(t, [[4200 + r() * 1800, 0.012, 1], [2600 + r() * 600, 0.02, 0.4]], 0.5 + r() * 0.5);
        t += 0.05 + r() * 0.08;
      }
      return b.done(0.25);
    }
    case 'pour': {
      // グラスに注ぐ（泡立つ水の音。1 秒で終わる）
      b = new Buf(sr, 1.0);
      const n = Math.floor(0.95 * sr);
      const ph = r() * TAU;
      const tmp = new Buf(sr, 1.0).noise(0, 0.95, 500, 900, 2.5, 1, swell, r);
      for (let i = 0; i < n; i++) b.d[i] = tmp.d[i]! * (0.6 + 0.4 * Math.sin((TAU * 16 * i) / sr + ph));
      return b.done(0.22);
    }
    case 'cup':
      // 受け皿にカップを置く
      b = new Buf(sr, 0.4);
      b.modes(0, [[1250 * (0.96 + r() * 0.08), 0.06, 1], [2600, 0.04, 0.6], [3900, 0.025, 0.35]], 0.8);
      b.noise(0, 0.005, 4000, 4000, 0.8, 0.4, decay(5), r, 'high');
      return b.done(0.26);
    case 'page':
      // 新聞をめくる
      b = new Buf(sr, 0.5);
      b.noise(0, 0.45, 2200, 3000, 0.9, 1, (x) => swell(x) * (0.6 + 0.4 * Math.sin(x * 40)), r);
      return b.done(0.16);
    case 'spOpen':
      // ベット開始: 短い低い一打と、上がる 2 つの鐘（完全 5 度。緊張を残す）
      b = new Buf(sr, 1.3);
      b.modes(0, [[92, 0.16, 1], [184, 0.07, 0.4]], 0.6, 0.003);
      b.bell(0.05, 440, 0.4, 0.8, 0.5);
      b.bell(0.19, 659.3, 0.4, 0.9, 0.5);
      return b.done(0.42);
    case 'spTie':
      // 追加入札: 刻む低い 3 連打と、半音でぶつかる鐘（まだ決まらない不安）
      b = new Buf(sr, 1.5);
      for (const [t, k] of [[0, 0.7], [0.13, 0.8], [0.26, 1]] as const) b.modes(t, [[84, 0.11, 1], [168, 0.05, 0.4], [252, 0.03, 0.15]], 0.7 * k, 0.003);
      b.bell(0.3, 466.2, 0.36, 1.0, 0.5);
      b.bell(0.3, 493.9, 0.26, 1.0, 0.4);
      return b.done(0.46);
    case 'spRaise':
      // 最高額が変わった: 鋭く上がる 2 つの金属の音
      b = new Buf(sr, 0.7);
      b.bell(0, 988, 0.5, 0.4, 0.8);
      b.bell(0.075, 1480, 0.55, 0.5, 0.8);
      return b.done(0.34);
    case 'spGong': {
      // チョイス権が決まる銅鑼: 低い部分音がうなり、少し遅れて高い部分音がふくらむ
      b = new Buf(sr, 2.5);
      b.modes(0, [[73, 0.55, 1], [74.6, 0.5, 0.6], [111, 0.45, 0.5], [147.5, 0.4, 0.45], [196, 0.32, 0.3], [262, 0.26, 0.2]], 0.7, 0.006);
      b.modes(0.03, [[331, 0.34, 0.22], [417, 0.3, 0.18], [523, 0.26, 0.15], [702, 0.2, 0.1], [911, 0.16, 0.07]], 0.7, 0.09);
      b.noise(0, 0.9, 1400, 500, 0.7, 0.1, (x) => Math.exp(-x * 4) * Math.min(1, x * 14), r);
      return b.done(0.56);
    }
    case 'spStrong': {
      // STRONGER: 太鼓の一打から、金管のような和音（ニ長調）が立ち上がって輝く
      b = new Buf(sr, 2.3);
      b.modes(0, [[58, 0.4, 1], [116, 0.2, 0.5], [174, 0.1, 0.2]], 0.8, 0.003);
      b.noise(0, 0.07, 900, 300, 0.8, 0.35, decay(4), r, 'low');
      [293.7, 440, 587.3, 740].forEach((f, i) => b.modes(0.06 + i * 0.05, [[f, 0.42, 1], [f * 2, 0.34, 0.6], [f * 3, 0.26, 0.42], [f * 4, 0.18, 0.24]], 0.3, 0.05));
      [1174.7, 1480, 1760].forEach((f, i) => b.bell(0.34 + i * 0.07, f, 0.26, 0.9, 0.6));
      return b.done(0.58);
    }
    case 'spWeak': {
      // WEAKER: 同じ太鼓から、半音ずつ沈む和音（世界がひっくり返る）。最後に逆さの小さな鐘
      b = new Buf(sr, 2.4);
      b.modes(0, [[52, 0.45, 1], [104, 0.2, 0.4], [155, 0.1, 0.18]], 0.85, 0.003);
      b.noise(0, 0.8, 1600, 220, 0.9, 0.22, (x) => (1 - x) ** 1.6, r);
      [622.3, 587.3, 554.4, 466.2, 311.1].forEach((f, i) => b.modes(0.08 + i * 0.13, [[f, 0.3 + i * 0.05, 1], [f * 2.02, 0.2, 0.35], [f * 0.5, 0.36, 0.4]], 0.4, 0.012));
      b.bell(0.95, 233.1, 0.3, 1.0, 0.3);
      b.bell(0.95, 277.2, 0.22, 1.0, 0.3);
      return b.done(0.56);
    }
    case 'spWin':
      // 総取り: 低い鐘と、分散和音（ニ長調の 6 の和音）が駆け上がって金の粒が降る
      b = new Buf(sr, 2.5);
      b.modes(0, [[73.4, 0.4, 1], [146.8, 0.2, 0.4]], 0.6, 0.003);
      [293.7, 370, 440, 587.3, 740, 880, 1174.7].forEach((f, i) => b.bell(0.03 + i * 0.075, f, 0.44, 1.2, 0.8));
      for (let i = 0; i < 14; i++) b.bell(0.62 + i * 0.075 + r() * 0.03, 2349 + r() * 1500, 0.09, 0.45, 0.5);
      return b.done(0.6);
    case 'spTick':
      // 残り 5 秒の時計: 乾いた木の「コッ」
      b = new Buf(sr, 0.12);
      b.modes(0, [[1180, 0.016, 1], [2350, 0.009, 0.45], [420, 0.02, 0.4]]);
      return b.done(0.3);
    case 'nzPlace': {
      // 札を黒い漆の台に置く: 紙の当たりと、厚い板の低い鳴り
      b = new Buf(sr, 0.42);
      const k = 0.96 + r() * 0.08;
      b.noise(0, 0.035, 4200, 2200, 0.8, 0.8, decay(5), r);
      b.modes(0.002, [[148 * k, 0.07, 1], [297 * k, 0.035, 0.5], [611 * k, 0.018, 0.28], [1240 * k, 0.01, 0.14]], 0.9, 0.0012);
      return b.done(0.5);
    }
    case 'nzCount':
      // 合計が 1 つ増える: 短い金の針の音（鳴らす側が、合計に合わせて半音ずつ上げる）
      b = new Buf(sr, 0.5);
      b.bell(0, 523.3, 0.6, 0.3, 0.7);
      b.modes(0, [[1046.5, 0.05, 0.4], [2637, 0.015, 0.25]], 0.5);
      return b.done(0.34);
    case 'nzZero':
      // 0 が出た: 何も増えない。冷たく澄んだ 2 つの音（完全 5 度）が長く残る
      b = new Buf(sr, 1.7);
      b.bell(0, 1318.5, 0.42, 1.3, 0.25);
      b.bell(0.05, 1975.5, 0.26, 1.1, 0.2);
      b.modes(0, [[329.6, 0.5, 0.35]], 0.5, 0.02);
      return b.done(0.3);
    case 'nzTense':
      // 8・9: 心臓のような低い 2 打と、半音でぶつかる弦のうなり（次の 1 枚で崩れる）
      b = new Buf(sr, 2.1);
      for (const [t, k] of [[0, 1], [0.24, 0.65]] as const) b.modes(t, [[49, 0.13, 1], [73, 0.09, 0.7], [98, 0.05, 0.3]], 0.95 * k, 0.004);
      b.modes(0.1, [[466.2, 0.7, 0.5], [493.9, 0.7, 0.5], [932.3, 0.45, 0.16], [987.8, 0.45, 0.16]], 0.2, 0.35);
      return b.done(0.5);
    case 'nzFall': {
      // 10 に届いた: 深い一撃、ガラスの塔が崩れる粒、半音ずつ落ちていく低い和音
      b = new Buf(sr, 2.5);
      b.modes(0, [[41, 0.6, 1], [61.5, 0.45, 0.7], [87, 0.25, 0.4], [174, 0.1, 0.25]], 1, 0.003);
      b.noise(0, 0.5, 2600, 240, 0.7, 0.5, decay(6), r, 'low');
      for (let i = 0; i < 26; i++) {
        const t = 0.04 + (i / 26) ** 1.4 * 1.1 + r() * 0.03;
        b.modes(t, [[2100 + r() * 5200, 0.04 + r() * 0.09, 1], [1300 + r() * 2600, 0.03, 0.5]], 0.17 * (1 - i / 34));
      }
      [311.1, 293.7, 277.2, 207.7].forEach((f, i) => b.modes(0.14 + i * 0.18, [[f, 0.38 + i * 0.05, 1], [f * 0.5, 0.42, 0.55], [f * 1.5, 0.2, 0.2]], 0.32, 0.012));
      return b.done(0.61);
    }
    case 'nzLock':
      // 賭け金の確定: 重い金庫の錠が 2 段で落ちて、鋼が低く鳴る
      b = new Buf(sr, 1.6);
      b.noise(0, 0.05, 1900, 900, 1.2, 0.7, decay(6), r);
      b.modes(0, [[620, 0.03, 0.6], [1350, 0.02, 0.4], [180, 0.05, 0.7]], 0.7, 0.001);
      b.modes(0.2, [[66, 0.3, 1], [99, 0.2, 0.6], [203, 0.1, 0.5], [417, 0.16, 0.24], [733, 0.12, 0.16]], 1, 0.002);
      b.noise(0.2, 0.09, 1200, 400, 0.9, 0.6, decay(5), r, 'low');
      return b.done(0.56);
    case 'nzTurn':
      // 自分の番: 柔らかい金の鐘が 2 つ（長 2 度下から上へ）
      b = new Buf(sr, 1.2);
      b.bell(0, 740, 0.42, 0.7, 0.5);
      b.bell(0.13, 1108.7, 0.42, 0.9, 0.5);
      return b.done(0.36);
    case 'brShake': {
      // シェイカーを振る（2.2 秒）: 氷が金属の両端に当たる音が、だんだん速く、最後はゆっくり。中の液の音も
      b = new Buf(sr, 2.3);
      let t = 0.02;
      let i = 0;
      while (t < 2.1) {
        const x = t / 2.1;
        const g = 0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, x * 1.05));
        for (let k = 0; k < 3; k++) {
          const at = t + r() * 0.018;
          b.modes(at, [[2300 + r() * 2600, 0.011, 1], [1250 + r() * 700, 0.02, 0.6], [5200 + r() * 1800, 0.006, 0.4]], g * (i % 2 ? 0.55 : 0.8));
        }
        b.modes(t, [[640, 0.02, 0.6], [980, 0.016, 0.4]], g * 0.5);
        b.noise(t, 0.07, i % 2 ? 1500 : 2300, 900, 1.1, g * 0.55, swell, r);
        t += 0.13 - 0.045 * Math.sin(Math.PI * Math.min(1, x * 1.1)) + r() * 0.008;
        i++;
      }
      return b.done(0.36);
    }
    case 'brServe':
      // グラスを石のカウンターに置いて、すっと前へ滑らせる
      b = new Buf(sr, 0.9);
      b.modes(0, [[1900, 0.12, 0.8], [3720, 0.07, 0.4], [760, 0.03, 0.6]], 0.8);
      b.noise(0.06, 0.34, 2600, 3400, 1.6, 0.16, swell, r);
      b.modes(0.4, [[2050, 0.16, 0.5], [4010, 0.08, 0.25]], 0.6);
      return b.done(0.32);
    case 'brSip': {
      // 飲む: 氷がグラスに触れて、のどが 2 回鳴る
      b = new Buf(sr, 0.95);
      b.modes(0.02, [[3900, 0.02, 0.5], [2700, 0.03, 0.4]], 0.35);
      b.modes(0.09, [[4400, 0.016, 0.4]], 0.3);
      for (const [t, k] of [[0.3, 1], [0.6, 0.85]] as const) {
        b.modes(t, [[210 * k, 0.03, 1], [330 * k, 0.022, 0.5]], 0.8, 0.008);
        b.modes(t + 0.05, [[430 * k, 0.02, 0.6], [270 * k, 0.026, 0.5]], 0.6, 0.006);
        b.noise(t, 0.08, 500, 900, 2.2, 0.35, swell, r);
      }
      return b.done(0.34);
    }
    case 'brThud':
      // 倒れる: ひざ・体・頭の順に床へ（重い音が 3 つ）。手から落ちた物が転がる
      b = new Buf(sr, 1.5);
      for (const [t, g, f] of [[0, 0.55, 88], [0.17, 1, 58], [0.36, 0.5, 104]] as const) {
        b.modes(t, [[f, 0.09, 1], [f * 1.7, 0.05, 0.5], [f * 3.1, 0.02, 0.25]], g, 0.004);
        b.noise(t, 0.12, 700, 220, 0.8, g * 0.5, decay(6), r, 'low');
      }
      for (let i = 0; i < 5; i++) b.modes(0.5 + i * 0.13 + r() * 0.03, [[1750 + r() * 200, 0.03, 1], [3400, 0.02, 0.4]], 0.16 * (1 - i * 0.16));
      return b.done(0.58);
    case 'brHic': {
      // しゃっくり（ひっく）: 息をのむ短い雑音と、裏返った声が一瞬
      b = new Buf(sr, 0.34);
      b.noise(0, 0.07, 900, 2200, 1.8, 0.5, swell, r);
      const v = 0.94 + r() * 0.14;
      const n = Math.floor(0.13 * sr);
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const x = i / n;
        const f = (250 + 330 * Math.min(1, x * 2.4)) * v;
        ph += (TAU * f) / sr;
        const e = Math.sin(Math.PI * Math.min(1, x * 1.02)) ** 0.8 * (x > 0.82 ? (1 - x) / 0.18 : 1);
        b.d[Math.floor(0.06 * sr) + i]! += (Math.sin(ph) + 0.5 * Math.sin(ph * 2) + 0.28 * Math.sin(ph * 3) + 0.12 * Math.sin(ph * 5)) * e * 0.55;
      }
      return b.done(0.2);
    }
    case 'brCork': {
      // 栓を抜く: 「ポン」と、瓶の口の短い響き
      b = new Buf(sr, 0.4);
      const k = 0.95 + r() * 0.1;
      b.modes(0.02, [[430 * k, 0.03, 1], [860 * k, 0.018, 0.5], [1500 * k, 0.01, 0.25]], 1, 0.002);
      b.noise(0.018, 0.05, 900, 2200, 1.1, 0.4, decay(6), r);
      b.modes(0.16, [[2900 * k, 0.05, 0.4], [4700 * k, 0.03, 0.2]], 0.35);
      return b.done(0.36);
    }
    case 'brJolt': {
      // シェイカーを 1 回振る: 氷のかたまりが金属の端に当たる
      b = new Buf(sr, 0.22);
      for (let k = 0; k < 4; k++) b.modes(k * 0.009 + r() * 0.01, [[2200 + r() * 2800, 0.012, 1], [1200 + r() * 800, 0.022, 0.6], [5200 + r() * 1900, 0.006, 0.4]], 0.9 - k * 0.14);
      b.modes(0, [[620, 0.024, 0.7], [960, 0.018, 0.45]], 0.7);
      b.noise(0, 0.11, 2100, 900, 1.1, 0.65, swell, r);
      return b.done(0.38);
    }
    case 'brStir': {
      // スプーンで 1 回まわす: 氷どうしが軽く触れ、柄がガラスをなでる
      b = new Buf(sr, 0.5);
      let t = 0.01;
      for (let k = 0; k < 4; k++) {
        b.modes(t, [[3600 + r() * 1500, 0.014, 0.7], [2300 + r() * 500, 0.024, 0.45]], 0.45 + r() * 0.4);
        t += 0.05 + r() * 0.06;
      }
      b.modes(0.04, [[1750, 0.09, 0.35], [3400, 0.05, 0.2]], 0.5);
      b.noise(0, 0.36, 700, 1100, 2, 0.22, swell, r);
      return b.done(0.28);
    }
    case 'brBlend': {
      // ミキサー（1 秒。続けて鳴らす）: 低い唸りに、氷の砕ける粒
      b = new Buf(sr, 1.05);
      const n = Math.floor(1.03 * sr);
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const x = i / n;
        ph += (TAU * (118 + 5 * Math.sin(x * 21))) / sr;
        const e = Math.min(1, x * 14, (1 - x) * 14);
        b.d[i] = (Math.sin(ph) + 0.55 * Math.sin(ph * 2.01) + 0.4 * Math.sin(ph * 3.98) + 0.22 * Math.sin(ph * 7.1)) * 0.34 * e;
      }
      b.noise(0, 1.03, 1400, 1700, 0.8, 0.42, (x) => Math.min(1, x * 14, (1 - x) * 14), r);
      for (let k = 0; k < 16; k++) b.modes(0.03 + r() * 0.9, [[1500 + r() * 2600, 0.012, 1]], 0.22 + r() * 0.3);
      return b.done(0.24);
    }
    case 'brFrost':
      // 冷気: 細かい氷の霧が「シュー」と流れる
      b = new Buf(sr, 0.9);
      b.noise(0, 0.88, 5200, 3600, 0.8, 1, swell, r, 'high');
      for (let k = 0; k < 7; k++) b.modes(0.1 + r() * 0.7, [[5200 + r() * 2600, 0.03, 1]], 0.12);
      return b.done(0.16);
    case 'brRim': {
      // 縁を塩に当てて回す: ざらざらした粒の音
      b = new Buf(sr, 0.5);
      for (let k = 0; k < 26; k++) b.noise(r() * 0.44, 0.012 + r() * 0.012, 4200 + r() * 2600, 3600, 1.4, 0.4 + r() * 0.6, swell, r);
      return b.done(0.2);
    }
    case 'brPlace':
      // 飾りを縁に置く: 小さな「コト」とガラスの余韻
      b = new Buf(sr, 0.5);
      b.modes(0, [[700 + r() * 90, 0.02, 0.8], [2250 * (0.97 + r() * 0.06), 0.14, 0.5], [4300, 0.07, 0.22]], 0.8);
      return b.done(0.28);
    case 'brSlide':
      // グラスが石の上をすべる: 低いこすれが遠ざかり、止まって「コトッ」
      b = new Buf(sr, 1.5);
      b.noise(0, 1.18, 900, 420, 1.1, 0.8, (x) => Math.min(1, x * 12) * (1 - x) ** 1.3, r);
      b.noise(0, 1.1, 3100, 2300, 2.4, 0.3, (x) => Math.min(1, x * 12) * (1 - x) ** 1.6, r);
      b.modes(1.16, [[1880, 0.1, 0.5], [3700, 0.05, 0.25], [420, 0.03, 0.6]], 0.55);
      return b.done(0.34);
    case 'brSpill': {
      // こぼれた酒が石の上にはねる: ばらばらの水の粒と、短い「ぱしゃ」
      b = new Buf(sr, 0.6);
      b.noise(0, 0.2, 1900, 900, 1.2, 0.7, decay(9), r);
      for (let k = 0; k < 9; k++) {
        const t = 0.02 + r() * 0.42;
        const f = 900 + r() * 1700;
        b.modes(t, [[f, 0.016, 1], [f * 1.7, 0.009, 0.4]], 0.5 * (1 - t) + r() * 0.2);
        b.noise(t, 0.012, 3000 + r() * 2000, 2400, 1.2, 0.35, swell, r);
      }
      return b.done(0.3);
    }
    case 'brRank1':
      // 出来上がり: 柔らかい鐘が 2 つ
      b = new Buf(sr, 1.3);
      b.bell(0, 587.3, 0.4, 0.8, 0.6);
      b.bell(0.14, 880, 0.4, 1, 0.6);
      return b.done(0.4);
    case 'brRank2':
      // よい出来: ジャズの和音（ニ長調の 6・9）が、ほどけて鳴る
      b = new Buf(sr, 2.2);
      [293.7, 370, 493.9, 659.3, 880, 1174.7].forEach((f, i) => b.bell(i * 0.085, f, 0.42, 1.2, 0.7));
      b.modes(0, [[146.8, 0.5, 1], [220, 0.3, 0.4]], 0.4, 0.004);
      return b.done(0.5);
    case 'brRank3':
      // 傑作・伝説: 低い鐘の上に和音が駆け上がり、金の粒が降りつづける
      b = new Buf(sr, 2.5);
      b.modes(0, [[73.4, 0.7, 1], [146.8, 0.45, 0.6], [220, 0.3, 0.3]], 0.75, 0.003);
      [293.7, 370, 440, 554.4, 659.3, 880, 1108.7, 1318.5].forEach((f, i) => b.bell(0.02 + i * 0.065, f, 0.42, 1.3, 0.85));
      for (let i = 0; i < 20; i++) b.bell(0.6 + i * 0.07 + r() * 0.03, 2217 + r() * 2000, 0.085, 0.5, 0.5);
      return b.done(0.6);
  }
}

/** 音の大事さ（設計書 9-4: P0 結果の確定、P1 勝ち負け・特別な当たり、P2 カード・牌・リール、P3 画面の操作、P4 環境音） */
export const SFX_PRIORITY: Record<SfxId, 0 | 1 | 2 | 3 | 4> = {
  card: 2, flip: 2, chip: 2, chips: 2, collect: 2, knock: 2, stand: 3, fold: 2, allin: 1, pot: 1, shuffle: 2,
  win: 1, blackjack: 0, bust: 1, push: 1,
  tileDraw: 2, tileDiscard: 2, tilePlace: 2, riichi: 1, ron: 0, tsumo: 0, dora: 2, score: 2, mjShuffle: 3, mjDraw: 1, mjEnd: 1,
  diceBowl: 2, diceTable: 2, chinBig: 0, chinBad: 1,
  rlLaunch: 2, rlRoll: 2, rlDrop: 2, rlClack: 2, rlWin: 1,
  bcPeel: 2, bcSlap: 2,
  sbMotor: 2, sbGlass: 2, sbFloor: 2, sbLamp: 1,
  crShake: 2, crFelt: 2, crWall: 2, crPuck: 2,
  pfStep: 2, pfGlow: 1, pfCrack: 1, pfFall: 0, pfSink: 1, pfGoal: 0, pfPlace: 3, pfDrip: 4, pfWind: 4, pfHeart: 2,
  elevDing: 3, door: 3, elevHum: 3, uiTick: 3, uiOpen: 3, uiConfirm: 3, cash: 3, gesture: 3,
  dmChuckle: 1, dmLaugh: 1,
  bigWin: 0, megaWin: 0, chime: 1,
  glass: 4, ice: 4, pour: 4, cup: 4, page: 4,
  spOpen: 1, spTie: 1, spRaise: 1, spGong: 0, spStrong: 0, spWeak: 0, spWin: 0, spTick: 2,
  nzPlace: 2, nzCount: 2, nzZero: 1, nzTense: 1, nzFall: 0, nzLock: 1, nzTurn: 1,
  brShake: 2, brServe: 2, brSip: 2, brThud: 1, brHic: 3,
  brCork: 2, brJolt: 2, brStir: 2, brBlend: 2, brFrost: 2, brRim: 2, brPlace: 2, brSlide: 2, brSpill: 2, brRank1: 1, brRank2: 0, brRank3: 0,
};
