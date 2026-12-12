-- Create arena_api and arena_worker as NOLOGIN group roles before running this file.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO arena_api, arena_worker;
GRANT SELECT, INSERT ON profiles, tanks, strategies TO arena_api;
GRANT UPDATE (nickname,ranked_tank_id) ON profiles TO arena_api;
GRANT UPDATE (tank_color,bullet_color) ON profiles TO arena_api;
GRANT EXECUTE ON FUNCTION trim_strategy_history(uuid,text[]) TO arena_api;
GRANT SELECT (colors),INSERT (colors) ON simulations TO arena_api;
GRANT SELECT (self_strategy_id),INSERT (self_strategy_id) ON simulations TO arena_api;
GRANT UPDATE (active_strategy_id) ON tanks TO arena_api;
GRANT SELECT, INSERT ON strategy_submissions TO arena_api;
GRANT SELECT, UPDATE (used_by) ON invites TO arena_api;
GRANT SELECT, INSERT, DELETE ON sessions, login_attempts TO arena_api;
REVOKE INSERT, UPDATE (digest,created_at) ON history_api_keys, strategy_upload_keys FROM arena_api;
GRANT SELECT, DELETE ON history_api_keys, strategy_upload_keys TO arena_api;
GRANT SELECT, INSERT, DELETE, UPDATE (nonce,digest,created_at,can_submit) ON ai_api_keys TO arena_api;
GRANT SELECT, INSERT, DELETE ON strategy_drafts TO arena_api;
GRANT SELECT, INSERT ON practice_batches TO arena_api;
REVOKE SELECT, INSERT, DELETE ON queue FROM arena_api;
GRANT SELECT, INSERT, UPDATE ON limits TO arena_api;
GRANT SELECT ON entries, matches, settings, ratings TO arena_api;
GRANT SELECT ON season_points TO arena_api;
GRANT SELECT, INSERT, UPDATE ON season_points TO arena_worker;
GRANT UPDATE (points_before,points_after,match_place,match_score,match_score_sixths) ON entries TO arena_worker;
GRANT INSERT (ranking_mode) ON matches TO arena_api;
GRANT INSERT (id,kind,season,engine_version,rule_version,seed,system_opponent) ON matches TO arena_api;
REVOKE INSERT ON entries FROM arena_api;
GRANT INSERT (match_id,slot,user_id,tank_id,strategy_id,tank_name) ON entries TO arena_api;
GRANT SELECT ON profiles, tanks, strategies, settings TO arena_worker;
REVOKE SELECT, DELETE ON queue FROM arena_worker;
REVOKE INSERT ON entries, matches FROM arena_worker;
GRANT SELECT, UPDATE (rank_before,rank_after,rating_before,rating_after,decision_review) ON entries TO arena_worker;
REVOKE UPDATE ON matches FROM arena_worker;
GRANT SELECT, UPDATE (status,attempts,lease_token,lease_until,completed_at,winner_slot,rounds,replay) ON matches TO arena_worker;
GRANT SELECT, INSERT, UPDATE ON ratings TO arena_worker;
GRANT DELETE ON sessions, login_attempts, limits TO arena_worker;
GRANT SELECT (expires_at) ON sessions, login_attempts, limits TO arena_worker;
GRANT SELECT ON season_bots, archived_ranked_tanks TO arena_api, arena_worker;
GRANT UPDATE (points,games,wins) ON season_bots TO arena_worker;
GRANT INSERT (bot_key,bot_version) ON entries TO arena_api;
GRANT INSERT (tank_color,bullet_color) ON entries TO arena_api, arena_worker;
GRANT INSERT (mixed_points) ON matches TO arena_api, arena_worker;
GRANT INSERT (match_id,slot,user_id,tank_id,strategy_id,tank_name,bot_key,bot_version) ON entries TO arena_worker;
GRANT INSERT (id,kind,season,engine_version,rule_version,seed,system_opponent,ranking_mode) ON matches TO arena_worker;
GRANT SELECT, INSERT (season,slot_at,bot_key), UPDATE (match_id) ON bot_challenge_slots TO arena_worker;
GRANT SELECT (id,user_id,request_id,request_digest,candidate_digest,opponent,opponent_strategy,engine_version,
              rule_version,plan,status,queued_at,completed_at,summaries) ON simulations TO arena_api;
