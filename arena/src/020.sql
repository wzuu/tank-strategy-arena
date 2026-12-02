CREATE TABLE strategy_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES profiles(id),
 name text NOT NULL, style text NOT NULL CHECK(style IN ('进攻型','防守型','均衡型')),
 revision_id uuid, deleted boolean NOT NULL DEFAULT false, modified_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX strategy_files_owner ON strategy_files(owner_id) WHERE NOT deleted;
CREATE TABLE file_revisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid NOT NULL REFERENCES strategy_files(id),
 name text NOT NULL, strategy jsonb NOT NULL, digest text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE strategy_files ADD FOREIGN KEY(revision_id) REFERENCES file_revisions(id);
ALTER TABLE tanks ADD COLUMN skin text CHECK(skin IN ('dawn','frost','forge')),
 ADD COLUMN archived boolean NOT NULL DEFAULT false, ADD COLUMN managed boolean NOT NULL DEFAULT false,
 ADD COLUMN file_id uuid REFERENCES strategy_files(id);
ALTER TABLE entries ADD COLUMN skin text, ADD COLUMN file_revision uuid REFERENCES file_revisions(id);
ALTER TABLE practice_batches ADD COLUMN file_revision uuid REFERENCES file_revisions(id);
-- One legacy tank becomes one editable file, with its original tank-specific versions.
INSERT INTO strategy_files(id,owner_id,name,style)
 SELECT id,owner_id,left(name,30)||'战术','均衡型' FROM tanks t WHERE EXISTS(SELECT FROM strategies s WHERE s.tank_id=t.id);
INSERT INTO file_revisions(id,file_id,name,strategy,digest,created_at)
 SELECT s.id,t.id,left(t.name,30)||'战术',s.strategy,s.digest,s.created_at FROM strategies s JOIN tanks t ON t.id=s.tank_id;
UPDATE strategy_files f SET revision_id=(SELECT s.id FROM strategies s JOIN tanks t ON t.id=s.tank_id
 WHERE t.id=f.id ORDER BY (s.rule_version IN ('tank-ranked-v1','tank-ranked-v2')) DESC,(s.id IS NOT DISTINCT FROM t.active_strategy_id) DESC,s.created_at DESC,s.id LIMIT 1);
UPDATE tanks t SET file_id=f.id,active_strategy_id=f.revision_id FROM strategy_files f WHERE t.id=f.id;
UPDATE entries SET file_revision=strategy_id WHERE strategy_id IS NOT NULL;
UPDATE practice_batches SET file_revision=strategy_id;
CREATE TABLE tool_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES profiles(id),
 name text NOT NULL,digest text NOT NULL UNIQUE,created_at timestamptz NOT NULL DEFAULT now()
);

-- Only masters that already supported business requests before this upgrade retain that access.
ALTER TABLE ai_api_keys ADD COLUMN legacy_business boolean NOT NULL DEFAULT false;
UPDATE ai_api_keys SET legacy_business=true;
ALTER TABLE profiles ADD COLUMN tool_mode boolean NOT NULL DEFAULT true;
UPDATE profiles SET tool_mode=false WHERE id IN (
 SELECT user_id FROM ai_api_keys UNION SELECT user_id FROM history_api_keys UNION SELECT user_id FROM strategy_upload_keys);
ALTER TABLE tool_grants ADD COLUMN scopes text[] NOT NULL, ADD COLUMN status text NOT NULL DEFAULT 'pending'
 CHECK(status IN ('pending','approved','active'));

CREATE TABLE legacy_strategy_imports (
 id uuid PRIMARY KEY,owner_id uuid NOT NULL REFERENCES profiles(id),name text NOT NULL,
 digest text NOT NULL,rule_version text NOT NULL,strategy jsonb NOT NULL,created_at timestamptz NOT NULL,
 file_id uuid REFERENCES strategy_files(id)
);
INSERT INTO legacy_strategy_imports(id,owner_id,name,digest,rule_version,strategy,created_at)
 SELECT id,user_id,'历史战术 '||row_number() OVER(PARTITION BY user_id ORDER BY created_at DESC,id),
 digest,rule_version,strategy,created_at FROM strategy_drafts;
WITH ordered AS (
 SELECT a.*,row_number() OVER(PARTITION BY owner_id ORDER BY created_at DESC,id) AS n FROM legacy_strategy_imports a
), copied AS (
 INSERT INTO strategy_files(id,owner_id,name,style,modified_at)
 SELECT id,owner_id,name,'均衡型',created_at FROM ordered o WHERE n<=50-(SELECT count(*) FROM strategy_files f WHERE f.owner_id=o.owner_id)
 RETURNING id
)
UPDATE legacy_strategy_imports a SET file_id=c.id FROM copied c WHERE a.id=c.id;
INSERT INTO file_revisions(id,file_id,name,strategy,digest,created_at)
 SELECT id,file_id,name,strategy,digest,created_at FROM legacy_strategy_imports WHERE file_id IS NOT NULL;
UPDATE strategy_files f SET revision_id=a.id FROM legacy_strategy_imports a WHERE f.id=a.file_id;
