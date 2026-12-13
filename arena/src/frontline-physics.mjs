import {rayBox,rayCircle} from '../public/frontline-rays.mjs';
export {rayCircle, nearestWall} from '../public/frontline-rays.mjs';
import {distance} from './frontline-maps.mjs';

export const BODY = 0.9;
export const SHIELD = BODY * 3;
const EPS = 1e-6;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function inRect(p, rect) {
  return p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
}
export function canStand(map, p, radius = BODY) {
  if (p.x < radius || p.y < radius || p.x > map.width - radius || p.y > map.height - radius) return false;
  // Broad phase keeps the exact rounded-corner test for nearby walls.
  const left=p.x-radius,right=p.x+radius,top=p.y-radius,bottom=p.y+radius;
  for(const w of map.walls){
    if(w.x>right || w.x+w.w<left || w.y>bottom || w.y+w.h<top)continue;
    if(Math.hypot(p.x-clamp(p.x,w.x,w.x+w.w),p.y-clamp(p.y,w.y,w.y+w.h))<radius-EPS)return false;
  }
  return true;
}

export function clearLine(map, a, b, padding = 0) {
  const len = distance(a, b);
  if (len < EPS) return true;
  const d = {x: (b.x-a.x)/len, y: (b.y-a.y)/len};
  const left=Math.min(a.x,b.x)-padding-EPS,right=Math.max(a.x,b.x)+padding+EPS;
  const top=Math.min(a.y,b.y)-padding-EPS,bottom=Math.max(a.y,b.y)+padding+EPS;
  return !map.walls.some(w => w.x<=right && w.y<=bottom && w.x+w.w>=left && w.y+w.h>=top && rayBox(a,d,w,len,padding));
}

// Spotting is independent of the cart. A direct shot must reach the
// target before touching the solid body, using the projectile solver.
export function cartBlocks(map,cart,from,target,angle){
  const length=distance(from,target);
  if(length<=BODY)return false;
  const d=angle==null?{x:(target.x-from.x)/length,y:(target.y-from.y)/length}:
    {x:Math.cos(angle),y:Math.sin(angle)};
  return Boolean(rayCircle(from,d,cart,map.cartBodyRadius,length-BODY));
}
export function directLine(map,cart,from,target){
  return !cartBlocks(map,cart,from,target) && clearLine(map,from,target);
}

