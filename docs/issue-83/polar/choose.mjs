// Run after the two candidate passes. Output goes to stdout, never directly
// to the application. Calibrate only on training games, not the holdout.
import {records} from './records.mjs';
import assert from 'node:assert/strict';
import {candidates} from './candidates.mjs';

const stats=stage=>{
  const result={};
  for(const [id,games] of Object.entries(Object.groupBy(records(stage),r=>r.id))){
    assert.equal(games.length,50);
    const total=field=>games.reduce((s,r)=>s+Number(r[field]),0);
    result[id]={rank:total('place'),kills:total('kills'),wins:total('solo'),fired:total('fired'),heals:total('heals')};
  }
  return result;
};
const base=stats('baseline');
const models=['supply','timing'].map(stage=>({stage,bots:candidates(stage),scores:stats(stage)}));
const choice=candidates('baseline').map(({id},i)=>{
  const versions=models.map(m=>({stage:m.stage,bot:m.bots[i],...m.scores[id]}));
  // Fewer than two-thirds of previous kills merits manual review for
  // avoidance. When both fall short, require an explicit re-engagement
  // rule and review the actual fire and movement record before shipping.
  const active=versions.filter(v=>v.kills*3>=base[id].kills*2);
  const eligible=active.length?active:versions.filter(v=>v.bot.strategy.rules.some(r=>r.when.some(c=>c.field==='noEngagementMs')));
  eligible.sort((a,b)=>a.rank-b.rank || b.wins-a.wins || b.kills-a.kills);
  const best=eligible[0];
  assert.ok(best.fired>0 && best.kills>0 && best.heals>0);
  return {...best,tree:Math.floor(i/4)};
});
if(process.argv.includes('--calibrate')){
  const mixed=stats('selected');
  for(const c of choice)c.rank=mixed[c.bot.id].rank;
}
// Each tier contains all three main talent trees. Enumerate feasible partitions
// and maximise the smaller of the two adjacent rank gaps.
function groups(pool){
  const sets=[];
  function choose(start,g){
    if(g.length===4){
      if(new Set(g.map(b=>b.tree)).size===3)sets.push(g);
      return;
    }
    for(let i=start;i<pool.length;i++)choose(i+1,[...g,pool[i]]);
  }
  choose(0,[]);
  return sets;
}
const total=g=>g.reduce((s,b)=>s+b.rank,0);
let best;
for(const high of groups(choice)){
  const rest=choice.filter(b=>!high.includes(b));
  for(const low of groups(rest)){
    const medium=rest.filter(b=>!low.includes(b));
    if(new Set(medium.map(b=>b.tree)).size!==3)continue;
    const gap=Math.min(total(low)-total(medium),total(medium)-total(high)),spread=total(low)-total(high);
    if(!best||gap>best.gap||gap===best.gap && spread>best.spread)best={gap,spread,high,low};
  }
}
assert.ok(best.gap>0);
const rows=choice.map(c=>{
  const difficulty=best.high.includes(c)?'一般':best.low.includes(c)?'新手':'入门';
  const {id,name,level,talents,strategy:{version,rules,fallback}}=c.bot;
  const json=JSON.stringify;
  return ['  {','    "id": '+json(id)+',','    "name": '+json(name)+',','    "difficulty": '+json(difficulty)+',',
    '    "level": '+level+',','    "talents": '+json(talents)+',','    "strategy": {','      "version": '+json(version)+',',
    '      "rules": [',rules.map(r=>'        '+json(r)).join(',\n'),'      ],','      "fallback": '+json(fallback),'    }','  }'].join('\n');
});
console.log('[\n'+rows.join(',\n')+'\n]');
