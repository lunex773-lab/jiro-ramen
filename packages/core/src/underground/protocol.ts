// 地下（地下の計画 2026-12-01）の通信: 端末 ⇄ 地下の Durable Object（市場ごとに 1 つ）。
// 位置は動いているときだけ 4Hz で送り、サーバーはまとめて 4Hz で配る（16 人でも通信を増やしすぎない）。
// チャットはない（オーナーの判断）。ジェスチャーは基本の動きだけ。

import type { BarAnswer, BarAsk, BarOp, BarRes, CraftView } from './bar-work';
import type { ArmorySummary } from './blackmarket';
import type { BjAction, BjView } from './blackjack';
import type { ChView } from './chinchiro';
import type { CsMe, CsNatRanking, CsPeriod, CsRanking } from './casino-stats';
import type { BigWin } from './bigwin';
import type { UgGateCode, UgGateInfo } from './grand';
import type { UgGateId } from './map';
import type { HeAction, HeView } from './holdem';
import type { MjAction, MjView } from './mahjong/game';
import type { RlBets, RlView } from './roulette';
import type { BcBets, BcView } from './baccarat';
import type { SbBets, SbView } from './sicbo';
import type { CrBets, CrFx, CrView } from './craps';
import type { PfDir, PfPlacement, PfView } from './pitfall';
import type { SpChoice, SpGameRecord, SpMode, SpView } from './selection';
import type { NzGameRecord, NzProof, NzView } from './nim';
import type { SlotView } from './slot';
import type { TradeGive } from './trade';
import type { IntelOp, IntelView } from '../intel';
import type { SabotageOp, SabotageView } from '../sabotage';

/** 地下の通信の版（合わない端末は入れない） */
// 2: 生きている知らせ（hb）・カジノの台の画面の作り直し（2026-12-02）。古い端末は「アプリを最新にしてください」で入れない
// 3: スロット（台の画面・回す/止める・ジャックポットの知らせ。2026-12-02）
// 4: チンチロ（畳の小部屋・3 卓・振る操作・台の画面。2026-12-08）
// 5: チンチロの決まりの変更（子が先・親が最後・掛け算の倍率・前金なしでツケ）・BJ の親が 1 枚ずつめくる（2026-12-09）
// 6: 地下 2 階（隠しエレベーター・高級カジノ・VIP の扉。扉の操作 gate。2026-12-11）
// 7: 高級カジノの高額テーブル（BJ 2 台・ポーカー 1 卓・1 コイン ¥10,000 のスロット 3 台。台が増えたので古い端末は入れない）・
//    ジャックポットの知らせに円（yen）を足す（統合カジノ G4 2026-12-11）
// 8: 高級カジノのルーレット（台 grl1・賭けをまとめて送る操作 roulette・台の画面。統合カジノ G5 2026-12-11）
// 9: 高級カジノのバカラ（台 gbc1・賭けをまとめて送る・開けた合図の操作 baccarat・台の画面。統合カジノ G6 2026-12-11）
// 10: 高級カジノのシックボー（台 gsb1・賭けをまとめて送る操作 sicbo・台の画面。統合カジノ G7 2026-12-15）
// 11: 高級カジノのクラップス（台 gcr1・賭けをまとめて送る・下げる・投げる操作 craps・台の画面。統合カジノ G8 2026-12-15）
// 12: VIP の専用の台（vrl1・vbj1・vpk1）・ラウンジの席に座る／立つ（lounge）・VIP の台の勝負の結果（vres。専属ディーラーの拍手）（統合カジノ G9 2026-12-15）
// 13: 全国のカジノ収支ランキングの問い合わせ（menu の nrank。統合カジノ G10 2026-12-15）
// 14: ブラックジャックをネットの一般的な決まりに（8 デッキ・スプリットは 1 回・A は 1 枚ずつ・サレンダーなし。操作 surrender をなくした。2026-12-15）
// 15: 地下 2 階のピットフォール（台 gpf1・置く／確定／動く／もう一度の操作 pitfall・台の画面。2026-12-15）
// 16: ピットフォールの盤を横 8・縦 10 に（スタートの行・罠の 8×8・ゴールの行。マスの番号が変わる）・通常の穴を 5 に（2026-12-16）
// 17: VIP の客（富豪・投資家・実業家・探偵・闇商人）と探偵への依頼 intel（調査・店の秘匿。統合修正 v2.0 VIP-001〜004。2026-12-16）
// 18: VIP の緑色の魔人（ローブ姿の客）と工作の依頼 sabotage（営業妨害・強盗・店舗破壊。統合修正 v2.0 VIP-005・006。2026-12-16）
// 19: 高級カジノの SELECTION POKER（台 gsp1・賭けるものを選んで座る mode・参加／交換／積む／終了／チョイスの操作 selection・台の画面・台の対戦履歴 sphist。2026-12-22）
// 20: SELECTION POKER の店舗の卓（賭ける店・承諾・ほかの人の額を結果まで伏せる。2026-12-22）
// 21: 高級カジノのニム零式（台 gnz1・賭ける／札を出す／もう一度／観戦の操作 nim・台の画面・対戦履歴 nzhist・シャッフルの検証 nzproof。2026-12-23）
// 22: 高級カジノの SELECTION POKER とポーカーの台の向き（席とディーラーの場所が変わる。古い端末は台と席の場所が食い違うので入れない。2026-12-23）
// 23: バー（おまかせ注文・飲む・グラスを置くの操作 bar、人の様子の酔い dk・倒れている dn・持っているグラス gl。2026-12-24）
// 24: バーの自作を全部手で動かす（瓶の傾き・混ぜる手・注ぎ移す・はじいて出すの記録。工程 strain。2026-12-24）
// 25: 探偵・緑色の魔人への依頼は、払う額だけを決める形に（intel の probe・sabotage の order が LEVEL ではなく fee。境目の額は渡さない。2026-12-25）
export const UG_PROTOCOL = 25;
/** 地下に同時にいられる人数（オーナーの設計書 4-1） */
export const UG_MAX_MEMBERS = 16;
/** 位置を送る・配る間隔（秒） */
export const UG_POS_INTERVAL = 0.25;
/** 地下にいる会社の札の期限（地下の DO が延ばし続ける。落ちても、この時間で外れて次の日を始められる） */
export const UG_LEASE_MS = 90_000;
/** 札を延ばす間隔 */
export const UG_RENEW_MS = 30_000;
/** 端末が生きていることを知らせる間隔（動いていなくても送る） */
export const UG_HEARTBEAT_MS = 10_000;
/**
 * この時間なにも届かない人は、通信が途切れたものとして地下から出す（オーナーの報告 2026-12-02: 地上に戻ったのに地下にいる扱いのまま
 * 次の日を始められなくなった。切れたことが地下のサーバーに届かないと、札を延ばし続けていた）
 */
