// ゲーム状態の型定義。
// GameState は JSON にそのまま変換できるプレーンなオブジェクトだけで構成する（Map/クラス禁止）。
// セーブ・ネットワーク同期・サーバー権威シミュレーションのすべてがこの形を前提にしている。

export type Id = string;

export interface Vec2 {
  x: number;
  z: number;
}

export type DayPhase = 'prep' | 'open' | 'closing' | 'closed' | 'bankrupt';

/** コールの種類。カラメはタレ増量。 */
export type CallKey = 'yasai' | 'ninniku' | 'abura' | 'karame' | 'ichimi';
export type CallLevels = Record<CallKey, number>;
export type ToppingKey = 'yasai' | 'ninniku' | 'abura' | 'ichimi';

// ───────────────────────── 調理 ─────────────────────────

export interface BowlContents {
  /** タレの投入回数（1=標準, 2=カラメ, 3=カラカラ） */
  tare: number;
  tareQuality: number;
  soupL: number;
  soupQuality: number;
  /** スープ投入時の温度 */
  soupTemp: number;
  noodleG: number;
  /** ゆで加減の品質 0..1 */
  noodleQuality: number;
  /** ゆで時間と理想時間の差（秒, 正=ゆですぎ） */
  noodleBoilDelta: number;
  toppings: Record<ToppingKey, number>;
  buta: number;
  butaQuality: number;
  /** 使用した食材の最低鮮度 0..1 */
  freshness: number;
  /** 実行した工程の順序 */
  steps: string[];
  /** 最初に中身を入れた時刻（sim秒） */
  startedAt: number;
  /** 現在の温度（℃） */
  heat: number;
  /** 投入した食材の原価合計（提供時に売上原価、廃棄時に廃棄損として計上） */
  cost: number;
  /** 生卵などの追加 */
  extras: Record<string, number>;
}

export type BowlState = 'clean' | 'assembling' | 'served' | 'dirty' | 'washing' | 'broken';

export type BowlLoc =
  | { at: 'rack' }
  | { at: 'hand'; actorId: Id }
  | { at: 'station'; stationId: Id; slot: number }
  | { at: 'seat'; seatId: Id }
  | { at: 'sink'; stationId: Id };

export interface Bowl {
  id: Id;
  state: BowlState;
  loc: BowlLoc;
  contents: BowlContents | null;
  orderId: Id | null;
}

export interface NoodleSlot {
  orderId: Id | null;
  grams: number;
  elapsed: number;
  /** 理想のゆで時間 */
  ideal: number;
  quality: number;
  freshness: number;
  unitCost: number;
}

export interface PotProcess {
  recipeId: string;
  elapsed: number;
  duration: number;
  /** 投入済み食材の原価合計（完成品へ引き継ぐ） */
  cost: number;
  quality: number;
  freshness: number;
  startedBy: Id;
  /** 仕込みの量の倍率（1 = レシピの量。オーナーの指示 2026-11-12: 仕込むときに量を選べる） */
  mult?: number;
}

// ───────────────────────── 行為者 ─────────────────────────

export type Hand =
  | { kind: 'none' }
  | { kind: 'bowl'; bowlId: Id }
  | { kind: 'clean'; bowlIds: Id[] }
  | { kind: 'dirty'; bowlIds: Id[] }
  | { kind: 'mop' }
  | { kind: 'lostItem'; lostItemId: Id }
  | { kind: 'trash'; amount: number }
  /** 隠し扉の奥の武器庫から持ち出した武器（じろ1 5.12） */
  | { kind: 'weapon'; weaponId: string };

/** 時間のかかる作業（長押し作業）。 */
export interface Work {
  verb: string;
  targetId: Id;
  /** 経過時間（秒） */
  progress: number;
  /** 合計所要時間（秒） */
  duration: number;
  /** 1単位あたりの時間（丼1杯ずつ洗う、など） */
  unitTime: number;
  units: number;
  done: number;
  args: Record<string, string | number | boolean> | null;
}

export interface ActorBase {
  id: Id;
  pos: Vec2;
  yaw: number;
  hand: Hand;
  work: Work | null;
}

export interface Player extends ActorBase {
  kind: 'player';
  name: string;
  color: string;
  connected: boolean;
  isHost: boolean;
  /** 最後に位置を受け付けたsim時刻（サーバーの速度検証用） */
  lastMoveAt: number;
  /** 共同経営で仲間の武器に当たって倒れている間（この営業の秒まで。動けず何もできない） */
  downUntil?: number;
}

/** 担当。prep（仕込み担当）はオーナーの判断で追加（拡張して杯数が増えたときに仕込みを専門にする） */
/**
 * 担当。仕込み担当はなくなり（じろ1 5.8。オーナーの指示）、仕込みは接客担当の仕事に入った。古いセーブの仕込み担当は接客担当にする（save.ts）。
 * シフトリーダーは仕入れ・仕込み・調理・接客・清掃を全部する上位の役職（社員から昇格）
 */
export type EmployeeRole = 'cook' | 'server' | 'cleaner' | 'leader';

export interface EmployeeSkills {
  speed: number;
  cooking: number;
  service: number;
  hygiene: number;
  movement: number;
  /**
   * 第2版より前の「信頼性」（画面に出していた能力）。今は隠しパラメータ「勤怠」（EmployeeProfile.diligence）に置き換えた。
   * 古いセーブの値は勤怠の初期値として読むだけで、新しく作る人には付けない
   */
  reliability?: number;
}

/** 雇用形態。part = アルバイト（時給・シフト）、full = 社員（日給・毎日・仕込みから閉店まで） */
export type Employment = 'part' | 'full';

/**
 * 1日分のシフト（営業 11:00〜15:00 の中で、開店からの分。30分刻み）。
 * fromPrep のときは仕込みの時間から出勤する（start は 0）
 */
export interface ShiftDay {
  start: number;
  end: number;
  /** 休憩の開始（開店からの分）と長さ（分）。休憩なしは breakLen = 0 */
  breakAt: number;
  breakLen: number;
  fromPrep: boolean;
  /**
   * 営業の枠が2つ以上の店で、枠をまたぐ勤務のとき、枠の間の中休みは休む（店を出て、次の枠の開店で戻る。オーナーの指示 2026-11-11）。
   * ない・false なら中休みも店にいて仕込み・片付けをする（前と同じ）
   */
  midRest?: boolean;
  /**
   * その日だけの担当（日にちごとの予定にだけ使う。じろ7 2-2「担当業務」）。ない → いつもの担当。
   * 例: いつもは調理担当の人を、この日だけ接客担当にする
   */
  role?: EmployeeRole;
  /**
   * 退勤の時刻どおりに帰る（「仕込みから・開店から240分」の予定を、古いデータの「仕込みから閉店まで」と区別する。
   * 古いデータは「閉店まで」を 240 で表していた。オーナーの指示 2026-11-13「シフトの時間が営業時間とリンクしていない」）
   */
  exact?: true;
}

/**
 * シフトの変更の記録（じろ7 3-4「変更履歴」。新しいものが後ろ・従業員ごとに30件まで）。
 * 勤怠の実績（出勤した・働いた時間）とは別に持つ。予定を変えても実績は消さない
 */
export interface ShiftChange {
  /** 変えた日・時刻（ゲームの日・その日の秒） */
  day: number;
  t: number;
  /** 変えた人（プレイヤーの名前・「店長」・「自動」） */
  by: string;
  /** 何を変えたか: once = その日だけ / weekly = 毎週 / reset = くりかえしに戻す / rest = 社員の休みの曜日 / auto = 自動で組んだ / hours = 営業時間に合わせて直した / keep = 今日の予定を残した */
  kind: 'once' | 'weekly' | 'reset' | 'rest' | 'auto' | 'hours' | 'keep';
  /** 対象の日にち（その日だけ・くりかえしに戻す）。曜日の変更は曜日（0〜6）を weekday に */
  target?: number;
  weekday?: number;
  before: ShiftDay | null;
  after: ShiftDay | null;
}

/**
 * 店長代理の任命（じろ7 2-3。オーナーの判断: 日ごとの任命は「店長代理」と呼ぶ）。その日・その店だけ。
 * 日が過ぎると消える（ほかの日には引き継がない）
 */
export interface DeputyAppointment {
  day: number;
  employeeId: Id;
  /** 任命した人（プレイヤーの名前）と、任命した日・時刻 */
  by: string;
  atDay: number;
  atT: number;
}

/** 勤務の出来事（実際に起きたことだけを記録する） */
export type StaffLogKind = 'late' | 'absent' | 'slack' | 'private' | 'postpone' | 'argue' | 'rude' | 'abandon' | 'calm' | 'promoted' | 'calledIn' | 'offWish' | 'quit' | 'injured';

export interface StaffLogEntry {
  day: number;
  kind: StaffLogKind;
  text: string;
}

/** 勤務の記録（昇格の参考情報・履歴） */
export interface StaffRecord {
  daysWorked: number;
  /** 予定のあった日（休みの日は数えない） */
  daysScheduled: number;
  late: number;
  absent: number;
  slack: number;
  postpone: number;
  argue: number;
  /** 客への態度が悪かった（クレーム対応） */
  rude: number;
  /** クレーム対応を途中で放棄した */
  abandon: number;
  calm: number;
  /** 対応したクレームの数（受け入れてもらえたもの） */
  complaintsSettled: number;
  /** 提供した丼の数 */
  served: number;
  log: StaffLogEntry[];
}

export type AttendanceStatus = 'off' | 'scheduled' | 'late' | 'working' | 'break' | 'left' | 'absent' | 'closed';

/** 過ぎた日の実際の勤務（じろ2: 改修設計書02。予定と実際・遅刻・欠勤・残業。勤務のカレンダーに出す） */
export interface AttendanceRecord {
  day: number;
  /** 予定の勤務（分。休憩を除く。予定のない日は 0） */
  plannedMin: number;
  /** 実際に働いた分（営業中。休憩を除く） */
  workedMin: number;
  lateMin: number;
  absent: boolean;
  /** 予定より長く働いた分（閉店のあと並んだ客に提供した分など） */
  overtimeMin: number;
  calledIn: boolean;
  /** その日に武器で襲われてけがをした（このあと療養） */
  injured?: boolean;
}

