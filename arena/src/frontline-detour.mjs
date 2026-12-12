import {distance} from './frontline-maps.mjs';
import {BODY,canStand,clearLine} from './frontline-physics.mjs';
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
