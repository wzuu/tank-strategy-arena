export const POLAR_VERSION='polar-v1';
export const BASE=Object.freeze({
  tickRate:60,slots:6,health:3,activationTick:7200,deadlineTick:14400,winningScore:30,
  spawnProtection:60,respawnDelay:300,forward:125,reverse:80,bodyTurn:3.3,turretTurn:4.5,
  pickupRadius:22,bulletSpeed:215,bulletRange:860,fireInterval:0.7,magazine:5,
  reloadSeconds:1.8,idleReloadSeconds:2,openingSeconds:0.3,equipSeconds:0.4,
  mapCols:13,mapRows:9,cellSize:66,objectiveRadiusCells:0.48,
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
    ['双联齐射',0,'普通弹命中敌车后 5 秒内，下次普通射击向两侧各偏 4°，共耗 1 发。同一对弹对同车最多造成 1 格伤害，可分别命中两车。触发冷却 12 秒，齐射弹无法再次触发。']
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
    ['断尾求生',0,'每场一次，致命伤保留 1 格血，获得 1 秒可移动的免伤保护。保护期间无法开火、占点或争夺。复活保留已用状态。']
  ],
  tactic:[
    ['拾取半径',4,'道具拾取半径每级增加 4%。'],
    ['复活整备',6,'阵亡复活的保护结束后，普通首发等待每级缩短 6%。'],
    ['出生起步',4,'每次出生起 2 秒内，前进速度每级增加 4%。'],
    ['拾取后机动',4,'成功拾取后 1.5 秒，前进速度每级增加 4%。'],
    ['空手寻物',4,'双槽均无道具且正在接近最近可达道具时，前进速度每级增加 4%。'],
    ['复活后转向',5,'阵亡复活起 2 秒，车体角速度每级增加 5%。'],
    ['道具切换',5,'首次装备道具或主动换槽时，准备时间每级缩短 5%，沿用现有开火冷却。'],
    ['争点前整备',5,'1:50 至资源点激活前，朝资源圈接近时，前进速度每级增加 5%。'],
    ['取物后转向',5,'成功拾取后 2 秒，车体角速度每级增加 5%。'],
    ['进圈部署',5,'进已激活资源圈的前 1 秒，炮塔角速度每级增加 5%。离圈即止，连续离圈满 2 秒可重新触发。'],
    ['失点反应',5,'本人的有效连续独占中断后 2 秒，前进速度每级增加 5%。'],
    ['争夺转移',5,'本人具备争夺资格且在争夺中的圈内平移时，车体角速度每级增加 5%。'],
    ['战地储备',0,'解锁独立备用道具槽，主动切换保留各槽弹量和开火冷却。当前与备用均已占用时，道具留在地面。']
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
  {when:[{field:'enemyResourceScore',target:'leader',op:'gte',value:28}],
    do:{move:'contest',aim:'enemy',aimTarget:'leader',shoot:'safe'}},
  {when:[{field:'reserveWeapon',op:'eq',value:'laser'},{field:'enemyVisible',op:'eq',value:true}],
    do:{move:'hold',shoot:'safe',switchWeapon:true}},
  {when:[{field:'objectiveActive',op:'eq',value:true}],do:{move:'capture',shoot:'safe'}}
],fallback:{move:'collect',shoot:'safe'}};

export const POLAR_SKINS=[
  ['white-patrol','白夜巡哨','雪白窄炮塔、橙色识别带，暖白弹芯','#eee9dc','#fff2cd'],
  ['aurora','极光织幕','墨绿弧甲、青紫灯槽，青色短弹尾','#245353','#6bf0ec'],
  ['icebreaker','赤锈破冰船','铁锈红楔形车首、船舷编号，铜色弹芯','#944936','#db9567'],
  ['driller','冰芯钻探者','工程黄钻头护罩、黑色履带，琥珀短尾','#e3b14f','#ffbf52'],
  ['prism','玄冰棱镜','黑蓝折面装甲、细冰裂纹，蓝白菱形弹芯','#243b55','#bedfff'],
  ['rescue','雪线救援','朱红圆顶、白色探照灯，橙白脉冲弹','#cd5147','#ffc59e'],
  ['buoy','深海浮标','海军蓝密封舱、橘色浮筒，淡蓝环形弹尾','#274a68','#a4e1ff'],
  ['falcon','霜羽游隼','银灰后掠侧甲、细长炮塔，银白短尾','#aebec4','#f0f6ff'],
  ['hammer','冻土重锤','深褐宽履带、铆接前甲，赭金弹芯','#695247','#d49c56'],
  ['observatory','长夜天文台','靛蓝穹顶、黄铜星轨，淡金星点弹尾','#474b82','#fde3a0']
].map(([id,name,description,tank,bullet])=>({id,name,description,tank,bullet,price:6300}));
export const polarRules={version:POLAR_VERSION,base:BASE,talents:TALENTS,thresholds:talentThresholds,
  xpThresholds:Array.from({length:30},(_,i)=>xpForLevel(i+1)),skins:POLAR_SKINS,
  pagePrice:8888,pageLimit:10,freePages:3,
  rewards:{active:1,passive:0.5,secondsPerCoin:10,durationCoinLimit:12,ties:'占用名次奖励均分后乘身份系数，保留零头。'},
  weapons:{normal:{damage:1},shotgun:{ammo:1,degrees:[-12,-6,0,6,12],damagePerTarget:1},
    laser:{ammo:1,damagePerTarget:1},missile:{ammo:1,damage:2},gatling:{ammo:7,damage:1,burstInterval:0.1}},
  phases:['开局各车 3 血，阵亡 5 秒复活。普通出生保护 1 秒，可移动，免伤，不能射击、计分或阻止对手占点。',
    '2:00 先复活此前待复活者，再判当刻命中和最终淘汰。有效连续独占每整秒 1 分，独占中断舍弃尾数。',
    '先到 30 分或成为唯一存活者立即胜出。4:00 先处理当刻击毁和占点，存活者按分数、淘汰者按最终淘汰时刻排名，同档并列。'],
  coinsByPlace:[92,74,58,42,28,12],xpByPlace:[100,92,84,76,68,60],
  talentRules:'同属性按等级线性相加，上限 25%。等待启动时取样，按刻向上取整。相同窗口刷新，出生清短期窗口。停住为连续 0.25 秒无实际平移。脱战为连续 3 秒未开火，也未对敌造成或受到伤害。'};