/** その日の出勤の状況（毎朝の出勤確認で作る） */
export interface Attendance {
  /** 核ミサイルの被害の復旧工事の休業日（社員は日給を払う。じろ8） */
  paidClosure?: boolean;
  day: number;
  /** その日の予定（休みは null）。予定を変えたら作り直す */
  shift: ShiftDay | null;
  /** 朝に引いた結果（その日のうちは引き直さない） */
  absent: boolean;
  lateMin: number;
  status: AttendanceStatus;
  /** 店に着く時刻（開店からの sim 秒。仕込みから来る人は -1） */
  arriveAt: number;
  leaveAt: number;
  breakFrom: number;
  breakTo: number;
  arrived: boolean;
  /** その日の勤務（営業中の sim 秒）。給与の計算に使う */
  workedSec: number;
  /** 仕込みの時間に出勤した */
  prepWorked: boolean;
  /** 休みの日に呼び出した */
  calledIn: boolean;
  /** 遅刻・サボりの記録を一度だけ残すための印 */
  lateNoted: boolean;
  /** 実際に店に着いた時刻（開店からの sim 秒。仕込みの時間に着いたら -1）と、最後に退勤した時刻（じろ7 13「actualStartTime / actualEndTime」） */
  arrivedAt?: number;
  leftAt?: number;
}

export interface EmployeeProfile {
  name: string;
  role: EmployeeRole;
  skills: EmployeeSkills;
  /** 採用したときの能力（伸びた分を色で分けて見せる。じろ1 5.7。古いセーブにはない） */
  initialSkills?: EmployeeSkills;
  /** 日給（社員）。古いセーブの従業員は社員として扱うのでこの値をそのまま使う */
  wage: number;
  hireFee: number;
  experience: number;
  /** 雇用形態（古いセーブにはない → 社員） */
  employment?: Employment;
  /** 時給（アルバイト） */
  hourly?: number;
  /** 隠しパラメータ「勤怠」0..1（画面には数値を出さない）。古いセーブは skills.reliability */
  diligence?: number;
  /** 隠しパラメータ「辛抱」0..1（画面には数値を出さない） */
  patience?: number;
  /** 見た目の番号（制服の色・頭・メガネ・ひげなど。採用の候補のときから変わらない）。古いセーブにはない → id から */
  look?: number;
  /**
   * 希望シフト: 出られる曜日（月=0 … 日=6。アルバイト。オーナーの判断 13）。希望外の日に入れると満足度が下がる。
   * 古いセーブ・社員にはない → 毎日出られる
   */
  wishDays?: boolean[];
  /** 短期バイト（その日だけ来る。精算のあと辞める） */
  temp?: boolean;
}

/**
 * 出退勤の動き（オーナーの指示: 歩いて入店し、キッチンにあいさつして手洗いしてから働き始め、「お疲れ様でした」と言って帰る。社員も含めて全員）
 *   arrive: 出勤（店の外から歩いて入る →「おはようございます！」→ 手洗い → 仕事）
 *   return: 休憩から戻る（歩いて入る →「戻りました！」→ 手洗い → 仕事）
 *   back:   勝手に持ち場を離れていた人が戻る（歩いて入る → 手洗い → 仕事。あいさつはしない）
 *   leave:  退勤（「お疲れ様でした！」→ 歩いて店の外へ）
 *   break:  休憩（「休憩いただきます！」→ 歩いて店の外へ）
 *   away:   勝手に持ち場を離れる（何も言わずに店の外へ）
 */
/** injured: 武器で襲われて、けがをして店の外へ逃げる（あいさつなし） */
export type CommuteKind = 'arrive' | 'return' | 'back' | 'leave' | 'break' | 'away' | 'injured';

export interface Commute {
  kind: CommuteKind;
  phase: 'walkIn' | 'greet' | 'toSink' | 'wash' | 'walkOut';
  /** あいさつ・手洗いの残り秒 */
  t: number;
  /** 出退勤を始めた時刻（s.t。詰まったときの打ち切り用） */
  since: number;
}

export type EmployeeAiState = 'idle' | 'moving' | 'working' | 'waiting' | 'absent' | 'stuck' | 'slacking' | 'break' | 'off';

export interface Employee extends ActorBase {
  kind: 'employee';
  profile: EmployeeProfile;
  hiredDay: number;
  /** 担当タスク種類の優先度上書き（担当設定） */
  priorities: Record<string, number>;
  ai: {
    state: EmployeeAiState;
    taskId: Id | null;
    /** 実行中のタスクの残り手順 */
    steps: TaskStep[];
    path: Vec2[];
    stuckTime: number;
    idleTime: number;
    /** 次にタスクを選び直すまでの待ち */
    cooldown: number;
    note: string;
    /** 失敗した仕事を再び選ぶまでの時刻（仕事キー → その日の sim時刻）。毎朝消す。古い状態にはない */
    failed?: Record<string, number>;
  };
  /** 今、店で働いている（休憩中・退勤後・出勤前は false） */
  presentToday: boolean;
  tasksDone: number;
  /** 曜日（月=0 … 日=6）ごとのシフト。アルバイトだけが使う（ない曜日は休み）。古いセーブにはない → 毎日・全時間 */
  shifts?: (ShiftDay | null)[];
  /**
   * 日にちごとのシフト（アルバイト。キーは営業日の番号。null はその日は休み）。曜日ごとのシフト（くりかえし）より優先する。
   * 過ぎた日は消す。古い状態にはない
   */
  dateShifts?: Record<string, ShiftDay | null>;
  /** シフトの変更の記録（新しいものが後ろ・30件まで。じろ7） */
  shiftLog?: ShiftChange[];
  /** シフトの版（変えるたびに1増える。古い画面からの上書きを断るのに使う。じろ7 3-4） */
  shiftRev?: number;
  /** その日の出勤の状況 */
  att?: Attendance;
  /** 過ぎた日の実際の勤務（新しいものが後ろ。35日分。古いセーブにはない） */
  attLog?: AttendanceRecord[];
  /** 勤務の記録 */
  record?: StaffRecord;
  /** サボり・私的な休憩の状況（営業中の sim 秒） */
  conduct?: {
    nextCheck: number;
    until: number;
    kind: 'slack' | 'private' | null;
    lastAt: number;
    today: number;
    day: number;
  };
  /** その日に伸びた能力の量（1日の上限のため） */
  growth?: { day: number; gained: Partial<Record<keyof EmployeeSkills, number>> };
  /** 従業員の吹き出し（クレームで言い返したときなど） */
  /** セリフ。kind: 'greet' は出退勤のあいさつ、'event' は火事などのイベント（ないものは口論・言い返しなど） */
  say?: { text: string; until: number; kind?: 'greet' | 'event' } | null;
  /** 出退勤の途中（店の外から歩いて入る・あいさつ・手洗い／あいさつ・歩いて出る）。この間は仕事をしない。古い状態にはない */
  commute?: Commute | null;
  /** 疲れ（0〜1）。働いた日にたまり、休みの日に回復する（オーナーの判断 12）。古い状態にはない → 0 */
  fatigue?: number;
  /** この日から出勤できる（通常の採用は採用の2日後から。オーナーの判断 14 の補足）。古い状態にはない → いつでも */
  availableFrom?: number;
  /** 満足度（0〜1）。希望外の日の勤務・疲れで下がり、ふだんは基準へ戻る。低いと遅刻・欠勤が増え、辞めることがある。古い状態にはない → 基準 */
  morale?: number;
  /**
   * けが（武器で襲われた。オーナーの指示 2026-11-11「怪我をした従業員は１週間療養する」）。
   * day にけがをして店を出て、until の日まで療養して出勤しない（day + 1 〜 day + 7）
   */
  injury?: { day: number; until: number };
  /** 武器で撃たれて倒れている（その日の営業が終わるまで床に倒れたまま。働かない。オーナーの判断 2026-11-13） */
  down?: { t: number; yaw: number };
}

export interface TaskStep {
  targetId: Id;
  verb: string;
  args: Record<string, string | number | boolean> | null;
}

export interface Candidate {
  id: Id;
  profile: EmployeeProfile;
}

// ───────────────────────── 設備・レイアウト ─────────────────────────

export type EquipmentStatus = 'normal' | 'worn' | 'faulty' | 'broken' | 'repairing';
export type Rot = 0 | 1 | 2 | 3;

export interface Equipment {
  id: Id;
  type: string;
  placed: boolean;
  gx: number;
  gz: number;
  rot: Rot;
  /** 微調整オフセット（m）。微調整可能な種類のみ非0 */
  offset: Vec2;
  /** 状態 0..100 */
  condition: number;
  status: EquipmentStatus;
  repairUntil: number | null;
  uses: number;
  maintenanceBooked: boolean;
  /** 麺釜のスロット */
  slots: (NoodleSlot | null)[];
  /** 鍋の加工工程 */
  process: PotProcess | null;
  /** 最後に終わった仕込み（その日の営業中の時刻。仕込みの台の「完了」の表示に使う。FIX-002） */
  prepDone?: { recipeId: string; t: number };
  /** 寸胴のスープ量 */
  soupL: number;
  soupQuality: number;
  /** 寸胴のスープの原価合計 */
  soupCost: number;
  /** 盛り付け台に置かれた丼 */
  bowlSlots: (Id | null)[];
  /** 食洗機の中身 */
  washing: Id[];
  washElapsed: number;
  /** ゴミ量 */
  fill: number;
}

export interface Seat {
  id: Id;
  index: number;
  installed: boolean;
  offset: Vec2;
  /** カウンターの汚れ 0..1 */
  dirt: number;
  customerId: Id | null;
  /** 返却待ちの丼 */
  bowlId: Id | null;
  lostItemId: Id | null;
}

export interface ArmoryState {
  doorOpen: boolean;
  /** 投げた爆弾（爆発する営業の秒） */
  bombs: { id: Id; pos: Vec2; at: number }[];
  /** 買った武器（一度買うと武器庫に残る。じろ2。古いセーブにはない → 何も持っていない） */
  owned?: string[];
  /** 銃の弾の数（武器の id → 発） */
  ammo?: Record<string, number>;
  /** 爆弾の数（武器庫にある分） */
  bombStock?: number;
  /**
   * 弾道ミサイルZの数（地下の闇取引所で買って保管庫に入る。保管庫から都道府県を選んで撃つ。共通市場だけ。地下の計画 2026-12-01）。
   * 統合修正 v2.0（オーナーの判断 Q8）: 前の「核ミサイル」の数をそのまま弾道ミサイルZの数として読む（1:1 の置き換え）
   */
  missiles?: number;
  /** 核ミサイル超の数（統合修正 v2.0 WAR-003。保管庫から地方を選んで撃つ） */
  superNukes?: number;
  /** 人ごとに最後に武器を使った営業の秒（連続で使える間隔） */
  lastUse?: Record<Id, number>;
}