export const UG_IDLE_MS = 45_000;

/** ジェスチャー（基本の動き。オーナーの設計書 5-2。種類と動きは後から足せる） */
export type UgGesture = 'greet' | 'clap' | 'sit' | 'wave' | 'yes' | 'no';

export const UG_GESTURES: Record<UgGesture, { label: string; emoji: string; sec: number }> = {
  greet: { label: '挨拶', emoji: '🙇', sec: 2.2 },
  wave: { label: '手を振る', emoji: '👋', sec: 2.4 },
  clap: { label: '拍手', emoji: '👏', sec: 2.6 },
  yes: { label: 'うなずく', emoji: '🙆', sec: 1.8 },
  no: { label: '首を振る', emoji: '🙅', sec: 1.8 },
  // 座るは動くまで続く
  sit: { label: '座る', emoji: '🪑', sec: 0 },
};

export const UG_GESTURE_IDS = Object.keys(UG_GESTURES) as UgGesture[];

/** 地下にいる人（画面に出す形） */
export interface UgMemberView {
  pid: string;
  /** 会社の名前（頭の上に出す） */
  name: string;
  x: number;
  z: number;
  yaw: number;
  /** 歩いている */
  mv: boolean;
  /** 今のジェスチャー（終わったら null） */
  g: UgGesture | null;
  /** ジェスチャーを始めた順の番号（同じジェスチャーをもう一度したとき、動きを最初からにする） */
  gs: number;
  /** 酔い: しらふに戻るまでの残りの秒数（酔っているときだけ。端末の時計のずれに左右されないように、時刻ではなく残りで送る） */
  dk?: number;
  /** 倒れている: 起き上がるまでの残りの秒数（倒れているときだけ） */
  dn?: number;
  /** 手に持っているグラス（見た目の短い文字と残りの口数。bar.ts の encodeLook） */
  gl?: [string, number];
  /** カクテルを作っている途中 */
  mk?: 1;
}

