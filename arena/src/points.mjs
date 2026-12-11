import {COMPATIBLE_RULE_VERSIONS} from './strategy-spec.mjs';
import {INITIAL_POINTS,POINTS_SEASON} from './ranking-mode.mjs';
import {findSystemOpponent} from './system-opponents.mjs';
import {trioResult,seasonAwards,PODIUM} from '../public/trio-score.mjs';

// The same stable IDs break ties for the public board, training and matchmaking.
const seasonScores=`
  SELECT 'player:'||user_id AS id,user_id,NULL::text AS bot_key,points,games,wins
  FROM season_points WHERE season=$1
  UNION ALL SELECT 'system:'||bot_key,NULL,bot_key,points,games,wins FROM season_bots WHERE season=$1`;
const rankedScores=`SELECT *,rank() OVER (ORDER BY points DESC)::int AS rank FROM (${seasonScores}) scores`;

export async function pointsStanding(db,user,season=POINTS_SEASON,botKey=null,mixed=true) {
  const board=mixed ? rankedScores :
    `SELECT user_id,NULL::text AS bot_key,points,rank() OVER(ORDER BY points DESC)::int AS rank
     FROM season_points WHERE season=$1`;
  const {rows:[row]}=await db.query(`SELECT points,rank FROM (${board}) r WHERE user_id=$2 OR bot_key=$3`,[season,user,botKey]);
  return row ?? {rank:null,points:null};
}

export async function pointsLeaderboard(db,user,season=POINTS_SEASON) {
  const {rows:[result]}=await db.query(`
    WITH candidates AS (
      (SELECT 'player:'||user_id AS id,user_id,NULL::text AS bot_key,points,games,wins
       FROM season_points WHERE season=$1 ORDER BY points DESC,user_id LIMIT 100)
      UNION ALL SELECT 'system:'||bot_key,NULL,bot_key,points,games,wins FROM season_bots WHERE season=$1
    ), leaders AS (
      SELECT * FROM candidates ORDER BY points DESC,id COLLATE "C" LIMIT 100
    ), ranked AS (
      SELECT *,rank() OVER(ORDER BY points DESC)::int AS rank FROM leaders
    ), mine AS (
      SELECT points FROM season_points WHERE season=$1 AND user_id=$2
    ), page AS (
      SELECT r.*,CASE WHEN r.bot_key IS NULL THEN 'player' ELSE 'system' END AS type,
        p.nickname,COALESCE(b.name,t.name) AS tank_name
      FROM ranked r LEFT JOIN profiles p ON p.id=r.user_id
      LEFT JOIN archived_ranked_tanks a ON a.user_id=r.user_id AND a.season=$1
      LEFT JOIN tanks t ON t.id=CASE WHEN a.user_id IS NULL THEN p.ranked_tank_id ELSE a.tank_id END
      LEFT JOIN season_bots b ON b.season=$1 AND b.bot_key=r.bot_key
    )
    SELECT COALESCE((SELECT jsonb_agg(to_jsonb(b)-'user_id'-'id' ORDER BY b.points DESC,b.id COLLATE "C") FROM page b),'[]'::jsonb) AS rows,
      CASE WHEN $2::uuid IS NOT NULL THEN jsonb_build_object(
        'rank',(SELECT 1+(SELECT count(*) FROM season_points WHERE season=$1 AND points>mine.points)
                         +(SELECT count(*) FROM season_bots WHERE season=$1 AND points>mine.points) FROM mine),
        'points',(SELECT points FROM mine)) END AS standing`,
  [season,user]);
  return result;
}

export async function pointsPracticeOpponent(db) {
  const {rows:[leader]}=await db.query(`
    WITH leader AS (SELECT * FROM (${seasonScores}) r ORDER BY points DESC,id COLLATE "C" LIMIT 1)
    SELECT b.version_id AS bot_version,v.* FROM leader l
    LEFT JOIN season_bots b ON b.season=$1 AND b.bot_key=l.bot_key
    LEFT JOIN LATERAL (
      SELECT e.tank_name,s.id AS strategy_id,s.strategy,s.rule_version FROM entries e
      JOIN matches m ON m.id=e.match_id JOIN strategies s ON s.id=e.strategy_id
      WHERE e.user_id=l.user_id AND m.season=$1 AND m.ranking_mode='trio' AND m.status='completed'
      ORDER BY m.completed_at DESC,m.id DESC LIMIT 1) v ON true`,[POINTS_SEASON]);
  if (leader?.bot_version) {
    const bot=findSystemOpponent(leader.bot_version);
    if (!bot) throw new Error('Unknown pinned leaderboard bot');
    return {bot_version:bot.id,tank_name:bot.name,strategy:bot.strategy,rule_version:bot.strategy.version};
  }
  return leader && COMPATIBLE_RULE_VERSIONS.includes(leader.rule_version) ? leader : null;
}

export async function settlePoints(client,matchId,season,entries,result,mixed,trio=false) {
  if (result.summary.length!==(trio?3:5)) throw new Error('Incomplete points result');
  const final=trio?trioResult(result.summary):null;
  if (trio && (entries.length!==3 || result.winner!==final.winner)) throw new Error('Invalid trio settlement');
  const margin=trio?0:result.summary.reduce((net,r)=>net+(r.winner===0?1:r.winner===1?-1:0),0);
  const podium=trio && result.summary[0].scoringVersion===PODIUM;
  const deltas=podium?seasonAwards(final.places):final?.scores;
  const snapshots=[];
  for (const entry of entries.filter(e=>e.user_id || e.bot_key)) {
    snapshots.push({entry,before:await pointsStanding(client,entry.user_id,season,entry.bot_key,mixed || trio)});
  }
  for (const {entry,before} of snapshots) {
    const points=(before.points ?? INITIAL_POINTS)+(trio?deltas[entry.slot]:(entry.slot===0 ? 2 : -2)*margin);
    const win=Number(result.winner===entry.slot);
    if (entry.bot_key) {
      if (before.points===null) throw new Error('Missing seasonal bot');
      await client.query(`UPDATE season_bots SET points=$3,games=games+1,wins=wins+$4 WHERE season=$1 AND bot_key=$2`,
        [season,entry.bot_key,Math.max(INITIAL_POINTS,points),win]);
    } else {
      await client.query(`INSERT INTO season_points(season,user_id,points,games,wins) VALUES($1,$2,$3,1,$4)
        ON CONFLICT(season,user_id) DO UPDATE SET points=excluded.points,
          games=season_points.games+1,wins=season_points.wins+excluded.wins`,[season,entry.user_id,points,win]);
    }
  }
  for (const {entry,before} of snapshots) {
    const after=await pointsStanding(client,entry.user_id,season,entry.bot_key,mixed || trio);
    await client.query(`UPDATE entries SET points_before=$3,points_after=$4,rank_before=$5,rank_after=$6,match_place=$7,match_score=$8,match_score_sixths=$9
      WHERE match_id=$1 AND slot=$2`,[matchId,entry.slot,before.points ?? INITIAL_POINTS,after.points,before.rank,after.rank,
      final?.places[entry.slot],podium?null:final?.scores[entry.slot],podium?Math.round(final.scores[entry.slot]*6):null]);
  }
  return final?.places;
}
