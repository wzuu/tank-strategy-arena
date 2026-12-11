export const POLAR_HZ = 60;
export const ACTIVATE_TICK = 120 * POLAR_HZ;
export const DEADLINE_TICK = 240 * POLAR_HZ;


export function eligibleForCircle(tank) {
  return tank.alive && tank.shieldTimer <= 0;
}

export function polarOutcome(tick,tanks) {
  const remaining=tanks.filter(tank=>tank.lives>0).length;
  if(remaining<=1)return remaining?'elimination':'mutual';
  if(tick>=DEADLINE_TICK)return 'timeout';
}

export function polarStandings(tanks) {
  const rows=tanks.map(t=>({slot:t.id,lives:t.lives,hp:t.hp,eliminatedTick:t.eliminatedTick}));
  const compare=(a,b)=>b.lives-a.lives || b.hp-a.hp || (b.eliminatedTick??0)-(a.eliminatedTick??0);
  rows.sort((a,b)=>compare(a,b)||a.slot-b.slot);
  return rows.map(row=>{
    const place=1+rows.filter(other=>compare(other,row)<0).length;
    return {...row,place,rank:place};
  });
}

export function resolvePolarTarget(tank, players, selector, objective, tick) {
  if (/^other[1-5]$/.test(selector)) {
    const other = players.find(p => p.id === (tank.id + Number(selector.slice(5))) % 6);
    return other?.alive ? other : null;
  }
  let enemies = players.filter(other => other.id !== tank.id && other.alive);
  if (selector === 'occupier') {
    if (tick < ACTIVATE_TICK) return null;
    const occupants = players.filter(p => eligibleForCircle(p) &&
      Math.hypot(p.x - objective.x,p.y - objective.y) <= objective.radius);
    return occupants.length === 1 && occupants[0] !== tank ? occupants[0] : null;
  }
  const dist = p => (p.x - tank.x) ** 2 + (p.y - tank.y) ** 2;
  enemies.sort((a,b) => (selector === 'leader' ? b.lives-a.lives || b.hp-a.hp : 0) ||
    dist(a) - dist(b) || a.id - b.id);
  return enemies[0] ?? null;
}
