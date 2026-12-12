import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Compare against the unoptimized v1 wall loops on the same scene. Count
// exact projections rather than asserting a timing threshold on shared CI.
async function inspect(name){
  const url=new URL('../public/generated/'+name+'.mjs',import.meta.url);
  const source=(await readFile(url,'utf8')).replace(/from '(\.[^']+)'/g,(_,path)=>'from '+JSON.stringify(new URL(path,url).href));
  const hook=`
    const project=closestPointOnSegment;
    let calls;
    closestPointOnSegment=(...args)=>{calls++;return project(...args);};
    export function sample(walls,tank,physical){
      calls=0;
      gameState={walls,tanks:[],bulletTrajectories:[]};
      activeRules.tankSpeed=105;
      if(physical){
        const moved={...tank};
        resolveTankWallCollision(moved);
        return {calls,result:moved};
      }
      const {enemyThreat,...result}=evaluateActionSafety(tank,1,0);
      return {calls,result};
    }
  `;
  return (await import('data:text/javascript;base64,'+Buffer.from(source+hook).toString('base64'))).sample;
}

const [full,ranked,polar]=await Promise.all(['engine-v1','engine','polar-engine'].map(inspect));
const segments=[
  [150,260,150,100], [180,100,180,260], [240,160,150,160],
  [300,300,220,220], [70,70,70,70], [420,310,390,210],
  [650,100,650,400], [805,500,510,500], [500,390,510,390]
].map(([x1,y1,x2,y2])=>({x1,y1,x2,y2}));
// A push away from x=150 can bring x=180 within reach in the same pass.
const starts=[[151,130],[166,144],[166-1e-10,144],[150,160],[70,70],[240,270],[340,310],[40,400]];

for(const [label,sample,physical] of [
  ['trio collisions',ranked,true],['trio dodge',ranked,false],['polar dodge',polar,false]
])test(label+' skip distant projections without changing contacts, clearance or motion',()=>{
  let saved=0;
  for(const walls of [segments,[...segments].reverse()]){
    for(const [x,y] of starts)for(const angle of [0,Math.PI/4,Math.PI]){
      const tank={x,y,angle};
      const baseline=full(walls,tank,physical),actual=sample(walls,tank,physical);
      assert.deepEqual(actual.result,baseline.result);
      saved+=baseline.calls-actual.calls;
    }
  }
  assert.ok(saved>0);
});
