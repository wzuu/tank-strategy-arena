import {rangeChange} from '../src/polar-engine-motion.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createArenaGrid} from '../public/generated/engine.mjs';
import {createPolarMap} from '../src/polar-engine-map.mjs';
import {runPolarMatch} from '../src/polar-engine.mjs';
import {advancePolarObjective,polarStandings,resolvePolarTarget,ACTIVATE_TICK,DEADLINE_TICK} from '../src/polar-engine-rules.mjs';
import {polarDamage,acceptProjectile,volleyActive,equipPolarItem,swapPolarItem} from '../src/polar-engine-combat.mjs';

const ring={x:0,y:0,radius:10};
const tanks=()=>Array.from({length:6},(_,id)=>({id,x:100+id*20,y:0,hp:3,shieldTimer:0,alive:true,
  volleyReady:0,eliminatedTick:null,talents:{}}));
const scores=()=>Array(6).fill(0);
const hold={version:'polar-v1',rules:[],fallback:{move:'hold',shoot:'never'}};

test('only continuous exclusive whole seconds count, with the final tick included',()=>{
  const p=tanks(),capture=scores();
  p[0].x=0;
  advancePolarObjective(ACTIVATE_TICK,ring,capture,p);
  for(let i=1;i<=54;i++)advancePolarObjective(ACTIVATE_TICK+i,ring,capture,p);
  p[0].x=100;advancePolarObjective(ACTIVATE_TICK+55,ring,capture,p);
  p[0].x=0;
  for(let i=56;i<110;i++)advancePolarObjective(ACTIVATE_TICK+i,ring,capture,p);
  p[1].x=0;advancePolarObjective(ACTIVATE_TICK+110,ring,capture,p);
  assert.equal(capture[0],0);
  p[1].shieldTimer=1;
  for(let i=111;i<=218;i++)advancePolarObjective(ACTIVATE_TICK+i,ring,capture,p);
  p[0].x=100;advancePolarObjective(ACTIVATE_TICK+219,ring,capture,p);
  p[0].x=0;
  for(let i=220;i<232;i++)advancePolarObjective(ACTIVATE_TICK+i,ring,capture,p);
  assert.equal(capture[0],72);
  capture[0]=30*60-1;
  assert.equal(advancePolarObjective(DEADLINE_TICK,ring,capture,p),'capture');
});

test('birth at 2:00, elimination at 2:00, tied survivors and simultaneous final deaths',()=>{
  const p=tanks(),capture=[1800,720,720,0,0,0];
  p[0].hp=p[1].hp=1;
  assert.equal(polarDamage(p[0],p[3],'normal',false,7140),'kill');
  assert.equal(p[0].respawnTick,7200);
  assert.equal(p[0].eliminatedTick,null);
  assert.equal(polarDamage(p[1],p[3],'normal',false,7200),'kill');
  assert.equal(p[1].respawnTick,null);
  assert.equal(p[1].eliminatedTick,7200);
  const ranked=tanks();
  [8500,8100,7600].forEach((tick,i)=>Object.assign(ranked[i+3],{alive:false,eliminatedTick:tick}));
  assert.deepEqual(polarStandings(ranked,capture).map(r=>r.place),[1,2,2,4,5,6]);
  ranked[2].eliminatedTick=9000;ranked[2].alive=false;
  for(const t of ranked.slice(0,2)){t.hp=1;polarDamage(t,ranked[1-t.id],'normal',false,9500);}
  assert.equal(advancePolarObjective(9500,ring,capture,ranked),'mutual');
  assert.deepEqual(polarStandings(ranked,capture).map(r=>r.rank),[1,1,3,4,5,6]);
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

test('all six spawn cells and the ice objective satisfy route distances for 40 seeds',()=>{
  for(let seed=1;seed<=40;seed++){
    let state=seed;
    const random=()=>((state=(1664525*state+1013904223)>>>0)/4294967296);
    const {starts,routing,dim}=createPolarMap(random,createArenaGrid,seed);
    assert.deepEqual([dim.cols,dim.rows,dim.cellSize],[13,9,66]);
    const ds=starts.map(id=>routing.distance[id][routing.objectiveId]);
    assert.ok(Math.max(...ds)<255 && Math.max(...ds)-Math.min(...ds)<=3 && Math.min(...ds)>=3);
    assert.ok(starts.every((id,i)=>starts.slice(0,i).every(other=>routing.distance[id][other]>=4)));
  }
});

test('slot 5, the exclusive occupant and the living score leader are distinct targets',()=>{
  const p=tanks(),capture=scores();p[5].x=0;capture[3]=28*60;
  assert.equal(resolvePolarTarget(p[0],p,'other5',capture,ring,7300),p[5]);
  assert.equal(resolvePolarTarget(p[0],p,'occupier',capture,ring,7300),p[5]);
  assert.equal(resolvePolarTarget(p[0],p,'leader',capture,ring,7300),p[3]);
  p[5].shieldTimer=1;assert.equal(resolvePolarTarget(p[0],p,'occupier',capture,ring,7300),null);
});

test('six fixed strategies reproduce public frames, winning places and private target decisions',()=>{
  const participants=Array.from({length:6},()=>({strategy:hold}));
  participants[0]={strategy:{...hold,rules:[{when:[{field:'tankAlive',slot:5,op:'eq',value:true}],
    do:{move:'hold',aim:'enemy',aimTarget:'other5',shoot:'never'}}]}};
  participants[1]={strategy:{...hold,rules:[{when:[
    {field:'tankAimDeg',slot:0,op:'gte',value:0},
    {field:'tankCooldownMs',slot:0,op:'gte',value:1}
  ],do:{move:'hold',shoot:'never'}}]}};
  const r=runPolarMatch({seed:224,participants});
  assert.equal(r.durationTicks,14400);assert.equal(r.outcome,'timeout');
  assert.deepEqual(r.places,[1,1,1,1,1,1]);assert.equal(r.frames[0].powerups.length,2);
  assert.equal(r.frames[0].tanks.length,6);assert.deepEqual(r.frames[0].tanks.map(t=>t[8]),[3,3,3,3,3,3]);
  assert.ok(r.frames.every(f=>f.powerups.length<=4 && !('decisions' in f)));
  assert.equal(r.events.filter(e=>e.type==='spawn' && e.tick===0 && e.shieldUntil===60).length,6);
  assert.equal(r.events.filter(e=>e.type==='drop' && e.tick===0).length,2);
  assert.equal(new Set(r.events.filter(e=>e.type==='drop').map(e=>e.weapon)).size,4);
  assert.ok(r.events.some(e=>e.type==='countdown' && e.tick===6600));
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
