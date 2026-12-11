import {TALENTS,talentThresholds,validateTalents} from '../public/polar-rules.mjs';
import {frontlineWeapons} from './frontline-strategy.mjs';

export const frontlineTalentVersion='frontline-talents-v1';
export {validateTalents as validateFrontlineTalents,talentThresholds};
const all=frontlineWeapons;
const guns=all.filter(w=>w!=='shield');
const projectiles=guns.filter(w=>w!=='laser');
const effectNames={speed:'行驶速度',turn:'转向速度',reload:'装填时间',projectileSpeed:'实体弹速',pickup:'血包拾取距离'};
// These are the mode's published conversions for the existing account page IDs.
const conversions={
  fire1:['projectileSpeed',2,projectiles],fire2:['reload',2,guns],fire3:['turn',2,guns],
  fire5:['reload',1,guns],fire7:['turn',1,guns],fire8:['reload',1,guns],fire9:['projectileSpeed',1,projectiles],
  body1:['speed',1,all],body2:['speed',1,all],body3:['turn',2,all],
  body4:['speed',1,all],body5:['turn',1,all],body6:['speed',1,all],
  body7:['turn',1,all],body8:['speed',1,all],body9:['speed',1,all],body10:['turn',1,all],
  tactic1:['pickup',2,all],tactic3:['speed',1,all],tactic4:['speed',1,all],tactic6:['turn',2,all],
  tactic8:['pickup',2,all],tactic9:['turn',1,all],tactic10:['turn',1,guns],tactic11:['speed',1,all]
};
export const frontlineTalents=TALENTS.map(({id,name,tier,tree,max})=>{
  const [effect,perRank,weapons]=conversions[id]??[null,0,[]];
  const description=effect?effectNames[effect]+'每级'+(effect==='reload'?'缩短':'增加')+perRank+'%。':'本模式无对应效果。';
  return {id,name,tier,tree,max,effect,perRank,weapons,applicable:Boolean(effect),description};
});
export function frontlineEffects(nodes,weapon){
  const result={speed:1,turn:1,reload:1,projectileSpeed:1,pickup:1};
  for(const {id,effect,perRank,weapons} of frontlineTalents){
    const rank=nodes[id]??0;
    if(!rank||!effect||(weapon&&!weapons.includes(weapon)))continue;
    result[effect]+=(effect==='reload'?-1:1)*rank*perRank/100;
  }
  return Object.fromEntries(Object.entries(result).map(([k,v])=>[k,Number(v.toFixed(4))]));
}
