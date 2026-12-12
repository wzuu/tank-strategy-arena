import {polarAction,readsPolarZone} from './polar-compatibility.mjs';
import {rename,requireTankSkin} from './account-items.mjs';
import {MAX_STRATEGIES} from '../public/collection-limits.mjs';
import {starterFiles} from './starter-strategies.mjs';
import {transaction} from './db.mjs';
import {HttpError,displayName,frontlineFileType,strategyData,uuid} from './validation.mjs';
import {createTank,saveVersion} from './garage.mjs';

const styles=['进攻型','防守型','均衡型'];
const movements={pursue:'追击',retreat:'撤退',evade:'闪避',collect:'拾取道具',hold:'守位',capture:'占点',flank:'绕侧',cover:'寻找掩体',seekBounce:'寻找反弹射线',junction:'控制路口',guard:'防守据点',contest:'争夺据点'};
export function describe(strategy) {
  const rules=Array.isArray(strategy?.rules)?strategy.rules:[];
  const moves=[...new Set(rules.map(r=>movements[r?.do?.move]).filter(Boolean))];
  const fallback=movements[strategy?.fallback?.move];
  return moves.length?'按条件'+moves.slice(0,3).join('、'):(fallback??'按规则行动');
}
function targetDescription(strategy){
  const targets=new Set();
  for(const rule of Array.isArray(strategy?.rules)?strategy.rules:[]){
    for(const c of Array.isArray(rule?.when)?rule.when:[])targets.add(c?.target);
    targets.add(rule?.do?.aimTarget);targets.add(rule?.do?.moveTarget);
  }
  targets.add(strategy?.fallback?.aimTarget);targets.add(strategy?.fallback?.moveTarget);
  const options=strategy?.version==='polar-v1'?['other1','other2','other3','other4','other5','occupier','leader']:['other1','other2'];
  const targetNames={occupier:'最近的存活敌方',leader:'剩余命数最多的存活敌方'};
  const explicit=options.filter(t=>targets.has(t)).map(t=>targetNames[t]??'另一方 '+t.slice(-1));
  return explicit.length?'指定目标：'+explicit.join('、')+'；其余默认最近存活敌方':'默认选择最近的存活敌方';
}
const rankedTables={files:'strategy_files',revisions:'file_revisions',tanks:'tanks'};
const polarTables={files:'polar_files',revisions:'polar_file_revisions',tanks:'polar_tanks'};
const frontlineTables={files:'frontline_files',revisions:'frontline_file_revisions',tanks:'frontline_tanks'};
const libraryTables=mode=>mode==='frontline'?frontlineTables:mode?polarTables:rankedTables;
const filesQuery=tables=>`SELECT f.id,f.name,f.style,f.modified_at,f.editor_kind,f.editor_model,r.name AS version_name,r.digest,r.id AS revision,r.strategy,r.created_at
 FROM ${tables.files} f JOIN ${tables.revisions} r ON r.id=f.revision_id WHERE f.owner_id=$1 AND NOT f.deleted`;
