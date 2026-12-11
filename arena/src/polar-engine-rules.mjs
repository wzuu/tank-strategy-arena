import {compareSurvival} from '../public/polar-rules.mjs';

export const POLAR_HZ = 60;
export const DEADLINE_TICK = 240 * POLAR_HZ;

export function polarOutcome(tick,tanks) {
  const remaining=tanks.filter(tank=>tank.lives>0).length;
  if(remaining<=1)return remaining?'elimination':'mutual';
  if(tick>=DEADLINE_TICK)return 'timeout';
}

export function polarStandings(tanks) {
  const rows=tanks.map(t=>({slot:t.id,kills:t.kills??0,lives:t.lives,hp:t.hp,eliminatedTick:t.eliminatedTick}));
  rows.sort((a,b)=>compareSurvival(a,b)||a.slot-b.slot);
  return rows.map(row=>{
    const place=1+rows.filter(other=>compareSurvival(other,row)<0).length;
    return {...row,place,rank:place};
  });
}

export function resolvePolarTarget(tank, players, selector) {
  if (/^other[1-5]$/.test(selector)) {
    const other = players.find(p => p.id === (tank.id + Number(selector.slice(5))) % 6);
    return other?.alive ? other : null;
  }
  const enemies = players.filter(other => other.id !== tank.id && other.alive);
  const dist = p => (p.x - tank.x) ** 2 + (p.y - tank.y) ** 2;
  enemies.sort((a,b) => (selector === 'leader' ? b.lives-a.lives || b.hp-a.hp : 0) ||
    dist(a) - dist(b) || a.id - b.id);
  return enemies[0] ?? null;
}
