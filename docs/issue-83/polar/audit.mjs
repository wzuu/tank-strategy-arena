import {createHash} from 'node:crypto';
import {records} from './records.mjs';
import assert from 'node:assert/strict';
import {candidates} from './candidates.mjs';
import {drawPolarBots} from '../../../arena/src/polar-bots.mjs';

const baseline=candidates('baseline');
const bots=drawPolarBots(83,12).sort((a,b)=>a.botId.localeCompare(b.botId)).map(b=>({...b,id:b.botId}));
const tiers=['新手','入门','一般'];
const version=b=>createHash('sha256').update(JSON.stringify(b.strategy)).digest('hex').slice(0,16);
const read=stage=>{
  const rows=records(stage);
  const games=Object.values(Object.groupBy(rows,r=>r.seed));
  assert.equal(games.length,stage==='holdout'?60:stage==='contrast'?96:100);
  assert.equal(new Set(games.map(g=>g[0].trajectory)).size,games.length);
  const presets=['selected','holdout','contrast'].includes(stage)?bots:candidates(stage);
  for(const game of games){
    assert.equal(game.length,6);
    for(const key of ['id','slot','start'])assert.equal(new Set(game.map(r=>r[key])).size,6);
    for(const key of ['seed','ticks','outcome','map','trajectory','retry'])assert.equal(new Set(game.map(r=>r[key])).size,1);
    assert.ok(['elimination','mutual','timeout'].includes(game[0].outcome));
    assert.ok(+game[0].ticks>0 && Number.isInteger(+game[0].retry) && +game[0].retry>=0);
    if(stage==='holdout'){
      for(const tier of tiers)assert.equal(game.filter(r=>bots.find(b=>b.id===r.id).difficulty===tier).length,2);
    }
    for(const row of game){
      assert.ok(+row.place>=1 && +row.place<=6 && +row.survivalTicks<=+row.ticks);
      const options=stage==='contrast'?[...baseline,...bots]:presets;
      const bot=options.find(b=>b.id===row.id && version(b)===row.strategy);
      assert.ok(bot,stage+' '+row.id+' '+row.strategy);
      assert.equal(row.rules.split('|').length,bot.strategy.rules.length);
    }
  }
  if(stage!=='contrast')for(const b of baseline)assert.equal(rows.filter(r=>r.id===b.id).length,games.length/2);
  console.log(stage,games.length,'games',rows.length,'seats',games.reduce((s,g)=>s+Number(g[0].retry),0),'retries');
  return rows;
};
const mean=(a,key)=>a.reduce((sum,r)=>sum+Number(r[key]),0)/a.length;
const profile=rows=>[mean(rows,'place'),mean(rows,'solo')*100,mean(rows,'kills'),mean(rows,'survivalTicks')/60,
  mean(rows,'heals'),mean(rows,'items'),mean(rows,'selfKills')].map(v=>v.toFixed(2)).join(' ');
const base=read('baseline'),a=read('supply'),b=read('timing');
const sameStart=(rows,opponents=base)=>rows.forEach((r,i)=>{
  for(const k of ['seed','slot','start','map','id'])assert.equal(r[k],opponents[i][k]);
});
sameStart(a);sameStart(b);
const group=(rows,bot)=>rows.filter(r=>r.id===bot.id);
console.log('place / win % / kills / seconds / heals / pickups / self-KOs');
for(const bot of baseline){
  const metrics=[base,a,b].map(rows=>profile(group(rows,bot)));
  console.log(bot.name,metrics.join('   '));
}
if(!process.argv.includes('--candidates')){
  const selected=read('selected'),contrast=read('contrast'),test=read('holdout');
  sameStart(contrast);
  assert.equal(new Set([...base,...test].map(r=>r.seed)).size,160);
  const all=[...base,...a,...b,...selected,...contrast,...test];
  const unique=new Set(all.map(r=>r.trajectory));
  console.log('Full match traces:',unique.size,'unique of',all.length/6);
  assert.equal(unique.size,all.length/6);
  const controls=[];
  for(const game of Object.values(Object.groupBy(contrast,r=>r.seed))){
    const changed=game.filter(r=>version(baseline.find(bot=>bot.id===r.id))!==r.strategy);
    assert.equal(changed.length,1);
    const r=changed[0];
    controls.push([base.find(row=>row.seed===r.seed && row.slot===r.slot),r]);
  }
  console.log('paired controls',profile(controls.map(c=>c[0])),profile(controls.map(c=>c[1])));
  for(const bot of bots){
    const matches=controls.filter(([prev])=>prev.id===bot.id);
    assert.equal(matches.length,8);
    const best=group(selected,bot);
    assert.equal(bot.strategyVersion,bot.id+'-'+version(bot));
    assert.ok([a,b].some(rows=>group(rows,bot).every(row=>row.strategy===version(bot))));
    const triggers=bot.strategy.rules.map((_,i)=>best.reduce((s,r)=>s+Number(r.rules.split('|')[i]),0));
    assert.ok(triggers.every(n=>n>0),bot.name+' has a rule with no sample');
    console.log(bot.name,bot.difficulty,bot.strategyVersion,profile(best),'|',profile(group(test,bot)),'|',
      mean(matches.map(c=>c[0]),'place'),mean(matches.map(c=>c[1]),'place'));
  }
  for(const rows of [selected,test]){
    let previous=7;
    for(const tier of tiers){
      const members=bots.filter(b=>b.difficulty===tier);
      assert.equal(members.length,4);
      for(const tree of ['fire','body','tactic'])assert.ok(members.some(b=>b.talents[tree+'13']));
      const sample=rows.filter(r=>members.some(b=>b.id===r.id));
      console.log(tier,sample.length,profile(sample));
      assert.ok(mean(sample,'place')<previous);
      previous=mean(sample,'place');
    }
  }
}
