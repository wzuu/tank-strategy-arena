// Compile the arcade's uninstrumented firing and projectile steps into an isolated preview.
// Its scene contains only the proposed discharge; no live RNG, scores or replay events are changed.
export function buildShotPreview(core){
  function section(start,end){
    const i=core.indexOf(start),j=core.indexOf(end,i+start.length);
    if(i<0 || j<0)throw Error('Missing preview source: '+start);
    return core.slice(i,j);
  }
  function patch(source,before,after){
    if(source.split(before).length!==2)throw Error('Preview hook changed: '+before);
    return source.replace(before,()=>after);
  }
  const firing=section('function fireTankWeapon(', 'function spawnMuzzleFlash(');
  const controls=section('function applyTankControls(', '// ====================');
  const guidance=section('function updateMissileGuidance(', '\nfunction ');
  let projectiles=section('  for (let i = gameState.bullets.length - 1;', '  finishDodgePasses(dodgeObservers);');
  projectiles=patch(projectiles,'for (const w of gameState.walls)', 'for (const w of previewWalls(b))');
  projectiles=patch(projectiles,'killTank(tank, b.ownerId);','recordHit(tank,b.x,b.y,b.dodgeLeg+Number(reflected));');
  projectiles=patch(projectiles,'if (!destroyed) observeDodgePasses(dodgeObservers, b, reflected);','lastPoint=[b.x,b.y,b.dodgeLeg+Number(reflected)];');
  return `function previewGameShot(scene,source,facing,targetSlot){
    if(!source.alive || source.shieldTimer>0 || (!source.gatlingLeft && source.fireTimer>0))return {shotOutcome:'unavailable'};
    // Cache the static wall segments touching each maze tile plus one tile of margin.
    // Retain their collision order at corners and after a substep pushes a sprite out of a wall.
    const {tile,size,center,adjacent}=roundGrid;
    const buckets=roundGrid.previewWalls??=adjacent.map((_,id)=>{
      const p=center(id),margin=size*1.5;
      return scene.walls.filter(w=>Math.max(w.x1,w.x2)>=p.x-margin && Math.min(w.x1,w.x2)<=p.x+margin &&
        Math.max(w.y1,w.y2)>=p.y-margin && Math.min(w.y1,w.y2)<=p.y+margin);
    });
    const previewWalls=b=>buckets[tile(b)];
    const gameState={nextProjectileId:0,tanks:scene.tanks.map(t=>({...t})),bullets:[],lasers:[],walls:scene.walls,playerTankId:null};
    const shooter=gameState.tanks.find(t=>t.id===source.id);
    shooter.angle=facing;shooter.aimTargetSlot=targetSlot;
    let lastPoint=[source.x,source.y,0],first=null,self=false;
    function recordHit(tank,x,y,leg){
      const shield=tank.shieldTimer>0;
      const outcome=shield?'shield':tank.id===source.id?'self':'enemy';
      if(!first)first={outcome,x,y,leg};
      if(outcome==='self')self=true;
      if(!shield)tank.alive=false;
    }
    const spawnMuzzleFlash=()=>{},moveTank=()=>{};
    // The nominal gatling pattern uses the centre of its random spread.
    const gameplayRandom=()=>0.5;
    ${patch(firing,"killTank(target, tank.id, '激光');","recordHit(target,cp.x,cp.y,i);")}
    ${controls}
    ${guidance}
    function advance(dt){
      ${projectiles}
    }
    const startingBurst=!shooter.gatlingLeft && shooter.weapon==='gatling';
    if(!shooter.gatlingLeft && !fireTankWeapon(shooter))return {shotOutcome:'unavailable'};
    if(gameState.lasers.length){
      const points=gameState.lasers[0].points,last=points.at(-1);
      lastPoint=[last.x,last.y,points.length-2];
    }
    for(let step=0;step<72 && (gameState.bullets.length || shooter.gatlingLeft);step++){
      if(shooter.gatlingLeft && shooter.alive && (step>0 || !startingBurst))applyTankControls(shooter,0,0,false,FIXED_DT);
      if(!shooter.alive)shooter.gatlingLeft=0;
      advance(FIXED_DT);
      for(const tank of gameState.tanks)tank.shieldTimer=Math.max(0,tank.shieldTimer-FIXED_DT);
    }
    const [x,y,leg]=lastPoint;
    return {shotWouldHitSelf:self,shotOutcome:first?.outcome??(gameState.bullets.length?'windowEnd':'clear'),
      shotEndX:first?.x??x,shotEndY:first?.y??y,shotBounces:first?.leg??leg};
  }`;
}
