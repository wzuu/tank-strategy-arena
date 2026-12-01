CREATE TABLE simulations (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles(id),
  request_id uuid NOT NULL,
  request_digest text NOT NULL,
  candidate jsonb NOT NULL,
  candidate_digest text NOT NULL,
  opponent jsonb NOT NULL,
  opponent_strategy jsonb NOT NULL,
  engine_version text NOT NULL,
  rule_version text NOT NULL,
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan)='array' AND jsonb_array_length(plan) BETWEEN 1 AND 20),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  activity_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  summaries jsonb NOT NULL DEFAULT '[]',
  UNIQUE(user_id,request_id)
);
CREATE UNIQUE INDEX simulations_active_user ON simulations(user_id) WHERE status IN ('queued','running');
CREATE INDEX simulations_queue ON simulations(engine_version,queued_at,id) WHERE status IN ('queued','running');
CREATE TABLE simulation_rounds (
  simulation_id uuid NOT NULL REFERENCES simulations(id),
  round integer NOT NULL CHECK (round BETWEEN 1 AND 20),
  replay bytea NOT NULL,
  events jsonb NOT NULL,
  PRIMARY KEY(simulation_id,round)
);
