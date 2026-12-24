// 地下カジノの BGM を流す仕組み（統合演出設計書 2-2・9。BGMManager にあたる）。
//
// - いる空間（部屋・座った台）の曲を 1 つだけ流す。変わったら 0.7 秒で消して 1.0 秒で入れるクロスフェード
// - 同じ空間の中では曲を始め直さない。部屋の境目でゆれないよう、0.6 秒続いたら切り替える
// - 音量 = 全体の音量 × BGM の音量（設定）。BGM を切ると曲を止める（処理もしない）
// - タブが裏に回ったら止め、戻ったら始め直す（裏ではタイマーが遅れて音が崩れるため）
// - ジャックポットなどで一時的に下げる（ダッキング）
// - 再生環境は効果音と共有（audio/context.ts）。まだ鳴らせない（最初のタッチの前）なら、鳴らせるようになってから始める
// 曲の位置をプレイヤーの間で合わせることはしない（設計書 2-2: 各端末で別々に流す）

import type { UgArea, UgGame } from '@jiro/core';
import { sharedAudio } from '../context';
import { FilePlayer, prefetchFileTrack } from './file-track';
import { SampleBank, noiseBuffer, reverbIR, seeded, type Rand, type TrackEnv } from './kit';
import { TRACKS, type BgmSpace, type Composer } from './tracks';

export type { BgmSpace } from './tracks';

const FADE_OUT = 0.7;
const FADE_IN = 1.0;
/** 音声ファイルの曲を始めるまで（秒。前の曲が下がってから、出だしの音を鳴らす） */
const FILE_START = 0.45;
/** 部屋の境目でゆれないための待ち（秒） */
const SETTLE = 0.6;
/** 何秒先まで予約するか */
const LOOKAHEAD = 0.35;
/** 曲全体の音量の基準（BGM の音量 100%・全体の音量 100% のとき） */
const BUS_LEVEL = 0.9;

/**
 * いる所の曲（オーナーの判断 2026-12-02）: 座っている間はその台のゲームの曲。歩いている間は部屋で決める。
 * カジノの部屋（BJ・ポーカーの台が並ぶ所）は「台を選ぶ場所」として THE SELECTION、麻雀の部屋とスロットコーナーは入ったときからその曲、
 * ロビー・バー・休憩所・通路・闇取引所は CASINO LOUNGE。地下2階の高級カジノは GRAND CASINO（統合カジノ G4）、VIP の部屋は VIP MIDNIGHT TRIO（統合カジノ G9）
 */
export function bgmSpaceFor(area: UgArea | null, seated: UgGame | null): BgmSpace | null {
  switch (seated) {
    case 'blackjack':
      return 'blackjack';
    case 'holdem':
      return 'poker';
    case 'mahjong':
      return 'mahjong';
    case 'slot':
      return 'slot';
    case 'chinchiro':
      // チンチロは和の曲がないので、麻雀の曲を使う（オーナーへの報告 2026-12-08）
      return 'mahjong';
    case 'roulette':
      // ルーレット専用のタンゴ（オーナーの判断 2026-12-11）
      return 'roulette';
    case 'baccarat':
      // バカラ専用のボサノバ（オーナーの判断 2026-12-12）
      return 'baccarat';
    case 'sicbo':
      // シックボー専用の中華風の曲（オーナーの判断 2026-12-15）
      return 'sicbo';
    case 'craps':
      // クラップス専用のラスベガスのファンク（オーナーの判断 2026-12-15）
      return 'craps';
    case 'selection':
      // SELECTION POKER はオーナーが作った専用の曲（2026-12-22）
      return 'gambit';
    case 'nimzero':
      // ニム零式もオーナーが作った専用の曲（2026-12-23）
      return 'nim';
    case 'pitfall':
      // ピットフォールは曲を流さない。洞窟の環境音（しずく・風・残り時間が少ないときの心臓の音）だけ（オーナーの判断 2026-12-15）
      return null;
  }
  switch (area) {
    case 'casino':
      return 'selection';
    case 'mahjong':
      return 'mahjong';
    case 'slots':
      return 'slot';
    case 'chinchiro':
      return 'mahjong';
    case 'grand':
      // 地下2階の高級カジノ（エレベーターを降りた所から。オーナーの判断 2026-12-11「弦＋ジャズ」）
      return 'grand';
    case 'vip':
      // VIP の部屋は夜のジャズ・ピアノトリオ（オーナーの判断 2026-12-15）。VIP の台に座ったら、上のとおりその台のゲームの曲
      return 'vip';
    default:
      return 'lounge';
  }
}

