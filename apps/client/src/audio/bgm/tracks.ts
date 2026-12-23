// 地下カジノの曲（統合演出設計書 2-1。すべてオリジナル。和音の進行は決めておき、旋律・伴奏の形・リズムの飾りは毎回変わる）
//
//   CASINO LOUNGE  スムースジャズ（ウッドベース・ブラシのドラム・控えめなエレピとピアノ）84 BPM・F
//   THE SELECTION  ダークアンビエント（静かなピアノ・持続音・控えめな低音）60 BPM・C マイナー
//   BLACKJACK      スムースジャズ（サックス・ウッドベース・控えめなピアノ・ライド）100 BPM・B♭
//   POKER ROOM     低音のピアノ・ジャズギター・控えめなドラム。静かな緊張感 72 BPM・A マイナー
//   MAHJONG ROOM   和風アンビエント（琴・尺八風の笛・現代的な電子音のベルとパッド）66 BPM・D の陰旋法/都節
//   SLOT FLOOR     ダークエレクトロ（低いシンセベース・控えめな電子のリズム・機械的な音色）112 BPM・F マイナー。
//                  ボーナス中は盛り上げた版（setEnergy 1 = REG、2 = BIG）。曲は止めずに、次の小節から重ねる音が増える
//   GRAND CASINO   弦楽合奏とジャズのピアノトリオ・サックス（地下2階の高級カジノ。統合カジノ G4）72 BPM・E♭
//   ROULETTE TANGO 弦のスタッカート・ピアノ・バンドネオン風の旋律・コントラバス（地下2階のルーレット。統合カジノ G5）126 BPM・D マイナー。
//                  玉が回る間は盛り上げた版（setEnergy 1）。玉が止まったら「チャン・チャン」で決めて、ふだんに戻る
//   BACCARAT BOSSA ナイロン弦のギター・エレピ・ウッドベース・ブラシのドラム（地下2階のバカラ。統合カジノ G6）124 BPM・G。
//                  カードを絞る間は張りつめた版（setEnergy 1）。開いたら主和音でそっと落ち着かせて、ふだんに戻る
//   SIC BO SHANGHAI 琵琶・揚琴・二胡風の弓の旋律・低いシンセベース・堂鼓とハイハット（地下2階のシックボー。統合カジノ G7）98 BPM・E の羽調。
//                  サイコロを振る間は盛り上げた版（setEnergy 1）。止まったら「ジャン！」と決めて、ふだんに戻る
//   CRAPS VEGAS FUNK 金管のセクション・ワウのカッティング・クラビネット・エレキベース（指弾きとスラップ）・ドラム（地下2階のクラップス。統合カジノ G8）104 BPM・E。
//                  サイコロを投げてから止まるまでは盛り上げた版（setEnergy 1）。止まったら「ジャン！」と決めて、ふだんに戻る
//   VIP MIDNIGHT TRIO 深夜のジャズ・ピアノトリオ（ピアノ・ウッドベース・ブラシのドラム）とミュートのトランペット（VIP の部屋。統合カジノ G9）76 BPM・D♭
//   NIM ZERO       時計の針・低いピアノの分散和音・弦の刻み・低いシンセ（地下2階のニム零式。2026-12-23。オーナーの曲が読めないときの替わり）92 BPM・F♯ マイナー。
//                  合計が 8 以上になった番と決着の間は張りつめた版（setEnergy 1。心臓の低い打撃と、弦の速い刻み）
//   MILLIONTH SECOND GAMBIT オーナーが作った曲（音声ファイル。SELECTION POKER の台。2026-12-22）150 BPM。合成ではなく file-track.ts が流す
//   UNDER THE GREEN FELT オーナーが作った曲（音声ファイル。ニム零式の台。2026-12-23）160 BPM。同じく file-track.ts が流す

import { FilePlayer, type FileTrack } from './file-track';
import {
  Ch,
  bandoneon,
  between,
  brass,
  chance,
  chordNotes,
  drone,
  drum,
  erhu,
  flute,
  makeDelay,
  mutedTrumpet,
  note,
  pad,
  pick,
  pluck,
  sax,
  stacc,
  strings,
  synthBass,
  type DrumId,
  type TrackEnv,
} from './kit';
import { FUNK_CELLS, FUNK_ENDS, QUALITY, bossaPhrase, chord, chordAt, chordTones, fold, form, nearest, pentaPhrase, phrase, scaleNotes, swingBeat, tangoPhrase, voicing, walkBar, type Chord, type Form, type MNote } from './theory';

export interface Composer {
  /** until（AudioContext の時刻）より前に始まる小節を予約する。now を渡すと、もう過ぎた小節は作らない */
  schedule(until: number, now?: number): void;
  /** 盛り上げ（スロットのボーナス・ルーレットの玉が回る間。ほかの曲は何もしない） */
  setEnergy(level: number): void;
  /** 鳴り続ける音（風など）を止める */
  dispose(): void;
}

/** 1 小節ずつ作って予約する曲の土台 */
abstract class Bars implements Composer {
  protected bar = 0;
  private next: number;
  protected energy = 0;
  protected stops: (() => void)[] = [];
  protected readonly r: TrackEnv['rand'];

  constructor(
    protected env: TrackEnv,
    t0: number,
    /** 1 拍の秒 */
    protected beat: number,
    protected beats = 4,
  ) {
    this.next = t0;
    this.r = env.rand;
  }

  get barSec(): number {
    return this.beat * this.beats;
  }

  schedule(until: number, now?: number): void {
    // 大きく遅れたとき（処理が止まっていたなど）は、もう過ぎた小節は作らない（まとめて鳴らない）
    while (now !== undefined && this.next + this.barSec < now) {
      this.bar++;
      this.next += this.barSec;
    }
    while (this.next < until) {
      this.compose(this.bar, this.next);
      this.bar++;
      this.next += this.barSec;
    }
  }

  setEnergy(level: number): void {
    this.energy = level;
  }

  dispose(): void {
    for (const s of this.stops) s();
    this.stops = [];
  }

  protected abstract compose(bar: number, t: number): void;

  /** 小節の頭 t から beat 拍目の時刻（スイングと、人の手のゆらぎ） */
  at(t: number, beat: number, swing = 0.5, human = 0.006): number {
    // 曲の頭（0 秒）でゆらぎが負にならないように（負の時刻は音の予約で例外になる）
    return Math.max(0, t + swingBeat(beat, swing) * this.beat + (this.r() - 0.5) * 2 * human);
  }

  /** 旋律の句を予約する（句の始まりの小節の頭 t から） */
  protected melody(notes: MNote[], t: number, swing: number, fn: (m: number, time: number, dur: number, vel: number) => void): number | null {
    let last: number | null = null;
    for (const n of notes) {
      fn(n.m, this.at(t, n.beat, swing, 0.01), n.dur * this.beat * 0.95, n.vel);
      last = n.m;
    }
    return last;
  }
}

/** ジャズの伴奏の形（拍・長さ。拍はスイングで裏が遅れる） */
const COMP_ONE: [number, number][][] = [
  [[0, 2.6]],
  [
    [1.5, 1],
    [3, 0.9],
  ],
  [
    [0, 1],
    [1.5, 2],
  ],
  [[2.5, 1.4]],
  [
    [0, 0.8],
    [2, 1.8],
  ],
  [
    [0.5, 1.2],
    [3.5, 0.5],
  ],
];
const COMP_TWO: [number, number][][] = [
  [
    [0, 1.8],
    [2, 1.8],
  ],
  [
    [0, 1],
    [1.5, 0.5],
    [2.5, 1.4],
  ],
  [
    [0.5, 1.4],
    [2, 1.8],
  ],
];

/** 和音ごとの伴奏（1 小節）。返すのは最後に弾いたボイシング */
function comp(
  self: { at(t: number, b: number, s?: number, h?: number): number; beatSec: number },
  env: TrackEnv,
  ch: Ch,
  inst: 'rhodes' | 'piano' | 'guitar',
  cs: Chord[],
  t: number,
  swing: number,
  center: number,
  prev: number[] | null,
  gain: number,
  sparse: number,
): number[] | null {
  const r = env.rand;
  if (chance(r, sparse)) return prev;
  const pat = pick(r, cs.length > 1 ? COMP_TWO : COMP_ONE);
  let v = prev;
  for (const [b, d] of pat) {
    const c = cs[Math.min(cs.length - 1, Math.floor(b / (4 / cs.length)))]!;
    v = voicing(c, center, v);
    const notes = inst === 'guitar' ? v.slice(0, 3) : v;
    chordNotes(env, ch, inst, notes, self.at(t, b, swing, 0.008), { gain: gain * between(r, 0.8, 1.05), dur: d * self.beatSec, rel: 0.25, spread: inst === 'guitar' ? 0.022 : 0.006 });
  }
  return v;
}

// ───────────── CASINO LOUNGE ─────────────

const LOUNGE: Form = form(['Fmaj7', 'Fmaj7', 'Gm7', 'C7', 'Am7', 'D7b9', 'Gm7', 'C7sus C7', 'Fmaj7', 'F7', 'Bbmaj7', 'Bbm7 Eb7', 'Am7', 'D7', 'Gm7 C7', 'Fmaj7 C7']);

class Lounge extends Bars {
  private bass: Ch;
  private keys: Ch;
  private piano: Ch;
  private kit: Ch;
  private pb = 41;
  private voice: number[] | null = null;
  private mel = 72;
  private readonly swing = 0.63;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 84);
    this.bass = new Ch(env, { name: 'bass', gain: 0.85, pan: -0.05, verb: 0.08 });
    this.keys = new Ch(env, { name: 'keys', gain: 0.3, pan: 0.18, verb: 0.22, lp: 3200 });
    this.piano = new Ch(env, { name: 'piano', gain: 0.98, pan: -0.15, verb: 0.3 });
    this.kit = new Ch(env, { name: 'kit', gain: 0.85, pan: 0.05, verb: 0.15 });
  }

  get beatSec(): number {
    return this.beat;
  }

  protected compose(bar: number, t: number): void {
    const e = this.env;
    const r = this.r;
    const i = bar % LOUNGE.length;
    const chorus = Math.floor(bar / LOUNGE.length);
    const cs = LOUNGE[i]!;
    const next = chordAt(LOUNGE, bar + 1, 0);
    // ベース: 偶数回目の前半は 2 分音符（ツーフィール）、ほかはウォーキング
    if (chorus % 2 === 0 && i < 8) {
      const root = fold(nearest(cs[0]!.root, this.pb), 31, 48);
      const second = cs.length > 1 ? fold(nearest(cs[1]!.root, root), 31, 48) : chance(r, 0.55) ? fold(root + 7, 31, 48) : fold(nearest(next.root, root) + (chance(r, 0.5) ? 1 : -1), 31, 48);
      note(e, this.bass, 'bass', root, this.at(t, 0, this.swing), { gain: 0.9, dur: this.beat * 1.9, rel: 0.12 });
      if (chance(r, 0.3)) {
        const skip = pick(r, chordTones(cs[0]!, 31, 50));
        note(e, this.bass, 'bass', skip, this.at(t, 1.5, this.swing), { gain: 0.5, dur: this.beat * 0.35, rel: 0.08 });
      }
      note(e, this.bass, 'bass', second, this.at(t, 2, this.swing), { gain: 0.82, dur: this.beat * 1.85, rel: 0.12 });
      this.pb = second;
    } else {
      const ms = walkBar(r, cs, next, this.pb);
      ms.forEach((m, k) => note(e, this.bass, 'bass', m, this.at(t, k, this.swing), { gain: k % 2 === 0 ? 0.88 : 0.78, dur: this.beat * 0.92, rel: 0.1 }));
      this.pb = ms[3]!;
    }
    // ブラシ: 毎拍の「すー」、2・4 拍目の「たっ」、ハイハットのペダル
    for (let k = 0; k < 4; k++) drum(e, this.kit, 'brushSwish', this.at(t, k - 0.12, 0.5, 0.01), 0.42);
    for (const k of [1, 3]) {
      drum(e, this.kit, 'brushTap', this.at(t, k, this.swing), 0.5);
      drum(e, this.kit, 'hatPedal', this.at(t, k, this.swing), 0.22);
    }
    if (chance(r, 0.55)) drum(e, this.kit, 'brushTap', this.at(t, 3.5, this.swing), 0.2);
    if (chance(r, 0.45)) drum(e, this.kit, 'kickSoft', this.at(t, 0, this.swing), 0.3);
    // エレピの伴奏
    this.voice = comp(this, e, this.keys, 'rhodes', cs, t, this.swing, 63, this.voice, 0.48, chorus === 0 && i < 2 ? 0 : 0.12);
    // ピアノの旋律（4 小節ごとに、弾くか決める）
    if (i % 4 === 0 && chance(r, chorus === 0 && i === 0 ? 0.25 : 0.6)) {
      const notes = phrase(r, { bars: 4, chordAt: (b) => chordAt(LOUNGE, bar + Math.floor(b / 4), b % 4), lo: 65, hi: 84, start: this.mel, density: 0.42, restEnd: 2 });
      const last = this.melody(notes, t, this.swing, (m, time, dur, vel) => note(e, this.piano, 'piano', m, time, { gain: 0.55 * vel, dur, rel: 0.35 }));
      if (last !== null) this.mel = last;
    }
  }
}

// ───────────── THE SELECTION ─────────────

const SEL_A: Form = form(['Cmadd9', 'Cmadd9', 'Abmaj7', 'Abmaj7', 'Fm7', 'Fm7', 'G7sus', 'G7b9']);
const SEL_B: Form = form(['Cmadd9', 'Cmadd9', 'Ebmaj7', 'Ebmaj7', 'Abmaj7', 'Abmaj7', 'G7sus', 'G7sus']);

class Selection extends Bars {
  private padCh: Ch;
  private low: Ch;
  private piano: Ch;
  private bell: Ch;
  private voice: number[] | null = null;
  private f: Form = SEL_A;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 1);
    this.padCh = new Ch(env, { name: 'padCh', gain: 0.35, verb: 0.35 });
    this.low = new Ch(env, { name: 'low', gain: 0.27, verb: 0.05 });
    this.piano = new Ch(env, { name: 'piano', gain: 1.1, pan: 0.1, verb: 0.75 });
    this.bell = new Ch(env, { name: 'bell', gain: 0.41, pan: -0.3, verb: 0.9 });
  }

  protected compose(bar: number, t: number): void {
    const e = this.env;
    const r = this.r;
    const i = bar % 8;
    if (i === 0) this.f = chance(r, 0.6) ? SEL_A : SEL_B;
    const c = this.f[i]![0]!;
    // 2 小節ごとにパッド。低い音は 4 小節に 1 度、ふくらんで消える（鳴り続けると「ゴー」という雑音に聞こえる。オーナーの指摘 2026-12-03）
    if (i % 2 === 0) {
      if (i % 4 === 0) drone(e, this.low, fold(c.root + 48, 46, 57), t, this.barSec * 2 - 1, 0.1);
      this.voice = voicing(c, 58, this.voice);
      pad(e, this.padCh, this.voice, t, this.barSec * 2, { gain: 0.16, cutoff: i % 4 === 0 ? 820 : 560, attack: 2.4, release: 3.2, detune: 6 });
    }
    // まばらなピアノ（長く響かせる）
    const k = pick(r, [0, 1, 1, 2, 2, 3]);
    const beats = [0, 0.5, 1, 1.5, 2, 2.5, 3].sort(() => r() - 0.5).slice(0, k).sort((a, b) => a - b);
    // 和音の音と 9 度（G7♭9 のときは 9 度を足さない）
    const pool = chordTones(c, 63, 82);
    if (c.q !== '7b9') pool.push(fold(c.root + 62, 63, 82));
    for (const b of beats) note(e, this.piano, 'piano', pick(r, pool), this.at(t, b, 0.5, 0.03), { gain: between(r, 0.3, 0.5), dur: this.beat * 3, rel: 1.2 });
    if (chance(r, 0.22)) note(e, this.piano, 'piano', fold(c.root + 36, 36, 47), this.at(t, 0, 0.5, 0.02), { gain: 0.42, dur: this.barSec, rel: 1.5 });
    // 高いベル（ごくまれ）
    if (chance(r, 0.18)) note(e, this.bell, 'bell', pick(r, chordTones(c, 84, 96)), this.at(t, pick(r, [1, 2, 2.5]), 0.5, 0.05), { gain: 0.35 });
  }
}

// ───────────── BLACKJACK ─────────────

const BJ: Form = form(['Bbmaj7', 'Gm7', 'Cm7', 'F7', 'Dm7', 'G7b9', 'Cm7', 'F7', 'Ebmaj7', 'Ebm7 Ab7', 'Dm7', 'G7b9', 'Cm7', 'F7', 'Bbmaj7 G7b9', 'Cm7 F7']);

class Blackjack extends Bars {
  private bass: Ch;
  private piano: Ch;
  private horn: Ch;
  private kit: Ch;
  private pb = 46;
  private voice: number[] | null = null;
  private mel = 68;
  /** 4 小節ずつ: サックスが吹くか、ピアノが受けるか */
  private lead: 'sax' | 'piano' | null = null;
  private readonly swing = 0.6;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 100);
    this.bass = new Ch(env, { name: 'bass', gain: 0.78, pan: 0.05, verb: 0.08 });
    this.piano = new Ch(env, { name: 'piano', gain: 0.45, pan: -0.2, verb: 0.25 });
    this.horn = new Ch(env, { name: 'horn', gain: 0.57, pan: 0.12, verb: 0.35, lp: 4200, peaks: [[620, 5, 1.2], [1650, 4, 1.6]] });
    this.kit = new Ch(env, { name: 'kit', gain: 1.2, pan: 0.1, verb: 0.14 });
  }

  get beatSec(): number {
    return this.beat;
  }

  protected compose(bar: number, t: number): void {
    const e = this.env;
    const r = this.r;
    const i = bar % BJ.length;
    const chorus = Math.floor(bar / BJ.length);
    const cs = BJ[i]!;
    const next = chordAt(BJ, bar + 1, 0);
    // ベース（はじめの 8 小節だけツーフィール）
    if (chorus === 0 && i < 8) {
      const root = fold(nearest(cs[0]!.root, this.pb), 31, 50);
      const second = fold(chance(r, 0.6) ? root + 7 : nearest(next.root, root) - 1, 31, 50);
      note(e, this.bass, 'bass', root, this.at(t, 0, this.swing), { gain: 0.9, dur: this.beat * 1.9, rel: 0.1 });
      note(e, this.bass, 'bass', second, this.at(t, 2, this.swing), { gain: 0.8, dur: this.beat * 1.85, rel: 0.1 });
      this.pb = second;
    } else {
      const ms = walkBar(r, cs, next, this.pb);
      ms.forEach((m, k) => note(e, this.bass, 'bass', m, this.at(t, k, this.swing), { gain: k % 2 === 0 ? 0.88 : 0.8, dur: this.beat * 0.9, rel: 0.08 }));
      this.pb = ms[3]!;
    }
    // ライド（チン、チンチキ）とハイハットのペダル
    for (const [b, g] of [
      [0, 0.34],
      [1, 0.42],
      [1.5, 0.22],
      [2, 0.34],
      [3, 0.42],
      [3.5, 0.22],
    ] as const)
      drum(e, this.kit, 'ride', this.at(t, b, this.swing), g * between(r, 0.85, 1.05), 0.9);
    for (const k of [1, 3]) drum(e, this.kit, 'hatPedal', this.at(t, k, this.swing), 0.24);
    if (chance(r, 0.3)) drum(e, this.kit, 'rim', this.at(t, 3, this.swing), 0.16);
    if (chance(r, 0.35)) drum(e, this.kit, 'kickSoft', this.at(t, pick(r, [0, 2.5]), this.swing), 0.26);
    // ピアノの伴奏（控えめ）
    this.voice = comp(this, e, this.piano, 'piano', cs, t, this.swing, 61, this.voice, 0.42, 0.18);
    // 旋律: 4 小節ずつ、サックスかピアノ
    if (i % 4 === 0) {
      this.lead = chance(r, 0.68) ? 'sax' : chance(r, 0.55) ? 'piano' : null;
      if (chorus === 0 && i === 0) this.lead = 'sax';
      if (this.lead) {
        const sx = this.lead === 'sax';
        const notes = phrase(r, { bars: 4, chordAt: (b) => chordAt(BJ, bar + Math.floor(b / 4), b % 4), lo: sx ? 60 : 67, hi: sx ? 79 : 86, start: this.mel, density: sx ? 0.32 : 0.45, restEnd: 2 });
        const last = this.melody(notes, t, this.swing, (m, time, dur, vel) => {
          if (sx) sax(e, this.horn, m, time, dur, vel);
          else note(e, this.piano, 'piano', m, time, { gain: 0.6 * vel, dur, rel: 0.3 });
        });
        if (last !== null) this.mel = last;
      }
    }
  }
}

