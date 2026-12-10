ALTER TABLE settings ADD COLUMN battle_open boolean NOT NULL DEFAULT true;
ALTER TABLE settings ADD COLUMN announcement text NOT NULL DEFAULT '' CHECK (length(announcement)<=500);
ALTER TABLE profiles ADD COLUMN restricted_until timestamptz NOT NULL DEFAULT '-infinity';
CREATE TABLE operator_login (
  username text PRIMARY KEY CHECK (username='superadmin'), salt text NOT NULL, verifier text NOT NULL
);
CREATE TABLE operator_sessions (
  digest text PRIMARY KEY, expires_at timestamptz NOT NULL
);
CREATE TABLE operator_changes (
  request_id uuid PRIMARY KEY, player uuid NOT NULL REFERENCES profiles, action jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
