import pg from 'pg';
import {setTimeout as delay} from 'node:timers/promises';

// Notifications only shorten idle waits. Leases, retries and queue order always
// come from SQL. Remember arrivals between checking a queue and going to sleep.
export function queueWake(signal){
  const kinds=new Set(['matches','polar_matches','frontline_matches','simulations']);
  const pending=new Set(),waits=new Map();
  let listening=false;
  function notify(name){
    if(!kinds.has(name))return;
    if(waits.has(name))waits.get(name)();
    else pending.add(name);
  }
  function wait(name){
    if(signal.aborted || pending.delete(name))return Promise.resolve();
    return new Promise(resolve=>{
      const finish=()=>{clearTimeout(timer);waits.delete(name);resolve();};
      const timer=setTimeout(finish,listening && name!=='simulations'?2000:700);
      waits.set(name,finish);
    });
  }
  signal.addEventListener('abort',()=>{for(const finish of waits.values())finish();},{once:true});
  async function listen(){
    while(!signal.aborted){
      const db=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:4000,keepAlive:true});
      let stop;
      const ended=new Promise(resolve=>{stop=resolve;});
      db.on('error',stop).once('end',stop);
      signal.addEventListener('abort',stop,{once:true});
      try{
        db.on('notification',msg=>notify(msg.payload));
        await db.connect();
        await db.query('LISTEN arena_job_ready');
        listening=true;
        for(const name of kinds)notify(name);
        await ended;
      }catch(error){
        console.error('queue_listener_retry',error.code??'unknown');
      }finally{
        listening=false;
        signal.removeEventListener('abort',stop);
        await db.end().catch(()=>{});
      }
      if(!signal.aborted)await delay(2000,null,{signal}).catch(()=>{});
    }
  }
  return {notify,wait,listen};
}
