// 地下カジノの BGM（統合演出設計書 2・9）: 曲の選び方・ゆれ防止・和音とベースと旋律の決まり・楽器の音の高さ
import { describe, expect, it } from 'vitest';
import { bgmSpaceFor, UgBgm } from '../src/audio/bgm/engine';
import { INST_SR, renderDrum, renderInst, renderPluck, renderSynthBass, mtof, seeded, type DrumId, type Inst } from '../src/audio/bgm/kit';
import { FUNK_CELLS, FUNK_ENDS, QUALITY, bossaPhrase, chord, chordAt, chordTones, form, pentaPhrase, phrase, scaleNotes, tangoPhrase, voicing, walkBar } from '../src/audio/bgm/theory';
import { TRACKS } from '../src/audio/bgm/tracks';

/** 自己相関で基本の周波数を測る（f の ±12% の範囲で探す） */
function pitchOf(d: Float32Array, sr: number, f: number): number {
  const from = Math.floor(sr * 0.08);
  const n = Math.floor(sr * 0.12);
  const lo = Math.floor(sr / (f * 1.12));
  const hi = Math.ceil(sr / (f * 0.88));
  let best = lo;
  let bv = -Infinity;
  const corr = (lag: number) => {
    let s = 0;
    for (let i = from; i < from + n; i++) s += d[i]! * d[i + lag]!;
    return s;
  };
  for (let lag = lo; lag <= hi; lag++) {
    const v = corr(lag);
    if (v > bv) {
      bv = v;
      best = lag;
    }
  }
  // 放物線で小数の遅れを求める
  const a = corr(best - 1);
  const b = corr(best);
  const c = corr(best + 1);
  const shift = (a - c) / (2 * (a - 2 * b + c)) || 0;
  return sr / (best + shift);
}

const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

describe('曲の選び方（オーナーの判断 2026-12-02）', () => {
  it('座っている間はその台のゲームの曲', () => {
    expect(bgmSpaceFor('casino', 'blackjack')).toBe('blackjack');
    expect(bgmSpaceFor('casino', 'holdem')).toBe('poker');
    expect(bgmSpaceFor('mahjong', 'mahjong')).toBe('mahjong');
    expect(bgmSpaceFor('slots', 'slot')).toBe('slot');
  });
  it('歩いている間は部屋で決める（カジノの部屋は THE SELECTION）', () => {
    expect(bgmSpaceFor('casino', null)).toBe('selection');
    expect(bgmSpaceFor('mahjong', null)).toBe('mahjong');
    expect(bgmSpaceFor('slots', null)).toBe('slot');
    for (const a of ['lobby', 'lounge', 'hall', 'corridor', 'market', null] as const) expect(bgmSpaceFor(a, null)).toBe('lounge');
  });
  it('地下2階の高級カジノを歩く間は GRAND CASINO。座ったら今までどおりその台のゲームの曲（統合カジノ G4）', () => {
    expect(bgmSpaceFor('grand', null)).toBe('grand');
    expect(bgmSpaceFor('grand', 'blackjack')).toBe('blackjack');
    expect(bgmSpaceFor('grand', 'holdem')).toBe('poker');
    expect(bgmSpaceFor('grand', 'slot')).toBe('slot');
  });
  it('ピットフォールに座ったら曲を止める（洞窟の環境音だけ。オーナーの判断 2026-12-15）', () => {
    expect(bgmSpaceFor('grand', 'pitfall')).toBeNull();
    expect(bgmSpaceFor('grand', null)).toBe('grand');
  });
  it('ルーレットに座ったら専用のタンゴ。歩いている間は今までどおり GRAND CASINO（統合カジノ G5）', () => {
    expect(bgmSpaceFor('grand', 'roulette')).toBe('roulette');
    expect(bgmSpaceFor('grand', null)).toBe('grand');
  });
  it('バカラに座ったら専用のボサノバ（統合カジノ G6）', () => {
    expect(bgmSpaceFor('grand', 'baccarat')).toBe('baccarat');
  });
  it('シックボーに座ったら専用の中華風の曲（統合カジノ G7）', () => {
    expect(bgmSpaceFor('grand', 'sicbo')).toBe('sicbo');
  });
  it('クラップスに座ったら専用のラスベガスのファンク（統合カジノ G8）', () => {
    expect(bgmSpaceFor('grand', 'craps')).toBe('craps');
  });
  it('VIP の部屋は夜のジャズ・ピアノトリオ。VIP の台に座ったら、その台のゲームの曲（統合カジノ G9）', () => {
    expect(bgmSpaceFor('vip', null)).toBe('vip');
    expect(bgmSpaceFor('vip', 'blackjack')).toBe('blackjack');
    expect(bgmSpaceFor('vip', 'roulette')).toBe('roulette');
    expect(bgmSpaceFor('vip', 'holdem')).toBe('poker');
  });
  it('SELECTION POKER に座ったら（観戦も）オーナーが作った曲', () => {
    expect(bgmSpaceFor('grand', 'selection')).toBe('gambit');
  });
  it('ニム零式に座ったら（観戦も）オーナーが作った曲', () => {
    expect(bgmSpaceFor('grand', 'nimzero')).toBe('nim');
  });
  it('14 の空間すべてに別の曲がある', () => {
    const titles = Object.values(TRACKS).map((t) => t.title);
    expect(new Set(titles).size).toBe(14);
    expect(titles).toEqual(['CASINO LOUNGE', 'THE SELECTION', 'BLACKJACK', 'POKER ROOM', 'MAHJONG ROOM', 'SLOT FLOOR', 'GRAND CASINO', 'ROULETTE TANGO', 'BACCARAT BOSSA', 'SIC BO SHANGHAI', 'CRAPS VEGAS FUNK', 'VIP MIDNIGHT TRIO', 'MILLIONTH SECOND GAMBIT', 'UNDER THE GREEN FELT']);
  });
});

