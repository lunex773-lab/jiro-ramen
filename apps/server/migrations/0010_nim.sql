-- ニム零式の対局の記録（2026-12-23。docs/NIM_ZERO_PLAN.md）。地下のサーバーが 1 対局（3 ラウンド）に 1 行だけ書く（総合結果が出たとき）。
-- 作りは selection_games と同じ: 主キーの順に並べた表（WITHOUT ROWID）で書き込みは 1 行、読むのは市場ごとに新しい順の数十件だけ。
-- data: 1 対局の中身の JSON（4 人・ラウンドごとの賭けの順番・出した札の順番・決済・封印のハッシュ）。90 日より古い行は書くときに少しずつ消す
CREATE TABLE IF NOT EXISTS nim_games (
  market_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (market_id, at, id)
) WITHOUT ROWID;
