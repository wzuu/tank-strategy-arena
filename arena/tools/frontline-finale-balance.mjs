// Offline BO3 control. Run once per version and pair the JSON lines by id.
// node tools/frontline-finale-balance.mjs frontline-v4 6 > v4.jsonl
// node tools/frontline-finale-balance.mjs frontline-v5 6 > v5.jsonl
// node tools/frontline-finale-balance.mjs compare v4.jsonl v5.jsonl
// node tools/frontline-finale-balance.mjs stress 6 v5.jsonl > stress.jsonl
// Add 'holdout' at the end of the two version commands and compare to
// repeat the independent salt-court and frost-docks sample.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Worker,parentPort,workerData} from 'node:worker_threads';
import {createFrontlineMatch,advanceFrontlineMatch,startRound,drainFrontlineSlice} from '../src/frontline-engine.mjs';
import {HZ} from '../src/frontline-engine-combat.mjs';
import {frontlineSettings,frontlineVersions} from '../src/frontline-versions.mjs';
import {archivedFrontlineBot} from '../src/frontline-bots.mjs';
import {auditDigest} from './frontline-audit.mjs';

function schedule(holdout=false){
  const jobs=[];
  const maps=holdout?['salt-court','frost-docks']:['salt-court','forge-lock','frost-docks','tundra-rail'];
  const offset=holdout?923000:913000;
  for(const map of maps){
    const mirrors=holdout?(map==='salt-court'?20:40):12;
    const trials=holdout?(map==='salt-court'?0:4):1;
    const add=(a,b,seed,first)=>jobs.push({id:jobs.length,map,a,b,seed,first});
    for(let a=0;a<6;a++){
      // For identical lineups, exchanging first attack alone would only
      // relabel the same trajectories. Alternate the seat across 12 seeds.
      for(let i=0;i<mirrors;i++)add(a,a,offset+1+i,i%2);
      for(let b=a+1;b<6;b++)for(let trial=0;trial<trials;trial++){
        const seed=offset+100*(1+trial)+a*6+b;
        for(const first of [0,1])add(a,b,seed,first);
      }
    }
  }
  return jobs;
}

function match(job,version){
  const {a,b,map,first,seed}=job,teams=[archivedFrontlineBot(a),archivedFrontlineBot(b)];
  if(a===b)teams[1].id+='-mirror';
  const rulesSnapshot=frontlineSettings(version);
  const mapSnapshot=frontlineVersions[version].maps.find(m=>m.id===map);
  const s=createFrontlineMatch({teams,firstAttack:teams[first].id,seed,mapSnapshot,rulesSnapshot});
  assert.equal(s.version,version);
  return s;
}

// Sensitivity check only. Branch each natural overtime at 120 s and
// isolate the firing change by using the same 90 s window in both arms.
function stress(job){
  const s=match(job,'frontline-v5');
  if(job.number>1){
    s.rounds=Array.from({length:job.number-1},()=>({frames:[],events:[]}));
    startRound(s);
  }
  const start=s.rules.rounds.seconds;
  advanceFrontlineMatch(s,start*HZ);
  assert.equal(s.round.number,job.number);
  assert.equal(s.round.overtime,true);
  drainFrontlineSlice(s);
  function branch(rapid){
    const copy=structuredClone(s),r=copy.round,p=r.rules.overtimePolicy;
    const duration=p.limitSeconds-p.rapidFireSeconds;
    p.limitSeconds=start+duration;
    p.rapidFireSeconds=rapid?start:p.limitSeconds;
    const prior=r.volley;
    advanceFrontlineMatch(copy,duration*HZ);
    assert.ok(r.winnerTeamId);
    assert.equal(r.events.some(e=>e.type==='rapidFire'),rapid);
    return {attack:r.winnerTeamId===r.attackerId,reason:r.reason,t:(r.tick-start*HZ)/HZ,shots:r.volley-prior};
  }
  return {...job,control:branch(false),rapid:branch(true)};
}

