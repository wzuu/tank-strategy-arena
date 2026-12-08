import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {strategyData} from '../src/validation.mjs';
import {EXAMPLE,LEGACY_EXAMPLE,WORLD_FIELDS} from '../src/strategy-spec.mjs';
import {rankedSystemOpponents as bots} from '../src/system-opponents.mjs';
import {simulateRound} from '../public/generated/engine.mjs';

const hold={move:'hold',shoot:'never'};
const simple={version:'tank-ranked-v2',rules:[],fallback:hold};
let directory,fixture;
before(async()=>{
  // Exercise the built engine at controlled decision boundaries without publishing test hooks.
  directory=await mkdtemp(join(tmpdir(),'arena-world-test-'));
  const src=new URL('../public/generated/engine.mjs',import.meta.url);
  const engine=(await readFile(src,'utf8')).replace("'./strategy-spec.mjs'",JSON.stringify(new URL('./strategy-spec.mjs',src).href));
  const hooks=`
    export function fixture(strategy){
      updateTankAI=rankedAction;
      simulateRound([0,1,2].map(slot=>({slot,strategy})),13,[0,1,2]);
      prepareRound();
      const size=mazeDim.cellSize;
      gameState.grid=Array.from({length:7},(_,r)=>Array.from({length:11},(_,c)=>({r,c,walkable:true,
        walls:{top:r===0,bottom:r===6,left:c===0,right:c===10}})));
      gameState.walls=[];
      const [me,other,last]=gameState.tanks;
      for(const [slot,t] of gameState.tanks.entries())Object.assign(t,{x:100+slot*100,y:100+slot*30,angle:0,turretAngle:0,shieldTimer:0,fireTimer:0});
      roundGrid=createArenaGrid(gameState.grid,size,gameState.tanks,13);
      gameState.phase='playing';gameState.physicsTickCount=1;
      const look={},memory={world:true};
      function read(field,selectors={}){
        const context=mazeContext(me,other,{});
        return worldValue({field,...selectors},me,other,memory,context,look,gameState.physicsTickCount);
      }
      function action(doAction){
        roundMemory[0]={...roundMemory[0],strategy:{...strategy,rules:[],fallback:doAction},world:true,looks:[],until:0,rule:-1};
        rankedAction(me,FIXED_DT);
      }
      const steeringMemory={};
      function steer(requested,resume={move:1,turn:0}){
        return steerEvade(me,steeringMemory,gameState.physicsTickCount,requested,resume);
      }
      return {me,other,last,state:gameState,read,action,size,steer,refresh:()=>{gameState.physicsTickCount++;buildBulletTrajectories();},
        preview:angle=>previewGameShot(gameState,me,angle,other.id),
        actual:(angle,ticks)=>{me.angle=angle;updateTankAI=()=>{};fireTankWeapon(me);
          for(let i=0;i<ticks;i++)stepPhysics(FIXED_DT);return replayObserver.evidence().deaths.at(-1);}};
    }`;
  const file=join(directory,'fixture.mjs');
  await writeFile(file,engine+hooks);
  ({fixture}=await import(pathToFileURL(file)));
});
after(async()=>{if(directory)await rm(directory,{recursive:true,force:true});});

test('new v2 observations and valid selector/action combinations pass through submission',()=>{
  for(const [field,definition] of Object.entries(WORLD_FIELDS)){
    const value=definition.enum?.[0]??(definition.type==='boolean'?false:0);
    assert.doesNotThrow(()=>strategyData(JSON.stringify({...simple,rules:[{when:[{field,op:'eq',value}],do:hold}]})),field);
  }
  for(const doAction of [{move:'toCell',cell:76,shoot:'safe'},{move:'evade',evadeDirection:'right',bulletIndex:255,shoot:'never'}])
    assert.doesNotThrow(()=>strategyData(JSON.stringify({...simple,fallback:doAction})));
  for(const extra of [{move:'toCell'},{move:'toCell',cell:77},{move:'hold',cell:2},{move:'hold',evadeDirection:'left'},{move:'evade',bulletIndex:3}])
    assert.throws(()=>strategyData(JSON.stringify({...simple,fallback:{...hold,...extra}})),{status:422});
});

