// 地下カジノの効果音・環境音を鳴らす（統合演出設計書 9 章。オーナーの判断 2026-12-03: 環境音も作る・同じ卓の人の音も鳴らす・
// 麻雀の掛け声は声で読み上げる・「効果音の大きさ（地下カジノ）」を足す）。
//
// - 再生環境はゲーム全体で 1 つ（audio/context.ts）。波形は種類ごとに 1 回だけ作ってしまっておく（casino-synth.ts）
// - 大事さ（P0〜P4）: 同時に鳴らす数が上限なら、大事でない古い音を止める。結果（P0・P1 の一部）が鳴るときは BGM を少し下げる
// - 同じ音を 25 ミリ秒以内に重ねない（同じ知らせが 2 回来ても 2 回鳴らない）
// - 位置のある音（ほかの台・バー・休憩所）は、離れるほど小さく、向きで左右に振る（重い 3D の処理は使わない）
// - 環境音は「ときどき 1 回だけ鳴る」音だけ（鳴り続ける音は作らない。設計書 1-3）

import { renderSfx, SFX_IDS, SFX_PRIORITY, SFX_SR, SFX_VARIANTS, type SfxId } from './casino-synth';
import { sharedAudio, unlockAudio } from './context';

export interface CasinoSfxOptions {
  /** 効果音を鳴らすか（設定の「効果音」） */
  enabled(): boolean;
  /** 効果音の大きさ（全体の音量 × 効果音の大きさ） */
  volume(): number;
  /** 掛け声を読み上げるか（設定の「コールの読み上げ」） */
  voice(): boolean;
  /** BGM を一時的に下げる（level 倍に、sec 秒） */
  duck?(level: number, sec: number): void;
}

export interface PlayOpts {
  /** 大きさの倍率（1 が標準） */
  gain?: number;
  /** 左右（-1 左〜1 右） */
  pan?: number;
  /** 遅らせる秒数 */
  delay?: number;
  /** 環境音の通り道で鳴らす（効果音の約 3 割の大きさ。設計書 9-2 の AMBIENCE 20%） */
  ambient?: boolean;
  /** 音の高さを少し変える（1 が元の高さ） */
  rate?: number;
}

interface Voice {
  src: AudioBufferSourceNode;
  pri: number;
  at: number;
}

/** 同時に鳴らす数の上限（iPhone で重くならないように） */
const MAX_VOICES = 14;
/** 環境音の大きさ（効果音に対して。設計書の 20% ÷ 65%） */
const AMBIENT_LEVEL = 0.31;

export class CasinoSfx {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private amb: GainNode | null = null;
  private lim: DynamicsCompressorNode | null = null;
  /** まだ作っていない波形（地下に入ったあと、1 フレームに 1 つずつ作っておく） */
  private warmQueue: [SfxId, number][] = SFX_IDS.flatMap((id) => Array.from({ length: SFX_VARIANTS[id] ?? 1 }, (_, k) => [id, k] as [SfxId, number]));
  private buffers = new Map<string, AudioBuffer>();
  private rr = new Map<SfxId, number>();
  private last = new Map<string, number>();
  private voices: Voice[] = [];
  /** 鳴らした音の数（試験・E2E で読む） */
  played = 0;
  readonly log: SfxId[] = [];

  constructor(private o: CasinoSfxOptions) {}

