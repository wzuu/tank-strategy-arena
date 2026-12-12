import assert from 'node:assert/strict';
import test from 'node:test';
import {frontlineCandidate,frontlineBotCount} from '../src/frontline-bots.mjs';
import {validateFrontlineCommand} from '../src/frontline-command.mjs';
import {decideFrontline,drawFrontlineBot,frontlineEffects,frontlineRules,frontlineSquadExample,
  validateFrontlineStrategy,validateFrontlineTalents} from '../src/frontline-rules.mjs';

test('six squads in three tiers pin their full roster, command and five valid effective 30-point pages',()=>{
  const ids=new Set(),tiers=[];
  assert.equal(frontlineBotCount,6);
  for(let index=0;index<frontlineBotCount;index++){
    const team=drawFrontlineBot(index);
    assert.equal(validateFrontlineCommand(team.command),null);
    assert.equal(team.botVersion,frontlineCandidate(index,team.revision).botVersion);
    tiers.push(team.difficulty);
    ids.add(team.id);
    assert.deepEqual(drawFrontlineBot(index),team);
    assert.equal(team.slots.length,5);
    for(const [i,tank] of team.slots.entries()){
      assert.equal(tank.slot,i+1);
      assert.equal(tank.level,30);
      assert.equal(Object.values(tank.talents).reduce((a,b)=>a+b,0),30);
      assert.equal(validateFrontlineTalents(tank.talents,tank.level),null);
      assert.equal(validateFrontlineStrategy(tank.strategy),null);
      assert.deepEqual(tank.effects,frontlineEffects(tank.talents,tank.weapon));
      assert.ok(Object.keys(tank.talents).every(id=>frontlineRules.talents.find(n=>n.id===id)?.weapons.includes(tank.weapon)));
      assert.ok(tank.effects.speed>1);
    }
  }
  assert.equal(ids.size,6);
  assert.deepEqual(tiers.sort(),['一般','一般','入门','入门','新手','新手'].sort());
});

const observation={mode:'capture',role:'attack',hp:3,ammo:4,onObjective:false,
  allyOnObjective:0,enemyOnObjective:0,visibleEnemies:[],allies:[],overtime:false,
  shieldActive:false,allyShieldActive:false,threatenedFlank:false,nearbyAlly:false};
test('five system identities make their signature choices using only shared observations',()=>{
  const action=(team,slot,extra={})=>decideFrontline(drawFrontlineBot(team).slots[slot-1].strategy,{...observation,slot,...extra});
  assert.equal(action(0,1).shield,true);
  assert.equal(action(0,5,{allyShieldActive:true}).shield,false);
  assert.equal(action(1,5).route,'right');
  assert.equal(action(1,5,{threatenedFlank:true}).route,'direct');
  assert.notEqual(action(2,1).route,action(2,2).route);
  assert.notEqual(action(3,1).route,action(3,2).route);
  assert.equal(action(4,1,{hp:1,onObjective:true,allyOnObjective:1}).move,'objective');
  assert.equal(action(4,1,{hp:1,onObjective:true,allyOnObjective:2}).move,'health');
  assert.equal(action(4,1,{hp:1,onObjective:true,allyOnObjective:1,overtime:true}).move,'objective');
});

test('schema rejects unknown modes and impossible conditions, preserves supported five-slot files',()=>{
  for(const strategy of frontlineSquadExample)assert.equal(validateFrontlineStrategy(strategy),null);
  assert.match(validateFrontlineStrategy({version:'polar-v1'}),/模式/);
  const bad={version:'frontline-v1',rules:[{when:[{field:'opponentStrategy',op:'eq',value:1}],do:{move:'enemy'}}],fallback:{move:'hold'}};
  assert.ok(validateFrontlineStrategy(bad));
  assert.ok(validateFrontlineStrategy({...bad,rules:[],fallback:{move:'position'}}));
  assert.ok(validateFrontlineStrategy({...bad,rules:[],fallback:{move:'ally'}}));
  assert.equal(validateFrontlineStrategy({...bad,rules:[],fallback:{move:'position',position:{x:108,y:60}}}),null);
  assert.ok(validateFrontlineTalents({body7:3},30));
  assert.ok(validateFrontlineTalents({body1:2},1));
});

test('slot conditions use observed allies and visible enemies; unknown values never satisfy a condition',()=>{
  const s={version:'frontline-v1',rules:[{when:[{field:'hp',source:'enemy',slot:5,op:'lte',value:1}],do:{move:'enemy'}},
    {when:[{field:'intent',source:'ally',slot:2,op:'eq',value:'health'}],do:{move:'objective'}}],fallback:{move:'hold'}};
  assert.equal(validateFrontlineStrategy(s),null);
  assert.equal(decideFrontline(s,observation).move,'hold');
  assert.equal(decideFrontline(s,{...observation,allies:[{slot:2,intent:'health'}]}).move,'objective');
  assert.equal(decideFrontline(s,{...observation,visibleEnemies:[{slot:5,hp:1}]}).move,'enemy');
});

test('map intelligence distinguishes an unknown pack from an observed empty pack',()=>{
  const s={version:'frontline-v1',rules:[
    {when:[{field:'packAvailable',packId:'well',op:'eq',value:false}],do:{move:'hold'}},
    {when:[{field:'seenAt',source:'lastKnown',slot:5,op:'gte',value:30},
      {field:'x',source:'lastKnown',slot:5,op:'gte',value:20}],do:{move:'intercept'}},
    {when:[{field:'objectiveDirection',op:'eq',value:'contested'},
      {field:'objectiveProgress',op:'gte',value:7}],do:{move:'objective'}}],fallback:{move:'flank'}};
  assert.equal(validateFrontlineStrategy(s),null);
  const view={...observation,packs:[{id:'well',available:null}]};
  assert.equal(decideFrontline(s,view).move,'flank');
  assert.equal(decideFrontline(s,{...view,packs:[{id:'well',available:false}]}).move,'hold');
  assert.equal(decideFrontline(s,{...view,lastKnown:[{slot:5,t:32,x:21}]}).move,'intercept');
  assert.equal(decideFrontline(s,{...view,objective:{direction:'contested',progress:8}}).move,'objective');
});
