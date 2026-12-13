import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {frontlineEffects,frontlineTalents,sharedTurnEffects,legacyFrontlineEffects,validateFrontlineTalents} from '../src/frontline-talents.mjs';
import {createFrontlineMatch,advanceFrontlineMatch,frontlineReview,startRound,updateFrontlineObjective} from '../src/frontline-engine.mjs';
import {attack,advanceShots,HZ} from '../src/frontline-engine-combat.mjs';
import {frontlineSettings} from '../src/frontline-versions.mjs';
import {getFrontlineReview} from '../src/frontline-store-queue.mjs';
import {drawFrontlineBot} from '../src/frontline-bots.mjs';

const hold={version:'frontline-v1',rules:[],fallback:{move:'hold',fire:false}};
const page=tree=>Object.fromEntries([1,2,3,4,5,6,7,13].map(i=>[tree+i,i===13?1:i===7?2:3]));
const near=(n,v)=>assert.ok(Math.abs(n-v)<1e-8,n+' ≠ '+v);
function setup(nodes={},version='frontline-v3'){
  const team=id=>({id,slots:Array.from({length:5},(_,i)=>({name:id+i,weapon:'machinegun',strategy:hold,
    talents:nodes,effects:(['frontline-v6','frontline-v7','frontline-v8'].includes(version)?frontlineEffects:sharedTurnEffects)(nodes,'machinegun')}))});
  const s=createFrontlineMatch({seed:91,teams:[team('A'),team('B')],mapId:'salt-court',
    firstAttack:'A',rulesSnapshot:frontlineSettings(version)});
  const r=s.round,m=s.map,[a,,,,,b,c]=r.tanks;
  m.walls=[];r.packs=[];r.tick=1;
  for(const t of r.tanks)Object.assign(t,{hp:0,respawnTick:10000,angle:0,turret:0,command:{fire:false}});
  Object.assign(a,{x:30,y:20,hp:3});Object.assign(b,{x:35,y:20,hp:3});Object.assign(c,{x:30,y:30,hp:3});
  return {s,r,m,a,b,c};
}
const talents=r=>r.events.filter(x=>x.type==='talent');

test('all shared nodes have a published effect, weapon scope and a legal talent path',()=>{
  assert.equal(frontlineTalents.length,39);
  for(const tree of ['fire','body','tactic']){
    assert.equal(validateFrontlineTalents(page(tree),21),null);
    assert.ok(validateFrontlineTalents(page(tree),20));
  }
  let changed=0;
  for(const t of frontlineTalents){
    const nodes={[t.id]:1};
    assert.ok(t.applicable&&t.description&&t.effect&&t.weapons.length);
    const equipped=frontlineEffects(nodes,t.weapons[0]);
    assert.notDeepEqual(equipped,frontlineEffects({},t.weapons[0]));
    if(t.conditional){
      changed++;
      assert.equal(equipped[t.effect],t.tier===6?true:t.perRank/100);
    }else near(equipped[t.effect],1+(t.effect==='reload'?-1:1)*t.perRank/100);
    if(t.conditional && !['body4','body6','body8','body9'].includes(t.id))
      assert.deepEqual(legacyFrontlineEffects(nodes),legacyFrontlineEffects({}));
    for(const wrong of ['shield','laser'].filter(w=>!t.weapons.includes(w))){
      assert.ok(t.inactiveReason);
      assert.deepEqual(frontlineEffects(nodes,wrong),frontlineEffects({},wrong));
    }
  }
  assert.equal(changed,18);
});

test('survival changes one lethal contact, preserves capture, then permits even a same-tick kill',()=>{
  const {s,r,m,a,b}=setup(page('body'));
  const hit=()=>{
    r.projectiles.push({owner:b.id,teamId:b.teamId,x:a.x-1.1,y:a.y,angle:0,speed:31,kind:'shotgun',volley:12,bounces:0});
    advanceShots(r,m,{});
  };
  a.hp=1;m.target={x:a.x,y:a.y,r:1};
  hit();
  assert.equal(a.hp,1);assert.equal(a.stats.deaths,0);
  updateFrontlineObjective(r,m);assert.equal(r.capture,1);
  hit();
  assert.equal(a.hp,0);assert.equal(a.stats.deaths,1);assert.equal(b.stats.kills,1);
  assert.deepEqual(talents(r).map(e=>[e.talentId,e.count,e.hp]),[['body13',1,1]]);
  assert.equal(frontlineReview(s,'A')[0].decisions[0].effect,'survive');
  assert.equal(frontlineReview(s,'B')[0].decisions.length,0);
  a.respawnTick=2;advanceFrontlineMatch(s,1);
  assert.equal(a.stats.revives,1);
  Object.assign(a,{hp:1,x:30,y:20});hit();assert.equal(a.hp,0);
  s.rounds.push({});startRound(s);
  assert.equal(s.round.tanks.find(t=>t.id===a.id).talent.saved,false);
});

