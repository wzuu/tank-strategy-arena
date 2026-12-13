import test from 'node:test';
import assert from 'node:assert/strict';
import {drawFrontlineBot,frontlineRules,validateFrontlineCommand,decideFrontline} from '../src/frontline-rules.mjs';
import {advanceFrontlineMatch,createFrontlineMatch,frontlineReplay} from '../src/frontline-engine.mjs';
import {v7FrontlineBot} from '../src/frontline-bots.mjs';
import {assignOrders} from '../src/frontline-orders.mjs';
import {FRONTLINE_MAPS,distance} from '../src/frontline-maps.mjs';
import {canStand} from '../src/frontline-physics.mjs';

function situation(map=FRONTLINE_MAPS[0]){
  const pos=map.route[0]??map.target;
  const allies=Array.from({length:5},(_,i)=>({slot:i+1,hp:3,x:pos.x-6-i*3,y:pos.y-4,onObjective:false}));
  return {allies,elapsed:1,map,mode:map.mode,role:'attack',packs:map.packs,objective:{pos,progress:0},
    allyOnObjective:0,objectiveAlarm:false,visibleEnemies:[],lastKnown:[],overtime:false};
}
const command=(...fallback)=>({version:'frontline-command-v1',rules:[],fallback});
const order=(tasks,v,m={})=>assignOrders(command(...tasks),v,m);

test('command and tank file types stay separate, including duplicate slots and unsupported observations',()=>{
  assert.equal(validateFrontlineCommand(frontlineRules.commandExample),null);
  assert.ok(validateFrontlineCommand(frontlineRules.example));
  assert.ok(validateFrontlineCommand(command({task:'position'})));
  assert.ok(validateFrontlineCommand(command({task:'push',slot:1},{task:'anchor',slot:1})));
  assert.ok(validateFrontlineCommand({...command(),rules:[{when:[{field:'hiddenEnemy',op:'eq',value:true}],orders:[]}]}));
  assert.ok(validateFrontlineCommand(command({task:'heal',slot:6})));
  for(let i=0;i<5;i++)assert.equal(validateFrontlineCommand(drawFrontlineBot(i).command),null);
});
test('replacement must arrive alive, a blocked or dead relief is replaced, overtime keeps the final carrier',()=>{
  const v=situation(FRONTLINE_MAPS[3]),team=drawFrontlineBot(4),m={};
  const plan=()=>assignOrders(team.command,v,m).orders;
  Object.assign(v.allies[0],{onObjective:true,hp:1});v.allyOnObjective=1;
  assert.equal(plan()[1].task,'anchor');
  const relief=()=>Object.entries(plan()).find(([,o])=>o.task==='push')[0];
  const a=relief(),first=plan();
  for(const t of v.allies.slice(1))if(t.slot!==Number(a))Object.assign(t,first[t.slot].point);
  v.elapsed=3.2;plan();
  const b=relief();assert.notEqual(a,b);
  v.allies[b-1].hp=0;
  const c=relief();assert.notEqual(b,c);
  v.overtime=true;assert.equal(plan()[1].task,'anchor');
  v.overtime=false;v.allyOnObjective=2;v.allies[c-1].onObjective=true;
  const arrived=plan();assert.equal(arrived[c].task,'anchor');assert.equal(arrived[1].task,'heal');
});
test('five simultaneous pushes, distinct stations on one approach and no duplicate or unavailable packs',()=>{
  for(const map of FRONTLINE_MAPS){
    const v=situation(map);
    const {orders}=order(Array.from({length:5},()=>({task:'push',route:'right'})),v);
    const goals=Object.values(orders).map(o=>o.point);
    assert.equal(goals.length,5);
    for(const p of goals){
      assert.ok(canStand(map,p) && distance(p,v.objective.pos)<(map.route.length?map.cartRadius:map.target.r));
      assert.ok(goals.every(g=>g===p||distance(g,p)>1.8));
    }
    v.allies.forEach(t=>t.hp=1);v.packs=v.packs.map(p=>({...p,available:false}));
    const jobs=[{task:'heal'},{task:'heal'}];
    assert.equal(order(jobs,v).skips[1],'no-pack');
    v.packs[0].available=true;
    assert.equal(Object.keys(order(jobs,v).orders).length,1);
  }
});
test('five distinct doctrines and a verified alarm recall from outside the point',()=>{
  const v=situation(),plan=i=>assignOrders(drawFrontlineBot(i).command,v,{}).orders;
  assert.equal(plan(0)[3].task,'intercept');
  assert.equal(plan(1)[5].route,'right');
  assert.deepEqual([plan(2)[1].route,plan(2)[2].route],['left','right']);
  assert.equal(Object.values(plan(3)).filter(t=>t.task==='flank').length,2);
  v.role='defend';v.objectiveAlarm=true;
  Object.assign(v.allies[3],v.map.target);
  assert.equal(plan(4)[4].task,'anchor');
});
test('orders expire, emergency actions temporarily override them, and no order falls through to ordinary rules',()=>{
  const v=situation(),m={},jobs=[{task:'guard',slot:2,seconds:1},{task:'intercept',slot:4,until:'alarm'}];
  const s={rules:[{when:[{field:'hp',op:'eq',value:1}],do:{move:'health'}},{when:[],do:{move:'order'}}],fallback:{move:'hold'}};
  v.order=order(jobs,v,m).orders[2];v.hp=1;
  assert.equal(decideFrontline(s,v).move,'health');
  v.hp=3;assert.equal(decideFrontline(s,v).move,'cover');
  v.elapsed=3;v.objectiveAlarm=true;
  const p=order(jobs,v,m);assert.equal(p.skips[2],'expired');assert.equal(p.skips[4],'released');
  v.order=p.orders[2];assert.equal(decideFrontline(s,v).move,'hold');
});
test('an unseen enemy cannot redirect a flank, a visible guard can, and commands stay out of playback',()=>{
  const c=frontlineRules.commandExample,v=situation(),m={};
  const flank=()=>assignOrders(c,v,m).orders[5];
  assert.equal(flank().task,'flank');
  const guard=v.map.lanes.right;Object.assign(v.allies[4],guard);
  v.lastKnown=[{...guard,t:0,slot:1}];assert.equal(flank().task,'flank');
  v.visibleEnemies=[guard];assert.equal(flank().task,'support');
  const teams=[drawFrontlineBot(1),drawFrontlineBot(2)];delete teams[1].command;
  const s=createFrontlineMatch({teams,seed:82,mapId:v.map.id});
  advanceFrontlineMatch(s,30);
  assert.ok(s.round.review.some(r=>r.order?.position && r.order.destination && r.order.reason==='following'));
  assert.ok(s.round.review.some(r=>r.teamId===teams[1].id && !r.order));
  assert.doesNotMatch(JSON.stringify(frontlineReplay(s)),/"(?:command|order|strategy|plan|region|lastKnown)":/);
});

