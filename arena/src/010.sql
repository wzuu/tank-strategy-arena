CREATE TABLE video_exports (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles(id),
  request_id uuid NOT NULL,
  match_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ranked','practice')),
  round integer NOT NULL CHECK (round>0),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','encoding','ready','failed','cancelled')),
  reserved_until timestamptz,
  charged_day date,
  covered int8multirange NOT NULL DEFAULT '{}',
  file bytea,
  digest text,
  file_at timestamptz,
  ticket uuid NOT NULL,
  ticket_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(user_id,request_id)
);
ALTER TABLE video_exports ALTER COLUMN file SET STORAGE EXTERNAL;
CREATE INDEX video_quota ON video_exports(user_id,charged_day,reserved_until);
CREATE INDEX video_queue ON video_exports(created_at) WHERE status IN ('queued','encoding');
CREATE TABLE video_deliveries (
  token uuid PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES video_exports(id),
  expires_at timestamptz NOT NULL
);
CREATE INDEX video_live_deliveries ON video_deliveries(job_id,expires_at);
