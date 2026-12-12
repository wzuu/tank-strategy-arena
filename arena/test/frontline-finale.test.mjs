import assert from 'node:assert/strict';
import test from 'node:test';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createFrontlineMatch,advanceFrontlineMatch,drainFrontlineSlice,observeFrontline,
  updateFrontlineObjective} from '../src/frontline-engine.mjs';
import {attack,enterRapidFire,HZ} from '../src/frontline-engine-combat.mjs';
import {validateFrontlineStrategy,validateFrontlineCommand} from '../src/frontline-rules.mjs';
import {frontlineVersions} from '../src/frontline-versions.mjs';
import {simulate} from '../src/simulation.mjs';
import {runFinaleMatch} from '../tools/frontline-finale-balance.mjs';

const rapid=240*HZ,limit=330*HZ;
const hold={version:'frontline-v1',rules:[],fallback:{move:'hold',fire:false}};
test('the offline comparison records both team versions and a naturally triggered finale',()=>{
  const row=runFinaleMatch({map:'frost-docks',a:5,b:5,seed:913001,first:0},'frontline-v5');
  assert.equal(row.status,'completed');
  assert.ok(row.bots[0] && row.bots[0]===row.bots[1]);
  assert.equal(row.rounds[0].rapid,true);
  assert.equal(row.rounds[0].reason,'overtime-clear');
  assert.equal(row.rounds[1].rapid,false);
});

function contested(mapId='salt-court',weapon='shield'){
  const teams=['red','blue'].map(id=>({id,name:id,slots:Array.from({length:5},(_,i)=>({
    slot:i+1,weapon,name:id+i,strategy:hold
  }))}));
  const s=createFrontlineMatch({seed:117,mapId,teams,firstAttack:'red'});
  const r=s.round,c=r.cart??s.map.target;
  for(const [i,dx] of [[0,-2.5],[5,2.5]])Object.assign(r.tanks[i],{x:c.x+dx,y:c.y});
  r.tick=120*HZ-1;
  advanceFrontlineMatch(s,1);
  assert.equal(r.overtime,true);
  return s;
}

test('a permanent shield contest lasts through 4:00, then resolves at 5:30 on every map',()=>{
  for(const {id} of frontlineVersions['frontline-v5'].maps){
    const s=contested(id),r=s.round;
    advanceFrontlineMatch(s,rapid-r.tick);
    assert.equal(s.status,'running');
    assert.equal(observeFrontline(s,'red',1).rapidFire,false);
    assert.equal(observeFrontline(s,'blue',1).roundRemaining,90);
    assert.equal(r.events.filter(e=>e.type==='overtimeReview').length,6);
    advanceFrontlineMatch(s,1);
    assert.equal(observeFrontline(s,'red',1).rapidFire,true);
    assert.equal(observeFrontline(s,'blue',1).roundRemaining,89.95);
    advanceFrontlineMatch(s,limit-r.tick-1);
    assert.equal(r.winnerTeamId,null);
    advanceFrontlineMatch(s,1);
    assert.deepEqual([r.winnerTeamId,r.reason,r.tick],['blue','overtime-limit',limit]);
    assert.deepEqual(r.events.filter(e=>e.type==='rapidFire'),[{type:'rapidFire',t:240.05}]);
    assert.equal(r.events.filter(e=>e.type==='roundEnd').length,1);
    assert.deepEqual(s.score,{red:0,blue:1});
    assert.equal(s.round.number,2);
    assert.equal(observeFrontline(s,'blue',1).rapidFire,false);
    assert.equal(observeFrontline(s,'red',1).roundRemaining,330);
    assert.equal(s.round.tanks.some(t=>t.nextFire||t.lastFireTick),false);
  }
});

