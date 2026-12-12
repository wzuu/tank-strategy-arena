import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {isMainThread,Worker,workerData,parentPort} from 'node:worker_threads';
import {runPolarMatch} from '../../../arena/src/polar-engine.mjs';
import {validateTalents,POLAR_VERSION} from '../../../arena/public/polar-rules.mjs';
import validate from '../../../arena/public/generated/validate-polar.mjs';
import {candidates} from './candidates.mjs';

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const file=name=>new URL(name,import.meta.url);
const columns=['seed','map','ticks','outcome','trajectory','retry','slot','start','id','strategy','place','solo','kills','survivalTicks','lives','hp','heals','items','switches','hits','fired','selfKills','rules'];
function schedule(bots,stage) {
  if(stage==='supplement'){
    // These three games drew only B candidates in the mixed run. Rotate
    // player starts by half a round, preserving the map and all six IDs.
    return schedule(bots,'selected').filter(g=>[83023,83031,83083].includes(g.seed))
      .map(({seed,participants:p})=>({seed,participants:[...p.slice(3),...p.slice(0,3)]}));
  }
  if(stage==='contrast'){
    // Replace just one seat per baseline game. Each block of twelve
    // consecutive seeds offers every bot exactly six candidate seats.
    const reference=schedule(candidates('baseline'),'baseline');
    const games=[];
    for(let i=0;i<96;i+=12){
      const block=reference.slice(i,i+12);
      const taken=new Map();
      function assign(bot,visited){
        for(const game of block){
          if(visited.has(game) || !game.participants.some(p=>p.id===bot.id))continue;
          visited.add(game);
          if(!taken.has(game) || assign(taken.get(game),visited)){
            taken.set(game,bot);
            return true;
          }
        }
        return false;
      }
      for(const bot of bots)assert.ok(assign(bot,new Set()));
      for(const game of block){
        const candidate=taken.get(game);
        games.push({...game,participants:game.participants.map(p=>p.id===candidate.id?candidate:p)});
      }
    }
    return games;
  }
  const jobs=[],holdout=stage==='holdout';
  const tiers=['新手','入门','一般'];
  const groups=holdout?tiers.map(t=>bots.filter(b=>b.difficulty===t)):[bots];
  for(let i=0;i<(holdout?30:50);i++){
    const seed=(holdout?938301:83001)+2*i;
    const sort=key=>(a,b)=>hash([key,a.id]).localeCompare(hash([key,b.id]));
    const pools=groups.map(g=>[...g].sort(sort(seed)));
    for(const half of [0,1]){
      const six=pools.flatMap(p=>p.slice(half*p.length/2,(half+1)*p.length/2)).sort(sort('start/'+(seed+half)));
      assert.equal(new Set(six.map(b=>b.id)).size,6);
      jobs.push({seed:seed+half,participants:six});
    }
  }
  for(const bot of bots)assert.equal(jobs.filter(j=>j.participants.includes(bot)).length,jobs.length/2);
  return jobs;
}
function play({seed,participants}){
  const m=runPolarMatch({seed,participants});
  assert.equal(m.ruleVersion,POLAR_VERSION);
  assert.ok(['elimination','mutual','timeout'].includes(m.outcome) && m.frames.at(-1).tick===m.durationTicks);
  assert.equal(m.standings.length,6);
  const map=hash(m.map).slice(0,16),trajectory=hash(m.frames.map(f=>f.tanks)).slice(0,20);
  return participants.map((b,slot)=>{
    const count=(name,key='slot')=>m.events.filter(e=>e.type===name && e[key]===slot).length;
    const s=m.standings.find(r=>r.slot===slot);
    assert.equal(s.kills,count('kill','killer'));
    const rules=Array(b.strategy.rules.length).fill(0);
    for(const d of m.decisions[slot])if(d.rule!=null)rules[d.rule]++;
    return {seed,map,ticks:m.durationTicks,outcome:m.outcome,trajectory,slot,start:m.map.starts[slot],id:b.id,
      strategy:hash(b.strategy).slice(0,16),place:s.place,solo:+(m.winner===slot),kills:s.kills,
      survivalTicks:s.eliminatedTick??m.durationTicks,lives:s.lives,hp:s.hp,heals:count('heal'),items:count('pickup'),
      switches:count('switch'),hits:count('hit','owner'),fired:count('fire'),selfKills:count('selfDestruct','victim'),rules:rules.join('|')};
  });
}
if(!isMainThread){
  for(const job of workerData){
    let retry=0,rows;
    for(;;){
      try{rows=play(job);break;}
      catch(e){console.error(job.seed,e);if(++retry>2)throw e;}
    }
    parentPort.postMessage(rows.map(r=>({...r,retry})));
  }
}else{
  const [stage,cache,threads='4']=process.argv.slice(2);
  if(!['baseline','supply','timing','selected','holdout','contrast','supplement'].includes(stage) || !cache)throw Error('Use: node simulate.mjs <stage> <scratch directory> [threads]');
  const bots=['selected','holdout','contrast','supplement'].includes(stage)?JSON.parse(readFileSync(file('../../../arena/src/polar-bots.json'),'utf8')):candidates(stage);
  for(const b of bots){
    assert.equal(validate(b.strategy),true,JSON.stringify(validate.errors));
    assert.equal(validateTalents(b.talents,30),null);
  }
  const all=schedule(bots,stage);
  const built=file('../../../arena/public/generated/polar-engine.mjs');
  const engine=readFileSync(built,'utf8').replaceAll('\r\n','\n');
  const imports=Array.from(engine.matchAll(/^import .* from '([^']+)';/gm),m=>
    readFileSync(new URL(m[1],built),'utf8').replaceAll('\r\n','\n'));
  const fingerprint=hash([POLAR_VERSION,all,stage,play.toString(),engine,imports]);
  mkdirSync(cache,{recursive:true});
  const key=seed=>join(cache,fingerprint+'-'+seed+'.json');
  const queue=all.filter(({seed})=>{
    if(!existsSync(key(seed)))return true;
    // Recompute a partial cache entry after interruption instead of
    // treating its mere existence as a completed match.
    try{
      const rows=JSON.parse(readFileSync(key(seed),'utf8'));
      return rows.length!==6 || !rows.every(r=>r.seed===seed && r.outcome);
    }catch{return true;}
  });
  let done=all.length-queue.length;
  const n=Number(threads);
  assert.ok(Number.isInteger(n)&&n>0&&n<=16);
  await Promise.all(Array.from({length:n},(_,i)=>new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:queue.filter((j,k)=>k%n===i)});
    worker.on('message',rows=>{
      writeFileSync(key(rows[0].seed),JSON.stringify(rows));
      if(++done%10===0)console.log(stage,done,'/',all.length,new Date().toISOString());
    }).on('error',reject).on('exit',code=>code?reject(Error('Worker stopped: '+code)):resolve());
  })));
  const matches=all.map(job=>JSON.parse(readFileSync(key(job.seed),'utf8')));
  assert.equal(new Set(matches.map(r=>r[0].trajectory)).size,all.length);
  const lines=matches.flat().map(row=>columns.map(c=>row[c]).join(','));
  writeFileSync(file(stage+'.csv'),[columns.join(','),...lines,''].join('\n'));
}
