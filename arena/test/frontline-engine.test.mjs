import test from 'node:test';
import assert from 'node:assert/strict';
import {createFrontlineMatch,advanceFrontlineMatch,frontlineReplay,frontlineReview,observeFrontline,
  updateFrontlineObjective,drainFrontlineSlice} from '../src/frontline-engine.mjs';
import {HZ,attack,advanceShots,finishReload,EQUIPMENT} from '../src/frontline-engine-combat.mjs';
import {FRONTLINE_MAPS,cartPosition,distance} from '../src/frontline-maps.mjs';
import {canStand,nearestWall,rayCircle,moveCart} from '../src/frontline-physics.mjs';
import {drawFrontlineBot} from '../src/frontline-bots.mjs';
import {initial} from '../tools/frontline-sample.mjs';
import {frontlineRules} from '../src/frontline-rules.mjs';
import {projectilePositions} from '../public/frontline-projectiles.mjs';

const hold={version:'frontline-v1',rules:[],fallback:{move:'hold',fire:false}};
const team=id=>({id,name:id,slots:Array.from({length:5},(_,i)=>({
  name:id+'-'+i,weapon:'machinegun',strategy:hold,effects:{},skinId:'dawn'}))});
function match(mapId='salt-court', teams=[team('A'),team('B')]) {
  return createFrontlineMatch({seed:81,mapId,teams,firstAttack:teams[0].id});
}
function zoneFixture(mapId='salt-court') {
  const state=match(mapId), {map,round:r}=state;
  const spawn=new Map(r.tanks.map(t=>[t.id,{x:t.x,y:t.y}]));
  const place=(red,blue)=>{
    const center=r.cart??map.target;
    for(const t of r.tanks) {
      const n=t.color==='red'?red:blue;
      const a=t.slot*2*Math.PI/5+(t.color==='blue'?Math.PI/5:0);
      Object.assign(t,t.slot<=n?{x:center.x+4*Math.cos(a),y:center.y+4*Math.sin(a)}:spawn.get(t.id));
    }
  };
  const advance=n=>{for(let i=0;i<n;i++){r.tick++;updateFrontlineObjective(r,map);}};
  return {state,r,map,place,advance};
}

test('capture freezes, decays each missing tick and supports handover and last-tick victory',()=>{
  const {r,map,place,advance}=zoneFixture();
  const first=(r.rules.objectives.captureSeconds-2)*HZ;
  place(5,0);advance(first);assert.equal(r.capture,first);
  place(1,1);advance(HZ);assert.equal(r.capture,first);
  place(0,0);advance(HZ);assert.equal(r.capture,first-HZ);
  place(1,0);advance(HZ);
  [r.tanks[0].x,r.tanks[1].x]=[r.tanks[1].x,r.tanks[0].x];
  [r.tanks[0].y,r.tanks[1].y]=[r.tanks[1].y,r.tanks[0].y];
  advance(HZ);assert.equal(r.capture,first+HZ);
  r.tick=120*HZ-HZ;advance(HZ);
  assert.equal(r.reason,'captured');assert.equal(r.winnerTeamId,r.attackerId);assert.equal(r.overtime,false);
  const edge=zoneFixture();edge.place(0,0);
  Object.assign(edge.r.tanks[0],{x:map.target.x+map.target.r,y:map.target.y});
  edge.advance(1);assert.equal(edge.r.red,1);
});

test('capture overtime checks continuous absence, preserving the decayed progress after a return',()=>{
  const {r,place,advance}=zoneFixture();r.tick=120*HZ-1;r.capture=8*HZ;
  place(1,1);advance(1);assert.equal(r.overtime,true);
  place(0,0);advance(2*HZ-1);assert.equal(r.winnerTeamId,null);
  place(1,1);advance(1);assert.equal(r.absent,0);assert.equal(r.capture,8*HZ-(2*HZ-1));
  place(0,1);advance(2*HZ);assert.equal(r.winnerTeamId,r.defenderId);
  const empty=zoneFixture();empty.r.tick=120*HZ-1;empty.place(0,0);empty.advance(1);assert.equal(empty.r.reason,'time');
});

