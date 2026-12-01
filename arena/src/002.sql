-- Existing paired matches keep both participants' original snapshots and active status.
ALTER TABLE matches ADD COLUMN kind text NOT NULL DEFAULT 'legacy'
  CHECK (kind IN ('legacy','challenge','placement'));

-- An unpaired legacy queue entry has no opponent, replay, score or active challenge.
DELETE FROM queue;
