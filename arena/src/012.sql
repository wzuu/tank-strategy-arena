ALTER TABLE matches DROP CONSTRAINT matches_system_opponent_check;
ALTER TABLE matches ADD CONSTRAINT matches_system_opponent_check CHECK (
  CASE kind
    WHEN 'system' THEN system_opponent IS NOT NULL AND
      system_opponent IN ('doubao2.1-v1','muse1.3-v1','grok4.7-v1','deepseek4.1flash-v1')
    WHEN 'qualification' THEN system_opponent IS NOT DISTINCT FROM 'doubao2.1-v1'
    ELSE system_opponent IS NULL
  END
);
