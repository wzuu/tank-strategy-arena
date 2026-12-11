CREATE TABLE frontline_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL UNIQUE REFERENCES profiles,
  name text NOT NULL, version integer NOT NULL DEFAULT 1, passive boolean NOT NULL DEFAULT false, elo double precision NOT NULL DEFAULT 1000
);
CREATE TABLE frontline_files (LIKE polar_files INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
  PRIMARY KEY(id), UNIQUE(id,owner_id), FOREIGN KEY(owner_id) REFERENCES profiles);
CREATE TABLE frontline_file_revisions (LIKE polar_file_revisions INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
  PRIMARY KEY(id), FOREIGN KEY(file_id) REFERENCES frontline_files);
ALTER TABLE frontline_files ADD FOREIGN KEY(revision_id) REFERENCES frontline_file_revisions DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE frontline_tanks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES frontline_teams(owner_id),
  slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 5), name text NOT NULL, name_chosen boolean NOT NULL DEFAULT true,
  archived boolean NOT NULL DEFAULT false CHECK(NOT archived), weapon text NOT NULL, skin text NOT NULL,
  file_id uuid NOT NULL, page_id integer NOT NULL, UNIQUE(owner_id,slot),
  FOREIGN KEY(file_id,owner_id) REFERENCES frontline_files(id,owner_id),
  FOREIGN KEY(owner_id,page_id) REFERENCES polar_pages(user_id,id)
);
CREATE UNIQUE INDEX frontline_tank_names ON frontline_tanks(arena_name_key(name)) WHERE NOT archived;
CREATE TRIGGER frontline_tank_name_reservation BEFORE INSERT OR UPDATE OF name,archived ON frontline_tanks
FOR EACH ROW EXECUTE FUNCTION check_reserved_tank_name();
ALTER TABLE rename_requests DROP CONSTRAINT rename_requests_target_check;
ALTER TABLE rename_requests ADD CHECK(target IN ('nickname','ranked','polar','frontline'));
CREATE TABLE frontline_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES profiles,
  request_id uuid NOT NULL, request jsonb NOT NULL, mode text NOT NULL CHECK(mode IN ('frontline','training')),
  seed bigint NOT NULL, rule_version text NOT NULL, teams jsonb NOT NULL, map_id text NOT NULL, map_snapshot jsonb NOT NULL, rules_snapshot jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','completed','failed')),
  created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, available_at timestamptz NOT NULL DEFAULT now(),
  progress jsonb, lease_token uuid, segment integer NOT NULL DEFAULT 0, checkpoint bytea, replay bytea, summary jsonb, failures integer NOT NULL DEFAULT 0,
  UNIQUE(owner_id,request_id)
);
CREATE INDEX frontline_work ON frontline_matches(available_at) WHERE status IN ('running','queued');
CREATE TABLE frontline_entries (
  match_id uuid NOT NULL REFERENCES frontline_matches, user_id uuid NOT NULL REFERENCES profiles, slot smallint NOT NULL CHECK(slot IN (0,1)),
  coins integer NOT NULL DEFAULT 0, xp integer NOT NULL DEFAULT 0, elo_change double precision NOT NULL DEFAULT 0,
  PRIMARY KEY(match_id,user_id), UNIQUE(match_id,slot)
);
CREATE TABLE frontline_segments (
  match_id uuid NOT NULL REFERENCES frontline_matches, segment integer NOT NULL,
  replay bytea NOT NULL, review_a bytea, review_b bytea, PRIMARY KEY(match_id,segment)
);
CREATE INDEX frontline_history ON frontline_entries(user_id,match_id);
