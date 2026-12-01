import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {pool} from './db.mjs';
import {leaseMatch,settle,failMatch} from './ranking.mjs';
import {simulate} from './simulation.mjs';
import {runSimulationQueue} from './simulation-queue.mjs';

export function simulateJob(job) {
  return simulate(new URL('./run-match.mjs',import.meta.url),{entries:job.entries,seed:job.seed,engine_version:job.engine_version,round_count:job.round_count});
}
async function run() {
  let stopping = false;
  process.once('SIGTERM', () => { stopping = true; });
  process.once('SIGINT', () => { stopping = true; });
  let cleaned = 0;
  const simulations=runSimulationQueue(pool,()=>stopping);
  while (!stopping) {
    try {
      if (Date.now() - cleaned >= 600_000) {
        for (const table of ['sessions','login_attempts','limits']) await pool.query(`DELETE FROM ${table} WHERE expires_at < now()`);
        cleaned = Date.now();
      }
      const job = await leaseMatch(pool);
      if (!job) {
        await delay(700);
        continue;
      }
      const started = Date.now();
      try {
        const result = await simulateJob(job);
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
  await simulations;
  await pool.end();
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
