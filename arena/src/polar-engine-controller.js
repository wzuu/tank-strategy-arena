// Compiled alongside the arcade engine. A decision is held for four physics ticks.
// Movement and turret turning still advance every 1/60 second.
import {ACTIVATE_TICK, DEADLINE_TICK, eligibleForCircle, resolvePolarTarget} from '../../src/polar-engine-rules.mjs';

let roundGrid, roundMemory, captureTicks, polarEvents;
const levelOf=(tank,node)=>tank.talents?.[node] ?? 0;
const polarTarget=(tank,key)=>resolvePolarTarget(tank,gameState.tanks,key,roundGrid.objective,gameState.physicsTickCount);
const ticksUntil=tick=>Math.max(0,tick-gameState.physicsTickCount);

function polarMemory(strategy,tank) {
  const fields=new Set(strategy.rules.flatMap(rule=>rule.when.map(c=>c.field)));
  const actions=[...strategy.rules.map(rule=>rule.do),strategy.fallback];
  const seekBounce=actions.some(a=>a.move==='seekBounce');
  return {strategy,world:arenaSpec.usesWorldState(strategy),looks:[],needsBounce:seekBounce ||
    actions.some(a=>a.aim==='bounce') || strategy.rules.some(r=>r.when.some(c=>c.shotAim==='bounce')) ||
    fields.has('bounceShot') || fields.has('shotOpportunity'),seekBounce,
    typedItems:strategy.rules.some(r=>r.when.some(c=>c.powerup)),
    shootingFields:fields.has('directShot') || fields.has('shotOpportunity'),
    needsRisk:['forwardRisk','reverseRisk','holdRisk'].some(key=>fields.has(key)),
    events:[],swaps:[],engaged:0,progress:0,anchor:{x:tank.x,y:tank.y},until:0};
}

function polarPerception(tank,enemy,memory,tick,stationary) {
  const look=memory.looks[enemy.id] ??= {};
  const result=gameSignals(tank,enemy,memory,tick,stationary,look);
  const {signals}=result;
  const {tile,distance,size,objectiveId,objective}=roundGrid;
  const eta=p=>Math.round(distance[tile(p)][objectiveId]*size/tankTravelSpeed(p,1)*1000);
  const occupants=gameState.tanks.filter(p=>eligibleForCircle(p) && Math.hypot(p.x-objective.x,p.y-objective.y)<=objective.radius);
  Object.assign(signals,{hp:tank.hp,enemyHp:enemy.hp,lives:tank.lives,enemyLives:enemy.lives,resourceScore:0,
    enemyResourceScore:0,remainingMs:elapsedMs(DEADLINE_TICK-tick),
    reserveWeapon:tank.reserve?.type ?? 'none',reserveAmmo:tank.reserve?.ammo ?? 0,
    switchCooldownMs:elapsedMs(ticksUntil(tank.switchReady)),ammo:tank.weapon?tank.weaponAmmo:tank.normalAmmo,
    reviveMs:elapsedMs(ticksUntil(tank.respawnTick)),objectiveCountdownMs:elapsedMs(ticksUntil(ACTIVATE_TICK)),
    objectiveEtaMs:eta(tank),enemyObjectiveEtaMs:eta(enemy),objectiveState:tick<ACTIVATE_TICK?'inactive':
      occupants.length===0?'empty':occupants.length>1?'contested':occupants[0]===tank?'own':'enemy'});
  if (memory.world) {
    const original=signals.world;
    signals.world=c=>{
      if(c.field==='tankAmmo') {
        const p=gameState.tanks[c.slot??tank.id];
        return p.weapon?p.weaponAmmo:p.normalAmmo;
      }
      return original(c);
    };
  }
  return {...result,look};
}

function polarMove(tank,memory,action,enemy,perception,tick) {
  const {objective,center,tile,distance,adjacent}=roundGrid;
  const {context,look,nearest}=perception;
  const move=action.move;
  let goal=null,command={move:0,turn:0};
  switch(move) {
    case 'pursue': goal=enemy;break;
    case 'retreat': {
      const from=tile(tank),to=tile(enemy);
      const away=adjacent[from].reduce((best,id)=>distance[id][to]>distance[best][to]?id:best,from);
      if(away!==from) goal=center(away);
      break;
    }
    case 'collect': {
      const at=tile(tank);
      goal=action.powerup?gameState.powerups.filter(p=>p.type===action.powerup)
        .sort((a,b)=>distance[at][tile(a)]-distance[at][tile(b)])[0]:nearest;
      if(tank.hp===BASE.health && goal && isHealth(goal.type) && !action.powerup){
        goal=gameState.powerups.filter(p=>!isHealth(p.type)).sort((a,b)=>distance[at][tile(a)]-distance[at][tile(b)])[0];
      }
      break;
    }
    case 'flank': goal=center(context.flank);break;
    case 'cover': if(context.cover!=null)goal=center(context.cover);break;
    case 'junction': if(context.junction!=null)goal=center(context.junction);break;
    case 'seekBounce': if(look.bounce==null)goal=center(look.bounceTile??context.junction??context.flank);break;
    case 'capture': case 'guard': case 'contest': goal=objective;break;
    case 'toCell': goal=center(action.cell);break;
  }
  if(goal) command=routeInMaze(tank,goal);
  memory.goal=goal;
  if(move==='evade' || memory.evade) {
    const response=steerEvade(tank,memory,tick,move==='evade'?action:null,command);
    memory.steering=response.event;
    return response.command;
  }
  return command;
}