export function runFinaleMatch(job,version){
  if(version==='stress')return stress(job);
  const s=match(job,version);
  // A lab budget, never a result. Report unfinished matches separately.
  advanceFrontlineMatch(s,20*1800);
  const digest=auditDigest(s);
  const rounds=s.rounds.map((r,i)=>{
    // Ignore presentation fields added to the new replay header or HUD.
    const positions=createHash('sha256');
    for(const f of r.frames)positions.update(JSON.stringify([f.t,f.objective.progress,
      f.tanks.map(t=>[t.x,t.y,t.hp,t.ammo,t.shield,t.angle,t.turret]),f.projectiles]));
    return {attack:r.winnerTeamId===r.attackerId,t:r.duration,reason:r.reason,
      rapid:r.events.some(e=>e.type==='rapidFire'),path:positions.digest('hex'),
      audit:digest.rounds[i]};
  });
  return {...job,version,status:s.status,bots:s.teams.map(t=>t.botVersion),
    firstWin:s.winnerTeamId===s.firstAttack,rounds};
}

const read=path=>readFileSync(path,'utf8').trim().split(/\r?\n/).map(JSON.parse).sort((x,y)=>x.id-y.id);
function compare(base,candidate,sample){
  const v4=read(base),v5=read(candidate),jobs=schedule(sample==='holdout');
  for(const [version,list] of [['frontline-v4',v4],['frontline-v5',v5]]){
    assert.equal(list.length,jobs.length);
    for(const [i,job] of jobs.entries()){
      const {rounds,status,bots,firstWin,...spec}=list[i];
      assert.deepEqual(spec,{...job,version});
      assert.deepEqual(bots,v4[i].bots);
      assert.equal(status,'completed');
      assert.ok(rounds.length===2||rounds.length===3);
    }
  }
  const summary=[];
  for(const map of new Set(jobs.map(g=>g.map))){
    for(const [group,include] of [['mirror',g=>g.a===g.b],['mixed',g=>g.a!==g.b]]){
      for(const list of [v4,v5]){
        const matches=list.filter(g=>g.map===map&&include(g)),rounds=matches.flatMap(g=>g.rounds);
        if(!matches.length)continue;
        const firstTwo=matches.flatMap(g=>g.rounds.slice(0,2));
        let changed=0;
        for(const g of matches){
          const old=v4[g.id].rounds;
          for(let i=0;i<Math.max(old.length,g.rounds.length);i++)if(g.rounds[i]?.path!==old[i]?.path)changed++;
        }
        const count=test=>rounds.filter(test).length;
        summary.push({map,group,version:list[0].version,bo3:matches.length,rounds:rounds.length,
          attack:firstTwo.filter(r=>r.attack).length+'/'+firstTwo.length,firstWin:matches.filter(g=>g.firstWin).length,
          overtime:count(r=>r.t>120),rapid:count(r=>r.rapid),limit:count(r=>r.reason==='overtime-limit'),
          max:Math.max(...rounds.map(r=>r.t)),changed,flips:matches.filter(g=>g.firstWin!==v4[g.id].firstWin).length});
      }
    }
  }
  console.table(summary);
}

if(parentPort && workerData?.finale){
  parentPort.on('message',job=>parentPort.postMessage(runFinaleMatch(job,workerData.finale)));
}else if(import.meta.main&&process.argv[2]==='compare'){
  compare(...process.argv.slice(3));
}else if(import.meta.main){
  const [version,count='4']=process.argv.slice(2);
  assert.ok(['frontline-v4','frontline-v5','stress'].includes(version));
  assert.ok(Number.isInteger(+count)&&+count>=1&&+count<=6);
  const jobs=version==='stress'?read(process.argv[4]).flatMap(({id,map,a,b,seed,first,rounds})=>
    rounds.flatMap((r,i)=>r.t>120?[{id,map,a,b,seed,first,number:i+1}]:[])):schedule(process.argv[4]==='holdout');
  let next=0;
  await Promise.all(Array.from({length:+count},()=>new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{finale:version}});
    function take(){
      if(next<jobs.length)worker.postMessage(jobs[next++]);
      else worker.terminate().then(resolve,reject);
    }
    worker.on('message',row=>{console.log(JSON.stringify(row));take();});
    worker.on('error',reject);
    take();
  })));
}
