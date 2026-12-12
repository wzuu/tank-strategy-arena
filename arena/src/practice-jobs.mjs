import {randomInt,randomUUID} from 'node:crypto';
import {ENGINE_VERSION} from '../public/generated/release.mjs';
import {trioResult} from '../public/trio-score.mjs';
import {ACTIVE_SEASON as SEASON} from './ranking-mode.mjs';
import {COMPATIBLE_RULE_VERSIONS,RULE_VERSION} from './strategy-spec.mjs';
import {allowBattle,requireActiveAccount} from './battle-intake.mjs';
import {practiceOpponents} from './training-opponents.mjs';
import {getLoadout} from './garage.mjs';
import {practiceColors} from './player-colors.mjs';
import {HttpError} from './validation.mjs';
import {transaction} from './db.mjs';

const lostLease=()=>new HttpError(503,'练习正在恢复，请稍后用原请求重试。');
const lockRequest=(client,user,requestId)=>client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,28))',[user+'/'+requestId]);
function checkTank(row,tank,version){
  if(tank && (row.tank_id!==tank || row.strategy_id!==version))throw new HttpError(409,'该练习请求已用于另一份坦克策略。');
}

export async function savedBatch(db,user,requestId,tank,version){
  const {rows:[row]}=await db.query(`SELECT id,tank_id,strategy_id,
    COALESCE(fallback_flags,(opponent_strategy_id IS NULL AND opponent_bot_version IS NULL)) AS fallback,
    replay AS "replayGzip" FROM practice_batches WHERE user_id=$1 AND request_id=$2`,[user,requestId]);
  if(row)checkTank(row,tank,version);
  return row;
}

