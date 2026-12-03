import {readFile,writeFile} from 'node:fs/promises';
import {availableParallelism} from 'node:os';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {simulateRound} from '../public/generated/engine.mjs';
import {ENGINE_VERSION} from '../public/generated/release.mjs';
import {roundScores} from '../public/trio-score.mjs';
import {findSystemOpponent} from './system-opponents.mjs';
import {strategyData} from './validation.mjs';

function round(task){
  const {strategy,ids,seed,order,trace}=task;
  const entries=[strategy,...ids.map(id=>findSystemOpponent(id).strategy)].map((value,slot)=>({slot,strategy:value}));
  const {trainingReports,decisions,...replay}=simulateRound(entries,seed,order,{reviewSlots:trace?[0]:[],fullTrace:trace});
  const scores=roundScores(replay.places,replay.scoringVersion);
  return {seed,spawnOrder:order,places:replay.places,scores,keyEvents:replay.events,outcome:replay.outcome,durationTicks:replay.durationTicks,
    ...(trace?{replay:{...replay,spawnOrder:order,scores},events:decisions[0],analysis:trainingReports[0]}:{})};
}
async function main(){
  const [path,output]=process.argv.slice(2);
  if(!path)throw Error('用法：node src/local-training.mjs 训练计划.json [输出.json]');
  const {candidates,systemIds:ids=['doubao2.1-v1','muse1.3-v1'],rounds=1,seed=1,spawnOrder,trace=false,workers=2}=JSON.parse(await readFile(path,'utf8'));
  if(!Array.isArray(candidates)||!candidates.length||!Array.isArray(ids)||ids.length!==2||new Set(ids).size!==2||!ids.every(findSystemOpponent))throw Error('需要候选文件路径和两个不同的公开基准。');
  if(!Number.isInteger(rounds)||rounds<1||!Number.isInteger(seed)||seed<1||seed>0xffffffff||!Number.isInteger(workers)||workers<1||
    (spawnOrder!==undefined && (!Array.isArray(spawnOrder)||spawnOrder.length!==3||!spawnOrder.every(Number.isInteger)||[...spawnOrder].sort().join(',')!=='0,1,2'))||
    (trace && (rounds!==1||candidates.length!==1)))throw Error('局数、种子、并发度、出生位或调试计划无效。');
  const files=await Promise.all(candidates.map(async file=>{const data=strategyData(await readFile(file,'utf8'));return {file,digest:data.hash,strategy:JSON.parse(data.strategy)};}));
  const results=files.map(({file,digest})=>({file,digest,rounds:[]}));
  let cursor=0;
  async function lane(){
    const worker=new Worker(new URL(import.meta.url),{workerData:true});
    try{
      while(cursor<rounds*files.length){
        const index=cursor++,group=index%files.length,i=Math.floor(index/files.length);
        const order=spawnOrder??[0,1,2].map(s=>(s+i)%3);
        const result=await new Promise((resolve,reject)=>{
          const ok=value=>{worker.off('error',fail);resolve(value);};
          const fail=error=>{worker.off('message',ok);reject(error);};
          worker.once('message',ok);worker.once('error',fail);
          worker.postMessage({strategy:files[group].strategy,ids,seed:(seed+i-1)%0xffffffff+1,order,trace});
        });
        results[group].rounds[i]=result;
      }
    }finally{await worker.terminate();}
  }
  await Promise.all(Array.from({length:Math.min(workers,availableParallelism(),rounds*files.length)},lane));
  const report=JSON.stringify({engineVersion:ENGINE_VERSION,systemIds:ids,results});
  if(output)await writeFile(output,report);else console.log(report);
}
if(isMainThread)await main();else if(workerData)parentPort.on('message',task=>parentPort.postMessage(round(task)));
