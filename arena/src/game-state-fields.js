// Queries use the arcade scene at this participant's decision. Keep work local to the tick.
function orderedBullets(tank,memory,tick){
  if(memory.bulletTick!==tick){
    memory.bulletTick=tick;
    const d=b=>(b.x-tank.x)**2+(b.y-tank.y)**2;
    memory.bullets=gameState.bullets.slice().sort((a,b)=>d(a)-d(b));
  }
  return memory.bullets;
}
const degrees=a=>(a*180/Math.PI%360+360)%360;
function worldValue(c,tank,enemy,memory,context,look,tick){
  const f=c.field,index=c.index??0,{center,tile,size,distance}=roundGrid;
  if(f.startsWith('tank') && f!=='tankSlot'){
    const t=c.slot==null?tank:gameState.tanks.find(t=>t.id===c.slot);
    if(!t)return null;
    const vx=t.velocityX??0,vy=t.velocityY??0;
    switch(f){
      case 'tankX':return t.x;
      case 'tankY':return t.y;
      case 'tankBodyDeg':return degrees(t.angle);
      case 'tankAimDeg':return degrees(t.turretAngle??t.angle);
      case 'tankVx':return vx;
      case 'tankVy':return vy;
      case 'tankSpeedPx':return Math.hypot(vx,vy);
      case 'tankAlive':return t.alive;
      case 'tankWeapon':return t.gatlingLeft?'gatling':t.weapon??'normal';
      case 'tankShieldMs':return Math.max(0,t.shieldTimer*1000);
      case 'tankCooldownMs':return Math.max(0,(t.gatlingLeft?t.gatlingTimer:t.fireTimer)*1000);
      case 'tankAmmo':return t.gatlingLeft || (t.weapon?1:activeRules.maxBullets-getActiveNormalBulletCount(t.id));
    }
  }
  if(f.startsWith('bullet') && f!=='bulletCount'){
    const b=orderedBullets(tank,memory,tick)[index];
    if(!b)return null;
    switch(f){
      case 'bulletX':return b.x;
      case 'bulletY':return b.y;
      case 'bulletVx':return b.vx;
      case 'bulletVy':return b.vy;
      case 'bulletSpeedPx':return Math.hypot(b.vx,b.vy);
      case 'bulletDistancePx':return Math.hypot(b.x-tank.x,b.y-tank.y);
      case 'bulletBearingDeg':return degrees(bearing(tank,b));
      case 'bulletHeadingDeg':return degrees(Math.atan2(b.vy,b.vx));
      case 'bulletType':return b.type;
      case 'bulletOwner':return b.ownerId;
      case 'bulletRadius':return b.radius;
      case 'bulletLifeMs':return b.life*1000;
    }
  }
  if(f.startsWith('shot')){
    const aim=c.shotAim??'turret';
    if(look.forecastTick!==tick){look.forecastTick=tick;look.forecasts={};}
    if(!look.forecasts[aim]){
      let facing=tank.turretAngle??tank.angle;
      if(aim==='body')facing=tank.angle;
      if(aim==='enemy')facing=bearing(tank,enemy);
      if(aim==='bounce')facing=look.bounce;
      if(aim==='junction')facing=context.junction==null?null:bearing(tank,center(context.junction));
      look.forecasts[aim]=facing==null?{shotOutcome:'unavailable'}:previewGameShot(gameState,tank,facing,enemy.id);
    }
    return look.forecasts[aim][f];
  }
  if(f.startsWith('long')){
    if(memory.riskTick!==tick){memory.riskTick=tick;memory.longRisk={};}
    if(memory.longRisk[f]==null){
      const direction=f==='longForwardRisk'?1:f==='longReverseRisk'?-1:0;
      const ev=evaluateActionSafety(tank,direction,0,1.2,false);
      memory.longRisk[f]=Math.min(100,Math.round(ev.threat*100)+(ev.hitsWall||ev.hitsTank?25:0));
    }
    return memory.longRisk[f];
  }
  if(f.startsWith('cover')){
    if(context.cover==null)return null;
    const p=center(context.cover);
    return f==='coverX'?p.x:f==='coverY'?p.y:f==='coverBearingDeg'?degrees(bearing(tank,p)):Math.hypot(p.x-tank.x,p.y-tank.y);
  }
  if(f.startsWith('wall') && f!=='wallCount'){
    const wall=gameState.walls[index];
    return wall?.[f.slice(4).toLowerCase()];
  }
  if(f.startsWith('item') && f!=='itemCount'){
    const item=gameState.powerups[index];
    return item && ({itemX:item.x,itemY:item.y,itemType:item.type,itemLifeMs:elapsedMs(item.expiresAt-tick)})[f];
  }
  const from=tile(tank),id=c.cell??from;
  if(f.startsWith('cellWall'))return gameState.grid[Math.floor(id/mazeDim.cols)][id%mazeDim.cols].walls[f.slice(8).toLowerCase()];
  switch(f){
    case 'phase':return gameState.phase;
    case 'physicsTick':return tick;
    case 'tankSlot':return tank.id;
    case 'cellId':return from;
    case 'cellPathCells':return distance[from][id];
    case 'cellSize':return size;
    case 'bulletCount':return gameState.bullets.length;
    case 'itemCount':return gameState.powerups.length;
    case 'wallCount':return gameState.walls.length;
    case 'baseBulletSpeed':return activeRules.bulletSpeed;
    case 'baseBulletLifeMs':return activeRules.bulletLife*1000;
    case 'forwardSpeedPx':return tankTravelSpeed(tank,1);
    case 'reverseSpeedPx':return tankTravelSpeed(tank,-1);
    case 'turnSpeedDeg':return TANK_ROT_SPEED*(tank.mobility?.turn??100)/100*180/Math.PI;
    case 'selfDamageEnabled':return activeRules.allowSelfDamage;
    case 'selfImmunityMs':return SELF_IMMUNITY_TIME*1000;
    case 'enemyCooldownMs':return Math.max(0,(enemy.gatlingLeft?enemy.gatlingTimer:enemy.fireTimer)*1000);
    case 'enemyAimErrorDeg':return Math.abs(normalizeAngle((enemy.turretAngle??enemy.angle)-bearing(enemy,tank)))*180/Math.PI;
    case 'enemyAimingAtMe':return castRay(enemy.x,enemy.y,enemy.turretAngle??enemy.angle,2000,0,enemy.id).hitTank===tank;
  }
}
