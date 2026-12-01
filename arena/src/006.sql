-- The web service derives the bearer from this nonce and a separately held secret.
CREATE TABLE ai_api_keys (
  user_id uuid PRIMARY KEY REFERENCES profiles(id),
  nonce bytea NOT NULL CHECK (octet_length(nonce)=32),
  digest text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
