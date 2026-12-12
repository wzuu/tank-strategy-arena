import {WORLD_FIELDS,usesWorldState} from './strategy-spec.mjs';
import {createCanvas} from '@napi-rs/canvas';
import {paintPolarPreview} from '../public/polar-replay.mjs';
import {shopSkins} from '../public/skins.mjs';
import {createHash} from 'node:crypto';
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import Ajv2020 from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';
import {buildPolarEngine} from './polar-engine-build.mjs';
import {buildShotPreview} from './build-shot-preview.mjs';
import {compatiblePolarSchema} from './polar-strategy.mjs';
import {addDuelReplayEvents} from './duel-replay-v2.mjs';
import {addReplayEventCapture} from './build-replay-events.mjs';
import {GAME_RULES,LIMITS,SCHEMA,RULE_VERSION} from './strategy-spec.mjs';

const root = new URL('../public/', import.meta.url);
const assets = new URL('generated/', root);
const readSource=async name=>(await readFile(new URL(name,import.meta.url),'utf8')).replaceAll('\r\n','\n');
let core=await readSource('./engine-source.js');
// Pin every hook, even where two substitutions share a function.
function replaceCore(before,after,count=1){
  if(core.split(before).length!==count+1)throw Error('Unexpected engine hook count: '+before);
  core=core.replaceAll(before,()=>after);
}
function editFunction(name, next, edit) {
  const start = core.indexOf('function ' + name + '(');
  const end = core.indexOf('function ' + next + '(', start + 1);
  if (start < 0 || end < 0) throw new Error('Missing engine function ' + name);
  const previous = core.slice(start, end);
  const updated = edit(previous);
  if (previous === updated) throw new Error('Headless compatibility patch no longer matches ' + name);
  core = core.slice(0, start) + updated + core.slice(end);
}
editFunction('generateMaze', 'pickSpreadSpawnCells', text => text.replaceAll('Math.random()', 'arenaRandom()')
  .replace('  resizeCanvas();', '  if (!isDodgePreview) resizeCanvas();'));
editFunction('pickSpreadSpawnCells', 'findNextCellBFS', text => text.replaceAll('Math.random()', 'arenaRandom()'));
editFunction('prepareRound', 'beginBattle', text => text.replaceAll('Math.random()', 'arenaRandom()')
  .replace("  document.getElementById('waitingRoster')", "  if (isDodgePreview) { resolveAllTankCollisions(); return; }\n  document.getElementById('waitingRoster')"));
editFunction('evaluateActionSafety', 'evaluateDodgeReaction', text => text
  .replace('  let tti = Infinity;', '  let tti = Infinity;\n  let firstImpact = Infinity;')
  .replace('          if (dTime < minTimeClearance)', '          if (dTime <= 0) firstImpact = Math.min(firstImpact, tFuture);\n          if (dTime < minTimeClearance)')
  .replace('wallMargin, tti,', 'wallMargin, tti, firstImpact,'));
editFunction('spawnPowerup', 'updateTankAI', text => text.replace('rot: (Math.random()', 'rot: (arenaRandom()'));

const adapter=(await Promise.all(['./arena-map.js','./arena-grid.js','./arena-decisions.js','./arena-evade.js','./game-state-fields.js','./engine-adapter.js'].map(readSource))).join('\n');
const legacy=await readSource('./engine-v1.js');
const spec=await readSource('./strategy-spec.mjs');
const globals="const window = globalThis;\nlet arenaRandom = Math.random;\n";
const prelude="import * as arenaSpec from './strategy-spec.mjs';\n"+globals;
const frozenCore=globals+core+'\n';
editFunction('evaluateActionSafety','evaluateDodgeReaction',text=>text
  .replace('let firstImpact = Infinity;', 'let firstImpact = Infinity;\n  let enemyThreat = false;')
  .replace('if (dTime < DODGE_SAFE_R) {','if (dTime < DODGE_SAFE_R) {\n            if (traj.ownerId !== tank.id) enemyThreat = true;')
  .replace('tti, firstImpact,','tti, firstImpact, enemyThreat,'));
// Only extend the current engine. engine-v1 retains its original movement and items.
const rotation='Math.min(1.3, 0.65 + (activeRules.tankSpeed / 105) * 0.35)';
const speed='moveCmd > 0 ? activeRules.tankSpeed : activeRules.tankSpeed * 0.72';
replaceCore(rotation,'('+rotation+') * ((tank.mobility?.turn ?? 100) / 100)',2);
replaceCore(speed,'tankTravelSpeed(tank,moveCmd)',2);
replaceCore('const vx = Math.cos(tank.angle) * activeRules.tankSpeed;', 'const vx = Math.cos(tank.angle) * tankTravelSpeed(tank,1);');
replaceCore('const vy = Math.sin(tank.angle) * activeRules.tankSpeed;', 'const vy = Math.sin(tank.angle) * tankTravelSpeed(tank,1);');
replaceCore('      x: px, y: py, r, c, type,','      x: px, y: py, r, c, type,\n      expiresAt: gameState.powerupExpiry ? gameState.physicsTickCount + arenaSpec.GAME_RULES.powerupLifeSeconds * 60 : null,');
replaceCore('    gameState.powerupSpawnTimer -= dt;',
    '    if (gameState.powerupExpiry) gameState.powerups = gameState.powerups.filter(item => item.expiresAt > gameState.physicsTickCount);\n    gameState.powerupSpawnTimer -= dt;');
