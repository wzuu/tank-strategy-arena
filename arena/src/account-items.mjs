import {createHash} from 'node:crypto';
import {starterSkinNames,shopSkins} from '../public/skins.mjs';
import {polarRules} from '../public/polar-rules.mjs';
import {transaction} from './db.mjs';
import {HttpError,uuid} from './validation.mjs';
import {confirmedPrice,insufficientCoins} from './shop-products.mjs';

const localRewards=[{code:'ARENA-DEV-COINS',reward:'coins',quantity:2888},{code:'ARENA-DEV-COINS-2',reward:'coins',quantity:2888}];
function rewards(){
  if(!process.env.ARENA_CDK_REWARDS)return process.env.ARENA_DEV==='1'?localRewards:[];
  const list=JSON.parse(process.env.ARENA_CDK_REWARDS);
  if(!Array.isArray(list)||list.some(r=>typeof r?.code!=='string'||!r.code.trim()||r.code.length>128
    || !['coins','rename-card'].includes(r.reward)||!Number.isSafeInteger(r.quantity)||r.quantity<1||r.quantity>1_000_000_000))
    throw Error('Invalid ARENA_CDK_REWARDS configuration');
  return list.filter(r=>r.reward==='coins');
}
export const configuredCoinReward=code=>rewards().find(r=>r.code===code);
export async function requireTankSkin(db,user,id){
  if(typeof id==='string' && Object.hasOwn(starterSkinNames,id))return;
  if(!shopSkins.some(s=>s.id===id))throw new HttpError(422,'未知皮肤。');
  if(!(await db.query('SELECT FROM polar_skins WHERE user_id=$1 AND skin_id=$2',[user,id])).rowCount)
    throw new HttpError(422,'请先拥有要装备的商城皮肤。');
}
export async function inventory(db,user,withCatalog=false){
  // Read the balance and purchases from one snapshot. The three free pages
  // belong to every account, even before its first visit to the talent editor.
  const {rows:[r]}=await db.query(`SELECT coin_units,xp_units,rename_cards,download_credits,offers.prices,
    ARRAY(SELECT skin_id FROM polar_skins WHERE user_id=$1 ORDER BY skin_id) AS skins,
    CASE WHEN $3 THEN ARRAY(SELECT generate_series(1,$2::integer)
      UNION ALL SELECT id FROM polar_pages WHERE user_id=$1 AND id>$2 ORDER BY 1) END AS pages
    FROM (SELECT COALESCE(jsonb_object_agg(id,price),'{}') AS prices FROM shop_products WHERE listed) offers
    LEFT JOIN polar_accounts ON user_id=$1`,[user,polarRules.freePages,withCatalog]);
  const {prices}=r;
  return {xp:Number(r?.xp_units??0)/120,ownedSkins:r.skins,coins:Number(r?.coin_units??0)/120,
    renameCards:r?.rename_cards??0,renamePrice:prices['rename-card']??null,
    downloadCredits:r?.download_credits??0,downloadPrice:prices['download-credit']??null,...(withCatalog?{prices,pageIds:r.pages}:{})};
}
async function wallet(client,user){
  await client.query('INSERT INTO polar_accounts(user_id) VALUES($1) ON CONFLICT DO NOTHING',[user]);
  await client.query('SELECT user_id FROM polar_accounts WHERE user_id=$1 FOR UPDATE',[user]);
}
export async function redeem(db,user,value){
  const code=typeof value==='string'?value.trim():'';
  if(!code||code.length>128)throw new HttpError(422,'兑换码无效。');
  const digest=createHash('sha256').update(code).digest('hex');
  return transaction(db,async c=>{
    const {rows:[issued]}=await c.query(`SELECT b.kind,b.coins,s.uses FROM issued_cdks s JOIN cdk_batches b ON b.id=s.batch_id WHERE s.code=$1 FOR UPDATE OF s`,[code]);
    const item=issued?{reward:'coins',quantity:issued.coins}:configuredCoinReward(code);
    if(!item)throw new HttpError(422,'兑换码无效。');
    if(issued?.kind==='single_use'&&issued.uses>0)throw new HttpError(409,'该一次性兑换码已被领取。');
    await wallet(c,user);
    const claimed=await c.query('INSERT INTO cdk_redemptions(user_id,code_digest,reward,quantity) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [user,digest,item.reward,item.quantity]);
    if(!claimed.rowCount)throw new HttpError(409,'本账号已领取过此兑换码。');
    if(issued)await c.query('UPDATE issued_cdks SET uses=uses+1 WHERE code=$1',[code]);
    await c.query('UPDATE polar_accounts SET coin_units=coin_units+$2::bigint WHERE user_id=$1',[user,item.quantity*120]);
    return {...await inventory(c,user),reward:item.reward,quantity:item.quantity};
  });
}
export const purchaseRenameCard=(db,user,id,price)=>purchaseItem(db,user,id,'rename-card',price);
export const purchaseDownload=(db,user,id,price)=>purchaseItem(db,user,id,'download',price);
async function purchaseItem(db,user,id,item,expectedPrice){
  if(!uuid(id))throw new HttpError(422,'购买须使用 UUID 请求编号。');
  return transaction(db,async c=>{
    await wallet(c,user);
    const prior=(await c.query('SELECT item,paid_price FROM polar_purchases WHERE user_id=$1 AND request_id=$2',[user,id])).rows[0];
    if(prior&&prior.item!==item)throw new HttpError(409,'请求编号已用于另一笔购买。');
    let paidPrice=prior?.paid_price;
    if(!prior){
      const download=item==='download',column=download?'download_credits':'rename_cards';
      paidPrice=await confirmedPrice(c,download?'download-credit':item,expectedPrice);
      const bought=await c.query(`UPDATE polar_accounts SET ${column}=${column}+1,coin_units=coin_units-$2 WHERE user_id=$1 AND coin_units>=$2`,[user,paidPrice*120]);
      if(!bought.rowCount)throw insufficientCoins(paidPrice);
      await c.query('INSERT INTO polar_purchases(user_id,request_id,item,paid_price) VALUES($1,$2,$3,$4)',[user,id,item,paidPrice]);
    }
    return {...await inventory(c,user,true),paidPrice};
  });
}
const names={nickname:['profiles','nickname'],ranked:['tanks','name'],polar:['polar_tanks','name'],frontline:['frontline_tanks','name']};
// Call inside the transaction that also applies the rest of the editor fields.
export async function rename(client,user,target,id,name,requestId){
  if(requestId!==undefined && !uuid(requestId))throw new HttpError(422,'改名请求编号无效。');
  const [table,column]=names[target],owned=target==='nickname'?'id=$2':'owner_id=$2 AND NOT archived';
  const {rows:[record]}=await client.query(`SELECT ${column} AS name,name_chosen FROM ${table} WHERE id=$1 AND ${owned} FOR UPDATE`,[id,user]);
  if(!record)throw new HttpError(404,'找不到编辑对象。');
  if(requestId){
    const {rows:[receipt]}=await client.query('SELECT target,target_id,chosen_name FROM rename_requests WHERE user_id=$1 AND request_id=$2',[user,requestId]);
    if(receipt){
      if(receipt.target!==target||receipt.target_id!==id||receipt.chosen_name!==name)throw new HttpError(409,'改名请求编号已用于其他操作。');
      return record.name;
    }
  }
  if(record.name!==name){
    // Check uniqueness and reserved names before consuming inventory.
    await client.query(`UPDATE ${table} SET ${column}=$2,name_chosen=true WHERE id=$1`,[id,name]);
    if(record.name_chosen){
      const spent=await client.query('UPDATE polar_accounts SET rename_cards=rename_cards-1 WHERE user_id=$1 AND rename_cards>0',[user]);
      if(!spent.rowCount){
        const {rows:[offer]}=await client.query("SELECT price FROM shop_products WHERE id='rename-card' AND listed");
        throw new HttpError(409,offer?'改名卡不足，请先去商城购买。':'改名卡不足，商品已下架。');
      }
    }
  }
  if(requestId)await client.query('INSERT INTO rename_requests VALUES($1,$2,$3,$4,$5)',[user,requestId,target,id,name]);
  return name;
}
