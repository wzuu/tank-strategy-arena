import {practiceOpponents} from './training-opponents.mjs';
import {allowBattle,requireActiveAccount} from './battle-intake.mjs';
import {trioResult} from '../public/trio-score.mjs';
import {randomInt,randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {createGzip,constants as zlib} from 'node:zlib';
import {ENGINE_VERSION} from '../public/generated/release.mjs';
import {ACTIVE_SEASON as SEASON} from './ranking-mode.mjs';
import {COMPATIBLE_RULE_VERSIONS,LEGACY_EXAMPLE,RULE_VERSION} from './strategy-spec.mjs';
import {getLoadout} from './garage.mjs';
import {practiceOpponent} from './ranking.mjs';
import {simulate} from './simulation.mjs';
import {HttpError,uuid} from './validation.mjs';
import {sendReplayEnvelope} from './replay-response.mjs';
import {practiceColors} from './player-colors.mjs';
import {transaction} from './db.mjs';

const BATCH_ROUNDS = 10;
const MAX_REPLAY_BYTES = 40*1024*1024;
const inFlight = new Map();
let activePractices = 0;

export async function withPracticeSlot(operation) {
  if (activePractices>=2) throw new HttpError(503,'练习场正忙，请稍后重试。');
  activePractices++;
  try { return await operation(); }
  finally { activePractices--; }
}

async function simulateBatch(players,strategies,strategyId,digest,colors,publish) {
  const review={slot:0,strategyId,digest,rounds:[]};
  const rounds = [];

  async function* replayJson() {
    yield '{"version":2,"players":'+JSON.stringify(players)+',"colors":'+JSON.stringify(colors)+',"rounds":[';
    for (let index=0;index<BATCH_ROUNDS;index++) {
      const round = await simulate(new URL('./practice-round.mjs',import.meta.url),{strategies,seed:randomInt(1,2**32),spawnOrder:[0,1,2].map(slot=>(slot+index)%3)});
      review.rounds.push({round:index+1,events:round.decisions[0]});
      delete round.decisions;
      rounds.push({round:index+1,winner:round.winner,places:round.places,scores:round.scores,scoringVersion:round.scoringVersion,honor:round.honor,spawnOrder:round.spawnOrder,durationTicks:round.durationTicks,outcome:round.outcome});
      await publish?.({index,total:BATCH_ROUNDS,players,colors,round});
      if (index) yield ',';
      yield JSON.stringify(round);
    }
    yield '],"review":'+JSON.stringify(review)+'}';
  }

  const chunks = [];
  let size = 0;
  await pipeline(replayJson(),createGzip(),async compressed => {
    for await (const chunk of compressed) {
      size+=chunk.length;
      if (size>MAX_REPLAY_BYTES) throw new HttpError(503,'练习回放过大，无法保存。');
      chunks.push(chunk);
    }
  });
  return {rounds,winnerSlot:trioResult(rounds).winner,replayGzip:Buffer.concat(chunks,size)};
}

async function savedBatch(db,userId,requestId,tank,version) {
  const {rows:[row]} = await db.query(`
    SELECT id,tank_id,strategy_id,COALESCE(fallback_flags,(opponent_strategy_id IS NULL AND opponent_bot_version IS NULL)) AS fallback,replay
    FROM practice_batches WHERE user_id=$1 AND request_id=$2`,[userId,requestId]);
  if (!row) return null;
  if (tank && (row.tank_id!==tank || row.strategy_id!==version)) throw new HttpError(409,'该练习请求已用于另一份坦克策略。');
  return {id:row.id,tank_id:row.tank_id,strategy_id:row.strategy_id,fallback:row.fallback,replayGzip:row.replay};
}

async function runBatch(db,userId,requestId,tank,version,publish) {
  const existing = await savedBatch(db,userId,requestId,tank,version);
  if (existing) return existing;
  const requestedTank=tank,requestedVersion=version;
  return withPracticeSlot(()=>transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,28))',[userId+'/'+requestId]);
    const committed=await savedBatch(client,userId,requestId,tank,version);
    if(committed)return committed;
    await allowBattle(client,{inline:true});
    await requireActiveAccount(client,userId);
    if (!tank) {
      const loadout=await getLoadout(client,userId,true);
      if (!loadout.version) throw new HttpError(409,'请先在工作台提交出战策略。');
      tank=loadout.tank.id;
      version=loadout.version.id;
    }
    // An old unplayed version may fall outside the five-version window while
    // the simulation runs. Keep it until the practice row acquires its own FK.
    await client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,27))',[version]);
    const {rows:[player]} = await client.query(`
      SELECT t.name,CASE WHEN t.active_strategy_id=s.id THEN (SELECT revision_id FROM strategy_files WHERE id=t.file_id) END AS file_revision,s.strategy,s.digest,clock_timestamp()::text AS started
      FROM tanks t JOIN strategies s ON s.tank_id=t.id
      WHERE NOT t.archived AND t.owner_id=$1 AND t.id=$2 AND s.id=$3 AND s.rule_version=ANY($4)`,[userId,tank,version,COMPATIBLE_RULE_VERSIONS]);
    if (!player) throw new HttpError(404,'找不到适用于当前规则的坦克策略。');
    const {opponents,fallback}=await practiceOpponents(client,userId);
    for(const other of opponents) if(other.strategy_id) await client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,27))',[other.strategy_id]);
    const opponent=opponents[0];
    const names = [player.name,...opponents.map(o=>o.tank_name)];
    const colors=await practiceColors(client,userId,opponent.strategy_id,opponents[1].strategy_id ?? null,tank);
    const result = await simulateBatch(names,[player.strategy,...opponents.map(o=>o.strategy)],version,player.digest,colors,publish);
    const id = randomUUID();
    const final=trioResult(result.rounds);
    const participants=names.map((name,slot)=>({slot,name,place:final.places[slot],score:final.scores[slot]}));
    const inserted = await client.query(`
      INSERT INTO practice_batches
        (id,user_id,request_id,tank_id,strategy_id,tank_name,opponent_name,opponent_strategy_id,
         season,engine_version,rule_version,queued_at,rounds,winner_slot,replay,opponent_bot_version,second_opponent_strategy_id,participants,fallback_flags,file_revision)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18::jsonb,$19,$20)
      ON CONFLICT (user_id,request_id) DO NOTHING`,
    [id,userId,requestId,tank,version,names[0],names.slice(1).join('、'),opponent?.strategy_id ?? null,
      SEASON,ENGINE_VERSION,RULE_VERSION,player.started,JSON.stringify(result.rounds),result.winnerSlot,result.replayGzip,opponent?.bot_version,opponents[1].strategy_id,JSON.stringify(participants),fallback,player.file_revision]);
    // Another instance can finish the same request first. Only return the committed replay.
    if (!inserted.rowCount) return savedBatch(client,userId,requestId,requestedTank,requestedVersion);
    return {id,tank_id:tank,strategy_id:version,fallback,replayGzip:result.replayGzip};
  }));
}

