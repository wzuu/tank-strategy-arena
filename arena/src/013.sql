ALTER TABLE matches ADD COLUMN mixed_points boolean NOT NULL DEFAULT false CHECK (NOT mixed_points OR ranking_mode='points');
CREATE TABLE season_bots (
  season text NOT NULL,
  bot_key text NOT NULL,
  version_id text NOT NULL,
  name text NOT NULL,
  points integer NOT NULL,
  games integer NOT NULL DEFAULT 0 CHECK (games >= 0),
  wins integer NOT NULL DEFAULT 0 CHECK (wins BETWEEN 0 AND games),
  PRIMARY KEY (season,bot_key)
);

ALTER TABLE entries
  ALTER COLUMN user_id DROP NOT NULL,
  ALTER COLUMN tank_id DROP NOT NULL,
  ALTER COLUMN strategy_id DROP NOT NULL,
  ADD COLUMN bot_key text,
  ADD COLUMN bot_version text,
  ADD CHECK (
    (user_id IS NOT NULL AND tank_id IS NOT NULL AND strategy_id IS NOT NULL AND bot_key IS NULL AND bot_version IS NULL)
    OR (user_id IS NULL AND tank_id IS NULL AND strategy_id IS NULL AND bot_key IS NOT NULL AND bot_version IS NOT NULL)
  );
CREATE UNIQUE INDEX entries_bot_match ON entries(bot_key,match_id) WHERE bot_key IS NOT NULL;
ALTER TABLE practice_batches ADD COLUMN opponent_bot_version text;
