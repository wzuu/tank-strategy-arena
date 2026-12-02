CREATE TABLE personal_ai_keys (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES profiles(id),
 name text NOT NULL,
 nonce bytea NOT NULL,
 digest text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX personal_ai_keys_owner ON personal_ai_keys(user_id,created_at);