describe('部屋の境目でゆれない', () => {
  const bgm = () => new UgBgm({ enabled: () => true, volume: () => 0.3, lowLoad: () => false });
  it('入ったときはすぐ、部屋を移ったら 0.6 秒続いてから切り替える', () => {
    const b = bgm();
    b.update('lounge', 0.016);
    expect(b.space).toBe('lounge');
    b.update('selection', 0.016);
    b.update('selection', 0.3);
    expect(b.space).toBe('lounge');
    b.update('selection', 0.35);
    expect(b.space).toBe('selection');
  });
  it('境目を行ったり来たりしても切り替わらない', () => {
    const b = bgm();
    b.update('lounge', 0.016);
    for (let i = 0; i < 40; i++) b.update(i % 20 < 10 ? 'selection' : 'lounge', 0.05);
    expect(b.space).toBe('lounge');
  });
  it('重い端末（1 コマ 2.5 秒。dt は 0.1 秒まで）でも、次のコマで切り替わる', () => {
    const b = bgm();
    b.update('selection', 0.1, 10);
    b.update('grand', 0.1, 12.5);
    expect(b.space).toBe('selection');
    b.update('grand', 0.1, 15);
    expect(b.space).toBe('grand');
  });
  it('軽い端末では今までどおり 0.6 秒待つ（境目でゆれない）', () => {
    const b = bgm();
    let t = 0;
    const step = (s: 'lounge' | 'selection', n: number) => {
      for (let i = 0; i < n; i++) b.update(s, 1 / 60, (t += 1 / 60));
    };
    step('lounge', 60);
    step('selection', 30);
    expect(b.space).toBe('lounge');
    step('lounge', 5);
    step('selection', 34);
    expect(b.space).toBe('lounge');
    step('selection', 6);
    expect(b.space).toBe('selection');
  });
  it('止める（地下を出る）のはすぐ', () => {
    const b = bgm();
    b.update('slot', 0.016);
    b.update(null, 0.016);
    expect(b.space).toBe(null);
  });
});