export interface IncidentState {
  day: number;
  startT: number;
  /** 警察が来る営業の秒 */
  policeAt: number;
  police: boolean;
  victims: number;
  /** イベントの記録の id（じろ2） */
  eventId?: Id;
  /** 襲われてけがをした店員の数（victims に含む） */
  staffVictims?: number;
  /** 死んだ客の数（victims に含む。オーナーの判断 2026-11-13） */
  deaths?: number;
  /** この事件で下げた評判の合計（最初の事件の分＋死者1人ごと。上限あり） */
  penalty?: number;
  /** 最初に襲った人（逮捕される人） */
  attackerId?: Id;
  /** パトカーがサイレンを鳴らして走って来た（警察が来る少し前） */
  siren?: boolean;
  /** 警察が来てからの逮捕の流れ（オーナーの指示 2026-11-11） */
  arrest?: ArrestState;
}

/**
 * 逮捕の流れ: approach（警察官がパトカーから歩いて来る。襲った人は動けない）→ cuff（手錠をかける）→
 * escort（パトカーまで連れて行く）→ board（後ろの席に乗せて扉を閉める）→ fade（画面が暗くなる）→ その日の営業は終わり
 */
export interface ArrestState {
  phase: 'approach' | 'cuff' | 'escort' | 'board' | 'fade';
  /** その段階が始まった営業の秒 */
  since: number;
  /** 逮捕される人（いなくなったときは null。警察は来て、武器を取り上げて帰る） */
  attackerId: Id | null;
  officers: Officer[];
  /** パトカーまで連れて行く道（escort の間） */
  path?: Vec2[];
  /** 暗くなって、その日の営業を終えた */
  done?: boolean;
}

export interface Officer {
  id: Id;
  pos: Vec2;
  yaw: number;
  path: Vec2[];
  say?: { text: string; until: number } | null;
  /** パトカーに乗っている（見えない） */
  inCar?: boolean;
}

export interface DirtSpot {
  id: Id;
  pos: Vec2;
  amount: number;
  kind: 'grime' | 'spill' | 'blood';
  zone: 'kitchen' | 'dining';
}

export interface LostItem {
  id: Id;
  kind: string;
  ownerCustomerId: Id;
  ownerRegularId: Id | null;
  /** 発生場所 */
  seatId: Id | null;
  state: 'lying' | 'carried' | 'stored' | 'returned' | 'discarded';
  createdAt: number;
  createdDay: number;
  /** 放置時間（秒） */
  neglect: number;
  /** 持ち主が取りに来る予定日 */
  returnDay: number;
}

// ───────────────────────── 客・注文 ─────────────────────────

export interface CustomerTraits {
  patience: number;
  priceSensitivity: number;
  tasteCritic: number;
  serviceSensitivity: number;
  eatSpeed: number;
  orderComplexity: number;
  cleanlinessDemand: number;
  reviewPropensity: number;
  loyaltyPropensity: number;
  complaintPropensity: number;
  manners: number;
  appetite: number;
  // 以下はじろ7 6-4（珍客イベントへの反応）。古いセーブ・常連にはないので任意（ないときは客の ID から決まる値。sim/chaos.ts の traitOf）
  /** 好奇心（珍しいことに反応する） */
  curiosity?: number;
  /** 人と話す・笑う */
  sociability?: number;
  /** 流行に乗る（まねする） */
  trend?: number;
  /** 撮影する */
  filming?: number;
  /** SNS に投稿する */
  sns?: number;
  /** 迷惑への我慢強さ */
  tolerance?: number;
}

export type CustomerState =
  | 'arriving'
  | 'queue'
  | 'ticket'
  | 'waitingSeat'
  | 'toSeat'
  | 'seated'
  | 'eating'
  | 'complaint'
  /** 食べ終わって席にいる（団体の連れを待つ・居座り）。席は空かない */
  | 'afterMeal'
  /** 退店後に店の前でタバコを吸っている */
  | 'smoking'
  /** テレビ取材のカメラマン・スタッフ（注文しない。撮影・待機） */
  | 'crew'
  | 'leaving'
  | 'left'
  | 'abandoned'
  /** 武器で撃たれて死んだ（その日の営業が終わるまで床に倒れたまま。オーナーの判断 2026-11-13） */
  | 'dead';

export interface SatisfactionParts {
  taste: number;
  speed: number;
  service: number;
  cleanliness: number;
  accuracy: number;
  stock: number;
  value: number;
  comfort: number;
}

export interface Customer {
  id: Id;
  traits: CustomerTraits;
  regularId: Id | null;
  appearance: number;
  state: CustomerState;
  pos: Vec2;
  path: Vec2[];
  stateTime: number;
  arrivedAt: number;
  /** 行列で待った時間 */
  queueWait: number;
  /** 閉店の時刻のあと、店の外の列で待った時間（sim 秒） */
  closeWait?: number;
  /** 食券を買う前に店外の列の先頭にいた客（前のセーブの行列・テレビの出演者）。食券を買ったらそのまま中で待つ */
  fromQueue?: boolean;
  /** 着席から提供までの時間 */
  seatWait: number;
  patience: number;
  seatId: Id | null;
  orderId: Id | null;
  menuId: string | null;
  call: CallLevels;
  /** 第一希望が品切れだった */
  stockout: boolean;
  eatLeft: number;
  sat: SatisfactionParts;
  /** 吹き出し表示用 */
  say: string;
  sayUntil: number;
  complaintReason: string | null;
  /** 列に並ぶための目標位置インデックス */
  slot: number;
  /** 忘れ物を取りに来た客 */
  forLostItem: Id | null;
  /** チュートリアル用の客（注文と食べる時間が決まっていて、帰ったりクレームを言ったりしない） */
  script?: { menuId: string; eatTime: number } | null;
  // 以下は営業中のイベント（sim/events.ts, sim/complaints.ts）で使う。古いセーブにはないので任意の項目
  /** 言っている最中のクレーム（complaint 状態のとき） */
  complaint?: CustomerComplaint | null;
  /** この来店で言ったクレーム（同じクレームを繰り返さないため） */
  complaintLog?: { cause: ComplaintCause; remakes: number }[];
  /** この来店で抽選を済ませた確認（遅延・汚れ・理不尽な要求など。同じ確認を何度も抽選しない） */
  rolled?: string[];
  /** 特別な客（覆面調査員・珍しい客）。正体は画面に出さない */
  special?: CustomerSpecial | null;
  /** 一緒に来た客の ID（カップル） */
  partyId?: Id | null;
  /** 見た目の指定（珍しい客）。なければ appearance から決まる */
  look?: CustomerLook | null;
  /** 武器で襲われた（じろ1 5.12。逃げる・血の表現） */
  hurt?: boolean;
  /** 死んだとき（営業の秒と、倒れた向き）。state は 'dead' */
  dead?: { t: number; yaw: number };
  /** SNS を見て来た客 */
  fromBuzz?: boolean;
  /** 吹き出しの種類（小声） */
  sayStyle?: 'whisper' | null;
  /** 食事の合計時間（秒。食事の途中のセリフに使う） */
  eatTotal?: number;
  // 以下は第2版 Phase 3（sim/manners.ts）。古いセーブにはないので任意の項目
  /** 団体（1〜4人。1人なら付けない）。leader の客が団体全体の状態を持つ */
  group?: CustomerGroup | null;
  /** 食べ方の汚い客 */
  messy?: MessyState | null;
  /** 店外の喫煙 */
  smoke?: SmokeState | null;
  /** 迷惑を受けた出来事（トラブルの ID。同じトラブルで二度不満を数えない） */
  botheredBy?: Id[];
  /** イベントの吹き出し（第2版 13: 団体の会話・クレーム・トラブル・珍しい客・取材など。少し長く、縁を変える） */
  sayEvent?: boolean;
  // 以下はじろ7 6-5（sim/chaos.ts）。古いセーブにはないので任意の項目
  /** 珍客イベントへの反応（驚く・笑う・撮影するなど。until まで） */
  react?: CustomerReaction | null;
  /** 鼻をほじる迷惑客 */
  nosepick?: NosepickState | null;
  /** 口論している客（じろ7 Phase 7） */
  quarrel?: QuarrelState | null;
  /** 見た珍事（撮影したか）。帰ったあとの SNS の投稿に使う */
  saw?: { kind: string; filmed: boolean }[];
}

/** 客どうしの口論（じろ7 Phase 7・オーナーの判断 Q8） */
export interface QuarrelState {
  /** 口論の相手 */
  with: Id;
  /** 先に言い出した側（セリフの順番・記録はこちらが持つ） */
  lead: boolean;
  /** 次に言い返すまでの秒 */
  next: number;
  /** 言い合った回数 */
  count: number;
  /** 店員が仲裁した */
  calmed: boolean;
  /** 言っている（見た目）時刻の終わり */
  argueUntil?: number;
}

/** 珍客イベントへのまわりの客の反応 */
export type ReactKind = 'surprise' | 'laugh' | 'scared' | 'film' | 'imitate' | 'annoyed' | 'tell';

export interface CustomerReaction {
  kind: ReactKind;
  /** この時刻（その日の t）まで続く */
  until: number;
  /** 反応したイベントの記録の ID */
  eventId: Id;
}

/** 鼻をほじる客の状態 */
export interface NosepickState {
  /** 次にほじるまでの秒 */
  next: number;
  /** ほじった回数 */
  count: number;
  /** 注意された（やめた） */
  warned: boolean;
  /** ほじっている（見た目）時刻の終わり */
  pickUntil?: number;
}

/** 団体客 */
export interface CustomerGroup {
  id: Id;
  size: number;
  leader: boolean;
  /** 全員がそろって席を待ち始めた時刻（隣り合った席を待つ上限に使う） */
  readySince?: number;
  /** 居座り（leader だけが持つ）。until を過ぎると自分から帰る */
  linger?: { until: number; startT: number; tried: LingerResponse[]; asked: number } | null;
  /** 次に会話する時刻（leader だけ） */
  chatAt?: number;
  /** 会話の続き（同じ会話を順に話す） */
  chatLine?: number;
  chatId?: number;
}

export type LingerResponse = 'polite' | 'explain' | 'request';

/** 食べ方の汚い客の状態 */
export interface MessyState {
  /** 次に汚す時刻（食事の経過秒） */
  next: number;
  /** 汚した回数 */
  count: number;
  /** 注意されて食べ方を改めた */
  calmed: boolean;
  /** 注意された回数（同じ人に何度も注意しない） */
  warned: number;
  /** このトラブルの ID（迷惑を受けた客の記録に使う） */
  troubleId: Id;
  /** 初めて周りに迷惑をかけた時刻（対応までの時間） */
  firstBotherT: number | null;
  /** 迷惑を受けた客と、下がった満足度（よい対応で一部を戻す） */
  victims: { id: Id; comfort: number; cleanliness: number }[];
}

