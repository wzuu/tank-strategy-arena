-- Pre-existing placements used the original example. Only new system matches pin a system opponent ID.
ALTER TABLE matches
  DROP CONSTRAINT matches_kind_check,
  ADD COLUMN system_opponent text,
  ADD CONSTRAINT matches_kind_check CHECK (kind IN ('legacy','challenge','placement','system')),
  ADD CONSTRAINT matches_system_opponent_check CHECK (
    (kind='system' AND system_opponent IS NOT DISTINCT FROM 'doubao2.1-v1')
    OR (kind<>'system' AND system_opponent IS NULL)
  );
