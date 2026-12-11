import {placementXp} from '../public/polar-rules.mjs';
import {UNITS} from './polar-store-account.mjs';
import {allowBattle,requireActiveAccount} from './battle-intake.mjs';
import {createHash,randomUUID,randomInt} from 'node:crypto';
import {ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_ENGINE_VERSIONS,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';
import {COMPATIBLE_RULE_VERSIONS,RULE_VERSION} from './strategy-spec.mjs';
import {getLoadout} from './garage.mjs';
import {RANKED_MODE,RANKED_ROUNDS,ACTIVE_SEASON} from './ranking-mode.mjs';
import {pointsStanding,pointsLeaderboard,pointsPracticeOpponent,settlePoints} from './points.mjs';
import {trioOpponents} from './trio-matching.mjs';
import {findSystemOpponent,systemOpponentInfo} from './system-opponents.mjs';
import {transaction} from './db.mjs';
import {HttpError,uuid} from './validation.mjs';

const rankedEngines=[ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION,...PREVIOUS_ENGINE_VERSIONS];

function rankedRequestId(user,key) {
  if(!uuid(key)) throw new HttpError(422,'排位请求编号须为 UUID。');
  // Domain-separated UUIDv8. The same client key belongs to a separate match for each player.
  const bytes=createHash('sha256').update('arena-ranked-request\0'+user+'\0'+key.toLowerCase()).digest();
  bytes[6]=(bytes[6]&15)|0x80;
  bytes[8]=(bytes[8]&63)|0x80;
  const hex=bytes.subarray(0,16).toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
const dailyPlayerChallengeLimit=360;
const dailyBotChallengeLimit=20;

async function activeUsage(client,user,botKey=null) {
  const {rows:[usage]}=await client.query(`
    SELECT count(*) FILTER (WHERE m.status IN ('queued','running'))>0 AS busy,
      count(*) FILTER (WHERE m.queued_at>=now()-interval '24 hours')::int AS daily
    FROM entries e JOIN matches m ON m.id=e.match_id
    WHERE (e.user_id=$1 OR (e.bot_key=$2 AND m.season=$3))
      AND (e.slot=0 OR m.kind='legacy') AND m.status<>'invalid'`,[user,botKey,ACTIVE_SEASON]);
  return usage;
}

async function insertRankedMatch(client,id,kind,participants,initiator=null) {
  await client.query(`
    INSERT INTO matches(id,kind,season,engine_version,rule_version,seed,ranking_mode,initiator_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,kind,ACTIVE_SEASON,ENGINE_VERSION,RULE_VERSION,randomInt(1,2**32),RANKED_MODE,initiator]);
  for (const [slot,e] of participants.entries()) {
    await client.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name,bot_key,bot_version,tank_color,bullet_color,skin,file_revision)
      SELECT $1,$2,owner.id,$4,$5,$6,$7,$8,p.tank_color,p.bullet_color,t.skin,CASE WHEN t.active_strategy_id=$5 THEN f.revision_id END FROM (VALUES ($3::uuid)) owner(id)
      LEFT JOIN profiles p ON p.id=owner.id LEFT JOIN tanks t ON t.id=$4 LEFT JOIN strategy_files f ON f.id=t.file_id`,[id,slot,e.user_id,e.tank_id,e.strategy_id,e.tank_name,e.bot_key,e.bot_version]);
  }
}

// Called inside the scheduler's transaction, after taking the same lock as player challenges.
export async function createScheduledBotMatch(client,botKey) {
  const {rows:[bot]}=await client.query(`SELECT b.bot_key,b.version_id AS bot_version,b.name AS tank_name,b.points
    FROM season_bots b JOIN arena_schedule ON arena_schedule.ranked_enabled AND NOT arena_schedule.paused
    WHERE b.season=$1 AND b.bot_key=$2`,[ACTIVE_SEASON,botKey]);
  if (!bot) return null;
  const usage=await activeUsage(client,null,botKey);
  if (usage.busy || usage.daily>=dailyBotChallengeLimit) return null;
  const opponents=await trioOpponents(client,'system:'+botKey,bot.points);
  if (!opponents) return null;
  const id=randomUUID();
  await insertRankedMatch(client,id,'challenge',[bot,...opponents]);
  return id;
}

export async function createChallenge(db, user, tank, version, key) {
  const id=key===undefined?randomUUID():rankedRequestId(user,key);
  return transaction(db, async client => {
    // Serialize match creation with settlement so ranking snapshots stay consistent.
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    if(key!==undefined) {
      const {rows:[original]}=await client.query('SELECT tank_id,strategy_id FROM entries WHERE match_id=$1 AND user_id=$2 AND slot=0',[id,user]);
      if(original) {
        if((tank && tank.toLowerCase()!==original.tank_id) || (version && version.toLowerCase()!==original.strategy_id))
          throw new HttpError(409,'该请求编号已用于另一套出战策略。');
        return {id,repeated:true};
      }
    }
    await allowBattle(client);
    await requireActiveAccount(client,user);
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
      WHERE NOT t.archived AND s.id=$1 AND t.id=$2 AND t.owner_id=$3 AND s.rule_version=ANY($4)`,[version,tank,user,COMPATIBLE_RULE_VERSIONS]);
    if (!challenger) throw new HttpError(404,'找不到适用于当前规则的策略。');
    const usage=await activeUsage(client,user);
    if (usage.busy) throw new HttpError(409,'本账号已有一场待结算的主动排位。');
    if (usage.daily>=dailyPlayerChallengeLimit)
      throw new HttpError(429,`已达到 24 小时内主动发起 ${dailyPlayerChallengeLimit} 场的排位上限。`);
    const {points}=await pointsStanding(client,user);
    const kind=points===null?'qualification':'challenge';
    const opponents=await trioOpponents(client,'player:'+user,points,kind==='qualification');
    if (!opponents) throw new HttpError(409,'暂无可组成三人排位的合格对手。');
    const participants=[challenger,...opponents];
    await insertRankedMatch(client,id,kind,participants,user);
    await client.query('UPDATE profiles SET ranked_tank_id=$1 WHERE id=$2',[tank,user]);
    return {
      id,status:'queued',kind,ranking_mode:RANKED_MODE,round_count:RANKED_ROUNDS,tank_id:tank,tank_name:challenger.tank_name,strategy_id:version,
      strategy_digest:challenger.digest,system_opponent:null,slot:0,opponent:opponents.map(e=>e.tank_name).join('、'),
      participants:participants.map((e,slot)=>({slot,name:e.tank_name,type:e.bot_key?'system':'player',systemId:e.bot_version ?? null}))
    };
  });
}

export async function leaseMatch(db) {
  return transaction(db, async client => {
    await client.query(`
      UPDATE matches SET status='invalid',completed_at=now(),opening_round=NULL,lease_token=NULL,lease_until=NULL
      WHERE engine_version=ANY($1) AND status='running' AND lease_until < now() AND attempts>=3`, [rankedEngines]);
    const {rows:[job]} = await client.query(`
      WITH pending AS (
        SELECT id FROM matches WHERE engine_version=ANY($1) AND attempts<3 AND
          (status='queued' OR (status='running' AND lease_until < now()))
        ORDER BY queued_at LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE matches m SET opening_round=NULL,status='running',attempts=m.attempts+1,lease_token=$2,
        lease_until=now()+interval '60 seconds'
      FROM pending WHERE m.id=pending.id RETURNING m.id,m.kind,m.system_opponent,m.seed,m.season,m.engine_version,m.ranking_mode,m.round_count,m.lease_token,m.attempts`,
    [rankedEngines,randomUUID()]);
    if (!job) return null;
    const {rows} = await client.query(`
      SELECT e.slot,e.user_id,e.tank_name,e.strategy_id,s.digest,s.strategy,e.bot_key,e.bot_version,e.tank_color,e.bullet_color,e.skin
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

// The 60/40/20 schedule is linear: averaging occupied places subtracts 10 per additional tie.
async function awardRankedRewards(client,match,initiator,entries,places) {
  const xpUnits=[];
  for(const entry of entries){
    const place=places[entry.slot],ties=places.filter(other=>other===place).length;
    xpUnits[entry.slot]=placementXp(place,ties,entry.user_id!==initiator)*UNITS/2;
  }
  await client.query(`WITH places AS (
      SELECT slot,match_place,count(*) OVER(PARTITION BY match_place) AS tied FROM entries WHERE match_id=$1
    ), awards AS (
      UPDATE entries e SET ranked_coins=CASE WHEN e.user_id=$2 THEN 60-20*(p.match_place-1)-10*(p.tied-1) ELSE 10 END,
        ranked_xp_units=($3::integer[])[e.slot+1]
      FROM places p WHERE e.match_id=$1 AND e.slot=p.slot AND e.user_id IS NOT NULL AND e.ranked_coins IS NULL
      RETURNING e.user_id,e.ranked_coins,e.ranked_xp_units)
    INSERT INTO polar_accounts(user_id,coin_units,xp_units) SELECT user_id,ranked_coins*$4,ranked_xp_units FROM awards ORDER BY user_id
    ON CONFLICT(user_id) DO UPDATE SET coin_units=polar_accounts.coin_units+excluded.coin_units,
      xp_units=polar_accounts.xp_units+excluded.xp_units`,[match,initiator,xpUnits,UNITS]);
}
export async function settle(db, job, result) {
  return transaction(db, async client => {
    // Challenge creation can change the designated tank. Serialize both operations so
    // the two leaderboard snapshots describe only this settlement.
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    const {rows:[match]}=await client.query(`
      SELECT season,kind,ranking_mode,mixed_points,initiator_id FROM matches WHERE id=$1 AND lease_token=$2 AND status='running'
        AND lease_until>=clock_timestamp() FOR UPDATE`,[job.id,job.lease_token]);
    if (!match) return false;
    const users=job.entries.map(entry=>entry.user_id).filter(Boolean);
    const points=match.ranking_mode!=='elo';
    const before=points ? null : await rankState(client,match.season,users);
    const changed = await client.query(`
      UPDATE matches SET status='completed',winner_slot=$3,rounds=$4::jsonb,replay=$5,
        completed_at=clock_timestamp(),opening_round=NULL,lease_token=NULL,lease_until=NULL
      WHERE id=$1 AND lease_token=$2 AND status='running' AND lease_until >= clock_timestamp()`,
    [job.id,job.lease_token,result.winner,JSON.stringify(result.summary),Buffer.from(result.replay)]);
    if (!changed.rowCount) return false;
    if (points) {
      const places=await settlePoints(client,job.id,match.season,job.entries,result,match.mixed_points,match.ranking_mode==='trio');
      if (places) await awardRankedRewards(client,job.id,match.initiator_id,job.entries,places);
    }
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
        ...(result.reports?.[0]?.[entry.slot]?{summary:result.reports.map(r=>({hits:r[entry.slot].hits,blocked:r[entry.slot].blocked,fallbackTicks:r[entry.slot].fallbackTicks}))}:{}),
        rounds:result.decisions.map((pair,i)=>({round:i+1,events:pair[entry.slot],...(result.reports?.[i]?.[entry.slot]?{analysis:result.reports[i][entry.slot]}:{})}))
      } : null;
      if (review) await client.query('UPDATE entries SET decision_review=$3 WHERE match_id=$1 AND user_id=$2',[job.id,user,review]);
    }
    return true;
  });
}

export async function failMatch(db, job) {
  const status = job.attempts >= 3 ? 'invalid' : 'queued';
  await db.query(`UPDATE matches SET status=$3,opening_round=NULL,lease_token=NULL,lease_until=NULL,
    completed_at=CASE WHEN $3='invalid' THEN now() END WHERE id=$1 AND lease_token=$2 AND status='running'`,
  [job.id,job.lease_token,status]);
}

function standingsQuery(by, columns) {
  const score = by === 'rate' ? 'wins::numeric/games' : 'wins';
  return `
    WITH totals AS (
      SELECT p.nickname,t.name AS tank_name,p.id,t.id AS tank_id,count(*)::int AS games,
        count(*) FILTER(WHERE m.winner_slot=e.slot)::int AS wins
      FROM profiles p LEFT JOIN archived_ranked_tanks a ON a.season=$1 AND a.user_id=p.id
      JOIN tanks t ON t.id=CASE WHEN a.user_id IS NULL THEN p.ranked_tank_id ELSE a.tank_id END
      JOIN entries e ON e.tank_id=t.id JOIN matches m ON m.id=e.match_id
      WHERE m.season=$1 AND m.status='completed'
      GROUP BY p.id,t.id
    )
    SELECT ${columns},rank() OVER(ORDER BY ${score} DESC)::int AS rank
    FROM totals WHERE games >= ${by === 'rate' ? 10 : 1} ORDER BY ${score} DESC,wins DESC,games DESC,id`;
}

export async function leaderboard(db,by,user=null,season=ACTIVE_SEASON) {
  if(season===ACTIVE_SEASON){
    return {season,activeSeason:season,rankingMode:RANKED_MODE,rankedRounds:RANKED_ROUNDS,...await pointsLeaderboard(db,user,season)};
  }
  const {rows:seasons}=await db.query(`SELECT season,mode FROM (
    SELECT DISTINCT season,ranking_mode AS mode FROM matches
    UNION SELECT DISTINCT season,CASE WHEN season=$1 OR season LIKE 'trio-%' THEN 'trio' ELSE 'points' END FROM season_bots
  ) all_seasons ORDER BY season`,[ACTIVE_SEASON]);
  const mode=seasons.find(row=>row.season===season)?.mode;
  if (!mode) throw new HttpError(404,'找不到该赛季。');
  const info={season,rankingMode:mode,rankedRounds:mode==='points'?5:3,seasons,activeSeason:ACTIVE_SEASON};
  if (mode!=='elo') return {...info,...await pointsLeaderboard(db,user,season)};
  const {rows:[result]}=await db.query(`
    WITH board AS (${standingsQuery(by,'id,nickname,tank_name,games,wins')} LIMIT 100)
    SELECT COALESCE((SELECT jsonb_agg(to_jsonb(b)-'id' ORDER BY b.rank,b.wins DESC,b.games DESC,b.id)
      FROM board b),'[]'::jsonb) AS rows,
      CASE WHEN $2::uuid IS NOT NULL THEN jsonb_build_object(
        'rank',(SELECT rank FROM board WHERE id=$2),
        'rating',COALESCE((SELECT value FROM ratings WHERE season=$1 AND user_id=$2),1000)) END AS standing`,
  [season,user]);
  return {...info,...result};
}

export const practiceOpponent=pointsPracticeOpponent;
