import assert from 'node:assert/strict';
import test from 'node:test';
import {gzipSync,gunzipSync} from 'node:zlib';
import {advanceFrontlineMatch,createFrontlineMatch,drainFrontlineSlice,frontlineReplay} from '../src/frontline-engine.mjs';
import {activateRecovery} from '../src/frontline-overtime.mjs';
import {frontlineVersions,frontlineSettings} from '../src/frontline-versions.mjs';
import {simulate} from '../src/simulation.mjs';
import {HZ} from '../src/frontline-engine-combat.mjs';

const copy=value=>JSON.parse(JSON.stringify(value));
const parked={version:'frontline-v1',rules:[],fallback:{move:'hold',fire:false}};
function standoff(version='frontline-v4'){
  const teams=['A','B'].map(id=>({id,name:id,slots:Array.from({length:5},(_,i)=>({
    slot:i+1,name:'test',weapon:'machinegun',strategy:structuredClone(parked),effects:{}
  }))}));
  const s=createFrontlineMatch({teams,seed:82,firstAttack:'A',mapSnapshot:frontlineVersions[version].maps[0],
    rulesSnapshot:frontlineSettings(version)});
  const r=s.round;
  r.tick=120*HZ-1;
  for(const [i,offset] of [[0,-2],[5,2]])Object.assign(r.tanks[i],{x:s.map.target.x+offset,y:s.map.target.y});
  advanceFrontlineMatch(s,1);
  assert.equal(r.overtime,true);
  return s;
}
const reviews=s=>s.round.events.filter(e=>e.type==='overtimeReview');

test('permanent hold stops at a real frame without a winner, even across a review boundary',()=>{
  const a=standoff(),b=copy(a);
  advanceFrontlineMatch(a,60*HZ);
  advanceFrontlineMatch(b,20*HZ-1);
  const restored=copy(b);
  advanceFrontlineMatch(restored,40*HZ+1);
  assert.deepEqual(copy(a),copy(restored));
  assert.equal(a.status,'stalled');
  assert.equal(a.stopReason,'permanent-hold');
  assert.deepEqual(a.score,{A:0,B:0});
  assert.equal(a.winnerTeamId,null);
  assert.equal(a.round.frames.at(-1).t,180);
  assert.deepEqual(reviews(a).map(e=>e.t),[140,160,180]);
  assert.equal(a.round.events.some(e=>e.type==='roundEnd'),false);
});

test('a future instruction is not permanent hold and can release a deadlock after several reviews',()=>{
  const s=standoff(),t=s.round.tanks[0];
  t.strategy.rules.push({when:[{field:'elapsed',op:'gte',value:190}],do:{move:'position',position:s.map.spawns.red,fire:false}});
  advanceFrontlineMatch(s,69*HZ);
  assert.equal(s.status,'running');
  assert.equal(reviews(s).length,3);
  advanceFrontlineMatch(s,12*HZ);
  assert.equal(s.rounds[0].reason,'overtime-clear');
  assert.equal(s.score.B,1);
});

test('a true handover, HP change or objective advance restarts the clock, passing vehicles do not',()=>{
  const s=standoff(),r=s.round,[a,b]=r.tanks;
  const home={x:b.x,y:b.y},seat={x:a.x,y:a.y};
  advanceFrontlineMatch(s,10*HZ);
  Object.assign(b,{x:seat.x,y:seat.y+2.5});
  advanceFrontlineMatch(s,HZ);
  Object.assign(b,home);
  advanceFrontlineMatch(s,9*HZ);
  assert.equal(reviews(s).length,1);
  for(let n=0;n<35;n++){
    const outgoing=r.tanks[n%2],incoming=r.tanks[1-n%2];
    const spawn={x:incoming.x,y:incoming.y};
    Object.assign(outgoing,spawn);
    Object.assign(incoming,seat);
    advanceFrontlineMatch(s,19*HZ);
  }
  assert.equal(s.status,'running');
  assert.equal(reviews(s).length,1);
  b.hp--;
  advanceFrontlineMatch(s,2*HZ);
  assert.equal(reviews(s).length,1);
  Object.assign(r.tanks[5],s.map.spawns.blue);
  advanceFrontlineMatch(s,1);
  assert.equal(r.capture,1);
  assert.equal(r.standoff,undefined);
});

