// Run after npm run build: node test/arena-balance.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {simulateRound} from '../public/generated/engine-duel-v2.mjs';
import {simulateRound as simulateV1} from '../public/generated/engine-v1.mjs';
import {LEGACY_EXAMPLE} from '../src/strategy-spec.mjs';

const doubao=JSON.parse(readFileSync(new URL('../src/doubao2.1.json',import.meta.url),'utf8'));
const hold={version:'tank-ranked-v1',rules:[],fallback:{move:'hold',shoot:'never'}};
const pairs=[[LEGACY_EXAMPLE,doubao],[hold,LEGACY_EXAMPLE],[hold,doubao],[hold,hold]];
const results=[{engine:'v1',a:0,b:0,draw:0},{engine:'v2',a:0,b:0,draw:0}];
const count=Number(process.argv[2] ?? 24);
assert.ok(Number.isInteger(count) && count>0);
for(let i=1;i<=count;i++) {
  const seed=Math.imul(i,0x9e3779b1)>>>0;
  for(const pair of pairs) {
    const entries=pair.map((strategy,slot)=>({slot,strategy}));
    for(const swap of [false,true]) for(const [index,run] of [simulateV1,simulateRound].entries()) {
      const {winner}=run(entries,seed,swap,{previousV2:true});
      const side=winner===null?'draw':winner===Number(swap)?'a':'b';
      results[index][side]++;
    }
  }
}
console.table(results.map(row=>{
  const rounds=row.a+row.b+row.draw;
  return {...row,rounds,spawnA:(100*row.a/rounds).toFixed(1)+'%',spawnB:(100*row.b/rounds).toFixed(1)+'%',drawRate:(100*row.draw/rounds).toFixed(1)+'%'};
}));
assert.ok(results[1].draw<results[0].draw,'v2 must reduce the draw rate');
