import {shopSkins as POLAR_SKINS} from './skins.mjs';
export {POLAR_SKINS};
export const POLAR_VERSION='polar-v5';
export const polarRunnerVersions=['polar-v4',POLAR_VERSION];
export const BASE=Object.freeze({
  tickRate:60,slots:6,health:3,lives:10,deadlineTick:14400,healthInterval:15,healthCap:2,smallPackChance:0.75,
  spawnProtection:60,respawnDelay:300,forward:125,reverse:80,bodyTurn:3.3,turretTurn:4.5,
  pickupRadius:22,bulletSpeed:215,bulletRange:860,fireInterval:0.7,magazine:5,
  reloadSeconds:1.8,idleReloadSeconds:2,openingSeconds:0.3,equipSeconds:0.4,
  mapCols:13,mapRows:9,cellSize:66,
  itemInterval:8,itemLifetime:30,itemCap:4,modifierCap:25
});
export const talentThresholds=[0,4,8,12,16,20];
const rows={
  fire:[
    ['普通弹速',3,'普通弹速度每级增加 3%。'],
    ['装填',3,'普通弹匣装满时间每级缩短 3%。'],
    ['炮塔转向',3,'炮塔角速度每级增加 3%。'],
    ['首发准备',8,'每次出生保护结束后的普通首发等待每级缩短 8%。'],
    ['停火后装填',4,'非空匣停火满 2 秒启动换弹时，装满时间每级缩短 4%。'],
    ['普通弹射程',4,'普通弹有效路径长度每级增加 4%，包含反弹路程。'],
    ['转火准备',5,'从一个存活敌人改瞄另一存活敌人后 1 秒，炮塔角速度每级增加 5%。'],
    ['空仓恢复',5,'普通弹匣打空时，该次装满时间每级缩短 5%。'],
    ['移动追射',4,'平移中向当前目标接近时射出的普通弹，弹速每级增加 4%。'],
    ['特殊武器准备',4,'特殊道具进入当前槽时，准备时间每级缩短 4%。'],
    ['持续交火',3,'相邻普通射击间隔均在 1.2 秒以内，从第 3 发起该发设置的间隔每级缩短 3%。'],
    ['换位再攻',5,'距上次成功开普通枪的位置至少 1 格时，本发设置的间隔每级缩短 5%。每次出生的首发除外。'],
    ['双联齐射',0,'普通弹命中敌车后 5 秒内，下次普通射击向两侧各偏 4°，共耗 1 发。瞄准敌车时可偏转炮塔对准其中一发，开火前检查两条弹道。同一对弹对同车最多造成 1 格伤害，可分别命中两车。触发冷却 12 秒，齐射弹无法再次触发。']
  ],
  body:[
    ['前进',3,'前进速度每级增加 3%。'],
    ['倒车',3,'倒车速度每级增加 3%。'],
    ['车体转向',3,'车体角速度每级增加 3%。'],
    ['脱离火线',5,'受到敌方非致命伤害后 2 秒，倒车速度每级增加 5%。'],
    ['倒车转向',4,'实际倒车期间，车体角速度每级增加 4%。'],
    ['起步机动',4,'停住后开始平移的前 0.6 秒，当前方向移速每级增加 4%。'],
    ['低血量转向',5,'仅剩 1 格血时，车体角速度每级增加 5%。'],
    ['脱战倒车',5,'脱战时倒车速度每级增加 5%。'],
    ['中弹后机动',5,'受到敌方非致命伤害后 1 秒，前进速度每级增加 5%。'],
    ['急转脱困',5,'期望行进方向与车头夹角至少 90° 时，车体角速度每级增加 5%。'],
    ['残血撤离',5,'剩 1 格血且正在远离最近存活敌车时，当前方向移速每级增加 5%。'],
    ['重新接敌',5,'脱战后首次直视存活敌车，前进速度每级增加 5%，持续 1.5 秒。连续失去敌车视线 3 秒且再次脱战可重新触发。'],
    ['断尾求生',0,'每场一次，致命伤保留 1 格血，获得 1 秒可移动的免伤保护。保护期间无法开火。复活保留已用状态。']
  ],
  tactic:[
    ['拾取半径',4,'道具拾取半径每级增加 4%。'],
    ['复活整备',6,'阵亡复活的保护结束后，普通首发等待每级缩短 6%。'],
    ['出生起步',4,'每次出生起 2 秒内，前进速度每级增加 4%。'],
    ['拾取后机动',4,'成功拾取后 1.5 秒，前进速度每级增加 4%。'],
    ['空手寻物',4,'双槽均无道具且正在接近最近可达道具时，前进速度每级增加 4%。'],
    ['复活后转向',5,'阵亡复活起 2 秒，车体角速度每级增加 5%。'],
    ['道具切换',5,'首次装备道具或主动换槽时，准备时间每级缩短 5%，沿用现有开火冷却。'],
    ['寻医加速',5,'未满血时，沿最短路线前进靠近最近的血包，前进速度每级增加 5%。'],
    ['取物后转向',5,'成功拾取后 2 秒，车体角速度每级增加 5%。'],
    ['补给瞄准',5,'拾取血包恢复生命后 1 秒，炮塔角速度每级增加 5%。'],
    ['击破转移',5,'击毁敌车后 2 秒，前进速度每级增加 5%。'],
    ['混战机动',5,'移动时若 3 格内至少有两辆存活敌车，车体角速度每级增加 5%。'],
    ['战地储备',0,'解锁备用道具槽。每场首次拾取攻击道具时，空备用槽额外获得同款一份（机关枪 7 发，其他 1 发）。阵亡清空道具，但不重置领取资格。当前道具用尽后自动装备备用道具，机关枪在连射结束后切换。也可主动切换，保留各槽弹量。两种切换均需装备准备并沿用开火冷却。双槽已满时道具留在地面。']
  ]
};
const tiers=[1,1,1,2,2,2,3,3,4,4,5,5,6];
export const TALENTS=Object.entries(rows).flatMap(([tree,nodes])=>nodes.map(([name,perRank,description],i)=>({
  id:tree+(i+1),tree,name,tier:tiers[i],max:i===12?1:3,perRank,description
})));
const byId=new Map(TALENTS.map(node=>[node.id,node]));
export function validateTalents(nodes,level){
  if(!Number.isInteger(level)||level<1||level>30)return '等级无效。';
  if(!nodes||typeof nodes!=='object'||Array.isArray(nodes))return '配点须为节点与等级的对应表。';
  let spent=0;
  const totals={fire:Array(7).fill(0),body:Array(7).fill(0),tactic:Array(7).fill(0)};
  for(const [id,rank] of Object.entries(nodes)){
    const node=byId.get(id);
    if(!node||!Number.isInteger(rank)||rank<0||rank>node.max)return '未知节点或节点等级越界。';
    totals[node.tree][node.tier]+=rank;
    spent+=rank;
  }
  if(spent>level)return '本页已超过当前等级的点数预算。';
  for(const branch of Object.values(totals)){
    let lower=0;
    for(let tier=1;tier<=6;tier++){
      const required=talentThresholds[tier-1];
      if(branch[tier] && lower<required)return '第 '+tier+' 层需要本系前层至少 '+required+' 点。';
      lower+=branch[tier];
    }
  }
  return null;
}
export function xpForLevel(level){return (level-1)*(80+6*(level-2));}
export function levelForXp(xp){
  let level=1;
  while(level<30 && xp>=xpForLevel(level+1))level++;
  return level;
}
export const polarExample={version:'polar-v1',rules:[
  {when:[{field:'hp',op:'lte',value:1},{field:'powerupEtaMs',powerup:'largeHealth',op:'lte',value:3500}],
    do:{move:'collect',powerup:'largeHealth',aim:'enemy',shoot:'safe'}},
  {when:[{field:'reserveWeapon',op:'eq',value:'laser'},{field:'enemyVisible',op:'eq',value:true}],
    do:{move:'hold',shoot:'safe',switchWeapon:true}},
  {when:[{field:'enemyVisible',op:'eq',value:true}],do:{move:'pursue',shoot:'safe'}}
],fallback:{move:'collect',shoot:'safe'}};

