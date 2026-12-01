// Frozen settings of the pre-objective ranked game, including its replay sampling frequency.
const arenaSpec={
  LIMITS:{roundSeconds:90,replayHz:20},
  GAME_RULES:{mazeSize:'11x7',tankSpeed:105,bulletSpeed:175,fireCooldown:1.1,spawnShield:1.5,
    bulletLife:8,maxBullets:4,powerupInterval:6.5,maxRounds:3,allowSelfDamage:true}
};
function aimAt(tank, point, reverse = false) {
  const angle = Math.atan2(point.y - tank.y, point.x - tank.x);
  const error = normalizeAngle(angle - tank.angle);
  return {move: Math.abs(error) < 0.62 ? (reverse ? -1 : 1) : 0,
    turn: Math.max(-1, Math.min(1, error * 4))};
}

function navigateTo(tank, point) {
  const cell = pos => ({
    r: Math.max(0, Math.min(mazeDim.rows - 1, Math.floor(pos.y / mazeDim.cellSize))),
    c: Math.max(0, Math.min(mazeDim.cols - 1, Math.floor(pos.x / mazeDim.cellSize)))
  });
  const from = cell(tank), to = cell(point);
  const next = findNextCellBFS(from.r, from.c, to.r, to.c);
  if (!next) return aimAt(tank, point);
  return aimAt(tank, {x: (next.c + 0.5) * mazeDim.cellSize, y: (next.r + 0.5) * mazeDim.cellSize});
}

function rankedAction(tank, dt) {
  const enemy = gameState.tanks.find(other => other.alive && other !== tank);
  if (!enemy) return;
  const distance = point => Math.hypot(point.x - tank.x, point.y - tank.y);
  const item = gameState.powerups.reduce((best, point) => !best || distance(point) < distance(best) ? point : best, null);
  const stationary = gameState.bulletTrajectories.length ? evaluateDodgeReaction(tank, 0, 0) : null;
  const signals = {
    enemyDistancePx: Math.round(distance(enemy)), powerupDistancePx: item ? Math.round(distance(item)) : null,
    incomingImpactMs: stationary && Number.isFinite(stationary.firstImpact)
      ? Math.min(420, Math.round(stationary.firstImpact * 1000)) : null,
    shielded: tank.shieldTimer > 0, weapon: tank.gatlingLeft > 0 ? 'gatling' : tank.weapon ?? 'normal'
  };
  const strategy = rankedStrategies.get(tank.id);
  const choice = strategy.rules.find(rule => rule.when.every(({field, op, value}) => {
    const current = signals[field];
    if (current === null) return false;
    return op === 'eq' ? current === value : op === 'lte' ? current <= value : current >= value;
  }))?.do ?? strategy.fallback;
  let command = {move: 0, turn: aimAt(tank, enemy).turn};
  if (choice.move === 'pursue') command = navigateTo(tank, enemy);
  if (choice.move === 'retreat') command = aimAt(tank, enemy, true);
  if (choice.move === 'collect' && item) command = navigateTo(tank, item);
  if (choice.move === 'evade') {
    const base = {move: 0, turn: 0};
    const rate = action => {
      const value = evaluateDodgeReaction(tank, action.move, action.turn);
      return -value.threat * 200 - (value.hitsWall ? 35 : 0) -
        (value.hitsTank ? 20 : 0) + Math.min(value.minTimeClearance, 50) +
        Math.min(value.travel, 30) * 0.2;
    };
    command = base;
    let score = rate(base);
    for (const action of CANDIDATE_ACTIONS) {
      const candidate = rate(action);
      if (candidate > score) {
        command = action;
        score = candidate;
      }
    }
  }
  let fire = false;
  if (choice.shoot === 'safe' && tank.fireTimer <= 0 && tank.shieldTimer <= 0 && enemy.shieldTimer <= 0) {
    const pose = {id: tank.id, x: tank.x, y: tank.y, angle: tank.angle, weapon: tank.weapon};
    moveTank(pose, command.move, command.turn, dt);
    const muzzle = TANK_RADIUS + BULLET_RADIUS + 4.5;
    const ray = castRay(pose.x + Math.cos(pose.angle) * muzzle, pose.y + Math.sin(pose.angle) * muzzle,
      pose.angle, tank.weapon === 'laser' ? 1600 : 520, 1, tank.id);
    // For lasers, the actual shot continues beyond the first target.
    const laser = tank.weapon === 'laser' && activeRules.allowSelfDamage
      ? castRay(pose.x + Math.cos(pose.angle) * muzzle, pose.y + Math.sin(pose.angle) * muzzle, pose.angle, 1600, 1, tank.id, false)
      : null;
    const ownReflection = laser?.points.length > 2 && (() => {
      const [a, b] = laser.points.slice(1);
      const nearest = closestPointOnSegment(pose.x, pose.y, a.x, a.y, b.x, b.y);
      return Math.hypot(pose.x - nearest.x, pose.y - nearest.y) < TANK_RADIUS + 2;
    })();
    fire = ray.hitTank === enemy && !ray.hitSelf && !ownReflection && !wouldShotHitSelfSoon(pose);
  }
  applyTankControls(tank, command.move, command.turn, fire, dt);
}

let rankedStrategies;
updateTankAI = rankedAction;
queuePreviewHighlight = () => {};

function simulateRound(entries, seed, swap) {
  gameState = {roundNumber: 1, seasonStats: new Map(), playerTankId: null};
  gameState.gameplaySeed = (seed >>> 0) || 1;
  arenaRandom = gameplayRandom;
  pendingRules = {...arenaSpec.GAME_RULES};
  const ordered = swap ? [entries[1], entries[0]] : entries;
  const colors = [['#165f68', '#103f48'], ['#b5472b', '#772f22']];
  tankRoster = ordered.map(({slot}) => ({
    id: slot, name: String(slot), enabled: true, color: colors[slot][0], darkColor: colors[slot][1],
    preset: 'balanced', fireDesire: 55, dodgeWeight: 75, itemPriority: 55
  }));
  rankedStrategies = new Map(entries.map(({slot, strategy}) => [slot, strategy]));
  prepareRound();
  gameState.phase = 'playing';
  const frames = [];
  const snapshot = () => ({
    tick: gameState.physicsTickCount,
    tanks: gameState.tanks.map(t => [t.id, t.x, t.y, t.angle, t.alive, t.shieldTimer, t.weapon]),
    bullets: gameState.bullets.map(b => [b.x, b.y, b.radius, b.type]),
    powerups: gameState.powerups.map(p => [p.x, p.y, p.type]),
    lasers: gameState.lasers.map(l => l.points.map(p => [p.x, p.y]))
  });
  frames.push(snapshot());
  for (let tick = 1; tick <= arenaSpec.LIMITS.roundSeconds * 60; tick++) {
    stepPhysics(FIXED_DT);
    const done = gameState.phase !== 'playing';
    if (done || tick % (60 / arenaSpec.LIMITS.replayHz) === 0) frames.push(snapshot());
    if (done) break;
  }
  const survivors = gameState.tanks.filter(t => t.alive);
  return {
    winner: survivors.length === 1 ? survivors[0].id : null,
    durationTicks: gameState.physicsTickCount, width: mazeDim.virtualW, height: mazeDim.virtualH,
    walls: gameState.walls.map(w => [w.x1, w.y1, w.x2, w.y2]), frames
  };
}