test('participant slots, two sorted projectiles, pickup lifetime and maze positions are observable',()=>{
  const {state,me,other,last,read,refresh,action,size}=fixture(simple);
  const pellet=(x,y,vx,vy,ownerId)=>({x,y,vx,vy,ownerId,type:'normal',radius:3,life:3,age:1});
  const a=pellet(104,100,0,175,2),b=pellet(100,104,175,0,1);
  state.bullets=[a,b];
  state.powerups=[{x:200,y:50,type:'laser',expiresAt:61}];
  Object.assign(other,{velocityX:-30,velocityY:40,weapon:'laser',turretAngle:Math.atan2(me.y-other.y,me.x-other.x),fireTimer:0.25});
  last.alive=false;
  assert.deepEqual(['bulletOwner','bulletHeadingDeg','bulletDistancePx'].map(f=>read(f,{index:1})),[1,0,4]);
  assert.equal(read('bulletOwner'),2);
  assert.equal(read('bulletX',{index:2}),null);
  assert.equal(read('tankSpeedPx',{slot:1}),50);
  assert.equal(read('tankAlive',{slot:2}),false);
  assert.equal(read('enemyCooldownMs'),250);
  assert.equal(read('enemyAimingAtMe'),true);
  assert.equal(read('itemLifeMs'),1000);
  assert.equal(read('itemType'),'laser');
  assert.equal(read('cellWallTop',{cell:0}),true);
  assert.equal(read('cellPathCells',{cell:0}),Math.floor(me.x/size)+Math.floor(me.y/size));
  const startAngle=me.angle;
  state.bullets=[b];refresh();
  action({move:'evade',shoot:'never',evadeDirection:'left'});
  const left=me.angle;
  me.angle=startAngle;refresh();
  action({move:'evade',shoot:'never',evadeDirection:'right'});
  assert.ok(Math.sin(left)<0 && Math.sin(me.angle)>0);
  state.bullets=[];refresh();
  me.angle=0;me.x=size*1.5;me.y=size*1.5;
  const before=me.x;action({move:'toCell',cell:13,shoot:'never'});
  assert.ok(me.x>before);
  state.walls=[{x1:170,y1:0,x2:170,y2:300}];refresh();
  assert.equal(read('enemyAimingAtMe'),false);
  assert.equal(read('wallX1'),170);
  assert.ok(Number.isFinite(read('coverX')) && read('coverDistancePx')>0);
});

test('evade steers through a passing pellet, rechecks crossing and reflected pellets, then releases pursuit',()=>{
  // The tank faces east. A pellet travels south across its current cell.
  const evade={move:'evade',shoot:'never'};
  const pellet=(x,y,vx,vy)=>({x,y,vx,vy,ownerId:1,type:'normal',radius:3,age:1,life:2});
  for(const scenario of ['passing','crossing','reflection']){
    const {state,me,other,last,refresh,steer}=fixture(simple);
    other.x=500;last.x=600;
    state.bullets=[pellet(98,55,0,175)];
    refresh();
    const start=steer(evade);
    assert.equal(start.event.reason,'start');
    assert.equal(start.command.move,1);
    if(scenario==='crossing')state.bullets.push(pellet(128,55,0,175));
    if(scenario==='reflection'){
      state.walls=[{x1:145,y1:40,x2:145,y2:180}];
      state.bullets=[pellet(126,100,175,0)];
    }
    refresh();
    const next=steer(evade);
    if(scenario==='passing')assert.equal(next.command.move,start.command.move);
    else assert.notDeepEqual(next.command,start.command,scenario);
    assert.equal(me.x,100);
    state.bullets=[];refresh();
    const end=steer(null,{move:1,turn:.4});
    assert.deepEqual(end,{command:{move:1,turn:.4},event:{reason:'resume-safe',drive:1,turn:.4}});
  }
});

