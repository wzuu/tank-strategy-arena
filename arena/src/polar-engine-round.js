import {createReplayEventCapture} from '../../src/replay-event-capture.js';
import {collectHealthPack,polarDamage,acceptProjectile,volleyActive,canEquipPolarWeapon,equipPolarItem,swapPolarItem} from '../../src/polar-engine-combat.mjs';
import {createPolarMap} from '../../src/polar-engine-map.mjs';
import {polarOutcome,polarStandings} from '../../src/polar-engine-rules.mjs';
import {TALENTS,POLAR_VERSION,polarRunnerVersions,BASE,polarExample} from '../polar-rules.mjs';
const polarParams=Object.fromEntries(TALENTS.map(node=>[node.id,node.perRank]));
const effect=(tank,node)=>levelOf(tank,node)*(polarParams[node]??0);
const POLAR_ITEM_LIMIT=BASE.itemCap,POLAR_ITEM_LIFE=BASE.itemLifetime*BASE.tickRate;
let dodgeCapture,starts,pendingHits,itemBag,healthSeed;
const clock=()=>gameState.physicsTickCount;
const waitTicks=(base,reduction=0)=>Math.ceil(base*(1-Math.min(.25,reduction)) - 1e-9);
const polarLog=(type,payload)=>!gameState.preview && polarEvents.push({tick:clock(),type,...payload});
const coord=n=>Math.round(n*100)/100;
const ticksSince=tick=>clock()-tick;
const polarPickupBonus=tank=>BASE.pickupRadius*(1+bonus(tank,'tactic1'))-(TANK_RADIUS+POWERUP_HALF);

const isHealth=type=>type==='smallHealth'||type==='largeHealth';
function healthRandom(){
  healthSeed=(Math.imul(1664525,healthSeed)+1013904223)>>>0;
  return healthSeed/4294967296;
}
function polarDrop(health=false) {
  if(gameState.powerups.filter(p=>isHealth(p.type)===health).length>=(health?BASE.healthCap:POLAR_ITEM_LIMIT))return;
  const free=roundGrid.adjacent.map((_,i)=>i).filter(i=>!starts.includes(i) &&
    !gameState.tanks.some(t=>t.alive && roundGrid.tile(t)===i) && !gameState.powerups.some(p=>roundGrid.tile(p)===i));
  if(!free.length)return;
  if(!health && !itemBag.length){
    itemBag=[...WEAPON_TYPES];
    for(let i=itemBag.length-1;i>0;i--) {
      const j=Math.floor(arenaRandom()*(i+1));[itemBag[i],itemBag[j]]=[itemBag[j],itemBag[i]];
    }
  }
  const cell=free[Math.floor((health?healthRandom():arenaRandom())*free.length)];
  const type=health?(healthRandom()<BASE.smallPackChance?'smallHealth':'largeHealth'):itemBag.pop();polarLog('drop',{weapon:type,cell});
  gameState.powerups.push({...roundGrid.center(cell),r:Math.floor(cell/13),c:cell%13,
    type,pulse:0,rot:0,expiresAt:clock()+POLAR_ITEM_LIFE});
}

function polarPickUp(tank,item) {
  if(isHealth(item.type))return false;
  const result=equipPolarItem(tank,item.type);
  if(!result)return false;
  if(result!=='reserved'){
    tank.switchReady=clock()+waitTicks(BASE.equipSeconds*60,polarReadyReduction(tank));
    tank.fireReady=Math.max(tank.fireReady,tank.switchReady);
    tank.fireTimer=(tank.fireReady-clock())/60;
  }
  tank.pickupTick=clock();
  polarLog('pickup',{slot:tank.id,weapon:item.type,...(result==='reserved'?{reserved:true}:result==='stocked'?{stocked:true}:{})});
  return true;
}
function polarSwap(tank,automatic=false) {
  if(!swapPolarItem(tank,clock(),waitTicks(BASE.equipSeconds*60,polarReadyReduction(tank))))return false;
  polarLog('switch',{slot:tank.id,weapon:tank.weapon,...(automatic?{automatic:true}:{})});return true;
}
function polarLoadout(tank,tick) {
  tank.hp=BASE.health;tank.alive=true;tank.weapon=null;tank.weaponAmmo=0;tank.reserve=null;tank.burst=false;
  tank.normalAmmo=BASE.magazine;tank.reloadAt=null;tank.shieldUntil=tick+BASE.spawnProtection;tank.shieldTimer=1;
  tank.spawnTick=tick;tank.respawnTick=null;tank.switchReady=tick;tank.volleyUntil=-1;
  tank.lastHit=tank.lastShot=tank.retargetTick=-Infinity;
  tank.stoppedSince=tick;tank.lastCombat=tick;
  tank.fireReady=tank.shieldUntil+waitTicks(BASE.openingSeconds*60,polarSpawnReadyReduction(tank));
  tank.fireTimer=(tank.fireReady-tick)/60;tank.aimTargetSlot=null;
  tank.normalStreak=0;tank.lastNormalTick=tank.lastSeen=-Infinity;tank.lastNormalPos=null;tank.moving=false;tank.pickupTick=-Infinity;tank.lastMoveStart=-Infinity;
  tank.lastHeal=tank.lastKill=tank.reengaged=-Infinity;
  tank.turretAngle=tank.angle;tank.motion={x0:tank.x,y0:tank.y,x1:tank.x,y1:tank.y};
}
function polarRespawn(tank,tick) {
  const home=starts[tank.id];
  const ordered=roundGrid.adjacent.map((_,i)=>i).sort((a,b)=>roundGrid.distance[home][a]-roundGrid.distance[home][b] || a-b);
  const cell=ordered.find(id=>!gameState.tanks.some(t=>t.alive && roundGrid.tile(t)===id));
  Object.assign(tank,roundGrid.center(cell));polarLoadout(tank,tick);
  const memory=roundMemory[tank.id];
  Object.assign(memory,{control:null,evade:null,until:0,anchor:{x:tank.x,y:tank.y},looks:[],goal:null,
    rule:undefined,action:null,progress:tick,engaged:tick});
  polarLog('respawn',{slot:tank.id,cell,hp:tank.hp,shieldUntil:tank.shieldUntil});
}

