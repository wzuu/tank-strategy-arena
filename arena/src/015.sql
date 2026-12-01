-- New loadouts must not move a player's old wins/rate leaderboard to another tank.
CREATE TABLE archived_ranked_tanks (
  season text NOT NULL,
  user_id uuid NOT NULL REFERENCES profiles,
  tank_id uuid REFERENCES tanks,
  PRIMARY KEY(season,user_id)
);
INSERT INTO archived_ranked_tanks(season,user_id,tank_id)
  SELECT DISTINCT m.season,p.id,p.ranked_tank_id FROM profiles p JOIN entries e ON e.user_id=p.id JOIN matches m ON m.id=e.match_id;

CREATE INDEX matches_recent_meetings ON matches(queued_at,id) WHERE status<>'invalid';
ALTER TABLE entries DROP CONSTRAINT entries_slot_check,
  ADD CHECK (slot BETWEEN 0 AND 2),
  ADD COLUMN match_place integer CHECK (match_place BETWEEN 1 AND 3),
  ADD COLUMN match_score integer;
ALTER TABLE matches DROP CONSTRAINT matches_winner_slot_check,
  ADD CHECK (winner_slot IS NULL OR winner_slot BETWEEN 0 AND (CASE WHEN ranking_mode='trio' THEN 2 ELSE 1 END)),
  DROP CONSTRAINT matches_check,
  ADD CHECK (
    (ranking_mode='elo' AND kind IN ('legacy','challenge','placement','system')) OR
    (ranking_mode IN ('points','trio') AND kind IN ('qualification','challenge'))
  ),
  DROP CONSTRAINT matches_system_opponent_check,
  ADD CONSTRAINT matches_system_opponent_check CHECK (
    CASE WHEN ranking_mode='trio' THEN system_opponent IS NULL
      WHEN kind='qualification' THEN system_opponent IS NOT DISTINCT FROM 'doubao2.1-v1'
      WHEN kind='system' THEN system_opponent IS NOT NULL AND
        system_opponent IN ('doubao2.1-v1','muse1.3-v1','grok4.7-v1','deepseek4.1flash-v1')
      ELSE system_opponent IS NULL END
  );