/** 店外の喫煙 */
export interface SmokeState {
  until: number;
  troubleId: Id;
  /** 嫌な思いをした客 */
  annoyed: { id: Id; comfort: number }[];
  warned: boolean;
  /** 無視された回数 */
  ignored: number;
  nextCheck: number;
}

/** クレームの原因 */
export type ComplaintCause = 'mistake' | 'quality' | 'delay' | 'dirty' | 'unreasonable';
/** クレームへの対応 */
export type ComplaintResponse = 'apologize' | 'remake' | 'refund' | 'explain' | 'refuse';

export interface CustomerComplaint {
  id: Id;
  cause: ComplaintCause;
  /** 提供したあとのクレームか（提供前は作り直せず、返金は食券の払い戻しになる） */
  served: boolean;
  text: string;
  /** 試して受け入れてもらえなかった対応（同じクレームの間は選べない） */
  tried: ComplaintResponse[];
}

export type SpecialKind =
  | 'critic'
  | 'couple_her'
  | 'couple_him'
  | 'ramen_lover'
  | 'youtuber'
  | 'tv_performer'
  | 'tv_camera'
  | 'tv_staff'
  // じろ7 6-5: 珍客イベントの主役（宇宙人・金色覚醒・横バウンス・鼻をほじる客・クマ）
  | 'alien'
  | 'golden'
  | 'dancer'
  | 'nosepicker'
  | 'bear'
  | 'quarreler';

export interface CustomerSpecial {
  kind: SpecialKind;
  /** 発生したイベントの ID */
  eventId: Id;
  /** YouTuber の撮影 */
  film?: FilmState;
  /** テレビ取材の出演者（芸能人の ID）・食べ終えた */
  celebId?: string;
  ate?: boolean;
  /** セリフを言い終えた（一度の来店で一度だけ） */
  spoken: boolean;
  /** 金色覚醒: 覚醒した時刻・空へ飛び立った時刻（その日の t） */
  awakenedAt?: number;
  flyAt?: number;
}

export type CustomerLook = 'blonde_woman' | 'boyfriend' | 'alien' | 'bear';

export type OrderStatus = 'waiting' | 'served' | 'cancelled' | 'refunded';

export interface Order {
  id: Id;
  customerId: Id;
  seatId: Id;
  menuId: string;
  call: CallLevels;
  callRevealed: boolean;
  callAskedAt: number | null;
  createdAt: number;
  status: OrderStatus;
  servedAt: number | null;
  price: number;
  quality: number | null;
  mistakes: string[];
  remakes: number;
  /** 調理担当として予約した行為者 */
  cookId: Id | null;
}

// ───────────────────────── 在庫 ─────────────────────────

export interface Lot {
  id: Id;
  itemId: string;
  qty: number;
  unitCost: number;
  quality: number;
  createdDay: number;
  expiresDay: number;
}

export interface Delivery {
  id: Id;
  itemId: string;
  qty: number;
  unitCost: number;
  arriveDay: number;
  /** 当日便の到着sim時刻。翌朝便は null */
  arriveAt: number | null;
}

// ───────────────────────── 経済 ─────────────────────────

export type TxnType =
  | 'sale'
  | 'refund'
  | 'purchase'
  | 'wage'
  | 'rent'
  | 'upkeep'
  | 'utilities'
  | 'repair'
  | 'maintenance'
  | 'hire'
  | 'severance'
  | 'equipment'
  | 'equipmentSale'
  | 'expansion'
  | 'loan'
  | 'loanRepay'
  | 'interest'
  | 'arrearsPay'
  | 'relocation'
  /** 出店（物件の初期費用） */
  | 'store'
  /** 武器・弾・爆弾（隠し扉の武器庫。じろ2） */
  | 'weapon'
  /** 広告費（共通市場の仕様書 4.3。オーナーの判断 14） */
  | 'advertising'
  /** 店の周りの集客施設（じろ8） */
  | 'amenity'
  /** 核シェルター（じろ8） */
  | 'shelter'
  /** 地下の闇取引所で買った武器・弾・爆弾・核ミサイル（地下の計画 2026-12-01。市場のサーバーだけが動かす） */
  | 'blackmarket'
  /** 地下のカジノの賭け金と配当（地下の計画 2026-12-01。市場のサーバーだけが動かす） */
  | 'casino'
  /** 地下のプレイヤー間取引のお金（地下の計画 2026-12-01。市場のサーバーだけが動かす） */
  | 'trade'
  /** 企業間の貸し借り（共通市場。サーバーだけが動かす。じろ2: 改修設計書04）: 借りた・貸した・返した・返してもらった */
  | 'companyLoan'
  | 'companyLend'
  | 'companyRepay'
  | 'companyCollect'
  /** JIRO BANK（docs/BANK_PLAN.md。市場のサーバーだけが動かす）: 預け入れ・引き出し */
  | 'bankDeposit'
  | 'bankWithdraw'
  /** 株式（2026-12 に廃止。前の取引の記録と、廃止のときの精算だけ）: 売買・配当・経営指導料・新株の代金 */
  | 'stock'
  | 'dividend'
  | 'mgmtFee'
  | 'shareIssue'
  /** VIP の探偵の調査・店の秘匿の料金（統合修正 v2.0 VIP-001〜003。市場のサーバーだけが動かす） */
  | 'intel'
  /** 緑色の魔人への工作の依頼の料金と、強盗で奪った売上の入金（統合修正 v2.0 VIP-005・006。市場のサーバーだけが動かす） */
  | 'sabotage'
  /** 緑色の魔人の強盗で奪われた売上（狙われた会社の端末の 1 日。額はサーバーが日の条件で決める） */
  | 'robbery'
  /** 緑色の魔人に壊された店の再建費（統合修正 v2.0 VIP-006） */
  | 'rebuild'
  /** 特例の入金（オーナーの指示。2026-12-24 に 1 回だけ。市場のサーバーだけが動かす） */
  | 'grant';

/** 取引の台帳の1行: [入金の合計, 出金の合計（0以下）, 件数] */
export type TxnLedgerRow = [number, number, number];

/** 取引の種類ごとの台帳（GameState.ledger） */
export type TxnLedger = Partial<Record<TxnType, TxnLedgerRow>>;

/** 仕入れの記録（じろ2: 改修設計書02） */
export interface PurchaseRecord {
  day: number;
  itemId: string;
  packs: number;
  cost: number;
  /** 当日便 */
  express: boolean;
  /** 誰が頼んだか: 自分・自動発注・店長 */
  by: 'manual' | 'auto' | 'manager';
}

/**
 * 在庫の操作の記録（統合修正 v2.0 INV-001 発注の取り消し・INV-002 在庫の処分）。店ごと・新しいものが後ろ・60 件
 */
export interface InventoryOpRecord {
  day: number;
  kind: 'cancel' | 'dispose';
  itemId: string;
  qty: number;
  /** 取り消し: 返した額（全額）。処分: 損失（仕入れ値） */
  amount: number;
  /** 取り消した発注の当日便・翌朝便 */
  express?: boolean;
}

export interface Txn {
  id: Id;
  day: number;
  t: number;
  type: TxnType;
  amount: number;
  memo: string;
  /** 二重計上防止のためのキー（同じキーは一度だけ） */
  key: string;
}

export interface DayStats {
  sales: number;
  refunds: number;
  cogs: number;
  waste: number;
  wages: number;
  rent: number;
  upkeep: number;
  utilities: number;
  repairs: number;
  hiring: number;
  /** 広告費（古い日報にはない → 0） */
  ads?: number;
  interest: number;
  purchases: number;
  capex: number;
  served: number;
  customers: number;
  lost: number;
  balked: number;
  totalSeatWait: number;
  totalQueueWait: number;
  satisfactionSum: number;
  satisfactionCount: number;
  mistakes: number;
  stockouts: number;
  complaints: number;
  breakdowns: number;
  remakes: number;
  wasteItems: Record<string, number>;
  /** 品切れの内訳（食材・メニューごとの回数。原因の説明に使う）。古い日報にはない */
  stockoutItems?: Record<string, number>;
  /** 仕入れる食材の使用量（その日に使った分。「売れ行きに合わせる」自動発注に使う）。古い日報にはない */
  usedItems?: Record<string, number>;
  /** 仕入れて在庫に入った量（納品・店長の朝の仕入れ。在庫の式の確かめに使う。FIX-001）。古い日報にはない */
  receivedItems?: Record<string, number>;
  /**
   * 使わずに在庫から出た量（期限切れ・手動の処分・核ミサイルの被害）。在庫の式「最終在庫 = 初期在庫 + 納品 − 使用 − 処分」の処分（FIX-001）。
   * 廃棄の内訳（wasteItems）は、ゆですぎの麺など使ったあとの廃棄も入るので別に数える。古い日報にはない
   */
  disposedItems?: Record<string, number>;
  /** 閉店の時刻のあと、並んだ客に提供していた時間（営業の sim 秒。人件費・光熱費に入る。じろ1 5.3） */
  afterHoursSec?: number;
  /**
   * 店長が閉店後に発注した翌朝便（じろ1 5.8。店長に任せた店だけ）。forecast = 店長の翌日の予測
   * （その日の営業の数字・曜日・翌日の営業時間と定休日から。オーナーの指示 2026-11-11）
   */
  managerOrder?: { spent: number; packs: number; skipped: number; forecast?: ManagerForecast };
  /** 店長が営業中に当日便で仕入れた分（閉店までに足りなくなりそうな材料。オーナーの指示 2026-11-11） */
  managerExpress?: { spent: number; packs: number; items: Record<string, number> };
  /** 店内外のトラブル（食べ方・居座り・喫煙・店員の口論など）と、そのうち対応したもの（第2版 10。古いセーブにはない） */
  troubles?: number;
  troublesHandled?: number;
}

/** 店長の翌日の予測（来客 = 店に来る人数。杯数 = 出せる見込みの杯数） */
export interface ManagerForecast {
  day: number;
  closed: boolean;
  customers: number;
  bowls: number;
  /** 予測に使った営業日の数 */
  basis: number;
}

export interface DayReport extends DayStats {
  day: number;
  /** その日の営業時間の「来客の多さ」の合計（時間帯ごとの客の多さ × 営業の時間。店長の予測に使う。古い日報にはない） */
  demandWeight?: number;
  /** 営業利益（利息を含めない。この版より前の日報は利息を引いた値） */
  operatingProfit: number;
  /** 純売上（売上 − 返金）。古い日報にはない */
  netSales?: number;
  /** 最終利益（営業利益 − 利息）。古い日報にはない → operatingProfit が最終利益 */
  finalProfit?: number;
  cashStart: number;
  cashEnd: number;
  reputation: number;
  reviews: number;
  avgSatisfaction: number;
  avgWait: number;
  /** プレイヤーがいない店の日報: 'manager' = 店長の営業（1日単位の計算）、'closed' = 休業（Phase 2-4） */
  managed?: 'manager' | 'closed';
}

