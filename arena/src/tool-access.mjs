import {randomBytes} from 'node:crypto';
import {transaction} from './db.mjs';
import {digest,displayName,HttpError} from './validation.mjs';
import {identifyKey,aiKeyStatus} from './history-key.mjs';

export const toolScopes=['history','strategies','tanks','practice','ranked','simulate'];
const locked=async(client,user)=>client.query('SELECT pg_advisory_xact_lock(hashtext($1),7)',[user]);
export async function requestAccess(db,header,{name,scopes}) {
  if(!Array.isArray(scopes)||!scopes.length||scopes.some(s=>!toolScopes.includes(s)))throw new HttpError(422,'请选择有效的工具权限。');
  return transaction(db,async c=>{
    const user=await identifyKey(c,header,'connect');
    if(!user)throw new HttpError(401,'需要个人接入密钥。');
    await locked(c,user);
    if(await identifyKey(c,header,'connect')!==user)throw new HttpError(401,'密钥已失效。');
    await c.query("DELETE FROM tool_grants WHERE user_id=$1 AND status<>'active' AND created_at<now()-interval '15 minutes'",[user]);
    if((await c.query('SELECT count(*)::int AS n FROM tool_grants WHERE user_id=$1',[user])).rows[0].n>=64)throw new HttpError(429,'请先清理待批准或停用的工具。');
    const secret=randomBytes(32).toString('base64url');
    const {rows:[g]}=await c.query('INSERT INTO tool_grants(user_id,name,scopes,digest) VALUES($1,$2,$3,$4) RETURNING id',[user,displayName(name),[...new Set(scopes)],digest(secret)]);
    return {...g,requestSecret:secret};
  });
}
export async function claimAccess(db,id,secret) {
  if(typeof secret!=='string')throw new HttpError(401,'接入申请无效。');
  return transaction(db,async c=>{
    const {rows:[g]}=await c.query("SELECT status,user_id FROM tool_grants WHERE id=$1 AND digest=$2 AND created_at>now()-interval '15 minutes' FOR UPDATE",[id,digest(secret)]);
    if(!g)throw new HttpError(401,'申请无效或已过期。');
    if(!(await aiKeyStatus(c,g.user_id)).canIssue)throw new HttpError(401,'账号接入期限已过。');
    if(g.status==='pending')return {status:'pending'};
    if(g.status!=='approved')throw new HttpError(409,'凭据已领取。');
    const token='tsa_tool_'+randomBytes(32).toString('base64url');
    await c.query("UPDATE tool_grants SET status='active',digest=$2 WHERE id=$1",[id,digest(token)]);
    return {status:'active',token};
  });
}
export async function manageAccess(db,user,id,method) {
  if(method==='GET')return (await db.query("SELECT id,name,scopes,status FROM tool_grants WHERE user_id=$1 AND (status='active' OR created_at>now()-interval '15 minutes') ORDER BY created_at DESC",[user])).rows;
  return transaction(db,async c=>{
    await locked(c,user);
    if(method==='DELETE'){await c.query('DELETE FROM tool_grants WHERE user_id=$1 AND id=$2',[user,id]);return {ok:true};}
    if(!(await aiKeyStatus(c,user)).canIssue)throw new HttpError(403,'邀请码已过期。');
    const result=await c.query("UPDATE tool_grants SET status='approved' WHERE user_id=$1 AND id=$2 AND status='pending' AND created_at>now()-interval '15 minutes'",[user,id]);
    if(!result.rowCount)throw new HttpError(404,'找不到有效的待批准申请。');
    await c.query('UPDATE profiles SET tool_mode=true WHERE id=$1',[user]);
    for(const table of ['history_api_keys','strategy_upload_keys'])await c.query('DELETE FROM '+table+' WHERE user_id=$1',[user]);
    return {ok:true};
  });
}
