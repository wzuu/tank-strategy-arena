import {POLAR_SKINS,polarRules} from '../public/polar-rules.mjs';
import {HttpError} from './validation.mjs';

// The catalog is fixed in code. Initial prices also describe what clients
// opened before the upgrade displayed when they did not send a quote.
const catalog=new Map([
  ...POLAR_SKINS.map(({id,name,price})=>[id,{name,kind:'skin',price}]),
  ['page',{name:'额外天赋页',kind:'page',price:polarRules.pagePrice}],
  ['rename-card',{name:'改名卡',kind:'rename-card',price:2888}],
  ['download-credit',{name:'回放下载次数',kind:'download-credit',price:648}]
]);

export async function shopProducts(db){
  const {rows}=await db.query('SELECT id,price,listed FROM shop_products');
  const offers=new Map(rows.map(row=>[row.id,row]));
  return Array.from(catalog,([id,item])=>{
    if(!offers.has(id))throw new Error('Missing shop product');
    return {...item,...offers.get(id)};
  });
}

export async function listedPrices(db){
  const {rows}=await db.query('SELECT id,price FROM shop_products WHERE listed');
  return Object.fromEntries(rows.filter(r=>catalog.has(r.id)).map(r=>[r.id,r.price]));
}

export async function updateShopProduct(db,id,body){
  const item=catalog.get(id);
  if(!item)throw new HttpError(404,'商品不存在。');
  if(!body || typeof body!=='object' || Array.isArray(body) || !Object.keys(body).length ||
      Object.keys(body).some(k=>k!=='price'&&k!=='listed'))throw new HttpError(422,'只能修改商品单价和上架状态。');
  const {price,listed}=body;
  if(price!==undefined && (!Number.isInteger(price)||price<1||price>1_000_000_000))
    throw new HttpError(422,'金币单价须为 1 至 10 亿的整数。');
  if(listed!==undefined && typeof listed!=='boolean')throw new HttpError(422,'上架状态无效。');
  const {rows:[row]}=await db.query(`UPDATE shop_products SET price=COALESCE($2,price),listed=COALESCE($3,listed)
    WHERE id=$1 RETURNING id,price,listed`,[id,price,listed]);
  if(!row)throw new HttpError(404,'商品不存在。');
  return {...item,...row};
}

// Call after locking the wallet and checking for a previous receipt. The
// share lock keeps this offer valid until debit and grant commit together.
export async function confirmedPrice(client,id,expectedPrice){
  const item=catalog.get(id);
  if(!item)throw new HttpError(422,'商品不存在。');
  const {rows:[offer]}=await client.query('SELECT price,listed FROM shop_products WHERE id=$1 FOR SHARE',[id]);
  if(!offer?.listed)throw new HttpError(409,'商品已下架。',{code:'shop_unlisted',id});
  const quoted=expectedPrice===undefined?item.price:expectedPrice;
  if(offer.price!==quoted)throw new HttpError(409,
    '商品价格已调整为 '+offer.price.toLocaleString('zh-CN')+' 金币，请重新确认。',{code:'shop_price_changed',id,price:offer.price});
  return offer.price;
}

export function insufficientCoins(price){
  return new HttpError(409,'金币不足，本次购买需要 '+price.toLocaleString('zh-CN')+' 金币。',{code:'shop_insufficient_coins',price});
}
