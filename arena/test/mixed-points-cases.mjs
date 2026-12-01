import assert from 'node:assert/strict';
import {choosePair} from '../src/trio-matching.mjs';

const key=(a,b)=>a<b?a+'|'+b:b+'|'+a;
function allPairs(pool,initiator,points,meetings) {
  const met=(a,b)=>meetings.get(key(a,b)) ?? 0;
  let best;
  for(let i=0;i<pool.length;i++) for(const b of pool.slice(i+1)) {
    const a=pool[i],ids=[a.id,b.id].sort(),edges=[met(a.id,initiator),met(b.id,initiator),met(a.id,b.id)];
    if(ids.includes(initiator) || Math.max(...edges)>=3) continue;
    const score=[Number(Boolean(a.bot_key))+Number(Boolean(b.bot_key)),
      Math.abs(points-a.points)+Math.abs(points-b.points),edges.reduce((sum,n)=>sum+n,0),...ids];
    if(!best || score.some((value,i)=>score.slice(0,i).every((v,j)=>v===best.score[j]) && value<best.score[i])) best={score,ids};
  }
  return best?.ids ?? null;
}

export function testLineupSelection() {
  let seed=18271;
  const random=max=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/0x100000000*max);};
  for(let i=0;i<180;i++) {
    const pool=Array.from({length:2+random(18)},(_,n)=>{
      const bot_key=random(3)===0?'bot-'+n:null;
      return {id:(bot_key?'system:':'player:')+n,bot_key,points:random(7)-3};
    });
    const user=pool[random(pool.length)],meetings=new Map();
    for(let j=0;j<pool.length;j++) for(const other of pool.slice(j+1)) meetings.set(key(pool[j].id,other.id),random(4));
    assert.deepEqual(choosePair(pool,user.id,user.points,meetings)?.map(v=>v.id) ?? null,
      allPairs(pool,user.id,user.points,meetings));
  }
  const bots=['a','aa','b','z'].map(bot_key=>({id:'system:'+bot_key,bot_key,points:100}));
  const capped=new Map([['system:a|system:aa',3],['system:a|system:b',3]]);
  assert.deepEqual(choosePair(bots,'player:me',100,capped).map(p=>p.id),['system:a','system:z']);
  // A large equal-score, previously unpaired board must not enumerate its quadratic set of pairs.
  const count=20_000,pool=Array.from({length:count},(_,i)=>({id:'player:'+String(count-i).padStart(6,'0'),points:100}));
  for(const previous of [0,1]) {
    let reads=0;
    const meetings={get(id){reads++;return id.endsWith('|player:me')?previous:0;}};
    assert.deepEqual(choosePair(pool,'player:me',100,meetings).map(p=>p.id),['player:000001','player:000002']);
    assert.ok(reads<4*count,'excessive meeting lookups on equal standings: '+reads);
  }
}