test('aiming at another visible tank requires a prior shot, consumes one reload and never bypasses nextFire',()=>{
  const {s,r,m,a,b,c}=setup({fire13:1});
  const aim=(target,fire=false,extra={})=>attack(r,m,a,{fire,...extra},target);
  aim(c);aim(b);aim(null);assert.equal(talents(r).length,0);
  aim(b,true);assert.equal(a.ammo,9);
  r.tick++;aim(null);aim(b);assert.equal(talents(r).length,0);
  aim(c,true);
  near(a.turret,5*1.30/HZ);assert.equal(a.ammo,9);assert.equal(a.talent.retargets,1);
  assert.equal(a.talent.pending,true);
  const cooldown=a.talent.ready;
  const recovered=JSON.parse(JSON.stringify(s));
  for(const state of [s,recovered]){
    const r=state.round,[t,,,,,e,f]=r.tanks;
    attack(r,state.map,t,{reload:true},e);
    assert.equal(t.reloadUntil-r.tick,4*HZ);
    attack(r,state.map,t,{fire:true},f);
    assert.equal(t.ammo,9);assert.equal(t.talent.ready,cooldown);
    r.tick=t.reloadUntil-1;attack(r,state.map,t,{fire:true},e);assert.equal(t.ammo,9);
    assert.notEqual(t.reloadUntil,0);
    r.tick++;t.turret=0;attack(r,state.map,t,{fire:true},e);
    assert.equal(t.reloadUntil,0);assert.equal(t.ammo,9);
    attack(r,state.map,t,{fire:true},f);assert.equal(t.talent.retargets,1);
    assert.deepEqual(talents(r).map(e=>[e.effect,e.count,e.reloadSaved]),[['retarget',1,undefined],['reload',1,1]]);
  }
  assert.equal(JSON.stringify(s),JSON.stringify(recovered));
});

test('turning to a new target shortens an ongoing reload once, preserving the remaining cooldown',()=>{
  const {r,m,a,b,c}=setup(page('fire'));
  a.ammo=1;attack(r,m,a,{fire:true},b);
  const deadline=a.reloadUntil;
  r.tick+=5;attack(r,m,a,{fire:true},c);
  const shortened=deadline-Math.floor((deadline-r.tick)/5);
  assert.equal(a.reloadUntil,shortened);
  attack(r,m,a,{fire:true},b);attack(r,m,a,{fire:true},c);
  assert.equal(a.reloadUntil,shortened);
  assert.equal(a.talent.pending,false);
  assert.deepEqual(talents(r).map(e=>e.targetId),[c.id,a.id]);
});

test('a stored charge and a fresh retarget cannot discount the same manual reload twice',()=>{
  const {r,m,a,b,c}=setup({fire13:1});
  attack(r,m,a,{fire:true},b);
  r.tick+=HZ;c.y=b.y;c.x=b.x+5;
  attack(r,m,a,{fire:true},c);
  assert.equal(a.talent.pending,true);
  r.tick+=10*HZ;
  attack(r,m,a,{reload:true},b);
  assert.equal(a.reloadUntil-r.tick,4*HZ);
  assert.equal(talents(r).filter(e=>e.effect==='reload').length,1);
  assert.equal(a.talent.pending,true);
  r.tick=a.reloadUntil;attack(r,m,a,{fire:true},b);
  r.tick++;attack(r,m,a,{reload:true},b);
  assert.equal(a.reloadUntil-r.tick,4*HZ);
  assert.deepEqual(talents(r).filter(e=>e.effect==='reload').map(e=>e.count),[1,2]);
});

