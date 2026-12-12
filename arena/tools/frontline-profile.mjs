// Isolate the cost of engine changes with identical, pre-rebalance inputs.
// Pass a 57a9558 arena directory. These are opening slices, never full games.
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {Session} from 'node:inspector/promises';
import * as current from '../src/frontline-engine.mjs';

const baseline=pathToFileURL(resolve(process.argv[2])+'/');
const old=await import(new URL('src/frontline-engine.mjs',baseline));
const {FRONTLINE_MAPS}=await import(new URL('src/frontline-maps.mjs',baseline));
const {drawFrontlineBot}=await import(new URL('src/frontline-bots.mjs',baseline));
const {frontlineRules}=await import(new URL('src/frontline-rules.mjs',baseline));
const teams=[drawFrontlineBot(1),drawFrontlineBot(3)];
const inputs=FRONTLINE_MAPS.map((mapSnapshot,i)=>({
  mapSnapshot,rulesSnapshot:frontlineRules,teams,firstAttack:teams[0].id,seed:857100+i
}));
function run(engine,input){
  const state=engine.createFrontlineMatch(input);
  const begin=performance.now();
  const start=process.threadCpuUsage();
  engine.advanceFrontlineMatch(state,240);
  const opening=process.threadCpuUsage(start);
  const ready=performance.now();
  engine.advanceFrontlineMatch(state,560);
  const full=process.threadCpuUsage(start);
  const end=performance.now();
  if(state.round.number>2)throw Error('Opening sample too long');
  const digest=createHash('sha256').update(JSON.stringify(
    [state.rounds,state.reviews,state.round.frames,state.round.events,state.round.review]
  )).digest('hex');
  return {digest,first12:(opening.user+opening.system)/1000,total:(full.user+full.system)/1000,
    readyMs:+(ready-begin).toFixed(2),wallMs:+(end-begin).toFixed(2)};
}
const profiler=new Session();
profiler.connect();
await profiler.post('Profiler.enable');
await profiler.post('Profiler.setSamplingInterval',{interval:250});
for(const input of inputs)for(const engine of [old,current])run(engine,input);
const output={baseline:'57a9558',node:process.version,platform:process.platform,seed:inputs.map(i=>i.seed),teams:teams.map(t=>[t.id,t.botVersion]),
  secondsPerSample:40,old:[],current:[]};
const repetitions=Number(process.argv[3]??6);
for(let j=0;j<repetitions;j++){
  for(const input of inputs){
    for(const engine of j%2?[current,old]:[old,current]){
      const key=engine===old?'old':'current';
      output[key].push(run(engine,input));
    }
  }
}
const trace=new Set(['trace','contact','nearestWall','advanceShots','resolveBeams']);
const navigation=new Set(['waypoint','gridFor','nearestCell','spawnWaypoint','moveTowards']);
for(const [key,engine] of [['old',old],['current',current]]){
  await profiler.post('Profiler.start');
  for(let pass=0;pass<4;pass++)for(const input of inputs)run(engine,input);
  const {profile}=await profiler.post('Profiler.stop');
  const nodes=new Map(profile.nodes.map(n=>[n.id,n]));
  const data={trace:0,navigation:0,other:0,top:{}};
  function classify(node,group){
    const name=node.callFrame.functionName;
    if(trace.has(name))group='trace';
    if(navigation.has(name))group='navigation';
    if(name==='advanceFrontlineMatch')group='other';
    if(group){
      data[group]+=node.hitCount;
      const func=name||'anonymous';
      data.top[func]=(data.top[func]??0)+node.hitCount;
    }
    for(const id of node.children??[])classify(nodes.get(id),group);
  }
  classify(profile.nodes[0],null);
  data.top=Object.fromEntries(Object.entries(data.top).sort((a,b)=>b[1]-a[1]).slice(0,12));
  output[key+'Samples']=data;
}
profiler.disconnect();
for(const key of ['old','current']){
  const data=output[key];
  const cpu=data.reduce((s,t)=>s+t.total,0)/(40*data.length),samples=output[key+'Samples'];
  const total=samples.navigation+samples.trace+samples.other;
  output[key+'MsPerSecond']={cpu,navigation:cpu*samples.navigation/total,trace:cpu*samples.trace/total};
}
output.same=output.old.every((r,i)=>r.digest===output.current[i].digest);
console.log(JSON.stringify(output,null,2));
if(!output.same)process.exitCode=1;