// ───────────── POKER ROOM ─────────────

const POKER: Form = form(['Amadd9', 'Amadd9', 'Dm7', 'Dm7', 'Fmaj7', 'E7alt', 'Amadd9', 'E7sus E7alt']);

class Poker extends Bars {
  private low: Ch;
  private gtr: Ch;
  private kit: Ch;
  private hi: Ch;
  private voice: number[] | null = null;
  private mel = 66;
  private readonly swing = 0.56;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 72);
    this.low = new Ch(env, { name: 'low', gain: 0.66, pan: -0.1, verb: 0.2, lp: 2400 });
    this.gtr = new Ch(env, { name: 'gtr', gain: 1.33, pan: 0.22, verb: 0.28, lp: 3800 });
    this.kit = new Ch(env, { name: 'kit', gain: 1.55, pan: 0.05, verb: 0.18 });
    this.hi = new Ch(env, { name: 'hi', gain: 0.22, verb: 0.6 });
  }

  get beatSec(): number {
    return this.beat;
  }

  protected compose(bar: number, t: number): void {
    const e = this.env;
    const r = this.r;
    const i = bar % POKER.length;
    const cs = POKER[i]!;
    // 低いピアノの刻み（心臓の音のような 1・2 拍目の裏・4 拍目）
    cs.forEach((c, k) => {
      const off = k * (4 / cs.length);
      const root = fold(c.root + 36, 33, 44);
      const fifth = c.q === '7alt' ? root + 10 : root + 7;
      note(e, this.low, 'piano', root, this.at(t, off, 0.5, 0.004), { gain: 0.62, dur: this.beat * 1.4, rel: 0.4 });
      note(e, this.low, 'piano', root + 12, this.at(t, off, 0.5, 0.004), { gain: 0.3, dur: this.beat * 1.4, rel: 0.4 });
      if (cs.length === 1 || k === 1) {
        note(e, this.low, 'piano', fifth, this.at(t, off + 1.5, 0.5, 0.004), { gain: 0.42, dur: this.beat, rel: 0.3 });
        if (chance(r, 0.6)) note(e, this.low, 'piano', root + 12, this.at(t, 3, 0.5, 0.004), { gain: 0.34, dur: this.beat * 0.9, rel: 0.3 });
      }
    });
    // ギター: まばらな和音と、2 小節ごとの短い句
    if (chance(r, 0.6)) {
      const c = cs[cs.length - 1]!;
      this.voice = voicing(c, 62, this.voice);
      chordNotes(e, this.gtr, 'guitar', this.voice.slice(0, 3), this.at(t, pick(r, [1.5, 2.5, 3.5]), this.swing), { gain: 0.42, dur: this.beat * 1.5, rel: 0.3, spread: 0.025 });
    }
    if (i % 2 === 1 && chance(r, 0.5)) {
      const notes = phrase(r, { bars: 1, chordAt: (b) => chordAt(POKER, bar, Math.min(3, b)), lo: 57, hi: 76, start: this.mel, density: 0.55, restEnd: 0.5 });
      const last = this.melody(notes, t, this.swing, (m, time, dur, vel) => note(e, this.gtr, 'guitar', m, time, { gain: 0.55 * vel, dur: dur + 0.15, rel: 0.2 }));
      if (last !== null) this.mel = last;
    }
    // ドラム: 静かなライド、4 拍目のリム、ハイハットのペダル、ときどき低いタム
    for (let k = 0; k < 4; k++) drum(e, this.kit, 'ride', this.at(t, k, this.swing), k % 2 ? 0.26 : 0.2, 0.9);
    for (const k of [1.5, 3.5]) if (chance(r, 0.45)) drum(e, this.kit, 'ride', this.at(t, k, this.swing), 0.13, 0.9);
    if (chance(r, 0.85)) drum(e, this.kit, 'rim', this.at(t, 3, this.swing), 0.24);
    for (const k of [1, 3]) drum(e, this.kit, 'hatPedal', this.at(t, k, this.swing), 0.18);
    if (chance(r, 0.08)) drum(e, this.kit, 'tomLow', this.at(t, 3.5, this.swing), 0.3);
    // 緊張の高い音（8 小節ごと）
    if (i === 4) pad(e, this.hi, [76], t, this.barSec * 3, { type: 'triangle', gain: 0.1, cutoff: 1800, attack: 3, release: 3, detune: 4 });
  }
}

// ───────────── MAHJONG ROOM ─────────────

/** D の陰旋法（D E♭ G A C）と都節（D E♭ G A B♭） */
const IN = [2, 3, 7, 9, 0];
const MIYAKO = [2, 3, 7, 9, 10];

function scaleIn(pcs: number[], lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) if (pcs.includes(m % 12)) out.push(m);
  return out;
}

class Mahjong extends Bars {
  private koto: Ch;
  private fl: Ch;
  private padCh: Ch;
  private low: Ch;
  private glass: Ch;
  private sect: 'A' | 'B' = 'A';

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 66);
    this.koto = new Ch(env, { name: 'koto', gain: 1.7, pan: -0.12, verb: 0.42 });
    this.fl = new Ch(env, { name: 'fl', gain: 0.43, pan: 0.2, verb: 0.55, lp: 3200 });
    this.padCh = new Ch(env, { name: 'padCh', gain: 0.24, verb: 0.4 });
    this.low = new Ch(env, { name: 'low', gain: 0.27, verb: 0.05 });
    const dl = makeDelay(env, this.beat * 0.75, 0.42, 2200, 0.55);
    this.glass = new Ch(env, { name: 'glass', gain: 0.39, pan: 0.3, verb: 0.5, delay: { node: dl, send: 0.6 } });
  }

  protected compose(bar: number, t: number): void {
    const e = this.env;
    const r = this.r;
    const i = bar % 8;
    if (i % 4 === 0) {
      this.sect = i === 0 ? 'A' : chance(r, 0.6) ? 'B' : 'A';
      const v = this.sect === 'A' ? [38, 45, 50, 55, 60] : [34, 46, 50, 55, 63];
      // 低い音は 1 オクターブ上で、4 小節の前半だけふくらんで消える（鳴り続けると「ゴー」という雑音に聞こえる。オーナーの指摘 2026-12-03）
      drone(e, this.low, v[0]! + 12, t, this.barSec * 2, 0.09);
      pad(e, this.padCh, v.slice(1), t, this.barSec * 4, { type: 'triangle', gain: 0.17, cutoff: 950, attack: 3, release: 3.5, detune: 5 });
      // 尺八風の笛（たまに、長い音を 2〜3 つ）
      if (!e.lowLoad && chance(r, 0.28)) {
        const sc = scaleIn(this.sect === 'A' ? IN : MIYAKO, 62, 76);
        let b = pick(r, [0.5, 1, 2]);
        let p = pick(r, sc);
        for (let k = 0, n = pick(r, [2, 3]); k < n; k++) {
          const dur = pick(r, [2, 2.5, 3]);
          flute(e, this.fl, p, this.at(t, b, 0.5, 0.02), dur * this.beat, between(r, 0.7, 0.9), k === 0 ? 90 : chance(r, 0.4) ? 60 : 0);
          b += dur + pick(r, [0.5, 1]);
          const j = sc.indexOf(p) + pick(r, [-2, -1, 1]);
          p = sc[Math.max(0, Math.min(sc.length - 1, j))]!;
        }
      }
    }
    // 琴の型（1 小節に 1 つ。ばらす・押し手・さらりん・オクターブ）
    if (chance(r, 0.68)) {
      const sc = scaleIn(this.sect === 'A' ? IN : MIYAKO, 57, 86);
      const start = pick(r, [0, 0.5, 1, 2]);
      const kind = pick(r, ['arp', 'arp', 'oshi', 'sararin', 'octave']);
      if (kind === 'arp') {
        let j = Math.floor(between(r, 3, sc.length - 6));
        const n = pick(r, [3, 4, 5]);
        const step = pick(r, [0.25, 0.5]);
        for (let k = 0; k < n; k++) {
          note(e, this.koto, 'koto', sc[j]!, this.at(t, start + k * step, 0.5, 0.008), { gain: between(r, 0.4, 0.55) });
          j = Math.min(sc.length - 1, j + pick(r, [1, 1, 2]));
        }
      } else if (kind === 'oshi') {
        const j = Math.floor(between(r, 4, sc.length - 3));
        const a = sc[j]!;
        const b2 = sc[j - 1]!;
        note(e, this.koto, 'koto', a, this.at(t, start, 0.5, 0.008), { gain: 0.55, bendFrom: -(a - b2) * 100, bendTime: 0.18 });
        note(e, this.koto, 'koto', b2, this.at(t, start + 1, 0.5, 0.008), { gain: 0.42 });
      } else if (kind === 'sararin') {
        const j0 = Math.floor(between(r, 0, 4));
        for (let k = 0; k < 7; k++) note(e, this.koto, 'koto', sc[Math.min(sc.length - 1, j0 + k)]!, this.at(t, start, 0.5, 0) + k * 0.055, { gain: 0.3 + k * 0.03 });
      } else {
        const m = pick(r, sc.filter((x) => x < 74));
        chordNotes(e, this.koto, 'koto', [m, m + 12], this.at(t, start, 0.5, 0.008), { gain: 0.48, spread: 0.035 });
      }
    }
    // 現代的な電子の音: やまびこの付いた小さなベル
    if (chance(r, 0.32)) note(e, this.glass, 'bell', pick(r, scaleIn(this.sect === 'A' ? IN : MIYAKO, 79, 91)), this.at(t, pick(r, [1.5, 2.5, 3]), 0.5, 0.01), { gain: 0.32 });
  }
}

// ───────────── SLOT FLOOR ─────────────

const SLOT: Form = form(['Fm7', 'Fm7', 'Dbmaj7', 'Dbmaj7', 'Bbm7', 'Bbm7', 'C7sus', 'C7b9']);
const BASS_LOW: [number, number, number][] = [
  // [16 分の位置, 長さ(16 分), 根音からの高さ]
  [0, 2, 0],
  [3, 1, 0],
  [6, 2, 12],
  [8, 2, 0],
  [11, 1, 7],
  [14, 2, 0],
];

class Slot extends Bars {
  private bass: Ch;
  private kit: Ch;
  private hats: Ch;
  private arp: Ch;
  private padCh: Ch;
  private lead: Ch;
  private voice: number[] | null = null;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 112);
    const dl = makeDelay(env, this.beat * 0.75, 0.38, 2600, 0.5);
    this.bass = new Ch(env, { name: 'bass', gain: 0.9, verb: 0.03 });
    this.kit = new Ch(env, { name: 'kit', gain: 0.56, verb: 0.08 });
    this.hats = new Ch(env, { name: 'hats', gain: 2.2, pan: 0.15, verb: 0.1 });
    this.arp = new Ch(env, { name: 'arp', gain: 1.64, pan: -0.15, verb: 0.2, delay: { node: dl, send: 0.45 } });
    this.padCh = new Ch(env, { name: 'padCh', gain: 0.32, verb: 0.35 });
    this.lead = new Ch(env, { name: 'lead', gain: 2.2, pan: 0.2, verb: 0.3, delay: { node: dl, send: 0.6 } });
  }

  protected compose(bar: number, t: number): void {
    const e = this.env;
    const r = this.r;
    const s16 = this.beat / 4;
    const en = this.energy;
    const i = bar % SLOT.length;
    const c = SLOT[i]![0]!;
    const at16 = (k: number, h = 0.002) => t + k * s16 + (r() - 0.5) * 2 * h;
    // パッド（2 小節ごと。盛り上げると明るく開く）
    if (i % 2 === 0) {
      this.voice = voicing(c, 60, this.voice);
      pad(e, this.padCh, this.voice, t, this.barSec * 2, { gain: 0.13 + en * 0.02, cutoff: en ? 1400 : 560, attack: 0.8, release: 1.6, detune: 9 });
    }
    // シンセベース
    const root = fold(c.root + 24, 29, 40);
    if (en === 0) for (const [k, d, iv] of BASS_LOW) synthBass(e, this.bass, root + iv, at16(k), d * s16 * 0.9, k % 8 === 0 ? 1 : 0.8, 0.15);
    else for (let k = 0; k < 16; k += 2) synthBass(e, this.bass, root + (k % 4 === 2 ? 12 : 0), at16(k), s16 * 1.6, k % 4 === 0 ? 1 : 0.85, 0.35 + en * 0.15);
    // リズム
    const kicks = en === 0 ? [0, 7, 8] : [0, 4, 8, 12];
    for (const k of kicks) drum(e, this.kit, 'kickE', at16(k, 0), k === 7 ? 0.4 : 0.62);
    for (const k of en === 0 ? [8] : [4, 12]) drum(e, this.kit, 'clap', at16(k), 0.42);
    if (en === 0) for (const k of [2, 6, 10, 14]) drum(e, this.hats, 'hatC', at16(k), 0.32);
    else
      for (let k = 0; k < 16; k++) {
        if (en >= 2 && k % 4 === 2) drum(e, this.hats, 'hatO', at16(k), 0.18);
        else drum(e, this.hats, 'hatC', at16(k), k % 2 ? 0.34 : 0.18);
      }
    // 機械の小さな刻み
    for (let k = 0; k < 16; k++) if (chance(r, en ? 0.45 : 0.28)) drum(e, this.hats, 'tick', at16(k, 0.001), between(r, 0.12, 0.3));
    // 粒のアルペジオ（ふだんは 8 分で暗く、盛り上げると 16 分で明るく）
    const tones = this.voice ?? voicing(c, 60, null);
    const seq = [...tones, ...tones.slice(1, -1).reverse()];
    const step = en ? 1 : 2;
    for (let k = 0, j = 0; k < 16; k += step, j++) {
      let m = seq[j % seq.length]! + 12;
      if (en >= 2 && j % 4 === 3) m += 12;
      pluck(e, this.arp, m, at16(k), en ? 0.62 : 0.55, en ? 0.45 + en * 0.15 : 0.15);
    }
    // 盛り上げたときの短い旋律（2 小節ごと。BIG は毎回、REG は半分）
    if (en > 0 && i % 2 === 0 && (en >= 2 || chance(r, 0.5))) {
      const ct = chordTones(c, 72, 86);
      const pos = pick(r, [
        [0, 3, 6],
        [0, 2, 4, 7],
        [2, 4, 6, 10],
      ]);
      for (const k of pos) pluck(e, this.lead, pick(r, ct), at16(k), 0.9, 0.85, 'sawtooth');
    }
  }
}

// ───────────── GRAND CASINO（統合カジノ G4・オーナーの判断 2026-12-11「弦＋ジャズ」） ─────────────
//
// 弦楽合奏とジャズのピアノトリオ・サックス。ゆったりした映画のような 72 BPM・E♭。32 小節（A A B A）:
// A はサックスかピアノが旋律、B は弦が旋律を受け、最後の A は弦の対旋律が重なって大きくなる。はじめの 2 小節はピアノと弦だけの前奏

const GRAND: Form = form([
  // A1
  'Ebmaj7', 'Cm7', 'Fm7', 'Bb7sus Bb7', 'Gm7', 'C7b9', 'Fm7', 'Bb7',
  // A2
  'Ebmaj7', 'Ab7', 'Gm7', 'C7b9', 'Fm7', 'Bb7', 'Ebmaj7 Cm7', 'Fm7 Bb7',
  // B
  'Abmaj7', 'Abm7 Db7', 'Ebmaj7', 'Cm7', 'Fm7', 'Bb7', 'Gm7 C7b9', 'Fm7 Bb7alt',
  // A3
  'Ebmaj7', 'Cm7', 'Fm7', 'Bb7sus Bb7', 'Gm7', 'C7b9', 'Fm7 Bb7', 'Ebmaj7 Bb7sus',
]);

