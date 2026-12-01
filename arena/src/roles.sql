-- Create arena_api and arena_worker as NOLOGIN group roles before running this file.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO arena_api, arena_worker;
GRANT SELECT, INSERT ON profiles, tanks, strategies TO arena_api;
GRANT UPDATE (ranked_tank_id) ON profiles TO arena_api;
GRANT SELECT, UPDATE (used_by) ON invites TO arena_api;
GRANT SELECT, INSERT, DELETE ON sessions, login_attempts, queue TO arena_api;
GRANT SELECT, INSERT, UPDATE ON limits TO arena_api;
GRANT SELECT ON entries, matches, settings TO arena_api;
GRANT SELECT ON profiles, tanks, strategies, settings TO arena_worker;
GRANT SELECT, DELETE ON queue TO arena_worker;
GRANT SELECT, INSERT ON entries TO arena_worker;
GRANT SELECT, INSERT, UPDATE ON matches, ratings TO arena_worker;
GRANT DELETE ON sessions, login_attempts, limits TO arena_worker;
GRANT SELECT (expires_at) ON sessions, login_attempts, limits TO arena_worker;
