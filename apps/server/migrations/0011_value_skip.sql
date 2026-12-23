-- 順位に数えない日（特例の一括の自動営業。packages/core/src/market-skip.ts）の間に増えた企業価値。企業価値成長率から除く。
-- 今ある行に列として足す（普段は NULL）。列がすでにあれば足さない（src/schema.ts）
ALTER TABLE company_period_ext ADD COLUMN value_skip INTEGER;
