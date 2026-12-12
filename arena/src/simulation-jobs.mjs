import {trainingLeaders,trainingSystems} from './training-opponents.mjs';
import {trioResult,PODIUM} from '../public/trio-score.mjs';
import {randomInt,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGunzip} from 'node:zlib';
import {podiumEngine,ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';
import {usesWorldState,COMPATIBLE_RULE_VERSIONS,RULE_VERSION} from './strategy-spec.mjs';
import {simulate} from './simulation.mjs';
import {doubaoOpponent,findSystemOpponent,rankedSystemOpponents} from './system-opponents.mjs';
import {allowBattle,requireActiveAccount} from './battle-intake.mjs';
import {transaction,inTransaction} from './db.mjs';
import {getLoadout,visibleVersionsSql} from './garage.mjs';
import {practiceColors} from './player-colors.mjs';
import {practiceOpponent} from './ranking.mjs';
import {digest,HttpError,strategyData,uuid} from './validation.mjs';

const columns='id,status,sweep_id,sweep_index,candidate_label,candidate_digest,opponent,rule_version,engine_version,plan,summaries,queued_at,completed_at';
const active="status IN ('queued','running')";
const recordMissing=()=>new HttpError(404,'找不到本账号的试跑。');
const isRecord=value=>value!==null && typeof value==='object' && !Array.isArray(value);

function parseInput(body) {
  const {source,requestId=randomUUID(),compareTo}=body;
  if (Object.keys(body).some(k=>!['source','requestId','compareTo','opponent','seeds','rounds','spawnOrder'].includes(k))) {
    throw new HttpError(422,'试跑请求含未知字段。');
  }
  const candidate=strategyData(source);
  if (!uuid(requestId)) throw new HttpError(422,'requestId 需要 UUID。');
  if (Object.hasOwn(body,'compareTo')) {
    if (!uuid(compareTo) || ['opponent','seeds','rounds','spawnOrder'].some(k=>Object.hasOwn(body,k))) {
      throw new HttpError(422,'compareTo 应为本人批次 UUID，并独立决定对手、种子和出生位。');
    }
    return {candidate,requestId,config:{compareTo:compareTo.toLowerCase()}};
  }
  const {opponent={type:'system'},seeds,rounds=seeds?.length ?? 10,spawnOrder}=body;
  if (!isRecord(opponent) || !['system','leader','self'].includes(opponent.type) ||
      Object.keys(opponent).some(k=>!['type','versionId','systemIds'].includes(k)) ||
      (Object.hasOwn(opponent,'versionId') && (opponent.type!=='self' || !uuid(opponent.versionId)))) {
    throw new HttpError(422,'opponent.type 需要 system、leader 或 self。self 可指定本人 versionId，system 可指定两个公开 systemIds。');
  }
  if(Object.hasOwn(opponent,'systemIds') && (opponent.type!=='system' || !Array.isArray(opponent.systemIds) ||
    opponent.systemIds.length!==2 || new Set(opponent.systemIds).size!==2 || !opponent.systemIds.every(id=>findSystemOpponent(id)))){
    throw new HttpError(422,'请选择两个不同的公开基准版本。');
  }
  if (!Number.isInteger(rounds) || rounds<1 || rounds>20 || (seeds!==undefined && (!Array.isArray(seeds) ||
      seeds.length!==rounds || !seeds.every(s=>Number.isInteger(s) && s>=1 && s<=0xffffffff)))) {
    throw new HttpError(422,'每批 1 至 20 局，seeds 须按局提供 1 至 4294967295 的整数。');
  }
  if (spawnOrder!==undefined && (!Array.isArray(spawnOrder) || spawnOrder.length!==rounds ||
      !spawnOrder.every(order=>Array.isArray(order) && order.length===3 && order.every(Number.isInteger) && [...order].sort().join(',')==='0,1,2'))) {
    throw new HttpError(422,'spawnOrder 须逐局提供三个槽位的排列。');
  }
  const orders=Array.from({length:rounds},(_,i)=>spawnOrder?.[i] ?? [0,1,2].map(slot=>(slot+i)%3));
  return {candidate,requestId,config:{type:opponent.type,...(opponent.systemIds?{systemIds:opponent.systemIds}:{}),versionId:opponent.versionId?.toLowerCase(),rounds,seeds,orders}};
}

async function resolveOpponent(db,user,{type,versionId}) {
  if (type==='system') {
    return {opponent:{type,name:doubaoOpponent.name,systemId:doubaoOpponent.id},strategy:doubaoOpponent.strategy};
  }
  if (type==='leader') {
    const leader=await practiceOpponent(db);
    if (!leader) throw new HttpError(404,'没有可试跑的兼容榜首版本，可跳过榜首测试。');
    // The player can recognize a repeated opponent version without receiving its database ID or strategy digest.
    const versionRef=digest('arena:simulation:leader:'+user+':'+(leader.bot_version ?? leader.strategy_id));
    return {opponent:{type,name:leader.tank_name,versionRef,...(leader.bot_version?{systemId:leader.bot_version}:{})},
      strategy:leader.strategy,colorVersion:leader.strategy_id};
  }
  if (!versionId) versionId=(await getLoadout(db,user,true)).version?.id;
  if (!versionId) throw new HttpError(404,'没有可试跑的本人出战版本，可跳过个人测试。');
  await db.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,27))',[versionId]);
  const {rows:[own]}=await db.query(`SELECT t.name,s.strategy FROM strategies s JOIN tanks t ON t.id=s.tank_id
    WHERE t.owner_id=$1 AND s.id=$2 AND s.rule_version=ANY($3::text[])`,[user,versionId,COMPATIBLE_RULE_VERSIONS]);
  if (!own) throw new HttpError(404,'找不到本账号指定的兼容策略版本。');
  return {opponent:{type,name:own.name,versionId},strategy:own.strategy,colorVersion:versionId};
}

