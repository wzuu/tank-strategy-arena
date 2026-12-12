// node tools/frontline-roster-audit.mjs frontline-v6 4 > results.jsonl
// The two releases play the same fixed schedule. Do not use player snapshots here.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import {archivedFrontlineBot,drawFrontlineBot} from '../src/frontline-bots.mjs';
import {advanceFrontlineMatch,createFrontlineMatch} from '../src/frontline-engine.mjs';
import {frontlineSettings,frontlineVersions} from '../src/frontline-versions.mjs';
import {measure,overview} from './frontline-coverage.mjs';

const [version,count='3',tierSeed]=process.argv.slice(2);
if(tierSeed)assert.ok(Number.isSafeInteger(Number(tierSeed)));
assert.ok(['frontline-v5','frontline-v6'].includes(version));
const {maps}=frontlineVersions[version];
const roster=Array.from({length:6},(_,i)=>(version==='frontline-v5'?archivedFrontlineBot:drawFrontlineBot)(i));
function schedule(){
  const read=name=>readFileSync(new URL('../../docs/issue-85/'+name,import.meta.url),'utf8');
  const saved=JSON.parse(read('teams.json'));
  const jobs=tierSeed?[]:read('final.jsonl').trim().split('\n').map(JSON.parse).map(({teams,seed,m,first})=>({
    kind:'coverage',m,seed,first,ids:teams.map(key=>saved[key].id),
    pair:teams.map(key=>roster.findIndex(t=>t.name===saved[key].name))
  }));
  assert.equal(jobs.length,tierSeed?0:84);
  for(const m of maps.keys())for(let i=0;i<6;i++){
    if(!tierSeed)for(let k=0;k<6;k++)jobs.push({kind:'mirror',m,seed:970000+k,pair:[i,i],first:k%2});
    for(let j=i+1;j<6;j++)for(const first of [0,1])
      jobs.push({kind:'tier',m,seed:Number(tierSeed??972000)+m*36+i*6+j,pair:[i,j],first});
  }
  return jobs;
}

function simulate(job){
  const {m,first,seed,ids,pair}=job;
  const teams=pair.map((i,n)=>({...roster[i],id:ids?.[n]??roster[i].id+(pair[0]===pair[1]?'-'+n:'')}));
  const state=createFrontlineMatch({teams,seed,firstAttack:teams[first].id,mapSnapshot:maps[m],rulesSnapshot:frontlineSettings(version)});
  advanceFrontlineMatch(state,20000);
  assert.equal(state.status,'completed');
  const rounds=state.rounds.map(r=>{
    const {heat,hash,att,won,duration}=measure(state,r);
    const talent=r.events.filter(e=>e.type==='talent');
    const triggers=talent.map(e=>[e.tankId,e.effect,e.readySaved]);
    return {heat:job.kind==='coverage'?heat:undefined,hash,att,won,duration,triggers};
  });
  return {...job,version,rounds,win:teams.findIndex(t=>t.id===state.winnerTeamId)};
}

if(isMainThread){
  assert.ok(Number.isInteger(+count)&&+count>0);
  const jobs=schedule(),results=[];
  for(let i=0;i<+count;i++){
    const worker=new Worker(new URL(import.meta.url),{argv:[version]});
    const next=()=>worker.postMessage(jobs.shift()??null);
    worker.on('message',data=>{
      results.push(data);
      console.log(JSON.stringify(data));
      next();
    });
    next();
  }
  process.on('beforeExit',()=>{
    assert.equal(results.length,tierSeed?120:348);
    if(tierSeed)return;
    for(const [m,map] of maps.entries()){
      const rows=kind=>results.filter(g=>g.m===m&&g.kind===kind);
      const {covered,all}=overview(rows('coverage'),map);
      const attacks=rows('mirror').reduce((sum,g)=>sum+g.rounds.slice(0,2).filter(r=>r.won===r.att).length,0);
      console.error(map.id,{covered,all,attacks,rounds:rows('mirror').length*2});
    }
  });
}else parentPort.on('message',job=>job?parentPort.postMessage(simulate(job)):parentPort.close());