// Archived duels and trial comparisons keep their original map, perception and observer.
const duelSpec={GAME_RULES:{mazeSize:'11x7',tankSpeed:105,bulletSpeed:175,fireCooldown:1.1,spawnShield:1.5,
  bulletLife:8,maxBullets:4,powerupInterval:6.5,powerupLifeSeconds:10,maxRounds:3,allowSelfDamage:true},
  LIMITS:{roundSeconds:90,replayHz:20}};
const duelEngine='const arenaSpec='+JSON.stringify(duelSpec)+';\n'+globals+core+'\n'+await readSource('./engine-duel-v2.js')+'\nexport {simulateRound};\n';
editFunction('pickSpreadSpawnCells','findNextCellBFS',text=>text.replace('all.push({ r, c });','if (gameState.grid[r][c].walkable) all.push({r,c});'));
editFunction('spawnPowerup','updateTankAI',text=>text.replace('order.push({ r, c });','if (gameState.grid[r][c].walkable) order.push({r,c});'));
// A three-way homing pickup keeps the target selected at launch. It continues
// along its current direction after that sprite is eliminated.
replaceCore("      type: 'missile',","      type: 'missile', targetSlot:gameState.tanks.length===3?tank.aimTargetSlot:null,");
replaceCore('if (t.id === m.ownerId && m.age < 0.7)', 'if (m.targetSlot!=null && t.id!==m.targetSlot) continue;\n    if (t.id === m.ownerId && m.age < 0.7)');
replaceCore('gameState.lasers.push({ points: res.points','gameState.lasers.push({ownerId:tank.id, points: res.points');
const engine=prelude+core+'\n'+adapter+'\nexport {simulateRound,createArenaGrid,advanceObjective,selectAction,createStreetMap,roundPlaces,resolveTarget};\n';
// The rule count cap only governs submission. Retain the original fingerprint
// input for that field so in-flight matches and trials keep their engine version.
const fingerprintLimits={...LIMITS,rules:24};
const fingerprintSchema=structuredClone(SCHEMA);
for (const branch of [fingerprintSchema.then,fingerprintSchema.else])
  branch.properties.rules.maxItems=fingerprintLimits.rules;
const preview=buildShotPreview(core);
// usesWorldState lives outside the generated core. Preserve the published
// fingerprint for its original definition and include future behavior changes.
const worldHash=createHash('sha256').update(JSON.stringify([
  Object.keys(WORLD_FIELDS).sort(),String(usesWorldState).replaceAll('\r\n','\n')
])).digest('hex');
const behavior=worldHash==='a0db61e5a1d7110e30275712a7e30929308cfc8beab67e31fe457dd6edecd706'?'':worldHash;
const physicsHash=createHash('sha256').update(engine.replaceAll('\r\n','\n')).update(preview).update(JSON.stringify([GAME_RULES,fingerprintLimits,fingerprintSchema])).update(behavior).digest('hex');
const version=physicsHash==='7e519880edadd062f982e6e75841cef35c57bb60b422cdc13ea8ba2bf9118886'
  ? '63f038a4ce248490caaab827' : physicsHash.slice(0,24);
