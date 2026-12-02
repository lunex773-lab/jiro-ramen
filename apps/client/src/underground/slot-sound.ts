// スロットの効果音（オリジナル。WebAudio で合成する。実在機種の音は使わない）。
// レバー・停止・BET・払い出し・JIRO! ランプ・リプレイ・ボーナスの音楽・ジャックポットのファンファーレ
export class SlotSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private loop: number | null = null;

  constructor(
    private enabled: () => boolean,
    private volume: () => number,
  ) {}

  /** タップの中で呼ぶ（iOS の自動再生の制限） */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume() * 0.8;
    this.master.connect(this.ctx.destination);
  }

  private ok(): boolean {
    if (!this.ctx || !this.master || !this.enabled()) return false;
    this.master.gain.value = this.volume() * 0.8;
    return true;
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'square', gain = 0.12, delay = 0, slide = 0): void {
    if (!this.ok()) return;
    const c = this.ctx!;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master!);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  private thump(gain = 0.3, delay = 0): void {
    if (!this.ok()) return;
    const c = this.ctx!;
    const t0 = c.currentTime + delay;
    const len = Math.floor(c.sampleRate * 0.08);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(f).connect(g).connect(this.master!);
    src.start(t0);
  }

  lever(): void {
    this.thump(0.35);
    this.tone(140, 0.12, 'sine', 0.18, 0, -60);
  }

  stop(): void {
    this.thump(0.22);
    this.tone(660, 0.05, 'square', 0.06);
  }

  bet(): void {
    this.tone(2100, 0.05, 'triangle', 0.1);
    this.tone(2800, 0.07, 'triangle', 0.08, 0.05);
  }

  /** 払い出し（n 枚。たくさんでも 1.2 秒で終わる） */
  pay(n: number): void {
    const k = Math.min(24, Math.max(2, Math.round(n / 5)));
    for (let i = 0; i < k; i++) this.tone(1500 + (i % 2) * 300, 0.04, 'square', 0.06, (i * 1.2) / k);
  }

  replay(): void {
    this.tone(988, 0.08, 'triangle', 0.12);
    this.tone(1319, 0.12, 'triangle', 0.12, 0.08);
  }

  /** JIRO! ランプが光った（明るい和音の駆け上がり） */
  lamp(): void {
    [1047, 1319, 1568, 2093].forEach((f, i) => this.tone(f, 0.22, 'square', 0.1, i * 0.05));
    this.tone(2637, 0.5, 'triangle', 0.08, 0.22);
  }

  bonusStart(big: boolean): void {
    const notes = big ? [523, 659, 784, 1047, 784, 1047, 1319] : [523, 659, 784, 1047];
    notes.forEach((f, i) => this.tone(f, 0.18, 'square', 0.1, i * 0.12));
    this.startLoop(big);
  }

  bonusEnd(): void {
    this.stopLoop();
    [1047, 784, 659, 523].forEach((f, i) => this.tone(f, 0.16, 'triangle', 0.1, i * 0.1));
  }

  /** ボーナス中の音楽（短いフレーズを繰り返す） */
  private startLoop(big: boolean): void {
    this.stopLoop();
    const phrase = big ? [523, 659, 784, 659, 587, 698, 880, 698] : [440, 523, 659, 523, 494, 587, 698, 587];
    let i = 0;
    this.loop = window.setInterval(() => {
      this.tone(phrase[i % phrase.length]!, 0.14, 'square', 0.045);
      if (i % 4 === 0) this.tone(phrase[i % phrase.length]! / 2, 0.2, 'triangle', 0.06);
      i++;
    }, 180);
  }

  stopLoop(): void {
    if (this.loop !== null) window.clearInterval(this.loop);
    this.loop = null;
  }

  /** ジャックポット（当てた人。約 8 秒の大きなファンファーレ） */
  jackpot(): void {
    const seq: [number, number][] = [
      [523, 0],
      [659, 0.15],
      [784, 0.3],
      [1047, 0.45],
      [784, 0.75],
      [1047, 0.9],
      [1319, 1.2],
      [1568, 1.5],
      [2093, 1.8],
    ];
    for (let r = 0; r < 3; r++) for (const [f, t] of seq) this.tone(f, 0.3, 'square', 0.1, r * 2.6 + t);
    for (let i = 0; i < 30; i++) this.tone(1800 + (i % 3) * 400, 0.05, 'triangle', 0.05, 0.2 + i * 0.25);
  }

  /** ほかの人のジャックポットの知らせ（短め） */
  notice(): void {
    [784, 1047, 1319, 1568].forEach((f, i) => this.tone(f, 0.25, 'square', 0.08, i * 0.12));
  }

  dispose(): void {
    this.stopLoop();
    void this.ctx?.close();
    this.ctx = null;
  }
}
