function resolveTarget(tank,players,selector='nearest') {
  if(selector==='other1' || selector==='other2') {
    // Aliases follow participant slots, independent of the per-round spawn permutation.
    const offset=selector==='other1'?1:2;
    if(offset>=players.length) return null;
    return players.find(other=>other.alive && other.id===(tank.id+offset)%players.length) ?? null;
  }
  let nearest=null,best=Infinity;
  for(const other of players) {
    if(!other.alive || other.id===tank.id) continue;
    const dist=(other.x-tank.x)**2+(other.y-tank.y)**2;
    if(dist<best || (dist===best && other.id<nearest.id)) {best=dist;nearest=other;}
  }
  return nearest;
}

function readCondition(condition,signals,targetSignals){
  const {field,target,powerup}=condition;
  const source=target?targetSignals(target):signals;
  if(Object.hasOwn(arenaSpec.WORLD_FIELDS,field))return source?.world?.(condition);
  return powerup?source?.items?.[powerup]?.[field]:source?.[field];
}
function evaluateStrategy(strategy,signals,targetSignals,available) {
  return strategy.rules.findIndex(({when,do:action})=>available(action,when) && when.every(condition=>{
    const {op,value}=condition;
    const actual=readCondition(condition,signals,targetSignals);
    if(actual==null) return false;
    return op==='eq'?actual===value:op==='lte'?actual<=value:actual>=value;
  }));
}

function selectAction(strategy,memory,signals,tick,targetSignals=()=>signals,available=()=>true) {
  const proposed=evaluateStrategy(strategy,signals,targetSignals,available);
  const emergency=signals.incomingImpactMs!=null && memory.action?.interruptOnThreat!==false;
  const previous=strategy.rules[memory.rule];
  const locked=tick<memory.until && !emergency && (!previous || available(previous.do,previous.when));
  const rule=locked?memory.rule:proposed;
  const action=rule<0?strategy.fallback:strategy.rules[rule].do;
  const changed=memory.rule!==rule;
  const reason=memory.rule===undefined?'initial':changed && emergency && tick<memory.until?'threat':
    changed?'rule':locked?'locked':'continue';
  if(changed) memory.until=tick+Math.ceil((action.minDurationMs ?? 0)*.06);
  memory.rule=rule;
  memory.action=action;
  return {rule,action,reason};
}

function saveDecision(memory,event) {
  // Keep key changes and a periodic explanation, without writing a private trace every tick.
  const list=memory.events,last=list.at(-1);
  const changed=event.steering || !last || event.rule!==last.rule || event.move!==last.move || event.moveTarget!==last.moveTarget ||
    event.aimTarget!==last.aimTarget || event.fireReason!==last.fireReason;
  if(last && !changed && event.tick-last.tick<300) return;
  if(last && !event.steering && event.tick-last.tick<12 && event.fireReason!=='fired' &&
      (event.switchReason==='continue' || event.switchReason==='locked')) return;
  if(list.length===192) {
    // Make room while retaining a chronological sample of both halves of the game.
    memory.events=list.filter((_,i)=>i%2===0 || i===list.length-1);
  }
  memory.events.push(event);
}

function inspectGameShot(tank,enemy,angle) {
  const reach=tank.weapon==='laser'?1600:520;
  const offset=TANK_RADIUS+BULLET_RADIUS+4.5;
  const muzzle=castRay(tank.x,tank.y,angle,offset+2,0,tank.id,false);
  if(muzzle.totalDist<offset+1) return 'blocked';
  const x=tank.x+Math.cos(angle)*offset,y=tank.y+Math.sin(angle)*offset;
  const ray=castRay(x,y,angle,reach,1,tank.id);
  if(ray.hitSelf) return 'unsafe';
  if(ray.hitTank!==enemy) return 'no-opportunity';
  if(wouldShotHitSelfSoon({...tank,angle})) return 'unsafe';
  if(tank.weapon==='laser' && activeRules.allowSelfDamage) {
    const laser=castRay(x,y,angle,reach,1,tank.id,false);
    if(laser.points.length>2) {
      const [a,b]=laser.points.slice(1);
      const near=closestPointOnSegment(tank.x,tank.y,a.x,a.y,b.x,b.y);
      if(Math.hypot(tank.x-near.x,tank.y-near.y)<TANK_RADIUS+2) return 'unsafe';
    }
  }
  return ray.points.length>2?'bounce':'direct';
}

