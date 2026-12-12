import {addReplayMotion} from './build-replay-motion.mjs';

// Attach the observer after the gameplay hash is computed. Recording presentation events
// must not invalidate queued simulations, start a season or change any gameplay state.
export function addReplayEventCapture(engine,source) {
  function replace(before,after) {
    if(engine.split(before).length!==2) throw new Error('Replay observer hook drifted: '+before);
    engine=engine.replace(before,()=>after);
  }
  replace('function simulateRound(entries,seed,swap,{stableEvade=true,previousV2=false,previousMap=false,connectedStreetMap=false,legacyCapture=false,legacyScoring=false}={}) {',
    `let replayObserver,trainingReports,fullTrace;
function simulateRound(entries,seed,swap,{stableEvade=true,previousV2=false,previousMap=false,connectedStreetMap=false,legacyCapture=false,legacyScoring=false,reviewSlots=[],fullTrace:trace=false}={}) {
  fullTrace=trace;
  trainingReports=entries.map(({slot,strategy})=>reviewSlots.includes(slot)?{hits:strategy.rules.map(()=>0),blocked:strategy.rules.map(()=>0),fallbackTicks:0,runs:[],risks:[],...(trace?{inputs:[]}:{})}:null);
  replayObserver=createReplayEventCapture(moveTank,TANK_RADIUS);`);
  replace('  const enemy=target(action.moveTarget)',`  if(trainingReports[tank.id])observeTrainingDecision(trainingReports[tank.id],tank,memory,tick,signals,stationary,available,target,cached,rule,reason,fullTrace);
  const enemy=target(action.moveTarget)`);
  replace('if(result || tick%(60/arenaSpec.LIMITS.replayHz)===0)', 'if(fullTrace || result || tick%(60/arenaSpec.LIMITS.replayHz)===0)');
  replace('  moveTank(tank,command.move,command.turn,dt);',
     `  if(fullTrace && gameState.stableEvade && trainingReports[tank.id] && (memory.evade || steering)){
    trainingReports[tank.id].inputs.at(-1).steering=steering ?? {drive:command.move,turn:command.turn};
  }
  replayObserver.movement(tank,command.move,command.turn,tick,gameState.bullets);
  moveTank(tank,command.move,command.turn,dt);`);
  replace('  const dodgeObservers = prepareDodgeObservers(dt);',
    '  const dodgeObservers = prepareDodgeObservers(dt);\n  replayObserver.advance(gameState.tanks,gameState.physicsTickCount,dt);');
  replace('if (!destroyed) observeDodgePasses(dodgeObservers, b, reflected);',
    'if (!destroyed) { observeDodgePasses(dodgeObservers,b,reflected); replayObserver.sample(b,gameState.tanks,gameState.physicsTickCount,reflected); }');
  replace('  finishDodgePasses(dodgeObservers);','  finishDodgePasses(dodgeObservers);\n  replayObserver.finish(gameState.tanks);');
  replace("killTank(target, tank.id, '激光');",
    "replayObserver.kill(target,tank.id,'laser',i>0,gameState.physicsTickCount,tank,gameState.walls,trainingReports.some(Boolean)?trainingCover:undefined);\n          killTank(target,tank.id,'激光');");
  replace('killTank(tank, b.ownerId);',
    'replayObserver.kill(tank,b.ownerId,b.type,b.dodgeLeg>0 || reflected,gameState.physicsTickCount,gameState.tanks.find(t=>t.id===b.ownerId),gameState.walls,trainingReports.some(Boolean)?trainingCover:undefined);\n          killTank(tank,b.ownerId);');
  replace('function fireTankWeapon(tank) {',`function fireTankWeapon(tank) {
    const weapon=tank.weapon ?? 'normal',fired=fireObservedWeapon(tank);
    if (fired && weapon!=='gatling') replayObserver.sound(gameState.physicsTickCount,'fire',weapon);
    return fired;
  }
  function fireObservedWeapon(tank) {`);
  replace('tank.gatlingLeft--;',"tank.gatlingLeft--; replayObserver.sound(gameState.physicsTickCount,'fire','gatling');");
  replace('tank.itemsPicked += 1;', "tank.itemsPicked += 1; replayObserver.sound(gameState.physicsTickCount,'pickup',p.type);");
  engine=addReplayMotion(engine);
  replace('if (reflected) b.dodgeLeg++;',
    "if (reflected) { b.dodgeLeg++; replayObserver.sound(gameState.physicsTickCount,'bounce'); }");
  replace('return {...result,objective:roundGrid.objective,','return {...result,...(trainingReports.some(Boolean)?{trainingReports,evidence:replayObserver.evidence()}:{}),events:replayObserver.events(),sounds:replayObserver.sounds,objective:roundGrid.objective,');
  return engine+'\n'+source.replace('export function createReplayEventCapture','function createReplayEventCapture');
}
