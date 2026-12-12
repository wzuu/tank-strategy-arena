import {inventory,purchaseDownload,purchaseRenameCard,redeem,rename} from './account-items.mjs';
import {listedPrices} from './shop-products.mjs';
import {editInTransaction,collection,editCollection,revisions,validateFileFields,aiEditor} from './collection.mjs';
import {practiceOpponents} from './training-opponents.mjs';
import {createServer} from 'node:http';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';
import {frontlineApi,frontlineScope,frontlineDiscovery} from './frontline-api.mjs';
import {polarApi,polarToolScope} from './polar-api.mjs';
import {polarSchema,polarExample} from './polar-strategy.mjs';
import {polarRules} from '../public/polar-rules.mjs';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {randomInt} from 'node:crypto';
import {isIP} from 'node:net';
import {pathToFileURL} from 'node:url';
import {config} from './config.mjs';
import {pool,transaction} from './db.mjs';
import {createAuth} from './auth.mjs';
import {issuePairCode,requestConnection,claimConnection,manageConnections} from './ai-connections.mjs';
import {personalKeys,identifyKey} from './history-key.mjs';
import {listTrainingMatches,downloadTrainingReplay} from './training.mjs';
import {dryRun,benchmarkCatalog,createSimulation,readSimulation,downloadSimulation,simulationVersions} from './simulation-jobs.mjs';
import {videoQuota,videoInfo,reserveVideo,cancelVideo,deliverVideo} from './video-exports.mjs';
import {nickname} from './profile-name.mjs';
import {digest,HttpError,parseStrategy,strategyData,uuid} from './validation.mjs';
import {ownedTank,createTank,saveVersion,trimHistory,listDrafts,saveDraft,bindDraft,getLoadout,submitStrategy} from './garage.mjs';
import {createChallenge,leaderboard,practiceOpponent} from './ranking.mjs';
import {simulate} from './simulation.mjs';
import {sendReplay} from './replay-response.mjs';
import {createPracticeBatch,sendPracticeBatch,streamPracticeBatch,withPracticeSlot,startPracticeRecovery} from './practice-batches.mjs';
import {PODIUM} from '../public/trio-score.mjs';
import {historyView,listPersonalHistory,sendPersonalReplay,participantTables,rankedRewards} from './personal-history.mjs';
import {COMPATIBLE_RULE_VERSIONS,LEGACY_EXAMPLE,RULE_VERSION,AI_PROMPT,RULE_TEXT,EXAMPLE} from './strategy-spec.mjs';
import {publishedSchema} from './published-schema.mjs';
import {saveColors,practiceColors} from './player-colors.mjs';
import {historyStats} from './history-stats.mjs';
import {ENGINE_VERSION} from '../public/generated/release.mjs';
import {ACTIVE_SEASON as SEASON,RANKED_MODE,RANKED_ROUNDS,INITIAL_POINTS} from './ranking-mode.mjs';

import {operatorApi} from './operator.mjs';
import {aiMatchSettings,allowBattle,battleNotice} from './battle-intake.mjs';
const assets = new Map([
  ...polarRules.skins.map(({id})=>['/art-'+id+'.webp','generated/art-'+id+'.webp']),
  ['/management','management.html'],['/manage-schedule.mjs','manage-schedule.mjs'],['/manage-cdks.mjs','manage-cdks.mjs'],['/management.mjs','management.mjs'],['/management.css','management.css'],['/notice.mjs','notice.mjs'],
  ['/frontline','index.html'],['/strategy-prompt/frontline','frontline-prompt.txt'],['/training-api/frontline','frontline-api.txt'],
  ...['frontline-ui.mjs','frontline-replay.mjs','frontline-review.mjs','frontline-projectiles.mjs','frontline-rays.mjs','frontline-garage.mjs','frontline-talents.mjs','frontline.css'].map(name=>['/'+name,name]),
  ...['video-scene.mjs','video-local.mjs','video-mp4.mjs','replay-motion.mjs'].map(name=>['/'+name,name]),
  ['/polar','index.html'],['/talents','index.html'],['/shop','index.html'], ...['polar-ui.mjs','polar-replay.mjs','polar.css','polar-rules.mjs','generated/validate-polar.mjs','generated/validate-polar-schema.mjs'].map(name=>['/'+name,name]),
  ...['/','/workbench','/tanks','/account','/modes','/setup','/simulation','/battle','/leaderboard','/history'].map(path=>[path,'index.html']),
  ...['room-tabs.mjs','account.mjs','crown.mjs','crown-view.mjs','account-progress.css','account-progress.mjs','battle-hud.css','match-search.css','match-search.mjs','setup.mjs','crown.css','library.mjs','skins.mjs','skin-picker.mjs','strategy-label.mjs','art-dawn.webp','art-frost.webp','art-forge.webp'].map(name=>['/'+name,name]),
  ['/style.css','style.css'],['/strategy-style.css','strategy-style.css'],['/app.mjs','app.mjs'],['/practice.mjs','practice.mjs'],['/trio-score.mjs','trio-score.mjs'],['/match-view.mjs','match-view.mjs'],
  ['/strategy-error.mjs','strategy-error.mjs'],['/replay-effects.mjs','replay-effects.mjs'],['/replay-render.mjs','replay-render.mjs'],
  ['/collection-limits.mjs','collection-limits.mjs'],['/live-battle.mjs','live-battle.mjs'],['/video-download.mjs','video-download.mjs'],['/replay-audio.mjs','replay-audio.mjs'],
  ['/history-stats.mjs','history-stats.mjs'],['/tank-rename.mjs','tank-rename.mjs'],['/confirm-action.mjs','confirm-action.mjs'],['/confirm-action.css','confirm-action.css'],
  ['/training-api/ranked','training-api.txt'],['/training-api/polar','polar-api.txt'],['/training-api/access','ai-access.txt'],
  ['/strategy-prompt/polar','polar-prompt.txt'],['/ai-workflow.mjs','ai-workflow.mjs'],
  ['/generated/glisse.css','generated/glisse.css'],
  ...['mobile-login','mobile-controls','engine','strategy-spec','validate','validate-schema','release'].map(name=>[`/generated/${name}.mjs`,`generated/${name}.mjs`])
]);
const mime = {webp:'image/webp',html:'text/html',css:'text/css',mjs:'text/javascript',txt:'text/plain'};
const auth = createAuth(pool,config);
const participantMatch=`
  SELECT m.id,m.kind,m.season,m.status,m.ranking_mode,m.round_count,m.rule_version,m.queued_at,m.queued_at::text AS cursor_time,
    CASE WHEN m.status='invalid' AND m.attempts>=3 THEN '服务端多次尝试后仍未能完成本场模拟。'
      WHEN m.status='invalid' THEN '服务端未能完成本场模拟。' END AS failure_reason,
    m.completed_at,m.rounds,m.winner_slot,COALESCE(octet_length(m.replay),0)>0 AS has_replay,e.slot,e.tank_name,
    e.tank_id,e.strategy_id,fr.name AS version_name,s.digest AS strategy_digest,COALESCE(other.bot_version,m.system_opponent) AS system_opponent,other.tank_name AS opponent,
    e.rank_before,e.rank_after,e.rating_before,e.rating_after,e.points_before,e.points_after,${rankedRewards},
    other.points_before AS opponent_points_before,other.points_after AS opponent_points_after,
    other.rank_before AS opponent_rank_before,other.rank_after AS opponent_rank_after,lineup.participants
  ${participantTables}`;

