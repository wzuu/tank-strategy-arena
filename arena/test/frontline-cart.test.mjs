import test from 'node:test';
import assert from 'node:assert/strict';
import {advanceFrontlineMatch,createFrontlineMatch,observeFrontline} from '../src/frontline-engine.mjs';
import {drawFrontlineBot,preCoverFrontlineBot} from '../src/frontline-bots.mjs';
import {frontlineSettings} from '../src/frontline-versions.mjs';
import {decideFrontline,validateFrontlineStrategy} from '../src/frontline-rules.mjs';
import {distance} from '../src/frontline-maps.mjs';
import {cartBlocks,moveTowards} from '../src/frontline-physics.mjs';

function duel(version='frontline-v8',weapon='machinegun'){
  const teams=[0,1].map(preCoverFrontlineBot);
  for(const t of teams){
    delete t.command;
    for(const slot of t.slots){
      slot.weapon=weapon;slot.effects={};
      slot.strategy={version:'frontline-v1',rules:[],fallback:{move:'hold',fire:false}};
    }
  }
  const state=createFrontlineMatch({teams,firstAttack:teams[0].id,seed:1,mapId:'tundra-rail',rulesSnapshot:frontlineSettings(version)});
  const {map,round:r}=state;
  map.walls=[];r.cart={x:50,y:32};r.direction='contested';
  const a=r.tanks[0],b=r.tanks[5],c=r.tanks[6];
  Object.assign(a,{x:46,y:32});Object.assign(b,{x:54,y:32});
  a.strategy.fallback.fire=true;
  return {state,map,r,a,b,c,view:()=>observeFrontline(state,a.teamId,a.slot)};
}

test('the cart body blocks fire, not scouting, reloads or an unobstructed shot inside the ring',()=>{
  for(const weapon of ['machinegun','laser','homing','shotgun']){
    const {state,r,a,b,view}=duel('frontline-v8',weapon);
    assert.equal(view().visibleEnemies[0].id,b.id);
    assert.equal(view().hasFiringLine,false);
    const ammo=a.ammo;
    advanceFrontlineMatch(state,20);
    assert.equal(a.ammo,ammo);assert.equal(a.nextFire,0);assert.equal(r.volley,0);
    assert.equal(a.lastFireTick,undefined);
    a.y=b.y=34;
    assert.equal(view().hasFiringLine,true);
    advanceFrontlineMatch(state,1);
    assert.equal(r.volley,1);
    assert.equal(a.lastFireTick,21);
  }
  const {state,a}=duel();
  a.ammo=3;a.strategy.fallback.reload=true;
  advanceFrontlineMatch(state,1);
  assert.ok(a.reloadUntil>1);
  const old=duel('frontline-v7');
  assert.equal(old.view().hasFiringLine,true);
  advanceFrontlineMatch(old.state,1);
  assert.equal(old.r.volley,1);
});

test('the firing check uses the current cart even between two strategy decisions',()=>{
  const {state,r,a,b}=duel();
  a.y=b.y=34;a.nextFire=2;
  advanceFrontlineMatch(state,1);
  r.cart.y=34;
  advanceFrontlineMatch(state,1);
  assert.equal(a.ammo,8);assert.equal(a.nextFire,2);
  r.cart.y=32;
  advanceFrontlineMatch(state,1);
  assert.equal(r.volley,1);
  assert.equal(a.lastFireTick,3);
});

test('automatic selectors choose an open opponent but visible slot locks never switch',()=>{
  for(const target of ['nearest','weakest','objective','slot1']){
    const {state,r,a,b,c,view}=duel();
    Object.assign(c,{x:46,y:42});
    b.hp=1;
    a.turret=Math.PI/2;a.strategy.fallback.target=target;
    assert.equal(view().hasFiringLine,true);
    advanceFrontlineMatch(state,1);
    if(target==='slot1'){
      assert.equal(r.volley,0);
      b.y=27;
      advanceFrontlineMatch(state,14);
      assert.equal(r.volley,1);
    }else assert.equal(r.projectiles[0].targetId,c.id);
  }
});

test('side steps preserve overtime contact, remain resumable and do not override hold or coordinates',()=>{
  for(const move of ['objective','enemy','hold','position']){
    const {state,r,a,b,map}=duel();
    r.overtime=true;r.tick=2400;
    a.strategy.fallback.move=move;
    if(move==='position')a.strategy.fallback.position={x:a.x,y:a.y};
    advanceFrontlineMatch(state,5);
    const restored=JSON.parse(JSON.stringify(state));
    for(let i=0;i<24;i++){
      advanceFrontlineMatch(state,1);
      assert.ok(distance(a,r.cart)<=map.cartRadius);
      assert.equal(r.winnerTeamId,null);
    }
    advanceFrontlineMatch(restored,24);
    assert.deepEqual(restored,state);
    if(move==='hold'||move==='position'){
      assert.deepEqual([a.x,a.y,r.volley],[46,32,0]);
    }else{
      assert.ok(r.volley>0);
      assert.ok(!cartBlocks(map,r.cart,a,b));
    }
  }
  const {a,map,r}=duel();
  a.command={cartShift:true};a.x=r.cart.x-map.cartRadius;
  moveTowards(r,map,a,{x:a.x-1,y:a.y},.25);
  assert.ok(distance(a,r.cart)<=map.cartRadius+1e-8);
});

test('a blocked side step still permits the original in-ring handoff',()=>{
  for(const [seed,index,round] of [[972073,1,2],[972076,4,1]]){
    const teams=[drawFrontlineBot(0),drawFrontlineBot(index)];
    const s=createFrontlineMatch({seed,mapId:'frost-docks',teams,firstAttack:teams[round===2?0:1].id});
    advanceFrontlineMatch(s,20000);
    assert.equal(s.status,'completed');
    assert.ok(s.rounds[round-1].duration<330);
  }
});

test('receivers follow contested escort orders even if a distant target could trigger a stationary screen',()=>{
  for(let i=0;i<6;i++){
    const team=drawFrontlineBot(i);
    assert.notEqual(team.botVersion,preCoverFrontlineBot(i).botVersion);
    for(const tank of team.slots){
      assert.equal(validateFrontlineStrategy(tank.strategy),null);
      for(const hasFiringLine of [true,false]){
        const cmd=decideFrontline(tank.strategy,{mode:'escort',hasOrder:true,task:'push',order:{move:'objective'},
          objective:{direction:'contested'},hasFiringLine,allyOnObjective:1,overtime:false});
        assert.equal(cmd.move,'objective');
      }
    }
  }
});
