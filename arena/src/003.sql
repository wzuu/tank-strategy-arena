CREATE TABLE history_api_keys (
  user_id uuid PRIMARY KEY REFERENCES profiles(id),
  digest text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
