import test from 'node:test';
import assert from 'node:assert/strict';
import {combatJobs,combatStats,watchCombat,combatSnapshot} from '../tools/frontline-equipment.mjs';
import {createFrontlineMatch} from '../src/frontline-engine.mjs';
import {attack,advanceShots,HZ} from '../src/frontline-engine-combat.mjs';

test('equipment trials keep the same first-slot strategy and talents for both starting sides',()=>{
  for(const m of [0,1,2,3]){
    const jobs=combatJobs(m);
    const {rulesSnapshot:rules}=combatSnapshot(m);
    assert.equal(rules.mapTuning,undefined);
    assert.equal(rules.equipment.shotgun.interval,1);
    assert.equal(rules.rounds.respawnSeconds,10);
    assert.equal(rules.objectives.captureSeconds,10);
    assert.equal(rules.objectives.cartTravelSeconds,70);
    assert.equal(jobs.length,68);
    assert.equal(new Set(jobs.map(j=>j.label+j.first)).size,68);
    const base=jobs.find(j=>j.label==='slot.shield');
    for(const j of jobs.filter(j=>j.label.startsWith('slot.'))){
      assert.deepEqual(j.teams[1],base.teams[1]);
      const [{weapon,...slot},...others]=j.teams[0].slots;
      assert.equal(j.label,'slot.'+weapon);
      assert.deepEqual({...slot,weapon:'shield'},base.teams[0].slots[0]);
      assert.deepEqual(others,base.teams[0].slots.slice(1));
      assert.deepEqual(j.teams[0].command,base.teams[0].command);
    }
    for(const j of jobs.filter(j=>j.label.startsWith('shotgun.reload.'))){
      assert.equal(j.patch.captureEquipment?.shotgun.reload,m<2?j.patch.equipment.shotgun.reload:undefined);
    }
  }
});

function probe(weapon,observe){
  const {teams}=combatJobs(0).find(j=>j.label==='slot.'+weapon);
  const {mapSnapshot,rulesSnapshot}=combatSnapshot(0);
  const s=createFrontlineMatch({teams,seed:8573,firstAttack:teams[0].id,mapSnapshot:{...mapSnapshot,walls:[]},rulesSnapshot});
  if(observe)watchCombat(s);
  const r=s.round;
  for(const t of r.tanks)Object.assign(t,{hp:0,shield:0,y:20});
  const shooter=r.tanks.find(t=>t.teamId===teams[0].id&&t.slot===1);
  const [a,b]=r.tanks.filter(t=>t.teamId===teams[1].id);
  Object.assign(shooter,{x:45,turret:0,hp:3});
  Object.assign(a,{x:47,hp:3});Object.assign(b,{x:52,hp:3});
  r.tick=1;
  attack(r,s.map,shooter,{fire:true},a);
  advanceShots(r,s.map,{});
  return s;
}

test('equipment observer counts volleys, pellets and penetrating beams independently without changing the match',()=>{
  for(const weapon of ['shotgun','laser']){
    const s=probe(weapon,true),r=s.round;
    assert.equal(JSON.stringify(s),JSON.stringify(probe(weapon,false)));
    const [,near]=combatStats(s,{...r,duration:r.tick/HZ})[0];
    assert.deepEqual(near.slice(0,5),weapon==='shotgun'?[1,1,3,3,1]:[1,1,1,2,0]);
  }
});
