// Headless arcade movement. Strategy selection and aiming stay independent of steering.
function evadeScore(path) {
  // A predicted contact outweighs cosmetic clearance. When all routes have a
  // contact, prefer the one that buys time over steering back and forth.
  const impact=Number.isFinite(path.firstImpact)?220+70*Math.max(0,.42-path.firstImpact):0;
  return -impact-path.threat*200-(path.hitsWall?35:0)-(path.hitsTank?20:0)
    +Math.min(path.minTimeClearance,50)+Math.min(path.travel,30)*.2;
}

function steerEvade(tank,memory,tick,requested,resume) {
  const previous=memory.evade;
  const action=requested ?? previous.action;
  const direction=action.evadeDirection;
  const observe=cmd=>direction==='safest'
    ?evaluateActionSafety(tank,cmd.move,cmd.turn,1.2,false)
    :evaluateDodgeReaction(tank,cmd.move,cmd.turn);
  const tracked=previous && previous.action.evadeDirection===direction &&
    previous.action.bulletIndex===action.bulletIndex ? previous : null;
  const finish=()=>{
    memory.evade=null;
    return {command:resume,event:{reason:'resume-safe',drive:resume.move,turn:resume.turn}};
  };
  if(!requested) {
    if(!gameState.bulletTrajectories.length)return finish();
    // Predict the *proposed* pursuit/hold, not just the stationary tank. Require
    // a short run of clear samples at the edge of a passing projectile.
    const path=observe(resume);
    previous.clearTicks=path.minTimeClearance>6 ? previous.clearTicks+1 : 0;
    if(previous.clearTicks>=3 || path.minTimeClearance>TANK_RADIUS)return finish();
  }
  const incoming=(direction==='left' || direction==='right') &&
    orderedBullets(tank,memory,tick)[action.bulletIndex??0];
  let command,why;
  if(incoming) {
    const angle=Math.atan2(incoming.vy,incoming.vx)+(direction==='left'?-1:1)*Math.PI/2;
    command=aimAt(tank,{x:tank.x+Math.cos(angle)*100,y:tank.y+Math.sin(angle)*100});
    why='specified-side';
  } else {
    const held=tracked?.command;
    let best=-Infinity;
    // Compare against holding the steering wheel as it is. Prefer a safe
    // continuing path on near ties, especially across forward/reverse.
    const heldPath=held && observe(held);
    for(const candidate of CANDIDATE_ACTIONS){
      const same=held && candidate.move===held.move && candidate.turn===held.turn;
      const path=same?heldPath:observe(candidate);
      let score=evadeScore(path);
      if(held && !(heldPath.hitsWall && !path.hitsWall) && !(heldPath.hitsTank && !path.hitsTank)){
        if(candidate.move===held.move)score+=12;
        if(same)score+=5;
      }
      if(score>best){command=candidate;best=score;}
    }
    why=heldPath?.hitsWall || heldPath?.hitsTank?'blocked':
      heldPath?.minTimeClearance<=0?'incoming-impact':'safer-path';
  }
  let reason;
  if(!previous)reason='start';
  else if(!tracked)reason='strategy-direction';
  else if(command.move!==tracked.command.move || Math.sign(command.turn)!==Math.sign(tracked.command.turn))reason=why;
  else if(!requested && previous.requested)reason='unsafe-to-resume';
  memory.evade={action,command,requested:Boolean(requested),clearTicks:requested?0:previous.clearTicks};
  return {command,event:reason?{reason,drive:command.move,turn:command.turn}:null};
}
