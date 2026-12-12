-- Deliver one hint per queue when the creating transaction commits. Never send job data.
CREATE FUNCTION arena_job_ready() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('arena_job_ready', TG_TABLE_NAME);
  RETURN NULL;
END $$;
CREATE TRIGGER wake_ranked AFTER INSERT ON matches FOR EACH STATEMENT EXECUTE FUNCTION arena_job_ready();
CREATE TRIGGER wake_polar AFTER INSERT ON polar_matches FOR EACH STATEMENT EXECUTE FUNCTION arena_job_ready();
CREATE TRIGGER wake_frontline AFTER INSERT ON frontline_matches FOR EACH STATEMENT EXECUTE FUNCTION arena_job_ready();
CREATE TRIGGER wake_trials AFTER INSERT ON simulations FOR EACH STATEMENT EXECUTE FUNCTION arena_job_ready();
