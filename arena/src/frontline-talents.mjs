import {TALENTS,talentThresholds,validateTalents} from '../public/polar-rules.mjs';
import {frontlineWeapons} from './frontline-strategy.mjs';

export const frontlineTalentVersion='frontline-talents-v2';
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
// Conditional bonuses are snapshotted separately from the five always-on
// multipliers. Their trigger and weapon restrictions are also public rules.
const conditional={
  fire4:['openingAim',6,guns,'每次出生至首次开火前，炮塔转速每级增加 6%。'],
  fire6:['longShot',2,projectiles,'目标距离至少 15 单位时，实体弹速每级增加 2%。散弹在射程四分之三处（9 单位）起生效。'],
  fire10:['loadingAim',5,guns,'装填过程中，炮塔转速每级增加 5%。无限火力期间无需装填，无法触发。'],
  fire11:['sustainedAim',4,guns,'开火后 2 秒内，炮塔转速每级增加 4%。再次开火刷新时间。'],
  fire12:['relocatedShot',3,projectiles,'距上次开火位置至少 5 单位时，实体弹速每级增加 3%。每次出生的首发除外。'],
  fire13:['retarget',1,guns,'转火整备。向可见敌车开火后切换至另一可见敌车，炮塔转速增加 30% 持续 2 秒，当前剩余或下次装填缩短 20%。冷却 10 秒，不叠加，阵亡清除待用增益。无限火力期间仅保留转速增益。'],
  body11:['criticalSpeed',3,all,'只剩 1 格血时，行驶速度每级增加 3%。'],
  body12:['contactSpeed',3,all,'连续 3 秒全队未见敌车后，再次发现敌车时行驶速度每级增加 3%，持续 1.5 秒。'],
  body13:['survive',1,all,'断尾求生。每小局首次致命命中改为保留 1 格血。没有免伤，后续命中照常结算，复活不刷新。'],
  tactic2:['revivalSpeed',4,all,'阵亡复活后 2 秒内，行驶速度每级增加 4%。'],
  tactic5:['supplySpeed',3,all,'未满血时，距视线无遮挡的可用血包不超过 8 单位，行驶速度每级增加 3%。'],
  tactic7:['supplyTurn',5,all,'拾取地图血包回血后 2 秒内，车体转速每级增加 5%。'],
  tactic12:['crowdTurn',4,all,'12 单位内至少有两辆队伍可见的存活敌车时，车体转速每级增加 4%。'],
  tactic13:['aid',1,all,'补给援护。每小局一次，拾取地图血包回血时，为 3.6 单位内无遮挡的受伤存活友车回 1 血。优先最低血量，再取最近、槽号最小者。无候选不消耗。']
};
export const frontlineTalents=TALENTS.map(({id,name,tier,tree,max})=>{
  const [effect,perRank,weapons,detail]=conversions[id]??conditional[id];
  const description=detail??(effectNames[effect]+'每级'+(effect==='reload'?'缩短':'增加')+perRank+'%。'+
    (effect==='reload'?'无限火力期间免装填，不缩短开火间隔。':''));
  const inactiveReason=weapons===all?null:weapons===guns?'护盾车不使用攻击武器。':'护盾和激光不发射实体弹。';
  return {id,name,tier,tree,max,effect,perRank,weapons,applicable:true,description,inactiveReason,conditional:Boolean(detail)};
});
export function legacyFrontlineEffects(nodes,weapon){
  const result={speed:1,turn:1,reload:1,projectileSpeed:1,pickup:1};
  for(const {id,effect,perRank,weapons,conditional} of frontlineTalents){
    const rank=nodes[id]??0;
    if(!rank||conditional||(weapon&&!weapons.includes(weapon)))continue;
    result[effect]+=(effect==='reload'?-1:1)*rank*perRank/100;
  }
  return Object.fromEntries(Object.entries(result).map(([k,v])=>[k,Number(v.toFixed(4))]));
}

export function frontlineEffects(nodes,weapon){
  const result=legacyFrontlineEffects(nodes,weapon);
  for(const {id,effect,perRank,weapons,conditional,tier} of frontlineTalents){
    const rank=nodes[id]??0;
    if(!rank||!conditional||(weapon&&!weapons.includes(weapon)))continue;
    result[effect]=tier===6?true:rank*perRank/100;
  }
  return result;
}
