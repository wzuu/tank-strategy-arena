import {distance} from './frontline-maps.mjs';
import {BODY, SHIELD, nearestWall, rayCircle, cartBlocks, clearLine, inRect} from './frontline-physics.mjs';

import {frontlineTalentVersion} from './frontline-talents.mjs';
import {frontlineRules} from './frontline-rules.mjs';

export const HZ = 20;
const speeds = {shotgun:31,homing:18,machinegun:32};
export function weaponPhysics(equipment) {
  return Object.fromEntries(Object.entries(equipment).map(([id,rules])=>
    [id,{...rules,size:rules.capacity??0,speed:rules.speed??speeds[id]??0}]));
}
export const EQUIPMENT = weaponPhysics(frontlineRules.equipment);
export const SIGHT = 30;
export const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
export const towardsAngle = (current,goal,limit) => current + Math.max(-limit,Math.min(limit,wrapAngle(goal-current)));
export const event = (round,type,fields) => round.events.push({t:round.tick/HZ,type,...fields});
export function talentEvent(round,tank,target,talentId,effect,fields={}){
  const entry={t:round.tick/HZ,type:'talent',tankId:tank.id,targetId:target.id,x:tank.x,y:tank.y,
    talentId,effect,count:1,...fields};
  round.events.push(entry);
  round.review.push({...entry,teamId:tank.teamId,slot:tank.slot,hp:tank.hp,targetSlot:target.slot,
    ...(effect==='aid'?{targetHp:target.hp}:{})});
}
export const isVisible = (map,viewer,target) =>
  Math.abs(viewer.x-target.x)<=SIGHT && Math.abs(viewer.y-target.y)<=SIGHT &&
  distance(viewer,target)<=SIGHT && clearLine(map,viewer,target);

// Run once before the first decision after 4:00. A shot just before the
// change still counts toward the new interval, including a shot at 4:00.
export function enterRapidFire(round){
  round.rapidFire=true;
  const {equipment,overtimePolicy}=round.rules;
  for(const t of round.tanks){
    if(t.weapon==='shield')continue;
    t.ammo=equipment[t.weapon].size;
    t.reloadUntil=0;
    t.nextFire=t.lastFireTick==null?0:t.lastFireTick+overtimePolicy.fireInterval*HZ;
    if(t.talent)t.talent.pending=false;
  }
  event(round,'rapidFire',{});
}
export function finishReload(tank,tick,equipment=EQUIPMENT) {
  if (tank.reloadUntil && tick>=tank.reloadUntil) {
    tank.ammo=equipment[tank.weapon].size;
    tank.reloadUntil=0;
  }
}
function consumeRetarget(round,tank){
  const state=tank.talent;
  if(!state?.pending || !tank.reloadUntil || state.discountedUntil===tank.reloadUntil)return;
  const saved=Math.floor((tank.reloadUntil-round.tick)/5);
  // No partial simulation steps. If the last fraction of a reload would
  // round back to the original deadline, use the next full reload instead.
  if(saved<=0)return;
  tank.reloadUntil-=saved;
  // A stored bonus may be consumed by a manual reload on the same tick as
  // a fresh retarget. Never apply two discounts to that one reload.
  state.discountedUntil=tank.reloadUntil;
  state.pending=false;
  talentEvent(round,tank,tank,'fire13','reload',{count:state.retargets,reloadSaved:saved/HZ});
}
function reload(tank,round,equipment) {
  const config=equipment[tank.weapon];
  if (tank.reloadUntil || !config.size || tank.ammo===config.size) return;
  tank.reloadUntil=round.tick+Math.max(1,Math.ceil(config.reload*(tank.effects.reload??1)*HZ));
  consumeRetarget(round,tank);
  round.rules.onCombat?.('reload',round,tank);
}

function intercept(round,hit,shot) {
  const tank=hit.tank;
  // Pellets from the same fire action share one durability charge per shield.
  if (shot.kind==='shotgun' && tank.shieldVolleys.includes(shot.volley)) return;
  if (shot.kind==='shotgun') tank.shieldVolleys.push(shot.volley);
  tank.shield--;
  round.rules.onCombat?.('block',round,tank,shot);
  if (!tank.shield) {
    tank.shieldReady=round.tick+round.rules.equipment.shield.cooldown*HZ;
    tank.shieldBrokenTick=round.tick;
  }
  event(round,'intercept',{tankId:tank.id,x:shot.x,y:shot.y,hp:tank.shield});
}

