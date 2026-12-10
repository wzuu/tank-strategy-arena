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
