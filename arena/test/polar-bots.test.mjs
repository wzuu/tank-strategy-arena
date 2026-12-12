import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import bots from '../src/polar-bots.json' with {type:'json'};
import {drawPolarBots} from '../src/polar-bots.mjs';
import {polarParticipantLabel} from '../public/match-view.mjs';
import {readsPolarZone} from '../src/polar-compatibility.mjs';
import {findSystemOpponent,rankedSystemOpponents} from '../src/system-opponents.mjs';
import {validateTalents} from '../public/polar-rules.mjs';
import validate from '../public/generated/validate-polar.mjs';

test('the twelve brawl-only system presets invest 21+9 points in distinct legal polar strategies',()=>{
  const names=['赤线','回声','白炽','裂冰','磐石','倒影','雪橇','折峰','双匣','钟摆','截流','霜袋'];
  assert.deepEqual(bots.map(b=>b.name),names);
  assert.equal(new Set(bots.map(b=>b.id)).size,12);
  const allocations=[[21,9,0],[21,9,0],[21,0,9],[21,0,9],[9,21,0],[9,21,0],
    [0,21,9],[9,21,0],[9,0,21],[0,9,21],[0,9,21],[9,0,21]];
  for(const [i,bot] of bots.entries()){
    assert.equal(bot.id,'polar-bot-'+String(i+1).padStart(2,'0'));
    assert.equal(bot.level,30);
    assert.equal(validateTalents(bot.talents,30),null);
    const trees=['fire','body','tactic'];
    assert.deepEqual(trees.map(tree=>Object.entries(bot.talents).filter(([id])=>id.startsWith(tree))
      .reduce((sum,[,n])=>sum+n,0)),allocations[i]);
    assert.equal(bot.talents[trees[Math.floor(i/4)]+'13'],1);
    assert.equal(validate(bot.strategy),true);
    assert.equal(bot.strategy.version,'polar-v1');
    assert.equal(findSystemOpponent(bot.id),null);
  }
  assert.deepEqual(rankedSystemOpponents.map(b=>b.id),
    ['doubao2.1-v1','muse1.3-v1','grok4.7-v1','deepseek4.1flash-v1']);
});

test('survival tiers span all talent families and preserve ungraded historical identities',()=>{
  assert.equal(new Set(bots.map(b=>JSON.stringify(b.strategy))).size,12);
  for(const difficulty of ['新手','入门','一般']){
    const group=bots.filter(b=>b.difficulty===difficulty);
    assert.equal(group.length,4);
    for(const tree of ['fire','body','tactic'])assert.ok(group.some(b=>b.talents[tree+'13']===1));
    for(const {strategy} of group){
      assert.ok(!strategy.rules.some(r=>r.when.some(readsPolarZone)));
      assert.ok(strategy.rules.some(r=>r.do.move==='collect' && ['smallHealth','largeHealth'].includes(r.do.powerup)));
    }
  }
  const bot=drawPolarBots(83,1)[0];
  assert.equal(polarParticipantLabel(bot),bot.name+' · 人机 · '+bot.difficulty);
  assert.equal(polarParticipantLabel({...bot,difficulty:null}),bot.name+' · 人机');
  assert.equal(polarParticipantLabel({...bot,role:'passive'}),bot.name);
});

test('seeded draws use the full roster without repeat or branch quotas',()=>{
  const seen=new Set(),counts=new Map();
  let fourFromOne=false;
  assert.deepEqual(drawPolarBots(76,0),[]);
  for(let seed=1;seed<=256;seed++){
    const draw=drawPolarBots(seed,5),ids=draw.map(b=>b.botId);
    assert.equal(new Set(ids).size,5);
    assert.deepEqual(drawPolarBots(seed,2).map(b=>b.botId),ids.slice(0,2));
    for(const bot of draw){
      seen.add(bot.botId);
      counts.set(bot.botId,(counts.get(bot.botId)??0)+1);
      const preset=bots.find(b=>b.id===bot.botId);
      assert.equal(bot.userId,null);assert.equal(bot.level,30);
      assert.ok(bot.strategyVersion.startsWith(preset.id+'-'));
      assert.equal(bot.difficulty,preset.difficulty);
      assert.deepEqual(bot.talents,preset.talents);assert.deepEqual(bot.strategy,preset.strategy);
    }
    fourFromOne||=['fire','body','tactic'].some(t=>draw.filter(b=>b.talents[t+'13']).length===4);
  }
  assert.equal(seen.size,12);assert.equal(fourFromOne,true);
  for(const count of counts.values())assert.ok(count>60 && count<150);
});