test('pack assistance chooses low health, then distance, then slot, without chaining or reviving',()=>{
  const {s,r,m,a,b}=setup(page('tactic'));
  const [,d,e,f,g]=r.tanks;
  const take=()=>{
    r.packs=[{id:'s',x:a.x,y:a.y,heal:1,respawn:10,readyTick:0}];
    a.hp=2;advanceFrontlineMatch(s,1);
  };
  Object.assign(b,{x:30,y:22,hp:1});Object.assign(d,{x:33.6,y:20,hp:1});
  Object.assign(g,{x:29,y:20,hp:0});m.walls=[{x:31.5,y:19,w:.5,h:2}];
  take();assert.equal(a.talent.aided,false);assert.equal(d.hp,1);
  assert.equal(g.hp,0);assert.equal(b.hp,1);
  m.walls=[];
  Object.assign(e,{x:27,y:20,hp:1});Object.assign(f,{x:30,y:17,hp:1});
  take();assert.equal(e.hp,2);assert.equal(f.hp,1);assert.equal(d.hp,1);
  assert.equal(e.talent.aided,false);assert.equal(a.talent.aided,true);
  take();assert.equal(f.hp,1);
  assert.deepEqual(talents(r).map(v=>[v.tankId,v.targetId,v.hp]),[[a.id,e.id,2]]);
  assert.equal(frontlineReview(s,'A')[0].decisions.filter(d=>d.effect==='aid').length,1);
  s.rounds.push({});startRound(s);assert.equal(s.round.tanks.find(t=>t.id===a.id).talent.aided,false);
});

test('conditional fire bonuses apply only at their stated moment',()=>{
  const {r,m,a,b,c}=setup({fire4:1,fire6:1,fire10:1,fire11:1,fire12:1});
  attack(r,m,a,{},c);near(a.turret,5*1.06/HZ);
  a.turret=0;b.x=a.x+15;attack(r,m,a,{fire:true},b);
  near(r.projectiles[0].speed,32*1.02);
  r.tick++;attack(r,m,a,{},c);near(a.turret,5*1.04/HZ);
  r.tick+=2*HZ;a.turret=0;a.x+=5;
  attack(r,m,a,{fire:true},b);near(r.projectiles[1].speed,32*1.03);
  r.tick+=2*HZ+1;attack(r,m,a,{reload:true},c);near(a.turret,5*1.05/HZ);
});

test('movement bonuses sample only sighted enemies, usable packs and current life conditions',()=>{
  const {s,r,m,a,b,c}=setup({body11:1,body12:1,tactic2:1,tactic5:1,tactic7:1,tactic12:1});
  r.tick=3*HZ+1;
  const move=()=>{
    const old=a.x;
    a.angle=0;a.waypoint={x:50,y:20};advanceFrontlineMatch(s,1);
    return (a.x-old)*HZ/r.rules.speed;
  };
  a.hp=1;m.walls=[{x:33,y:18,w:.5,h:4},{x:28,y:25,w:6,h:.5}];
  r.packs=[{x:36,y:20,id:'a',heal:1,readyTick:0,respawn:15}];
  near(move(),1.03);
  m.walls=[];near(move(),1.09);
  r.packs[0].x=a.x;near(move(),1.09);assert.equal(a.hp,2);
  r.tick++;a.angle=0;a.waypoint={x:a.x,y:32};advanceFrontlineMatch(s,1);
  near(a.angle,6*(1+.04+.05)/HZ);
  b.hp=c.hp=0;a.hp=0;a.respawnTick=r.tick+1;
  advanceFrontlineMatch(s,1);Object.assign(a,{x:30,y:20,command:{fire:false}});
  near(move(),1.04);
});

test('v2 ignores v3-only bonuses even if a newer talent page is supplied for comparison',()=>{
  const {s,r,m,a,c}=setup({fire4:3,fire13:1},'frontline-v2');
  assert.equal(s.version,'frontline-v2');assert.ok(!('talent' in a));
  attack(r,m,a,{},c);near(a.turret,5/HZ);
});

