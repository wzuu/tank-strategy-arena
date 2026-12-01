ALTER TABLE profiles
  ADD COLUMN tank_color text CHECK (tank_color ~ '^#[0-9a-f]{6}$'),
  ADD COLUMN bullet_color text CHECK (bullet_color ~ '^#[0-9a-f]{6}$');
ALTER TABLE entries
  ADD COLUMN tank_color text CHECK (tank_color ~ '^#[0-9a-f]{6}$'),
  ADD COLUMN bullet_color text CHECK (bullet_color ~ '^#[0-9a-f]{6}$');
CREATE INDEX strategy_version_history ON strategies(tank_id,created_at DESC,id);
ALTER TABLE simulations ADD COLUMN colors jsonb;

-- The API can retire excess versions through this function without gaining
-- DELETE on published strategies or read access to the retired queue.
CREATE FUNCTION trim_strategy_history(tank uuid, compatible text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  WITH current_version AS (
    SELECT s.id FROM public.strategies s JOIN public.tanks t ON t.id=s.tank_id
    WHERE t.id=tank AND s.rule_version=ANY(compatible)
    ORDER BY (s.id IS NOT DISTINCT FROM t.active_strategy_id) DESC,s.created_at DESC,s.id LIMIT 1
  ), excess AS (
    SELECT s.id FROM public.strategies s WHERE s.tank_id=tank
      AND s.id IS DISTINCT FROM (SELECT id FROM current_version)
    ORDER BY s.created_at DESC,s.id OFFSET 5
  )
  DELETE FROM public.strategies s USING excess x WHERE s.id=x.id
    AND NOT EXISTS (SELECT FROM public.tanks t WHERE t.id=tank AND t.active_strategy_id=x.id)
    AND NOT EXISTS (SELECT FROM public.entries e WHERE e.tank_id=tank AND e.strategy_id=x.id)
    AND NOT EXISTS (SELECT FROM public.queue q WHERE q.tank_id=tank AND q.strategy_id=x.id)
    AND NOT EXISTS (SELECT FROM public.practice_batches b WHERE b.strategy_id=x.id OR b.opponent_strategy_id=x.id)
    AND NOT EXISTS (SELECT FROM public.strategy_submissions r WHERE r.strategy_id=x.id)
    AND pg_try_advisory_xact_lock(hashtextextended(x.id::text,27));
EXCEPTION WHEN foreign_key_violation THEN
  -- A concurrently accepted match now owns a reference. Retry cleanup on the next save.
  RETURN;
END;
$$;
REVOKE ALL ON FUNCTION trim_strategy_history(uuid,text[]) FROM PUBLIC;
CREATE INDEX strategy_submissions_version ON strategy_submissions(strategy_id);
CREATE INDEX practice_batches_version ON practice_batches(strategy_id);
CREATE INDEX practice_batches_opponent_version ON practice_batches(opponent_strategy_id) WHERE opponent_strategy_id IS NOT NULL;
