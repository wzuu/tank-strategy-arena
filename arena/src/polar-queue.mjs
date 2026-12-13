import {setTimeout as delay} from 'node:timers/promises';
import {leasePolarMatch,settlePolarMatch,failPolarMatch} from './polar-store.mjs';
import {simulate} from './simulation.mjs';

export async function runPolarQueue(db,signal,wait=()=>delay(700)){
  while(!signal.aborted){
    try{
      const job=await leasePolarMatch(db);
      if(!job){await wait('polar_matches');continue;}
      const started=Date.now();
      try{
        const result=await simulate(new URL('./polar-run.mjs',import.meta.url),{seed:job.seed,participants:job.participants,ruleVersion:job.ruleVersion});
        const simulated=Date.now();
        const settled=await settlePolarMatch(db,job,result);
        console.log(JSON.stringify({event:'polar_finished',settled,simulationMs:simulated-started,settlementMs:Date.now()-simulated}));
      }catch(error){
        console.error('polar_match_failed',job.id,error.name);
        await failPolarMatch(db,job);
      }
    }catch(error){
      console.error('polar_worker_error',error.code??'unknown');
      await delay(2000);
    }
  }
}
