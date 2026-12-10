export const POLAR_HZ = 60;
export const ACTIVATE_TICK = 120 * POLAR_HZ;
export const DEADLINE_TICK = 240 * POLAR_HZ;
export const TARGET_SCORE = 30;

export function eligibleForCircle(tank) {
  return tank.alive && tank.shieldTimer <= 0;
}

export function advancePolarObjective(tick, objective, capture, tanks) {
  if (tick < ACTIVATE_TICK) return;
  const alive = tanks.filter(tank => tank.alive);
  const inside = alive.filter(tank => eligibleForCircle(tank) &&
    Math.hypot(tank.x - objective.x, tank.y - objective.y) <= objective.radius);
  const owner = inside.length === 1 ? inside[0].id : null;
  for (let slot = 0; slot < capture.length; slot++) {
    if (owner !== slot) capture[slot] -= capture[slot] % POLAR_HZ;
  }
  // The activation instant has no elapsed occupation time.
  if (owner !== null && tick > ACTIVATE_TICK) capture[owner]++;
  if (owner !== null && capture[owner] >= TARGET_SCORE * POLAR_HZ) return 'capture';
  if (alive.length <= 1) return alive.length ? 'elimination' : 'mutual';
  if (tick === DEADLINE_TICK) return 'timeout';
}

export function polarStandings(tanks, capture) {
  const rows = tanks.map(tank => ({
    slot: tank.id, score: Math.floor(capture[tank.id] / POLAR_HZ),
    eliminatedTick: tank.eliminatedTick ?? null
  }));
  const key = row => row.eliminatedTick ?? DEADLINE_TICK + 1 + row.score;
  rows.sort((a,b) => key(b) - key(a) || a.slot - b.slot);
  return rows.map(row => {
    const rank = 1 + rows.filter(other => key(other) > key(row)).length;
    return {...row, rank, place: rank};
  });
}

export function resolvePolarTarget(tank, players, selector, capture, objective, tick) {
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
  const score = p => Math.floor(capture[p.id] / POLAR_HZ);
  enemies.sort((a,b) => (selector === 'leader' ? score(b) - score(a) : 0) ||
    dist(a) - dist(b) || a.id - b.id);
  return enemies[0] ?? null;
}
