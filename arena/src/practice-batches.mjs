import {randomInt,randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';
import {ENGINE_VERSION,SEASON} from '../public/generated/release.mjs';
import {EXAMPLE,RULE_VERSION} from './strategy-spec.mjs';
import {practiceOpponent} from './ranking.mjs';
import {simulate} from './simulation.mjs';
import {HttpError,uuid} from './validation.mjs';
import {sendReplayEnvelope} from './replay-response.mjs';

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

async function simulateBatch(players,strategies) {
  const rounds = [];
  const wins = [0,0];
  async function* replayJson() {
    yield '{"version":1,"players":'+JSON.stringify(players)+',"rounds":[';
    for (let index=0;index<BATCH_ROUNDS;index++) {
      const round = await simulate(new URL('./practice-round.mjs',import.meta.url),{strategies,seed:randomInt(1,2**32)});
      rounds.push({round:index+1,winner:round.winner,durationTicks:round.durationTicks});
      if (round.winner!==null) wins[round.winner]++;
      if (index) yield ',';
      yield JSON.stringify(round);
    }
    yield ']}';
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
    SELECT id,tank_id,strategy_id,opponent_strategy_id IS NULL AS fallback,replay
    FROM practice_batches WHERE user_id=$1 AND request_id=$2`,[userId,requestId]);
  if (!row) return null;
  if (row.tank_id!==tank || row.strategy_id!==version) throw new HttpError(409,'该练习请求已用于另一份坦克策略。');
  return {id:row.id,fallback:row.fallback,replayGzip:row.replay};
}

async function runBatch(db,userId,requestId,tank,version) {
  const existing = await savedBatch(db,userId,requestId,tank,version);
  if (existing) return existing;
  return withPracticeSlot(async () => {
    const {rows:[player]} = await db.query(`
      SELECT t.name,s.strategy,clock_timestamp()::text AS started
      FROM tanks t JOIN strategies s ON s.tank_id=t.id
      WHERE t.owner_id=$1 AND t.id=$2 AND s.id=$3 AND s.rule_version=$4`,[userId,tank,version,RULE_VERSION]);
    if (!player) throw new HttpError(404,'找不到适用于当前规则的坦克策略。');
    const opponent = await practiceOpponent(db);
    const names = [player.name,opponent?.tank_name ?? '示例对手'];
    const result = await simulateBatch(names,[player.strategy,opponent?.strategy ?? EXAMPLE]);
    const id = randomUUID();
    const inserted = await db.query(`
      INSERT INTO practice_batches
        (id,user_id,request_id,tank_id,strategy_id,tank_name,opponent_name,opponent_strategy_id,
         season,engine_version,rule_version,queued_at,rounds,winner_slot,replay)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15)
      ON CONFLICT (user_id,request_id) DO NOTHING`,
    [id,userId,requestId,tank,version,...names,opponent?.strategy_id ?? null,
      SEASON,ENGINE_VERSION,RULE_VERSION,player.started,JSON.stringify(result.rounds),result.winnerSlot,result.replayGzip]);
    // Another instance can finish the same request first. Only return the committed replay.
    if (!inserted.rowCount) return savedBatch(db,userId,requestId,tank,version);
    return {id,fallback:!opponent,replayGzip:result.replayGzip};
  });
}

export async function createPracticeBatch(db,userId,{tank,version,requestId}) {
  if (!uuid(requestId)) throw new HttpError(422,'练习请求需要有效的 requestId。');
  if (!uuid(tank) || !uuid(version)) throw new HttpError(404,'找不到该坦克策略。');
  tank=tank.toLowerCase();
  version=version.toLowerCase();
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

export function sendPracticeBatch(res,{id,fallback,replayGzip}) {
  return sendReplayEnvelope(res,{id,fallback},replayGzip);
}
