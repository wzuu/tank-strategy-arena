-- Reconstruct each historical duel season from its own accepted lineup snapshots.
-- Before challenges, either seat in a legacy queue match actively chose its tank.
INSERT INTO archived_ranked_tanks(season,user_id,tank_id)
  SELECT DISTINCT ON (m.season,e.user_id) m.season,e.user_id,e.tank_id
  FROM matches m JOIN entries e ON e.match_id=m.id
  WHERE m.ranking_mode IN ('elo','points') AND m.status<>'invalid' AND e.user_id IS NOT NULL
  ORDER BY m.season,e.user_id,(e.slot=0 OR m.kind='legacy') DESC,m.queued_at DESC,m.id DESC
ON CONFLICT(season,user_id) DO UPDATE SET tank_id=excluded.tank_id
WHERE archived_ranked_tanks.tank_id IS DISTINCT FROM excluded.tank_id;
