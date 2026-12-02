ALTER TABLE practice_batches DROP CONSTRAINT practice_batches_winner_slot_check,
  ADD CHECK (winner_slot BETWEEN 0 AND 2),
  ADD COLUMN second_opponent_strategy_id uuid REFERENCES strategies(id),
  ADD COLUMN participants jsonb,
  ADD COLUMN fallback_flags boolean;
-- The second opponent is retained by its FK even if a concurrent history trim runs.
CREATE INDEX practice_second_version ON practice_batches(second_opponent_strategy_id)
  WHERE second_opponent_strategy_id IS NOT NULL;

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
    AND NOT EXISTS (SELECT FROM simulations j WHERE j.self_strategy_id=x.id);
END;
