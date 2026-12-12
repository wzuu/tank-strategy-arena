import {detour} from './frontline-detour.mjs';
import {HZ,event} from './frontline-engine-combat.mjs';
import {distance} from './frontline-maps.mjs';
import {detourPolicyV1} from './frontline-rules.mjs';

// The operator may opt an already committed round into path repair. The old
// snapshot stays intact. No time before the receipt counts as stall evidence.
export function activateRecovery(state,receipt){
  const r=state.round,policy=detourPolicyV1;
  if(state.status!=='running' || !r?.overtime || state.recovery || r.rules.overtimePolicy?.limitSeconds ||
      !receipt || receipt.version!==policy.version || r.number!==receipt.round ||
      receipt.fromTick!==r.tick+1 || !Number.isSafeInteger(receipt.afterSegment) || receipt.afterSegment<1)
    throw Error('Overtime recovery does not match this checkpoint');
  const {version,round,fromTick,afterSegment}=receipt;
  state.recovery={version,round,fromTick,afterSegment};
  state.rules.overtimePolicy=r.rules.overtimePolicy=structuredClone(policy);
  delete r.standoff;
  r.events.push({type:'overtimeRecovery',t:fromTick/HZ,...state.recovery});
}

// A sufficient proof, deliberately narrow. Even rules depending on time,
// visibility, a future order or a respawn must not be able to start movement
// or combat. An unconditional overtime rule masks all rules after it.
function permanentlyParked(t){
  if(t.hp<=0 || !t.strategy)return false;
  const safe=a=>a && (a.fire===false || t.weapon==='shield') &&
    (a.move==='hold' || (a.move==='position' && distance(t,a.position)<.08));
  for(const rule of t.strategy.rules){
    if(rule.when.some(c=>c.field==='overtime' && c.value===false))continue;
    if(!safe(rule.do))return false;
    if(rule.when.every(c=>c.field==='overtime' && c.op==='eq' && c.value===true))return true;
  }
  return safe(t.strategy.fallback);
}

function stop(state,status,reason){
  state.status=status;
  state.stopReason=reason;
  event(state.round,'overtimeStop',{status,reason});
}

// This state travels with the simulation, never with a worker or a wall clock.
// Track individuals, not just counts: a visiting third defender neither resets
// the two permanent occupants nor inherits time from a departing core vehicle.
export function reviewOvertime(state){
  const {round:r,map}=state;
  const policy=r.rules.overtimePolicy;
  const contested=r.direction==='contested';
  if(!contested && r.direction!=='blocked'){
    delete r.standoff;
    return;
  }
  const progress=r.cart?r.travel:r.capture;
  if(!r.standoff || r.standoff.progress!==progress || r.standoff.contested!==contested){
    r.standoff={progress,contested,lastEngagement:r.tick,units:{},reviews:0,next:r.tick};
  }
  const log=r.standoff,center=r.cart??map.target,radius=r.cart?map.cartRadius:map.target.r;
  const age={red:0,blue:0},eligible=[];
  const interval=(policy?.intervalSeconds??20)*HZ;
  for(const t of r.tanks){
    const prev=log.units[t.id];
    // An exchange involving another established occupant is still active
    // play, even when two parked anchors have survived the entire contest.
    if(prev && prev.hp!==t.hp && r.tick-prev.entered>=interval)log.lastEngagement=r.tick;
    if(t.hp<=0 || distance(t,center)>radius+1e-8){
      delete log.units[t.id];
      continue;
    }
    if(!prev || prev.hp!==t.hp || distance(t,prev)>.04){
      log.units[t.id]={x:t.x,y:t.y,hp:t.hp,since:r.tick,entered:prev?.entered??r.tick};
      continue;
    }
    const ticks=r.tick-prev.since;
    age[t.color]=Math.max(age[t.color],ticks);
    if(ticks>=interval)eligible.push(t);
  }
  const unchanged=contested?Math.min(age.red,age.blue):age.red;
  if(unchanged<interval || r.tick<log.next)return;
  log.next=r.tick+interval;
  log.reviews++;
  if(policy){
    let rerouted=0;
    for(const t of eligible)if(detour(r,map,t))rerouted++;
    event(r,'overtimeReview',{number:log.reviews,rerouted});
    // The v5 round clock resolves even a deliberate permanent hold.
    if(policy.limitSeconds)return;
    if(!state.recovery && contested && !rerouted && log.reviews>=policy.confirmations &&
        unchanged>=policy.confirmations*interval && !r.projectiles.length &&
        r.tanks.every(permanentlyParked)){
      stop(state,'stalled','permanent-hold');
      return;
    }
  }
  // Unknown or cyclic strategies are not proof. Keep the full checkpoint
  // instead of settling or appending archive pages forever. Old simulations
  // have only this safety stop, never new steering or a retroactive outcome.
  if(Math.min(unchanged,r.tick-log.lastEngagement)>=(policy?.pauseSeconds??600)*HZ)
    stop(state,'paused','objective-deadlock');
}
