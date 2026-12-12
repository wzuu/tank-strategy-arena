import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {createFrontlineMatch,advanceFrontlineMatch,frontlineReplay} from '../src/frontline-engine.mjs';
import {frontlineSettings,frontlineVersions} from '../src/frontline-versions.mjs';
import {drawFrontlineBot} from '../src/frontline-bots.mjs';

const snapshot=(version,index)=>({
  teams:[drawFrontlineBot(0),drawFrontlineBot(1)],seed:85,
  mapSnapshot:frontlineVersions[version].maps[index],rulesSnapshot:frontlineSettings(version)
});
test('the tool receives the same public tuning as the player for the completed training slice',async()=>{
  const job=snapshot('frontline-v2',2);
  job.rulesSnapshot={...job.rulesSnapshot,rounds:{...job.rulesSnapshot.rounds,seconds:1,wins:1}};
  const worker=new Worker(new URL('../src/frontline-run.mjs',import.meta.url),{workerData:job});
  const [{summary}]=await once(worker,'message');
  assert.equal(summary.mapVersion,'frontline-map-v5');
  assert.equal(summary.objectives.cartTravelSeconds,70);
  assert.equal(summary.respawnSeconds,12);
  assert.equal(summary.equipment.shotgun.interval,1);
  assert.doesNotMatch(JSON.stringify(summary),/"(?:strategy|command|checkpoint|decisions|memory|userId)":/);
});
test('frontline v2 objectives, reloads and respawns agree with the replay of each map',()=>{
  const expected=[[16,10,1.1,1.5],[10,10,1.1,1.5],[70,12,1,1],[55,10,1.1,1]];
  for(const [index,values] of expected.entries()){
    const s=createFrontlineMatch(snapshot('frontline-v2',index)),replay=frontlineReplay(s);
    assert.equal(replay.version,'frontline-v2');
    assert.equal(replay.map.version,'frontline-map-v5');
    const {shotgun}=replay.equipment;
    assert.deepEqual([replay.objectives[index<2?'captureSeconds':'cartTravelSeconds'],
      replay.respawnSeconds,shotgun.interval,shotgun.reload],values);
    assert.equal(s.round.rules.rounds.respawnSeconds,values[1]);
    assert.equal(s.rules.speed,5.5);
  }
});
test('v1 re-simulation retains the old spawn paths, timing and first-round physics',()=>{
  for(const index of [0,1,2,3]){
    const s=createFrontlineMatch(snapshot('frontline-v1',index));
    advanceFrontlineMatch(s,12);
    const replay=frontlineReplay(s);
    assert.equal(replay.version,'frontline-v1');
    assert.equal(replay.map.version,index<2?'frontline-map-v4':'frontline-map-v3');
    assert.ok(!s.rules.balanceVersion&&!s.round.tanks.some(t=>t.pathSeed!=null));
    assert.equal(s.rules.objectives.captureSeconds,10);
    assert.equal(s.rules.objectives.cartTravelSeconds,70);
    assert.equal(s.rules.rounds.respawnSeconds,10);
    assert.equal(s.rules.equipment.shotgun.interval,1);
    assert.ok(!replay.objectives);
  }
});
