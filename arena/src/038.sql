CREATE TABLE cdk_batches (
  id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('per_account','single_use')),
  coins integer NOT NULL CHECK(coins BETWEEN 1 AND 1000000000),
  quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 500), custom_code text,
  created_at timestamptz NOT NULL DEFAULT now(), CHECK(custom_code IS NULL OR (quantity=1 AND kind='per_account'))
);
CREATE TABLE issued_cdks (
  code text PRIMARY KEY, code_digest text NOT NULL UNIQUE, batch_id uuid NOT NULL REFERENCES cdk_batches,
  uses integer NOT NULL DEFAULT 0 CHECK(uses>=0)
);
CREATE INDEX issued_cdks_batch ON issued_cdks(batch_id,code);
CREATE INDEX cdk_usage_by_code ON cdk_redemptions(code_digest,claimed_at DESC,user_id);
CREATE INDEX cdk_batches_newest ON cdk_batches(created_at DESC,id);
