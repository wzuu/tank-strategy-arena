import {createHmac,randomBytes} from 'node:crypto';
import {config} from './config.mjs';
import {transaction} from './db.mjs';
import {digest,displayName,HttpError} from './validation.mjs';

const taskScopes={
  create:['strategies','tanks'],
  optimize:['history','strategies','simulate'],
  review:['history','strategies'],
  simulate:['strategy_read','simulate'],
  ranked:['ranked'],
  polar_match:['polar_match'],
  frontline_match:['frontline_match'],
  polar:['polar','simulate','history','strategies','tanks']
};
const claimFormat=/^[A-Za-z0-9_-]{43}$/;
const pairingFormat=/^tsa_pair_[A-Za-z0-9_-]{43}$/;
export const connectionTokenFormat=/^Bearer (tsa_connection_[A-Za-z0-9_-]{43})$/i;
const connectionDigest=token=>createHmac('sha256',config.aiKeySecret).update('ai-connection-verifier/v1:').update(token).digest('hex');

export async function accountCanIssue(db,user){
  const {rows:[account]}=await db.query(`SELECT p.restricted_until<=now() AND (p.subject NOT LIKE 'invite:%' OR COALESCE(i.expires_at>clock_timestamp(),false)) AS allowed
    FROM profiles p LEFT JOIN invites i ON p.subject LIKE 'invite:%' AND i.digest=substring(p.subject FROM 8) AND i.used_by=p.id
    WHERE p.id=$1`,[user]);
  return Boolean(account?.allowed);
}

export async function issuePairCode(db,user,task){
  if(typeof task!=='string' || !Object.hasOwn(taskScopes,task))throw new HttpError(422,'请选择有效的 AI 任务。');
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1),31)',[user]);
    if(!await accountCanIssue(client,user))throw new HttpError(403,'账号接入期限已过。');
    await client.query("DELETE FROM ai_connections WHERE user_id=$1 AND status<>'active' AND expires_at<=clock_timestamp()",[user]);
    const {rows:[count]}=await client.query('SELECT count(*)::int AS total FROM ai_connections WHERE user_id=$1',[user]);
    if(count.total>=64)throw new HttpError(429,'请先清理不用的 AI 接入。');
    const code='tsa_pair_'+randomBytes(32).toString('base64url'),scopes=taskScopes[task];
    const {rows:[row]}=await client.query('INSERT INTO ai_connections(user_id,pair_digest,allowed_scopes) VALUES($1,$2,$3) RETURNING expires_at',[user,digest(code),scopes]);
    return {code,scopes,expiresAt:row.expires_at};
  });
}

export async function requestConnection(db,{code,claimSecret,name,scopes}){
  if(typeof code!=='string' || !pairingFormat.test(code) || typeof claimSecret!=='string' || !claimFormat.test(claimSecret)){
    throw new HttpError(401,'配对码或领取凭证无效。');
  }
  name=displayName(name);
  if(!Array.isArray(scopes) || scopes.length<1 || scopes.length>Math.max(...Object.values(taskScopes).map(task=>task.length)) || scopes.some(scope=>typeof scope!=='string')){
    throw new HttpError(422,'请选择需要的权限。');
  }
  scopes=[...new Set(scopes)].sort();
  const claimDigest=digest(claimSecret);
  return transaction(db,async client=>{
    const {rows:[pair]}=await client.query('SELECT * FROM ai_connections WHERE pair_digest=$1 AND expires_at>clock_timestamp() FOR UPDATE',[digest(code)]);
    if(!pair || !await accountCanIssue(client,pair.user_id))throw new HttpError(401,'配对码无效或已过期。');
    if(pair.status!=='code'){
      if(pair.claim_digest!==claimDigest || pair.name!==name || JSON.stringify(pair.scopes)!==JSON.stringify(scopes)){
        throw new HttpError(409,'配对码已用于其他申请。');
      }
      return {id:pair.id,status:pair.status};
    }
    if(scopes.some(scope=>!pair.allowed_scopes.includes(scope)))throw new HttpError(403,'所申请的权限超出此配对码范围。');
    await client.query(`UPDATE ai_connections SET name=$2,scopes=$3,claim_digest=$4,status='pending',
      expires_at=clock_timestamp()+interval '15 minutes' WHERE id=$1`,[pair.id,name,scopes,claimDigest]);
    return {id:pair.id,status:'pending'};
  });
}

export async function claimConnection(db,id,secret){
  if(typeof secret!=='string' || !claimFormat.test(secret))throw new HttpError(401,'领取凭证无效。');
  return transaction(db,async client=>{
    const {rows:[grant]}=await client.query(`SELECT user_id,status,token_digest FROM ai_connections
      WHERE id=$1 AND claim_digest=$2 AND expires_at>clock_timestamp() FOR UPDATE`,[id,digest(secret)]);
    if(!grant || !await accountCanIssue(client,grant.user_id))throw new HttpError(401,'申请无效或已过期。');
    if(grant.status==='pending')return {status:'pending'};
    const token='tsa_connection_'+createHmac('sha256',config.aiKeySecret)
      .update('ai-connection/v1:'+id+':'+secret).digest('base64url');
    if(grant.status==='active' && grant.token_digest!==connectionDigest(token))throw new HttpError(503,'凭据暂时无法恢复。');
    if(grant.status==='approved'){
      await client.query("UPDATE ai_connections SET status='active',token_digest=$2 WHERE id=$1",[id,connectionDigest(token)]);
    }
    return {status:'active',token};
  });
}

export async function manageConnections(db,user,method,id){
  if(method==='GET'){
    const {rows:connections}=await db.query(`SELECT id,name,scopes,status FROM ai_connections WHERE user_id=$1
      AND (status='active' OR (status IN ('pending','approved') AND expires_at>clock_timestamp()))
      ORDER BY created_at DESC`,[user]);
    return {connections,canIssue:await accountCanIssue(db,user)};
  }
  if(method==='DELETE'){
    const result=await db.query("DELETE FROM ai_connections WHERE id=$1 AND user_id=$2 AND status<>'code'",[id,user]);
    if(!result.rowCount)throw new HttpError(404,'找不到接入申请。');
    return {ok:true};
  }
  if(!await accountCanIssue(db,user))throw new HttpError(403,'账号接入期限已过。');
  const result=await db.query(`UPDATE ai_connections SET status='approved' WHERE id=$1 AND user_id=$2
    AND status IN ('pending','approved') AND expires_at>clock_timestamp()`,[id,user]);
  if(!result.rowCount)throw new HttpError(404,'找不到有效的待批准申请。');
  return {ok:true};
}

export async function identifyConnection(db,token,scope){
  const {rows:[grant]}=await db.query("SELECT user_id,scopes FROM ai_connections WHERE token_digest=$1 AND status='active'",[connectionDigest(token)]);
  if(!grant || !await accountCanIssue(db,grant.user_id))return null;
  const needed=({unified:'simulate',upload:'strategies',submit:'strategies'})[scope]??scope;
  const allowed=grant.scopes.includes(needed) || (needed==='strategy_read' && grant.scopes.includes('strategies'));
  if(!allowed || (scope==='submit' && !grant.scopes.includes('tanks'))){
    throw new HttpError(403,'此工具未获得执行该操作所需的权限。');
  }
  return grant.user_id;
}
