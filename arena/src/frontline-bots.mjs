import {createHash,randomInt} from 'node:crypto';
import {frontlineEffects,frontlineTalentVersion,sharedTurnEffects,sharedTurnVersion} from './frontline-talents.mjs';
import {candidate,receiveOrders,reliefDoctrine,objectiveRotation} from './frontline-doctrine.mjs';

const presets=[
  ['iron-curtain','铁帷推进队',['shield','machinegun','shotgun','laser','shield']],
  ['side-gate','侧门游骑队',['shield','machinegun','laser','homing','shotgun']],
  ['prism-crossfire','棱镜交叉队',['laser','laser','machinegun','homing','shield']],
  ['alley-assault','短巷突击队',['shotgun','shotgun','shield','homing','machinegun']],
  ['relay-watch','接力守时队',['shield','homing','machinegun','laser','shotgun']],
  ['wind-shift','逆风调度队',['shield','shotgun','laser','machinegun','homing']]
];
const eq=(field,value)=>({field,op:'eq',value});
const gte=(field,value)=>({field,op:'gte',value});
const role=side=>eq('role',side);
const mode=kind=>eq('mode',kind);
const order=(when,move,options={})=>({when,do:{move,...options}});
const objective={move:'objective',target:'objective',fire:true};

function tactics(team,slot,weapon){
  const ownShield=weapon==='shield';
  const useShield={shield:ownShield && team!=='iron-curtain'};
  const route=slot%2?'left':'right';
  const rules=[];
  if(team==='iron-curtain' && ownShield){
    if(slot===1){
      rules.push(order([role('defend'),eq('objectiveAlarm',false),mode('capture'),eq('allyShieldActive',false)],'cover',{route:'left',shield:true}),
        order([role('defend'),eq('objectiveAlarm',false),mode('capture')],'cover',{route:'left'}),
        order([role('defend'),eq('objectiveAlarm',false),mode('escort'),gte('allyOnObjective',1)],'intercept',{shield:true}));
    }
    if(slot===5){
      // The reserve deliberately waits at the opening; both cars share only team observations.
      rules.push(order([eq('allyShieldActive',true)],'objective'),
        order([gte('elapsed',2),eq('allyShieldActive',false)],'objective',{shield:true}),
        order([{field:'elapsed',op:'lt',value:2}],'objective'));
    }else rules.push(order([eq('allyShieldActive',false)],'objective',{shield:true}));
  }
  if(team==='side-gate' && slot===5){
    rules.push(order([role('defend'),eq('objectiveAlarm',true)],'objective'),
      order([eq('threatenedFlank',true)],'objective',{route:'direct'}),
      order([mode('escort'),role('attack')],'intercept',{route:'right'}),
      order([role('attack')],'flank',{route:'right'}),
      order([role('defend')],'cover',{route:'right'}));
  }
  if(team==='prism-crossfire' && slot<=2){
    rules.push(order([role('defend'),eq('objectiveAlarm',true),eq('allyOnObjective',0)],'objective',{route}),
      order([eq('hasFiringLine',true)],'hold',{route,target:'weakest'}),
      order([role('attack')],'flank',{route}),order([role('defend')],'cover',{route}));
  }
  if(team==='alley-assault' && slot<=2){
    rules.push(order([role('defend'),eq('objectiveAlarm',true),eq('allyOnObjective',0)],'objective',{route}),
      order([gte('visibleCount',1)],'enemy',{route,target:'weakest'}),
      order([mode('escort'),role('attack')],'intercept',{route}),
      order([role('attack')],'flank',{route}),order([role('defend')],'cover',{route}));
  }
  if(team==='relay-watch'){
    rules.push(order([eq('overtime',true),eq('onObjective',true),eq('allyOnObjective',1)],'objective',useShield),
      order([eq('hp',1),gte('allyOnObjective',2)],'health'),
      order([eq('onObjective',true),eq('allyOnObjective',1)],'objective',useShield),
      order([eq('allyOnObjective',0)],'objective',useShield));
    if(slot>2)rules.push(order([gte('allyOnObjective',2)],'cover',{route,...useShield}));
  }
  if(ownShield && !(team==='iron-curtain' && slot===5)){
    rules.push(order([eq('allyShieldActive',false),gte('visibleCount',1)],'objective',useShield));
  }
  rules.push(order([eq('hp',1),gte('allyOnObjective',2)],'health'),
    order([mode('capture'),role('defend'),eq('objectiveAlarm',true)],'objective',{target:'objective'}),
    order([mode('escort'),role('defend'),eq('allyOnObjective',0)],'objective',useShield));
  if(slot>2 && !ownShield){
    rules.push(order([mode('escort'),role('attack'),gte('allyOnObjective',2)],'intercept',{route}),
      order([mode('capture'),role('defend'),gte('allyOnObjective',2)],'cover',{route}));
  }
  rules.push(order([role('attack'),mode('capture')],'objective',{target:'weakest',...useShield}),
    order([role('attack'),mode('escort')],'objective',{target:'objective',...useShield}),
    order([role('defend'),mode('capture')],'objective',{target:'objective',...useShield}),
    order([role('defend'),mode('escort')],'objective',{target:'objective',...useShield}));
  return {version:'frontline-v1',rules,fallback:objective};
}