async function resolveTrioOpponents(db,user,config) {
  let selected;
  if(config.type==='system') selected=config.systemIds?config.systemIds.map(id=>{const bot=findSystemOpponent(id);return {tank_name:bot.name,bot_version:id,strategy:bot.strategy};}):trainingSystems;
  else if(config.type==='leader') {
    selected=await trainingLeaders(db,user);
    if(selected.length<2) throw new HttpError(404,'没有两名兼容榜首对手，可跳过榜首测试。');
  } else {
    const own=await resolveOpponent(db,user,config);
    const leaders=await trainingLeaders(db,user,1);
    selected=[{tank_name:own.opponent.name,strategy:own.strategy,strategy_id:own.opponent.versionId},leaders[0] ?? trainingSystems[0]];
  }
  return {opponent:{type:config.type,players:selected.map(o=>({name:o.tank_name,
    versionRef:digest('arena:simulation:leader:'+user+':'+(o.bot_version ?? o.strategy_id)),
    ...(o.bot_version?{systemId:o.bot_version}:config.type==='self' && o===selected[0]?{versionId:o.strategy_id}:{})}))},strategy:selected.map(o=>o.strategy),selected};
}

function metadata(row) {
  const trio=Array.isArray(row.opponent.players);
  const stats=trio?{soleFirsts:0,tiedFirsts:0,places:[0,0,0]}:{wins:0,draws:0,losses:0};
  for (const round of row.summaries) {
    if(trio) {
      stats.places[round.places[0]-1]++;
      if(round.places[0]===1) stats[round.places.filter(p=>p===1).length===1?'soleFirsts':'tiedFirsts']++;
    } else if (round.winner===null) stats.draws++;
    else if (round.winner===0) stats.wins++;
    else stats.losses++;
  }
  if(trio){
    const final=trioResult(row.summaries);
    if(podiumEngine(row.engine_version)){
      stats.matchScore=final.scores[0];stats.scoreSixths=Math.round(final.scores[0]*6);
      if(row.status==='completed'){stats.matchPlaces=final.places;stats.matchScores=final.scores;}
    }else stats.netScore=final.scores[0];
  }
  return {id:row.id,status:row.status,...(row.sweep_id?{sweepId:row.sweep_id,candidateId:row.candidate_label}:{}),candidateDigest:row.candidate_digest,opponent:row.opponent,ruleVersion:row.rule_version,
    ...(trio?{scoringVersion:row.summaries[0]?.scoringVersion??(podiumEngine(row.engine_version)?PODIUM:'trio-net-v1')} : {}),
    engineVersion:row.engine_version,plan:row.plan,rounds:row.summaries,stats,queuedAt:row.queued_at,completedAt:row.completed_at};
}

