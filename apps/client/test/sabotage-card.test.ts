import { describe, expect, it } from 'vitest';
import type { SabotageCard } from '@jiro/core';
import { sabotageLines } from '../src/ui/sabotage-card';

const base: SabotageCard = { id: 'sb1', day: 12, storeId: 'st1', storeName: '駅前店', level: 1, success: true };

describe('緑色の魔人の知らせのカードの本文（統合修正 v2.0 VIP-006）', () => {
  it('営業妨害: 店の名前と、いつまで来客が何%減るか・評判の下がり方', () => {
    const t = sabotageLines({ ...base, harassUntil: 18 }).join('\n');
    expect(t).toContain('駅前店に現れて客を脅し');
    expect(t).toContain('18日目まで来客が 30% 減り');
    expect(t).toContain('評判が 0.3 下がりました');
  });

  it('強盗: 奪われた額とけが人（奪えるお金がなかったときはそう書く）', () => {
    const t = sabotageLines({ ...base, level: 2, robbed: 3_200_000, injured: 2 }).join('\n');
    expect(t).toContain('奪われた額: ¥3,200,000');
    expect(t).toContain('従業員 2人 がけが');
    expect(sabotageLines({ ...base, level: 2, robbed: 0, injured: 0 }).join('\n')).toContain('奪われたお金はありませんでした');
  });

  it('店舗破壊: 再建費と工事の日数、払う場所', () => {
    const t = sabotageLines({ ...base, level: 3, rebuild: 2_500_000 }).join('\n');
    expect(t).toContain('再建費 ¥2,500,000');
    expect(t).toContain('7営業日の工事');
    expect(t).toContain('会社のタブ');
  });

  it('失敗: 被害はない（依頼した会社の名前はどの場合も出さない）', () => {
    for (const level of [1, 2, 3] as const) {
      const t = sabotageLines({ ...base, level, success: false }).join('\n');
      expect(t).toContain('追い返しました');
      expect(t).toContain('被害はありませんでした');
    }
  });
});
