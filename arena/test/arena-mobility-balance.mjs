// After npm run build: node test/arena-mobility-balance.mjs [number of maps]
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {simulateRound} from '../public/generated/engine.mjs';
import {ENGINE_VERSION} from '../public/generated/release.mjs';
import validate from '../public/generated/validate.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';

const seedCount=Number(process.argv[2] ?? 24);
assert.ok(Number.isSafeInteger(seedCount) && seedCount>=1);
const allocations=[
  ['均衡',100,100,100],['前进',115,90,95],['倒车',90,115,95],['转向',90,95,115]
];
const provision={
  version:EXAMPLE.version,
  rules:[
    {when:[{field:'enemyWeapon',op:'eq',value:'laser'}],do:{move:'cover',aim:'enemy',shoot:'safe'}},
    {when:[{field:'powerupExpiresMs',op:'gte',value:1200},{field:'powerupDistancePx',op:'lte',value:220}],
      do:{move:'collect',aim:'enemy',shoot:'safe'}},
    {when:[{field:'objectiveActive',op:'eq',value:true}],do:{move:'capture',aim:'enemy',shoot:'safe'}},
    {when:[{field:'enemyDistancePx',op:'lte',value:145}],do:{move:'retreat',aim:'enemy',shoot:'safe'}}
  ],
  fallback:{move:'pursue',aim:'enemy',shoot:'safe'}
};
// Keep both players alive in this control so the first pickup and the pursuit have time to occur.
const quiet=move=>({move,shoot:'never'});
const objective={when:[{field:'objectiveActive',op:'eq',value:true}],do:quiet('capture')};
const item={when:[{field:'powerupExpiresMs',op:'gte',value:250}],do:quiet('collect')};
const approach={version:EXAMPLE.version,rules:[objective,item],fallback:quiet('pursue')};
const race={version:EXAMPLE.version,rules:[objective,
  {when:[{field:'enemyWeapon',op:'eq',value:'laser'}],do:quiet('cover')},item,
  {when:[{field:'enemyDistancePx',op:'lte',value:145}],do:quiet('retreat')}],fallback:quiet('pursue')};

// Observe the actual pickup counters and selected actions after each whole physics tick.
// This copy lives only in the benchmark process; the release engine and replays stay unchanged.
const asset=new URL('../public/generated/engine.mjs',import.meta.url);
const release=await readFile(asset,'utf8');
const specImport="'./strategy-spec.mjs'";
assert.equal(release.split(specImport).length,2);
const withAbsoluteImports=release.replace(specImport,JSON.stringify(new URL('./strategy-spec.mjs',asset).href));
const observer=String.raw`
let sample;
const stepWithoutMetrics=stepPhysics;
stepPhysics=function(dt) {
  const result=stepWithoutMetrics(dt);
  if(sample) {
    if(sample.first===0) {
      for(const tank of gameState.tanks) if(tank.itemsPicked>0) sample.first|=1<<tank.id;
    }
    const [mine,other]=roundMemory;
    if((mine.previousMove==='pursue' && other.previousMove==='retreat') ||
       (mine.previousMove==='retreat' && other.previousMove==='pursue')) sample.chaseTicks++;
    if(mine.previousMove==='retreat') sample.retreatTicks++;
    sample.rules.add(mine.rule);
  }
  return result;
};
export function measure(entries,seed,swap) {
  sample={first:0,chaseTicks:0,retreatTicks:0,rules:new Set()};
  const round=simulateRound(entries,seed,swap),metrics=sample;
  sample=null;
  return {round,metrics};
}`;
const {measure}=await import('data:text/javascript;base64,'+Buffer.from(withAbsoluteImports+observer).toString('base64'));
const pct=(n,total)=>(100*n/total).toFixed(1)+'%';
const results=[];
for(const [strategyLabel,strategy,reference] of [['公开示例',EXAMPLE,EXAMPLE],['收集后撤',provision,EXAMPLE],['无射击争夺',race,approach]]) {
  const executed=new Set();
  for(const [label,forward,reverse,turn] of allocations) {
    const candidate={...strategy,mobility:{forward,reverse,turn}};
    assert.ok(validate(candidate),JSON.stringify(validate.errors));
    const entries=[{slot:0,strategy:candidate},{slot:1,strategy:reference}];
    const wins=[0,0],first=[0,0,0,0];
    let draws=0,chaseTicks=0,retreatTicks=0;
    for(let i=1;i<=seedCount;i++) {
      const seed=Math.imul(i,0x9e3779b1)>>>0;
      let originalSpawns;
      for(const swap of [false,true]) {
        const {round,metrics}=measure(entries,seed,swap);
        if(i===1) assert.deepEqual(round,simulateRound(entries,seed,swap),'observation must preserve all frames and decisions');
        const spawns=[0,1].map(slot=>round.frames[0].tanks.find(t=>t[0]===slot).slice(1,4));
        if(swap) assert.deepEqual(spawns,[originalSpawns[1],originalSpawns[0]]);
        else originalSpawns=spawns;
        if(round.winner===null) draws++;else wins[round.winner]++;
        first[metrics.first]++;
        chaseTicks+=metrics.chaseTicks;
        retreatTicks+=metrics.retreatTicks;
        for(const rule of metrics.rules) executed.add(rule);
      }
    }
    const rounds=2*seedCount,pickupRounds=rounds-first[0];
    assert.equal(wins[0]+wins[1]+draws,rounds);
    results.push({策略:strategyLabel,配点:label,场次:rounds,胜:wins[0],负:wins[1],平:draws,
      胜率:pct(wins[0],rounds),首取:first[1],有拾取:pickupRounds,同时首取:first[3],
      首取率:pickupRounds?pct(first[1],pickupRounds):'—',追逐秒:(chaseTicks/60/rounds).toFixed(2),
      本方后撤秒:(retreatTicks/60/rounds).toFixed(2)});
  }
  if(strategy===race && seedCount>=24) {
    for(const rule of [0,1,2,3,-1]) assert.ok(executed.has(rule),'race rule or fallback '+rule+' never ran');
  }
  console.log(strategyLabel+' executed rules (−1 is fallback): '+[...executed].sort((a,b)=>a-b).join(', '));
}
console.log('Engine '+ENGINE_VERSION+'; '+seedCount+' maps × 2 spawn assignments per cell');
console.table(results);
