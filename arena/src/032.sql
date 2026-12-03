CREATE TABLE ai_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  pair_digest text NOT NULL UNIQUE,
  claim_digest text,
  token_digest text UNIQUE,
  allowed_scopes text[] NOT NULL,
  scopes text[],
  name text,
  status text NOT NULL DEFAULT 'code' CHECK (status IN ('code','pending','approved','active')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '10 minutes'
);
CREATE INDEX ai_connections_owner ON ai_connections(user_id,created_at);
