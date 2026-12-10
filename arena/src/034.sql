-- Keep both libraries independent, including formerly shared file revisions. The
-- same historical revision UUID can resolve in either library without new edits crossing modes.
CREATE TABLE polar_files (LIKE strategy_files INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
  PRIMARY KEY(id), UNIQUE(id,owner_id), FOREIGN KEY(owner_id) REFERENCES profiles);
CREATE INDEX polar_files_owner ON polar_files(owner_id) WHERE NOT deleted;
CREATE TABLE polar_file_revisions (LIKE file_revisions INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
  PRIMARY KEY(id), FOREIGN KEY(file_id) REFERENCES polar_files);
ALTER TABLE polar_files ADD FOREIGN KEY(revision_id) REFERENCES polar_file_revisions DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE polar_tanks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES profiles,
  name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived boolean NOT NULL DEFAULT false,
  file_id uuid,
  skin text,
  UNIQUE(id,owner_id),
  FOREIGN KEY(file_id,owner_id) REFERENCES polar_files(id,owner_id)
);
CREATE UNIQUE INDEX polar_tank_names ON polar_tanks(arena_name_key(name)) WHERE NOT archived;
CREATE INDEX polar_tanks_owner ON polar_tanks(owner_id) WHERE NOT archived;

-- Version 033 stored the selected tank/file pair on the account and each previous
-- skin choice by tank. For other previously selected tanks recover the last
-- known match binding first, then the tank's garage binding.
CREATE TEMP TABLE polar_034_bindings ON COMMIT DROP AS
SELECT t.id,t.owner_id,t.name,t.created_at,t.archived,
  CASE WHEN a.tank_id=t.id THEN a.file_id ELSE coalesce(last_used.file_id,t.file_id) END AS file_id,
  coalesce(s.skin_id,CASE WHEN a.tank_id=t.id THEN a.skin_id END,t.skin) AS skin
FROM tanks t JOIN polar_accounts a ON a.user_id=t.owner_id
LEFT JOIN polar_tank_skins s ON s.user_id=t.owner_id AND s.tank_id=t.id
LEFT JOIN LATERAL (
  SELECT r.file_id FROM polar_entries e JOIN polar_matches m ON m.id=e.match_id
  JOIN file_revisions r ON r.id::text=e.snapshot->>'strategyVersion'
  WHERE e.user_id=t.owner_id AND e.snapshot->>'tankId'=t.id::text
  ORDER BY m.created_at DESC,m.id DESC LIMIT 1
) last_used ON true
WHERE t.id=a.tank_id OR s.tank_id IS NOT NULL;
INSERT INTO polar_files(id,owner_id,name,style,revision_id,deleted,modified_at,editor_kind,editor_model)
SELECT f.id,f.owner_id,f.name,f.style,f.revision_id,f.deleted,f.modified_at,f.editor_kind,f.editor_model
FROM strategy_files f LEFT JOIN file_revisions r ON r.id=f.revision_id
WHERE f.id IN (SELECT file_id FROM polar_034_bindings) OR r.strategy->>'version'='polar-v1';
INSERT INTO polar_file_revisions(id,file_id,name,strategy,digest,created_at)
SELECT r.id,r.file_id,r.name,r.strategy,r.digest,r.created_at
FROM file_revisions r JOIN polar_files f ON f.id=r.file_id;
INSERT INTO polar_tanks(id,owner_id,name,created_at,archived,file_id,skin)
SELECT id,owner_id,name,created_at,archived,file_id,skin FROM polar_034_bindings;
CREATE TRIGGER polar_tank_name_reservation BEFORE INSERT OR UPDATE OF name,archived ON polar_tanks
FOR EACH ROW EXECUTE FUNCTION check_reserved_tank_name();
-- Unused six-player files previously appeared only in the common library.
-- Retire the former copy after preserving it and its entire history above.
UPDATE strategy_files f SET deleted=true FROM file_revisions r WHERE r.id=f.revision_id
  AND r.strategy->>'version'='polar-v1' AND NOT f.deleted
  AND NOT EXISTS(SELECT FROM tanks t WHERE t.file_id=f.id AND NOT t.archived);
ALTER TABLE polar_accounts ADD COLUMN garage_tank_id uuid,
  ADD FOREIGN KEY(garage_tank_id,user_id) REFERENCES polar_tanks(id,owner_id);
UPDATE polar_accounts SET garage_tank_id=tank_id WHERE tank_id IS NOT NULL;
