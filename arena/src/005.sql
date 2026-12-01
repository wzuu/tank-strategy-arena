CREATE TABLE strategy_upload_keys (
  user_id uuid PRIMARY KEY REFERENCES profiles(id),
  digest text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE strategy_drafts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles(id),
  rule_version text NOT NULL,
  digest text NOT NULL,
  strategy jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,digest)
);

ALTER TABLE entries
  ADD COLUMN rank_before integer,
  ADD COLUMN rank_after integer,
  ADD COLUMN rating_before integer,
  ADD COLUMN rating_after integer;
