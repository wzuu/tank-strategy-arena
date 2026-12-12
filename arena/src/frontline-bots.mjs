import {createHash,randomInt} from 'node:crypto';
import {frontlineEffects,frontlineTalentVersion} from './frontline-talents.mjs';
import {candidate,receiveOrders} from './frontline-doctrine.mjs';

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
function pageFor(weapon,branch){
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
const digest=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0,16);
export function frontlineCandidate(index,revision){
  const [id,name,weapons]=presets[index];
  const [specialist,branch]=specialists[id];
  const slots=weapons.map((weapon,i)=>{
    const strategy=receiveOrders(tactics(id,i+1,weapon),id,i+1,weapon);
    const talents=pageFor(weapon,i+1===specialist?branch:null);
    return {slot:i+1,name:name+'·'+(i+1),weapon,level:30,strategy,
      talents,pageVersion:i+1===specialist?2:1,effectVersion:frontlineTalentVersion,talentVersion:frontlineTalentVersion,
      effects:frontlineEffects(talents,weapon),
      pageId:null,skinId:['dawn','frost','forge'][i%3]};
  });
  const command=candidate(id,revision,slots);
  for(const s of slots)s.strategyVersion=digest(s.strategy);
  return {id:'system-'+id,name,role:'system',userId:null,command,commandVersion:digest(command),
    revision,botVersion:digest([command,slots]),slots};
}
const selection=[[3,'新手'],[4,'入门'],[1,'新手'],[2,'一般'],[3,'入门'],[3,'一般']];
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
