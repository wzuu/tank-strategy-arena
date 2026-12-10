import {SCHEMA} from './strategy-spec.mjs';
import {publishedSchema} from './published-schema.mjs';

// Clone the current declaration before widening any constraints. Ranked submissions
// and archived engine fingerprints must keep their own three-slot contract.
export const polarSchema=structuredClone(SCHEMA.else);
const spec=polarSchema.properties;
spec.version.const='polar-v1';
spec.mobility.enum=publishedSchema.else.properties.mobility.enum;
const rule=spec.rules.items.properties;
const options=['nearest','occupier','leader','other1','other2','other3','other4','other5'];
for(const action of [spec.fallback,rule.do]){
  action.properties.moveTarget={enum:options};
  action.properties.aimTarget={enum:options};
  action.properties.switchWeapon={type:'boolean'};
  action.properties.cell.maximum=116;
}
const conditions=rule.when.items.oneOf;
const selectors=new Set(['enemyHp','enemyResourceScore']);
const additions={
  hp:3,enemyHp:3,reserveAmmo:64,resourceScore:30,enemyResourceScore:30,
  switchCooldownMs:240000,reviveMs:5000,objectiveCountdownMs:120000,
  reserveWeapon:['none','shotgun','laser','missile','gatling']
};
for(const [field,range] of Object.entries(additions)){
  const numeric=typeof range==='number';
  const properties={field:{const:field},op:{enum:numeric?['eq','lte','gte']:['eq']},
    value:numeric?{type:'integer',minimum:0,maximum:range}:{enum:range}};
  if(selectors.has(field))properties.target={enum:options};
  conditions.push({type:'object',properties,required:['field','op','value'],additionalProperties:false});
}
for(const {properties} of conditions){
  if(properties.target)properties.target={enum:options};
  if(properties.slot)properties.slot={type:'integer',minimum:0,maximum:5};
  const field=properties.field.const;
  if(['tankSlot','bulletOwner'].includes(field))properties.value.maximum=5;
  if(field==='physicsTick')properties.value.maximum=14400;
  if(field==='powerupExpiresMs')properties.value.maximum=30000;
  if(properties.cell)properties.cell.maximum=116;
  if(field==='cellId')properties.value.maximum=116;
  if(['cellPathCells','enemyPathCells'].includes(field))properties.value.maximum=117;
  if(field==='ownCaptureMs'||field==='enemyCaptureMs')properties.value.maximum=30000;
  if(properties.value.maximum===90000)properties.value.maximum=240000;
}
export const polarExample={version:'polar-v1',rules:[
  {when:[{field:'enemyResourceScore',target:'leader',op:'gte',value:28}],
    do:{move:'contest',aim:'enemy',aimTarget:'leader',shoot:'safe'}},
  {when:[{field:'reserveWeapon',op:'eq',value:'laser'},{field:'enemyVisible',op:'eq',value:true}],
    do:{move:'hold',shoot:'safe',switchWeapon:true}},
  {when:[{field:'objectiveActive',op:'eq',value:true}],do:{move:'capture',shoot:'safe'}}
],fallback:{move:'collect',shoot:'safe'}};
