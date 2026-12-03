-- Preserve the original integer net scores on historical entries.
ALTER TABLE entries ADD COLUMN match_score_sixths integer CHECK (match_score_sixths BETWEEN 0 AND 54);