/** 曲を混ぜて出す所（残響・軽いコンプレッサー・音割れ止め） */
class Master {
  readonly mix: GainNode;
  readonly verbIn: GainNode;
  /** 仕上がった曲（音声ファイル）の入り口。コンプレッサーを通さない */
  readonly raw: GainNode;
  readonly duck: GainNode;
  readonly duckRaw: GainNode;
  readonly vol: GainNode;
  /** 酔ったときにこもらせる（ふだんは通さない） */
  readonly muffle: BiquadFilterNode;
  private muffled = false;
  private readonly tail: AudioNode[];

  constructor(ctx: BaseAudioContext, dest: AudioNode, lowLoad: boolean) {
    this.mix = ctx.createGain();
    this.verbIn = ctx.createGain();
    const conv = ctx.createConvolver();
    conv.buffer = reverbIR(ctx, lowLoad ? 1.4 : 2.2);
    const wet = ctx.createGain();
    wet.gain.value = 0.75;
    this.verbIn.connect(conv).connect(wet).connect(this.mix);
    this.raw = ctx.createGain();
    this.duck = ctx.createGain();
    this.duckRaw = ctx.createGain();
    this.vol = ctx.createGain();
    this.vol.gain.value = 0;
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 16000;
    this.muffle.Q.value = 0.5;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 10;
    comp.ratio.value = 2.5;
    comp.attack.value = 0.02;
    comp.release.value = 0.3;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -3;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.002;
    lim.release.value = 0.1;
    this.mix.connect(this.duck).connect(comp).connect(lim).connect(this.vol);
    this.raw.connect(this.duckRaw).connect(this.vol);
    this.tail = [this.mix, this.verbIn, conv, wet, this.raw, this.duck, this.duckRaw, comp, lim, this.vol, this.muffle];
    this.attach(dest);
  }

  private dest: AudioNode | null = null;

  /** 出口につなぐ（曲を流すとき） */
  attach(dest: AudioNode): void {
    if (this.dest) return;
    this.dest = dest;
    this.route();
  }

  /** こもらせる / 元に戻す（使わないときはフィルターを外して、重さを変えない） */
  setMuffled(on: boolean): void {
    if (on === this.muffled) return;
    this.muffled = on;
    if (this.dest) this.route();
  }

  private route(): void {
    this.vol.disconnect();
    this.muffle.disconnect();
    if (this.muffled) this.vol.connect(this.muffle).connect(this.dest!);
    else this.vol.connect(this.dest!);
  }

  /** 出口から外す（何も流さないとき。残響・コンプレッサーの処理を止めて軽くする） */
  detach(): void {
    if (!this.dest) return;
    this.vol.disconnect();
    this.muffle.disconnect();
    this.dest = null;
  }

  disconnect(): void {
    for (const n of this.tail) n.disconnect();
    this.dest = null;
  }
}

interface Playing {
  space: BgmSpace;
  /** 曲ごとの出口（乾いた音・残響・音声ファイルの曲）。切り替えのフェードはここで掛ける */
  outs: GainNode[];
  composer: Composer;
}

function startTrack(ctx: BaseAudioContext, m: Master, bank: SampleBank, noise: AudioBuffer, space: BgmSpace, t0: number, rand: Rand, lowLoad: boolean, fadeIn: number, solo?: string): Playing {
  const def = TRACKS[space];
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const raw = ctx.createGain();
  // 音声ファイルの曲は、出だしの音を弱めないよう、頭から曲の音量で流す（前の曲が下がってきてから始める）
  raw.gain.value = def.file?.level ?? 0;
  for (const g of [dry, wet]) {
    if (fadeIn > 0) {
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(def.level, t0 + fadeIn);
    } else g.gain.value = def.level;
  }
  dry.connect(m.mix);
  wet.connect(m.verbIn);
  if (def.file) raw.connect(m.raw);
  const env: TrackEnv = { ctx, out: dry, verb: wet, raw, bank, rand, noise, lowLoad, solo };
  return { space, outs: [dry, wet, raw], composer: def.make(env, t0 + (def.file && fadeIn > 0 ? FILE_START : 0.05)) };
}

export interface BgmOptions {
  /** BGM のオン/オフ（設定） */
  enabled(): boolean;
  /** 音量（全体の音量 × BGM の音量。0〜1） */
  volume(): number;
  /** 低負荷（画質「低」） */
  lowLoad(): boolean;
}