class Grand extends Bars {
  private str: Ch;
  private strHi: Ch;
  private piano: Ch;
  private bass: Ch;
  private horn: Ch;
  private kit: Ch;
  private pb = 39;
  private cv: number[] | null = null;
  private pv: number[] | null = null;
  private mel = 70;
  private hi = 79;
  private readonly swing = 0.58;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 72);
    // 弦: 和音（中音域）と、旋律・対旋律（高音。オクターブで重ねる）
    this.str = new Ch(env, { name: 'str', gain: 0.34, pan: 0.18, verb: 0.5, lp: 5200, peaks: [[400, 1.2, 1], [2600, 2, 1.4]] });
    this.strHi = new Ch(env, { name: 'strHi', gain: 0.42, pan: -0.22, verb: 0.55, lp: 6400, peaks: [[2800, 2.5, 1.4]] });
    this.piano = new Ch(env, { name: 'piano', gain: 0.7, pan: -0.12, verb: 0.32 });
    this.bass = new Ch(env, { name: 'bass', gain: 0.8, pan: 0.04, verb: 0.08 });
    this.horn = new Ch(env, { name: 'horn', gain: 0.62, pan: 0.1, verb: 0.42, lp: 4000, peaks: [[620, 5, 1.2], [1650, 4, 1.6]] });
    this.kit = new Ch(env, { name: 'kit', gain: 0.8, pan: 0.06, verb: 0.16 });
  }

  get beatSec(): number {
    return this.beat;
  }

  protected compose(bar: number, t: number): void {
    const e = this.env;
    const r = this.r;
    const i = bar % GRAND.length;
    const chorus = Math.floor(bar / GRAND.length);
    const sec = Math.floor(i / 8);
    const cs = GRAND[i]!;
    const next = chordAt(GRAND, bar + 1, 0);
    const intro = chorus === 0 && i < 2;
    const half = (this.barSec / cs.length) * 0.98;
    // 弦の和音（B は明るく高め、最後の A は上にオクターブを足して厚く）
    cs.forEach((c, k) => {
      this.pv = voicing(c, sec === 2 ? 64 : 61, this.pv);
      const notes = sec === 3 && !e.lowLoad ? [...this.pv, this.pv[this.pv.length - 1]! + 12] : this.pv;
      strings(e, this.str, notes, t + k * half, half, { gain: sec === 3 ? 0.2 : intro ? 0.15 : 0.16, attack: k === 0 ? 0.8 : 0.45, release: 1.5, cutoff: sec === 2 ? 3400 : 2600, vib: 7 });
    });
    // 前奏: ピアノがゆっくり和音を下から鳴らす（拍に縛られない）
    if (intro) {
      const v = voicing(cs[0]!, 62, null);
      const notes = [fold(cs[0]!.root + 36, 36, 47), ...v, v[v.length - 1]! + (i === 0 ? 3 : 5)];
      notes.forEach((m, k) => note(e, this.piano, 'piano', m, t + k * 0.21 + r() * 0.03, { gain: between(r, 0.38, 0.5), dur: this.barSec * 1.2, rel: 1.4 }));
      return;
    }
    // ベース: A はツーフィール、B と後半の A はウォーキング
    const walk = sec === 2 || (sec === 3 && chorus % 2 === 1);
    if (walk) {
      const ms = walkBar(r, cs, next, this.pb);
      ms.forEach((m, k) => note(e, this.bass, 'bass', m, this.at(t, k, this.swing), { gain: k % 2 === 0 ? 0.86 : 0.76, dur: this.beat * 0.92, rel: 0.1 }));
      this.pb = ms[3]!;
    } else {
      const root = fold(nearest(cs[0]!.root, this.pb), 31, 48);
      const second = cs.length > 1 ? fold(nearest(cs[1]!.root, root), 31, 48) : chance(r, 0.6) ? fold(root + 7, 31, 48) : fold(nearest(next.root, root) + (chance(r, 0.5) ? 1 : -1), 31, 48);
      note(e, this.bass, 'bass', root, this.at(t, 0, this.swing), { gain: 0.9, dur: this.beat * 1.9, rel: 0.12 });
      note(e, this.bass, 'bass', second, this.at(t, 2, this.swing), { gain: 0.8, dur: this.beat * 1.85, rel: 0.12 });
      this.pb = second;
    }
    // ブラシ（B だけ、ライドを小さく足す）
    for (let k = 0; k < 4; k++) drum(e, this.kit, 'brushSwish', this.at(t, k - 0.12, 0.5, 0.01), 0.36);
    for (const k of [1, 3]) {
      drum(e, this.kit, 'brushTap', this.at(t, k, this.swing), 0.42);
      drum(e, this.kit, 'hatPedal', this.at(t, k, this.swing), 0.18);
    }
    if (sec === 2) for (const [b, g] of [[0, 0.16], [1, 0.2], [1.5, 0.1], [2, 0.16], [3, 0.2], [3.5, 0.1]] as const) drum(e, this.kit, 'ride', this.at(t, b, this.swing), g, 0.9);
    if (chance(r, 0.4)) drum(e, this.kit, 'kickSoft', this.at(t, 0, this.swing), 0.26);
    if (i === 31 || i === 15) drum(e, this.kit, 'brushTap', this.at(t, 3.5, this.swing), 0.3);
    // 旋律: A はサックスかピアノ（コーラスごとに入れ替わる）。B は弦。最後の A はサックスに弦の対旋律
    const saxA = chorus % 2 === 0 ? sec === 0 || sec === 3 : sec === 1 || sec === 3;
    const pianoLead = sec !== 2 && !saxA;
    this.cv = comp(this, e, this.piano, 'piano', cs, t, this.swing, 60, this.cv, pianoLead ? 0.3 : 0.4, pianoLead ? 0.3 : 0.15);
    if (i % 4 === 0) {
      const ca = (b: number) => chordAt(GRAND, bar + Math.floor(b / 4), b % 4);
      if (sec === 2) {
        // 弦の旋律（4 小節ずつ。長い音でうたう。オクターブ下を重ねる）
        const notes = phrase(r, { bars: 4, chordAt: ca, lo: 67, hi: 86, start: this.hi, density: 0.08, restEnd: 1 });
        const last = this.melody(notes, t, 0.5, (m, time, dur, vel) => strings(e, this.strHi, [m, m - 12], time, Math.max(dur, this.beat * 0.9), { gain: 0.22 * vel, attack: 0.18, release: 0.9, cutoff: 4200, vib: 9 }));
        if (last !== null) this.hi = last;
      } else if (saxA || chance(r, 0.85)) {
        const sx = saxA;
        const notes = phrase(r, { bars: 4, chordAt: ca, lo: sx ? 60 : 67, hi: sx ? 79 : 86, start: this.mel, density: sx ? 0.22 : 0.3, restEnd: 2 });
        const last = this.melody(notes, t, this.swing, (m, time, dur, vel) => {
          if (sx) sax(e, this.horn, m, time, dur, vel);
          else note(e, this.piano, 'piano', m, time, { gain: 0.6 * vel, dur, rel: 0.4 });
        });
        if (last !== null) this.mel = last;
      }
      // 最後の A: 弦の対旋律（2 分音符くらいのゆっくりした線）
      if (sec === 3) {
        const notes = phrase(r, { bars: 4, chordAt: ca, lo: 74, hi: 89, start: this.hi, density: 0, restEnd: 1 }).filter((n) => n.dur >= 1 || chance(r, 0.4));
        const last = this.melody(notes, t, 0.5, (m, time, dur, vel) => strings(e, this.strHi, [m], time, Math.max(dur, this.beat * 1.5), { gain: 0.15 * vel, attack: 0.35, release: 1.2, cutoff: 4600, vib: 8 }));
        if (last !== null) this.hi = last;
      }
    }
    // 最後の A へ入る前（B の終わりの 4 拍目）: ピアノが次の和音を下から上へ駆け上がる（ハープのように）
    if (i === 23) {
      const tones = chordTones(next, 58, 86);
      tones.forEach((m, k) => note(e, this.piano, 'piano', m, t + this.beat * 3 + (k * this.beat) / tones.length, { gain: 0.22 + k * 0.012, dur: this.beat * 2, rel: 0.8 }));
    }
  }
}

// ───────────── ROULETTE TANGO（統合カジノ G5・オーナーの判断 2026-12-11「ルーレット専用の新曲・タンゴ風」） ─────────────
//
// 弦のスタッカート・ピアノ・バンドネオン風の旋律・コントラバス。少し速めの 126 BPM・D マイナー。32 小節（A A B A）:
// A はバンドネオンが旋律、弦とピアノが 4 つ刻み（マルカート）か 3-3-2（シンコパ）。B は F へ寄ってバイオリンがうたい、ピアノが分散和音。
// 最後の A はバンドネオンをオクターブで重ね、弦の対旋律が入る。はじめの 2 小節は弦とベースの刻みだけの前奏。
// 玉が回る間（setEnergy 1）は次の小節から、8 分の刻み・バンドネオンの速い走句・チチャーラで盛り上げ、小節ごとに少しずつ高くなる。
// 玉が止まったら（0 に戻ったら）次の小節で「チャン・チャン」（属和音 → 主和音）と決め、次の 8 小節の区切りからふだんの形に戻る

const TANGO: Form = form([
  // A1
  'Dm', 'Dm', 'Bbmaj7', 'A7b9', 'Gm6', 'Dm', 'Em7b5 A7b9', 'Dm',
  // A2
  'Dm', 'D7b9', 'Gm6', 'Gm6', 'C7', 'Fmaj7', 'Em7b5', 'A7b9',
  // B
  'Bbmaj7', 'C7', 'Fmaj7', 'Dm', 'Gm6', 'Em7b5', 'A7b9', 'A7b9',
  // A3
  'Dm', 'Dm', 'Bbmaj7', 'A7b9', 'Gm6', 'Dm', 'Em7b5 A7b9', 'Dm A7b9',
]);
/** 玉が回る間の和音（主和音と属和音を行き来して緊張を高める） */
const TANGO_SPIN: Form = form(['Dm', 'Dm', 'A7b9', 'A7b9', 'Gm6', 'Gm6', 'A7b9', 'A7b9']);
const TANGO_V = chord('A7b9');
const TANGO_I = chord('Dm');

class Tango extends Bars {
  private str: Ch;
  private strHi: Ch;
  private piano: Ch;
  private bass: Ch;
  private band: Ch;
  private kit: Ch;
  /** 曲の形の中の小節（玉が回る間は止まる） */
  private pos = 0;
  /** 盛り上げてから何小節目 */
  private spinBar = 0;
  private was = 0;
  private sv: number[] | null = null;
  private pv: number[] | null = null;
  private mel = 69;
  private hi = 81;
  private run = 70;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 126);
    this.str = new Ch(env, { name: 'str', gain: 0.36, pan: 0.16, verb: 0.3, lp: 6400, peaks: [[450, 1.5, 1], [2800, 2, 1.4]] });
    this.strHi = new Ch(env, { name: 'strHi', gain: 0.42, pan: -0.22, verb: 0.48, lp: 6400, peaks: [[2800, 2.5, 1.4]] });
    this.piano = new Ch(env, { name: 'piano', gain: 0.7, pan: -0.14, verb: 0.26 });
    this.bass = new Ch(env, { name: 'bass', gain: 0.85, pan: 0.03, verb: 0.06 });
    this.band = new Ch(env, { name: 'band', gain: 0.9, pan: 0.06, verb: 0.26, lp: 6800, peaks: [[950, 4, 1.3], [2400, 3.5, 1.6]] });
    this.kit = new Ch(env, { name: 'kit', gain: 0.7, pan: -0.04, verb: 0.12 });
  }

  protected compose(_bar: number, t: number): void {
    if (this.energy > 0) {
      this.spin(t, this.spinBar++);
      this.was = this.energy;
      return;
    }
    if (this.was > 0) {
      this.was = 0;
      this.spinBar = 0;
      this.chanChan(t);
      // 次の 8 小節の区切りから続ける（旋律の句の途中から始めない）
      this.pos = (Math.floor(this.pos / 8) + 1) * 8;
      return;
    }
    this.normal(t);
    this.pos++;
  }

  /** 弦のスタッカート（短く弾く和音。強い拍は弓が弦をかむ音も足す） */
  private stab(ms: number[], time: number, vel: number, len = 0.11): void {
    stacc(this.env, this.str, ms, time, len, vel);
    if (vel > 0.85) drum(this.env, this.str, 'brushTap', time, 0.06 * vel, 0.05);
  }

  /** コントラバス（drag: 1 拍目へ下から引きずって入るアラストレ） */
  private bassNote(m: number, time: number, gain: number, dur: number, drag = false): void {
    note(this.env, this.bass, 'bass', m, Math.max(0, time - (drag ? 0.06 : 0)), drag ? { gain, dur: dur + 0.06, rel: 0.08, bendFrom: -300, bendTime: 0.08 } : { gain, dur, rel: 0.08 });
  }

  /** ピアノの左手のオクターブ */
  private lh(root: number, time: number, gain: number, dur: number): void {
    const m = fold(root + 36, 36, 47);
    note(this.env, this.piano, 'piano', m, time, { gain, dur, rel: 0.15 });
    note(this.env, this.piano, 'piano', m + 12, time + 0.004, { gain: gain * 0.75, dur, rel: 0.15 });
  }

  private normal(t: number): void {
    const e = this.env;
    const r = this.r;
    const i = this.pos % TANGO.length;
    const chorus = Math.floor(this.pos / TANGO.length);
    const sec = Math.floor(i / 8);
    const cs = TANGO[i]!;
    const next = chordAt(TANGO, i + 1, 0);
    const intro = this.pos < 2;
    const lyrical = sec === 2;
    const beat = this.beat;
    const per = 4 / cs.length;
    const chordOf = (b: number) => cs[Math.min(cs.length - 1, Math.floor(b / per))]!;
    const at = (b: number) => this.at(t, b, 0.5, 0.004);
    // 刻みの形: マルカート（4 つ）か 3-3-2（シンコパ）。A2 の後半・各 A の 7 小節目、2 回目からはときどき
    const sync = !lyrical && !intro && ((sec === 1 && i % 8 >= 4) || i % 8 === 6 || (chorus > 0 && chance(r, 0.25)));
    const hits: [number, number][] = sync
      ? [[0, 1], [1.5, 0.92], [3, 0.95]]
      : [[0, 1], [1, 0.6], [2, 0.88], [3, 0.6]];
    // 弦: A は刻み、B は伸ばした和音
    if (!lyrical) {
      for (const [b, v] of hits) {
        this.sv = voicing(chordOf(b), sec === 3 ? 64 : 62, this.sv);
        this.stab(this.sv, at(b), v * (intro ? 0.85 : 1));
      }
    } else {
      cs.forEach((c, k) => {
        this.sv = voicing(c, 64, this.sv);
        strings(e, this.str, this.sv, t + k * per * beat, per * beat * 0.98, { gain: 0.15, attack: k === 0 ? 0.4 : 0.25, release: 1.1, cutoff: 3000, vib: 7 });
      });
    }
    // コントラバス: 1 拍目はアラストレで入り、3 拍目は 5 度。3-3-2 のときはその形。B は 2 つ伸ばす
    const root0 = fold(chordOf(0).root + 36, 33, 45);
    const fifth = (c: Chord, near: number) => fold(nearest((c.root + 7) % 12, near), 33, 45);
    if (sync) {
      this.bassNote(root0, at(0), 0.95, beat * 0.9, true);
      this.bassNote(root0, at(1.5), 0.8, beat * 0.9);
      this.bassNote(fifth(chordOf(3), root0), at(3), 0.85, beat * 0.7);
    } else {
      const c2 = chordOf(2);
      const m2 = c2 === chordOf(0) ? fifth(c2, root0) : fold(nearest(c2.root, root0), 33, 45);
      this.bassNote(root0, at(0), 0.95, lyrical ? beat * 1.8 : beat * 0.6, !lyrical && !intro && chance(r, 0.7));
      this.bassNote(m2, at(2), 0.82, lyrical ? beat * 1.8 : beat * 0.6);
      // 次の根音へ半音で寄る（ときどき）
      if (!lyrical && !intro && chance(r, 0.35)) this.bassNote(fold(nearest(next.root, m2) - 1, 33, 45), at(3.5), 0.6, beat * 0.4);
    }
    if (intro) return;
    // ピアノ: A は左手のオクターブ（1・3 拍目か 3-3-2）と右手の短い和音（2・4 拍目）。B は 8 分の分散和音
    if (lyrical) {
      // 和音が変わったら、その和音の低い根音から上がって下がる
      let cur: Chord | null = null;
      let seq: number[] = [];
      let j = 0;
      for (let k = 0; k < 8; k++) {
        const c = chordOf(k * 0.5);
        if (c !== cur) {
          cur = c;
          const tones = voicing(c, 62, null);
          seq = [fold(c.root + 48, 48, 59), ...tones, tones[tones.length - 1]! + 12, ...tones.slice(1).reverse()];
          j = 0;
        }
        note(e, this.piano, 'piano', seq[j++ % seq.length]!, at(k * 0.5), { gain: between(r, 0.2, 0.27), dur: beat * 0.95, rel: 0.5 });
      }
      this.lh(cs[0]!.root, at(0), 0.3, this.barSec * 0.9);
    } else {
      for (const b of sync ? [0, 1.5, 3] : [0, 2]) this.lh(chordOf(b).root, at(b), 0.4, beat * 0.5);
      if (!sync)
        for (const b of [1, 3]) {
          this.pv = voicing(chordOf(b), 65, this.pv);
          this.pv.forEach((m, k) => note(e, this.piano, 'piano', m, at(b) + k * 0.003, { gain: 0.19, dur: 0.15, rel: 0.1 }));
        }
    }
    // 胴を叩く音（句の頭）。最後の A の後半はチチャーラも
    if (!lyrical && i % 4 === 0) drum(e, this.kit, 'rim', at(0), 0.12);
    if (sec === 3 && i % 8 >= 4) for (const b of [1, 3]) drum(e, this.kit, 'scrape', at(b), 0.18);
    // 旋律（4 小節ずつ）
    if (i % 4 === 0) {
      const ca = (b: number) => chordAt(TANGO, i + Math.floor(b / 4), b % 4);
      if (lyrical) {
        // B: バイオリンがうたう（オクターブ下を重ねる）
        const notes = tangoPhrase(r, { bars: 4, chordAt: ca, lo: 69, hi: 88, start: this.hi });
        const last = this.melody(notes, t, 0.5, (m, time, dur, vel) => strings(e, this.strHi, [m, m - 12], time, Math.max(dur, beat * 0.9), { gain: 0.22 * vel, attack: 0.12, release: 0.8, cutoff: 4400, vib: 10 }));
        if (last !== null) this.hi = last;
      } else {
        const oct = sec === 3 && !e.lowLoad;
        const notes = tangoPhrase(r, { bars: 4, chordAt: ca, lo: 62, hi: 84, start: this.mel });
        const last = this.melody(notes, t, 0.5, (m, time, dur, vel) => bandoneon(e, this.band, m, time, dur * 0.92, vel, { oct }));
        if (last !== null) this.mel = last;
        // 最後の A: 弦の対旋律（長い音だけ）
        if (sec === 3) {
          const cn = tangoPhrase(r, { bars: 4, chordAt: ca, lo: 74, hi: 89, start: this.hi }).filter((n) => n.dur >= 1.5 || chance(r, 0.25));
          const lc = this.melody(cn, t, 0.5, (m, time, dur, vel) => strings(e, this.strHi, [m], time, Math.max(dur, beat * 1.5), { gain: 0.14 * vel, attack: 0.3, release: 1, cutoff: 4600, vib: 8 }));
          if (lc !== null) this.hi = lc;
        }
      }
    }
    // B の句の終わり: バンドネオンの合いの手（8 分で下りる）
    if (lyrical && i % 4 === 3) {
      const c = cs[cs.length - 1]!;
      const sc = scaleNotes(c, 62, 84).filter((x) => x <= this.mel + 5);
      const from = sc.length - 1;
      for (let k = 0; k < 4 && from - k >= 0; k++) bandoneon(e, this.band, sc[from - k]!, at(2 + k * 0.5), beat * 0.45, 0.62 - k * 0.04);
    }
  }

  /** 玉が回る間: 8 分の刻み（3-3-2 に強勢）・バンドネオンの速い走句・ベースとピアノの 3-3-2・チチャーラ。小節ごとに少しずつ高く */
  private spin(t: number, k: number): void {
    const e = this.env;
    const r = this.r;
    const c = TANGO_SPIN[k % TANGO_SPIN.length]![0]!;
    const s8 = this.beat / 2;
    const s16 = this.beat / 4;
    const lift = Math.min(k, 5);
    const j8 = (j: number) => Math.max(0, t + j * s8 + (r() - 0.5) * 0.006);
    // 弦: 8 分で 8 つ（3-3-2 の頭を強く）
    this.sv = voicing(c, 62 + lift, this.sv);
    for (let j = 0; j < 8; j++) {
      const acc = j === 0 || j === 3 || j === 6;
      this.stab(this.sv, j8(j), acc ? 1.05 : 0.52, 0.09);
    }
    // 高い弦: 伸ばす音が小節ごとに上がる（緊張を高める）
    const top = chordTones(c, 72 + lift * 2, 93);
    const hm = top[0] ?? 81;
    strings(e, this.strHi, [hm, hm - 12], t, this.barSec * 0.98, { gain: 0.11 + lift * 0.012, attack: 0.25, release: 0.4, cutoff: 4800, vib: 9 });
    // ベース・ピアノの左手: 3-3-2
    const root = fold(c.root + 36, 33, 45);
    const fifth = fold(nearest((c.root + 7) % 12, root), 33, 45);
    ([[0, root, 1], [3, root, 0.85], [6, fifth, 0.9]] as const).forEach(([j, m, g]) => {
      this.bassNote(m, j8(j), g, s8 * 2.4, j === 0);
      this.lh(m, j8(j), 0.42 * g, s8 * 1.6);
    });
    // バンドネオン: 偶数小節は 16 分の走句（分散和音か音階を上下に）、奇数小節は 3-3-2 で和音を押してから最後の拍で駆け上がる
    const lo = 62 + lift;
    const hi = 86 + lift;
    if (k % 2 === 0) {
      const pool = chance(r, 0.5) ? chordTones(c, lo, hi) : scaleNotes(c, lo, hi);
      let idx = pool.reduce((best, x, n) => (Math.abs(x - this.run) < Math.abs(pool[best]! - this.run) ? n : best), 0);
      let d = idx >= pool.length - 2 ? -1 : 1;
      const step = e.lowLoad ? 2 : 1;
      for (let j = 0; j < 16; j += step) {
        const m = pool[idx]!;
        bandoneon(e, this.band, m, Math.max(0, t + j * s16 + (r() - 0.5) * 0.004), s16 * step * 0.6, j % 4 === 0 ? 0.95 : 0.72, { bright: 0.9 });
        this.run = m;
        if (idx + d < 0 || idx + d >= pool.length) d = -d;
        idx += d;
      }
    } else {
      const ct = chordTones(c, lo + 2, hi);
      const pair = ct.slice(-3, -1).length === 2 ? ct.slice(-3, -1) : ct.slice(-2);
      for (const j of [0, 3]) for (const m of pair) bandoneon(e, this.band, m, j8(j), s8 * 2.2, 0.9, { oct: !e.lowLoad });
      const up = scaleNotes(c, pair[0]! - 7, pair[0]!).slice(-4);
      up.forEach((m, n) => bandoneon(e, this.band, m, t + this.beat * 3 + n * s16, s16 * 0.6, 0.7 + n * 0.06, { bright: 0.9 }));
      if (up.length) this.run = up[up.length - 1]!;
    }
    // チチャーラ（2・4 拍目）と、1 拍目に胴を叩く音。回り始めは低い一撃
    for (const b of [1, 3]) drum(e, this.kit, 'scrape', t + b * this.beat, 0.3 + lift * 0.02);
    drum(e, this.kit, 'rim', t, 0.18);
    if (k === 0) drum(e, this.kit, 'tomLow', t, 0.32);
  }

  /** 玉が止まったあとの「チャン・チャン」（属和音 → 主和音を短く強く。あとの 2 拍は休む） */
  private chanChan(t: number): void {
    const e = this.env;
    ([[0, TANGO_V, 0.9], [1, TANGO_I, 1.1]] as const).forEach(([b, c, v]) => {
      const time = t + b * this.beat;
      this.sv = voicing(c, 64, this.sv);
      this.stab([...this.sv, this.sv[this.sv.length - 1]! + 12], time, v, 0.16);
      this.lh(c.root, time, 0.5 * v, 0.3);
      this.pv = voicing(c, 66, this.pv);
      this.pv.forEach((m) => note(e, this.piano, 'piano', m, time, { gain: 0.24 * v, dur: 0.25, rel: 0.12 }));
      this.bassNote(fold(c.root + 36, 33, 45), time, 1.0 * v, 0.3, b === 0);
      const topM = chordTones(c, 70, 82);
      const tm = topM[topM.length - 1] ?? 74;
      bandoneon(e, this.band, tm, time, 0.16, v, { oct: true, bright: 0.8 });
      drum(e, this.kit, b === 0 ? 'rim' : 'tomLow', time, b === 0 ? 0.2 : 0.3);
    });
  }
}