test('a stationary 72-tick preview agrees with arcade collisions and distinguishes unfinished and unavailable',()=>{
  for(const scenario of ['self','enemy','bounceEnemy','shield','clear','windowEnd','unavailable']){
    const {me,other,last,state,preview,actual}=fixture(simple);
    last.alive=false;
    Object.assign(other,{x:scenario==='enemy'||scenario==='shield'?180:550,y:100,shieldTimer:scenario==='shield'?1.5:0});
    if(scenario==='self')state.walls.push({x1:185,y1:0,x2:185,y2:300});
    if(scenario==='unavailable')me.fireTimer=1;
    let angle=0;
    if(scenario==='clear'){me.weapon='laser';other.y=320;}
    if(scenario==='bounceEnemy'){
      angle=Math.PI/4;
      state.walls.push({x1:60,y1:155,x2:280,y2:155});
      Object.assign(other,{x:210,y:90});
    }
    const snapshot=JSON.stringify([state.tanks,state.bullets,state.gameplaySeed]);
    const p=preview(angle);
    assert.equal(p.shotOutcome,scenario==='bounceEnemy'?'enemy':scenario);
    assert.equal(JSON.stringify([state.tanks,state.bullets,state.gameplaySeed]),snapshot);
    if(scenario==='unavailable'){assert.equal(p.shotWouldHitSelf,undefined);continue;}
    assert.equal(p.shotWouldHitSelf,scenario==='self');
    assert.equal(p.shotBounces,['self','bounceEnemy'].includes(scenario)?1:0);
    const death=actual(angle,72);
    if(['self','enemy','bounceEnemy'].includes(scenario)){
      assert.equal(death.victim,scenario==='self'?0:1);
      assert.equal(death.reflected,Boolean(p.shotBounces));
    }else if(scenario==='windowEnd'){
      assert.ok(state.bullets.length);
      assert.equal(state.bullets[0].x,p.shotEndX);
    }else assert.equal(other.alive,true);
  }
});

test('long risk sees an incoming sprite beyond the old window',()=>{
  const {me,read,state,refresh}=fixture(simple);
  state.bullets=[{x:me.x+175,y:me.y,vx:-175,vy:0,type:'normal',ownerId:1,radius:3,age:0,life:3}];
  refresh();
  assert.ok(read('longHoldRisk')>=60);
  state.bullets=[];refresh();
  assert.equal(read('longHoldRisk'),0);
});

test('candidate dry-run explains actual evade controls while public frames contain no private decisions',()=>{
  const entries=[EXAMPLE,bots[0].strategy,bots[1].strategy].map((strategy,slot)=>({slot,strategy}));
  const run=simulateRound(entries,6,[0,1,2],{reviewSlots:[0],fullTrace:true});
  const input=run.trainingReports[0].inputs.find(i=>i.steering?.reason==='start');
  assert.ok(input);
  assert.deepEqual(input.steering,run.decisions[0].find(e=>e.tick===input.tick).steering);
  assert.deepEqual(run.trainingReports.slice(1),[null,null]);
  assert.ok(run.frames.every(f=>!Object.hasOwn(f,'steering')));
});

test('prior v1 and v2 ranked recordings and private traces reproduce the pre-extension engine',()=>{
  const hashes=['cdf38c0f41808c890c2690aacdc0e13e609782131f942c854d3c52628666f880','5c3bcd38b72bc55ff76e60b8e7b70c0bdc300c7a19a0f2ff1a3451bd0e9a71fb',
    '6ba68c640e73fde79f732d5c44540aaf4964732d0e4995bc6f55939b96f24b83'];
  for(const [i,candidate] of [LEGACY_EXAMPLE,EXAMPLE,bots[2].strategy].entries()){
    const entries=[candidate,bots[0].strategy,bots[1].strategy].map((strategy,slot)=>({strategy,slot}));
    const result=simulateRound(entries,7001+i,[2,0,1],{stableEvade:false,reviewSlots:[0],fullTrace:true});
    assert.equal(createHash('sha256').update(JSON.stringify(result)).digest('hex'),hashes[i]);
  }
});
