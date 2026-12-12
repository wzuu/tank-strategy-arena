import {setTimeout as delay} from 'node:timers/promises';
import {ENGINE_VERSION,PREVIOUS_ENGINE_VERSIONS,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';
import {simulate} from './simulation.mjs';

// A session lock caps simulations across all worker processes. It disappears on process loss.
// The ranked consumer uses another connection and can take a ranked match while a trial round runs.
export async function processSimulationRound(db) {
  const client=await db.connect();
  let locked=false,discard=false;
  try {
    ({rows:[{locked}]}=await client.query("SELECT set_config('application_name',$1,false),pg_try_advisory_lock(812038) AS locked",
      ['arena-trial:'+ENGINE_VERSION]));
    if (!locked) return false;
    const {rows:[job]}=await client.query(`
      WITH retired AS (
        UPDATE simulations s SET status='failed',completed_at=clock_timestamp()
        WHERE s.status IN ('queued','running') AND s.engine_version<>ALL($1) AND s.activity_at<now()-interval '15 minutes'
          AND NOT EXISTS (SELECT 1 FROM pg_stat_activity w WHERE w.datname=current_database()
            AND w.application_name='arena-trial:'||s.engine_version)
      )
      SELECT id,sweep_id,engine_version,candidate,opponent_strategy,plan,jsonb_array_length(summaries) AS done,attempts FROM simulations
      WHERE status IN ('queued','running') AND engine_version=ANY($1)
        AND NOT EXISTS(SELECT 1 FROM matches WHERE engine_version=ANY($2) AND status IN ('queued','running'))
        -- Yield to new live jobs, but a stream of arrivals or a long overtime
        -- cannot keep an otherwise eligible trial from making progress.
        AND (activity_at < now()-interval '10 seconds' OR (
          NOT EXISTS(SELECT 1 FROM polar_matches WHERE status IN ('queued','running') AND mode='polar')
          AND NOT EXISTS(SELECT 1 FROM frontline_matches WHERE status IN ('queued','running') AND mode='frontline' AND segment=0)))
      ORDER BY queued_at,id LIMIT 1`,[[ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION],[ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION,...PREVIOUS_ENGINE_VERSIONS]]);
    if (!job) return false;
    let peer;
    if(job.sweep_id){
      ({rows:[peer]}=await client.query(`SELECT id,sweep_id,engine_version,candidate,opponent_strategy,plan,jsonb_array_length(summaries) AS done,attempts
        FROM simulations WHERE sweep_id=$1 AND id<>$2 AND status IN ('queued','running')
        ORDER BY jsonb_array_length(summaries),id LIMIT 1`,[job.sweep_id,job.id]));
    }
    if(!peer)return await runOne(client,job);
    const other=await db.connect();
    try{
      const results=await Promise.allSettled([runOne(client,job),runOne(other,peer)]);
      for(const result of results)if(result.status==='rejected')throw result.reason;
    }finally{other.release();}
    return true;
  } finally {
    try { if (locked) await client.query('SELECT pg_advisory_unlock(812038)'); }
    catch { discard=true; }
    client.release(discard);
  }
}

async function runOne(client,job){
  if (job.attempts>=3) {
    await client.query("UPDATE simulations SET status='failed',completed_at=clock_timestamp() WHERE id=$1",[job.id]);
    return true;
  }
  await client.query("UPDATE simulations SET status='running',attempts=attempts+1,activity_at=clock_timestamp() WHERE id=$1",[job.id]);
  const {seed,swapSpawns,spawnOrder}=job.plan[job.done];
  const round=job.done+1;
  const {replay,events,analysis,evidence,execution,winner,places,scores,scoringVersion,honor,durationTicks,outcome}=await simulate(new URL('./simulation-round.mjs',import.meta.url),{
    candidate:job.candidate,opponent:job.opponent_strategy,seed,swapSpawns,spawnOrder,engineVersion:job.engine_version
  });
  const summary={round,seed,...(job.sweep_id?{execution}:{}),...(evidence?{evidence}:{}),...(spawnOrder?{spawnOrder,places,scores,scoringVersion,honor}:{swapSpawns}),winner,durationTicks,outcome};
  // The public frames, candidate-only events and progress become visible together.
  // After an interruption only the unfinished round is retried with its original seed.
  await client.query('BEGIN');
  try {
    await client.query('INSERT INTO simulation_rounds(simulation_id,round,replay,events) VALUES($1,$2,$3,$4)',
    [job.id,round,Buffer.from(replay),JSON.stringify(analysis?{events,analysis}:events)]);
    await client.query(`UPDATE simulations SET summaries=summaries || $2::jsonb,attempts=0,activity_at=clock_timestamp(),
    status=CASE WHEN $3 THEN 'completed' ELSE 'running' END,
    completed_at=CASE WHEN $3 THEN clock_timestamp() END WHERE id=$1`,
    [job.id,JSON.stringify([summary]),round===job.plan.length]);
    await client.query('COMMIT');
  } catch(error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return true;
}

export async function runSimulationQueue(db,stopping,wait=()=>delay(800)) {
  while (!stopping()) {
    try {
      if (await processSimulationRound(db)) continue;
    } catch {
      console.error('simulation_round_failed');
    }
    await wait('simulations');
  }
}
