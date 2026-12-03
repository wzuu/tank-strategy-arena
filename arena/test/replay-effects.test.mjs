import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {simulateRound as archivedDuel} from '../public/generated/engine-duel-v2.mjs';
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
  capture.kill(victim,0,'normal',false,4);
  capture.kill({...victim,shieldTimer:.2},0,'normal',true,5);
  assert.deepEqual(capture.events(),[{type:'selfDestruct',tick:1,killer:0,victim:0,x:0,y:0,weapon:'normal',reflected:true}]);
  for(const [seed,swap,a,weapon,reflected] of [
    [1,false,EXAMPLE,'normal',false],[41,false,EXAMPLE,'normal',true],
    [3428989595,false,LEGACY_EXAMPLE,'laser'],[535203442,true,EXAMPLE,'shotgun'],
    [683129967,false,LEGACY_EXAMPLE,'gatling'],[113005316,true,EXAMPLE,'missile']
  ]) {
    const b=weapon==='normal'?LEGACY_EXAMPLE:doubao;
    const round=archivedDuel([a,b].map((strategy,slot)=>({slot,strategy})),seed,swap);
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
    const round=archivedDuel([a,b].map((strategy,slot)=>({slot,strategy})),seed,false);
    assert.equal(round.outcome,outcome);
    assert.equal(round.events.filter(e=>e.type==='kill').length,0);
  }
});
test('observing three-player replays leaves all physics frames, results and private decisions unchanged',async()=>{
  const url=new URL('../public/generated/engine.mjs',import.meta.url);
  const code=(await readFile(url,'utf8')).replace("'./strategy-spec.mjs'",JSON.stringify(new URL('strategy-spec.mjs',url).href));
  const start=code.lastIndexOf('function createReplayEventCapture(');
  assert.ok(start>0);
  const inert=code.slice(0,start)+"function createReplayEventCapture(){const skip=()=>{};return {movement:skip,advance:skip,sample:skip,finish:skip,kill:skip,sound:skip,events:()=>[],sounds:[]};}";
  const {simulateRound:unobserved}=await import('data:text/javascript;base64,'+Buffer.from(inert).toString('base64'));
  const entries=[EXAMPLE,LEGACY_EXAMPLE,doubao].map((strategy,slot)=>({slot,strategy}));
  for (const seed of [1,41,1729]) {
    const {events,sounds,...actual}=simulateRound(entries,seed,false);
    const {events:unused,sounds:empty,...expected}=unobserved(entries,seed,false);
    assert.deepEqual(actual,expected);
    assert.ok(events.length);
    assert.ok(sounds.some(e=>e.type==='fire'));
    for (const kill of events.filter(e=>e.type==='kill')) {
      assert.ok(sounds.some(e=>e.type==='explosion' && e.tick===kill.tick));
    }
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

test('a recorded or archived ricochet self-hit gets the same slow motion and terminal impact exactly once',()=>{
  const death={tick:60,killer:2,victim:2,weapon:'normal',reflected:true};
  const round={frames:[{tick:0,tanks:[]},{tick:60,tanks:[[2,44,55,0,false]]}],evidence:{deaths:[death]}};
  const event={...death,type:'selfDestruct',x:44,y:55};
  for(const source of [round,{...round,events:[event]},{...round,evidence:undefined,events:[event]}]){
    const time=createReplayTimeline(source);
    assert.deepEqual(time.eliminations,[event]);
    assert.ok(Math.abs(time.timeAt(60)-time.timeAt(39)-700)<1e-5);
    assert.equal(time.effectAt(time.timeAt(55)).type,'selfDestruct');
    assert.equal(time.effectAt(time.timeAt(60)+299).impact,true);
  }
  for(const deaths of [[],[{...death,reflected:false}],[{...death,killer:0}]]){
    assert.deepEqual(createReplayTimeline({...round,evidence:{deaths}}).eliminations,[]);
  }
});
