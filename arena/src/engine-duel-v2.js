// Frozen two-player ranked adapter used by releases 63f038a4 and 82d26eee.
// All routing is over the game's fixed 11×7 maze tiles.
function createArenaGrid(grid, size, seeds, seed) {
  const cols=grid[0].length, rows=grid.length, count=cols*rows;
  const adjacent=grid.flat().map(({r,c,walls})=>{
    const id=r*cols+c,list=[];
    if (!walls.top) list.push(id-cols);
    if (!walls.right) list.push(id+1);
    if (!walls.bottom) list.push(id+cols);
    if (!walls.left) list.push(id-1);
    return list;
  });
  const tile=({x,y})=>Math.max(0,Math.min(rows-1,Math.floor(y/size)))*cols+
    Math.max(0,Math.min(cols-1,Math.floor(x/size)));
  const center=id=>({x:(id%cols+.5)*size,y:(Math.floor(id/cols)+.5)*size});
  const distance=adjacent.map((_,start)=>{
    const dist=new Uint8Array(count).fill(255),queue=[start];
    dist[start]=0;
    for (let i=0;i<queue.length;i++) for(const next of adjacent[queue[i]]) {
      if(dist[next]!==255) continue;
      dist[next]=dist[queue[i]]+1;
      queue.push(next);
    }
    return dist;
  });
  const [a,b]=seeds.map(tile);
  // Begin at a seed-specific tile so tied candidates do not favor an absolute map edge.
  let objectiveId=0,best=Infinity;
  for(let offset=0;offset<count;offset++) {
    const id=((seed>>>0)%count+offset)%count;
    if (distance[a][id]===255 || distance[b][id]===255) continue;
    const cost=Math.abs(distance[a][id]-distance[b][id])*count*2+distance[a][id]+distance[b][id];
    if(cost<best){best=cost;objectiveId=id;}
  }
  return {size,adjacent,tile,center,distance,objectiveId,objective:{
    ...center(objectiveId),radius:size*.40,activationTick:3600,requiredTicks:300
  }};
}

function advanceObjective(tick,objective,capture,players) {
  const alive=players.filter(p=>p.alive);
  if (alive.length<2) return {winner:alive[0]?.id ?? null,outcome:alive.length?'elimination':'mutual'};
  if (tick>objective.activationTick) {
    const inside=alive.filter(p=>Math.hypot(p.x-objective.x,p.y-objective.y)<=objective.radius);
    if(inside.length===1 && ++capture[inside[0].id]>=objective.requiredTicks)
      return {winner:inside[0].id,outcome:'capture'};
  }
  return tick>=5400?{winner:null,outcome:'timeout'}:null;
}

function routeInMaze(tank,target) {
  const {tile,center,adjacent,distance,size}=roundGrid;
  const current=tile(tank),goal=tile(target);
  if(current===goal) return Math.hypot(tank.x-target.x,tank.y-target.y)<4?{move:0,turn:0}:aimAt(tank,target);
  const next=adjacent[current].find(id=>distance[id][goal]<distance[current][goal]);
  if(next===undefined) return {move:0,turn:0};
  const point=center(next),here=center(current);
  // Align with the open edge before crossing a tile boundary. This keeps turns clear of corner sprites.
  if (point.x===here.x && Math.abs(tank.x-here.x)>size*.18) point.y=here.y;
  if (point.y===here.y && Math.abs(tank.y-here.y)>size*.18) point.x=here.x;
  return aimAt(tank,point);
}

function evaluateStrategy(strategy,signals) {
  return strategy.rules.findIndex(({when})=>when.every(({field,op,value,powerup})=>{
    const actual=powerup?signals.items?.[powerup]?.[field]:signals[field];
    if(actual==null) return false;
    return op==='eq'?actual===value:op==='lte'?actual<=value:actual>=value;
  }));
}

