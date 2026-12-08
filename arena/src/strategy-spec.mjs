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
export const MOVEMENTS = [...classicMoves,'flank','cover','seekBounce','junction','capture','guard','contest','toCell'];
const oldFields = {
  enemyDistancePx:integer(2000), incomingImpactMs:integer(420), powerupDistancePx:integer(2000),
  weapon:{enum:['normal',...weapons]}, shielded:flag
};
// Additional scalar observations are opt-in. index is zero based within the field's collection.
const number=(minimum,maximum)=>({type:'number',minimum,maximum});
const coord=number(0,2000),velocity=number(-2000,2000),angle=number(0,360),time=number(0,90000);
const tankFields={tankX:coord,tankY:coord,tankBodyDeg:angle,tankAimDeg:angle,tankVx:velocity,tankVy:velocity,
  tankSpeedPx:coord,tankWeapon:oldFields.weapon,tankAlive:flag,tankShieldMs:time,tankCooldownMs:time,tankAmmo:integer(64)};
const bulletFields={bulletX:coord,bulletY:coord,bulletVx:velocity,bulletVy:velocity,bulletSpeedPx:coord,bulletDistancePx:coord,
  bulletBearingDeg:angle,bulletHeadingDeg:angle,bulletOwner:integer(2),bulletType:oldFields.weapon,bulletRadius:coord,bulletLifeMs:time};
const cellFields={cellWallTop:flag,cellWallRight:flag,cellWallBottom:flag,cellWallLeft:flag,cellPathCells:integer(77)};
const itemFields={itemX:coord,itemY:coord,itemType:{enum:weapons},itemLifeMs:time};
const wallFields={wallX1:coord,wallY1:coord,wallX2:coord,wallY2:coord};
const shotFields={shotWouldHitSelf:flag,shotOutcome:{enum:['self','enemy','shield','clear','windowEnd','unavailable']},shotBounces:integer(512),shotEndX:coord,shotEndY:coord};
export const WORLD_FIELDS={...tankFields,...bulletFields,...cellFields,...itemFields,...wallFields,...shotFields,
  physicsTick:integer(5400),phase:{enum:['playing','ending']},tankSlot:integer(2),cellId:integer(76),cellSize:coord,wallCount:integer(255),
  bulletCount:integer(255),itemCount:integer(255),baseBulletSpeed:coord,baseBulletLifeMs:time,forwardSpeedPx:coord,reverseSpeedPx:coord,
  turnSpeedDeg:coord,selfDamageEnabled:flag,selfImmunityMs:time,coverX:coord,coverY:coord,coverDistancePx:coord,coverBearingDeg:angle,
  enemyAimErrorDeg:angle,enemyAimingAtMe:flag,enemyCooldownMs:time,longForwardRisk:integer(100),longHoldRisk:integer(100),longReverseRisk:integer(100)};