describe('和音・ボイシング', () => {
  it('名前から和音', () => {
    expect(chord('Bbm7')).toEqual({ root: 10, q: 'm7' });
    expect(chord('F#7alt')).toEqual({ root: 6, q: '7alt' });
    expect(chord('Eb')).toEqual({ root: 3, q: 'maj7' });
    expect(chord('Dm')).toEqual({ root: 2, q: 'm' });
    expect(() => chord('H7')).toThrow();
  });
  it('ファンクの属七（統合カジノ G8）: E9 は 3・7・9 度、E7♯9 は長 3 度と ♯9（短 3 度）が両方入る', () => {
    expect(chord('E9')).toEqual({ root: 4, q: '9' });
    expect(chord('B7s9')).toEqual({ root: 11, q: '7s9' });
    let prev: number[] | null = null;
    for (let i = 0; i < 40; i++) {
      const c = chord(i % 2 ? 'E9' : 'A9');
      prev = voicing(c, 66, prev);
      const pcs = prev.map((m) => (((m - c.root) % 12) + 12) % 12);
      for (const x of pcs) expect([4, 7, 10, 2]).toContain(x);
      expect(pcs).toContain(4);
      expect(pcs).toContain(10);
      expect(pcs).toContain(2);
    }
    prev = null;
    for (const name of ['E7s9', 'B7s9', 'C7s9', 'D7s9']) {
      const c = chord(name);
      prev = voicing(c, 68, prev);
      const pcs = prev.map((m) => (((m - c.root) % 12) + 12) % 12);
      for (const x of pcs) expect([4, 7, 10, 3]).toContain(x);
      expect(pcs).toContain(4);
      expect(pcs).toContain(3);
    }
  });
  it('短三和音の旋律は和声的短音階（D マイナーなら C# へ寄る）', () => {
    const sc = scaleNotes(chord('Dm'), 60, 71).map((m) => m % 12);
    expect(sc).toContain(1);
    expect(sc).not.toContain(0);
    expect(new Set(sc)).toEqual(new Set([2, 4, 5, 7, 9, 10, 1]));
  });
  it('ボイシングは和音の音と 9・13 度だけで、真ん中のあたりにあり、前の和音から大きく動かない', () => {
    const r = seeded(5);
    let prev: number[] | null = null;
    const names = ['Fmaj7', 'Gm7', 'C7', 'Am7', 'D7b9', 'Bbm7', 'Eb7', 'Em7b5', 'A7alt', 'G7sus', 'Cmadd9', 'Dm6', 'Dm', 'Gm'];
    for (let i = 0; i < 200; i++) {
      const c = chord(names[Math.floor(r() * names.length)]!);
      const v = voicing(c, 62, prev);
      const allowed = new Set([...QUALITY[c.q].a, ...QUALITY[c.q].b].map((x) => (c.root + x) % 12));
      for (const m of v) expect(allowed.has(m % 12)).toBe(true);
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      expect(Math.abs(mean - 62)).toBeLessThanOrEqual(7);
      if (prev) expect(Math.abs(v[0]! - prev[0]!)).toBeLessThanOrEqual(9);
      prev = v;
    }
  });
});

describe('ウォーキングベース', () => {
  const f = form(['Fmaj7', 'Fmaj7', 'Gm7', 'C7', 'Am7', 'D7b9', 'Gm7', 'C7sus C7', 'Fmaj7', 'F7', 'Bbmaj7', 'Bbm7 Eb7', 'Am7', 'D7', 'Gm7 C7', 'Fmaj7 C7']);
  it('和音の頭は根音、次の和音の前は半音か 5 度で寄る。範囲の中', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const r = seeded(seed);
      let prev = 41;
      for (let bar = 0; bar < 64; bar++) {
        const cs = f[bar % f.length]!;
        const next = chordAt(f, bar + 1, 0);
        const ms = walkBar(r, cs, next, prev);
        expect(ms).toHaveLength(4);
        for (const m of ms) {
          expect(m).toBeGreaterThanOrEqual(31);
          expect(m).toBeLessThanOrEqual(50);
        }
        const per = 4 / cs.length;
        cs.forEach((c, k) => {
          expect(((ms[k * per]! % 12) + 12) % 12).toBe(c.root);
          const nx = k + 1 < cs.length ? cs[k + 1]! : next;
          const last = ms[k * per + per - 1]!;
          const d = (((last - nx.root) % 12) + 12) % 12;
          // 半音下・半音上・5 度（または同じ高さを避けた半音下）
          expect([11, 1, 7]).toContain(d);
        });
        // 跳びすぎない（小節の中は 9 半音まで。和音の頭は範囲に収めるためオクターブまで）
        for (let k = 1; k < 4; k++) expect(Math.abs(ms[k]! - ms[k - 1]!)).toBeLessThanOrEqual(k % per === 0 ? 12 : 9);
        prev = ms[3]!;
      }
    }
  });
});

