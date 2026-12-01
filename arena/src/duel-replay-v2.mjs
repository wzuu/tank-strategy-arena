// A read-only observer of the arena's sprite controls and collision substeps.
function createReplayEventCapture(moveGhost,radius,clearance=8) {
  const players=new Map(),kills=[],dodges=[];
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
  function kill(victim,killer,weapon,reflected,tick) {
    if(victim.alive && victim.shieldTimer<=0 && (killer===0 || killer===1) && killer!==victim.id)
      kills.push({type:'kill',tick,killer,victim:victim.id,x:victim.x,y:victim.y,weapon,reflected:Boolean(reflected)});
  }
  function events() {
    const chosen=[],bySlot=[-Infinity,-Infinity];
    for(const event of dodges.sort((a,b)=>a.tick-b.tick || a.slot-b.slot)) {
      if(event.tick-(chosen.at(-1)?.tick ?? -Infinity)<300 || event.tick-bySlot[event.slot]<480) continue;
      chosen.push(event);
      bySlot[event.slot]=event.tick;
      if(chosen.length===2) break;
    }
    return [...chosen,...kills].sort((a,b)=>a.tick-b.tick);
  }
  return {movement,advance,sample,finish,kill,events};
}

// Attach the observer after the gameplay hash is computed. Recording presentation events
// must not invalidate queued simulations, start a season or change any gameplay state.
export function addDuelReplayEvents(engine) {
  function replace(before,after) {
    if(engine.split(before).length!==2) throw new Error('Replay observer hook drifted: '+before);
    engine=engine.replace(before,()=>after);
  }
  replace('function simulateRound(entries,seed,swap,{previousV2=false}={}) {',
    'let replayObserver;\nfunction simulateRound(entries,seed,swap,{previousV2=false}={}) {\n  replayObserver=createReplayEventCapture(moveTank,TANK_RADIUS);');
  replace('  moveTank(tank,command.move,command.turn,dt);',
    '  replayObserver.movement(tank,command.move,command.turn,tick,gameState.bullets);\n  moveTank(tank,command.move,command.turn,dt);');
  replace('  const dodgeObservers = prepareDodgeObservers(dt);',
    '  const dodgeObservers = prepareDodgeObservers(dt);\n  replayObserver.advance(gameState.tanks,gameState.physicsTickCount,dt);');
  replace('if (!destroyed) observeDodgePasses(dodgeObservers, b, reflected);',
    'if (!destroyed) { observeDodgePasses(dodgeObservers,b,reflected); replayObserver.sample(b,gameState.tanks,gameState.physicsTickCount,reflected); }');
  replace('  finishDodgePasses(dodgeObservers);','  finishDodgePasses(dodgeObservers);\n  replayObserver.finish(gameState.tanks);');
  replace("killTank(target, tank.id, '激光');",
    "replayObserver.kill(target,tank.id,'laser',i>0,gameState.physicsTickCount);\n          killTank(target,tank.id,'激光');");
  replace('killTank(tank, b.ownerId);',
    'replayObserver.kill(tank,b.ownerId,b.type,b.dodgeLeg>0 || reflected,gameState.physicsTickCount);\n          killTank(tank,b.ownerId);');
  replace('return {...result,objective:roundGrid.objective,','return {...result,events:replayObserver.events(),objective:roundGrid.objective,');
  return engine+'\n'+createReplayEventCapture.toString();
}