function polarHit(victim,owner,type,bullet,point) {
  if(gameState.preview){
    const preview=gameState.preview;
    if(preview.probe!==undefined){
      if(victim.id===owner)preview.self=true;
      if(victim.id===preview.probe && point[2]<=1)preview.leg=Math.min(preview.leg,point[2]);
      return;
    }
    const outcome=victim.shieldTimer>0?'shield':victim.id===owner?'self':'enemy';
    preview.first??={outcome,point};preview.self||=outcome==='self';
    if(acceptProjectile(victim,bullet?.group))polarDamage(victim,gameState.tanks[owner],type,bullet?.volley??false,clock());
    return;
  }
  if(!acceptProjectile(victim,bullet?.group))return;
  pendingHits.push({victim,owner,type,volley:bullet?.volley??false});
}

function resolvePolarHits(tick) {
  for(const {victim,owner,type,volley} of pendingHits){
    const result=polarDamage(victim,gameState.tanks[owner],type,volley,tick);
    if(!result)continue;
    polarLog('hit',{slot:victim.id,owner,weapon:type,hp:victim.hp,...(volley?{volley:true}:{})});
    if(result==='kill'){
      const attacker=gameState.tanks[owner];attacker.kills++;attacker.lastKill=tick;
    }
    if(result==='escape')polarLog('escape',{slot:victim.id});
    if(result==='kill' || result==='selfDestruct')
      polarLog(result,{victim:victim.id,killer:owner,weapon:type,x:victim.x,y:victim.y,respawnTick:victim.respawnTick});
  }
  pendingHits.length=0;
}

function polarBullet(tank,type,angle,speed,range,radius,extras={}) {
  const dist=TANK_RADIUS+BULLET_RADIUS+4.5;
  gameState.bullets.push({x:tank.x+Math.cos(tank.angle)*dist,y:tank.y+Math.sin(tank.angle)*dist,
    vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,radius,life:range/speed,
    age:0,type,angle,ownerId:tank.id,targetSlot:tank.aimTargetSlot,...extras});
}
const volleyAngle=4*Math.PI/180;
function polarNormal(tank,volley,speed,range) {
  const group=volley?new Set():null;
  for(const offset of volley?[-volleyAngle,volleyAngle]:[0])
    polarBullet(tank,'normal',tank.angle+offset,speed,range,BULLET_RADIUS,{group,volley});
}
function polarGatling(tank) {
  polarBullet(tank,'gatling',tank.angle+(gameState.preview?0:(arenaRandom()-.5)*.14),215*1.12,215*1.12*3.2,2.4);
  tank.weaponAmmo--;tank.nextBurst=clock()+6;
  if(!tank.weaponAmmo){
    tank.burst=false;tank.weapon=null;
    if(tank.reserve)polarSwap(tank,true);
  }
}

