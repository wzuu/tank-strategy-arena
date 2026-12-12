import {polarAction,readsPolarZone} from '../../src/polar-compatibility.mjs';
// Compiled alongside the arcade engine. A decision is held for four physics ticks.
// Movement and turret turning still advance every 1/60 second.
import {DEADLINE_TICK, resolvePolarTarget} from '../../src/polar-engine-rules.mjs';

let roundGrid, roundMemory, polarEvents;
const levelOf=(tank,node)=>tank.talents?.[node] ?? 0;
const polarTarget=(tank,key)=>resolvePolarTarget(tank,gameState.tanks,key);
const ticksUntil=tick=>Math.max(0,tick-gameState.physicsTickCount);

function polarMemory(strategy,tank) {
  // Keep saved rule indices for decision traces.
  strategy={...strategy,rules:strategy.rules.map(rule=>({...rule,do:polarAction(rule.do)})),fallback:polarAction(strategy.fallback)};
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

// An opponent may have lives left while no enemy sprite is on the field.
function polarCanCollect(tank,type) {
  return isHealth(type)?tank.hp<BASE.health:canEquipPolarWeapon(tank);
}

function polarSoloPerception(tank,memory,tick,stationary) {
  const {tile,distance,adjacent,size}=roundGrid,from=tile(tank);
  const junction=nearestTile(from,id=>adjacent[id].length>=3);
  const context={from,junction,cover:null,flank:null};
  const look=memory.soloLook??={};
  const risk=dir=>{
    if(!memory.needsRisk)return 0;
    const path=dir===0 && stationary?stationary:evaluateDodgeReaction(tank,dir,0);
    return Math.min(100,Math.round(path.threat*100)+(path.hitsWall || path.hitsTank?25:0));
  };
  if(stationary?.enemyThreat)memory.engaged=tick;
  const signals={shielded:tank.shieldTimer>0,weapon:tank.gatlingLeft?'gatling':tank.weapon??'normal',
    cooldownMs:Math.max(0,Math.ceil((tank.gatlingLeft?tank.gatlingTimer:tank.fireTimer)*1000)),
    noEngagementMs:elapsedMs(tick-memory.engaged),noProgressMs:elapsedMs(tick-memory.progress),
    incomingImpactMs:Number.isFinite(stationary?.firstImpact)?Math.min(420,Math.round(stationary.firstImpact*1000)):null,
    forwardRisk:risk(1),reverseRisk:risk(-1),holdRisk:risk(0),exits:adjacent[from].length,deadEnd:adjacent[from].length<=1,
    junctionNearby:junction!=null && distance[from][junction]<=1,items:{}};
  const byType={};
  let nearest=null,best=Infinity;
  for(const item of gameState.powerups){
    const steps=distance[from][tile(item)];
    const values={powerupType:item.type,powerupEtaMs:Math.round(steps*size/tankTravelSpeed(tank,1)*1000),
      powerupDistancePx:Math.round(Math.hypot(tank.x-item.x,tank.y-item.y)),powerupExpiresMs:elapsedMs(item.expiresAt-tick)};
    if(values.powerupEtaMs>=values.powerupExpiresMs || !polarCanCollect(tank,item.type))continue;
    const prior=signals.items[item.type];
    if(!prior || values.powerupEtaMs<prior.powerupEtaMs){
      signals.items[item.type]=values;byType[item.type]=item;
    }
    if(steps<best){
      best=steps;nearest=item;Object.assign(signals,values);
    }
  }
  if(memory.world)signals.world=c=>{
    if(c.field.startsWith('enemy') || c.field.startsWith('shot'))return null;
    return worldValue(c,tank,null,memory,context,look,tick);
  };
  return {signals,nearest,byType,context,look};
}

function polarPerception(tank,enemy,memory,tick,stationary,aliveEnemyCount) {
  const look=enemy?(memory.looks[enemy.id]??={}):null;
  const result=enemy?gameSignals(tank,enemy,memory,tick,stationary,look):polarSoloPerception(tank,memory,tick,stationary);
  const {signals}=result;
  Object.assign(signals,{hp:tank.hp,enemyHp:enemy?.hp,lives:tank.lives,enemyLives:enemy?.lives,aliveEnemyCount,
    remainingMs:elapsedMs(DEADLINE_TICK-tick),
    reserveWeapon:tank.reserve?.type ?? 'none',reserveAmmo:tank.reserve?.ammo ?? 0,
    switchCooldownMs:elapsedMs(ticksUntil(tank.switchReady)),ammo:tank.weapon?tank.weaponAmmo:tank.normalAmmo,
    reviveMs:elapsedMs(ticksUntil(tank.respawnTick))});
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
  return {...result,look:look??result.look};
}

function polarMove(tank,memory,action,enemy,perception,tick) {
  const {center,tile,distance,adjacent}=roundGrid;
  const {context,look,nearest}=perception;
  const move=action.move;
  let goal=null,command={move:0,turn:0};
  switch(move) {
    case 'pursue': goal=enemy;break;
    case 'retreat': {
      if(!enemy)break;
      const from=tile(tank),to=tile(enemy);
      const away=adjacent[from].reduce((best,id)=>distance[id][to]>distance[best][to]?id:best,from);
      if(away!==from) goal=center(away);
      break;
    }
    case 'collect': {
      if(!enemy){
        goal=action.powerup?perception.byType[action.powerup]:nearest;
        break;
      }
      const at=tile(tank);
      goal=action.powerup?gameState.powerups.filter(p=>p.type===action.powerup)
        .sort((a,b)=>distance[at][tile(a)]-distance[at][tile(b)])[0]:nearest;
      if(tank.hp===BASE.health && goal && isHealth(goal.type) && !action.powerup){
        goal=gameState.powerups.filter(p=>!isHealth(p.type)).sort((a,b)=>distance[at][tile(a)]-distance[at][tile(b)])[0];
      }
      break;
    }
    case 'flank': if(context.flank!=null)goal=center(context.flank);break;
    case 'cover': if(context.cover!=null)goal=center(context.cover);break;
    case 'junction': if(context.junction!=null)goal=center(context.junction);break;
    case 'seekBounce': if(enemy && look.bounce==null)goal=center(look.bounceTile??context.junction??context.flank);break;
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
  const enemyCount=nearest?gameState.tanks.filter(t=>t!==tank && t.alive).length:0;
  if(memory.control && (memory.control.aim!=null)!==Boolean(nearest))memory.until=0;
  const stationary=gameState.bulletTrajectories.length?evaluateDodgeReaction(tank,0,0):null;
  trackProgress(tank,memory,tick);
  const views=new Map();
  function view(enemy) {
    const id=enemy?.id??null;
    if(!views.has(id))views.set(id,polarPerception(tank,enemy,memory,tick,stationary,enemyCount));
    return views.get(id);
  }
  function targetSignals(selector) {
    const target=polarTarget(tank,selector);
    return target?view(target).signals:undefined;
  }
  function available(action,conditions) {
    if(conditions.some(readsPolarZone))return false;
    if(!nearest)return ['collect','evade','hold','junction','toCell'].includes(action.move) &&
      (action.move!=='collect' || !action.powerup || view(null).byType[action.powerup]) && !conditions.some(c=>c.target);
    return [action.moveTarget,action.aimTarget,...conditions.map(c=>c.target)].every(key=>!key || polarTarget(tank,key));
  }
  const previous=memory.action;
  const {action,rule,reason}=selectAction(memory.strategy,memory,view(nearest).signals,tick,
    targetSignals,available);
  const enemy=polarTarget(tank,action.moveTarget)??nearest,aim=polarTarget(tank,action.aimTarget)??nearest;
  const command=polarMove(tank,memory,action,enemy,view(enemy),tick);
  const where=view(aim);
  let swapped=false;
  if(action.switchWeapon && (previous!==action || memory.lastSwapPickup!==tank.itemsPicked)){
    swapped=polarSwap(tank);
    if(swapped)memory.lastSwapPickup=tank.itemsPicked;
  }
  if(aim && tank.aimTargetSlot!=null && gameState.tanks[tank.aimTargetSlot]?.alive && tank.aimTargetSlot!==aim.id)tank.retargetTick=tick;
  tank.aimTargetSlot=aim?.id??null;
  // Retain only observations read by the selected rule. Walls and public state
  // are already recoverable from the map and its corresponding replay frame.
  const conditions=rule<0?[]:memory.strategy.rules[rule].when;
  const inputs=conditions.map(c=>({field:c.field,
    value:readCondition(c,view(nearest).signals,targetSignals)??null}));
  const approach=gameState.bulletTrajectories.filter(b=>b.ownerId!==tank.id).sort((a,b)=>
    (a.x-tank.x)**2+(a.y-tank.y)**2-(b.x-tank.x)**2-(b.y-tank.y)**2)[0];
  const incoming=approach?{owner:approach.ownerId,segments:approach.segments.map(s=>[coord(s.x1),coord(s.y1),coord(s.x2),coord(s.y2)])}:null;
  const point=memory.goal;
  const moveGoal=point?{x:coord(point.x),y:coord(point.y),cell:roundGrid.tile(point),...(point.type?{item:point.type}:{})}:null;
  const observations={inputs,incoming,moveGoal,targetHp:aim?.hp??null,
    targetLives:aim?.lives??null};
  memory.control={command,action,observations,aim:aim?.id??null,bounce:where.look.bounce,junction:where.context.junction,
    moveTarget:enemy?.id??null,rule,reason,swapped};
  memory.previousMove=action.move;
}

function polarController(tank,dt) {
  const memory=roundMemory[tank.id],tick=gameState.physicsTickCount;
  const control=memory.control;
  if(!control || (tick-1)%4===0 ||
    (control.aim!=null?!gameState.tanks[control.aim].alive:gameState.tanks.some(t=>t!==tank && t.alive)))
    decidePolar(tank,memory,tick);
  if(!memory.control)return;
  const {command,action,aim,bounce,junction,rule,reason,moveTarget,swapped}=memory.control;
  const enemy=gameState.tanks[aim];
  if(tank.hasMobilityTalents)updatePolarMobility(tank,command,tick);
  dodgeCapture.movement(tank,command.move,command.turn,tick,gameState.bullets);
  moveTank(tank,command.move,command.turn,dt);
  const body=tank.angle;
  let desired=body;
  if(enemy && action.aim==='enemy')desired=polarEnemyAim(tank,enemy);
  if(action.aim==='bounce' && bounce!=null)desired=bounce;
  if(action.aim==='junction' && junction!=null)desired=bearing(tank,roundGrid.center(junction));
  const turret=tank.turretAngle??body;
  const error=normalizeAngle(desired-turret);
  const rotation=polarTurretSpeed(tank)*dt;
  tank.turretAngle=normalizeAngle(turret+Math.sign(error)*Math.min(rotation,Math.abs(error)));
  tank.angle=tank.turretAngle;
  let fireReason='disabled',shotType=null;
  if(enemy && action.shoot!=='never' && tank.shieldTimer<=0) {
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
      reserveAmmo:tank.reserve?.ammo??0,lives:tank.lives,
      switchReason:swapped?'reserve-weapon':reason,...(memory.steering?{steering:memory.steering}:{})};
    if(swapped)memory.swaps.push(event);
    saveDecision(memory,event);
    memory.control.swapped=false;memory.steering=null;
  }
}
