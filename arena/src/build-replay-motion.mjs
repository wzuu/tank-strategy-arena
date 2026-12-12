// Decorate only the spectator stream after the gameplay fingerprint is fixed.
// Keep the stable id assigned by physics. No predicted paths or private state.
// Each record starts [physics tick, projectile id, x, y]. The tail is
// [radius, type, owner] at birth, [fraction of tick] at contact, [] at removal.
export function addReplayMotion(engine,polar=false){
  function hook(marker,code){
    if(engine.split(marker).length!==2)throw Error('Replay motion hook drifted: '+marker);
    engine=engine.replace(marker,()=>code);
  }
  const begin=polar?'const frames=[snapshotPolar()];':'const frames=[snapshot()];';
  // Older ranked versions pin the complete trace, including tuple lengths.
  // The pre-evade runner must also keep its original replay shape on retries.
  hook(begin,(polar?'replayShots=[];':'replayShots=stableEvade?[]:null;')+'\n  '+begin);
  hook('b.dodgeLeg = 0;',`b.dodgeLeg = 0;
      if(!gameState.preview) replayShots?.push([...shotPoint(b),b.radius,b.type,b.ownerId]);`);
  hook('if (reflected) b.dodgeLeg++;',`if(reflected && !gameState.preview)
        replayShots?.push([...shotPoint(b),(s+1)*subDt/FIXED_DT]);
      if (reflected) b.dodgeLeg++;`);
  hook('gameState.bullets.splice(i, 1);\n      continue;',`if(!gameState.preview) replayShots?.push(shotPoint(b));
      gameState.bullets.splice(i, 1);
      continue;`);
  const expired=polar?'destroyed || b.life <= 0':'destroyed';
  hook('if ('+expired+') gameState.bullets.splice(i, 1);',`if (${expired}) {
      if(!gameState.preview) replayShots?.push(shotPoint(b));
      gameState.bullets.splice(i, 1);
    }`);
  const position=polar?'coord(b.y)':'b.y';
  hook(position+',b.radius,b.type,b.ownerId])',position+',b.radius,b.type,b.ownerId,...(replayShots?[b.dodgeId]:[])])');
  if(polar)hook('starts,walls},frames,events:', 'starts,walls},frames,shotChanges:replayShots,events:');
  else hook(']),frames};',']),frames,...(replayShots?{shotChanges:replayShots}:{})};');
  return engine+`
let replayShots=[];
function shotPoint(b) {
  return [gameState.physicsTickCount,b.dodgeId,Math.round(b.x*1000)/1000,Math.round(b.y*1000)/1000];
}
`;
}
