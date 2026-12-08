// Appended inside the trusted headless engine at build time.
function tankTravelSpeed(tank,move) {
  const scale=move>0 ? (tank.mobility?.forward ?? 100)/100 : (tank.mobility?.reverse ?? 100)/100;
  const speed=move>0 ? activeRules.tankSpeed : activeRules.tankSpeed*0.72;
  return speed*scale;
}
function aimAt(tank, point, reverse = false) {
  const angle = Math.atan2(point.y - tank.y, point.x - tank.x);
  const error = normalizeAngle(angle - tank.angle);
  return {move: Math.abs(error) < 0.62 ? (reverse ? -1 : 1) : 0,
    turn: Math.max(-1, Math.min(1, error * 4))};
}

function navigateTo(tank, point) {
  const cell = pos => ({
    r: Math.max(0, Math.min(mazeDim.rows - 1, Math.floor(pos.y / mazeDim.cellSize))),
    c: Math.max(0, Math.min(mazeDim.cols - 1, Math.floor(pos.x / mazeDim.cellSize)))
  });
  const from = cell(tank), to = cell(point);
  const next = findNextCellBFS(from.r, from.c, to.r, to.c);
  if (!next) return aimAt(tank, point);
  return aimAt(tank, {x: (next.c + 0.5) * mazeDim.cellSize, y: (next.r + 0.5) * mazeDim.cellSize});
}

