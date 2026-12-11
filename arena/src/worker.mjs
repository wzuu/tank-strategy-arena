import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {pool} from './db.mjs';
import {leaseMatch,settle,failMatch,createScheduledBotMatch} from './ranking.mjs';
import {runBotSchedule} from './bot-schedule.mjs';
import {simulate} from './simulation.mjs';
import {runSimulationQueue} from './simulation-queue.mjs';
import {runFrontlineQueue} from './frontline-store-queue.mjs';
import {runPolarQueue} from './polar-queue.mjs';

export function simulateJob(job,onOpening) {
  return simulate(new URL('./run-match.mjs',import.meta.url),{entries:job.entries,seed:job.seed,engine_version:job.engine_version,round_count:job.round_count,preview:Boolean(onOpening)},onOpening);
}
async function run() {
  const stop=new AbortController();
  process.once('SIGTERM',()=>stop.abort());
  process.once('SIGINT',()=>stop.abort());
  let cleaned = 0;
  const frontline=runFrontlineQueue(pool,stop.signal);
  const polar=runPolarQueue(pool,stop.signal);
  const simulations=runSimulationQueue(pool,()=>stop.signal.aborted);
  const botSchedule=runBotSchedule(pool,stop.signal,createScheduledBotMatch);
  while (!stop.signal.aborted) {
    try {
      if (Date.now() - cleaned >= 600_000) {
        for (const table of ['sessions','login_attempts','limits']) await pool.query(`DELETE FROM ${table} WHERE expires_at < now()`);
        await pool.query("UPDATE simulation_debug_cache SET trace=''::bytea WHERE expires_at<clock_timestamp() AND octet_length(trace)>0");
        await pool.query("DELETE FROM simulation_debug_cache WHERE expires_at<clock_timestamp() AND trace IS NULL");
        cleaned = Date.now();
      }
      const job = await leaseMatch(pool);
      if (!job) {
        await delay(700);
        continue;
      }
      const started = Date.now();
      try {
        const result = await simulateJob(job,opening=>pool.query(
          "UPDATE matches SET opening_round=$3 WHERE id=$1 AND lease_token=$2 AND status='running' AND lease_until>=clock_timestamp()",
          [job.id,job.lease_token,Buffer.from(opening)]));
        const settled = await settle(pool,job,result);
        console.log(JSON.stringify({event:settled ? 'match_completed' : 'lease_expired',match:job.id,ms:Date.now()-started}));
      } catch {
        await failMatch(pool,job);
        console.error(JSON.stringify({event:'match_failed',match:job.id,attempt:job.attempts}));
      }
    } catch (error) {
      console.error('worker_database_error',error.code ?? 'unknown');
      await delay(2000);
    }
  }
  await Promise.all([simulations,botSchedule,polar,frontline]);
  await pool.end();
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
