-- Existing request IDs retain their silent rendering, including cache rebuilds.
ALTER TABLE video_exports ADD COLUMN render_version smallint NOT NULL DEFAULT 1 CHECK (render_version IN (1,2));
ALTER TABLE video_exports ALTER COLUMN render_version SET DEFAULT 2;