// ───────────── BACCARAT BOSSA（統合カジノ G6・オーナーの判断 2026-12-12「ボサノバ。ナイロンギター・エレピ・ベース・ブラシ」） ─────────────
//
// ナイロン弦のギターの刻み（2 小節で一回りするボサノバの形。4 拍目の裏で次の小節の和音へ食い込む）・ウッドベース（1 拍目と 3 拍目、
// その前の裏拍から入る）・ブラシ（8 分の刷き・クロススティックのクラーベ）。ゆったりした 124 BPM・G。32 小節（A A B A）:
// A はエレピが旋律（付点 8 分のやまびこ）、B はもう 1 本のギターがうたい、エレピは和音をそっと伸ばす。2 回目は旋律の受け持ちを入れ替える。
// はじめの 2 小節はギターだけ（親指の低音つき）の前奏。
// カードを絞る間（setEnergy 1）は次の小節から、D の低音を保ったまま sus4 と ♭9 を行き来し、エレピの分散和音が小節ごとに上がり、
// 時計のような刻みとブラシが強くなる。開いたら（0 に戻ったら）次の小節で主和音をそっと鳴らして落ち着かせ、次の 8 小節の区切りから戻る

const BOSSA: Form = form([
  // A1
  'Gmaj7', 'Gmaj7', 'Cmaj7', 'Cm6', 'Bm7', 'E7b9', 'Am7', 'D7sus D7b9',
  // A2
  'Gmaj7', 'Gmaj7', 'Cmaj7', 'Cm6', 'Bm7', 'Bbm7 Eb7', 'Am7 D7b9', 'Gmaj7',
  // B
  'Em7', 'A7', 'Am7', 'D7', 'Ebmaj7', 'Ab7', 'Am7', 'D7sus D7b9',
  // A3
  'Gmaj7', 'Gmaj7', 'Cmaj7', 'Cm6', 'Bm7', 'Bbm7 Eb7', 'Am7 D7b9', 'Gmaj7 D7b9',
]);
/** 絞る間の和音（D の低音の上で sus4 と ♭9 を行き来する） */
const BOSSA_SQ: Chord[] = [chord('D7sus'), chord('D7b9')];
const BOSSA_I = chord('Gmaj7');
/** ギターの刻み（2 小節で一回り。8 分音符の位置 0〜15）: ボサノバの基本形・1 小節の形を 2 回・クラーベ */
const BOSSA_GTR: number[][] = [
  [0, 2, 3, 5, 7, 9, 10, 12, 14],
  [0, 2, 3, 5, 7, 8, 10, 11, 13, 15],
  [0, 3, 6, 10, 13],
];
/** クロススティック（クラーベ。8 分音符の位置） */
const BOSSA_CLAVE = [0, 3, 6, 10, 13];

class Bossa extends Bars {
  private gtr: Ch;
  private lead: Ch;
  private keys: Ch;
  private pad: Ch;
  private bass: Ch;
  private kit: Ch;
  /** 曲の形の中の小節（絞る間は止まる） */
  private pos = 0;
  /** 絞り始めてから何小節目 */
  private sqBar = 0;
  private was = 0;
  /** 2 小節ぶんのギターの刻み */
  private pat: number[] = BOSSA_GTR[0]!;
  private gv: number[] | null = null;
  private kv: number[] | null = null;
  private pb = 43;
  private mel = 74;
  private hi = 70;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 124);
    // エレピの旋律に付点 8 分のやまびこ（低負荷のときは掛けない）
    const delay = env.lowLoad ? undefined : { node: makeDelay(env, this.beat * 0.75, 0.3, 2400, 0.5), send: 0.22 };
    this.gtr = new Ch(env, { name: 'gtr', gain: 0.6, pan: -0.2, verb: 0.16, lp: 5200, peaks: [[190, 2.5, 1.1]] });
    this.lead = new Ch(env, { name: 'lead', gain: 1.15, pan: 0.24, verb: 0.3, lp: 5600, peaks: [[190, 2, 1.1]] });
    this.keys = new Ch(env, { name: 'keys', gain: 0.78, pan: 0.12, verb: 0.26, lp: 3800, delay });
    this.pad = new Ch(env, { name: 'pad', gain: 0.4, pan: 0.16, verb: 0.34, lp: 2600 });
    this.bass = new Ch(env, { name: 'bass', gain: 0.6, pan: 0.02, verb: 0.06 });
    this.kit = new Ch(env, { name: 'kit', gain: 0.9, pan: 0.06, verb: 0.14 });
  }

  protected compose(_bar: number, t: number): void {
    if (this.energy > 0) {
      this.squeeze(t, this.sqBar++);
      this.was = this.energy;
      return;
    }
    if (this.was > 0) {
      this.was = 0;
      this.sqBar = 0;
      this.settle(t);
      // 次の 8 小節の区切りから続ける（旋律の句の途中から始めない）
      this.pos = (Math.floor(this.pos / 8) + 1) * 8;
      return;
    }
    this.normal(t);
    this.pos++;
  }

  /** 拍 b の時刻（8 分はまっすぐ。人の手のゆらぎは小さく） */
  private bt(t: number, b: number): number {
    return this.at(t, b, 0.5, 0.005);
  }

  /** ギターの和音（指でいっしょに弾く。thumb は親指の低音も足す） */
  private strum(c: Chord, time: number, dur: number, vel: number, center = 60, thumb: number | null = null): void {
    this.gv = voicing(c, center, this.gv);
    chordNotes(this.env, this.gtr, 'nylon', this.gv, time, { gain: 0.3 * vel, dur, rel: 0.12, spread: 0.005 });
    if (thumb !== null) note(this.env, this.gtr, 'nylon', thumb, time, { gain: 0.5 * vel, dur: Math.max(dur, this.beat * 0.9), rel: 0.15 });
  }

  /** 低音の高さ（前の音に近い方。G1〜C3） */
  private low(pc: number, near: number): number {
    return fold(nearest(pc, near), 31, 48);
  }

  /** 5 度（なければ減 5 度）の音名 */
  private fifthPc(c: Chord): number {
    const tones = chordTones(c, 0, 11).map((m) => (m - c.root + 12) % 12);
    return (c.root + (tones.includes(7) ? 7 : 6)) % 12;
  }

  private normal(t: number): void {
    const e = this.env;
    const r = this.r;
    const i = this.pos % BOSSA.length;
    const chorus = Math.floor(this.pos / BOSSA.length);
    const sec = Math.floor(i / 8);
    const cs = BOSSA[i]!;
    const next = chordAt(BOSSA, i + 1, 0);
    const intro = this.pos < 2;
    const beat = this.beat;
    // 拍 b で鳴らす和音（4 拍目の裏は次の小節へ、2 つある小節は 2 拍目の裏から次の和音へ食い込む）
    const chordOf = (b: number) => (b >= 3.5 ? next : cs.length > 1 && b >= 1.5 ? cs[1]! : cs[0]!);
    // ギター: 2 小節で一回りする刻み（前奏は基本形で、親指の低音も弾く）
    if (this.pos % 2 === 0) this.pat = intro ? BOSSA_GTR[0]! : r() < 0.55 ? BOSSA_GTR[0]! : r() < 0.6 ? BOSSA_GTR[1]! : BOSSA_GTR[2]!;
    const half = (this.pos % 2) * 8;
    const hits = this.pat.filter((x) => x >= half && x < half + 8).map((x) => (x - half) / 2);
    // 小節の最後の音は、次の小節の最初の音まで（2 小節目のあとは次の形がまだ決まっていないので小節の終わりまで）
    const after = half === 0 ? (this.pat.find((x) => x >= 8) ?? 16) / 2 : 4;
    hits.forEach((b, k) => {
      const nb = k + 1 < hits.length ? hits[k + 1]! : after;
      const dur = Math.min(nb - b, 1.2) * beat * 0.85;
      this.strum(chordOf(b), this.bt(t, b), dur, b === 0 ? 1 : 0.82, 60);
    });
    if (intro) {
      // 親指: 1 拍目に根音、3 拍目に 5 度（下の弦）
      const c0 = cs[0]!;
      const root = fold(c0.root + 36, 40, 52);
      note(e, this.gtr, 'nylon', root, this.bt(t, 0), { gain: 0.5, dur: beat * 1.8, rel: 0.15 });
      note(e, this.gtr, 'nylon', fold(nearest(this.fifthPc(c0), root - 5), 40, 52), this.bt(t, 2), { gain: 0.44, dur: beat * 1.8, rel: 0.15 });
      if (this.pos === 1) for (let k = 0; k < 4; k++) drum(e, this.kit, 'brushSwish', this.bt(t, k - 0.12), 0.16 + k * 0.04);
      return;
    }
    // ベース: 1 拍目に根音、2 拍目の裏から 3 拍目へ 5 度（和音が 2 つの小節は次の根音）、4 拍目の裏は次の小節の根音へ食い込む（ときどき）
    const root0 = this.low(cs[0]!.root, this.pb);
    const third = cs.length > 1 ? this.low(cs[1]!.root, root0) : this.low(this.fifthPc(cs[0]!), root0);
    note(e, this.bass, 'bass', root0, this.bt(t, 0), { gain: 0.92, dur: beat * 1.35, rel: 0.1 });
    if (chance(r, 0.6)) note(e, this.bass, 'bass', third, this.bt(t, 1.5), { gain: 0.5, dur: beat * 0.4, rel: 0.08 });
    note(e, this.bass, 'bass', third, this.bt(t, 2), { gain: 0.82, dur: beat * 1.35, rel: 0.1 });
    this.pb = third;
    if (chance(r, 0.45)) {
      const ant = this.low(next.root, third);
      note(e, this.bass, 'bass', ant, this.bt(t, 3.5), { gain: 0.5, dur: beat * 0.4, rel: 0.08 });
      this.pb = ant;
    }
    // ブラシ: 8 分の刷き（拍の頭を少し強く）・2 拍ごとの「すー」・クラーベのクロススティック・ベースに合わせたキック・2 と 4 のペダル
    const sw = sec === 2 ? 0.36 : 0.3;
    for (const k of [0, 2]) drum(e, this.kit, 'brushSwish', this.bt(t, k - 0.12), sw);
    for (let j = 0; j < 8; j++) {
      if (e.lowLoad && j % 2 === 1) continue;
      drum(e, this.kit, 'brushTap', this.bt(t, j / 2), j % 2 === 0 ? (j % 4 === 0 ? 0.3 : 0.24) : 0.14);
    }
    for (const x of BOSSA_CLAVE.filter((x) => x >= half && x < half + 8)) drum(e, this.kit, 'rim', this.bt(t, (x - half) / 2), 0.17);
    for (const [b, g] of [[0, 0.2], [1.5, 0.08], [2, 0.16], [3.5, 0.08]] as const) drum(e, this.kit, 'kickSoft', this.bt(t, b), g);
    for (const b of [1, 3]) drum(e, this.kit, 'hatPedal', this.bt(t, b), 0.13);
    if (i % 8 === 7 && chance(r, 0.6)) drum(e, this.kit, 'brushTap', this.bt(t, 3.75), 0.18);
    // 旋律の受け持ち: 1 回目は A をエレピ・B をギター。2 回目は A1 と A3 をギター・A2 と B をエレピ
    const odd = chorus % 2 === 1;
    const gtrLead = odd ? sec === 0 || sec === 3 : sec === 2;
    // エレピが旋律でないときは、和音をそっと伸ばす
    if (gtrLead) {
      cs.forEach((c, k) => {
        this.kv = voicing(c, 66, this.kv);
        const per = 4 / cs.length;
        chordNotes(e, this.pad, 'rhodes', this.kv, this.bt(t, k * per), { gain: 0.26, dur: per * beat * 0.95, rel: 0.5, spread: 0.01 });
      });
    }
    // 旋律（4 小節ずつ。1 回目の A1 は 5 小節目から）
    if (i % 4 === 0 && !(chorus === 0 && i === 0)) {
      const ca = (b: number) => chordAt(BOSSA, i + Math.floor(b / 4), b % 4);
      if (gtrLead) {
        const notes = bossaPhrase(r, { bars: 4, chordAt: ca, lo: 62, hi: 81, start: this.hi });
        const last = this.melody(notes, t, 0.5, (m, time, dur, vel) => note(e, this.lead, 'nylon', m, time, { gain: 0.62 * vel, dur: dur + 0.08, rel: 0.25 }));
        if (last !== null) this.hi = last;
      } else if (chance(r, sec === 3 ? 1 : 0.88)) {
        const oct = sec === 3 && !e.lowLoad;
        const notes = bossaPhrase(r, { bars: 4, chordAt: ca, lo: 67, hi: 86, start: this.mel });
        const last = this.melody(notes, t, 0.5, (m, time, dur, vel) => {
          note(e, this.keys, 'rhodes', m, time, { gain: 0.5 * vel, dur, rel: 0.3 });
          if (oct) note(e, this.keys, 'rhodes', m - 12, time + 0.004, { gain: 0.3 * vel, dur, rel: 0.3 });
        });
        if (last !== null) this.mel = last;
      }
    }
    // B の終わり: エレピが次の和音（G）を上へ分散させて A3 へつなぐ
    if (i === 23) {
      const tones = chordTones(next, 62, 86).slice(0, 7);
      tones.forEach((m, k) => note(e, this.pad, 'rhodes', m, t + beat * 2 + (k * beat * 2) / tones.length, { gain: 0.2 + k * 0.02, dur: beat * 2.5, rel: 0.6 }));
    }
  }

  /** 絞る間: D の低音を保ったまま sus4 と ♭9 を行き来する。エレピの分散和音が小節ごとに上がり、時計の刻みとブラシが強くなる */
  private squeeze(t: number, k: number): void {
    const e = this.env;
    const r = this.r;
    const c = BOSSA_SQ[k % 2]!;
    const lift = Math.min(k, 6);
    const beat = this.beat;
    // ベース: D の保続音（ボサノバの形のまま、裏拍も必ず弾く）
    for (const [b, g, d] of [[0, 0.8, 1.35], [1.5, 0.5, 0.4], [2, 0.7, 1.35], [3.5, 0.52, 0.4]] as const) note(e, this.bass, 'bass', 38, this.bt(t, b), { gain: g, dur: beat * d, rel: 0.08 });
    // ギター: 1 小節の形を毎小節（和音は少しずつ高く）
    const hits = [0, 1, 1.5, 2.5, 3.5];
    hits.forEach((b, j) => this.strum(c, this.bt(t, b), Math.min((hits[j + 1] ?? 4) - b, 1) * beat * 0.8, b === 0 ? 1 : 0.85, 60 + lift));
    // エレピ: 和音の音を 8 分で上へ（小節ごとに始まりが上がる）。最後の音は伸ばす
    const up = chordTones(c, 64 + lift * 2, 96).slice(0, 6);
    up.forEach((m, j) => note(e, this.keys, 'rhodes', m, this.bt(t, j * 0.5), { gain: 0.22 + j * 0.025, dur: j === up.length - 1 ? beat * 1.8 : beat * 0.5, rel: 0.3 }));
    // 高い和音をそっと伸ばす（張りつめた響き）
    this.kv = voicing(c, 74 + lift, this.kv);
    chordNotes(e, this.pad, 'rhodes', this.kv, this.bt(t, 0), { gain: 0.16 + lift * 0.01, dur: this.barSec * 0.95, rel: 0.4, spread: 0.02 });
    // ドラム: 時計のような刻み（毎拍）・16 分を混ぜたブラシ・クラーベ・キック
    for (let b = 0; b < 4; b++) drum(e, this.kit, 'tick', this.bt(t, b), 0.12 + lift * 0.012);
    for (let j = 0; j < 8; j++) drum(e, this.kit, 'brushTap', this.bt(t, j / 2), j % 2 === 0 ? 0.34 : 0.18);
    if (!e.lowLoad) for (const b of [1.75, 3.75]) drum(e, this.kit, 'brushTap', this.bt(t, b), 0.1);
    for (const b of [0, 2]) drum(e, this.kit, 'brushSwish', this.bt(t, b - 0.12), 0.3 + lift * 0.02);
    for (const x of BOSSA_CLAVE.filter((x) => (k % 2 === 0 ? x < 8 : x >= 8))) drum(e, this.kit, 'rim', this.bt(t, (x % 8) / 2), 0.2);
    for (const b of [0, 2]) drum(e, this.kit, 'kickSoft', this.bt(t, b), 0.22);
    if (chance(r, 0.3)) drum(e, this.kit, 'kickSoft', this.bt(t, 3.5), 0.1);
  }

  /** 開いたあと: 主和音（G）をそっと鳴らして落ち着かせる（ギターをゆっくり下から・高いエレピ・低い G）。後半はギターが 8 分で上がって刻みへ戻る */
  private settle(t: number): void {
    const e = this.env;
    const beat = this.beat;
    this.gv = voicing(BOSSA_I, 62, null);
    const notes = [43, 50, ...this.gv, this.gv[this.gv.length - 1]! + 3];
    notes.forEach((m, k) => note(e, this.gtr, 'nylon', m, t + k * 0.045, { gain: 0.3 + (k < 2 ? 0.1 : 0), dur: this.barSec * 0.95, rel: 0.6 }));
    this.kv = voicing(BOSSA_I, 76, null);
    chordNotes(e, this.pad, 'rhodes', this.kv, t + 0.02, { gain: 0.22, dur: this.barSec, rel: 0.8, spread: 0.03 });
    note(e, this.bass, 'bass', 31, t, { gain: 0.9, dur: beat * 3, rel: 0.3 });
    drum(e, this.kit, 'kickSoft', t, 0.3);
    drum(e, this.kit, 'brushSwish', Math.max(0, t - 0.06), 0.34);
    // 3 拍目から: G の 6・9 の音で 8 分で上がる（D E G A → B を伸ばす）。ブラシの「すー」で次の小節へ
    [62, 64, 67, 69, 71].forEach((m, k) => note(e, this.lead, 'nylon', m, this.bt(t, 2 + k * 0.5), { gain: 0.42 + k * 0.03, dur: k === 4 ? beat * 1.5 : beat * 0.5, rel: 0.2 }));
    for (const b of [2, 3]) drum(e, this.kit, 'brushSwish', this.bt(t, b - 0.12), 0.2 + b * 0.04);
    drum(e, this.kit, 'hatPedal', this.bt(t, 3), 0.12);
  }
}