  /** 再生環境をつなぐ（タップの中で呼ぶと iOS でも鳴らせる。あとから呼んでもよい） */
  private ready(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => undefined);
      return this.ctx;
    }
    const c = sharedAudio() ?? unlockAudio();
    if (!c) return null;
    this.ctx = c;
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -10;
    lim.knee.value = 6;
    lim.ratio.value = 8;
    lim.attack.value = 0.002;
    lim.release.value = 0.15;
    lim.connect(c.destination);
    this.lim = lim;
    this.bus = c.createGain();
    this.amb = c.createGain();
    this.bus.connect(lim);
    this.amb.connect(lim);
    this.levels();
    return c;
  }

  /** 設定の大きさを入れ直す */
  private levels(): void {
    if (!this.bus || !this.amb) return;
    const v = this.o.enabled() ? Math.max(0, Math.min(1, this.o.volume())) : 0;
    this.bus.gain.value = v;
    this.amb.gain.value = v * AMBIENT_LEVEL;
  }

  /** 波形（なければ作る） */
  private make(id: SfxId, k: number): AudioBuffer | null {
    const c = this.ctx;
    if (!c) return null;
    const key = `${id}:${k}`;
    let b = this.buffers.get(key);
    if (!b) {
      const d = renderSfx(id, k, SFX_SR);
      b = c.createBuffer(1, d.length, SFX_SR);
      b.getChannelData(0).set(d);
      this.buffers.set(key, b);
    }
    return b;
  }

  /** 鳴らす波形（よく鳴る音は 3 通りを順に使う） */
  private buffer(id: SfxId): AudioBuffer | null {
    const n = SFX_VARIANTS[id] ?? 1;
    const k = (this.rr.get(id) ?? 0) % n;
    this.rr.set(id, k + 1);
    return this.make(id, k);
  }

  /** 毎フレーム 1 つずつ波形を作っておく（初めて鳴らす瞬間に引っかからないように。全部で 1 秒もかからない） */
  warm(): void {
    if (this.warmQueue.length === 0 || !this.o.enabled() || !this.ready()) return;
    const [id, k] = this.warmQueue.shift()!;
    this.make(id, k);
  }

  play(id: SfxId, o: PlayOpts = {}): void {
    if (!this.o.enabled()) return;
    const c = this.ready();
    if (!c || !this.bus || !this.amb) return;
    this.levels();
    const now = c.currentTime;
    const at = now + Math.max(0, o.delay ?? 0);
    // 同じ音を同じ所で 25 ミリ秒以内に重ねない
    const dk = `${id}:${Math.round((o.pan ?? 0) * 4)}:${o.ambient ? 1 : 0}`;
    const prev = this.last.get(dk);
    if (prev !== undefined && Math.abs(prev - at) < 0.025) return;
    this.last.set(dk, at);
    const pri = SFX_PRIORITY[id] + (o.ambient ? 1 : 0);
    // 終わった音を外し、上限なら大事でない古い音を止める（同じかもっと大事な音ばかりなら、新しい音を鳴らさない）
    this.voices = this.voices.filter((v) => v.at > now);
    if (this.voices.length >= MAX_VOICES) {
      let worst = -1;
      for (let i = 0; i < this.voices.length; i++) if (worst < 0 || this.voices[i]!.pri > this.voices[worst]!.pri) worst = i;
      if (worst < 0 || this.voices[worst]!.pri < pri) return;
      try {
        this.voices[worst]!.src.stop();
      } catch {
        /* もう止まっている */
      }
      this.voices.splice(worst, 1);
    }
    const buf = this.buffer(id);
    if (!buf) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    if (o.rate && o.rate !== 1) src.playbackRate.value = o.rate;
    const g = c.createGain();
    g.gain.value = Math.max(0, o.gain ?? 1);
    let node: AudioNode = src.connect(g);
    if (o.pan && c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      node = node.connect(p);
    }
    node.connect(o.ambient ? this.amb : this.bus);
    src.start(at);
    this.voices.push({ src, pri, at: at + buf.duration / (o.rate ?? 1) });
    this.played++;
    this.log.push(id);
    if (this.log.length > 200) this.log.splice(0, this.log.length - 200);
    // 結果の音は BGM を少し下げて目立たせる（設計書 4-4・9-4）
    if (!o.ambient && SFX_PRIORITY[id] === 0) this.o.duck?.(0.45, 1.8);
  }

  /** 位置のある音（x, z の所で鳴る。聞く人の位置と向き yaw から、大きさと左右を決める。maxDist より遠ければ鳴らさない） */
  playAt(id: SfxId, src: { x: number; z: number }, ear: { x: number; z: number; yaw: number }, o: PlayOpts & { maxDist?: number } = {}): void {
    const dx = src.x - ear.x;
    const dz = src.z - ear.z;
    const d = Math.hypot(dx, dz);
    const max = o.maxDist ?? 14;
    if (d > max) return;
    const near = 1.2;
    const fall = d <= near ? 1 : Math.max(0, 1 - (d - near) / (max - near)) ** 2;
    // 右の向き = (-cos yaw, sin yaw)（地下の画面のカメラと同じ決まり）
    const pan = d < 0.3 ? 0 : ((-dx * Math.cos(ear.yaw) + dz * Math.sin(ear.yaw)) / d) * 0.8;
    this.play(id, { ...o, gain: (o.gain ?? 1) * fall, pan });
  }

  /** 掛け声を読み上げる（麻雀の「リーチ」「ロン」など。pitch で人ごとに声の高さを変える） */
  say(text: string, pitch = 1): void {
    if (!this.o.enabled() || !this.o.voice() || !text) return;
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth) return;
    try {
      // 掛け声は短いので、前の声が残っていれば止めて新しい声を優先する
      if (synth.speaking || synth.pending) synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      u.rate = 1.15;
      u.pitch = pitch;
      u.volume = Math.min(1, Math.max(0.2, this.o.volume() * 1.4));
      synth.speak(u);
    } catch {
      // 音声合成が使えない端末
    }
  }

  /** 再生環境はほかと共有なので閉じない（つないだ節だけ外す） */
  dispose(): void {
    for (const v of this.voices) {
      try {
        v.src.stop();
      } catch {
        /* もう止まっている */
      }
    }
    this.voices = [];
    this.bus?.disconnect();
    this.amb?.disconnect();
    this.lim?.disconnect();
    this.bus = this.amb = null;
    this.lim = null;
    this.ctx = null;
    try {
      window.speechSynthesis?.cancel();
    } catch {
      /* 使えない端末 */
    }
  }
}