// Inspect the arcade sprite's 16 discrete facing icons using the game's collision query.
function bounceFacing(tank,enemy) {
  for(let icon=0;icon<16;icon++) {
    const angle=icon*Math.PI/8;
    if(inspectGameShot(tank,enemy,angle)==='bounce') return angle;
  }
  return null;
}
const bearing=(from,to)=>Math.atan2(to.y-from.y,to.x-from.x);
const elapsedMs=ticks=>Math.round(ticks*1000/60);

function trackProgress(tank,memory,tick) {
  const goal=memory.goal;
  if(goal) {
    const {tile,distance,center,adjacent,size}=roundGrid;
    const from=tile(tank),to=tile(goal);
    const next=adjacent[from].find(id=>distance[id][to]<distance[from][to]);
    const point=next===undefined?goal:center(next);
    let remaining=distance[from][to]*size+Math.hypot(tank.x-point.x,tank.y-point.y);
    if(memory.previousMove==='retreat') remaining=-remaining;
    const key=memory.previousMove+'/'+to;
    if(key!==memory.goalKey || remaining<=memory.bestDistance-8) {
      memory.progress=tick;
      memory.goalKey=key;
      memory.bestDistance=remaining;
    }
  } else {
    memory.goalKey=null;
    if(Math.hypot(tank.x-memory.anchor.x,tank.y-memory.anchor.y)>=8) memory.progress=tick;
  }
  if(memory.progress===tick) memory.anchor={x:tank.x,y:tank.y};
}

