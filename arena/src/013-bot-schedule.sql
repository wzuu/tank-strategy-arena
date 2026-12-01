-- An empty match_id records a consumed slot with no eligible opponent.
CREATE TABLE bot_challenge_slots (
  season text NOT NULL,
  slot_at timestamptz NOT NULL,
  bot_key text NOT NULL,
  match_id uuid UNIQUE REFERENCES matches(id) ON DELETE SET NULL,
  PRIMARY KEY (season,slot_at),
  CHECK (slot_at=date_bin(interval '10 minutes',slot_at,timestamptz '1970-01-01 00:00:00+00'))
);