describe('旋律の句', () => {
  it('範囲の中、時間の順、最後の休みを守り、最後は和音の音', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const r = seeded(seed);
      const c = chord(['Cm7', 'F7', 'Bbmaj7', 'Ebmaj7'][seed % 4]!);
      const notes = phrase(r, { bars: 4, chordAt: () => c, lo: 60, hi: 79, density: 0.4, restEnd: 2 });
      expect(notes.length).toBeGreaterThan(2);
      let t = -1;
      for (const n of notes) {
        expect(n.m).toBeGreaterThanOrEqual(60);
        expect(n.m).toBeLessThanOrEqual(79);
        expect(n.beat).toBeGreaterThan(t);
        expect(n.dur).toBeGreaterThan(0);
        expect(n.beat).toBeLessThan(14);
        expect(n.vel).toBeGreaterThan(0);
        expect(n.vel).toBeLessThanOrEqual(1);
        t = n.beat;
      }
      const last = notes[notes.length - 1]!;
      expect(chordTones(c, 0, 127)).toContain(last.m);
    }
  });
});

describe('タンゴの旋律の句（ルーレットの曲。統合カジノ G5）', () => {
  const f = form(['Dm', 'Dm', 'Bbmaj7', 'A7b9', 'Gm6', 'Dm', 'Em7b5 A7b9', 'Dm']);
  it('範囲の中・時間の順・4 小節に収まり、最後は伸ばした和音の音。大きな跳躍のあとは戻る向き', () => {
    let leaps = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const r = seeded(seed);
      const base = (seed % 2) * 4;
      const ca = (b: number) => chordAt(f, base + Math.floor(b / 4), b % 4);
      const notes = tangoPhrase(r, { bars: 4, chordAt: ca, lo: 62, hi: 84, start: 69 });
      expect(notes.length).toBeGreaterThan(3);
      let t = -1;
      for (const n of notes) {
        expect(n.m).toBeGreaterThanOrEqual(62);
        expect(n.m).toBeLessThanOrEqual(84);
        expect(n.beat).toBeGreaterThan(t);
        expect(n.beat + n.dur).toBeLessThanOrEqual(16 + 1e-9);
        expect(n.vel).toBeGreaterThan(0);
        expect(n.vel).toBeLessThanOrEqual(1);
        t = n.beat;
      }
      const last = notes[notes.length - 1]!;
      expect(last.beat).toBeGreaterThanOrEqual(12);
      expect(last.dur).toBeGreaterThanOrEqual(2);
      expect(chordTones(ca(last.beat), 0, 127)).toContain(last.m);
      for (let i = 1; i + 1 < notes.length; i++) {
        const jump = notes[i]!.m - notes[i - 1]!.m;
        if (Math.abs(jump) >= 7) {
          leaps++;
          // 跳んだら次は同じ向きへ大きく進まない
          expect(Math.sign(notes[i + 1]!.m - notes[i]!.m) === Math.sign(jump) && Math.abs(notes[i + 1]!.m - notes[i]!.m) > 2).toBe(false);
        }
      }
    }
    // ときどき大きく跳ぶ（タンゴらしい表情）
    expect(leaps).toBeGreaterThan(10);
  });
});

describe('ボサノバの旋律の句（バカラの曲。統合カジノ G6）', () => {
  const f = form(['Gmaj7', 'Gmaj7', 'Cmaj7', 'Cm6', 'Bm7', 'E7b9', 'Am7', 'D7sus D7b9']);
  it('範囲の中・重ならずに時間の順・4 小節に収まり、最後は伸ばした和音の音。4 拍目の裏は次の小節の和音へ食い込み、同じ音を続けることもある', () => {
    let antic = 0;
    let repeats = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const r = seeded(seed);
      const base = (seed % 2) * 4;
      const ca = (b: number) => chordAt(f, base + Math.floor(b / 4), b % 4);
      const notes = bossaPhrase(r, { bars: 4, chordAt: ca, lo: 62, hi: 81, start: 72 });
      expect(notes.length).toBeGreaterThan(3);
      let end = 0;
      notes.forEach((n, i) => {
        expect(n.m).toBeGreaterThanOrEqual(62);
        expect(n.m).toBeLessThanOrEqual(81);
        expect(n.beat).toBeGreaterThanOrEqual(end - 1e-9);
        expect(n.dur).toBeGreaterThan(0);
        expect(n.vel).toBeGreaterThan(0);
        expect(n.vel).toBeLessThanOrEqual(1);
        end = n.beat + n.dur;
        if (n.beat % 4 === 3.5 && n.dur >= 1.5) {
          // 長く伸ばす食い込みの音は、次の小節の和音の音
          antic++;
          expect(chordTones(ca(n.beat + 0.5), 0, 127)).toContain(n.m);
        }
        if (i > 0 && notes[i - 1]!.m === n.m) repeats++;
      });
      expect(end).toBeLessThanOrEqual(16 + 1e-9);
      const last = notes[notes.length - 1]!;
      expect(last.beat).toBeGreaterThanOrEqual(11.5);
      expect(last.dur).toBeGreaterThanOrEqual(2);
      expect(chordTones(ca(last.beat % 4 === 3.5 ? last.beat + 0.5 : last.beat), 0, 127)).toContain(last.m);
    }
    expect(antic).toBeGreaterThan(10);
    expect(repeats).toBeGreaterThan(10);
  });
});

