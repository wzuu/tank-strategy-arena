ALTER TABLE simulations ADD COLUMN sweep_id uuid, ADD COLUMN candidate_label text, ADD COLUMN sweep_index integer;
ALTER TABLE simulations ADD CHECK ((sweep_id IS NULL AND candidate_label IS NULL AND sweep_index IS NULL) OR
  (sweep_id IS NOT NULL AND candidate_label IS NOT NULL AND sweep_index IS NOT NULL AND sweep_index BETWEEN 0 AND 2));
DROP INDEX simulations_active_user;
CREATE UNIQUE INDEX simulations_single_active ON simulations(user_id) WHERE sweep_id IS NULL AND status IN ('queued','running');
CREATE UNIQUE INDEX simulation_group_order ON simulations(sweep_id,sweep_index) WHERE sweep_id IS NOT NULL;
CREATE TABLE simulation_debug_cache (
  user_id uuid NOT NULL REFERENCES profiles(id), request_id uuid NOT NULL, fingerprint text NOT NULL,
  expires_at timestamptz NOT NULL, trace bytea, PRIMARY KEY(user_id,request_id)
);
CREATE INDEX simulation_debug_expiry ON simulation_debug_cache(expires_at) WHERE trace IS NULL OR octet_length(trace)>0;
