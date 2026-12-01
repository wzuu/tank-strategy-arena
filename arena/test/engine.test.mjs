import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {runMatch} from '../src/run-match.mjs';
import {EXAMPLE,LIMITS} from '../src/strategy-spec.mjs';
import {strategyData} from '../src/validation.mjs';

test('strict bounded strategies accept the public example and reject invalid input',()=>{
  const text=JSON.stringify(EXAMPLE);
  const a=strategyData(text);
  assert.equal(strategyData(JSON.stringify(JSON.parse(text),null,2)).hash,a.hash);
  assert.throws(()=>strategyData('console.log(1)'),{status:422});
  assert.throws(()=>strategyData(text+' '.repeat(LIMITS.bytes)),{status:413});
  assert.throws(()=>strategyData(text.replace('{','{"__proto__":{},')),{status:422});
  assert.throws(()=>strategyData(JSON.stringify({...EXAMPLE,script:'x'})),{status:422});
  assert.throws(()=>strategyData(JSON.stringify({...EXAMPLE,version:'old'})),{status:422});
  assert.throws(()=>strategyData(JSON.stringify({...EXAMPLE,rules:Array(25).fill(EXAMPLE.rules[0])})),{status:422});
  assert.throws(()=>strategyData(text.replace('330','430')),{status:422});
});
test('match replay and result are reproducible, swap the first two spawn slots, and cap durations',()=>{
  const job={entries:[{slot:0,tank_name:'甲',strategy:EXAMPLE},{slot:1,tank_name:'乙',strategy:EXAMPLE}],seed:1729};
  const first=runMatch(job);
  assert.deepEqual(runMatch(job),first);
  const replay=JSON.parse(gunzipSync(first.replay));
  assert.equal(replay.rounds.length,3);
  assert.deepEqual(replay.rounds[0].walls,replay.rounds[1].walls);
  const [a,b]=replay.rounds[0].frames[0].tanks;
  const [c,d]=replay.rounds[1].frames[0].tanks;
  assert.equal(a[0],d[0]);
  assert.equal(b[0],c[0]);
  assert.deepEqual(a.slice(1,4),c.slice(1,4));
  assert.deepEqual(b.slice(1,4),d.slice(1,4));
  assert.ok(replay.rounds.every(round=>round.durationTicks<=5400 && round.frames.length<=1801));
});