// ───────────── SIC BO SHANGHAI（統合カジノ G7・オーナーの判断 2026-12-15「中華風のモダンな新曲」） ─────────────
//
// 琵琶・揚琴・二胡風の弓の旋律・低いシンセベース・堂鼓（中国の太鼓）とハイハット・梆子（拍子木）。98 BPM・E の羽調（E G A B D の五音音階）。
// 32 小節（A A B A）: A は二胡がうたい、琵琶が和音の音を 16 分のずれた形で弾く。2 回目の A は琵琶が旋律（長い音は輪指のトレモロ）で、
// 揚琴が 8 分の分散和音、二胡は長い音で受ける。B はリズムを半分の速さにして、揚琴の 16 分の分散和音の上で二胡が高くうたう。
// 最後の A は二胡と琵琶がオクターブでそろう。はじめの 2 小節は揚琴と琵琶とベースだけの前奏、次の 2 小節でリズムが入る（1 回目は 5 小節目から旋律）。
// サイコロを振る間（setEnergy 1）は次の半小節から、E の低音の上で 16 分のハイハット・堂鼓の連打・琵琶の輪指・揚琴の速い走句が鳴り、
// 二胡の伸ばした音が半小節ごとに滑って上がる。止まったら（0 に戻ったら）次の半小節で「ジャン！」（堂鼓・鈸・琵琶の掃弦・揚琴が駆け下りる）と決め、
// 次の 8 小節の区切りからふだんの形に戻る。振る時間（約 3〜4 秒）が 1 小節（2.4 秒）と近いので、曲は半小節ずつ作る（合わせるまでの遅れが半分）

/** E の羽調（E G A B D） */
const PENTA = [4, 7, 9, 11, 2];
/** 和音の伴奏に使う音（E の自然短音階。ボイシングの 9 度が C♯ になるときは外す） */
const E_MINOR = [4, 6, 7, 9, 11, 0, 2];

const SICBO: Form = form([
  // A1
  'Em7', 'Em7', 'Cmaj7', 'D7sus', 'Em7', 'Bm7', 'Cmaj7 D7sus', 'Em7',
  // A2
  'Em7', 'Em7', 'Cmaj7', 'D7sus', 'Am7', 'Bm7', 'Cmaj7 D7sus', 'Em7',
  // B
  'Cmaj7', 'D7sus', 'Bm7', 'Em7', 'Cmaj7', 'D7sus', 'Am7', 'B7sus',
  // A3
  'Em7', 'Em7', 'Cmaj7', 'D7sus', 'Em7', 'Bm7', 'Cmaj7 D7sus', 'Em7',
]);
/** 振る間の和音（E の低音の上で、Em7 と D7sus を 1 小節ずつ） */
const SICBO_SHAKE: Chord[] = [chord('Em7'), chord('D7sus')];
/** 句の終わりの音名（4 小節ずつ。A は 1 つ目を D7sus の A か D で止め、2 つ目を主音 E で終える。B は 1 つ目を B か G、2 つ目を B で止めて最後の A へ） */
const SICBO_ENDS: number[][] = [[9, 2], [4], [9, 2], [4], [11, 7], [11], [9, 2], [4]];
/** シンセベースの形（拍・長さ（拍）・根音からの高さ） */
const SICBO_BASS: [number, number, number][] = [
  [0, 1.3, 0],
  [1.5, 0.4, 0],
  [2, 0.9, 0],
  [3, 0.4, 7],
  [3.5, 0.4, 12],
];
/** 琵琶の伴奏（拍・和音の音の何番目）: 16 分ずれた形で、上へ行って戻る */
const SICBO_PIPA: [number, number][] = [
  [0, 0],
  [0.75, 2],
  [1.5, 3],
  [2, 1],
  [2.75, 2],
  [3.5, 3],
];

function inScale(pcs: number[], lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) if (pcs.includes(m % 12)) out.push(m);
  return out;
}

class Sicbo extends Bars {
  private pipa: Ch;
  private yq: Ch;
  private erh: Ch;
  private padCh: Ch;
  private bass: Ch;
  private kit: Ch;
  private hats: Ch;
  /** 曲の形の中の半小節（振る間は止まる） */
  private pos = 0;
  /** 振り始めてから何個目の半小節 */
  private shk = 0;
  private was = 0;
  /** いまの句（4 小節）と、その始まりの半小節。半小節ごとに、そこに入る音だけ鳴らす（振り始めたら残りは鳴らさない） */
  private phr: { notes: MNote[]; from: number; who: 'erhu' | 'pipa' | 'both' } | null = null;
  /** 二胡の前の音（滑って入る） */
  private prevE: number | null = null;
  private av: number[] | null = null;
  private mel = 71;
  private hi = 79;
  private run = 67;
  private cnt = 67;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 98, 2);
    const dl = env.lowLoad ? undefined : { node: makeDelay(env, this.beat * 0.75, 0.3, 3000, 0.5), send: 0.2 };
    this.pipa = new Ch(env, { name: 'pipa', gain: 1.8, pan: -0.22, verb: 0.2, lp: 7500, peaks: [[220, -3, 0.8], [2600, 2, 1.2]] });
    this.yq = new Ch(env, { name: 'yq', gain: 1.35, pan: 0.26, verb: 0.32, lp: 8000, delay: dl });
    this.erh = new Ch(env, { name: 'erh', gain: 0.6, pan: 0.06, verb: 0.36, lp: 6500, peaks: [[300, -4, 0.7], [1000, 5, 1.4], [2300, 3, 1.8]], delay: dl ? { node: dl.node, send: 0.12 } : undefined });
    this.padCh = new Ch(env, { name: 'padCh', gain: 0.3, pan: -0.05, verb: 0.4 });
    this.bass = new Ch(env, { name: 'bass', gain: 0.62, verb: 0.03 });
    this.kit = new Ch(env, { name: 'kit', gain: 0.42, verb: 0.12 });
    this.hats = new Ch(env, { name: 'hats', gain: 2.5, pan: 0.16, verb: 0.08 });
  }

  protected compose(_bar: number, t: number): void {
    if (this.energy > 0) {
      this.shake(t, this.shk++);
      this.was = this.energy;
      this.phr = null;
      return;
    }
    if (this.was > 0) {
      this.was = 0;
      this.shk = 0;
      this.cang(t);
      // 次の 8 小節の区切りから続ける（旋律の句の途中から始めない）
      this.pos = (Math.floor(this.pos / 16) + 1) * 16;
      return;
    }
    this.normal(t);
    this.pos++;
  }

  /** 伴奏の和音（E の自然短音階に入らない 9 度は外す） */
  private voice(c: Chord, center: number): number[] {
    this.av = voicing(c, center, this.av);
    return this.av.filter((m) => E_MINOR.includes(m % 12));
  }

  /** 琵琶の 1 音。長い音は輪指（細かく弾き直すトレモロ。少しずつ強く） */
  private pipaNote(m: number, time: number, dur: number, vel: number, trem: boolean): void {
    const e = this.env;
    if (!trem) {
      note(e, this.pipa, 'pipa', m, time, { gain: 0.5 * vel, dur: Math.max(dur, 0.25), rel: 0.25 });
      return;
    }
    const step = this.beat / (e.lowLoad ? 4 : 8);
    const n = Math.max(2, Math.floor((dur * 0.92) / step));
    for (let k = 0; k < n; k++) {
      const lastOne = k === n - 1;
      const g = (k === 0 ? 0.5 : 0.3 + 0.12 * (k / n)) * vel * between(this.r, 0.85, 1.05);
      note(e, this.pipa, 'pipa', m, time + k * step + (this.r() - 0.5) * 0.004, { gain: g, dur: lastOne ? 0.4 : step * 1.3, rel: lastOne ? 0.3 : 0.05 });
    }
  }

  /** 二胡の 1 音（前の音から 5 度以内なら、ときどき滑って入る） */
  private erhuNote(m: number, time: number, dur: number, vel: number, slideP = 0.45): void {
    const from = this.prevE !== null && Math.abs(this.prevE - m) <= 7 && dur >= this.beat * 0.7 && chance(this.r, slideP) ? this.prevE : null;
    erhu(this.env, this.erh, m, time, dur, vel, from);
    this.prevE = m;
  }

  private normal(t: number): void {
    const e = this.env;
    const r = this.r;
    const beat = this.beat;
    const half = this.pos % 2;
    const i = Math.floor(this.pos / 2) % SICBO.length;
    const chorus = Math.floor(this.pos / (SICBO.length * 2));
    const sec = Math.floor(i / 8);
    const cs = SICBO[i]!;
    const first = chorus === 0;
    const intro = first && i < 2;
    const b0 = half * 2;
    const per = 4 / cs.length;
    const chordOf = (b: number) => cs[Math.min(cs.length - 1, Math.floor(b / per))]!;
    // この半小節に入る拍だけ（b は小節の中の拍）
    const mine = (b: number) => b >= b0 && b < b0 + 2;
    const at = (b: number, h = 0.005) => this.at(t, b - b0, 0.5, h);
    // パッド（和音の頭で、そっと伸ばす）
    cs.forEach((c, k) => {
      if (!mine(k * per)) return;
      pad(e, this.padCh, this.voice(c, sec === 2 ? 67 : 64), at(k * per, 0), per * beat * 0.98, { type: 'sawtooth', gain: intro ? 0.1 : 0.13, cutoff: sec === 2 ? 1500 : 1100, attack: 0.5, release: 1.2, detune: 6 });
    });
    // シンセベース（前奏は長く伸ばす）
    const rootOf = (b: number) => fold(chordOf(b).root + 24, 28, 39);
    if (intro) {
      if (half === 0) synthBass(e, this.bass, rootOf(0), at(0, 0), beat * 3.8, 0.9, 0.1);
    } else {
      for (const [b, d, iv] of SICBO_BASS) {
        if (!mine(b)) continue;
        if (sec === 2 && b === 1.5) continue;
        synthBass(e, this.bass, rootOf(b) + iv, at(b, 0.002), d * beat, b === 0 ? 1 : 0.8, sec === 3 ? 0.3 : 0.2);
      }
    }
    // リズム
    if (!intro) this.groove(at, mine, i, sec, chorus);
    else if (i === 1 && half === 1) {
      // 前奏の終わり: 堂鼓が駆け込む
      for (const [b, g] of [[2, 0.2], [3, 0.24], [3.5, 0.28], [3.75, 0.34]] as const) drum(e, this.kit, 'tanggu', at(b, 0.002), g);
    }
    // 琵琶の伴奏（2 回目の A は旋律を弾くので休む）
    const pipaLead = sec === 1;
    if (!pipaLead && !(intro && i === 0)) {
      for (const [b, j] of SICBO_PIPA) {
        if (!mine(b)) continue;
        const tones = chordTones(chordOf(b), 52, 74).filter((m) => PENTA.includes(m % 12));
        const m = tones[Math.min(tones.length - 1, j)]!;
        note(e, this.pipa, 'pipa', m, at(b, 0.004), { gain: (b === 0 || b === 2 ? 0.34 : 0.24) * (intro ? 0.8 : 1), dur: beat * 0.7, rel: 0.12 });
      }
    }
    // 揚琴
    if (intro && i === 0 && half === 0) {
      // 前奏: E の五音音階を 16 分で 2 オクターブ駆け上がって伸ばす
      const up = inScale(PENTA, 52, 76);
      up.forEach((m, k) => note(e, this.yq, 'yangqin', m, t + (k * beat) / 4, { gain: 0.26 + k * 0.012 }));
    } else if (sec === 1) {
      // 2 回目の A: 8 分の分散和音（上がって戻る）
      const tones = this.voice(chordOf(b0), 69);
      const seq = [...tones, ...tones.slice(1, -1).reverse()];
      for (let k = 0; k < 4; k++) note(e, this.yq, 'yangqin', seq[(half * 4 + k) % seq.length]!, at(b0 + k * 0.5, 0.004), { gain: k === 0 ? 0.3 : 0.22, dur: beat * 1.2, rel: 0.4 });
    } else if (sec === 2) {
      // B: 16 分の分散和音（低負荷は 8 分）
      const c = chordOf(b0);
      const tones = chordTones(c, 64, 88).filter((m) => PENTA.includes(m % 12));
      const seq = [...tones.slice(0, 5), ...tones.slice(1, 4).reverse()];
      const step = e.lowLoad ? 2 : 1;
      for (let k = 0; k < 8; k += step) note(e, this.yq, 'yangqin', seq[(half * 8 + k) % seq.length]!, at(b0 + k * 0.25, 0.003), { gain: k % 4 === 0 ? 0.24 : 0.17, dur: beat * 0.8, rel: 0.3 });
    } else if (!intro && half === 1 && i % 4 === 3) {
      // A: 句の終わりに五音音階を 16 分で駆け下りる
      const down = inScale(PENTA, 64, 88).reverse().slice(0, 7);
      down.forEach((m, k) => note(e, this.yq, 'yangqin', m, at(2.25 + k * 0.25, 0.003), { gain: 0.2 + (k === 6 ? 0.06 : 0) }));
    } else if (!intro && half === 0 && i % 4 === 1 && chance(r, 0.6)) {
      // A: ときどき和音の 2 つの音を左右のばちで細かく打つ（ロール）
      const ct = chordTones(chordOf(2), 72, 86).filter((m) => PENTA.includes(m % 12));
      if (ct.length >= 2) for (let k = 0; k < (e.lowLoad ? 4 : 8); k++) note(e, this.yq, 'yangqin', ct[k % 2]!, at(2 + k * (e.lowLoad ? 0.5 : 0.25), 0.003), { gain: 0.1 + k * 0.012, dur: beat * 0.6, rel: 0.3 });
    }
    // 旋律（4 小節ずつ。1 回目の A1 は 5 小節目から）
    if (half === 0 && i % 4 === 0 && !(first && i < 4)) {
      const ca = (b: number) => chordAt(SICBO, i + Math.floor(b / 4), b % 4);
      const endPcs = SICBO_ENDS[i / 4]!;
      if (sec === 1) {
        this.phr = { notes: pentaPhrase(r, { bars: 4, chordAt: ca, lo: 64, hi: 86, start: this.mel, pcs: PENTA, endPcs }), from: this.pos, who: 'pipa' };
      } else if (sec === 2) {
        this.phr = { notes: pentaPhrase(r, { bars: 4, chordAt: ca, lo: 71, hi: 88, start: this.hi, pcs: PENTA, endPcs }), from: this.pos, who: 'erhu' };
      } else {
        this.phr = { notes: pentaPhrase(r, { bars: 4, chordAt: ca, lo: 64, hi: 84, start: this.mel, pcs: PENTA, endPcs }), from: this.pos, who: sec === 3 && !e.lowLoad ? 'both' : 'erhu' };
      }
      const last = this.phr.notes[this.phr.notes.length - 1];
      if (last) {
        if (sec === 2) this.hi = last.m;
        else this.mel = last.m;
      }
    }
    if (this.phr) {
      const rel = (this.pos - this.phr.from) * 2;
      if (rel >= 16) this.phr = null;
      else
        for (const n of this.phr.notes) {
          if (n.beat < rel || n.beat >= rel + 2) continue;
          const time = Math.max(0, t + (n.beat - rel) * beat + (r() - 0.5) * 0.012);
          const dur = n.dur * beat * 0.95;
          if (this.phr.who === 'pipa') this.pipaNote(n.m, time, dur, n.vel, n.dur >= 1);
          else {
            this.erhuNote(n.m, time, dur, n.vel * (sec === 2 ? 0.95 : 0.88));
            if (this.phr.who === 'both') this.pipaNote(n.m - 12, time, dur, n.vel * 0.8, n.dur >= 1.5);
          }
        }
    }
    // 2 回目の A: 二胡が長い音で受ける（小節の頭。前の音の近くの和音の音へ滑る）
    if (sec === 1 && half === 0) {
      const ct = chordTones(cs[0]!, 59, 74).filter((m) => PENTA.includes(m % 12));
      const cand = ct.filter((m) => m !== this.cnt && Math.abs(m - this.cnt) <= 5);
      const m = cand.length ? pick(r, cand) : ct.reduce((a, x) => (Math.abs(x - this.cnt) < Math.abs(a - this.cnt) ? x : a), ct[0]!);
      this.erhuNote(m, at(0, 0.01), beat * 3.6, 0.62, 0.7);
      this.cnt = m;
    }
  }

  /** ふだんのリズム（A: キック・手拍子・8 分のハイハット・梆子の 3-3-2・堂鼓。B: 半分の速さ） */
  private groove(at: (b: number, h?: number) => number, mine: (b: number) => boolean, i: number, sec: number, chorus: number): void {
    const e = this.env;
    const r = this.r;
    const hits: [DrumId, number, number][] = [];
    const lyric = sec === 2;
    // 区切りの頭に鈸（最初の 1 回は除く）
    if ((i === 0 && chorus > 0) || i === 24 || (i === 2 && chorus === 0)) hits.push(['bo', 0, 0.2]);
    if (!lyric) {
      hits.push(['kickE', 0, 0.55], ['kickE', 2.5, 0.42]);
      if (sec === 3 && chance(r, 0.5)) hits.push(['kickE', 1.75, 0.25]);
      for (const b of [1, 3]) hits.push(['clap', b, 0.26]);
      if (sec === 3) hits.push(['rim', 3, 0.16]);
      for (let k = 0; k < 8; k++) hits.push(['hatC', k / 2, k % 2 ? 0.3 : 0.2]);
      if (!e.lowLoad) for (const b of [1.75, 3.75]) hits.push(['hatC', b, 0.12]);
      if (sec === 3 && i % 2 === 1) hits.push(['hatO', 3.5, 0.14]);
      for (const b of [0, 1.5, 3]) hits.push(['woodBlock', b, b === 0 ? 0.24 : 0.18]);
    } else {
      hits.push(['kickE', 0, 0.55], ['clap', 2, 0.3]);
      if (chance(r, 0.4)) hits.push(['kickE', 3.5, 0.3]);
      for (let k = 0; k < 4; k++) hits.push(['hatC', k, 0.2]);
      if (!e.lowLoad) for (const b of [1.5, 3.5]) hits.push(['hatC', b, 0.12]);
      for (const b of [0, 3]) hits.push(['woodBlock', b, 0.18]);
    }
    // 堂鼓: 4 拍目の裏。句の終わりは 16 分で駆け込む（B の終わりは 2 拍目から長く）
    if (i === 23) for (let k = 0; k < 8; k++) hits.push(['tanggu', 2 + k * 0.25, 0.16 + k * 0.025]);
    else if (i % 4 === 3) for (let k = 0; k < 4; k++) hits.push(['tanggu', 3 + k * 0.25, 0.18 + k * 0.05]);
    else if (!lyric) hits.push(['tanggu', 3.5, 0.22]);
    for (const [id, b, g] of hits) {
      if (!mine(b)) continue;
      drum(e, id === 'hatC' || id === 'hatO' ? this.hats : this.kit, id, at(b, id === 'kickE' ? 0 : 0.003), g);
    }
  }

  /** 振る間: E の低音の上で、16 分のハイハット・堂鼓の連打・琵琶の輪指・揚琴の速い走句。二胡の伸ばした音が半小節ごとに滑って上がる */
  private shake(t: number, k: number): void {
    const e = this.env;
    const r = this.r;
    const beat = this.beat;
    const c = SICBO_SHAKE[Math.floor(k / 2) % 2]!;
    const lift = Math.min(k, 6);
    const s16 = beat / 4;
    const j16 = (j: number, h = 0.003) => Math.max(0, t + j * s16 + (r() - 0.5) * 2 * h);
    // ベース: E の 8 分（オクターブを行き来）。フィルターが少しずつ開く
    for (let j = 0; j < 8; j += 2) synthBass(e, this.bass, j % 4 === 0 ? 28 : 40, j16(j, 0), s16 * 1.7, j === 0 ? 1 : 0.82, Math.min(1, 0.35 + lift * 0.1));
    // キック（毎拍）・16 分のハイハット（2 拍目の裏は開く）・堂鼓の連打（半小節の中で強くなる）・梆子の 3-3-2
    for (const j of [0, 4]) drum(e, this.kit, 'kickE', j16(j, 0), 0.55);
    for (let j = 0; j < 8; j++) drum(e, this.hats, j === 6 ? 'hatO' : 'hatC', j16(j), j === 6 ? 0.16 : j % 2 ? 0.3 : 0.2);
    for (let j = 0; j < 8; j++) if (!e.lowLoad || j % 2 === 0) drum(e, this.kit, 'tanggu', j16(j), 0.12 + (j / 7) * 0.14 + lift * 0.012);
    for (const j of [0, 3, 6]) drum(e, this.kit, 'woodBlock', j16(j), j === 0 ? 0.22 : 0.17);
    if (k === 0) {
      drum(e, this.kit, 'tomLow', t, 0.32);
      drum(e, this.kit, 'bo', t, 0.2);
    }
    // パッド（明るく開いた和音）
    if (k % 2 === 0) pad(e, this.padCh, this.voice(c, 66 + lift), t, beat * 3.9, { type: 'sawtooth', gain: 0.13, cutoff: 1800 + lift * 150, attack: 0.15, release: 0.8, detune: 8 });
    // 琵琶: 和音を下からかき鳴らしてから、上の音を輪指で（半小節ごとに上がる）
    const tones = chordTones(c, 52, 76 + lift * 2).filter((m) => PENTA.includes(m % 12));
    const top = tones[tones.length - 1]!;
    tones.slice(-4).forEach((m, n) => note(e, this.pipa, 'pipa', m, t + n * 0.012, { gain: 0.36, dur: s16 * 1.5, rel: 0.1 }));
    this.pipaNote(top, j16(1), s16 * 7, 0.85 + lift * 0.02, true);
    // 揚琴: 五音音階を 16 分で行き来する（低負荷は 8 分）
    const pool = inScale(PENTA, 64 + lift, 88 + lift);
    let idx = pool.reduce((best, x, n) => (Math.abs(x - this.run) < Math.abs(pool[best]! - this.run) ? n : best), 0);
    let d = idx >= pool.length - 2 ? -1 : 1;
    const step = e.lowLoad ? 2 : 1;
    for (let j = 0; j < 8; j += step) {
      const m = pool[idx]!;
      note(e, this.yq, 'yangqin', m, j16(j), { gain: j % 4 === 0 ? 0.26 : 0.19, dur: s16 * 2, rel: 0.2 });
      this.run = m;
      if (idx + d < 0 || idx + d >= pool.length) d = -d;
      idx += d;
    }
    // 二胡: 伸ばした音が半小節ごとに五音音階を 1 つずつ上がる（前の音から滑って入る）
    const ladder = inScale(PENTA, 71, 88);
    const em = ladder[Math.min(ladder.length - 1, k)]!;
    const from = k === 0 ? null : this.prevE;
    erhu(e, this.erh, em, t, beat * 1.96, 0.5 + lift * 0.02, from);
    this.prevE = em;
  }

  /** 止まったあとの「ジャン！」: 堂鼓・大太鼓・鈸・琵琶の掃弦・低い E。揚琴が高い E から駆け下り、二胡は G から E へ滑り下りて伸ばす */
  private cang(t: number): void {
    const e = this.env;
    const beat = this.beat;
    drum(e, this.kit, 'tomLow', t, 0.4);
    drum(e, this.kit, 'tanggu', t, 0.36);
    drum(e, this.kit, 'kickE', t, 0.6);
    drum(e, this.kit, 'bo', t, 0.3);
    synthBass(e, this.bass, 28, t, beat * 1.8, 1, 0.5);
    [52, 59, 64, 71, 76].forEach((m, n) => note(e, this.pipa, 'pipa', m, t + n * 0.014, { gain: 0.42 }));
    pad(e, this.padCh, this.voice(SICBO_SHAKE[0]!, 67), t, beat * 1.8, { type: 'sawtooth', gain: 0.12, cutoff: 1600, attack: 0.02, release: 1, detune: 8 });
    inScale(PENTA, 64, 88)
      .reverse()
      .slice(0, 7)
      .forEach((m, n) => note(e, this.yq, 'yangqin', m, t + beat * 0.25 + (n * beat) / 4, { gain: 0.24 - n * 0.012 }));
    erhu(e, this.erh, 76, t + 0.02, beat * 1.8, 0.85, 79);
    this.prevE = 76;
  }
}