test('segmented review projects only the selected team and slot without leaking private fields',async()=>{
  const {s,r,a}=setup(page('tactic'));
  Object.assign(r.tanks[1],{x:33,y:20,hp:2});
  a.hp=1;r.packs=[{x:a.x,y:a.y,id:'test',heal:2,respawn:10,readyTick:0}];
  advanceFrontlineMatch(s,1);
  const [own]=frontlineReview(s,'A')[0].decisions;
  assert.equal(own.effect,'aid');
  const decisions=[{...own,visibleEnemies:['private'],order:{plan:'private'}},
    {...own,teamId:'B'},{...own,slot:2}];
  const part=gzipSync(JSON.stringify([{number:1,decisions},{number:2,decisions}]));
  const db={async query(sql){
    return sql.includes('frontline_segments')?{rows:[{part}]}:{rows:[{slot:0,team_id:'A',segment:1,rounds:2}]};
  }};
  const projected=await getFrontlineReview(db,'owner','match',new URLSearchParams('round=1&slot=1'));
  assert.deepEqual(JSON.parse(JSON.stringify(projected.decisions)),[
    {type:'talent',talentId:'tactic13',effect:'aid',t:.1,count:1,slot:1,hp:3,targetSlot:2,targetHp:3,x:30,y:20}
  ]);
});

test('current rules restore the same talent charges, frames and reviews across serialized simulation slices',()=>{
  const teams=[drawFrontlineBot(1),drawFrontlineBot(4)];
  for(const team of teams){
    for(const [i,t] of team.slots.entries()){
      t.talents=page(['body','fire','tactic','fire','body'][i]);
      t.effects=frontlineEffects(t.talents,t.weapon);
    }
  }
  const s=createFrontlineMatch({teams,seed:8125,mapId:'forge-lock'});
  assert.equal(s.version,'frontline-v8');
  let recovered=structuredClone(s);
  advanceFrontlineMatch(s,1200);
  for(const steps of [137,412,251,400]){
    recovered=JSON.parse(JSON.stringify(recovered));
    advanceFrontlineMatch(recovered,steps);
  }
  assert.ok([...s.rounds,s.round].some(r=>r?.events.some(e=>e.type==='talent')));
  assert.equal(JSON.stringify(recovered)===JSON.stringify(s),true);
});

test('v6 narrows permanent drive stacking and splits turret and chassis bonuses without revising earlier matches',()=>{
  const nodes={body1:3,body2:3,body3:3,tactic3:3,fire3:2,tactic10:1};
  const now=frontlineEffects(nodes,'machinegun');
  near(now.speed,1.075);near(now.turn,1.06);near(now.turretTurn,1.05);
  const old=sharedTurnEffects(nodes,'machinegun');
  near(old.speed,1.09);near(old.turn,1.11);assert.equal(old.turretTurn,undefined);
  for(const version of ['frontline-v3','frontline-v4','frontline-v5','frontline-v6']){
    const {r,m,a,c}=setup(nodes,version);
    attack(r,m,a,{},c);
    near(a.turret,5*(version==='frontline-v6'?1.05:1.11)/HZ);
  }
});

test('v6 launch, taking damage and being unseen depend on actual movement, contact and time',()=>{
  const {s,r,m,a,b,c}=setup({body4:1,body6:1,body8:1,body9:1},'frontline-v6');
  const move=()=>{
    const x=a.x;
    a.angle=0;a.waypoint={x:55,y:a.y};
    advanceFrontlineMatch(s,1);
    return (a.x-x)*HZ/r.rules.speed;
  };
  near(move(),1.03);
  r.tick=14;near(move(),1);
  r.projectiles.push({owner:b.id,teamId:b.teamId,x:a.x-1.1,y:a.y,angle:0,speed:31,kind:'shotgun',volley:1,bounces:0});
  advanceShots(r,m,{});assert.equal(a.hp,2);
  near(move(),1.02);
  r.tick=18;a.waypoint={x:a.x,y:32};
  advanceFrontlineMatch(s,1);near(a.angle,6*1.04/HZ);
  b.hp=c.hp=0;r.tick=78;
  near(move(),1.05);
  b.hp=3;near(move(),1.03);
});

test('v6 retarget shortens both clocks once, and the next shot uses the later clock',()=>{
  for(const [interval,loading,expected] of [[20,12,16],[12,21,17],[0,0,0]]){
    const {r,m,a,b,c}=setup({fire13:1},'frontline-v6');
    attack(r,m,a,{fire:true},b);
    r.tick++;c.x=b.x+2;c.y=b.y;
    a.nextFire=r.tick+interval;
    a.reloadUntil=loading?r.tick+loading:0;
    const at=r.tick;
    attack(r,m,a,{fire:true},c);
    assert.equal(a.talent.pending,false);
    assert.equal(talents(r).length,1);
    near(talents(r)[0].readySaved,(Math.max(interval,loading)-expected)/HZ);
    if(expected){
      assert.equal(r.volley,1);
      const ready=[a.nextFire,a.reloadUntil];
      attack(r,m,a,{fire:false},b);attack(r,m,a,{fire:false},c);
      assert.deepEqual([a.nextFire,a.reloadUntil],ready);
      r.tick=at+expected-1;attack(r,m,a,{fire:true},c);assert.equal(r.volley,1);
      r.tick++;attack(r,m,a,{fire:true},c);
    }
    assert.equal(r.volley,2);
    assert.equal(a.talent.lastShot.tick,at+expected);
    attack(r,m,a,{reload:true},b);
    assert.equal(a.reloadUntil,r.tick+5*HZ);
  }
});

