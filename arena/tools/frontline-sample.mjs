// Offline only. No store, queue, account or settlement imports.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createFrontlineMatch,advanceFrontlineMatch} from '../src/frontline-engine.mjs';
import {clearLine,inRect} from '../src/frontline-physics.mjs';
import {distance} from '../src/frontline-maps.mjs';
import {drawFrontlineBot} from '../src/frontline-bots.mjs';

const folder=new URL('../../docs/issue-82/',import.meta.url);
export const initial=JSON.parse(readFileSync(new URL('initial.json',folder)));
function cluster(map,tanks){
  const field=tanks.filter(t=>t.hp && !Object.values(map.spawns).some(base=>inRect(t,base)));
  const close=(a,b)=>distance(a,b)<=4.5 && clearLine(map,a,b);
  return field.some((a,i)=>field.some((b,j)=>j>i && close(a,b) && field.some((c,k)=>k>j && close(b,c)&&close(a,c))));
}
export function measures(state,r,i,reverseHash=false){
  const hash=createHash('sha256');
  const sides=state.teams.map(({id})=>({id,side:r.attackerId===id?'attack':'defend',dense:0,longest:0,idle:0,five:0,missing:0,loss:null}));
  const runs=[0,0],all=[0,0],moves=[[],[]],reviews=state.reviews[i];
  let k=0,prev=0;
  for(const f of r.frames){
    const {t,tanks,objective:o}=f;
    const ordered=reverseHash?[...tanks.slice(5),...tanks.slice(0,5)]:tanks;
    hash.update(JSON.stringify([t,o.pos.x,o.pos.y,o.progress,o.red,o.blue,...ordered.flatMap(a=>[a.x,a.y,a.hp,a.shield,a.ammo])]));
    while(k<reviews.length && reviews[k].t<=t){
      const m=reviews[k++];moves[Number(m.teamId!==sides[0].id)][m.slot-1]=m.move;
    }
    if(t*4%1)continue;
    sides.forEach((s,idx)=>{
      const group=tanks.filter(a=>a.teamId===s.id);
      const dense=cluster(state.map,group);
      runs[idx]=dense?runs[idx]+1:0;
      if(dense)s.dense+=t-prev;
      s.longest=Math.max(s.longest,(runs[idx]-1)/4);
      const attacking=s.side==='attack',n=attacking?o.red:o.blue;
      if(n>=2 && !(attacking?o.blue:o.red))s.idle+=t-prev;
      if(n===0 && (attacking?o.blue:o.red) && group.some(a=>a.hp))s.missing+=t-prev;
      all[idx]=group.every(a=>a.hp && moves[idx][a.slot-1]==='objective')?all[idx]+1:0;
      s.five=Math.max(s.five,(all[idx]-1)/4);
    });
    prev=t;
  }
  if(r.reason==='overtime-clear'){
    const s=sides.find(t=>t.side==='attack');
    const end=r.frames.findLast(f=>f.objective.red>0);
    const last=end?.tanks.filter(t=>t.teamId===s.id && t.hp && distance(t,end.objective.pos)<=(state.map.cartRadius&&state.map.route.length?state.map.cartRadius:state.map.target.r)+.001);
    const dead=last?.some(t=>r.frames.at(-1).tanks.find(a=>a.id===t.id)?.hp===0);
    s.loss=dead?'destroyed':'left';
  }
  return {round:r.number,seconds:r.duration,attack:r.attackerId,winner:r.winnerTeamId,reason:r.reason,
    progress:r.frames.at(-1).objective.progress,trajectory:hash.digest('hex').slice(0,24),sides};
}
export function finish(input,reverseHash=false){
  const s=createFrontlineMatch(input);
  while(s.status==='running'){
    advanceFrontlineMatch(s,600);
    // Bound only offline work. An unfinished simulation is never a win or
    // a loss, and cannot count as a training or verification match.
    if(s.round?.tick>=12000)return {unresolved:true,number:s.round.number,tick:s.round.tick,
      red:s.round.red,blue:s.round.blue,progress:s.round.frames.at(-1).objective.progress};
  }
  return {seed:s.seed,map:s.map.id,version:s.map.version,first:s.firstAttack,winner:s.winnerTeamId,
    score:Object.values(s.score),rounds:s.rounds.map((r,i)=>measures(s,r,i,reverseHash))};
}
export function sample(teams){
  const maps=['salt-court','forge-lock','frost-docks','tundra-rail'];
  return Array.from({length:10},(_,i)=>finish({teams:[teams[i%5],teams[(i+(i<5?1:2))%5]],
    seed:81201+i,mapId:maps[i<5?i%2:2+(i-5)%2]}));
}
export function summarize(results){
  const rounds=results.flatMap(a=>a.rounds);
  const count=rows=>({rounds:rows.length,dense3:rows.filter(r=>r.sides.some(s=>s.longest>=3)).length,
    five3:rows.filter(r=>r.sides.some(s=>s.five>=3)).length,
    dense:rows.flatMap(r=>r.sides).reduce((a,t)=>a+t.dense,0),idle:rows.flatMap(r=>r.sides).reduce((a,t)=>a+t.idle,0),
    attack:rows.filter(r=>r.winner===r.attack).length});
  console.log('all',count(rounds),'unique sides',count(rounds.filter(r=>r.round<3)));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const tag=process.argv[2]??'after';
  const teams=tag==='before'?initial:tag==='after'&&process.argv[3]!=='current'
    ?JSON.parse(readFileSync(new URL('coordinated.json',folder))):initial.map((_,i)=>drawFrontlineBot(i));
  const results=sample(teams);
  if(tag==='after' && process.argv[3]==='current')writeFileSync(new URL('coordinated.json',folder),JSON.stringify(teams)+'\n');
  writeFileSync(new URL(tag+'.json',folder),JSON.stringify(results,null,2)+'\n');
  summarize(results);
}