function selectAction(strategy,memory,signals,tick) {
  const proposed=evaluateStrategy(strategy,signals);
  const emergency=signals.incomingImpactMs!=null && memory.action?.interruptOnThreat!==false;
  const locked=tick<memory.until && !emergency;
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
  const changed=!last || event.rule!==last.rule || event.move!==last.move || event.fireReason!==last.fireReason;
  if(last && !changed && event.tick-last.tick<300) return;
  if(last && event.tick-last.tick<12 && event.fireReason!=='fired' &&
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
function gameSignals(tank,enemy,memory,tick,stationary) {
  const {tile,center,distance,objective,objectiveId,size,adjacent}=roundGrid;
  const context=memory.legacy?{from:tile(tank),to:tile(enemy)}:mazeContext(tank,enemy,memory);
  const {from,to,cover,junction}=context;
  const separation=Math.hypot(enemy.x-tank.x,enemy.y-tank.y);
  const range=p=>Math.hypot(p.x-tank.x,p.y-tank.y);
  const items=gameState.powerups;
  const nearest=memory.legacy ? items.reduce((a,b)=>!a || range(b)<range(a)?b:a,null):
    items.reduce((a,b)=>!a || distance[from][tile(b)]<distance[from][tile(a)]?b:a,null);
  const impact=stationary && Number.isFinite(stationary.firstImpact)?Math.min(420,Math.round(stationary.firstImpact*1000)):null;
  if(stationary?.enemyThreat) memory.engaged=tick;
  trackProgress(tank,memory,tick);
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
  if(memory.lookTick===undefined || tick-memory.lookTick>=12) {
    memory.lookTick=tick;
    memory.direct=memory.shootingFields && inspectGameShot(tank,enemy,aim)==='direct';
    memory.bounce=memory.needsBounce?bounceFacing(tank,enemy):null;
    memory.bounceTile=null;
    if(memory.seekBounce && memory.bounce===null) {
      memory.bounceTile=adjacent[from].find(id=>bounceFacing({...tank,...center(id)},enemy)!==null) ?? null;
    }
  }
  const risk=dir=>{
    if(!memory.needsRisk) return 0;
    const ev=dir===0 && stationary?stationary:evaluateDodgeReaction(tank,dir,0);
    return Math.min(100,Math.round(ev.threat*100)+(ev.hitsWall || ev.hitsTank?25:0));
  };
  Object.assign(signals,{
    enemyVisible:castRay(tank.x,tank.y,aim,separation+2,0,tank.id).hitTank===enemy,
    enemyPathCells:distance[from][to],directShot:memory.direct,bounceShot:memory.bounce!==null,
    shotOpportunity:memory.direct?'direct':memory.bounce!==null?'bounce':'none',
    cooldownMs:Math.max(0,Math.ceil((tank.gatlingLeft?tank.gatlingTimer:tank.fireTimer)*1000)),ammo:tank.gatlingLeft || (tank.weapon?1:activeRules.maxBullets-getActiveNormalBulletCount(tank.id)),
    enemyShielded:enemy.shieldTimer>0,enemyWeapon:enemy.gatlingLeft?'gatling':enemy.weapon ?? 'normal',remainingMs:elapsedMs(5400-tick),
    forwardRisk:risk(1),reverseRisk:risk(-1),holdRisk:risk(0),exits:adjacent[from].length,deadEnd:adjacent[from].length<=1,
    coverNearby:cover!==null && distance[from][cover]<=1,junctionNearby:junction!==null && distance[from][junction]<=1,
    powerupType:nearest?.type,powerupExpiresMs:expires(nearest),powerupEtaMs:nearest?eta(tank,from,tile(nearest)):null,enemyPowerupEtaMs:nearest?eta(enemy,to,tile(nearest)):null,
    objectiveActive:active,objectiveState:!active?'inactive':within(tank)?(within(enemy)?'contested':'own'):(within(enemy)?'enemy':'empty'),
    ownCaptureMs:elapsedMs(captureTicks[tank.id]),enemyCaptureMs:elapsedMs(captureTicks[enemy.id]),
    objectiveEtaMs:active?eta(tank,from,objectiveId):null,enemyObjectiveEtaMs:active?eta(enemy,to,objectiveId):null
  });
  return {signals,nearest,context};
}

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
  const enemy = gameState.tanks.find(other => other.alive && other !== tank);
  if (!enemy) return;
  const memory=roundMemory[tank.id],tick=gameState.physicsTickCount;
  const stationary=gameState.bulletTrajectories.length?evaluateDodgeReaction(tank,0,0):null;
  const {signals,nearest,context}=gameSignals(tank,enemy,memory,tick,stationary);
  const {action,rule,reason}=selectAction(memory.strategy,memory,signals,tick);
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
  if(move==='evade') {
    const score=action=>{
      const v=evaluateDodgeReaction(tank,action.move,action.turn);
      return -v.threat*200-(v.hitsWall?35:0)-(v.hitsTank?20:0)+Math.min(v.minTimeClearance,50)+Math.min(v.travel,30)*.2;
    };
    command={move:0,turn:0};
    let best=score(command);
    for(const candidate of CANDIDATE_ACTIONS) {
      const value=score(candidate);
      if(value>best){command=candidate;best=value;}
    }
  }
  let target=null;
  if(move==='flank') target=center(context.flank);
  if(move==='cover' && context.cover!==null) target=center(context.cover);
  if(move==='junction' && context.junction!==null) target=center(context.junction);
  if(move==='seekBounce' && memory.bounce===null) target=center(memory.bounceTile ?? context.junction ?? context.flank);
  if(['capture','guard','contest'].includes(move) && tick>=objective.activationTick) {
    target=objective;
    if(move==='guard' && Math.hypot(tank.x-objective.x,tank.y-objective.y)<=objective.radius*.8) target=tank;
    if(move==='contest' && Math.hypot(enemy.x-objective.x,enemy.y-objective.y)<=objective.radius)
      target={x:(objective.x+enemy.x)/2,y:(objective.y+enemy.y)/2};
  }
  if(target){command=routeInMaze(tank,target);memory.goal=target;}
  moveTank(tank,command.move,command.turn,dt);
  const body=tank.angle;
  let facing=body;
  if(aim==='enemy') facing=bearing(tank,enemy);
  if(aim==='junction' && context.junction!==null) facing=bearing(tank,center(context.junction));
  if(aim==='bounce' && memory.bounce!==null) facing=memory.bounce;
  tank.turretAngle=facing;
  tank.angle=facing;
  let fireReason='no-opportunity';
  let shotType=null;
  if(tank.gatlingLeft) fireReason='burst-wait';
  else if(action.shoot==='never') fireReason='disabled';
  else if(tank.shieldTimer>0) fireReason='shield';
  else if(enemy.shieldTimer>0) fireReason='enemy-shield';
  else if(tank.fireTimer>0) fireReason='cooldown';
  else if(tank.weapon==null && !tank.gatlingLeft && getActiveNormalBulletCount(tank.id)>=activeRules.maxBullets) fireReason='no-ammo';
  else {
    const result=inspectGameShot(tank,enemy,facing);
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
    weapon:signals.weapon,shielded:signals.shielded,enemyShielded:enemy.shieldTimer>0,
    noProgressMs:signals.noProgressMs,noEngagementMs:signals.noEngagementMs,
    switchReason:idleCapture && memory.previousMove!=='capture'?'idle-objective':reason});
  memory.previousMove=move;
}
let roundGrid,roundMemory,captureTicks;
updateTankAI=rankedAction;
queuePreviewHighlight=()=>{};

