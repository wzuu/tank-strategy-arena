import {createHash,randomUUID,randomInt} from 'node:crypto';
import {ENGINE_VERSION,PREVIOUS_ENGINE_VERSIONS,PREVIOUS_V2_ENGINE_VERSION,SEASON} from '../public/generated/release.mjs';
import {COMPATIBLE_RULE_VERSIONS,RULE_VERSION} from './strategy-spec.mjs';
import {getLoadout} from './garage.mjs';
import {RANKED_MODE,RANKED_ROUNDS,ACTIVE_SEASON} from './ranking-mode.mjs';
import {pointsStanding,pointsDefender,pointsLeaderboard,pointsPracticeOpponent,settlePoints} from './points.mjs';
import {findSystemOpponent,selectSystemOpponent,systemOpponentInfo} from './system-opponents.mjs';
import {transaction} from './db.mjs';
import {HttpError,uuid} from './validation.mjs';

async function selectDefender(client, user) {
  const {rows:[defender]} = await client.query(`
    WITH board AS (${standingsQuery('wins','id,tank_id,tank_name')} LIMIT 100),
    recent_opponents AS (
      SELECT other.user_id,count(*)::int AS meetings
      FROM entries mine JOIN matches m ON m.id=mine.match_id
      JOIN entries other ON other.match_id=mine.match_id AND other.slot<>mine.slot
      WHERE mine.user_id=$2 AND m.queued_at>=now()-interval '24 hours' AND m.status<>'invalid'
      GROUP BY other.user_id
    )
    SELECT board.id AS user_id,board.tank_id,board.tank_name,last_active.strategy_id,
      COALESCE(recent.meetings,0) AS meetings
    FROM board
    JOIN LATERAL (
      SELECT e.strategy_id FROM entries e JOIN matches m ON m.id=e.match_id
      JOIN strategies s ON s.id=e.strategy_id
      WHERE e.tank_id=board.tank_id AND m.season=$1 AND m.status='completed'
        AND m.rule_version=$3 AND s.rule_version=ANY($4)
        AND (e.slot=0 OR m.kind='legacy')
      ORDER BY m.completed_at DESC NULLS LAST,m.id DESC LIMIT 1
    ) last_active ON true
    LEFT JOIN ratings mine ON mine.season=$1 AND mine.user_id=$2
    LEFT JOIN ratings theirs ON theirs.season=$1 AND theirs.user_id=board.id
    LEFT JOIN recent_opponents recent ON recent.user_id=board.id
    WHERE board.id<>$2 AND COALESCE(recent.meetings,0)<3
    ORDER BY abs(COALESCE(mine.value,1000)-COALESCE(theirs.value,1000)),meetings,board.id LIMIT 1`,
  [SEASON,user,RULE_VERSION,COMPATIBLE_RULE_VERSIONS]);
  return defender;
}

