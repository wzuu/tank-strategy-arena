import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {simulateRound,roundPlaces,advanceObjective,createArenaGrid,resolveTarget,selectAction} from '../public/generated/engine.mjs';
import {PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {runMatch} from '../src/run-match.mjs';
import {strategyData} from '../src/validation.mjs';
import {trioResult,PODIUM,seasonAwards,roundScores} from '../public/trio-score.mjs';

const quiet={version:EXAMPLE.version,rules:[],fallback:{move:'hold',shoot:'never'}};
const entries=[0,1,2].map(slot=>({slot,tank_name:String(slot),strategy:slot===0?
  {...EXAMPLE,mobility:{forward:115,reverse:90,turn:95}}:EXAMPLE}));

// Hashes independently reproduced from pre-trio commit 6199fc3 with its own build.
test('pinned duel runners preserve historical replay geometry, every frame and private reviews',()=>{
  for(const [engine_version,golden] of [
    [PREVIOUS_V2_ENGINE_VERSION,'257e53fcbca25a7e5a8c1330d6c721cddfc7769d499fdd55796ab32b1c7d5005'],
    [PREVIOUS_DUEL_ENGINE_VERSION,'602fd238b3156cb9321b626cd8cf60394088f38a9af14a5469b675695c163811']
  ]) {
    const {replay,decisions}=runMatch({entries:entries.slice(0,2),seed:33,engine_version});
    // Both byte streams were reproduced with the unmodified 6199fc3 build on supported Node runtimes.
    const historical=engine_version===PREVIOUS_V2_ENGINE_VERSION?'2d99b3a20aaa79204e8ee42411205c6d3dc17b14f489a15cf2e21a64d7e41b6c':'9b93ed9af6732b53c78246885deeefad12c43a07984db8d2a0bec4080aa234f9';
    const actual=createHash('sha256').update(gunzipSync(replay)).update(JSON.stringify(decisions)).digest('hex');
    assert.ok([golden,historical].includes(actual),actual);
    assert.throws(()=>runMatch({entries,seed:33,engine_version}),/Invalid pinned/);
  }
});

test('ranked trio rotates each participant through the three identical starts and derives net scores',()=>{
  const colored=entries.map((entry,slot)=>({...entry,tank_color:['#112233','#223344','#334455'][slot],bullet_color:'#abcdef'}));
  const result=runMatch({entries:colored,seed:33});
  assert.deepEqual(runMatch({entries:colored,seed:33}),result);
  const replay=JSON.parse(gunzipSync(result.replay));
  assert.deepEqual([replay.version,replay.players],[2,['0','1','2']]);
  assert.deepEqual(replay.colors,colored.map(e=>({tank:e.tank_color,bullet:e.bullet_color})));
  assert.deepEqual(trioResult(result.summary),{places:result.places,scores:result.scores,winner:result.winner});
  assert.deepEqual(result.summary.map(r=>r.spawnOrder),[[0,1,2],[1,2,0],[2,0,1]]);
  for(const [i,round] of replay.rounds.entries()) {
    const {winner,durationTicks,outcome,places,scores,spawnOrder,seed,scoringVersion,honor}=round;
    assert.deepEqual({winner,durationTicks,outcome,places,scores,spawnOrder,seed,scoringVersion,honor},result.summary[i]);
    assert.equal(seed,33);
    assert.equal(scores.reduce((a,b)=>a+b,0),4);
    assert.deepEqual(round.walls,replay.rounds[0].walls);
    assert.deepEqual(round.objective,replay.rounds[0].objective);
    assert.deepEqual(round.frames[0].tanks.map(t=>t[0]),spawnOrder);
    assert.deepEqual(round.frames[0].tanks.map(t=>t.slice(1,4)),replay.rounds[0].frames[0].tanks.map(t=>t.slice(1,4)));
    for(const frame of round.frames) {
      assert.equal(frame.capture.length,3);
      assert.equal(frame.laserOwners.length,frame.lasers.length);
      assert.ok(frame.bullets.every(b=>spawnOrder.includes(b[4])));
    }
    assert.ok(result.decisions[i].every(events=>events.length>0));
    assert.ok(!('decisions' in round));
  }
  assert.ok(replay.rounds.some(r=>r.frames.some(f=>f.bullets.some(b=>b[4]===2))));
  assert.throws(()=>runMatch({entries,seed:33,round_count:5}));
});

test('elimination ties, surviving ties and capture on the last tick assign competition places',()=>{
  const players=entries.map(({slot:id})=>({id,x:20,y:0,alive:false}));
  assert.deepEqual(roundPlaces(players,[100,200,200],null),[3,1,1]);
  assert.deepEqual(roundPlaces(players,[300,300,300],null),[1,1,1]);
  players[0].alive=players[2].alive=true;
  assert.deepEqual(roundPlaces(players,[null,80,null],null),[1,3,1]);
  const circle={x:0,y:0,radius:10,activationTick:3600,requiredTicks:300};
  const progress=[299,0,100];
  players[0].x=players[2].x=0;
  assert.equal(advanceObjective(5100,circle,progress,players),null);
  assert.deepEqual(progress,[299,0,100]);
  players[0].x=players[2].x=20;
  assert.equal(advanceObjective(5101,circle,progress,players),null);
  players[0].x=0;
  const capture=advanceObjective(5400,circle,progress,players);
  assert.deepEqual(capture,{winner:0,outcome:'capture'});
  assert.deepEqual(roundPlaces(players,[null,80,null],capture.winner),[1,3,2]);
  players[1].alive=true;
  assert.deepEqual(roundPlaces(players,[null,null,null],0),[1,2,2]);
  assert.deepEqual(trioResult([{places:[1,1,3]},{places:[3,1,1]},{places:[1,3,1]}]),
    {places:[1,1,1],scores:[0,0,0],winner:null});
});

test('relative aliases stay fixed across spawn rotations and missing targets interrupt dependent rules',()=>{
  const players=[{id:2,x:1,y:0,alive:true},{id:1,x:-1,y:0,alive:true},{id:0,x:0,y:0,alive:true}];
  const mine=players[2];
  assert.equal(resolveTarget(mine,players).id,1);
  assert.equal(resolveTarget(players[0],players,'other1').id,0);
  assert.equal(resolveTarget(mine,players,'other2').id,2);
  const action={move:'retreat',moveTarget:'other1',aim:'enemy',aimTarget:'other2',shoot:'never',minDurationMs:1000};
  const declaration={...quiet,rules:[{when:[{field:'enemyDistancePx',op:'lte',value:2000,target:'other2'}],do:action}]};
  assert.doesNotThrow(()=>strategyData(JSON.stringify(declaration)));
  const slots=[declaration,quiet,quiet].map((strategy,slot)=>({slot,strategy}));
  const round=simulateRound(slots,53,[1,2,0]);
  assert.deepEqual([round.decisions[0][0].rule,round.decisions[0][0].moveTarget,round.decisions[0][0].aimTarget],[0,1,2]);
  const duel=simulateRound(slots.slice(0,2),53,false);
  assert.ok(duel.decisions[0].every(e=>e.rule===null && e.aimTarget===1));
  const mem={until:0},byTarget=selector=>resolveTarget(mine,players,selector)?{enemyDistancePx:42}:null;
  const available=(a,conditions)=>[a.moveTarget,a.aimTarget,...conditions.map(c=>c.target)].every(t=>!t || byTarget(t));
  assert.equal(selectAction(declaration,mem,{},1,byTarget,available).rule,0);
  players[0].alive=false;
  assert.equal(selectAction(declaration,mem,{},2,byTarget,available).rule,-1);
  assert.equal(resolveTarget(mine,players,'other2'),null);
  assert.equal(resolveTarget(mine,players).id,1);
});

// Probe the built release in isolation so the assertions use the real physics functions and
// collision constants without exporting mutable game state in the application bundle.
const release=new URL('../public/generated/engine.mjs',import.meta.url);
const source=(await readFile(release,'utf8')).replace("'./strategy-spec.mjs'",JSON.stringify(new URL('./strategy-spec.mjs',release).href));
const inspection=`
  export function inspectMap(seed) {
    gameState={gameplaySeed:seed};
    arenaRandom=gameplayRandom;
    generateMaze();
    const starts=pickSpreadSpawnCells(3),size=mazeDim.cellSize;
    const spawns=starts.map(({r,c})=>({x:(c+.5)*size,y:(r+.5)*size}));
    return {grid:gameState.grid,walls:gameState.walls,size,spawns,wall:WALL_THICK,diameter:2*TANK_RADIUS};
  }
  export function drive(x,y,angle,distance) {
    const tank={x,y,angle};
    for(let i=0;i<Math.ceil(distance);i++) moveTank(tank,1,0,1/activeRules.tankSpeed);
    return tank;
  }
  export function bounceAt(x,y) {
    // Keep both living tanks far from the probe in the initialized round.
    const b={x:x-7,y,vx:175,vy:0,life:8,age:1,radius:3,ownerId:0,type:'normal'};
    gameState.bullets=[b];
    for(const tank of gameState.tanks) {tank.x=40;tank.y=40;tank.shieldTimer=2;}
    stepPhysics(FIXED_DT);
    return [b.x,b.vx];
  }
  export function nextCell(a,b) {return findNextCellBFS(a.r,a.c,b.r,b.c);}
`;
const probe=await import('data:text/javascript;base64,'+Buffer.from(source+inspection).toString('base64'));

test('classic maze connects all cells and supports route exits and objectives across fixed seeds',()=>{
  const shapes=new Set();
  const seeds=[1,4294967295,...Array.from({length:64},(_,i)=>Math.imul(i+1,0x9e3779b1)>>>0)];
  for(const seed of seeds) {
    const {grid,size,spawns,wall,diameter}=probe.inspectMap(seed);
    const graph=createArenaGrid(grid,size,spawns,seed);
    const starts=spawns.map(graph.tile);
    assert.equal(new Set(starts).size,3);
    const cells=grid.flat(),walkable=cells.map((cell,id)=>cell.walkable?id:-1).filter(id=>id>=0);
    assert.equal(walkable.length,cells.length);
    for(const start of starts) assert.ok(cells.every((_,id)=>graph.distance[start][id]<255));
    const costs=walkable.map(id=>{
      const ds=starts.map(start=>graph.distance[start][id]);
      return [Math.max(...ds)-Math.min(...ds),ds.reduce((a,b)=>a+b,0),id];
    }).sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
    assert.deepEqual(costs.find(c=>c[2]===graph.objectiveId).slice(0,2),costs[0].slice(0,2));
    assert.deepEqual(graph.objective,createArenaGrid(grid,size,[spawns[2],spawns[0],spawns[1]],seed).objective);
    shapes.add(JSON.stringify(cells.map(cell=>cell.walls)));
    const cols=grid[0].length;
    // Drive around an open right-angle turn using the same walls as pathfinding.
    const junction=walkable.find(id=>!cells[id].walls.left && !cells[id].walls.bottom);
    assert.notEqual(junction,undefined);
    assert.ok(graph.adjacent.some(neighbors=>neighbors.length===1));
    const here=graph.center(junction);
    const left=graph.center(junction-1),after=probe.drive(left.x,left.y,0,size);
    assert.ok(Math.hypot(after.x-here.x,after.y-here.y)<.01);
    const down=probe.drive(after.x,after.y,Math.PI/2,size);
    assert.ok(Math.hypot(down.x-here.x,down.y-here.y-size)<.01);
    assert.ok(probe.nextCell(cells[junction-1],cells[junction+cols]));
    const barrier=walkable.find(id=>cells[id].c<cols-1 && cells[id].walls.right);
    const start=graph.center(barrier),stopped=probe.drive(start.x,start.y,0,size);
    assert.equal(stopped.x,start.x+size/2-wall/2-diameter/2);
  }
  assert.ok(shapes.size>30);
});

test('recorded pickups share reachable map cells and a moving projectile reflects at the actual interior face',()=>{
  const slots=[0,1,2].map(slot=>({slot,strategy:quiet}));
  const seed=33;
  const map=probe.inspectMap(seed);
  const graph=createArenaGrid(map.grid,map.size,map.spawns,seed);
  const round=probe.simulateRound(slots,seed,[0,1,2]);
  const items=round.frames.flatMap(f=>f.powerups);
  assert.ok(items.length);
  assert.ok(items.every(([x,y])=>map.spawns.every(spawn=>graph.distance[graph.tile(spawn)][graph.tile({x,y})]<255)));
  const index=map.grid.flat().findIndex(tile=>tile.walkable && tile.c>0 && tile.c<9 && tile.r>0 && tile.walls.right);
  assert.ok(index>=0);
  const start=graph.center(index),wallX=start.x+map.size/2;
  const [x,vx]=probe.bounceAt(wallX,start.y);
  assert.ok(vx<0);
  assert.ok(x<=wallX-map.wall/2-3 && x>wallX-map.wall/2-5);
});

test('honor discards interrupted fractions, resolves at the deadline, and resets between rounds',()=>{
  const goal={x:0,y:0,radius:10,activationTick:1800,requiredTicks:900,honorTarget:15};
  const tanks=[0,1,2].map(id=>({id,alive:true,x:30,y:0}));
  const ticks=[0,0,0];let clock=0;
  function occupy(count,...slots){
    tanks.forEach(tank=>{tank.x=slots.includes(tank.id)?0:30;});
    let result;
    for(let i=0;i<count;i++)result=advanceObjective(++clock,goal,ticks,tanks);
    return result;
  }
  occupy(1800,0);assert.equal(ticks[0],0);
  occupy(54,0);occupy(1);occupy(54,0);occupy(1);assert.equal(ticks[0],0);
  occupy(108,0);occupy(1,0,1);occupy(12,0);assert.equal(Math.floor(ticks[0]/60),1);
  occupy(48,0);assert.equal(ticks[0],120);
  occupy(1);occupy(72,0);occupy(1);assert.equal(ticks[0],180);
  clock=5399;ticks[0]=899;
  assert.deepEqual(occupy(1,0),{winner:0,outcome:'honor'});
  assert.deepEqual(advanceObjective(5400,goal,[0,0,0],tanks),{winner:null,outcome:'timeout'});
});

test('podium scoring shares occupied places and resolves ties in order',()=>{
  const score=places=>trioResult(places.map(p=>({places:p,scoringVersion:PODIUM})));
  for(const [places,scores,deltas] of [
    [[1,2,3],[3,1,0],[4,0,-4]],[[1,1,3],[2,2,0],[2,2,-4]],
    [[1,2,2],[3,.5,.5],[4,-2,-2]],[[1,1,1],[4/3,4/3,4/3],[0,0,0]]
  ]){
    assert.deepEqual(roundScores(places,PODIUM),scores);assert.deepEqual(seasonAwards(places),deltas);
  }
  assert.deepEqual(score([[1,2,3],[1,2,3],[3,1,2]]),{scores:[6,5,1],places:[1,2,3],winner:0});
  assert.deepEqual(score([[1,2,3],[3,2,1],[3,2,1]]),{scores:[3,3,6],places:[2,3,1],winner:2});
  assert.deepEqual(score([[1,2,3],[3,1,2],[2,3,1]]),{scores:[4,4,4],places:[1,1,1],winner:null});
  assert.deepEqual(score([[1,3,1],[3,2,1],[3,2,1]]),{scores:[2,2,8],places:[3,2,1],winner:2});
  assert.deepEqual(score(Array(10).fill([1,1,1])).scores,[40/3,40/3,40/3]);
  const tanks=[0,1,2].map(id=>({id,alive:true}));
  for(const [honor,places] of [[[14,6,0],[1,2,3]],[[8,8,2],[1,1,3]],[[5,5,5],[1,1,1]]])
    assert.deepEqual(roundPlaces(tanks,[null,null,null],null,honor),places);
  tanks[2].alive=false;
  assert.deepEqual(roundPlaces(tanks,[null,null,4000],null,[8,7,14]),[1,2,3]);
});

test('private rule counts distinguish an executing rule from an identical shadowed rule',()=>{
  const rule={when:[{field:'remainingMs',op:'gte',value:0}],do:{move:'hold',shoot:'never'}};
  const ours={...quiet,rules:[rule,rule]};
  const players=[ours,quiet,EXAMPLE].map((strategy,slot)=>({slot,user_id:'player-'+slot,tank_name:'player '+slot,strategy}));
  const traced=simulateRound(players,217,[0,1,2],{reviewSlots:[0],fullTrace:true});
  const plain=simulateRound(players,217,[0,1,2]);
  const own=traced.trainingReports[0],steps=own.inputs.length;
  assert.ok(steps>0);
  assert.deepEqual(own.hits,[steps,0]);assert.deepEqual(own.blocked,[0,steps]);
  assert.ok(traced.trainingReports.slice(1).every(r=>r===null));
  assert.deepEqual(traced.decisions,plain.decisions);
  assert.deepEqual(traced.events,plain.events);assert.deepEqual(traced.places,plain.places);
  const sampled=new Map(traced.frames.map(f=>[f.tick,f]));
  for(const frame of plain.frames)assert.deepEqual(sampled.get(frame.tick),frame);
  const result=runMatch({entries:players,seed:217,round_count:3},opening=>{
    assert.doesNotMatch(gunzipSync(opening).toString(),/trainingReports|fallbackTicks|"hits":/);
  });
  assert.doesNotMatch(gunzipSync(result.replay).toString(),/trainingReports|fallbackTicks|"hits":/);
  assert.equal(result.reports[0][0].hits.length,2);assert.equal(result.reports[0][1].hits.length,0);
});
