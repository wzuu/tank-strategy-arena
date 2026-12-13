import {TALENTS,talentThresholds,validateTalents} from '../public/polar-rules.mjs';
import {frontlineWeapons} from './frontline-strategy.mjs';

import {computeTravelBonus} from '../public/frontline-talents.mjs';

export const sharedTurnVersion='frontline-talents-v2';
export const frontlineTalentVersion='frontline-talents-v3';
export {validateTalents as validateFrontlineTalents,talentThresholds};
const all=frontlineWeapons;
const guns=all.filter(w=>w!=='shield');
const projectiles=guns.filter(w=>w!=='laser');
const effectNames={speed:'行驶速度',turn:'车体转速',turretTurn:'炮塔转速',reload:'装填时间',projectileSpeed:'实体弹速',pickup:'血包拾取距离'};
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
// The legacy conversion table above remains the source for reference matches.
// The current table distinguishes chassis motion from aiming, even on mixed pages.
const changes={
  fire6:['longShot',2,projectiles,'目标距离至少 15 单位时，实体弹速每级增加 2%。散弹在本场射程四分之三处起生效。'],
  fire3:['turretTurn',2,guns],fire7:['turretTurn',1,guns],tactic10:['turretTurn',1,guns],
  body4:['hitSpeed',2,all,'受到非致命伤害后 2 秒内，行驶速度每级增加 2%。再次受伤刷新时间。'],
  body6:['startSpeed',3,all,'出生或停稳 1 秒后起步，前 0.6 秒行驶速度每级增加 3%。'],
  body8:['clearSpeed',2,all,'连续 3 秒全队未见敌车时，行驶速度每级增加 2%，发现敌车即结束。'],
  body9:['hitTurn',4,all,'受到非致命伤害后 1 秒内，车体转速每级增加 4%。再次受伤刷新时间。'],
  fire13:['retarget',1,guns,'向可见敌车开火后改瞄另一可见敌车，炮塔转速增加 30% 持续 2 秒，当刻射击间隔与装填各自剩余时间缩短 20%，按模拟刻向上取整。冷却 10 秒，不积攒。无限火力期间仅保留转速增益。'],
  tactic13:['aid',1,all,'拾包实际回血，或双方争夺时连续 3 秒接应圈内其他友车（7.2 单位内无遮挡），立即准备援护。此时及随后 8 秒内，给 7.2 单位内无遮挡的受伤存活友车回 1 血。优先最低血量，再取最近、槽号最小者。不能叠加或自疗。阵亡或到期后可重新准备，每小局成功一次。']
};
const names={fire1:'实体弹速',fire4:'首发瞄准',fire5:'装填加速',fire6:'远距弹速',fire7:'炮塔调校',
  fire8:'快速装填',fire9:'弹速强化',fire10:'装填瞄准',fire11:'持续瞄准',fire12:'换位弹速',fire13:'转火整备',
  body1:'行驶速度',body2:'机动强化',body4:'中弹机动',body5:'车体调校',body7:'车体响应',body8:'脱战机动',
  body9:'中弹转向',body10:'车体操控',body11:'残血机动',tactic1:'血包拾取',tactic2:'复活加速',
  tactic3:'行军',tactic4:'驰援',tactic5:'寻医加速',tactic6:'车体转向',tactic7:'补给转向',tactic8:'血包拾取强化',
  tactic9:'车体响应',tactic10:'炮塔辅助',tactic11:'快速转移',tactic13:'补给援护'};
function definitions(current){
  return TALENTS.map(({id,name,tier,tree,max})=>{
    const [effect,perRank,weapons,detail]=(current&&changes[id])||conversions[id]||conditional[id];
    const description=detail??(effectNames[effect]+'每级'+(effect==='reload'?'缩短':'增加')+perRank+'%。'+
      (effect==='speed'&&current?'常驻移速合计超过 6% 的部分减半，条件加速另算。':'')+
      (effect==='reload'?'无限火力期间免装填，不缩短开火间隔。':''));
    const inactiveReason=weapons===all?null:weapons===guns?'护盾车不使用攻击武器。':'护盾和激光不发射实体弹。';
    return {id,name:current?(names[id]??name):name,tier,tree,max,effect,perRank,weapons,applicable:true,description,inactiveReason,conditional:Boolean(detail)};
  });
}
const sharedTurnTalents=definitions(false);
export const frontlineTalents=definitions(true);

function effects(nodes,weapon,table,withTriggers){
  const current=table===frontlineTalents;
  const result={speed:1,turn:1,reload:1,projectileSpeed:1,pickup:1};
  if(current)result.turretTurn=1;
  for(const {id,effect,perRank,weapons,conditional,tier} of table){
    const rank=nodes[id]??0;
    if(!rank||(weapon&&!weapons.includes(weapon)))continue;
    const value=rank*perRank/100;
    if(!conditional)result[effect]+=effect==='reload'?-value:value;
    else if(withTriggers)result[effect]=tier===6?true:value;
  }
  if(current)result.speed=1+computeTravelBonus((result.speed-1)*100)/100;
  for(const key in result)if(typeof result[key]==='number')result[key]=Number(result[key].toFixed(4));
  return result;
}
export const legacyFrontlineEffects=(nodes,weapon)=>effects(nodes,weapon,sharedTurnTalents,false);
export const sharedTurnEffects=(nodes,weapon)=>effects(nodes,weapon,sharedTurnTalents,true);
export const frontlineEffects=(nodes,weapon)=>effects(nodes,weapon,frontlineTalents,true);