// ───────────── CRAPS VEGAS FUNK（統合カジノ G8・オーナーの判断 2026-12-15「ラスベガスのファンク」） ─────────────
//
// 金管のセクション（トランペット・テナーサックス・トロンボーン）・ワウのカッティングのギター・クラビネット・エレピ・
// エレキベース（指弾きとスラップ）・ドラム（ゴーストノートのスネア・16 分のハイハット）・カウベル。104 BPM・E（E9 のファンク）。16 分の裏は少し跳ねる。
// 32 小節（A A B A）: A は E9 と A9 を行き来し、金管が 2 小節のリフ（E のブルース音階・16 分の裏から食う）をオクターブでそろえて 2 回吹く
// （1 回目と最後の A で同じリフ）。4 小節目は「バッ・バッ」の合いの手と半音の駆け上がり、7 小節目は C9 → B7♯9 の決め、
// 8 小節目は E7♯9 で止めてから駆け上がって次へ。2 回目の A はテナーサックスのソロで、クラビネットが加わる。
// B は 4 つ打ちのキックと裏のオープンハイハット・カウベル、ベースはオクターブを 8 分で弾き、サックスとトロンボーンが長い和音でふくらみ、
// エレピが和音を置き、トランペットが高くうたう。はじめの 4 小節は前奏（ギターとハイハット → リズム → 合いの手）で、1 回目のリフは 5 小節目から。
// サイコロを投げてから止まるまで（setEnergy 1）は次の拍から盛り上げた版: B7♯9 から 1 拍ごとに半音ずつ上がる金管の「バッ・バッ」、
// オクターブを 16 分で弾くベース、だんだん強くなるスネアの連打・16 分のハイハットとカウベル。止まったら（0 に戻ったら）次の拍で
// 「ジャン！」（E7♯9 の金管・クラッシュ・低い E。トランペットの高い音が落ちる）と決め、2 拍休んでドラムと金管が駆け込み、
// 次の 8 小節の区切りからふだんに戻る。投げてから止まるまでが約 2〜3 秒と短いので、曲は 1 拍ずつ作る（合わせるまでの遅れが 1 拍以内）

/** E のブルース音階（E G A B♭ B D） */
const BLUES = [4, 7, 9, 10, 11, 2];
/** 16 分の裏をどれだけ遅らせるか（16 分の長さに対して） */
const FUNK_SWING = 0.12;

const FUNK: Form = form([
  // A1
  'E9', 'E9', 'A9', 'A9', 'E9', 'E9', 'C9 B7s9', 'E7s9',
  // A2（テナーサックスのソロ）
  'E9', 'E9', 'A9', 'A9', 'E9', 'G9 A9', 'C9 B7s9', 'E7s9',
  // B
  'A9', 'A9', 'G9', 'G9', 'F#m7', 'B7s9', 'C9', 'B7s9',
  // A3
  'E9', 'E9', 'A9', 'A9', 'E9', 'E9', 'C9 B7s9', 'E7s9',
]);
/** 投げてから止まるまでの和音の根音（B7♯9 から 1 拍ごとに半音ずつ上がり、D7♯9 で続ける） */
const FUNK_ROLL = [11, 0, 1, 2];
/** ベースの形（16 分の位置・根音からの高さ・長さ（16 分）・弾き方 0 = 指・1 = スラップのポップ・2 = 空ピッキング・3 = 短 3 度から長 3 度へ） */
const FUNK_BASS: [number, number, number, number][][] = [
  [[0, 0, 3, 0], [3, 0, 1, 2], [6, 12, 1, 1], [7, 10, 1, 0], [8, 0, 2, 0], [10, 7, 1, 0], [11, 10, 1, 0], [12, 12, 1, 1], [14, 0, 1, 0]],
  [[0, 0, 2, 0], [2, 0, 1, 2], [3, 12, 1, 1], [4, 0, 1, 0], [6, 10, 1, 0], [7, 12, 1, 1], [8, 0, 1, 0], [9, 0, 1, 2], [10, 4, 2, 3], [12, 7, 1, 0], [13, 7, 1, 2], [14, 10, 1, 0]],
  [[0, 0, 4, 0], [5, 0, 1, 2], [6, 12, 1, 1], [8, 7, 2, 0], [11, 10, 1, 0], [12, 0, 1, 0], [13, 12, 1, 1], [14, 7, 1, 0]],
];
/** A のドラム（16 分の位置）: キックとゴーストノート（スネアは 2・4 拍） */
const FUNK_DRUMS: { kick: number[]; ghost: number[] }[] = [
  { kick: [0, 7, 10], ghost: [2, 6, 9, 14] },
  { kick: [0, 2, 10, 13], ghost: [7, 9, 11, 15] },
];
/** カッティングの和音を足す所（2・4 拍のほかに） */
const GTR_EXTRA: number[][] = [[7], [10], [2, 10], [7, 14]];
/** クラビネットの形（16 分の位置・長さ（16 分）） */
const CLAV_PATS: [number, number][][] = [
  [[0, 1], [3, 1], [6, 1], [8, 1], [11, 1], [14, 2]],
  [[2, 1], [3, 1], [6, 2], [10, 1], [11, 1], [14, 1]],
  [[0, 2], [3, 1], [5, 1], [8, 1], [10, 1], [13, 1], [14, 1]],
];

type At16 = (j: number, fn: (time: number) => void) => void;

