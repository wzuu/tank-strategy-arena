import {Worker} from 'node:worker_threads';
import {setTimeout as delay} from 'node:timers/promises';
import {pool} from './db.mjs';
import {matchWaiting,leaseMatch,settle,failMatch} from './ranking.mjs';

export function simulateJob(job) {
  return new Promise((resolve,reject) => {
    const task = new Worker(new URL('./run-match.mjs',import.meta.url), {
      workerData: {entries:job.entries,seed:job.seed}, env:{},
      resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:24,stackSizeMb:4}
    });
    const timer = setTimeout(() => {
      task.terminate();
      reject(new Error('Match timed out'));
    },30_000);
    task.once('message', value => { clearTimeout(timer); resolve(value); });
    task.once('error', error => { clearTimeout(timer); reject(error); });
    task.once('exit', code => { clearTimeout(timer); reject(new Error('Simulator exited ' + code)); });
  });
}
async function run() {
  let stopping = false;
  process.once('SIGTERM', () => { stopping = true; });
  process.once('SIGINT', () => { stopping = true; });
  let cleaned = 0;
  while (!stopping) {
    try {
      if (Date.now() - cleaned >= 600_000) {
        for (const table of ['sessions','login_attempts','limits']) await pool.query(`DELETE FROM ${table} WHERE expires_at < now()`);
        cleaned = Date.now();
      }
      await matchWaiting(pool);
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
  await pool.end();
}
if (process.argv[1] && import.meta.url === new URL(process.argv[1],'file:').href) await run();
