import {RULE_VERSION} from './strategy-spec.mjs';
import {strategyData} from './validation.mjs';

const action=(move,shoot='safe')=>({move,aim:'enemy',shoot});
const rule=(field,op,value,move,shoot)=>({when:[{field,op,value}],do:action(move,shoot)});
const starters=[
  ['突击先手','进攻型','主动接近敌方，沿途寻找安全射击机会。',[],action('pursue')],
  ['守距反击','防守型','敌方进入 180 像素内就边退边反击，距离足够时驻守射击。',
    [rule('enemyDistancePx','lte',180,'retreat')],action('hold')],
  ['攻守相济','均衡型','来弹逼近时先闪避，有直射机会就稳住开火，其余时间接近敌方。',
    [rule('incomingImpactMs','lte',360,'evade','never'),rule('directShot','eq',true,'hold')],action('pursue')]
];
export const starterFiles=starters.map(([name,style,description,rules,fallback])=>{
  const source=JSON.stringify({version:RULE_VERSION,rules,fallback});
  return {name,style,description,source,digest:strategyData(source).hash};
});