export type UgClientMsg =
  | { t: 'hello'; v: number }
  /** 生きている知らせ（UG_HEARTBEAT_MS ごと） */
  | { t: 'hb' }
  | { t: 'pos'; x: number; z: number; yaw: number; mv: boolean }
  | { t: 'gesture'; g: UgGesture }
  /** 闇取引所で買う（rid: 二重に送っても一度だけ買う鍵） */
  | { t: 'buy'; rid: string; item: string; qty: number }
  /** ゲーム台の操作（座る・立つ・賭ける・ゲームの操作） */
  | { t: 'table'; rid: string; table: string; op: UgTableOp }
  /** プレイヤー間取引 */
  | { t: 'trade'; rid: string; op: UgTradeOp }
  /** 階を移る扉（隠しエレベーター・VIP の扉）を使う。条件はサーバーが確かめる。pay: VIP の今日の入場料を払ってよい */
  | { t: 'gate'; rid: string; gate: UgGateId; pay?: boolean }
  /** ☰ メニュー（統合カジノ G2 2026-12-11）: 収支のランキング（今週・先週・生涯）・自分の収支と履歴と VIP の様子 */
  | { t: 'menu'; q: 'rank'; period: CsPeriod }
  /** 全国のカジノ収支ランキング（統合カジノ G10。この市場と同じ種類の市場をまとめた順位。1 日 1 回の集計） */
  | { t: 'menu'; q: 'nrank'; period: CsPeriod }
  | { t: 'menu'; q: 'me' }
  /** ☰ メニュー（統合カジノ G3）: 最近の大当たり */
  | { t: 'menu'; q: 'wins' }
  /** SELECTION POKER の対戦履歴（この市場の最近の勝負。D1 から読む） */
  | { t: 'menu'; q: 'sphist' }
  /** ニム零式の対戦履歴（この市場の最近の対局。D1 から読む）と、今の対局の終わったラウンドのシャッフルの検証 */
  | { t: 'menu'; q: 'nzhist' }
  | { t: 'menu'; q: 'nzproof'; table: string; round: number }
  /** バーの作品（自分のインベントリ・展示・順位。D1 から。docs/BAR_PLAN.md） */
  | { t: 'menu'; q: 'bar'; v: BarAsk }
  /** VIP のラウンジの席（UG_MAP.vip.lounge の番号）に座る。-1 で立つ（統合カジノ G9）。座れたかは res で返す */
  | { t: 'lounge'; rid: string; seat: number }
  /** VIP の探偵への依頼（統合修正 v2.0 VIP-001〜003）: 様子を見る・調査を頼む・店を秘匿する。探偵のそばでだけ。お金と結果は市場が決める */
  | { t: 'intel'; rid: string; op: IntelOp }
  /** VIP の緑色の魔人への工作の依頼（統合修正 v2.0 VIP-005・006）: 様子を見る・頼む。魔人のそばでだけ。お金と成功は市場が決める */
  | { t: 'sabotage'; rid: string; op: SabotageOp }
  /** バー（docs/BAR_PLAN.md）: おまかせ注文・飲む・グラスを置く。お金は市場、酔いは地下のサーバーが決める */
  | { t: 'bar'; rid: string; op: BarOp }
  | { t: 'leave' };

export type UgServerMsg =
  // 生きている知らせ（hb）への自動の返事（サーバーを起こさずに返す。端末は読み捨てる）
  | { t: 'hbok' }
  /** wins: 最近の大当たり（大型モニター用。統合カジノ G3。古いサーバーは送らない）。craft: 切れる前に作っていたカクテルの続き。note: 前の制作がどうなったかの知らせ */
  | { t: 'welcome'; you: string; name: string; members: UgMemberView[]; spawn: { x: number; z: number; yaw: number }; wins?: BigWin[]; craft?: CraftView; note?: string }
  | { t: 'members'; m: UgMemberView[] }
  | { t: 'part'; pid: string }
  /** 動いてはいけない所・速すぎる動きだった。この位置に戻す */
  | { t: 'correct'; x: number; z: number }
  /** ゲーム台の様子（変わるたびに。全員に） */
  | { t: 'table'; view: UgTableView }
  /** 会社の所持金が変わった（配当など） */
  | { t: 'money'; money: number }
  /** プレイヤー間取引の様子（申し込み・中身・承認・成立・取り消し） */
  | { t: 'trade'; view: UgTradeView }
  /** 操作（買う など）の答え。money と armory は会社の今の所持金と保管庫。gate は扉の条件の様子（扉の操作のときだけ） */
  | {
      t: 'res';
      rid: string;
      ok: boolean;
      reason?: string;
      money?: number;
      armory?: ArmorySummary;
      gate?: UgGateInfo & { code?: UgGateCode };
      /** 探偵の画面（依頼の答え。統合修正 v2.0 VIP-001〜003）・知らせの言葉・届いた報告の id */
      intel?: IntelView;
      /** 緑色の魔人の画面（依頼の答え。統合修正 v2.0 VIP-005・006） */
      sabotage?: SabotageView;
      /** バーの操作の答え（出された 1 杯・グラスの残り・倒れたか） */
      bar?: BarRes;
      text?: string;
      report?: string;
    }
  /** 地下から出される（理由つき） */
  | { t: 'bye'; code: UgByeCode; message: string }
  /** スロットのジャックポット（地下にいる全員に。派手に知らせる） */
  | { t: 'jackpot'; name: string; coins: number; machine: string; at: number; yen: number }
  /** ☰ メニューの答え（頼んだ人にだけ） */
  | { t: 'menu'; q: 'rank'; rank: CsRanking }
  | { t: 'menu'; q: 'nrank'; rank: CsNatRanking }
  | { t: 'menu'; q: 'me'; me: CsMe }
  | { t: 'menu'; q: 'wins'; wins: BigWin[] }
  | { t: 'menu'; q: 'sphist'; games: SpGameRecord[] }
  | { t: 'menu'; q: 'nzhist'; games: (NzGameRecord & { me: number })[] }
  | { t: 'menu'; q: 'nzproof'; round: number; proof: NzProof | null }
  /** バーの作品・展示・順位（読めなかったときは bar が null） */
  | { t: 'menu'; q: 'bar'; v: BarAsk; bar: BarAnswer | null }
  /** 大当たり（統合カジノ G3。地下にいる全員に一度だけ。スロットの JP は今までどおり jackpot で知らせる） */
  | { t: 'bigwin'; w: BigWin }
  /** VIP の台の 1 回の勝負の結果（統合カジノ G9。地下 2 階にいる人だけに。専属ディーラーが大きな勝ちに拍手する。net は戻った額 − 賭けた額） */
  | { t: 'vres'; tb: string; r: UgVipResult[] };

