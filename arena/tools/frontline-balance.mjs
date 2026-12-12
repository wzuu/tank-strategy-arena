// Read-only replay of #85. All historical inputs (including intermediate
// layouts) come from the run manifests, never from a newly selected roster.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {Worker,parentPort,workerData} from 'node:worker_threads';
import {createFrontlineMatch,advanceFrontlineMatch,frontlineReplay,drainFrontlineSlice} from '../src/frontline-engine.mjs';
import {measure} from './frontline-coverage.mjs';
import {auditDigest} from './frontline-audit.mjs';
import {watchCombat,combatStats} from './frontline-equipment.mjs';

export const stages=['baseline','geometry','routes','lanes','timing','calibrate','equipment','final','control','hold','audit'];
const folder=new URL('../../docs/issue-85/',import.meta.url);
const read=name=>readFileSync(new URL(name,folder),'utf8');
const roster=JSON.parse(read('teams.json')),configs=JSON.parse(read('configs.json'));
export function jobs(stage){
  assert.ok(stages.includes(stage));
  return read(stage+'.jsonl').trim().split('\n').map(line=>({stage,...JSON.parse(line)}));
}
function merge(obj,patch){
  for(const [key,value] of Object.entries(patch)){
    if(value && typeof value==='object'&&!Array.isArray(value))merge(obj[key]??={},value);
    else obj[key]=value;
  }
  return obj;
}
export function restore(g){
  const {map,...config}=configs[g.version];
  const teams=g.teams.map(id=>roster[id]);
  return {teams,firstAttack:teams[g.first].id,seed:g.seed,mapSnapshot:map,
    rulesSnapshot:merge({...structuredClone(config),projectilePaths:true},g.patch)};
}
const cpu=()=>process.threadCpuUsage?.()??process.cpuUsage();
function simulate(g,opening){
  const start=performance.now(),usage=cpu();
  let s=createFrontlineMatch(restore(g)),openMs,ticks=0;
  if(g.stage==='equipment')watchCombat(s);
  const parts=[];
  while(s.status!=='completed'){
    const n=ticks===0?240:g.label==='slice'?397:1200;
    advanceFrontlineMatch(s,n);ticks+=n;
    openMs??=performance.now()-start;
    if(opening)return {openMs};
    if(g.label==='slice'){
      parts.push(drainFrontlineSlice(s));
      s=JSON.parse(JSON.stringify(s));
    }
    if(ticks>=14400&&s.status!=='completed')throw Error('Offline budget exhausted without a result');
  }
  for(const part of parts){
    for(const {number,frames,events} of part.rounds){
      const r=s.rounds[number-1];r.frames.push(...frames);r.events.push(...events);
    }
    for(const review of Object.values(part.reviews))for(const {number,decisions} of review)s.reviews[number-1].push(...decisions);
  }
  const stop=cpu(),cpuMs=(stop.user+stop.system-usage.user-usage.system)/1000;
  const wallMs=performance.now()-start,bytes=gzipSync(JSON.stringify(frontlineReplay(s))).length;
  assert.deepEqual(s.teams.map(t=>s.score[t.id]),g.score);
  assert.equal(s.teams[g.win].id,s.winnerTeamId);
  if(g.stage==='audit')assert.deepEqual(auditDigest(s),g.digest);
  assert.equal(s.rounds.length,g.rounds.length);
  for(const [i,r] of s.rounds.entries()){
    const actual=measure(s,r);
    if(g.stage==='equipment')actual.combat=combatStats(s,r);
    assert.deepEqual(actual,g.rounds[i],g.stage+'#'+g.id+' round '+(i+1));
  }
  return {wallMs,cpuMs,bytes,openMs};
}
if(parentPort && workerData==='balance'){
  parentPort.on('message',({job,opening})=>parentPort.postMessage(simulate(job,opening)));
}else if(import.meta.main){
  const [group='all',count='4',id,mode]=process.argv.slice(2);
  assert.ok(Number.isInteger(+count)&&+count>=1&&+count<=32);
  const list=(group==='all'?stages:[group]).flatMap(jobs).filter(g=>id==null||id==='all'||g.id===+id);
  assert.ok(list.length>0);
  const opening=mode==='--opening';
  if(mode&&!opening)throw Error('Use --opening or omit mode');
  let index=0,complete=0,cpuMs=0;
  await Promise.all(Array.from({length:Math.min(+count,list.length)},()=>new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:'balance'});
    const take=()=>{
      if(index===list.length)worker.terminate().then(resolve,reject);
      else worker.postMessage({job:list[index++],opening});
    };
    worker.on('message',m=>{complete++;cpuMs+=m.cpuMs??0;take();});
    worker.on('error',reject);take();
  })));
  console.log({complete,opening,cpuMs});
}
