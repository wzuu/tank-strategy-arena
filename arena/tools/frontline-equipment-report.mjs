// Rebuild reports from the archived tournament. The clock probe calls attack
// against a fixed target and does not run, settle or count another match.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {attack,HZ,weaponPhysics} from '../src/frontline-engine-combat.mjs';
import {fields,totals,profile,equipmentVersions,combatJobs} from './frontline-equipment.mjs';

const file=name=>new URL('../../docs/issue-85/'+name,import.meta.url);
const load=name=>readFileSync(file(name),'utf8').trim();
const inputs=load('equipment.jsonl').split('\n').map(JSON.parse);
const configs=JSON.parse(load('configs.json')),teams=JSON.parse(load('teams.json'));
const labels=[...new Set(inputs.map(j=>j.label))];
const weapons=Object.keys(profile);
const digits=n=>Number(n.toFixed(4));
const divide=(a,b)=>b?digits(a/b):'';
const toSeconds=t=>divide(t,HZ);
const at=(m,label)=>inputs.filter(j=>j.m===m&&j.label===label);
const slots=j=>j.teams.flatMap(id=>teams[id].slots);
const which=(weapon,mode,slot,i)=>mode==='slot'?i===0:
  slot.weapon===weapon&&(mode!=='all'||i<5);

function validate(){
  assert.equal(labels.length,34);
  for(const m of [0,1,2,3]){
    const control=at(m,'slot.shield');
    const scheduled=combatJobs(m);
    for(const label of labels){
      const trial=at(m,label);
      assert.deepEqual(trial.map(j=>j.first).sort(),[0,1]);
      for(const j of trial){
        assert.equal(j.version,equipmentVersions[m]);
        const archived=scheduled.find(a=>a.label===j.label&&a.first===j.first);
        assert.deepEqual(j.teams.map(k=>teams[k]),archived.teams);
        assert.deepEqual(j.patch,archived.patch);
        const base=control.find(b=>b.first===j.first);
        assert.equal(j.seed,base.seed);
        assert.equal(j.version,base.version);
        assert.equal(j.teams[1],base.teams[1]);
        if(label.startsWith('slot.')||label.startsWith('all.')){
          const original=teams[base.teams[0]],current=teams[j.teams[0]];
          assert.deepEqual(current.command,original.command);
          for(const [i,s] of current.slots.entries()){
            const source=original.slots[i];
            assert.deepEqual(s.strategy,source.strategy);
            assert.deepEqual(s.talents,source.talents);
            if(label.startsWith('slot.')){
              if(i===0)assert.deepEqual(s.effects,source.effects);
              else assert.deepEqual(s,source);
            }
          }
        }else{
          assert.deepEqual(j.teams,base.teams);
          const [weapon,param]=label.split('.');
          assert.deepEqual(Object.keys(j.patch.equipment),[weapon]);
          assert.deepEqual(Object.keys(j.patch.equipment[weapon]),[param]);
          if(m<2&&weapon==='shotgun'&&param==='reload')
            assert.equal(j.patch.captureEquipment.shotgun.reload,j.patch.equipment.shotgun.reload);
        }
        if(j.unfinished)continue;
        assert.equal(j.score[j.win],2);
        for(const r of j.rounds){
          assert.equal(r.combat.length,10);
          for(const [counts,...ranges] of r.combat){
            assert.equal(counts.length,totals.length);
            assert.ok(counts.every(x=>Number.isInteger(x)&&x>=0));
            for(const a of ranges){
              assert.equal(a.length,fields.length);
              assert.ok(a.every(x=>Number.isInteger(x)&&x>=0));
              assert.ok(a[0]>=a[1]&&a[1]<=a[2]&&a[2]<=a[3]&&a[3]>=a[4]&&a[4]>=a[5]);
            }
          }
        }
      }
    }
  }
}
function merge(rows,columns){
  return Object.fromEntries(columns.map((k,i)=>{
    const xs=rows.map(row=>row[i]);
    return [k,k.startsWith('min')?Math.min(...xs.filter(Boolean),Infinity):xs.reduce((a,b)=>a+b,0)];
  }));
}
function byDistance(samples){
  const d=merge(samples,fields);
  return {fire:d.fire,hitVolleys:d.hitVolleys,hitProjectiles:d.hitProjectiles,damage:d.damage,kills:d.kills,
    timedKills:d.timedKills,meanKillSec:divide(d.killTicks,HZ*d.timedKills),
    reloads:d.reloads,reloadSec:toSeconds(d.reloadTicks),avgReloadSec:divide(d.reloadTicks,HZ*d.reloads),
    minBurstSec:isFinite(d.minBurst)?toSeconds(d.minBurst):'',
    minAfterReloadSec:isFinite(d.minAfterReload)?toSeconds(d.minAfterReload):''};
}

