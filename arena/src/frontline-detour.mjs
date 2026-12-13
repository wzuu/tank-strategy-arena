import {distance} from './frontline-maps.mjs';
import {BODY,canStand,clearLine,cartBlocks,directLine} from './frontline-physics.mjs';
import {HZ} from './frontline-engine-combat.mjs';

// A stationary cart and parked allies can split the objective circle in two.
// The ordinary map flow fields only contain walls. For a confirmed jam, build
// a small local visibility graph around the public cart, walls and teammates.
// Enemy positions never enter this graph. Actual movement still uses collisions.
function avoids(a,b,center,radius){
  const dx=b.x-a.x,dy=b.y-a.y,length=dx*dx+dy*dy;
  const f=length?Math.max(0,Math.min(1,((center.x-a.x)*dx+(center.y-a.y)*dy)/length)):0;
  return Math.hypot(center.x-a.x-f*dx,center.y-a.y-f*dy)>=radius;
}
// A contested escort station is a region, not a fixed coordinate. Try
// short arcs inside it using only public geometry and observed vehicles.
// Keep the chosen side until contact opens; never send a holder back to
// the blind side while it can still engage the same target.
export function cartSideStep(tank,view,cmd,enemy,goal){
  if(!enemy || !cmd.fire || tank.weapon==='shield' || !view.onObjective ||
      view.objective.direction!=='contested' || !['objective','enemy'].includes(cmd.move))return;
  const {map,objective:{pos}}=view;
  if(cmd.move==='objective' && distance(goal,pos)>map.cartRadius)return;
  const previous=tank.command?.cartShift && tank.command.cartTarget===enemy.id;
  if(!cartBlocks(map,pos,tank,enemy)){
    if(!previous || !directLine(map,pos,tank,enemy))return;
    cmd.cartTarget=enemy.id;
    return {x:tank.x,y:tank.y};
  }
  cmd.cartTarget=enemy.id;
  const dx=tank.x-pos.x,dy=tank.y-pos.y,angle=Math.atan2(dy,dx);
  const radius=Math.max(map.cartBodyRadius+BODY+1,Math.min(map.cartRadius-.4,Math.hypot(dx,dy)));
  // Opposite cars prefer the same world half-plane, avoiding a circular chase.
  const side=previous && tank.command.cartSide || Math.sign(Math.abs(dx)>Math.abs(dy)?dx:-dy) || 1;
  const others=[...view.allies,...view.visibleEnemies].filter(t=>t.id!==tank.id && t.hp>0);
  for(const sign of [side,-side]){
    let last=tank,next;
    for(let step=1;step<=5;step++){
      const a=angle+sign*step*.35;
      const p={x:pos.x+radius*Math.cos(a),y:pos.y+radius*Math.sin(a)};
      if(!canStand(map,p) || !clearLine(map,last,p,BODY) ||
          !avoids(last,p,pos,map.cartBodyRadius+BODY-1e-6) ||
          others.some(t=>!avoids(last,p,t,2*BODY-1e-6)))break;
      next??=p;
      if(directLine(map,pos,p,enemy)){
        cmd.cartSide=sign;
        return next;
      }
      last=p;
    }
  }
  // No clear arc: keep the original in-ring assignment so a receiver
  // can still arrive and the ordinary obstruction recovery can run.
  return cmd.move==='objective'?goal:{x:tank.x,y:tank.y};
}

