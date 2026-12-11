import { describe, expect, it } from 'vitest';
import { BIGWIN, bigWinFor, bigWinList, bigWinPush, bigWinRank, bigWinToMarket, createMarket, ugJackpotNews, yenShort, type BigWin } from '../src';

const win = (id: string, at: number, extra: Partial<BigWin> = {}): BigWin => ({ id, k: 'big', pid: 'p', name: 'A', game: 'blackjack', tb: 'bj1', yen: 100_000_000, lv: 1, at, ...extra });

describe('大当たりの通知（統合カジノ G3）', () => {
  it('ランクは BIG WIN 1億・MEGA WIN 10億・JACKPOT 100億（境目は以上）', () => {
    expect(bigWinRank(99_999_999)).toBeNull();
    expect(bigWinRank(100_000_000)).toBe('big');
    expect(bigWinRank(999_999_999)).toBe('big');
    expect(bigWinRank(1_000_000_000)).toBe('mega');
    expect(bigWinRank(10_000_000_000)).toBe('jackpot');
  });

  it('地下1階は1億から、地下2階（高級カジノ・VIP）は10億から通知する。スロットの収支は通知しない（JP は別枠）', () => {
    expect(bigWinFor(1, 99_999_999, 'blackjack')).toBeNull();
    expect(bigWinFor(1, 100_000_000, 'blackjack')).toBe('big');
    expect(bigWinFor(1, 2_500_000_000, 'mahjong')).toBe('mega');
    expect(bigWinFor(2, 999_999_999, 'blackjack')).toBeNull();
    expect(bigWinFor(2, 1_000_000_000, 'holdem')).toBe('mega');
    expect(bigWinFor(2, 12_000_000_000, 'chinchiro')).toBe('jackpot');
    expect(bigWinFor(1, 50_000_000_000, 'slot')).toBeNull();
    expect(bigWinFor(1, -200_000_000, 'blackjack')).toBeNull();
    expect(bigWinFor(1, Number.NaN, 'blackjack')).toBeNull();
    expect(BIGWIN.floorMin).toEqual({ 1: 100_000_000, 2: 1_000_000_000 });
  });

  it('地上の市場の画面には MEGA WIN 以上と JP だけ', () => {
    expect(bigWinToMarket({ k: 'big', yen: 900_000_000 })).toBe(false);
    expect(bigWinToMarket({ k: 'mega', yen: 1_000_000_000 })).toBe(true);
    expect(bigWinToMarket({ k: 'jackpot', yen: 10_000_000_000 })).toBe(true);
    expect(bigWinToMarket({ k: 'jp', yen: 1_200_000 })).toBe(true);
  });

  it('記録は新しい順に 20 件。同じイベント ID は一度だけ', () => {
    const list: BigWin[] = [];
    for (let i = 0; i < 25; i++) expect(bigWinPush(list, win(`e${i}`, 1000 + i))).toBe(true);
    expect(list).toHaveLength(20);
    expect(list[0]!.id).toBe('e24');
    expect(list[19]!.id).toBe('e5');
    expect(bigWinPush(list, win('e24', 5000))).toBe(false);
    expect(list).toHaveLength(20);
    // 壊れた行は読み捨てる
    expect(bigWinList([win('a', 1), { id: 'x' }, null, 'y', { ...win('b', 2), k: 'zzz' }])).toEqual([win('a', 1)]);
    expect(bigWinList('nope')).toEqual([]);
  });

  it('地上の知らせ: JP は今までどおり、大当たりは種類・ゲーム・階つき。最大 10 件', () => {
    const m = createMarket({ id: 'm', name: 'm', seed: 1, now: 0, creator: { ownerId: 'u1', companyName: 'x' } });
    ugJackpotNews(m, 'A亭', 1_200_000, 10);
    ugJackpotNews(m, 'B亭', 1_500_000_000, 20, { k: 'mega', game: 'ブラックジャック', lv: 2 });
    expect(m.ugJackpots).toEqual([
      { name: 'A亭', yen: 1_200_000, at: 10 },
      { name: 'B亭', yen: 1_500_000_000, at: 20, k: 'mega', game: 'ブラックジャック', lv: 2 },
    ]);
    for (let i = 0; i < 12; i++) ugJackpotNews(m, 'C', 1, 100 + i);
    expect(m.ugJackpots).toHaveLength(10);
  });

  it('短い円の書き方', () => {
    expect(yenShort(123_456_789)).toBe('1.2億');
    expect(yenShort(3_500_000_000)).toBe('35億');
    expect(yenShort(12_345_000_000)).toBe('123億');
    expect(yenShort(12_000_000)).toBe('1,200万');
    expect(yenShort(980)).toBe('980');
  });
});
