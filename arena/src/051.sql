-- Retained overtime checkpoints must be outside the claimable queue.
-- Only completed matches have a winner and qualify for the ledger.
ALTER TABLE frontline_matches
  DROP CONSTRAINT frontline_matches_status_check,
  ADD CONSTRAINT frontline_matches_status_check
    CHECK (status IN ('queued','running','completed','failed','paused','stalled')),
  ADD CONSTRAINT frontline_stopped_checkpoint CHECK (
    status NOT IN ('paused','stalled') OR
    (checkpoint IS NOT NULL AND progress IS NOT NULL AND lease_token IS NULL
      AND summary IS NULL AND completed_at IS NULL)
  );