function rankedAction(tank, dt) {
  const target=selector=>resolveTarget(tank,gameState.tanks,selector);
  const nearestEnemy=target();
  if (!nearestEnemy) return;
  const memory=roundMemory[tank.id],tick=gameState.physicsTickCount;
  const stationary=gameState.bulletTrajectories.length?evaluateDodgeReaction(tank,0,0):null;
  trackProgress(tank,memory,tick);
  const cached=[];
  const perception=enemy=>{
    if(!enemy) return null;
    if(!cached[enemy.id]) {
      const look=memory.looks[enemy.id] ??= {};
      cached[enemy.id]={...gameSignals(tank,enemy,memory,tick,stationary,look),look};
    }
    return cached[enemy.id];
  };
  const {signals,nearest}=perception(nearestEnemy);
  const available=(action,conditions)=>[action.moveTarget,action.aimTarget,...conditions.map(c=>c.target)]
    .every(selector=>!selector || target(selector));
  const {action,rule,reason}=selectAction(memory.strategy,memory,signals,tick,
    selector=>perception(target(selector))?.signals,available);
  const enemy=target(action.moveTarget) ?? nearestEnemy,aimEnemy=target(action.aimTarget) ?? nearestEnemy;
  const {context,look}=perception(enemy);
  const aimView=perception(aimEnemy);
  const idleCapture=memory.legacy && tick-Math.max(memory.engaged,roundGrid.objective.activationTick)>=300;
  const move=idleCapture?'capture':action.move,aim=action.aim ?? 'movement';
  const {center,tile,distance,objective}=roundGrid;
  memory.goal=move==='pursue' || move==='retreat'?enemy:null;
  let command={move:0,turn:aimAt(tank,enemy).turn};
  if(move==='pursue') command=navigateTo(tank,enemy);
  if(move==='retreat') command=aimAt(tank,enemy,true);
  if(move==='collect') {
    const from=tile(tank);
    const item=action.powerup?gameState.powerups.filter(p=>p.type===action.powerup)
      .reduce((a,b)=>!a || distance[from][tile(b)]<distance[from][tile(a)]?b:a,null):nearest;
    if(item){command=navigateTo(tank,item);memory.goal=item;}
  }
  if(move==='evade' && !gameState.stableEvade) {
    const incoming=action.evadeDirection && action.evadeDirection!=='safest' ? orderedBullets(tank,memory,tick)[action.bulletIndex??0]:null;
    if(incoming){
      const side=action.evadeDirection==='left'?-1:1;
      const direction=Math.atan2(incoming.vy,incoming.vx)+side*Math.PI/2;
      command=aimAt(tank,{x:tank.x+Math.cos(direction)*100,y:tank.y+Math.sin(direction)*100});
    }else{
      const score=candidate=>{
        const v=action.evadeDirection==='safest'?evaluateActionSafety(tank,candidate.move,candidate.turn,1.2,false):evaluateDodgeReaction(tank,candidate.move,candidate.turn);
        return -v.threat*200-(v.hitsWall?35:0)-(v.hitsTank?20:0)+Math.min(v.minTimeClearance,50)+Math.min(v.travel,30)*.2;
      };
      command={move:0,turn:0};
      let best=score(command);
      for(const candidate of CANDIDATE_ACTIONS) {
        const value=score(candidate);
        if(value>best){command=candidate;best=value;}
      }
    }
  }
  let movePoint=move==='toCell'?center(action.cell):null;
  if(move==='flank') movePoint=center(context.flank);
  if(move==='cover' && context.cover!==null) movePoint=center(context.cover);
  if(move==='junction' && context.junction!==null) movePoint=center(context.junction);
  if(move==='seekBounce' && look.bounce===null) movePoint=center(look.bounceTile ?? context.junction ?? context.flank);
  if(['capture','guard','contest'].includes(move) && tick>=objective.activationTick) {
    movePoint=objective;
    if(move==='guard' && Math.hypot(tank.x-objective.x,tank.y-objective.y)<=objective.radius*.8) movePoint=tank;
    if(move==='contest' && Math.hypot(enemy.x-objective.x,enemy.y-objective.y)<=objective.radius)
      movePoint={x:(objective.x+enemy.x)/2,y:(objective.y+enemy.y)/2};
  }
  if(movePoint){command=routeInMaze(tank,movePoint);memory.goal=movePoint;}
  let steering;
  if(gameState.stableEvade && (move==='evade' || memory.evade)){
    const result=steerEvade(tank,memory,tick,move==='evade'?action:null,command);
    command=result.command;
    steering=result.event;
  }
  moveTank(tank,command.move,command.turn,dt);
  const body=tank.angle;
  let facing=body;
  if(aim==='enemy') facing=bearing(tank,aimEnemy);
  if(aim==='junction' && aimView.context.junction!=null) facing=bearing(tank,center(aimView.context.junction));
  if(aim==='bounce' && aimView.look.bounce!=null) facing=aimView.look.bounce;
  tank.aimTargetSlot=aimEnemy.id;
  tank.turretAngle=facing;
  tank.angle=facing;
  let fireReason='no-opportunity';
  let shotType=null;
  if(tank.gatlingLeft) fireReason='burst-wait';
  else if(action.shoot==='never') fireReason='disabled';
  else if(tank.shieldTimer>0) fireReason='shield';
  else if(aimEnemy.shieldTimer>0) fireReason='enemy-shield';
  else if(tank.fireTimer>0) fireReason='cooldown';
  else if(tank.weapon==null && !tank.gatlingLeft && getActiveNormalBulletCount(tank.id)>=activeRules.maxBullets) fireReason='no-ammo';
  else {
    const result=inspectGameShot(tank,aimEnemy,facing);
    if(result==='direct' || result==='bounce'){shotType=result;fireReason='fired';}
    else fireReason=result;
  }
  const shots=tank.shotsFired;
  const startingBurst=tank.weapon==='gatling' && fireReason==='fired';
  applyTankControls(tank,0,0,fireReason==='fired',dt);
  tank.angle=body;
  if(tank.shotsFired>shots){memory.engaged=tick;fireReason='fired';}
  else if(startingBurst) fireReason='burst-start';
  saveDecision(memory,{tick,rule:rule<0?null:rule,move,aim,shoot:action.shoot,fireReason,shotType,
    ...(steering?{steering}:{}),weapon:signals.weapon,shielded:signals.shielded,enemyShielded:aimEnemy.shieldTimer>0,moveTarget:enemy.id,aimTarget:aimEnemy.id,
    noProgressMs:signals.noProgressMs,noEngagementMs:signals.noEngagementMs,
    switchReason:idleCapture && memory.previousMove!=='capture'?'idle-objective':reason});
  memory.previousMove=move;
}
let roundGrid,roundMemory,captureTicks;
updateTankAI=rankedAction;
queuePreviewHighlight=()=>{};

