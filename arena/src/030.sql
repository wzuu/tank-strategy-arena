LOCK TABLE profiles, tanks IN SHARE ROW EXCLUSIVE MODE;

CREATE FUNCTION arena_name_key(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$ SELECT lower(btrim(normalize(value, NFKC))) $$;

CREATE FUNCTION reserved_tank_name(value text) RETURNS boolean
LANGUAGE sql STABLE STRICT
AS $$ SELECT arena_name_key(value)=arena_name_key('系统示例') OR EXISTS (
  SELECT 1 FROM season_bots WHERE arena_name_key(name)=arena_name_key(value)
) $$;

-- Keep an existing valid name in preference to a newly truncated one.
-- Allocate suffixes against all other records, including pre-existing numbered names.
DO $$
DECLARE r record; base text; candidate text; suffix text; serial integer;
BEGIN
  FOR r IN SELECT * FROM (
    SELECT id,nickname,row_number() OVER (PARTITION BY arena_name_key(nickname) ORDER BY id) AS pos FROM profiles
  ) p WHERE pos>1 OR length(nickname)>8 OR arena_name_key(nickname)='' ORDER BY id LOOP
    base:=coalesce(nullif(btrim(r.nickname),''),'玩家'); candidate:=left(base,8); serial:=1;
    WHILE arena_name_key(candidate)='' OR EXISTS (
      SELECT 1 FROM profiles WHERE id<>r.id AND arena_name_key(nickname)=arena_name_key(candidate)
    ) LOOP
      serial:=serial+1; suffix:=serial::text; candidate:=left(base,8-length(suffix))||suffix;
    END LOOP;
    UPDATE profiles SET nickname=candidate WHERE id=r.id;
  END LOOP;
  FOR r IN SELECT * FROM (
    SELECT id,name,created_at,row_number() OVER (PARTITION BY arena_name_key(name) ORDER BY created_at,id) AS pos
    FROM tanks WHERE NOT archived
  ) t WHERE pos>1 OR reserved_tank_name(name) ORDER BY created_at,id LOOP
    serial:=1;
    LOOP
      serial:=serial+1; suffix:='-'||serial; candidate:=left(r.name,32-length(suffix))||suffix;
      EXIT WHEN NOT reserved_tank_name(candidate) AND NOT EXISTS (
        SELECT 1 FROM tanks WHERE NOT archived AND id<>r.id AND arena_name_key(name)=arena_name_key(candidate)
      );
    END LOOP;
    UPDATE tanks SET name=candidate WHERE id=r.id;
  END LOOP;
END $$;

ALTER TABLE profiles ADD CONSTRAINT nickname_length CHECK (length(nickname) BETWEEN 1 AND 8 AND arena_name_key(nickname)<>'');
CREATE UNIQUE INDEX profiles_nickname_unique ON profiles(arena_name_key(nickname));
CREATE UNIQUE INDEX tanks_live_name_unique ON tanks(arena_name_key(name)) WHERE NOT archived;

CREATE FUNCTION check_reserved_tank_name() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.archived AND reserved_tank_name(NEW.name) THEN
    RAISE EXCEPTION 'Reserved tank name' USING ERRCODE='23505', CONSTRAINT='tanks_reserved_name';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tank_name_reservation BEFORE INSERT OR UPDATE OF name,archived ON tanks
FOR EACH ROW EXECUTE FUNCTION check_reserved_tank_name();