test('a fight among established occupants prevents a technical pause even with two parked anchors',()=>{
  const s=standoff(),r=s.round;
  r.rules.overtimePolicy.pauseSeconds=60;
  const t=r.tanks[1];
  Object.assign(t,{x:s.map.target.x,y:s.map.target.y+3});
  t.strategy.fallback.fire=true;
  t.strategy.rules=[{when:[{field:'elapsed',op:'lte',value:300}],do:{move:'hold',fire:false}}];
  advanceFrontlineMatch(s,39*HZ);
  t.hp--;
  advanceFrontlineMatch(s,22*HZ);
  assert.equal(s.status,'running');
  assert.equal(reviews(s).length,3);
});

test('unproved deadlock pauses without settlement, preserving a resumable, idempotent segment',async()=>{
  const s=standoff();
  s.round.tanks[1].strategy.rules.push({when:[{field:'elapsed',op:'gte',value:721}],do:{move:'objective'}});
  advanceFrontlineMatch(s,599*HZ);
  assert.equal(s.status,'running');
  drainFrontlineSlice(s);
  const runner=frontlineVersions[s.version].runner;
  const job={checkpoint:gzipSync(JSON.stringify(s)),teams:s.teams};
  const output=await simulate(runner,job);
  assert.deepEqual(await simulate(runner,job),output);
  assert.equal(output.status,'paused');
  assert.equal(output.progress.reason,'objective-deadlock');
  assert.equal(output.progress.seconds,720);
  assert.equal(output.summary,undefined);
  const resumed=await simulate(runner,{...job,checkpoint:output.checkpoint});
  assert.equal(resumed.status,'running');
  const resumedState=JSON.parse(gunzipSync(resumed.checkpoint));
  assert.equal(resumed.progress.round,2);
  assert.equal(resumedState.rounds[0].winnerTeamId,'A');
  assert.equal(resumedState.rounds[0].duration+resumed.progress.seconds,780);
  const frame=JSON.parse(gunzipSync(resumed.chunk.frames))[0];
  assert.equal(frame.events.filter(e=>e.type==='overtimeResume').length,1);
});

test('repair starts on the next committed tick, never regrades history or declares a legacy draw',async()=>{
  const s=standoff('frontline-v3'),r=s.round;
  r.tick=205692*HZ;
  drainFrontlineSlice(s);
  const repair={version:'objective-detour-v1',round:1,fromTick:r.tick+1,afterSegment:3429};
  const job={teams:s.teams,segment:3429,repair,checkpoint:gzipSync(JSON.stringify(s))};
  const runner=frontlineVersions[s.version].runner;
  assert.throws(()=>activateRecovery(s,{...repair,fromTick:r.tick}));
  const out=await simulate(runner,job);
  assert.deepEqual(await simulate(runner,job),out);
  const next=JSON.parse(gunzipSync(out.checkpoint));
  assert.deepEqual(frontlineReplay(next).recovery,repair);
  assert.deepEqual(next.teams,copy(s.teams));
  assert.deepEqual(next.map,copy(s.map));
  assert.equal(next.version,s.version);
  assert.deepEqual(JSON.parse(gunzipSync(out.chunk.frames))[0].events.filter(e=>e.type==='overtimeReview').map(e=>e.t),
    [205712.05,205732.05]);
  advanceFrontlineMatch(next,HZ);
  assert.equal(next.status,'running');
  assert.deepEqual(next.score,s.score);
  assert.equal(next.firstAttack,s.firstAttack);
  assert.throws(()=>activateRecovery(next,repair));
});