export interface Arrear {
  id: Id;
  amount: number;
  reason: string;
  sinceDay: number;
  dueDay: number;
}

export interface Loan {
  id: Id;
  principal: number;
  remaining: number;
  dailyRate: number;
  dailyPayment: number;
  takenDay: number;
}

// ───────────────────────── 評判 ─────────────────────────

export interface Review {
  id: Id;
  day: number;
  stars: number;
  text: string;
  parts: SatisfactionParts;
  regular: boolean;
  /** グルメ評論家（覆面調査員）の記事 */
  critic?: boolean;
}

export interface Regular {
  id: Id;
  name: string;
  traits: CustomerTraits;
  appearance: number;
  visits: number;
  favoriteMenu: string;
  favoriteCall: CallLevels;
  satisfactionSum: number;
  lastVisitDay: number;
  loyalty: number;
  rating: number;
}

// ───────────────────────── 通知・イベント ─────────────────────────

export type NoticeLevel = 'info' | 'warn' | 'danger' | 'good';

export interface Notice {
  id: Id;
  code: string;
  level: NoticeLevel;
  text: string;
  t: number;
  day: number;
}

export interface GameEvent {
  type: string;
  actorId?: Id;
  targetId?: Id;
  text?: string;
  value?: number;
  pos?: Vec2;
}

// ───────────────────────── 全体 ─────────────────────────

export interface CareerState {
  stage: number;
  goalsDone: string[];
  unlocked: string[];
  totalServed: number;
  bestDayServed: number;
  bestDayProfit: number;
  daysPlayed: number;
  /** 3日目の「従業員のチュートリアル」を案内したか（受けた・断ったのどちらでも true） */
  staffTutorialOffered?: boolean;
}

/**
 * チュートリアルの進み具合。basics = 営業0日目（練習の日）、staff = 3日目の従業員の回。
 * 手順の中身（文言・完了条件）は sim/tutorial.ts にあり、状態には番号と基準値だけを持つ。
 */
export interface TutorialState {
  kind: 'basics' | 'staff';
  step: number;
  /** 手順を始めたときの値（完了判定の基準。席・丼・汚れの ID など） */
  mark: Record<string, number | string>;
  /** その手順の開始処理を済ませたか */
  entered: boolean;
  /** 最後の手順まで終えた（basics は画面側で1日目を始める） */
  finished: boolean;
}

// ───────────────────────── 営業中のイベント ─────────────────────────

/** イベントの種類（安定した ID。設定値・記録・強制発生のキー） */
export type EventKind =
  | 'sns_buzz'
  | 'critic'
  | 'rare_couple'
  | 'rare_lover'
  | 'complaint_unreasonable'
  | 'explosion'
  | 'youtuber'
  | 'tv'
  // じろ7 6-5: 珍客イベント（data/chaos.ts の表）
  | ChaosKind;

/** 珍客・特殊イベントの種類（じろ7 6-5） */
export type ChaosKind = 'ufo' | 'golden' | 'bounce' | 'nosepick' | 'bear' | 'quarrel';

/** イベントの記録（じろ2: 改修設計書05。ID・日時・会社・店・確率・状態・結果・復元の記録） */
export interface EventRecord {
  id: Id;
  /** イベントの種類（incident = 客を襲った事件） */
  kind: EventKind | 'incident';
  day: number;
  /** その日の時刻（ゲームの秒） */
  t: number;
  /** 会社（屋号） */
  company: string;
  storeId: Id;
  /** 抽選の確率（わかるもの。強制・確率のないものは null） */
  chance: number | null;
  /** テスト用に強制発生した */
  forced: boolean;
  /** happening = 続いている、done = 終わった、restored = 仕込み開始時点に戻した */
  state: 'happening' | 'done' | 'restored';
  result?: string;
  /** 仕込み開始時点に戻した記録 */
  restores?: { day: number; t: number }[];
  // 以下はじろ7 6（独立したイベントの基盤）。古い記録にはない
  /** 同時に起きていたイベントの記録の ID */
  related?: Id[];
  /** 見た客・撮影した客の数 */
  witnesses?: number;
  films?: number;
  /** 連鎖のもとになったイベントの記録の ID */
  cause?: Id;
}

export interface EventStat {
  /** 抽選した回数 */
  draws: number;
  /** 発生した回数（テスト用の強制発生を含む） */
  fired: number;
  /** そのうちテスト用に強制発生した回数（実測の頻度から除くため） */
  forced: number;
  /** 最後に発生した営業日（-1 = まだ） */
  lastDay: number;
}

export interface BuzzState {
  id: Id;
  /** 営業の経過秒（openT）での開始・終了 */
  startT: number;
  endT: number;
  mult: number;
  /** 拡散している投稿 */
  post: string;
  /** 続く長さ（ゲームの分。1〜3時間の30分刻み。前のセーブにはない） */
  minutes?: number;
}

export type CriticItem = 'taste' | 'speed' | 'service' | 'cleanliness' | 'accuracy';

/** 覆面調査員（グルメ評論家）の評価。来店した翌日の仕込みの開始時に公開する */
export interface CriticReport {
  id: Id;
  day: number;
  publishDay: number;
  stars: number;
  scores: Record<CriticItem, number>;
  /** 食べずに帰った（待ちきれなかった） */
  walkedOut: boolean;
  published: boolean;
  text: string;
  /** 改善すべき項目（点数の低い順） */
  improve: CriticItem[];
}

/** 来客の倍率（覆面調査員の記事の反響など）。untilDay の営業まで続く */
export interface DemandEffect {
  id: Id;
  source: EventKind;
  mult: number;
  untilDay: number;
  /** この日から効く（ない場合はすぐ。テレビ取材の翌日・翌々日など） */
  fromDay?: number;
}

/** YouTuber の撮影（許可の有無と撮影の状態は別に持つ。第2版 11） */
export interface FilmState {
  /** 許可: asking = 確認中、permitted = 許可した、denied = 許可しなかった（時間切れを含む）、unasked = 聞かれなかった */
  permission: 'asking' | 'permitted' | 'denied' | 'unasked';
  /** 撮影: none = まだ、filming = 撮影中、done = 撮り終えた、stopped = やめさせた */
  filming: 'none' | 'filming' | 'done' | 'stopped';
  /** 許可なく撮影する気がある（抽選の結果。撮影が始まるのは席に着いてから） */
  sneaky: boolean;
  /** やめるよう伝えた回数 */
  warned: number;
  /** 試した対応（同じ対応は続けて選べない） */
  tried: string[];
  requestId: Id | null;
  troubleId: Id;
  /** 次に撮影のセリフを言う時刻 */
  talkAt: number;
  // 以下はじろ7 Phase 7（続く YouTuber・企画・5段の許可・動画）。古いセーブにはない
  /** YouTuber（FameState.creators の ID） */
  creatorId?: Id;
  /** 企画 */
  plan?: VideoPlan;
  /** ホストが答えた撮影の許可（5段）。答えていなければない */
  level?: FilmLevel;
  /** 撮影中に起きた珍事（動画に映る） */
  featured?: string[];
}

/** 撮影の許可（5段。設計書 7-4）: 全部・店内だけ・厨房以外・この企画だけ・断る */
export type FilmLevel = 'full' | 'dining' | 'noKitchen' | 'planOnly' | 'deny';

/** 動画の企画（設計書 7-3）。plain = 許可の範囲で撮れなかったときのふつうの食レポ */
export type VideoPlan = 'bigEat' | 'kitchen' | 'spicyBig' | 'live' | 'crazy' | 'interview' | 'plain';

/** 動画の結果（設計書 7-6）: 普通・小さな成功・大ヒット・大バズ・炎上・あとで評価が下がる */
export type VideoOutcome = 'normal' | 'small' | 'hit' | 'viral' | 'flame' | 'sour';

/** YouTuber（一度来ても消えずに残る。設計書 7-1。すべて架空の人物・チャンネル） */
export interface Creator {
  id: Id;
  name: string;
  channel: string;
  /** 登録者数 */
  subs: number;
  /** 人気（0..1） */
  popularity: number;
  genre: 'gourmet' | 'challenge' | 'variety' | 'vlog' | 'review';
  personality: 'polite' | 'loud' | 'reckless' | 'calm';
  style: 'handheld' | 'tripod' | 'live';
  /** 動画の品質・炎上しやすさ・店への興味（0..1） */
  quality: number;
  flameRisk: number;
  interest: number;
  /** 店との関係（-1..1。よい撮影で上がり、断られる・揉めると下がる） */
  relation: number;
  visits: number;
  lastVisitDay: number;
  /** 投稿した動画（Video.id） */
  videos: Id[];
  /** ほかの YouTuber の動画を見て来た（その動画の ID） */
  discoveredFrom?: Id | null;
}

/** 動画（設計書 7-5） */
export interface Video {
  id: Id;
  creatorId: Id;
  title: string;
  /** 撮った日・投稿する日 */
  day: number;
  postDay: number;
  posted: boolean;
  plan: VideoPlan;
  level: FilmLevel | 'none';
  /** 品質・面白さ・珍しさ（0..1） */
  quality: number;
  fun: number;
  rarity: number;
  /** 映った珍事 */
  featured: string[];
  /** 許可なく撮った */
  sneaky: boolean;
  views: number;
  likes: number;
  comments: number;
  /** 広がり方（0..1） */
  spread: number;
  outcome: VideoOutcome | null;
  /** 店への影響（知名度・話題性・評判の変化） */
  effect: { awareness: number; topic: number; reputation: number };
}

/** SNS の投稿の種類（設計書 8） */
export type SnsKind = 'photo' | 'review' | 'ufo' | 'golden' | 'dance' | 'rare' | 'staff' | 'nuisance' | 'quarrel' | 'share';

/** 一般の客の SNS の投稿（設計書 8） */
export interface SnsPost {
  id: Id;
  day: number;
  t: number;
  /** 投稿者（ハンドルネーム。実在の人物ではない） */
  author: string;
  kind: SnsKind;
  text: string;
  /** 話題性・信ぴょう性（0..1）・好意（-1..1）・拡散力（0..1）・反応の数 */
  topic: number;
  credibility: number;
  favor: number;
  reach: number;
  reactions: number;
  /** 関係する動画・イベントの記録 */
  ref?: Id | null;
}