// Static flow fields are derived exclusively from the map geometry. Their
// cache is disposable; serialized matches resume identically in another worker.
const mapGrids = new WeakMap();
function gridFor(map) {
  if (mapGrids.has(map)) return mapGrids.get(map);
  const cols = Math.floor(map.width / 2), rows = Math.floor(map.height / 2);
  const cells = Array.from({length: cols*rows}, (_, i) => ({x: i%cols*2+1, y: Math.floor(i/cols)*2+1}));
  const clear = cells.map(c => canStand(map, c, BODY + 0.01));
  const links = cells.map((c, i) => {
    if (!clear[i]) return [];
    return [i-cols,i+1,i+cols,i-1].filter(j => clear[j] && distance(c,cells[j]) < 2.1 && clearLine(map,c,cells[j],BODY));
  });
  const grid = {cells, clear, links, cols, rows, flows: new Map()};
  mapGrids.set(map, grid);
  return grid;
}
function nearestCell(map, grid, p) {
  const cx = clamp(Math.floor(p.x/2), 0, grid.cols-1), cy = clamp(Math.floor(p.y/2), 0, grid.rows-1);
  // The cell containing p is uniquely nearest away from grid boundaries.
  // Preserve the row-major tie break at boundaries or when blocked.
  const center=cy*grid.cols+cx;
  if(grid.clear[center] && Math.abs(p.x-grid.cells[center].x)<1-EPS &&
      Math.abs(p.y-grid.cells[center].y)<1-EPS && clearLine(map,p,grid.cells[center],BODY))return center;
  let best = -1, range = Infinity;
  for (let dy=-2;dy<=2;dy++) for (let dx=-2;dx<=2;dx++) {
    const x = cx+dx, y = cy+dy;
    if (x<0 || x>=grid.cols || y<0 || y>=grid.rows) continue;
    const id = y*grid.cols+x, dist = distance(grid.cells[id],p);
    if (grid.clear[id] && dist<range && clearLine(map,p,grid.cells[id],BODY)) { best=id;range=dist; }
  }
  return best;
}
export function waypoint(map, from, to) {
  if (clearLine(map,from,to,BODY + .03)) return to;
  const grid = gridFor(map);
  const end = nearestCell(map,grid,to), start = nearestCell(map,grid,from);
  if (end < 0 || start < 0) return from;
  // Alternate equal-length corridors so vehicles approaching the same
  // junction can screen different corners without paying extra grid steps.
  const bias=from.pathSeed==null?0:((from.pathSeed>>>5)+(from.stats?.revives??0))%4;
  const key=end*4+bias;
  let next = grid.flows.get(key);
  if (!next) {
    next = new Int32Array(grid.cells.length).fill(-1);
    const queue=[end]; next[end]=end;
    for (let i=0;i<queue.length;i++){
      const links=grid.links[queue[i]];
      for(let j=0;j<links.length;j++){
        const id=links[(j+bias)%links.length];
        if (next[id] !== -1) continue;
        next[id]=queue[i];queue.push(id);
      }
    }
    grid.flows.set(key,next);
  }
  if (next[start] < 0) return from;
  let best = grid.cells[start], id = start;
  for (let n=0; n<8 && id!==end; n++) {
    id=next[id];
    if (!clearLine(map,from,grid.cells[id],BODY+.025)) break;
    best=grid.cells[id];
  }
  return best;
}

// Flow fields contain walls only. A squad holding its spawn can also block
// the straight segment to the first waypoint. Route around stationary allies
// while the moving tank is still choosing an exit.
export function spawnWaypoint(map,tank,next,tanks) {
  if(!map.approaches || !inRect(tank,map.spawns[tank.color]))return next;
  const allies=tanks.filter(t=>t!==tank && t.color===tank.color && t.hp>0 && t.command?.move==='hold');
  const passable=(a,b)=>allies.every(t=>{
    const dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy;
    const f=len?clamp(((t.x-a.x)*dx+(t.y-a.y)*dy)/len,0,1):0;
    return Math.hypot(t.x-a.x-f*dx,t.y-a.y-f*dy)>=2*BODY;
  });
  if(passable(tank,next))return next;
  const nodes=[tank,next];
  for(const t of allies)for(let i=0;i<8;i++){
    const a=i*Math.PI/4,p={x:t.x+2.15*Math.cos(a),y:t.y+2.15*Math.sin(a)};
    if(canStand(map,p) && passable(p,p))nodes.push(p);
  }
  const cost=nodes.map(()=>Infinity),first=[],visited=new Set();cost[0]=0;
  while(true){
    let i=-1;
    for(let j=0;j<nodes.length;j++)if(!visited.has(j) && cost[j]<(cost[i]??Infinity))i=j;
    if(i<0)return next;
    if(i===1)return nodes[first[1]];
    visited.add(i);
    for(let j=1;j<nodes.length;j++){
      const a=nodes[i],b=nodes[j],n=cost[i]+distance(a,b);
      if(n>=cost[j] || !clearLine(map,a,b,BODY+.02) || !passable(a,b))continue;
      cost[j]=n;first[j]=i===0?j:first[i];
    }
  }
}

