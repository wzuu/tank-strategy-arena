import {decideFrontline,frontlineRules} from './frontline-rules.mjs';
import {assignOrders} from './frontline-orders.mjs';
import {FRONTLINE_MAPS, distance, routeLength, cartPosition} from './frontline-maps.mjs';
import {BODY, canStand, clearLine, cartBlocks, directLine, inRect, waypoint, spawnWaypoint, moveTowards, moveCart, movementOrder} from './frontline-physics.mjs';
import {HZ, EQUIPMENT, weaponPhysics, inWeaponRange, attack, advanceShots, finishReload, enterRapidFire, event, talentEvent, isVisible, towardsAngle, resolveBeams} from './frontline-engine-combat.mjs';
import {frontlineTalents,frontlineTalentVersion,sharedTurnVersion} from './frontline-talents.mjs';
import {movementWaypoint,cartSideStep} from './frontline-detour.mjs';
import {reviewOvertime} from './frontline-overtime.mjs';

export const FRONTLINE_VERSION = frontlineRules.version;
const DECISION_INTERVAL = 4;
const FRAME_INTERVAL = 5;
const triggeredEffects=frontlineTalents.filter(t=>t.conditional).map(t=>t.effect);
const seconds = ticks => ticks/HZ;
const rounded = n => Math.round(n*1000)/1000||0;
function random(seed, salt) {
  // Independent draws ensure the first attacker doesn't depend on the map.
  let h=2166136261;
  for (const char of String(seed)+'/'+salt) h=Math.imul(h^char.charCodeAt(0),16777619);
  h ^= h>>>16; h=Math.imul(h,0x85ebca6b);h ^= h>>>13;
  return (h>>>0)/2**32;
}
function spawnAt(base,slot) {
  return {x:base.x+2+(slot-1)%3*2.7,y:base.y+2+Math.floor((slot-1)/3)*3.6};
}
function statsFor(tank) {
  return {id:tank.id,teamId:tank.teamId,slot:tank.slot,kills:0,deaths:0,revives:0,objectiveSeconds:0};
}
function resetTank(tank,p,rules,tick=0) {
  delete tank.lastFireTick;
  delete tank.detour;
  delete tank.jam;
  delete tank.approach;
  delete tank.passage;
  if(rules.talentVersion && triggeredEffects.some(key=>tank.effects[key])){
    // A round owns both once-only effects and the retarget cooldown. Only
    // transient bonuses, aim history and contact timers reset on respawn.
    const {saved=false,aided=false,ready=0,retargets=0}=tank.talent??{};
    tank.talent={saved,aided,ready,retargets,spawn:tick,lastSeen:tick,contactUntil:0,
      supplyUntil:0,boostUntil:0,pending:false,firedAt:null,lastShot:null};
  }
  Object.assign(tank,p,{angle:tank.color==='red'?-Math.PI/2:Math.PI/2,turret:0,hp:rules.rounds.hp,
    ammo:rules.equipment[tank.weapon].size,shield:0,shieldReady:0,shieldBrokenTick:-1,shieldVolleys:[],
    reloadUntil:0,nextFire:0,respawnTick:0,command:null,laneDone:null,waypoint:null,goal:null});
}
export function startRound(state) {
  const number=state.rounds.length+1;
  const attackerId=number%2===1?state.firstAttack:state.teams.find(t=>t.id!==state.firstAttack).id;
  const defenderId=state.teams.find(t=>t.id!==attackerId).id, tanks=[];
  const varied=state.rules.balanceVersion===2;
  const shift=varied && number===3?1+Math.floor(4*random(state.seed,'spawn/'+number)):0;
  for (const team of state.teams) {
    const color=team.id===attackerId?'red':'blue';
    team.slots.forEach((s,i)=>{
      const tank={id:team.id+'/'+(i+1),teamId:team.id,slot:i+1,name:s.name,weapon:s.weapon,
        skinId:s.skinId??'dawn',color,effects:s.effects??{},strategy:s.strategy};
      tank.stats=statsFor(tank);
      if(varied)tank.pathSeed=Math.floor(random(state.seed,'lane/'+number+'/'+tank.slot)*4294967296);
      resetTank(tank,spawnAt(state.map.spawns[color],(i+shift)%5+1),state.rules);tanks.push(tank);
    });
  }
  // Frame indices stay fixed for interpolation within the round. Keep the
  // entrant list intact for settlement and private reviews.
  if(state.rules.balanceVersion===2)tanks.sort((a,b)=>a.color===b.color?a.slot-b.slot:a.color==='red'?-1:1);
  state.round={number,rules:state.rules,attackerId,defenderId,tick:0,tanks,frames:[],events:[],review:[],memory:{},
    winnerTeamId:null,reason:null,projectiles:[],volley:0,packs:state.map.packs.map(p=>({...p,readyTick:0})),
    cart:state.map.route.length?{...state.map.route[0]}:null,course:routeLength(state.map.route),
    travel:0,capture:0,absent:0,red:0,blue:0,overtime:false,direction:'idle'};
  if(state.rules.projectilePaths)state.round.shotChanges=[];
  state.round.staff=Object.fromEntries(state.teams.filter(t=>t.command).map(t=>[t.id,{file:t.command,memory:{}}]));
  recordFrame(state.round,state.map);
}
export function createFrontlineMatch({seed,teams,mapId,firstAttack,mapSnapshot,rulesSnapshot=frontlineRules}) {
  if (!Array.isArray(teams)||teams.length!==2||teams[0].id===teams[1].id ||
      teams.some(t=>!Array.isArray(t.slots)||t.slots.length!==5 || t.slots.some(s=>!Object.hasOwn(EQUIPMENT,s.weapon))))
    throw new Error('极地战线需要两支不同的完整五车战队。');
  const map=mapSnapshot??(mapId?FRONTLINE_MAPS.find(m=>m.id===mapId):FRONTLINE_MAPS[Math.floor(random(seed,'map')*FRONTLINE_MAPS.length)]);
  if (!map) throw new Error('未知极地战线地图');
  const first=firstAttack??teams[Math.floor(random(seed,'side')*2)].id;
  if (!teams.some(team=>team.id===first)) throw new Error('首攻方须为参赛战队');
  const rules=structuredClone({rounds:rulesSnapshot.rounds,objectives:rulesSnapshot.objectives,
    ...(rulesSnapshot.cartCover && map.mode==='escort'?{cartCover:true}:{}),
    ...(rulesSnapshot.reliefSeconds?{reliefSeconds:rulesSnapshot.reliefSeconds}:{}),
    ...(['frontline-v6','frontline-v7',FRONTLINE_VERSION].includes(rulesSnapshot.version)?{talentVersion:frontlineTalentVersion}:
      ['frontline-v3','frontline-v4','frontline-v5'].includes(rulesSnapshot.version)?{talentVersion:sharedTurnVersion}:{}),
    ...(rulesSnapshot.overtimePolicy?{overtimePolicy:rulesSnapshot.overtimePolicy}:{}),
    ...(rulesSnapshot.balanceVersion?{balanceVersion:rulesSnapshot.balanceVersion,speed:rulesSnapshot.speed??5.5,
      unjam:rulesSnapshot.unjam===true}:{}),
    equipment:weaponPhysics(rulesSnapshot.equipment),projectilePaths:rulesSnapshot.projectilePaths});
  if(map.mode==='capture'){
    for(const [weapon,values] of Object.entries(rulesSnapshot.captureEquipment??{}))Object.assign(rules.equipment[weapon],values);
  }
  const tuning=rulesSnapshot.mapTuning?.[map.id];
  if(tuning){
    Object.assign(rules.objectives,tuning.objectives);
    Object.assign(rules.rounds,tuning.rounds);
    for(const [weapon,values] of Object.entries(tuning.equipment??{}))Object.assign(rules.equipment[weapon],values);
  }
  const state={version:rules.talentVersion?rulesSnapshot.version:rules.balanceVersion===2?'frontline-v2':'frontline-v1',seed,rules,map:structuredClone(map),teams:structuredClone(teams),
    firstAttack:first,status:'running',score:Object.fromEntries(teams.map(t=>[t.id,0])),winnerTeamId:null,rounds:[],reviews:[]};
  startRound(state);
  return state;
}

