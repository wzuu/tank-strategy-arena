import {defaultTankSkin} from '../public/skins.mjs';
import {allowAiMatch,allowBattle,requireActiveAccount} from './battle-intake.mjs';
import {randomInt,randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {gzip,gunzip} from 'node:zlib';
import {transaction} from './db.mjs';
import {HttpError,uuid} from './validation.mjs';
import {drawPolarBots} from './polar-bots.mjs';
import {levelForXp,polarRules,POLAR_VERSION,polarRunnerVersions,xpForLevel,placementXp} from '../public/polar-rules.mjs';
import {eligibleStrategy,lockAccount,UNITS} from './polar-store-account.mjs';
export {getPolarAccount,savePolarPage,savePolarConfig,purchasePolarItem} from './polar-store-account.mjs';

const compress=promisify(gzip), decompress=promisify(gunzip);
export const POLAR_RULE_VERSION=POLAR_VERSION;
const participantQuery=`SELECT a.user_id AS "userId",a.elo,a.xp_units,t.id AS "tankId",t.name,r.id AS "strategyVersion",
  r.strategy,p.nodes AS talents,a.page_id AS "pageId",p.version AS "pageVersion",t.skin AS "skinId"
  FROM polar_accounts a JOIN polar_tanks t ON t.owner_id=a.user_id AND t.id=a.garage_tank_id AND NOT t.archived
  JOIN polar_files f ON f.owner_id=a.user_id AND f.id=t.file_id AND NOT f.deleted
  JOIN polar_file_revisions r ON r.id=f.revision_id JOIN polar_pages p ON p.user_id=a.user_id AND p.id=a.page_id`;
function asParticipant({xp_units,...row},role){
  return {...row,skinId:row.skinId??defaultTankSkin,role,level:levelForXp(Number(xp_units)/UNITS)};
}
// Stored files may become unavailable or incompatible between matches.
async function currentPlayer(client,user,role){
  const {rows:[row]}=await client.query(participantQuery+' WHERE a.user_id=$1',[user]);
  if(!row || !eligibleStrategy(row.strategy))throw new HttpError(409,'请先在电脑版保存有效的大乱斗出战配置。');
  return asParticipant(row,role);
}
function jobInfo(row){return {id:row.id,status:row.status,mode:row.mode,seed:Number(row.seed),ruleVersion:row.rule_version};}
async function opponents(client,active,seed){
  const floor=level=>xpForLevel(Math.max(1,level))*UNITS;
  const ceiling=level=>level>=30?'9223372036854775807':xpForLevel(level+1)*UNITS;
  const sql=`WITH recent AS (
    SELECT m.id FROM polar_matches m JOIN polar_entries e ON e.match_id=m.id WHERE e.user_id=$1 AND m.mode='polar'
      AND m.status='completed' ORDER BY m.completed_at DESC,m.id DESC LIMIT 3)
    SELECT candidates.*,EXISTS(SELECT FROM recent JOIN polar_entries seen ON seen.match_id=recent.id
      WHERE seen.user_id=candidates."userId") AS encountered FROM (`+participantQuery+` WHERE a.user_id<>$1 AND a.passive AND EXISTS (SELECT FROM profiles p WHERE p.id=a.user_id AND p.restricted_until<=now())
    AND a.elo BETWEEN $2::float8-400 AND $2::float8+400 AND NOT EXISTS(SELECT FROM polar_entries busy JOIN polar_matches m ON m.id=busy.match_id
      WHERE busy.user_id=a.user_id AND m.mode='polar' AND m.status IN ('queued','running'))) candidates
    ORDER BY CASE WHEN abs(candidates.elo-$2)<=100 AND candidates.xp_units>=$4 AND candidates.xp_units<$5 THEN 0
      WHEN abs(candidates.elo-$2)<=200 AND candidates.xp_units>=$6 AND candidates.xp_units<$7 THEN 1 ELSE 2 END,
      encountered,md5(candidates."userId"::text || $3),candidates."userId" LIMIT 16 OFFSET $8`;
  const selected=[],seen=new Set();
  for(let offset=0;selected.length<5;offset+=16){
    const {rows}=await client.query(sql,[active.userId,active.elo,String(seed),floor(active.level-3),ceiling(active.level+3),
      floor(active.level-6),ceiling(active.level+6),offset]);
    for(const {encountered,...row} of rows){
      if(!seen.has(row.userId)&&eligibleStrategy(row.strategy))selected.push(asParticipant(row,'passive'));
      seen.add(row.userId);
      if(selected.length===5)break;
    }
    if(rows.length<16)break;
  }
  for(const bot of drawPolarBots(seed,5-selected.length))selected.push({...bot,elo:active.elo});
  return selected;
}
export function createPolarMatch(db,user,body={},options={}) {
  const training=options.training===true,mode=training?'polar-training':'polar';
  const {requestId,seed,referenceId}=body;
  if(!uuid(requestId))throw new HttpError(422,'开局须带 UUID 请求编号。');
  if(!training&&(seed!==undefined||referenceId!==undefined))throw new HttpError(422,'正式比赛由系统抽取对手和地图。');
  if(seed!==undefined && (!Number.isInteger(seed)||seed<1||seed>0xffffffff))throw new HttpError(422,'地图种子超出范围。');
  if(referenceId!==undefined && !uuid(referenceId))throw new HttpError(422,'参考对局编号无效。');
  const request={mode,seed:seed??null,referenceId:referenceId??null};
  return transaction(db,async client=>{
    // Collection edits use this lock too. All six tank/revision/page tuples below are persisted together.
    await client.query('SELECT pg_advisory_xact_lock_shared(812036)');
    // One allocation at a time prevents two initiators from recruiting the same offline tank.
    if(!training)await client.query('SELECT pg_advisory_xact_lock(812076)');
    await lockAccount(client,user);
    const {rows:[prev]}=await client.query(`SELECT m.id,m.status,m.mode,m.seed,m.rule_version,r.request_body=$3::jsonb AS same
      FROM polar_requests r JOIN polar_matches m ON m.id=r.match_id WHERE r.user_id=$1 AND r.request_id=$2`,[user,requestId,request]);
    if(prev){
      if(!prev.same)throw new HttpError(409,'该请求编号已用于另一场比赛。');
      return jobInfo(prev);
    }
    if(options.ai && !training)await allowAiMatch(client,'polar');
    const remember=id=>client.query('INSERT INTO polar_requests(user_id,request_id,match_id,request_body) VALUES($1,$2,$3,$4)',[user,requestId,id,request]);
    const {rows:[busy]}=await client.query(`SELECT m.id,m.status,m.mode,m.seed,m.rule_version FROM polar_matches m
      JOIN polar_entries e ON e.match_id=m.id WHERE e.user_id=$1 AND m.mode=$2 AND m.status IN ('queued','running')
      AND (m.mode='polar' OR m.owner_id=$1) LIMIT 1`,[user,mode]);
    if(busy){await remember(busy.id);return jobInfo(busy);}
    await allowBattle(client);
    await requireActiveAccount(client,user);
    const active=await currentPlayer(client,user,'active');
    let actualSeed=seed??randomInt(1,0x100000000),participants;
    if(referenceId){
      const {rows:[prior]}=await client.query(`SELECT m.seed,e.slot FROM polar_matches m JOIN polar_entries e ON e.match_id=m.id
        WHERE m.id=$1 AND e.user_id=$2 AND (m.mode='polar' OR m.owner_id=$2) AND m.status='completed'`,[referenceId,user]);
      if(!prior)throw new HttpError(404,'找不到可复用的本人对局。');
      actualSeed=seed??Number(prior.seed);
      const {rows}=await client.query('SELECT snapshot FROM polar_entries WHERE match_id=$1 ORDER BY slot',[referenceId]);
      participants=rows.map(({snapshot},slot)=>slot===prior.slot?active:{...snapshot,role:snapshot.userId?'passive':'system'});
    }else participants=[active,...await opponents(client,active,actualSeed)];
    const {rows:[row]}=await client.query(`INSERT INTO polar_matches(id,owner_id,request_id,request_body,mode,rule_version,seed)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,status,mode,seed,rule_version`,[randomUUID(),user,requestId,request,mode,POLAR_RULE_VERSION,actualSeed]);
    for(const [slot,p] of participants.entries())await client.query(`INSERT INTO polar_entries(match_id,slot,user_id,role,snapshot)
      VALUES($1,$2,$3,$4,$5)`,[row.id,slot,p.userId,p.role,{...p,slot}]);
    await remember(row.id);
    return jobInfo(row);
  });
}

export function leasePolarMatch(db) {
  return transaction(db,async client=>{
    await client.query(`UPDATE polar_matches SET status='invalid',lease_token=NULL,lease_until=NULL WHERE rule_version=ANY($1::text[])
      AND status='running' AND attempts>=3 AND lease_until<=clock_timestamp()`,[polarRunnerVersions]);
    const {rows:[row]}=await client.query(`UPDATE polar_matches m SET status='running',lease_until=clock_timestamp()+interval '2 minutes',
      attempts=attempts+1,lease_token=$2 WHERE m.id=(SELECT id FROM polar_matches WHERE rule_version=ANY($1::text[])
        AND (status='queued' OR (status='running' AND lease_until<=clock_timestamp()))
        ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id,status,mode,seed,rule_version,lease_token`,
      [polarRunnerVersions,randomUUID()]);
    if(!row)return null;
    const {rows}=await client.query('SELECT snapshot FROM polar_entries WHERE match_id=$1 ORDER BY slot',[row.id]);
    return {...jobInfo(row),leaseToken:row.lease_token,participants:rows.map(p=>p.snapshot)};
  });
}
export async function failPolarMatch(db,job) {
  await db.query(`UPDATE polar_matches SET status=CASE WHEN attempts>=3 THEN 'invalid' ELSE 'queued' END,lease_token=NULL,lease_until=NULL
    WHERE id=$1 AND status='running' AND lease_token=$2`,[job.id,job.leaseToken]);
}
const {coinsByPlace:placeCoins}=polarRules;
export function polarAwards(participants,standings,durationTicks){
  if(!Array.isArray(standings)||standings.length!==6||participants.length!==6||
    !Number.isInteger(durationTicks)||durationTicks<0||durationTicks>14400)throw new Error('Invalid polar standings');
  const bySlot=new Map(standings.map(r=>[r.slot,r]));
  const ordered=[...standings].sort((a,b)=>a.place-b.place);
  for(const [index,row] of ordered.entries()){
    if(!Number.isInteger(row.slot)||row.slot<0||row.slot>5||bySlot.size!==6||!Number.isInteger(row.place)||
      (index===0?row.place!==1:(row.place!==ordered[index-1].place&&row.place!==index+1)))throw new Error('Invalid polar placement');
  }
  const duration=Math.min(12,Math.floor(durationTicks/600));
  return participants.map((p,slot)=>{
    const {place,score}=bySlot.get(slot);
    const ties=ordered.filter(s=>s.place===place).length;
    const share=UNITS/ties/(p.role==='passive'?2:1);
    const sum=table=>table.slice(place-1,place-1+ties).reduce((a,b)=>a+b,0);
    const coinUnits=(duration*ties+sum(placeCoins))*share,xpUnits=placementXp(place,ties,p.role==='passive')*UNITS;
    let eloDelta=0;
    for(const other of participants)if(other.slot!==slot){
      const relative=Math.sign(bySlot.get(other.slot).place-place);
      const expected=1/(1+10**((other.elo-p.elo)/400));
      eloDelta+=24/5*((relative+1)/2-expected);
    }
    return {slot,place,score,soloWin:place===1&&ties===1,coinUnits,xpUnits,eloDelta};
  });
}

export async function settlePolarMatch(db,job,result){
  const {decisions,standings,...publicReplay}=result;
  const awards=polarAwards(job.participants,standings,result.durationTicks);
  const replay=await compress(Buffer.from(JSON.stringify(publicReplay)));
  const privateTraces=await Promise.all(job.participants.map((p,slot)=>p.userId&&(job.mode==='polar'||p.role==='active')
    ?compress(Buffer.from(JSON.stringify(decisions?.[slot]??[]))):null));
  return transaction(db,async client=>{
    const {rows:[row]}=await client.query(`UPDATE polar_matches SET status='completed',completed_at=clock_timestamp(),standings=$3,replay=$4,
      lease_until=NULL,lease_token=NULL WHERE id=$1 AND status='running' AND lease_token=$2 AND lease_until>=clock_timestamp() RETURNING mode`,
      [job.id,job.leaseToken,JSON.stringify(standings),replay]);
    if(!row)return false;
    // Different games can share several owners. Always lock their wallets in the same order.
    const accounts=awards.filter(a=>job.participants[a.slot].userId).sort((a,b)=>job.participants[a.slot].userId.localeCompare(job.participants[b.slot].userId));
    for(const a of accounts){
      const p=job.participants[a.slot],formal=row.mode==='polar';
      if(formal)await client.query(`UPDATE polar_accounts SET coin_units=coin_units+$2,xp_units=xp_units+$3,elo=elo+$4 WHERE user_id=$1`,
        [p.userId,a.coinUnits,a.xpUnits,a.eloDelta]);
      await client.query(`UPDATE polar_entries SET place=$3,score=$4,solo_win=$5,coin_units=$6,xp_units=$7,decisions=$8
        WHERE match_id=$1 AND slot=$2`,[job.id,a.slot,a.place,a.score,a.soloWin,formal?a.coinUnits:0,formal?a.xpUnits:0,privateTraces[a.slot]]);
    }
    return true;
  });
}
export async function getPolarMatchSummary(db,user,id){
  const {rows:[row]}=await db.query(`SELECT m.id,m.mode,m.status,m.seed,m.rule_version,m.standings,m.completed_at,
    e.slot,e.role,e.place,e.solo_win,e.coin_units,e.xp_units
    FROM polar_matches m JOIN polar_entries e ON e.match_id=m.id
    WHERE m.id=$1 AND e.user_id=$2 AND m.mode='polar'`,[id,user]);
  if(!row)throw new HttpError(404,'找不到本人的大乱斗对局。');
  return {...jobInfo(row),slot:row.slot,role:row.role,place:row.place,soloWin:row.solo_win,standings:row.standings??[],
    completedAt:row.completed_at,coins:Number(row.coin_units)/UNITS,xp:Number(row.xp_units)/UNITS};
}
export async function getPolarMatch(db,user,id,expectedMode=null,battleOnly=false){
  if(!uuid(id))throw new HttpError(404,'找不到对局。');
  const {rows:[row]}=await db.query(`SELECT m.id,m.mode,m.status,m.seed,m.rule_version,m.replay,m.standings,m.completed_at,e.slot,CASE WHEN $4 THEN NULL ELSE e.decisions END AS decisions,e.coin_units,e.xp_units,
    jsonb_build_object('tankId',e.snapshot->'tankId','name',e.snapshot->'name','strategyVersion',e.snapshot->'strategyVersion',
      'talents',e.snapshot->'talents','pageId',e.snapshot->'pageId','pageVersion',e.snapshot->'pageVersion',
      'skinId',e.snapshot->'skinId','level',e.snapshot->'level') AS loadout
    FROM polar_matches m JOIN polar_entries e ON e.match_id=m.id WHERE e.user_id=$1 AND m.id=$2
      AND ($3::text IS NULL OR m.mode=$3) AND (m.mode='polar' OR m.owner_id=$1)`,[user,id,expectedMode,battleOnly]);
  if(!row)throw new HttpError(404,'找不到本人的大乱斗对局。');
  const {rows:participants}=await db.query(`SELECT slot,role,snapshot->>'name' AS name,snapshot->>'skinId' AS "skinId",
    CASE WHEN role='system' THEN snapshot->>'botId' END AS "botId",
    CASE WHEN role='system' THEN snapshot->>'difficulty' END AS difficulty,
    CASE WHEN role='system' THEN snapshot->'level' END AS level
    FROM polar_entries WHERE match_id=$1 ORDER BY slot`,[id]);
  const replay=row.replay?JSON.parse(await decompress(row.replay)):{};
  if(battleOnly){
    replay.deaths=(replay.events??[]).filter(e=>e.type==='kill' || e.type==='selfDestruct')
      .map(({tick,killer,victim})=>({tick,killer,victim}));
    replay.effects=(replay.events??[]).filter(e=>['kill','selfDestruct','dodge','hit'].includes(e.type));
    delete replay.events;
  }
  return {...replay,...jobInfo(row),participants,slot:row.slot,standings:row.standings??[],
    completedAt:row.completed_at,loadout:row.loadout,coinUnits:row.coin_units,xpUnits:row.xp_units,
    coins:Number(row.coin_units)/UNITS,xp:Number(row.xp_units)/UNITS,
    decisions:row.decisions?JSON.parse(await decompress(row.decisions)):[]};
}
export async function getPolarHistory(db,user,query=new URLSearchParams()){
  const filter=query.get('filter')??'all',page=Number(query.get('page')??1),limit=Number(query.get('limit')??10),same=query.get('sameLoadout')==='true';
  if(!['all','active','passive'].includes(filter)||!Number.isInteger(page)||page<1||page>20||!Number.isInteger(limit)||limit<1||limit>(same?30:10))
    throw new HttpError(422,'无效的战绩筛选或页码。');
  const where=`e.user_id=$1 AND m.mode='polar' AND m.status='completed' AND ($2='all' OR e.role=$2)
    AND (NOT $3::boolean OR EXISTS(SELECT FROM polar_accounts a JOIN polar_pages p ON p.user_id=a.user_id AND p.id=a.page_id
      JOIN polar_tanks t ON t.id=a.garage_tank_id AND NOT t.archived JOIN polar_files f ON f.id=t.file_id AND NOT f.deleted WHERE a.user_id=$1
      AND e.snapshot->>'strategyVersion'=f.revision_id::text AND e.snapshot->'talents'=p.nodes))`;
  const {rows:[data]}=await db.query(`WITH recent AS (
    SELECT m.id,e.role,e.place,e.score,(SELECT r FROM jsonb_array_elements(m.standings) r WHERE (r->>'slot')::int=e.slot) AS standing,e.coin_units,e.xp_units,m.completed_at,m.seed,e.snapshot->>'strategyVersion' AS version
    FROM polar_entries e JOIN polar_matches m ON m.id=e.match_id WHERE `+where+`
    ORDER BY m.completed_at DESC,m.id DESC LIMIT 200)
    SELECT (SELECT count(*)::int FROM recent) AS total,COALESCE((SELECT json_agg(a ORDER BY a."completedAt" DESC,a.id DESC) FROM (
    SELECT id,role,place,score,standing->'lives' AS lives,standing->'hp' AS hp,coin_units::float8/120 AS coins,xp_units::float8/120 AS xp,completed_at AS "completedAt",seed,version,
      ARRAY(SELECT bots.snapshot->>'name' FROM polar_entries bots
        WHERE bots.match_id=recent.id AND bots.role='system' ORDER BY bots.slot) AS "systemTanks",
      ARRAY(SELECT jsonb_build_object('slot',b.slot,'name',b.snapshot->>'name','botId',b.snapshot->>'botId',
        'difficulty',b.snapshot->>'difficulty') FROM polar_entries b
        WHERE b.match_id=recent.id AND b.role='system' ORDER BY b.slot) AS "systemOpponents"
    FROM recent ORDER BY completed_at DESC,id DESC OFFSET $4 LIMIT $5) a),'[]') AS matches,
    (SELECT json_build_object('wins',count(*) FILTER(WHERE e.solo_win),'games',count(*)) FROM polar_entries e
      JOIN polar_matches m ON m.id=e.match_id WHERE e.user_id=$1 AND m.mode='polar' AND m.status='completed') AS polar,
    (SELECT json_build_object('wins',count(*) FILTER(WHERE m.winner_slot=e.slot),'games',count(*)) FROM entries e
      JOIN matches m ON m.id=e.match_id WHERE e.user_id=$1 AND m.status='completed') AS ranked`,
    [user,filter,same,(page-1)*limit,limit]);
  return {matches:data.matches,page,pages:Math.ceil(data.total/limit),total:data.total,stats:{ranked:data.ranked,polar:data.polar}};
}
export async function hasPolarOffline(db,user){
  const {rows:[row]}=await db.query(`SELECT EXISTS(SELECT FROM polar_entries e JOIN polar_matches m ON e.match_id=m.id
    WHERE m.mode='polar' AND m.status='completed' AND e.user_id=$1 AND e.role='passive' AND NOT e.offline_seen) AS unread`,[user]);
  return row;
}
export async function readPolarOffline(db,user){
  const {rows:[row]}=await db.query(`WITH seen AS (UPDATE polar_entries e SET offline_seen=true FROM polar_matches m
    WHERE e.match_id=m.id AND m.mode='polar' AND m.status='completed' AND e.user_id=$1 AND e.role='passive' AND NOT e.offline_seen
    RETURNING e.coin_units,e.xp_units) SELECT count(*)::int AS games,COALESCE(sum(coin_units),0)::float8/120 AS coins,
    COALESCE(sum(xp_units),0)::float8/120 AS xp FROM seen`,[user]);
  return row;
}
