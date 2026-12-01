import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {randomInt,randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import {pathToFileURL} from 'node:url';
import {config} from './config.mjs';
import {pool,transaction} from './db.mjs';
import {createAuth} from './auth.mjs';
import {historyKeyStatus,issueHistoryKey,identifyHistoryKey} from './history-key.mjs';
import {listTrainingMatches,downloadTrainingReplay} from './training.mjs';
import {digest,HttpError,displayName,parseStrategy,strategyData,uuid} from './validation.mjs';
import {createChallenge,leaderboard,practiceOpponent,systemOpponentInfo} from './ranking.mjs';
import {simulate} from './simulation.mjs';
import {RULE_VERSION,AI_PROMPT,RULE_TEXT,EXAMPLE,SCHEMA} from './strategy-spec.mjs';
import {ENGINE_VERSION,SEASON} from '../public/generated/release.mjs';

const assets = new Map([
  ['/','index.html'],['/style.css','style.css'],['/app.mjs','app.mjs'],['/practice.mjs','practice.mjs'],
  ['/training-api','training-api.txt'],['/history-access.mjs','history-access.mjs'],
  ...['engine','strategy-spec','validate','release'].map(name=>[`/generated/${name}.mjs`,`generated/${name}.mjs`])
]);
const mime = {html:'text/html',css:'text/css',mjs:'text/javascript',txt:'text/plain'};
const auth = createAuth(pool,config);
let activePractices=0;
const participantMatch=`
  SELECT m.id,m.kind,m.season,m.status,m.queued_at,m.queued_at::text AS cursor_time,
    m.completed_at,m.rounds,m.winner_slot,COALESCE(octet_length(m.replay),0)>0 AS has_replay,e.slot,e.tank_name,
    m.system_opponent,other.tank_name AS opponent
  FROM entries e JOIN matches m ON m.id=e.match_id
  LEFT JOIN entries other ON other.match_id=m.id AND other.slot<>e.slot
  WHERE e.user_id=$1`;

function matchView(row) {
  const system=systemOpponentInfo(row.kind,row.system_opponent);
  return system ? {...row,system_opponent:system.id,opponent:system.name} : row;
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
async function requestJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new HttpError(415,'仅接受 JSON 请求。');
  const max=96*1024;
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
async function ownedTank(db,id,user) {
  const {rows:[tank]}=await db.query('SELECT id,name FROM tanks WHERE id=$1 AND owner_id=$2',[id,user]);
  if (!tank) throw new HttpError(404,'找不到坦克。');
  return tank;
}
function requiredId(id) {
  if (!uuid(id)) throw new HttpError(404,'找不到资源。');
  return id;
}
function secureHeaders(res) {
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  if (!config.dev) res.setHeader('Strict-Transport-Security','max-age=31536000');
}
async function route(req,res) {
  secureHeaders(res);
  if (config.dev && req.headers.host !== config.publicOrigin.host) throw new HttpError(403,'开发服务只接受本机域名。');
  const url = new URL(req.url,config.publicOrigin);
  if (url.origin !== config.publicOrigin.origin) throw new HttpError(400,'请求无效。');
  const path=url.pathname;
  const method=req.method;
  if ((method==='GET' || method==='HEAD') && assets.has(path)) {
    const file=assets.get(path);
    res.setHeader('Content-Type',mime[file.split('.').at(-1)]+'; charset=utf-8');
    res.setHeader('Cache-Control','no-cache');
    if (method==='HEAD') return res.end();
    const stream=createReadStream(new URL('../public/'+file,import.meta.url));
    stream.on('error',()=>{ if (res.headersSent) res.destroy(); else json(res,{error:'资源暂不可用。'},503); });
    stream.pipe(res);
    return;
  }
  if ((method==='GET' || method==='HEAD') && path==='/health') {
    await pool.query('SELECT 1');
    return json(res,{ok:true,engine:ENGINE_VERSION});
  }
  if (method==='GET' && path==='/api/rules') return json(res,{version:RULE_VERSION,season:SEASON,text:RULE_TEXT,prompt:AI_PROMPT,example:EXAMPLE,schema:SCHEMA});
  if (method==='GET' && path==='/api/leaderboard') return json(res,{season:SEASON,rows:await leaderboard(pool,url.searchParams.get('by'))});
  const training=path.match(/^\/api\/v1\/training\/matches(?:\/([^/]+)\/replay)?$/);
  if (method==='GET' && training) {
    const user=await identifyHistoryKey(pool,req.headers.authorization);
    if (!user) {
      res.setHeader('WWW-Authenticate','Bearer realm="training-history"');
      throw new HttpError(401,'请提供有效的历史 API 密钥。');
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
      res.setHeader('Set-Cookie',await auth.complete(req,url));
      return redirect(res,'/');
    } catch {
      return redirect(res,'/?login=failed');
    }
  }
  if (method==='POST' || method==='DELETE') {
    if (req.headers.origin!==config.publicOrigin.origin) throw new HttpError(403,'请求来源无效。');
    // Login attempts are deliberately limited by client origin as well as by invitation.
    if (path.startsWith('/api/auth/') || path==='/api/dev-session') await throttle('auth:'+remoteKey(req),15);
  }
  if (method==='POST' && path==='/api/auth/start') {
    await requestJson(req);
    const start=await auth.start();
    res.setHeader('Set-Cookie',start.cookie);
    return json(res,{url:start.url});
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
    if (activePractices>=2) throw new HttpError(503,'练习场正忙，请稍后重试。');
    activePractices++;
    try {
      const opponent=await practiceOpponent(pool);
      const round=await simulate(new URL('./practice-round.mjs',import.meta.url),{
        strategies:[strategy,opponent?.strategy ?? EXAMPLE],seed:randomInt(1,2**32)
      });
      return json(res,{fallback:!opponent,replay:{
        version:1,players:['我的策略',opponent?.tank_name ?? '示例对手'],rounds:[round]
      }});
    } finally {
      activePractices--;
    }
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
  const user=await auth.identify(req);
  if (method==='GET' && path==='/api/me') return json(res,{user,dev:config.dev});
  if (!user) throw new HttpError(401,'请先登录。');
  if (method==='POST' || method==='DELETE') await throttle('write:'+user.id,30);
  if (path==='/api/history-key') {
    if (method==='GET') return json(res,await historyKeyStatus(pool,user.id));
    if (method==='POST') {
      await requestJson(req);
      return json(res,await issueHistoryKey(pool,user.id),201);
    }
    if (method==='DELETE') {
      await pool.query('DELETE FROM history_api_keys WHERE user_id=$1',[user.id]);
      return json(res,{ok:true});
    }
  }
  if (path==='/api/tanks' && method==='GET') {
    const {rows}=await pool.query(`SELECT t.id,t.name,t.id=p.ranked_tank_id AS ranked,
      count(m.id)::int AS games,count(*) FILTER(WHERE m.winner_slot=e.slot)::int AS wins
      FROM tanks t JOIN profiles p ON p.id=t.owner_id
      LEFT JOIN entries e ON e.tank_id=t.id LEFT JOIN matches m ON m.id=e.match_id AND m.status='completed'
      WHERE t.owner_id=$1 GROUP BY t.id,p.ranked_tank_id ORDER BY t.created_at,t.id`,[user.id]);
    return json(res,{tanks:rows});
  }
  if (path==='/api/tanks' && method==='POST') {
    const {name}=await requestJson(req);
    const tank=await transaction(pool,async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1),2)',[user.id]);
      if ((await client.query('SELECT count(*)::int AS count FROM tanks WHERE owner_id=$1',[user.id])).rows[0].count>=20) {
        throw new HttpError(409,'每个账号最多创建 20 辆坦克。');
      }
      return (await client.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,$3) RETURNING id,name',
        [randomUUID(),user.id,displayName(name)])).rows[0];
    });
    return json(res,{tank},201);
  }
  const tankRoute=path.match(/^\/api\/tanks\/([^/]+)\/strategies$/);
  if (tankRoute && ['GET','POST'].includes(method)) {
    const id=requiredId(tankRoute[1]);
    await ownedTank(pool,id,user.id);
    if (method==='GET') {
      const {rows}=await pool.query('SELECT id,rule_version,digest,strategy,created_at FROM strategies WHERE tank_id=$1 ORDER BY created_at DESC,id',
        [id]);
      return json(res,{versions:rows});
    }
    const {source}=await requestJson(req);
    const {strategy,hash}=strategyData(source);
    const version=await transaction(pool,async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1),3)',[id]);
      const existing=(await client.query('SELECT id,digest FROM strategies WHERE tank_id=$1 AND digest=$2',[id,hash])).rows[0];
      if (existing) return existing;
      if ((await client.query('SELECT count(*)::int AS count FROM strategies WHERE tank_id=$1',[id])).rows[0].count>=100) {
        throw new HttpError(409,'该坦克已经保存 100 个策略版本。');
      }
      return (await client.query(
        'INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id,digest',
        [randomUUID(),id,RULE_VERSION,hash,strategy])).rows[0];
    });
    return json(res,{version},201);
  }
  const challenges=path==='/api/challenges' || path==='/api/queue';
  if (challenges && method==='POST') {
    const {tank,version}=await requestJson(req);
    const match=await createChallenge(pool,user.id,requiredId(tank),requiredId(version));
    return json(res,{ok:true,match},202);
  }
  if (path==='/api/queue' && method==='DELETE') {
    // Unpaired entries were cleared during migration. A created match already has an opponent.
    return json(res,{ok:true});
  }
  if (challenges && method==='GET') {
    const {rows:[match]}=await pool.query(`SELECT m.id,m.status,m.kind,m.system_opponent FROM entries e JOIN matches m ON m.id=e.match_id
      WHERE e.user_id=$1 AND (e.slot=0 OR m.kind='legacy') AND m.status IN ('queued','running') LIMIT 1`,[user.id]);
    const result={match:match ? matchView(match) : null,season:SEASON};
    if (path==='/api/queue') result.queue=null;
    return json(res,result);
  }
  const challenge=path.match(/^\/api\/challenges\/([^/]+)$/);
  if (challenge && method==='GET') {
    const {rows:[match]}=await pool.query(participantMatch+' AND m.id=$2',[user.id,requiredId(challenge[1])]);
    if (!match) throw new HttpError(404,'找不到该场排位。');
    return json(res,{match:matchView(match)});
  }
  if (path==='/api/history' && method==='GET') {
    const before=url.searchParams.get('before');
    const beforeTime=url.searchParams.get('beforeTime');
    if ((before || beforeTime) && (!uuid(before) || !beforeTime || !Number.isFinite(Date.parse(beforeTime)))) {
      throw new HttpError(422,'记录游标无效。');
    }
    const {rows}=await pool.query(participantMatch+` AND ($2::timestamptz IS NULL OR (m.queued_at,m.id)<($2,$3::uuid))
      ORDER BY m.queued_at DESC,m.id DESC LIMIT 25`,[user.id,beforeTime,before]);
    return json(res,{matches:rows.map(matchView)});
  }
  const replay=path.match(/^\/api\/matches\/([^/]+)\/replay$/);
  if (replay && method==='GET') {
    await throttle('replay:'+user.id,30);
    const {rows:[row]}=await pool.query(`SELECT m.replay FROM matches m JOIN entries e ON e.match_id=m.id
      WHERE m.id=$1 AND e.user_id=$2 AND m.status='completed'`,[requiredId(replay[1]),user.id]);
    if (!row?.replay?.length) throw new HttpError(404,'找不到回放。');
    res.writeHead(200,{'Content-Type':'application/json','Content-Encoding':'gzip','Cache-Control':'private, no-store',
      'Content-Length':row.replay.length});
    res.end(row.replay);
    return;
  }
  throw new HttpError(404,'找不到该入口。');
}

export const server=createServer({requestTimeout:12000,headersTimeout:8000},(req,res)=>{
  route(req,res).catch(error=>{
    if (res.headersSent) return res.destroy();
    if (error instanceof HttpError) return json(res,{error:error.message},error.status);
    // Keep uploaded strategies, cookies, database strings and OIDC details out of logs.
    console.error('arena_request_error');
    return json(res,{error:'服务暂不可用。'},503);
  });
});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await pool.query('SELECT 1 FROM settings LIMIT 1');
  server.listen(config.port,config.host,()=>console.log('Arena HTTP listener ready'));
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>server.close(()=>pool.end()));
}