function decidePolar(tank,memory,tick) {
  const nearest=polarTarget(tank);
  if(!nearest) {memory.control=null;return;}
  const stationary=gameState.bulletTrajectories.length?evaluateDodgeReaction(tank,0,0):null;
  trackProgress(tank,memory,tick);
  const views=new Map();
  function view(enemy) {
    if(!enemy)return;
    if(!views.has(enemy.id))views.set(enemy.id,polarPerception(tank,enemy,memory,tick,stationary));
    return views.get(enemy.id);
  }
  const available=(action,conditions)=>[action.moveTarget,action.aimTarget,...conditions.map(c=>c.target)]
    .every(key=>!key || polarTarget(tank,key));
  const previous=memory.action;
  const {action,rule,reason}=selectAction(memory.strategy,memory,view(nearest).signals,tick,
    selector=>view(polarTarget(tank,selector))?.signals,available);
  const enemy=polarTarget(tank,action.moveTarget)??nearest,aim=polarTarget(tank,action.aimTarget)??nearest;
  const command=polarMove(tank,memory,action,enemy,view(enemy),tick);
  const where=view(aim);
  let swapped=false;
  if(action.switchWeapon && (previous!==action || memory.lastSwapPickup!==tank.itemsPicked)){
    swapped=polarSwap(tank);
    if(swapped)memory.lastSwapPickup=tank.itemsPicked;
  }
  if(tank.aimTargetSlot!=null && gameState.tanks[tank.aimTargetSlot]?.alive && tank.aimTargetSlot!==aim.id)tank.retargetTick=tick;
  tank.aimTargetSlot=aim.id;
  // Retain only observations read by the selected rule. Walls and public state
  // are already recoverable from the map and its corresponding replay frame.
  const conditions=rule<0?[]:memory.strategy.rules[rule].when;
  const inputs=conditions.map(c=>({field:c.field,
    value:readCondition(c,view(nearest).signals,k=>view(polarTarget(tank,k))?.signals)??null}));
  const approach=gameState.bulletTrajectories.filter(b=>b.ownerId!==tank.id).sort((a,b)=>
    (a.x-tank.x)**2+(a.y-tank.y)**2-(b.x-tank.x)**2-(b.y-tank.y)**2)[0];
  const incoming=approach?{owner:approach.ownerId,segments:approach.segments.map(s=>[coord(s.x1),coord(s.y1),coord(s.x2),coord(s.y2)])}:null;
  const point=memory.goal;
  const moveGoal=point?{x:coord(point.x),y:coord(point.y),cell:roundGrid.tile(point),...(point.type?{item:point.type}:{})}:null;
  const observations={inputs,incoming,moveGoal,objectiveEtaMs:view(nearest).signals.objectiveEtaMs,
    objectiveState:view(nearest).signals.objectiveState,targetHp:aim.hp,
    targetLives:aim.lives};
  memory.control={command,action,observations,aim:aim.id,bounce:where.look.bounce,junction:where.context.junction,
    moveTarget:enemy.id,rule,reason,swapped};
  memory.previousMove=action.move;
}

function polarController(tank,dt) {
  const memory=roundMemory[tank.id],tick=gameState.physicsTickCount;
  if(!memory.control || (tick-1)%4===0 || !gameState.tanks[memory.control.aim].alive)decidePolar(tank,memory,tick);
  if(!memory.control)return;
  const {command,action,aim,bounce,junction,rule,reason,moveTarget,swapped}=memory.control;
  const enemy=gameState.tanks[aim];
  if(tank.hasMobilityTalents)updatePolarMobility(tank,command,tick);
  dodgeCapture.movement(tank,command.move,command.turn,tick,gameState.bullets);
  moveTank(tank,command.move,command.turn,dt);
  const body=tank.angle;
  let desired=body;
  if(action.aim==='enemy')desired=bearing(tank,enemy);
  if(action.aim==='bounce' && bounce!=null)desired=bounce;
  if(action.aim==='junction' && junction!=null)desired=bearing(tank,roundGrid.center(junction));
  const turret=tank.turretAngle??body;
  const error=normalizeAngle(desired-turret);
  const rotation=polarTurretSpeed(tank)*dt;
  tank.turretAngle=normalizeAngle(turret+Math.sign(error)*Math.min(rotation,Math.abs(error)));
  tank.angle=tank.turretAngle;
  let fireReason='disabled',shotType=null;
  if(action.shoot!=='never' && tank.shieldTimer<=0) {
    if(tank.fireTimer>0 || !tank.weapon && !tank.normalAmmo)fireReason='cooldown';
    else if(enemy.shieldTimer>0)fireReason='enemy-shield';
    else if(Math.abs(error)>0.15)fireReason='turning';
    else {
      const shot=inspectGameShot(tank,enemy,tank.angle);
      fireReason=shot==='direct'||shot==='bounce' ? (polarFire(tank)?'fired':'cooldown') : shot;
      if(fireReason==='fired')shotType=shot;
    }
  }
  tank.angle=body;
  if(fireReason==='fired')memory.engaged=tick;
  if(swapped || fireReason==='fired' || (tick-1)%4===0){
    const event={tick,observations:memory.control.observations,rule:rule<0?null:rule,move:action.move,aim:action.aim??'movement',shoot:action.shoot,
      fireReason,...(shotType?{shotType}:{}),moveTarget,aimTarget:aim,hp:tank.hp,weapon:tank.weapon??'normal',
      ammo:tank.weapon?tank.weaponAmmo:tank.normalAmmo,reserveWeapon:tank.reserve?.type??'none',
      reserveAmmo:tank.reserve?.ammo??0,lives:tank.lives,resourceScore:0,
      switchReason:swapped?'reserve-weapon':reason,...(memory.steering?{steering:memory.steering}:{})};
    if(swapped)memory.swaps.push(event);
    saveDecision(memory,event);
    memory.control.swapped=false;memory.steering=null;
  }
}
