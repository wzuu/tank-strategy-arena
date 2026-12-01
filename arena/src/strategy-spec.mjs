export const RULE_VERSION = 'tank-ranked-v1';
export const LIMITS = Object.freeze({bytes: 32 * 1024, rules: 24, conditions: 4, roundSeconds: 90, replayHz: 20});
export const GAME_RULES = Object.freeze({
  mazeSize: '11x7', tankSpeed: 105, bulletSpeed: 175, fireCooldown: 1.1, spawnShield: 1.5,
  bulletLife: 8, maxBullets: 4, powerupInterval: 6.5, maxRounds: 3, allowSelfDamage: true
});
export const MOVEMENTS = ['pursue', 'retreat', 'evade', 'collect', 'hold'];
export const FIELDS = {
  enemyDistancePx: {type: 'integer', minimum: 0, maximum: 2000},
  incomingImpactMs: {type: 'integer', minimum: 0, maximum: 420},
  powerupDistancePx: {type: 'integer', minimum: 0, maximum: 2000},
  weapon: {enum: ['normal', 'shotgun', 'laser', 'missile', 'gatling']},
  shielded: {type: 'boolean'}
};
const object = properties => ({type: 'object', additionalProperties: false, required: Object.keys(properties), properties});
const action = object({move: {enum: MOVEMENTS}, shoot: {enum: ['safe', 'never']}});
export const SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  ...object({
    version: {const: RULE_VERSION},
    rules: {type: 'array', maxItems: LIMITS.rules, items: object({
      when: {type: 'array', minItems: 1, maxItems: LIMITS.conditions, items: {oneOf: Object.entries(FIELDS).map(
        ([field, value]) => object({field: {const: field}, op: {enum: value.type === 'integer' ? ['eq', 'lte', 'gte'] : ['eq']}, value})
      )}},
      do: action
    })},
    fallback: action
  })
};
export const EXAMPLE = {
  version: RULE_VERSION,
  rules: [
    {when: [{field: 'incomingImpactMs', op: 'lte', value: 330}], do: {move: 'evade', shoot: 'safe'}},
    {when: [{field: 'powerupDistancePx', op: 'lte', value: 150}], do: {move: 'collect', shoot: 'safe'}},
    {when: [{field: 'enemyDistancePx', op: 'lte', value: 75}], do: {move: 'retreat', shoot: 'safe'}}
  ],
  fallback: {move: 'pursue', shoot: 'safe'}
};
export const RULE_TEXT = `版本 ${RULE_VERSION}。一对一，每场三局。每局最多 90 秒，步长 1/60 秒。唯一存活者赢一局，同步出局或到时双方仍存活为平局，按局胜数比较整场。
地图 11×7，坦克速度 105 像素/秒，普通炮弹速度 175 像素/秒，普通弹寿命 8 秒，每辆最多 4 发在场，开局护盾 1.5 秒，炮弹反弹可自伤。支持散弹、激光、导弹和加特林道具。
条件从上到下执行，when 中全部成立才匹配。距离用像素，incomingImpactMs 是沿当前静止姿态预计命中的毫秒数。没有可计算的目标、道具或碰撞时，相应字段的比较为假。weapon 在无道具时是 normal，shielded 表示护盾是否生效。
pursue 走向敌人，retreat 朝向敌人并后撤，evade 选择近弹威胁较低的动作，collect 走向最近道具，hold 在原地朝向敌人。safe 仅在引擎判定炮口安全且射线能命中敌人时请求开火，never 不主动开火。
规则至多 24 条，每条至多 4 个条件，文件至多 32 KiB。`;
export const AI_PROMPT = `请为坦克竞技场生成一份符合下面规则和 JSON Schema 的策略。只输出 JSON 对象，不要 Markdown 或 JavaScript。优先考虑躲避即将命中的炮弹、自伤和道具取舍。

${RULE_TEXT}

JSON Schema
${JSON.stringify(SCHEMA, null, 2)}

示例
${JSON.stringify(EXAMPLE, null, 2)}`;