export function benchmarkCatalog(){
  return rankedSystemOpponents.map(({name,id,strategy})=>({name,id,digest:strategyData(JSON.stringify(strategy)).hash,strategy}));
}
async function capacity(client,user,weight){
  const {rows:[use]}=await client.query(`WITH busy AS (
    SELECT user_id FROM simulations WHERE ${active} UNION ALL
    SELECT user_id FROM simulation_debug_cache WHERE trace IS NULL AND expires_at>clock_timestamp())
    SELECT count(*)::int AS total,count(*) FILTER(WHERE user_id=$1)::int AS own FROM busy`,[user]);
  if(use.own)throw new HttpError(429,'本账号已有训练请求排队或执行中。');
  if(use.total+weight>16)throw new HttpError(503,'试跑队列已满，请稍后重试。');
}
async function sweepStatus(db,user,id){
  const {rows}=await db.query('SELECT '+columns+' FROM simulations WHERE sweep_id=$1 AND user_id=$2 ORDER BY sweep_index',[id,user]);
  if(!rows.length)throw recordMissing();
  const groups=rows.map(metadata);
  return {id,status:groups.some(g=>['queued','running'].includes(g.status))?'running':groups.some(g=>g.status==='failed')?'failed':'completed',groups};
}
export async function createSimulation(db,user,body,sweep=false) {
  let candidates,base=body;
  if(sweep){
    const {candidates:items,...common}=body;
    if(Object.hasOwn(common,'source') || !Array.isArray(items) || items.length<1 || items.length>3 ||
      items.some(c=>!isRecord(c)||Object.keys(c).some(k=>!['id','source'].includes(k)) || typeof c.id!=='string' || !c.id.trim() || c.id.length>64) ||
      new Set(items.map(c=>c.id)).size!==items.length)throw new HttpError(422,'sweep 需要 1 至 3 个具有不同 id 的候选。');
    candidates=items.map(c=>({...strategyData(c.source),label:c.id}));
    base={...common,source:items[0].source};
  }
  const {candidate,config,requestId}=parseInput(base);
  candidates??=[candidate];
  const fingerprint=digest(JSON.stringify([sweep?candidates.map(c=>[c.label,c.hash]):candidate.hash,config]));
  return transaction(db,async client=>{
    // Bound the queue across every HTTP instance and serialize idempotent retries.
    await client.query('SELECT pg_advisory_xact_lock(812037)');
    const {rows:[existing]}=await client.query('SELECT '+columns+',request_digest FROM simulations WHERE user_id=$1 AND request_id=$2',[user,requestId]);
    if (existing) {
      if (existing.request_digest!==fingerprint) throw new HttpError(409,'该 requestId 已用于另一项试跑。');
      return existing.sweep_id?sweepStatus(client,user,existing.sweep_id):metadata(existing);
    }
    if((await client.query('SELECT 1 FROM simulation_debug_cache WHERE user_id=$1 AND request_id=$2',[user,requestId])).rowCount)throw new HttpError(409,'requestId 已用于调试。');
    await allowBattle(client);
    await requireActiveAccount(client,user);
    await capacity(client,user,candidates.length);
    let opponent,strategy,plan,colors,selfVersion=null,engineVersion=ENGINE_VERSION;
    if (config.compareTo) {
      const {rows:[previous]}=await client.query(`SELECT opponent,opponent_strategy,plan,engine_version,rule_version,colors,self_strategy_id FROM simulations
        WHERE id=$1 AND user_id=$2`,[config.compareTo,user]);
      if (!previous) throw recordMissing();
      if (![ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION].includes(previous.engine_version) || previous.rule_version!==RULE_VERSION) {
        throw new HttpError(409,'旧批次使用不同规则或引擎，不能直接对照。');
      }
      if(![ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE].includes(previous.engine_version) && candidates.some(c=>JSON.parse(c.strategy).rules.some(rule=>
        rule.when.some(c=>['ownCaptureMs','enemyCaptureMs'].includes(c.field) && c.value>5000)))){
        throw new HttpError(409,'旧批次使用累计 5 秒的据点规则，无法使用超过 5000 毫秒的占点条件。');
      }
      for(const c of candidates){
        const proposed=JSON.parse(c.strategy);
        if(![ENGINE_VERSION,PRE_EVADE_ENGINE].includes(previous.engine_version) && usesWorldState(proposed))throw new HttpError(409,'旧引擎不支持全局状态或新动作，请在当前引擎建立对照基线。');
        if([PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION].includes(previous.engine_version)){
          const actions=[proposed.fallback,...proposed.rules.map(r=>r.do)];
          if(actions.some(a=>a.moveTarget || a.aimTarget) || proposed.rules.some(r=>r.when.some(c=>c.target)))throw new HttpError(409,'旧引擎不支持显式选择对手。');
        }
        if(previous.engine_version===PREVIOUS_V2_ENGINE_VERSION && (proposed.mobility || proposed.rules.some(r=>r.when.some(c=>['enemyWeapon','powerupExpiresMs'].includes(c.field)))))throw new HttpError(409,'旧批次的引擎不支持候选策略使用的新机动配点或感知条件。');
      }
      ({opponent,opponent_strategy:strategy,plan,engine_version:engineVersion,colors,self_strategy_id:selfVersion}=previous);
    } else {
      const resolved=await resolveTrioOpponents(client,user,config);
      ({opponent,strategy}=resolved);
      if (opponent.type==='self') selfVersion=resolved.selected[0].strategy_id;
      colors=await practiceColors(client,user,resolved.selected[0].strategy_id,resolved.selected[1].strategy_id ?? null);
      plan=config.orders.map((spawnOrder,i)=>({seed:config.seeds?.[i] ?? randomInt(1,2**32),spawnOrder}));
    }
    const group=sweep?randomUUID():null;
    let saved;
    for(const [index,entry] of candidates.entries()){
      const {rows:[job]}=await client.query(`INSERT INTO simulations
      (id,user_id,request_id,request_digest,candidate,candidate_digest,opponent,opponent_strategy,engine_version,rule_version,plan,colors,self_strategy_id,sweep_id,candidate_label,sweep_index)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,$15,$16) RETURNING `+columns,
      [randomUUID(),user,index===0?requestId:randomUUID(),fingerprint,entry.strategy,entry.hash,opponent,JSON.stringify(strategy),engineVersion,RULE_VERSION,JSON.stringify(plan),JSON.stringify(colors),selfVersion,group,entry.label??null,sweep?index:null]);
      saved=job;
    }
    return group?sweepStatus(client,user,group):metadata(saved);
  });
}

