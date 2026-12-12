import test from 'node:test';
import assert from 'node:assert/strict';
import {FRONTLINE_MAPS,cartPosition,routeLength} from '../src/frontline-maps.mjs';
import {BODY,canStand,clearLine} from '../src/frontline-physics.mjs';

const docks=FRONTLINE_MAPS.find(m=>m.id==='frost-docks');
const length=routeLength(docks.route);

test('the dock crosswalk admits reinforcements and the crane bend leaves room to pass the cart',()=>{
  assert.ok(clearLine(docks,{x:31,y:48},{x:47,y:48},BODY));
  for(let percent=25;percent<=35;percent+=.25){
    const cart=cartPosition(docks.route,length*percent/100);
    assert.ok(canStand(docks,cart,docks.cartBodyRadius+2*BODY),'cart clearance at '+percent+'%');
  }
});

test('the loading barrier screens the first turn but defenders can intercept from the side',()=>{
  const yard={x:76,y:35},flank={x:84,y:36};
  assert.ok(canStand(docks,yard)&&canStand(docks,flank));
  for(const percent of [27,30,32]){
    const cart=cartPosition(docks.route,length*percent/100);
    assert.equal(clearLine(docks,yard,cart),false);
    assert.equal(clearLine(docks,flank,cart),true);
  }
  assert.ok(clearLine(docks,yard,cartPosition(docks.route,length*.4)));
});
