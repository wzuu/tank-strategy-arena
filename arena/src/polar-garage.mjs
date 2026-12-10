import {rename} from './account-items.mjs';
import {MAX_TANKS} from '../public/collection-limits.mjs';
import {aiEditor,editLibraryFile,listLibraryFiles,revisions} from './collection.mjs';
import {transaction} from './db.mjs';
import {displayName,HttpError,uuid} from './validation.mjs';
import {eligibleStrategy} from './polar-store-account.mjs';

export async function polarTanks(db,user){
  const {rows}=await db.query(`SELECT t.id,t.name,t.name_chosen,t.skin,t.file_id,f.name AS file_name,r.strategy
    FROM polar_tanks t LEFT JOIN polar_files f ON f.id=t.file_id AND NOT f.deleted
    LEFT JOIN polar_file_revisions r ON r.id=f.revision_id
    WHERE t.owner_id=$1 AND NOT t.archived ORDER BY t.created_at,t.id`,[user]);
  return rows.map(({strategy,...tank})=>({...tank,valid:Boolean(strategy && eligibleStrategy(strategy))}));
}
async function editPolarTank(client,user,id,method,body){
  let previousSkin=null;
  if(id){
    const {rows:[tank]}=await client.query('SELECT skin FROM polar_tanks WHERE owner_id=$1 AND id=$2 AND NOT archived',[user,id]);
    if(!tank)throw new HttpError(404,'找不到大乱斗坦克。');
    previousSkin=tank.skin;
  }else{
    const {rows:[count]}=await client.query('SELECT count(*)::int AS n FROM polar_tanks WHERE owner_id=$1 AND NOT archived',[user]);
    if(count.n>=MAX_TANKS)throw new HttpError(409,'每个账号最多创建 '+MAX_TANKS+' 辆大乱斗坦克。');
    id=(await client.query('INSERT INTO polar_tanks(owner_id,name) VALUES($1,$2) RETURNING id',[user,displayName(body.name)])).rows[0].id;
  }
  if(method==='DELETE'){
    await client.query('UPDATE polar_accounts SET garage_tank_id=NULL,passive=false WHERE user_id=$1 AND garage_tank_id=$2',[user,id]);
    await client.query('UPDATE polar_tanks SET archived=true,file_id=NULL WHERE id=$1',[id]);
    return {id};
  }
  if(method==='PATCH' && body.name!==undefined)await rename(client,user,'polar',id,displayName(body.name),body.renameRequestId);
  if(body.fileId!==undefined){
    if(body.fileId!==null){
      if(!uuid(body.fileId))throw new HttpError(422,'请选择自己的大乱斗策略。');
      const {rows:[file]}=await client.query(`SELECT r.strategy FROM polar_files f JOIN polar_file_revisions r ON r.id=f.revision_id
        WHERE f.id=$1 AND f.owner_id=$2 AND NOT f.deleted`,[body.fileId,user]);
      if(!file || !eligibleStrategy(file.strategy))throw new HttpError(422,'请选择自己的可用大乱斗策略。');
    }
    await client.query('UPDATE polar_tanks SET file_id=$2 WHERE id=$1',[id,body.fileId]);
  }
  if(body.skin!==undefined){
    if(body.skin!==null && body.skin!==previousSkin
      && !(await client.query('SELECT FROM polar_skins WHERE user_id=$1 AND skin_id=$2',[user,body.skin])).rowCount)
      throw new HttpError(422,'请先拥有要装备的大乱斗外观。');
    await client.query('UPDATE polar_tanks SET skin=$2 WHERE id=$1',[id,body.skin]);
  }
  return {id};
}
export function editPolarCollection(db,user,kind,id,method,body,editor){
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    if(kind==='tanks')return editPolarTank(client,user,id,method,body);
    return editLibraryFile(client,user,id,method,body,editor,true);
  });
}
export const polarCollectionPath=/^collection\/(files|tanks)(?:\/([^/]+)(\/versions)?)?$/;
export async function polarCollectionApi({db,user,tool,req,readBody,throttle},[,kind,id,versions]){
  const method=req.method;
  if(id && !uuid(id))throw new HttpError(404,'找不到大乱斗资源。');
  if(method==='GET'){
    if(versions && kind==='files')return {versions:await revisions(db,user,id,true)};
    if(!versions){
      const rows=kind==='tanks'?await polarTanks(db,user):await listLibraryFiles(db,user,true);
      if(!id)return {[kind]:rows};
      const row=rows.find(r=>r.id===id);
      if(!row)throw new HttpError(404,'找不到大乱斗资源。');
      return row;
    }
  }else if(!versions && (method==='POST'&&!id || ['PATCH','DELETE'].includes(method)&&id)){
    await throttle('polar-library:'+user,60);
    const body=method==='DELETE'?{}:await readBody(req);
    return editPolarCollection(db,user,kind,id,method,body,tool&&kind==='files'&&method!=='DELETE'?aiEditor(body):undefined);
  }
  throw new HttpError(404,'找不到大乱斗操作。');
}
