// Optional integration benchmark. Uses the regular authenticated API and worker in the temporary test database.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {starterFiles} from '../src/starter-strategies.mjs';

export async function worldStateBenchmark(submit,read,processRound) {
  const baseline=JSON.parse(starterFiles.find(f=>f.name==='突击先手').source);
  const pursue=baseline.fallback;
  const candidate={...baseline,rules:[
    {when:[{field:'bulletDistancePx',op:'lte',value:110},{field:'incomingImpactMs',op:'lte',value:300}],
      do:{move:'evade',evadeDirection:'safest',aim:'enemy',shoot:'never'}},
    {when:[{field:'enemyVisible',op:'eq',value:true},{field:'shotOutcome',shotAim:'enemy',op:'eq',value:'enemy'},
      {field:'shotWouldHitSelf',shotAim:'enemy',op:'eq',value:false}],do:pursue}
  ],fallback:{...pursue,shoot:'never'}};
  const samples=[];
  async function complete(body) {
    const start=performance.now(),job=await submit(body);
    for(let i=0;i<job.plan.length;i++)assert.equal(await processRound(),true);
    const result=await read(job.id);
    assert.equal(result.status,'completed');
    return {...result,ms:performance.now()-start};
  }
  const time=[0,0];
  for(let batch=0;batch<6;batch++){
    const seeds=Array.from({length:6},(_,j)=>createHash('sha256').update('tsa-72-holdout/'+(batch*6+j)).digest().readUInt32LE(0)||1);
    const planned=seeds.flatMap(seed=>[seed,seed,seed]);
    const old=await complete({source:JSON.stringify(baseline),seeds:planned,opponent:{type:'system',systemIds:['doubao2.1-v1','muse1.3-v1']}});
    const next=await complete({source:JSON.stringify(candidate),compareTo:old.id});
    assert.deepEqual(next.plan,old.plan);
    assert.equal(old.engineVersion,next.engineVersion);
    time[0]+=old.ms;time[1]+=next.ms;
    for(let i=0;i<planned.length;i+=3){
      const row=[old,next].map(job=>job.rounds.slice(i,i+3).reduce(([d,s],{evidence})=>[
        d+evidence.dodges.filter(e=>e.slot===0).length,s+Number(evidence.deaths.some(e=>e.killer===0 && e.victim===0))],[0,0]));
      samples.push(row);
    }
    console.log('world-state paired batch',batch+1,old.engineVersion,JSON.stringify(samples.slice(-6)));
  }
  for(const [index,metric] of ['dodges','selfDeaths'].entries()){
    const totals=[0,1].map(side=>samples.reduce((sum,pair)=>sum+pair[side][index],0));
    const differences=samples.map(([a,b])=>(b[index]-a[index])/3);
    const n=samples.length,delta=differences.reduce((a,b)=>a+b,0)/n;
    const se=Math.sqrt(differences.reduce((v,d)=>v+(d-delta)**2,0)/(n*(n-1)));
    // Two-sided paired Student interval over 36 maps (35 degrees of freedom).
    const ci95=[delta-2.0301*se,delta+2.0301*se];
    console.log(JSON.stringify({metric,maps:n,roundsPerSide:n*3,totals,delta,ci95,ms:time}));
    if(metric==='dodges')assert.ok(ci95[0]>0,'paired dodge improvement must exclude zero');
    else assert.ok(delta<0,'observed self-destruction rate must fall');
  }
}
