CREATE TABLE profiles (
  id uuid PRIMARY KEY,
  subject text NOT NULL UNIQUE,
  nickname text NOT NULL CHECK (char_length(nickname) BETWEEN 1 AND 32),
  ranked_tank_id uuid
);
CREATE TABLE invites (
  digest text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  used_by uuid REFERENCES profiles
);
CREATE TABLE sessions (
  digest text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE login_attempts (
  digest text PRIMARY KEY,
  state text NOT NULL,
  nonce text NOT NULL,
  verifier text NOT NULL,
  invite_digest text,
  expires_at timestamptz NOT NULL
);
CREATE TABLE limits (
  bucket text PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE tanks (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES profiles,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id, owner_id)
);
ALTER TABLE profiles ADD FOREIGN KEY (ranked_tank_id, id) REFERENCES tanks(id, owner_id);
CREATE TABLE strategies (
  id uuid PRIMARY KEY,
  tank_id uuid NOT NULL REFERENCES tanks,
  rule_version text NOT NULL,
  digest text NOT NULL,
  strategy jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tank_id, digest),
  UNIQUE(id, tank_id)
);
CREATE TABLE queue (
  user_id uuid PRIMARY KEY REFERENCES profiles,
  tank_id uuid NOT NULL,
  strategy_id uuid NOT NULL,
  season text NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tank_id, user_id) REFERENCES tanks(id, owner_id),
  FOREIGN KEY (strategy_id, tank_id) REFERENCES strategies(id, tank_id)
);
CREATE INDEX queue_wait ON queue(season, queued_at);
CREATE TABLE ratings (
  season text NOT NULL,
  user_id uuid NOT NULL REFERENCES profiles,
  value integer NOT NULL,
  PRIMARY KEY (season, user_id)
);
CREATE TABLE matches (
  id uuid PRIMARY KEY,
  season text NOT NULL,
  engine_version text NOT NULL,
  rule_version text NOT NULL,
  seed bigint NOT NULL CHECK (seed BETWEEN 1 AND 4294967295),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','invalid')),
  queued_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  lease_token uuid,
  lease_until timestamptz,
  winner_slot integer CHECK (winner_slot IN (0,1)),
  rounds jsonb,
  replay bytea
);
CREATE INDEX matches_jobs ON matches(engine_version, status, queued_at) WHERE status IN ('queued','running');
CREATE INDEX matches_standings ON matches(season, completed_at) WHERE status = 'completed';
CREATE TABLE entries (
  match_id uuid NOT NULL REFERENCES matches,
  slot integer NOT NULL CHECK (slot IN (0,1)),
  user_id uuid NOT NULL REFERENCES profiles,
  tank_id uuid NOT NULL,
  strategy_id uuid NOT NULL,
  tank_name text NOT NULL,
  PRIMARY KEY (match_id, slot),
  UNIQUE (match_id, user_id),
  FOREIGN KEY (tank_id, user_id) REFERENCES tanks(id, owner_id),
  FOREIGN KEY (strategy_id, tank_id) REFERENCES strategies(id, tank_id)
);
CREATE INDEX entries_user ON entries(user_id, match_id);
CREATE INDEX entries_tank ON entries(tank_id, match_id);
CREATE TABLE settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  ranked_enabled boolean NOT NULL
);
INSERT INTO settings (ranked_enabled) VALUES (true);