function simulateRound(entries,seed,swap,{stableEvade=true,previousV2=false,previousMap=false,connectedStreetMap=false,legacyCapture=false,legacyScoring=false}={}) {
  gameState={stableEvade,roundNumber:1,seasonStats:new Map(),playerTankId:null,previousMap,connectedStreetMap,gameplaySeed:(seed>>>0)||1};
  arenaRandom=gameplayRandom;
  pendingRules={...arenaSpec.GAME_RULES};
  const ordered=Array.isArray(swap)?swap.map(slot=>entries[slot]):swap?[entries[1],entries[0]]:entries;
  const colors=[['#165f68','#103f48'],['#b5472b','#772f22'],['#5444a7','#34286c']];
  tankRoster=ordered.map(({slot})=>({id:slot,name:String(slot),enabled:true,color:colors[slot][0],darkColor:colors[slot][1],
    preset:'balanced',fireDesire:55,dodgeWeight:75,itemPriority:55}));
  prepareRound();
  gameState.phase='playing';
  gameState.powerupExpiry=!previousV2;
  for(const {slot,strategy} of entries) gameState.tanks.find(tank=>tank.id===slot).mobility=previousV2?null:strategy.mobility;
  roundGrid=createArenaGrid(gameState.grid,mazeDim.cellSize,gameState.tanks,seed);
  if(legacyCapture){
    delete roundGrid.objective.honorTarget;
    Object.assign(roundGrid.objective,{activationTick:3600,requiredTicks:300});
  }
  captureTicks=entries.map(()=>0);
  const eliminated=entries.map(()=>null);
  roundMemory=entries.map(({slot,strategy})=>{
    const fields=new Set(strategy.rules.flatMap(rule=>rule.when.map(c=>c.field)));
    const actions=[...strategy.rules.map(r=>r.do),strategy.fallback];
    const seekBounce=actions.some(a=>a.move==='seekBounce');
    const needsBounce=seekBounce || actions.some(a=>a.aim==='bounce') || strategy.rules.some(r=>r.when.some(c=>c.shotAim==='bounce')) || fields.has('bounceShot') || fields.has('shotOpportunity');
    const tank=gameState.tanks.find(t=>t.id===slot);
    return {strategy,world:arenaSpec.usesWorldState(strategy),looks:[],legacy:strategy.version==='tank-ranked-v1',needsBounce,seekBounce,
      typedItems:strategy.rules.some(r=>r.when.some(c=>c.powerup)),
      shootingFields:fields.has('directShot') || fields.has('shotOpportunity'),
      needsRisk:['forwardRisk','reverseRisk','holdRisk'].some(key=>fields.has(key)),
      events:[],engaged:0,progress:0,anchor:{x:tank.x,y:tank.y},until:0};
  });
  const snapshot=()=>({
    tick:gameState.physicsTickCount,capture:[...captureTicks],
    ...(roundGrid.objective.honorTarget?{honor:captureTicks.map(ticks=>Math.floor(ticks/60))}:{}),
    tanks:gameState.tanks.map(t=>[t.id,t.x,t.y,t.angle,t.alive,t.shieldTimer,t.gatlingLeft?'gatling':t.weapon,t.turretAngle ?? t.angle]),
    bullets:gameState.bullets.map(b=>[b.x,b.y,b.radius,b.type,b.ownerId]),
    powerups:gameState.powerups.map(p=>[p.x,p.y,p.type]),
    laserOwners:gameState.lasers.map(l=>l.ownerId),
    lasers:gameState.lasers.map(l=>l.points.map(p=>[p.x,p.y]))
  });
  const measureMotion=roundMemory.some(m=>m.world);
  const frames=[snapshot()];
  let result;
  for(let tick=1;tick<=arenaSpec.LIMITS.roundSeconds*60;tick++) {
    if(measureMotion)for(const t of gameState.tanks){t.beforeX=t.x;t.beforeY=t.y;}
    stepPhysics(FIXED_DT);
    if(measureMotion)for(const t of gameState.tanks){t.velocityX=(t.x-t.beforeX)/FIXED_DT;t.velocityY=(t.y-t.beforeY)/FIXED_DT;}
    for(const tank of gameState.tanks) if(!tank.alive && eliminated[tank.id]===null) eliminated[tank.id]=tick;
    result=advanceObjective(tick,roundGrid.objective,captureTicks,gameState.tanks);
    if(result || tick%(60/arenaSpec.LIMITS.replayHz)===0) frames.push(snapshot());
    if(result) break;
  }
  if(entries.length===3) {
    if(!legacyScoring){
      result.scoringVersion='trio-podium-v2';
      result.honor=captureTicks.map(ticks=>Math.floor(ticks/60));
    }
    result.places=roundPlaces(gameState.tanks,eliminated,['capture','honor'].includes(result.outcome)?result.winner:null,
      result.outcome==='timeout'?result.honor:null);
    const first=result.places.indexOf(1);
    result.winner=result.places.lastIndexOf(1)===first?first:null;
  }
  return {...result,objective:roundGrid.objective,decisions:roundMemory.map(m=>m.events),
    durationTicks:gameState.physicsTickCount,width:mazeDim.virtualW,height:mazeDim.virtualH,
    walls:gameState.walls.map(w=>[w.x1,w.y1,w.x2,w.y2]),frames};
}