const objectivePos = (round,map) => round.cart??map.target;
const objectiveRadius = (round,map) => round.cart?map.cartRadius:map.target.r;
function onObjective(round,map,tank) {
  return tank.hp>0 && distance(tank,objectivePos(round,map))<=objectiveRadius(round,map)+1e-8;
}
function unitView(round,map,t) {
  return {id:t.id,teamId:t.teamId,slot:t.slot,x:t.x,y:t.y,hp:t.hp,ammo:t.ammo,weapon:t.weapon,
    shield:t.shield,shieldActive:t.shield>0,onObjective:onObjective(round,map,t),
    reloadIn:seconds(Math.max(0,t.reloadUntil-round.tick)),respawnIn:seconds(Math.max(0,t.respawnTick-round.tick))};
}
function sight(round,map) {
  const visible={};
  for (const teamId of [round.attackerId,round.defenderId]) {
    const observers=round.tanks.filter(t=>t.teamId===teamId && t.hp>0);
    visible[teamId]=round.tanks.filter(t=>t.teamId!==teamId && t.hp>0 && observers.some(o=>isVisible(map,o,t)));
  }
  return visible;
}
function publicObjective(round,map) {
  return {mode:map.mode,pos:{...objectivePos(round,map)},progress:map.mode==='capture'?seconds(round.capture):rounded(round.travel/round.course),
    direction:round.direction,overtime:round.overtime,red:round.red,blue:round.blue};
}
function squadView(round,map,tank,visible) {
  const friends=round.tanks.filter(t=>t.teamId===tank.teamId);
  const allies=friends.map(t=>({...unitView(round,map,t),intent:t.command?.move??'hold'}));
  const enemies=visible[tank.teamId].map(t=>unitView(round,map,t));
  const memory=round.memory[tank.teamId]??={};
  for (const enemy of enemies) memory[enemy.id]={id:enemy.id,slot:enemy.slot,x:enemy.x,y:enemy.y,t:seconds(round.tick)};
  const role=tank.color==='red'?'attack':'defend';
  return {mode:map.mode,role,elapsed:seconds(round.tick),allies,visibleEnemies:enemies,
    ...(round.rules.overtimePolicy?.limitSeconds?{rapidFire:Boolean(round.rapidFire),
      roundRemaining:seconds(round.rules.overtimePolicy.limitSeconds*HZ-round.tick)}:{}),
    lastKnown:Object.values(memory).map(m=>({...m})),map,objective:publicObjective(round,map),
    packs:round.packs.map(p=>({id:p.id,x:p.x,y:p.y,heal:p.heal,available:
      friends.some(f=>f.hp>0 && isVisible(map,f,p))?round.tick>=p.readyTick:null})),
    allyOnObjective:allies.filter(t=>t.onObjective).length,
    enemyOnObjective:enemies.filter(t=>t.onObjective).length,
    objectiveAlarm:role==='defend'?round.red>0:round.blue>0,overtime:round.overtime,
    threatenedFlank:enemies.some(e=>Object.values(map.lanes).some(lane=>distance(e,lane)<12))};
}
function observation(tank,shared,rules) {
  return {...shared.allies[tank.slot-1],...shared,
    hasFiringLine:shared.visibleEnemies.some(e=>isVisible(shared.map,tank,e) &&
      (!rules.cartCover || !cartBlocks(shared.map,shared.objective.pos,tank,e))),
    nearbyAlly:shared.allies.some(a=>a.id!==tank.id && a.hp>0 && distance(a,tank)<6),
    allyShieldActive:shared.allies.some(a=>a.id!==tank.id && a.shieldActive)};
}
export function observeFrontline(state,teamId,slot) {
  const round=state.round;
  if (!round) return null;
  const tank=round.tanks.find(t=>t.teamId===teamId && t.slot===slot);
  return tank?structuredClone(observation(tank,squadView(round,state.map,tank,sight(round,state.map)),round.rules)):null;
}
function selectEnemy(round,map,tank,enemies,selector,shoot=false) {
  const pos=objectivePos(round,map);
  if (!enemies.length) return null;
  const designated=selector?.startsWith('slot')?enemies.find(e=>e.slot===Number(selector.slice(4))):null;
  if(round.rules.cartCover && tank.weapon!=='shield'){
    // An explicit, visible slot stays locked even behind cover. A blocked
    // target may still guide movement, never an automatic firing decision.
    const config=round.rules.equipment[tank.weapon];
    const clear=e=>directLine(map,pos,tank,e);
    const ready=e=>inWeaponRange(config,tank,e);
    if(designated)return (!shoot || (clear(designated) && ready(designated)))?designated:null;
    const open=enemies.filter(clear),reachable=config.range?open.filter(ready):open;
    if(reachable.length)enemies=reachable;
    else if(shoot)return null;
    else if(open.length)enemies=open;
  }
  if (designated) return designated;
  const score=t=>selector==='weakest'?t.hp*100+distance(t,tank):distance(t,selector==='objective'?pos:tank);
  return enemies.reduce((a,b)=>score(b)<score(a)?b:a);
}
function nearbyPosition(map,center,radius,tank) {
  // Distinct parking positions are inside the same objective ring. The slot
  // changes spacing only; it never assigns an attack, guard or flank role.
  const origin=2*Math.PI*(tank.slot-1)/5+(tank.color==='blue'?Math.PI/5:0);
  for (let i=0;i<12;i++) {
    const angle=origin+i*Math.PI/6, p={x:center.x+Math.cos(angle)*radius,y:center.y+Math.sin(angle)*radius};
    if (canStand(map,p)) return p;
  }
  return center;
}
function captureApproach(map,tank,cmd,goal){
  const action=cmd.ruleIndex<0?tank.strategy.fallback:tank.strategy.rules[cmd.ruleIndex].do;
  const route=cmd.following?cmd.order.route:action.route;
  if(!route){tank.approach=null;return goal;}
  const points=map.approaches[route],gate=points.at(-1);
  // Defenders covering an entrance reach it from their side of the court.
  if(tank.color==='blue' && cmd.move==='cover'){
    tank.approach=null;
    return nearbyPosition(map,gate,2,tank);
  }
  if(tank.approach?.route!==route){
    // A tank already occupying the point can redeploy to a gate from inside.
    const inside=distance(tank,map.target)<=map.target.r || distance(tank,gate)<=2.35;
    tank.approach={route,next:inside?points.length:0};
  }
  const path=tank.approach;
  while(path.next<points.length && distance(tank,points[path.next])<=2.35)path.next++;
  if(path.next<points.length)return points[path.next];
  return cmd.move==='cover'?nearbyPosition(map,gate,2,tank):goal;
}
// An explicit route still finishes at its own gate. Route variants only
// affect the approach, never who is sent or where their assignment ends.
function orderApproach(map,tank,view,order){
  const {task,point,route}=order;
  const paths=map.flanks[tank.color][route];
  if(!paths || task==='heal'||task==='position')return point;
  const cart=map.mode==='escort',entry=map.spawns[tank.color];
  const close=distance(tank,view.objective.pos)<(cart?map.cartRadius:map.target.r)+.1;
  if(close || view.overtime || (!cart && tank.color==='blue'&&view.objectiveAlarm) ||
    (cart && ['anchor','push'].includes(task))){
    tank.passage={route,done:true};return point;
  }
  if(tank.passage?.route!==route){
    const choice=cart?Math.min(2,Math.floor(view.objective.progress*3)):
      (tank.pathSeed+tank.stats.revives)%paths.length;
    const path=paths[choice];
    // Reassignment in the field must never send a tank back to its base.
    const next=distance(tank,entry)<22?0:path.findIndex(p=>distance(p,point)<distance(tank,point)-3);
    tank.passage={route,choice,next,done:next<0};
  }
  const leg=tank.passage;
  if(leg.done)return point;
  const path=paths[leg.choice];
  while(leg.next<path.length && distance(tank,path[leg.next])<=2.35)leg.next++;
  if(leg.next===path.length || (cart && (distance(tank,point)<11 ||
    Math.abs(view.objective.progress-(leg.choice+.5)/3)>.28))){
    leg.done=true;return point;
  }
  return path[leg.next];
}
function destination(round,map,tank,view,cmd,enemy) {
  const pos=objectivePos(round,map);
  if(cmd.following){
    const {task,point,route}=cmd.order;
    if(map.flanks && tank.pathSeed!=null)return orderApproach(map,tank,view,cmd.order);
    if(map.approaches && tank.color==='red' && route && ['anchor','push','flank','guard','intercept','support'].includes(task)){
      const gate=map.approaches[route].at(-1);
      if(distance(tank,pos)>map.target.r && distance(tank,gate)>2.35){
        const p=captureApproach(map,tank,cmd,point);
        if(p!==point && tank.approach?.next<map.approaches[route].length)return p;
      }else tank.approach={route,next:map.approaches[route].length};
    }else if(!map.approaches && task==='flank' && map.lanes[route] && tank.laneDone!==route){
      if(distance(tank,map.lanes[route])>3)return map.lanes[route];
      tank.laneDone=route;
    }
    return point;
  }
  let goal=nearbyPosition(map,pos,round.cart?map.cartRadius*.72:map.target.r*.64,tank);
  switch (cmd.move) {
    case 'hold': return {x:tank.x,y:tank.y};
    case 'position': goal={x:Math.min(map.width-BODY,Math.max(BODY,cmd.position.x)),y:Math.min(map.height-BODY,Math.max(BODY,cmd.position.y))};break;
    case 'ally': {const a=view.allies.find(a=>a.slot===cmd.allySlot && a.hp>0);if(a)goal=nearbyPosition(map,a,2.4,tank);break;}
    case 'health': {
      const packs=view.packs.filter(p=>p.available!==false);
      const nearest=packs.reduce((a,b)=>!a||distance(b,tank)<distance(a,tank)?b:a,null);
      if(nearest)goal=nearest;break;
    }
    case 'enemy': {
      const last=view.lastKnown.toSorted((a,b)=>b.t-a.t)[0];
      goal=enemy??last??goal;break;
    }
    case 'intercept': {
      if(round.cart)goal=nearbyPosition(map,cartPosition(map.route,Math.min(round.course,round.travel+8)),3,tank);
      else if(enemy)goal=nearbyPosition(map,goal,2,tank);
      break;
    }
    case 'cover': {
      const cover=map.approaches?Object.values(map.approaches).map(path=>path.at(-1)):Object.values(map.lanes);
      const candidates=cover.filter(p=>!enemy || !clearLine(map,p,enemy));
      goal=candidates.sort((a,b)=>distance(a,tank)-distance(b,tank))[0]??goal;break;
    }
  }
  if(map.approaches && ['objective','flank','intercept','cover'].includes(cmd.move))return captureApproach(map,tank,cmd,goal);
  const route=cmd.route!=='direct'?cmd.route:cmd.move==='flank'?'right':null;
  const lane=route&&map.lanes[route];
  if (lane && tank.laneDone!==route) {
    if(distance(tank,lane)>3)return lane;
    tank.laneDone=route;
  }
  return goal;
}
function decide(round,map,visible) {
  // All strategies consume the same previous-step ally intentions.
  const pending=[],plans={},shared={};
  for (const t of round.tanks.filter(t=>t.hp>0)) {
    const view=observation(t,shared[t.teamId]??=squadView(round,map,t,visible),round.rules),staff=round.staff?.[t.teamId];
    const plan=staff?(plans[t.teamId]??=assignOrders(staff.file,view,staff.memory)):null;
    const order=plan?.orders[t.slot];
    Object.assign(view,{order,hasOrder:Boolean(order),task:order?.task,orderRoute:order?.route});
    const cmd=decideFrontline(t.strategy,view);
    if(cmd.following)cmd.order=order;
    const enemy=selectEnemy(round,map,t,view.visibleEnemies,cmd.target);
    let goal=destination(round,map,t,view,cmd,enemy);
    if(round.rules.cartCover){
      const shift=cartSideStep(t,view,cmd,enemy,goal);
      if(shift){goal=shift;cmd.cartShift=true;}
    }
    const wp=spawnWaypoint(map,t,waypoint(map,t,goal),round.tanks);
    if(plan){
      const reason=!order?plan.skips[t.slot]??'unassigned':!cmd.following?'tank-rule':
        order.blocked?'blocked':wp===t && distance(t,goal)>1?'unreachable':'following';
      cmd.assignment=[plan.plan,order?.index,order?.packId,reason].join('/');
      cmd.reportAt=t.command?.reportAt??0;
      cmd.review={plan:plan.plan,task:order?.task??null,priority:order?.priority??null,route:order?.route??null,
        region:order?.point??null,reason,position:{x:rounded(t.x),y:rounded(t.y)},destination:{x:rounded(goal.x),y:rounded(goal.y)}};
    }
    if (!t.command || t.command.ruleIndex!==cmd.ruleIndex || t.command.assignment!==cmd.assignment || (plan && round.tick>=cmd.reportAt)) {
      const own={t:seconds(round.tick),teamId:t.teamId,slot:t.slot,ruleIndex:cmd.ruleIndex,move:cmd.move,route:cmd.route,
        hp:t.hp,onObjective:view.onObjective,allyOnObjective:view.allyOnObjective,enemyOnObjective:view.enemyOnObjective,
        visibleEnemies:view.visibleEnemies.map(e=>({id:e.id,x:rounded(e.x),y:rounded(e.y)}))};
      if(plan){own.order=cmd.review;cmd.reportAt=round.tick+2*HZ;}
      round.review.push(own);
    }
    delete cmd.review;
    // An unreachable waypoint can be the tank itself. Keeping the object
    // would create a cycle when a worker serializes the next checkpoint.
    pending.push([t,cmd,goal,wp===t?null:wp]);
  }
  for (const [tank,cmd,goal,wp] of pending) {tank.command=cmd;tank.goal=goal;tank.waypoint=wp;}
}