// Apply only to the executable, after fingerprinting. A segment beyond the
// collision radius AND the best clearance so far cannot affect either result.
// Keep a unit of slack and recheck the current position after every push.
function cullDistantWalls(source,polar=false){
  function guard(x,y,radius){
    const loop='    for (const w of gameState.walls) {';
    const closest=`      const cp = closestPointOnSegment(${x}, ${y}, w.x1, w.y1, w.x2, w.y2);`;
    const anchor=loop+'\n'+closest;
    if(source.split(anchor).length!==2)throw Error('Wall collision hook changed: '+closest);
    source=source.replace(anchor,`${loop}
      const near = ${radius} + 1;
      if ((${x}+near < w.x1 && ${x}+near < w.x2) || (${x}-near > w.x1 && ${x}-near > w.x2) ||
          (${y}+near < w.y1 && ${y}+near < w.y2) || (${y}-near > w.y1 && ${y}-near > w.y2)) continue;
${closest}`);
  }
  // Polar already uses a per-tile index for physical tank collisions.
  if(!polar)guard('tank.x','tank.y','minDist');
  guard('px','py','minWallDist + Math.max(0, wallMargin)');
  return source;
}
const ajv = new Ajv2020({strict: true, allErrors: false, ownProperties: true, code: {source: true, esm: true}});
const validator = standaloneCode(ajv, ajv.compile(SCHEMA));
const polarDeclaration=structuredClone(compatiblePolarSchema);
delete polarDeclaration.properties.mobility.enum;
const polarValidator=standaloneCode(ajv,ajv.compile(polarDeclaration));
if (/\brequire\(/.test(polarValidator)) throw new Error('Polar validator contains an external dependency');
if (/\brequire\(/.test(validator)) throw new Error('Browser validator contains an external dependency');
await mkdir(assets, {recursive: true});
for(const {id} of shopSkins){
  const canvas=createCanvas(400,180);
  canvas.getContext('2d').scale(2,2);
  paintPolarPreview(canvas,id);
  await writeFile(new URL('art-'+id+'.webp',assets),await canvas.encode('webp',92));
}
await Promise.all([
  build({
    entryPoints:[fileURLToPath(new URL('./mobile-login.mjs',import.meta.url))],
    outfile:fileURLToPath(new URL('mobile-login.mjs',assets)),
    bundle:true,format:'esm',minify:true,define:{'process.env.NODE_ENV':'"production"'}
  }),
  build({
    entryPoints:[fileURLToPath(new URL('./mobile-controls.mjs',import.meta.url))],
    outfile:fileURLToPath(new URL('mobile-controls.mjs',assets)),
    bundle:true,format:'esm',minify:true,define:{'process.env.NODE_ENV':'"production"'}
  }),
  copyFile(fileURLToPath(import.meta.resolve('glisse/styles.css')),new URL('glisse.css',assets)),
  writeFile(new URL('polar-engine.mjs',assets),buildPolarEngine(prelude,cullDistantWalls(core,true),adapter,
    await readSource('./polar-engine-controller.js'),await readSource('./polar-engine-round.js')+'\n'+await readSource('./polar-engine-talents.js')+'\n'+await readSource('./polar-engine-preview.js'))),
  writeFile(new URL('engine.mjs', assets), addReplayEventCapture(cullDistantWalls(engine),await readSource('./training-observer.js')+'\n'+await readSource('./replay-event-capture.js'))+'\n'+preview),
  writeFile(new URL('engine-duel-v2.mjs',assets),addDuelReplayEvents(duelEngine)),
  writeFile(new URL('engine-v1.mjs', assets), frozenCore+legacy+'\nexport {simulateRound};\n'),
  writeFile(new URL('strategy-spec.mjs', assets), spec),
  writeFile(new URL('validate-schema.mjs', assets), validator),
  writeFile(new URL('validate-polar-schema.mjs', assets), polarValidator),
  writeFile(new URL('validate-polar.mjs', assets), `import schema from './validate-polar-schema.mjs';
export default function validate(data){
  const valid=schema(data);
  validate.errors=schema.errors;
  if(!valid)return false;
  const m=data.mobility;
  if(m && m.forward+m.reverse+m.turn!==300){
    validate.errors=[{instancePath:'/mobility',keyword:'mobilityTotal',params:{}}];
    return false;
  }
  return true;
}`),
  writeFile(new URL('validate.mjs', assets), `import validateSchema from './validate-schema.mjs';
import {MOBILITY_POINTS} from './strategy-spec.mjs';
export function validate(data) {
  const valid=validateSchema(data);
  validate.errors=validateSchema.errors;
  if (!valid) return false;
  const mobility=data.mobility;
  if (mobility && mobility.forward+mobility.reverse+mobility.turn!==MOBILITY_POINTS.total) {
    validate.errors=[{instancePath:'/mobility',keyword:'mobilityTotal',params:{}}];
    return false;
  }
  return true;
}
export default validate;
`),
  writeFile(new URL('release.mjs', assets), `export const ENGINE_VERSION = '${version}';\nexport const SEASON = '${RULE_VERSION}-${version}';\nexport const PRE_WORLD_ENGINE='f008c0802ba38441691acdfb';\nexport const PRE_EVADE_ENGINE='a1981793c5e740114019dca8';\nexport const podiumEngine=id=>id===ENGINE_VERSION || id===PRE_EVADE_ENGINE || id===PRE_WORLD_ENGINE;\nexport const LAST_NET_ENGINE='d9d1cee042036c62bff59717';\nexport const PRE_HONOR_ENGINE_VERSION='68068ee5c24bbccdb4561c54';\nexport const CONNECTED_STREET_ENGINE_VERSION='f6d720e9e47f1d8488a1db6a';\nexport const PREVIOUS_TRIO_ENGINE_VERSION='37c573edd9fc850102d542e4';\nexport const PREVIOUS_DUEL_ENGINE_VERSION='82d26eee2b3a8aad874f550b';\nexport const PREVIOUS_V2_ENGINE_VERSION='63f038a4ce248490caaab827';\nexport const PREVIOUS_ENGINE_VERSIONS=['925de089f6823ef19240a78b','a62cbeabeaf8531119f99d4e'];\n`)
]);
