-- 公開しない設定（探偵・緑色の魔人の仕事が変わる境目の額など）。値は本番のデータベースにだけ入れる（このリポジトリは公開なので、ここには書かない）。
-- 行がなければ、プログラムの既定の値を使う
CREATE TABLE IF NOT EXISTS secret_config (
  k TEXT NOT NULL PRIMARY KEY,
  v TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
