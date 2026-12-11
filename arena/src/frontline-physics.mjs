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
  return !map.walls.some(w => Math.hypot(p.x - clamp(p.x, w.x, w.x + w.w), p.y - clamp(p.y, w.y, w.y + w.h)) < radius - EPS);
}

// Sweep a point against a box using distances along a normalized direction.
function rayBox(p, d, b, limit, padding = 0) {
  let entry = -Infinity, leave = Infinity, nx = 0, ny = 0;
  for (const axis of ['x', 'y']) {
    const min = b[axis] - padding, max = b[axis] + b[axis === 'x' ? 'w' : 'h'] + padding;
    if (Math.abs(d[axis]) < EPS) {
      if (p[axis] < min || p[axis] > max) return null;
      continue;
    }
    const near = (min - p[axis]) / d[axis], far = (max - p[axis]) / d[axis];
    const t = Math.min(near, far);
    if (Math.abs(t-entry) <= EPS) {
      nx=-d.x;ny=-d.y;
    } else if (t > entry) {
      entry = t;
      nx = axis === 'x' ? -Math.sign(d.x) : 0;
      ny = axis === 'y' ? -Math.sign(d.y) : 0;
    }
    leave = Math.min(leave, Math.max(near, far));
    if (leave < entry-EPS) return null;
  }
  if (leave < EPS || entry > limit || (padding && entry < -EPS)) return null;
  return {t: Math.max(0, entry), nx, ny, kind: 'wall'};
}

export function rayCircle(p, d, center, radius, limit) {
  const x = p.x - center.x, y = p.y - center.y;
  const b = x * d.x + y * d.y, c = x*x + y*y - radius*radius;
  const delta = b*b - c;
  if (delta < 0) return null;
  const t = c <= 0 ? 0 : -b - Math.sqrt(delta);
  if (t < 0 || t > limit) return null;
  const dx = x + d.x*t, dy = y + d.y*t, length = Math.hypot(dx, dy);
  return {t, nx: length > EPS ? dx/length : -d.x, ny: length > EPS ? dy/length : -d.y};
}
export function nearestWall(map, p, d, limit) {
  let hit = null;
  const endX=p.x+d.x*limit,endY=p.y+d.y*limit;
  const left=Math.min(p.x,endX)-EPS,right=Math.max(p.x,endX)+EPS;
  const top=Math.min(p.y,endY)-EPS,bottom=Math.max(p.y,endY)+EPS;
  const consider = edge => {
    if (!edge) return;
    if (!hit || edge.t < hit.t-EPS) {hit=edge; return;}
    if (Math.abs(edge.t-hit.t)<EPS && Math.abs(edge.nx*hit.ny-edge.ny*hit.nx)>EPS)
      hit={t:Math.min(edge.t,hit.t),nx:-d.x,ny:-d.y,kind:'wall'};
  };
  for (const w of map.walls) {
    if(w.x>right || w.y>bottom || w.x+w.w<left || w.y+w.h<top)continue;
    consider(rayBox(p, d, w, hit ? hit.t+EPS : limit));
  }
  for (const [axis, upper] of [['x', map.width], ['y', map.height]]) {
    if (Math.abs(d[axis]) < EPS) continue;
    const t = ((d[axis] > 0 ? upper : 0) - p[axis]) / d[axis];
    if (t >= 0 && t <= (hit ? hit.t+EPS : limit)) consider({t, kind: 'wall', nx: axis === 'x' ? -Math.sign(d.x) : 0, ny: axis === 'y' ? -Math.sign(d.y) : 0});
  }
  return hit;
}
export function clearLine(map, a, b, padding = 0) {
  const len = distance(a, b);
  if (len < EPS) return true;
  const d = {x: (b.x-a.x)/len, y: (b.y-a.y)/len};
  const left=Math.min(a.x,b.x)-padding-EPS,right=Math.max(a.x,b.x)+padding+EPS;
  const top=Math.min(a.y,b.y)-padding-EPS,bottom=Math.max(a.y,b.y)+padding+EPS;
  return !map.walls.some(w => w.x<=right && w.y<=bottom && w.x+w.w>=left && w.y+w.h>=top && rayBox(a,d,w,len,padding));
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
  let next = grid.flows.get(end);
  if (!next) {
    next = new Int32Array(grid.cells.length).fill(-1);
    const queue=[end]; next[end]=end;
    for (let i=0;i<queue.length;i++) for (const id of grid.links[queue[i]]) {
      if (next[id] !== -1) continue;
      next[id]=queue[i];queue.push(id);
    }
    grid.flows.set(end,next);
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

export function moveTowards(round, map, tank, goal, amount) {
  const remaining = distance(tank,goal);
  if (remaining < .04) return;
  const angle = Math.atan2(goal.y-tank.y,goal.x-tank.x);
  const step = Math.min(amount, remaining);
  // Alternate the preferred passing side by slot; tanks cannot occupy the
  // same center. Arrivals at an already occupied destination stay nearby.
  const side = tank.slot%2 ? 1 : -1;
  for (const offset of [0,.48*side,-.48*side,.95*side,-.95*side,1.45*side,-1.45*side]) {
    const p={x:tank.x+Math.cos(angle+offset)*step,y:tank.y+Math.sin(angle+offset)*step};
    if (!canStand(map,p)) continue;
    if (round.cart && distance(p,round.cart)<BODY+map.cartBodyRadius) continue;
    if (round.tanks.some(other => other!==tank && other.hp>0 && distance(other,p)<2*BODY && distance(other,p)<distance(other,tank))) continue;
    tank.x=p.x;tank.y=p.y;tank.angle=angle+offset;
    return;
  }
}

// The cart yields if no valid displacement exists for an obstructing tank.
// Proposals are checked together before the cart or any tank changes position.
export function moveCart(round, map, next) {
  const required = BODY + map.cartBodyRadius + .01, moves = new Map();
  for (const tank of round.tanks) {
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