export function moveTowards(round, map, tank, goal, amount) {
  const remaining = distance(tank,goal);
  if (remaining < .04) return;
  const angle = Math.atan2(goal.y-tank.y,goal.x-tank.x);
  const step = Math.min(amount, remaining);
  // Alternate the preferred passing side by slot; tanks cannot occupy the
  // same center. Arrivals at an already occupied destination stay nearby.
  const side = tank.slot%2 ? 1 : -1;
  // Recheck at the instant of movement, even if multiple escorts had a
  // viable exit when their detours were planned on the previous tick.
  const center=round.cart??map.target,radius=round.cart?map.cartRadius:map.target?.r;
  const stay=tank.command?.cartShift || tank.detour && tank.color==='red' && distance(tank,center)<=radius+1e-8 &&
    !round.tanks.some(t=>t!==tank && t.color==='red' && t.hp>0 && distance(t,center)<=radius+1e-8);
  const tryStep=offset=>{
    const p={x:tank.x+Math.cos(angle+offset)*step,y:tank.y+Math.sin(angle+offset)*step};
    if(stay && distance(p,center)>radius+1e-8)return false;
    if (!canStand(map,p)) return false;
    if (round.cart && distance(p,round.cart)<BODY+map.cartBodyRadius) return false;
    if (round.tanks.some(other => other!==tank && other.hp>0 &&
      Math.abs(other.x-p.x)<2*BODY && Math.abs(other.y-p.y)<2*BODY &&
      distance(other,p)<2*BODY && distance(other,p)<distance(other,tank))) return false;
    tank.x=p.x;tank.y=p.y;tank.angle=angle+offset;
    return true;
  };
  for (const offset of [0,.48*side,-.48*side,.95*side,-.95*side,1.45*side,-1.45*side]) {
    if(tryStep(offset)){if(tank.jam)delete tank.jam;return;}
  }
  // At a tight doorway the last forward-biased sidestep can still point
  // into a wall. Only intervene after a full second of failed attempts,
  // including the turn just beyond the door. A held or parked car stays put.
  if(!round.rules?.unjam || tank.command?.move==='hold'|| !tank.goal || distance(tank,tank.goal)<2*BODY)return;
  const door=map.exits?.[tank.color]?.find(p=>distance(p,tank)<15);
  if(!door)return;
  const ticks=tank.jam?.tick===round.tick-1?tank.jam.ticks+1:1;
  tank.jam={tick:round.tick,ticks};
  if(ticks<20)return;
  // Try a pure wall-tangent step, then reverse one step to yield to the
  // teammate caught between us and the corner. Both obey normal collisions.
  const horizontal=Math.abs(Math.cos(angle))>Math.abs(Math.sin(angle));
  const lateral=horizontal?Math.sign(door.y-tank.y)*Math.PI/2:door.x<tank.x?Math.PI:0;
  if(tryStep(lateral-angle))return;
  if(tryStep(Math.PI))tank.angle=angle;
}

// New matches store the five attackers then the five defenders. Alternate
// right of way for simultaneous contact, never by requester or account ID.
export function movementOrder(round){
  if(round.rules?.balanceVersion!==2 || round.tick%2)return round.tanks;
  return round.tanks.slice(5).concat(round.tanks.slice(0,5));
}

// The cart yields if no valid displacement exists for an obstructing tank.
// Proposals are checked together before the cart or any tank changes position.
export function moveCart(round, map, next) {
  const required = BODY + map.cartBodyRadius + .01, moves = new Map();
  for (const tank of movementOrder(round)) {
    if (tank.hp<=0 || distance(tank,next)>=required) continue;
    const angle = Math.atan2(tank.y-next.y,tank.x-next.x);
    let proposal;
    for (const offset of [0,.25,-.25,.55,-.55,.85,-.85,1.15,-1.15]) {
      const p={x:next.x+Math.cos(angle+offset)*required,y:next.y+Math.sin(angle+offset)*required};
      if (!canStand(map,p) || Object.values(map.spawns).some(base=>inRect(p,base))) continue;
      if (!round.tanks.some(other=>other!==tank && other.hp>0 && distance(p,moves.get(other)??other)<2*BODY)) {proposal=p;break;}
    }
    if (!proposal) return false;
    moves.set(tank,proposal);
  }
  for (const [tank,p] of moves) Object.assign(tank,p);
  round.cart=next;
  return true;
}
