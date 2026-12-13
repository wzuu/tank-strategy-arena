// node tools/polar-roster-audit.mjs 718000 4 2 > polar.jsonl
// Each 12-match block puts each bot in every spawn once. Use a new base for validation.
import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import assert from 'node:assert/strict';
import {drawPolarBots} from '../src/polar-bots.mjs';
import {runPolarMatch} from '../src/polar-engine.mjs';

function simulate({seed,order}){
  const pool=drawPolarBots(seed,12);
  const participants=order.map(id=>pool.find(b=>b.botId===id));
  const {standings,events}=runPolarMatch({seed,participants});
  const rows=standings.map(({slot,rank,kills,lives})=>{
    const own=events.filter(e=>e.slot===slot);
    const stock=own.find(e=>e.stocked);
    const end=events.find(e=>e.victim===slot && e.tick>stock?.tick)?.tick??Infinity;
    const fired=stock && own.filter(e=>e.type==='fire' && e.weapon===stock.weapon &&
      e.tick>=stock.tick && e.tick<end).length>=2;
    return {id:order[slot],slot,rank,kills,lives,solo:rank===1 && standings[1].rank>1,
      self:events.filter(e=>e.type==='selfDestruct' && e.victim===slot).length,
      stock:stock?.weapon,fired,switches:own.filter(e=>e.type==='switch').length};
  });
  return {seed,rows};
}
if(isMainThread){
  const [base,workers=3,blocks=2]=process.argv.slice(2).map(Number);
  assert.ok([base,workers,blocks].every(n=>Number.isSafeInteger(n)&&n>0));
  const queue=[];
  for(let j=0;j<blocks;j++){
    const seed=base+12*j;
    const ids=drawPolarBots(seed,12).map(b=>b.botId);
    for(let i=0;i<12;i++)queue.push({seed:seed+i,order:Array.from({length:6},(_,k)=>ids[(i+k)%12])});
  }
  for(let i=0;i<workers;i++){
    const worker=new Worker(new URL(import.meta.url));
    const next=()=>worker.postMessage(queue.shift()??null);
    worker.on('message',data=>{console.log(JSON.stringify(data));next()});
    next();
  }
}else parentPort.on('message',job=>job?parentPort.postMessage(simulate(job)):parentPort.close());
