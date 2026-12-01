CREATE TABLE practice_batches (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles(id),
  request_id uuid NOT NULL,
  tank_id uuid NOT NULL,
  strategy_id uuid NOT NULL,
  tank_name text NOT NULL,
  opponent_name text NOT NULL,
  opponent_strategy_id uuid REFERENCES strategies(id),
  season text NOT NULL,
  engine_version text NOT NULL,
  rule_version text NOT NULL,
  queued_at timestamptz NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  rounds jsonb NOT NULL CHECK (jsonb_typeof(rounds)='array' AND jsonb_array_length(rounds)=10),
  winner_slot integer CHECK (winner_slot IN (0,1)),
  replay bytea NOT NULL CHECK (octet_length(replay)>0),
  UNIQUE(user_id,request_id),
  FOREIGN KEY (tank_id,user_id) REFERENCES tanks(id,owner_id),
  FOREIGN KEY (strategy_id,tank_id) REFERENCES strategies(id,tank_id)
);
CREATE INDEX practice_batches_completion ON practice_batches(user_id,completed_at,id);
CREATE INDEX practice_batches_history ON practice_batches(user_id,queued_at,id);
