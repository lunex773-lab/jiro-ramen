// 緑色の魔人の合成の声（残りの課題 d。2026-12-16）: 壊れず・割れず・最後は消え、同じ波形になり、種類ごとに違う。
//   高笑いは区切れた 7 つ以上の「ハ」、うなりは低い声（基本周波数 50〜90 Hz）
import { describe, expect, it } from 'vitest';
import { DEMON_VOICE_KINDS, renderDemonVoice } from '../src/audio/demon-voice';
import { renderSfx, SFX_PRIORITY } from '../src/audio/casino-synth';

const SR = 22050;

/** 10 ms ごとの音量 */
function envelope(d: Float32Array, sr: number): number[] {
  const w = Math.floor(sr * 0.01);
  const out: number[] = [];
  for (let i = 0; i + w <= d.length; i += w) {
    let s = 0;
    for (let j = i; j < i + w; j++) s += d[j]! * d[j]!;
    out.push(Math.sqrt(s / w));
  }
  return out;
}

/** 声の高さの目安（自己相関がいちばん大きい周期） */
function pitch(d: Float32Array, sr: number, from: number, to: number): number {
  const a = Math.floor(from * sr);
  const seg = d.subarray(a, a + Math.floor(0.2 * sr));
  let best = 0;
  let bestLag = 0;
  for (let lag = Math.floor(sr / 300); lag <= Math.floor(sr / 40); lag++) {
    let s = 0;
    for (let i = 0; i + lag < seg.length; i++) s += seg[i]! * seg[i + lag]!;
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  return sr / bestLag;
}

describe('緑色の魔人の合成の声', () => {
  it('どの声も数値が壊れず、決めた大きさまでで、2.5 秒以内に終わり、最後は無音。同じ引数なら同じ波形', () => {
    for (const k of DEMON_VOICE_KINDS) {
      const d = renderDemonVoice(k, SR, 0.6);
      let peak = 0;
      for (const x of d) {
        expect(Number.isFinite(x), k).toBe(true);
        peak = Math.max(peak, Math.abs(x));
      }
      expect(peak, k).toBeGreaterThan(0.55);
      expect(peak, k).toBeLessThanOrEqual(0.6 + 1e-6);
      expect(d.length / SR, k).toBeLessThanOrEqual(2.5);
      expect(Math.max(...Array.from(d.subarray(d.length - Math.floor(SR * 0.005)), Math.abs)), k).toBeLessThan(0.02);
      expect(Array.from(renderDemonVoice(k, SR, 0.6).subarray(0, 400))).toEqual(Array.from(d.subarray(0, 400)));
    }
  });

  it('種類ごとに違う声（長さか波形が違う）', () => {
    const all = DEMON_VOICE_KINDS.map((k) => renderDemonVoice(k, SR));
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i]!;
        const b = all[j]!;
        const differ = a.length !== b.length || a.some((x, n) => Math.abs(x - b[n]!) > 0.05);
        expect(differ, `${DEMON_VOICE_KINDS[i]} / ${DEMON_VOICE_KINDS[j]}`).toBe(true);
      }
  });

  it('高笑いは区切れた「ハ」が 7 つ以上続く。うなりは低い声（50〜90 Hz）、ヒャハハは高めの声', () => {
    const env = envelope(renderDemonVoice('laugh', SR), SR);
    const top = Math.max(...env);
    let bursts = 0;
    let on = false;
    for (const v of env) {
      if (!on && v > top * 0.35) {
        on = true;
        bursts++;
      } else if (on && v < top * 0.12) on = false;
    }
    expect(bursts).toBeGreaterThanOrEqual(7);
    const g = pitch(renderDemonVoice('growl', SR), SR, 0.4, 0.6);
    expect(g).toBeGreaterThan(50);
    expect(g).toBeLessThan(90);
    expect(pitch(renderDemonVoice('cackle', SR), SR, 0.05, 0.2)).toBeGreaterThan(150);
  });

  it('VIP の魔人の含み笑い・高笑いは地下の効果音の決まり（割れない・大事さ 1）を守る', () => {
    for (const id of ['dmChuckle', 'dmLaugh'] as const) {
      const d = renderSfx(id);
      const peak = Math.max(...Array.from(d, Math.abs));
      expect(peak).toBeGreaterThan(0.1);
      expect(peak).toBeLessThanOrEqual(0.62);
      expect(SFX_PRIORITY[id]).toBe(1);
    }
  });
});