test('escort uses actual red count, stops for any defender, reverses on blue contact and follows the empty delay',()=>{
  for(let n=1;n<=5;n++){
    const {r,place,advance}=zoneFixture('frost-docks');
    place(n,0);advance(1);assert.ok(Math.abs(r.travel-r.course/(r.rules.objectives.cartTravelSeconds*HZ)*(1+(n-1)*.1))<1e-8);
  }
  const {r,map,place,advance}=zoneFixture('frost-docks');
  r.travel=12;r.cart=cartPosition(map.route,r.travel);
  place(5,1);advance(HZ);assert.equal(r.travel,12);assert.equal(r.direction,'contested');
  place(0,1);advance(1);assert.ok(r.travel<12);const blue=r.travel;
  place(0,0);advance(5*HZ-2);assert.equal(r.travel,blue);advance(1);assert.ok(r.travel<blue);
  // Blue leaves after red has already been absent for five seconds.
  place(0,1);advance(1);const absent=r.travel;place(0,0);advance(1);assert.ok(r.travel<absent);
  r.travel=0;r.cart=cartPosition(map.route,0);advance(1);assert.equal(r.travel,0);
});

test('escort line, overtime sudden loss, and cart cannot push a tank through a wall',()=>{
  const {r,map,place,advance}=zoneFixture('tundra-rail');
  r.travel=r.course;r.cart=cartPosition(map.route,r.travel);
  place(1,0);
  // A defender in the finish circle also contests the larger escort circle.
  Object.assign(r.tanks[5],map.target);
  r.tick=120*HZ-1;advance(1);assert.equal(r.winnerTeamId,null);assert.equal(r.overtime,true);
  place(0,1);advance(1);assert.equal(r.winnerTeamId,r.defenderId);
  const win=zoneFixture('frost-docks');win.r.travel=win.r.course;win.r.cart=cartPosition(win.map.route,win.r.course);
  win.place(1,0);win.advance(1);assert.equal(win.r.reason,'delivered');
  const narrow={...map,walls:[{x:0,y:0,w:100,h:20},{x:0,y:20.5,w:100,h:40}]};
  const obstacle=r.tanks[0];
  Object.assign(obstacle,{x:50,y:20.25});
  assert.equal(moveCart(r,narrow,{x:50,y:20}),false);
  assert.equal(obstacle.x,50);assert.equal(obstacle.y,20.25);
  const trailing=zoneFixture('frost-docks');
  trailing.place(0,0);trailing.r.tick=120*HZ;trailing.r.overtime=true;
  Object.assign(trailing.r.tanks[0],{x:trailing.r.cart.x-trailing.map.cartRadius,y:trailing.r.cart.y});
  trailing.advance(1);assert.equal(trailing.r.winnerTeamId,trailing.r.defenderId);
});

function duel(weapon) {
  const state=match(),{round:r}=state;
  const map={...state.map,walls:[],spawns:{red:{x:0,y:0,w:1,h:1},blue:{x:99,y:63,w:1,h:1}}};
  for(const t of r.tanks) Object.assign(t,{x:85,y:54,hp:0});
  const a=r.tanks[0],b=r.tanks[5];
  Object.assign(a,{x:10,y:30,hp:3,weapon,ammo:EQUIPMENT[weapon].size,turret:0});
  Object.assign(b,{x:12,y:30,hp:3});
  return {r,map,a,b,visible:{A:[b],B:[a]}};
}
const shoot=(r,map,t,target)=>attack(r,map,t,{fire:true},target);