function hitTank(round,map,tank,shot) {
  if (tank.hp<=0 || tank.teamId===shot.teamId || inRect(tank,map.spawns[tank.color])) return;
  tank.hp--;
  const saved=!tank.hp && tank.talent && tank.effects.survive && !tank.talent.saved;
  if(saved){
    tank.talent.saved=true;
    tank.hp=1;
  }
  if(tank.talent && (tank.effects.hitSpeed || tank.effects.hitTurn))tank.talent.hitAt=round.tick;
  round.rules.onCombat?.('hit',round,tank,shot);
  event(round,'hit',{tankId:shot.owner,targetId:tank.id,hp:tank.hp,x:tank.x,y:tank.y});
  if(saved)talentEvent(round,tank,tank,'body13','survive',{hp:1});
  if (tank.hp) return;
  tank.shield=0;tank.respawnTick=round.tick+round.rules.rounds.respawnSeconds*HZ;
  const attacker=round.tanks.find(t=>t.id===shot.owner);
  attacker.stats.kills++;tank.stats.deaths++;
  event(round,'kill',{tankId:shot.owner,targetId:tank.id,x:tank.x,y:tank.y});
}
function contact(round,map,shot,d,limit,laserHit) {
  let hit=nearestWall(map,shot,d,limit);
  const reach=hit?.t??limit;
  const margin=SHIELD+1e-6;
  const left=shot.x+Math.min(0,d.x*reach)-margin,right=shot.x+Math.max(0,d.x*reach)+margin;
  const top=shot.y+Math.min(0,d.y*reach)-margin,bottom=shot.y+Math.max(0,d.y*reach)+margin;
  const consider=(center,radius,kind,tank)=>{
    const found=rayCircle(shot,d,center,radius,hit?.t??limit);
    if (found && (!hit || found.t<hit.t || (found.t===hit.t && kind==='shield' && hit.kind==='tank'))) hit={...found,kind,tank};
  };
  if (round.cart) consider(round.cart,map.cartBodyRadius,'cart');
  for (const tank of round.tanks) {
    if (tank.teamId===shot.teamId || tank.hp<=0 || tank.x<left || tank.x>right || tank.y<top || tank.y>bottom)continue;
    if (tank.shield || (tank.shieldBrokenTick===round.tick && shot.kind==='shotgun' && tank.shieldVolleys.includes(shot.volley))) consider(tank,SHIELD,'shield',tank);
    if (!laserHit?.has(tank.id)) consider(tank,BODY,'tank',tank);
  }
  return hit;
}
// Each frame carries only the births, turns and terminations since the last
// sample. An unfinished interval stays in the serialized round checkpoint.
function markShot(round,shot,tick,type){
  if(!round.shotChanges)return;
  // Normalize signed zero exactly as JSON checkpoints do at a map edge.
  round.shotChanges.push({id:shot.id,t:Math.round(tick/HZ*1e6)/1e6,x:Math.round(shot.x*1000)/1000||0,
    y:Math.round(shot.y*1000)/1000||0,...(type==='start'?{kind:shot.kind}:{}),type});
}
function trace(round,map,shot,length,stepLength=length,endTolerance=0) {
  const laser=shot.kind==='laser', points=laser?[{x:shot.x,y:shot.y}]:null, laserHit=laser?new Set():null;
  const endTick=stepLength===length?round.tick:round.tick-1+length/stepLength;
  let alive=true;
  while (length>.0001 && alive) {
    const d={x:Math.cos(shot.angle),y:Math.sin(shot.angle)};
    const touch=contact(round,map,shot,d,length+endTolerance,laserHit);
    const travelled=endTolerance?Math.min(length,touch?.t??length):touch?.t??length;
    shot.x+=d.x*travelled;shot.y+=d.y*travelled;length-=travelled;
    if (!touch) break;
    if (touch.kind==='tank') {
      hitTank(round,map,touch.tank,shot);
      if(laser)laserHit.add(touch.tank.id);
      else alive=false;
    } else if (touch.kind==='shield') {
      intercept(round,touch,shot);alive=false;
    } else if (shot.bounces>0) {
      shot.bounces--;
      const dot=d.x*touch.nx+d.y*touch.ny;
      shot.angle=Math.atan2(d.y-2*dot*touch.ny,d.x-2*dot*touch.nx);
      if (points) points.push({x:shot.x,y:shot.y});
    } else alive=false;
    if(!laser)markShot(round,shot,endTick-length/stepLength,alive?'turn':'end');
    if (alive) {
      // A near-corner bounce can be less than .001 from the second wall.
      // Move less than the ray solver's corner tolerance, never past the step.
      const nudge=round.rules.balanceVersion===2?Math.min(1e-7,length):.001;
      shot.x+=Math.cos(shot.angle)*nudge;shot.y+=Math.sin(shot.angle)*nudge;
      length-=nudge;
    }
  }
  if (points) {
    points.push({x:shot.x,y:shot.y});
    event(round,'laser',{tankId:shot.owner,points});
  }
  return alive;
}
function aimBonus(round,tank,enemy){
  const state=tank.talent,e=tank.effects;
  // attack() receives only the current team sight selection. A new target
  // consumes the previous shot's opportunity even during cooldown.
  if(e.retarget && state.firedAt && state.firedAt!==enemy.id){
    state.firedAt=null;
    if(!state.pending && round.tick>=state.ready){
      state.ready=round.tick+10*HZ;
      state.boostUntil=round.tick+2*HZ;
      state.retargets++;
      const fields={count:state.retargets,duration:2};
      if(round.rules.talentVersion===frontlineTalentVersion){
        // Both clocks run in parallel. Only the later deadline controls readiness.
        const ready=Math.max(round.tick,tank.nextFire,tank.reloadUntil);
        if(!round.rapidFire){
          for(const key of ['nextFire','reloadUntil']){
            const ticks=tank[key]-round.tick;
            if(ticks>0)tank[key]=round.tick+Math.ceil(ticks*4/5);
          }
        }
        fields.readySaved=(ready-Math.max(round.tick,tank.nextFire,tank.reloadUntil))/HZ;
      }else state.pending=!round.rapidFire;
      talentEvent(round,tank,enemy,'fire13','retarget',fields);
      consumeRetarget(round,tank);
    }
  }
  return (!state.lastShot?e.openingAim??0:round.tick-state.lastShot.tick<=2*HZ?e.sustainedAim??0:0)+
    (tank.reloadUntil?e.loadingAim??0:0)+(round.tick<state.boostUntil ? .3 : 0);
}
function shotSpeed(round,tank,enemy){
  const state=tank.talent,e=tank.effects;
  const threshold=Math.min(15,(round.rules.equipment[tank.weapon].range??Infinity)*.75);
  const extra=(e.longShot && distance(tank,enemy)+1e-8>=threshold?e.longShot:0)+
    (e.relocatedShot && state.lastShot && distance(tank,state.lastShot)>=5?e.relocatedShot:0);
  state.firedAt=enemy.id;
  state.lastShot={x:tank.x,y:tank.y,tick:round.tick};
  return (e.projectileSpeed??1)+extra;
}
export function inWeaponRange(config,tank,enemy){
  return !config.range || distance(tank,enemy)<=config.range+(enemy.shield?SHIELD:BODY)+1e-8;
}
export function attack(round,map,tank,command,enemy,beams) {
  const {equipment}=round.rules;
  finishReload(tank,round.tick,equipment);
  const config=equipment[tank.weapon];
  if (tank.weapon==='shield') {
    if (command.shield && !tank.shield && round.tick>=tank.shieldReady) {
      tank.shield=config.blocks;tank.shieldVolleys=[];
      round.rules.onCombat?.('shield',round,tank);
      event(round,'shield',{tankId:tank.id,x:tank.x,y:tank.y});
    }
    return;
  }
  if (command.reload && !round.rapidFire) reload(tank,round,equipment);
  if (!enemy) return;
  const desired=Math.atan2(enemy.y-tank.y,enemy.x-tank.x);
  const bonus=tank.talent?aimBonus(round,tank,enemy):0;
  tank.turret=towardsAngle(tank.turret,desired,5*((tank.effects.turretTurn??tank.effects.turn??1)+bonus)/HZ);
  if(!inWeaponRange(config,tank,enemy))return;
  if (!command.fire || tank.reloadUntil || !tank.ammo || round.tick<tank.nextFire || Math.abs(wrapAngle(desired-tank.turret))>.12) return;
  // A turret can still be turning within the allowed aim tolerance.
  if(round.rules.cartCover && cartBlocks(map,round.cart,tank,enemy,tank.turret))return;
  const volley=++round.volley;
  const speed=tank.talent?shotSpeed(round,tank,enemy):(tank.effects.projectileSpeed??1);
  if(round.rules.overtimePolicy?.rapidFireSeconds)tank.lastFireTick=round.tick;
  if(!round.rapidFire)tank.ammo--;
  tank.nextFire=round.tick+(round.rapidFire?round.rules.overtimePolicy.fireInterval:config.interval)*HZ;
  round.rules.onCombat?.('fire',round,tank,volley,enemy);
  const offsets=tank.weapon==='shotgun'?Array.from({length:config.pellets},(_,i)=>(i-(config.pellets-1)/2)*.095):[0];
  for (const [pellet,offset] of offsets.entries()) {
    const shot={kind:tank.weapon,owner:tank.id,teamId:tank.teamId,x:tank.x,y:tank.y,
      angle:tank.turret+offset,speed:(config.speed??0)*speed,volley,
      born:round.tick,bounces:config.bounces,targetId:enemy.id};
    if(round.shotChanges || map.version==='frontline-map-v2' || map.version==='frontline-map-v3')shot.id=volley+'/'+pellet;
    if (tank.weapon==='laser') {
      if(beams)beams.push(shot);
      else trace(round,map,shot,(map.width+map.height)*4);
    }
    else {markShot(round,shot,round.tick-1,'start');round.projectiles.push(shot);}
  }
  if (!tank.ammo) reload(tank,round,equipment);
}

