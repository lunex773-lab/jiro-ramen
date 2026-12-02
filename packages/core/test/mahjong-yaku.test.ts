// 麻雀の役・符・点数（地下の計画 2026-12-01。ネット麻雀の標準）: 決まった手で、役・翻・符・基本点を確かめる
import { describe, expect, it } from 'vitest';
import { ceil100, decompose, isWinShape, scoreWin, waitsOf, countsOf, type Meld, type WinContext } from '../src';

/** "123m456p789s1122z" → 牌の id（0 は赤五。同じ種類は別の id を使う） */
function tiles(s: string): number[] {
  const used = new Map<number, number>();
  const out: number[] = [];
  let digits: string[] = [];
  for (const ch of s) {
    if (/[0-9]/.test(ch)) {
      digits.push(ch);
      continue;
    }
    const base = { m: 0, p: 9, s: 18, z: 27 }[ch]!;
    for (const d of digits) {
      const red = d === '0';
      const kind = base + (red ? 5 : Number(d)) - 1;
      if (red) {
        out.push(kind * 4);
        continue;
      }
      const n = used.get(kind) ?? (kind === 4 || kind === 13 || kind === 22 ? 1 : 0);
      used.set(kind, n + 1);
      out.push(kind * 4 + n);
    }
    digits = [];
  }
  return out;
}

function ctx(closed: string, win: string, o: Partial<WinContext> = {}): WinContext {
  const c = tiles(closed);
  const w = tiles(win)[0]!;
  // 和了牌は同じ種類の、手の中にまだない id にする
  const wk = Math.floor(w / 4);
  let winTile = wk * 4 + 3;
  while (c.includes(winTile)) winTile--;
  return { closed: [...c, winTile], melds: [], winTile, tsumo: false, seatWind: 28, roundWind: 27, riichi: false, doubleRiichi: false, ippatsu: false, haitei: false, houtei: false, rinshan: false, chankan: false, tenhou: false, chiihou: false, dora: [], ura: [], dealer: false, ...o };
}

const names = (r: ReturnType<typeof scoreWin>) => r!.yaku.map((y) => y.name);

