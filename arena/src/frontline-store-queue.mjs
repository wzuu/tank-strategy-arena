import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {gunzip} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import {transaction} from './db.mjs';
import {simulate,serialRunner} from './simulation.mjs';
import {HttpError} from './validation.mjs';
import {levelForXp} from '../public/polar-rules.mjs';
import {frontlineVersions} from './frontline-versions.mjs';
import {frontlineRules} from './frontline-rules.mjs';
import {frontlineReplay} from './frontline-engine.mjs';
import {readFrontlineArchive} from './frontline-archive.mjs';

const unzip=promisify(gunzip);
const interrupted=status=>status==='stalled'||status==='paused';
const validCursor=value=>/^(0|[1-9]\d{0,9})$/.test(value)&&Number(value)<=2147483647;
const longRound=round=>round?.duration>=600;
export const publicTeams=teams=>teams.map(({id,name,slots,difficulty,botVersion})=>({id,name,
  ...(id.startsWith('system-')?{role:'system',...(difficulty?{difficulty,botVersion}:{})}:{}),
  tanks:slots.map(({slot,name,weapon,skinId})=>({slot,name,weapon,skinId}))}));
async function appendSegments(rounds,chunks,review=false){
  let last;
  for(const {part} of chunks){
    if(!part)continue;
    for(const section of JSON.parse(await unzip(part))){
      last=rounds[section.number-1];
      if(review){
        for(const entry of section.decisions)last.decisions.push(entry);
      }else{
        for(const frame of section.frames)last.frames.push(frame);
        for(const event of section.events)last.events.push(event);
      }
    }
  }
  return last;
}
export async function getFrontlineMatchSummary(db,user,id){
  const {rows:[row]}=await db.query(`SELECT m.id,m.status,m.mode,m.seed,m.rule_version AS "ruleVersion",m.map_id AS "mapId",
    m.teams->(e.slot::int)->>'id' AS "userTeamId",m.progress,m.summary AS result,m.completed_at AS "completedAt",
    e.slot,e.coins,e.xp FROM frontline_matches m JOIN frontline_entries e ON e.match_id=m.id
    WHERE m.id=$1 AND e.user_id=$2 AND m.mode='frontline'`,[id,user]);
  if(!row)throw new HttpError(404,'找不到本人的比赛。');
  return {...row,seed:Number(row.seed),role:row.slot===0?'active':'passive'};
}
export async function getFrontlineMatch(db,user,id,mode,tool=false,after='0'){
  if(!validCursor(after))throw new HttpError(422,'详情位置无效。');
  const {rows:[row]}=await db.query(`SELECT m.id,m.status,m.mode,m.seed,m.teams,m.map_id,m.summary,m.progress,m.segment,e.slot,e.coins,e.xp,
    CASE WHEN $4 THEN NULL WHEN m.status IN ('paused','stalled') THEN m.checkpoint ELSE m.replay END AS data,
    (SELECT xp_units FROM polar_accounts WHERE user_id=$1) AS account_xp FROM frontline_matches m JOIN frontline_entries e ON e.match_id=m.id
    WHERE e.user_id=$1 AND m.id=$2 AND m.mode=$3`,[user,id,mode,tool]);
  if(!row)throw new HttpError(404,'找不到本人的比赛。');
  const start=Number(after);
  if(start>row.segment)throw new HttpError(422,'详情位置超出已保存的范围。');
  const own=row.teams[row.slot],teamId=own.id;
  const stopped=interrupted(row.status);
  let data=row.data?JSON.parse(await unzip(row.data)):null;
  if(data&&stopped)data={...frontlineReplay(data),status:row.status};
  let review=null,page;
  if(row.status==='completed'||stopped){
    // Ordinary matches fit a single response. Never materialize an entire
    // multi-hour archive (including private tool diagnostics) in one request.
    const cursor=Math.min(row.segment,start+8);
    page={cursor,more:cursor<row.segment,segments:row.segment};
    const count=stopped?row.progress.round:row.summary.rounds.length;
    review=tool?Array.from({length:count},(_,i)=>({number:i+1,decisions:[]})):null;
    const {rows:chunks}=await db.query(`SELECT CASE WHEN NOT $2 THEN replay WHEN $3::int=0 THEN review_a ELSE review_b END AS part
      FROM frontline_segments WHERE match_id=$1 AND segment>$4 AND segment<=$5 ORDER BY segment`,[id,tool,row.slot,start,cursor]);
    if(chunks.length!==cursor-start)throw new HttpError(503,'详情片段暂时不可用。');
    await appendSegments(tool?review:data.rounds,chunks,tool);
  }
  return {id:row.id,maxLevel:levelForXp(Number(row.account_xp)/120)===30,seed:Number(row.seed),status:row.status,progress:row.progress,mode:row.mode,teams:publicTeams(row.teams),userTeamId:teamId,
    role:row.mode==='training'||row.slot===0?'active':'passive',mapId:row.map_id,coins:row.coins,xp:row.xp,
    result:tool?row.summary:data,...page,...(tool?{review,commandFileId:own.commandFileId??null,commandVersion:own.commandVersion??null}:{})};
}
// Player history reads one vehicle from the owner's review column. Use the
// archive index to locate later rounds without walking thousands of pages.
export async function getFrontlineReview(db,user,id,params){
  const number=params.get('round'),slot=params.get('slot'),after=params.get('after')??'0';
  const tail=params.get('tail');
  if(!/^[1-3]$/.test(number)||!/^[1-5]$/.test(slot)||!validCursor(after)||
    (tail!==null&&(tail!=='1'||after!=='0'))||params.getAll('tail').length>1)
    throw new HttpError(422,'复盘局号、槽位或起始位置无效。');
  const {rows:[row]}=await db.query(`SELECT e.slot,m.segment,m.teams->(e.slot::int)->>'id' AS team_id,
    m.teams->(e.slot::int)->>'commandFileId' IS NOT NULL AS commanded,
    COALESCE(jsonb_array_length(m.summary->'rounds'),(m.progress->>'round')::int) AS rounds,
    m.summary->'rounds' AS itinerary,COALESCE(m.summary,m.progress)->'recovery' AS recovery,
    CASE WHEN m.status IN ('stalled','paused') THEN m.checkpoint END AS checkpoint
    FROM frontline_matches m JOIN frontline_entries e ON e.match_id=m.id
    WHERE m.id=$1 AND e.user_id=$2 AND m.mode='frontline' AND m.status IN ('completed','stalled','paused')`,[id,user]);
  if(!row)throw new HttpError(404,'找不到本人已结束的比赛。');
  if(Number(number)>row.rounds||Number(after)>row.segment)throw new HttpError(422,'复盘位置超出已保存的范围。');
  const rounds=row.checkpoint?frontlineReplay(JSON.parse(await unzip(row.checkpoint))).rounds:row.itinerary;
  let start=Number(after);
  if(!start && row.segment>3 && (Number(number)>1||tail)){
    const page=await readFrontlineArchive(db,id,rounds,row.segment,Number(number),0,Boolean(tail));
    start=page.cursor-1;
  }
  const cursor=Math.min(row.segment,start+3);
  const {rows:chunks}=await db.query(`SELECT CASE WHEN $2::int=0 THEN review_a ELSE review_b END AS part
    FROM frontline_segments WHERE match_id=$1 AND segment>$3 AND segment<=$4 ORDER BY segment`,[id,row.slot,start,cursor]);
  const decisions=[];
  let passed=false;
  for(const {part} of chunks){
    if(!part)continue;
    for(const section of JSON.parse(await unzip(part))){
      if(section.number>Number(number))passed=true;
      if(section.number!==Number(number))continue;
      for(const d of section.decisions){
        if(d.teamId!==row.team_id||d.slot!==Number(slot))continue;
        if(d.type==='talent'){
          const {t,type,talentId,effect,count,slot:sourceSlot,hp,targetSlot,targetHp,x,y,duration,reloadSaved,readySaved}=d;
          decisions.push({t,type,talentId,effect,count,slot:sourceSlot,hp,targetSlot,targetHp,x,y,duration,reloadSaved,readySaved});
          continue;
        }
        const {t,move,route,ruleIndex,hp,order}=d;
        const record={t,move,route,ruleIndex,hp};
        if(order){
          const {plan,task,priority,route,reason,position,destination,region}=order;
          record.order={plan,task,priority,route,reason,position,destination,region};
        }
        decisions.push(record);
      }
    }
  }
  return {round:Number(number),slot:Number(slot),commanded:row.commanded,decisions,cursor,more:!passed&&cursor<row.segment,
    canSeekEnd:longRound(rounds?.[Number(number)-1]),
    ...(row.recovery?.round===Number(number)?{recoveryAfter:row.recovery.afterSegment}:{})};
}
// The worker commits its checkpoint (or final replay header) and the matching
// segment atomically. Bound the second query by that observed segment so a
// concurrent completion cannot mix in frames beyond the selected header.
export async function getFrontlineStream(db,user,id,mode,after,round=null,tail=null){
  if(!validCursor(after))throw new HttpError(422,'回放位置无效。');
  if(tail!==null&&(tail!=='1'||round===null||Number(after)!==0))throw new HttpError(422,'末段定位参数无效。');
  if(round!==null&&!/^[1-3]$/.test(round))throw new HttpError(422,'回放局号无效。');
  const start=Number(after);
  let row;
  for(const wait of [0,200,400]){
    if(wait)await delay(wait);
    const {rows}=await db.query(`SELECT m.status,m.segment,e.slot,e.coins,e.xp,m.progress->>'reason' AS reason,
      CASE WHEN m.segment>$4 THEN COALESCE(m.replay,m.checkpoint) END AS header,
      (SELECT xp_units FROM polar_accounts WHERE user_id=$1) AS account_xp
      FROM frontline_matches m JOIN frontline_entries e ON e.match_id=m.id
      WHERE e.user_id=$1 AND m.id=$2 AND m.mode=$3 AND (NOT $5 OR m.status IN ('completed','stalled','paused'))`,[user,id,mode,start,round!==null]);
    row=rows[0];
    if(!row)throw new HttpError(404,'找不到本人的比赛。');
    if(row.segment!==start || row.status==='failed' || row.status==='completed'||interrupted(row.status))break;
  }
  if(start>row.segment)throw new HttpError(422,'回放位置超出已保存的范围。');
  if(!row.header || row.status==='failed')return {id,mode,status:row.status,cursor:start,more:false,result:null};

  const header=JSON.parse(await unzip(row.header));
  // Never serialize a worker checkpoint. Use the same spectator projection
  // as the final replay, excluding private decisions and squad strategies.
  const result=row.status==='completed'?header:frontlineReplay(header);
  const stopped=interrupted(row.status);
  if(stopped)result.status=row.status;
  if(stopped||row.status==='completed'){
    for(const r of result.rounds)if(longRound(r))r.canSeekEnd=true;
  }
  let cursor,current;
  if(round!==null){
    const page=await readFrontlineArchive(db,id,result.rounds,row.segment,Number(round),start,Boolean(tail));
    cursor=page.cursor;
    for(const part of page.sections){
      current=result.rounds[part.number-1];
      current.frames=part.frames;current.events=part.events;
    }
  }else{
    // Keep the first refill small. The client has only twelve simulated
    // seconds buffered and cannot play a partially downloaded JSON body.
    cursor=Math.min(row.segment,start+(start<=1?1:2));
    const {rows:chunks}=await db.query(`SELECT replay AS part FROM frontline_segments
      WHERE match_id=$1 AND segment>$2 AND segment<=$3 ORDER BY segment`,[id,start,cursor]);
    if(chunks.length!==cursor-start)throw new HttpError(503,'回放片段暂时不可用。');
    current=await appendSegments(result.rounds,chunks);
  }
  const more=cursor<row.segment;
  const frame=current.frames.at(-1);
  if(more || row.status!=='completed'){
    // A cut between rounds includes the next round's opening frame. The
    // last delivered round is always unfinished when another segment exists.
    result.rounds.length=current.number;
    Object.assign(current,{winnerTeamId:null,reason:null,stats:[],duration:frame.t});
    if(more||!stopped){
      result.status='running';
      delete result.reason;
    }
    result.winnerTeamId=null;
    for(const team of result.teams)result.score[team.id]=result.rounds.filter(r=>r.winnerTeamId===team.id).length;
  }
  const completed=result.status==='completed';
  return {id,mode,cursor,more,status:result.status,seed:result.seed,mapId:result.map.id,result,
    teams:publicTeams(result.teams),userTeamId:result.teams[row.slot].id,role:mode==='training'||row.slot===0?'active':'passive',
    coins:completed?row.coins:0,xp:completed?row.xp:0,maxLevel:completed && levelForXp(Number(row.account_xp)/120)===30,
    progress:completed?null:{round:current.number,seconds:frame.t,overtime:frame.objective.overtime,score:result.score,
      ...(stopped&&!more?{reason:row.reason}:{})}};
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
  const pending=out.status??'running';
  if(out.checkpoint && !['running','paused','stalled'].includes(pending))throw Error('Invalid checkpoint status');
  return transaction(db,async c=>{
    const {rows:[receipt]}=out.checkpoint
      ?await c.query(`UPDATE frontline_matches SET status=$5,available_at=clock_timestamp(),checkpoint=$3,progress=$4,lease_token=NULL,failures=0,segment=segment+1
        WHERE id=$1 AND lease_token=$2 RETURNING segment`,[job.id,job.lease_token,Buffer.from(out.checkpoint),out.progress,pending])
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
export async function processFrontlineSlice(db,run=simulate){
  const {rows:[job]}=await db.query(`UPDATE frontline_matches SET status='running',lease_token=$1,available_at=clock_timestamp()+interval '2 minutes'
    WHERE id=(SELECT id FROM frontline_matches WHERE status IN ('queued','running') AND available_at<=clock_timestamp() AND rule_version=ANY($2::text[])
    ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id,teams,seed,map_id AS "mapId",map_snapshot AS "mapSnapshot",rules_snapshot AS "rulesSnapshot",
    rule_version,lease_token,mode,checkpoint,segment,progress->'repair' AS repair`,[randomUUID(),Object.keys(frontlineVersions)]);
  if(!job)return false;
  const started=Date.now();
  let out;
  try{
    out=await run(frontlineVersions[job.rule_version].runner,job);
  }catch(error){
    console.error('frontline_slice_failed',job.id,error.message);
    // Runner timeouts and externally terminated workers leave the saved tick eligible for another lease.
    const retryable=error.message==='Simulation timed out'||error.message.startsWith('Simulator exited ');
    await db.query(`UPDATE frontline_matches SET status=CASE WHEN NOT $3 AND failures>=2 THEN 'failed' WHEN segment>0 THEN 'running' ELSE 'queued' END,
      failures=failures+CASE WHEN $3 THEN 0 ELSE 1 END,
      lease_token=NULL,available_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 AND lease_token=$2`,[job.id,job.lease_token,retryable]);
    return true;
  }
  const simulated=Date.now();
  const committed=await finishFrontlineSlice(db,job,out);
  if(committed && run!==simulate)console.log(JSON.stringify({event:'frontline_slice',opening:!job.checkpoint,
    completed:!out.checkpoint,simulationMs:simulated-started,commitMs:Date.now()-simulated}));
  return true;
}
export async function runFrontlineQueue(db,signal,wait=()=>delay(700)){
  const runner=serialRunner();
  try{
    while(!signal.aborted){
      try{
        if(!await processFrontlineSlice(db,runner.run))await wait('frontline_matches');
      }catch(error){console.error('frontline_worker_error',error.code??error.message);await delay(2000);}
    }
  }finally{runner.close();}
}