function intent(tank){
  const c=tank.command;
  if(c?.move!=='objective')return null;
  return [c.move,c.route,c.order?.task,c.order?.route].join('/');
}
function stalled(round){
  return round.overtime && (round.direction==='contested' || round.direction==='blocked');
}
function inside(round,map,p){
  const radius=round.cart?map.cartRadius:map.target.r;
  return distance(p,round.cart??map.target)<=radius+1e-8;
}
function lastRed(round,map,tank){
  return tank.color==='red' && inside(round,map,tank) && !round.tanks.some(t=>
    t!==tank && t.teamId===tank.teamId && t.hp>0 && inside(round,map,t));
}
export function detour(round,map,tank){
  const key=intent(tank),goal=tank.goal;
  if(!key || !goal || !stalled(round) || tank.hp<=0 || tank.detour || distance(tank,goal)<2*BODY)return false;
  const center=round.cart??map.target,radius=round.cart?map.cartRadius:map.target.r;
  if(!inside(round,map,tank) || !inside(round,map,goal))return false;
  const allies=round.tanks.filter(t=>t!==tank && t.teamId===tank.teamId && t.hp>0);
  const stay=lastRed(round,map,tank);
  const obstacles=allies.map(t=>({point:t,margin:2*BODY}));
  if(round.cart)obstacles.unshift({point:round.cart,margin:map.cartBodyRadius+BODY});
  const nodes=[{x:tank.x,y:tank.y}];
  function add(p){
    if(canStand(map,p) && (!stay || inside(round,map,p)) &&
        obstacles.every(({point,margin})=>distance(p,point)>=margin))nodes.push(p);
  }
  add({x:goal.x,y:goal.y});
  // Leave enough clearance for chords between adjacent samples.
  for(const {point,margin} of obstacles){
    if(distance(point,center)>radius+4+margin)continue;
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8;
      add({x:point.x+(margin+.13)*Math.cos(a),y:point.y+(margin+.13)*Math.sin(a)});
    }
  }
  for(const w of map.walls){
    for(const x of [w.x-BODY-.08,w.x+w.w+BODY+.08])for(const y of [w.y-BODY-.08,w.y+w.h+BODY+.08]){
      if(distance(center,{x,y})<radius+4)add({x,y});
    }
  }
  // Dijkstra, with stable insertion order for ties. If a teammate occupies
  // the station, stop at the closest reachable approach, never a new order.
  const cost=nodes.map(()=>Infinity),prev=[],seen=new Set();
  cost[0]=0;
  let best=0;
  for(let count=0;count<nodes.length;count++){
    let i=-1;
    for(let j=0;j<nodes.length;j++)if(!seen.has(j) && cost[j]<(cost[i]??Infinity))i=j;
    if(i<0)break;
    seen.add(i);
    if(distance(nodes[i],goal)<distance(nodes[best],goal))best=i;
    if(distance(nodes[best],goal)<.1)break;
    for(let j=1;j<nodes.length;j++){
      const a=nodes[i],b=nodes[j],n=cost[i]+distance(a,b);
      if(n>=cost[j] || n>24)continue;
      // A starting point can already be inside the padded corner of a
      // rectangle, so also reject segments crossing the actual wall.
      if(!clearLine(map,a,b,BODY) || !clearLine(map,a,b) ||
          !obstacles.every(({point,margin})=>avoids(a,b,point,margin)))continue;
      cost[j]=n;prev[j]=i;
    }
  }
  if(!best || distance(tank,nodes[best])<.4)return false;
  const path=[];
  for(let i=best;i;i=prev[i])path.unshift(nodes[i]);
  if(path.length===1 && distance(path[0],goal)<.1)return false;
  tank.detour={key,path,to:{x:goal.x,y:goal.y},expire:round.tick+10*HZ};
  return true;
}

export function movementWaypoint(round,map,tank){
  const plan=tank.detour;
  if(plan && stalled(round) && tank.hp>0 && round.tick<plan.expire && intent(tank)===plan.key &&
      tank.goal && distance(tank.goal,plan.to)<.1){
    while(plan.path.length && distance(tank,plan.path[0])<.23)plan.path.shift();
    const next=plan.path[0];
    if(next){
      // A teammate may have left after planning. Keep the detour marker so
      // moveTowards also protects the last escort during a physical sidestep.
      if(lastRed(round,map,tank) && !inside(round,map,next))return tank.waypoint;
      return next;
    }
  }
  delete tank.detour;
  return tank.waypoint;
}