test('a replay draws the actual wall contact between samples and preserves a shot born and lost within one sample',()=>{
  const {r,map,a,b,visible}=duel('machinegun');
  const frame={t:0,projectiles:[]};r.tick=2;
  map.walls=[{x:12,y:25,w:1,h:10}];b.hp=0;
  shoot(r,map,a,b);
  for(;r.tick<=5;r.tick++)advanceShots(r,map,visible);
  const next={t:.25,projectiles:r.projectiles,shotChanges:r.shotChanges};
  const at=t=>projectilePositions(map,frame,next,t/.25);
  assert.deepEqual(at(.04),[]);
  for(const [t,x] of [[.05,10],[.10,11.6],[.1125,12],[.125,11.6],[.20,9.2]]){
    assert.ok(Math.abs(at(t)[0].x-x)<.002);
  }
  const hit=duel('shotgun');hit.r.tick=2;shoot(hit.r,hit.map,hit.a,hit.b);
  advanceShots(hit.r,hit.map,hit.visible);
  const sample={t:.25,projectiles:hit.r.projectiles,shotChanges:hit.r.shotChanges};
  assert.equal(projectilePositions(hit.map,frame,sample,.06/.25).length,5);
  const ended=hit.r.shotChanges.filter(c=>c.type==='end').length;
  assert.ok(ended>=3);
  assert.equal(projectilePositions(hit.map,frame,sample,.10/.25).length,5-ended);
});

test('historical wall ricochets follow both bends with and without projectile IDs',()=>{
  const map={width:100,height:64,walls:[{x:12,y:0,w:1,h:64},{x:7,y:0,w:1,h:64}]};
  for(const identified of [true,false]){
    const p={kind:'machinegun',x:10,y:30,angle:0};
    const frame={t:0,projectiles:[{...p,...(identified?{id:'3/0',bounces:6}:{})}]};
    const next={t:.25,projectiles:[{...p,...(identified?{id:'3/0',bounces:4}:{})}]};
    for(const [f,x] of [[.125,11],[.25,12],[.5,10],[.75,8],[.875,9]]){
      assert.ok(Math.abs(projectilePositions(map,frame,next,f)[0].x-x)<.003);
    }
  }
});

test('five shotgun pellets independently hit, shield consumes one charge per volley at the nearest layer',()=>{
  const {a,b,r,map,visible}=duel('shotgun');
  shoot(r,map,a,b);assert.equal(r.projectiles.length,5);assert.equal(a.ammo,1);
  for(let tick=0;tick<2;tick++)advanceShots(r,map,visible);
  assert.equal(b.hp,0);assert.equal(a.stats.kills,1);assert.equal(b.respawnTick,10*HZ);
  const layered=duel('shotgun');Object.assign(layered.b,{x:16,shield:5});
  for(const [i,t] of layered.r.tanks.slice(6).entries())Object.assign(t,{hp:3,x:16.3+i*.15,y:30,shield:5});
  shoot(layered.r,layered.map,layered.a,layered.b);
  for(let i=0;i<5;i++)advanceShots(layered.r,layered.map,layered.visible);
  assert.deepEqual(layered.r.tanks.slice(5).map(t=>t.shield),[4,5,5,5,5]);assert.equal(layered.b.hp,3);
});

test('active reload does not bypass fire interval, shield lasts five hits and cooldown starts on its last interception',()=>{
  const {a,b,r,map}=duel('homing');
  shoot(r,map,a,b);assert.equal(a.ammo,1);r.tick=1;a.effects.reload=.5;
  attack(r,map,a,{reload:true,fire:true},b);
  r.tick=HZ+1;finishReload(a,r.tick);shoot(r,map,a,b);assert.equal(a.ammo,2);
  r.tick=2*HZ;shoot(r,map,a,b);assert.equal(a.ammo,1);
  const shield=duel('laser');Object.assign(shield.b,{x:17,weapon:'shield',ammo:0});
  attack(shield.r,shield.map,shield.b,{shield:true},null);
  for(let i=0;i<5;i++){
    shield.r.tick=i*2*HZ;
    shoot(shield.r,shield.map,shield.a,shield.b);assert.equal(shield.b.shield,4-i);
  }
  assert.equal(shield.b.hp,3);
  shield.r.tick+=10*HZ-1;attack(shield.r,shield.map,shield.b,{shield:true},null);assert.equal(shield.b.shield,0);
  shield.r.tick++;attack(shield.r,shield.map,shield.b,{shield:true},null);assert.equal(shield.b.shield,5);
});

