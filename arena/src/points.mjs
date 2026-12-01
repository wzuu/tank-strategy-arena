import {COMPATIBLE_RULE_VERSIONS} from './strategy-spec.mjs';
import {selectedTankSql} from './garage.mjs';
import {POINTS_SEASON} from './ranking-mode.mjs';

export async function pointsDefender(db,user,points) {
  const {rows:[opponent]}=await db.query(`
    WITH meetings AS (
      SELECT other.user_id,count(*) AS n FROM entries mine JOIN matches m ON m.id=mine.match_id
      JOIN entries other ON other.match_id=m.id AND other.slot<>mine.slot
      WHERE mine.user_id=$2 AND m.queued_at>=now()-interval '24 hours' AND m.status<>'invalid'
      GROUP BY other.user_id
    )
    SELECT r.user_id,t.id AS tank_id,t.name AS tank_name,v.id AS strategy_id
    FROM season_points r
    JOIN LATERAL (${selectedTankSql('r.user_id','$4')}) t ON true
    JOIN LATERAL (SELECT s.id FROM strategies s WHERE s.tank_id=t.id AND s.rule_version=ANY($4)
      ORDER BY (s.id IS NOT DISTINCT FROM t.active_strategy_id) DESC,s.created_at DESC,s.id LIMIT 1) v ON true
    LEFT JOIN meetings ON meetings.user_id=r.user_id
    WHERE r.season=$1 AND r.points>$3 AND r.user_id<>$2 AND COALESCE(meetings.n,0)<3
    ORDER BY r.points,COALESCE(meetings.n,0),r.user_id LIMIT 1`,[POINTS_SEASON,user,points,COMPATIBLE_RULE_VERSIONS]);
  return opponent;
}

export async function pointsStanding(db,user,season=POINTS_SEASON) {
  const {rows:[row]}=await db.query(`SELECT r.points,
    (SELECT count(*)+1 FROM season_points higher WHERE higher.season=r.season AND higher.points>r.points)::int AS rank
    FROM season_points r WHERE r.season=$1 AND r.user_id=$2`,[season,user]);
  return row ?? {rank:null,points:null};
}

export async function pointsLeaderboard(db,user) {
  const {rows:[result]}=await db.query(`
    WITH ranked AS (
      SELECT r.user_id,p.nickname,t.name AS tank_name,r.points,r.games,r.wins,
        rank() OVER (ORDER BY r.points DESC)::int AS rank
      FROM season_points r JOIN profiles p ON p.id=r.user_id
      LEFT JOIN tanks t ON t.id=p.ranked_tank_id WHERE r.season=$1
    ), page AS (SELECT * FROM ranked ORDER BY points DESC,user_id LIMIT 100)
    SELECT COALESCE((SELECT jsonb_agg(to_jsonb(b)-'user_id' ORDER BY b.points DESC,b.user_id) FROM page b),'[]'::jsonb) AS rows,
      CASE WHEN $2::uuid IS NOT NULL THEN jsonb_build_object(
        'rank',(SELECT rank FROM ranked WHERE user_id=$2),'points',(SELECT points FROM ranked WHERE user_id=$2)) END AS standing`,
  [POINTS_SEASON,user]);
  return result;
}

export async function pointsPracticeOpponent(db) {
  const {rows:[leader]}=await db.query(`
    WITH leader AS (SELECT user_id FROM season_points WHERE season=$1 ORDER BY points DESC,user_id LIMIT 1)
    SELECT e.tank_name,s.id AS strategy_id,s.strategy,s.rule_version FROM leader l
    JOIN entries e ON e.user_id=l.user_id JOIN matches m ON m.id=e.match_id JOIN strategies s ON s.id=e.strategy_id
    WHERE m.season=$1 AND m.ranking_mode='points' AND m.status='completed'
    ORDER BY m.completed_at DESC,m.id DESC LIMIT 1`,[POINTS_SEASON]);
  return leader && COMPATIBLE_RULE_VERSIONS.includes(leader.rule_version) ? leader : null;
}

export async function settlePoints(client,matchId,season,entries,result) {
  if (result.summary.length!==5 || result.summary.some(r=>![null,0,1].includes(r.winner))) {
    throw new Error('Incomplete points result');
  }
  const margin=result.summary.reduce((net,r)=>net+(r.winner===0 ? 1 : r.winner===1 ? -1 : 0),0);
  const snapshots=[];
  // The enclosing match transaction holds the ranked settlement lock.
  for (const entry of entries.filter(e=>e.user_id)) {
    const before=await pointsStanding(client,entry.user_id,season);
    snapshots.push({entry,before});
  }
  for (const {entry,before} of snapshots) {
    const points=(before.points ?? 100)+(entry.slot===0 ? 2 : -2)*margin;
    await client.query(`INSERT INTO season_points(season,user_id,points,games,wins) VALUES($1,$2,$3,1,$4)
      ON CONFLICT(season,user_id) DO UPDATE SET points=excluded.points,
        games=season_points.games+1,wins=season_points.wins+excluded.wins`,
    [season,entry.user_id,points,Number(result.winner===entry.slot)]);
  }
  for (const {entry,before} of snapshots) {
    const after=await pointsStanding(client,entry.user_id,season);
    await client.query(`UPDATE entries SET points_before=$3,points_after=$4,rank_before=$5,rank_after=$6
      WHERE match_id=$1 AND user_id=$2`,[matchId,entry.user_id,before.points ?? 100,after.points,before.rank,after.rank]);
  }
}