test('fixed six-car groups and controlled leader state exercise the published bots and their actual decision trace',async()=>{
  // Inspect one otherwise rare eight-life boundary inside a test-only copy of
  // the built engine. The production engine exposes no state mutation API.
  const src=new URL('../public/generated/polar-engine.mjs',import.meta.url);
  const source=(await readFile(src,'utf8')).replace(/from '(\.{1,2}\/[^']+)'/g,(_,path)=>
    'from '+JSON.stringify(new URL(path,src).href));
  const probe=`
    export function survivalChecks(){
      const tick=2000;gameState.physicsTickCount=tick;
      const [t,b,c]=gameState.tanks;
      gameState.tanks.forEach(p=>{p.alive=false;});
      polarLoadout(t,tick-200);t.alive=true;t.hp=2;t.moving=true;
      Object.assign(t,roundGrid.center(starts[0]));
      const pack={...roundGrid.center(roundGrid.adjacent[starts[0]][0]),type:'smallHealth'};
      gameState.powerups=[pack];t.motion={x0:t.x,y0:t.y,x1:t.x+Math.sign(pack.x-t.x),y1:t.y+Math.sign(pack.y-t.y)};
      t.talents={tactic8:1,tactic10:1,tactic11:1,tactic12:1};t.lastHeal=tick-59;t.lastKill=tick-119;
      Object.assign(b,{alive:true,x:t.x+10,y:t.y});Object.assign(c,{alive:true,x:t.x+20,y:t.y});
      updatePolarMobility(t,{move:1},tick);
      const during=[t.mobility.forward/t.baseMobility.forward,t.mobility.turn/t.baseMobility.turn,polarTurretSpeed(t)/BASE.turretTurn];
      t.hp=3;c.alive=false;gameState.physicsTickCount++;
      updatePolarMobility(t,{move:1},tick+1);
      return [during,[t.mobility.forward/t.baseMobility.forward,t.mobility.turn/t.baseMobility.turn,polarTurretSpeed(t)/BASE.turretTurn]];
    }
    export function scenario(slot,leader,reserve=null,healthPack=false){
      const actor=gameState.tanks[slot];
      const tick=140*60+1;
      gameState.physicsTickCount=tick;
      gameState.bullets=[];gameState.bulletTrajectories=[];gameState.powerups=[];

      for(const tank of gameState.tanks){
        Object.assign(tank,roundGrid.center(starts[tank.id]));tank.lives=tank.id===leader?8:4;
        polarLoadout(tank,tick-120);tank.shieldTimer=0;tank.fireTimer=0;
      }
      if(reserve){
        Object.assign(actor,{weapon:'laser',reserve:{type:reserve,ammo:1},switchReady:0});
        Object.assign(gameState.tanks[leader],{x:actor.x+40,y:actor.y});
        gameState.physicsTickCount=1000;
      }
      if(healthPack){
        actor.hp=1;
        gameState.powerups=[{...roundGrid.center(starts[slot]),type:'largeHealth',expiresAt:tick+1800}];
      }
      const m=roundMemory[slot]=polarMemory(roundMemory[slot].strategy,actor);
      polarController(actor,FIXED_DT);
      return m.events.at(-1);
    }`;
  const dir=await mkdtemp(join(tmpdir(),'polar-roster-'));
  try{
    const fixture=join(dir,'scenario.mjs');
    await writeFile(fixture,source+probe);
    const {runPolarMatch,scenario,survivalChecks}=await import(pathToFileURL(fixture));
    for(const parity of [0,1]){
      const participants=bots.filter((b,i)=>i%2===parity),seed=451+parity;
      const r=runPolarMatch({seed,participants});
      assert.equal(r.standings.length,6);
      const kills=r.events.filter(e=>e.type==='kill');
      assert.ok(kills.length>0);
      for(const row of r.standings){
        assert.equal(row.kills,kills.filter(e=>e.killer===row.slot && e.victim!==row.slot).length);
      }
      assert.ok(r.durationTicks>=7200 && r.durationTicks<=14400);
      const trace=id=>r.decisions[participants.findIndex(b=>b.id===id)];
      if(parity===0){
        const replenish=scenario(0,1,null,true);
        assert.equal(replenish.move,'collect');
        assert.equal(replenish.observations.moveGoal.item,'largeHealth');
        assert.equal(scenario(4,1,'shotgun').switchReason,'reserve-weapon');
        assert.equal(scenario(5,1,'gatling').switchReason,'reserve-weapon');
        const d=scenario(5,1);
        assert.ok(participants[5].strategy.rules[d.rule].when.some(c=>c.target==='leader'));
        assert.equal(d.move,'pursue');assert.equal(d.aimTarget,1);
        assert.equal(d.observations.targetLives,8);
        assert.deepEqual(survivalChecks(),[[1.1,1.05,1.05],[1,1,1]]);
      }else{
        assert.ok(trace('polar-bot-02').some(d=>d.aim==='bounce' && d.shotType==='bounce' && d.fireReason==='fired'));
        assert.ok(trace('polar-bot-08').some(d=>d.move==='retreat' && d.hp===1));
      }
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});
