import test from 'node:test';
import assert from 'node:assert/strict';
import {detour,movementWaypoint} from '../src/frontline-detour.mjs';
import {FRONTLINE_MAPS,cartPosition,distance,routeLength} from '../src/frontline-maps.mjs';
import {BODY,canStand,moveTowards} from '../src/frontline-physics.mjs';

const map=FRONTLINE_MAPS.find(m=>m.id==='frost-docks');
function bottleneck(){
  const cart=cartPosition(map.route,routeLength(map.route)*.83464);
  const tank={teamId:'A',color:'red',hp:3,x:37.05,y:22.63,waypoint:{x:39,y:19},
    goal:{x:42.12,y:19.02},command:{move:'objective',route:'direct',order:{task:'push'}}};
  const ally={teamId:'A',color:'red',hp:2,x:38.16,y:24.47};
  const enemy={teamId:'B',color:'blue',hp:3,x:41.52,y:17.84};
  const round={tick:3200,overtime:true,direction:'contested',cart,tanks:[tank,ally,enemy]};
  return {round,tank,ally,enemy};
}
test('a dock detour rounds the cart, wall and teammate and preserves the assigned station',()=>{
  const {round,tank,ally}=bottleneck(),original=structuredClone(tank);
  assert.ok(detour(round,map,tank));
  const {path}=tank.detour;
  assert.deepEqual(path.at(-1),original.goal);
  assert.ok(path.some(p=>distance(p,round.cart)>map.cartRadius));
  let start=tank;
  for(const end of path){
    for(let n=0;n<=100;n++){
      const p={x:start.x+(end.x-start.x)*n/100,y:start.y+(end.y-start.y)*n/100};
      assert.ok(canStand(map,p));
      assert.ok(distance(p,round.cart)>=map.cartBodyRadius+BODY);
      assert.ok(distance(p,ally)>=2*BODY);
    }
    start=end;
  }
  assert.deepEqual(tank.goal,original.goal);
  assert.deepEqual(tank.command,original.command);
  const copy=JSON.parse(JSON.stringify(round));
  for(const p of path.slice()){
    assert.deepEqual(movementWaypoint(copy,map,copy.tanks[0]),p);
    Object.assign(copy.tanks[0],p);
    copy.tick++;
  }
  assert.deepEqual(movementWaypoint(copy,map,copy.tanks[0]),original.waypoint);
  assert.equal(copy.tanks[0].detour,undefined);
});

test('enemy coordinates are never consulted when planning a detour',()=>{
  const {round,tank,enemy}=bottleneck();
  Object.defineProperty(enemy,'x',{get(){throw Error('enemy x was read');}});
  Object.defineProperty(enemy,'y',{get(){throw Error('enemy y was read');}});
  assert.ok(detour(round,map,tank));
  assert.deepEqual(movementWaypoint(round,map,tank),tank.detour.path[0]);
});

test('only active movement to an unreached objective station is rerouted',()=>{
  for(const change of [
    ({round})=>round.overtime=false,({round})=>round.direction='advance',
    ({tank})=>tank.command.move='hold',({tank})=>tank.command.move='position',
    ({tank})=>tank.command.move='enemy',({tank})=>tank.hp=0,
    ({tank})=>tank.goal={x:tank.x,y:tank.y},({tank})=>tank.goal={x:67,y:40}
  ]){
    const fixture=bottleneck();change(fixture);
    const {round,tank}=fixture;
    assert.equal(detour(round,map,tank),false);
    assert.equal(tank.detour,undefined);
  }
});

test('a change in order, destination or contest invalidates the temporary waypoints',()=>{
  for(const change of [
    ({tank})=>tank.command.move='hold',({tank})=>tank.command.route='left',
    ({tank})=>tank.command.order.task='anchor',({tank})=>tank.goal.x++,
    ({round})=>round.direction='advance',({round})=>round.tick+=200,({tank})=>tank.hp=0
  ]){
    const fixture=bottleneck(),{round,tank}=fixture;
    assert.ok(detour(round,map,tank));
    change(fixture);
    assert.equal(movementWaypoint(round,map,tank),tank.waypoint);
    assert.equal(tank.detour,undefined);
  }
});

test('the last red tank never gets an out-of-circle waypoint, including after losing a teammate',()=>{
  const {round,tank,ally}=bottleneck();
  assert.ok(detour(round,map,tank));
  const i=tank.detour.path.findIndex(p=>distance(p,round.cart)>map.cartRadius);
  assert.ok(i>0);
  Object.assign(tank,tank.detour.path[i-1]);
  tank.detour.path.splice(0,i);
  ally.hp=0;
  assert.equal(movementWaypoint(round,map,tank),tank.waypoint);
  assert.ok(tank.detour);
  Object.assign(tank,{x:round.cart.x,y:round.cart.y+map.cartRadius});
  moveTowards(round,map,tank,{x:tank.x,y:tank.y+1},.25);
  assert.ok(distance(tank,round.cart)<=map.cartRadius+1e-8);
  const last=bottleneck();
  last.ally.hp=0;
  assert.ok(detour(last.round,map,last.tank));
  assert.ok(last.tank.detour.path.every(p=>distance(p,last.round.cart)<=map.cartRadius));
});

test('a blocked cart can trigger a detour without a blue tank in its circle',()=>{
  const {round,tank,enemy}=bottleneck();
  enemy.hp=0;
  round.direction='blocked';
  assert.ok(detour(round,map,tank));
  assert.deepEqual(movementWaypoint(round,map,tank),tank.detour.path[0]);
  round.direction='advance';
  assert.equal(movementWaypoint(round,map,tank),tank.waypoint);
  assert.equal(tank.detour,undefined);
});

test('capture objectives can route around a stationary teammate without a cart',()=>{
  const court={width:40,height:40,target:{x:20,y:20,r:6},walls:[]};
  const {round,tank,ally}=bottleneck();
  round.cart=null;
  Object.assign(tank,{x:16,y:20,goal:{x:24,y:20}});
  Object.assign(ally,{x:20,y:20});
  assert.ok(detour(round,court,tank));
  assert.deepEqual(tank.detour.path.at(-1),tank.goal);
  assert.ok(tank.detour.path.some(p=>Math.abs(p.y-20)>2*BODY));
});
