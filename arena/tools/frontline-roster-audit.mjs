// node tools/frontline-roster-audit.mjs current 4 > results.jsonl
// Pass a seed for a separate tier run. Add 'mirror' or 'previous' to
// compare identical squads or the latest and previous orders under the same rules.
// 'docks' compares original and refreshed v7 squads and the experimental
// 65-second delivery. The experiment never changes the production snapshot.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import {archivedFrontlineBot,v6FrontlineBot,v7FrontlineBot,preCoverFrontlineBot,drawFrontlineBot} from '../src/frontline-bots.mjs';
import {advanceFrontlineMatch,createFrontlineMatch} from '../src/frontline-engine.mjs';
import {frontlineSettings,frontlineVersions} from '../src/frontline-versions.mjs';
import {cartBlocks} from '../src/frontline-physics.mjs';
import {measure,overview} from './frontline-coverage.mjs';

const [rosterName,count='3',tierSeed,comparison]=process.argv.slice(2);
// Compare a fixed v7 roster before and after the physics correction.
const version=({'pre-cover':'frontline-v7','cover-only':'frontline-v8',current:'frontline-v8'})[rosterName]??rosterName;
if(tierSeed)assert.ok(Number.isSafeInteger(Number(tierSeed)));
if(comparison==='docks')assert.ok(tierSeed && rosterName==='pre-cover');
else if(comparison)assert.ok(tierSeed && ['frontline-v7','frontline-v8'].includes(version) && ['previous','mirror'].includes(comparison));
assert.ok(['frontline-v5','frontline-v6','frontline-v7','frontline-v8'].includes(version));
const {maps}=frontlineVersions[version];
const draw={'frontline-v5':archivedFrontlineBot,'frontline-v6':v6FrontlineBot,'frontline-v7':v7FrontlineBot,'pre-cover':preCoverFrontlineBot,'cover-only':preCoverFrontlineBot,current:drawFrontlineBot}[rosterName];
assert.ok(draw);
const roster=Array.from({length:6},(_,i)=>draw(i));
function schedule(){
  if(comparison){
    const jobs=[];
    if(comparison==='docks'){
      const m=maps.findIndex(map=>map.id==='frost-docks');
      for(const variant of ['original','current','trial65'])for(let i=0;i<6;i++)for(let k=0;k<16;k++){
        jobs.push({kind:comparison,variant,m,seed:Number(tierSeed)+100*i+k,pair:[i,i],first:k%2});
      }
      return jobs;
    }
    const previous=comparison==='previous';
    // Mirrored teams exchange sides in round two. Flipping first attack
    // with the same seed would generate the identical complete trajectory.
    for(const m of maps.keys())for(let i=0;i<6;i++)for(let k=0;k<8;k++){
      const seed=Number(tierSeed)+i*100+m*10+(previous?Math.floor(k/2):k);
      jobs.push({kind:comparison,m,seed,pair:[i,i],first:k%2,previous});
    }
    return jobs;
  }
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
  const rulesSnapshot=structuredClone(frontlineSettings(version));
  if(job.variant==='trial65')rulesSnapshot.mapTuning['frost-docks'].objectives.cartTravelSeconds=65;
  const teams=pair.map((i,n)=>({...(job.variant==='original'?v7FrontlineBot(i):roster[i]),id:ids?.[n]??roster[i].id+(pair[0]===pair[1]?'-'+n:'')}));
  if(job.previous)teams[1]={...(version==='frontline-v8'?preCoverFrontlineBot:rosterName==='pre-cover'?v7FrontlineBot:v6FrontlineBot)(pair[1]),id:teams[1].id};
  const state=createFrontlineMatch({teams,seed,firstAttack:teams[first].id,mapSnapshot:maps[m],rulesSnapshot});
  const fireByRound=new Map();
  if(state.round.cart)state.rules.onCombat=(type,r,t,volley,enemy)=>{
    if(type!=='fire')return;
    const f=fireByRound.get(r.number)??{shots:0,blocked:0};
    f.shots++;
    if(cartBlocks(state.map,r.cart,t,enemy) && cartBlocks(state.map,r.cart,t,enemy,t.turret))f.blocked++;
    fireByRound.set(r.number,f);
  };
  advanceFrontlineMatch(state,20000);
  assert.equal(state.status,'completed');
  const rounds=state.rounds.map(r=>{
    const {heat,hash,att,won,duration}=measure(state,r);
    const talent=r.events.filter(e=>e.type==='talent');
    const triggers=talent.map(e=>[e.tankId,e.effect,e.readySaved,e.source]);
    const escort=state.map.mode==='escort'?{
      ...fireByRound.get(r.number),
      peak:Math.max(...r.frames.map(f=>f.objective.progress)),
      contestedQuarterSeconds:r.frames.filter(f=>f.objective.progress>=.25 && f.objective.progress<.5 &&
        f.objective.direction==='contested').length/4,
      reason:r.reason
    }:{};
    return {...escort,heat:job.kind==='coverage'?heat:undefined,hash,att,won,duration,triggers};
  });
  return {...job,version,rosterName,rounds,win:teams.findIndex(t=>t.id===state.winnerTeamId)};
}

if(isMainThread){
  assert.ok(Number.isInteger(+count)&&+count>0);
  const jobs=schedule(),results=[];
  for(let i=0;i<+count;i++){
    const worker=new Worker(new URL(import.meta.url),{argv:[rosterName]});
    const next=()=>worker.postMessage(jobs.shift()??null);
    worker.on('message',data=>{
      results.push(data);
      console.log(JSON.stringify(data));
      next();
    });
    next();
  }
  process.on('beforeExit',()=>{
    assert.equal(results.length,comparison==='docks'?288:comparison?192:tierSeed?120:348);
    if(tierSeed)return;
    for(const [m,map] of maps.entries()){
      const rows=kind=>results.filter(g=>g.m===m&&g.kind===kind);
      const {covered,all}=overview(rows('coverage'),map);
      const attacks=rows('mirror').reduce((sum,g)=>sum+g.rounds.slice(0,2).filter(r=>r.won===r.att).length,0);
      console.error(map.id,{covered,all,attacks,rounds:rows('mirror').length*2});
    }
  });
}else parentPort.on('message',job=>job?parentPort.postMessage(simulate(job)):parentPort.close());