describe('麻雀の役と点数', () => {
  it('形: 4面子1雀頭・七対子・国士無双。待ち', () => {
    expect(isWinShape(countsOf(tiles('123m456p789s11122z')))).toBe(true);
    expect(decompose(countsOf(tiles('111222333m44455p'))).length).toBeGreaterThan(1);
    expect(isWinShape(countsOf(tiles('1122m3344p5566s77z')))).toBe(true);
    expect(isWinShape(countsOf(tiles('19m19p19s12345677z')))).toBe(true);
    expect(waitsOf(countsOf(tiles('1112345678999m'))).length).toBe(9);
    expect(waitsOf(countsOf(tiles('23m456p789s11122z')))).toEqual([0, 3]);
  });

  it('立直・門前清自摸和・平和・断幺九（20符4翻）。ロンの平和は30符', () => {
    const r = scoreWin(ctx('234m567m345p67s55p', '8s', { tsumo: true, riichi: true }))!;
    expect(names(r).sort()).toEqual(['立直', '門前清自摸和', '平和', '断幺九'].sort());
    expect(r.fu).toBe(20);
    expect(r.han).toBe(4);
    expect(r.base).toBe(1280);
    // 子のツモ: 親 2,600・子 1,300
    expect(ceil100(r.base * 2)).toBe(2600);
    const ron = scoreWin(ctx('234m567m345p67s55p', '8s', { riichi: true }))!;
    expect(ron.fu).toBe(30);
    expect(ceil100(ron.base * 4)).toBe(3900);
  });

  it('符: 嵌張・役牌の暗刻・単騎。七対子は25符。鳴いた平和形のロンは30符', () => {
    // 中の暗刻（8符）・嵌張（2符）・門前ロン（10符）: 20+10+8+2 = 40符
    const r = scoreWin(ctx('13m456p789s55s777z', '2m'))!;
    expect(names(r)).toEqual(['役牌 中']);
    expect(r.fu).toBe(40);
    const c = scoreWin(ctx('1122m3344p5566s7z', '7z'))!;
    expect(names(c)).toContain('七対子');
    expect(c.fu).toBe(25);
    // 鳴いた手（喰いタン）
    const chi: Meld = { type: 'chi', kind: 1, tiles: tiles('234m'), from: 3, called: 4 };
    const open = scoreWin({ ...ctx('567m345p67s55p', '8s'), melds: [chi] })!;
    expect(names(open)).toEqual(['断幺九']);
    expect(open.fu).toBe(30);
  });

  it('役がなければ和了れない（ドラだけ・鳴いた手）', () => {
    const chi: Meld = { type: 'chi', kind: 0, tiles: tiles('123m'), from: 3, called: 0 };
    expect(scoreWin({ ...ctx('456p789s11z234s9p', '9p', { dora: [8] }), melds: [chi] })).toBeNull();
  });

  it('満貫・跳満・倍満・数え役満。赤ドラ・ドラ・裏ドラ', () => {
    // 清一色（6翻）・一気通貫 = 倍満（1112345678999m + 5m は九蓮宝燈になるので別の手）
    expect(scoreWin(ctx('1112345678999m', '5m'))!.yaku.map((y) => y.name)).toEqual(['九蓮宝燈']);
    const r = scoreWin(ctx('1234567892344m', '4m'))!;
    expect(names(r)).toContain('清一色');
    expect(r.base).toBeGreaterThanOrEqual(3000);
    // 赤ドラ（赤五萬）とドラ
    const d = scoreWin(ctx('234m067m345p67s55p', '8s', { riichi: true, tsumo: true, dora: [23] }))!;
    expect(d.yaku.find((y) => y.name === '赤ドラ')?.han).toBe(1);
    expect(d.yaku.find((y) => y.name === 'ドラ')?.han).toBe(1);
    // 立直・門前清自摸和・平和・断幺九・赤ドラ・ドラ = 6翻（跳満）
    expect(d.limit).toBe('跳満');
    // 裏ドラはリーチのときだけ
    const u = scoreWin(ctx('234m567m345p67s55p', '8s', { riichi: true, ura: [13] }))!;
    expect(u.yaku.find((y) => y.name === '裏ドラ')?.han).toBe(3);
    const nu = scoreWin({ ...ctx('234m567m345p67s55p', '8s', { ura: [13] }), riichi: false, tsumo: true })!;
    expect(nu.yaku.find((y) => y.name === '裏ドラ')).toBeUndefined();
  });

  it('役満: 国士無双・四暗刻（ツモ。ロンは三暗刻と対々和）・大三元', () => {
    expect(scoreWin(ctx('19m19p19s1234567z', '1m'))!.yakuman).toBe(1);
    const sa = scoreWin(ctx('111m222p333s44z55z', '5z', { tsumo: true }))!;
    expect(names(sa)).toContain('四暗刻');
    const ron = scoreWin(ctx('111m222p333s44z55z', '5z'))!;
    expect(ron.yakuman).toBe(0);
    expect(names(ron)).toEqual(expect.arrayContaining(['三暗刻', '対々和']));
    const ds = scoreWin(ctx('555666777z12m99p', '3m'))!;
    expect(names(ds)).toEqual(['大三元']);
    expect(ds.base).toBe(8000);
  });

  it('一気通貫・三色同順・混一色・一盃口・役牌（自風・場風）', () => {
    const it1 = scoreWin(ctx('123456789m11z23p', '1p'))!;
    expect(names(it1)).toContain('一気通貫');
    const sanshoku = scoreWin(ctx('123m123p123s789m5p', '5p'))!;
    expect(names(sanshoku)).toContain('三色同順');
    const hon = scoreWin(ctx('123345m111z555z9m', '9m'))!;
    expect(names(hon)).toEqual(expect.arrayContaining(['混一色', '場風 東', '役牌 白']));
    const iip = scoreWin(ctx('112233m456p78s99s', '9s'))!;
    expect(names(iip)).toContain('一盃口');
  });
});