export function usesWorldState(strategy){
  return [strategy.fallback,...strategy.rules.map(r=>r.do)].some(a=>a.evadeDirection || a.move==='toCell') ||
    strategy.rules.some(r=>r.when.some(c=>Object.hasOwn(WORLD_FIELDS,c.field)));
}
export const FIELDS = {
  ...WORLD_FIELDS,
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
    const properties={field:{const:field},op:{enum:['integer','number'].includes(value.type)?['eq','lte','gte']:['eq']},value};
    if(version===RULE_VERSION && ['powerupType','powerupDistancePx','powerupEtaMs','enemyPowerupEtaMs','powerupExpiresMs'].includes(field))
      properties.powerup={enum:weapons};
    if(version===RULE_VERSION && targetFields.has(field)) properties.target=targetSelector;
    if(version===RULE_VERSION){
      if(field in tankFields)properties.slot=integer(2);
      if(field in bulletFields || field in wallFields || field in itemFields)properties.index=integer(255);
      if(field in cellFields)properties.cell=integer(76);
      if(field in shotFields || ['enemyAimErrorDeg','enemyAimingAtMe','enemyCooldownMs','coverX','coverY','coverBearingDeg','coverDistancePx'].includes(field))properties.target=targetSelector;
      if(field in shotFields)properties.shotAim={enum:['body','turret','enemy','bounce','junction']};
    }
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
action.properties.evadeDirection={enum:['left','right','safest']};
action.properties.bulletIndex=integer(255);
action.properties.cell=integer(76);
const hasProperty=key=>({properties:{[key]:{}},required:[key]});
action.allOf=[
  {if:hasProperty('evadeDirection'),then:{properties:{move:{const:'evade'}}}},
  {if:hasProperty('bulletIndex'),then:{required:['evadeDirection'],properties:{evadeDirection:{enum:['left','right']}}}},
  {if:{properties:{move:{const:'toCell'}}},then:hasProperty('cell'),else:{not:hasProperty('cell')}}
];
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
minDurationMs 为最短动作时长（0–5000，默认 0）；interruptOnThreat 默认为 true，近弹威胁可解除锁定并重新匹配。noEngagementMs 计算距离上次实际发射或出现近弹威胁的时间，noProgressMs 计算距上次有效位移的时间。旧策略在末段连续 5 秒没有接战时自动尝试进点。常见僵持是双方 hold、隔墙等待直射、长时间锁定；可按 noProgressMs 改走侧路，或在目标激活后进点。复盘事件的 rule 是从 0 开始的规则号，null 是 fallback，fireReason、switchReason 分别记录开火和换动作原因。回放附件只提供本人的决策详情。
v2 可选的场景查询。坐标原点在画布左上，x 向右、y 向下。所有 Deg 为顺时针角度，向右为 0，向下为 90；Px 位置/距离单位是像素，速度为像素/模拟秒，Ms 为模拟毫秒。缺少实体时所有比较（包括与 false 比较）均不匹配。逐 tick dry-run 中 analysis.inputs[].conditionValues 按本人规则、条件的原有顺序列出实际读值，缺项为 null。
• 坦克：tankSlot 为自己的固定槽位。tankX、tankY、tankBodyDeg、tankAimDeg、tankVx、tankVy、tankSpeedPx、tankWeapon、tankShieldMs、tankCooldownMs、tankAmmo、tankAlive 默认读自己，可用 slot:0–2 指定整场固定槽位，包括已出局者。速度使用上一个完整物理 tick 的位移，首 tick 为 0。tankAmmo 沿用 ammo 的单位。
• 子弹：bulletCount 为当前数量。按距本方中心的直线距离从近到远排列，同距按生成顺序。index 从 0 起，最大 255，可读取每发的 bulletX/Y、bulletVx/Vy、bulletSpeedPx、bulletOwner（固定槽位）、bulletType、bulletRadius、bulletLifeMs、bulletDistancePx、bulletBearingDeg（从本方向子弹）、bulletHeadingDeg（子弹当前行进方向）。列表包含自己的弹和各方在场的特殊弹，瞬时激光不占索引。
• 迷宫与道具：cellId 为所在格，11 列，格号为行×11＋列，范围 0–76。cellSize 为边长。cellWallTop/Right/Bottom/Left 读该边是否封闭，cellPathCells 为从本格到目标格的最少跨格数；cell 省略时读本格。wallCount 与 wallX1/Y1/X2/Y2 按地图原墙段次序索引。itemCount 与 itemX/Y、itemType、itemLifeMs 按仍在场的道具生成顺序索引。墙和道具的 index 范围均为 0–255，默认 0。physicsTick、phase、remainingMs 分别为物理帧、阶段和剩余时间。baseBulletSpeed、baseBulletLifeMs 为普通弹基准，forwardSpeedPx、reverseSpeedPx、turnSpeedDeg 为本人配点后的速度，selfDamageEnabled、selfImmunityMs 为自伤开关与出膛保护毫秒。
• 敌方与掩体：enemyAimErrorDeg 是所选敌方炮塔与指向本方的夹角绝对值（0–180），enemyAimingAtMe 表示其当前直线视线首先与本人相交。可用 enemyWeapon=laser 加 enemyAimErrorDeg≤15 在对准前选 cover；enemyCooldownMs 为该目标剩余冷却。coverX/Y、coverBearingDeg、coverDistancePx 指向 cover 动作选取的格中心：四步以内、排除本格、遮住目标直视线，按最短格距优先、同距用最小格号。在双方所在格变化时重选。可向指定格移动，例如 {"move":"toCell","cell":38,"shoot":"never"}。
• 优化闪避时，将紧急来弹规则排在追击之前。默认 evade 由引擎持续选择安全方向，离开规则后先检查恢复原动作的路径。minDurationMs 约束规则，不锁定车身方向。只在确实要向指定游戏子弹的一侧移动时使用 left/right。先在新引擎建立基线，再用 compareTo 对比相同计划，结合本人复盘中的 rule、steering 和中弹结果判断是否修改文件。
• 闪避：示例 {"when":[{"field":"bulletDistancePx","index":1,"op":"lte","value":90},{"field":"bulletHeadingDeg","index":1,"op":"lte","value":45}],"do":{"move":"evade","evadeDirection":"left","bulletIndex":1,"shoot":"never"}}。left/right 分别朝该弹行进方向的左/右垂线转动并行驶；缺该弹时回到默认闪避。safest 比较候选动作未来 1.2 秒的碰撞风险、墙体、净空与可移动距离。原动作的 interruptOnThreat 默认开启：原地短窗内预计会碰弹时解除 minDurationMs 锁，按规则顺序重新匹配，应把紧急规则写在前面。
• 长窗风险：longHoldRisk、longForwardRisk、longReverseRisk 预测原地、直进、倒车 1.2 秒，每窗 12 个采样点，沿现有弹道观察各方在场子弹。和旧 0.42 秒风险的计分口径相同：接近风险乘 100 取整，路径撞墙或撞坦克另加 25，封顶 100。单条规则 {"field":"longHoldRisk","op":"gte","value":70} 可检测较高风险；仅贴墙的 25 分不足以触发。触发频率随地图和对手而变，可用 dry-run 的 conditionValues 统计达到阈值的 tick 比例。
• 开火预览：shotAim 可选 turret（默认，本方当前炮塔）、body、enemy、bounce、junction；target 选择敌方。按指定朝向，在冻结各车位置、其余各方不发射、加特林使用中央散布的条件下，单独推进本次发射最多 72 个物理 tick。shotOutcome 是首次命中 self、enemy、shield，或 clear（已结束且未命中）、windowEnd（窗口结束时仍在飞行）、unavailable（冷却、无弹、护盾或无适用朝向）。shotWouldHitSelf 表示窗口内任一弹是否击中未受盾保护的自己；窗口结束时为 false 也可能在更晚时刻发生碰撞。不可用时仅返回 shotOutcome。shotBounces、shotEndX/Y 对应首次接触（同一模拟步内按引擎处理顺序），未接触时对应窗口内最后采样点。可以用 shotOutcome=enemy 且 shotBounces≥1 检测本次预览的反弹命中；选定 shotAim 应与动作瞄准一致。实际移动、对手操作、开火许可和散布均可能改变实战结果。`;
export const AI_PROMPT=`请生成符合规则和 JSON Schema 的迷宫游戏声明式策略，只输出 JSON。

${RULE_TEXT}

JSON Schema
${JSON.stringify(SCHEMA)}

示例
${JSON.stringify(EXAMPLE,null,2)}`;
