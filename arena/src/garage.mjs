import {randomUUID} from 'node:crypto';
import {HttpError,displayName,strategyData,uuid} from './validation.mjs';
import {COMPATIBLE_RULE_VERSIONS} from './strategy-spec.mjs';
import {transaction} from './db.mjs';

export async function ownedTank(db,id,user) {
  const {rows:[tank]}=await db.query('SELECT id,name FROM tanks WHERE id=$1 AND owner_id=$2',[id,user]);
  if (!tank) throw new HttpError(404,'找不到坦克。');
  return tank;
}

export async function createTank(client,user,name,{reuseWhenFull=false}={}) {
  const cleanName=displayName(name);
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1),2)',[user]);
  if ((await client.query('SELECT count(*)::int AS count FROM tanks WHERE owner_id=$1',[user])).rows[0].count>=20) {
    if (reuseWhenFull) return (await client.query('SELECT id,name FROM tanks WHERE owner_id=$1 ORDER BY created_at,id LIMIT 1',[user])).rows[0];
    throw new HttpError(409,'每个账号最多创建 20 辆坦克。');
  }
  return (await client.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,$3) RETURNING id,name',
    [randomUUID(),user,cleanName])).rows[0];
}

export async function saveVersion(client,tank,{strategy,hash,ruleVersion}) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1),3)',[tank]);
  const existing=(await client.query('SELECT id,digest FROM strategies WHERE tank_id=$1 AND digest=$2',[tank,hash])).rows[0];
  if (existing) return existing;
  return (await client.query(
    'INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id,digest',
    [randomUUID(),tank,ruleVersion,hash,strategy])).rows[0];
}

const draftMetadata='id,rule_version,digest,created_at';

export async function listDrafts(db,user) {
  return (await db.query(`SELECT ${draftMetadata} FROM strategy_drafts
    WHERE user_id=$1 AND rule_version=ANY($2) ORDER BY created_at DESC,id`,[user,COMPATIBLE_RULE_VERSIONS])).rows;
}

export async function saveDraft(db,user,{strategy,hash,ruleVersion}) {
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1),6)',[user]);
    const {rows:[existing]}=await client.query(
      `SELECT ${draftMetadata} FROM strategy_drafts WHERE user_id=$1 AND digest=$2`,[user,hash]);
    if (existing) return existing;
    if ((await client.query('SELECT count(*)::int AS count FROM strategy_drafts WHERE user_id=$1',[user])).rows[0].count>=100) {
      throw new HttpError(409,'草稿已满。请先移除不再使用的草稿。');
    }
    return (await client.query(`INSERT INTO strategy_drafts(id,user_id,rule_version,digest,strategy)
      VALUES($1,$2,$3,$4,$5::jsonb) RETURNING ${draftMetadata}`,[randomUUID(),user,ruleVersion,hash,strategy])).rows[0];
  });
}

export async function bindDraft(db,user,id,selection) {
  const newTank=Object.hasOwn(selection,'name');
  if (newTank===Object.hasOwn(selection,'tank') || (!newTank && !uuid(selection.tank))) {
    throw new HttpError(422,'请指定一个新坦克名称，或选择一辆已有坦克。');
  }
  return transaction(db,async client=>{
    const {rows:[draft]}=await client.query(`SELECT strategy,digest AS hash,rule_version AS "ruleVersion" FROM strategy_drafts
      WHERE id=$1 AND user_id=$2 AND rule_version=ANY($3)`,[id,user,COMPATIBLE_RULE_VERSIONS]);
    if (!draft) throw new HttpError(404,'找不到适用于当前规则的策略草稿。');
    const tank=newTank ? await createTank(client,user,selection.name) : await ownedTank(client,selection.tank,user);
    const version=await saveVersion(client,tank.id,draft);
    await trimHistory(client,tank.id);
    return {tank,version};
  });
}

// The first compatible tank in the old garage order was the original home page default.
export const selectedTankSql = (user,rules) => `
  SELECT t.id,t.name,t.active_strategy_id FROM profiles p JOIN tanks t ON t.owner_id=p.id
  WHERE p.id=${user} AND (t.id=p.ranked_tank_id OR EXISTS (
    SELECT 1 FROM strategies s WHERE s.tank_id=t.id AND s.rule_version=ANY(${rules})))
  ORDER BY (t.id IS NOT DISTINCT FROM p.ranked_tank_id) DESC,t.created_at,t.id LIMIT 1`;