export async function giveStarterFiles(client,user){
  for(const {name,style,source} of starterFiles){
    await editInTransaction(client,user,'files',null,'POST',{name,style,source},{kind:'system'});
  }
}
export async function listLibraryFiles(db,user,polar=false) {
  const {rows:files}=await db.query(filesQuery(libraryTables(polar))+' ORDER BY f.modified_at DESC,f.id',[user]);
  return files.map(f=>{
    let reason=null;
    try{strategyData(JSON.stringify(f.strategy),{allowPolar:polar===true,frontline:polar==='frontline'});}catch(error){reason=error.message;}
    if(polar==='frontline'){
      const fileType=frontlineFileType(f.strategy);
      if(fileType==='command')return {...f,fileType,description:'为战队分配任务和路线',targeting:'全队共享视野',compatible:!reason,reason};
      const labels={objective:'争夺目标',flank:'侧路包抄',intercept:'拦截',health:'取血包',enemy:'接敌',hold:'守位',cover:'掩护',ally:'队友交接',position:'定点机动',order:'执行队令'};
      const actions=[...(f.strategy.rules??[]).map(rule=>rule.do),f.strategy.fallback].filter(Boolean);
      const movements=[...new Set(actions.map(action=>labels[action.move]).filter(Boolean))];
      const selectors={nearest:'最近的可见敌车',weakest:'低血量的可见敌车',objective:'最靠近目标的可见敌车'};
      const targeting=[...new Set(actions.map(action=>{
        const target=action.target??'nearest';
        return selectors[target]??('可见的敌方 '+target.slice(4)+' 号车（失去视野时选最近敌车）');
      }))].join('、');
      return {...f,fileType,description:movements.join('、'),targeting,compatible:!reason,reason};
    }
    let effective=f.strategy;
    if(polar===true && !reason){
      effective={...f.strategy,rules:f.strategy.rules.filter(r=>!r.when.some(readsPolarZone)).map(r=>({...r,do:polarAction(r.do)})),
        fallback:polarAction(f.strategy.fallback)};
    }
    const starter=polar?null:starterFiles.find(s=>s.digest===f.digest);
    return {...f,description:starter?.description??describe(effective),compatible:!reason,reason,
      targeting:targetDescription(effective)};
  });
}