/** 店の伝説のランク（設計書 9-4）: 通常・希少・激レア・伝説・神話級 */
export type LegendRank = 'normal' | 'rare' | 'epic' | 'legend' | 'myth';

/** 店の伝説・珍事件の記録（設計書 9） */
export interface Legend {
  id: Id;
  /** 何の伝説か（珍客イベントの種類・viral・sns・tv・chain） */
  kind: string;
  title: string;
  day: number;
  t: number;
  storeId: Id;
  storeName: string;
  summary: string;
  /** 関係者（YouTuber・芸能人・珍客の呼び名） */
  people: string[];
  /** 関連するイベントの記録・動画の ID */
  related: Id[];
  /** SNS の投稿の数・動画の再生数・来客への影響（増えた割合の見込み） */
  sns: number;
  views: number;
  customers: number;
  /** 珍しさ・大事さ（0..1）と合計の点数 */
  rarity: number;
  importance: number;
  score: number;
  rank: LegendRank;
  /** 棚に飾る物 */
  display: 'photo' | 'sign' | 'plaque' | 'trophy' | 'video';
  /** この伝説で得た称号 */
  earnedTitle?: string;
}

/** 知名度・話題性・SNS・YouTuber・店の伝説（じろ7 Phase 7。店ごと） */
export interface FameState {
  /** 専用の乱数（ほかの乱数の並びを変えない） */
  rng: number;
  /** 知名度（0..100。店を知っている人の多さ。ゆっくり上がり、ゆっくり下がる） */
  awareness: number;
  /** 話題性（0..100。今の話題の強さ。毎日薄れる） */
  topic: number;
  /** 日ごとの記録（新しいものが後ろ。30日分） */
  history: { day: number; awareness: number; topic: number; reputation: number }[];
  /** SNS の投稿（新しいものが後ろ） */
  posts: SnsPost[];
  /** 今日の投稿の数と話題（翌朝にまとめて話題性・知名度へ） */
  today: { day: number; posts: number; topic: number; favor: number; awareness: number };
  creators: Creator[];
  videos: Video[];
  /** ほかの YouTuber が動画を見て来やすくなる（倍率と日数） */
  ytBoosts: { untilDay: number; mult: number; from: Id }[];
  legends: Legend[];
  /** 得た称号（古い順） */
  titles: string[];
  /** SNS の大拡散を伝説にした最後の日（何度も同じことを記録しない） */
  lastExplosionDay: number;
}


/** ホストに判断を求める確認（撮影の許可・テレビ取材） */
export interface HostRequest {
  id: Id;
  kind: 'filming' | 'tv';
  /** 対象（YouTuber の客の ID、テレビ取材の ID） */
  subjectId: Id;
  text: string;
  askedAt: number;
  /** この時刻までに答えがなければ断ったことにする */
  timeoutAt: number;
}

/** 許可した撮影が完了したことによる SNS バズの確率の上昇（重ねられる。オーナー回答） */
export interface BuzzBoost {
  id: Id;
  /** 撮影した日。untilDay まで効く */
  day: number;
  untilDay: number;
  add: number;
}

/** テレビ取材の来店 */
/** テレビ取材の局のランク（じろ8: 地上波は来客の増え方が大きく長い、BS は小さめ） */
export type TvTier = 'terrestrial' | 'bs';

export interface TvVisit {
  id: Id;
  day: number;
  show: string;
  /** 地上波か BS か（この版の前の取材にはない = 今までの効果） */
  tier?: TvTier;
  /** 出演する芸能人（架空）の ID */
  celebs: string[];
  status: 'asking' | 'accepted' | 'declined' | 'done' | 'failed';
  requestId: Id | null;
  memberIds: Id[];
  /** 通常の客への影響（1人1回だけ） */
  troubleId: Id;
}

/** 芸能人のサイン（店の壁に飾る。収益への効果はない） */
export interface CelebritySign {
  celebId: string;
  name: string;
  show: string;
  /** 番組の局のランク（この版の前のサインにはない） */
  tier?: TvTier;
  /** 初めてもらった日 */
  day: number;
  /** 取材に来た回数（同じ人のサインは1枚で、回数を数える） */
  visits: number;
  lastDay: number;
}

/** 爆発事故。warning = 設備の異常（営業は続く）、destroyed = 店が壊滅（営業処理は止まる） */
export interface AccidentState {
  id: Id;
  day: number;
  stage: 'warning' | 'destroyed';
  /** その段階の経過秒 */
  t: number;
  /** 異常を起こした設備 */
  sourceId: Id | null;
  pos: Vec2;
  /** 燃えている設備と、燃え始めた時刻（予兆の経過秒）。燃え移った順。古い状態にはない */
  burning?: { id: Id; at: number }[];
  /** 次に燃え移る予兆の経過秒 */
  nextSpread?: number;
  /** 騒いだ回数（人の ID ごと。同じ人が何度も同じことを言わない） */
  panicked?: Record<Id, number>;
  /** イベントの記録の id（じろ2） */
  eventId?: Id;
}

export interface ShopEvents {
  /** イベント専用の乱数（既存の s.rng の並びを変えないため。リセットでも戻さない） */
  rng: number;
  /** イベントごとの抽選・発生の記録（実測の発生頻度。リセットでも戻さない） */
  stats: Record<string, EventStat>;
  /** その日の回数（理不尽なクレーム・珍しい客など。日が変わると消える） */
  daily: { day: number; counts: Record<string, number> };
  buzz: BuzzState | null;
  /** 次に SNS バズを抽選する営業の経過秒 */
  nextBuzzCheck: number;
  /** 覆面調査員が来る予定（開店時の抽選で当たった日） */
  criticPlan: { day: number; afterOpenT: number } | null;
  /** 覆面調査員の評価（公開前・公開済み。最近のものだけ） */
  critics: CriticReport[];
  effects: DemandEffect[];
  /** 理不尽なクレームを最後に言われた時刻（その日の t） */
  unreasonableAt: number;
  /** テスト用: 次の来店・提供で必ず起こすイベント */
  forced: EventKind[];
  /** 爆発事故を抽選した最後の営業日（同じ日に二度抽選しない。リセットでも戻さない） */
  accidentDrawDay: number;
  /** 抽選で当たった事故の予定 */
  accidentPlan: { id: Id; day: number; atOpenT: number } | null;
  accident: AccidentState | null;
  /** 仕込み開始時点に戻した回数 */
  resets: number;
  // 以下は第2版 Phase 4（sim/media.ts）。古いセーブにはないので任意の項目
  /** ホストに判断を求めている確認 */
  requests?: HostRequest[];
  /** YouTuber が来る予定（開店時の抽選） */
  youtuberPlan?: { day: number; afterOpenT: number; forced?: boolean } | null;
  /** 許可した撮影による SNS バズの確率の上昇 */
  buzzBoosts?: BuzzBoost[];
  /** テレビ取材が来る予定・来ている取材 */
  tvPlan?: { day: number; afterOpenT: number; forced?: boolean } | null;
  tv?: TvVisit | null;
  /** 芸能人のサイン（壁に飾る順） */
  signs?: CelebritySign[];
  /** イベントの記録（新しいものが後ろ。じろ2。古いセーブにはない） */
  log?: EventRecord[];
  /** 珍客イベント（じろ7 6。古いセーブにはない） */
  chaos?: ChaosState;
}

/** 珍客イベントの状態（sim/chaos.ts） */
export interface ChaosState {
  /** 珍客イベント専用の乱数（events.rng・s.rng の並びを変えない） */
  rng: number;
  /** 開店のときの抽選で当たった予定（その日の、ある時刻のあとに来た新規の客が主役になる） */
  plans: ChaosPlan[];
  /** 起きているイベント（主役が店にいる間） */
  active: ChaosRun[];
  /** 連鎖: 別のイベントの起こりやすさの倍率（日数つき） */
  boosts: ChaosBoost[];
  /** 店の前の UFO（降りる・着陸・飛び立つ） */
  ufo: UfoState | null;
}

export interface ChaosPlan {
  kind: ChaosKind;
  day: number;
  /** 営業の経過秒（openT）がこれを過ぎたら */
  afterOpenT: number;
  /** 連鎖の深さ（0 = 自然に起きた） */
  depth: number;
  /** 連鎖のもとのイベントの記録の ID */
  cause: Id | null;
  chance?: number | null;
  /** テスト用の強制発生 */
  forced?: boolean;
}

export interface ChaosRun {
  id: Id;
  /** イベントの記録（EventRecord）の ID */
  recordId: Id;
  kind: ChaosKind;
  day: number;
  t: number;
  /** 主役の客（最初が主役） */
  customerIds: Id[];
  depth: number;
  cause: Id | null;
  /** 同時に起きていたイベントの記録の ID */
  related: Id[];
  /** 撮影した客・見た客の数 */
  films: number;
  witnesses: number;
  /** 反応した客（同じイベントに一度だけ） */
  reacted: Id[];
  /** イベントごとの進み具合 */
  step: number;
  acc?: number;
  /** 記録に足す結果の一言 */
  note?: string;
}

export interface ChaosBoost {
  kind: ChaosKind;
  mult: number;
  /** この日まで */
  untilDay: number;
  /** もとのイベントの記録の ID */
  cause: Id;
  /** 連鎖の深さ（上限まで） */
  depth: number;
}

export interface UfoState {
  /** イベントの ID（ChaosRun.id） */
  id: Id;
  phase: 'descend' | 'landed' | 'ascend';
  /** その段階の経過秒 */
  t: number;
  x: number;
  z: number;
  /** 乗ってきた宇宙人の客 */
  alienId: Id;
}

/** 仕込み開始時点の状態の控え。日報・口コミ（営業中は変わらない）と、プレイヤー（接続で変わる）は入れない */
export type SnapshotState = Omit<GameState, 'prepSnapshot' | 'history' | 'reviews' | 'players' | 'company'>;

export interface PrepSnapshot {
  day: number;
  state: SnapshotState;
}

export interface Bankruptcy {
  day: number;
  cash: number;
  debt: number;
  reason: string;
}

export interface GameState {
  schema: number;
  seed: number;
  /** 閉店のあと、従業員が帰るのを待ち始めた時刻（s.t。待っている間だけ） */
  closeWaitSince?: number;
  rng: number;
  shopName: string;
  /** 0 から始まる連番ID */
  nextId: number;
  /** 状態バージョン（変更ごとに増加。ネットワーク同期の順序番号） */
  version: number;

  day: number;
  phase: DayPhase;
  /** その日の経過sim秒 */
  t: number;
  /** 営業開始からの経過秒 */
  openT: number;
  /** 拡張工事で休業中の残り日数 */
  closedForConstruction: number;