const compress=promisify(gzip);
// Only the finite, public file allow-list may enter this process-local cache.
// Production images are immutable. Development uses the edited file each time.
const publicFiles=new Map();
async function loadPublicFile(file){
  const bytes=await readFile(new URL('../public/'+file,import.meta.url));
  const tag='W/"'+createHash('sha256').update(bytes).digest('base64url')+'"';
  const compressed=bytes.length>=1024 && !file.endsWith('.webp')?await compress(bytes):null;
  return {bytes,compressed,tag};
}
async function publicFile(req,res,file){
  let asset=publicFiles.get(file);
  if(!asset){
    asset=loadPublicFile(file);
    if(!config.dev)publicFiles.set(file,asset);
  }
  let data;
  try{data=await asset;}catch{publicFiles.delete(file);throw new HttpError(503,'资源暂不可用。');}
  res.setHeader('Content-Type',mime[file.split('.').at(-1)]+(file.endsWith('.webp')?'':'; charset=utf-8'));
  res.setHeader('Cache-Control','no-cache');
  res.setHeader('ETag',data.tag);
  if(data.compressed)res.setHeader('Vary','Accept-Encoding');
  const condition=req.headers['if-none-match'];
  if(condition && condition.split(',').some(s=>s.trim()==='*' || s.trim().replace(/^W\//,'')===data.tag.slice(2))){
    res.writeHead(304);return res.end();
  }
  const zip=data.compressed && acceptsGzip(req);
  const body=zip?data.compressed:data.bytes;
  if(zip)res.setHeader('Content-Encoding','gzip');
  res.setHeader('Content-Length',body.length);
  res.end(req.method==='HEAD'?undefined:body);
}
async function sendBattle(res,data){
  const body=await compress(JSON.stringify(data),{level:1});
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Encoding':'gzip',
    'Content-Length':body.length,'Cache-Control':'private, no-store','Vary':'Accept-Encoding'});
  res.end(body);
}
function acceptsGzip(req){
  return /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?(?:\s*,|$))/i.test(req.headers['accept-encoding']??'');
}
function json(res,value,status=200) {
  res.statusCode=status;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','private, no-store');
  res.end(JSON.stringify(value));
}
function redirect(res,path) {
  res.writeHead(303,{'Location':path,'Cache-Control':'no-store'});
  res.end();
}
async function requestJson(req,max=96*1024) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new HttpError(415,'仅接受 JSON 请求。');
  if (Number(req.headers['content-length'])>max) { req.resume(); throw new HttpError(413,'请求过大。'); }
  let size=0;
  const parts=[];
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size+=chunk.length;
    if (size>max) { req.resume(); throw new HttpError(413,'请求过大。'); }
    parts.push(chunk);
  }
  try {
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));
    if (!data || typeof data!=='object' || Array.isArray(data)) throw new Error();
    return data;
  } catch { throw new HttpError(422,'请求不是有效的 JSON 对象。'); }
}
async function throttle(key,cap,seconds=60) {
  const {rows:[row]} = await pool.query(`
    INSERT INTO limits VALUES($1,1,now()+$2*interval '1 second')
    ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN limits.expires_at<=now() THEN 1 ELSE least(limits.hits+1,100000) END,
      expires_at=CASE WHEN limits.expires_at<=now() THEN excluded.expires_at ELSE limits.expires_at END
    RETURNING hits`,[key,seconds]);
  if (row.hits>cap) throw new HttpError(429,'请求过于频繁，请稍后重试。');
}
function remoteKey(req) {
  const ip=req.headers['x-real-ip'];
  return digest(config.trustedProxy && typeof ip==='string' && isIP(ip) ? ip : req.socket.remoteAddress || 'unknown');
}
function requiredId(id) {
  if (!uuid(id)) throw new HttpError(404,'找不到资源。');
  return id;
}
function secureHeaders(res) {
  // Glisse renders the button highlights as PNG data URLs.
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https://*.googleusercontent.com; media-src 'self' blob:; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  if (!config.dev) res.setHeader('Strict-Transport-Security','max-age=31536000');
}
const legacyTrainingGuide=['ai-access.txt','polar-api.txt','frontline-api.txt','training-api.txt']
  .map(name=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8')).join('\n');
const rankedAiPrompt=AI_PROMPT+'\n\n玩家要求参加正式排位时，按 /training-api/ranked 的说明使用当前出战坦克参赛，并报告比赛结果。';
const publicAiPrompt=AI_PROMPT+'\n\n玩家要求参加正式排位时，按 /training-api 的排位说明使用当前出战坦克参赛，并报告比赛结果。极地大乱斗使用自己的坦克与策略目录。处理六人委托时先读 /api/polar/rules 的 schema、天赋表和 example。用 /api/v1/account/polar/collection/files 读取或保存大乱斗策略，用 /api/v1/account/polar/collection/tanks 管理专用坦克并以 fileId 绑定同目录的策略。选择资源前先在目标目录确认 ID。仅在玩家明确委托且该模式开放时，AI 可凭对应权限发起正式大乱斗或极地战线。先查看 /api/v1/ai-matches。权限及请求示例见 /training-api。';

async function route(req,res) {
  secureHeaders(res);
  if (config.dev && req.headers.host !== config.publicOrigin.host) throw new HttpError(403,'开发服务只接受本机域名。');
  const url = new URL(req.url,config.publicOrigin);
  if (url.origin !== config.publicOrigin.origin) throw new HttpError(400,'请求无效。');
  let path=url.pathname;
  let toolUser=null;
  const method=req.method;
  if ((method==='GET' || method==='HEAD') && path==='/training-api'){
    res.setHeader('Content-Type','text/plain; charset=utf-8');res.setHeader('Cache-Control','no-cache');
    return res.end(method==='HEAD'?undefined:'按任务读取：三人排位 /training-api/ranked，极地大乱斗 /training-api/polar，极地战线 /training-api/frontline，共用授权 /training-api/access。以下为兼容旧指令的完整文档。\n\n'+legacyTrainingGuide);
  }
  if ((method==='GET' || method==='HEAD') && assets.has(path)) {
    return publicFile(req,res,assets.get(path));
  }
  if ((method==='GET' || method==='HEAD') && path==='/health') {
    await pool.query('SELECT 1');
    return json(res,{ok:true,engine:ENGINE_VERSION});
  }
  if (method==='GET' && path==='/api/rules') return json(res,{version:RULE_VERSION,engineVersion:ENGINE_VERSION,scoringVersion:PODIUM,compatibleVersions:COMPATIBLE_RULE_VERSIONS,season:SEASON,rankingMode:RANKED_MODE,rankedRounds:RANKED_ROUNDS,initialPoints:INITIAL_POINTS,text:RULE_TEXT,prompt:rankedAiPrompt,guideUrl:'/training-api/ranked',example:EXAMPLE,schema:publishedSchema,
    polar:{version:polarRules.version,rules:'/api/polar/rules',players:6,rounds:1}});
  if(method==='GET' && path==='/api/announcement')return json(res,await battleNotice(pool));
  if(method==='GET' && path==='/api/v1/ai-matches')return json(res,await aiMatchSettings(pool));
  if(method==='GET' && path==='/api/frontline/rules')return json(res,{...frontlineDiscovery(),aiMatchesEnabled:(await aiMatchSettings(pool)).frontline});
  if(method==='GET' && path==='/api/polar/rules'){
    const [prices,ai]=await Promise.all([listedPrices(pool),aiMatchSettings(pool)]);
    const skins=polarRules.skins.map(s=>({...s,price:prices[s.id]??null,listed:Object.hasOwn(prices,s.id)}));
    return json(res,{...polarRules,aiMatchesEnabled:ai.polar,skins,pagePrice:prices.page??null,pageListed:Object.hasOwn(prices,'page'),
      schema:polarSchema,example:polarExample,guideUrl:'/training-api/polar',promptUrl:'/strategy-prompt/polar'});
  }
  if(method==='GET' && (path==='/strategy-prompt'||path==='/strategy-prompt/ranked')){
    const prompt=path==='/strategy-prompt/ranked'?rankedAiPrompt:publicAiPrompt;
    res.setHeader('Content-Type','text/plain; charset=utf-8');res.setHeader('Cache-Control','no-cache');
    return res.end('提示词修订 '+digest(prompt).slice(0,12)+' · 三人排位支持 '+COMPATIBLE_RULE_VERSIONS.join('、')+'。以下 JSON 输出要求适用于策略文件的 source。使用工具后向玩家报告文件名、改动和依据。默认选择最近的存活敌方。生成或修改具名策略文件前，按打法选择进攻型、防守型或均衡型。用本人对局的 strategyRef.fileId 与 revisionId 定位文件，引用回放局次与时间说明修改依据。既有策略的实战效果需由对局确认。\n\n'+prompt+'\n当前规则 '+config.publicOrigin.origin+'/api/rules。每次生成或优化前重新读取本页。仅在玩家委托下修改指定文件，参考风格、实际参赛版本和本人回放；缺少实战时如实说明。');
  }
  if(method==='POST' && ['/api/challenges','/api/queue'].includes(path) && req.headers.authorization)
    throw new HttpError(403,'AI 请使用 POST /api/v1/account/challenges 发起正式排位。');
  if(method==='POST' && path==='/api/v1/collection/files/validate'){
    await throttle('validate:'+remoteKey(req),60);
    const body=await requestJson(req);aiEditor(body);validateFileFields(body,true);
    return json(res,{valid:true});
  }
  const claim=path.match(/^\/api\/v1\/ai-connections\/([^/]+)\/claim$/);
  if(method==='POST' && (path==='/api/v1/ai-connections' || claim)){
    res.setHeader('Cache-Control','no-store');
    await throttle('ai-pair:'+remoteKey(req),120);
    const body=await requestJson(req,4096);
    return claim?json(res,await claimConnection(pool,requiredId(claim[1]),body.claimSecret))
      :json(res,await requestConnection(pool,body),202);
  }
  if(path.startsWith('/api/v1/account/')){
    const tail=path.slice('/api/v1/account'.length);
    const scope=/^\/collection\/(files|tanks)(?:\/[^/]+(?:\/versions)?)?$/.exec(tail);
    const needed=scope?(scope[1]==='files'?(method==='GET'?'strategy_read':'strategies'):'tanks'):(/^\/challenges\/[^/]+$/.test(tail)?'ranked':({'/leaderboard':'history','/practice/batches':'practice','/challenges':'ranked','/loadout':'tanks','/me':'tanks','/history':'history','/history/stats':'history','/historical-strategies':'strategies'})[tail]);
    const permission=needed??frontlineScope(tail,method)??polarToolScope(tail,method);
    if(!permission)throw new HttpError(404,'找不到账号接口。');
    toolUser=await identifyKey(pool,req.headers.authorization,permission);
    if(!toolUser)throw new HttpError(401,'需要有效的 AI 接入凭据。',{code:'invalid_key',settings:'/workbench',missingScopes:[permission]});
    path='/api'+tail;
  }
  if(method==='GET' && path==='/api/v1/benchmarks')return json(res,{engineVersion:ENGINE_VERSION,opponents:benchmarkCatalog()});
  const simulation=path.match(/^\/api\/v1\/simulations(?:\/([^/]+)(\/replay)?)?$/);
  if (simulation && ((method==='POST' && (!simulation[1] || ['sweep','dry-run'].includes(simulation[1])) && !simulation[2]) || (method==='GET' && simulation[1]))) {
    const user=await identifyKey(pool,req.headers.authorization,'unified');
    if (!user) {
      res.setHeader('WWW-Authenticate','Bearer realm="simulations"');
      throw new HttpError(401,'请提供有效的 AI 接入凭据。');
    }
    if (method==='POST') {
      await throttle('simulation-submit:'+user,12);
      const sweep=simulation[1]==='sweep',body=await requestJson(req,sweep?3*96*1024:96*1024);
      if(simulation[1]==='dry-run'){
        const trace=await dryRun(pool,user,body);
        res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Encoding':'gzip','Cache-Control':'private, no-store'});
        return res.end(trace);
      }
      return json(res,await createSimulation(pool,user,body,sweep),202);
    }
    if (simulation[2]) {
      await throttle('simulation-replay:'+user,30);
      return downloadSimulation(pool,user,simulation[1],url.searchParams,res);
    }
    await throttle('simulation-status:'+user,120);
    if (simulation[1]==='versions') return json(res,await simulationVersions(pool,user));
    return json(res,await readSimulation(pool,user,simulation[1]));
  }
  if (method==='GET' && path==='/api/leaderboard') {
    const by=url.searchParams.get('by');
    const user=toolUser?{id:toolUser}:await auth.identify(req);
    return json(res,{season:SEASON,rankingMode:RANKED_MODE,rankedRounds:RANKED_ROUNDS,initialPoints:INITIAL_POINTS,...await leaderboard(pool,by,user?.id,url.searchParams.get('season') ?? SEASON)});
  }
  if (method==='POST' && path==='/api/v1/strategies') {
    const user=await identifyKey(pool,req.headers.authorization,'submit');
    if (!user) {
      res.setHeader('WWW-Authenticate','Bearer realm="strategy-submission"');
      throw new HttpError(401,'请提供有效的 AI 接入凭据。');
    }
    await throttle('publish:'+user,30);
    const body=await requestJson(req);
    return json(res,await submitStrategy(pool,user,{source:body.source,requestId:body.requestId},aiEditor(body)),201);
  }
  if (method==='POST' && path==='/api/v1/strategies/validate') {
    await throttle('validate:'+remoteKey(req),60);
    const {source}=await requestJson(req);
    const {hash,ruleVersion}=strategyData(source);
    return json(res,{valid:true,ruleVersion,digest:hash});
  }
  if (method==='POST' && path==='/api/v1/strategy-drafts') {
    const userId=await identifyKey(pool,req.headers.authorization,'upload');
    if (!userId) {
      res.setHeader('WWW-Authenticate','Bearer realm="strategy-upload"');
      throw new HttpError(401,'请提供有效的 AI 接入凭据。');
    }
    await throttle('upload:'+userId,30);
    const body=await requestJson(req);
    const editor=aiEditor(body);
    const draft=await saveDraft(pool,userId,strategyData(body.source),editor);
    return json(res,{draft},201);
  }
  const training=path.match(/^\/api\/v1\/training\/matches(?:\/([^/]+)\/replay)?$/);
  if (method==='GET' && training) {
    const user=await identifyKey(pool,req.headers.authorization);
    if (!user) {
      res.setHeader('WWW-Authenticate','Bearer realm="training-history"');
      throw new HttpError(401,'请提供有效的 AI 接入凭据。');
    }
    if (training[1]) {
      await throttle('replay:'+user,30);
      return downloadTrainingReplay(pool,user,requiredId(training[1]),res);
    }
    await throttle('training-list:'+user,60);
    return json(res,await listTrainingMatches(pool,user,url.searchParams));
  }
  if (method==='GET' && path==='/api/auth/callback') {
    try {
      const result=await auth.complete(req,url);
      res.setHeader('Set-Cookie',result.cookies);
      return redirect(res,result.url);
    } catch(error) {
      if(error.details?.code==='account_restricted')return redirect(res,'/?'+new URLSearchParams({login:'restricted',until:error.details.until?.toISOString()??''}));
      return redirect(res,'/?login=failed');
    }
  }
  if (!toolUser && ['POST','DELETE','PATCH'].includes(method)) {
    if (req.headers.origin!==config.publicOrigin.origin) throw new HttpError(403,'请求来源无效。');
    // Login attempts are deliberately limited by client origin as well as by invitation.
    if ((path.startsWith('/api/auth/') && path!=='/api/auth/logout') || path==='/api/dev-session') await throttle('auth:'+remoteKey(req),15);
  }
  if(!toolUser && path.startsWith('/api/operator/'))return json(res,await operatorApi({db:pool,req,res,path:path.slice('/api/operator/'.length),params:url.searchParams,readBody:requestJson,dev:config.dev,throttle,remote:remoteKey(req)}));
  if (method==='POST' && path==='/api/auth/start') {
    await requestJson(req);
    const start=await auth.start(req);
    res.setHeader('Set-Cookie',start.cookie);
    return json(res,{url:start.url});
  }
  if(method==='POST' && ['/api/auth/register','/api/auth/password'].includes(path)){
    const body=await requestJson(req);
    const session=path.endsWith('/register')?await auth.passwords.create(body):await auth.passwords.login(body);
    res.setHeader('Set-Cookie',session);
    return json(res,{ok:true});
  }
  if (method==='POST' && path==='/api/auth/invite') {
    const {invite}=await requestJson(req);
    res.setHeader('Set-Cookie',await auth.inviteLogin(invite));
    return json(res,{ok:true});
  }
  if (method==='POST' && path==='/api/practice') {
    await throttle('practice:'+remoteKey(req),30);
    const {source}=await requestJson(req);
    const strategy=parseStrategy(source);
    const player=await auth.identify(req);
    return withPracticeSlot(()=>transaction(pool,async client=>{
      await allowBattle(client,{inline:true});
      const {opponents,fallback}=await practiceOpponents(client,player?.id);
      const colors=await practiceColors(client,player?.id,opponents[0].strategy_id,opponents[1].strategy_id ?? null);
      const round=await simulate(new URL('./practice-round.mjs',import.meta.url),{
        strategies:[strategy,...opponents.map(o=>o.strategy)],seed:randomInt(1,2**32)
      });
      delete round.decisions;
      return json(res,{fallback,replay:{
        version:2,players:['我的策略',...opponents.map(o=>o.tank_name)],colors,rounds:[round]
      }});
    }));
  }
  if (method==='POST' && path==='/api/dev-session') {
    const {choice}=await requestJson(req);
    res.setHeader('Set-Cookie',await auth.devLogin(choice));
    return json(res,{ok:true});
  }
  if (method==='POST' && path==='/api/auth/logout') {
    res.setHeader('Set-Cookie',await auth.logout(req));
    return json(res,{ok:true});
  }
  const user=toolUser?{id:toolUser}:await auth.identify(req);
  if (method==='GET' && path==='/api/me') {
    const {onboarding_pending,...profile}=user??{};
    return json(res,{user:user?profile:null,dev:config.dev,...(onboarding_pending?{onboarding:true}:{})});
  }
  if (!user) throw new HttpError(401,'请先登录。');
  if(path.startsWith('/api/frontline/')){
    const resource=path.slice('/api/frontline/'.length);
    const data=await frontlineApi({db:pool,user:user.id,tool:toolUser,path:resource,req,params:url.searchParams,readBody:requestJson,throttle});
    if(!toolUser && method==='GET' && data.result?.rounds && acceptsGzip(req)){
      return sendBattle(res,data);
    }
    return json(res,data,method==='POST' && ['matches','training'].includes(resource)?202:200);
  }
  if(path.startsWith('/api/polar/')){
    const resource=path.slice('/api/polar/'.length);
    const data=await polarApi({db:pool,user:user.id,tool:toolUser,path:resource,req,params:url.searchParams,readBody:requestJson,throttle});
    if(!toolUser && method==='GET' && data.frames && url.searchParams.get('view')==='battle' && acceptsGzip(req))return sendBattle(res,data);
    return json(res,data,method==='POST' && ['matches','training'].includes(resource)?202:200);
  }
  if(!toolUser && path==='/api/account/inventory' && method==='GET')return json(res,await inventory(pool,user.id,true));
  if(!toolUser && path==='/api/account/redeem' && method==='POST'){
    await throttle('redeem:'+user.id,30);
    return json(res,await redeem(pool,user.id,(await requestJson(req)).code));
  }
  if(!toolUser && method==='POST' && ['/api/shop/rename-cards','/api/shop/downloads'].includes(path)){
    const {requestId,expectedPrice}=await requestJson(req);
    const purchase=path==='/api/shop/downloads'?purchaseDownload:purchaseRenameCard;
    return json(res,await purchase(pool,user.id,requestId,expectedPrice));
  }
  if(!toolUser && path==='/api/account/nickname' && method==='PATCH'){
    const body=await requestJson(req),name=nickname(body.nickname);
    const result=await transaction(pool,async c=>({nickname:await rename(c,user.id,'nickname',user.id,name,body.renameRequestId),...await inventory(c,user.id)}));
    return json(res,result);
  }
  if(!toolUser && path==='/api/account/settings' && method==='GET'){
    const {rows:[settings]}=await pool.query(`SELECT p.nickname,p.name_chosen,l.username,
      left(p.subject,1)='[' AS google,p.subject LIKE 'invite:%' AS invite
      FROM profiles p LEFT JOIN password_logins l ON l.user_id=p.id WHERE p.id=$1`,[user.id]);
    return json(res,{...settings,...await inventory(pool,user.id)});
  }
  if(!toolUser && method==='POST' && ['/api/account/password','/api/account/change-password','/api/account/google'].includes(path)){
    await throttle('account-security:'+user.id,15);
    const body=await requestJson(req);
    if(path.endsWith('/google')){
      const start=await auth.start(req,true);
      res.setHeader('Set-Cookie',start.cookie);
      return json(res,{url:start.url});
    }
    if(path.endsWith('/change-password'))await auth.passwords.change(user.id,body);
    else await auth.passwords.create(body,user.id);
    return json(res,{ok:true});
  }
  if(method==='POST' && path==='/api/onboarding/dismiss'){
    await pool.query('UPDATE profiles SET onboarding_pending=false WHERE id=$1',[user.id]);
    return json(res,{ok:true});
  }
  if(path==='/api/historical-strategies' && method==='GET')return json(res,{items:(await pool.query('SELECT * FROM legacy_strategy_imports WHERE owner_id=$1 ORDER BY created_at DESC,id',[user.id])).rows});
  const connection=path.match(/^\/api\/ai-connections(?:\/([^/]+))?$/);
  if(!toolUser && connection){
    const target=connection[1];
    if ((!target && method==='GET') || (target && ['POST','DELETE'].includes(method))){
      res.setHeader('Cache-Control','no-store');
      if(target==='pair' && method==='POST'){
        await throttle('pair-code:'+user.id,30);
        return json(res,await issuePairCode(pool,user.id,(await requestJson(req,4096)).task),201);
      }
      return json(res,await manageConnections(pool,user.id,method,target?requiredId(target):null));
    }
  }
  const personal=path.match(/^\/api\/personal-keys(?:\/([^/]+)(\/copy)?)?$/);
  if(personal && !toolUser){
    const [,raw,copy]=personal,id=raw?requiredId(raw):null;
    if(!id && ['GET','POST'].includes(method) || id && (method==='POST'&&copy || method==='DELETE'&&!copy)){
      res.setHeader('Cache-Control','no-store');
      if(method==='POST' && !id)await throttle('personal-key:'+user.id,60);
      return json(res,await personalKeys(pool,user.id,method,id,method==='POST'?await requestJson(req):{}),method==='POST'&&!id?201:200);
    }
  }
  const resource=path.match(/^\/api\/collection\/(files|tanks)(?:\/([^/]+)(\/versions)?)?$/);
  if(resource){
    const [,kind,raw,versions]=resource,id=raw?requiredId(raw):null;
    if(method==='GET' && versions && kind==='files')return json(res,{versions:await revisions(pool,user.id,id)});
    if(method==='GET' && !versions){
      const items=(await collection(pool,user.id))[kind];
      if(!id)return json(res,{[kind]:items});
      const item=items.find(i=>i.id===id);
      if(!item)throw new HttpError(404,'找不到该资源。');
      return json(res,item);
    }
    if(!versions && (method==='POST'&&!id || ['PATCH','DELETE'].includes(method)&&id)){
      await throttle('library:'+user.id,60);
      const body=method==='DELETE'?{}:await requestJson(req);
      return json(res,await editCollection(pool,user.id,kind,id,method,body,toolUser&&kind==='files'&&method!=='DELETE'?aiEditor(body):undefined));
    }
    throw new HttpError(404,'未找到操作。');
  }
  if (path==='/api/videos/quota' && method==='GET') return json(res,await videoQuota(pool,user.id));
  if (path==='/api/videos' && method==='POST') {
    await throttle('video-reserve:'+user.id,30);
    return json(res,await reserveVideo(pool,user.id,await requestJson(req)),202);
  }
  const videoPath=path.match(/^\/api\/videos\/([^/]+)(\/file)?$/);
  if (videoPath) {
    if (videoPath[2] && (method==='GET' || method==='HEAD')) {
      return deliverVideo(pool,user.id,videoPath[1],url.searchParams.get('ticket'),req,res);
    }
    if (!videoPath[2] && method==='GET') return json(res,await videoInfo(pool,user.id,videoPath[1]));
    if (!videoPath[2] && method==='DELETE') return json(res,await cancelVideo(pool,user.id,videoPath[1]));
  }
  const opening=path.match(/^\/api\/challenges\/([^/]+)\/opening$/);
  if(opening && method==='GET'){
    const {rows:[row]}=await pool.query(`SELECT m.opening_round FROM matches m JOIN entries e ON e.match_id=m.id
      WHERE m.id=$1 AND e.user_id=$2 AND m.status='running' AND m.lease_until>=clock_timestamp()`,[requiredId(opening[1]),user.id]);
    if(!row?.opening_round)return json(res,null);
    return sendReplay(res,row.opening_round);
  }
  if (path==='/api/loadout' && method==='GET') return json(res,await getLoadout(pool,user.id,Boolean(toolUser)||url.searchParams.get('summary')==='1'));
  if (method==='POST' || method==='DELETE') await throttle('write:'+user.id,30);
  if (path==='/api/colors' && method==='POST') return json(res,{colors:await saveColors(pool,user.id,await requestJson(req))});
  if (path==='/api/practice/batches' && method==='POST') {
    const body=await requestJson(req);
    if(req.headers.accept==='application/x-ndjson')return streamPracticeBatch(res,pool,user.id,body,acceptsGzip(req));
    return sendPracticeBatch(res,await createPracticeBatch(pool,user.id,body));
  }
  if (path==='/api/strategy-drafts') {
    if (method==='GET') return json(res,{drafts:await listDrafts(pool,user.id)});
    if (method==='POST') {
      const {source}=await requestJson(req);
      return json(res,{draft:await saveDraft(pool,user.id,strategyData(source))},201);
    }
  }
  if (path==='/api/strategies' && method==='POST') {
    const {source,requestId}=await requestJson(req);
    return json(res,await submitStrategy(pool,user.id,{source,requestId}),201);
  }
  const draftPath=path.match(/^\/api\/strategy-drafts\/([^/]+)(\/bind|\/submit)?$/);
  if (draftPath) {
    const id=requiredId(draftPath[1]);
    if (draftPath[2]==='/submit' && method==='POST') {
      const {requestId}=await requestJson(req);
      return json(res,await submitStrategy(pool,user.id,{draftId:id,requestId}),201);
    }
    if (draftPath[2]==='/bind' && method==='POST') {
      return json(res,await bindDraft(pool,user.id,id,await requestJson(req)),201);
    }
    if (!draftPath[2] && method==='GET') {
      const {rows:[draft]}=await pool.query('SELECT id,digest,rule_version,created_at,strategy FROM strategy_drafts WHERE user_id=$1 AND id=$2',[user.id,id]);
      if (!draft) throw new HttpError(404,'找不到该策略草稿。');
      return json(res,{draft});
    }
    if (!draftPath[2] && method==='DELETE') {
      await transaction(pool,async client=>{
        await client.query('SELECT pg_advisory_xact_lock(812036)');
        const draft=(await client.query('SELECT id FROM strategy_drafts WHERE user_id=$1 AND id=$2',[user.id,id])).rows[0];
        if(!draft)throw new HttpError(404,'找不到该策略。');
        const file=(await client.query('SELECT f.id FROM strategy_files f WHERE f.owner_id=$1 AND NOT f.deleted AND f.id=COALESCE((SELECT file_id FROM legacy_strategy_imports WHERE id=$2),$2::uuid)',[user.id,id])).rows[0];
        if(file)await editInTransaction(client,user.id,'files',file.id,'DELETE',{});
        await client.query('DELETE FROM strategy_drafts WHERE user_id=$1 AND id=$2',[user.id,id]);
      });
      return json(res,{ok:true});
    }
  }
  if (path==='/api/tanks' && method==='GET') {
    const {rows}=await pool.query(`SELECT t.id,t.name,t.id=p.ranked_tank_id AS ranked,
      EXISTS(SELECT 1 FROM strategies s WHERE s.tank_id=t.id AND s.rule_version=ANY($2)) AS has_current_strategy,
      count(m.id)::int AS games,count(*) FILTER(WHERE m.winner_slot=e.slot)::int AS wins
      FROM tanks t JOIN profiles p ON p.id=t.owner_id
      LEFT JOIN entries e ON e.tank_id=t.id LEFT JOIN matches m ON m.id=e.match_id AND m.status='completed'
      WHERE NOT t.archived AND t.owner_id=$1 GROUP BY t.id,p.ranked_tank_id ORDER BY t.created_at,t.id`,[user.id,COMPATIBLE_RULE_VERSIONS]);
    return json(res,{tanks:rows});
  }
  if (path==='/api/tanks' && method==='POST') {
    const {name}=await requestJson(req);
    const tank=await transaction(pool,client=>createTank(client,user.id,name));
    return json(res,{tank},201);
  }
  const tankRoute=path.match(/^\/api\/tanks\/([^/]+)\/strategies$/);
  if (tankRoute && ['GET','POST'].includes(method)) {
    const id=requiredId(tankRoute[1]);
    await ownedTank(pool,id,user.id);
    if (method==='GET') {
      const {version,versions}=await getLoadout(pool,user.id,false,id);
      return json(res,{version,versions});
    }
    const {source}=await requestJson(req);
    const data=strategyData(source);
    const version=await transaction(pool,async client=>{
      await client.query('SELECT pg_advisory_xact_lock(812036)');
      const active=(await client.query('SELECT file_id FROM tanks WHERE owner_id=$1 AND id=$2 AND NOT archived',[user.id,id])).rows[0];
      if(!active)throw new HttpError(404,'找不到坦克。');
      const file=await editInTransaction(client,user.id,'files',active.file_id,'POST',{source});
      await editInTransaction(client,user.id,'tanks',id,'PATCH',{fileId:file.id});
      const saved=await saveVersion(client,id,data);
      await trimHistory(client,id);
      return saved;
    });
    return json(res,{version},201);
  }
  const challenges=path==='/api/challenges' || path==='/api/queue';
  if (challenges && method==='POST') {
    const {tank,version}=await requestJson(req);
    const implicit=tank===undefined && version===undefined;
    if(toolUser && !implicit)throw new HttpError(422,'AI 排位使用账号当前的出战配置，请发送空对象 {}。');
    let match=await createChallenge(pool,user.id,implicit ? null : requiredId(tank),implicit ? null : requiredId(version),req.headers['idempotency-key']);
    if(match.repeated) {
      const {rows:[original]}=await pool.query(participantMatch+' AND m.id=$2 AND e.slot=0',[user.id,match.id]);
      match=historyView(original);
    }
    return json(res,{ok:true,match},202);
  }
  if (path==='/api/queue' && method==='DELETE') {
    // Unpaired entries were cleared during migration. A created match already has an opponent.
    return json(res,{ok:true});
  }
  if (challenges && method==='GET') {
    const {rows:[match]}=await pool.query(participantMatch+` AND (e.slot=0 OR m.kind='legacy')
      AND m.status IN ('queued','running') LIMIT 1`,[user.id]);
    const result={match:match ? historyView(match) : null,season:SEASON};
    if (path==='/api/queue') result.queue=null;
    return json(res,result);
  }
  const challenge=path.match(/^\/api\/challenges\/([^/]+)$/);
  if (challenge && method==='GET') {
    const {rows:[match]}=await pool.query(participantMatch+' AND m.id=$2',[user.id,requiredId(challenge[1])]);
    if (!match) throw new HttpError(404,'找不到该场排位。');
    return json(res,{match:historyView(match)});
  }
  if (path==='/api/history/stats' && method==='GET') return json(res,await historyStats(pool,user.id,url.searchParams));
  if (path==='/api/history' && method==='GET') {
    return json(res,await listPersonalHistory(pool,user.id,url.searchParams));
  }
  const replay=path.match(/^\/api\/matches\/([^/]+)\/replay$/);
  if (replay && method==='GET') {
    await throttle('replay:'+user.id,30);
    return sendPersonalReplay(pool,user.id,requiredId(replay[1]),res);
  }
  throw new HttpError(404,'找不到该入口。');
}

export const server=createServer({requestTimeout:12000,headersTimeout:8000},(req,res)=>{
  route(req,res).catch(error=>{
    if (res.headersSent) return res.destroy();
    if(error.code==='23505'){
      const conflict={profiles_nickname_unique:'昵称已被使用。',tanks_live_name_unique:'坦克名称已被使用。',polar_tank_names:'大乱斗坦克名称已被使用。',frontline_tank_names:'极地战线坦克名称已被使用。',tanks_reserved_name:'该名称为系统坦克保留。'}[error.constraint];
      if(conflict)return json(res,{error:conflict},409);
    }
    if (error instanceof HttpError) return json(res,{error:error.message,...(error.status===401?{code:'unauthorized',settings:'/workbench'}:{}),...error.details},error.status);
    // Keep uploaded strategies, cookies, database strings and OIDC details out of logs.
    console.error('arena_request_error',/^[A-Z0-9]{5}$/.test(error.code)?error.code:'unknown');
    return json(res,{error:'服务暂不可用。'},503);
  });
});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await pool.query('SELECT 1 FROM settings LIMIT 1');
  server.listen(config.port,config.host,()=>console.log('Arena HTTP listener ready'));
  const stopRecovery=startPracticeRecovery(pool);
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{stopRecovery();server.close(()=>pool.end());});
}
