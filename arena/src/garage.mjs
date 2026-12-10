import {MAX_TANKS} from '../public/collection-limits.mjs';
import {editInTransaction,describe} from './collection.mjs';
import {randomUUID} from 'node:crypto';
import {HttpError,displayName,strategyData,uuid} from './validation.mjs';
import {COMPATIBLE_RULE_VERSIONS} from './strategy-spec.mjs';
import {transaction} from './db.mjs';

export async function ownedTank(db,id,user) {
  const {rows:[tank]}=await db.query('SELECT id,name FROM tanks WHERE id=$1 AND owner_id=$2 AND NOT archived',[id,user]);
  if (!tank) throw new HttpError(404,'找不到坦克。');
  return tank;
}

export async function createTank(client,user,name,{reuseWhenFull=false}={}) {
  const cleanName=displayName(name);
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1),2)',[user]);
  if ((await client.query('SELECT count(*)::int AS count FROM tanks WHERE owner_id=$1 AND NOT archived',[user])).rows[0].count>=MAX_TANKS) {
    if (reuseWhenFull) return (await client.query('SELECT id,name FROM tanks WHERE owner_id=$1 AND NOT archived ORDER BY created_at,id LIMIT 1',[user])).rows[0];
    throw new HttpError(409,'每个账号最多创建 '+MAX_TANKS+' 辆坦克。');
  }
  if(reuseWhenFull){
    for(let n=1;;n++){
      const suffix=n===1?'':'-'+n;
      const candidate=[...cleanName].slice(0,32-suffix.length).join('')+suffix;
      const {rows:[tank]}=await client.query(`INSERT INTO tanks(id,owner_id,name,name_chosen)
        SELECT $1,$2,$3,false WHERE NOT reserved_tank_name($3)
        ON CONFLICT (arena_name_key(name)) WHERE NOT archived DO NOTHING RETURNING id,name`,[randomUUID(),user,candidate]);
      if(tank)return tank;
    }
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

export async function saveDraft(db,user,{strategy,hash,ruleVersion},editor) {
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    const {rows:[existing]}=await client.query(
      `SELECT ${draftMetadata} FROM strategy_drafts WHERE user_id=$1 AND digest=$2`,[user,hash]);
    if (existing) return existing;
    const file=await editInTransaction(client,user,'files',null,'POST',{source:strategy},editor);
    return (await client.query(`INSERT INTO strategy_drafts(id,user_id,rule_version,digest,strategy)
      VALUES($1,$2,$3,$4,$5::jsonb) RETURNING ${draftMetadata}`,[file.id,user,ruleVersion,hash,strategy])).rows[0];
  });
}

async function resolveDraftFile(client,user,id,hash){
  const {rows:[file]}=await client.query(`SELECT f.id,r.digest FROM strategy_files f JOIN file_revisions r ON r.id=f.revision_id
    WHERE f.owner_id=$1 AND NOT f.deleted AND f.id=COALESCE((SELECT file_id FROM legacy_strategy_imports WHERE id=$2),$2::uuid)`,[user,id]);
  if(!file)throw new HttpError(409,'请先在策略管理中导入历史策略或选择可用文件。');
  if(file.digest!==hash)throw new HttpError(409,'该文件已更新，请在坦克管理中选择最新策略。');
  return file.id;
}
export async function bindDraft(db,user,id,selection) {
  const newTank=Object.hasOwn(selection,'name');
  if (newTank===Object.hasOwn(selection,'tank') || (!newTank && !uuid(selection.tank))) {
    throw new HttpError(422,'请指定一个新坦克名称，或选择一辆已有坦克。');
  }
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    const {rows:[draft]}=await client.query(`SELECT strategy,digest AS hash,rule_version AS "ruleVersion" FROM strategy_drafts
      WHERE id=$1 AND user_id=$2 AND rule_version=ANY($3)`,[id,user,COMPATIBLE_RULE_VERSIONS]);
    if (!draft) throw new HttpError(404,'找不到适用于当前规则的策略草稿。');
    const tank=newTank ? await createTank(client,user,selection.name) : await ownedTank(client,selection.tank,user);
    const file=await resolveDraftFile(client,user,id,draft.hash);
    await editInTransaction(client,user,'tanks',tank.id,'PATCH',{fileId:file});
    const version=await saveVersion(client,tank.id,draft);
    await trimHistory(client,tank.id);
    return {tank,version};
  });
}

