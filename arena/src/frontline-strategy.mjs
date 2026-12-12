import Ajv from 'ajv';

export const frontlineWeapons=['shield','machinegun','shotgun','laser','homing'];
const moves=['objective','flank','intercept','health','enemy','hold','cover','ally','position','order'];
export const tasks=['anchor','push','support','guard','intercept','flank','heal','position'];
const routes=['direct','left','right'];
const targets=['nearest','weakest','objective',...Array.from({length:5},(_,i)=>'slot'+(i+1))];
const slot={type:'integer',minimum:1,maximum:5};
const flag={type:'boolean'};
const number={type:'number',minimum:0,maximum:10000000};
const fields={
  mode:['capture','escort'],role:['attack','defend'],slot,hp:{type:'integer',minimum:0,maximum:3},
  ammo:number,x:number,y:number,elapsed:number,allyOnObjective:number,enemyOnObjective:number,
  visibleCount:number,reloadIn:number,respawnIn:number,shield:number,weapon:frontlineWeapons,intent:moves,
  onObjective:flag,objectiveAlarm:flag,overtime:flag,rapidFire:flag,roundRemaining:number,shieldActive:flag,allyShieldActive:flag,
  threatenedFlank:flag,nearbyAlly:flag,hasFiringLine:flag,hasOrder:flag,task:tasks,orderRoute:routes
};
const unitFields=['hp','ammo','x','y','weapon','onObjective','shield','respawnIn','reloadIn','shieldActive'];
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const enumeration=values=>({enum:values});
const list=(items,maxItems,minItems=0)=>({type:'array',items,minItems,maxItems});

const action=object({
  move:enumeration(moves),route:enumeration(routes),target:enumeration(targets),
  fire:flag,reload:flag,shield:flag,allySlot:slot,position:object({x:number,y:number},['x','y'])
},['move']);
action.allOf=[
  {if:{properties:{move:{const:'ally'}}},then:{required:['allySlot']}},
  {if:{properties:{move:{const:'position'}}},then:{required:['position']}}
];
const comparisons=['eq','lt','lte','gt','gte'];
export const condition={oneOf:Object.entries(fields).flatMap(([field,declaration])=>{
  const value=Array.isArray(declaration)?enumeration(declaration):declaration;
  const numeric=value.type==='integer'||value.type==='number';
  const common={field:{const:field},op:enumeration(numeric?comparisons:['eq']),value};
  const required=['field','op','value'];
  const alternatives=[object(common,required)];
  const sources=unitFields.includes(field)?['ally','enemy']:field==='intent'?['ally']:[];
  if(sources.length)alternatives.push(object({...common,source:enumeration(sources),slot},[...required,'source','slot']));
  return alternatives;
})};
for(const field of ['x','y','seenAt']){
  condition.oneOf.push(object({field:{const:field},source:{const:'lastKnown'},slot,op:enumeration(comparisons),value:number},
    ['field','source','slot','op','value']));
}
condition.oneOf.push(
  object({field:{const:'packAvailable'},packId:{type:'string',minLength:1,maxLength:32},op:{const:'eq'},value:flag},['field','packId','op','value']),
  object({field:{const:'objectiveProgress'},op:enumeration(comparisons),value:number},['field','op','value']),
  object({field:{const:'objectiveDirection'},op:{const:'eq'},value:enumeration(['advance','reverse','idle','contested','blocked'])},['field','op','value'])
);
export const frontlineSchema=object({version:{const:'frontline-v1'},rules:list(object({
  when:list(condition,4,1),do:action
},['when','do']),48),fallback:action},['version','rules','fallback']);
let validate;
export function validateFrontlineStrategy(strategy){
  if(strategy?.version!=='frontline-v1')return '策略模式不符，请上传极地战线 frontline-v1 文件。';
  if(Buffer.byteLength(JSON.stringify(strategy),'utf8')>32768)return '策略文件最大为 32 KiB。';
  validate??=new Ajv({ownProperties:true,strictRequired:false}).compile(frontlineSchema);
  if(!validate(strategy)){
    const path=validate.errors?.[0]?.instancePath||'/';
    return '极地战线策略格式无效，请核对 '+path+' 及规则 schema。';
  }
  return null;
}

function observedValue(condition,observation){
  const {field,source,slot}=condition;
  if(source==='lastKnown'){
    const last=observation.lastKnown?.find(record=>record.slot===slot);
    return last?.[field==='seenAt'?'t':field];
  }
  if(source){
    const group=source==='ally'?observation.allies:observation.visibleEnemies;
    return group?.find(tank=>tank.slot===slot)?.[field];
  }
  if(field==='packAvailable')return observation.packs?.find(p=>p.id===condition.packId)?.available;
  if(field==='objectiveProgress')return observation.objective?.progress;
  if(field==='objectiveDirection')return observation.objective?.direction;
  if(field==='visibleCount')return observation.visibleEnemies?.length;
  return observation[field];
}
export function matches(condition,observation){
  const {op,value}=condition;
  const actual=observedValue(condition,observation);
  if(actual==null)return false;
  switch(op){
    case 'eq':return actual===value;
    case 'lt':return actual<value;
    case 'lte':return actual<=value;
    case 'gt':return actual>value;
    case 'gte':return actual>=value;
    default:return false;
  }
}
export function decideFrontline(strategy,observation){
  const ruleIndex=strategy.rules.findIndex(rule=>(rule.do.move!=='order'||observation.order) && rule.when.every(c=>matches(c,observation)));
  const command=ruleIndex<0?strategy.fallback:strategy.rules[ruleIndex].do;
  const action={route:'direct',target:'nearest',fire:true,reload:false,shield:false,...command,ruleIndex};
  if(command.move==='order'){
    if(!observation.order)return {...action,move:'hold'};
    const {move,route}=observation.order;
    return {...action,move,route:route??'direct',following:true};
  }
  return action;
}