function polarFire(tank) {
  if(clock()<tank.fireReady || tank.shieldTimer>0 || tank.burst)return false;
  const type=tank.weapon??'normal';
  if(type==='normal' && tank.normalAmmo===0)return false;
  const tick=clock();
  const volley=type==='normal' && volleyActive(tank,tick);
  if(type==='normal') {
    const speed=polarBulletSpeed(tank);
    const range=BASE.bulletRange*(1+Math.min(.25,effect(tank,'fire6')/100));
    polarNormal(tank,volley,speed,range);
    tank.volleyUntil=-1;tank.normalAmmo--;tank.reloadAt=tank.normalAmmo===0?tick+waitTicks(BASE.reloadSeconds*60,polarReloadReduction(tank)):null;
  } else if(type==='laser'){
    const muzzle=TANK_RADIUS+BULLET_RADIUS+4.5;
    const ray=castRay(tank.x+Math.cos(tank.angle)*muzzle,tank.y+Math.sin(tank.angle)*muzzle,tank.angle,1600,1,tank.id,false);
    gameState.lasers.push({ownerId:tank.id,points:ray.points,life:.35,maxLife:.35});
    const hit=new Set();
    for(let i=1;i<ray.points.length;i++) {
      const a=ray.points[i-1],b=ray.points[i];
      for(const target of gameState.tanks){
        if(!target.alive || hit.has(target.id) || (i===1 && target===tank))continue;
        const near=closestPointOnSegment(target.x,target.y,a.x,a.y,b.x,b.y);
        if(Math.hypot(target.x-near.x,target.y-near.y)<TANK_RADIUS+2){
          hit.add(target.id);polarHit(target,tank.id,type,null,[near.x,near.y,i-1]);
        }
      }
    }
  } else if(type==='shotgun') {
    for(const degrees of [-12,-6,0,6,12])polarBullet(tank,type,tank.angle+degrees*Math.PI/180,215*1.18,215*1.18*3.5,2.6);
  } else if(type==='missile')polarBullet(tank,type,tank.angle,215*.92,215*.92*8,4.5);
  else if(type==='gatling'){tank.burst=true;polarGatling(tank);}
  const exhausted=type!=='normal' && type!=='gatling';
  if(exhausted){tank.weapon=null;tank.weaponAmmo=0;}
  tank.fireReady=tick+waitTicks(BASE.fireInterval*60,type==='normal'?polarIntervalReduction(tank):0);
  tank.fireTimer=(tank.fireReady-tick)/60;tank.lastShot=tank.lastCombat=tick;
  tank.shotsFired++;
  polarLog('fire',{slot:tank.id,weapon:type,...(volley?{volley:true}:{})});
  if(exhausted && tank.reserve)polarSwap(tank,true);
  return true;
}

function polarTimers(tank,tick) {
  tank.shieldTimer=Math.max(0,tank.shieldUntil-tick)/60;
  tank.fireTimer=Math.max(0,tank.fireReady-tick)/60;
  if(tank.normalAmmo<BASE.magazine && tank.reloadAt==null &&
    (tank.normalAmmo===0 || tick-tank.lastShot>=BASE.idleReloadSeconds*60))
    tank.reloadAt=tick+waitTicks(BASE.reloadSeconds*60,polarReloadReduction(tank));
  if(tank.reloadAt!=null && tick>=tank.reloadAt){tank.normalAmmo=BASE.magazine;tank.reloadAt=null;}
  if(tank.burst && tick>=tank.nextBurst && !tank.shieldTimer) {
    const body=tank.angle;tank.angle=tank.turretAngle;polarGatling(tank);tank.angle=body;
  }
}

function beginPolarTick() {
  const tick=clock();
  for(const t of gameState.tanks){
    if(t.respawnTick===tick)polarRespawn(t,tick);
    if(t.alive)polarTimers(t,tick);
    t.beforeX=t.x;t.beforeY=t.y;
  }
}

function snapshotPolar() {
  return {tick:clock(),
    tanks:gameState.tanks.map(t=>[t.id,coord(t.x),coord(t.y),coord(t.angle),t.alive,coord(t.shieldTimer),
      t.weapon,coord(t.turretAngle),t.hp,t.reserve?.type??null,t.respawnTick,t.lives]),
    bullets:gameState.bullets.map(b=>[coord(b.x),coord(b.y),b.radius,b.type,b.ownerId]),
    powerups:gameState.powerups.map(p=>[p.x,p.y,p.type]),
    laserOwners:gameState.lasers.map(l=>l.ownerId),lasers:gameState.lasers.map(l=>l.points.map(p=>[coord(p.x),coord(p.y)]))};
}