// Lateral to the owning tank (t), with the compatible rule versions in $2.
export function visibleVersionsSql({summary=false,includeSource=false}={}) {
  const columns='s.id,s.digest,s.rule_version,s.created_at'+(includeSource?',s.strategy':'');
  return `WITH active AS (
    SELECT ${columns} FROM strategies s WHERE s.tank_id=t.id AND s.rule_version=ANY($2)
    ORDER BY (s.id IS NOT DISTINCT FROM t.active_strategy_id) DESC,s.created_at DESC,s.id LIMIT 1)
    SELECT *,true AS current FROM active
    ${summary?'':`UNION ALL (SELECT ${columns},false FROM strategies s WHERE s.tank_id=t.id
      AND s.id IS DISTINCT FROM (SELECT id FROM active) ORDER BY s.created_at DESC,s.id LIMIT 5)`}`;
}

export async function getLoadout(db,user,summary=false,tankId=null) {
  const chosen=tankId?'SELECT id,name,active_strategy_id FROM tanks WHERE owner_id=$1 AND id=$3':selectedTankSql('$1','$2');
  const {rows}=await db.query(`SELECT t.id AS tank_id,t.name,v.* FROM (${chosen}) t
    LEFT JOIN LATERAL (${visibleVersionsSql({summary,includeSource:!summary})}) v ON true
    ORDER BY v.current DESC,v.created_at DESC,v.id`,
    tankId?[user,COMPATIBLE_RULE_VERSIONS,tankId]:[user,COMPATIBLE_RULE_VERSIONS]);
  const tank=rows.length ? {id:rows[0].tank_id,name:rows[0].name} : null;
  const versions=rows.filter(row=>row.id).map(({tank_id,name,current,...version})=>version);
  const version=rows[0]?.current?versions[0]:null;
  if (summary) return {tank,version};
  return {tank,version,versions};
}

export function trimHistory(client,tank) {
  return client.query('SELECT trim_strategy_history($1,$2)',[tank,COMPATIBLE_RULE_VERSIONS]);
}

export async function submitStrategy(db,user,{source,draftId,requestId}) {
  if (requestId!==undefined && !uuid(requestId)) throw new HttpError(422,'requestId 须为 UUID。');
  return transaction(db,async client=>{
    // Challenge creation and rank snapshots also read or change the designated tank.
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    if (draftId) {
      const {rows:[draft]}=await client.query('SELECT strategy FROM strategy_drafts WHERE id=$1 AND user_id=$2',[draftId,user]);
      if (!draft) throw new HttpError(404,'找不到策略草稿。');
      source=JSON.stringify(draft.strategy);
    }
    const data=strategyData(source);
    if (requestId) {
      const {rows:[receipt]}=await client.query(`
        SELECT t.id AS tank_id,t.name,r.strategy_id AS id,r.digest FROM strategy_submissions r
        JOIN tanks t ON t.id=r.tank_id
        WHERE r.user_id=$1 AND r.request_id=$2`,[user,requestId]);
      if (receipt) {
        if (receipt.digest!==data.hash) throw new HttpError(409,'该请求编号已用于另一份策略。');
        return {tank:{id:receipt.tank_id,name:receipt.name},version:{id:receipt.id,digest:receipt.digest}};
      }
    }
    let {tank}=await getLoadout(client,user,true);
    if (!tank) {
      const {rows:[profile]}=await client.query('SELECT nickname FROM profiles WHERE id=$1',[user]);
      tank=await createTank(client,user,profile.nickname,{reuseWhenFull:true});
    }
    const version=await saveVersion(client,tank.id,data);
    await client.query('UPDATE tanks SET active_strategy_id=$1 WHERE id=$2',[version.id,tank.id]);
    await client.query('UPDATE profiles SET ranked_tank_id=$1 WHERE id=$2',[tank.id,user]);
    if (requestId) await client.query('INSERT INTO strategy_submissions(user_id,request_id,tank_id,strategy_id,digest) VALUES($1,$2,$3,$4,$5)',
      [user,requestId,tank.id,version.id,version.digest]);
    await trimHistory(client,tank.id);
    return {tank,version};
  });
}
