import {createHmac,randomBytes} from 'node:crypto';
import {connectionTokenFormat,identifyConnection} from './ai-connections.mjs';
import {config} from './config.mjs';
import {HttpError,digest,displayName} from './validation.mjs';

// Google accounts can have a used invitation from an earlier release. Only direct-invite
// accounts are bound to the original invite's expiry.
const accountAccess = `FROM profiles p
  LEFT JOIN invites i ON p.subject LIKE 'invite:%'
    AND i.digest=substring(p.subject FROM 8) AND i.used_by=p.id`;
const allowed = "(p.subject NOT LIKE 'invite:%' OR COALESCE(i.expires_at>clock_timestamp(),false))";
const personalPrefix='tsa_personal_';
function personalToken(user,nonce){
  return personalPrefix+createHmac('sha256',config.aiKeySecret).update('personal-key/v1:').update(user).update(nonce).digest('base64url');
}
export async function personalKeys(db,user,method,id,body={}){
  const {rows:[status]}=await db.query(`SELECT i.expires_at, ${allowed} AS can_issue ${accountAccess} WHERE p.id=$1`,[user]);
  if(method==='GET'){
    const {rows:keys}=await db.query('SELECT id,name,created_at,first_used_at FROM personal_ai_keys WHERE user_id=$1 ORDER BY created_at,id',[user]);
    return {keys,canIssue:status.can_issue,expiresAt:status.expires_at};
  }
  if(method==='DELETE'){
    const result=await db.query('DELETE FROM personal_ai_keys WHERE user_id=$1 AND id=$2',[user,id]);
    if(!result.rowCount)throw new HttpError(404,'找不到此密钥。');
    return {ok:true};
  }
  if(!status.can_issue)throw new HttpError(403,'邀请码已过期。');
  if(id){
    const {rows:[key]}=await db.query('SELECT nonce,digest FROM personal_ai_keys WHERE user_id=$1 AND id=$2',[user,id]);
    if(!key)throw new HttpError(404,'找不到此密钥。');
    const token=personalToken(user,key.nonce);
    if(digest(token)!==key.digest)throw new HttpError(503,'密钥暂时无法恢复。');
    return {token};
  }
  const name=displayName(body.name),nonce=randomBytes(32),token=personalToken(user,nonce);
  const {rows:[key]}=await db.query('INSERT INTO personal_ai_keys(user_id,name,nonce,digest) VALUES($1,$2,$3,$4) RETURNING id,name,created_at',[user,name,nonce,digest(token)]);
  return key;
}
export async function identifyKey(db,header,scope='history') {
  if(scope==='ranked')return null;
  const connection=connectionTokenFormat.exec(header ?? '');
  if(connection)return identifyConnection(db,connection[1],scope);
  const bearer=/^Bearer (tsa_personal_[a-zA-Z0-9_-]{43})$/i.exec(header ?? '');
  if(!bearer)return null;
  const token=bearer[1];
  const {rows:[key]}=await db.query(`SELECT k.id,k.user_id,k.nonce,k.first_used_at ${accountAccess}
    JOIN personal_ai_keys k ON k.user_id=p.id WHERE k.digest=$1 AND ${allowed}`,[digest(token)]);
  if(!key || personalToken(key.user_id,key.nonce)!==token)return null;
  if(!key.first_used_at)await db.query('UPDATE personal_ai_keys SET first_used_at=clock_timestamp() WHERE id=$1 AND first_used_at IS NULL',[key.id]);
  return key.user_id;
}
