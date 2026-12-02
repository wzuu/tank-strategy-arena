import {createHmac,randomBytes} from 'node:crypto';
import {config} from './config.mjs';
import {transaction} from './db.mjs';
import {HttpError,digest} from './validation.mjs';

// Google accounts can have a used invitation from an earlier release. Only direct-invite
// accounts are bound to the original invite's expiry.
const accountAccess = `FROM profiles p
  LEFT JOIN invites i ON p.subject LIKE 'invite:%'
    AND i.digest=substring(p.subject FROM 8) AND i.used_by=p.id`;
const allowed = "(p.subject NOT LIKE 'invite:%' OR COALESCE(i.expires_at>clock_timestamp(),false))";
const legacyScopes = {
  history:{table:'history_api_keys',prefix:'tsa_hist_'},
  upload:{table:'strategy_upload_keys',prefix:'tsa_upload_'}
};
const aiPrefix = 'tsa_ai_';

function deriveToken(user,nonce) {
  return aiPrefix+createHmac('sha256',config.aiKeySecret)
    .update('tank-strategy-arena/ai-key/v1\0').update(user).update('\0').update(nonce).digest('base64url');
}

export async function aiKeyStatus(db,user) {
  const {rows:[row]} = await db.query(`
    SELECT k.created_at,i.expires_at,${allowed} AS can_issue,
      (EXISTS(SELECT 1 FROM history_api_keys WHERE user_id=p.id) OR
       EXISTS(SELECT 1 FROM strategy_upload_keys WHERE user_id=p.id)) AS has_legacy
    ${accountAccess} LEFT JOIN ai_api_keys k ON k.user_id=p.id WHERE p.id=$1`,[user]);
  return {
    key:row.created_at ? {createdAt:row.created_at,expiresAt:row.expires_at} : null,
    accessExpiresAt:row.expires_at,canIssue:row.can_issue,hasLegacy:row.has_legacy
  };
}

async function clearLegacyKeys(client,user) {
  await client.query('DELETE FROM history_api_keys WHERE user_id=$1',[user]);
  await client.query('DELETE FROM strategy_upload_keys WHERE user_id=$1',[user]);
}

export async function manageAiKey(db,user,operation,enableSubmission=false) {
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1),7)',[user]);
    if (operation==='revoke') {
      await client.query('UPDATE profiles SET tool_mode=true WHERE id=$1',[user]);
      await client.query('DELETE FROM tool_grants WHERE user_id=$1',[user]);
      await clearLegacyKeys(client,user);
      await client.query('DELETE FROM ai_api_keys WHERE user_id=$1',[user]);
      return {ok:true};
    }
    const {rows:[access]} = await client.query(`SELECT i.expires_at ${accountAccess}
      WHERE p.id=$1 AND ${allowed}`,[user]);
    if (!access) throw new HttpError(403,'邀请码已过期，无法获取 AI 密钥。');
    if (operation==='prepare') {
      const {rows:[current]} = await client.query('SELECT nonce,digest,created_at FROM ai_api_keys WHERE user_id=$1',[user]);
      if (current) {
        const token=deriveToken(user,current.nonce);
        // Never silently return a different credential after restoring the wrong server secret.
        if (digest(token)!==current.digest) throw new HttpError(503,'AI 密钥暂时无法恢复，请联系站点管理员。');
        if (enableSubmission) await client.query('UPDATE ai_api_keys SET can_submit=true WHERE user_id=$1 AND NOT can_submit',[user]);
        return {token,createdAt:current.created_at,expiresAt:access.expires_at};
      }
    } else if (operation==='rotate') {
      await client.query('UPDATE profiles SET tool_mode=true WHERE id=$1',[user]);
      await client.query('DELETE FROM tool_grants WHERE user_id=$1',[user]);
      await clearLegacyKeys(client,user);
    } else {
      throw new Error('Unknown AI key operation');
    }
    const nonce=randomBytes(32);
    const token=deriveToken(user,nonce);
    const {rows:[key]} = await client.query(`
      INSERT INTO ai_api_keys(user_id,nonce,digest,can_submit) VALUES($1,$2,$3,$4)
      ON CONFLICT(user_id) DO UPDATE SET nonce=excluded.nonce,digest=excluded.digest,can_submit=excluded.can_submit,legacy_business=false,created_at=clock_timestamp()
      RETURNING created_at`,[user,nonce,digest(token),enableSubmission]);
    return {token,createdAt:key.created_at,expiresAt:access.expires_at};
  });
}

export async function identifyKey(db,header,scope='history') {
  const bearer=/^Bearer ([a-zA-Z0-9_-]+)$/i.exec(header ?? '');
  if (!bearer) return null;
  const token=bearer[1];
  if(token.startsWith('tsa_tool_')) {
    if(scope==='connect')return null;
    const {rows:[g]}=await db.query(`SELECT g.user_id,g.scopes ${accountAccess} JOIN tool_grants g ON g.user_id=p.id WHERE p.tool_mode AND g.status='active' AND g.digest=$1 AND ${allowed}`,[digest(token)]);
    if(!g)return null;
    const needed=({unified:'simulate',submit:'strategies',upload:'strategies'})[scope]??scope;
    if(!g.scopes.includes(needed))throw new HttpError(403,'此工具未获准执行该操作。');
    if(scope==='submit'&&!g.scopes.includes('tanks'))throw new HttpError(403,'应用出战策略需要策略和坦克权限。');
    return g.user_id;
  }
  if (token.startsWith(aiPrefix) && token.length===aiPrefix.length+43) {
    const {rows:[key]} = await db.query(`SELECT k.user_id,k.nonce,k.can_submit,k.legacy_business,p.tool_mode ${accountAccess}
      JOIN ai_api_keys k ON k.user_id=p.id WHERE k.digest=$1 AND ${allowed}`,[digest(token)]);
    if (!key || deriveToken(key.user_id,key.nonce)!==token) return null;
    if(scope==='connect')return key.user_id;
    if(key.tool_mode || !key.legacy_business || !['unified','submit','upload','history'].includes(scope))return null;
    if (scope==='submit' && !key.can_submit) throw new HttpError(403,'请由账号本人在工作台为工具授予策略操作权限。');
    return key.user_id;
  }
  if (!Object.hasOwn(legacyScopes,scope)) return null;
  const {table,prefix}=legacyScopes[scope];
  if (!token.startsWith(prefix) || token.length!==prefix.length+43) return null;
  const {rows:[key]}=await db.query(`SELECT k.user_id ${accountAccess}
    JOIN ${table} k ON k.user_id=p.id WHERE k.digest=$1 AND NOT p.tool_mode AND ${allowed}`,[digest(token)]);
  return key?.user_id ?? null;
}

// Cached old clients can inspect or remove their original scoped credential.
export async function legacyKeyStatus(db,user,scope) {
  const {table}=legacyScopes[scope];
  const {rows:[row]}=await db.query(`SELECT k.created_at,i.expires_at
    ${accountAccess} LEFT JOIN ${table} k ON k.user_id=p.id WHERE p.id=$1`,[user]);
  return {
    key:row.created_at ? {createdAt:row.created_at,expiresAt:row.expires_at} : null,
    accessExpiresAt:row.expires_at,canIssue:false
  };
}

export async function revokeLegacyKey(db,user,scope) {
  await db.query(`DELETE FROM ${legacyScopes[scope].table} WHERE user_id=$1`,[user]);
}