test('last-tick objective and existing overtime exits take priority over expiry',()=>{
  for(const id of ['salt-court','frost-docks']){
    const s=contested(id),r=s.round;
    const capture=!r.cart;
    r.tick=limit;
    // Keep a copy of the contested objective for the loss-of-contact case.
    const empty=structuredClone(r);
    const a=r.tanks[0],b=r.tanks[5];
    Object.assign(b,s.map.spawns.blue);
    if(capture)r.capture=r.rules.objectives.captureSeconds*HZ-1;
    else{
      r.travel=r.course-r.course/(r.rules.objectives.cartTravelSeconds*HZ);
      Object.assign(r.cart,s.map.route.at(-1));
      Object.assign(a,{x:r.cart.x-2.5,y:r.cart.y});
    }
    updateFrontlineObjective(r,s.map);
    assert.deepEqual([r.winnerTeamId,r.reason],['red',capture?'captured':'delivered']);
    Object.assign(empty.tanks[0],s.map.spawns.red);
    empty.absent=capture?2*HZ-1:0;
    updateFrontlineObjective(empty,s.map);
    assert.deepEqual([empty.winnerTeamId,empty.reason],['blue','overtime-clear']);
  }
});

test('the switch cancels loading and measures ten ticks from the last shot for all attack types',()=>{
  for(const weapon of ['laser','homing','shotgun','machinegun']){
    const s=contested('salt-court',weapon),r=s.round,a=r.tanks[0],b=r.tanks[5];
    const shots=[];
    r.rules.onCombat=(kind,round)=>{if(kind==='fire')shots.push(round.tick-rapid);};
    const fire=(command,enemy=b)=>attack(r,s.map,a,command,enemy,[]);
    r.tick=rapid;a.ammo=1;a.turret=0;
    fire({fire:true});
    assert.ok(a.reloadUntil>rapid);
    r.tick++;
    enterRapidFire(r);
    for(;r.tick<=rapid+31;r.tick++)fire({fire:true,reload:true});
    assert.deepEqual(shots,[0,10,20,30],weapon);
    assert.equal(a.ammo,r.rules.equipment[weapon].size);
    assert.equal(a.reloadUntil,0);
    r.tick+=10;
    fire({fire:false});
    fire({fire:true},null);
    assert.equal(shots.length,4);
  }
  const s=contested(),r=s.round,t=r.tanks[0];
  r.tick=rapid+1;t.shieldReady=rapid+26;
  enterRapidFire(r);
  attack(r,s.map,t,{shield:true},null);
  assert.equal(t.shield,0);
  r.tick=t.shieldReady;
  attack(r,s.map,t,{shield:true},null);
  assert.equal(t.shield,5);
});

test('a single vehicle and the commander can react to the public clock at the switch',()=>{
  const when=[{field:'rapidFire',op:'eq',value:true},{field:'roundRemaining',op:'lte',value:90}];
  const strategy={...hold,rules:[{when,do:{move:'order',fire:false}}]};
  const file={version:'frontline-command-v1',rules:[{when,orders:[{slot:1,task:'guard'}]}],fallback:[]};
  assert.equal(validateFrontlineStrategy(strategy),null);
  assert.equal(validateFrontlineCommand(file),null);
  const s=contested(),r=s.round;
  r.staff.red={file,memory:{}};
  r.tanks[0].strategy=strategy;r.tick=rapid;
  advanceFrontlineMatch(s,1);
  assert.equal(r.tanks[0].command.order.task,'guard');
});

test('worker retries across the switch and deadline agree with uninterrupted simulation',async()=>{
  const s=contested('forge-lock','machinegun');
  s.round.tick=rapid-1;
  const uninterrupted=structuredClone(s);
  advanceFrontlineMatch(uninterrupted,120*HZ);
  const expected=drainFrontlineSlice(uninterrupted);
  const runner=frontlineVersions[s.version].runner;
  const unpack=bytes=>JSON.parse(gunzipSync(bytes));
  let checkpoint=gzipSync(JSON.stringify(s));
  const events=[],frames=[];
  for(let i=0;i<2;i++){
    const job={checkpoint,teams:s.teams};
    const out=await simulate(runner,job);
    assert.deepEqual(await simulate(runner,job),out);
    const part=unpack(out.chunk.frames)[0];
    events.push(...part.events);frames.push(...part.frames);
    checkpoint=out.checkpoint;
    assert.equal(unpack(checkpoint).round.number,i+1);
  }
  assert.deepEqual(events,expected.rounds[0].events);
  assert.deepEqual(frames,JSON.parse(JSON.stringify(expected.rounds[0].frames)));
  assert.deepEqual(unpack(checkpoint).score,{red:0,blue:1});
});
