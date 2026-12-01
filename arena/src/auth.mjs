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
      'SELECT p.id,p.nickname FROM sessions s JOIN profiles p ON p.id=s.user_id WHERE s.digest=$1 AND s.expires_at>now()',
      [digest(value)]);
    return account ?? null;
  }

  async function start(invite) {
    if (config.dev) throw new HttpError(404,'找不到该入口。');
    if (invite && !validToken(invite)) throw new HttpError(422,'邀请码格式错误。');
    const client = await provider();
    const [handle,state,nonce,verifier] = [token(),oidc.randomState(),oidc.randomNonce(),oidc.randomPKCECodeVerifier()];
    await db.query(`INSERT INTO login_attempts VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')`,
      [digest(handle),state,nonce,verifier,invite ? digest(invite) : null]);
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

  async function complete(req,url) {
    if (config.dev) throw new HttpError(404,'找不到该入口。');
    const handle = readCookie(req,attemptName);
    if (!validToken(handle)) throw new HttpError(401,'登录请求已过期。');
    const {rows:[attempt]} = await db.query(
      'DELETE FROM login_attempts WHERE digest=$1 AND state=$2 AND expires_at>now() RETURNING *',[digest(handle),url.searchParams.get('state')]);
    if (!attempt) throw new HttpError(401,'登录请求已过期。');
    const client = await provider();
    const tokens = await oidc.authorizationCodeGrant(client,url,{
      expectedState:attempt.state,expectedNonce:attempt.nonce,pkceCodeVerifier:attempt.verifier
    });
    const claims = tokens.claims();
    if (!claims?.sub || !claims?.iss) throw new HttpError(401,'登录凭据无效。');
    const subject = JSON.stringify([claims.iss,claims.sub]);
    const sessionCookie = await transaction(db, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1),1)',[subject]);
      let {rows:[profile]} = await tx.query('SELECT id FROM profiles WHERE subject=$1',[subject]);
      if (!profile) {
        const {rowCount} = await tx.query('SELECT 1 FROM invites WHERE digest=$1 AND expires_at>now() AND used_by IS NULL FOR UPDATE',
          [attempt.invite_digest]);
        if (!rowCount) throw new HttpError(403,'新账号需要有效邀请码。');
        const id = randomUUID();
        let nickname = '玩家 ' + id.slice(0,8);
        try { nickname = displayName(claims.preferred_username || claims.name); } catch { /* use generated nickname */ }
        await tx.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[id,subject,nickname]);
        await tx.query('UPDATE invites SET used_by=$1 WHERE digest=$2',[id,attempt.invite_digest]);
        profile = {id};
      }
      return establish(tx,profile.id);
    });
    return [sessionCookie,cookie(attemptName,'',0)];
  }

  async function devLogin(choice) {
    if (!config.dev || !['a','b','c'].includes(choice)) throw new HttpError(404,'找不到该入口。');
    return transaction(db, async client => {
      await client.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3) ON CONFLICT(subject) DO NOTHING',
        [randomUUID(),'local-test-'+choice,'测试玩家 '+choice.toUpperCase()]);
      const {rows:[user]} = await client.query('SELECT id FROM profiles WHERE subject=$1',['local-test-'+choice]);
      return establish(client,user.id);
    });
  }

  async function logout(req) {
    const value = readCookie(req,name);
    if (validToken(value)) await db.query('DELETE FROM sessions WHERE digest=$1',[digest(value)]);
    return cookie(name,'',0);
  }
  return {identify,start,complete,devLogin,logout};
}
