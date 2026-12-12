import assert from 'node:assert/strict';
import test from 'node:test';
import {drawFrontlineBot,frontlineBotCount} from '../src/frontline-bots.mjs';
import {advanceFrontlineMatch,createFrontlineMatch,frontlineReview} from '../src/frontline-engine.mjs';
import {legacyFrontlineEffects,validateFrontlineTalents} from '../src/frontline-talents.mjs';

const roles=[
  [5,'shield','body13','survive'],[2,'machinegun','tactic13','aid'],
  [1,'laser','fire13','retarget'],[3,'shield','body13','survive'],
  [2,'homing','tactic13','aid'],[4,'machinegun','fire13','retarget']
];
test('each squad has one legal specialist and keeps the four other passive pages',()=>{
  assert.equal(frontlineBotCount,roles.length);
  for(const [index,[slot,weapon,node,effect]] of roles.entries()){
    const team=drawFrontlineBot(index);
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
    const teams=pair.map(i=>drawFrontlineBot(i));
    const state=createFrontlineMatch({teams,seed,mapId});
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