export function runPolarMatch({seed,participants,ruleVersion=POLAR_VERSION}) {
  if(!polarRunnerVersions.includes(ruleVersion))throw TypeError('Unsupported polar rule version');
  if(!Number.isInteger(seed) || !Array.isArray(participants) || participants.length!==6)
    throw TypeError('Polar match requires an integer seed and six participants');
  gameState={stableEvade:true,roundNumber:1,seasonStats:new Map(),playerTankId:null,gameplaySeed:(seed>>>0)||1};
  arenaRandom=gameplayRandom;
  const layout=createPolarMap(arenaRandom,createArenaGrid,seed);
  starts=layout.starts;roundGrid=layout.routing;mazeDim=layout.dim;
  Object.assign(gameState,{grid:layout.grid,walls:layout.walls,powerupExpiry:true});
  pendingRules={...arenaSpec.GAME_RULES,tankSpeed:BASE.forward,bulletSpeed:BASE.bulletSpeed,fireCooldown:BASE.fireInterval,spawnShield:BASE.spawnProtection/60,bulletLife:BASE.bulletRange/BASE.bulletSpeed,powerupInterval:BASE.itemInterval};
  tankRoster=participants.map((p,id)=>({id,name:String(id),enabled:true,preset:'balanced',fireDesire:55,dodgeWeight:75,itemPriority:55}));
  pickSpreadSpawnCells=()=>starts.map(id=>({r:Math.floor(id/13),c:id%13}));
  dodgeCapture=createReplayEventCapture(moveTank,TANK_RADIUS);
  prepareRound(true);gameState.phase='playing';
  polarEvents=[];pendingHits=[];itemBag=[];healthSeed=(seed^0x48504b32)>>>0;
  roundMemory=participants.map((p,i)=>{
    const t=gameState.tanks[i],strategy=p.strategy??polarExample;
    t.firstReserve=ruleVersion!=='polar-v4';t.talents=p.talents??p.talentPage?.nodes??{};t.baseMobility=strategy.mobility??{forward:100,turn:100,reverse:100};
    t.hasMobilityTalents=Object.entries(t.talents).some(([id,n])=>n>0 && (/^body/.test(id) || /^tactic/.test(id)));t.mobility={...t.baseMobility};t.lives=BASE.lives;t.kills=0;t.volleyReady=0;t.escapeUsed=false;t.eliminatedTick=null;
    polarLoadout(t,0);polarLog('spawn',{slot:i,cell:starts[i],hp:t.hp,shieldUntil:t.shieldUntil});
    return polarMemory(strategy,t);
  });
  // Use integer tick scheduling. Item expiry happens before each tick's new drop.
  gameState.powerupSpawnTimer=Infinity;polarDrop();polarDrop();
  const frames=[snapshotPolar()];
  let outcome;
  for(let tick=1;tick<=DEADLINE_TICK;tick++) {
    stepPhysics(FIXED_DT);
    resolvePolarHits(tick);
    dodgeCapture.finish(gameState.tanks);
    for(const pack of gameState.powerups.filter(p=>isHealth(p.type))){
      const t=collectHealthPack(pack,gameState.tanks,tank=>BASE.pickupRadius*(1+bonus(tank,'tactic1')));
      if(t){
        gameState.powerups.splice(gameState.powerups.indexOf(pack),1);t.itemsPicked++;t.pickupTick=t.lastHeal=tick;
        polarLog('heal',{slot:t.id,typeId:pack.type,hp:t.hp});
      }
    }
    if(tick<DEADLINE_TICK && tick%(BASE.itemInterval*60)===0)polarDrop();
    if(tick<DEADLINE_TICK && tick%(BASE.healthInterval*60)===0)polarDrop(true);
    for(const t of gameState.tanks){
      Object.assign(t.motion,{x0:t.beforeX,y0:t.beforeY,x1:t.x,y1:t.y});
      t.velocityX=(t.x-t.beforeX)*60;t.velocityY=(t.y-t.beforeY)*60;
      finishPolarMotion(t,tick);
    }
    outcome=polarOutcome(tick,gameState.tanks);
    if(tick%3===0 || outcome)frames.push(snapshotPolar());
    if(outcome)break;
  }
  const standings=polarStandings(gameState.tanks);
  const places=gameState.tanks.map(t=>standings.find(r=>r.slot===t.id).rank);
  const {virtualW:width,virtualH:height}=mazeDim;
  const walls=layout.walls.map(w=>[w.x1,w.y1,w.x2,w.y2]);
  return {mode:'polar',ruleVersion,seed,durationTicks:clock(),outcome,standings,places,
    winner:places.filter(n=>n===1).length===1?places.indexOf(1):null,
    width,height,walls,map:{width,height,starts,walls},frames,events:[...polarEvents,...dodgeCapture.evidence().dodges].sort((a,b)=>a.tick-b.tick),
    decisions:roundMemory.map(m=>[...new Set([...m.events,...m.swaps])].sort((a,b)=>a.tick-b.tick))};
}

updateTankAI=polarController;
queuePreviewHighlight=()=>{};
