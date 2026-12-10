import {randomBytes} from 'node:crypto';
import {configuredCoinReward} from './account-items.mjs';
import {transaction} from './db.mjs';
import {HttpError,digest,uuid} from './validation.mjs';

function offset(params){
  const n=Number(params.get('offset')??0);
  if(!Number.isInteger(n)||n<0||n>2147483647)throw new HttpError(422,'分页位置无效。');
  return n;
}
async function batch(db,id){
  const {rows:[group]}=await db.query('SELECT * FROM cdk_batches WHERE id=$1',[id]);
  if(!group)throw new HttpError(404,'找不到兑换码批次。');
  const {rows:codes}=await db.query('SELECT code,code_digest AS "usageKey",uses FROM issued_cdks WHERE batch_id=$1 ORDER BY code',[id]);
  return {...group,codes};
}
export async function manageCdks(db,path,method,params,read){
  if(path==='cdks'&&method==='GET'){
    const {rows}=await db.query(`SELECT b.*,COALESCE((SELECT sum(uses) FROM issued_cdks c WHERE c.batch_id=b.id),0)::bigint AS uses
      FROM cdk_batches b ORDER BY created_at DESC,id LIMIT 21 OFFSET $1`,[offset(params)]);
    return {batches:rows.slice(0,20),more:rows.length>20};
  }
  if(path==='cdks'&&method==='POST'){
    const {requestId,kind,coins,quantity,customCode=''}=await read();
    if(typeof customCode!=='string')throw new HttpError(422,'自定义兑换码格式无效。');
    const custom=customCode.trim()||null;
    if(custom && (kind!=='per_account'||quantity!==1||custom.length>128||!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*$/u.test(custom)))
      throw new HttpError(422,'自定义码仅用于单个长期码，以文字或数字开头，可含点、下划线和连字符，最多 128 字符。');
    if(custom && (custom.toLowerCase()==='superadmin'||configuredCoinReward(custom)))throw new HttpError(409,'该兑换码已占用。');
    if(!uuid(requestId)||!['per_account','single_use'].includes(kind)||!Number.isInteger(coins)||coins<1||coins>1e9||
        !Number.isInteger(quantity)||quantity<1||quantity>500)throw new HttpError(422,'请选择有效类型、奖励金币与生成数量（1 至 500）。');
    return transaction(db,async client=>{
      const fresh=await client.query('INSERT INTO cdk_batches(id,kind,coins,quantity,custom_code) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[requestId,kind,coins,quantity,custom]);
      if(fresh.rowCount){
        if(custom && (await client.query('SELECT 1 FROM cdk_redemptions WHERE code_digest=$1 LIMIT 1',[digest(custom)])).rowCount)throw new HttpError(409,'该兑换码已使用过。');
        const codes=custom?[custom]:Array.from({length:quantity},()=>randomBytes(16).toString('hex').toUpperCase().match(/.{8}/g).join('-'));
        const issued=await client.query('INSERT INTO issued_cdks(code,code_digest,batch_id) SELECT code,hash,$1 FROM unnest($2::text[],$3::text[]) AS c(code,hash) ON CONFLICT DO NOTHING',[requestId,codes,codes.map(digest)]);
        if(issued.rowCount!==quantity)throw new HttpError(409,'该兑换码已占用。');
      }
      const result=await batch(client,requestId);
      if(result.kind!==kind||result.coins!==coins||result.quantity!==quantity||result.custom_code!==custom)throw new HttpError(409,'该请求编号已用于其他批次。');
      return result;
    });
  }
  const parts=path.split('/');
  if(method==='GET'&&parts.length===2&&uuid(parts[1]))return batch(db,parts[1]);
  if(method==='GET'&&parts.length===3&&parts[1]==='usage'&&/^[a-f0-9]{64}$/.test(parts[2])){
    const {rows}=await db.query(`SELECT p.nickname,r.user_id,r.claimed_at FROM cdk_redemptions r JOIN profiles p ON p.id=r.user_id
      WHERE r.code_digest=$1 ORDER BY r.claimed_at DESC,r.user_id LIMIT 31 OFFSET $2`,[parts[2],offset(params)]);
    return {claims:rows.slice(0,30),more:rows.length>30};
  }
  throw new HttpError(404,'找不到兑换码操作。');
}