/** VIP の台の勝負の結果（人ごと） */
export interface UgVipResult {
  pid: string;
  name: string;
  net: number;
}

export type UgByeCode = 'full' | 'replaced' | 'version' | 'left' | 'closed' | 'idle';

/** WebSocket の close コード（理由を端末が見分けられるように） */
export const UG_CLOSE = { replaced: 4000, version: 4001, full: 4003, left: 1000, closed: 4004, idle: 4005, rateLimited: 4008 } as const;

/** ゲーム台の操作 */
export type UgTableOp =
  /** 座る（ホールデムは持ち込みの額。SELECTION POKER は賭けるもの mode: 最初の人が選び、2 人目からは台と同じもの） */
  | { k: 'sit'; amount?: number; mode?: SpMode }
  | { k: 'leave' }
  /** ブラックジャック・チンチロの賭け（チンチロは賭け金の 5 倍を預かる） */
  | { k: 'bet'; amount: number }
  /** チンチロのサイコロを振る（自分の番） */
  | { k: 'roll' }
  /** ホールデムの足しチップ（手の合間） */
  | { k: 'add'; amount: number }
  | { k: 'act'; action: BjAction | HeAction; amount?: number }
  /** 麻雀の操作（打牌・リーチ・ツモ・カン・九種九牌・鳴き/ロン/見送り） */
  | { k: 'mj'; action: MjAction }
  /** スロットの操作（レバー・リールを止める。press は押したときに中段にあったコマ） */
  | { k: 'slot'; action: SlotAction }
  /** ルーレットの操作（置いたチップをまとめて賭ける・締め切りの前に取り消す。統合カジノ G5） */
  | { k: 'roulette'; action: RlAction }
  /** バカラの操作（置いたチップをまとめて賭ける・締め切りの前に取り消す・絞って開け終わった合図。統合カジノ G6） */
  | { k: 'baccarat'; action: BcAction }
  /** シックボーの操作（置いたチップをまとめて賭ける・締め切りの前に取り消す。統合カジノ G7） */
  | { k: 'sicbo'; action: SbAction }
  /** クラップスの操作（置いたチップをまとめて賭ける・投げる前に取り消す・下げる・シューターが投げる。統合カジノ G8） */
  | { k: 'craps'; action: CrAction }
  /** ピットフォールの操作（置いている途中の形・確定・1 マス動く・もう一度。2026-12-15） */
  | { k: 'pitfall'; action: PfAction }
  /** SELECTION POKER の操作（参加・取り消し・交換・積む・終了・チョイス。2026-12-22） */
  | { k: 'selection'; action: SpAction }
  /** ニム零式の操作（賭ける・札を出す・もう一度・観戦。2026-12-23） */
  | { k: 'nim'; action: NzAction };

