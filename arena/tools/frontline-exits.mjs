// Verify reported traffic jams as isolated openings, without advancing
// any match through a win or attributing a new result to an old recording.
import {jobs,stages,restore} from './frontline-balance.mjs';
import {createFrontlineMatch,advanceFrontlineMatch,startRound} from '../src/frontline-engine.mjs';
import {distance} from '../src/frontline-maps.mjs';
import {overview} from './frontline-coverage.mjs';
import {Worker,parentPort} from 'node:worker_threads';
import {writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const selected=g=>g.m===2?(g.stage==='control'||g.stage==='timing'&&g.label==='revive12'):g.stage==='final';
function run({g,i},unjam){
  const args=restore(g);
  args.rulesSnapshot.unjam=unjam;
  const state=createFrontlineMatch(args);
  state.rounds=Array(i);startRound(state);
  assert.equal(state.round.attackerId,args.teams[g.rounds[i].att].id);
  const {map,round}=state;
  advanceFrontlineMatch(state,15*20);
  assert.equal(round.winnerTeamId,null);
  const times=Array(10).fill(null);
  for(const f of round.frames)for(const a of f.tanks){
    const red=a.teamId===round.attackerId,k=(red?0:5)+a.slot-1;
    if(a.hp && map.exits[red?'red':'blue'].some(p=>distance(p,a)<2.7))times[k]??=f.t;
  }
  return {times,hash:createHash('sha256').update(JSON.stringify(round.frames)).digest('hex').slice(0,24)};
}
if(parentPort)parentPort.on('message',task=>{
  const before=run(task,false),after=run(task,true);
  parentPort.postMessage({before,after});
});
else{
  const data=stages.flatMap(jobs),adopted=data.filter(selected);
  const tests=data.flatMap(g=>g.rounds.map((r,i)=>({g,i,jam:r.red.out.length<5||r.blue.out.length<5})))
    .filter(t=>t.jam||selected(t.g)||t.g.stage==='hold');
  let index=0;
  const results=[];
  await Promise.all(Array.from({length:5},()=>new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url));let task;
    const take=()=>{
      task=tests[index++];
      if(!task)worker.terminate().then(resolve,reject);else worker.postMessage(task);
    };
    worker.on('error',reject);
    worker.on('message',result=>{
      const {g,i,jam}=task;
      results.push({id:g.stage+'#'+g.id,round:i+1,seed:g.seed,jam,adopted:selected(g),...result});
      take();
    });
    take();
  })));
  results.sort((a,b)=>a.id.localeCompare(b.id)||a.round-b.round);
  const changed=results.filter(r=>r.before.hash!==r.after.hash);
  console.log({tests:results.length,reported:results.filter(r=>r.jam).length,changed:changed.length,
    unexpected:changed.filter(r=>!r.jam).length,stalledBefore:results.filter(r=>r.before.times.includes(null)).length});
  const failed=results.filter(r=>r.after.times.includes(null));
  console.log('Remaining',failed.length,failed.slice(0,4));
  for(const m of [0,1,2,3]){
    const rows=adopted.filter(g=>g.m===m&&!changed.some(r=>r.id===g.stage+'#'+g.id));
    const h=overview(rows,restore(rows[0]).mapSnapshot);
    console.log(m,rows.length,h.covered,h.all,h.pct.toFixed(2));
  }
  assert.equal(failed.length,0);
  writeFileSync(new URL('../../docs/issue-85/exits.jsonl',import.meta.url),results.map(r=>JSON.stringify(r)).join('\n')+'\n');
}
