export const RULE_VERSION = 'tank-ranked-v2';
export const COMPATIBLE_RULE_VERSIONS = ['tank-ranked-v1', RULE_VERSION];
export const LIMITS = Object.freeze({bytes:32768, rules:48, conditions:4, roundSeconds:90, replayHz:20});
export const GAME_RULES = Object.freeze({
  mazeSize:'11x7', tankSpeed:105, bulletSpeed:175, fireCooldown:1.1, spawnShield:1.5,
  bulletLife:8, maxBullets:4, powerupInterval:6.5, powerupLifeSeconds:10, maxRounds:3, allowSelfDamage:true
});
const integer = maximum => ({type:'integer', minimum:0, maximum});
export const MOBILITY_POINTS = Object.freeze({minimum:90,maximum:115,total:300});
const targetSelector={enum:['nearest','other1','other2']};
const targetFields=new Set(['enemyDistancePx','enemyVisible','enemyPathCells','directShot','bounceShot','shotOpportunity',
  'enemyShielded','enemyWeapon','enemyPowerupEtaMs','enemyCaptureMs','enemyObjectiveEtaMs']);
const flag = {type:'boolean'};
const weapons = ['shotgun','laser','missile','gatling'];
const classicMoves = ['pursue','retreat','evade','collect','hold'];
export const MOVEMENTS = [...classicMoves,'flank','cover','seekBounce','junction','capture','guard','contest'];
const oldFields = {
  enemyDistancePx:integer(2000), incomingImpactMs:integer(420), powerupDistancePx:integer(2000),
  weapon:{enum:['normal',...weapons]}, shielded:flag
};
export const FIELDS = {
  ...oldFields, enemyVisible:flag, enemyPathCells:integer(77), directShot:flag, bounceShot:flag,
  shotOpportunity:{enum:['none','direct','bounce']}, cooldownMs:integer(90000), ammo:integer(64), enemyShielded:flag, enemyWeapon:oldFields.weapon,
  noEngagementMs:integer(90000), noProgressMs:integer(90000), remainingMs:integer(90000),
  forwardRisk:integer(100), reverseRisk:integer(100), holdRisk:integer(100),
  exits:integer(4), deadEnd:flag, coverNearby:flag, junctionNearby:flag,
  powerupType:{enum:weapons}, powerupExpiresMs:integer(10000), powerupEtaMs:integer(90000), enemyPowerupEtaMs:integer(90000),
  objectiveActive:flag, objectiveState:{enum:['inactive','empty','own','enemy','contested']},
  ownCaptureMs:integer(15000), enemyCaptureMs:integer(15000), objectiveEtaMs:integer(90000), enemyObjectiveEtaMs:integer(90000)
};
const object=(properties,required=Object.keys(properties))=>({type:'object',additionalProperties:false,required,properties});
function declaration(version,fields,action) {
  const choice=Object.entries(fields).map(([field,value])=>{
    const properties={field:{const:field},op:{enum:value.type==='integer'?['eq','lte','gte']:['eq']},value};
    if(version===RULE_VERSION && ['powerupType','powerupDistancePx','powerupEtaMs','enemyPowerupEtaMs','powerupExpiresMs'].includes(field))
      properties.powerup={enum:weapons};
    if(version===RULE_VERSION && targetFields.has(field)) properties.target=targetSelector;
    return object(properties,['field','op','value']);
  });
  const rule=object({when:{type:'array',minItems:1,maxItems:LIMITS.conditions,items:{oneOf:choice}},do:action});
  const properties={version:{const:version},rules:{type:'array',maxItems:LIMITS.rules,items:rule},fallback:action};
  if(version===RULE_VERSION) {
    const points={type:'integer',minimum:MOBILITY_POINTS.minimum,maximum:MOBILITY_POINTS.maximum};
    properties.mobility={...object({forward:points,reverse:points,turn:points}),
      description:'Optional mobility allocation. The three values must sum to 300. Omit for 100 each.'};
  }
  return object(properties,['version','rules','fallback']);
}
const shoot={enum:['safe','never']};
const action=object({move:{enum:MOVEMENTS},shoot,aim:{enum:['movement','enemy','junction','bounce']},
  moveTarget:targetSelector,aimTarget:targetSelector,minDurationMs:integer(5000),interruptOnThreat:flag,powerup:{enum:weapons}},['move','shoot']);
