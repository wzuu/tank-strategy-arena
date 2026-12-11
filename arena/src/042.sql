ALTER TABLE entries ADD COLUMN ranked_xp_units integer CHECK (ranked_xp_units >= 0);
