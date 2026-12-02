// 麻雀の役・符・点数（日本式リーチ麻雀。地下の計画 2026-12-01「ネット麻雀の標準」）。
// 喰いタン・後付けあり。赤ドラ・裏ドラ・カンドラ。数え役満あり（13 翻以上）。ダブル役満はなし（役満を重ねるのはあり）。
// 和了の形の分け方と、和了牌がどの面子に入ったか（符・平和・暗刻が変わる）をすべて試し、一番高いものにする

import { decompose, isChiitoi, isKokushi, type Block } from './hand';
import { countsOf, isDragon, isHonor, isRed, isSimple, isTermOrHonor, isTerminal, kindOf, suitOf } from './tiles';

export type MeldType = 'chi' | 'pon' | 'minkan' | 'ankan' | 'kakan';

export interface Meld {
  type: MeldType;
  /** 順子は一番小さい牌の種類、刻子・槓子はその牌の種類 */
  kind: number;
  tiles: number[];
  /** 鳴いた相手の席（暗槓は null） */
  from: number | null;
  /** 鳴いた牌 */
  called: number | null;
}

export interface WinContext {
  /** 手の中の牌（和了牌を含む） */
  closed: number[];
  melds: Meld[];
  winTile: number;
  tsumo: boolean;
  /** 自風・場風（27〜30） */
  seatWind: number;
  roundWind: number;
  riichi: boolean;
  doubleRiichi: boolean;
  ippatsu: boolean;
  haitei: boolean;
  houtei: boolean;
  rinshan: boolean;
  chankan: boolean;
  tenhou: boolean;
  chiihou: boolean;
  /** ドラの種類（表示牌の次。カンドラを含む） */
  dora: number[];
  /** 裏ドラの種類（リーチのときだけ数える） */
  ura: number[];
  dealer: boolean;
}

export interface YakuItem {
  name: string;
  han: number;
}

export interface WinResult {
  yaku: YakuItem[];
  han: number;
  fu: number;
  /** 役満の数（0 なら通常の役） */
  yakuman: number;
  /** 基本点（満貫 2,000・跳満 3,000・倍満 4,000・三倍満 6,000・役満 8,000 × 数） */
  base: number;
  /** 満貫などの名前 */
  limit: string | null;
}

interface Set4 {
  type: 'seq' | 'tri' | 'kan';
  kind: number;
  open: boolean;
  /** 和了牌で完成した面子（ロンなら明刻扱い） */
  byWin?: boolean;
}

function limitOf(han: number, fu: number, yakuman: number): { base: number; limit: string | null } {
  if (yakuman > 0) return { base: 8000 * yakuman, limit: yakuman > 1 ? `${yakuman}倍役満` : '役満' };
  if (han >= 13) return { base: 8000, limit: '数え役満' };
  if (han >= 11) return { base: 6000, limit: '三倍満' };
  if (han >= 8) return { base: 4000, limit: '倍満' };
  if (han >= 6) return { base: 3000, limit: '跳満' };
  const b = fu * 2 ** (han + 2);
  if (han >= 5 || b >= 2000) return { base: 2000, limit: '満貫' };
  return { base: b, limit: null };
}

const YAKUHAI_NAME: Record<number, string> = { 31: '役牌 白', 32: '役牌 發', 33: '役牌 中' };
const WIND_NAME = ['東', '南', '西', '北'];