export class UgBgm {
  private ctx: AudioContext | null = null;
  private m: Master | null = null;
  private bank: SampleBank | null = null;
  private noise: AudioBuffer | null = null;
  private cur: Playing | null = null;
  /** 流したい空間（ゆれ防止のあと） */
  private want: BgmSpace | null = null;
  private cand: BgmSpace | null = null;
  private candFor = 0;
  /** 前のコマの時刻（秒）。ゆれ防止の待ちを実際の時間で数えるため */
  private lastT: number | null = null;
  private energy = 0;
  private timer: number | null = null;
  private hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  private lastVol = -1;
  private disposed = false;
  /** 何も流さなくなってから、出口を外すまでの待ち */
  private idleTimer: number | null = null;
  private readonly onVis = () => {
    this.hidden = document.visibilityState === 'hidden';
    this.sync();
  };

  constructor(private o: BgmOptions) {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVis);
  }

  /** いま流している（流そうとしている）空間 */
  get space(): BgmSpace | null {
    return this.want;
  }

  /** 実際に鳴らしている曲 */
  get playing(): BgmSpace | null {
    return this.cur?.space ?? null;
  }

  /**
   * 毎フレーム: いるべき空間を伝える（null = 何も流さない）。
   * dt は 1 コマ 0.1 秒までなので、重い端末（1 秒に 1 コマもない）では時刻 t（秒）の差で待ちを数え、曲の切り替えが遅れないようにする
   */
  update(space: BgmSpace | null, dt: number, t?: number): void {
    if (this.disposed) return;
    const real = t === undefined || this.lastT === null ? dt : Math.max(dt, Math.min(2, t - this.lastT));
    this.lastT = t ?? null;
    if (space !== this.cand) {
      this.cand = space;
      this.candFor = 0;
    } else this.candFor += real;
    // 最初（入ったとき）と、止めるときはすぐ。部屋の行き来は少し待つ
    if (this.cand !== this.want && (this.want === null || this.cand === null || this.candFor >= SETTLE)) this.want = this.cand;
    this.sync();
  }

  /** 盛り上げ（スロットのボーナス 1 = REG・2 = BIG、ルーレットの玉が回る間 1。0 = ふだん）。次の小節から変わる（ほかの曲は何もしない） */
  setEnergy(level: number): void {
    if (level === this.energy) return;
    this.energy = level;
    this.cur?.composer.setEnergy(level);
  }

  /** 酔って音がこもる（0 = ふつう 〜 1 = 倒れて遠くに聞こえる）。小さな変化では触らない */
  setMuffle(k: number): void {
    const q = Math.round(Math.max(0, Math.min(1, k)) * 40) / 40;
    if (q === this.muffleK || !this.ctx || !this.m) return;
    this.muffleK = q;
    this.m.setMuffled(q > 0);
    this.m.muffle.frequency.setTargetAtTime(16000 * (260 / 16000) ** q, this.ctx.currentTime, 0.25);
  }
  private muffleK = 0;

  /** 一時的に下げる（level: 0〜1 の倍率、sec 秒後に戻る） */
  duck(level: number, sec: number): void {
    if (!this.ctx || !this.m) return;
    const t = this.ctx.currentTime;
    for (const g of [this.m.duck.gain, this.m.duckRaw.gain]) {
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.setTargetAtTime(level, t, 0.12);
      g.setTargetAtTime(1, t + sec, 0.6);
    }
  }

  /** 音声ファイルの曲を、もうすぐ流しそうなとき（台に近づいた）に頭だけ読んでおく。BGM を切っていれば読まない */
  prepare(space: BgmSpace): void {
    const f = TRACKS[space].file;
    if (f && this.o.enabled() && this.o.volume() > 0.001) prefetchFileTrack(f.track);
  }

  /** 鳴らせる状態なら、流すべき曲に合わせる（音量もここで合わせる） */
  private sync(): void {
    if (this.disposed) return;
    const ctx = this.ctx ?? sharedAudio();
    if (!ctx) return;
    if (!this.m) {
      this.ctx = ctx;
      this.m = new Master(ctx, ctx.destination, this.o.lowLoad());
      this.m.detach();
      this.bank = new SampleBank(ctx);
      this.noise = noiseBuffer(ctx);
      this.timer = window.setInterval(() => this.pump(), 100);
    }
    const on = this.o.enabled() && this.o.volume() > 0.001;
    const vol = on ? this.o.volume() * BUS_LEVEL : 0;
    if (Math.abs(vol - this.lastVol) > 1e-4) {
      this.lastVol = vol;
      this.m.vol.gain.setTargetAtTime(vol, ctx.currentTime, 0.08);
    }
    if (ctx.state !== 'running') return;
    const target = on && !this.hidden ? this.want : null;
    if ((this.cur?.space ?? null) !== target) this.switchTo(target);
  }

  private switchTo(space: BgmSpace | null): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const old = this.cur;
    if (old) {
      for (const g of old.outs) {
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(g.gain.value, t);
        g.gain.linearRampToValueAtTime(0, t + FADE_OUT);
      }
      window.setTimeout(() => {
        old.composer.dispose();
        for (const g of old.outs) g.disconnect();
      }, (FADE_OUT + LOOKAHEAD + 0.3) * 1000);
    }
    this.cur = null;
    if (this.idleTimer !== null) window.clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (!space) {
      // 消え終わったら出口から外す（BGM を切っている間・タブが裏の間は処理しない）
      this.idleTimer = window.setTimeout(() => {
        this.idleTimer = null;
        if (!this.cur) this.m?.detach();
      }, (FADE_OUT + 3) * 1000);
      return;
    }
    this.m!.attach(ctx.destination);
    this.cur = startTrack(ctx, this.m!, this.bank!, this.noise!, space, t, Math.random, this.o.lowLoad(), FADE_IN);
    this.cur.composer.setEnergy(this.energy);
    this.pump();
  }

  private pump(): void {
    if (!this.cur || !this.ctx || this.ctx.state !== 'running') return;
    try {
      this.cur.composer.schedule(this.ctx.currentTime + LOOKAHEAD, this.ctx.currentTime);
    } catch {
      // 音の失敗でゲームを止めない（設計書 13）
    }
  }

  /** 地下を出るとき: 消してから片づける */
  dispose(): void {
    if (this.disposed) return;
    this.want = null;
    if (this.ctx && this.cur) this.switchTo(null);
    this.disposed = true;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVis);
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    if (this.idleTimer !== null) window.clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const m = this.m;
    window.setTimeout(() => m?.disconnect(), (FADE_OUT + LOOKAHEAD + 0.5) * 1000);
  }
}

