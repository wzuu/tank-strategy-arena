import {rangeChange} from '../src/polar-engine-motion.mjs';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createArenaGrid} from '../public/generated/engine.mjs';
import {createPolarMap} from '../src/polar-engine-map.mjs';
import {runPolarMatch} from '../src/polar-engine.mjs';
import {polarOutcome,polarStandings,resolvePolarTarget,DEADLINE_TICK} from '../src/polar-engine-rules.mjs';
import {collectHealthPack,polarDamage,acceptProjectile,volleyActive,equipPolarItem,swapPolarItem} from '../src/polar-engine-combat.mjs';

const tanks=()=>Array.from({length:6},(_,id)=>({id,x:100+id*20,y:0,lives:10,hp:3,shieldTimer:0,alive:true,
  volleyReady:0,eliminatedTick:null,talents:{}}));
const hold={version:'polar-v1',rules:[],fallback:{move:'hold',shoot:'never'}};

// Initialize a controlled opening frame in a private copy of the built engine.
// runPolarMatch still executes all controller, movement, pickup and respawn ticks.
const polarRelease=new URL('../public/generated/polar-engine.mjs',import.meta.url);
const polarSource=(await readFile(polarRelease,'utf8')).replace(/from\s+(['"])(\.{1,2}\/[^'"]+)\1/g,
  (_,quote,path)=>'from '+JSON.stringify(new URL(path,polarRelease).href));
const scenarioHook=`
  export function runScenario(options,setup){
    const snapshot=snapshotPolar;
    snapshotPolar=()=>{
      snapshotPolar=snapshot;
      setup(gameState,roundGrid,{inspectGameShot,polarEnemyAim,previewGameShot,polarFire,polarSwap,polarTimers,polarEvents,polarPickUp,polarLoadout});
      return snapshot();
    };
    try{return runPolarMatch(options);}finally{snapshotPolar=snapshot;}
  }`;
const {runScenario}=await import('data:text/javascript;base64,'+Buffer.from(polarSource+scenarioHook).toString('base64'));

test('ten lives include the current tank and waiting tanks stay in contention',()=>{
  const p=tanks(),victim=p[0];
  for(let life=10;life>0;life--){
    victim.hp=3;victim.alive=true;
    const tick=7200+(10-life)*400;
    assert.equal(polarDamage(victim,p[1],'laser',false,tick),'hit');
    assert.equal(victim.hp,1);assert.equal(polarDamage(victim,p[1],'missile',false,tick),'kill');
    assert.equal(polarDamage(victim,p[1],'normal',false,tick),undefined);
    assert.equal(victim.lives,life-1);assert.equal(victim.respawnTick,life>1?tick+300:null);
  }
  p.slice(1).forEach(t=>t.alive=false);
  assert.equal(polarOutcome(12000,p),undefined);
  p.slice(2).forEach(t=>t.lives=0);assert.equal(polarOutcome(12000,p),'elimination');
  p[1].lives=0;assert.equal(polarOutcome(12000,p),'mutual');
});
test('lives precede kills and health; kills break simultaneous elimination ties',()=>{
  const p=tanks();
  [[3,0,null],[2,3,null],[2,1,null],[0,0,7201],[0,0,7201],[0,0,7200]].forEach(([lives,hp,eliminatedTick],i)=>Object.assign(p[i],{lives,hp,eliminatedTick}));
  assert.deepEqual(polarStandings(p).map(r=>[r.slot,r.place]),[[0,1],[1,2],[2,3],[3,4],[4,4],[5,6]]);
  p[2].kills=3;p[4].kills=4;p[5].kills=20;
  assert.deepEqual(polarStandings(p).map(r=>r.slot),[0,2,1,4,3,5]);
  assert.equal(polarOutcome(DEADLINE_TICK,p),'timeout');
});
test('health packs go to nearest living damaged tank and never exceed three HP',()=>{
  const p=tanks(),pack={x:100,y:0,type:'largeHealth'},radius=()=>60;
  assert.equal(collectHealthPack(pack,p,radius),null);
  Object.assign(p[0],{hp:0,alive:false});p[1].hp=p[2].hp=2;p[2].x=p[1].x;
  assert.equal(collectHealthPack(pack,[...p].reverse(),radius),p[1]);assert.equal(p[1].hp,3);
  p[2].hp=1;pack.type='smallHealth';assert.equal(collectHealthPack(pack,p,radius),p[2]);assert.equal(p[2].hp,2);
});

// Two stationary tanks on the unobstructed top row. End on the first
// lethal contact so no later respawn or pickup can mask a missed volley.
function openRange(scene,grid,cell=4){
  const [shooter,target,...others]=scene.tanks;
  for(const t of others)Object.assign(t,{alive:false,lives:0,eliminatedTick:0});
  for(const [t,i] of [[shooter,0],[target,cell]]){
    Object.assign(t,grid.center(i),{shieldUntil:0,shieldTimer:0,fireReady:0,fireTimer:0,
      angle:0,turretAngle:0,lives:1});
  }
  target.hp=1;
  scene.powerups=[];
  return {shooter,target};
}

test('a distant polar volley misses on centre, leads one path and fires without charging either preview',()=>{
  const strategy={...hold,rules:[{when:[{field:'directShot',op:'eq',value:true},
    {field:'shotOutcome',shotAim:'enemy',op:'eq',value:'enemy'}],do:{move:'hold',shoot:'safe',aim:'enemy'}}]};
  const participants=[{strategy,talents:{fire13:1}},...Array.from({length:5},()=>({strategy:hold}))];
  const replay=runScenario({seed:224,participants},(scene,grid,engine)=>{
    const {shooter,target}=openRange(scene,grid);
    assert.equal(engine.inspectGameShot(shooter,target,0),'direct');
    shooter.volleyUntil=300;
    const before=structuredClone(shooter);
    assert.notEqual(engine.inspectGameShot(shooter,target,0),'direct');
    const actual=engine.polarEnemyAim(shooter,target);
    assert.ok(Math.abs(actual)>0 && Math.abs(actual)<4*Math.PI/180);
    assert.equal(engine.inspectGameShot(shooter,target,actual),'direct');
    assert.equal(engine.previewGameShot(scene,shooter,actual,target.id).shotOutcome,'enemy');
    assert.deepEqual(shooter,before);
    assert.equal(scene.bullets.length,0);
    assert.equal(target.hp,1);
  });
  assert.equal(replay.ruleVersion,'polar-v5');
  assert.equal(replay.decisions[0][0].rule,0);
  assert.equal(replay.decisions[0][0].ammo,4);
  assert.ok(replay.events.some(e=>e.type==='fire' && e.volley && e.tick===1));
  assert.ok(replay.events.some(e=>e.type==='hit' && e.slot===1 && e.volley && e.tick<72));
  assert.equal(replay.events.filter(e=>e.type==='fire' && e.volley).length,1);
});

test('a polar volley is unsafe when the other path reflects into the shooter',()=>{
  const participants=Array.from({length:6},()=>({strategy:hold}));
  const stop=Symbol();
  assert.throws(()=>runScenario({seed:224,participants},(scene,grid,engine)=>{
    const {shooter,target}=openRange(scene,grid,2);
    shooter.volleyUntil=300;
    assert.equal(engine.inspectGameShot(shooter,target,0),'direct');
    // A short obstacle intercepts the positive 4-degree path only.
    const wall={x1:shooter.x+94,y1:shooter.y+4,x2:shooter.x+94,y2:shooter.y+30};
    scene.walls.push(wall);
    for(const nearby of grid.wallsByCell)nearby.push(wall);
    const prediction=engine.previewGameShot(scene,shooter,0,target.id);
    assert.equal(prediction.shotOutcome,'enemy');
    assert.equal(prediction.shotWouldHitSelf,true);
    assert.equal(engine.inspectGameShot(shooter,target,0),'unsafe');
    throw stop;
  }),e=>e===stop);
});

test('polar reserve inherits cooldown and waits for the last burst projectile',()=>{
  const participants=Array.from({length:6},()=>({strategy:hold}));
  const stop=Symbol();
  assert.throws(()=>runScenario({seed:224,participants},(scene,grid,engine)=>{
    const {shooter}=openRange(scene,grid);
    shooter.talents={tactic13:1};
    shooter.firstReserve=false; // The first free reserve has already been spent.
    assert.equal(equipPolarItem(shooter,'shotgun'),'equipped');
    assert.equal(equipPolarItem(shooter,'gatling'),'reserved');
    assert.equal(engine.polarFire(shooter),true);
    assert.deepEqual([shooter.weapon,shooter.weaponAmmo,shooter.reserve],['gatling',7,null]);
    assert.equal(shooter.switchReady,24);
    assert.equal(shooter.fireReady,42);
    assert.equal(equipPolarItem(shooter,'laser'),'reserved');
    assert.equal(engine.polarSwap(shooter),false);
    scene.physicsTickCount=41;
    assert.equal(engine.polarFire(shooter),false);
    scene.physicsTickCount=42;
    assert.equal(engine.polarFire(shooter),true);
    for(let tick=43;tick<78;tick++){
      scene.physicsTickCount=tick;
      engine.polarTimers(shooter,tick);
      assert.equal(shooter.weapon,'gatling');
      assert.equal(engine.polarSwap(shooter),false);
    }
    scene.physicsTickCount=78;
    engine.polarTimers(shooter,78);
    assert.equal(scene.bullets.filter(b=>b.type==='gatling').length,7);
    assert.deepEqual([shooter.weapon,shooter.weaponAmmo,shooter.reserve],['laser',1,null]);
    assert.equal(shooter.fireReady,102);
    assert.equal(engine.polarFire(shooter),false);
    assert.deepEqual(engine.polarEvents.filter(e=>e.type==='switch').map(e=>[e.tick,e.automatic]),[[0,true],[78,true]]);
    scene.physicsTickCount=102;
    assert.equal(engine.polarFire(shooter),true);
    throw stop;
  }),e=>e===stop);
});

for(const scenario of [
  {name:'wounded tank skips an expiring pack and collects the reachable pack of the same type',hp:2,weapon:'shotgun',item:'smallHealth'},
  {name:'healthy tank passes a health pack to equip a weapon',hp:3,weapon:null,item:'laser'},
  {name:'armed healthy tank can collect a reserve weapon',hp:3,weapon:'shotgun',reserve:true,item:'laser'}
]){
  test('while opponents await respawn, '+scenario.name,()=>{
    const {hp,weapon,item,reserve}=scenario;
    const alone={field:'aliveEnemyCount',op:'eq',value:0};
    const strategy={...hold,rules:[
      {when:[alone,{field:'enemyHp',op:'gte',value:0}],do:hold.fallback},
      {when:[{field:'aliveEnemyCount',op:'eq',value:1},{field:'enemyHp',op:'eq',value:3}],
        do:{move:'hold',aim:'enemy',aimTarget:'other1',shoot:'never'}},
      {when:[alone,{field:'hp',op:'eq',value:hp},hp<3
        ?{field:'powerupExpiresMs',powerup:item,op:'gte',value:1000}
        :{field:'tankAlive',slot:1,op:'eq',value:false},
        {field:'powerupEtaMs',powerup:item,op:'lte',value:5000}],
        do:{move:'collect',...(hp<3?{powerup:item}:{}),aim:'enemy',shoot:'safe'}},
      {when:[alone,{field:'physicsTick',op:'gte',value:180}],
        do:{move:'hold',shoot:'safe',minDurationMs:5000}}
    ]};
    const participants=Array.from({length:6},()=>({strategy:hold}));
    participants[0]={strategy,talents:reserve?{tactic13:1}:{}};
    const respawnTick=300;
    let packCell;
    const replay=runScenario({seed:224,participants},(state,grid)=>{
      const [actor,...opponents]=state.tanks;
      Object.assign(actor,{hp,weapon,weaponAmmo:weapon?1:0,shieldUntil:0,shieldTimer:0,fireReady:0,fireTimer:0});
      for(const opponent of opponents)Object.assign(opponent,{
        alive:false,hp:0,lives:opponent.id===1?1:0,
        respawnTick:opponent.id===1?respawnTick:null,eliminatedTick:opponent.id===1?null:0
      });
      const start=grid.tile(actor),next=grid.adjacent[start][0];
      const pickup=(cell,type)=>({...grid.center(cell),r:Math.floor(cell/13),c:cell%13,type,expiresAt:respawnTick});
      if(hp<3){
        packCell=grid.distance[start].findIndex(steps=>steps===2);
        state.powerups=[{...pickup(next,item),expiresAt:10},pickup(packCell,item)];
      }else state.powerups=[pickup(start,'smallHealth'),pickup(next,item)];
    });
    const solo=replay.decisions[0].filter(d=>d.tick<respawnTick);
    assert.ok(solo.some(d=>d.rule===2 && d.observations.moveGoal?.item===item));
    assert.ok(solo.some(d=>d.rule===3),'the solo rule must be locked across the scheduled respawn');
    assert.ok(solo.every(d=>d.rule!==0 && d.fireReason==='disabled' && d.moveTarget==null && d.aimTarget==null &&
      d.observations.targetHp==null && d.observations.targetLives==null));
    assert.ok(!replay.events.some(e=>e.tick<respawnTick && e.slot===0 && e.type==='fire'));
    const collected=replay.events.find(e=>e.tick<respawnTick && e.slot===0 &&
      (hp<3?e.type==='heal' && e.typeId===item:e.type==='pickup' && e.weapon===item));
    assert.ok(collected,'pickup must occur before the opponent respawns');
    const opening=replay.frames[0].tanks[0];
    const after=replay.frames.find(f=>f.tick>=collected.tick).tanks[0];
    assert.ok(Math.hypot(opening[1]-after[1],opening[2]-after[2])>20);
    if(hp<3){
      const {tick,observations}=solo[0];
      assert.equal(tick,1);
      assert.equal(observations.inputs.find(i=>i.field==='powerupExpiresMs').value,Math.round((respawnTick-tick)*1000/60));
      assert.equal(observations.moveGoal.cell,packCell);
      assert.ok(Math.hypot(after[1]-observations.moveGoal.x,after[2]-observations.moveGoal.y)<26);
    }
    assert.equal(after[8],3);
    assert.equal(after[6],hp<3 || reserve?weapon:item);
    assert.equal(after[9],reserve?item:null);
    assert.ok(replay.events.some(e=>e.tick===respawnTick && e.type==='respawn' && e.slot===1));
    const resumed=replay.decisions[0].find(d=>d.tick>=respawnTick);
    assert.equal(resumed?.rule,1);
    assert.ok(resumed.tick<respawnTick+4);
    assert.equal(resumed.aimTarget,1);
    assert.deepEqual(resumed.observations.inputs.map(input=>input.value),[1,3]);
  });
}

test('the last live opponent dying interrupts an ongoing combat rule',()=>{
  const strategy={...hold,rules:[
    {when:[{field:'aliveEnemyCount',op:'eq',value:1}],do:{move:'hold',aim:'enemy',shoot:'never',minDurationMs:5000}},
    {when:[{field:'aliveEnemyCount',op:'eq',value:0}],do:{move:'collect',shoot:'safe'}}
  ]};
  const participants=[{strategy},...Array.from({length:5},()=>({strategy:hold}))];
  const replay=runScenario({seed:224,participants},(state,grid)=>{
    const [actor,opponent,...eliminated]=state.tanks;
    for(const t of eliminated)Object.assign(t,{alive:false,hp:0,lives:0,eliminatedTick:0});
    Object.assign(opponent,{hp:1,lives:2,shieldUntil:0,shieldTimer:0});
    state.bullets=[{x:opponent.x,y:opponent.y,vx:100,vy:0,radius:3.2,type:'normal',ownerId:actor.id,age:0,life:1}];
    const cell=grid.adjacent[grid.tile(actor)][0];
    state.powerups=[{...grid.center(cell),r:Math.floor(cell/13),c:cell%13,type:'laser',expiresAt:300}];
  });
  assert.ok(replay.events.some(e=>e.tick===1 && e.type==='kill' && e.victim===1 && e.respawnTick===301));
  const first=replay.decisions[0][0];
  assert.equal(first.rule,0);assert.equal(first.aimTarget,1);
  const collection=replay.events.find(e=>e.type==='pickup' && e.slot===0 && e.weapon==='laser');
  assert.ok(collection && collection.tick<301,'pickup must precede the end of the 5000 ms combat lock');
});

test('paired rounds hit each victim once, expire and cannot chain; lethal guard survives once per match',()=>{
  const p=tanks(),group=new Set();
  p[0].talents.fire13=1;
  polarDamage(p[1],p[0],'normal',false,200);
  assert.equal(volleyActive(p[0],499),true);
  assert.equal(volleyActive(p[0],500),false);
  assert.equal(acceptProjectile(p[1],group),true);
  assert.equal(acceptProjectile(p[1],group),false);
  assert.equal(acceptProjectile(p[2],group),true);
  polarDamage(p[2],p[0],'normal',true,1200);
  assert.equal(p[2].hp,2);
  assert.equal(volleyActive(p[0],1200),false);
  const s=p[4];s.hp=1;s.talents.body13=1;
  assert.equal(polarDamage(s,p[0],'normal',false,350),'escape');
  assert.equal(s.hp,1);
  assert.equal(acceptProjectile(s),false);
  s.shieldTimer=0;
  assert.equal(polarDamage(s,p[0],'normal',false,410),'kill');
  Object.assign(s,{alive:true,hp:1});
  assert.equal(polarDamage(s,p[0],'normal',false,800),'kill');
});

test('reserve preserves ammunition, rejects a third pickup and inherits firing cooldown',()=>{
  const t={talents:{tactic13:1},switchReady:40,fireReady:200,weapon:null};
  assert.equal(equipPolarItem(t,'shotgun'),'equipped');
  assert.equal(equipPolarItem(t,'laser'),'reserved');
  assert.equal(equipPolarItem(t,'missile'),undefined);
  assert.equal(swapPolarItem(t,39,24),false);
  assert.equal(swapPolarItem(t,50,24),true);
  assert.equal(t.weapon,'laser');assert.deepEqual(t.reserve,{type:'shotgun',ammo:1});
  assert.equal(t.fireReady,200);
  Object.assign(t,{weapon:'gatling',weaponAmmo:3,burst:true});
  assert.equal(swapPolarItem(t,100,24),false);
  t.burst=false;assert.equal(swapPolarItem(t,100,24),true);
  assert.equal(t.reserve.ammo,3);
});

test('six spawn cells are separated and the map has no objective for 40 seeds',()=>{
  for(let seed=1;seed<=40;seed++){
    let state=seed;
    const random=()=>((state=(1664525*state+1013904223)>>>0)/4294967296);
    const {starts,routing,dim}=createPolarMap(random,createArenaGrid,seed);
    assert.deepEqual([dim.cols,dim.rows,dim.cellSize],[13,9,66]);
    assert.equal(routing.objective,undefined);assert.equal(new Set(starts).size,6);
    assert.ok(starts.every((id,i)=>starts.slice(0,i).every(other=>routing.distance[id][other]>=4)));
  }
});

test('legacy occupier resolves to nearest living opponent; leader still prefers lives',()=>{
  const p=tanks();p[3].lives=10;p[0].lives=p[1].lives=p[2].lives=8;
  assert.equal(resolvePolarTarget(p[0],p,'other5'),p[5]);
  assert.equal(resolvePolarTarget(p[0],p,'occupier'),p[1]);
  assert.equal(resolvePolarTarget(p[0],p,'leader'),p[3]);
});

test('six fixed strategies reproduce public frames, winning places and private target decisions',()=>{
  const participants=Array.from({length:6},()=>({strategy:hold}));
  participants[0]={strategy:{...hold,rules:[{when:[{field:'tankAlive',slot:5,op:'eq',value:true}],
    do:{move:'hold',aim:'enemy',aimTarget:'other5',shoot:'never'}}]}};
  participants[1]={strategy:{...hold,rules:[{when:[
    {field:'tankAimDeg',slot:0,op:'gte',value:0},
    {field:'tankCooldownMs',slot:0,op:'gte',value:1}
  ],do:{move:'hold',shoot:'never'}}]}};
  participants[2]={strategy:{...hold,rules:[{when:[{field:'objectiveActive',op:'eq',value:false}],
    do:{move:'capture',aim:'enemy',shoot:'safe'}}],fallback:hold.fallback}};
  const r=runPolarMatch({seed:224,participants});
  assert.ok(r.decisions[2].every(d=>d.rule===null && d.move==='hold'));
  assert.equal(r.durationTicks,14400);assert.equal(r.outcome,'timeout');
  assert.deepEqual(r.places,[1,1,1,1,1,1]);assert.equal(r.frames[0].powerups.length,2);
  assert.equal(r.frames[0].tanks.length,6);assert.deepEqual(r.frames[0].tanks.map(t=>t[8]),[3,3,3,3,3,3]);
  assert.ok(r.frames.every(f=>f.powerups.filter(p=>!p[2].endsWith('Health')).length<=4 && f.powerups.filter(p=>p[2].endsWith('Health')).length<=2 && !('decisions' in f)));
  assert.equal(r.events.filter(e=>e.type==='spawn' && e.tick===0 && e.shieldUntil===60).length,6);
  assert.equal(r.events.filter(e=>e.type==='drop' && e.tick===0).length,2);
  assert.equal(new Set(r.events.filter(e=>e.type==='drop' && !e.weapon.endsWith('Health')).map(e=>e.weapon)).size,4);
  const packs=r.events.filter(e=>e.type==='drop' && e.weapon.endsWith('Health'));
  assert.equal(packs[0].tick,900);assert.ok(packs.every(e=>e.tick%900===0 && e.tick<14400));
  assert.deepEqual(r.frames[0].tanks.map(t=>t[11]),Array(6).fill(10));
  assert.ok(!r.events.some(e=>e.type==='countdown'||e.type==='activate'));assert.equal(r.map.objective,undefined);
  assert.ok(r.decisions[0].some(d=>d.aimTarget===5 && d.rule===0));
  const [turret,cooldown]=r.decisions[1][0].observations.inputs;
  const bodyDeg=(r.frames[0].tanks[0][3]*180/Math.PI+360)%360;
  const turned=Math.abs(((turret.value-bodyDeg+540)%360)-180);
  assert.ok(turned>3.5 && turned<5);
  assert.ok(Math.abs(cooldown.value-(78-1)*1000/60)<1e-7);
  const replay=runPolarMatch({seed:224,participants});
  assert.deepEqual(r.frames,replay.frames);
  assert.deepEqual(r.decisions,replay.decisions);
});


test('pursuit and retreat compare both completed displacements',()=>{
  const actor={motion:{x0:0,y0:0,x1:2,y1:0}};
  const fleeing={motion:{x0:10,y0:0,x1:14,y1:0}};
  assert.equal(rangeChange(actor,fleeing),2);
  const parallel={motion:{x0:0,y0:10,x1:2,y1:10}};
  assert.equal(rangeChange(actor,parallel),0);
  assert.equal(rangeChange(actor,{x:10,y:0}),-2);
});

test('v5 field stock duplicates only the first collected attack item with independent ammo',()=>{
  for(const type of ['shotgun','gatling','laser','missile']){
    const [t]=tanks();
    Object.assign(t,{firstReserve:true,talents:{tactic13:1},switchReady:0,fireReady:35});
    assert.equal(equipPolarItem(t,type),'stocked');
    t.weaponAmmo--;
    assert.deepEqual(t.reserve,{type,ammo:type==='gatling'?7:1});
    assert.equal(equipPolarItem(t,'laser'),undefined);
    t.weapon=null;
    assert.equal(swapPolarItem(t,20,8),true);
    assert.equal(t.fireReady,35);
    t.weapon=null;
    assert.equal(equipPolarItem(t,type),'equipped');
    assert.equal(t.reserve,null);
  }
  assert.throws(()=>runPolarMatch({ruleVersion:'unknown'}),/version/);
});

test('field stock respects v4 snapshots, first pickup, readiness and respawn',()=>{
  const participants=Array.from({length:6},()=>({strategy:hold,talents:{tactic13:1}}));
  const stop=Symbol();
  for(const ruleVersion of ['polar-v4','polar-v5']){
    assert.throws(()=>runScenario({seed:224,participants,ruleVersion},(scene,grid,engine)=>{
      const {shooter:t}=openRange(scene,grid);
      engine.polarLoadout(t,0);
      assert.equal(engine.polarPickUp(t,{type:'largeHealth'}),false);
      assert.equal(engine.polarPickUp(t,{type:'gatling'}),true);
      assert.equal(t.reserve?.ammo,ruleVersion==='polar-v5'?7:undefined);
      assert.equal(t.switchReady,24);
      assert.equal(engine.polarFire(t),false);
      assert.equal(engine.polarEvents.filter(e=>e.type==='pickup').length,1);
      engine.polarLoadout(t,100);
      assert.equal(engine.polarPickUp(t,{type:'laser'}),true);
      assert.equal(t.reserve,null);
      throw stop;
    }),e=>e===stop);
  }
});
