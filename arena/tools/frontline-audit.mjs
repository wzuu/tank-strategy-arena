import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// A database seat is not part of the simulation: normalize the score keys
// and group private decisions just as the worker does when draining slices.
// Keep the exact order of events, tanks and projectiles within every frame.
export function auditDigest(state) {
  const teamIds=state.teams.map(t=>t.id).sort();
  return {
    first:state.firstAttack,winner:state.winnerTeamId,
    score:teamIds.map(id=>[id,state.score[id]]),
    rounds:state.rounds.map(({frames,events,...summary},i)=>({
      number:summary.number,winner:summary.winnerTeamId,duration:summary.duration,
      summary:digest(summary),frames:digest(frames),events:digest(events),
      decisions:teamIds.map(id=>digest(state.reviews[i].filter(x=>x.teamId===id)))
    }))
  };
}

// Check archived measurements, without resimulating or counting controls as
// additional independent balance samples.
if(import.meta.main){
  const rows=name=>readFileSync(new URL('../../docs/issue-85/'+name+'.jsonl',import.meta.url),'utf8')
    .trim().split('\n').map(JSON.parse);
  const old=rows('order'),repeat=rows('order-current'),audit=rows('audit');
  const before=rows('order-before-unjam'),gates=rows('unjam');
  assert.equal(before.length,repeat.length);
  assert.equal(gates.length,74);
  for(const g of gates)assert.equal(Object.keys(g.after.passes).length,10);
  console.log('door checks',{cases:gates.length,latest:Math.max(...gates.flatMap(g=>Object.values(g.after.passes))),
    changed:repeat.filter((g,i)=>g.regular.hash!==before[i].regular.hash).length,
    winnerChanged:repeat.filter((g,i)=>g.regular.winner!==before[i].regular.winner).length});
  assert.equal(audit.length,12);
  assert.equal(old.length,60);
  assert.equal(repeat.length,old.length);
  for(const [i,pair] of repeat.entries()){
    for(const field of ['seed','teams','firstAttack','map']){
      assert.deepEqual(pair[field],old[i][field]);
      assert.deepEqual(pair[field],before[i][field]);
    }
    assert.deepEqual(before[i].regular,before[i].reverse);
    assert.equal(pair.first,null);
    assert.deepEqual(pair.regular,pair.reverse);
    assert.ok(pair.regular.winner);
  }
  for(const [m,map] of ['salt-court','forge-lock','frost-docks','tundra-rail'].entries()){
    const games=old.filter(g=>g.map===map);
    assert.equal(games.length,15);
    const count=f=>games.filter(f).length;
    const current=audit.filter(g=>g.m===m);
    assert.equal(current.length,3);
    const [a,b,c]=['whole','reverse','slice'].map(label=>current.find(g=>g.label===label));
    for(const j of [a,b,c]){
      assert.ok(j.digest?.rounds.length>=2);
      assert.equal(j.seed,a.seed);
      assert.equal(j.version,a.version);
      assert.deepEqual(j.digest,a.digest);
    }
    assert.deepEqual(a.teams,b.teams.toReversed());
    assert.deepEqual(a.teams,c.teams);
    console.log(map,{different:count(g=>g.first),winnerChanged:count(g=>g.regular.winner!==g.reverse.winner),
      unresolved:count(g=>!g.regular.winner||!g.reverse.winner),
      firstSeat:count(g=>g.regular.winner===g.firstAttack),
      secondSeat:count(g=>g.reverse.winner===g.firstAttack),auditSeed:a.seed,rounds:a.digest.rounds.length});
  }
  for(const name of process.argv.slice(2)){
    const data=(name==='selected'?[...rows('final').filter(g=>g.m!==2),
      ...rows('control').filter(g=>g.m===2),...rows('timing').filter(g=>g.m===2&&g.label==='revive12')]:
      rows(name)).filter(g=>!g.unfinished);
    if(name==='selected')assert.equal(new Set(data.map(g=>g.seed)).size,84);
    const sum=f=>data.reduce((s,g)=>s+f(g),0);
    const pct=(field,p)=>data.map(g=>g[field]).sort((a,b)=>a-b)[Math.ceil(p*data.length)-1];
    const measures=Object.fromEntries(['wallMs','openMs','bytes'].map(k=>[k,[pct(k,.5),pct(k,.95)]]));
    console.log(name,{games:data.length,third:data.filter(g=>g.rounds.length===3).length,
      repeat:data.filter(g=>g.rounds[0].hash===g.rounds[2]?.hash).length,
      cpuMsPerSecond:sum(g=>g.cpuMs)/sum(g=>g.seconds),...measures});
  }
}
