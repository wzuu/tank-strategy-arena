import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {manageCdks} from './operator-cdks.mjs';
import {promisify} from 'node:util';
import {transaction} from './db.mjs';
import {HttpError,digest,uuid} from './validation.mjs';
import {lockAccount,UNITS} from './polar-store-account.mjs';
import {POLAR_SKINS,polarRules} from '../public/polar-rules.mjs';

const derive=promisify(scrypt);
const allowedDays=[1,3,7,30,180];
const columns=`p.id,p.nickname,l.username,CASE WHEN p.restricted_until='infinity' THEN 'banned'
  WHEN p.restricted_until>now() THEN 'frozen' ELSE 'active' END AS status,
  CASE WHEN isfinite(p.restricted_until) AND p.restricted_until>now() THEN p.restricted_until END AS until,
  COALESCE(a.coin_units,0)::float8/120 AS coins`;
const accounts='FROM profiles p LEFT JOIN password_logins l ON l.user_id=p.id LEFT JOIN polar_accounts a ON a.user_id=p.id';

async function player(db,id){
  const {rows:[row]}=await db.query('SELECT '+columns+' '+accounts+' WHERE p.id=$1',[id]);
  if(!row)throw new HttpError(404,'找不到该账号。');
  const {rows:pages}=await db.query('SELECT p.id,p.name,p.id=a.page_id AS equipped FROM polar_pages p JOIN polar_accounts a USING(user_id) WHERE user_id=$1 AND p.id>$2 ORDER BY p.id',[id,polarRules.freePages]);
  const {rows:owned}=await db.query(`SELECT s.skin_id AS id,count(t.id)::int AS equipped FROM polar_skins s
    LEFT JOIN polar_tanks t ON t.owner_id=s.user_id AND t.skin=s.skin_id AND NOT t.archived WHERE s.user_id=$1 GROUP BY s.skin_id`,[id]);
  const skins=POLAR_SKINS.filter(s=>owned.some(r=>r.id===s.id)).map(s=>({id:s.id,name:s.name,equipped:owned.find(r=>r.id===s.id).equipped}));
  return {...row,pages,skins};
}
async function modify(db,id,body){
  const {requestId,...action}=body;
  if(!uuid(requestId))throw new HttpError(422,'需要有效的操作编号。');
  return transaction(db,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    const {rows:[previous]}=await client.query('SELECT player=$2 AND action=$3::jsonb AS same FROM operator_changes WHERE request_id=$1',[requestId,id,action]);
    if(previous){
      if(!previous.same)throw new HttpError(409,'操作编号已用于另一项更改。');
      return player(client,id);
    }
    if(!(await client.query('SELECT id FROM profiles WHERE id=$1 FOR UPDATE',[id])).rowCount)throw new HttpError(404,'找不到该账号。');
    switch(action.type){
      case 'freeze':
        if(!allowedDays.includes(action.days))throw new HttpError(422,'请选择有效的冻结期限。');
        await client.query("UPDATE profiles SET restricted_until=now()+$2*interval '24 hours' WHERE id=$1",[id,action.days]);
        break;
      case 'ban':
      case 'release':
        await client.query('UPDATE profiles SET restricted_until=$2 WHERE id=$1',[id,action.type==='ban'?'infinity':'-infinity']);
        break;
      case 'coins':
        if(!Number.isSafeInteger(action.amount)||action.amount<1||action.amount>1_000_000_000)throw new HttpError(422,'金币数量须为 1 至 10 亿的整数。');
        await client.query(`INSERT INTO polar_accounts(user_id,coin_units) VALUES($1,$2)
          ON CONFLICT(user_id) DO UPDATE SET coin_units=polar_accounts.coin_units+excluded.coin_units`,[id,action.amount*UNITS]);
        break;
      case 'page':
        if(!Number.isInteger(action.id)||action.id<=polarRules.freePages||action.id>polarRules.pageLimit)throw new HttpError(422,'只能移除额外购买的天赋页。');
        await lockAccount(client,id);
        if(!(await client.query('DELETE FROM polar_pages WHERE user_id=$1 AND id=$2',[id,action.id])).rowCount)throw new HttpError(404,'账号未持有该页。');
        await client.query('UPDATE polar_accounts SET page_id=1 WHERE user_id=$1 AND page_id=$2',[id,action.id]);
        break;
      case 'skin':
        if(!POLAR_SKINS.some(s=>s.id===action.id))throw new HttpError(422,'只能移除商城外观。');
        await lockAccount(client,id);
        await client.query('UPDATE polar_tanks SET skin=NULL WHERE owner_id=$1 AND skin=$2',[id,action.id]);
        await client.query('DELETE FROM polar_tank_skins WHERE user_id=$1 AND skin_id=$2',[id,action.id]);
        await client.query('UPDATE polar_accounts SET skin_id=NULL WHERE user_id=$1 AND skin_id=$2',[id,action.id]);
        if(!(await client.query('DELETE FROM polar_skins WHERE user_id=$1 AND skin_id=$2',[id,action.id])).rowCount)throw new HttpError(404,'账号未持有该外观。');
        break;
      default:throw new HttpError(422,'未知的账号操作。');
    }
    await client.query('INSERT INTO operator_changes(request_id,player,action) VALUES($1,$2,$3)',[requestId,id,action]);
    return player(client,id);
  });
}
async function overview(db){
  return (await db.query(`SELECT battle_open AS open,ranked_enabled AS operational,announcement,
    (SELECT count(*)::int FROM matches WHERE status IN ('queued','running')) AS ranked,
    (SELECT count(*)::int FROM polar_matches WHERE status IN ('queued','running')) AS polar,
    (SELECT count(*)::int FROM simulations WHERE status IN ('queued','running')) AS simulations,
    (SELECT count(*)::int FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
      AND locktype='advisory' AND classid=0 AND objid=812040 AND objsubid=1 AND granted) AS practice,
    (SELECT count(*)::int FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
      AND locktype='advisory' AND classid=0 AND objid=812041 AND objsubid=1 AND granted) AS debug
    FROM settings WHERE id=true`)).rows[0];
}
export async function operatorApi({db,req,res,path,params,readBody,dev,throttle,remote}){
  const method=req.method,name=dev?'arena_operator':'__Host-arena-operator';
  const cookie=(v,ttl)=>name+'='+v+'; Path=/; Max-Age='+ttl+'; HttpOnly; SameSite=Strict'+(dev?'':'; Secure');
  if(path==='login' && method==='POST'){
    await throttle('operator-login:'+remote,10,300);
    const {username,password}=await readBody(req,2048);
    const {rows:[record]}=await db.query("SELECT salt,verifier FROM operator_login WHERE username='superadmin'");
    if(typeof password!=='string'||password.length>256||!record||username!=='superadmin'||
        !timingSafeEqual(await derive(password,record.salt,64),Buffer.from(record.verifier,'hex')))throw new HttpError(401,'管理员用户名或密码错误。');
    const token=randomBytes(32).toString('base64url');
    await db.query('DELETE FROM operator_sessions WHERE expires_at<=now()');
    await db.query("INSERT INTO operator_sessions VALUES($1,now()+interval '2 hours')",[digest(token)]);
    res.setHeader('Set-Cookie',cookie(token,7200));return {ok:true};
  }
  const token=(req.headers.cookie??'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
  if(!token||!/^[\w-]{43}$/.test(token)||!(await db.query('SELECT 1 FROM operator_sessions WHERE digest=$1 AND expires_at>now()',[digest(token)])).rowCount)
    throw new HttpError(401,'请先登录管理后台。');
  if(path==='logout'&&method==='POST'){
    await db.query('DELETE FROM operator_sessions WHERE digest=$1',[digest(token)]);res.setHeader('Set-Cookie',cookie('',0));return {ok:true};
  }
  if(path==='intake'){
    if(method==='GET')return overview(db);
    if(method==='POST'){
      const {open,announcement}=await readBody(req);
      if(typeof open!=='boolean'||typeof announcement!=='string'||[...announcement].length>500||(!open&&!announcement.trim()))
        throw new HttpError(422,'停赛时请填写原因，公告最多 500 字。');
      return transaction(db,async client=>{
        await client.query('SELECT pg_advisory_xact_lock(812036)');
        await client.query('SELECT pg_advisory_xact_lock(812039)');
        await client.query('UPDATE settings SET battle_open=$1,announcement=$2 WHERE id=true',[open,announcement.trim()]);
        return overview(client);
      });
    }
  }
  if(path==='cdks'||path.startsWith('cdks/'))return manageCdks(db,path,method,params,()=>readBody(req));
  if(path==='players'&&method==='GET'){
    const q=(params.get('q')??'').trim().slice(0,128),offset=Number(params.get('offset')??0);
    if(!Number.isSafeInteger(offset)||offset<0||offset>2147483647)throw new HttpError(422,'分页位置无效。');
    const {rows}=await db.query('SELECT '+columns+' '+accounts+` WHERE $1='' OR strpos(lower(p.nickname),lower($1))>0 OR strpos(lower(l.username),lower($1))>0 OR p.id::text=$1 ORDER BY p.nickname,p.id LIMIT 31 OFFSET $2`,[q,offset]);
    return {players:rows.slice(0,30),more:rows.length>30};
  }
  const id=path.startsWith('players/')?path.slice(8):'';
  if(uuid(id)&&method==='GET')return player(db,id);
  if(uuid(id)&&method==='POST')return modify(db,id,await readBody(req));
  throw new HttpError(404,'找不到管理操作。');
}