test('the new roster changes all six commands and upgrades only the advanced loadouts',()=>{
  for(let i=0;i<6;i++){
    const old=v7FrontlineBot(i),team=drawFrontlineBot(i);
    assert.equal(team.id,old.id);
    assert.equal(team.difficulty,old.difficulty);
    assert.notEqual(team.commandVersion,old.commandVersion);
    assert.notEqual(team.botVersion,old.botVersion);
    if(i<4){
      for(const [j,tank] of team.slots.entries()){
        assert.equal(tank.weapon,old.slots[j].weapon);
        assert.deepEqual(tank.talents,old.slots[j].talents);
      }
      continue;
    }
    for(const [j,tank] of team.slots.entries()){
      const before=old.slots[j];
      assert.equal(tank.weapon,before.weapon==='homing'?'machinegun':before.weapon);
      if(i===5 && j===0){
        assert.equal(tank.talents.body13,1);
        assert.ok(tank.pageVersion>before.pageVersion);
      }else assert.deepEqual(tank.talents,before.talents);
    }
  }
});

test('intermediate and advanced gunners screen a live holder and return on lost contact, clearance or overtime',()=>{
  const v=situation(FRONTLINE_MAPS[2]);
  const observation={...v,hasOrder:true,order:{move:'objective'},hasFiringLine:true,allyOnObjective:1};
  for(const i of [1,3,4,5]){
    for(const slot of drawFrontlineBot(i).slots){
      const move=extra=>decideFrontline(slot.strategy,{...observation,...extra}).move;
      assert.equal(move({}),!['shield','shotgun'].includes(slot.weapon)?'hold':'objective');
      for(const reset of [{overtime:true},{allyOnObjective:0},{hasFiringLine:false}])assert.equal(move(reset),'objective');
    }
  }
});

test('wind shift scouts the entry before committing a flank and ends the detour in overtime',()=>{
  const v=situation(),file=drawFrontlineBot(5).command;
  const orders=()=>Object.values(assignOrders(file,v,{}).orders);
  const gate=v.map.approaches.direct.at(-1);
  v.visibleEnemies=[gate,gate];
  assert.ok(orders().some(o=>o.task==='flank'&&o.route==='right'));
  v.overtime=true;
  assert.ok(!orders().some(o=>o.task==='flank'));
});

test('novice and intermediate teams only split the escort after a live holder arrives',()=>{
  for(let i=0;i<4;i++){
    const v=situation(FRONTLINE_MAPS[2]),file=drawFrontlineBot(i).command;
    const plan=()=>Object.values(assignOrders(file,v,{}).orders);
    v.objective.progress=.82;
    assert.equal(plan().filter(o=>o.task==='push').length,3);
    v.allyOnObjective=1;
    Object.assign(v.allies[0],v.objective.pos,{onObjective:true});
    assert.equal(assignOrders(file,v,{}).orders[1].task,'anchor');
    assert.equal(plan().filter(o=>o.task==='flank').length,1);
    v.overtime=true;
    assert.equal(plan().filter(o=>o.task==='push').length,3);
  }
});