export function compareSurvival(a,b){
  if(a.lives!==b.lives)return b.lives-a.lives;
  if(a.lives===0)return b.eliminatedTick-a.eliminatedTick || b.kills-a.kills;
  return b.kills-a.kills || b.hp-a.hp;
}

export function placementXp(place,ties,passive){
  const occupied=polarRules.xpByPlace.slice(place-1,place-1+ties);
  return occupied.reduce((sum,xp)=>sum+xp,0)/ties/(passive?2:1);
}

export const polarRules={version:POLAR_VERSION,base:BASE,talents:TALENTS,thresholds:talentThresholds,
  xpThresholds:Array.from({length:30},(_,i)=>xpForLevel(i+1)),skins:POLAR_SKINS,
  pagePrice:8888,pageLimit:10,freePages:3,
  rewards:{active:1,passive:0.5,secondsPerCoin:10,durationCoinLimit:12,ties:'占用名次奖励均分后乘身份系数，保留零头。'},
  weapons:{normal:{damage:1},shotgun:{ammo:1,degrees:[-12,-6,0,6,12],damagePerPellet:1},
    laser:{ammo:1,damagePerTarget:2},missile:{ammo:1,damage:2},gatling:{ammo:7,damage:1,burstInterval:0.1}},
  healing:{smallHealth:1,largeHealth:2},
  phases:['每车 10 条命，每条命 3 血。阵亡消耗一命，尚有余命则 5 秒后复活，出生保护 1 秒。',
    '小、大血包分别恢复 1、2 血，最多 3 血。',
    '只剩一辆车有余命时获胜。4 分钟到时，先比剩余命数，同命先比击杀数，再比血量。已出局的车越晚出局名次越高，同刻出局比击杀数。各项相同则并列。'],
  coinsByPlace:[92,74,58,42,28,12],xpByPlace:[100,92,84,76,68,60],
  talentRules:'同属性按等级线性相加，上限 25%。等待启动时取样，按刻向上取整。相同窗口刷新，出生清短期窗口。停住为连续 0.25 秒无实际平移。脱战为连续 3 秒未开火，也未对敌造成或受到伤害。'};
