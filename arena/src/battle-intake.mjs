import {HttpError} from './validation.mjs';

export async function aiMatchSettings(db){
  const {rows:[row]}=await db.query('SELECT ai_polar_matches AS polar,ai_frontline_matches AS frontline FROM settings WHERE id');
  return row;
}

// Called after request-id lookup, inside the same transaction as match creation.
// Closing a mode waits for accepted starts without cancelling their results.
export async function allowAiMatch(client,mode){
  await client.query('SELECT pg_advisory_xact_lock_shared(812039)');
  if(!(await aiMatchSettings(client))[mode]){
    throw new HttpError(403,'该模式暂未开放 AI 发起正式比赛。',{code:'ai_matches_disabled',mode});
  }
}

export function validateAiMatch(body){
  if(Object.keys(body).some(key=>key!=='requestId')){
    throw new HttpError(422,'AI 正式比赛使用当前出战配置，请只提交 requestId。');
  }
}

export async function battleNotice(db){
  const {rows:[row]}=await db.query(`SELECT (NOT paused AND ranked_enabled) AS open,notice AS announcement,
    CASE WHEN NOT ranked_enabled THEN '服务升级中，暂时无法开赛。' WHEN paused THEN pause_reason END AS "pauseReason",
    CASE WHEN paused AND ranked_enabled THEN pause_end END AS "resumeAt",next_change AS "nextChange" FROM arena_schedule`);
  return Object.fromEntries(Object.entries(row).filter(([,v])=>v!==null));
}
export async function allowBattle(client,{inline=false}={}){
  // Inline work holds a drain marker until it finishes. Its admission read follows
  // the marker, so pausing can return immediately and report outstanding work.
  await client.query(inline?'SELECT pg_advisory_xact_lock_shared(812040)':'SELECT pg_advisory_xact_lock_shared(812039)');
  const state=await battleNotice(client);
  if(!state.open)throw new HttpError(503,state.pauseReason||'比赛维护中，暂时无法开赛。');
}
export async function requireActiveAccount(client,id){
  const {rows:[row]}=await client.query("SELECT restricted_until>now() AS blocked, CASE WHEN isfinite(restricted_until) THEN restricted_until END AS until FROM profiles WHERE id=$1",[id]);
  if(row?.blocked)throw new HttpError(403,row.until?'账号已冻结至 '+new Date(row.until).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（北京时间）。':'账号已封禁。',{code:'account_restricted',until:row.until});
}