describe('中華風の旋律の句（シックボーの曲。統合カジノ G7）', () => {
  const f = form(['Em7', 'Em7', 'Cmaj7', 'D7sus', 'Em7', 'Bm7', 'Cmaj7 D7sus', 'Em7']);
  const PENTA = [4, 7, 9, 11, 2];
  it('五音音階（E G A B D）の音だけ・範囲の中・重ならずに時間の順・4 小節に収まり、最後は決めた音名で伸ばす（和音の音を先に）。跳んでも 5 度まで', () => {
    let calls = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const r = seeded(seed);
      const base = (seed % 2) * 4;
      const endPcs = base === 0 ? [9, 2] : [4];
      const ca = (b: number) => chordAt(f, base + Math.floor(b / 4), b % 4);
      const notes = pentaPhrase(r, { bars: 4, chordAt: ca, lo: 64, hi: 84, start: 71, pcs: PENTA, endPcs });
      expect(notes.length).toBeGreaterThan(4);
      let end = 0;
      notes.forEach((n, i) => {
        expect(PENTA).toContain(n.m % 12);
        expect(n.m).toBeGreaterThanOrEqual(64);
        expect(n.m).toBeLessThanOrEqual(84);
        expect(n.beat).toBeGreaterThanOrEqual(end - 1e-9);
        expect(n.dur).toBeGreaterThan(0);
        expect(n.vel).toBeGreaterThan(0);
        expect(n.vel).toBeLessThanOrEqual(1);
        if (i > 0) expect(Math.abs(n.m - notes[i - 1]!.m)).toBeLessThanOrEqual(7);
        end = n.beat + n.dur;
      });
      expect(end).toBeLessThanOrEqual(16 + 1e-9);
      const last = notes[notes.length - 1]!;
      expect(last.beat).toBeGreaterThanOrEqual(12);
      expect(last.dur).toBeGreaterThanOrEqual(2.5);
      expect(endPcs).toContain(last.m % 12);
      expect(chordTones(ca(last.beat), 0, 127)).toContain(last.m);
      // 3 小節目が 1 小節目の型（拍と長さ）を繰り返す（呼びかけと答え）
      const cell = (bar: number) => notes.filter((n) => n.beat >= bar * 4 && n.beat < bar * 4 + 4).map((n) => `${n.beat - bar * 4}:${n.dur}`).join(',');
      if (cell(0) === cell(2)) calls++;
    }
    expect(calls).toBeGreaterThan(20);
  });
});

describe('ファンクの金管のリフ（クラップスの曲。統合カジノ G8）', () => {
  const f = form(['E9', 'E9', 'A9', 'A9', 'E9', 'G9 A9', 'C9 B7s9', 'E7s9']);
  const BLUES = [4, 7, 9, 10, 11, 2];
  it('E のブルース音階（E G A B♭ B D）の音だけ・範囲の中・重ならずに時間の順・小節に収まり、16 分の裏から食う音があり、最後は決めた音名で 2 拍以上伸ばす', () => {
    let offbeats = 0;
    let total = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const r = seeded(seed);
      const bars = seed % 3 === 0 ? 4 : 2;
      const base = seed % 2 ? 0 : 4;
      const ca = (b: number) => chordAt(f, base + Math.floor(b / 4), b % 4);
      const endPcs = base === 0 ? [4, 11] : [9, 4, 7];
      const notes = pentaPhrase(r, { bars, chordAt: ca, lo: 64, hi: 79, start: 71, pcs: BLUES, endPcs, cells: FUNK_CELLS, ends: bars === 2 ? FUNK_ENDS : undefined });
      expect(notes.length).toBeGreaterThan(3);
      let end = 0;
      for (const n of notes) {
        expect(BLUES).toContain(n.m % 12);
        expect(n.m).toBeGreaterThanOrEqual(64);
        expect(n.m).toBeLessThanOrEqual(79);
        expect(n.beat).toBeGreaterThanOrEqual(end - 1e-9);
        expect(n.dur).toBeGreaterThan(0);
        // 16 分の格子の上
        expect(Math.abs(n.beat * 4 - Math.round(n.beat * 4))).toBeLessThan(1e-9);
        if (n.beat % 0.5 !== 0) offbeats++;
        total++;
        end = n.beat + n.dur;
      }
      expect(end).toBeLessThanOrEqual(bars * 4 + 1e-9);
      const last = notes[notes.length - 1]!;
      expect(last.beat).toBeGreaterThanOrEqual((bars - 1) * 4);
      expect(last.dur).toBeGreaterThanOrEqual(2);
      expect(endPcs).toContain(last.m % 12);
    }
    // 16 分の裏（1 拍の 2 つ目・4 つ目）から入る音が多い（ファンクのずれ）
    expect(offbeats / total).toBeGreaterThan(0.25);
  });
});

