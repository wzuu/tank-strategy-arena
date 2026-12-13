import assert from 'node:assert/strict';
import test from 'node:test';
import {archivedFrontlineBot,v6FrontlineBot,v7FrontlineBot,drawFrontlineBot,frontlineBotCount} from '../src/frontline-bots.mjs';
import {advanceFrontlineMatch,createFrontlineMatch,frontlineReview} from '../src/frontline-engine.mjs';
import {frontlineSettings} from '../src/frontline-versions.mjs';
import {legacyFrontlineEffects,validateFrontlineTalents} from '../src/frontline-talents.mjs';

const roles=[
  [5,'shield','body13','survive'],[2,'machinegun','tactic13','aid'],
  [1,'laser','fire13','retarget'],[3,'shield','body13','survive'],
  [2,'homing','tactic13','aid'],[4,'machinegun','fire13','retarget']
];
test('each archived squad has one legal specialist and keeps the four other passive pages',()=>{
  assert.equal(frontlineBotCount,roles.length);
  for(const [index,[slot,weapon,node,effect]] of roles.entries()){
    const team=archivedFrontlineBot(index);
    for(const tank of team.slots){
      assert.equal(validateFrontlineTalents(tank.talents,30),null);
      assert.equal(Object.values(tank.talents).reduce((n,v)=>n+v,0),30);
      if(tank.slot===slot){
        assert.equal(tank.weapon,weapon);
        assert.equal(tank.pageVersion,2);
        assert.equal(tank.talents[node],1);
        assert.equal(tank.effects[effect],true);
      }else{
        assert.equal(tank.pageVersion,1);
        assert.deepEqual(tank.effects,legacyFrontlineEffects(tank.talents,tank.weapon));
      }
    }
  }
});

// No scripted positions, HP edits or forced orders. The samples exercise the
// six selected drivers with normal visibility, movement and pack availability.
for(const [mapId,seed,pair,expected] of [
  ['salt-court',80101,[0,2],[0,2]],
  ['forge-lock',80102,[3,5],[3,5]],
  ['salt-court',80103,[1,4],[4]],
  ['tundra-rail',80153,[1,4],[1]]
]){
  test('system specialists trigger in normal play on '+mapId+' seed '+seed,()=>{
    const teams=pair.map(i=>archivedFrontlineBot(i));
    const state=createFrontlineMatch({teams,seed,mapId,rulesSnapshot:frontlineSettings('frontline-v5')});
    advanceFrontlineMatch(state,12000);
    assert.equal(state.status,'completed');
    for(const index of expected){
      const [slot,,node,effect]=roles[index];
      const id=teams[pair.indexOf(index)].id;
      const triggered=e=>e.type==='talent'&&e.tankId===id+'/'+slot&&e.talentId===node&&e.effect===effect;
      const round=state.rounds.find(r=>r.events.some(triggered));
      assert.ok(round,id+' missing '+effect);
      const event=round.events.find(triggered);
      assert.ok(frontlineReview(state,id)[round.number-1].decisions.some(triggered));
      if(effect==='aid'){
        assert.ok(round.events.some(e=>e.type==='heal'&&e.tankId===event.tankId&&e.t===event.t));
        assert.ok(event.targetId.startsWith(id+'/')&&event.targetId!==event.tankId);
        assert.ok(event.hp>=2&&event.hp<=3);
      }else if(effect==='survive'){
        assert.equal(event.hp,1);
        assert.equal(event.targetId,event.tankId);
      }else{
        assert.ok(!event.targetId.startsWith(id+'/'));
        assert.ok(round.events.some(e=>e.effect==='reload'&&e.tankId===event.tankId&&e.reloadSaved>0));
      }
    }
  });
}

test('v7 squads use role pages, with no universal chassis investment or equipment changes',()=>{
  const trees={fire:0,body:0,tactic:0};
  let mobile=0;
  for(let i=0;i<frontlineBotCount;i++){
    const team=v7FrontlineBot(i),previous=archivedFrontlineBot(i);
    assert.equal(team.id,previous.id);
    assert.notDeepEqual(team.command,v6FrontlineBot(i).command);
    assert.ok(team.command.rules[0].when.some(c=>c.field==='elapsed'&&c.value===108));
    for(const slot of team.slots){
      const prior=previous.slots[slot.slot-1];
      assert.equal(slot.weapon,prior.weapon);assert.deepEqual(slot.strategy,prior.strategy);
      assert.equal(slot.effectVersion,'frontline-talents-v3');
      const branch=Object.keys(trees).find(t=>slot.talents[t+'13']);
      if(branch)trees[branch]++;
      else {mobile++;assert.deepEqual(slot.talents,prior.talents);}
      if(branch==='fire')assert.ok(!slot.talents.body1);
    }
  }
  assert.deepEqual(trees,{fire:13,body:10,tactic:4});
  assert.equal(mobile,3);
});

test('v6 opening league fixtures retain the original AI and all three ultimates',()=>{
  const seen=new Set();
  for(const [j,seed,first] of [[1,850000,0],[4,850003,1]]){
    const teams=[v6FrontlineBot(0),v6FrontlineBot(j)];
    const s=createFrontlineMatch({teams,seed,rulesSnapshot:frontlineSettings('frontline-v6'),mapId:'salt-court',firstAttack:teams[first].id});
    advanceFrontlineMatch(s,20000);
    for(const round of s.rounds)for(const e of round.events.filter(e=>e.type==='talent')){
      if(e.effect==='retarget'&&!e.readySaved)continue;
      if(e.effect==='aid')assert.ok(round.events.some(h=>h.type==='heal'&&h.tankId===e.tankId&&h.t<=e.t&&h.t>=e.t-8));
      seen.add(e.effect);
    }
  }
  assert.deepEqual(seen,new Set(['retarget','survive','aid']));
});