export const SCHEMA={
  $schema:'https://json-schema.org/draft/2020-12/schema',
  type:'object',
  if:{properties:{version:{const:'tank-ranked-v1'}}},
  then:declaration('tank-ranked-v1',oldFields,object({move:{enum:classicMoves},shoot})),
  else:declaration(RULE_VERSION,FIELDS,action)
};
export const LEGACY_EXAMPLE={
  version:'tank-ranked-v1',
  rules:[
    {when:[{field:'incomingImpactMs',op:'lte',value:330}],do:{move:'evade',shoot:'safe'}},
    {when:[{field:'powerupDistancePx',op:'lte',value:150}],do:{move:'collect',shoot:'safe'}},
    {when:[{field:'enemyDistancePx',op:'lte',value:75}],do:{move:'retreat',shoot:'safe'}}
  ],
  fallback:{move:'pursue',shoot:'safe'}
};
export const EXAMPLE={
  version:RULE_VERSION,
  rules:[
    LEGACY_EXAMPLE.rules[0],
    {when:[{field:'objectiveActive',op:'eq',value:true}],do:{move:'capture',aim:'enemy',shoot:'safe'}},
    {when:[{field:'enemyVisible',op:'eq',value:false},{field:'noProgressMs',op:'gte',value:900}],
      do:{move:'flank',aim:'junction',shoot:'safe',minDurationMs:600,interruptOnThreat:true}},
    ...LEGACY_EXAMPLE.rules.slice(1)
  ],
  fallback:{move:'pursue',shoot:'safe'}
};
export const RULE_TEXT=`版本 ${RULE_VERSION}，兼容 tank-ranked-v1。11×7 格迷宫。三人排位每场三局，共用地图、据点和出生格，三方按 ABC、BCA、CAB 轮换出生位。地图采用连通迷宫，包含弯道、岔路和战术环路。单局 90 秒，物理每秒 60 tick。唯一存活者立即胜出，同一 tick 淘汰的选手并列，稍晚淘汰者名次优先。第 30 秒开放一个由地图种子确定、三方可达的资源点。每段连续独占满 1 秒得 1 荣誉点；离点、出局或进入争夺时舍去不足一秒的尾数，已得整数点保留。两次各占 0.9 秒总计 0 点。先得 15 点者荣誉点获胜，其余存活者并列其后。每局从零开始。90 秒末先判击毁和荣誉点胜利。超时后存活者按整数荣誉点降序，同点并列；已淘汰者排在存活者之后，按淘汰时间倒序。单局第一、二、三名按 3、1、0 分分配比赛分，并列者均分所占名次的分数。累计比赛分相同，先比独胜局数，再比同组选手直接交手（每局领先 +1、落后 −1、并列 0）；三人比较后仍有两人相同，再比这两人的交手，仍相同则并列。排位三局打满，按整场名次一次分配赛季积分 +4、0、−4，并列均分，人机沿用积分下限。三人练习与 AI 试跑按实际局数累计比赛分；两者均不改变赛季积分。试跑候选方固定槽位 0，按 ABC、BCA、CAB 轮换出生位。
三人感知默认选择直线距离最近的存活敌方，等距按槽位升序。敌方条件可选 target、动作可选 moveTarget 和 aimTarget，值为 nearest、other1 或 other2。other1/other2 分别为本人 slot 向后循环一位、两位，三局使用同一编号。移动和瞄准可选不同敌方，开火跟随瞄准对象。示例：{"when":[{"field":"enemyVisible","target":"other1","op":"eq","value":true}],"do":{"move":"retreat","moveTarget":"other2","aim":"enemy","aimTarget":"other1","shoot":"safe"}}。指定对象已淘汰或不存在时，跳过依赖它的规则，fallback 自动选择最近存活敌方。来弹碰撞风险包含场上各方，enemyCaptureMs 读取选中敌方的累计时间。
策略按 rules 顺序匹配，when 全部满足，未命中执行 fallback。文件至多 ${LIMITS.bytes / 1024} KiB，${LIMITS.rules} 条规则，每条最多 ${LIMITS.conditions} 个条件。布尔、枚举仅 eq；数值用 eq、lte、gte。没有目标或道具时，其距离或预计时间等数值缺失，所有比较都为假。无可用射线时 directShot/bounceShot 为 false，shotOpportunity 为 none。可用不代表本帧一定开火。
enemyDistancePx、powerupDistancePx 为画布像素直线距离；enemyPathCells 为从当前迷宫格到敌格的最短边数。enemyVisible 表示两精灵间无迷宫墙遮挡，directShot、bounceShot 是游戏引擎对直射、一次安全反弹提供的机会；同时有两种时 shotOpportunity 优先 direct。incomingImpactMs 为原地近期碰撞预计毫秒；若无碰撞则缺失。shielded、enemyShielded 指护盾，weapon 和 enemyWeapon 分别为己方和敌方当前武器（普通炮为 normal），cooldownMs 为冷却剩余毫秒，ammo 为当前可用弹量（普通弹为空余场上名额，道具为可用次数）。
forwardRisk、reverseRisk、holdRisk 为游戏碰撞风险，0 到 100，越高越危险。exits 为当前格的开放边数，deadEnd 表示至多一个出口，coverNearby 表示相邻格有掩体，junctionNearby 表示当前或相邻格有三岔路。powerupType、powerupEtaMs、enemyPowerupEtaMs 取路径最近的一个道具，预计时间按格距和双方各自的前进速度估算，不含转向。道具直接出现，10 秒未拾取即消失；powerupExpiresMs 表示距过期的毫秒数。无道具时不匹配。道具条件可加 powerup 指定候选类型（同类型取路径最近者），例如 {"field":"powerupEtaMs","powerup":"laser","op":"lte","value":1800}。collect 动作也可用 powerup 指定道具类型。remainingMs 为本局剩余时间；objectiveState 为 inactive/empty/own/enemy/contested，ownCaptureMs、enemyCaptureMs 为已有整数荣誉点 × 1000 加本段未满一秒的毫秒数，范围 0–15000，enemy 指所选敌方；点激活后 objectiveEtaMs、enemyObjectiveEtaMs 为预计抵达时间。
可选 mobility 配置 forward、reverse、turn，分别为前进、倒车和车身转向的百分比。各项必须为 90 至 115 的整数，合计 300；省略时各为 100。例：{"forward":115,"reverse":90,"turn":95}。配置在对战开始时锁定。
pursue、retreat、evade、collect、hold 分别追近、后撤、规避、收集和停留。flank 走侧向岔路，cover 向附近遮挡格退开，junction 前往路口，seekBounce 移到可用的游戏反弹机会格，capture 进点，guard 到点后驻留，contest 阻止对方独占。aim 可选 movement（沿车身）、enemy、junction、bounce（游戏计算的反弹点），后三者与移动独立，无目标则沿移动方向。safe 仍需引擎校验，never 不主动发射。
minDurationMs 为最短动作时长（0–5000，默认 0）；interruptOnThreat 默认为 true，近弹威胁可解除锁定并重新匹配。noEngagementMs 计算距离上次实际发射或出现近弹威胁的时间，noProgressMs 计算距上次有效位移的时间。旧策略在末段连续 5 秒没有接战时自动尝试进点。常见僵持是双方 hold、隔墙等待直射、长时间锁定；可按 noProgressMs 改走侧路，或在目标激活后进点。复盘事件的 rule 是从 0 开始的规则号，null 是 fallback，fireReason、switchReason 分别记录开火和换动作原因。回放附件只提供本人的决策详情。`;
export const AI_PROMPT=`请生成符合规则和 JSON Schema 的迷宫游戏声明式策略，只输出 JSON。

${RULE_TEXT}

JSON Schema
${JSON.stringify(SCHEMA)}

示例
${JSON.stringify(EXAMPLE,null,2)}`;
