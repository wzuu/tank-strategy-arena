-- The operator controls AI entry independently of manual play and training.
ALTER TABLE settings
  ADD COLUMN ai_polar_matches boolean NOT NULL DEFAULT false,
  ADD COLUMN ai_frontline_matches boolean NOT NULL DEFAULT false;