export async function simulationVersions(db,user) {
  const {version}=await getLoadout(db,user,true);
  const {rows}=await db.query(`SELECT s.id,t.name,s.digest,s.rule_version AS "ruleVersion",s.created_at AS "createdAt"
    FROM tanks t CROSS JOIN LATERAL (${visibleVersionsSql()}) s WHERE t.owner_id=$1 AND s.rule_version=ANY($2::text[])
    ORDER BY s.created_at DESC,s.id`,[user,COMPATIBLE_RULE_VERSIONS]);
  return {currentVersionId:version?.id ?? null,versions:rows};
}

export async function readSimulation(db,user,id) {
  if (!uuid(id)) throw recordMissing();
  const {rows:[job]}=await db.query('SELECT '+columns+' FROM simulations WHERE id=$1 AND user_id=$2',[id,user]);
  if (!job) return sweepStatus(db,user,id);
  return metadata(job);
}

export async function downloadSimulation(db,user,id,params,res) {
  const job=await readSimulation(db,user,id);
  if(job.groups)throw new HttpError(422,'请选择一个候选批次 ID 下载。');
  if (job.status!=='completed') throw new HttpError(409,'仅已完成的试跑批次可下载。');
  const n=params.get('round');
  if ([...params.keys()].some(k=>k!=='round') || params.getAll('round').length>1 ||
      (n!==null && (!/^[1-9]\d?$/.test(n) || Number(n)>job.rounds.length))) throw new HttpError(422,'请选择有效的局序号。');
  const rounds=n===null?job.rounds:job.rounds.filter(item=>item.round===Number(n));
  const {rows:[snapshot]}=await db.query('SELECT colors FROM simulations WHERE id=$1 AND user_id=$2',[id,user]);
  async function* attachment() {
    const version=job.opponent.players?2:1;
    yield '{"formatVersion":'+version+',"simulation":'+JSON.stringify(job)+',"replay":{"version":'+version+',"players":'+
      JSON.stringify(['候选策略',...(job.opponent.players?.map(p=>p.name) ?? [job.opponent.name])])+',"colors":'+JSON.stringify(snapshot.colors)+',"rounds":[';
    for (const [i,item] of rounds.entries()) {
      if (i) yield ',';
      const {rows:[data]}=await db.query(`SELECT r.replay FROM simulation_rounds r JOIN simulations s ON s.id=r.simulation_id
        WHERE r.simulation_id=$1 AND s.user_id=$2 AND r.round=$3`,[id,user,item.round]);
      yield* Readable.from([data.replay]).pipe(createGunzip());
    }
    yield '],"review":{"slot":0,"strategyId":null,"digest":'+JSON.stringify(job.candidateDigest)+',"rounds":[';
    for (const [i,item] of rounds.entries()) {
      if (i) yield ',';
      const {rows:[data]}=await db.query(`SELECT r.events FROM simulation_rounds r JOIN simulations s ON s.id=r.simulation_id
        WHERE r.simulation_id=$1 AND s.user_id=$2 AND r.round=$3`,[id,user,item.round]);
      yield JSON.stringify({round:item.round,...(Array.isArray(data.events)?{events:data.events}:data.events)});
    }
    yield ']}}}';
  }
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store',
    'Content-Disposition':'attachment; filename="simulation-'+id+'.json"'});
  await pipeline(attachment(),res);
  console.log(JSON.stringify({event:'simulation_download',rounds:rounds.length}));
}

