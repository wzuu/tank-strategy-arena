-- v9 added its second table-level CHECK without an explicit name.
ALTER TABLE matches DROP CONSTRAINT matches_check1;
ALTER TABLE matches ADD CONSTRAINT matches_system_opponent_check CHECK (
  CASE kind
    WHEN 'system' THEN system_opponent IS NOT NULL AND system_opponent IN ('doubao2.1-v1','muse1.3-v1')
    WHEN 'qualification' THEN system_opponent IS NOT DISTINCT FROM 'doubao2.1-v1'
    ELSE system_opponent IS NULL
  END
);
