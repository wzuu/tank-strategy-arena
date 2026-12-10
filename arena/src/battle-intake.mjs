import {HttpError} from './validation.mjs';

export async function battleNotice(db){
  const {rows:[row]}=await db.query("SELECT (battle_open AND ranked_enabled) AS open,CASE WHEN NOT ranked_enabled AND battle_open THEN '服务升级中，暂时无法开赛。' ELSE announcement END AS announcement FROM settings WHERE id=true");
  return row;
}
export async function allowBattle(client,{inline=false}={}){
  // Inline work holds a drain marker until it finishes. Its admission read follows
  // the marker, so pausing can return immediately and report outstanding work.
  await client.query(inline?'SELECT pg_advisory_xact_lock_shared(812040)':'SELECT pg_advisory_xact_lock_shared(812039)');
  const state=await battleNotice(client);
  if(!state.open)throw new HttpError(503,state.announcement||'比赛维护中，暂时无法开赛。');
}
export async function requireActiveAccount(client,id){
  const {rows:[row]}=await client.query("SELECT restricted_until>now() AS blocked, CASE WHEN isfinite(restricted_until) THEN restricted_until END AS until FROM profiles WHERE id=$1",[id]);
  if(row?.blocked)throw new HttpError(403,row.until?'账号已冻结至 '+new Date(row.until).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（北京时间）。':'账号已封禁。',{code:'account_restricted',until:row.until});
}