  money: number;
  arrears: Arrear[];
  loans: Loan[];
  transactions: Txn[];
  /**
   * 取引の台帳: 取引の種類ごとの [入金の合計, 出金の合計（負）, 件数] の累計（economy.ts の cash が足す。捨てない）。
   * 取引の一覧（transactions）は古い分・多すぎる分を捨てるので、共通市場のサーバーはこの台帳の差でお金を確かめる（verify.ts）。
   * 古いセーブにはない（最初の取引で 0 から作る）
   */
  ledger?: TxnLedger;
  today: DayStats;
  history: DayReport[];
  cashAtDayStart: number;
  /**
   * 営業の終わりに結果を確定した日（共通市場: 精算したらすぐ、その日の会社の日報・ほかの店の営業を確定して送る。じろ7 5）。
   * この日の「翌日の仕込みへ」では日報を作り直さず、確定のあとに動いたお金（閉店後の発注・採用など）は次の日の日報に入れる
   */
  finalizedDay?: number;
  /** 結果を確定したときの、その日のお金の集計（確定のあとに動いた分を次の日へ回すのに使う）と手元の現金 */
  /**
   * 共通市場: 端末で営業中に入れた、企業間の貸し借りのお金の届け物の id（取引の key）。サーバーが日の確定のときに、
   * 入れたものと入れていないものを分けるのに使う（credit.ts）
   */
  appliedCredits?: string[];
  finalizeBase?: Record<string, number>;
  cashAtFinalize?: number;

  inventory: Lot[];
  deliveries: Delivery[];
  /** 当日の自動発注設定（itemId → 目標在庫） */
  autoOrder: Record<string, number>;
  /**
   * 自動発注のしかた。manual: 目安の量まで（今まで）。sales: 最近の使用量に合わせて自動で量を決める（統合進化設計書 v2.1。店長の発注方針にも使う）。
   * 古い状態にはない → manual
   */
  autoOrderMode?: 'manual' | 'sales';
  /** 仕込みの目安（作った品の量。品の id → 量）。ない品は自動（売れ行きから。じろ1 5.8） */
  prepTargets?: Record<string, number>;
  /**
   * 開店前の仕込みの計画（オーナーの指示 2026-11-12）。その日の開店までに、品ごとにこの量（できた品の量）まで仕込む。
   * day の日の仕込みの時間だけ使う
   */
  prepPlan?: { day: number; items: Record<string, number> };
  /** 仕込みの量を時間帯・曜日で変える倍率（weekday[0..6] = WEEKDAY_LABEL の順（weekdayOf の値）、hours[i] = 開店から i 時間目。なければ 1） */
  prepSchedule?: { weekday?: number[]; hours?: number[] };
  /** 自動の仕入れ（自動発注・店長の発注・当日便）をしない食材（じろ2: 食材ごとの有効/無効。目安の量は残る） */
  autoOrderOff?: string[];
  /** 仕入れの記録（新しいものが後ろ。60件。じろ2） */
  purchaseLog?: PurchaseRecord[];
  /** 発注の取り消し・在庫の処分の記録（新しいものが後ろ。60件。統合修正 v2.0 INV-001/002。前の版にはない） */
  inventoryLog?: InventoryOpRecord[];
  /** 今日の営業時間（朝に店の設定から決まる。前のセーブにはない → 11:00〜15:00。じろ1 5.1） */
  todayHours?: StoreHours;
  /** 今日の何番目の営業の枠か（0〜。中休みのあとの開店で1つ進む） */
  sessionIdx?: number;
  /** 今の枠の営業が終わって、店内のお客さんが帰ったら中休みに入る */
  breakPending?: boolean;

  equipment: Equipment[];
  seats: Seat[];
  bowls: Bowl[];
  dirt: DirtSpot[];
  /** 隠し扉と武器庫（じろ1 5.12。古いセーブにはない） */
  armory?: ArmoryState;
  /** 客を襲った日の事件（警察が来てその日の営業が終わる。古いセーブにはない） */
  incident?: IncidentState | null;
  /** 共通市場: 今日この会社に着弾する核ミサイル（日の条件でサーバーから届く。じろ8） */
  strikeOrder?: StrikeOrder | null;
  /** 共通市場: この会社に向かっている核ミサイルの知らせ（画面に出すだけ） */
  strikeAlerts?: StrikeAlert[];
  /** 核ミサイルの演出（今いる店に来たとき） */
  strikeFx?: StrikeFx | null;
  /** 受けた核ミサイルの id（サーバーが着弾を確かめる。直近だけ） */
  strikesTaken?: string[];
  /** 共通市場: 今日この会社の店に来る緑色の魔人の工作（日の条件でサーバーから届く。依頼者は入っていない。統合修正 v2.0 VIP-005・006） */
  sabotageOrders?: SabotageOrder[];
  /** 店の中の緑色の魔人の演出（今いる店に来たとき） */
  sabotageFx?: SabotageFx | null;
  /** 受けた工作の記録（知らせのカード・サーバーの確かめ。新しい 30 件） */
  sabotageLog?: SabotageCard[];
  /** 厨房全体の汚れ 0..1 */
  kitchenGrime: number;
  lostItems: LostItem[];
  layoutVersion: number;

  players: Player[];
  employees: Employee[];
  candidates: Candidate[];

  customers: Customer[];
  orders: Order[];
  /** 店外行列の顧客ID（先頭から） */
  queue: Id[];
  /** 店内の後ろ待ち（食券購入済み） */
  insideQueue: Id[];
  /** 来店の累積値（ポアソン到着の端数） */
  arrivalAcc: number;
  /** 当日の来店者を作る元になった常連IDの済みリスト */
  regularsVisitedToday: Id[];

  reputation: number;
  reviews: Review[];
  todayReviews: Review[];
  regulars: Regular[];

  career: CareerState;
  prices: Record<string, number>;
  /** 一時停止中のメニュー */
  pausedMenu: string[];

  notices: Notice[];
  bankruptcy: Bankruptcy | null;
  /** 共同経営でホストが切断し一時停止しているか */
  paused: boolean;
  /** チュートリアル中なら進み具合（ひとりプレイのみ） */
  tutorial?: TutorialState | null;
  /** 営業中のイベント（古いセーブにはない。sim/events.ts の ensureEvents で補う） */
  events?: ShopEvents;
  /** 知名度・話題性・SNS・YouTuber・店の伝説（じろ7 Phase 7。店ごと。古いセーブにはない。sim/fame.ts の ensureFame で補う） */
  fame?: FameState;
  /** その日の仕込み開始時点の控え（爆発事故のリセット用。共同経営では配信しない） */
  prepSnapshot?: PrepSnapshot | null;
  /**
   * 会社（統合進化設計書 v2.1 Phase 2）。お金・借入・キャリアは会社のもの（GameState の money などをそのまま使う）。
   * プレイヤーがいる店の中身は GameState の店の部分（設備・従業員・在庫・評判・日報など）にあり、ほかの店は stores[].snapshot にある
   */
  company: CompanyState;
  /**
   * 共通市場の客の取り合いの倍率（店の id → 倍率。1 = 競合なし）。サーバーが日の始めに渡す（その日の条件）。
   * ひとりプレイ・共同経営では null（倍率なし）
   */
  marketDemand?: Record<string, number> | null;
  /** 共通市場の会社（端末が市場の営業を始めるとき付ける）。武器は保管庫では買えず、地下の闇取引所で買う（地下の計画 2026-12-01） */
  onlineMarket?: boolean;
  /**
   * 新しく借りられない理由（共通市場で企業間の借金を返さず債務不履行になった会社。サーバーが決める。じろ2: 改修設計書04）。
   * ひとりプレイ・共同経営ではない
   */
  creditBlocked?: string | null;
  /** 共通市場の企業間の貸し借りの残り（借りている額・貸している額。元本＋利息。サーバーが書く。企業価値と負債に入れる） */
  companyCredit?: { owed: number; lent: number };
  /**
   * JIRO BANK の預金の写し（共通市場。サーバーが書く。docs/BANK_PLAN.md 7 章）: dep = 預金残高（企業価値に入れる）、
   * x = 受け取った送金 − 送った送金 の累計（ランキングの企業価値から除く）
   */
  bank?: { dep: number; x: number };
}

// ───────────────────────── 会社と店舗（Phase 2） ─────────────────────────

/** 店を切り替えるときに入れ替える、店ごとの項目（GameState のキー。一覧は sim/company.ts の STORE_KEYS） */
export type StoreKey =
  | 'inventory'
  | 'deliveries'
  | 'autoOrder'
  | 'autoOrderMode'
  | 'equipment'
  | 'seats'
  | 'bowls'
  | 'dirt'
  | 'kitchenGrime'
  | 'lostItems'
  | 'employees'
  | 'candidates'
  | 'customers'
  | 'orders'
  | 'queue'
  | 'insideQueue'
  | 'arrivalAcc'
  | 'regularsVisitedToday'
  | 'reputation'
  | 'reviews'
  | 'todayReviews'
  | 'regulars'
  | 'prices'
  | 'pausedMenu'
  | 'history'
  | 'closedForConstruction'
  | 'prepTargets'
  | 'prepPlan'
  | 'prepSchedule'
  | 'autoOrderOff'
  | 'purchaseLog'
  | 'inventoryLog'
  | 'fame';


/** プレイヤーがいない店の中身（店の段階 = 席の数の段階も店ごと） */
export type StoreSnapshot = Pick<GameState, StoreKey> & { stage: number };

/** 店の方針（店長がこの方針で営業する。Phase 2-4） */
export interface StorePolicy {
  /** 定価に対する価格の倍率 */
  priceMult: number;
  /** 自動発注 */
  orderMode: 'manual' | 'sales';
  /** 1日の修理費の上限（円）。超える故障は翌日に回す */
  repairCap: number;
  /** 定期メンテを予約するか */
  maintenance: boolean;
  /** 1日の広告費（円。開店のときに払う。古いデータにはない → 0） */
  adBudget?: number;
  /** 人手が足りない日（自動営業・店長の営業）に短期バイトを1人呼ぶか（仕様書 4.3。古いデータにはない → 呼ばない） */
  tempWhenShort?: boolean;
  /** 食材の在庫の安全基準（見込みの杯数に対する仕入れの余裕の倍率。古いデータにはない → 1） */
  safetyStock?: number;
  /** 翌朝便の発注をだれがするか（じろ1 5.8）: 'manager' = 店長がいれば店長が需要の見込みから発注する（ない → manager）、'self' = 自分の発注の設定 */
  orderBy?: 'manager' | 'self';
  /** アルバイトのシフトをだれが組むか（オーナーの指示 2026-11-11）: 'manager' = 店長がいれば毎週組み直す（ない → manager）、'self' = 自分で組む */
  shiftBy?: 'manager' | 'self';
}

