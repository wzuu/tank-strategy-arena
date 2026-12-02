import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {runMatch} from '../src/run-match.mjs';
import {EXAMPLE,LEGACY_EXAMPLE,LIMITS,RULE_VERSION} from '../src/strategy-spec.mjs';
import {advanceObjective,createArenaGrid,selectAction,simulateRound} from '../public/generated/engine.mjs';
import {simulateRound as simulateDuel} from '../public/generated/engine-duel-v2.mjs';
import {PREVIOUS_ENGINE_VERSIONS} from '../public/generated/release.mjs';
import {strategyData} from '../src/validation.mjs';

test('strict bounded strategies accept the public example and reject invalid input',()=>{
  const text=JSON.stringify(EXAMPLE);
  const a=strategyData(text);
  assert.equal(strategyData(JSON.stringify(JSON.parse(text),null,2)).hash,a.hash);
  assert.throws(()=>strategyData('console.log(1)'),{status:422});
  assert.throws(()=>strategyData(text+' '.repeat(LIMITS.bytes)),{status:413});
  assert.throws(()=>strategyData(text.replace('{','{"__proto__":{},')),{status:422});
  assert.throws(()=>strategyData(JSON.stringify({...EXAMPLE,script:'x'})),{status:422});
  assert.throws(()=>strategyData(JSON.stringify({...EXAMPLE,version:'old'})),{status:422});
  assert.throws(()=>strategyData(JSON.stringify({...EXAMPLE,rules:Array(LIMITS.rules+1).fill(EXAMPLE.rules[0])})),{status:422});
  assert.throws(()=>strategyData(text.replace('330','430')),{status:422});
});
test('mobility is optional, bounded and sums to 300',()=>{
  const strategy=mobility=>JSON.stringify({...EXAMPLE,mobility});
  assert.equal(strategyData(strategy({forward:115,reverse:90,turn:95})).ruleVersion,RULE_VERSION);
  for(const mobility of [
    {forward:116,reverse:90,turn:94},
    {forward:89,reverse:115,turn:96},
    {forward:115,reverse:91,turn:95},
    {forward:114.5,reverse:90,turn:95.5},
    {forward:105,reverse:95}
  ]) assert.throws(()=>strategyData(strategy(mobility)),{status:422});
  assert.doesNotThrow(()=>strategyData(JSON.stringify({
    ...EXAMPLE,rules:[{when:[
      {field:'enemyWeapon',op:'eq',value:'laser'},
      {field:'powerupExpiresMs',powerup:'shotgun',op:'gte',value:1000}
    ],do:{move:'collect',shoot:'safe',powerup:'shotgun'}}]
  })));
});

test('uncollected items expire after ten seconds and historical v2 retains them',()=>{
  const strategy={version:RULE_VERSION,rules:[],fallback:{move:'hold',shoot:'never'}};
  const entries=[{slot:0,strategy},{slot:1,strategy}];
  const current=simulateRound(entries,1729,false);
  const old=simulateDuel(entries,1729,false,{previousV2:true});
  const first=current.frames.find(frame=>frame.powerups.length);
  const [item]=first.powerups;
  const hasItem=frame=>frame.powerups.some(other=>other.every((value,index)=>value===item[index]));
  const expired=current.frames.find(frame=>frame.tick>first.tick && !hasItem(frame));
  assert.ok(expired);
  assert.ok(Math.abs(expired.tick-first.tick-600)<=3);
  const oldFirst=old.frames.find(frame=>frame.powerups.length);
  const oldItem=oldFirst.powerups[0];
  assert.ok(old.frames.find(frame=>frame.tick===oldFirst.tick+606).powerups.some(item=>item.every((v,i)=>oldItem[i]===v)));
});

test('enemy weapon signals track a pickup and return to normal after the opponent fires',()=>{
  const hold={move:'hold',shoot:'never'};
  const cover={version:RULE_VERSION,rules:[{when:[{field:'enemyWeapon',op:'eq',value:'laser'}],
    do:{move:'cover',shoot:'never'}}],fallback:hold};
  const collect={version:RULE_VERSION,rules:[],fallback:{move:'collect',shoot:'safe',aim:'enemy'}};
  const round=simulateRound([cover,collect].map((strategy,slot)=>({slot,strategy})),10,false);
  const weaponAt=tick=>round.frames.find(f=>f.tick>=tick).tanks.find(t=>t[0]===1)[6];
  const reacts=round.decisions[0].find(event=>event.rule===0 && event.move==='cover');
  assert.ok(reacts);
  assert.equal(weaponAt(reacts.tick),'laser');
  assert.ok(round.decisions[0].some(e=>e.tick>reacts.tick && e.rule===null && weaponAt(e.tick)==null));
});

