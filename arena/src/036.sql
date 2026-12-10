ALTER TABLE matches ADD COLUMN initiator_id uuid REFERENCES profiles;
-- Existing queued/running trios still settle after this upgrade. Bot-origin matches keep NULL.
UPDATE matches m SET initiator_id=e.user_id FROM entries e
  WHERE m.id=e.match_id AND m.ranking_mode='trio' AND m.status IN ('queued','running') AND e.slot=0 AND e.user_id IS NOT NULL;
ALTER TABLE entries ADD COLUMN ranked_coins smallint CHECK (ranked_coins BETWEEN 10 AND 60);
ALTER TABLE polar_accounts ADD COLUMN download_credits integer NOT NULL DEFAULT 0 CHECK(download_credits>=0);
ALTER TABLE video_exports ADD COLUMN quota_source text CHECK(quota_source IN ('free','purchased','legacy'));
UPDATE video_exports SET quota_source='legacy' WHERE charged_day IS NOT NULL;
CREATE UNIQUE INDEX video_free_daily ON video_exports(user_id,charged_day) WHERE charged_day IS NOT NULL AND quota_source='free';
