import {defaultTankSkin} from '../public/skins.mjs';
import {transaction} from './db.mjs';
import {displayName,HttpError,strategyData,uuid} from './validation.mjs';
import {levelForXp,POLAR_SKINS,polarRules,validateTalents} from '../public/polar-rules.mjs';
import {confirmedPrice,insufficientCoins} from './shop-products.mjs';

export const UNITS=120;
export async function lockAccount(client,user) {
  await client.query('INSERT INTO polar_accounts(user_id) VALUES($1) ON CONFLICT DO NOTHING',[user]);
  const {rows:[account]}=await client.query('SELECT * FROM polar_accounts WHERE user_id=$1 FOR UPDATE',[user]);
  await client.query(`INSERT INTO polar_pages(user_id,id,name)
    SELECT $1,n,'天赋页 '||n FROM generate_series(1,3) n ON CONFLICT DO NOTHING`,[user]);
  return account;
}
async function config(client,user,row) {
  const {rows:[tank]}=await client.query(`SELECT t.file_id,t.skin,r.strategy FROM polar_tanks t
    LEFT JOIN polar_files f ON f.id=t.file_id AND NOT f.deleted LEFT JOIN polar_file_revisions r ON r.id=f.revision_id
    WHERE t.owner_id=$1 AND t.id=$2 AND NOT t.archived`,[user,row.garage_tank_id]);
  return {tankId:row.garage_tank_id,pageId:row.page_id,passive:row.passive,
    fileId:tank?.file_id??null,skinId:tank?(tank.skin??defaultTankSkin):null,valid:Boolean(tank?.strategy && eligibleStrategy(tank.strategy))};
}
async function accountView(client,user,row) {
  const {rows:pages}=await client.query('SELECT id,name,nodes,version FROM polar_pages WHERE user_id=$1 ORDER BY id',[user]);
  const {rows:skins}=await client.query('SELECT skin_id FROM polar_skins WHERE user_id=$1 ORDER BY skin_id',[user]);
  const {rows:equipped}=await client.query('SELECT id,skin FROM polar_tanks WHERE owner_id=$1 AND NOT archived',[user]);
  const tankSkins=Object.fromEntries(equipped.map(t=>[t.id,t.skin??defaultTankSkin]));
  const xp=Number(row.xp_units)/UNITS;
  return {level:levelForXp(xp),xp,coins:Number(row.coin_units)/UNITS,xpUnits:Number(row.xp_units),coinUnits:Number(row.coin_units),
    pages,tankSkins,ownedSkins:skins.map(s=>s.skin_id),config:await config(client,user,row)};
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
    if(name!==undefined && name!==page.name && [...displayName(name)].length>15)throw new HttpError(422,'天赋页名称最多 15 个字。');
    const {rows:[saved]}=await client.query(`UPDATE polar_pages SET name=$3,nodes=$4,version=version+1
      WHERE user_id=$1 AND id=$2 RETURNING id,name,nodes,version`,[user,pageId,displayName(name??page.name),clean]);
    const diff=Object.fromEntries([...new Set([...Object.keys(page.nodes),...Object.keys(clean)])]
      .filter(k=>(page.nodes[k]??0)!==(clean[k]??0)).map(k=>[k,{before:page.nodes[k]??0,after:clean[k]??0}]));
    return {...saved,diff};
  });
}
export function savePolarConfig(db,user,body) {
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock_shared(812036)');
    const old=await lockAccount(client,user);
    const tankId=body.tankId===undefined?old.garage_tank_id:body.tankId;
    const pageId=body.pageId===undefined?old.page_id:body.pageId;
    const passive=body.passive===undefined?(!old.garage_tank_id||old.passive):body.passive;
    if(body.fileId!==undefined || body.skinId!==undefined || body.skin!==undefined)
      throw new HttpError(422,'请在大乱斗坦克管理中绑定策略和装备外观。');
    if(typeof passive!=='boolean'||!uuid(tankId)||!Number.isInteger(pageId))
      throw new HttpError(422,'请选择自己的大乱斗坦克和天赋页。');
    const selected=await config(client,user,{garage_tank_id:tankId,page_id:pageId,passive});
    if(!selected.valid)throw new HttpError(422,'请先给这辆大乱斗坦克绑定有效的大乱斗策略。');
    if(!(await client.query('SELECT FROM polar_pages WHERE user_id=$1 AND id=$2',[user,pageId])).rowCount)
      throw new HttpError(422,'请选择自己拥有的天赋页。');
    await client.query('UPDATE polar_accounts SET garage_tank_id=$2,page_id=$3,passive=$4 WHERE user_id=$1',[user,tankId,pageId,passive]);
    return selected;
  });
}
export function purchasePolarItem(db,user,{kind,requestId,skinId,pageId,expectedPrice}) {
  if(!uuid(requestId))throw new HttpError(422,'购买须使用 UUID 请求编号。');
  if(kind!=='page' && !(kind==='skin'&&POLAR_SKINS.some(s=>s.id===skinId)))throw new HttpError(422,'商品不存在。');
  if(kind==='page' && pageId!==undefined && (!Number.isInteger(pageId)||pageId<=polarRules.freePages||pageId>polarRules.pageLimit))
    throw new HttpError(422,'加购天赋页编号无效。');
  const item=kind==='page'?(pageId===undefined?'page':'page/'+pageId):'skin/'+skinId;
  return transaction(db,async client=>{
    const row=await lockAccount(client,user);
    const {rows:[receipt]}=await client.query('SELECT item,paid_price FROM polar_purchases WHERE user_id=$1 AND request_id=$2',[user,requestId]);
    if(receipt){
      if(receipt.item!==item)throw new HttpError(409,'请求编号已用于另一笔购买。');
      return {...await accountView(client,user,row),paidPrice:receipt.paid_price};
    }
    const price=await confirmedPrice(client,kind==='page'?'page':skinId,expectedPrice);
    const before=await accountView(client,user,row);
    const nextPage=Array.from({length:polarRules.pageLimit},(_,i)=>i+1).find(id=>!before.pages.some(p=>p.id===id));
    const pageOwned=kind==='page' && pageId!==undefined && before.pages.some(p=>p.id===pageId);
    if(kind==='page' && !pageOwned){
      if(before.pages.length>=polarRules.pageLimit)throw new HttpError(409,'天赋页已达 10 页上限。');
      if(pageId!==undefined && pageId!==nextPage)throw new HttpError(409,'请依序加购下一张天赋页。');
    }
    const paidPrice=(kind==='page'?pageOwned:before.ownedSkins.includes(skinId))?0:price;
    if(paidPrice){
      const cost=paidPrice*UNITS;
      if(Number(row.coin_units)<cost)throw insufficientCoins(paidPrice);
      if(kind==='page'){
        const id=nextPage;
        await client.query('INSERT INTO polar_pages(user_id,id,name) VALUES($1,$2,$3)',[user,id,'天赋页 '+id]);
      }else await client.query('INSERT INTO polar_skins(user_id,skin_id) VALUES($1,$2)',[user,skinId]);
      row.coin_units=(await client.query('UPDATE polar_accounts SET coin_units=coin_units-$2 WHERE user_id=$1 RETURNING coin_units',[user,cost])).rows[0].coin_units;
    }
    await client.query('INSERT INTO polar_purchases(user_id,request_id,item,paid_price) VALUES($1,$2,$3,$4)',[user,requestId,item,paidPrice]);
    return {...await accountView(client,user,row),paidPrice};
  });
}
