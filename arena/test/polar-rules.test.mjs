import assert from 'node:assert/strict';
import {test} from 'node:test';
import {levelForXp,xpForLevel,TALENTS,validateTalents} from '../public/polar-rules.mjs';
import {parseStrategy} from '../src/validation.mjs';
import {polarExample} from '../src/polar-strategy.mjs';

test('polar growth and all six talent tiers use the account budget and only earlier same-tree points',()=>{
  for(const n of [2,21,30]){
    const threshold={2:80,21:3880,30:7192}[n];
    assert.equal(xpForLevel(n),threshold);
    assert.equal(levelForXp(threshold-1),n-1);
    assert.equal(levelForXp(threshold),n);
  }
  assert.equal(levelForXp(10000),30);
  for(const tree of ['fire','body','tactic']){
    const nodes=TALENTS.filter(n=>n.tree===tree);
    assert.equal(nodes.reduce((sum,n)=>sum+n.max,0),37);
    for(let tier=2;tier<=6;tier++){
      const lower={},target=nodes.find(n=>n.tier===tier);
      const required=4*(tier-1);
      for(let i=0;i<required-1;i++)lower[nodes[Math.floor(i/3)].id]=i%3+1;
      const plan={...lower,[target.id]:1};
      assert.ok(validateTalents(plan,30));
      plan[nodes[Math.floor((required-1)/3)].id]=(required-1)%3+1;
      assert.equal(validateTalents(plan,required+1),null);
      assert.ok(validateTalents(plan,required));
    }
  }
  const points=Object.fromEntries(TALENTS.slice(0,10).map(n=>[n.id,3]));
  assert.equal(validateTalents(points,30),null);
  const mixed={...Object.fromEntries(TALENTS.slice(0,7).map(n=>[n.id,3])),body1:3,body2:3,body3:3};
  assert.equal(validateTalents(mixed,30),null);
  assert.ok(validateTalents({body13:1,fire1:3,fire2:3},30));
  assert.ok(validateTalents({unknown:0},30));
});

test('six-slot strategy declarations cannot widen ranked or access out-of-range slots',()=>{
  const source=structuredClone(polarExample);
  source.rules[0]={when:[{field:'tankAlive',op:'eq',slot:5,value:true}],do:{move:'toCell',cell:116,aimTarget:'other5',shoot:'safe'}};
  const parse=()=>parseStrategy(JSON.stringify(source),{allowPolar:true});
  assert.deepEqual(parse(),source);
  assert.throws(()=>parseStrategy(JSON.stringify(source)),{status:422});
  source.rules[0].when[0].slot=6;
  assert.throws(parse,{status:422});
  source.rules[0].when[0].slot=5;
  source.mobility={forward:115,reverse:115,turn:115};
  assert.throws(parse,{status:422});
});

test('aliveEnemyCount accepts zero through five without a target only in polar strategies',()=>{
  const condition={field:'aliveEnemyCount',op:'eq',value:0};
  const pickup={move:'collect',shoot:'never'};
  const source={version:'polar-v1',rules:[{when:[condition],do:pickup}],fallback:{move:'hold',shoot:'never'}};
  const parse=()=>parseStrategy(JSON.stringify(source),{allowPolar:true});
  for(const value of [0,5]){
    condition.value=value;
    assert.deepEqual(parse(),source);
  }
  for(const value of [-1,1.5,6]){
    condition.value=value;
    assert.throws(parse,{status:422});
  }
  condition.value=0;
  condition.target='nearest';
  assert.throws(parse,{status:422});
  delete condition.target;
  source.version='tank-ranked-v2';
  assert.throws(parse,{status:422});
});