/**
 * ニム零式の操作。bet は自分の番に RAISE（to は自分の額の合計）・CALL・FOLD、play は手札の札 p（山の位置）を出す。seq は今の番の通し番号
 * （同じ操作が 2 度届いても・古い操作を送り直しても、番号が違うので受け付けない）。again は総合結果で次も参加する、watch は観戦の始まりと終わり（人数を出すため）
 */
export type NzAction = { k: 'bet'; a: 'raise'; to: number; seq: number } | { k: 'bet'; a: 'call' | 'fold'; seq: number } | { k: 'play'; p: number; seq: number } | { k: 'again'; on: boolean } | { k: 'watch'; on: boolean };

/**
 * ピットフォールの操作。draft は置いている途中の形（時間切れのときに残す分。端末は 1 秒に 1 回まで送る）、confirm は確定。
 * move は 1 マス動く（seq は攻略の通し番号。1 から 1 ずつ増やす。同じ番号の送り直しは 1 回だけ数える）。again は結果のあとの「もう一度」（同じ額を払う）
 */
export type PfAction = { k: 'draft'; p: PfPlacement } | { k: 'confirm'; p: PfPlacement } | { k: 'move'; dir: PfDir; seq: number } | { k: 'again' };

/**
 * SELECTION POKER の操作。ready は次の勝負に参加（on: false は取り消し。店舗の卓は stores で持ち込む店を選ぶ）、stores は店舗の卓で賭けられる店を調べる、
 * consent は店舗の卓でおたがいの店を見て承諾する・断る、swap は取り替える札の位置（0〜4。空なら替えない）、
 * bid は累計 to まで積む（raise は今の最高額を超える。to は累計なので、同じ操作が 2 度届いても二重に積まれない）、end はベットの終了、choose は勝ち方を選ぶ
 */
export type SpAction = { k: 'ready'; on: boolean; stores?: string[] } | { k: 'stores' } | { k: 'consent'; yes: boolean } | { k: 'swap'; idx: number[] } | { k: 'bid'; kind: 'bet' | 'raise'; to: number } | { k: 'end' } | { k: 'choose'; choice: SpChoice };

/** ルーレットの操作（bets は足す分。今の賭けと合わせた形で決まりを確かめる） */
export type RlAction = { k: 'bet'; bets: RlBets } | { k: 'clear' };

/** バカラの操作（bets は足す分。open は開け終わった段階: 1 最初の 2 枚・2 の 3 枚目） */
export type BcAction = { k: 'bet'; bets: BcBets } | { k: 'clear' } | { k: 'open'; stage: number };

/** シックボーの操作（bets は足す分。今の賭けと合わせた形で決まりを確かめる） */
export type SbAction = { k: 'bet'; bets: SbBets } | { k: 'clear' };

/**
 * クラップスの操作（bets は足す分。clear はこの投げの前に足した分を取り消す。down はプレイス・オッズなどを下げる。
 * throw はシューターが投げる: fx は端末がはじいた強さと向き〔全員が同じ転がりを見る〕。bets は投げる直前に置いたチップ〔払ってから投げる〕）
 */
export type CrAction = { k: 'bet'; bets: CrBets } | { k: 'clear' } | { k: 'down'; spots: string[] } | { k: 'throw'; fx: CrFx | null; bets?: CrBets };

/** スロットの操作（spin の mult は BET の倍率 1〜3。ない = 1BET。統合修正 v2.0 SLOT-003） */
export type SlotAction = { k: 'spin'; mult?: number } | { k: 'stop'; reel: number; press: number };

/** ゲーム台の様子（ホールデム・麻雀は見る人ごと。手は本人だけ。スロットの台の中のコインは本人だけ） */
export type UgTableView = BjView | HeView | MjView | SlotView | ChView | RlView | BcView | SbView | CrView | PfView | SpView | NzView;

/** プレイヤー間取引の操作 */
export type UgTradeOp =
  | { k: 'ask'; to: string }
  | { k: 'answer'; id: string; accept: boolean }
  | { k: 'offer'; id: string; give: TradeGive }
  | { k: 'approve'; id: string }
  | { k: 'cancel'; id: string };

export interface UgTradeSide {
  pid: string;
  name: string;
  give: TradeGive;
  approved: boolean;
}

export interface UgTradeView {
  id: string;
  /** asking: 申し込み中、open: 中身を決めている、done: 成立、closed: 取り消し・断り */
  status: 'asking' | 'open' | 'done' | 'closed';
  a: UgTradeSide;
  b: UgTradeSide;
  /** 取り消し・失敗の理由 */
  reason?: string;
  /** 成立したあとの、見ている人の所持金と保管庫 */
  money?: number;
  armory?: ArmorySummary;
}