// The reserve and point holder get survival, the two support drivers share
// packs, and two attackers use their existing weakest-target orders to retarget.
const specialists={
  'iron-curtain':[5,'body'],'side-gate':[2,'tactic'],'prism-crossfire':[1,'fire'],
  'alley-assault':[3,'body'],'relay-watch':[2,'tactic'],'wind-shift':[4,'fire']
};
function previousPage(weapon,branch){
  const core={body1:3,body2:3,body3:3};
  if(branch==='fire')return {...core,[weapon==='laser'?'fire4':'fire1']:3,
    fire2:3,fire3:3,fire5:3,fire7:3,fire8:3,fire11:2,fire13:1};
  if(branch==='tactic')return {...core,tactic1:3,tactic3:3,tactic4:3,tactic6:3,tactic8:3,tactic9:3,tactic11:2,tactic13:1};
  const mobile={...core,body5:3,body6:3,body7:3};
  if(branch==='body')return {...mobile,body4:2,body13:1,tactic1:3,tactic3:3,tactic4:3};
  if(weapon==='shield')return {...mobile,body4:3,body9:3,tactic1:3,tactic3:3};
  if(weapon==='laser')return {...mobile,fire2:3,fire3:3,fire5:3,tactic1:3};
  return {...mobile,fire1:3,fire2:3,fire3:3,fire5:3};
}
// Commit to a role before the match. Supports invest in supply reach and
// return speed, frontliners in holding the point, gunners in target changes.
const roles=[
  ['mobile','gunner','anchor','gunner','anchor'],
  ['anchor','support','gunner','gunner','anchor'],
  ['gunner','gunner','support','gunner','anchor'],
  ['anchor','gunner','anchor','support','gunner'],
  ['anchor','support','gunner','gunner','anchor'],
  ['mobile','anchor','gunner','gunner','mobile']
];
function rolePage(weapon,role){
  // These drivers rarely collect packs. Retain their general mobility pages.
  if(role==='mobile')return previousPage(weapon,null);
  if(role==='anchor')return {body1:3,body2:3,body3:2,body4:3,body6:3,body8:3,body11:3,body13:1,
    ...(weapon==='shield'?{tactic2:3,tactic3:3,tactic4:3}:{fire1:3,fire3:3,tactic3:3})};
  if(role==='support')return {tactic1:3,tactic2:3,tactic3:3,tactic4:3,tactic5:3,tactic8:2,tactic11:3,tactic13:1,
    ...(weapon==='shield'?{body1:3,body2:3,body3:3}:{fire1:3,fire3:3,fire4:3})};
  const laser=weapon==='laser';
  return {[laser?'fire4':'fire1']:3,fire2:3,fire3:3,[laser?'fire5':'fire6']:3,
    [laser?'fire8':'fire9']:3,fire10:1,fire11:2,[laser?'fire7':'fire12']:2,fire13:1,
    tactic2:3,tactic3:3,tactic4:3};
}
const digest=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0,16);
export function frontlineCandidate(index,revision,era=9){
  const archived=era===5;
  const version=archived?sharedTurnVersion:frontlineTalentVersion;
  const convert=archived?sharedTurnEffects:frontlineEffects;
  const [id,name,original]=presets[index];
  const weapons=era>=8 && (id==='relay-watch'||id==='wind-shift')
    ?original.map(w=>w==='homing'?'machinegun':w):original;
  const [specialist,branch]=specialists[id];
  const slots=weapons.map((weapon,i)=>{
    const strategy=receiveOrders(tactics(id,i+1,weapon),id,i+1,weapon);
    const reinforced=era>=8 && id==='wind-shift' && weapon==='shield';
    const talents=archived?previousPage(weapon,i+1===specialist?branch:null):rolePage(weapon,reinforced?'anchor':roles[index][i]);
    return {slot:i+1,name:name+'·'+(i+1),weapon,level:30,strategy,
      talents,pageVersion:reinforced?4:archived?(i+1===specialist?2:1):3,effectVersion:version,talentVersion:version,
      effects:convert(talents,weapon),
      pageId:null,skinId:['dawn','frost','forge'][i%3]};
  });
  const command=candidate(id,revision,slots);
  if(era>=7)reliefDoctrine(command,id,slots);
  if(era>=8)objectiveRotation(command,id,slots);
  // Do not stop a designated receiver short of a contested cart just
  // because an unrelated enemy is visible from its current position.
  if(era>=9)for(const tank of slots){
    if(tank.weapon==='shield')continue;
    tank.strategy.rules.unshift(order([mode('escort'),eq('task','push'),eq('objectiveDirection','contested')],
      'order',{target:tank.weapon==='shotgun'?'nearest':'weakest',fire:true}));
  }
  for(const s of slots)s.strategyVersion=digest(s.strategy);
  return {id:'system-'+id,name,role:'system',userId:null,command,commandVersion:digest(command),
    revision,botVersion:digest([command,slots]),slots};
}
const selection=[[3,'新手'],[4,'入门'],[1,'新手'],[2,'入门'],[3,'一般'],[3,'一般']];
const previousTiers=['新手','入门','新手','一般','入门','一般'];
// Used only by the offline v4/v5 comparison. Live replays use persisted teams.
export function archivedFrontlineBot(index){
  return {...frontlineCandidate(index,selection[index][0],5),difficulty:previousTiers[index]};
}
export function v6FrontlineBot(index){
  const [revision,difficulty]=selection[index];
  return {...frontlineCandidate(index,revision,6),difficulty};
}
export function v7FrontlineBot(index){
  const [revision,difficulty]=selection[index];
  return {...frontlineCandidate(index,revision,7),difficulty};
}
// Last v7 deployment, after the role and handoff refresh.
export function preCoverFrontlineBot(index){
  const [revision,difficulty]=selection[index];
  return {...frontlineCandidate(index,revision,8),difficulty};
}
const teams=selection.map(([revision,difficulty],i)=>({...frontlineCandidate(i,revision),difficulty}));
export const frontlineBotCount=teams.length;
export function drawFrontlineBot(index=randomInt(teams.length)){
  if(!Number.isInteger(index)||index<0||index>=teams.length)throw new RangeError('系统队索引无效');
  return structuredClone(teams[index]);
}
// Each is an uploadable file, and all five use the same observation contract as a player.
export const frontlineSquadExample=[teams[0].slots[0],teams[4].slots[1],teams[2].slots[2],
  teams[3].slots[3],teams[1].slots[4]].map(slot=>structuredClone(slot.strategy));
export const frontlineExample=frontlineSquadExample[0];
