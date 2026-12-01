import {randomInt,randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';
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

async function simulateBatch(players,strategies,strategyId,digest,colors) {
  const review={slot:0,strategyId,digest,rounds:[]};
  const rounds = [];
  const wins = [0,0];
  async function* replayJson() {
    yield '{"version":1,"players":'+JSON.stringify(players)+',"colors":'+JSON.stringify(colors)+',"rounds":[';
    for (let index=0;index<BATCH_ROUNDS;index++) {
      const round = await simulate(new URL('./practice-round.mjs',import.meta.url),{strategies,seed:randomInt(1,2**32)});
      review.rounds.push({round:index+1,events:round.decisions[0]});
      delete round.decisions;
      rounds.push({round:index+1,winner:round.winner,durationTicks:round.durationTicks,outcome:round.outcome});
      if (round.winner!==null) wins[round.winner]++;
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
  return {rounds,winnerSlot:wins[0]===wins[1] ? null : wins[0]>wins[1] ? 0 : 1,replayGzip:Buffer.concat(chunks,size)};
}

async function savedBatch(db,userId,requestId,tank,version) {
  const {rows:[row]} = await db.query(`
    SELECT id,tank_id,strategy_id,(opponent_strategy_id IS NULL AND opponent_bot_version IS NULL) AS fallback,replay
    FROM practice_batches WHERE user_id=$1 AND request_id=$2`,[userId,requestId]);
  if (!row) return null;
  if (tank && (row.tank_id!==tank || row.strategy_id!==version)) throw new HttpError(409,'该练习请求已用于另一份坦克策略。');
  return {id:row.id,tank_id:row.tank_id,strategy_id:row.strategy_id,fallback:row.fallback,replayGzip:row.replay};
}

async function runBatch(db,userId,requestId,tank,version) {
  const existing = await savedBatch(db,userId,requestId,tank,version);
  if (existing) return existing;
  const requestedTank=tank,requestedVersion=version;
  return withPracticeSlot(()=>transaction(db,async client=>{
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
      SELECT t.name,s.strategy,s.digest,clock_timestamp()::text AS started
      FROM tanks t JOIN strategies s ON s.tank_id=t.id
      WHERE t.owner_id=$1 AND t.id=$2 AND s.id=$3 AND s.rule_version=ANY($4)`,[userId,tank,version,COMPATIBLE_RULE_VERSIONS]);
    if (!player) throw new HttpError(404,'找不到适用于当前规则的坦克策略。');
    const opponent = await practiceOpponent(client);
    const names = [player.name,opponent?.tank_name ?? '示例对手'];
    const colors=await practiceColors(client,userId,opponent?.strategy_id);
    const result = await simulateBatch(names,[player.strategy,opponent?.strategy ?? LEGACY_EXAMPLE],version,player.digest,colors);
    const id = randomUUID();
    const inserted = await client.query(`
      INSERT INTO practice_batches
        (id,user_id,request_id,tank_id,strategy_id,tank_name,opponent_name,opponent_strategy_id,
         season,engine_version,rule_version,queued_at,rounds,winner_slot,replay,opponent_bot_version)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16)
      ON CONFLICT (user_id,request_id) DO NOTHING`,
    [id,userId,requestId,tank,version,...names,opponent?.strategy_id ?? null,
      SEASON,ENGINE_VERSION,RULE_VERSION,player.started,JSON.stringify(result.rounds),result.winnerSlot,result.replayGzip,opponent?.bot_version]);
    // Another instance can finish the same request first. Only return the committed replay.
    if (!inserted.rowCount) return savedBatch(client,userId,requestId,requestedTank,requestedVersion);
    return {id,tank_id:tank,strategy_id:version,fallback:!opponent,replayGzip:result.replayGzip};
  }));
}

export async function createPracticeBatch(db,userId,{tank,version,requestId}) {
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
  const work=runBatch(db,userId,requestId,tank,version);
  inFlight.set(key,{tank,version,work});
  try { return await work; }
  finally { inFlight.delete(key); }
}

export function sendPracticeBatch(res,{id,tank_id,strategy_id,fallback,replayGzip}) {
  return sendReplayEnvelope(res,{id,tank_id,strategy_id,fallback},replayGzip);
}