test('laser pierces an enemy at most once per beam even when reflecting back, friendly tanks and the shooter remain unharmed',()=>{
  const {a,b,r,map}=duel('laser');
  Object.assign(b,{x:20});Object.assign(r.tanks[1],{hp:3,x:15,y:30});
  map.walls=[{x:30,y:25,w:1,h:10},{x:5,y:25,w:1,h:10}];
  shoot(r,map,a,b);assert.equal(b.hp,2);assert.equal(a.hp,3);assert.equal(r.tanks[1].hp,3);
  const path=r.events.find(e=>e.type==='laser').points;assert.equal(path.length,4);
  assert.deepEqual(path.map(p=>Math.round(p.x)),[10,30,6,30]);
  for(const weapon of ['shotgun','machinegun']){
    const d=duel(weapon);d.b.hp=0;
    d.map.walls=[{x:12,y:0,w:1,h:64},{x:7,y:0,w:1,h:64}];
    const shot={x:10,y:30,angle:0,owner:d.a.id,teamId:'A',kind:weapon,bounces:EQUIPMENT[weapon].bounces,speed:20,born:0};
    d.r.projectiles=[shot];
    let reflections=0;
    while(d.r.projectiles.length) {
      const prev=shot.bounces;
      advanceShots(d.r,d.map,d.visible);reflections+=prev-shot.bounces;
    }
    assert.equal(reflections,weapon==='machinegun'?6:3);assert.equal(d.a.hp,3);
  }
});

test('homing loses the hidden target, ignores a teammate crossing the flight path, expires at three seconds',()=>{
  const {a,b,r,map,visible}=duel('homing');Object.assign(b,{x:88});
  Object.assign(r.tanks[1],{hp:3,x:13,y:30});
  shoot(r,map,a,b);visible.A=[];
  for(r.tick=1;r.tick<3*HZ;r.tick++)advanceShots(r,map,visible);
  assert.equal(r.projectiles.length,1);assert.equal(r.projectiles[0].targetId,null);assert.equal(r.tanks[1].hp,3);
  advanceShots(r,map,visible);assert.equal(r.projectiles.length,0);
});

test('packs are conserved at full health, contested deterministically, capped at full health, and respawn runs on simulation time',()=>{
  const s=match(),r=s.round,pack=r.packs.find(p=>p.heal===2), [a,c]=r.tanks;
  for (const t of [a,c]) Object.assign(t,{x:pack.x,y:pack.y});
  advanceFrontlineMatch(s,1);assert.equal(pack.readyTick,0);
  a.hp=2;c.hp=1;advanceFrontlineMatch(s,1);
  assert.equal(a.hp,3);assert.equal(c.hp,1);assert.equal(pack.readyTick,r.tick+20*HZ);
  Object.assign(c,{hp:0,respawnTick:r.tick+10*HZ});advanceFrontlineMatch(s,10*HZ-1);
  assert.equal(c.hp,0);advanceFrontlineMatch(s,1);assert.equal(c.hp,3);assert.equal(c.stats.revives,1);
});

test('fixed seed, attacker draw, four distinct maps, alternating sides and two-to-zero or two-to-one finish',()=>{
  const teams=[drawFrontlineBot(0),drawFrontlineBot(1)],sizes=new Set(), attackers=new Set();
  for(let seed=0;seed<8;seed++)attackers.add(createFrontlineMatch({teams,seed}).firstAttack);
  assert.equal(attackers.size,2);
  const fixtures=FRONTLINE_MAPS.map(map=>({map,seed:81}));
  // The original four openings now all go to game three. Keep them and
  // cover the clean sweep with a fixed league opening as well.
  fixtures.push({map:FRONTLINE_MAPS[0],seed:972001,firstAttack:teams[0].id});
  for(const {map,seed,firstAttack} of fixtures) {
    const participants=map.id==='forge-lock'?[drawFrontlineBot(4),drawFrontlineBot(3)]:teams;
    const s=createFrontlineMatch({seed,firstAttack,teams:participants,mapId:map.id});
    advanceFrontlineMatch(s,20000);assert.equal(s.status,'completed');
    assert.equal(s.score[s.winnerTeamId],2);sizes.add(s.rounds.length);
    s.rounds.forEach((r,i)=>{
      assert.equal(r.attackerId,i%2===0?s.firstAttack:participants.find(t=>t.id!==s.firstAttack).id);
      assert.equal(r.frames[0].t,0);assert.equal(r.frames[0].tanks.length,10);
      assert.equal(r.frames[0].objective.progress,0);
      assert.ok(r.frames.some(f=>f.objective.red>0),'red must reach '+map.id);
      assert.ok(r.frames.some(f=>f.objective.blue>0),'blue must reach '+map.id);
      assert.ok(r.stats.some(t=>t.kills>0));
    });
  }
  assert.deepEqual(sizes,new Set([2,3]));
});

