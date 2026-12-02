import {passwordLogins} from './password-login.mjs';
import {giveStarterFiles} from './collection.mjs';
import {randomBytes,randomUUID} from 'node:crypto';
import * as oidc from 'openid-client';
import {transaction} from './db.mjs';
import {digest,HttpError,displayName} from './validation.mjs';

const token = () => randomBytes(32).toString('base64url');
const validToken = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value);
export function createAuth(db, config) {
  const name = config.dev ? 'arena_session' : '__Host-arena';
  const attemptName = config.dev ? 'arena_attempt' : '__Host-arena-attempt';
  const callback = new URL('/api/auth/callback',config.publicOrigin);
  const cookie = (key,value,age) =>
    `${key}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${config.dev ? '' : '; Secure'}`;
  const readCookie = (req,key) => (req.headers.cookie ?? '').split(';').map(part => part.trim())
    .find(part => part.startsWith(key+'='))?.slice(key.length+1);
  let discovery;
  const provider = () => {
    if (!discovery) {
      const issuer = new URL(process.env.OIDC_ISSUER ?? 'https://invalid.invalid');
      const id = process.env.OIDC_CLIENT_ID;
      const secret = process.env.OIDC_CLIENT_SECRET;
      if (issuer.protocol !== 'https:' || !id || !secret || !process.env.OIDC_ISSUER) {
        throw new HttpError(503,'登录服务尚未配置。');
      }
      discovery = oidc.discovery(issuer,id,secret).catch(error => { discovery = null; throw error; });
    }
    return discovery;
  };

  async function identify(req) {
    const value = readCookie(req,name);
    if (!validToken(value)) return null;
    const {rows:[account]} = await db.query(
      `SELECT p.id,p.nickname,p.avatar_url,p.onboarding_pending, CASE WHEN p.tank_color IS NOT NULL OR p.bullet_color IS NOT NULL
       THEN jsonb_build_object('tank',p.tank_color,'bullet',p.bullet_color) END AS colors
       FROM sessions s JOIN profiles p ON p.id=s.user_id WHERE s.digest=$1 AND s.expires_at>now()`,
      [digest(value)]);
    return account ?? null;
  }

  async function start(req,link=false) {
    if (config.dev) throw new HttpError(404,'找不到该入口。');
    let bindSession=null;
    if(link){
      const profile=await identify(req);
      if(!profile)throw new HttpError(401,'请先登录。');
      const allowed=await db.query("SELECT 1 FROM profiles WHERE id=$1 AND subject LIKE 'password:%'",[profile.id]);
      if(!allowed.rowCount)throw new HttpError(409,'当前账号无法再次绑定 Google。');
      bindSession=digest(readCookie(req,name));
    }
    const client = await provider();
    const [handle,state,nonce,verifier] = [token(),oidc.randomState(),oidc.randomNonce(),oidc.randomPKCECodeVerifier()];
    await db.query(`INSERT INTO login_attempts(digest,state,nonce,verifier,bind_session,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')`,[digest(handle),state,nonce,verifier,bindSession]);
    const url = oidc.buildAuthorizationUrl(client,{
      redirect_uri:callback.href, scope:'openid profile', state, nonce,
      code_challenge:await oidc.calculatePKCECodeChallenge(verifier),code_challenge_method:'S256'
    });
    return {url:url.href,cookie:cookie(attemptName,handle,600)};
  }

  async function establish(client,userId) {
    const session = token();
    await client.query("INSERT INTO sessions VALUES($1,$2,now()+interval '12 hours')",[digest(session),userId]);
    return cookie(name,session,43200);
  }

  async function inviteLogin(invite) {
    if (config.dev) throw new HttpError(404,'找不到该入口。');
    const invalid=() => new HttpError(403,'邀请码无效或已过期。');
    if (!validToken(invite)) throw invalid();
    const hash=digest(invite);
    const subject='invite:'+hash;
    return transaction(db,async tx => {
      // Serialize first use so concurrent sessions belong to the same player.
      const {rows:[code]}=await tx.query(`
        WITH locked AS MATERIALIZED (
          SELECT used_by,expires_at FROM invites WHERE digest=$1 FOR UPDATE
        )
        SELECT used_by FROM locked WHERE expires_at>clock_timestamp()`,[hash]);
      if (!code) throw invalid();
      if (code.used_by) {
        // A code consumed by the old Google registration flow grants no access.
        const profile=await tx.query('SELECT id FROM profiles WHERE id=$1 AND subject=$2',[code.used_by,subject]);
        if (!profile.rowCount) throw invalid();
        return establish(tx,code.used_by);
      }
      const id=randomUUID();
      await tx.query('INSERT INTO profiles(id,subject,nickname,onboarding_pending) VALUES($1,$2,$3,true)',[id,subject,'玩家 '+id.slice(0,8)]);
      await giveStarterFiles(tx,id);
      await tx.query('UPDATE invites SET used_by=$1 WHERE digest=$2',[id,hash]);
      return establish(tx,id);
    });
  }

  async function complete(req,url) {
    if (config.dev) throw new HttpError(404,'找不到该入口。');
    const handle = readCookie(req,attemptName);
    if (!validToken(handle)) throw new HttpError(401,'登录请求已过期。');
    const {rows:[attempt]} = await db.query(
      'DELETE FROM login_attempts WHERE digest=$1 AND state=$2 AND expires_at>now() RETURNING *',[digest(handle),url.searchParams.get('state')]);
    if (!attempt) throw new HttpError(401,'登录请求已过期。');
    let binding=null;
    const linkedResult=status=>({url:'/account?google='+status,cookies:[cookie(attemptName,'',0)]});
    if(attempt.bind_session){
      const session=readCookie(req,name);
      if(!validToken(session)||digest(session)!==attempt.bind_session)return linkedResult('expired');
      if(url.searchParams.has('error'))return linkedResult('cancelled');
      binding=attempt.bind_session;
    }
    let tokens;
    try{
      const client=await provider();
      tokens=await oidc.authorizationCodeGrant(client,url,{
        expectedState:attempt.state,expectedNonce:attempt.nonce,pkceCodeVerifier:attempt.verifier
      });
    }catch(error){
      if(binding)return linkedResult('failed');
      throw error;
    }
    const claims = tokens.claims();
    if (!claims?.sub || !claims?.iss) throw new HttpError(401,'登录凭据无效。');
    const subject = JSON.stringify([claims.iss,claims.sub]);
    const sessionCookie = await transaction(db, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1),1)',[subject]);
      let {rows:[profile]} = await tx.query('SELECT id FROM profiles WHERE subject=$1',[subject]);
      if(binding){
        const {rows:[owner]}=await tx.query(`SELECT p.id,p.subject FROM sessions s JOIN profiles p ON p.id=s.user_id
          WHERE s.digest=$1 AND s.expires_at>now() FOR UPDATE OF p`,[binding]);
        if(!owner)return 'expired';
        if(profile && profile.id!==owner.id)return 'conflict';
        if(owner.subject!==subject && !owner.subject.startsWith('password:'))return 'conflict';
        await tx.query('UPDATE profiles SET subject=$2 WHERE id=$1',[owner.id,subject]);
        profile=owner;
      }
      if (!profile) {
        const id = randomUUID();
        let nickname = '玩家 ' + id.slice(0,8);
        try { nickname = displayName(claims.preferred_username || claims.name); } catch { /* use generated nickname */ }
        await tx.query('INSERT INTO profiles(id,subject,nickname,onboarding_pending) VALUES($1,$2,$3,true)',[id,subject,nickname]);
        await giveStarterFiles(tx,id);
        profile = {id};
      }
      if(typeof claims.picture==='string' && /^https:\/\/(?:[a-z0-9-]+\.)*googleusercontent\.com\//i.test(claims.picture) && claims.picture.length<=2048)
        await tx.query('UPDATE profiles SET avatar_url=$2 WHERE id=$1',[profile.id,claims.picture]);
      return binding?'linked':establish(tx,profile.id);
    });
    return binding?linkedResult(sessionCookie):{url:'/',cookies:[sessionCookie,cookie(attemptName,'',0)]};
  }

  async function devLogin(choice) {
    if (!config.dev || !['a','b','c'].includes(choice)) throw new HttpError(404,'找不到该入口。');
    return transaction(db, async client => {
      const inserted=await client.query('INSERT INTO profiles(id,subject,nickname,onboarding_pending) VALUES($1,$2,$3,true) ON CONFLICT(subject) DO NOTHING RETURNING id',
        [randomUUID(),'local-test-'+choice,'测试玩家 '+choice.toUpperCase()]);
      if(inserted.rowCount)await giveStarterFiles(client,inserted.rows[0].id);
      const {rows:[user]} = await client.query('SELECT id FROM profiles WHERE subject=$1',['local-test-'+choice]);
      return establish(client,user.id);
    });
  }

  async function logout(req) {
    const value = readCookie(req,name);
    if (validToken(value)) await db.query('DELETE FROM sessions WHERE digest=$1',[digest(value)]);
    return cookie(name,'',0);
  }
  return {identify,start,complete,inviteLogin,devLogin,logout,passwords:passwordLogins(db,establish)};
}
