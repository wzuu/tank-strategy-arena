import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advanceFrontlineMatch,createFrontlineMatch,updateFrontlineObjective} from '../src/frontline-engine.mjs';
import {HZ,attack} from '../src/frontline-engine-combat.mjs';
import {frontlineRules} from '../src/frontline-rules.mjs';
import {FRONTLINE_MAPS,distance,cartPosition,routeLength} from '../src/frontline-maps.mjs';
import {BODY,canStand} from '../src/frontline-physics.mjs';

const strategy=fallback=>({version:'frontline-v1',rules:[],fallback});
const team=id=>({id,slots:Array.from({length:5},(_,i)=>({
  name:id+(i+1),weapon:'laser',strategy:strategy({move:'hold',fire:false})
}))});

function duel(reverse=false,legacy=false){
  const rulesSnapshot=structuredClone(frontlineRules);
  if(legacy)delete rulesSnapshot.balanceVersion;
  const teams=[team('A'),team('B')];
  const state=createFrontlineMatch({seed:85715,mapSnapshot:{...FRONTLINE_MAPS[0],
    walls:[],target:{x:43,y:30,r:7},packs:[]},firstAttack:'A',rulesSnapshot,
    teams:reverse?teams.reverse():teams});
  const r=state.round;
  for(const t of r.tanks)Object.assign(t,{hp:0,respawnTick:99999});
  const a=r.tanks.find(t=>t.id==='A/1'),b=r.tanks.find(t=>t.id==='B/1');
  Object.assign(a,{hp:1,x:40,y:30,turret:0,angle:0,respawnTick:0});
  Object.assign(b,{hp:1,x:46,y:30,turret:Math.PI,angle:Math.PI,respawnTick:0});
  return {state,r,a,b};
}

function exchange(reverse,legacy=false,shield=false,offset=0){
  const {state,r,a,b}=duel(reverse,legacy);
  r.tick=offset;
  a.strategy=strategy({move:'hold',fire:true});
  if(shield)b.weapon='shield';
  b.strategy=strategy({move:'hold',fire:true,shield});
  advanceFrontlineMatch(state,1);
  return {hp:[a.hp,b.hp],shield:b.shield,kills:[a.stats.kills,b.stats.kills],events:r.events};
}

test('fire eligibility and same-step shield activation do not depend on seat order',()=>{
  for(const offset of [0,1]){
    const result=exchange(false,false,false,offset);
    assert.deepEqual(result,exchange(true,false,false,offset));
    assert.deepEqual(result.hp,[0,0]);
    assert.deepEqual(result.kills,[1,1]);
    assert.equal(result.events.filter(e=>e.type==='laser').length,2);
    const block=exchange(false,false,true,offset);
    assert.deepEqual(block,exchange(true,false,true,offset));
    assert.equal(block.shield,frontlineRules.equipment.shield.blocks-1);
    assert.deepEqual(block.hp,[1,1]);
  }
  // A historical rules snapshot keeps its original sequential behavior.
  assert.deepEqual(exchange(false,true).hp,[1,0]);
  assert.deepEqual(exchange(true,true).hp,[0,1]);
});

test('equal-distance pack, chassis conflict and alternating priority survive a seat swap',()=>{
  function run(reverse,move,offset){
    const {state,r,a,b}=duel(reverse);
    r.tick=offset;a.x=42;b.x=44;
    if(move)for(const t of [a,b])t.strategy=strategy({move:'position',position:{x:43,y:30},fire:false});
    r.packs.push({id:'test',x:43,y:30,heal:1,respawn:10,readyTick:0});
    advanceFrontlineMatch(state,1);
    assert.ok(distance(a,b)>=BODY*2);
    return {x:[a.x,b.x],y:[a.y,b.y],hp:[a.hp,b.hp],events:r.events};
  }
  const tie=run(false,false,0);
  assert.deepEqual(tie,run(true,false,0));
  assert.deepEqual(tie.hp,[2,1]);
  const redFirst=run(false,true,0),blueFirst=run(false,true,1);
  assert.deepEqual(redFirst,run(true,true,0));
  assert.deepEqual(blueFirst,run(true,true,1));
  assert.ok(redFirst.x[0]>blueFirst.x[0] && blueFirst.x[1]<redFirst.x[1]);
});