test('JSON checkpoints and drained slices yield identical public replay and owner-only diagnostics',()=>{
  const input={seed:81,mapId:'forge-lock',teams:[drawFrontlineBot(0),drawFrontlineBot(1)]};
  const original=createFrontlineMatch(input);advanceFrontlineMatch(original,8000);
  let s=createFrontlineMatch(input);const frames=new Map(),events=new Map(),reviews=new Map();
  while(s.status==='running') {
    advanceFrontlineMatch(s,173);const slice=drainFrontlineSlice(s);
    for(const r of slice.rounds) {
      frames.set(r.number,[...(frames.get(r.number)??[]),...r.frames]);
      events.set(r.number,[...(events.get(r.number)??[]),...r.events]);
    }
    for(const r of slice.reviews[input.teams[0].id])reviews.set(r.number,[...(reviews.get(r.number)??[]),...r.decisions]);
    s=JSON.parse(JSON.stringify(s));
  }
  const replay=frontlineReplay(s);
  for(const r of replay.rounds){r.frames=frames.get(r.number);r.events=events.get(r.number);}
  assert.deepEqual(replay,frontlineReplay(original));
  assert.deepEqual(Array.from(reviews,([number,decisions])=>({number,decisions})),frontlineReview(original,input.teams[0].id));
  assert.doesNotMatch(JSON.stringify(replay),/"(?:strategy|ruleIndex|talents|effects|lastKnown|visibleEnemies)"/);
  assert.ok(frontlineReview(original,input.teams[0].id).every(r=>r.decisions.every(d=>d.teamId===input.teams[0].id)));
});

test('an accepted map and rule snapshot govern every tick after the queue is retried',()=>{
  const rulesSnapshot=structuredClone(frontlineRules),mapSnapshot=structuredClone(FRONTLINE_MAPS[0]);
  rulesSnapshot.rounds={...rulesSnapshot.rounds,seconds:1,wins:1};
  rulesSnapshot.equipment.machinegun.capacity=2;
  mapSnapshot.target.x=40;mapSnapshot.name='已受理的地图';
  const s=createFrontlineMatch({seed:81,mapId:mapSnapshot.id,firstAttack:'A',teams:[team('A'),team('B')],rulesSnapshot,mapSnapshot});
  assert.equal(s.round.tanks[0].ammo,2);
  rulesSnapshot.rounds.seconds=120;mapSnapshot.target.x=80;
  advanceFrontlineMatch(s,HZ-1);
  const recovered=JSON.parse(JSON.stringify(s));advanceFrontlineMatch(recovered,1);
  assert.equal(recovered.status,'completed');assert.equal(recovered.score.B,1);
  const replay=frontlineReplay(recovered);
  assert.equal(replay.map.name,'已受理的地图');assert.equal(replay.map.target.x,40);
  assert.equal(replay.rounds[0].duration,1);
});

test('hidden flank does not leak through objective alarm, last contact or unknown health-pack cooldown',()=>{
  const s=match(),r=s.round,red=r.tanks[4];
  const blue=r.tanks.filter(t=>t.color==='blue');Object.assign(red,s.map.target);
  blue.forEach(t=>Object.assign(t,{x:4,y:56}));updateFrontlineObjective(r,s.map);
  const view=observeFrontline(s,r.defenderId,1);assert.equal(view.objectiveAlarm,true);
  assert.ok(!view.visibleEnemies.some(e=>e.id===red.id));assert.ok(!view.lastKnown.some(e=>e.id===red.id));
  assert.ok(view.packs.every(p=>p.available===null));assert.equal(view.enemyOnObjective,0);
  Object.assign(blue[0],{x:red.x+2,y:red.y});const seen=observeFrontline(s,r.defenderId,1);
  assert.ok(seen.visibleEnemies.some(e=>e.id===red.id));
  Object.assign(red,{x:28,y:47});r.tick+=HZ;
  const lost=observeFrontline(s,r.defenderId,1);
  const memory=lost.lastKnown.find(e=>e.id===red.id);assert.equal(memory.x,s.map.target.x);assert.equal(memory.t,0);
  assert.ok(!lost.visibleEnemies.some(e=>e.id===red.id));
});