describe('楽器の音（合成）', () => {
  // 3 つ目: 消えていくかを比べる窓（秒）。null は伸ばしたままの波形（鳴らすときに長さを切る。最後だけ消えていればよい）
  const insts: [Inst, number[], number | null][] = [
    ['piano', [36, 48, 60, 72, 84], 0.2],
    ['rhodes', [48, 60, 72], 0.2],
    ['bass', [31, 36, 43, 50], 0.2],
    ['guitar', [52, 60, 69, 76], 0.2],
    ['nylon', [43, 52, 60, 69, 79], 0.2],
    ['koto', [57, 62, 69, 81], 0.2],
    ['stacc', [55, 62, 69, 79], 0.08],
    ['reed', [60, 67, 74, 84], null],
    ['pipa', [52, 59, 64, 71, 79], 0.2],
    ['yangqin', [55, 64, 71, 79, 88], 0.2],
    ['ebass', [28, 33, 40, 45], 0.2],
    ['pop', [40, 45, 52], 0.2],
    ['fgtr', [56, 62, 68, 74], 0.2],
    ['clav', [60, 66, 72], 0.2],
    ['brass', [50, 62, 69, 76, 81], null],
  ];
  for (const [inst, ms, win] of insts) {
    it(`${inst}: 音の高さが合っている（±12 セント）・割れない・消えていく`, () => {
      const sr = INST_SR[inst];
      for (const m of ms) {
        const d = renderInst(inst, m, sr);
        let peak = 0;
        for (const x of d) {
          expect(Number.isFinite(x)).toBe(true);
          peak = Math.max(peak, Math.abs(x));
        }
        expect(peak).toBeLessThanOrEqual(0.51);
        expect(Math.abs(cents(pitchOf(d, sr, mtof(m)), mtof(m)))).toBeLessThan(12);
        const rms = (a: number, b: number) => Math.sqrt(d.subarray(a, b).reduce((s, x) => s + x * x, 0) / (b - a));
        if (win !== null) expect(rms(d.length - Math.floor(sr * win), d.length)).toBeLessThan(rms(0, Math.floor(sr * win)) * 0.25);
        else expect(Math.abs(d[d.length - 1]!)).toBeLessThan(0.01);
      }
      // 音をその場で合成して高さを測るので重い（CI の遅いマシンでは 5 秒を超える）
    }, 60_000);
  }
  it('ベル・シンセの粒・シンセベース・打楽器も、数値が壊れず割れない', () => {
    const all: Float32Array[] = [renderInst('bell', 84, 32000), renderPluck(70, 32000, 0.5, true), renderPluck(80, 32000, 1, false), renderSynthBass(29, 24000, 0.25), renderSynthBass(41, 24000, 1)];
    for (const id of ['kickSoft', 'kickE', 'brushTap', 'brushSwish', 'ride', 'hatPedal', 'hatC', 'hatO', 'rim', 'clap', 'tick', 'tomLow', 'scrape', 'tanggu', 'woodBlock', 'bo', 'snare', 'crash', 'cowbell', 'scratch'] as DrumId[]) all.push(renderDrum(id, 32000));
    for (const d of all) {
      let peak = 0;
      let bad = 0;
      for (const x of d) {
        if (!Number.isFinite(x)) bad++;
        peak = Math.max(peak, Math.abs(x));
      }
      expect(bad).toBe(0);
      expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThanOrEqual(0.61);
    }
  });
});
