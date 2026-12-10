-- One unit is 1/120 of a coin or XP, so all 1..6-way ties and half shares are exact.
CREATE TABLE polar_accounts (
  user_id uuid PRIMARY KEY REFERENCES profiles,
  xp_units bigint NOT NULL DEFAULT 0 CHECK (xp_units >= 0),
  coin_units bigint NOT NULL DEFAULT 0 CHECK (coin_units >= 0),
  elo double precision NOT NULL DEFAULT 1000,
  tank_id uuid REFERENCES tanks,
  file_id uuid REFERENCES strategy_files,
  page_id smallint NOT NULL DEFAULT 1 CHECK (page_id BETWEEN 1 AND 10),
  skin_id text,
  passive boolean NOT NULL DEFAULT false
);
CREATE INDEX polar_eligible ON polar_accounts(elo,user_id) WHERE passive;
CREATE TABLE polar_pages (
  user_id uuid NOT NULL REFERENCES polar_accounts,
  id smallint NOT NULL CHECK (id BETWEEN 1 AND 10),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 32),
  nodes jsonb NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id,id)
);
CREATE TABLE polar_skins (
  user_id uuid NOT NULL REFERENCES polar_accounts,
  skin_id text NOT NULL,
  PRIMARY KEY (user_id,skin_id)
);
CREATE TABLE polar_tank_skins (
  user_id uuid NOT NULL REFERENCES polar_accounts,
  tank_id uuid NOT NULL,
  skin_id text,
  PRIMARY KEY(user_id,tank_id),
  FOREIGN KEY(tank_id,user_id) REFERENCES tanks(id,owner_id),
  FOREIGN KEY(user_id,skin_id) REFERENCES polar_skins
);
CREATE TABLE polar_purchases (
  user_id uuid NOT NULL REFERENCES polar_accounts,
  request_id uuid NOT NULL,
  item text NOT NULL,
  PRIMARY KEY (user_id,request_id)
);
CREATE TABLE polar_matches (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES profiles,
  request_id uuid NOT NULL,
  request_body jsonb NOT NULL,
  mode text NOT NULL CHECK (mode IN ('polar','polar-training')),
  rule_version text NOT NULL,
  seed bigint NOT NULL CHECK (seed BETWEEN 1 AND 4294967295),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','invalid')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  lease_token uuid,
  lease_until timestamptz,
  replay bytea,
  standings jsonb,
  UNIQUE (owner_id,request_id)
);
CREATE INDEX polar_pending ON polar_matches(rule_version,created_at,id) WHERE status IN ('queued','running');
CREATE TABLE polar_requests (
  user_id uuid NOT NULL REFERENCES profiles,
  request_id uuid NOT NULL,
  match_id uuid NOT NULL REFERENCES polar_matches,
  request_body jsonb NOT NULL,
  PRIMARY KEY (user_id,request_id)
);
CREATE TABLE polar_entries (
  match_id uuid NOT NULL REFERENCES polar_matches,
  slot smallint NOT NULL CHECK (slot BETWEEN 0 AND 5),
  user_id uuid REFERENCES profiles,
  role text NOT NULL CHECK (role IN ('active','passive','system')),
  snapshot jsonb NOT NULL,
  place smallint CHECK (place BETWEEN 1 AND 6),
  score integer,
  solo_win boolean,
  coin_units integer,
  xp_units integer,
  decisions bytea,
  offline_seen boolean NOT NULL DEFAULT false,
  PRIMARY KEY (match_id,slot),
  UNIQUE (match_id,user_id),
  CHECK ((role='system') = (user_id IS NULL))
);
CREATE INDEX polar_entries_user ON polar_entries(user_id,role,match_id) WHERE user_id IS NOT NULL;