function nearestTile(origin,accept,maxDistance=77) {
  const {adjacent,distance}=roundGrid;
  let best=null,steps=maxDistance+1;
  for(let id=0;id<adjacent.length;id++) {
    const walk=distance[origin][id];
    if(walk<steps && accept(id)){steps=walk;best=id;}
  }
  return best;
}
function mazeContext(tank,enemy,memory) {
  const {tile,center,adjacent,distance}=roundGrid;
  const from=tile(tank),to=tile(enemy);
  if(memory.from===from && memory.to===to) return memory.context;
  memory.from=from;
  memory.to=to;
  const junction=nearestTile(from,id=>adjacent[id].length>=3);
  const visible=id=>{
    const p=center(id);
    return castRay(p.x,p.y,bearing(p,enemy),Math.hypot(p.x-enemy.x,p.y-enemy.y)+2,0,tank.id).hitTank===enemy;
  };
  const cover=nearestTile(from,id=>id!==from && !visible(id),4);
  // Pick a reachable side approach next to the opponent, avoiding its direct approach tile.
  const front=adjacent[to].reduce((a,b)=>distance[from][a]<=distance[from][b]?a:b);
  const flank=nearestTile(from,id=>adjacent[to].includes(id) && id!==front) ?? to;
  memory.context={from,to,junction,cover,flank};
  return memory.context;
}
function gameSignals(tank,enemy,memory,tick,stationary,look=memory) {
  const {tile,center,distance,objective,objectiveId,size,adjacent}=roundGrid;
  const context=memory.legacy?{from:tile(tank),to:tile(enemy)}:mazeContext(tank,enemy,look);
  const {from,to,cover,junction}=context;
  const separation=Math.hypot(enemy.x-tank.x,enemy.y-tank.y);
  const range=p=>Math.hypot(p.x-tank.x,p.y-tank.y);
  const items=gameState.powerups;
  const nearest=memory.legacy ? items.reduce((a,b)=>!a || range(b)<range(a)?b:a,null):
    items.reduce((a,b)=>!a || distance[from][tile(b)]<distance[from][tile(a)]?b:a,null);
  const impact=stationary && Number.isFinite(stationary.firstImpact)?Math.min(420,Math.round(stationary.firstImpact*1000)):null;
  if(stationary?.enemyThreat) memory.engaged=tick;

  const signals={
    enemyDistancePx:Math.round(separation),powerupDistancePx:nearest?Math.round(range(nearest)):null,
    incomingImpactMs:impact,shielded:tank.shieldTimer>0,weapon:tank.gatlingLeft?'gatling':tank.weapon ?? 'normal',
    noEngagementMs:elapsedMs(tick-memory.engaged),noProgressMs:elapsedMs(tick-memory.progress)
  };
  if(memory.legacy) return {signals,nearest,context};
  const aim=bearing(tank,enemy);
  const active=tick>=objective.activationTick;
  const within=p=>Math.hypot(p.x-objective.x,p.y-objective.y)<=objective.radius;
  const eta=(actor,a,b)=>Math.min(90000,Math.round(distance[a][b]*size/tankTravelSpeed(actor,1)*1000));
  const expires=item=>item?.expiresAt==null?null:elapsedMs(item.expiresAt-tick);
  if(memory.typedItems) {
    signals.items={};
    for(const item of items) {
      const id=tile(item),prior=signals.items[item.type];
      const time=eta(tank,from,id);
      if(!prior || time<prior.powerupEtaMs) signals.items[item.type]={powerupType:item.type,
        powerupDistancePx:Math.round(range(item)),powerupEtaMs:time,enemyPowerupEtaMs:eta(enemy,to,id),powerupExpiresMs:expires(item)};
    }
  }
  if(look.lookTick===undefined || tick-look.lookTick>=12) {
    look.lookTick=tick;
    look.direct=memory.shootingFields && inspectGameShot(tank,enemy,aim)==='direct';
    look.bounce=memory.needsBounce?bounceFacing(tank,enemy):null;
    look.bounceTile=null;
    if(memory.seekBounce && look.bounce===null) {
      look.bounceTile=adjacent[from].find(id=>bounceFacing({...tank,...center(id)},enemy)!==null) ?? null;
    }
  }
  const risk=dir=>{
    if(!memory.needsRisk) return 0;
    const ev=dir===0 && stationary?stationary:evaluateDodgeReaction(tank,dir,0);
    return Math.min(100,Math.round(ev.threat*100)+(ev.hitsWall || ev.hitsTank?25:0));
  };
  const inside=gameState.tanks.filter(p=>p.alive && within(p));
  Object.assign(signals,{
    enemyVisible:castRay(tank.x,tank.y,aim,separation+2,0,tank.id).hitTank===enemy,
    enemyPathCells:distance[from][to],directShot:look.direct,bounceShot:look.bounce!==null,
    shotOpportunity:look.direct?'direct':look.bounce!==null?'bounce':'none',
    cooldownMs:Math.max(0,Math.ceil((tank.gatlingLeft?tank.gatlingTimer:tank.fireTimer)*1000)),ammo:tank.gatlingLeft || (tank.weapon?1:activeRules.maxBullets-getActiveNormalBulletCount(tank.id)),
    enemyShielded:enemy.shieldTimer>0,enemyWeapon:enemy.gatlingLeft?'gatling':enemy.weapon ?? 'normal',remainingMs:elapsedMs(5400-tick),
    forwardRisk:risk(1),reverseRisk:risk(-1),holdRisk:risk(0),exits:adjacent[from].length,deadEnd:adjacent[from].length<=1,
    coverNearby:cover!==null && distance[from][cover]<=1,junctionNearby:junction!==null && distance[from][junction]<=1,
    powerupType:nearest?.type,powerupExpiresMs:expires(nearest),powerupEtaMs:nearest?eta(tank,from,tile(nearest)):null,enemyPowerupEtaMs:nearest?eta(enemy,to,tile(nearest)):null,
    objectiveActive:active,objectiveState:!active?'inactive':inside.length>1?'contested':inside.length===0?'empty':inside[0]===tank?'own':'enemy',
    ownCaptureMs:elapsedMs(captureTicks[tank.id]),enemyCaptureMs:elapsedMs(captureTicks[enemy.id]),
    objectiveEtaMs:active?eta(tank,from,objectiveId):null,enemyObjectiveEtaMs:active?eta(enemy,to,objectiveId):null
  });
  if(memory.world)signals.world=condition=>worldValue(condition,tank,enemy,memory,context,look,tick);
  return {signals,nearest,context};
}
