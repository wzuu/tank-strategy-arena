// A read-only observer of the arena's sprite controls and collision substeps.
export function createReplayEventCapture(moveGhost,radius,clearance=8) {
  const players=new Map(),eliminations=[],dodges=[],deaths=[];
  const sounds=[];
  let soundTick,heard=new Set();
  function sound(tick,type,weapon) {
    if (tick!==soundTick) {soundTick=tick;heard.clear();}
    const key=type+' '+weapon;
    if (heard.has(key)) return;
    heard.add(key);
    sounds.push({tick,type,...(weapon?{weapon}:{})});
  }
  const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function movement(tank,move,turn,tick,bullets) {
    let memory=players.get(tank.id);
    if(!memory) {
      memory={move:0,turn:0,lastTurn:0,checks:[],used:new WeakSet()};
      players.set(tank.id,memory);
    }
    const changed=move!==memory.move || Math.abs(turn-memory.turn)>=.25;
    const previous={move:memory.move,turn:memory.lastTurn};
    memory.lastTurn=turn;
    if(!changed) return;
    memory.move=move;
    memory.turn=turn;
    if(!tank.alive || tank.shieldTimer>0) return;
    const shots=new Map();
    for(const bullet of bullets) if(bullet.ownerId!==tank.id && !memory.used.has(bullet)) shots.set(bullet,{closest:Infinity});
    if(shots.size) memory.checks.push({tick,previous,ghost:{x:tank.x,y:tank.y,angle:tank.angle,id:tank.id,mobility:tank.mobility},shots});
  }
  function advance(tanks,tick,dt) {
    for(const tank of tanks) {
      const memory=players.get(tank.id);
      if(!memory) continue;
      if(!tank.alive || tank.shieldTimer>0){memory.checks=[];continue;}
      memory.checks=memory.checks.filter(c=>tick-c.tick<36 && c.shots.size);
      for(const check of memory.checks) {
        moveGhost(check.ghost,check.previous.move,check.previous.turn,dt);
        // A hypothetical collision with the other sprite would change its path.
        if(tanks.some(other=>other.id!==tank.id && other.alive && gap(other,check.ghost)<2*radius))
          check.shots.clear();
      }
    }
  }
  function sample(bullet,tanks,tick,reflected) {
    for(const tank of tanks) {
      const memory=players.get(tank.id);
      if(!memory || !tank.alive || tank.shieldTimer>0 || memory.used.has(bullet)) continue;
      for(const check of memory.checks) {
        let shot=check.shots.get(bullet);
        if(!shot) continue;
        if(shot.leg!==bullet.dodgeLeg && !shot.candidate) {
          shot={leg:bullet.dodgeLeg,closest:Infinity};
          check.shots.set(bullet,shot);
        }
        const contact=radius+bullet.radius-1;
        const actual=gap(tank,bullet)-contact;
        if(tick-check.tick<18 && gap(check.ghost,bullet)<contact && gap(tank,check.ghost)>.01)
          shot.wouldHit=true;
        if(actual<shot.closest) {
          shot.closest=actual;
          shot.event={type:'dodge',tick,slot:tank.id,x:tank.x,y:tank.y};
        }
        if(shot.wouldHit && shot.closest>=0 && shot.closest<=clearance && (actual>shot.closest+1 || reflected)) {
          // Final survival is checked after all projectile substeps in this tick.
          shot.candidate=shot.event;
        }
      }
    }
  }
  function finish(tanks) {
    for(const tank of tanks) {
      const memory=players.get(tank.id);
      if(!memory || !tank.alive || tank.shieldTimer>0) continue;
      for(const check of memory.checks) for(const [bullet,shot] of check.shots) {
        if(!shot.candidate || memory.used.has(bullet)) continue;
        dodges.push(shot.candidate);
        memory.used.add(bullet);
        check.shots.delete(bullet);
      }
    }
  }
  function kill(victim,killer,weapon,reflected,tick,attacker,walls=[],cover) {
    if(victim.alive && victim.shieldTimer<=0){
      const nearWall=walls.some(w=>{
        const x=Math.max(Math.min(w.x1,w.x2),Math.min(victim.x,Math.max(w.x1,w.x2)));
        const y=Math.max(Math.min(w.y1,w.y2),Math.min(victim.y,Math.max(w.y1,w.y2)));
        return Math.hypot(victim.x-x,victim.y-y)<=2*radius;
      });
      deaths.push({tick,victim:victim.id,killer,weapon,reflected:Boolean(reflected),nearWall,coverNearby:cover?.(victim,attacker)??null,
        distancePx:attacker?Math.round(gap(attacker,victim)):null});
    }
    if(victim.alive) sound(tick,'impact');
    if(victim.alive && victim.shieldTimer<=0) sound(tick,'explosion');
    if(victim.alive && victim.shieldTimer<=0 && Number.isInteger(killer) && killer>=0 && killer<=2 && (killer!==victim.id || reflected)) {
      const type=killer===victim.id?'selfDestruct':'kill';
      eliminations.push({type,tick,killer,victim:victim.id,x:victim.x,y:victim.y,weapon,reflected:Boolean(reflected)});
    }
  }
  function events() {
    const chosen=[],bySlot=[-Infinity,-Infinity,-Infinity];
    for(const event of dodges.sort((a,b)=>a.tick-b.tick || a.slot-b.slot)) {
      if(event.tick-(chosen.at(-1)?.tick ?? -Infinity)<300 || event.tick-bySlot[event.slot]<480) continue;
      chosen.push(event);
      bySlot[event.slot]=event.tick;
      if(chosen.length===2) break;
    }
    return [...chosen,...eliminations].sort((a,b)=>a.tick-b.tick);
  }
  return {movement,advance,sample,finish,kill,events,sound,sounds,evidence:()=>({version:1,dodges,deaths})};
}