// The first compatible tank in the old garage order was the original home page default.
export const selectedTankSql = (user,rules) => `
  SELECT t.id,t.name,t.active_strategy_id,t.managed,t.skin,t.file_id FROM profiles p JOIN tanks t ON t.owner_id=p.id
  WHERE NOT t.archived AND p.id=${user} AND (t.id=p.ranked_tank_id OR ((NOT t.managed OR t.active_strategy_id IS NOT NULL) AND EXISTS (
    SELECT 1 FROM strategies s WHERE s.tank_id=t.id AND s.rule_version=ANY(${rules}))))
  ORDER BY (t.id IS NOT DISTINCT FROM p.ranked_tank_id) DESC,t.created_at,t.id LIMIT 1`;

// Lateral to the owning tank (t), with the compatible rule versions in $2.
export function visibleVersionsSql({summary=false,includeSource=false}={}) {
  const columns=`s.id,s.digest,s.rule_version,s.created_at,COALESCE((SELECT r.name FROM file_revisions r JOIN strategy_files f ON f.id=r.file_id WHERE f.id=t.file_id AND r.digest=s.digest ORDER BY r.created_at DESC,r.id LIMIT 1),t.name||'战术') AS version_name,(SELECT f.style FROM strategy_files f WHERE f.id=t.file_id) AS style`+(includeSource?',s.strategy':'');
  return `WITH active AS (
    SELECT ${columns} FROM strategies s WHERE s.tank_id=t.id AND s.rule_version=ANY($2) AND (NOT t.managed OR t.active_strategy_id=s.id)
    ORDER BY (s.id IS NOT DISTINCT FROM t.active_strategy_id) DESC,s.created_at DESC,s.id LIMIT 1)
    SELECT *,true AS current FROM active
    ${summary?'':`UNION ALL (SELECT ${columns},false FROM strategies s WHERE s.tank_id=t.id
      AND s.id IS DISTINCT FROM (SELECT id FROM active) ORDER BY s.created_at DESC,s.id LIMIT 5)`}`;
}

export async function getLoadout(db,user,summary=false,tankId=null) {
  const chosen=tankId?'SELECT id,name,active_strategy_id,managed,skin,file_id FROM tanks WHERE owner_id=$1 AND NOT archived AND id=$3':selectedTankSql('$1','$2');
  const {rows}=await db.query(`SELECT t.id AS tank_id,t.name,t.skin,f.name AS file_name,v.* FROM (${chosen}) t
    LEFT JOIN strategy_files f ON f.id=t.file_id
    LEFT JOIN LATERAL (${visibleVersionsSql({summary,includeSource:!summary})}) v ON true
    ORDER BY v.current DESC,v.created_at DESC,v.id`,
    tankId?[user,COMPATIBLE_RULE_VERSIONS,tankId]:[user,COMPATIBLE_RULE_VERSIONS]);
  const tank=rows.length ? {id:rows[0].tank_id,name:rows[0].name,...(rows[0].skin?{skin:rows[0].skin}:{})} : null;
  const versions=rows.filter(row=>row.id).map(({tank_id,name,skin,file_name,current,...version})=>current && file_name?{...version,file_name}:version);
  const version=rows[0]?.current?versions[0]:null;
  if (summary) return {tank,version};
  return {tank,version,versions};
}

export function trimHistory(client,tank) {
  return client.query('SELECT trim_strategy_history($1,$2)',[tank,COMPATIBLE_RULE_VERSIONS]);
}

export async function submitStrategy(db,user,{source,draftId,requestId},editor) {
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
    if(draftId){
      const fileId=await resolveDraftFile(client,user,draftId,data.hash);
      await editInTransaction(client,user,'tanks',tank.id,'PATCH',{fileId});
    }
    const current=(await client.query('SELECT t.file_id,r.digest FROM tanks t LEFT JOIN strategy_files f ON f.id=t.file_id LEFT JOIN file_revisions r ON r.id=f.revision_id WHERE t.id=$1',[tank.id])).rows[0];
    if(!current.file_id || current.digest!==data.hash){
      const title=describe(JSON.parse(data.strategy));
      const file=await editInTransaction(client,user,'files',current.file_id,'POST',{
        source:data.strategy,versionName:title
      },editor);
      await client.query('UPDATE tanks SET file_id=$2,managed=true WHERE id=$1',[tank.id,file.id]);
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