// Commit all fire intents and shield activations before applying instant hits.
// A tank eliminated by a same-tick beam has still fired its own shot.
export function resolveBeams(round,map,beams){
  for(const shot of beams)trace(round,map,shot,(map.width+map.height)*4);
}

export function advanceShots(round,map,visible) {
  round.projectiles=round.projectiles.filter(shot=>{
    if (shot.kind==='homing') {
      if (round.tick-shot.born>=round.rules.equipment.homing.life*HZ){
        markShot(round,shot,round.tick-1,'end');return false;
      }
      const enemies=visible[shot.teamId].filter(e=>e.hp>0 && e.teamId!==shot.teamId);
      const enemy=enemies.find(e=>e.id===shot.targetId)??enemies.reduce((a,b)=>!a || distance(b,shot)<distance(a,shot)?b:a,null);
      // Coordinates come from the team's current sight sample, never from
      // the spectator's hidden live positions.
      shot.targetId=enemy?.id??null;
      if (enemy){
        const angle=towardsAngle(shot.angle,Math.atan2(enemy.y-shot.y,enemy.x-shot.x),2.8/HZ);
        if(angle!==shot.angle && shot.born!==round.tick)markShot(round,shot,round.tick-1,'turn');
        shot.angle=angle;
      }
    }
    // Range is total path length, not displacement. Clamp the final substep
    // even after a bounce and time its last mark against the full physics tick.
    const step=shot.speed/HZ,range=round.rules.equipment[shot.kind]?.range;
    if(range && shot.born!=null){
      const remaining=range-(round.tick-shot.born)*step;
      if(remaining<=step+1e-9){
        const lastStep=Math.min(step,Math.max(0,remaining));
        if(trace(round,map,shot,lastStep,step,1e-8)){
          markShot(round,shot,round.tick-1+lastStep/step,'end');
        }
        return false;
      }
    }
    return trace(round,map,shot,step);
  });
}