export async function collection(db,user) {
  const files=await listLibraryFiles(db,user);
  const {rows:tanks}=await db.query(`SELECT t.id,t.name,t.name_chosen,t.skin,t.file_id,f.name AS file_name,
    t.id=p.ranked_tank_id AS ranked FROM tanks t JOIN profiles p ON p.id=t.owner_id
    LEFT JOIN strategy_files f ON f.id=t.file_id WHERE t.owner_id=$1 AND NOT t.archived ORDER BY t.created_at,t.id`,[user]);
  return {files,tanks};
}
async function fileRow(client,user,id,tables=rankedTables) {
  if(!uuid(id))throw new HttpError(404,'找不到策略文件。');
  const {rows:[f]}=await client.query(filesQuery(tables)+' AND f.id=$2',[user,id]);
  if (!f) throw new HttpError(404,'找不到策略文件。');
  return f;
}
export async function revisions(db,user,id,polar=false) {
  const tables=libraryTables(polar);
  await fileRow(db,user,id,tables);
  return (await db.query(`SELECT id,name,strategy,digest,created_at FROM ${tables.revisions} WHERE file_id=$1 ORDER BY created_at DESC,id`,[id])).rows;
}
async function applyFile(client,tank,f) {
  if(f.strategy.version==='polar-v1')throw new HttpError(422,'请在大乱斗坦克管理中绑定六人策略。');
  const version=await saveVersion(client,tank,strategyData(JSON.stringify(f.strategy)));
  await client.query('UPDATE tanks SET file_id=$2,active_strategy_id=$3,managed=true WHERE id=$1',[tank,f.id,version.id]);
  return version.id;
}
export async function editCollection(db,user,kind,id,method,body,editor) {
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    return editInTransaction(client,user,kind,id,method,body,editor);
  });
}
// Writers hold the collection lock while choosing and assigning the next free name.
async function requireFileSpace(client,user,tables=rankedTables){
  const {rows:[count]}=await client.query(`SELECT count(*)::int AS n FROM ${tables.files} WHERE owner_id=$1 AND NOT deleted`,[user]);
  if(count.n>=MAX_STRATEGIES)throw new HttpError(409,'每个账号最多保存 '+MAX_STRATEGIES+' 个策略。');
}
async function nextStrategyName(client,user,tables=rankedTables){
  const {rows:[available]}=await client.query(`SELECT '策略'||n AS name FROM generate_series(1,$2::int) AS n
    WHERE NOT EXISTS(SELECT FROM ${tables.files} WHERE owner_id=$1 AND NOT deleted AND name='策略'||n)
    ORDER BY n LIMIT 1`,[user,MAX_STRATEGIES]);
  return available.name;
}
function fieldError(field,message){
  return new HttpError(422,message,{code:'invalid_field',field,rule:message});
}
export function validateFileFields(body,requireSource=false,allowPolar=true){
  for(const key of ['name','versionName']){
    if(body[key]===undefined)continue;
    try{displayName(body[key]);}catch(error){throw fieldError(key,error.message);}
  }
  if(body.versionName!==undefined && !/[\p{Script=Han}]/u.test(body.versionName))throw fieldError('versionName','策略版本名须包含中文以体现打法。');
  if(body.style!==undefined && !styles.includes(body.style))throw fieldError('style','策略类型应为进攻型、防守型或均衡型。');
  if(requireSource||body.source!==undefined){
    try{return strategyData(body.source,{allowPolar:allowPolar===true,frontline:allowPolar==='frontline'});}catch(error){if(error instanceof HttpError)error.details={field:'source',code:'invalid_field',rule:error.message};throw error;}
  }
}
export function aiEditor(body){
  const model=body.modelVersion;
  if(typeof model!=='string'||!model.trim()||model.trim().length>120||/[\p{Cc}\p{Cf}]/u.test(model))
    throw fieldError('modelVersion','请在请求正文顶层补上 modelVersion，填写本次实际使用的模型名称和版本（1 至 120 个可见字符），然后重新提交。');
  return {kind:'ai',model:model.trim()};
}
export async function editInTransaction(client,user,kind,id,method,body,editor={kind:'player'}){
  if (kind==='tanks') {
    let versionId;
    if(!id && body.skin===undefined)body={...body,skin:'dawn'};
    const tank=id?(await client.query('SELECT id FROM tanks WHERE id=$1 AND owner_id=$2 AND NOT archived',[id,user])).rows[0]:await createTank(client,user,body.name);
    if (!tank) throw new HttpError(404,'找不到坦克。');
    if (method==='DELETE') {
      await client.query('UPDATE profiles SET ranked_tank_id=NULL WHERE id=$1 AND ranked_tank_id=$2',[user,id]);
      await client.query('UPDATE tanks SET archived=true,file_id=NULL WHERE id=$1',[id]);
    } else {
      if (id && body.name!==undefined) await rename(client,user,'ranked',id,displayName(body.name),body.renameRequestId);
      if (body.skin!==undefined) {
        await requireTankSkin(client,user,body.skin);
        await client.query('UPDATE tanks SET skin=$2 WHERE id=$1',[tank.id,body.skin]);
      }
      if (body.fileId===null) await client.query('UPDATE tanks SET managed=true,file_id=NULL,active_strategy_id=NULL WHERE id=$1',[tank.id]);
      else if(body.fileId!==undefined) versionId=await applyFile(client,tank.id,await fileRow(client,user,body.fileId));
      if(body.ranked===true) await client.query('UPDATE profiles SET ranked_tank_id=$2 WHERE id=$1',[user,tank.id]);
    }
    return versionId?{id:tank.id,versionId}:{id:tank.id};
  }
  if(body.importId!==undefined){
    if(!uuid(body.importId)||id)throw new HttpError(422,'无效的历史策略编号。');
    const {rows:[a]}=await client.query('SELECT * FROM legacy_strategy_imports WHERE owner_id=$1 AND id=$2',[user,body.importId]);
    if(!a)throw new HttpError(404,'找不到历史策略。');
    if(a.file_id)return {id:a.file_id};
    await requireFileSpace(client,user);
    const f=(await client.query("INSERT INTO strategy_files(owner_id,name,style) VALUES($1,$2,'均衡型') RETURNING id",[user,await nextStrategyName(client,user)])).rows[0];
    const r=(await client.query('INSERT INTO file_revisions(file_id,name,digest,strategy,created_at) VALUES($1,$2,$3,$4,$5) RETURNING id',[f.id,a.name,a.digest,a.strategy,a.created_at])).rows[0];
    await client.query('UPDATE strategy_files SET revision_id=$2,editor_kind=$3,editor_model=$4 WHERE id=$1',[f.id,r.id,editor.kind,editor.model??null]);
    await client.query('UPDATE legacy_strategy_imports SET file_id=$2 WHERE id=$1',[a.id,f.id]);
    return f;
  }
  return editLibraryFile(client,user,id,method,body,editor);
}
export async function editLibraryFile(client,user,id,method,body,editor={kind:'player'},polar=false){
  const tables=libraryTables(polar);
  const old=id?await fileRow(client,user,id,tables):null;
  if(method==='DELETE'){
    if(tables===frontlineTables){
      const bound=await client.query('SELECT FROM frontline_teams WHERE owner_id=$1 AND command_file_id=$2',[user,id]);
      if(bound.rowCount)throw new HttpError(409,'请先在战队编辑中关闭或切换指挥策略。');
    }
    const {rows}=await client.query(`SELECT name FROM ${tables.tanks} WHERE file_id=$1 AND NOT archived ORDER BY name,id`,[id]);
    if(rows.length) throw new HttpError(409,'无法删除 '+old.name+'，正在使用的坦克：'+rows.map(t=>t.name).join('、'));
    await client.query(`UPDATE ${tables.files} SET deleted=true WHERE id=$1`,[id]);
    if(!polar)await client.query('DELETE FROM strategy_drafts WHERE user_id=$1 AND id=$2',[user,id]);
    return {id};
  }
  const data=validateFileFields(body,!old,polar);
  const parsed=data?JSON.parse(data.strategy):old.strategy;
  // The format of the first revision fixes the file type for every binding.
  const fileType=tables===frontlineTables?frontlineFileType(parsed):undefined;
  if(fileType && old && frontlineFileType(old.strategy)!==fileType)
    throw fieldError('source','指挥策略和坦克策略不能互相替换，请新建对应类型的文件。');
  if(body.fileType!==undefined && body.fileType!==fileType)
    throw fieldError('fileType','策略类型与当前模式或文件内容不符。');
  if(!id)await requireFileSpace(client,user,tables);
  const name=displayName(body.name??old?.name??await nextStrategyName(client,user,tables));
  const style=body.style??old?.style??'均衡型';
  if(!styles.includes(style))throw new HttpError(422,'策略类型应为进攻型、防守型或均衡型。');
  if(!id){
    id=(await client.query(`INSERT INTO ${tables.files}(owner_id,name,style) VALUES($1,$2,$3) RETURNING id`,[user,name,style])).rows[0].id;
  }
  let revision=old?.revision;
  if(!old || body.source!==undefined) {
    const versionName=displayName(body.versionName??(/[\p{Script=Han}]/u.test(name)?name:describe(parsed)));
    if(!/[\p{Script=Han}]/u.test(versionName))throw new HttpError(422,'请给策略版本起一个体现打法的中文名称。');
    if(old?.digest!==data.hash||old.version_name!==versionName)revision=(await client.query(`INSERT INTO ${tables.revisions}(file_id,name,strategy,digest) VALUES($1,$2,$3,$4) RETURNING id`,[id,versionName,data.strategy,data.hash])).rows[0].id;
  }
  await client.query(`UPDATE ${tables.files} SET name=$2,style=$3,revision_id=$4,modified_at=CASE WHEN $5 THEN clock_timestamp() ELSE modified_at END,editor_kind=$6,editor_model=$7 WHERE id=$1`,[id,name,style,revision,Boolean(old),editor.kind,editor.model??null]);
  if(!polar && revision!==old?.revision){
    const {rows}=await client.query('SELECT id FROM tanks WHERE file_id=$1 AND NOT archived ORDER BY id',[id]);
    for(const tank of rows)await applyFile(client,tank.id,{id,strategy:parsed});
  }
  return {id,name,style,revision,...(fileType?{fileType}:{})};
}
