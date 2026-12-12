-- Legacy readers and workers keep the same four columns. Existing rows
-- stay in place. Only new replay payloads are shared, never review events.
ALTER TABLE simulation_rounds RENAME TO simulation_round_data;
ALTER TABLE simulation_round_data ALTER COLUMN replay DROP NOT NULL;
CREATE TABLE simulation_frames (
  digest bytea PRIMARY KEY CHECK(octet_length(digest)=32),
  payload bytea NOT NULL,
  stored_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Payloads already contain gzip. Keep them out of the hot row without a
-- second attempt at compression by TOAST.
ALTER TABLE simulation_frames ALTER COLUMN payload SET STORAGE EXTERNAL;
ALTER TABLE simulation_round_data ADD COLUMN frame_digest bytea REFERENCES simulation_frames(digest);
ALTER TABLE simulation_round_data ADD CONSTRAINT simulation_frame_source
  CHECK ((replay IS NULL) <> (frame_digest IS NULL)) NOT VALID;
CREATE VIEW simulation_rounds AS
  SELECT simulation_id,round,
    COALESCE(replay,(SELECT payload FROM simulation_frames f WHERE f.digest=d.frame_digest)) AS replay,
    events FROM simulation_round_data d;

CREATE FUNCTION store_simulation_round() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE key_bytes bytea:=sha256(NEW.replay);
BEGIN
  INSERT INTO simulation_frames(digest,payload) VALUES(key_bytes,NEW.replay) ON CONFLICT DO NOTHING;
  INSERT INTO simulation_round_data(simulation_id,round,frame_digest,events)
    VALUES(NEW.simulation_id,NEW.round,key_bytes,NEW.events);
  RETURN NEW;
END $$;
CREATE TRIGGER save_simulation_round INSTEAD OF INSERT ON simulation_rounds
FOR EACH ROW EXECUTE FUNCTION store_simulation_round();
