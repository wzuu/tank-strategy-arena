// Offline paired trials. The production worker never installs this observer.
import {createHash} from 'node:crypto';
import snapshots from '../../docs/issue-85/configs.json' with {type:'json'};
import teams from '../../docs/issue-85/teams.json' with {type:'json'};
import {legacyFrontlineEffects} from '../src/frontline-talents.mjs';
import {distance} from '../src/frontline-maps.mjs';
import {HZ,isVisible} from '../src/frontline-engine-combat.mjs';
import {BODY,SHIELD,rayCircle} from '../src/frontline-physics.mjs';

// Keep the pre-tuning roster and parameters even when the live balance changes.
const original=()=>structuredClone(teams['18b692fbedce8ee4']);
const opponent=()=>structuredClone(teams['6edd21dc1c3c7b2a']);
export const equipmentVersions=['fb7f51b85d3cd53c','665681f710da84a2','499d9d232e314b9a','10e6aac17de9a7b2'];
export function combatSnapshot(m){
  const {map,engine,...cfg}=structuredClone(snapshots[equipmentVersions[m]]);
  return {mapSnapshot:map,rulesSnapshot:{...cfg,projectilePaths:true}};
}

export const profile={
  shotgun:{interval:1,reload:1,speed:31},
  machinegun:{interval:.5,reload:5,speed:32},
  laser:{reload:1.5},
  homing:{interval:2,reload:2,speed:18,life:3},
  shield:{blocks:5,cooldown:10}
};
function candidate(weapon,all){
  const team=original();
  // Slot 1's original shield strategy requests both shield and fire and uses
  // only universally applicable talents. No other rule changes on substitution.
  for(const slot of all?team.slots:[team.slots[0]]){
    slot.weapon=weapon;
    slot.effects=legacyFrontlineEffects(slot.talents,weapon);
  }
  team.botVersion=createHash('sha256').update(JSON.stringify([team.command,team.slots])).digest('hex').slice(0,16);
  return team;
}
export function combatJobs(m){
  const jobs=[];
  function pair(label,team,patch={}){
    for(const first of [0,1])jobs.push({label,teams:[structuredClone(team),opponent()],first,patch:structuredClone(patch)});
  }
  const capture=m<2;
  for(const [weapon,params] of Object.entries(profile)){
    pair('slot.'+weapon,candidate(weapon,false));
    for(const [key,base] of Object.entries(params)){
      const override=capture&&weapon==='shotgun'&&key==='reload';
      const current=override?1.5:base;
      for(const sign of [-1,1]){
        const value=key==='blocks'?current+sign:key==='speed'?Math.round(current*(10+sign))/10:
          Math.round(current*HZ*(10+sign)/10)/HZ;
        const patch={equipment:{[weapon]:{[key]:value}}};
        if(override)patch.captureEquipment={shotgun:{reload:value}};
        pair([weapon,key,sign<0?'lo':'hi'].join('.'),original(),patch);
      }
    }
  }
  for(const weapon of ['shotgun','homing','machinegun'])pair('all.'+weapon,candidate(weapon,true));
  return jobs;
}

const logs=new WeakMap();
const ticks=t=>Math.round(t*HZ);
const zeros=n=>Array(n).fill(0);

// The only production touchpoints are optional calls on the in-memory rule copy.
// Capture event values immediately so no tank references survive a simulation step.
export function watchCombat(state){
  const log=new Map();
  logs.set(state,log);
  Object.defineProperty(state.rules,'onCombat',{value(type,r,t,arg,enemy){
    if(!log.has(r.number))log.set(r.number,[]);
    const line=[type,r.tick,t.id];
    if(type==='fire')line.push(arg,enemy.id,distance(t,enemy),t.weapon==='shotgun');
    if(type==='hit')line.push(arg.volley,t.hp);
    if(type==='reload')line.push(t.reloadUntil);
    log.get(r.number).push(line);
  }});
}

export const fields=['fire','hitVolleys','hitProjectiles','damage','kills','timedKills','killTicks',
  'reloads','reloadTicks','minGap','minAfterReload','minBurst'];
