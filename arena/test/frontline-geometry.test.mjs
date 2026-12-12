import test from 'node:test';
import assert from 'node:assert/strict';
import {FRONTLINE_MAPS} from '../src/frontline-maps.mjs';
import {connectivity,lanes,rays} from '../tools/frontline-geometry.mjs';

test('every frontline heat cell connects to spawn and every alternate path can be driven',()=>{
  for(const map of FRONTLINE_MAPS){
    const {unreachable,isolated}=connectivity(map);
    assert.equal(unreachable,0,map.id);
    assert.equal(isolated,0,map.id);
    const {times,failures}=lanes(map);
    assert.deepEqual(failures,[],map.id);
    for(const side of ['red','blue'])for(const lane of ['left','direct','right']){
      assert.equal(times[side][lane].length,3,map.id+' '+side+' '+lane);
    }
  }
});

test('protected spawn shots cannot lock the point or sweep the cart lane on the sampled bearings',()=>{
  for(const map of FRONTLINE_MAPS)for(const side of ['red','blue']){
    const {hits,shots}=rays(map,side,2,90);
    assert.equal(shots,30*90);
    assert.ok(hits.every(n=>n===0),map.id+' '+side);
  }
});
