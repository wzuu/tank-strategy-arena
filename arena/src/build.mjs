import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import Ajv2020 from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';
import {SCHEMA, RULE_VERSION} from './strategy-spec.mjs';

const root = new URL('../public/', import.meta.url);
const assets = new URL('generated/', root);
const offline = await readFile(new URL('../../tank-trouble-2.html', import.meta.url), 'utf8');
const inline = offline.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
const marker = inline?.lastIndexOf('if (isDodgePreview) {\n  installDodgePreviewWorker();');
if (!marker || marker < 0) throw new Error('Offline engine entry not found');
let core = inline.slice(0, marker);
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
const adapter = await readFile(new URL('./engine-adapter.js', import.meta.url), 'utf8');
const spec = await readFile(new URL('./strategy-spec.mjs', import.meta.url), 'utf8');
const engine = "import * as arenaSpec from './strategy-spec.mjs';\nconst window = globalThis;\nlet arenaRandom = Math.random;\n" + core + '\n' + adapter + '\nexport {simulateRound};\n';
const tournament = await readFile(new URL('./run-match.mjs', import.meta.url));
const version = createHash('sha256').update(engine).update(spec).update(tournament).digest('hex').slice(0, 24);
const ajv = new Ajv2020({strict: true, allErrors: false, ownProperties: true, code: {source: true, esm: true}});
const validator = standaloneCode(ajv, ajv.compile(SCHEMA));
if (/\brequire\(/.test(validator)) throw new Error('Browser validator contains an external dependency');
await mkdir(assets, {recursive: true});
await Promise.all([
  writeFile(new URL('engine.mjs', assets), engine),
  writeFile(new URL('strategy-spec.mjs', assets), spec),
  writeFile(new URL('validate.mjs', assets), validator),
  writeFile(new URL('release.mjs', assets), `export const ENGINE_VERSION = '${version}';\nexport const SEASON = '${RULE_VERSION}-${version}';\n`)
]);
