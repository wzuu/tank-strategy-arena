import {initial} from './frontline-sample.mjs';
import {advanceFrontlineMatch,createFrontlineMatch} from '../src/frontline-engine.mjs';
import {drawFrontlineBot} from '../src/frontline-bots.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const dir=new URL('../../docs/issue-82/',import.meta.url);
const teams=process.argv.includes('--live')?initial.map((_,i)=>drawFrontlineBot(i)):JSON.parse(readFileSync(new URL('coordinated.json',dir)));
const point=t=>[t.slot,+t.x.toFixed(2),+t.y.toFixed(2),t.hp];
const scenes=[];
for(const [seed,mapId,first,second,time,index] of [[81206,'frost-docks',0,2,80,0],[81202,'forge-lock',1,2,90.5,1]]){
  const original=createFrontlineMatch({seed,mapId,teams:[initial[first],initial[second]]});
  advanceFrontlineMatch(original,time*20);
  assert.equal(original.round.defenderId,teams[index].id);
  const atStart=original.round.tanks.filter(t=>t.color==='blue').map(point);
  const scene={seed,mapId,time,atStart};
  for(const mode of ['before','after']){
    const s=structuredClone(original),r=s.round,guards=r.tanks.filter(t=>t.color==='blue');
    if(mode==='after'){
      r.staff[r.defenderId]={file:teams[index].command,memory:{}};
      guards.forEach(t=>{t.strategy=teams[index].slots[t.slot-1].strategy;});
    }
    const positions=[];
    for(let i=0;i<15;i++){
      advanceFrontlineMatch(s,20);
      positions.push({time:r.tick/20,red:r.red,blue:r.blue,units:guards.map(point)});
    }
    const orders=r.review.filter(e=>e.teamId===r.defenderId&&e.t>time&&e.t<=time+.25)
      .map(({slot,order})=>({slot,task:order?.task,route:order?.route,region:order?.region}));
    const counts=positions.map(f=>f.blue);
    scene[mode]={orders,positions};
    console.log(seed,mode,counts.join(' '),orders.map(o=>o.slot+':'+o.task).join(' '));
    if(mode==='after')assert.ok(Math.min(...counts)<=2);
  }
  scenes.push(scene);
}
if(!process.argv.includes('--live'))writeFileSync(new URL('scenes.json',dir),JSON.stringify(scenes,null,2)+'\n');