/** 和了の点数（役がなければ null。ドラだけでは和了れない） */
export function scoreWin(ctx: WinContext): WinResult | null {
  const menzen = ctx.melds.every((m) => m.type === 'ankan');
  const winKind = kindOf(ctx.winTile);
  const closedCounts = countsOf(ctx.closed);
  const all = [...ctx.closed, ...ctx.melds.flatMap((m) => m.tiles)];
  const allKinds = all.map(kindOf);
  // ドラ
  const doraCount = all.reduce((a, t) => a + ctx.dora.filter((d) => d === kindOf(t)).length, 0);
  const akaCount = all.filter(isRed).length;
  const uraCount = ctx.riichi || ctx.doubleRiichi ? all.reduce((a, t) => a + ctx.ura.filter((d) => d === kindOf(t)).length, 0) : 0;
  const meldSets: Set4[] = ctx.melds.map((m) => ({ type: m.type === 'chi' ? 'seq' : m.type === 'pon' ? 'tri' : 'kan', kind: m.kind, open: m.type !== 'ankan' }));
  const kans = ctx.melds.filter((m) => m.type === 'minkan' || m.type === 'ankan' || m.type === 'kakan').length;

  const candidates: WinResult[] = [];

  // 役満（形に関係ないもの）
  const commonYakuman = (sets: Set4[] | null, pair: number | null): YakuItem[] => {
    const y: YakuItem[] = [];
    if (ctx.tenhou) y.push({ name: '天和', han: 13 });
    if (ctx.chiihou) y.push({ name: '地和', han: 13 });
    if (allKinds.every(isHonor)) y.push({ name: '字一色', han: 13 });
    if (allKinds.every((k) => k === 32 || (k >= 18 && k <= 26 && [1, 2, 3, 5, 7].includes(k - 18)))) y.push({ name: '緑一色', han: 13 });
    if (allKinds.every(isTerminal)) y.push({ name: '清老頭', han: 13 });
    if (kans === 4) y.push({ name: '四槓子', han: 13 });
    if (sets && pair !== null) {
      const tri = (k: number) => sets.some((s) => s.type !== 'seq' && s.kind === k);
      if ([31, 32, 33].every(tri)) y.push({ name: '大三元', han: 13 });
      const windTri = [27, 28, 29, 30].filter(tri).length;
      if (windTri === 4) y.push({ name: '大四喜', han: 13 });
      else if (windTri === 3 && pair >= 27 && pair <= 30) y.push({ name: '小四喜', han: 13 });
      // 四暗刻（ロンで刻子が完成したら暗刻ではない。単騎は除く）
      const concealed = sets.filter((s) => s.type !== 'seq' && !s.open && !(s.byWin && !ctx.tsumo)).length;
      if (concealed === 4) y.push({ name: '四暗刻', han: 13 });
      // 九蓮宝燈
      if (menzen && ctx.melds.length === 0) {
        const suit = suitOf(allKinds[0]!);
        if (suit < 3 && allKinds.every((k) => suitOf(k) === suit)) {
          const c = countsOf(ctx.closed).slice(suit * 9, suit * 9 + 9);
          const need = [3, 1, 1, 1, 1, 1, 1, 1, 3];
          if (c.every((n, i) => n >= need[i]!)) y.push({ name: '九蓮宝燈', han: 13 });
        }
      }
    }
    return y;
  };

  const finish = (yaku: YakuItem[], fu: number, yakumanList: YakuItem[]) => {
    if (yakumanList.length > 0) {
      const { base, limit } = limitOf(0, 0, yakumanList.length);
      candidates.push({ yaku: yakumanList, han: 13 * yakumanList.length, fu: 0, yakuman: yakumanList.length, base, limit });
      return;
    }
    if (yaku.length === 0) return;
    const han0 = yaku.reduce((a, y) => a + y.han, 0);
    const extras: YakuItem[] = [];
    if (doraCount > 0) extras.push({ name: 'ドラ', han: doraCount });
    if (akaCount > 0) extras.push({ name: '赤ドラ', han: akaCount });
    if (uraCount > 0) extras.push({ name: '裏ドラ', han: uraCount });
    const han = han0 + doraCount + akaCount + uraCount;
    const { base, limit } = limitOf(han, fu, 0);
    candidates.push({ yaku: [...yaku, ...extras], han, fu, yakuman: 0, base, limit });
  };

  // 状況の役（形に関係ない）
  const situational = (): YakuItem[] => {
    const y: YakuItem[] = [];
    if (ctx.doubleRiichi) y.push({ name: 'ダブル立直', han: 2 });
    else if (ctx.riichi) y.push({ name: '立直', han: 1 });
    if (ctx.ippatsu && (ctx.riichi || ctx.doubleRiichi)) y.push({ name: '一発', han: 1 });
    if (menzen && ctx.tsumo) y.push({ name: '門前清自摸和', han: 1 });
    if (ctx.haitei) y.push({ name: '海底摸月', han: 1 });
    if (ctx.houtei) y.push({ name: '河底撈魚', han: 1 });
    if (ctx.rinshan) y.push({ name: '嶺上開花', han: 1 });
    if (ctx.chankan) y.push({ name: '槍槓', han: 1 });
    return y;
  };

  // 国士無双
  if (ctx.melds.length === 0 && isKokushi(closedCounts)) {
    finish([], 0, [{ name: '国士無双', han: 13 }, ...commonYakuman(null, null).filter((y) => y.name === '天和' || y.name === '地和')]);
  }
  // 七対子
  if (ctx.melds.length === 0 && isChiitoi(closedCounts)) {
    const ym = commonYakuman(null, null);
    const y = [...situational(), { name: '七対子', han: 2 }];
    if (allKinds.every(isSimple)) y.push({ name: '断幺九', han: 1 });
    if (allKinds.every(isTermOrHonor)) y.push({ name: '混老頭', han: 2 });
    const suits = new Set(allKinds.filter((k) => k < 27).map(suitOf));
    if (suits.size === 1 && allKinds.some(isHonor)) y.push({ name: '混一色', han: 3 });
    if (suits.size === 1 && !allKinds.some(isHonor)) y.push({ name: '清一色', han: 6 });
    finish(y, 25, ym);
  }
  // 4 面子 1 雀頭
  for (const d of decompose(closedCounts)) {
    // 和了牌が入った所（雀頭か、どの面子か）を 1 つずつ試す
    const homes: ({ kind: 'pair' } | { kind: 'set'; idx: number })[] = [];
    if (d.pair === winKind) homes.push({ kind: 'pair' });
    d.sets.forEach((s, i) => {
      if ((s.type === 'tri' && s.kind === winKind) || (s.type === 'seq' && winKind >= s.kind && winKind <= s.kind + 2)) homes.push({ kind: 'set', idx: i });
    });
    for (const home of homes) {
      const closedSets: Set4[] = d.sets.map((s: Block, i) => ({ type: s.type, kind: s.kind, open: false, byWin: home.kind === 'set' && home.idx === i }));
      const sets = [...closedSets, ...meldSets];
      const ym = commonYakuman(sets, d.pair);
      if (ym.length > 0) {
        finish([], 0, ym);
        continue;
      }
      const y = situational();
      const seqs = sets.filter((s) => s.type === 'seq');
      const tris = sets.filter((s) => s.type !== 'seq');
      const isYakuhaiPair = isDragon(d.pair) || d.pair === ctx.seatWind || d.pair === ctx.roundWind;
      // 待ちの形
      let wait: 'ryanmen' | 'kanchan' | 'penchan' | 'tanki' | 'shanpon' = 'shanpon';
      if (home.kind === 'pair') wait = 'tanki';
      else {
        const s = closedSets[home.idx]!;
        if (s.type === 'seq') {
          const pos = winKind - s.kind;
          if (pos === 1) wait = 'kanchan';
          else if ((pos === 2 && s.kind % 9 === 0) || (pos === 0 && s.kind % 9 === 6)) wait = 'penchan';
          else wait = 'ryanmen';
        }
      }
      const pinfu = menzen && tris.length === 0 && !isYakuhaiPair && wait === 'ryanmen';
      if (pinfu) y.push({ name: '平和', han: 1 });
      // 一盃口・二盃口（門前）
      if (menzen) {
        const seqKinds = closedSets.filter((s) => s.type === 'seq').map((s) => s.kind);
        const counts = new Map<number, number>();
        for (const k of seqKinds) counts.set(k, (counts.get(k) ?? 0) + 1);
        const pairsOfSeq = [...counts.values()].reduce((a, n) => a + Math.floor(n / 2), 0);
        if (pairsOfSeq >= 2) y.push({ name: '二盃口', han: 3 });
        else if (pairsOfSeq === 1) y.push({ name: '一盃口', han: 1 });
      }
      if (allKinds.every(isSimple)) y.push({ name: '断幺九', han: 1 });
      for (const s of tris) {
        if (isDragon(s.kind)) y.push({ name: YAKUHAI_NAME[s.kind]!, han: 1 });
        if (s.kind === ctx.seatWind) y.push({ name: `自風 ${WIND_NAME[s.kind - 27]}`, han: 1 });
        if (s.kind === ctx.roundWind) y.push({ name: `場風 ${WIND_NAME[s.kind - 27]}`, han: 1 });
      }
      const setHasTH = (s: Set4) => (s.type === 'seq' ? isTerminal(s.kind) || isTerminal(s.kind + 2) : isTermOrHonor(s.kind));
      const allTH = sets.every(setHasTH) && isTermOrHonor(d.pair);
      const anyHonor = sets.some((s) => s.type !== 'seq' && isHonor(s.kind)) || isHonor(d.pair);
      if (allTH && seqs.length > 0) {
        if (anyHonor) y.push({ name: '混全帯幺九', han: menzen ? 2 : 1 });
        else y.push({ name: '純全帯幺九', han: menzen ? 3 : 2 });
      }
      // 一気通貫
      for (let suit = 0; suit < 3; suit++) {
        if ([0, 3, 6].every((n) => seqs.some((s) => s.kind === suit * 9 + n))) y.push({ name: '一気通貫', han: menzen ? 2 : 1 });
      }
      // 三色同順・三色同刻
      for (let n = 0; n < 9; n++) {
        if ([0, 1, 2].every((suit) => seqs.some((s) => s.kind === suit * 9 + n))) {
          y.push({ name: '三色同順', han: menzen ? 2 : 1 });
          break;
        }
      }
      for (let n = 0; n < 9; n++) {
        if ([0, 1, 2].every((suit) => tris.some((s) => s.kind === suit * 9 + n))) y.push({ name: '三色同刻', han: 2 });
      }
      if (kans === 3) y.push({ name: '三槓子', han: 2 });
      if (tris.length === 4) y.push({ name: '対々和', han: 2 });
      const concealedTri = tris.filter((s) => !s.open && !(s.byWin && !ctx.tsumo)).length;
      if (concealedTri === 3) y.push({ name: '三暗刻', han: 2 });
      const dragonTri = tris.filter((s) => isDragon(s.kind)).length;
      if (dragonTri === 2 && isDragon(d.pair)) y.push({ name: '小三元', han: 2 });
      if (allKinds.every(isTermOrHonor)) y.push({ name: '混老頭', han: 2 });
      const suits = new Set(allKinds.filter((k) => k < 27).map(suitOf));
      if (suits.size === 1 && allKinds.some(isHonor)) y.push({ name: '混一色', han: menzen ? 3 : 2 });
      if (suits.size === 1 && !allKinds.some(isHonor)) y.push({ name: '清一色', han: menzen ? 6 : 5 });
      // 符
      let fu: number;
      if (pinfu) fu = ctx.tsumo ? 20 : 30;
      else {
        fu = 20;
        if (menzen && !ctx.tsumo) fu += 10;
        if (ctx.tsumo) fu += 2;
        for (const s of sets) {
          if (s.type === 'seq') continue;
          const th = isTermOrHonor(s.kind);
          const open = s.open || (s.byWin === true && !ctx.tsumo);
          const baseFu = s.type === 'kan' ? 8 : 2;
          fu += baseFu * (th ? 2 : 1) * (open ? 1 : 2);
        }
        if (isDragon(d.pair)) fu += 2;
        if (d.pair === ctx.seatWind) fu += 2;
        if (d.pair === ctx.roundWind) fu += 2;
        if (wait === 'kanchan' || wait === 'penchan' || wait === 'tanki') fu += 2;
        // 鳴いた平和の形のロン（符がない）は 30 符
        if (fu === 20 && !menzen) fu = 30;
        fu = Math.ceil(fu / 10) * 10;
      }
      finish(y, fu, []);
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.base - a.base || b.han - a.han || b.fu - a.fu);
  return candidates[0]!;
}

/** 100 点単位に切り上げ */
export function ceil100(n: number): number {
  return Math.ceil(n / 100) * 100;
}