/**
 * 試験・試聴用: 曲を音にして返す（OfflineAudioContext）。全部を先に予約してから描く
 * （本番は 0.35 秒先までずつ予約するが、出る音は同じ。描く速さは、先に作る音の数が多いぶん遅い）
 */
export async function renderBgm(space: BgmSpace, seconds: number, seed = 1, energy: number | [number, number][] = 0, lowLoad = false, solo?: string, live = false): Promise<AudioBuffer> {
  const sr = 44100;
  const ctx = new OfflineAudioContext(2, Math.floor(sr * seconds), sr);
  const m = new Master(ctx, ctx.destination, lowLoad);
  m.vol.gain.value = BUS_LEVEL;
  const p = startTrack(ctx, m, new SampleBank(ctx), noiseBuffer(ctx), space, 0, seeded(seed), lowLoad, 0, solo);
  if (p.composer instanceof FilePlayer) {
    await p.composer.scheduleAll(seconds);
    return ctx.startRendering();
  }
  // energy は決まった値か、[秒, 値] の並び（試聴: ルーレットの玉が回る間だけ盛り上げる、など。本番と同じく次の小節から変わる）
  const events = typeof energy === 'number' ? [[0, energy] as [number, number]] : energy;
  if (live) {
    // 本番と同じく少し先までずつ予約しながら描く（描く速さが、本番で音を作る重さの目安になる）
    const step = 0.25;
    let ei = 0;
    const tick = (now: number) => {
      while (ei < events.length && events[ei]![0] <= now) p.composer.setEnergy(events[ei++]![1]);
      p.composer.schedule(now + LOOKAHEAD, now);
    };
    tick(0);
    for (let at = step; at < seconds; at += step) {
      void ctx.suspend(at).then(() => {
        tick(at);
        void ctx.resume();
      });
    }
    return ctx.startRendering();
  }
  for (const [at, level] of events) {
    p.composer.schedule(at);
    p.composer.setEnergy(level);
  }
  p.composer.schedule(seconds);
  return ctx.startRendering();
}
