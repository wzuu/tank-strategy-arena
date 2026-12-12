import {pipeline} from 'node:stream/promises';
import {createGzip,constants as zlib,gzip,gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {serialRunner} from './simulation.mjs';
import {HttpError,uuid} from './validation.mjs';
import {sendReplayEnvelope} from './replay-response.mjs';
import {savedBatch,acquirePractice,readPracticeRound,commitPracticeRound,finishPractice,recoverPractice,releasePractice} from './practice-jobs.mjs';

const compress=promisify(gzip),decompress=promisify(gunzip);
const practiceRound=new URL('./practice-round.mjs',import.meta.url);
const MAX_REPLAY_BYTES = 40*1024*1024;
const inFlight = new Map();
let activePractices = 0;

export async function withPracticeSlot(operation) {
  if (activePractices>=2) throw new HttpError(503,'练习场正忙，请稍后重试。');
  activePractices++;
  try { return await operation(); }
  finally { activePractices--; }
}

async function simulateBatch(db,job,publish){
  const {players,colors,strategies,digest,plan}=job.input_snapshot;
  const review={slot:0,strategyId:job.strategy_id,digest,rounds:[]};
  const rounds=[];
  const runner=serialRunner();
  async function* replayJson(){
    yield '{"version":2,"players":'+JSON.stringify(players)+',"colors":'+JSON.stringify(colors)+',"rounds":[';
    for(let index=0;index<plan.length;index++){
      let round,events;
      if(index<job.done){
        const payload=await readPracticeRound(db,job,index);
        ({round,events}=JSON.parse(await decompress(payload)));
      }else{
        round=await runner.run(practiceRound,{strategies,...plan[index]});
        events=round.decisions[0];
        delete round.decisions;
        const payload=await compress(JSON.stringify({round,events}),{level:1});
        await commitPracticeRound(db,job,index,payload);
      }
      review.rounds.push({round:index+1,events});
      rounds.push({round:index+1,winner:round.winner,places:round.places,scores:round.scores,scoringVersion:round.scoringVersion,honor:round.honor,spawnOrder:round.spawnOrder,durationTicks:round.durationTicks,outcome:round.outcome});
      // Never expose an uncommitted round. No SQL transaction spans this write.
      await publish?.({index,total:plan.length,players,colors,round});
      if(index)yield ',';
      yield JSON.stringify(round);
    }
    yield '],"review":'+JSON.stringify(review)+'}';
  }
  const chunks=[];
  let size=0;
  try{
    await pipeline(replayJson(),createGzip(),async compressed=>{
      for await(const chunk of compressed){
        size+=chunk.length;
        if(size>MAX_REPLAY_BYTES)throw new HttpError(503,'练习回放过大，无法保存。');
        chunks.push(chunk);
      }
    });
    return await finishPractice(db,job,rounds,Buffer.concat(chunks,size));
  }catch(error){
    await releasePractice(db,job).catch(()=>{});
    throw error;
  }finally{
    runner.close();
  }
}

async function runBatch(db,userId,requestId,tank,version,publish){
  const existing=await savedBatch(db,userId,requestId,tank,version);
  if(existing)return existing;
  return withPracticeSlot(async()=>{
    for(;;){
      const {completed,job}=await acquirePractice(db,userId,requestId,tank,version);
      if(completed)return completed;
      if(job)return simulateBatch(db,job,publish);
      // Another process is already streaming this request. Recheck on a fresh connection.
      await delay(500);
    }
  });
}

export async function resumePractice(db){
  if(activePractices>=2)return false;
  return withPracticeSlot(async()=>{
    const job=await recoverPractice(db);
    if(!job)return false;
    await simulateBatch(db,job);
    return true;
  });
}

export function startPracticeRecovery(db){
  let stopped=false,timer;
  async function recover(){
    let resumed=false;
    try{resumed=await resumePractice(db);}
    catch{console.error('practice_recovery_error');}
    if(!stopped){
      timer=setTimeout(recover,resumed?100:15000);
      timer.unref();
    }
  }
  void recover();
  return ()=>{stopped=true;clearTimeout(timer);};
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
