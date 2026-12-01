import {randomUUID} from 'node:crypto';
import {HttpError,displayName,uuid} from './validation.mjs';
import {RULE_VERSION} from './strategy-spec.mjs';
import {transaction} from './db.mjs';

export async function ownedTank(db,id,user) {
  const {rows:[tank]}=await db.query('SELECT id,name FROM tanks WHERE id=$1 AND owner_id=$2',[id,user]);
  if (!tank) throw new HttpError(404,'找不到坦克。');
  return tank;
}

export async function createTank(client,user,name) {
  const cleanName=displayName(name);
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1),2)',[user]);
  if ((await client.query('SELECT count(*)::int AS count FROM tanks WHERE owner_id=$1',[user])).rows[0].count>=20) {
    throw new HttpError(409,'每个账号最多创建 20 辆坦克。');
  }
  return (await client.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,$3) RETURNING id,name',
    [randomUUID(),user,cleanName])).rows[0];
}

export async function saveVersion(client,tank,{strategy,hash}) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1),3)',[tank]);
  const existing=(await client.query('SELECT id,digest FROM strategies WHERE tank_id=$1 AND digest=$2',[tank,hash])).rows[0];
  if (existing) return existing;
  if ((await client.query('SELECT count(*)::int AS count FROM strategies WHERE tank_id=$1',[tank])).rows[0].count>=100) {
    throw new HttpError(409,'该坦克已经保存 100 个策略版本。');
  }
  return (await client.query(
    'INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id,digest',
    [randomUUID(),tank,RULE_VERSION,hash,strategy])).rows[0];
}

const draftMetadata='id,rule_version,digest,created_at';

export async function listDrafts(db,user) {
  return (await db.query(`SELECT ${draftMetadata} FROM strategy_drafts
    WHERE user_id=$1 AND rule_version=$2 ORDER BY created_at DESC,id`,[user,RULE_VERSION])).rows;
}

export async function saveDraft(db,user,{strategy,hash}) {
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1),6)',[user]);
    const {rows:[existing]}=await client.query(
      `SELECT ${draftMetadata} FROM strategy_drafts WHERE user_id=$1 AND digest=$2`,[user,hash]);
    if (existing) return existing;
    if ((await client.query('SELECT count(*)::int AS count FROM strategy_drafts WHERE user_id=$1',[user])).rows[0].count>=100) {
      throw new HttpError(409,'草稿已满。请先移除不再使用的草稿。');
    }
    return (await client.query(`INSERT INTO strategy_drafts(id,user_id,rule_version,digest,strategy)
      VALUES($1,$2,$3,$4,$5::jsonb) RETURNING ${draftMetadata}`,[randomUUID(),user,RULE_VERSION,hash,strategy])).rows[0];
  });
}

export async function bindDraft(db,user,id,selection) {
  const newTank=Object.hasOwn(selection,'name');
  if (newTank===Object.hasOwn(selection,'tank') || (!newTank && !uuid(selection.tank))) {
    throw new HttpError(422,'请指定一个新坦克名称，或选择一辆已有坦克。');
  }
  return transaction(db,async client=>{
    const {rows:[draft]}=await client.query(`SELECT strategy,digest AS hash FROM strategy_drafts
      WHERE id=$1 AND user_id=$2 AND rule_version=$3`,[id,user,RULE_VERSION]);
    if (!draft) throw new HttpError(404,'找不到适用于当前规则的策略草稿。');
    const tank=newTank ? await createTank(client,user,selection.name) : await ownedTank(client,selection.tank,user);
    const version=await saveVersion(client,tank.id,draft);
    return {tank,version};
  });
}