function motionBonuses(round,map,tank,enemies){
  const {tick}=round,e=tank.effects,state=tank.talent;
  if((e.contactSpeed||e.clearSpeed) && enemies.length){
    if(tick-state.lastSeen>=3*HZ)state.contactUntil=tick+1.5*HZ;
    state.lastSeen=tick;
  }
  let speed=e.speed??1,turn=e.turn??1;
  if(e.clearSpeed && !enemies.length && tick-state.lastSeen>=3*HZ)speed+=e.clearSpeed;
  if(e.hitSpeed && tick-state.hitAt<=2*HZ)speed+=e.hitSpeed;
  if(e.hitTurn && tick-state.hitAt<=HZ)turn+=e.hitTurn;
  if(e.criticalSpeed && tank.hp===1)speed+=e.criticalSpeed;
  if(e.contactSpeed && tick<state.contactUntil)speed+=e.contactSpeed;
  if(e.revivalSpeed && state.spawn && tick-state.spawn<=2*HZ)speed+=e.revivalSpeed;
  if(e.supplySpeed && tank.hp<round.rules.rounds.hp && round.packs.some(p=>
    tick>=p.readyTick && distance(p,tank)<=8 && clearLine(map,tank,p)))speed+=e.supplySpeed;
  if(e.supplyTurn && tick<state.supplyUntil)turn+=e.supplyTurn;
  if(e.crowdTurn && enemies.filter(t=>distance(t,tank)<=12).length>=2)turn+=e.crowdTurn;
  return {turn,speed};
}
function advanceVehicles(round,map) {
  const needsOrders=(round.tick-1)%DECISION_INTERVAL===0 || round.tanks.some(t=>t.hp>0 && !t.command);
  const order=movementOrder(round);
  // Compute team visibility before anyone moves, including stationary
  // observers. An unseen enemy cannot activate a contact bonus.
  const needsContacts=round.rules.talentVersion && order.some(t=>t.hp>0 && (t.effects.contactSpeed||t.effects.clearSpeed||t.effects.crowdTurn));
  const before=needsOrders||needsContacts?sight(round,map):null;
  if(needsOrders)decide(round,map,before);
  const bonuses=needsContacts?order.map(t=>t.talent&&t.hp>0?motionBonuses(round,map,t,before[t.teamId]):t.effects):null;
  for (let i=0;i<order.length;i++) {
    const t=order[i];
    if(t.hp<=0)continue;
    finishReload(t,round.tick,round.rules.equipment);
    const wp=t.detour?movementWaypoint(round,map,t):t.waypoint;
    if (!wp || distance(t,wp)<.08) continue;
    const desired=Math.atan2(wp.y-t.y,wp.x-t.x);
    const motion=bonuses?.[i]??(t.talent?motionBonuses(round,map,t,[]):t.effects);
    const angle=towardsAngle(t.angle,desired,6*(motion.turn??1)/HZ);
    // The chassis can turn in place at obstacles.
    t.angle=angle;
    if (Math.cos(angle-desired)<.25) continue;
    const {x,y,talent,effects}=t;
    // A blocked step cannot burn or refresh the launch window.
    const starting=effects.startSpeed && talent && (talent.movedAt==null || round.tick-talent.movedAt>HZ);
    const boost=effects.startSpeed && (starting||round.tick<talent?.startUntil)?effects.startSpeed:0;
    const step=Math.min(distance(t,wp),(round.rules.speed??5.5)*((motion.speed??1)+boost)/HZ);
    moveTowards(round,map,t,{x:x+Math.cos(angle)*step,y:y+Math.sin(angle)*step},step);
    if(effects.startSpeed && talent && (t.x!==x||t.y!==y)){
      if(starting)talent.startUntil=round.tick+.6*HZ;
      talent.movedAt=round.tick;
    }
  }
  const visible=sight(round,map),beams=round.rules.balanceVersion===2?[]:null;
  for (const t of order) {
    if (t.hp<=0 || !t.command) continue;
    const targets=visible[t.teamId];
    const enemy=selectEnemy(round,map,t,beams?targets:targets.filter(e=>e.hp>0),t.command.target,true);
    attack(round,map,t,t.command,enemy,beams);
  }
  if(beams)resolveBeams(round,map,beams);
  // Only an instant hit can remove a spotter in between sight samples.
  const refresh=(!beams || beams.length) && round.projectiles.some(p=>p.kind==='homing');
  advanceShots(round,map,refresh?sight(round,map):visible);
}
function sharePack(round,map,tank){
  if(!tank.effects.aid || tank.talent.aided)return;
  const reach=round.rules.talentVersion===frontlineTalentVersion?7.2:4*BODY;
  const ally=round.tanks.filter(t=>t!==tank && t.teamId===tank.teamId && t.hp>0 && t.hp<round.rules.rounds.hp &&
    distance(tank,t)<=reach+1e-8 && clearLine(map,tank,t))
    .sort((a,b)=>a.hp-b.hp||distance(a,tank)-distance(b,tank)||a.slot-b.slot)[0];
  if(!ally)return;
  tank.talent.aided=true;
  ally.hp++;
  talentEvent(round,tank,ally,'tactic13','aid',{hp:ally.hp,
    ...(round.rules.reliefSeconds?{source:tank.talent.aidSource}:{})});
}
function readyAid(tank,tick,source){
  tank.talent.aidUntil=tick+8*HZ;
  if(source){
    tank.talent.aidSource=source;
    tank.talent.reliefTicks=0;
  }
}
function applyAid(round,map){
  // Use positions after damage and respawns, before the cart moves. The
  // previous frame's red/blue counts may still include a destroyed holder.
  let holders;
  for(const tank of round.tanks){
    const state=tank.talent;
    if(!tank.effects.aid || !state || state.aided || tank.hp<=0)continue;
    if(round.rules.reliefSeconds && !(state.aidUntil>=round.tick)){
      holders??=round.tanks.filter(t=>onObjective(round,map,t));
      const supported=holders.some(t=>t.teamId!==tank.teamId) &&
        holders.some(t=>t!==tank && t.teamId===tank.teamId &&
          distance(tank,t)<=7.2+1e-8 && clearLine(map,tank,t));
      state.reliefTicks=supported?(state.reliefTicks??0)+1:0;
      if(state.reliefTicks>=round.rules.reliefSeconds*HZ)readyAid(tank,round.tick,'relief');
    }
    if(state.aidUntil>=round.tick)sharePack(round,map,tank);
  }
}
function pickupsAndRespawns(round,map) {
  for (const t of round.tanks) {
    if(t.hp===0 && round.tick>=t.respawnTick) {
      const base=map.spawns[t.color], origin=spawnAt(base,t.slot);
      const points=[origin,...Array.from({length:15},(_,i)=>({x:base.x+1+i%5*1.9,y:base.y+1+Math.floor(i/5)*2.5}))];
      const p=points.find(p=>round.tanks.every(o=>o.hp<=0 || distance(p,o)>=2*BODY))??origin;
      resetTank(t,p,round.rules,round.tick);t.stats.revives++;
      event(round,'respawn',{tankId:t.id,x:t.x,y:t.y});
    }
  }
  for (const p of round.packs) {
    if (round.tick<p.readyTick)continue;
    // Stable tie break by distance then permanent team ID and slot.
    const eligible=round.tanks.filter(t=>t.hp>0 && t.hp<round.rules.rounds.hp && distance(t,p)<=1.5*(t.effects.pickup??1))
      .sort((a,b)=>distance(a,p)-distance(b,p)||a.id.localeCompare(b.id,'en'));
    const tank=eligible[0];if(!tank)continue;
    tank.hp=Math.min(round.rules.rounds.hp,tank.hp+p.heal);p.readyTick=round.tick+p.respawn*HZ;
    event(round,'heal',{tankId:tank.id,packId:p.id,hp:tank.hp,x:p.x,y:p.y});
    if(tank.talent && p.heal>0){
      tank.talent.supplyUntil=round.tick+2*HZ+1;
      if(round.rules.talentVersion!==frontlineTalentVersion)sharePack(round,map,tank);
      else if(tank.effects.aid && !tank.talent.aided && !(tank.talent.aidUntil>=round.tick)){
        readyAid(tank,round.tick,round.rules.reliefSeconds?'pack':null);
      }
    }
  }
  if(round.rules.talentVersion===frontlineTalentVersion)applyAid(round,map);
}
function endRound(round,teamId,reason) {
  round.winnerTeamId=teamId;round.reason=reason;
  event(round,'roundEnd',{winnerTeamId:teamId,reason});
}
export function updateFrontlineObjective(round,map) {
  const {objectives,rounds}=round.rules;
  const captureTicks=objectives.captureSeconds*HZ;
  const occupants=round.tanks.filter(t=>onObjective(round,map,t));
  let red=occupants.filter(t=>t.color==='red').length, blue=occupants.length-red;
  for(const t of occupants)t.stats.objectiveSeconds=rounded(t.stats.objectiveSeconds+1/HZ);
  round.red=red;round.blue=blue;round.absent=red?0:round.absent+1;
  const previous=round.direction;
  if(map.mode==='capture') {
    round.direction=red?(blue?'contested':'advance'):(round.capture?'reverse':'idle');
    round.capture=Math.min(captureTicks,Math.max(0,round.capture+(red?(blue?0:1):-objectives.captureDecayPerSecond)));
    if(round.capture===captureTicks)endRound(round,round.attackerId,'captured');
  } else {
    const step=round.course/(objectives.cartTravelSeconds*HZ);
    const ratio=red?(blue?0:objectives.cartSpeedScale[red-1]):(blue||round.absent>=objectives.emptyCartDelay*HZ?-objectives.cartReverseScale:0);
    round.direction=red&&blue?'contested':ratio>0?'advance':ratio<0?'reverse':'idle';
    const travel=Math.min(round.course,Math.max(0,round.travel+step*ratio));
    if(round.rules.balanceVersion===2 && ratio<0 && !round.travel)round.direction='idle';
    if(travel!==round.travel) {
      if(moveCart(round,map,cartPosition(map.route,travel))) {
        round.travel=travel;
        // Motion can leave a tank at the trailing edge outside the new circle.
        // Recheck contact at the new position before deciding delivery or OT.
        const after=round.tanks.filter(t=>onObjective(round,map,t));
        const previouslyRed=red;
        red=after.filter(t=>t.color==='red').length;blue=after.length-red;
        round.red=red;round.blue=blue;
        if(red)round.absent=0;
        else if(previouslyRed)round.absent=1;
      } else round.direction='blocked';
    }
    if(round.travel>=round.course-1e-8 && red) {
      const blocked=round.tanks.some(t=>t.color==='blue' && t.hp>0 && distance(t,map.target)<=map.target.r);
      if(!blocked)endRound(round,round.attackerId,'delivered');
      else round.direction='blocked';
    }
  }
  if(round.direction!==previous)event(round,'objective',{direction:round.direction,progress:publicObjective(round,map).progress});
  if(round.winnerTeamId!=null || round.tick<rounds.seconds*HZ)return;
  if(!round.overtime) {
    if(!red){endRound(round,round.defenderId,'time');return;}
    round.overtime=true;event(round,'overtime',{});
  }
  if(!red && (map.mode==='escort'||round.absent>=objectives.captureOvertimeGrace*HZ)){
    endRound(round,round.defenderId,'overtime-clear');
    return;
  }
  // Delivery or capture on the last tick counts. Only an unfinished
  // objective reaches this check, regardless of the number of occupants.
  const limit=round.rules.overtimePolicy?.limitSeconds;
  if(limit && round.tick>=limit*HZ)endRound(round,round.defenderId,'overtime-limit');
}
function recordFrame(round,map) {
  round.frames.push({t:seconds(round.tick),tanks:round.tanks.map(t=>({
    id:t.id,teamId:t.teamId,slot:t.slot,x:rounded(t.x),y:rounded(t.y),angle:rounded(t.angle),turret:rounded(t.turret),
    hp:t.hp,weapon:t.weapon,shield:t.shield,ammo:t.ammo,respawnIn:seconds(Math.max(0,t.respawnTick-round.tick)),
    reloadIn:seconds(Math.max(0,t.reloadUntil-round.tick))})),
    objective:publicObjective(round,map),packs:round.packs.map(p=>({id:p.id,x:p.x,y:p.y,heal:p.heal,available:round.tick>=p.readyTick})),
    ...(round.shotChanges?{shotChanges:round.shotChanges.splice(0)}:{}),
    projectiles:round.projectiles.map(p=>({x:rounded(p.x),y:rounded(p.y),kind:p.kind,angle:rounded(p.angle),
      ...(p.id==null?{}:{id:p.id,bounces:p.bounces})}))});
}
function roundReplay(round) {
  return {number:round.number,attackerId:round.attackerId,defenderId:round.defenderId,
    winnerTeamId:round.winnerTeamId,reason:round.reason,duration:seconds(round.tick),stats:round.tanks.map(t=>t.stats),
    frames:round.frames,events:round.events};
}
export function advanceFrontlineMatch(state,maxTicks=1200) {
  if (!Number.isSafeInteger(maxTicks)||maxTicks<0)throw new Error('模拟步数无效');
  for(let i=0;i<maxTicks && state.status==='running';i++) {
    const r=state.round;r.tick++;
    const rapidAt=r.rules.overtimePolicy?.rapidFireSeconds;
    if(rapidAt && r.overtime && r.tick===rapidAt*HZ+1)enterRapidFire(r);
    advanceVehicles(r,state.map);pickupsAndRespawns(r,state.map);updateFrontlineObjective(r,state.map);
    if(r.overtime && !r.winnerTeamId)reviewOvertime(state);
    if(r.tick%FRAME_INTERVAL===0 || r.winnerTeamId!=null || state.status!=='running')recordFrame(r,state.map);
    if(r.winnerTeamId==null)continue;
    state.rounds.push(roundReplay(r));state.reviews.push(r.review);
    if(++state.score[r.winnerTeamId]===state.rules.rounds.wins) {
      state.winnerTeamId=r.winnerTeamId;state.round=null;state.status='completed';
    } else startRound(state);
  }
  return state;
}
export function frontlineReplay(state) {
  return {version:state.version,status:state.status,seed:state.seed,map:state.map,score:state.score,winnerTeamId:state.winnerTeamId,
    ...(state.rules.overtimePolicy?{overtimePolicy:state.rules.overtimePolicy}:{}),
    ...(state.recovery?{recovery:state.recovery}:{}),
    ...(state.stopReason?{reason:state.stopReason}:{}),
    ...(state.rules.balanceVersion===2?{equipment:state.rules.equipment,objectives:state.rules.objectives,
      respawnSeconds:state.rules.rounds.respawnSeconds}:state.map.approaches?{equipment:state.rules.equipment}:{}),
    teams:state.teams.map(team=>({id:team.id,name:team.name,
      ...(team.role==='system' && team.difficulty?{difficulty:team.difficulty,botVersion:team.botVersion}:{}),
      slots:team.slots.map((t,i)=>({
      id:team.id+'/'+(i+1),teamId:team.id,slot:i+1,name:t.name,weapon:t.weapon,skinId:t.skinId??'dawn'}))})),
    rounds:state.round?[...state.rounds,roundReplay(state.round)]:state.rounds};
}
export function frontlineReview(state,teamId) {
  if (!state.teams.some(t=>t.id===teamId))return [];
  return [...state.reviews,...(state.round?[state.round.review]:[])].map((log,i)=>({
    number:i+1,decisions:log.filter(entry=>entry.teamId===teamId)}));
}

export function drainFrontlineSlice(state) {
  const rounds=[];
  for(const round of [...state.rounds,...(state.round?[state.round]:[])]) {
    if(!round.frames.length && !round.events.length)continue;
    rounds.push({number:round.number,frames:round.frames,events:round.events});
    round.frames=[];round.events=[];
  }
  const reviews=Object.fromEntries(state.teams.map(team=>[team.id,frontlineReview(state,team.id)
    .filter(round=>round.decisions.length)]));
  state.reviews=state.reviews.map(()=>[]);
  if(state.round)state.round.review=[];
  return {rounds,reviews};
}
