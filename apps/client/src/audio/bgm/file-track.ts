// 音声ファイルの曲（オーナーが作った曲）を流す仕組み。ほかの曲はその場で合成するが、これは MP3 を読んで流す。
//
// - 曲を 16 秒ずつの小さなファイルに分けてある（scripts/bgm-chunks.mjs）。聴いている分だけ、少し先に読む（通信量と、音にしたときのメモリを抑える。
//   3 分の曲を一度に音にすると約 67MB になる）
// - つなぎ目は 20ms だけ重ねる。前後のファイルに同じ音が余分に入っているので、足すともとの曲と同じになる
// - 曲は最後まで流し、余韻に重ねて頭に戻る（loopAt。拍にそろえてある）
// - 読み込みが間に合わないときは、その分だけ遅らせて続きから流す。何度やっても読めなければ、合成の曲に替える（無音のままにしない）
// - ファイルは GitHub Pages から届く（Cloudflare の無料枠は使わない）

import type { Composer } from './tracks';

export interface FileTrack {
  /** 順番に並べたファイル */
  urls: string[];
  /** 1 本の長さ（秒）と、前後の余分（秒） */
  chunk: number;
  pad: number;
  /** 頭に戻る時刻（秒。最後のファイルの余韻に重なる） */
  loopAt: number;
  /** 曲の長さ（秒） */
  seconds: number;
}

/** つなぎ目を重ねる長さ（秒） */
export const SEAM = 0.02;
/** 何秒先まで流す予約をするか（重い端末で画面が一瞬止まっても、曲が途切れない） */
const AHEAD = 6;
/** 流す何秒前に読み始めるか */
const LOAD_AHEAD = 20;
/** 続けてこの回数読めなければ、合成の曲に替える */
const GIVE_UP = 3;

/** 読んだファイル（圧縮されたまま持つ。曲を繰り返しても読み直さない） */
const files = new Map<string, Promise<ArrayBuffer>>();

function fetchFile(url: string): Promise<ArrayBuffer> {
  let p = files.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`BGM ${r.status}`);
      return r.arrayBuffer();
    });
    files.set(url, p);
    // 失敗したら、次はもう一度読む
    p.catch(() => files.delete(url));
  }
  return p;
}

/** 頭のファイルだけ先に読んでおく（台に近づいたとき。座ったらすぐ流れるように） */
export function prefetchFileTrack(f: FileTrack): void {
  void fetchFile(f.urls[0]!).catch(() => undefined);
}

/** k 番目に流すファイルと、その頭が曲の始まりから何秒か（曲を何度も繰り返して数える） */
export function chunkAt(f: FileTrack, k: number): { i: number; at: number } {
  const n = f.urls.length;
  const i = k % n;
  return { i, at: Math.floor(k / n) * f.loopAt + i * f.chunk };
}

export class FilePlayer implements Composer {
  /** 次に流す順番（通し番号） */
  private k = 0;
  /** 音にしたもの・しているもの（通し番号ごと。流す予約をしたら手放す） */
  private readonly ready = new Map<number, AudioBuffer>();
  private readonly loading = new Set<number>();
  private failed = 0;
  /** 失敗のあと、次に読む時刻 */
  private retryAt = 0;
  private playing: { src: AudioBufferSourceNode; gain: GainNode }[] = [];
  private fallback: Composer | null = null;
  private energy = 0;
  private disposed = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly out: AudioNode,
    private readonly f: FileTrack,
    /** 曲の頭の時刻 */
    private origin: number,
    /** 読めないときの合成の曲 */
    private readonly makeFallback: (at: number) => Composer,
  ) {
    this.load(0, origin);
  }

  schedule(until: number, now = until): void {
    if (this.disposed) return;
    if (this.fallback) {
      this.fallback.schedule(until, now);
      return;
    }
    if (this.failed >= GIVE_UP) {
      this.fallback = this.makeFallback(Math.max(now + 0.1, this.origin + chunkAt(this.f, this.k).at));
      this.fallback.setEnergy(this.energy);
      this.fallback.schedule(until, now);
      return;
    }
    // 近いうちに流すものを読む（曲の頭と、最後の余韻は重なる）
    for (let j = this.k; this.origin + chunkAt(this.f, j).at < now + LOAD_AHEAD; j++) this.load(j, now);
    for (;;) {
      const at = this.origin + chunkAt(this.f, this.k).at;
      if (at > now + AHEAD) return;
      const buf = this.ready.get(this.k);
      if (!buf) return;
      if (at < now + 0.02) {
        // 読み込みが間に合わなかった: 残りを全部後ろにずらす
        this.origin += now + 0.05 - at;
        this.start(buf, now + 0.05);
      } else this.start(buf, at);
      this.ready.delete(this.k);
      this.k++;
    }
  }

  /** 試験・試聴用: seconds 秒ぶんを読み終えてから、まとめて予約する（OfflineAudioContext に描くとき） */
  async scheduleAll(seconds: number): Promise<void> {
    for (; this.origin + chunkAt(this.f, this.k).at < seconds; this.k++) {
      const { i, at } = chunkAt(this.f, this.k);
      this.start(await this.ctx.decodeAudioData((await fetchFile(this.f.urls[i]!)).slice(0)), this.origin + at);
    }
  }

  private start(buf: AudioBuffer, at: number): void {
    const { i } = chunkAt(this.f, this.k);
    const last = i === this.f.urls.length - 1;
    const len = last ? this.f.seconds - i * this.f.chunk : this.f.chunk;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const gain = this.ctx.createGain();
    // 前のファイルの終わりと、同じ音を足して 1 になるように入れ替える。曲の頭はそのまま（出だしの音を弱めない）
    if (i > 0) {
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(1, at + SEAM);
    }
    if (!last) {
      gain.gain.setValueAtTime(1, at + len);
      gain.gain.linearRampToValueAtTime(0, at + len + SEAM);
    }
    src.connect(gain).connect(this.out);
    src.start(at, this.f.pad, len + (last ? 0 : SEAM));
    const p = { src, gain };
    this.playing.push(p);
    src.onended = () => {
      gain.disconnect();
      this.playing = this.playing.filter((x) => x !== p);
    };
  }

  private load(k: number, now: number): void {
    if (this.ready.has(k) || this.loading.has(k) || (this.failed > 0 && now < this.retryAt)) return;
    this.loading.add(k);
    fetchFile(this.f.urls[chunkAt(this.f, k).i]!)
      // decodeAudioData は渡したものを空にするので、写しを渡す
      .then((b) => this.ctx.decodeAudioData(b.slice(0)))
      .then(
        (b) => {
          this.failed = 0;
          if (!this.disposed) this.ready.set(k, b);
        },
        () => {
          this.failed++;
          this.retryAt = this.ctx.currentTime + this.failed;
        },
      )
      .finally(() => this.loading.delete(k));
  }

  /** この曲に盛り上がりの版はない（合成の曲に替わったときだけ使う） */
  setEnergy(level: number): void {
    this.energy = level;
    this.fallback?.setEnergy(level);
  }

  dispose(): void {
    this.disposed = true;
    this.fallback?.dispose();
    for (const p of this.playing) {
      p.src.onended = null;
      try {
        p.src.stop();
      } catch {
        // もう止まっている
      }
      p.gain.disconnect();
    }
    this.playing = [];
    this.ready.clear();
  }
}