test('capture approaches carry the same vehicle through three different gates past a stationary spawn squad',()=>{
  for(const map of FRONTLINE_MAPS.filter(m=>m.approaches)){
    for(const [route,path] of Object.entries(map.approaches)){
      const red=team('A');
      red.slots[4].strategy={...hold,fallback:{move:'objective',route,fire:false}};
      const s=match(map.id,[red,team('B')]),r=s.round,t=r.tanks[4];
      let seen=0;
      while(!r.red && r.tick<35*HZ){
        advanceFrontlineMatch(s,1);
        if(seen<path.length && distance(t,path[seen])<=2.35)seen++;
      }
      assert.equal(r.red,1,map.id+' '+route);
      assert.equal(seen,path.length,map.id+' '+route+' missed checkpoint');
      assert.ok(distance(t,path.at(-1))<3);
    }
  }
});

test('a strategy switches lanes after departure and a defender can redeploy from the point to cover a gate',()=>{
  for(const map of FRONTLINE_MAPS.filter(m=>m.approaches)){
    const red=team('A'),blue=team('B');
    red.slots[0].strategy={version:'frontline-v1',rules:[
      {when:[{field:'elapsed',op:'gte',value:4}],do:{move:'objective',route:'right',fire:false}}
    ],fallback:{move:'objective',route:'left',fire:false}};
    blue.slots[0].strategy={...hold,fallback:{move:'cover',route:'left',fire:false}};
    const s=match(map.id,[red,blue]),r=s.round,t=r.tanks[0],guard=r.tanks[5];
    Object.assign(guard,map.target);
    advanceFrontlineMatch(s,HZ);
    assert.equal(t.approach.route,'left');
    let visited=false;
    while(r.tick<35*HZ && !r.red){
      advanceFrontlineMatch(s,1);
      if(distance(t,map.approaches.right[0])<2.35)visited=true;
    }
    assert.ok(visited);assert.equal(r.red,1);assert.equal(t.approach.route,'right');
    assert.ok(distance(guard,map.approaches.left.at(-1))<2.5);
  }
});

test('shotgun volleys keep their two-shot rhythm and apply only the accepted capture reload',()=>{
  const archived=structuredClone(frontlineRules);delete archived.captureEquipment;archived.equipment.shotgun.interval=1;
  for(const [mapId,settings,expected] of [
    ['salt-court',frontlineRules,[1,23,53,75]],['frost-docks',frontlineRules,[1,21,41,61]],
    ['tundra-rail',frontlineRules,[1,23,45,67]],
    ['salt-court',archived,[1,21,41,61]]]){
    const {round:r,map}=createFrontlineMatch({seed:81,mapId,teams:[team('A'),team('B')],rulesSnapshot:settings});
    const a=r.tanks[0],b=r.tanks[5];Object.assign(a,{x:10,y:30,weapon:'shotgun',ammo:2,turret:0});
    Object.assign(b,{x:12,y:30});const ticks=[];
    for(r.tick=1;ticks.length<4 && r.tick<=100;r.tick++){
      const volley=r.volley;shoot(r,map,a,b);
      if(r.volley!==volley)ticks.push(r.tick);
    }
    assert.deepEqual(ticks,expected);
  }
});

