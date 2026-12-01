import {COMPATIBLE_RULE_VERSIONS} from './strategy-spec.mjs';
import {selectedTankSql} from './garage.mjs';
import {INITIAL_POINTS,POINTS_SEASON} from './ranking-mode.mjs';
import {findSystemOpponent} from './system-opponents.mjs';

// The same stable IDs break ties for the public board, training and matchmaking.
const seasonScores=`
  SELECT 'player:'||user_id AS id,user_id,NULL::text AS bot_key,points,games,wins
  FROM season_points WHERE season=$1
  UNION ALL SELECT 'system:'||bot_key,NULL,bot_key,points,games,wins FROM season_bots WHERE season=$1`;
const rankedScores=`SELECT *,rank() OVER (ORDER BY points DESC)::int AS rank FROM (${seasonScores}) scores`;

export async function pointsDefender(db,user,points,botKey=null) {
  const {rows:[opponent]}=await db.query(`
    WITH meetings AS (
      SELECT other.user_id,other.bot_key,count(*) AS n FROM entries mine JOIN matches m ON m.id=mine.match_id
      JOIN entries other ON other.match_id=m.id AND other.slot<>mine.slot
      WHERE (mine.user_id=$2 OR mine.bot_key=$5) AND m.queued_at>=now()-interval '24 hours' AND m.status<>'invalid'
        AND ((mine.user_id IS NOT NULL AND other.user_id IS NOT NULL) OR (m.mixed_points AND m.season=$1))
      GROUP BY other.user_id,other.bot_key
    ), eligible AS (
      SELECT r.user_id,t.id AS tank_id,t.name AS tank_name,v.id AS strategy_id,
        NULL::text AS bot_key,NULL::text AS bot_version,r.points,'player:'||r.user_id AS id
      FROM season_points r
      JOIN LATERAL (${selectedTankSql('r.user_id','$4')}) t ON true
      JOIN LATERAL (SELECT s.id FROM strategies s WHERE s.tank_id=t.id AND s.rule_version=ANY($4)
        ORDER BY (s.id IS NOT DISTINCT FROM t.active_strategy_id) DESC,s.created_at DESC,s.id LIMIT 1) v ON true
      WHERE r.season=$1 AND r.points>$3
      UNION ALL
      SELECT NULL,NULL,name,NULL,bot_key,version_id,points,'system:'||bot_key FROM season_bots
      WHERE season=$1 AND points>$3
    )
    SELECT e.* FROM eligible e LEFT JOIN meetings m ON e.user_id=m.user_id OR e.bot_key=m.bot_key
    WHERE COALESCE(m.n,0)<3
    ORDER BY e.points,COALESCE(m.n,0),e.id COLLATE "C" LIMIT 1`,[POINTS_SEASON,user,points,COMPATIBLE_RULE_VERSIONS,botKey]);
  return opponent;
}

export async function pointsStanding(db,user,season=POINTS_SEASON,botKey=null,mixed=true) {
  const board=mixed ? rankedScores :
    `SELECT user_id,NULL::text AS bot_key,points,rank() OVER(ORDER BY points DESC)::int AS rank
     FROM season_points WHERE season=$1`;
  const {rows:[row]}=await db.query(`SELECT points,rank FROM (${board}) r WHERE user_id=$2 OR bot_key=$3`,[season,user,botKey]);
  return row ?? {rank:null,points:null};
}

export async function pointsLeaderboard(db,user) {
  const {rows:[result]}=await db.query(`
    WITH ranked AS (${rankedScores}), page AS (
      SELECT r.*,CASE WHEN r.bot_key IS NULL THEN 'player' ELSE 'system' END AS type,
        p.nickname,COALESCE(b.name,t.name) AS tank_name
      FROM ranked r LEFT JOIN profiles p ON p.id=r.user_id LEFT JOIN tanks t ON t.id=p.ranked_tank_id
      LEFT JOIN season_bots b ON b.season=$1 AND b.bot_key=r.bot_key
      ORDER BY r.points DESC,r.id COLLATE "C" LIMIT 100)
    SELECT COALESCE((SELECT jsonb_agg(to_jsonb(b)-'user_id'-'id' ORDER BY b.points DESC,b.id COLLATE "C") FROM page b),'[]'::jsonb) AS rows,
      CASE WHEN $2::uuid IS NOT NULL THEN jsonb_build_object(
        'rank',(SELECT rank FROM ranked WHERE user_id=$2),'points',(SELECT points FROM ranked WHERE user_id=$2)) END AS standing`,
  [POINTS_SEASON,user]);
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
      WHERE e.user_id=l.user_id AND m.season=$1 AND m.ranking_mode='points' AND m.status='completed'
      ORDER BY m.completed_at DESC,m.id DESC LIMIT 1) v ON true`,[POINTS_SEASON]);
  if (leader?.bot_version) {
    const bot=findSystemOpponent(leader.bot_version);
    if (!bot) throw new Error('Unknown pinned leaderboard bot');
    return {bot_version:bot.id,tank_name:bot.name,strategy:bot.strategy,rule_version:bot.strategy.version};
  }
  return leader && COMPATIBLE_RULE_VERSIONS.includes(leader.rule_version) ? leader : null;
}

export async function settlePoints(client,matchId,season,entries,result,mixed) {
  if (result.summary.length!==5 || result.summary.some(r=>![null,0,1].includes(r.winner))) throw new Error('Incomplete points result');
  const margin=result.summary.reduce((net,r)=>net+(r.winner===0 ? 1 : r.winner===1 ? -1 : 0),0);
  const snapshots=[];
  for (const entry of entries.filter(e=>e.user_id || e.bot_key)) {
    snapshots.push({entry,before:await pointsStanding(client,entry.user_id,season,entry.bot_key,mixed)});
  }
  for (const {entry,before} of snapshots) {
    const points=(before.points ?? INITIAL_POINTS)+(entry.slot===0 ? 2 : -2)*margin;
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
    const after=await pointsStanding(client,entry.user_id,season,entry.bot_key,mixed);
    await client.query(`UPDATE entries SET points_before=$3,points_after=$4,rank_before=$5,rank_after=$6
      WHERE match_id=$1 AND slot=$2`,[matchId,entry.slot,before.points ?? INITIAL_POINTS,after.points,before.rank,after.rank]);
  }
}