export async function createPracticeBatch(db,userId,{tank,version,requestId},publish) {
  if (!uuid(requestId)) throw new HttpError(422,'练习请求需要有效的 requestId。');
  if (tank!==undefined || version!==undefined) {
    if (!uuid(tank) || !uuid(version)) throw new HttpError(404,'找不到该坦克策略。');
    tank=tank.toLowerCase();
    version=version.toLowerCase();
  }
  requestId=requestId.toLowerCase();
  const key=userId+'/'+requestId;
  const pending=inFlight.get(key);
  if (pending) {
    if (tank!==pending.tank || version!==pending.version) throw new HttpError(409,'该练习请求已用于另一份坦克策略。');
    return pending.work;
  }
  const work=runBatch(db,userId,requestId,tank,version,publish);
  inFlight.set(key,{tank,version,work});
  try { return await work; }
  finally { inFlight.delete(key); }
}

export function sendPracticeBatch(res,{id,tank_id,strategy_id,fallback,replayGzip}) {
  return sendReplayEnvelope(res,{id,tank_id,strategy_id,fallback},replayGzip);
}

export async function streamPracticeBatch(res,db,user,body,gzip){
  let output;
  // Keep the batch running to completion even if its viewer leaves.
  const publish=async record=>{
    if(res.destroyed)return;
    if(!output){
      res.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'private, no-store','X-Accel-Buffering':'no',
        ...(gzip?{'Content-Encoding':'gzip'}:{})});
      output=gzip?createGzip({flush:zlib.Z_SYNC_FLUSH}):res;
      if(gzip){
        res.once('close',()=>output.destroy());
        output.once('error',()=>res.destroy());
        output.pipe(res);
      }
    }
    if(output.write(JSON.stringify(record)+'\n'))return;
    await new Promise(resolve=>{
      const timeout=setTimeout(()=>res.destroy(),10000);
      const finish=()=>{clearTimeout(timeout);output.off('drain',finish);res.off('close',finish);resolve();};
      output.once('drain',finish);res.once('close',finish);
    });
  };
  try{
    const result=await createPracticeBatch(db,user,body,publish);
    if(res.destroyed)return;
    if(!res.headersSent)return sendPracticeBatch(res,result);
    output.end(JSON.stringify({complete:true,id:result.id})+'\n');
  }catch(error){
    if(!res.headersSent)throw error;
    if(!res.destroyed)output.end(JSON.stringify({error:'本场练习未能保存，请重试。'})+'\n');
  }
}