function clock(j,slot){
  const {weapon:w,effects}=slot,cfg=configs[j.version];
  const equipment=weaponPhysics(cfg.equipment),param=equipment[w];
  Object.assign(param,j.patch.equipment?.[w]);
  if(cfg.map.mode==='capture')Object.assign(param,cfg.captureEquipment?.[w],j.patch.captureEquipment?.[w]);
  if(w==='shield')return {blocks:param.blocks,cooldown:param.cooldown};
  const fires=[];
  const tank={weapon:w,effects,ammo:param.size,turret:0,x:0,y:0,reloadUntil:0,nextFire:0};
  const round={rules:{equipment,onCombat:(type,r)=>{if(type==='fire')fires.push(r.tick-1);}},
    volley:0,projectiles:[]};
  for(let tick=1;tick<60*HZ&&fires.length<param.size+1;tick++){
    round.tick=tick;
    attack(round,cfg.map,tank,{fire:true},{x:5,y:0},[]);
    round.projectiles.length=0;
  }
  assert.equal(fires.length,param.size+1);
  return {interval:param.interval,reload:param.reload,
    reloadTicks:Math.ceil(param.reload*effects.reload*HZ),speed:param.speed||'',
    appliedSpeed:param.speed?digits(param.speed*effects.projectileSpeed):'',
    lifetimeTicks:param.life?Math.ceil(param.life*HZ):'',fireTicks:fires.join('|')};
}
function summarize(m,label,jobs,stats,bins,clocks){
  const [mode,name]=label.split('.');
  const weapon=weapons.includes(mode)?mode:name;
  const eligible=jobs.filter(j=>!j.unfinished);
  const seen=new Set(),observed=[];
  let paired=0,gains=0,losses=0,sameLegs=0;
  for(const j of eligible){
    const base=at(j.m,'slot.shield').find(b=>b.first===j.first);
    if(!base.unfinished){
      paired++;
      if(j.win===0&&base.win===1)gains++;
      if(j.win===1&&base.win===0)losses++;
    }
    for(const [i,r] of j.rounds.slice(0,2).entries()){
      if(!base.unfinished&&r.hash===base.rounds[i].hash)sameLegs++;
      if(seen.has(r.hash))continue;
      seen.add(r.hash);
      for(const [i,s] of slots(j).entries())if(which(weapon,mode,s,i))observed.push(r.combat[i]);
    }
  }
  const c=merge(observed.map(v=>v[0]),totals);
  const main={map:m,label,weapon};
  const combined=byDistance(observed.flatMap(v=>v.slice(1)));
  stats.push({...main,matches:eligible.length,windWins:eligible.filter(j=>j.win===0).length,
    firstWins:eligible.filter(j=>j.win===j.first).length,paired,gains,losses,sameLegs,
    legs:seen.size,duplicateLegs:eligible.length*2-seen.size,
    aliveSec:toSeconds(c.alive),insideSec:toSeconds(c.inside),entries:c.entries,secured:c.secured,
    raised:c.raised,blocks:c.blocks,coverAllySec:toSeconds(c.cover),lastShieldSec:toSeconds(c.lastShield),
    ...combined,killsPerMin:divide(combined.kills*60*HZ,c.alive),damagePerMin:divide(combined.damage*60*HZ,c.alive)});
  if(weapon!=='shield')for(const [i,range] of ['near','middle','far'].entries()){
    bins.push({...main,range,...byDistance(observed.map(v=>v[i+1]))});
  }
  if(m===0||m===2){
    const j=jobs[0];
    const probes=new Set();
    for(const [i,s] of slots(j).entries())if(which(weapon,mode,s,i)){
      const info=clock(j,s),key=JSON.stringify(info);
      if(probes.has(key))continue;
      probes.add(key);
      clocks.push({mode:m===0?'capture':'escort',label,weapon,
        blocks:'',cooldown:'',interval:'',reload:'',reloadTicks:'',speed:'',appliedSpeed:'',lifetimeTicks:'',fireTicks:'',...info});
    }
  }
}
function write(name,rows){
  const cols=Object.keys(rows[0]);
  const values=rows.map(r=>cols.map(k=>r[k]).join(','));
  writeFileSync(file('equipment-'+name+'.csv'),[cols.join(','),...values].join('\n')+'\n');
}
validate();
const stats=[],bins=[],clocks=[];
for(const m of ['all',0,1,2,3]){
  const jobs=label=>inputs.filter(j=>(m==='all'||m===j.m)&&j.label===label);
  for(const w of weapons)summarize(m,'base.'+w,jobs('slot.shield'),stats,bins,clocks);
  for(const label of labels)summarize(m,label,jobs(label),stats,bins,clocks);
}
write('summary',stats);
write('range',bins);
write('clock',clocks);
console.log(inputs.length,'scheduled,',inputs.filter(j=>!j.unfinished).length,'completed,',stats.length,'rows');
