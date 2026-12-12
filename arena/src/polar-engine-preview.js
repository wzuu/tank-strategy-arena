const polarVolley=tank=>!tank.weapon && volleyActive(tank,clock());

// At long range the centre line passes between the two shots. Align one
// path to the target, accounting for the offset between pivot and muzzle.
function polarEnemyAim(tank,enemy){
  const centre=bearing(tank,enemy);
  if(!polarVolley(tank))return centre;
  const distance=Math.hypot(enemy.x-tank.x,enemy.y-tank.y);
  const muzzle=TANK_RADIUS+BULLET_RADIUS+4.5;
  if((distance-muzzle)*Math.sin(volleyAngle)<TANK_RADIUS)return centre;
  const offset=volleyAngle-Math.asin(muzzle*Math.sin(volleyAngle)/distance);
  const first=centre+offset;
  // Avoid repeated forecasts when turning toward a target behind cover.
  if(castRay(tank.x,tank.y,centre,distance+1,0,tank.id).hitTank!==enemy)return centre;
  return inspectGameShot(tank,enemy,first)==='direct'?first:centre-offset;
}

// Freeze positions for the standard 520 px / one-bounce firing test, using
// the live integrator for both projectiles. Even a direct hit is unsafe if
// its partner ricochets into the shooter. No live counters or ammo change.
function inspectPolarVolley(tank,enemy,angle,reach){
  const scene=gameState,shooter={...tank,angle,aimTargetSlot:enemy.id};
  const preview={probe:enemy.id,leg:Infinity,self:false};
  const tanks=scene.tanks.slice();
  tanks[tank.id]=shooter;
  gameState={...scene,preview,tanks,bullets:[]};
  try{
    polarNormal(shooter,true,polarBulletSpeed(shooter),reach);
    while(gameState.bullets.length){
      advancePolarProjectiles(FIXED_DT);
      if(preview.self)return 'unsafe';
    }
    return preview.leg===0?'direct':preview.leg===1?'bounce':'no-opportunity';
  } finally {gameState=scene;}
}

// Freeze all six positions and replay one actual discharge against an isolated
// scene. Preserve the live RNG, inventories, talent windows and private events.
function previewGameShot(scene,source,facing,targetSlot){
  if(!source.alive || source.shieldTimer>0 || (!source.burst && source.fireTimer>0) ||
    (!source.weapon && !source.normalAmmo))return {shotOutcome:'unavailable'};
  const preview={last:[source.x,source.y,0],first:null,self:false,source:source.id};
  gameState={...scene,preview,tanks:scene.tanks.map(t=>({...t})),lasers:[],bullets:[]};
  try {
    const shooter=gameState.tanks[source.id];
    shooter.angle=facing;shooter.aimTargetSlot=targetSlot;
    if(!shooter.burst && !polarFire(shooter))return {shotOutcome:'unavailable'};
    if(gameState.lasers.length){
      const points=gameState.lasers[0].points,end=points.at(-1);
      preview.last=[end.x,end.y,points.length-2];
    }
    for(let step=0;step<72 && (gameState.bullets.length || shooter.burst);step++){
      if(shooter.burst && clock()>=shooter.nextBurst && shooter.alive)polarGatling(shooter);
      advancePolarProjectiles(FIXED_DT);
      gameState.physicsTickCount++;
      for(const tank of gameState.tanks)tank.shieldTimer=Math.max(0,tank.shieldUntil-clock())/60;
    }
    const [x,y,bounces]=preview.first?.point??preview.last;
    return {shotOutcome:preview.first?.outcome??(gameState.bullets.length?'windowEnd':'clear'),
      shotWouldHitSelf:preview.self,shotBounces:bounces,shotEndX:x,shotEndY:y};
  } finally {gameState=scene;}
}
