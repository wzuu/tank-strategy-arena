import {rangeChange} from '../../src/polar-engine-motion.mjs';
// Conditional talent modifiers are sampled from the last completed movement step.
const bonus=(tank,...ids)=>Math.min(BASE.modifierCap,ids.reduce((sum,id)=>sum+(id?effect(tank,id):0),0))/100;
const percent=(tank,ids)=>100*(1+bonus(tank,...ids));
const polarSpawnReadyReduction=t=>bonus(t,'fire4',t.spawnTick>0 && 'tactic2');
const polarReadyReduction=t=>bonus(t,'fire10','tactic7');
const polarReloadReduction=t=>bonus(t,'fire2',t.normalAmmo===0?'fire8':'fire5');
const polarTurretSpeed=t=>BASE.turretTurn*(1+bonus(t,'fire3',ticksSince(t.retargetTick)<60 && 'fire7',
  ticksSince(t.lastHeal)<60 && 'tactic10'));
function polarIntervalReduction(t) {
  const tick=clock();
  t.normalStreak=tick-t.lastNormalTick<=72?t.normalStreak+1:1;
  const shifted=t.lastNormalPos && Math.hypot(t.x-t.lastNormalPos.x,t.y-t.lastNormalPos.y)>=roundGrid.size;
  t.lastNormalTick=tick;t.lastNormalPos={x:t.x,y:t.y};
  return bonus(t,t.normalStreak>=3 && 'fire11',shifted && 'fire12');
}
function towards(t,p) {
  return rangeChange(t,p)<-1e-7;
}
function polarBulletSpeed(t) {
  return BASE.bulletSpeed*(1+bonus(t,'fire1',t.moving && towards(t,gameState.tanks[t.aimTargetSlot]) && 'fire9'));
}
function updatePolarMobility(t,command,tick) {
  const memory=roundMemory[t.id],outOfCombat=tick-t.lastCombat>=180;
  const near=polarTarget(t);
  const retreat=t.hp===1 && t.moving && rangeChange(t,near)>1e-7;
  const start=tick-t.lastMoveStart<36 || command.move && !t.moving && tick-t.stoppedSince>=15;
  const from=roundGrid.tile(t);
  let nearestItem=null;
  if(levelOf(t,'tactic5') && !t.weapon && !t.reserve && gameState.powerups.length)
    nearestItem=gameState.powerups.reduce((a,b)=>roundGrid.distance[from][roundGrid.tile(a)]<=roundGrid.distance[from][roundGrid.tile(b)]?a:b);
  if(levelOf(t,'body12') && (tick-1)%4===0){
    const visible=gameState.tanks.some(p=>p!==t && p.alive &&
      castRay(t.x,t.y,bearing(t,p),Math.hypot(p.x-t.x,p.y-t.y)+2,0,t.id).hitTank===p);
    if(visible){
      if(tick-t.lastSeen>=180 && outOfCombat)t.reengaged=tick;
      t.lastSeen=tick;
    }
  }
  let healthRoute;
  if(levelOf(t,'tactic8') && t.hp<BASE.health && command.move>0){
    const {tile,center,distance,adjacent}=roundGrid;
    const pack=gameState.powerups.filter(p=>isHealth(p.type)).sort((a,b)=>distance[from][tile(a)]-distance[from][tile(b)])[0];
    if(pack){
      const dest=tile(pack),next=adjacent[from].find(id=>distance[id][dest]<distance[from][dest]);
      healthRoute=from===dest?pack:(next!==undefined?center(next):null);
    }
  }
  const surrounded=levelOf(t,'tactic12') && t.moving && gameState.tanks.filter(p=>p!==t && p.alive &&
    Math.hypot(t.x-p.x,t.y-p.y)<=3*roundGrid.size).length>=2;
  const goal=memory.goal;
  const sharp=goal && Math.abs(normalizeAngle(bearing(t,goal)-t.angle))>=Math.PI/2;
  const common=[start && 'body6',retreat && 'body11'];
  const forward=['body1',...common,tick-t.lastHit<60 && 'body9',tick-t.reengaged<90 && 'body12',
    tick-t.spawnTick<120 && 'tactic3',tick-t.pickupTick<90 && 'tactic4',
    towards(t,nearestItem) && 'tactic5',towards(t,healthRoute) && 'tactic8',tick-t.lastKill<120 && 'tactic11'];
  const reverse=['body2',...common,tick-t.lastHit<120 && 'body4',outOfCombat && 'body8'];
  const turn=['body3',t.moving && command.move<0 && 'body5',t.hp===1 && 'body7',sharp && 'body10',
    t.spawnTick>0 && tick-t.spawnTick<120 && 'tactic6',tick-t.pickupTick<120 && 'tactic9',
    surrounded && 'tactic12'];
  t.mobility={forward:t.baseMobility.forward*percent(t,forward)/100,reverse:t.baseMobility.reverse*percent(t,reverse)/100,
    turn:t.baseMobility.turn*percent(t,turn)/100};
}
function finishPolarMotion(t,tick){
  const moving=t.alive && Math.hypot(t.velocityX,t.velocityY)>.06;
  if(moving && !t.moving && tick-t.stoppedSince>=15)t.lastMoveStart=tick;
  if(!moving && t.moving)t.stoppedSince=tick;
  t.moving=moving;
}
