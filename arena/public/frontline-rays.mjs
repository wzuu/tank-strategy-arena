const EPS = 1e-6;

// Sweep a point against a box using distances along a normalized direction.
export function rayBox(p, d, b, limit, padding = 0) {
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