class Funk extends Bars {
  private kit: Ch;
  private hats: Ch;
  private bass: Ch;
  private gtr: Ch;
  private clav: Ch;
  private keys: Ch;
  private tpt: Ch;
  private sax: Ch;
  private tbn: Ch;
  /** 曲の形の中の拍（投げている間は止まる） */
  private pos = 0;
  /** 投げてから何拍目 */
  private k = 0;
  private was = 0;
  /** 「ジャン！」のあとの残りの拍（2 拍休んで、最後の拍でドラムと金管が駆け込む） */
  private tail = 0;
  /** これから鳴らす音（曲の形の中の拍で）。1 拍ずつ、そこに入る音だけ鳴らす。投げたら残りは捨てる */
  private q: { p: number; fn: (time: number) => void }[] = [];
  /** この回（32 小節）のリフ（1 回目と最後の A で同じものを吹く） */
  private riff: MNote[] | null = null;
  private riffOf = -1;
  private gv: number[] | null = null;
  private kv: number[] | null = null;
  private hv: number[] | null = null;
  private pv: number[] | null = null;
  private lead = 74;
  private solo = 64;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 104, 1);
    const dl = env.lowLoad ? undefined : { node: makeDelay(env, this.beat * 0.75, 0.25, 3500, 0.45), send: 0.12 };
    this.kit = new Ch(env, { name: 'kit', gain: 0.58, verb: 0.1 });
    this.hats = new Ch(env, { name: 'hats', gain: 4, pan: 0.18, verb: 0.06 });
    this.bass = new Ch(env, { name: 'bass', gain: 0.54, verb: 0.02, peaks: [[90, 2, 0.8], [800, 3, 1.2]] });
    this.gtr = new Ch(env, { name: 'gtr', gain: 1.27, pan: -0.32, verb: 0.12, lp: 6000, wah: true });
    this.clav = new Ch(env, { name: 'clav', gain: 1.2, pan: 0.3, verb: 0.1, lp: 7000 });
    this.keys = new Ch(env, { name: 'keys', gain: 0.6, pan: -0.1, verb: 0.3 });
    this.tpt = new Ch(env, { name: 'tpt', gain: 1, pan: 0.14, verb: 0.24, peaks: [[1400, 3, 1], [3200, 2, 1.4]], delay: dl });
    this.sax = new Ch(env, { name: 'sax', gain: 1, pan: -0.16, verb: 0.24, peaks: [[700, 3, 1], [2400, 2, 1.5]], delay: dl ? { node: dl.node, send: 0.08 } : undefined });
    this.tbn = new Ch(env, { name: 'tbn', gain: 1.15, pan: 0.04, verb: 0.2, lp: 4500 });
  }

  protected compose(_bar: number, t: number): void {
    if (this.energy > 0) {
      if (this.was === 0) this.q = [];
      this.roll(t, this.k++);
      this.was = 1;
      this.tail = 0;
      return;
    }
    if (this.was > 0) {
      this.was = 0;
      this.k = 0;
      this.hit(t);
      this.tail = 3;
      // 次の 8 小節の区切りから続ける（リフの途中から始めない）
      this.pos = (Math.floor(this.pos / 32) + 1) * 32;
      return;
    }
    if (this.tail > 0) {
      if (this.tail === 1) this.pickup(t);
      this.tail--;
      return;
    }
    if (this.pos % 4 === 0) this.makeBar(this.pos / 4);
    const keep: { p: number; fn: (time: number) => void }[] = [];
    for (const ev of this.q) {
      if (ev.p < this.pos - 1e-6) continue;
      if (ev.p >= this.pos + 1 - 1e-6) keep.push(ev);
      else ev.fn(this.time(t, ev.p - this.pos));
    }
    this.q = keep;
    this.pos++;
  }

  /** 拍の頭 t から f 拍あとの時刻（16 分の裏を少し遅らせる・人の手のゆらぎ） */
  private time(t: number, f: number, h = 0.004): number {
    const s = f * 4;
    const j = Math.round(s);
    const sw = Math.abs(s - j) < 1e-6 && j % 2 === 1 ? (FUNK_SWING * this.beat) / 4 : 0;
    return Math.max(0, t + f * this.beat + sw + (this.r() - 0.5) * 2 * h);
  }

  private ev(p: number, fn: (time: number) => void): void {
    this.q.push({ p, fn });
  }

  /** 1 小節ぶんの音を作って、鳴らす順番待ちに入れる（n = 曲の頭からの小節） */
  private makeBar(n: number): void {
    const i = n % FUNK.length;
    const chorus = Math.floor(n / FUNK.length);
    const sec = Math.floor(i / 8);
    const ib = i % 8;
    const first = chorus === 0;
    const base = n * 4;
    const cs = FUNK[i]!;
    const per = 4 / cs.length;
    const chordOf = (b: number) => cs[Math.min(cs.length - 1, Math.floor(b / per))]!;
    const next = FUNK[(i + 1) % FUNK.length]![0]!;
    const at16: At16 = (j, fn) => this.ev(base + j / 4, fn);
    const intro0 = first && i === 0;
    this.drums(at16, i, sec, ib, first);
    if (!intro0) this.bassBar(at16, chordOf, next, sec === 2);
    this.guitarBar(at16, chordOf, sec === 2, intro0);
    if (sec === 1 || sec === 3) this.clavBar(at16, chordOf);
    if (sec === 2) this.keysBar(at16, chordOf);
    this.horns(at16, base, i, sec, ib, chorus, chordOf, next);
  }

  private drums(at16: At16, i: number, sec: number, ib: number, first: boolean): void {
    const e = this.env;
    const r = this.r;
    const D = (j: number, id: DrumId, g: number, ch: Ch = this.kit) => at16(j, (time) => drum(e, ch, id, time, g));
    const fill = ib === 7 || (sec === 2 && ib === 3);
    // 区切りの頭にクラッシュ（曲の最初の小節は除く。1 回目は前奏のあとのリフの頭にも）
    if ((ib === 0 && !(first && i === 0)) || (first && i === 4)) D(0, 'crash', 0.22);
    if (first && i === 0) {
      // 前奏の 1 小節目: ハイハットだけ（ギターと）
      for (let j = 0; j < 16; j++) if (!e.lowLoad || j % 2 === 0) D(j, 'hatC', j % 4 === 0 ? 0.24 : j % 2 === 0 ? 0.17 : 0.1, this.hats);
      return;
    }
    if (sec === 2) {
      // B: 4 つ打ちのキック・2 と 4 のスネア・裏のオープンハイハット・カウベル
      for (const j of [0, 4, 8, 12]) if (!(fill && j === 12)) D(j, 'kickE', j === 0 ? 0.6 : 0.5);
      for (const j of [4, 12]) if (!(fill && j === 12)) D(j, 'snare', 0.5);
      for (const j of [0, 4, 8, 12]) if (!(fill && j === 12)) D(j, 'hatC', 0.2, this.hats);
      for (const j of [2, 6, 10, 14]) if (!(fill && j === 14)) D(j, 'hatO', 0.15, this.hats);
      for (const j of [0, 4, 8, 12]) if (!(fill && j === 12)) D(j, 'cowbell', j === 0 ? 0.13 : 0.1, this.hats);
      if (!e.lowLoad && !fill && chance(r, 0.5)) D(15, 'snare', 0.09);
    } else {
      const pat = FUNK_DRUMS[ib % 2]!;
      for (const j of pat.kick) if (!(fill && j >= 12)) D(j, 'kickE', j === 0 ? 0.62 : 0.5);
      if (sec === 3 && ib % 2 === 1 && !fill && chance(r, 0.5)) D(14, 'kickE', 0.4);
      for (const j of [4, 12]) if (!(fill && j === 12)) D(j, 'snare', 0.55);
      if (!e.lowLoad) for (const j of pat.ghost) if (!(fill && j >= 12) && chance(r, 0.75)) D(j, 'snare', 0.07 + r() * 0.05);
      const open = ib % 2 === 1 && !fill;
      for (let j = 0; j < 16; j++) {
        if (fill && j >= 12) break;
        if (open && j === 15) continue;
        if (open && j === 14) D(j, 'hatO', 0.17, this.hats);
        else if (!e.lowLoad || j % 2 === 0) D(j, 'hatC', j % 4 === 0 ? 0.28 : j % 2 === 0 ? 0.21 : 0.12, this.hats);
      }
    }
    if (fill) {
      // 4 拍目: スネアの 16 分で駆け込む（低いタムを混ぜる）
      D(12, 'kickE', 0.45);
      for (let j = 12; j < 16; j++) D(j, j === 14 ? 'tomLow' : 'snare', 0.22 + (j - 12) * 0.07);
    }
  }

  private bassBar(at16: At16, chordOf: (b: number) => Chord, next: Chord, bridge: boolean): void {
    const e = this.env;
    const r = this.r;
    const s16 = this.beat / 4;
    const rootOf = (c: Chord) => fold(c.root + 24, 28, 39);
    const play = (j: number, m: number, len: number, kind: number) =>
      at16(j, (time) => {
        if (kind === 1) note(e, this.bass, 'pop', m, time, { gain: 0.5, dur: s16 * len * 0.9, rel: 0.05 });
        else if (kind === 2) note(e, this.bass, 'ebass', m, time, { gain: 0.3, dur: 0.045, rel: 0.02 });
        else note(e, this.bass, 'ebass', m, time, { gain: j === 0 ? 0.95 : 0.8, dur: s16 * len * 0.92, rel: 0.04, ...(kind === 3 ? { bendFrom: -100, bendTime: 0.06 } : {}) });
      });
    if (bridge) {
      // B: オクターブを 8 分で（上はスラップのポップ）
      for (let j = 0; j < 16; j += 2) {
        const up = j % 4 === 2;
        play(j, rootOf(chordOf(j / 4)) + (up ? 12 : 0), 1.6, up ? 1 : 0);
      }
      if (!e.lowLoad) for (const j of [7, 15]) if (chance(r, 0.4)) play(j, rootOf(chordOf(j / 4)), 1, 2);
      return;
    }
    for (const [j, iv, len, kind] of pick(r, FUNK_BASS)) {
      const c = chordOf(j / 4);
      // 短調の和音（F♯m7）では短 3 度のまま
      const minor = c.q === 'm7';
      play(j, rootOf(c) + (kind === 3 && minor ? 3 : iv), len, kind === 3 && minor ? 0 : kind);
    }
    // 16 分の最後: 次の和音へ半音で寄る（同じ和音なら、ときどきオクターブのポップ）
    const cur = chordOf(3.75);
    if (next.root !== cur.root) {
      const target = rootOf(next);
      play(15, target - 1 >= 28 && chance(r, 0.6) ? target - 1 : target + 1, 1, 0);
    } else if (chance(r, 0.5)) play(15, rootOf(cur) + 12, 1, 1);
  }

  /** カッティングの和音（3 音。E9 なら G♯ D F♯、E7♯9 なら G♯ D G） */
  private gtrVoice(c: Chord): number[] {
    this.gv = voicing(c, 68, this.gv);
    return this.gv.slice(0, 3);
  }

  /** ワウのカッティング: 16 分の空ピッキング（ミュート）と、2・4 拍などの和音。ワウは 8 分ごとに閉じた所から開く */
  private guitarBar(at16: At16, chordOf: (b: number) => Chord, bridge: boolean, intro0: boolean): void {
    const e = this.env;
    const r = this.r;
    const s16 = this.beat / 4;
    const wah = this.gtr.wah!;
    const chanks = bridge ? [2, 6, 10, 14] : [4, 12, ...pick(r, GTR_EXTRA)];
    for (let j = 0; j < 16; j++) {
      const chank = chanks.includes(j);
      if (!chank && e.lowLoad && j % 2 === 1) continue;
      if (!chank && !intro0 && chance(r, bridge ? 0.45 : 0.12)) continue;
      at16(j, (time) => {
        if (j % 2 === 0) {
          wah.frequency.setValueAtTime(bridge ? 700 : 480, time);
          wah.frequency.setTargetAtTime(bridge ? 2600 : 2200, time + 0.005, 0.045);
        }
        if (chank) this.gtrVoice(chordOf(j / 4)).forEach((m, k) => note(e, this.gtr, 'fgtr', m, time + k * 0.006, { gain: 0.3, dur: s16 * (bridge ? 1.6 : 1.1), rel: 0.04 }));
        else drum(e, this.gtr, 'scratch', time, j % 2 === 0 ? 0.32 : 0.2);
      });
    }
  }

  /** クラビネット: 属七の 7 度と 3 度（三全音）を 16 分のずれた形で短く弾く */
  private clavBar(at16: At16, chordOf: (b: number) => Chord): void {
    const e = this.env;
    const s16 = this.beat / 4;
    for (const [j, len] of pick(this.r, CLAV_PATS)) {
      if (e.lowLoad && j % 2 === 1) continue;
      const c = chordOf(j / 4);
      const lo = fold(c.root + 10, 60, 71);
      const hi = fold(c.root + (c.q === 'm7' ? 3 : 4), lo + 1, lo + 12);
      at16(j, (time) => {
        for (const m of [lo, hi]) note(e, this.clav, 'clav', m, time, { gain: 0.3, dur: s16 * len * 0.8, rel: 0.03 });
      });
    }
  }

  /** エレピ（B）: 小節の頭と、2 拍目の裏・3 拍目の裏に和音を置く */
  private keysBar(at16: At16, chordOf: (b: number) => Chord): void {
    const e = this.env;
    for (const [j, d, g] of [
      [0, 1.4, 0.26],
      [6, 0.4, 0.2],
      [10, 1.2, 0.22],
    ] as const) {
      const c = chordOf(j / 4);
      at16(j, (time) => {
        this.kv = voicing(c, 64, this.kv);
        chordNotes(e, this.keys, 'rhodes', this.kv, time, { gain: g, dur: d * this.beat, rel: 0.3, spread: 0.012 });
      });
    }
  }

  private horns(at16: At16, base: number, i: number, sec: number, ib: number, chorus: number, chordOf: (b: number) => Chord, next: Chord): void {
    const r = this.r;
    const first = chorus === 0;
    const ca = (b: number) => chordAt(FUNK, i + Math.floor(b / 4), b % 4);
    if (sec === 0 || sec === 3) {
      // リフ（1 回目と最後の A で同じもの。1 回目は前奏のあとの 5 小節目から）
      if ((ib === 0 && !(first && sec === 0)) || ib === 4) {
        if (!this.riff || this.riffOf !== chorus) {
          this.riff = pentaPhrase(r, { bars: 2, chordAt: (b) => chordAt(FUNK, Math.floor(b / 4), b % 4), lo: 64, hi: 79, start: 71, pcs: BLUES, endPcs: [4, 11], cells: FUNK_CELLS, ends: FUNK_ENDS });
          this.riffOf = chorus;
        }
        this.unison(base, this.riff, 0.9);
      }
      if (ib === 3) {
        // 合いの手（バッ・バッ）と、次のリフへの駆け上がり
        this.stab(at16, 6, chordOf(1.5), 1, 0.8);
        this.stab(at16, 8, chordOf(2), 1.5, 0.9);
        this.run(at16, base, next);
      }
    } else if (sec === 1) {
      // テナーサックスのソロ（4 小節と 2 小節）
      if (ib === 0 || ib === 4) {
        const bars = ib === 0 ? 4 : 2;
        const notes = pentaPhrase(r, { bars, chordAt: ca, lo: 57, hi: 76, start: this.solo, pcs: BLUES, endPcs: ib === 0 ? [9, 4] : [9, 4, 7], cells: FUNK_CELLS });
        this.solo = notes[notes.length - 1]?.m ?? this.solo;
        for (const n of notes) this.ev(base + n.beat, (time) => sax(this.env, this.sax, n.m, time, n.dur * this.beat * 0.9, n.vel * 0.95));
      }
    } else {
      // B: サックスとトロンボーンが長い和音でふくらみ、トランペットが高くうたう
      if (ib === 0 || ib === 2 || ib === 4 || ib === 5) {
        const c = chordOf(0);
        const bars = ib < 4 ? 2 : 1;
        at16(0, (time) => this.swell(c, time, bars * 4 * this.beat * 0.97));
      }
      if (ib === 0 || ib === 4) {
        const bars = ib === 0 ? 4 : 2;
        const notes = pentaPhrase(r, { bars, chordAt: ca, lo: 67, hi: 84, start: this.lead, pcs: BLUES, endPcs: ib === 0 ? [7, 11] : [11, 9], cells: FUNK_CELLS });
        this.lead = notes[notes.length - 1]?.m ?? this.lead;
        this.leadLine(base, notes);
      }
      if (ib === 6) {
        // C9 の決め（バッ・バッ・バッ・バーッ）
        for (const j of [0, 3, 6]) this.stab(at16, j, chordOf(0), 1, 0.8 + j * 0.03);
        this.stab(at16, 8, chordOf(2), 6, 0.9);
      }
      if (ib === 7) {
        this.stab(at16, 0, chordOf(0), 7, 0.95);
        this.run(at16, base, next);
      }
      return;
    }
    if (ib === 6) {
      // C9 → B7♯9 の決め
      this.stab(at16, 0, chordOf(0), 1, 0.8);
      this.stab(at16, 3, chordOf(0), 1, 0.85);
      this.stab(at16, 7, chordOf(2), 6, 0.95);
    }
    if (ib === 7) {
      // E7♯9 で止めて、次の区切りへ駆け上がる
      this.stab(at16, 0, chordOf(0), 1.5, 1);
      this.run(at16, base, next);
    }
  }

  /** 金管のセクションの和音（いちばん下はトロンボーン（オクターブ下）、2 つ目はサックス、上の 2 つはトランペット）。長い音は発振器で */
  private stab(at16: At16, j: number, c: Chord, len: number, vel: number): void {
    const e = this.env;
    at16(j, (time) => {
      this.hv = voicing(c, 70, this.hv);
      const dur = (len * this.beat) / 4;
      this.hv.forEach((m, k) => {
        if (e.lowLoad && k === 2) return;
        const ch = k === 0 ? this.tbn : k === 1 ? this.sax : this.tpt;
        const mm = k === 0 ? m - 12 : m;
        if (dur > 0.5) brass(e, ch, mm, time + k * 0.003, dur, vel);
        else note(e, ch, 'brass', mm, time + k * 0.003, { gain: 0.34 * vel, dur, rel: 0.06 });
      });
    });
  }

  /** リフをトランペットとテナーサックス（オクターブ下）でそろえて吹く。最後の音は、ときどき落とす（フォール） */
  private unison(base: number, notes: MNote[], vel: number): void {
    const e = this.env;
    notes.forEach((n, idx) => {
      const last = idx === notes.length - 1;
      const dur = n.dur * this.beat * (n.dur <= 0.25 ? 0.7 : 0.85);
      const fall = last && this.r() < 0.5 ? 4 : 0;
      this.ev(base + n.beat, (time) => {
        for (const [ch, m, g] of [
          [this.tpt, n.m, 1],
          [this.sax, n.m - 12, 0.85],
        ] as const) {
          if (n.dur >= 1) brass(e, ch, m, time, dur, n.vel * vel * g, { fall });
          else note(e, ch, 'brass', m, time, { gain: 0.36 * n.vel * vel * g, dur, rel: 0.05 });
        }
      });
    });
  }

  /** B のトランペットの旋律（長い音は発振器でビブラート） */
  private leadLine(base: number, notes: MNote[]): void {
    const e = this.env;
    for (const n of notes) {
      const dur = n.dur * this.beat * 0.9;
      this.ev(base + n.beat, (time) => {
        if (n.dur >= 1) brass(e, this.tpt, n.m, time, dur, n.vel * 0.9);
        else note(e, this.tpt, 'brass', n.m, time, { gain: 0.34 * n.vel, dur, rel: 0.06 });
      });
    }
  }

  /** B のサックスとトロンボーンの長い和音（小さく入ってふくらむ） */
  private swell(c: Chord, time: number, dur: number): void {
    const e = this.env;
    this.pv = voicing(c, 60, this.pv);
    const v = this.pv;
    brass(e, this.tbn, v[0]! - 12, time, dur, 0.62, { swell: true });
    brass(e, this.sax, v[1]!, time, dur, 0.55, { swell: true });
    if (!e.lowLoad) brass(e, this.sax, v[2]!, time, dur, 0.5, { swell: true });
  }

  /** 4 拍目: 次の和音の根音へ 16 分で半音ずつ駆け上がり、次の小節の頭で決める */
  private run(at16: At16, base: number, next: Chord): void {
    const top = fold(next.root + 72, 69, 80);
    for (let k = 0; k < 4; k++) at16(12 + k, (time) => this.runNote(top - 4 + k, time, 0.22 + k * 0.04, this.beat / 4));
    this.ev(base + 4, (time) => this.runNote(top, time, 0.4, this.beat / 2));
  }

  private runNote(m: number, time: number, g: number, dur: number): void {
    note(this.env, this.tpt, 'brass', m, time, { gain: g, dur: dur * 0.85, rel: 0.04 });
    note(this.env, this.sax, 'brass', m - 12, time, { gain: g * 0.85, dur: dur * 0.85, rel: 0.04 });
  }

  /** 投げてから止まるまで（1 拍ずつ）: B7♯9 から半音ずつ上がる金管の「バッ・バッ」、オクターブを 16 分で弾くベース、スネアの連打 */
  private roll(t: number, k: number): void {
    const e = this.env;
    const r = this.r;
    const s16 = this.beat / 4;
    const root = FUNK_ROLL[Math.min(k, FUNK_ROLL.length - 1)]!;
    const lift = Math.min(k, 4);
    const j16 = (j: number, h = 0.003) => Math.max(0, t + j * s16 + (j % 2 ? FUNK_SWING * s16 : 0) + (r() - 0.5) * 2 * h);
    const c: Chord = { root, q: '7s9' };
    // ドラム: キック・だんだん強くなるスネアの 16 分・16 分のハイハット（3 つ目は開く）・カウベル。投げた瞬間にクラッシュ
    drum(e, this.kit, 'kickE', j16(0, 0), 0.62);
    if (k === 0) drum(e, this.kit, 'crash', j16(0, 0), 0.24);
    for (let j = 0; j < 4; j++) if (!e.lowLoad || j % 2 === 0) drum(e, this.kit, 'snare', j16(j), Math.min(0.5, 0.12 + j * 0.04 + lift * 0.06));
    for (let j = 0; j < 4; j++) drum(e, this.hats, j === 2 ? 'hatO' : 'hatC', j16(j), j === 2 ? 0.15 : j % 2 ? 0.14 : 0.24);
    for (const j of [0, 2]) drum(e, this.hats, 'cowbell', j16(j), j === 0 ? 0.13 : 0.1);
    // ベース: 根音（指）とオクターブ（ポップ）を 16 分で
    const bm = fold(root + 24, 33, 44);
    for (let j = 0; j < 4; j++) {
      if (j % 2 === 0) note(e, this.bass, 'ebass', bm, j16(j, 0), { gain: 0.9, dur: s16 * 0.9, rel: 0.03 });
      else note(e, this.bass, 'pop', bm + 12, j16(j), { gain: 0.5, dur: s16 * 0.8, rel: 0.03 });
    }
    // ギター: 頭で和音、あとは 16 分のカッティング（ワウは開いていく）
    this.gtr.wah!.frequency.setTargetAtTime(2300 + lift * 150, j16(0, 0), 0.05);
    this.gtrVoice(c).forEach((m, n) => note(e, this.gtr, 'fgtr', m, j16(0) + n * 0.006, { gain: 0.3, dur: s16 * 1.2, rel: 0.04 }));
    for (let j = 1; j < 4; j++) if (!e.lowLoad || j === 2) drum(e, this.gtr, 'scratch', j16(j), j % 2 ? 0.22 : 0.3);
    // 金管: 7♯9 の和音を 8 分で 2 回（2 回目を伸ばす）。4 拍目からは 16 分で 4 回
    this.hv = voicing(c, 68 + lift, this.hv);
    const v = this.hv;
    const hits = k >= 3 ? [0, 1, 2, 3] : [0, 2];
    for (const j of hits) {
      const g = (0.26 + lift * 0.03) * (j === 2 ? 1.15 : 1);
      v.forEach((m, n) => {
        if (e.lowLoad && n === 2) return;
        const ch = n === 0 ? this.tbn : n === 1 ? this.sax : this.tpt;
        note(e, ch, 'brass', n === 0 ? m - 12 : m, j16(j) + n * 0.002, { gain: g, dur: s16 * (j === 2 && k < 3 ? 1.7 : 0.8), rel: 0.05 });
      });
    }
  }

  /** 止まったら「ジャン！」: E7♯9 の金管（トランペットの高い E が最後に落ちる）・クラッシュ・低い E・ギターの全部の弦 */
  private hit(t: number): void {
    const e = this.env;
    const beat = this.beat;
    drum(e, this.kit, 'crash', t, 0.34);
    drum(e, this.kit, 'kickE', t, 0.66);
    drum(e, this.kit, 'snare', t, 0.5);
    drum(e, this.kit, 'tomLow', t, 0.3);
    note(e, this.bass, 'ebass', 28, t, { gain: 1, dur: beat * 1.8, rel: 0.25 });
    note(e, this.bass, 'pop', 40, t + 0.005, { gain: 0.45, dur: beat, rel: 0.15 });
    this.gtr.wah!.frequency.setTargetAtTime(1500, t, 0.05);
    [52, 56, 62, 67, 71].forEach((m, n) => note(e, this.gtr, 'fgtr', m, t + n * 0.01, { gain: 0.26, dur: beat * 1.6, rel: 0.3 }));
    brass(e, this.tbn, 52, t, beat * 1.5, 1);
    brass(e, this.sax, 56, t + 0.004, beat * 1.5, 0.95);
    if (!e.lowLoad) brass(e, this.sax, 62, t + 0.004, beat * 1.5, 0.95);
    brass(e, this.tpt, 67, t + 0.008, beat * 1.5, 1);
    brass(e, this.tpt, 76, t + 0.008, beat * 1.5, 1.05, { fall: 5 });
  }

  /** 「ジャン！」の 4 拍目: スネアとタムの 16 分で駆け込み、金管も半音で駆け上がって、次の区切りの頭で決める */
  private pickup(t: number): void {
    const e = this.env;
    const s16 = this.beat / 4;
    const at = (j: number) => Math.max(0, t + j * s16 + (j % 2 ? FUNK_SWING * s16 : 0));
    for (let j = 0; j < 4; j++) drum(e, this.kit, j >= 2 ? 'tomLow' : 'snare', at(j), 0.26 + j * 0.06);
    const next = FUNK[Math.floor(this.pos / 4) % FUNK.length]![0]!;
    const top = fold(next.root + 72, 69, 80);
    for (let k = 0; k < 4; k++) this.runNote(top - 4 + k, at(k), 0.22 + k * 0.04, s16);
    this.ev(this.pos, (time) => this.runNote(top, time, 0.4, this.beat / 2));
  }
}

// ───────────── VIP MIDNIGHT TRIO（統合カジノ G9・オーナーの判断 2026-12-15「夜のジャズ・ピアノトリオ」） ─────────────
//
// 深夜のジャズクラブのピアノトリオ（ピアノ・ウッドベース・ブラシのドラム）に、ミュートをつけたトランペット。76 BPM・D♭。32 小節（A A B A）。
// テーマの回（偶数回目）: A はトランペットが間を空けてうたい、句の終わりの空いた所にピアノが短く応える。B はピアノの旋律。
//   ベースは A1・A2 がツーフィール、B からウォーキング。
// ソロの回（奇数回目）: ピアノのソロ（右手の 8 分の線・左手は低めの伴奏）。ベースはずっとウォーキングで、ライドを小さく足す。
//   最後の A はトランペットが長い音（和音の 3 度か 7 度）で後ろを支える。
// はじめの 2 小節はピアノだけの前奏。各回の終わり（32 小節目）はピアノが次の回の頭へ下りる

const MIDNIGHT: Form = form([
  // A1
  'Dbmaj7', 'Gb7', 'Fm7', 'Bb7b9', 'Ebm7', 'Ab7', 'Dbmaj7 Bbm7', 'Ebm7 Ab7',
  // A2
  'Dbmaj7', 'Gb7', 'Fm7', 'Bb7b9', 'Ebm7', 'Ab7', 'Dbmaj7', 'Cm7b5 F7b9',
  // B
  'Bbm7', 'Bbm7', 'Gbmaj7', 'Gbmaj7', 'Fm7', 'Bb7alt', 'Ebm7', 'Ab7sus Ab7',
  // A3
  'Dbmaj7', 'Gb7', 'Fm7', 'Bb7b9', 'Ebm7', 'Ab7', 'Dbmaj7 Bb7b9', 'Ebm7 Ab7',
]);