function simulateRound(entries,seed,swap,{previousV2=false}={}) {
  gameState={roundNumber:1,seasonStats:new Map(),playerTankId:null,gameplaySeed:(seed>>>0)||1};
  arenaRandom=gameplayRandom;
  pendingRules={...arenaSpec.GAME_RULES};
  const ordered=swap?[entries[1],entries[0]]:entries;
  const colors=[['#165f68','#103f48'],['#b5472b','#772f22']];
  tankRoster=ordered.map(({slot})=>({id:slot,name:String(slot),enabled:true,color:colors[slot][0],darkColor:colors[slot][1],
    preset:'balanced',fireDesire:55,dodgeWeight:75,itemPriority:55}));
  prepareRound();
  gameState.phase='playing';
  gameState.powerupExpiry=!previousV2;
  for(const {slot,strategy} of entries) gameState.tanks.find(tank=>tank.id===slot).mobility=previousV2?null:strategy.mobility;
  roundGrid=createArenaGrid(gameState.grid,mazeDim.cellSize,gameState.tanks,seed);
  captureTicks=[0,0];
  roundMemory=entries.map(({slot,strategy})=>{
    const fields=new Set(strategy.rules.flatMap(rule=>rule.when.map(c=>c.field)));
    const actions=[...strategy.rules.map(r=>r.do),strategy.fallback];
    const seekBounce=actions.some(a=>a.move==='seekBounce');
    const needsBounce=seekBounce || actions.some(a=>a.aim==='bounce') || fields.has('bounceShot') || fields.has('shotOpportunity');
    const tank=gameState.tanks.find(t=>t.id===slot);
    return {strategy,legacy:strategy.version==='tank-ranked-v1',needsBounce,seekBounce,
      typedItems:strategy.rules.some(r=>r.when.some(c=>c.powerup)),
      shootingFields:fields.has('directShot') || fields.has('shotOpportunity'),
      needsRisk:['forwardRisk','reverseRisk','holdRisk'].some(key=>fields.has(key)),
      events:[],engaged:0,progress:0,anchor:{x:tank.x,y:tank.y},until:0};
  });
  const snapshot=()=>({
    tick:gameState.physicsTickCount,capture:[...captureTicks],
    tanks:gameState.tanks.map(t=>[t.id,t.x,t.y,t.angle,t.alive,t.shieldTimer,t.gatlingLeft?'gatling':t.weapon,t.turretAngle ?? t.angle]),
    bullets:gameState.bullets.map(b=>[b.x,b.y,b.radius,b.type]),
    powerups:gameState.powerups.map(p=>[p.x,p.y,p.type]),
    lasers:gameState.lasers.map(l=>l.points.map(p=>[p.x,p.y]))
  });
  const frames=[snapshot()];
  let result;
  for(let tick=1;tick<=arenaSpec.LIMITS.roundSeconds*60;tick++) {
    stepPhysics(FIXED_DT);
    result=advanceObjective(tick,roundGrid.objective,captureTicks,gameState.tanks);
    if(result || tick%(60/arenaSpec.LIMITS.replayHz)===0) frames.push(snapshot());
    if(result) break;
  }
  return {...result,objective:roundGrid.objective,decisions:roundMemory.map(m=>m.events),
    durationTicks:gameState.physicsTickCount,width:mazeDim.virtualW,height:mazeDim.virtualH,
    walls:gameState.walls.map(w=>[w.x1,w.y1,w.x2,w.y2]),frames};
}
