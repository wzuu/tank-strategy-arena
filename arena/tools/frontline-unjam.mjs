// Isolated round openings only. Reuse the accepted lineups, geometry,
// side assignments and seeds; never advance a match through settlement.
import assert from 'node:assert/strict';
import {jobs,restore,stages} from './frontline-balance.mjs';
import {createFrontlineMatch,startRound,advanceFrontlineMatch} from '../src/frontline-engine.mjs';
import {distance} from '../src/frontline-maps.mjs';
import {HZ} from '../src/frontline-engine-combat.mjs';

function segment(input,number,unjam,seconds){
  input.rulesSnapshot.unjam=unjam;
  const state=createFrontlineMatch(input);
  if(number>1){
    state.rounds.length=number-1;
    startRound(state);
  }
  const r=state.round,exits=state.map.exits;
  const passes={},adjust=[];
  while(!r.winnerTeamId && r.tick<seconds*HZ){
    advanceFrontlineMatch(state,1);
    for(const tank of r.tanks)if(tank.jam?.tick===r.tick && tank.jam.ticks===HZ)
      adjust.push([r.tick/HZ,tank.color[0]+tank.slot]);
  }
  assert.equal(state.status,'running');
  for(const f of r.frames){
    for(const t of f.tanks){
      const side=t.teamId===r.attackerId?'red':'blue',key=side[0]+t.slot;
      if(t.hp && exits[side].some(p=>distance(t,p)<2.7))passes[key]??=f.t;
    }
  }
  const point=t=>[t.x,t.y];
  const snapshot=t=>Object.fromEntries(r.frames.find(f=>f.t===t).tanks.map(a=>[
    (a.teamId===r.attackerId?'r':'b')+a.slot,point(a)
  ]));
  return {passes,adjust,at10:snapshot(10),atEnd:snapshot(seconds)};
}

for(const stage of stages)for(const g of jobs(stage))for(const [i,r] of g.rounds.entries()){
  const num=i+1;
  const missing=r.red.out.length+r.blue.out.length<10;
  const beyond=g.stage==='timing'&&g.id===2019&&num===3;
  if(!missing && Math.max(...r.red.out,...r.blue.out)<=15 && !beyond)continue;
  const input=restore(g),seconds=beyond?30:15;
  const before=segment(input,num,false,seconds),after=segment(input,num,true,seconds);
  const slots=Object.keys(before.at10).filter(id=>!before.passes[id]||after.adjust.some(([,a])=>a===id));
  const summary=run=>({passes:run.passes,adjust:run.adjust,
    positions:slots.map(id=>[id,run.at10[id],run.atEnd[id]])});
  console.log(JSON.stringify({stage,id:g.id,seed:g.seed,round:num,seconds,
    group:missing?'missing':beyond?'bend':'late',before:summary(before),after:summary(after)}));
}