GRANT SELECT ON simulation_rounds TO arena_api;
GRANT INSERT (id,user_id,request_id,request_digest,candidate,candidate_digest,opponent,opponent_strategy,
              engine_version,rule_version,plan) ON simulations TO arena_api;
GRANT SELECT (id,candidate,opponent_strategy,engine_version,plan,status,queued_at,activity_at,attempts,summaries),
      UPDATE (status,activity_at,completed_at,attempts,summaries) ON simulations TO arena_worker;
GRANT INSERT ON simulation_rounds TO arena_worker;
GRANT SELECT, INSERT (id,user_id,request_id,match_id,kind,round,reserved_until,ticket,ticket_until),
  UPDATE (status,reserved_until,charged_day,covered,ticket,ticket_until) ON video_exports TO arena_api;
GRANT SELECT, INSERT, DELETE ON video_deliveries TO arena_api;
GRANT SELECT, UPDATE (status,reserved_until,file,digest,file_at,covered) ON video_exports TO arena_worker;
GRANT SELECT (id,user_id,replay) ON practice_batches TO arena_worker;
GRANT SELECT, DELETE ON video_deliveries TO arena_worker;

GRANT SELECT, INSERT, UPDATE ON strategy_files TO arena_api;
GRANT SELECT, INSERT ON file_revisions TO arena_api;
GRANT SELECT ON strategy_files,file_revisions TO arena_worker;
GRANT UPDATE (name,skin,archived,managed,file_id) ON tanks TO arena_api;
GRANT INSERT (skin,file_revision) ON entries TO arena_api,arena_worker;
GRANT SELECT,INSERT,DELETE ON tool_grants TO arena_api;

GRANT UPDATE(legacy_business) ON ai_api_keys TO arena_api;
GRANT UPDATE(tool_mode) ON profiles TO arena_api;
GRANT UPDATE(status,digest) ON tool_grants TO arena_api;

GRANT SELECT, UPDATE(file_id) ON legacy_strategy_imports TO arena_api;

GRANT UPDATE(onboarding_pending) ON profiles TO arena_api;

GRANT UPDATE (opening_round) ON matches TO arena_worker;
GRANT UPDATE(avatar_url) ON profiles TO arena_api;
GRANT SELECT, INSERT, DELETE ON personal_ai_keys TO arena_api;
GRANT UPDATE (first_used_at) ON personal_ai_keys TO arena_api;

GRANT SELECT, INSERT, UPDATE (password_hash) ON password_logins TO arena_api;
GRANT UPDATE (subject) ON profiles TO arena_api;

GRANT SELECT(sweep_id,candidate_label,sweep_index),INSERT(sweep_id,candidate_label,sweep_index) ON simulations TO arena_api;
GRANT SELECT(sweep_id) ON simulations TO arena_worker;
GRANT SELECT,INSERT,UPDATE,DELETE ON simulation_debug_cache TO arena_api;
GRANT DELETE,SELECT(expires_at,trace),UPDATE(trace) ON simulation_debug_cache TO arena_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_connections TO arena_api;