export const totals=['alive','inside','entries','secured','raised','blocks','cover','lastShield'];
function record(){
  return {ranges:[zeros(fields.length),zeros(fields.length),zeros(fields.length)],counts:zeros(totals.length)};
}
function minimum(row,i,value){
  if(!row[i]||row[i]>value)row[i]=value;
}
function attribute(log,end,records){
  const volleys=new Map(),recent=new Map(),blockTimes=new Map();
  for(const [type,t,id,key,arg,d,pellets] of log){
    const rec=records.get(id);
    if(type==='fire'){
      const r=rec.ranges[d<=7?0:d<=15?1:2];
      r[0]++;
      const prev=recent.get(id);
      if(prev){
        minimum(r,9,t-prev.t);
        minimum(r,prev.reloading?10:11,t-prev.t);
      }
      const v={r,t,pellets,target:arg,first:prev?.target===arg&&t-prev.t<=3*HZ?prev.first:t};
      recent.set(id,v);
      volleys.set(key,v);
    }else if(type==='hit'){
      const v=volleys.get(key),r=v.r;
      if(!v.hit){r[1]++;v.hit=true;}
      // The beam is one projectile even when it damages several distinct tanks.
      if(!v.projectile||v.pellets){r[2]++;v.projectile=true;}
      r[3]++;
      if(!arg){
        r[4]++;
        if(v.target===id){r[5]++;r[6]+=t-v.first;}
        const victim=recent.get(id);
        if(victim?.reloadEnd>t)victim.r[8]-=victim.reloadEnd-t;
        recent.delete(id);
      }
    }else if(type==='reload'){
      const v=recent.get(id);
      v.reloading=true;
      v.reloadEnd=Math.min(end,key);
      v.r[7]++;
      v.r[8]+=v.reloadEnd-t;
    }else if(type==='shield'){
      rec.counts[4]++;
    }else if(type==='block'){
      rec.counts[5]++;
      if(!blockTimes.has(id))blockTimes.set(id,[]);
      blockTimes.get(id).push(t);
    }
  }
  return blockTimes;
}

// Geometric cover sample: if the enemy fired at the ally's center, would
// this shield be first in the way? Count each ally at most once per shield.
function covers(map,objective,live,s,ally){
  return live.some(e=>{
    if(e.teamId===s.teamId||e.weapon==='shield'||!isVisible(map,e,ally))return false;
    const len=distance(e,ally),dir={x:(ally.x-e.x)/len,y:(ally.y-e.y)/len};
    const hit=rayCircle(e,dir,s,SHIELD,len-BODY);
    if(!hit)return false;
    if(map.mode==='escort'&&rayCircle(e,dir,objective.pos,map.cartBodyRadius,hit.t))return false;
    return !live.some(other=>other!==s&&other.teamId===s.teamId&&rayCircle(e,dir,other,other.shield?SHIELD:BODY,hit.t));
  });
}
function objectiveStats(map,round,records,blockTimes){
  const radius=map.mode==='escort'?map.cartRadius:map.target.r;
  let group=null;
  for(let i=0;i<round.frames.length;i++){
    const {t,tanks,objective:o}=round.frames[i];
    const dt=ticks(round.frames[i+1]?.t??t)-ticks(t);
    const live=tanks.filter(a=>a.hp>0),inside=live.filter(a=>distance(a,o.pos)<=radius+1e-8);
    const contested=o.red>0&&o.blue>0;
    if(contested&&!group){
      group={first:inside,t:ticks(t)};
      for(const a of inside)records.get(a.id).counts[2]++;
    }else if(!contested&&group){
      for(const a of group.first)if(inside.some(b=>b.teamId===a.teamId))records.get(a.id).counts[3]++;
      group=null;
    }
    for(const a of live){
      const c=records.get(a.id).counts;
      c[0]+=dt;
      if(inside.includes(a))c[1]+=dt;
      if(a.weapon!=='shield')continue;
      if(a.shield)for(const b of live)if(a!==b&&a.teamId===b.teamId&&covers(map,o,live,a,b))c[6]+=dt;
      if(group&&inside.includes(a)&&!inside.some(b=>a!==b&&a.teamId===b.teamId)&&
        blockTimes.get(a.id)?.some(k=>k>=group.t&&k<=ticks(t)))c[7]+=dt;
    }
  }
}
export function combatStats(state,round){
  const log=logs.get(state)?.get(round.number)??[];
  if(log.filter(e=>e[0]==='hit').length!==round.events.filter(e=>e.type==='hit').length)
    throw Error('Incomplete combat observations');
  const records=new Map(state.teams.flatMap(team=>team.slots.map(slot=>[team.id+'/'+slot.slot,record()])));
  const times=attribute(log,ticks(round.duration),records);
  objectiveStats(state.map,round,records,times);
  return [...records.values()].map(v=>[v.counts,...v.ranges]);
}
