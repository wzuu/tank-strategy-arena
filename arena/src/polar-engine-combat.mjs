import {BASE} from '../public/polar-rules.mjs';

// Contacts in a fixed step are collected before elimination. A shared victim
// set belongs to a twin-shot volley, including its reflected shots.
export function acceptProjectile(victim,group) {
  if(!victim.alive || victim.shieldTimer>0 || group?.has(victim.id))return false;
  group?.add(victim.id);
  return true;
}

export function polarDamage(victim,attacker,weapon,volley,tick) {
  if(!victim.alive || victim.shieldTimer>0)return;
  if(victim!==attacker){
    victim.lastCombat=victim.lastHit=attacker.lastCombat=tick;
    if(weapon==='normal' && !volley && attacker.talents?.fire13 && tick>=attacker.volleyReady) {
      attacker.volleyReady=tick+12*BASE.tickRate;
      attacker.volleyUntil=tick+5*BASE.tickRate;
    }
  }
  victim.hp=Math.max(0,victim.hp-(weapon==='missile'||weapon==='laser'?2:1));
  if(victim.hp>0)return 'hit';
  if(victim.talents?.body13 && !victim.escapeUsed) {
    victim.escapeUsed=true;victim.hp=1;
    victim.shieldUntil=tick+BASE.tickRate;victim.shieldTimer=1;
    return 'escape';
  }
  victim.alive=false;victim.burst=false;
  victim.lives--;
  victim.respawnTick=victim.lives>0?tick+BASE.respawnDelay:null;
  victim.eliminatedTick=victim.lives===0?tick:null;
  return victim===attacker?'selfDestruct':'kill';
}
export const volleyActive=(tank,tick)=>tank.volleyUntil>tick;

export function canEquipPolarWeapon(tank){
  return !tank.weapon || Boolean(tank.talents?.tactic13 && !tank.reserve);
}
export function equipPolarItem(tank,type){
  if(!canEquipPolarWeapon(tank))return;
  const pickup={type,ammo:type==='gatling'?7:1};
  if(!tank.weapon){
    tank.weapon=pickup.type;tank.weaponAmmo=pickup.ammo;
    if(tank.talents?.tactic13 && tank.firstReserve && !tank.reserve){
      tank.firstReserve=false;
      tank.reserve=pickup;
      return 'stocked';
    }
    return 'equipped';
  }
  tank.reserve=pickup;
  return 'reserved';
}
export function swapPolarItem(tank,tick,delay){
  if(!tank.reserve || tank.burst || tick<tank.switchReady)return false;
  const previous=tank.weapon?{type:tank.weapon,ammo:tank.weaponAmmo}:null;
  tank.weapon=tank.reserve.type;tank.weaponAmmo=tank.reserve.ammo;tank.reserve=previous;
  tank.switchReady=tick+delay;
  tank.fireReady=Math.max(tank.fireReady,tank.switchReady);
  tank.fireTimer=(tank.fireReady-tick)/BASE.tickRate;
  return true;
}

export function collectHealthPack(pack,tanks,radius){
  let chosen=null,best=Infinity;
  for(const tank of tanks){
    if(!tank.alive || tank.hp>=BASE.health)continue;
    const distance=Math.hypot(tank.x-pack.x,tank.y-pack.y);
    if(distance<radius(tank) && (distance<best || (distance===best && tank.id<chosen.id))){
      chosen=tank;best=distance;
    }
  }
  if(chosen)chosen.hp=Math.min(BASE.health,chosen.hp+(pack.type==='largeHealth'?2:1));
  return chosen;
}