class Midnight extends Bars {
  private piano: Ch;
  private bass: Ch;
  private horn: Ch;
  private kit: Ch;
  private pb = 37;
  private cv: number[] | null = null;
  private mel = 74;
  private tp = 70;
  private gt = 68;
  private readonly swing = 0.62;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 76);
    this.piano = new Ch(env, { name: 'piano', gain: 0.8, pan: -0.14, verb: 0.3 });
    this.bass = new Ch(env, { name: 'bass', gain: 0.86, pan: 0.04, verb: 0.08 });
    this.horn = new Ch(env, { name: 'horn', gain: 0.7, pan: 0.16, verb: 0.38 });
    this.kit = new Ch(env, { name: 'kit', gain: 0.85, pan: 0.08, verb: 0.16 });
  }

  get beatSec(): number {
    return this.beat;
  }

  protected compose(bar: number, t: number): void {
    const e = this.env;
    const r = this.r;
    const i = bar % MIDNIGHT.length;
    const chorus = Math.floor(bar / MIDNIGHT.length);
    const sec = Math.floor(i / 8);
    const head = chorus % 2 === 0;
    const cs = MIDNIGHT[i]!;
    const next = chordAt(MIDNIGHT, bar + 1, 0);
    // 前奏: ピアノだけ。低い根音と和音をそっと置き、高い所で和音の音を 8 分で下りる
    if (chorus === 0 && i < 2) {
      const c = cs[0]!;
      this.cv = voicing(c, 61, this.cv);
      note(e, this.piano, 'piano', fold(c.root + 36, 34, 45), t + 0.02, { gain: 0.42, dur: this.barSec * 1.1, rel: 1.2 });
      chordNotes(e, this.piano, 'piano', this.cv, t + 0.05, { gain: 0.3, dur: this.barSec * 1.1, rel: 1.2, spread: 0.04 });
      const top = chordTones(c, 72, 87).reverse().slice(0, 4);
      top.forEach((m, k) => note(e, this.piano, 'piano', m, this.at(t, 2 + k * 0.5, this.swing, 0.01), { gain: between(r, 0.26, 0.34), dur: this.beat * (k === top.length - 1 ? 1.4 : 0.5), rel: 0.5 }));
      if (i === 1) for (const k of [2, 3]) drum(e, this.kit, 'brushSwish', this.at(t, k - 0.12, 0.5, 0.01), 0.24);
      return;
    }
    // ベース: テーマの回の A1・A2 はツーフィール、ほかはウォーキング
    if (!head || sec >= 2) {
      const ms = walkBar(r, cs, next, this.pb);
      ms.forEach((m, k) => note(e, this.bass, 'bass', m, this.at(t, k, this.swing), { gain: k % 2 === 0 ? 0.88 : 0.78, dur: this.beat * 0.92, rel: 0.1 }));
      this.pb = ms[3]!;
    } else {
      const root = fold(nearest(cs[0]!.root, this.pb), 31, 48);
      const second = cs.length > 1 ? fold(nearest(cs[1]!.root, root), 31, 48) : chance(r, 0.55) ? fold(root + 7, 31, 48) : fold(nearest(next.root, root) + (chance(r, 0.5) ? 1 : -1), 31, 48);
      note(e, this.bass, 'bass', root, this.at(t, 0, this.swing), { gain: 0.9, dur: this.beat * 1.9, rel: 0.12 });
      if (chance(r, 0.35)) note(e, this.bass, 'bass', pick(r, chordTones(cs[0]!, 31, 50)), this.at(t, 1.5, this.swing), { gain: 0.48, dur: this.beat * 0.35, rel: 0.08 });
      note(e, this.bass, 'bass', second, this.at(t, 2, this.swing), { gain: 0.82, dur: this.beat * 1.85, rel: 0.12 });
      this.pb = second;
    }
    // ブラシ（ソロの回はライドを小さく足す。8 小節の終わりはブラシで小さく飾る）
    for (let k = 0; k < 4; k++) drum(e, this.kit, 'brushSwish', this.at(t, k - 0.12, 0.5, 0.01), 0.38);
    for (const k of [1, 3]) {
      drum(e, this.kit, 'brushTap', this.at(t, k, this.swing), 0.44);
      drum(e, this.kit, 'hatPedal', this.at(t, k, this.swing), 0.18);
    }
    if (!head) for (const [b, g] of [[0, 0.13], [1, 0.17], [1.5, 0.08], [2, 0.13], [3, 0.17], [3.5, 0.08]] as const) drum(e, this.kit, 'ride', this.at(t, b, this.swing), g, 0.9);
    if (chance(r, 0.4)) drum(e, this.kit, 'kickSoft', this.at(t, 0, this.swing), 0.24);
    if (i % 8 === 7) for (const [b, g] of [[2.5, 0.2], [3.5, 0.3]] as const) drum(e, this.kit, 'brushTap', this.at(t, b, this.swing), g);
    // ピアノの伴奏（ソロの回は左手なので低く、少なめ）
    const pianoLead = !head || sec === 2;
    this.cv = comp(this, e, this.piano, 'piano', cs, t, this.swing, pianoLead ? 56 : 60, this.cv, pianoLead ? 0.3 : 0.38, pianoLead ? 0.3 : 0.15);
    if (i % 4 === 0) {
      const ca = (b: number) => chordAt(MIDNIGHT, bar + Math.floor(b / 4), b % 4);
      // 回の最後の 4 小節は、32 小節目に下りる走句を入れるので句を早めに終える
      const tail = i === 28;
      if (!pianoLead) {
        // トランペット: 間を空けて、長い音でうたう
        if (chance(r, 0.92)) {
          const notes = phrase(r, { bars: 4, chordAt: ca, lo: 63, hi: 80, start: this.tp, density: 0.16, restEnd: 3 });
          const last = this.melody(notes, t, this.swing, (m, time, dur, vel) => mutedTrumpet(e, this.horn, m, time, dur, vel));
          if (last !== null) this.tp = last;
          if (!tail && chance(r, 0.65)) this.answer(ca(12), t + this.barSec * 3);
        }
      } else if (!head || chance(r, 0.85)) {
        // ピアノの旋律（テーマの B はゆったり、ソロの回は 8 分の線）
        const notes = phrase(r, { bars: 4, chordAt: ca, lo: head ? 67 : 65, hi: head ? 86 : 89, start: this.mel, density: head ? 0.3 : 0.55, restEnd: tail ? 3 : head ? 2 : 1 });
        const last = this.melody(notes, t, this.swing, (m, time, dur, vel) => note(e, this.piano, 'piano', m, time, { gain: (head ? 0.56 : 0.5) * vel, dur, rel: 0.35 }));
        if (last !== null) this.mel = last;
      }
    }
    // ソロの回の最後の A: トランペットが和音の 3 度か 7 度を長く伸ばして支える
    if (!head && sec === 3 && i < 31) {
      const per = this.barSec / cs.length;
      cs.forEach((c, k) => {
        if (k === 0 && cs.length === 1 && chance(r, 0.2)) return;
        const q = QUALITY[c.q].tones;
        const guide = [q[1]!, q[q.length - 1]!].map((x) => fold(nearest((c.root + x) % 12, this.gt), 62, 74));
        const m = guide.reduce((a, x) => (Math.abs(x - this.gt) < Math.abs(a - this.gt) ? x : a), guide[0]!);
        mutedTrumpet(e, this.horn, m, this.at(t + k * per, 0, this.swing, 0.01), per * 0.9, 0.5);
        this.gt = m;
      });
    }
    // 回の終わり: ピアノが 2 拍目の裏から 8 分で下りて、次の回の頭へ
    if (i === 31) {
      const sc = scaleNotes(cs[cs.length - 1]!, 66, 86);
      let j = sc.length - 1 - Math.floor(r() * 3);
      for (let k = 0; k < 5; k++, j -= 1 + (chance(r, 0.2) ? 1 : 0)) {
        const m = sc[Math.max(0, j)]!;
        note(e, this.piano, 'piano', m, this.at(t, 1.5 + k * 0.5, this.swing, 0.008), { gain: 0.3 + k * 0.02, dur: this.beat * (k === 4 ? 1 : 0.45), rel: 0.3 });
      }
    }
  }

  /** トランペットの句の終わり（4 小節目の後半）に、ピアノが和音の音から 8 分で短く下りて応える */
  private answer(c: Chord, t: number): void {
    const e = this.env;
    const r = this.r;
    const sc = scaleNotes(c, 66, 88);
    let j = sc.indexOf(pick(r, chordTones(c, 74, 86)));
    if (j < 0) j = sc.length - 1;
    const n = 3 + Math.floor(r() * 2);
    for (let k = 0; k < n; k++) {
      const m = sc[Math.max(0, j - k)]!;
      const end = k === n - 1;
      note(e, this.piano, 'piano', m, this.at(t, 3.5 - (n - 1 - k) * 0.5, this.swing, 0.008), { gain: (end ? 0.4 : 0.32) * between(r, 0.85, 1.05), dur: this.beat * (end ? 1.2 : 0.45), rel: 0.3 });
    }
  }
}

// ───────────── NIM ZERO（2026-12-23・ニム零式。オーナーの曲 UNDER THE GREEN FELT が読めないときに流す） ─────────────
//
// 頭脳戦の曲: 止まらない時計の針と、低いピアノの 3＋3＋2 の分散和音。弦と鐘は、数字が 1 つずつ増えるように音階を上がっていく。92 BPM・F♯ マイナー。16 小節（A A' B A''）。
// 張りつめた版（合計 8 以上・決着の間）: 心臓のような 2 打の低い打撃、弦の 8 分の刻み、低いシンセの連打が、次の小節から重なる

const NIM: Form = form([
  // A
  'F#m', 'F#m', 'Dmaj7', 'C#7b9',
  // A'
  'F#m', 'Bm7', 'G#m7b5', 'C#7alt',
  // B
  'Dmaj7', 'Dmaj7', 'Bm7', 'C#7sus',
  // A''
  'F#madd9', 'Dmaj7', 'G#m7b5', 'C#7b9',
]);

class NimZero extends Bars {
  private piano: Ch;
  private low: Ch;
  private str: Ch;
  private stac: Ch;
  private bell: Ch;
  private syn: Ch;
  private kit: Ch;
  private voice: number[] | null = null;

  constructor(env: TrackEnv, t0: number) {
    super(env, t0, 60 / 92);
    this.piano = new Ch(env, { name: 'piano', gain: 0.95, pan: -0.12, verb: 0.38 });
    this.low = new Ch(env, { name: 'low', gain: 0.8, verb: 0.08 });
    this.str = new Ch(env, { name: 'str', gain: 0.42, pan: 0.16, verb: 0.5 });
    this.stac = new Ch(env, { name: 'stac', gain: 0.6, pan: 0.22, verb: 0.34 });
    this.bell = new Ch(env, { name: 'bell', gain: 0.4, pan: -0.32, verb: 0.8 });
    this.syn = new Ch(env, { name: 'syn', gain: 0.42, verb: 0.06 });
    this.kit = new Ch(env, { name: 'kit', gain: 0.8, pan: 0.05, verb: 0.16 });
  }

  protected compose(bar: number, t: number): void {
    const e = this.env;
    const r = this.r;
    const i = bar % NIM.length;
    const sec = Math.floor(i / 4);
    const c = NIM[i]![0]!;
    const hot = this.energy >= 1;
    const intro = bar < 2;
    // 時計の針: 拍ごとに 1 つ。裏は少し小さい「カチ・コチ」
    for (let k = 0; k < 4; k++) {
      drum(e, this.kit, 'tick', this.at(t, k, 0.5, 0.001), k % 2 === 0 ? 0.3 : 0.2);
      if (!e.lowLoad || hot) drum(e, this.kit, 'tick', this.at(t, k + 0.5, 0.5, 0.001), 0.09);
    }
    // ピアノの分散和音（8 分・3＋3＋2 の区切りの頭が強い）。最初の 2 小節は 1 つおき
    const root = fold(c.root + 48, 49, 60);
    const tones = chordTones(c, root, root + 19);
    const cell = [0, 2, 1, 0, 3, 1, 0, 2];
    cell.forEach((n, k) => {
      if (intro && k % 2 === 1) return;
      const accent = k === 0 || k === 3 || k === 6;
      const m = tones[n % tones.length]!;
      note(e, this.piano, 'piano', m, this.at(t, k * 0.5, 0.5, 0.004), { gain: (accent ? 0.42 : 0.24) * between(r, 0.92, 1.05), dur: this.beat * (accent ? 0.9 : 0.5), rel: 0.35 });
    });
    // 低い根音: 2 小節に 1 度、オクターブで深く
    if (i % 2 === 0) {
      note(e, this.piano, 'piano', fold(c.root + 24, 30, 41), this.at(t, 0, 0.5, 0.004), { gain: 0.46, dur: this.barSec * 1.6, rel: 1.4 });
      note(e, this.low, 'bass', fold(c.root + 36, 30, 41), this.at(t, 0, 0.5, 0.004), { gain: 0.7, dur: this.barSec * 0.9, rel: 0.3 });
    } else if (!intro) note(e, this.low, 'bass', fold(c.root + 36, 30, 41), this.at(t, 1.5, 0.5, 0.006), { gain: 0.56, dur: this.beat * 1.6, rel: 0.2 });
    if (intro) return;
    // 心臓の代わりの柔らかいキックと、縁の音（張りつめた版では 2 打の低い打撃）
    drum(e, this.kit, 'kickSoft', this.at(t, 0, 0.5, 0.003), 0.42);
    drum(e, this.kit, 'kickSoft', this.at(t, 2.5, 0.5, 0.003), 0.26);
    drum(e, this.kit, 'rim', this.at(t, 3, 0.5, 0.004), 0.16);
    // 弦の持続（2 小節ごと。B は高く、A は低く）
    if (i % 2 === 0) {
      this.voice = voicing(c, sec === 2 ? 66 : 59, this.voice);
      strings(e, this.str, e.lowLoad ? this.voice.slice(0, 2) : this.voice.slice(0, 3), t, this.barSec * 1.9, { gain: sec === 2 ? 0.24 : 0.18, attack: 0.9, release: 1.4, cutoff: sec === 2 ? 2400 : 1500, vib: 8 });
    }
    // 弦の刻み: 音階を 1 つずつ上がる（0・1・2・3。4 枚の札）。B と、ときどき A'
    if (sec === 2 || (sec === 1 && chance(r, 0.6)) || hot) {
      const sc = scaleNotes(c, 66, 84);
      const at = Math.max(0, sc.indexOf(pick(r, chordTones(c, 66, 74))));
      [0, 1, 2, 3].forEach((n, k) => {
        const m = sc[Math.min(sc.length - 1, at + n)]!;
        stacc(e, this.stac, [m], this.at(t, k * 0.75, 0.5, 0.004), this.beat * 0.3, 0.42 + k * 0.05);
      });
    }
    // 鐘: 4 小節に 1 度、遠くで
    if (i % 4 === 3 && chance(r, 0.75)) note(e, this.bell, 'bell', pick(r, chordTones(c, 78, 90)), this.at(t, 2, 0.5, 0.02), { gain: 0.34 });
    if (i % 8 === 7) for (const [b, g] of [[3, 0.2], [3.25, 0.16], [3.5, 0.24], [3.75, 0.3]] as const) drum(e, this.kit, 'tomLow', this.at(t, b, 0.5, 0.004), g);
    if (!hot) return;
    // 張りつめた版
    for (const b of [0, 2]) {
      drum(e, this.kit, 'kickE', this.at(t, b, 0.5, 0.002), 0.4);
      drum(e, this.kit, 'kickE', this.at(t, b + 0.4, 0.5, 0.002), 0.24);
    }
    const lowRoot = fold(c.root + 24, 30, 41);
    for (let k = 0; k < 8; k++) synthBass(e, this.syn, lowRoot + (k === 7 ? 1 : 0), this.at(t, k * 0.5, 0.5, 0.002), this.beat * 0.32, k % 4 === 0 ? 0.8 : 0.55, 0.35);
    // 高い弦が半音でぶつかりながら 8 分で刻む
    const top = fold(c.root + 79, 78, 89);
    for (let k = 0; k < (e.lowLoad ? 4 : 8); k++) stacc(e, this.stac, [k % 4 === 3 ? top + 1 : top], this.at(t, k * (e.lowLoad ? 1 : 0.5), 0.5, 0.003), this.beat * 0.22, 0.36);
  }
}

export type BgmSpace = 'lounge' | 'selection' | 'blackjack' | 'poker' | 'mahjong' | 'slot' | 'grand' | 'roulette' | 'baccarat' | 'sicbo' | 'craps' | 'vip' | 'gambit' | 'nim';

/** SELECTION POKER の曲（オーナーが作った曲。2026-12-22）: 150 BPM・2 分 55 秒。160 秒で弾き終わるので、余韻に重ねて 168 秒（420 拍）で頭に戻る */
export const GAMBIT: FileTrack = {
  urls: Object.entries(import.meta.glob<string>('../../assets/bgm/gambit/*.mp3', { eager: true, query: '?url', import: 'default' }))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, url]) => url),
  chunk: 16,
  pad: 0.1,
  loopAt: 168,
  seconds: 175.25,
};

/** ニム零式の曲（オーナーが作った曲。2026-12-23）: 160 BPM・2 分 55 秒。6 秒（16 拍）ごとの大きな一打が 162 秒で終わるので、次の一打が来る 168 秒（448 拍）で、余韻に重ねて頭に戻る */
export const GREEN_FELT: FileTrack = {
  urls: Object.entries(import.meta.glob<string>('../../assets/bgm/greenfelt/*.mp3', { eager: true, query: '?url', import: 'default' }))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, url]) => url),
  chunk: 16,
  pad: 0.1,
  loopAt: 168,
  seconds: 175.5,
};

export interface TrackDef {
  /** 設計書の曲名 */
  title: string;
  make: (env: TrackEnv, t0: number) => Composer;
  /** 曲ごとの音量の釣り合い（オフラインで描いて測り、どの曲も約 -17 LUFS にそろえた。ボーナス版は約 1.5 dB 大きい） */
  level: number;
  /** 音声ファイルの曲: ファイルと、流す音量（もとの音のまま出す出口の）。make の level は、読めずに合成の曲に替わったときの音量 */
  file?: { track: FileTrack; level: number };
}

export const TRACKS: Record<BgmSpace, TrackDef> = {
  lounge: { title: 'CASINO LOUNGE', make: (e, t) => new Lounge(e, t), level: 0.9 },
  selection: { title: 'THE SELECTION', make: (e, t) => new Selection(e, t), level: 0.98 },
  blackjack: { title: 'BLACKJACK', make: (e, t) => new Blackjack(e, t), level: 0.83 },
  poker: { title: 'POKER ROOM', make: (e, t) => new Poker(e, t), level: 1.08 },
  mahjong: { title: 'MAHJONG ROOM', make: (e, t) => new Mahjong(e, t), level: 1.28 },
  slot: { title: 'SLOT FLOOR', make: (e, t) => new Slot(e, t), level: 0.8 },
  grand: { title: 'GRAND CASINO', make: (e, t) => new Grand(e, t), level: 0.7 },
  roulette: { title: 'ROULETTE TANGO', make: (e, t) => new Tango(e, t), level: 0.68 },
  baccarat: { title: 'BACCARAT BOSSA', make: (e, t) => new Bossa(e, t), level: 0.8 },
  sicbo: { title: 'SIC BO SHANGHAI', make: (e, t) => new Sicbo(e, t), level: 0.76 },
  craps: { title: 'CRAPS VEGAS FUNK', make: (e, t) => new Funk(e, t), level: 0.51 },
  vip: { title: 'VIP MIDNIGHT TRIO', make: (e, t) => new Midnight(e, t), level: 0.85 },
  gambit: { title: 'MILLIONTH SECOND GAMBIT', make: (e, t) => new FilePlayer(e.ctx, e.raw, GAMBIT, t, (at) => new Selection(e, at)), level: 0.98, file: { track: GAMBIT, level: 1 } },
  nim: { title: 'UNDER THE GREEN FELT', make: (e, t) => new FilePlayer(e.ctx, e.raw, GREEN_FELT, t, (at) => new NimZero(e, at)), level: 0.71, file: { track: GREEN_FELT, level: 1.02 } },
};
