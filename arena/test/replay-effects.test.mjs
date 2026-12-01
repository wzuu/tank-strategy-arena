import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {simulateRound} from '../public/generated/engine.mjs';
import {EXAMPLE,LEGACY_EXAMPLE} from '../src/strategy-spec.mjs';
import doubao from '../src/doubao2.1.json' with {type:'json'};
import {createReplayEventCapture} from '../src/replay-event-capture.js';
import {createReplayTimeline} from '../public/replay-effects.mjs';

function arena() {
  const tanks=[0,1].map(id=>({id,x:id*1000,y:0,angle:0,shieldTimer:0,alive:true}));
  const capture=createReplayEventCapture((ghost,move)=>{ghost.x+=move;},10);
  function pass(slot,tick,{shield=0,change=true,owner=1-slot,offset=0,x=15,late=false}={}) {
    const tank=tanks[slot];
    tank.shieldTimer=shield;
    const ball={ownerId:owner,x:tank.x+(late?60:x),y:offset,radius:1,dodgeLeg:0};
    capture.movement(tank,1,0,tick-1,[]);
    capture.movement(tank,change?0:1,0,tick,[ball]);
    for(let i=0;i<25;i++) {
      if(late && i===18) ball.x=tank.x+15;
      if(i===(late?20:8)) ball.x+=3;
      capture.advance(tanks,tick+i,1/60);
      capture.sample(ball,tanks,tick+i,false);
      capture.finish(tanks);
    }
  }
  return {capture,tanks,pass};
}
test('one actual sprite maneuver earns a dodge; shield, near miss, held command and friendly shots do not',()=>{
  const good=arena();
  good.pass(0,10);
  assert.equal(good.capture.events().length,1);
  assert.deepEqual(good.capture.events()[0],{type:'dodge',tick:10,slot:0,x:0,y:0});
  for(const options of [{shield:.5},{change:false},{owner:0},{x:0,offset:14},{x:19},{late:true}]) {
    const sample=arena();
    sample.pass(0,10,options);
    assert.deepEqual(sample.capture.events(),[]);
  }
});
test('dodge events use global and per-player cooldowns and a two-event limit',()=>{
  const first=arena();
  for(const [slot,tick] of [[0,10],[1,309],[0,310],[1,310],[0,900]]) first.pass(slot,tick);
  assert.deepEqual(first.capture.events().map(e=>[e.slot,e.tick]),[[0,10],[1,310]]);
  const second=arena();
  for(const tick of [10,489,490]) second.pass(1,tick);
  assert.deepEqual(second.capture.events().map(e=>e.tick),[10,490]);
});
test('only actual opposing eliminations are kill effects, including reflected and special sprite projectiles',()=>{
  const {capture,tanks}=arena(),victim=tanks[0];
  capture.kill(victim,0,'normal',true,1);
  capture.kill({...victim,alive:false},1,'laser',false,2);
  capture.kill({...victim,shieldTimer:.2},1,'shotgun',false,3);
  assert.deepEqual(capture.events(),[]);
  for(const [seed,swap,a,weapon,reflected] of [
    [1,false,EXAMPLE,'normal',false],[41,false,EXAMPLE,'normal',true],
    [3428989595,false,LEGACY_EXAMPLE,'laser'],[535203442,true,EXAMPLE,'shotgun'],
    [683129967,false,LEGACY_EXAMPLE,'gatling'],[113005316,true,EXAMPLE,'missile']
  ]) {
    const b=weapon==='normal'?LEGACY_EXAMPLE:doubao;
    const round=simulateRound([a,b].map((strategy,slot)=>({slot,strategy})),seed,swap);
    const [event]=round.events.filter(e=>e.type==='kill');
    assert.equal(event.weapon,weapon);
    if(reflected!==undefined) assert.equal(event.reflected,reflected);
    assert.equal(event.killer,round.winner);
    assert.equal(event.tick,round.durationTicks);
    assert.equal(round.frames.at(-1).tanks.find(t=>t[0]===event.victim)[4],false);
  }
});
test('elimination by self-damage, capture and timeout show their own results without an opponent kill',()=>{
  const idle={version:EXAMPLE.version,rules:[],fallback:{move:'hold',shoot:'never'}};
  const capture={...idle,fallback:{move:'capture',shoot:'never'}};
  for(const [a,b,seed,outcome] of [[LEGACY_EXAMPLE,doubao,2654435761,'elimination'],
    [capture,idle,41,'capture'],[idle,idle,41,'timeout']]) {
    const round=simulateRound([a,b].map((strategy,slot)=>({slot,strategy})),seed,false);
    assert.equal(round.outcome,outcome);
    assert.equal(round.events.filter(e=>e.type==='kill').length,0);
  }
});
test('observing replay events leaves all physics frames, outcome and private decisions unchanged',()=>{
  // Snapshot the pre-effects release 7fa2054 using its v2 example and frozen v1 example.
  for(const [seed,expected] of [
    [1,'8e71fbf56a16c961ac96581369e94578f86637e7bedac4bfe8003c91ee9d839f'],
    [41,'70d669e3ecb0f231e6a564ffad9781695fd6222b3aeb54b4162ecfa7d83c3df7'],
    [1729,'f8f852ccd0a2305c3baf295c973f5dea5c19e2970fc328624c44159eb8fb06a9']
  ]) {
    const {events,...round}=simulateRound([EXAMPLE,LEGACY_EXAMPLE].map((strategy,slot)=>({slot,strategy})),seed,false);
    assert.equal(createHash('sha256').update(JSON.stringify(round)).digest('hex'),expected);
    assert.ok(events.length);
  }
});
test('playback has one slow window per effect, kill priority, terminal hold and a reversible seek clock',()=>{
  const end=180,base={frames:[{tick:0},{tick:end}]};
  const plain=createReplayTimeline(base);
  assert.equal(plain.durationMs,3000);
  assert.equal(plain.effectAt(100),null);
  const dodge={type:'dodge',tick:45,slot:0},kill={type:'kill',tick:end,killer:1,victim:0};
  const time=createReplayTimeline({...base,events:[dodge,{...dodge,tick:end-15},kill]});
  const near=(actual,n)=>assert.ok(Math.abs(actual-n)<.00001,actual+' vs '+n);
  near(time.timeAt(60)-time.timeAt(30),1000);
  near(time.timeAt(180)-time.timeAt(159),700);
  near(time.durationMs-time.timeAt(180),300);
  assert.equal(time.effectAt(time.timeAt(160)).event,kill);
  assert.equal(time.effectAt(time.timeAt(180)+150).impact,true);
  assert.equal(time.tickAt(time.durationMs-1),end);
  assert.equal(time.effectAt(time.durationMs),null);
  for(const tick of [0,20,30,45,59,61,150,160,179,180]) near(time.tickAt(time.timeAt(tick)),tick);
});