export async function dryRun(db,user,body){
  if(body.compareTo!==undefined || body.rounds!==undefined && body.rounds!==1)throw new HttpError(422,'逐 tick 调试需要一局明确的种子及出生位。');
  const {candidate,config,requestId}=parseInput({...body,rounds:1});
  const fingerprint=digest(JSON.stringify([candidate.hash,config]));
  const gate=await db.connect();
  let reserved=false,locked=false,debugActive=false,discard=false;
  try{
    const input=await inTransaction(gate,async client=>{
      await client.query('SELECT pg_advisory_xact_lock(812037)');
      const {rows:[prior]}=await client.query('SELECT fingerprint,trace,expires_at FROM simulation_debug_cache WHERE user_id=$1 AND request_id=$2',[user,requestId]);
      if(prior){
        if(prior.fingerprint!==fingerprint)throw new HttpError(409,'requestId 已用于另一项调试。');
        if(new Date(prior.expires_at)<=new Date())throw new HttpError(410,'调试缓存已过期，请使用新 requestId。');
        if(prior.trace)return {trace:prior.trace};
        throw new HttpError(409,'该次调试正在执行。');
      }
      if((await client.query('SELECT 1 FROM simulations WHERE user_id=$1 AND request_id=$2',[user,requestId])).rowCount)throw new HttpError(409,'requestId 已用于试跑。');
      await allowBattle(client);
      await requireActiveAccount(client,user);
      await capacity(client,user,1);
      ({rows:[{locked}]}=await gate.query('SELECT pg_try_advisory_lock(812038) AS locked'));
      if(!locked || (await client.query("SELECT 1 FROM matches WHERE status IN ('running','queued') LIMIT 1")).rowCount)throw new HttpError(503,'排位或训练执行中，请稍后重试调试。');
      await gate.query('SELECT pg_advisory_lock_shared(812041)');debugActive=true;
      const resolved=await resolveTrioOpponents(client,user,config);
      await client.query("INSERT INTO simulation_debug_cache VALUES($1,$2,$3,clock_timestamp()+interval '1 minute',NULL)",[user,requestId,fingerprint]);
      return {candidate:JSON.parse(candidate.strategy),opponent:resolved.strategy,opponentInfo:resolved.opponent,
        seed:config.seeds?.[0]??randomInt(1,2**32),spawnOrder:config.orders[0],dryRun:true};
    });
    if(input.trace)return input.trace;
    reserved=true;
    const {trace}=await simulate(new URL('./simulation-round.mjs',import.meta.url),input);
    await gate.query("UPDATE simulation_debug_cache SET trace=$3,expires_at=clock_timestamp()+interval '10 minutes' WHERE user_id=$1 AND request_id=$2",[user,requestId,Buffer.from(trace)]);
    reserved=false;
    return Buffer.from(trace);
  }finally{
    try{
      if(reserved)await gate.query('DELETE FROM simulation_debug_cache WHERE user_id=$1 AND request_id=$2',[user,requestId]);
      if(debugActive)await gate.query('SELECT pg_advisory_unlock_shared(812041)');
      if(locked)await gate.query('SELECT pg_advisory_unlock(812038)');
    }catch{discard=true;}
    gate.release(discard);
  }
}
