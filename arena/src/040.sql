ALTER TABLE settings
  ADD COLUMN notice_start timestamptz,
  ADD COLUMN notice_end timestamptz,
  ADD COLUMN pause_start timestamptz,
  ADD COLUMN pause_end timestamptz,
  ADD COLUMN pause_reason text NOT NULL DEFAULT '' CHECK (length(pause_reason)<=500),
  ADD CHECK (notice_end>notice_start),
  ADD CHECK (pause_end>pause_start);

UPDATE settings SET pause_reason=announcement, announcement='' WHERE NOT battle_open;

CREATE VIEW arena_schedule AS
SELECT id, ranked_enabled,
  NOT battle_open AND (pause_start IS NULL OR pause_start<=statement_timestamp())
    AND (pause_end IS NULL OR statement_timestamp()<pause_end) AS paused,
  CASE WHEN (notice_start IS NULL OR notice_start<=statement_timestamp())
    AND (notice_end IS NULL OR statement_timestamp()<notice_end) THEN announcement ELSE '' END AS notice,
  least(CASE WHEN notice_start>statement_timestamp() THEN notice_start END,
        CASE WHEN notice_end>statement_timestamp() THEN notice_end END,
        CASE WHEN pause_start>statement_timestamp() THEN pause_start END,
        CASE WHEN pause_end>statement_timestamp() THEN pause_end END) AS next_change,
  pause_end,pause_reason
FROM settings WHERE id;