test('v6 aid survives a checkpoint, waits for sight, expires and cannot stack, chain or survive death',()=>{
  const {s,r,m,a}=setup({tactic13:1},'frontline-v6');
  const mate=r.tanks[1];
  Object.assign(mate,{x:a.x+7.2,y:a.y,hp:1});
  m.walls=[{x:32,y:18,w:.5,h:4}];
  const pickup=()=>{
    r.packs=[{x:a.x,y:a.y,id:'test',heal:2,respawn:10,readyTick:0}];
    a.hp=2;advanceFrontlineMatch(s,1);
  };
  pickup();const until=a.talent.aidUntil;assert.equal(until,r.tick+8*HZ);
  pickup();assert.equal(a.talent.aidUntil,until);
  const saved=JSON.parse(JSON.stringify(s));
  saved.map.walls=[];saved.round.tick=until-1;
  advanceFrontlineMatch(saved,1);
  assert.equal(saved.round.tanks[1].hp,2);
  assert.equal(talents(saved.round).length,1);
  assert.equal(saved.round.tanks[1].talent.aidUntil,undefined);
  r.tick=until;m.walls=[];advanceFrontlineMatch(s,1);assert.equal(mate.hp,1);
  m.walls=[{x:32,y:18,w:.5,h:4}];
  pickup();assert.ok(a.talent.aidUntil>until);
  a.hp=0;a.respawnTick=r.tick+1;advanceFrontlineMatch(s,1);
  assert.equal(a.talent.aidUntil,undefined);
  Object.assign(a,{x:30,y:20});m.walls=[];pickup();assert.equal(mate.hp,2);
  pickup();assert.equal(mate.hp,2);assert.equal(talents(r).length,1);
});

test('v7 contested relief can follow a handoff outside the circle, resets on lost sight and survives slices',()=>{
  const {s,r,m,a,b}=setup({tactic13:1},'frontline-v7');
  m.target={x:35,y:20,r:4};
  const [ ,one,two]=r.tanks;
  Object.assign(b,{x:38,y:20});
  Object.assign(one,{hp:3,x:33,y:20});
  Object.assign(two,{hp:1,x:30,y:24});
  one.effects={};two.effects={};
  advanceFrontlineMatch(s,40);
  assert.equal(a.talent.reliefTicks,40);
  m.walls=[{x:31.4,y:19,w:.2,h:2}];
  advanceFrontlineMatch(s,1);
  assert.equal(a.talent.reliefTicks,0);
  m.walls=[];
  advanceFrontlineMatch(s,30);
  one.y=25;two.x=34;two.y=20;
  const clone=JSON.parse(JSON.stringify(s));
  advanceFrontlineMatch(s,29);
  assert.equal(two.hp,1);
  advanceFrontlineMatch(s,1);advanceFrontlineMatch(clone,30);
  assert.equal(two.hp,2);
  assert.equal(talents(r)[0].source,'relief');
  assert.deepEqual(talents(r),talents(clone.round));
  advanceFrontlineMatch(s,180);
  assert.equal(two.hp,2);
  assert.equal(talents(r).length,1);
});

test('v7 keeps the old machinegun and pickup-only aid locked to prior matches',()=>{
  for(const version of ['frontline-v6','frontline-v7','frontline-v8']){
    const {s,r,m,a,b}=setup({tactic13:1},version);
    assert.equal(a.ammo,version==='frontline-v6'?10:8);
    const mate=r.tanks[1];mate.effects={};
    Object.assign(mate,{hp:1,x:33,y:20});m.target={x:35,y:20,r:4};
    b.y=30;
    advanceFrontlineMatch(s,65);
    assert.equal(mate.hp,1);
    b.y=20;
    advanceFrontlineMatch(s,60);
    assert.equal(mate.hp,version==='frontline-v6'?1:2);
  }
});