test('four tanks engage in the courtyard while slot five reaches the point unseen via the side lane',()=>{
  const red=drawFrontlineBot(1),blue=drawFrontlineBot(0);
  const engage={version:'frontline-v1',rules:[],fallback:{move:'hold',fire:true}};
  for(const t of [...red.slots.slice(0,4),...blue.slots])t.strategy=engage;
  const s=match('salt-court',[red,blue]),r=s.round,flanker=r.tanks[4];
  for(const t of r.tanks) {
    if(t.color==='blue')Object.assign(t,{x:38+t.slot%2*2.5,y:27+t.slot*1.86});
    else if(t!==flanker)Object.assign(t,{x:32,y:27+t.slot*1.86});
  }
  Object.assign(flanker,{x:68,y:55});
  assert.ok(r.tanks.every(t=>canStand(s.map,t)));
  let stealthTick=null;
  while(s.round===r && r.tick<(40+r.rules.objectives.captureSeconds)*HZ){
    advanceFrontlineMatch(s,1);
    if(r.red!==1 || flanker.hp<=0 || distance(flanker,s.map.target)>s.map.target.r || s.round!==r)continue;
    const defenders=observeFrontline(s,blue.id,1);
    if(defenders.objectiveAlarm && !defenders.visibleEnemies.some(e=>e.id===flanker.id))stealthTick??=r.tick;
  }
  assert.ok(stealthTick!=null);
  assert.ok(r.review.some(e=>e.teamId===red.id && e.slot===5 && e.move==='flank' && e.route==='right'));
  assert.ok(r.events.some(e=>e.type==='hit' && e.t<stealthTick/HZ && e.tankId!==flanker.id));
  assert.equal(r.reason,'captured');assert.equal(r.winnerTeamId,red.id);
  assert.equal(r.tanks.slice(0,4).reduce((sum,t)=>sum+t.stats.objectiveSeconds,0),0);
});

test('every roster slot can fire from invulnerable spawn, loses protection when leaving, and takes point-blank pellets independently',()=>{
  for(let slot=0;slot<10;slot++){
    const {r,map,visible}=duel('shotgun');
    const victim=r.tanks[slot],shooter=r.tanks[(slot+5)%10];
    for(const t of r.tanks)t.hp=0;
    Object.assign(shooter,{x:10,y:30,hp:3,weapon:'shotgun',ammo:2,turret:0});
    Object.assign(victim,{x:12,y:30,hp:3});
    map.spawns[victim.color]={x:11,y:28,w:3,h:4};
    shoot(r,map,shooter,victim);
    for(let i=0;i<3;i++)advanceShots(r,map,visible);
    assert.equal(victim.hp,3);
    // Swap protection to the shooter's side. The victim is now outside base.
    map.spawns[victim.color]={x:80,y:50,w:4,h:4};
    map.spawns[shooter.color]={x:9,y:29,w:2,h:2};
    r.tick=shooter.nextFire;
    assert.equal(r.tick,1.1*HZ);
    shoot(r,map,shooter,victim);
    for(let i=0;i<3;i++)advanceShots(r,map,visible);
    assert.equal(victim.hp,0);assert.equal(shooter.hp,3);assert.equal(shooter.stats.kills,1);
  }
});

test('base corner reflections stay inside the geometry and all cart segments have clearance',()=>{
  for(const [id,x,y,deg] of [['forge-lock',7,57,45],['frost-docks',88,10,135]]) {
    const map=FRONTLINE_MAPS.find(m=>m.id===id);
    for(const jitter of [-.01,0,.01]){
      const angle=(deg+jitter)*Math.PI/180,p={x,y},d={x:Math.cos(angle),y:Math.sin(angle)};
      for(let i=0;i<=6;i++){
        const w=nearestWall(map,p,d,200);assert.ok(w);
        assert.equal(rayCircle(p,d,map.target,map.target.r,w.t),null);
        p.x+=d.x*w.t;p.y+=d.y*w.t;
        const dot=d.x*w.nx+d.y*w.ny;d.x-=2*dot*w.nx;d.y-=2*dot*w.ny;
        p.x+=d.x*.001;p.y+=d.y*.001;
      }
    }
  }
  for(const map of FRONTLINE_MAPS){
    for(const p of map.packs)assert.ok(canStand(map,p));
    for(let i=1;i<map.route.length;i++){
      const a=map.route[i-1],b=map.route[i];
      for(let f=0;f<=1;f+=.025)assert.ok(canStand(map,{x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f},map.cartBodyRadius));
    }
  }
});