test('last-step contact freezes capture and clearance completes it on the first overtime tick',()=>{
  const {state,r,a,b}=duel(true);
  r.tick=r.rules.rounds.seconds*HZ-1;
  r.capture=r.rules.objectives.captureSeconds*HZ-1;
  a.x=43;b.x=50.1;
  b.strategy=strategy({move:'position',position:{x:43,y:30},fire:false});
  advanceFrontlineMatch(state,1);
  assert.equal(r.direction,'contested');
  assert.equal(r.overtime,true);
  assert.equal(r.winnerTeamId,null);
  a.strategy=strategy({move:'hold',fire:true});
  advanceFrontlineMatch(state,1);
  assert.equal(b.hp,0);
  assert.equal(r.reason,'captured');
  assert.equal(state.score.A,1);
  assert.equal(state.status,'running');
});

test('unreachable movement cannot create a circular checkpoint',()=>{
  const {state,a}=duel();
  state.map.walls=[{x:25,y:0,w:2,h:64}];
  a.strategy=strategy({move:'position',position:{x:10,y:10},fire:false});
  advanceFrontlineMatch(state,1);
  assert.equal(a.waypoint,null);
  const restored=JSON.parse(JSON.stringify(state));
  advanceFrontlineMatch(state,29);
  advanceFrontlineMatch(restored,29);
  assert.deepEqual(restored,JSON.parse(JSON.stringify(state)));
});

test('a fully jammed exit clears after a checkpoint without moving intentional hold orders',()=>{
  function fixture(unjam,hold=false){
    const {state,a}=duel();
    state.rules.unjam=unjam;
    state.map.walls=[{x:14,y:50,w:10,h:10.8}];
    state.map.exits={red:[{x:21,y:62.4}],blue:[{x:79,y:1.6}]};
    Object.assign(a,{x:13.094,y:60.09});
    if(!hold)a.strategy=strategy({move:'position',position:{x:25,y:61},fire:false});
    return {state,a};
  }
  for(const [unjam,hold] of [[false,false],[true,true]]){
    const {state,a}=fixture(unjam,hold);
    advanceFrontlineMatch(state,100);
    assert.deepEqual([a.x,a.y],[13.094,60.09]);
  }
  const {state,a}=fixture(true);
  advanceFrontlineMatch(state,HZ-1);
  assert.deepEqual([a.x,a.y],[13.094,60.09]);
  const saved=JSON.parse(JSON.stringify(state));
  for(let tick=0;tick<90;tick++){
    const p={x:a.x,y:a.y};
    advanceFrontlineMatch(state,1);
    assert.ok(canStand(state.map,a));
    assert.ok(distance(p,a)<=state.rules.speed/HZ+1e-8);
  }
  advanceFrontlineMatch(saved,90);
  assert.ok(a.x>20);
  assert.deepEqual(saved,JSON.parse(JSON.stringify(state)));
});

test('a near-corner reflection cannot skip the adjacent edge',()=>{
  const {state,r,a,b}=duel();
  const angle=336.5*Math.PI/180;
  Object.assign(a,{x:88.5,y:5,turret:angle});
  Object.assign(b,{x:a.x+Math.cos(angle)*4,y:a.y+Math.sin(angle)*4});
  attack(r,state.map,a,{fire:true},b);
  const path=r.events.find(e=>e.type==='laser').points;
  assert.equal(path[1].y,0);
  assert.equal(path[2].x,100);
  assert.ok(path[2].y>0 && path[2].y<.001);
  assert.ok(path.every(p=>p.x>=0 && p.x<=100 && p.y>=0 && p.y<=64));
});

test('cart obstruction is distinct from contested, empty and fully reversed',()=>{
  const {state,r,a,b}=duel();
  const map={...state.map,mode:'escort',route:[{x:50,y:30},{x:50.1,y:30},{x:50.1,y:60},{x:60,y:60}],
    target:{x:60,y:60,r:5},walls:[{x:53.46,y:20,w:1,h:20},
      {x:51.85,y:30.91,w:5,h:1},{x:51.85,y:28.09,w:5,h:1}]};
  r.course=routeLength(map.route);r.cart={x:50,y:30};
  a.x=52.56;b.x=80;
  assert.ok(canStand(map,a));
  for(const p of map.route)assert.ok(canStand(map,p,map.cartBodyRadius));
  const step=()=>{r.tick++;updateFrontlineObjective(r,map);};
  step();
  assert.equal(r.direction,'blocked');
  assert.equal(r.travel,0);
  assert.equal(a.x,52.56);
  b.x=46;
  step();assert.equal(r.direction,'contested');
  a.x=20;step();assert.equal(r.travel,0);assert.equal(r.direction,'idle');
  b.x=80;r.travel=1;r.cart=cartPosition(map.route,1);r.absent=0;
  step();assert.equal(r.direction,'idle');
  r.absent=5*HZ-1;step();assert.equal(r.direction,'reverse');
  assert.ok(r.travel<1);
});