/** 営業時間（じろ1 5.1）。時刻は0:00からの分（24時を超えると翌日。日をまたぐ営業） */
export interface StoreHours {
  /** 営業の枠（1〜3つ。時刻の早い順） */
  sessions: { open: number; close: number }[];
  /** 定休日の曜日（月=0 … 日=6） */
  closedDays: number[];
}

/**
 * 会社全体の自動経営の方針（共通市場の仕様書 4.3・4.5。店ごとの方針は StorePolicy）。
 * 初期値は保守的（重大な借入・拡張は、許可しない限り自動ではしない）。株式発行・企業買収はまだないので常に禁止
 */
export interface CompanyPolicy {
  /** 期限を過ぎた未払金を払えない日に、緊急の融資を受けてよいか（許可しないと、払えない日に破産することがある） */
  allowLoan: boolean;
  /** 資金に余裕があるとき、本店の拡張（工事）をしてよいか */
  allowExpansion: boolean;
  /** 赤字のときの対応: 'none' = 何もしない、'cutCosts' = 3日続けて赤字なら広告と短期バイトを止める */
  deficit: 'none' | 'cutCosts';
}

export interface StoreEntry {
  id: Id;
  name: string;
  /** 物件（data/properties.ts）。1店舗目は 'home' */
  propertyId: string;
  /** 出店の場所（市区町村のコード5桁。出店マップ）。前のセーブの店・場所を決めていない1店目はない → 倍率 ×1 */
  location?: string;
  /** 開店した日 */
  openedDay: number;
  /** 店長（社員の id）。プレイヤーがいる店では空でもよい */
  managerId: Id | null;
  policy: StorePolicy;
  /** プレイヤーがいない店の中身。プレイヤーがいる店（activeStoreId）は null（中身は GameState にある） */
  snapshot: StoreSnapshot | null;
  /** 営業時間（ない → 11:00〜15:00・定休日なし。じろ1 5.1） */
  hours?: StoreHours;
  /** 日ごとの店長代理の任命（じろ7 2-3。過ぎた日は消す） */
  deputies?: DeputyAppointment[];
  /** 店の周りの集客施設（じろ8。data/amenities.ts。前のセーブの店にはない） */
  amenities?: StoreAmenity[];
  /** 核シェルター（じろ8） */
  shelter?: StoreShelter;
  /** 核ミサイルが当たった（復旧工事で休業。pendingClose: 今いる店で、次の日から休業を始める） */
  strikeHit?: { strikeId: Id; day: number; pendingClose?: boolean; /** 休業の日数（核ミサイル超をシェルターで半分にした。ないときは BALANCE.missile.closeDays） */ closeDays?: number };
  /**
   * 緑色の魔人に壊された（統合修正 v2.0 VIP-006・オーナーの判断 Q20）。再建費（cost）を払うまで営業できない。
   * 払った日（paidDay）から SABOTAGE.wreck.rebuildDays 営業日の工事のあと再開し、そのとき消える
   */
  wreck?: { id: Id; day: number; cost: number; paidDay?: number };
  /** 緑色の魔人の営業妨害（fromDay〜untilDay の営業日の来客 × mult。Q18） */
  harass?: { id: Id; fromDay: number; untilDay: number; mult: number };
  /**
   * 休業にした（オーナーの判断 2026-12-08: 会社のタブで「自分・店長・休業」から選ぶ）。店長がいても営業しない。家賃などはかかる。
   * プレイヤーが入ると外れる。プレイヤーがいる店は休業にできない
   */
  suspended?: boolean;
}

/** 核ミサイルの着弾の指示（その会社のその営業日。at = 営業時間の中の割合） */
export interface StrikeOrder {
  id: Id;
  gameDate: number;
  at: number;
  /** 対象の店（その都道府県〔核ミサイル超は地方〕にある店） */
  stores: Id[];
  attackerName: string;
  /** 対象の地域の名前（都道府県。核ミサイル超は「関東地方」など） */
  prefName: string;
  /** 兵器（ない = 弾道ミサイルZ。前の保存の核ミサイルも Z として着弾する） */
  weapon?: 'super';
}

/** 向かっている核ミサイルの知らせ */
export interface StrikeAlert {
  id: Id;
  attackerName: string;
  prefName: string;
  /** 兵器（ない = 弾道ミサイルZ） */
  weapon?: 'super';
  /** 着弾する営業日と、あと何営業日か */
  day: number;
  daysLeft: number;
  /** 対象になっている自分の店の名前 */
  stores: string[];
}

/** 緑色の魔人の工作の指示（その会社のその営業日。統合修正 v2.0 VIP-005・006。依頼者は入れない: オーナーの判断 Q12） */
export interface SabotageOrder {
  id: Id;
  gameDate: number;
  /** 魔人が現れる時刻（営業時間の中の割合） */
  at: number;
  storeId: Id;
  /** 1 営業妨害・2 強盗・3 店舗破壊 */
  level: 1 | 2 | 3;
  /** 成功するか（サーバーが依頼のときに決めた） */
  success: boolean;
  /** 強盗の成功: 奪う日と額（直近に確定した営業日の売上。サーバーが決める。0 なら奪うものがない） */
  loot?: { day: number; amount: number };
  /** 店舗破壊の成功: 再建費 */
  rebuild?: number;
}

/** 店の中の緑色の魔人の演出（今いる店に来た日。動きは sim/sabotage.ts の demonPose で時刻から決める） */
export interface SabotageFx {
  id: Id;
  level: 1 | 2 | 3;
  success: boolean;
  day: number;
  /** 現れた時刻（s.t） */
  t0: number;
  /** 入ってくる道（歩道 → 入口 → 店の中の立つ所）と出ていく道 */
  pathIn: Vec2[];
  pathOut: Vec2[];
  /** 着いた時刻と、工作をする時刻（t0 からの秒） */
  arriveSec: number;
  impactSec: number;
  /** 被害を入れた */
  applied?: boolean;
  /** 工作をするときに向く方向（強盗: 券売機。なければ店の奥） */
  actYaw?: number;
  /** 着いてローブを脱いだ（端末の音の合図を 1 回だけ出す） */
  revealed?: boolean;
  /** 営業を終える時刻（店舗破壊の成功。s.t） */
  endAt: number | null;
}

/** 受けた工作の記録（知らせのカード。依頼者は入れない） */
export interface SabotageCard {
  id: Id;
  day: number;
  storeId: Id;
  storeName: string;
  level: 1 | 2 | 3;
  success: boolean;
  /** 奪われた額（強盗） */
  robbed?: number;
  /** けがをした従業員の数（強盗） */
  injured?: number;
  /** 再建費（店舗破壊） */
  rebuild?: number;
  /** 営業妨害が続く最後の営業日 */
  harassUntil?: number;
  /** 知らせのカードを閉じた（見た）。状態に残すので、セーブ・日の確定でほかの端末にも届き、二度出さない（2026-12-16） */
  seen?: boolean;
}

/** 核ミサイルの演出の状態（今いる店に来た日） */
export interface StrikeFx {
  id: Id;
  day: number;
  /** 知らせが出た時刻（s.t）。fxImpactSec 秒後に着弾 */
  t0: number;
  /** 今いる店がシェルターで守られたか */
  shelter: boolean;
  /** 着弾のあと（客が逃げた） */
  impactDone?: boolean;
  /** 営業を終える時刻（守られなかったとき） */
  endAt: number | null;
  attackerName: string;
}

/** 店の核シェルター（ready = 備えている、active = ミサイルを防いで起動中） */
export type StoreShelter = { status: 'ready'; boughtDay: number } | { status: 'active'; until: number; strikeId: Id };

/** 店の周りに建てた集客施設（建てた次の営業日から効く） */
export interface StoreAmenity {
  /** data/amenities.ts の AmenityId */
  id: string;
  builtDay: number;
}

/** 会社の日報の、店ごとの行 */
export interface CompanyStoreLine {
  storeId: Id;
  name: string;
  /** プレイヤーがいた店か（いない店は店長の営業の計算） */
  played: boolean;
  netSales: number;
  operatingProfit: number;
  served: number;
  customers: number;
  reputation: number;
}

/** 会社の日報（店舗の合計。利息・借入の返済は会社のもの） */
export interface CompanyDayReport {
  day: number;
  stores: CompanyStoreLine[];
  netSales: number;
  operatingProfit: number;
  interest: number;
  finalProfit: number;
  served: number;
  cashEnd: number;
}

export interface CompanyState {
  /**
   * 店長がいなくても店主（プレイヤー）が自分で回す店（オンライン市場の本店）。店長の営業の計算では店主が店長の代わりになる。
   * ひとりプレイでは使わない（プレイヤーがいる店は細かいシミュレーション）
   */
  ownerStoreId?: Id;
  activeStoreId: Id;
  stores: StoreEntry[];
  /** 会社の日報（直近60日） */
  history: CompanyDayReport[];
  /** 会社全体の自動経営の方針（古いデータにはない → 初期値） */
  policy?: CompanyPolicy;
  /**
   * オンライン市場での出店の範囲（じろ1 Q13）。市場の街 → 同じ都道府県 → 同じ地方 → 全国の順に、市場の成績で広がる（戻らない）。
   * ひとりの経営にはない（店の数で決まる）
   */
  marketRange?: { city: string; scope: MarketScope };
  /** 閉めた店（じろ8「黒字化できない店舗を潰す」。直近だけ残す） */
  closedStores?: ClosedStore[];
  /** 従業員の異動の記録（新しいものが後ろ。60 件。統合修正 v2.0 HR-001。前の版にはない） */
  transferLog?: TransferRecord[];
}

/** 従業員の異動の記録（統合修正 v2.0 HR-001） */
export interface TransferRecord {
  day: number;
  employeeId: Id;
  name: string;
  employment: 'full' | 'part';
  fromStoreId: Id;
  fromName: string;
  toStoreId: Id;
  toName: string;
  /** 異動先の店長になった */
  asManager?: boolean;
  /** 元の店の店長だった（任命は外れた） */
  wasManager?: boolean;
}

/** 閉めた店の記録 */
export interface ClosedStore {
  id: Id;
  name: string;
  propertyId: string;
  location?: string;
  openedDay: number;
  closedDay: number;
  /** 閉めた日の店の日報（会社の日報にまだ入っていなかった日。会社の日報を作るときに使う） */
  lastReport?: DayReport;
}

/** オンライン市場の出店の範囲 */
export type MarketScope = 'city' | 'prefecture' | 'region' | 'national';
