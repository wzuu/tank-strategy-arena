import {addReplayMotion} from './build-replay-motion.mjs';

// Compile against the same arcade collision and observation code without
// changing the ranked executable, fingerprint or historical matches.
export function buildPolarEngine(prelude, core, adapter, controller, mode) {
  function replace(source, before, after) {
    if (source.split(before).length !== 2) throw Error('Polar physics hook changed: ' + before);
    return source.replace(before, () => after);
  }
  core = replace(core, 'killTank(tank, b.ownerId);',
    'polarHit(tank, b.ownerId, b.type, b, [b.x,b.y,b.dodgeLeg+Number(reflected)]);');
  core = replace(core, 'tank.weapon = p.type;', 'if (!polarPickUp(tank,p)) continue;');
  core = replace(core, '< TANK_RADIUS + POWERUP_HALF)', '< TANK_RADIUS + POWERUP_HALF + polarPickupBonus(tank))');
  core = replace(core, 'if (tank.fireTimer > 0) tank.fireTimer -= dt;', '');
  core = replace(core, 'if (tank.shieldTimer > 0) tank.shieldTimer = Math.max(0, tank.shieldTimer - dt);', '');
  core = replace(core, '  gameState.physicsTickCount++;', '  gameState.physicsTickCount++;\n  beginPolarTick();');
  core = replace(core, 'for (let iter = 0; iter < 3; iter++) {\n    for (const w of gameState.walls)',
    'for (let iter = 0; iter < 3; iter++) {\n    for (const w of roundGrid.wallsByCell[roundGrid.tile(tank)])');
  // Reuse the identical projectile integration in the isolated shot forecast.
  const start = core.indexOf('  for (let i = gameState.bullets.length - 1;');
  const end = core.indexOf('  finishDodgePasses(dodgeObservers);',start);
  if (start < 0 || end < 0) throw Error('Missing projectile integration');
  const ballistics = replace(core.slice(start,end),
    'for (const w of gameState.walls)', 'for (const w of roundGrid.wallsByCell[roundGrid.tile(b)])');
  // Advance the fractional final step before expiring a range-limited shot.
  const integrate = replace(ballistics,'b.life -= dt;\n    b.age += dt;\n    if (b.life <= 0)',
    'const travelTime=Math.min(dt,b.life);\n    b.life -= travelTime;\n    b.age += travelTime;\n    if (travelTime <= 0)')
    .replace('const subDt = dt / subSteps;', 'const subDt = travelTime / subSteps;')
    .replace('if (destroyed) gameState.bullets.splice(i, 1);', 'if (destroyed || b.life <= 0) gameState.bullets.splice(i, 1);');
  const sampled = replace(integrate, 'if (!destroyed) observeDodgePasses',
    'if(gameState.preview)gameState.preview.last=[b.x,b.y,b.dodgeLeg+Number(reflected)];\n      else if(!destroyed)dodgeCapture.sample(b,gameState.tanks,clock(),reflected);\n      if (!destroyed) observeDodgePasses');
  core = core.slice(0,start) + '  dodgeCapture.advance(gameState.tanks,clock(),dt);\n  advancePolarProjectiles(dt,dodgeObservers);\n' + core.slice(end);
  const ending = core.indexOf('  // 7) 胜负判定');
  const next = core.indexOf('function updateMissileGuidance(', ending);
  if (ending < 0 || next < 0) throw Error('Missing arcade physics end');
  core = core.slice(0,ending) + '}\n\n' + core.slice(next);
  core = core.replaceAll('Math.min(1.3, 0.65 + (activeRules.tankSpeed / 105) * 0.35)', '1');
  const cut = adapter.indexOf('function rankedAction(');
  if (cut < 0) throw Error('Missing arcade controller boundary');
  let shared = replace(adapter.slice(0,cut), 'activeRules.tankSpeed*0.72','BASE.reverse');
  // A charged normal shot has two paths from a common muzzle. Keep ranked
  // observations untouched and use the same target bearing for the manual
  // preview, strategy conditions and actual polar turret.
  shared=replace(shared,"  const ray=castRay(x,y,angle,reach,1,tank.id);",
    "  if(polarVolley(tank))return inspectPolarVolley(tank,enemy,angle,reach);\n  const ray=castRay(x,y,angle,reach,1,tank.id);");
  shared=replace(shared,'if(look.lookTick===undefined || tick-look.lookTick>=12) {',
    'if(look.lookTick===undefined || tick-look.lookTick>=12 || look.volley!==polarVolley(tank)) {\n    look.volley=polarVolley(tank);');
  shared=replace(shared,'inspectGameShot(tank,enemy,aim)', 'inspectGameShot(tank,enemy,polarEnemyAim(tank,enemy))');
  shared=replace(shared,"if(aim==='enemy')facing=bearing(tank,enemy);","if(aim==='enemy')facing=polarEnemyAim(tank,enemy);");
  // The polar controller uses the shared combat observations without the ranked objective.
  const areaStart=shared.indexOf('    objectiveActive:active,');
  const areaEnd=shared.indexOf('\n  });',areaStart);
  if(areaStart<0 || areaEnd<0)throw Error('Missing ranked objective observations');
  shared=shared.slice(0,areaStart)+shared.slice(areaEnd);
  shared=replace(shared,'const active=tick>=objective.activationTick;','');
  shared=replace(shared,'const within=p=>Math.hypot(p.x-objective.x,p.y-objective.y)<=objective.radius;','');
  shared=replace(shared,'const inside=gameState.tanks.filter(p=>p.alive && within(p));','');
  return addReplayMotion(prelude + core + '\n' + shared + '\nfunction advancePolarProjectiles(dt,dodgeObservers=[]) {\n' +
    sampled + '}\n' + controller + '\n' + mode,true);
}