test('match replay and result are reproducible, swap the first two spawn slots, and cap durations',()=>{
  const job={entries:[{slot:0,tank_name:'甲',strategy:EXAMPLE},{slot:1,tank_name:'乙',strategy:EXAMPLE}],seed:1729};
  const first=runMatch(job);
  assert.deepEqual(runMatch(job),first);
  const replay=JSON.parse(gunzipSync(first.replay));
  assert.equal(replay.rounds.length,3);
  assert.deepEqual(replay.rounds[0].walls,replay.rounds[1].walls);
  const [a,b]=replay.rounds[0].frames[0].tanks;
  const [c,d]=replay.rounds[1].frames[0].tanks;
  assert.equal(a[0],d[0]);
  assert.equal(b[0],c[0]);
  assert.deepEqual(a.slice(1,4),c.slice(1,4));
  assert.deepEqual(b.slice(1,4),d.slice(1,4));
  assert.ok(replay.rounds.every(round=>round.durationTicks<=5400 && round.frames.length<=1801));
  assert.equal(first.decisions.length,3);
  assert.ok(first.decisions.every(round=>round.length===2 && round.every(events=>events.length>0 && events.length<=192)));
  assert.ok(replay.rounds.every(round=>round.objective && round.outcome && !('decisions' in round)));
});

test('both previous platform hashes replay the pinned historical game',()=>{
  const entries=[0,1].map(slot=>({slot,tank_name:String(slot),strategy:LEGACY_EXAMPLE}));
  assert.equal(strategyData(JSON.stringify(LEGACY_EXAMPLE)).hash.length,64);
  for(const engine_version of PREVIOUS_ENGINE_VERSIONS) {
    const result=runMatch({entries,seed:1729,engine_version});
    const {rounds}=JSON.parse(gunzipSync(result.replay));
    assert.equal(result.decisions,null);
    assert.equal(createHash('sha256').update(JSON.stringify(rounds[0])).digest('hex'),
      '77c493cb6e5973f1057b168dd2e533e4aff2c513e6e60deb0a6fe1f52a12718a');
  }
});

test('capture uses exclusive accumulated ticks and preserves terminal precedence',()=>{
  const circle={x:0,y:0,radius:10,activationTick:3600,requiredTicks:300};
  const players=[{id:0,x:0,y:0,alive:true},{id:1,x:20,y:0,alive:true}];
  const progress=[0,0];
  const step=tick=>advanceObjective(tick,circle,progress,players);
  assert.equal(step(3600),null);
  assert.deepEqual(progress,[0,0]);
  for(let tick=3601;tick<=3700;tick++) assert.equal(step(tick),null);
  players[1].x=0;
  assert.equal(step(3701),null);
  players[0].x=20;
  assert.equal(step(3702),null);
  players[1].x=20;
  assert.equal(step(3703),null);
  assert.deepEqual(progress,[100,1]);
  assert.deepEqual(step(5400),{winner:null,outcome:'timeout'});
  progress[0]=299;
  players[0].x=0;
  assert.deepEqual(step(5400),{winner:0,outcome:'capture'});
  progress[0]=299;
  players[1].alive=false;
  assert.deepEqual(step(5400),{winner:0,outcome:'elimination'});
  players[0].alive=false;
  assert.deepEqual(step(5400),{winner:null,outcome:'mutual'});
});

test('the seeded objective is reachable from both spawns and symmetric under slot reversal',()=>{
  const cells=[Array.from({length:7},(_,c)=>({r:0,c,walls:{top:true,bottom:true,left:c===0,right:c===6}}))];
  const players=[{x:5,y:5},{x:65,y:5}];
  for(const seed of [2,99,4294967295]) {
    const grid=createArenaGrid(cells,10,players,seed);
    assert.equal(grid.objectiveId,3);
    assert.equal(grid.distance[0][grid.objectiveId],grid.distance[6][grid.objectiveId]);
    assert.deepEqual(createArenaGrid(cells,10,[...players].reverse(),seed).objective,grid.objective);
  }
});