GRANT SELECT,INSERT,UPDATE(tank_id,file_id,page_id,skin_id,passive,coin_units) ON polar_accounts TO arena_api;
GRANT SELECT,UPDATE(xp_units,coin_units,elo) ON polar_accounts TO arena_worker;
GRANT SELECT,INSERT,UPDATE(name,nodes,version) ON polar_pages TO arena_api;
GRANT SELECT,INSERT ON polar_skins,polar_purchases,polar_requests TO arena_api;
GRANT SELECT,INSERT,UPDATE(skin_id) ON polar_tank_skins TO arena_api;
GRANT SELECT,INSERT ON polar_matches TO arena_api;
GRANT SELECT,INSERT,UPDATE(offline_seen) ON polar_entries TO arena_api;
GRANT SELECT,UPDATE(status,attempts,lease_token,lease_until,completed_at,replay,standings) ON polar_matches TO arena_worker;
GRANT SELECT,UPDATE(place,score,solo_win,coin_units,xp_units,decisions) ON polar_entries TO arena_worker;
GRANT SELECT,INSERT,UPDATE(name,style,revision_id,deleted,modified_at,editor_kind,editor_model) ON polar_files TO arena_api;
GRANT SELECT,INSERT ON polar_file_revisions TO arena_api;
GRANT SELECT,INSERT,UPDATE(name,skin,file_id,archived) ON polar_tanks TO arena_api;
GRANT UPDATE(garage_tank_id) ON polar_accounts TO arena_api;
GRANT INSERT(initiator_id) ON matches TO arena_api,arena_worker;
GRANT UPDATE(ranked_coins,ranked_xp_units) ON entries TO arena_worker;
GRANT INSERT(user_id,coin_units,xp_units) ON polar_accounts TO arena_worker;
GRANT UPDATE(download_credits) ON polar_accounts TO arena_api;
GRANT INSERT(quota_source),UPDATE(quota_source) ON video_exports TO arena_api;
GRANT SELECT,INSERT ON cdk_redemptions,rename_requests TO arena_api;
GRANT UPDATE(rename_cards) ON polar_accounts TO arena_api;
GRANT UPDATE(name_chosen,restricted_until) ON profiles TO arena_api;
GRANT UPDATE(name_chosen) ON tanks,polar_tanks TO arena_api;
GRANT SELECT,INSERT ON cdk_batches,issued_cdks TO arena_api;
GRANT UPDATE(uses) ON issued_cdks TO arena_api;
GRANT SELECT ON operator_login TO arena_api;
GRANT SELECT,INSERT,DELETE ON operator_sessions TO arena_api;
GRANT SELECT,INSERT ON operator_changes TO arena_api;
GRANT UPDATE(battle_open,announcement,notice_start,notice_end,pause_start,pause_end,pause_reason,ai_polar_matches,ai_frontline_matches) ON settings TO arena_api;
GRANT SELECT ON arena_schedule TO arena_api, arena_worker;
GRANT DELETE ON polar_pages,polar_skins,polar_tank_skins TO arena_api;
GRANT SELECT,UPDATE(price,listed) ON shop_products TO arena_api;
GRANT SELECT,INSERT,UPDATE(name,passive,version,command_file_id) ON frontline_teams TO arena_api;
GRANT SELECT,UPDATE(elo) ON frontline_teams TO arena_worker;
GRANT SELECT,INSERT,UPDATE(name,weapon,file_id,page_id,skin,name_chosen) ON frontline_tanks TO arena_api;
GRANT SELECT,INSERT,UPDATE(name,style,revision_id,deleted,modified_at,editor_kind,editor_model) ON frontline_files TO arena_api;
GRANT SELECT,INSERT ON frontline_file_revisions,frontline_matches,frontline_entries TO arena_api;
GRANT SELECT,UPDATE(status,completed_at,available_at,lease_token,checkpoint,replay,segment,progress,summary,failures) ON frontline_matches TO arena_worker;
GRANT SELECT ON frontline_segments TO arena_api;
GRANT INSERT ON frontline_segments TO arena_worker;
GRANT SELECT,UPDATE(coins,xp,elo_change) ON frontline_entries TO arena_worker;
GRANT SELECT,INSERT,UPDATE(done,attempts,lease_token,lease_until),DELETE ON practice_jobs TO arena_api;
GRANT SELECT,INSERT ON practice_rounds TO arena_api;
-- The original grants followed the renamed table on upgrades. Only the
-- compatibility view should be used to read private trial data.
REVOKE SELECT ON simulation_round_data FROM arena_api;
GRANT INSERT ON simulation_round_data,simulation_frames TO arena_worker;
