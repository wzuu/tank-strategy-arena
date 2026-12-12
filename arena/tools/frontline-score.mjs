import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import assert from 'node:assert/strict';
import {drawFrontlineBot,frontlineCandidate} from '../src/frontline-bots.mjs';
import {FRONTLINE_MAPS} from '../src/frontline-maps.mjs';
const dir=new URL('../../docs/issue-83/frontline/',import.meta.url);
const rows=tag=>readFileSync(new URL(tag+'.jsonl',dir),'utf8').trim().split('\n').map(JSON.parse);
const training=rows('train'),compare=rows('compare'),scout=rows('scout');
const teams=Array.from({length:6},(_,i)=>drawFrontlineBot(i));
const tiers=['新手','入门','一般'];
const maps=FRONTLINE_MAPS.map(m=>m.id);
const trajectory=r=>r.rounds.map(x=>x[5]).join('/');
const trajectories=new Set(training.map(trajectory));
assert.equal(training.length,200);assert.equal(trajectories.size,200);
const matrix=[];
const metrics=['games','wins','first','firstWins','attack','wonAttack','defend','wonDefend','dense','uncontested','alarmWithoutOccupant','otDestroyed','otLeft'];
function stats(rows,i,phase,revision,map){
  const games=rows.filter(r=>r.map===map && r.slots.some(s=>s[0]===i));
  const m=Object.fromEntries(metrics.map(k=>[k,0]));
  for(const r of games){
    const slot=r.slots.findIndex(s=>s[0]===i),win=Number(r.score[slot]===2);
    m.games++;m.wins+=win;
    if(slot===r.first){m.first++;m.firstWins+=win;}
    for(const round of r.rounds){
      const attacking=slot===round[0];
      m[attacking?'attack':'defend']++;
      if(slot===round[1])m[attacking?'wonAttack':'wonDefend']++;
      const [dense,idle,missing,loss]=round[6+slot];
      m.dense+=dense;m.uncontested+=idle;m.alarmWithoutOccupant+=missing;
      if(loss==='left')m.otLeft++;
      if(loss==='destroyed')m.otDestroyed++;
    }
  }
  matrix.push([phase,map,teams[i].name,revision,...Object.values(m)]);
  return m;
}
for(const map of maps){
  const sample=training.filter(r=>r.map===map);
  assert.equal(sample.length,50);assert.equal(new Set(sample.map(r=>r.slots.map(s=>s[0]).join())).size,15);
  const counts=teams.map((_,i)=>stats(training,i,'training','1+2',map));
  console.log(map,counts.map(s=>s.games+'/'+s.first).join(' '));
}
const summary=[];
for(const [i,t] of teams.entries()){
  const versions=[];
  for(const v of [1,5].includes(i)?[1,2,3,4]:[1,2,3]){
    const pool=(v===1?training:v===4?scout:compare).filter(r=>r.slots.some(([id,rev])=>i===id&&rev===v) && r.slots.some(([id,rev])=>i!==id&&rev===1));
    const lines=maps.map(map=>stats(pool,i,'controlled',v,map));
    const wins=lines.reduce((n,m)=>n+m.wins,0);
    const dense=lines.reduce((n,m)=>n+m.dense,0);
    versions.push({v,wins,games:pool.length,dense,maps:lines.map(m=>m.wins)});
  }
  // Side gate requires slot 5 to infiltrate while slots 1–4 pin the centre.
  // V2 and V3 reassign this tank on contact before its actual route is guarded.
  const best=versions.filter(c=>c.games===40 && (i!==1 || [1,4].includes(c.v)))
    .sort((a,b)=>b.wins-a.wins||a.dense-b.dense||a.v-b.v)[0];
  summary.push({i,name:t.name,versions,best:best.v,score:best.wins});
  console.log(i,t.name,versions.map(c=>c.wins+'/'+c.games+' ('+c.maps.join(' ')+')').join('  '),'best',best.v);
}
if(compare.length!==480)process.exit(0);
console.log('different comparison traces',new Set([...training,...compare].map(trajectory)).size);
for(const r of [...compare,...scout])trajectories.add(trajectory(r));
for(const r of [...training,...compare,...scout]){
  assert.equal(r.rounds.length,r.score.reduce((a,b)=>a+b));
  for(let i=0;i<2;i++)assert.equal(r.versions[i],frontlineCandidate(...r.slots[i]).botVersion);
}
for(const [rank,row] of summary.slice().sort((a,b)=>a.score-b.score||a.i-b.i).entries())row.tier=tiers[Math.floor(rank/2)];
console.log('selected',JSON.stringify(summary.map(t=>[t.best,t.tier])));
if(existsSync(new URL('verify.jsonl',dir))){
  const pilot=rows('verify');
  const revised=rows('confirm');
  assert.equal(revised.length,32);
  const includesScout=r=>r.slots.some(([id])=>id===1);
  const test=pilot.filter(r=>!includesScout(r)).concat(revised);
  // All earlier trials with the superseded file are excluded. Reject a
  // repeated trace even if only its opposite first attacker was different.
  for(const r of pilot.filter(includesScout))trajectories.add(trajectory(r));
  assert.equal(test.length,96);
  const paired=[];
  const seen=new Set(trajectories);
  for(let i=0;i<test.length;i+=2){
    const pair=test.slice(i,i+2);
    for(const r of pair)assert.deepEqual(r.versions,r.slots.map(([n])=>teams[n].botVersion));
    if(pair.some(r=>seen.has(trajectory(r))))continue;
    paired.push(...pair);
    for(const r of pair)seen.add(trajectory(r));
  }
  console.log('holdout',paired.length);
  console.log('new pairings',paired.filter(includesScout).length);
  for(const [i,row] of summary.entries()){
    assert.equal(row.best,teams[i].revision);
    assert.equal(row.tier,teams[i].difficulty);
  }
  for(const [i,t] of teams.entries())for(const map of maps)stats(paired,i,'verification',t.revision,map);
  const results=[];
  for(const [i,tier] of tiers.entries())for(const other of tiers.slice(i+1)){
    const counts=maps.map(map=>{
      const matches=paired.filter(r=>r.map===map && [tier,other].every(t=>r.slots.some(([i])=>teams[i].difficulty===t)));
      const won=matches.filter(r=>teams[r.slots[r.score.indexOf(2)][0]].difficulty===other).length;
      return [won,matches.length];
    });
    const rate=counts.reduce((a,[w,n])=>a+w/n,0)/4;
    results.push({tier:other,against:tier,counts,rate});
    console.log(other,tier,counts,rate);
  }
  writeFileSync(new URL('scores.json',dir),JSON.stringify({summary,results,paired:paired.map(r=>r.seed)},null,2)+'\n');
  writeFileSync(new URL('breakdown.csv',dir),[['phase','map','team','candidate',...metrics],...matrix].map(r=>r.join(',')).join('\n')+'\n');
}
