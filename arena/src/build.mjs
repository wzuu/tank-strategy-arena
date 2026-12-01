import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import Ajv2020 from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';
import {addReplayEventCapture} from './build-replay-events.mjs';
import {GAME_RULES,LIMITS,SCHEMA,RULE_VERSION} from './strategy-spec.mjs';

const root = new URL('../public/', import.meta.url);
const assets = new URL('generated/', root);
let core = await readFile(new URL('./engine-source.js', import.meta.url), 'utf8');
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
const readSource=name=>readFile(new URL(name,import.meta.url),'utf8');
const adapter=(await Promise.all(['./arena-grid.js','./arena-decisions.js','./engine-adapter.js'].map(readSource))).join('\n');
const legacy=await readSource('./engine-v1.js');
const spec = await readFile(new URL('./strategy-spec.mjs', import.meta.url), 'utf8');
const globals="const window = globalThis;\nlet arenaRandom = Math.random;\n";
const prelude="import * as arenaSpec from './strategy-spec.mjs';\n"+globals;
const frozenCore=globals+core+'\n';
editFunction('evaluateActionSafety','evaluateDodgeReaction',text=>text
  .replace('let firstImpact = Infinity;', 'let firstImpact = Infinity;\n  let enemyThreat = false;')
  .replace('if (dTime < DODGE_SAFE_R) {','if (dTime < DODGE_SAFE_R) {\n            if (traj.ownerId !== tank.id) enemyThreat = true;')
  .replace('tti, firstImpact,','tti, firstImpact, enemyThreat,'));
const engine=prelude+core+'\n'+adapter+'\nexport {simulateRound,createArenaGrid,advanceObjective,selectAction};\n';
// Match formats and visual effects have their own metadata. Keep the existing v2
// season when its game physics and strategy rules are byte-for-byte identical.
const physicsHash=createHash('sha256').update(engine.replaceAll('\r\n','\n')).update(JSON.stringify([GAME_RULES,LIMITS,SCHEMA])).digest('hex');
const version=physicsHash==='7e519880edadd062f982e6e75841cef35c57bb60b422cdc13ea8ba2bf9118886'
  ? '63f038a4ce248490caaab827' : physicsHash.slice(0,24);
const ajv = new Ajv2020({strict: true, allErrors: false, ownProperties: true, code: {source: true, esm: true}});
const validator = standaloneCode(ajv, ajv.compile(SCHEMA));
if (/\brequire\(/.test(validator)) throw new Error('Browser validator contains an external dependency');
await mkdir(assets, {recursive: true});
await Promise.all([
  writeFile(new URL('engine.mjs', assets), addReplayEventCapture(engine,await readSource('./replay-event-capture.js'))),
  writeFile(new URL('engine-v1.mjs', assets), frozenCore+legacy+'\nexport {simulateRound};\n'),
  writeFile(new URL('strategy-spec.mjs', assets), spec),
  writeFile(new URL('validate.mjs', assets), validator),
  writeFile(new URL('release.mjs', assets), `export const ENGINE_VERSION = '${version}';\nexport const SEASON = '${RULE_VERSION}-${version}';\nexport const PREVIOUS_ENGINE_VERSIONS=['925de089f6823ef19240a78b','a62cbeabeaf8531119f99d4e'];\n`)
]);
