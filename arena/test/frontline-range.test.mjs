import test from 'node:test';
import assert from 'node:assert/strict';
import {createFrontlineMatch} from '../src/frontline-engine.mjs';
import {attack,advanceShots,HZ} from '../src/frontline-engine-combat.mjs';
import {BODY,SHIELD} from '../src/frontline-physics.mjs';
import {frontlineEffects,sharedTurnEffects,legacyFrontlineEffects,validateFrontlineTalents} from '../src/frontline-talents.mjs';
import {frontlineSettings,frontlineVersions} from '../src/frontline-versions.mjs';

// Identical 30-point page across snapshots. Only the current rules convert
// fire6 into a long-distance speed bonus. Speed must not extend flight range.
const talents={fire1:3,fire2:3,fire3:3,fire4:3,fire5:3,fire6:3,body1:3,body2:3,body3:3,body4:3};
assert.equal(validateFrontlineTalents(talents,30),null);
assert.equal(Object.values(talents).reduce((a,b)=>a+b),30);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' ≠ '+b);
function fire(d,{version='frontline-v3',origin=30,weapon='shotgun',shield=0}={}){
  const effects=(version==='frontline-v6'?frontlineEffects:version==='frontline-v3'||version==='frontline-v5'?sharedTurnEffects:legacyFrontlineEffects)(talents,weapon);
  const team=id=>({id,slots:Array.from({length:5},(_,i)=>({weapon,talents,effects,name:id+i}))});
  const {round:r,map}=createFrontlineMatch({seed:95,teams:[team('A'),team('B')],firstAttack:'A',
    rulesSnapshot:frontlineSettings(version),mapSnapshot:frontlineVersions[version].maps[0]});
  map.walls=[];r.tick=1;
  r.tanks.forEach(t=>t.hp=0);
  const [a,,,,,b]=r.tanks;
  Object.assign(a,{x:origin,y:20,hp:3,turret:0});
  Object.assign(b,{x:origin+d,y:20,hp:3,shield});
  attack(r,map,a,{fire:true},b);
  const step=()=>{advanceShots(r,map,{});r.tick++;};
  const finish=()=>{
    while(r.projectiles.length&&r.tick<=30)step();
  };
  return {r,map,a,b,step,finish};
}

test('fire6 uses the actual shotgun range, while other projectiles retain the 15-unit threshold',()=>{
  for(const [weapon,base,limit] of [['shotgun',31,9],['machinegun',32,15],['homing',18,15]]){
    const below=fire(limit-.001,{weapon}),edge=fire(limit,{weapon});
    near(below.r.projectiles[0].speed,base*1.06);
    near(edge.r.projectiles[0].speed,base*1.12);
  }
});

test('the last fractional step reaches the exact collision boundary independently of map position',()=>{
  for(const origin of [10,30,60]){
    const {r,b,step}=fire(12+BODY,{origin});
    assert.equal(r.projectiles.length,5);
    const speed=r.projectiles[2].speed;
    const finalTick=Math.ceil(12*HZ/speed);
    while(r.tick<finalTick)step();
    assert.equal(b.hp,3);assert.equal(r.projectiles.length,5);
    step();
    assert.equal(b.hp,2,'origin '+origin);
    assert.equal(r.projectiles.length,0);
    const ends=r.shotChanges.filter(e=>e.type==='end');
    assert.equal(ends.length,5);
    for(const e of ends){
      near(e.t,12/speed);
      assert.ok(Math.abs(Math.hypot(e.x-origin,e.y-20)-12)<.001);
    }
  }
});

test('shotgun range includes the target outline and does not waste ammo on unreachable targets',()=>{
  for(const [shield,radius] of [[0,BODY],[5,SHIELD]]){
    const {a,r}=fire(12+radius+.001,{shield});
    assert.equal(a.ammo,2);assert.equal(a.nextFire,0);
    assert.equal(r.volley,0);assert.deepEqual(r.shotChanges,[]);
  }
  const covered=fire(12+SHIELD-.01,{shield:5});
  covered.finish();assert.equal(covered.b.shield,4);assert.equal(covered.b.hp,3);
  const moved=fire(12);
  moved.b.x+=BODY+.001;
  moved.finish();assert.equal(moved.b.hp,3);
});

test('a bounce consumes distance and does not reset the 12-unit path allowance',()=>{
  for(const extra of [-.01,.01]){
    const {map,r,a,b,finish}=fire(10);
    // The centre pellet flies four units east and at most eight west.
    map.walls=[{x:a.x+4,y:a.y-3,w:1,h:6}];
    b.x=a.x-4-BODY-extra;
    finish();
    assert.equal(b.hp,extra<0?2:3);
    const path=r.shotChanges.filter(e=>e.id==='1/2');
    assert.deepEqual(path.map(e=>e.type),['start','turn','end']);
    assert.equal(path[1].x,a.x+4);
    near(path[2].x,a.x-4-Math.min(extra,0));
    near(path[2].t,(12+Math.min(extra,0))/(31*1.12));
  }
});

test('a turn inside the last partial tick keeps both timestamps on the simulation clock',()=>{
  const {map,r,a,b,finish}=fire(10);
  b.hp=0;
  map.walls=[{x:a.x+11.5,y:a.y-3,w:1,h:6}];
  finish();
  const [,turn,end]=r.shotChanges.filter(e=>e.id==='1/2');
  assert.equal(turn.type,'turn');assert.equal(end.type,'end');
  near(turn.t,11.5/(31*1.12));near(end.t,12/(31*1.12));
  near(turn.x,41.5);near(end.x,41);
});

test('close shotgun volleys still eliminate a full-health vehicle in a single attack',()=>{
  const {a,b,r,finish}=fire(2);
  finish();
  assert.equal(a.ammo,1);assert.equal(b.hp,0);assert.equal(a.stats.kills,1);
  assert.equal(r.events.filter(e=>e.type==='hit').length,3);
});

test('pre-v3 matches retain flight beyond 12 units with the old conversion of the same page',()=>{
  for(const version of ['frontline-v1','frontline-v2']){
    const {a,b,r,finish}=fire(16,{version});
    assert.equal(r.rules.equipment.shotgun.range,undefined);
    assert.equal(a.ammo,1);near(r.projectiles[0].speed,31*1.06);
    finish();assert.equal(b.hp,2);
  }
});

test('v6 keeps the close burst but stops at 9, including reflected paths and the last partial tick',()=>{
  const launch=distance=>fire(distance,{version:'frontline-v6'});
  const nearTarget=launch(3);
  nearTarget.finish();assert.equal(nearTarget.b.hp,0);
  const far=launch(10),legacy=fire(10,{version:'frontline-v5'});
  far.finish();legacy.finish();
  assert.equal(far.r.volley,0);
  assert.ok(legacy.b.hp<3);
  const edge=launch(9+BODY);edge.finish();assert.equal(edge.b.hp,2);
  const boosted=launch(6.75);
  near(boosted.r.projectiles[0].speed,31*1.12);
  boosted.map.walls=[{x:35,y:17,w:1,h:6}];
  boosted.finish();
  const [,turn,end]=boosted.r.shotChanges.filter(e=>e.id==='1/2');
  near(turn.x,35);near(end.x,31);near(end.t,9/(31*1.12));
});