export function acquirePractice(db,user,requestId,tank,version){
  return transaction(db,async client=>{
    await lockRequest(client,user,requestId);
    const completed=await savedBatch(client,user,requestId,tank,version);
    if(completed)return {completed};
    const {rows:[pending]}=await client.query(
      'SELECT * FROM practice_jobs WHERE user_id=$1 AND request_id=$2 FOR UPDATE',[user,requestId]);
    if(pending){
      checkTank(pending,tank,version);
      if(pending.engine_version!==ENGINE_VERSION || pending.rule_version!==RULE_VERSION)
        throw new HttpError(409,'该练习需要原版本引擎，暂时无法继续。');
      // A retry can reclaim failed work immediately, but must not displace a live runner.
      const {rows:[job]}=await client.query(`UPDATE practice_jobs SET lease_token=$2,
        lease_until=clock_timestamp()+interval '1 minute',attempts=LEAST(attempts+1,3)
        WHERE id=$1 AND (lease_token IS NULL OR lease_until<=clock_timestamp()) RETURNING *`,[pending.id,randomUUID()]);
      return {job};
    }
    await allowBattle(client);
    await requireActiveAccount(client,user);
    if(!tank){
      const loadout=await getLoadout(client,user,true);
      if(!loadout.version)throw new HttpError(409,'请先在工作台提交出战策略。');
      tank=loadout.tank.id;
      version=loadout.version.id;
    }
    const pin=id=>client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,27))',[id]);
    await pin(version);
    const {rows:[player]}=await client.query(`
      SELECT t.name,CASE WHEN t.active_strategy_id=s.id THEN (SELECT revision_id FROM strategy_files WHERE id=t.file_id) END AS file_revision,s.strategy,s.digest
      FROM tanks t JOIN strategies s ON s.tank_id=t.id
      WHERE NOT t.archived AND t.owner_id=$1 AND t.id=$2 AND s.id=$3 AND s.rule_version=ANY($4)`,[user,tank,version,COMPATIBLE_RULE_VERSIONS]);
    if(!player)throw new HttpError(404,'找不到适用于当前规则的坦克策略。');
    const {opponents,fallback}=await practiceOpponents(client,user);
    for(const other of opponents)if(other.strategy_id)await pin(other.strategy_id);
    const [first,second]=opponents.map(o=>o.strategy_id??null);
    const input={
      players:[player.name,...opponents.map(o=>o.tank_name)],
      colors:await practiceColors(client,user,first,second,tank),
      strategies:[player.strategy,...opponents.map(o=>o.strategy)],
      bots:opponents.map(o=>o.bot_version??null),digest:player.digest,fallback,
      plan:Array.from({length:10},(_,i)=>({seed:randomInt(1,2**32),spawnOrder:[0,1,2].map(slot=>(slot+i)%3)}))
    };
    const {rows:[job]}=await client.query(`INSERT INTO practice_jobs
      (id,user_id,request_id,tank_id,strategy_id,opponent_strategy_id,second_opponent_strategy_id,
       file_revision,season,engine_version,rule_version,input_snapshot,lease_token)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [randomUUID(),user,requestId,tank,version,first,second,player.file_revision,SEASON,ENGINE_VERSION,RULE_VERSION,input,randomUUID()]);
    return {job};
  });
}

export async function recoverPractice(db){
  const {rows:[job]}=await db.query(`UPDATE practice_jobs SET lease_token=$1,
    lease_until=clock_timestamp()+interval '1 minute',attempts=attempts+1
    WHERE id=(SELECT id FROM practice_jobs WHERE attempts<3 AND lease_until<=clock_timestamp()
      AND engine_version=$2 AND rule_version=$3 ORDER BY lease_until,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
    [randomUUID(),ENGINE_VERSION,RULE_VERSION]);
  return job;
}

export function releasePractice(db,job){
  return db.query(`UPDATE practice_jobs SET lease_token=NULL,lease_until=clock_timestamp()+attempts*interval '30 seconds'
    WHERE id=$1 AND lease_token=$2`,[job.id,job.lease_token]);
}

export async function readPracticeRound(db,job,index){
  // A slow viewer can spend longer than a lease replaying the saved prefix.
  // Fetch just one checkpoint and renew before each write to the viewer.
  const {rows:[row]}=await db.query(`UPDATE practice_jobs j SET lease_until=clock_timestamp()+interval '1 minute'
    FROM practice_rounds r WHERE j.id=$1 AND j.lease_token=$2 AND r.job_id=j.id AND r.round=$3
    RETURNING r.payload`,[job.id,job.lease_token,index+1]);
  if(!row)throw lostLease();
  return row.payload;
}

export async function commitPracticeRound(db,job,index,payload){
  // One statement advances the cursor and publishes its checkpoint or does neither.
  const {rowCount}=await db.query(`WITH accepted AS (
      UPDATE practice_jobs SET done=done+1,attempts=1,lease_until=clock_timestamp()+interval '1 minute'
      WHERE id=$1 AND lease_token=$2 AND done=$3 RETURNING id,done)
    INSERT INTO practice_rounds(job_id,round,payload) SELECT id,done,$4 FROM accepted`,[job.id,job.lease_token,index,payload]);
  if(!rowCount)throw lostLease();
}

export function finishPractice(db,job,rounds,replayGzip){
  const {players,bots,fallback}=job.input_snapshot;
  const final=trioResult(rounds);
  const participants=players.map((name,slot)=>({slot,name,place:final.places[slot],score:final.scores[slot]}));
  return transaction(db,async client=>{
    await lockRequest(client,job.user_id,job.request_id);
    // Transfer all version references and remove the now redundant checkpoints atomically.
    const {rowCount}=await client.query(`WITH finished AS (
        DELETE FROM practice_jobs WHERE id=$1 AND lease_token=$2 AND done=10 RETURNING *)
      INSERT INTO practice_batches
        (id,user_id,request_id,tank_id,strategy_id,tank_name,opponent_name,opponent_strategy_id,
         season,engine_version,rule_version,queued_at,rounds,winner_slot,replay,opponent_bot_version,
         second_opponent_strategy_id,participants,fallback_flags,file_revision,input_snapshot)
      SELECT id,user_id,request_id,tank_id,strategy_id,$3,$4,opponent_strategy_id,season,engine_version,rule_version,
        queued_at,$5::jsonb,$6,$7,$8,second_opponent_strategy_id,$9::jsonb,$10,file_revision,input_snapshot FROM finished`,
      [job.id,job.lease_token,players[0],players.slice(1).join('、'),JSON.stringify(rounds),final.winner,
       replayGzip,bots[0],JSON.stringify(participants),fallback]);
    if(!rowCount)throw lostLease();
    return {id:job.id,tank_id:job.tank_id,strategy_id:job.strategy_id,fallback,replayGzip};
  });
}
