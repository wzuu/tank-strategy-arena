ALTER TABLE matches DROP CONSTRAINT matches_kind_check, DROP CONSTRAINT matches_system_opponent_check;
ALTER TABLE matches ADD COLUMN ranking_mode text NOT NULL DEFAULT 'elo';
ALTER TABLE matches ADD COLUMN round_count integer GENERATED ALWAYS AS
  (CASE WHEN ranking_mode='points' THEN 5 ELSE 3 END) STORED;
ALTER TABLE matches ADD CHECK (
  (ranking_mode='elo' AND kind IN ('legacy','challenge','placement','system')) OR
  (ranking_mode='points' AND kind IN ('qualification','challenge'))
);
ALTER TABLE matches ADD CHECK (
  (kind IN ('system','qualification') AND system_opponent IS NOT DISTINCT FROM 'doubao2.1-v1')
  OR (kind NOT IN ('system','qualification') AND system_opponent IS NULL)
);
CREATE TABLE season_points (
  season text NOT NULL,
  user_id uuid NOT NULL REFERENCES profiles(id),
  points integer NOT NULL,
  games integer NOT NULL CHECK (games>0),
  wins integer NOT NULL CHECK (wins BETWEEN 0 AND games),
  PRIMARY KEY (season,user_id)
);
CREATE INDEX season_points_rank ON season_points(season,points DESC,user_id);
ALTER TABLE entries ADD COLUMN points_before integer, ADD COLUMN points_after integer;
