-- Only completed batches belong in history. Keep accepted inputs private and
-- store each committed round until its complete replay replaces the checkpoints.
ALTER TABLE practice_batches ADD COLUMN input_snapshot jsonb;
CREATE TABLE practice_jobs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles(id),
  request_id uuid NOT NULL,
  tank_id uuid NOT NULL,
  strategy_id uuid NOT NULL,
  opponent_strategy_id uuid REFERENCES strategies(id),
  second_opponent_strategy_id uuid REFERENCES strategies(id),
  file_revision uuid REFERENCES file_revisions(id),
  season text NOT NULL, engine_version text NOT NULL, rule_version text NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  input_snapshot jsonb NOT NULL CHECK (jsonb_array_length(input_snapshot->'plan')=10),
  done integer NOT NULL DEFAULT 0 CHECK (done BETWEEN 0 AND 10),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts BETWEEN 1 AND 3),
  lease_token uuid,
  lease_until timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 minute',
  UNIQUE(user_id,request_id),
  FOREIGN KEY (tank_id,user_id) REFERENCES tanks(id,owner_id),
  FOREIGN KEY (strategy_id,tank_id) REFERENCES strategies(id,tank_id)
);
CREATE INDEX practice_recovery ON practice_jobs(lease_until,id) WHERE attempts<3;
CREATE TABLE practice_rounds (
  job_id uuid NOT NULL REFERENCES practice_jobs ON DELETE CASCADE,
  round integer NOT NULL CHECK (round BETWEEN 1 AND 10),
  payload bytea NOT NULL CHECK (octet_length(payload)>0),
  PRIMARY KEY(job_id,round)
);

-- Pin every selected tank version between admission and the handover to
-- practice_batches. Exclude pinned versions before deleting unrelated ones.
CREATE OR REPLACE FUNCTION retirable_strategy_versions(tank uuid, compatible text[]) RETURNS SETOF uuid
LANGUAGE sql STABLE
BEGIN ATOMIC
  WITH active AS (
    SELECT s.id FROM strategies s JOIN tanks t ON t.id=s.tank_id
    WHERE t.id=tank AND s.rule_version=ANY(compatible)
    ORDER BY (s.id IS NOT DISTINCT FROM t.active_strategy_id) DESC,s.created_at DESC,s.id LIMIT 1
  ), excess AS (
    SELECT s.id FROM strategies s WHERE s.tank_id=tank AND s.id IS DISTINCT FROM (SELECT id FROM active)
    ORDER BY s.created_at DESC,s.id OFFSET 5
  )
  SELECT x.id FROM excess x
  WHERE NOT EXISTS (SELECT FROM tanks t WHERE t.id=tank AND t.active_strategy_id=x.id)
    AND NOT EXISTS (SELECT FROM entries e WHERE e.tank_id=tank AND e.strategy_id=x.id)
    AND NOT EXISTS (SELECT FROM queue q WHERE q.tank_id=tank AND q.strategy_id=x.id)
    AND NOT EXISTS (SELECT FROM practice_batches p WHERE p.strategy_id=x.id OR p.opponent_strategy_id=x.id OR p.second_opponent_strategy_id=x.id)
    AND NOT EXISTS (SELECT FROM practice_jobs j WHERE x.id IN (j.strategy_id,j.opponent_strategy_id,j.second_opponent_strategy_id))
    AND NOT EXISTS (SELECT FROM simulations j WHERE j.self_strategy_id=x.id);
END;
