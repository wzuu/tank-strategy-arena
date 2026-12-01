-- Drain readers of the previous version window before its one-time cleanup.
LOCK TABLE strategies IN ACCESS EXCLUSIVE MODE;
ALTER TABLE strategy_submissions ADD COLUMN digest text;
UPDATE strategy_submissions r SET digest=s.digest FROM strategies s WHERE s.id=r.strategy_id;
ALTER TABLE strategy_submissions ALTER COLUMN digest SET NOT NULL,
  DROP CONSTRAINT strategy_submissions_strategy_id_tank_id_fkey;
DROP INDEX strategy_submissions_version;
-- An older trial may already have only its immutable strategy JSON. Its
-- compareTo remains reproducible even when the original version no longer exists.
ALTER TABLE simulations ADD COLUMN self_strategy_id uuid REFERENCES strategies(id);
UPDATE simulations j SET self_strategy_id=s.id FROM strategies s
WHERE j.opponent->>'type'='self' AND j.opponent->>'versionId'=s.id::text;
CREATE INDEX simulation_self_version ON simulations(self_strategy_id) WHERE self_strategy_id IS NOT NULL;

-- SQL-standard bodies bind the table names to the migration's own schema.
CREATE FUNCTION retirable_strategy_versions(tank uuid, compatible text[]) RETURNS SETOF uuid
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
    AND NOT EXISTS (SELECT FROM practice_batches p WHERE p.strategy_id=x.id OR p.opponent_strategy_id=x.id)
    AND NOT EXISTS (SELECT FROM simulations j WHERE j.self_strategy_id=x.id);
END;
REVOKE ALL ON FUNCTION retirable_strategy_versions(uuid,text[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION trim_strategy_history(tank uuid, compatible text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  DELETE FROM strategies s USING retirable_strategy_versions(tank,compatible) AS x(id)
  WHERE s.id=x.id AND pg_try_advisory_xact_lock(hashtextextended(x.id::text,27));
EXCEPTION WHEN foreign_key_violation THEN
  -- A concurrent match acquired an FK. Recheck on the next save.
  RETURN;
END;
$$;
DO $$ BEGIN
  EXECUTE format('ALTER FUNCTION %I.trim_strategy_history(uuid,text[]) SET search_path TO pg_catalog,%I,pg_temp',
    current_schema(),current_schema());
END $$;

-- We already hold the table lock, so the upgrade can reclaim every eligible
-- body without allocating an advisory lock for each archived version.
DELETE FROM strategies s USING tanks t CROSS JOIN LATERAL
  retirable_strategy_versions(t.id,ARRAY['tank-ranked-v1','tank-ranked-v2']) AS x(id)
WHERE s.id=x.id;
