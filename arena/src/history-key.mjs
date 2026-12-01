import {randomBytes} from 'node:crypto';
import {transaction} from './db.mjs';
import {HttpError,digest} from './validation.mjs';

// Only direct-invite profiles use this subject namespace. A Google profile can
// have a legacy used_by invite, which must not limit its independent API access.
const accountAccess=`FROM profiles p
  LEFT JOIN invites i ON p.subject LIKE 'invite:%'
    AND i.digest=substring(p.subject FROM 8) AND i.used_by=p.id`;
const allowed="(p.subject NOT LIKE 'invite:%' OR COALESCE(i.expires_at>clock_timestamp(),false))";
const keyTypes={
  history:{table:'history_api_keys',prefix:'tsa_hist_',label:'历史',lock:4},
  upload:{table:'strategy_upload_keys',prefix:'tsa_upload_',label:'策略上传',lock:5}
};

export async function keyStatus(db,user,scope='history') {
  const {table}=keyTypes[scope];
  const {rows:[row]}=await db.query(`
    SELECT k.created_at,i.expires_at,${allowed} AS can_issue
    ${accountAccess} LEFT JOIN ${table} k ON k.user_id=p.id WHERE p.id=$1`,[user]);
  return {
    key:row.created_at ? {createdAt:row.created_at,expiresAt:row.expires_at} : null,
    accessExpiresAt:row.expires_at,canIssue:row.can_issue
  };
}

export async function issueKey(db,user,scope='history') {
  const {table,prefix,label,lock}=keyTypes[scope];
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1),$2::integer)',[user,lock]);
    const {rows:[access]}=await client.query(`SELECT i.expires_at ${accountAccess}
      WHERE p.id=$1 AND ${allowed}`,[user]);
    if (!access) throw new HttpError(403,`邀请码已过期，无法签发${label} API 密钥。`);
    const token=prefix+randomBytes(32).toString('base64url');
    const {rows:[key]}=await client.query(`
      INSERT INTO ${table}(user_id,digest,created_at) VALUES($1,$2,clock_timestamp())
      ON CONFLICT(user_id) DO UPDATE SET digest=excluded.digest,created_at=excluded.created_at
      RETURNING created_at`,[user,digest(token)]);
    return {token,createdAt:key.created_at,expiresAt:access.expires_at};
  });
}

export async function identifyKey(db,header,scope='history') {
  const {table,prefix}=keyTypes[scope];
  const bearer=/^Bearer ([a-zA-Z0-9_-]+)$/i.exec(header ?? '');
  if (!bearer || !bearer[1].startsWith(prefix) || bearer[1].length!==prefix.length+43) return null;
  const {rows:[key]}=await db.query(`SELECT k.user_id ${accountAccess}
    JOIN ${table} k ON k.user_id=p.id WHERE k.digest=$1 AND ${allowed}`,[digest(bearer[1])]);
  return key?.user_id ?? null;
}

export async function revokeKey(db,user,scope='history') {
  await db.query(`DELETE FROM ${keyTypes[scope].table} WHERE user_id=$1`,[user]);
}
