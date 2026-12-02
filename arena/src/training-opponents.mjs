import {COMPATIBLE_RULE_VERSIONS} from './strategy-spec.mjs';
import {POINTS_SEASON} from './ranking-mode.mjs';
import {findSystemOpponent} from './system-opponents.mjs';

export const trainingSystems=['doubao2.1-v1','muse1.3-v1'].map(id=>{
  const bot=findSystemOpponent(id);
  return {tank_name:bot.name,bot_version:bot.id,strategy:bot.strategy};
});

export async function trainingLeaders(db,user,count=2) {
  const {rows}=await db.query(`
    WITH board AS (
      SELECT 'player:'||user_id AS id,user_id,NULL::text AS bot_key,points FROM season_points
        WHERE season=$1 AND user_id IS DISTINCT FROM $2::uuid
      UNION ALL SELECT 'system:'||bot_key,NULL,bot_key,points FROM season_bots WHERE season=$1
    ), leaders AS (SELECT * FROM board ORDER BY points DESC,id COLLATE "C" LIMIT $3)
    SELECT b.version_id AS bot_version,v.* FROM leaders l
    LEFT JOIN season_bots b ON b.season=$1 AND b.bot_key=l.bot_key
    LEFT JOIN LATERAL (
      SELECT e.tank_name,s.id AS strategy_id,s.strategy,s.rule_version FROM entries e
      JOIN matches m ON m.id=e.match_id JOIN strategies s ON s.id=e.strategy_id
      WHERE e.user_id=l.user_id AND m.season=$1 AND m.ranking_mode='trio' AND m.status='completed'
      ORDER BY m.completed_at DESC,m.id DESC LIMIT 1) v ON true
    ORDER BY l.points DESC,l.id COLLATE "C"`,[POINTS_SEASON,user,count]);
  return rows.flatMap(row=>{
    if(row.bot_version) {
      const bot=findSystemOpponent(row.bot_version);
      return bot?[{tank_name:bot.name,bot_version:bot.id,strategy:bot.strategy}]:[];
    }
    return COMPATIBLE_RULE_VERSIONS.includes(row.rule_version)?[row]:[];
  });
}

export async function practiceOpponents(db,user) {
  const opponents=await trainingLeaders(db,user);
  const fallback=opponents.length<2;
  for(const bot of trainingSystems) {
    if(opponents.length===2) break;
    if(!opponents.some(o=>o.bot_version===bot.bot_version)) opponents.push(bot);
  }
  return {opponents,fallback};
}
