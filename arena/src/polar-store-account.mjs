import {transaction} from './db.mjs';
import {displayName,HttpError,strategyData,uuid} from './validation.mjs';
import {levelForXp,POLAR_SKINS,polarRules,validateTalents} from '../public/polar-rules.mjs';

export const UNITS=120;
export async function lockAccount(client,user) {
  await client.query('INSERT INTO polar_accounts(user_id) VALUES($1) ON CONFLICT DO NOTHING',[user]);
  const {rows:[account]}=await client.query('SELECT * FROM polar_accounts WHERE user_id=$1 FOR UPDATE',[user]);
  await client.query(`INSERT INTO polar_pages(user_id,id,name)
    SELECT $1,n,'天赋页 '||n FROM generate_series(1,3) n ON CONFLICT DO NOTHING`,[user]);
  return account;
}
function config(row) {
  return {tankId:row.tank_id,fileId:row.file_id,pageId:row.page_id,skinId:row.skin_id,passive:row.passive};
}
async function accountView(client,user,row) {
  const {rows:pages}=await client.query('SELECT id,name,nodes,version FROM polar_pages WHERE user_id=$1 ORDER BY id',[user]);
  const {rows:skins}=await client.query('SELECT skin_id FROM polar_skins WHERE user_id=$1 ORDER BY skin_id',[user]);
  const {rows:equipped}=await client.query('SELECT tank_id,skin_id FROM polar_tank_skins WHERE user_id=$1',[user]);
  const tankSkins=Object.fromEntries(equipped.map(s=>[s.tank_id,s.skin_id]));
  const {rows:[valid]}=await client.query(`SELECT r.strategy FROM tanks t JOIN strategy_files f ON f.owner_id=t.owner_id
    JOIN file_revisions r ON r.id=f.revision_id WHERE t.owner_id=$1 AND t.id=$2 AND NOT t.archived AND f.id=$3 AND NOT f.deleted`,
    [user,row.tank_id,row.file_id]);
  const xp=Number(row.xp_units)/UNITS;
  return {level:levelForXp(xp),xp,coins:Number(row.coin_units)/UNITS,xpUnits:Number(row.xp_units),coinUnits:Number(row.coin_units),
    pages,tankSkins,ownedSkins:skins.map(s=>s.skin_id),config:{...config(row),valid:Boolean(valid&&eligibleStrategy(valid.strategy))}};
}
export function eligibleStrategy(strategy){
  try{strategyData(JSON.stringify(strategy),{allowPolar:true});return true;}
  catch(error){if(error instanceof HttpError)return false;throw error;}
}
export function getPolarAccount(db,user) {
  return transaction(db,async client=>accountView(client,user,await lockAccount(client,user)));
}
export function savePolarPage(db,user,pageId,{name,nodes,version}) {
  return transaction(db,async client=>{
    const row=await lockAccount(client,user);
    if(!Number.isInteger(pageId)||pageId<1||pageId>10)throw new HttpError(422,'请选择有效天赋页。');
    const {rows:[page]}=await client.query('SELECT * FROM polar_pages WHERE user_id=$1 AND id=$2',[user,pageId]);
    if(!page)throw new HttpError(404,'未拥有该天赋页。');
    if(!Number.isInteger(version)||version!==page.version)throw new HttpError(409,'天赋页版本冲突，请刷新后重试。');
    if(nodes===undefined && name===undefined)throw new HttpError(422,'请提交天赋节点或天赋页名称。');
    const next=nodes===undefined?page.nodes:nodes;
    const error=validateTalents(next,levelForXp(Number(row.xp_units)/UNITS));
    if(error)throw new HttpError(422,error);
    const clean=Object.fromEntries(Object.entries(next).filter(([,rank])=>rank>0));
    const {rows:[saved]}=await client.query(`UPDATE polar_pages SET name=$3,nodes=$4,version=version+1
      WHERE user_id=$1 AND id=$2 RETURNING id,name,nodes,version`,[user,pageId,displayName(name??page.name),clean]);
    const diff=Object.fromEntries([...new Set([...Object.keys(page.nodes),...Object.keys(clean)])]
      .filter(k=>(page.nodes[k]??0)!==(clean[k]??0)).map(k=>[k,{before:page.nodes[k]??0,after:clean[k]??0}]));
    return {...saved,diff};
  });
}
export function savePolarConfig(db,user,body) {
  return transaction(db,async client=>{
    const old=config(await lockAccount(client,user));
    const next={...old,...body};
    if(typeof next.passive!=='boolean' || !uuid(next.tankId)|| !uuid(next.fileId) || !Number.isInteger(next.pageId))
      throw new HttpError(422,'请选择自己的坦克、策略文件和天赋页。');
    const {rows:[valid]}=await client.query(`SELECT r.strategy FROM tanks t,strategy_files f,polar_pages p,file_revisions r
      WHERE t.id=$2 AND t.owner_id=$1 AND NOT t.archived AND f.id=$3 AND f.owner_id=$1
      AND NOT f.deleted AND f.revision_id=r.id AND p.user_id=$1 AND p.id=$4`,[user,next.tankId,next.fileId,next.pageId]);
    if(!valid||!eligibleStrategy(valid.strategy))throw new HttpError(422,'出战配置包含不可用的坦克、策略或天赋页。');
    if(body.skinId===undefined)next.skinId=(await client.query('SELECT skin_id FROM polar_tank_skins WHERE user_id=$1 AND tank_id=$2',[user,next.tankId])).rows[0]?.skin_id??null;
    if(next.skinId!==null && !(await client.query('SELECT FROM polar_skins WHERE user_id=$1 AND skin_id=$2',[user,next.skinId])).rowCount)
      throw new HttpError(422,'请先解锁该外观。');
    await client.query(`INSERT INTO polar_tank_skins(user_id,tank_id,skin_id) VALUES($1,$2,$3)
      ON CONFLICT(user_id,tank_id) DO UPDATE SET skin_id=excluded.skin_id`,[user,next.tankId,next.skinId]);
    const {rows:[row]}=await client.query(`UPDATE polar_accounts SET tank_id=$2,file_id=$3,page_id=$4,skin_id=$5,passive=$6
      WHERE user_id=$1 RETURNING *`,[user,next.tankId,next.fileId,next.pageId,next.skinId,body.passive??(old.tankId?old.passive:true)]);
    return {...config(row),valid:true};
  });
}
export function purchasePolarItem(db,user,{kind,requestId,skinId,pageId}) {
  if(!uuid(requestId))throw new HttpError(422,'购买须使用 UUID 请求编号。');
  if(kind!=='page' && !(kind==='skin'&&POLAR_SKINS.some(s=>s.id===skinId)))throw new HttpError(422,'商品不存在。');
  if(kind==='page' && pageId!==undefined && (!Number.isInteger(pageId)||pageId<=polarRules.freePages||pageId>polarRules.pageLimit))
    throw new HttpError(422,'加购天赋页编号无效。');
  const item=kind==='page'?(pageId===undefined?'page':'page/'+pageId):'skin/'+skinId;
  return transaction(db,async client=>{
    const row=await lockAccount(client,user);
    const {rows:[receipt]}=await client.query('SELECT item FROM polar_purchases WHERE user_id=$1 AND request_id=$2',[user,requestId]);
    if(receipt){
      if(receipt.item!==item)throw new HttpError(409,'请求编号已用于另一笔购买。');
      return accountView(client,user,row);
    }
    const before=await accountView(client,user,row);
    const pageOwned=kind==='page' && pageId!==undefined && pageId<=before.pages.length;
    if(kind==='page' && !pageOwned){
      if(before.pages.length>=polarRules.pageLimit)throw new HttpError(409,'天赋页已达 10 页上限。');
      if(pageId!==undefined && pageId!==before.pages.length+1)throw new HttpError(409,'请依序加购下一张天赋页。');
    }
    if(kind==='page'?!pageOwned:!before.ownedSkins.includes(skinId)){
      const cost=(kind==='page'?polarRules.pagePrice:POLAR_SKINS.find(s=>s.id===skinId).price)*UNITS;
      if(Number(row.coin_units)<cost)throw new HttpError(409,'大乱斗金币不足。');
      if(kind==='page'){
        const id=before.pages.length+1;
        await client.query('INSERT INTO polar_pages(user_id,id,name) VALUES($1,$2,$3)',[user,id,'天赋页 '+id]);
      }else await client.query('INSERT INTO polar_skins(user_id,skin_id) VALUES($1,$2)',[user,skinId]);
      row.coin_units=(await client.query('UPDATE polar_accounts SET coin_units=coin_units-$2 WHERE user_id=$1 RETURNING coin_units',[user,cost])).rows[0].coin_units;
    }
    await client.query('INSERT INTO polar_purchases(user_id,request_id,item) VALUES($1,$2,$3)',[user,requestId,item]);
    return accountView(client,user,row);
  });
}