function rankedRequestId(user,key) {
  if(!uuid(key)) throw new HttpError(422,'排位请求编号须为 UUID。');
  // Domain-separated UUIDv8. The same client key belongs to a separate match for each player.
  const bytes=createHash('sha256').update('arena-ranked-request\0'+user+'\0'+key.toLowerCase()).digest();
  bytes[6]=(bytes[6]&15)|0x80;
  bytes[8]=(bytes[8]&63)|0x80;
  const hex=bytes.subarray(0,16).toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
const dailyChallengeLimit=20;

async function activeUsage(client,user,botKey=null) {
  const {rows:[usage]}=await client.query(`
    SELECT count(*) FILTER (WHERE m.status IN ('queued','running'))>0 AS busy,
      count(*) FILTER (WHERE m.queued_at>=now()-interval '24 hours')::int AS daily
    FROM entries e JOIN matches m ON m.id=e.match_id
    WHERE (e.user_id=$1 OR (e.bot_key=$2 AND m.season=$3))
      AND (e.slot=0 OR m.kind='legacy') AND m.status<>'invalid'`,[user,botKey,ACTIVE_SEASON]);
  return usage;
}

async function insertRankedMatch(client,id,kind,participants,systemId=null) {
  await client.query(`
    INSERT INTO matches(id,kind,season,engine_version,rule_version,seed,system_opponent,ranking_mode,mixed_points)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,kind,ACTIVE_SEASON,ENGINE_VERSION,RULE_VERSION,randomInt(1,2**32),systemId,RANKED_MODE,RANKED_MODE==='points']);
  for (const [slot,e] of participants.entries()) {
    await client.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name,bot_key,bot_version)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,slot,e.user_id,e.tank_id,e.strategy_id,e.tank_name,e.bot_key,e.bot_version]);
  }
}

// Called inside the scheduler's transaction, after taking the same lock as player challenges.
export async function createScheduledBotMatch(client,botKey) {
  if (RANKED_MODE!=='points') return null;
  const {rows:[bot]}=await client.query(`SELECT b.bot_key,b.version_id AS bot_version,b.name AS tank_name,b.points
    FROM season_bots b JOIN settings ON settings.id AND settings.ranked_enabled
    WHERE b.season=$1 AND b.bot_key=$2`,[ACTIVE_SEASON,botKey]);
  if (!bot) return null;
  const usage=await activeUsage(client,null,botKey);
  if (usage.busy || usage.daily>=dailyChallengeLimit) return null;
  const opponent=await pointsDefender(client,null,bot.points,botKey);
  if (!opponent) return null;
  const id=randomUUID();
  await insertRankedMatch(client,id,'challenge',[bot,opponent]);
  return id;
}

export async function createChallenge(db, user, tank, version, key) {
  const id=key===undefined?randomUUID():rankedRequestId(user,key);
  return transaction(db, async client => {
    // Opposite-direction challenges share the same pair cap.
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    if(key!==undefined) {
      const {rows:[original]}=await client.query('SELECT tank_id,strategy_id FROM entries WHERE match_id=$1 AND user_id=$2 AND slot=0',[id,user]);
      if(original) {
        if((tank && tank.toLowerCase()!==original.tank_id) || (version && version.toLowerCase()!==original.strategy_id))
          throw new HttpError(409,'该请求编号已用于另一套出战策略。');
        return {id,repeated:true};
      }
    }
    if (!(await client.query('SELECT ranked_enabled FROM settings WHERE id=true')).rows[0].ranked_enabled) {
      throw new HttpError(503,'排位已暂停。');
    }
    if (!tank && !version) {
      const selected=await getLoadout(client,user,true);
      if (!selected.version) throw new HttpError(409,'请先在工作台提交出战策略。');
      tank=selected.tank.id;
      version=selected.version.id;
    }
    const {rows:[challenger]} = await client.query(`
      SELECT t.owner_id AS user_id,t.id AS tank_id,t.name AS tank_name,s.id AS strategy_id,s.digest
      FROM strategies s JOIN tanks t ON t.id=s.tank_id
      WHERE s.id=$1 AND t.id=$2 AND t.owner_id=$3 AND s.rule_version=ANY($4)`,[version,tank,user,COMPATIBLE_RULE_VERSIONS]);
    if (!challenger) throw new HttpError(404,'找不到适用于当前规则的策略。');
    const usage=await activeUsage(client,user);
    if (usage.busy) throw new HttpError(409,'本账号已有一场待结算的主动排位。');
    if (usage.daily>=dailyChallengeLimit) throw new HttpError(429,'已达到 24 小时内主动发起 20 场的排位上限。');
    let defender,kind;
    if (RANKED_MODE==='points') {
      const {points}=await pointsStanding(client,user);
      if (points===null) kind='qualification';
      else {
        defender=await pointsDefender(client,user,points);
        if (!defender) throw new HttpError(409,'暂无可挑战的更高积分对手');
        kind='challenge';
      }
    } else {
      defender=await selectDefender(client,user);
      kind=defender ? 'challenge' : 'system';
    }
    const system=selectSystemOpponent(kind);
    if (kind==='qualification') defender={bot_key:system.key,bot_version:system.id,tank_name:system.name};
    await insertRankedMatch(client,id,kind,defender ? [challenger,defender] : [challenger],system?.id);
    await client.query('UPDATE profiles SET ranked_tank_id=$1 WHERE id=$2',[tank,user]);
    return {
      id,status:'queued',kind,ranking_mode:RANKED_MODE,round_count:RANKED_ROUNDS,tank_id:tank,tank_name:challenger.tank_name,strategy_id:version,
      strategy_digest:challenger.digest,system_opponent:defender?.bot_version ?? system?.id ?? null,opponent:defender?.tank_name ?? system.name
    };
  });
}

export async function leaseMatch(db) {
  return transaction(db, async client => {
    await client.query(`
      UPDATE matches SET status='invalid',completed_at=now(),lease_token=NULL,lease_until=NULL
      WHERE engine_version=ANY($1) AND status='running' AND lease_until < now() AND attempts>=3`, [[ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION,...PREVIOUS_ENGINE_VERSIONS]]);
    const {rows:[job]} = await client.query(`
      WITH pending AS (
        SELECT id FROM matches WHERE engine_version=ANY($1) AND attempts<3 AND
          (status='queued' OR (status='running' AND lease_until < now()))
        ORDER BY queued_at LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE matches m SET status='running',attempts=m.attempts+1,lease_token=$2,
        lease_until=now()+interval '60 seconds'
      FROM pending WHERE m.id=pending.id RETURNING m.id,m.kind,m.system_opponent,m.seed,m.season,m.engine_version,m.ranking_mode,m.round_count,m.lease_token,m.attempts`,
    [[ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION,...PREVIOUS_ENGINE_VERSIONS],randomUUID()]);
    if (!job) return null;
    const {rows} = await client.query(`
      SELECT e.slot,e.user_id,e.tank_name,e.strategy_id,s.digest,s.strategy,e.bot_key,e.bot_version
      FROM entries e LEFT JOIN strategies s ON s.id=e.strategy_id
      WHERE e.match_id=$1 ORDER BY e.slot`, [job.id]);
    for (const entry of rows) {
      if (entry.bot_version) {
        const bot=findSystemOpponent(entry.bot_version);
        if (!bot || bot.key!==entry.bot_key) throw new Error('Unknown pinned bot participant');
        entry.strategy=bot.strategy;
      }
    }
    const systemOpponent = systemOpponentInfo(job.kind,job.system_opponent);
    if (systemOpponent && rows.length===1) {
      rows.push({slot:1,tank_name:systemOpponent.name,strategy:systemOpponent.strategy});
    }
    return {...job,entries:rows};
  });
}

async function rankState(client,season,users) {
  const {rows}=await client.query(`
    WITH board AS (${standingsQuery('wins','id')} LIMIT 100)
    SELECT p.id,board.rank,COALESCE(r.value,1000) AS rating FROM unnest($2::uuid[]) p(id)
    LEFT JOIN board ON board.id=p.id LEFT JOIN ratings r ON r.season=$1 AND r.user_id=p.id`,[season,users]);
  return new Map(rows.map(row=>[row.id,row]));
}

export async function settle(db, job, result) {
  return transaction(db, async client => {
    // Challenge creation can change the designated tank. Serialize both operations so
    // the two leaderboard snapshots describe only this settlement.
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    const {rows:[match]}=await client.query(`
      SELECT season,kind,ranking_mode,mixed_points FROM matches WHERE id=$1 AND lease_token=$2 AND status='running'
        AND lease_until>=clock_timestamp() FOR UPDATE`,[job.id,job.lease_token]);
    if (!match) return false;
    const users=job.entries.map(entry=>entry.user_id).filter(Boolean);
    const points=match.ranking_mode==='points';
    const before=points ? null : await rankState(client,match.season,users);
    const changed = await client.query(`
      UPDATE matches SET status='completed',winner_slot=$3,rounds=$4::jsonb,replay=$5,
        completed_at=clock_timestamp(),lease_token=NULL,lease_until=NULL
      WHERE id=$1 AND lease_token=$2 AND status='running' AND lease_until >= clock_timestamp()`,
    [job.id,job.lease_token,result.winner,JSON.stringify(result.summary),Buffer.from(result.replay)]);
    if (!changed.rowCount) return false;
    if (points) await settlePoints(client,job.id,match.season,job.entries,result,match.mixed_points);
    else if (match.kind==='legacy' || match.kind==='challenge') {
      const [a,b]=users.map(user=>before.get(user).rating);
      const expected=1/(1+10**((b-a)/400));
      const actual=result.winner===null ? 0.5 : Number(result.winner===0);
      const delta=Math.round(24*(actual-expected));
      await client.query(`INSERT INTO ratings(season,user_id,value) VALUES($1,$2,$3),($1,$4,$5)
        ON CONFLICT(season,user_id) DO UPDATE SET value=excluded.value`,
      [match.season,users[0],a+delta,users[1],b-delta]);
    }
    const after=points ? null : await rankState(client,match.season,users);
    for (const user of users) {
      if (!points) {
        const previous=before.get(user),current=after.get(user);
        await client.query(`UPDATE entries SET rank_before=$3,rank_after=$4,rating_before=$5,rating_after=$6
          WHERE match_id=$1 AND user_id=$2`,[job.id,user,previous.rank,current.rank,previous.rating,current.rating]);
      }
      const entry=job.entries.find(e=>e.user_id===user);
      const review=result.decisions ? {
        slot:entry.slot,strategyId:entry.strategy_id,digest:entry.digest,
        rounds:result.decisions.map((pair,i)=>({round:i+1,events:pair[entry.slot]}))
      } : null;
      if (review) await client.query('UPDATE entries SET decision_review=$3 WHERE match_id=$1 AND user_id=$2',[job.id,user,review]);
    }
    return true;
  });
}

export async function failMatch(db, job) {
  const status = job.attempts >= 3 ? 'invalid' : 'queued';
  await db.query(`UPDATE matches SET status=$3,lease_token=NULL,lease_until=NULL,
    completed_at=CASE WHEN $3='invalid' THEN now() END WHERE id=$1 AND lease_token=$2 AND status='running'`,
  [job.id,job.lease_token,status]);
}

function standingsQuery(by, columns) {
  const score = by === 'rate' ? 'wins::numeric/games' : 'wins';
  return `
    WITH totals AS (
      SELECT p.nickname,t.name AS tank_name,p.id,t.id AS tank_id,count(*)::int AS games,
        count(*) FILTER(WHERE m.winner_slot=e.slot)::int AS wins
      FROM profiles p JOIN tanks t ON p.ranked_tank_id=t.id
      JOIN entries e ON e.tank_id=t.id JOIN matches m ON m.id=e.match_id
      WHERE m.season=$1 AND m.status='completed'
      GROUP BY p.id,t.id
    )
    SELECT ${columns},rank() OVER(ORDER BY ${score} DESC)::int AS rank
    FROM totals WHERE games >= ${by === 'rate' ? 10 : 1} ORDER BY ${score} DESC,wins DESC,games DESC,id`;
}

export async function leaderboard(db,by,user=null) {
  if (RANKED_MODE==='points') return pointsLeaderboard(db,user);
  const {rows:[result]}=await db.query(`
    WITH board AS (${standingsQuery(by,'id,nickname,tank_name,games,wins')} LIMIT 100)
    SELECT COALESCE((SELECT jsonb_agg(to_jsonb(b)-'id' ORDER BY b.rank,b.wins DESC,b.games DESC,b.id)
      FROM board b),'[]'::jsonb) AS rows,
      CASE WHEN $2::uuid IS NOT NULL THEN jsonb_build_object(
        'rank',(SELECT rank FROM board WHERE id=$2),
        'rating',COALESCE((SELECT value FROM ratings WHERE season=$1 AND user_id=$2),1000)) END AS standing`,
  [SEASON,user]);
  return result;
}

export async function practiceOpponent(db) {
  if (RANKED_MODE==='points') return pointsPracticeOpponent(db);
  // Use one snapshot for both the leader and the version they last played.
  const {rows:[opponent]} = await db.query(`
    WITH leader AS (${standingsQuery('wins','tank_id,tank_name')} LIMIT 1)
    SELECT leader.tank_name,s.id AS strategy_id,s.strategy,s.rule_version FROM leader
    JOIN entries e ON e.tank_id=leader.tank_id JOIN matches m ON m.id=e.match_id
    JOIN strategies s ON s.id=e.strategy_id
    WHERE m.season=$1 AND m.status='completed'
    ORDER BY m.completed_at DESC NULLS LAST,m.id DESC LIMIT 1`,[SEASON]);
  return opponent && COMPATIBLE_RULE_VERSIONS.includes(opponent.rule_version) ? opponent : null;
}
