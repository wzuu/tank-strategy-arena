function trainingCover(victim,attacker){
  if(!attacker || victim===attacker)return null;
  const {cover,from}=mazeContext(victim,attacker,{});
  return cover!==null && roundGrid.distance[from][cover]<=1;
}
// Runs only for requested participant slots. Never write diagnostic lookups to game memory.
function observeTrainingDecision(report,tank,memory,tick,signals,stationary,available,target,cached,rule,reason,full){
  const inspected=[];
  const signalsFor=selector=>{
    const other=target(selector);
    if(!other)return null;
    if(cached[other.id])return cached[other.id].signals;
    return inspected[other.id]??=gameSignals(tank,other,{...memory},tick,stationary,{...memory.looks[other.id]}).signals;
  };
  const hits=report.hits,blocked=report.blocked,matching=[];
  for(let i=0;i<hits.length;i++){
    if(evaluateStrategy({rules:[memory.strategy.rules[i]]},signals,signalsFor,available)===0)matching.push(i);
  }
  if(rule>=0)hits[rule]++;else report.fallbackTicks++;
  const shadowed=matching.slice(1).filter(i=>i!==rule);
  for(const i of shadowed)blocked[i]++;
  const last=report.runs.at(-1);
  if(last && last.end===tick-1 && last.rule===rule && last.blocked.length===shadowed.length && last.blocked.every((v,i)=>v===shadowed[i]))last.end=tick;
  else report.runs.push({start:tick,end:tick,rule,blocked:shadowed});
  if(full || tick%3===0){
    const risks=[1,0,-1].map(dir=>{
      const ev=dir===0 && stationary?stationary:evaluateDodgeReaction(tank,dir,0);
      return Math.min(100,Math.round(ev.threat*100)+(ev.hitsWall||ev.hitsTank?25:0));
    });
    report.risks.push([tick,...risks]);
    if(full){
      const nearest=target(),look=(memory.trainingLooks??=[])[nearest.id]??={};
      const measured=gameSignals(tank,nearest,{...memory,legacy:false,typedItems:true,shootingFields:true,needsBounce:true,needsRisk:false},tick,stationary,look).signals;
      const observed=memory.world?memory.strategy.rules.map(r=>r.when.map(c=>readCondition(c,signals,signalsFor)??null)):undefined;
      delete measured.world;
      report.inputs.push({tick,rule,matching,reason,conditionValues:observed,...measured,forwardRisk:risks[0],holdRisk:risks[1],reverseRisk:risks[2]});
    }
  }
}
