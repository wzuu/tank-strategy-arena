import assert from 'node:assert/strict';
import test from 'node:test';
import {frontlineDiscovery} from '../src/frontline-api.mjs';
import {frontlineSettings,frontlineVersions} from '../src/frontline-versions.mjs';
import {frontlineEffects,legacyFrontlineEffects} from '../src/frontline-talents.mjs';
import {createFrontlineMatch} from '../src/frontline-engine.mjs';
import {drawFrontlineBot} from '../src/frontline-bots.mjs';
import {drawPolarBots} from '../src/polar-bots.mjs';

test('the garage and AI get real map-specific continuous fire delays and applicability',()=>{
  const rules=frontlineDiscovery(),pages=rules.talents;
  assert.equal(rules.version,'frontline-v7');
  assert.deepEqual(rules.overtimePolicy,{version:'rapid-fire-v1',intervalSeconds:20,rapidFireSeconds:240,limitSeconds:330,fireInterval:.5});
  assert.deepEqual(frontlineSettings('frontline-v4').overtimePolicy,
    {version:'objective-detour-v1',intervalSeconds:20,confirmations:3,pauseSeconds:600});
  assert.equal(frontlineSettings('frontline-v3').overtimePolicy,undefined);
  assert.equal(rules.talentVersion,'frontline-talents-v3');
  assert.equal(pages.length,39);
  for(const t of pages){
    assert.ok(t.applicable && t.weapons.length && t.description);
    if(t.weapons.length!==rules.weapons.length)assert.ok(t.inactiveReason);
  }
  for(const [i,map] of rules.maps.entries()){
    const team=drawFrontlineBot(0),other=drawFrontlineBot(1);
    const state=createFrontlineMatch({teams:[team,other],seed:844,mapId:map.id,rulesSnapshot:frontlineSettings(rules.version)});
    assert.equal(state.map.version,'frontline-map-v6');
    assert.equal(state.rules.objectives[map.mode==='capture'?'captureSeconds':'cartTravelSeconds'],[14,12,70,50][i]);
    assert.equal(state.rules.equipment.shotgun.range,9);
    assert.equal(frontlineSettings('frontline-v5').equipment.shotgun.range,12);
    const actual=rules.firingTiming[map.id];
    for(const [key,delay] of Object.entries({laser:1.35,machinegun:4.4,homing:2,shotgun:[1.35,1.35,1,1.1][i]})){
      assert.equal(actual[key].emptyDelayByReduction[12],delay);
      assert.equal(actual[key].reload,state.rules.equipment[key].reload);
    }
    assert.equal(actual.laser.emptyDelayByReduction[2],1.5);
  }
  assert.equal(frontlineVersions['frontline-v2'].maps[0].version,'frontline-map-v5');
  assert.equal(frontlineSettings('frontline-v2').equipment.shotgun.range,undefined);
  assert.equal(frontlineSettings('frontline-v2').mapTuning['salt-court'].objectives.captureSeconds,16);
  assert.equal(legacyFrontlineEffects({body13:1},'shield').survive,undefined);
  assert.equal(frontlineEffects({body13:1},'shield').survive,true);
});

test('system brawlers evade before firing and resupply at critical HP off a clear line',()=>{
  for(const bot of drawPolarBots(412,12)){
    const [dodge,heal,collect]=bot.strategy.rules;
    assert.equal(heal.do.powerup,'largeHealth');
    assert.equal(heal.do.shoot,'never');
    assert.equal(dodge.do.shoot,'never');
    assert.equal(dodge.do.move,'evade');
    assert.equal(collect.do.move,'collect');
    assert.ok(collect.when.some(c=>c.field==='directShot'&&c.value===false));
  }
});
