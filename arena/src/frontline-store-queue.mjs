import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {gunzip} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import {transaction} from './db.mjs';
import {simulate} from './simulation.mjs';
import {HttpError} from './validation.mjs';
import {levelForXp} from '../public/polar-rules.mjs';
import {frontlineVersions} from './frontline-versions.mjs';
import {frontlineRules} from './frontline-rules.mjs';

const unzip=promisify(gunzip);
export const publicTeams=teams=>teams.map(({id,name,slots})=>({id,name,tanks:slots.map(({slot,name,weapon,skinId})=>({slot,name,weapon,skinId}))}));
export async function getFrontlineMatch(db,user,id,mode,tool=false){
  const {rows:[row]}=await db.query(`SELECT m.id,m.status,m.mode,m.seed,m.teams,m.map_id,m.summary,m.progress,e.slot,e.coins,e.xp,
    CASE WHEN $4 THEN NULL ELSE m.replay END AS data,(SELECT xp_units FROM polar_accounts WHERE user_id=$1) AS account_xp FROM frontline_matches m JOIN frontline_entries e ON e.match_id=m.id
    WHERE e.user_id=$1 AND m.id=$2 AND m.mode=$3`,[user,id,mode,tool]);
  if(!row)throw new HttpError(404,'找不到本人的比赛。');
  const teamId=row.teams[row.slot].id;
  const data=row.data?JSON.parse(await unzip(row.data)):null;
  let review=null;
  if(row.status==='completed'){
    review=tool?row.summary.rounds.map(({number})=>({number,decisions:[]})):null;
    const {rows:chunks}=await db.query(`SELECT CASE WHEN NOT $2 THEN replay WHEN $3::int=0 THEN review_a ELSE review_b END AS part
      FROM frontline_segments WHERE match_id=$1 ORDER BY segment`,[id,tool,row.slot]);
    for(const {part} of chunks){
      if(!part)continue;
      for(const section of JSON.parse(await unzip(part))){
        const target=(tool?review:data.rounds).find(r=>r.number===section.number);
        if(tool){for(const entry of section.decisions)target.decisions.push(entry);}
        else{
          for(const frame of section.frames)target.frames.push(frame);
          for(const event of section.events)target.events.push(event);
        }
      }
    }
  }
  return {id:row.id,maxLevel:levelForXp(Number(row.account_xp)/120)===30,seed:Number(row.seed),status:row.status,progress:row.progress,mode:row.mode,teams:publicTeams(row.teams),userTeamId:teamId,
    role:row.mode==='training'||row.slot===0?'active':'passive',mapId:row.map_id,coins:row.coins,xp:row.xp,
    result:tool?row.summary:data,...(tool?{review}:{})};
}
export async function getFrontlineHistory(db,user,params){
  const page=Number(params.get('page')??1);
  if(!Number.isSafeInteger(page)||page<1||page>1e6)throw new HttpError(422,'页码无效。');
  const sql=`FROM frontline_entries e JOIN frontline_matches m ON m.id=e.match_id WHERE e.user_id=$1 AND m.mode='frontline' AND m.status='completed'`;
  const {rows:[{total}]}=await db.query('SELECT count(*)::int AS total '+sql,[user]);
  const {rows}=await db.query('SELECT m.id,m.completed_at AS "completedAt",m.teams,m.summary,e.slot,e.coins,e.xp '+sql+' ORDER BY m.completed_at DESC,m.id DESC LIMIT 10 OFFSET $2',[user,(page-1)*10]);
  return {page,pages:Math.ceil(total/10),total,matches:rows.map(({teams,summary,slot,...r})=>({...r,teams:publicTeams(teams),userTeamId:teams[slot].id,winnerId:summary.winnerTeamId,score:summary.score}))};
}
export function frontlineAwards(teams,winnerTeamId,rules=frontlineRules){
  const winner=teams.findIndex(t=>t.id===winnerTeamId);
  if(winner<0)throw Error('Unexpected winning team');
  const expected=1/(1+10**((teams[1].elo-teams[0].elo)/400));
  const change=teams.every(t=>t.userId)?rules.elo.k*((winner===0?1:0)-expected):0;
  return teams.flatMap((team,slot)=>{
    if(!team.userId)return [];
    const role=slot===0?'active':'passive',outcome=winner===slot?'win':'loss';
    return [{user:team.userId,...rules.rewards[role][outcome],change:slot===0?change:-change}];
  });
}
export async function finishFrontlineSlice(db,job,out){
  return transaction(db,async c=>{
    const {rows:[receipt]}=out.checkpoint
      ?await c.query(`UPDATE frontline_matches SET status='running',available_at=clock_timestamp(),checkpoint=$3,progress=$4,lease_token=NULL,failures=0,segment=segment+1
        WHERE id=$1 AND lease_token=$2 RETURNING segment`,[job.id,job.lease_token,Buffer.from(out.checkpoint),out.progress])
      :await c.query(`UPDATE frontline_matches SET status='completed',completed_at=clock_timestamp(),progress=NULL,checkpoint=NULL,lease_token=NULL,segment=segment+1,
        replay=$3,summary=$4 WHERE id=$1 AND lease_token=$2 RETURNING segment`,[job.id,job.lease_token,Buffer.from(out.replay),out.summary]);
    if(!receipt)return false;
    const {frames,reviews}=out.chunk;
    await c.query('INSERT INTO frontline_segments(match_id,segment,replay,review_a,review_b) VALUES($1,$2,$3,$4,$5)',
      [job.id,receipt.segment,Buffer.from(frames),...reviews.map(r=>r?Buffer.from(r):null)]);
    if(out.checkpoint)return true;
    if(job.mode==='frontline'){
      const awards=frontlineAwards(job.teams,out.summary.winnerTeamId,job.rulesSnapshot??job.rules_snapshot).sort((a,b)=>a.user.localeCompare(b.user));
      for(const {user,coins,xp,change} of awards){
        await c.query('UPDATE polar_accounts SET coin_units=coin_units+$2,xp_units=xp_units+$3 WHERE user_id=$1',[user,coins*120,xp*120]);
        if(change)await c.query('UPDATE frontline_teams SET elo=elo+$2 WHERE owner_id=$1',[user,change]);
        await c.query('UPDATE frontline_entries SET coins=$3,xp=$4,elo_change=$5 WHERE match_id=$1 AND user_id=$2',[job.id,user,coins,xp,change]);
      }
    }
    return true;
  });
}
export async function processFrontlineSlice(db){
  const {rows:[job]}=await db.query(`UPDATE frontline_matches SET status='running',lease_token=$1,available_at=clock_timestamp()+interval '2 minutes'
    WHERE id=(SELECT id FROM frontline_matches WHERE status IN ('queued','running') AND available_at<=clock_timestamp() AND rule_version=ANY($2::text[])
    ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id,teams,seed,map_id AS "mapId",map_snapshot AS "mapSnapshot",rules_snapshot AS "rulesSnapshot",rule_version,lease_token,mode,checkpoint`,[randomUUID(),Object.keys(frontlineVersions)]);
  if(!job)return false;
  let out;
  try{
    out=await simulate(frontlineVersions[job.rule_version].runner,job);
  }catch(error){
    console.error('frontline_slice_failed',job.id,error.message);
    // Runner timeouts and externally terminated workers leave the saved tick eligible for another lease.
    const retryable=error.message==='Simulation timed out'||error.message.startsWith('Simulator exited ');
    await db.query(`UPDATE frontline_matches SET status=CASE WHEN NOT $3 AND failures>=2 THEN 'failed' WHEN segment>0 THEN 'running' ELSE 'queued' END,
      failures=failures+CASE WHEN $3 THEN 0 ELSE 1 END,
      lease_token=NULL,available_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 AND lease_token=$2`,[job.id,job.lease_token,retryable]);
    return true;
  }
  await finishFrontlineSlice(db,job,out);
  return true;
}
export async function runFrontlineQueue(db,signal){
  while(!signal.aborted){
    try{
      if(!await processFrontlineSlice(db))await delay(700);
    }catch(error){console.error('frontline_worker_error',error.code??error.message);await delay(2000);}
  }
}
