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
  if ((await client.query('SELECT count(*)::int AS count FROM strategies WHERE tank_id=$1',[tank])).rows[0].count>=100) {
    throw new HttpError(409,'该坦克已经保存 100 个策略版本。');
  }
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
    return {tank,version};
  });
}

// The first compatible tank in the old garage order was the original home page default.
export const selectedTankSql = (user,rules) => `
  SELECT t.id,t.name,t.active_strategy_id FROM profiles p JOIN tanks t ON t.owner_id=p.id
  WHERE p.id=${user} AND (t.id=p.ranked_tank_id OR EXISTS (
    SELECT 1 FROM strategies s WHERE s.tank_id=t.id AND s.rule_version=ANY(${rules})))
  ORDER BY (t.id IS NOT DISTINCT FROM p.ranked_tank_id) DESC,t.created_at,t.id LIMIT 1`;

export async function getLoadout(db,user,summary=false) {
  // One statement gives the active version and its history from the same snapshot.
  const {rows}=await db.query(`
    WITH chosen AS (${selectedTankSql('$1','$2')})
    SELECT c.id AS tank_id,c.name,c.active_strategy_id,s.id,s.digest,s.rule_version,s.created_at${summary ? '' : ',s.strategy'}
    FROM chosen c LEFT JOIN strategies s ON s.tank_id=c.id
      ${summary ? 'AND s.rule_version=ANY($2)' : ''}
    ORDER BY ${summary ? '(s.id IS NOT DISTINCT FROM c.active_strategy_id) DESC,' : ''}s.created_at DESC,s.id
    ${summary ? 'LIMIT 1' : ''}`,[user,COMPATIBLE_RULE_VERSIONS]);
  const tank=rows.length ? {id:rows[0].tank_id,name:rows[0].name} : null;
  const versions=rows.filter(row=>row.id).map(({tank_id,name,active_strategy_id,...version})=>version);
  const compatible=versions.filter(item=>COMPATIBLE_RULE_VERSIONS.includes(item.rule_version));
  const version=compatible.find(item=>item.id===rows[0]?.active_strategy_id) ?? compatible[0] ?? null;
  if (summary) return {tank,version};
  return {tank,version,versions};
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
        SELECT t.id AS tank_id,t.name,s.id,s.digest FROM strategy_submissions r
        JOIN tanks t ON t.id=r.tank_id JOIN strategies s ON s.id=r.strategy_id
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
    if (requestId) await client.query('INSERT INTO strategy_submissions VALUES($1,$2,$3,$4)',[user,requestId,tank.id,version.id]);
    return {tank,version};
  });
}