test('both spawn exits pass a five-tank squad with the other gate occupied',()=>{
  const destinations=[{x:65.5,y:16},{x:84.6,y:34}];
  for(const map of FRONTLINE_MAPS)for(const side of ['red','blue'])for(const blocked of [0,1,null]){
    const s=match(map.id),r=s.round;
    const at=p=>side==='blue'?p:{x:100-p.x,y:64-p.y};
    const allies=r.tanks.filter(t=>t.color===side),enemy=r.tanks.find(t=>t.color!==side);
    const gates=map.exits[side];
    if(blocked!==null)Object.assign(enemy,gates[blocked]);
    for(const [i,t] of allies.entries()){
      const position=at(destinations[blocked===null?i%2:1-blocked]);
      t.strategy={version:'frontline-v1',rules:[],fallback:{move:'position',position,fire:false}};
    }
    const reached=new Set(),doors=new Map();
    for(let i=0;i<24*HZ && reached.size<5;i++){
      advanceFrontlineMatch(s,1);
      for(const t of allies){
        const door=gates.findIndex(p=>distance(t,p)<2.7);
        if(door>=0&&!doors.has(t.id))doors.set(t.id,door);
        if(distance(t,t.strategy.fallback.position)<4)reached.add(t.id);
      }
    }
    assert.deepEqual(allies.map(t=>doors.get(t.id)),allies.map((_,i)=>blocked===null?i%2:1-blocked));
    assert.equal(reached.size,5,map.id+' '+side+' blocked gate '+blocked);
  }
});

test('an archived v3 mine escort still contests the bend and permits a southeast resupply and cut ahead',async()=>{
  // Preserve this exact historical route and timing across roster rotations.
  const teams=[initial[2],initial[0]];
  const {frontlineVersions}=await import('../src/frontline-versions.mjs');
  const {maps,rules:rulesSnapshot}=frontlineVersions['frontline-v1'];
  const mapSnapshot=maps.find(m=>m.id==='tundra-rail');
  assert.equal(mapSnapshot.version,'frontline-map-v3');
  const s=createFrontlineMatch({seed:81,mapSnapshot,rulesSnapshot,teams});
  advanceFrontlineMatch(s,50*HZ);
  const frames=s.round.frames;
  assert.ok(frames.some(({objective:o})=>o.pos.x<28 && o.pos.y<26 && o.red && o.blue));
  const tank=f=>f.tanks.find(t=>t.id===teams[1].id+'/4');
  const supply=frames.findIndex(f=>tank(f).hp===1 && distance(tank(f),{x:85,y:53})<4);
  assert.ok(supply>=0);
  const junction=frames.findIndex((f,i)=>i>supply && tank(f).hp===3 &&
    distance(tank(f),{x:69,y:45})<3.2 && f.objective.progress<.68);
  assert.ok(junction>supply);
  assert.ok(frames.slice(supply,junction+1).every(f=>tank(f).hp>0));
});

test('mine escorts contest the northwest bend while a damaged scout resupplies southeast and cuts ahead',()=>{
  const red=team('A'),blue=team('B');
  const drive=(x,y)=>({move:'position',position:{x,y},fire:false});
  const occupy={move:'objective',fire:false};
  red.slots[0].strategy={...hold,fallback:occupy};
  blue.slots[0].strategy={...hold,rules:[{when:[{field:'elapsed',op:'lte',value:20}],do:occupy}],fallback:drive(45,8)};
  blue.slots[3].strategy={...hold,rules:[{when:[{field:'hp',op:'lt',value:3}],do:drive(85,53)}],fallback:drive(69,45)};
  const s=match('tundra-rail',[red,blue]),r=s.round;
  r.tanks.find(t=>t.id==='B/4').hp=1;
  advanceFrontlineMatch(s,HZ*35);
  const scout=f=>f.tanks.find(t=>t.id==='B/4');
  const resupply=r.frames.findIndex(f=>scout(f).hp===3&&distance(scout(f),{x:85,y:53})<3);
  assert.ok(resupply>0);
  assert.ok(r.frames.some((f,i)=>i>resupply && distance(scout(f),{x:69,y:45})<3 &&
    f.objective.pos.x<28 && f.objective.pos.y<26 && f.objective.red && f.objective.blue));
});
