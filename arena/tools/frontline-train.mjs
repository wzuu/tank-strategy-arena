// npm's production runner and this offline evaluator use the same simulator.
// Persist completed matches by immutable job key so an interrupted batch resumes.
import {Worker,parentPort} from 'node:worker_threads';
import {readFileSync,writeFileSync,appendFileSync,existsSync} from 'node:fs';
import {FRONTLINE_MAPS} from '../src/frontline-maps.mjs';
import {frontlineCandidate,drawFrontlineBot,frontlineBotCount} from '../src/frontline-bots.mjs';
import {validateFrontlineCommand,validateFrontlineStrategy} from '../src/frontline-rules.mjs';
import {finish} from './frontline-sample.mjs';

const dir=new URL('../../docs/issue-83/frontline/',import.meta.url);
const range=n=>Array.from({length:n},(_,i)=>i);
const ids=range(frontlineBotCount);
const pairs=ids.flatMap(a=>ids.filter(b=>b>a).map(b=>[a,b]));
const maps=FRONTLINE_MAPS.map(m=>m.id);
const revisions=[1,2,3];
const scouts=[1,5];
const roster=ids.map(i=>(scouts.includes(i)?[...revisions,4]:revisions).map(v=>frontlineCandidate(i,v)));
const team=([i,v])=>roster[i][v-1];
const config=ids.map(i=>drawFrontlineBot(i));
function simulate({map,slots,first,seed}){
  const teams=slots.map(team);
  const s=finish({teams,firstAttack:teams[first].id,seed,mapId:map},slots[0][0]>slots[1][0]);
  if(s.unresolved)return {seed,map,slots,first,...s};
  return {seed,map,slots,first,versions:teams.map(t=>t.botVersion),score:s.score,
    rounds:s.rounds.map(r=>[Number(r.attack===teams[1].id),Number(r.winner===teams[1].id),r.seconds,r.reason,
      r.progress,r.trajectory,...r.sides.map(side=>[side.dense,side.idle,side.missing,side.loss])])};
}
function schedule(phase){
  const jobs=[];
  const add=(m,a,b,va,vb,first)=>{
    const seed=830000+jobs.length+10000*['train','compare','verify','scout','confirm'].indexOf(phase);
    jobs.push({seed,map:maps[m],slots:[[a,va],[b,vb]],first});
  };
  for(const m of range(maps.length)){
    for(const [a,b] of pairs){
      if(phase==='train'){
        for(const first of [0,1])add(m,a,b,1,1,first);
        const first=(b-a>3 || b-a===3 && (a+m)%2)?1:0;
        add(m,a,b,2,2,first);
        if(b===a+1)add(m,a,b,2,2,1-first);
      }else if(phase==='compare'){
        // Change only the evaluated squad, holding the other squad, map,
        // tank order and initial attacking team fixed for both directions.
        for(const v of [2,3])for(const first of [0,1]){
          add(m,a,b,v,1,first);add(m,a,b,1,v,first);
        }
      }else if(phase==='scout'){
        for(const first of [0,1]){
          if(scouts.includes(a))add(m,a,b,4,1,first);
          if(scouts.includes(b))add(m,a,b,1,4,first);
        }
      }else if(phase==='verify'||phase==='confirm'){
        if(phase==='confirm' && a!==1 && b!==1)continue;
        const choices=phase==='verify'?[[3,0],[3,1],[1,0],[2,2],[3,1],[3,2]]:config.map(t=>[t.revision,t.difficulty]);
        if(choices[a][1]===choices[b][1])continue;
        for(const first of [0,1])add(m,b,a,choices[b][0],choices[a][0],first);
      }else throw Error('Unknown phase');
    }
  }
  return jobs;
}
async function run(phase){
  for(const t of roster.flat()){
    const invalid=validateFrontlineCommand(t.command)||t.slots.map(s=>validateFrontlineStrategy(s.strategy)).find(Boolean);
    if(invalid)throw Error(t.id+invalid);
  }
  const file=new URL(phase+'.jsonl',dir);
  const lines=existsSync(file)?readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[];
  const saved=new Map(lines.map(row=>[row.seed,row]));
  const unresolved=[];
  const jobs=schedule(phase);
  const todo=jobs.filter(j=>{
    if(!saved.has(j.seed))return true;
    const row=saved.get(j.seed);
    if(row.first!==j.first || row.map!==j.map || String(row.versions)!==String(j.slots.map(s=>team(s).botVersion)))throw Error('Wrong version: '+j.seed);
    return false;
  });
  if(phase==='train'||phase==='scout')writeFileSync(new URL('versions.json',dir),JSON.stringify(roster)+'\n');
  await Promise.all(range(Number(process.argv[3]??5)).map(()=>new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url));
    const take=()=>{
      if(!todo.length){worker.terminate().then(resolve,reject);return;}
      worker.postMessage(todo.shift());
    };
    worker.on('message',row=>{
      if(row.unresolved){unresolved.push(row);take();return;}
      if(Math.max(...row.score)!==2 || saved.has(row.seed))throw Error('Invalid result');
      appendFileSync(file,JSON.stringify(row)+'\n');saved.set(row.seed,row);
      if(saved.size%10===0)console.log(phase,saved.size,jobs.length,new Date().toISOString());
      take();
    });
    worker.on('error',reject);take();
  })));
  if(unresolved.length){
    writeFileSync(new URL(phase+'-unresolved.json',dir),JSON.stringify(unresolved.sort((a,b)=>a.seed-b.seed),null,2)+'\n');
    console.warn(phase,'excluded without a result',unresolved.length);
  }
  const results=jobs.map(j=>saved.get(j.seed)).filter(Boolean);
  writeFileSync(file,results.map(r=>JSON.stringify(r)).join('\n')+'\n');
  console.log(phase,results.length,'unique trajectories',new Set(results.map(r=>r.rounds.map(x=>x[5]).join('/'))).size);
}
if(parentPort)parentPort.on('message',j=>parentPort.postMessage(simulate(j)));
else for(const phase of (process.argv[2]??'train,compare').split(','))await run(phase);