const runPair=(a,b,seed)=>simulateRound([{slot:0,strategy:a},{slot:1,strategy:b}],seed,false);
const strategy=(rules,fallback)=>({version:RULE_VERSION,rules,fallback});
const hold={move:'hold',shoot:'never'};
test('typed item conditions match a specific candidate and missing signals stay unmatched',()=>{
  const action={move:'collect',powerup:'laser',aim:'junction',shoot:'never'};
  const declaration=strategy([{when:[{field:'powerupEtaMs',powerup:'laser',op:'lte',value:2000},
    {field:'enemyPowerupEtaMs',powerup:'laser',op:'gte',value:3000}],do:action}],hold);
  assert.doesNotThrow(()=>strategyData(JSON.stringify(declaration)));
  const signals={powerupEtaMs:400,items:{shotgun:{powerupEtaMs:400},laser:{powerupEtaMs:1000,enemyPowerupEtaMs:4500}}};
  assert.equal(selectAction(declaration,{until:0},signals,1).action,action);
  delete signals.items.laser;
  assert.equal(selectAction(declaration,{until:0},signals,1).action,hold);
});
test('an unengaged legacy strategy stays put for 35 seconds then starts toward the objective',()=>{
  const old={version:'tank-ranked-v1',rules:[],fallback:hold};
  const round=runPair(old,old,41);
  for(const events of round.decisions) {
    const entered=events.find(e=>e.switchReason==='idle-objective');
    assert.equal(entered.tick,2100);
    assert.equal(entered.move,'capture');
  }
  assert.ok(round.frames.some(f=>f.tick>2100 && f.capture.some(n=>n>0)));
});

test('locked movement ignores transient conditions and responds to an emergency',()=>{
  const locked={move:'flank',shoot:'never',aim:'enemy',minDurationMs:1000};
  const rules=[{when:[{field:'incomingImpactMs',op:'lte',value:200}],do:{move:'evade',shoot:'never'}},
    {when:[{field:'enemyVisible',op:'eq',value:false}],do:locked}];
  const declaration=strategy(rules,hold);
  const memory={until:0};
  assert.equal(selectAction(declaration,memory,{enemyVisible:false},1).action,locked);
  assert.equal(selectAction(declaration,memory,{enemyVisible:true},8).reason,'locked');
  const interrupted=selectAction(declaration,memory,{enemyVisible:true,incomingImpactMs:160},9);
  assert.deepEqual([interrupted.action.move,interrupted.reason],['evade','threat']);
  locked.interruptOnThreat=false;
  selectAction(declaration,memory,{enemyVisible:false},10);
  assert.equal(selectAction(declaration,memory,{enemyVisible:true,incomingImpactMs:160},11).reason,'locked');
  assert.equal(selectAction(declaration,memory,{enemyVisible:true},71).rule,-1);
});

test('blocked sight selects a side path while turret and movement remain independent',()=>{
  const declaration=strategy([{when:[{field:'enemyVisible',op:'eq',value:false}],
    do:{move:'flank',aim:'enemy',shoot:'never'}}],hold);
  const round=runPair(declaration,strategy([],hold),41);
  assert.ok(round.decisions[0].some(e=>e.rule===0 && e.move==='flank' && e.fireReason==='disabled'));
  const start=round.frames[0].tanks[0];
  assert.ok(round.frames.some(({tanks:[t]})=>Math.hypot(t[1]-start[1],t[2]-start[2])>40 && Math.abs(t[3]-t[7])>.4));
  const stationary=runPair(strategy([],hold),strategy([],hold),41);
  const longestPause=frames=>{
    let anchor=frames[0].tanks[0],since=0,longest=0;
    for(const {tick,tanks:[t]} of frames) {
      if(Math.hypot(t[1]-anchor[1],t[2]-anchor[2])>=8){anchor=t;since=tick;}
      longest=Math.max(longest,tick-since);
    }
    return longest;
  };
  assert.ok(longestPause(round.frames)<longestPause(stationary.frames)-60);
});

test('the arcade can seek a bounce opportunity and records a successful game shot',()=>{
  const declaration=strategy([{when:[{field:'bounceShot',op:'eq',value:true}],
    do:{move:'hold',aim:'bounce',shoot:'safe'}}],{move:'seekBounce',aim:'bounce',shoot:'safe'});
  assert.doesNotThrow(()=>strategyData(JSON.stringify(declaration)));
  const round=runPair(declaration,LEGACY_EXAMPLE,2);
  assert.ok(round.decisions[0].some(e=>e.move==='seekBounce'));
  assert.ok(round.decisions[0].some(e=>e.rule===0 && e.aim==='bounce'));
  assert.ok(round.decisions[0].some(e=>e.fireReason==='fired' && e.shotType==='bounce'));
});
