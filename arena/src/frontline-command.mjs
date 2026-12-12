import Ajv from 'ajv';
import {condition,tasks} from './frontline-strategy.mjs';

const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const slot={type:'integer',minimum:1,maximum:5};
const point=object({x:{type:'number',minimum:0,maximum:100},y:{type:'number',minimum:0,maximum:64}},['x','y']);
const assignment=object({task:{enum:tasks},slot,prefer:slot,priority:{type:'integer',minimum:0,maximum:100},
  route:{enum:['direct','left','right']},position:point,until:{enum:['alarm','clear','arrived','relieved']},
  seconds:{type:'number',minimum:.2,maximum:120}},['task']);
assignment.allOf=[{if:{properties:{task:{const:'position'}}},then:{required:['position']},else:{not:{required:['position']}}},
  {not:{required:['slot','prefer']}}];
const assignments={type:'array',maxItems:5,items:{$ref:'#/definitions/assignment'}};
const shared=['mode','role','elapsed','allyOnObjective','enemyOnObjective','visibleCount','objectiveAlarm','overtime',
  'rapidFire','roundRemaining','threatenedFlank','objectiveProgress','objectiveDirection','packAvailable'];
const filters=condition.oneOf.filter(c=>c.properties.source||shared.includes(c.properties.field.const));
for(const field of ['flankSeen','frontBlocked','needsRelief','shieldInUse']){
  filters.push(object({field:{const:field},op:{const:'eq'},value:{type:'boolean'}},['field','op','value']));
}
export const commandVersion='frontline-command-v1';
export const frontlineCommandSchema={
  ...object({version:{const:commandVersion},rules:{type:'array',maxItems:32,items:object({
    when:{type:'array',minItems:1,maxItems:6,items:{oneOf:filters}},orders:assignments
  },['when','orders'])},fallback:assignments},['version','rules','fallback']),
  definitions:{assignment}
};
let validate;
export function validateFrontlineCommand(file){
  if(file?.version!==commandVersion)return '指挥策略需要 frontline-command-v1。';
  if(Buffer.byteLength(JSON.stringify(file),'utf8')>32768)return '指挥策略最大为 32 KiB。';
  validate??=new Ajv({ownProperties:true,strictRequired:false}).compile(frontlineCommandSchema);
  if(!validate(file))return '指挥策略格式无效，请核对 '+(validate.errors[0].instancePath||'/')+' 及指挥规则。';
  for(const orders of [file.fallback,...file.rules.map(r=>r.orders)]){
    const fixed=orders.filter(o=>o.slot).map(o=>o.slot);
    if(new Set(fixed).size!==fixed.length)return '同一轮不得给同一槽位指定多项任务。';
  }
  return null;
}
const when=(field,value)=>({field,op:'eq',value});
const side=[{task:'anchor',prefer:1},{task:'support',prefer:2},{task:'guard',route:'direct',prefer:3},
  {task:'intercept',prefer:4},{task:'flank',slot:5,route:'right'}];
export const frontlineCommandExample={version:commandVersion,rules:[
  {when:[when('objectiveAlarm',true)],orders:[{task:'anchor',priority:100},{task:'push'},{task:'support'},
    {task:'guard',route:'left'},{task:'intercept'}]},
  {when:[when('role','defend')],orders:[{task:'anchor'},{task:'guard',route:'left'},{task:'guard',route:'right'},
    {task:'guard',route:'direct'},{task:'support'}]},
  {when:[when('flankSeen',true)],orders:[...side.slice(0,4),{task:'support',slot:5,route:'direct'}]}
],fallback:side};
