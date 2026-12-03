import {issuePersonalKey} from './personal-key-fixture.mjs';
import {createServer} from 'node:https';
import {generateKeyPairSync,sign,createHash,randomBytes,randomUUID} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function testOidc({dir,databaseUrl,postgres,port}) {
  const cert=join(dir,'issuer.pem'),key=join(dir,'issuer-key.pem');
  await promisify(execFile)('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
    '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert]);
  const rsa=generateKeyPairSync('rsa',{modulusLength:2048});
  const codes=new Map();
  const clientId='sandbox-client';
  let issuer,web;
  const provider=createServer({cert:await readFile(cert),key:await readFile(key)},async(req,res)=>{
    const send=(value,status=200)=>{
      res.writeHead(status,{'Content-Type':'application/json'});
      res.end(JSON.stringify(value));
    };
    if (req.url==='/.well-known/openid-configuration') return send({
      issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',jwks_uri:issuer+'/jwks',
      response_types_supported:['code'],grant_types_supported:['authorization_code'],subject_types_supported:['public'],
      id_token_signing_alg_values_supported:['RS256'],token_endpoint_auth_methods_supported:['client_secret_post','client_secret_basic'],
      code_challenge_methods_supported:['S256']
    });
    if (req.url==='/jwks') return send({keys:[{...rsa.publicKey.export({format:'jwk'}),kid:'arena-test',alg:'RS256',use:'sig'}]});
    if (req.url==='/token' && req.method==='POST') {
      let body='';
      for await(const part of req) body+=part;
      const params=new URLSearchParams(body);
      const fixture=codes.get(params.get('code'));
      const proof=createHash('sha256').update(params.get('code_verifier')||'').digest('base64url');
      if(!fixture || fixture.challenge!==proof || params.get('redirect_uri')!=='https://arena.example/api/auth/callback') {
        return send({error:'invalid_grant'},400);
      }
      codes.delete(params.get('code'));
      const now=Math.floor(Date.now()/1000);
      const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
      const data=encode({alg:'RS256',kid:'arena-test'})+'.'+encode({
        iss:issuer,aud:clientId,sub:fixture.subject,iat:now,exp:now+60,nonce:fixture.nonce,preferred_username:'OIDC 玩家'
      });
      return send({access_token:'test-access-token',token_type:'Bearer',expires_in:60,
        id_token:data+'.'+sign('RSA-SHA256',Buffer.from(data),rsa.privateKey).toString('base64url')});
    }
    send({error:'not_found'},404);
  });
  const base='http://127.0.0.1:'+port;
  const origin='https://arena.example';
  try {
    provider.listen(0,'127.0.0.1');
    await once(provider,'listening');
    issuer='https://127.0.0.1:'+provider.address().port;
    web=spawn(process.execPath,['src/server.mjs'],{env:{...process.env,ARENA_DEV:'0',NODE_ENV:'production',TRUST_PROXY:'1',
      HOST:'127.0.0.1',PORT:String(port),PUBLIC_ORIGIN:origin,DATABASE_URL:databaseUrl,
      NODE_EXTRA_CA_CERTS:cert,OIDC_ISSUER:issuer,OIDC_CLIENT_ID:clientId,OIDC_CLIENT_SECRET:'fixture-secret',
      AI_KEY_SECRET:randomBytes(32).toString('base64url')},stdio:'ignore'});
    let ready=false;
    for(let i=0;i<60;i++){
      try {ready=(await fetch(base+'/health')).ok;} catch { /* wait for sandbox listener */ }
      if(ready)break;
      await delay(80);
    }
    assert.ok(ready);
    // Keep this production proxy client separate from the development browser fixture's rate limit.
    const post=(path,body,cookie)=>fetch(base+path,{method:'POST',redirect:'manual',body:JSON.stringify(body),
      headers:{Origin:origin,'X-Real-IP':'192.0.2.13','Content-Type':'application/json',...(cookie?{cookie}:{})}});
    assert.equal((await post('/api/dev-session',{choice:'a'})).status,404);
    function authorize(url,subject) {
      const auth=new URL(url);
      assert.equal(auth.origin,issuer);
      assert.equal(auth.pathname,'/authorize');
      assert.equal(auth.searchParams.get('redirect_uri'),origin+'/api/auth/callback');
      assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
      const code=randomBytes(24).toString('base64url');
      codes.set(code,{subject,challenge:auth.searchParams.get('code_challenge'),nonce:auth.searchParams.get('nonce')});
      return origin+'/api/auth/callback?'+new URLSearchParams({code,state:auth.searchParams.get('state')});
    }
    async function google(subject,tryBadState=false) {
      const start=await post('/api/auth/start',{});
      assert.equal(start.status,200);
      const callbackUrl=new URL(authorize((await start.json()).url,subject));
      const cookie=start.headers.get('set-cookie');
      assert.match(cookie,/HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
      const callback=url=>fetch(base+url.pathname+url.search,{
        redirect:'manual',headers:{cookie:cookie.split(';')[0]}
      });
      if(tryBadState) {
        const invalid=new URL(callbackUrl);
        invalid.searchParams.set('state','invalid');
        const bad=await callback(invalid);
        assert.equal(bad.headers.get('location'),'/?login=failed');
        assert.ok(!bad.headers.getSetCookie().some(value=>value.startsWith('__Host-arena=')));
      }
      const result=await callback(callbackUrl);
      assert.equal(result.headers.get('location'),'/');
      return sessionCookie(result);
    }
    function sessionCookie(result) {
      const session=result.headers.getSetCookie().find(value=>value.startsWith('__Host-arena='));
      assert.match(session,/HttpOnly; SameSite=Lax; Max-Age=43200; Secure/);
      return session.split(';')[0];
    }
    async function account(cookie) {
      const response=await fetch(base+'/api/me',{headers:{cookie}});
      assert.equal(response.status,200);
      return (await response.json()).user;
    }
    async function invite({expired=false,usedBy=null}={}) {
      const value=randomBytes(32).toString('base64url');
      const expires=new Date(Date.now()+(expired?-3600000:3600000));
      await postgres.query('INSERT INTO invites(digest,expires_at,used_by) VALUES($1,$2,$3)',
        [createHash('sha256').update(value).digest('hex'),expires,usedBy]);
      return value;
    }

    async function verifyStarterFiles(cookie){
      const read=async path=>(await fetch(base+path,{headers:{cookie}})).json();
      const {files}=await read('/api/collection/files');
      assert.deepEqual(files.map(f=>f.style).sort(),['均衡型','进攻型','防守型'].sort());
      assert.equal(new Set(files.map(f=>f.digest)).size,3);
      assert.ok(files.every(f=>f.compatible&&f.description.length>8));
      const {id:tank}=await (await post('/api/collection/tanks',{name:'入门试车'+(await account(cookie)).id.slice(0,8)},cookie)).json();
      for(const file of files){
        const bound=await fetch(base+'/api/collection/tanks/'+tank,{method:'PATCH',headers:{Origin:origin,'Content-Type':'application/json',cookie},body:JSON.stringify({fileId:file.id})});
        assert.equal(bound.status,200);
        const {versionId:version}=await bound.json();
        const result=await post('/api/practice/batches',{tank,version,requestId:randomUUID()},cookie);
        assert.equal(result.status,200);
        const batch=await result.json();
        assert.equal(batch.strategy_id,version);assert.equal(batch.replay.rounds.length,10);
      }
      const removed=await fetch(base+'/api/collection/files/'+files[0].id,{method:'DELETE',headers:{Origin:origin,cookie}});
      assert.equal(removed.status,200);
      return files.filter(f=>f.id!==files[0].id).map(f=>f.id).sort();
    }
    const googleCookie=await google('first',true);
    const newGoogle=await account(googleCookie);
    await verifyStarterFiles(googleCookie);
    assert.equal(newGoogle.nickname,'OIDC 玩家');
    const legacyId=randomUUID(),tankId=randomUUID();
    await postgres.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',
      [legacyId,JSON.stringify([issuer,'legacy']),'老玩家']);
    await postgres.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,$3)',[tankId,legacyId,'旧坦克']);
    const oldInvite=await invite({usedBy:legacyId});
    const existing=await google('legacy');
    assert.deepEqual(await account(existing),{id:legacyId,nickname:'老玩家',avatar_url:null,colors:null});
    const garage=await fetch(base+'/api/tanks',{headers:{cookie:existing}});
    assert.equal((await garage.json()).tanks[0].id,tankId);
    const issue=cookie=>issuePersonalKey((path,body)=>post(path,body,cookie));
    const keyStatus=cookie=>fetch(base+'/api/personal-keys',{headers:{cookie}}).then(response=>response.json());
    const training=token=>fetch(base+'/api/v1/training/matches',{headers:{Authorization:'Bearer '+token}});
    const {token:googleTool}=await issue(existing);
    assert.equal((await keyStatus(existing)).expiresAt,null);
    assert.equal((await keyStatus(existing)).keys[0].first_used_at,null);
    assert.ok((await training(googleTool)).ok);
    const firstUse=(await keyStatus(existing)).keys[0].first_used_at;
    assert.ok(Number.isFinite(Date.parse(firstUse)));
    assert.ok((await training(googleTool)).ok);
    assert.equal((await keyStatus(existing)).keys[0].first_used_at,firstUse);

    {
      const newPair=async()=>{
        const response=await post('/api/ai-connections/pair',{task:'simulate'},existing);
        assert.equal(response.status,201);
        return (await response.json()).code;
      };
      const toolPost=(path,body)=>fetch(base+path,{method:'POST',
        headers:{'Content-Type':'application/json','X-Real-IP':'192.0.2.16'},body:JSON.stringify(body)});
      const requestPath='/api/v1/ai-connections',claimSecret=randomBytes(32).toString('base64url');
      const pairing=await newPair();
      const ask={code:pairing,claimSecret,name:'模拟测试工具',scopes:['strategy_read','simulate']};
      const filesPath='/api/v1/account/collection/files';
      const withBearer=(token,options={})=>fetch(base+filesPath,{
        ...options,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}
      });
      assert.equal((await withBearer(pairing)).status,401);
      assert.equal((await toolPost(requestPath,{...ask,scopes:['strategies']})).status,403);
      const requests=await Promise.all([toolPost(requestPath,ask),toolPost(requestPath,ask)]);
      assert.ok(requests.every(res=>res.status===202));
      const [first,second]=await Promise.all(requests.map(res=>res.json()));
      assert.deepEqual(first,second);
      const connectionPath='/api/ai-connections/'+first.id,claimPath=requestPath+'/'+first.id+'/claim';
      assert.equal((await toolPost(requestPath,{...ask,claimSecret:randomBytes(32).toString('base64url')})).status,409);
      assert.deepEqual(await (await toolPost(claimPath,{claimSecret})).json(),{status:'pending'});
      assert.equal((await toolPost(claimPath,{claimSecret:randomBytes(32).toString('base64url')})).status,401);
      assert.equal((await post(connectionPath,{},await google('different-tool-owner'))).status,404);
      assert.equal((await post(connectionPath,{},existing)).status,200);
      const {token:connectedToken}=await (await toolPost(claimPath,{claimSecret})).json();
      assert.equal((await (await toolPost(claimPath,{claimSecret})).json()).token,connectedToken);
      assert.equal((await withBearer(connectedToken)).status,200);
      assert.equal((await withBearer(connectedToken,{method:'POST',body:'{}'})).status,403);
      const ranked=await fetch(base+'/api/v1/account/challenges',{method:'POST',
        headers:{Authorization:'Bearer '+connectedToken,'Content-Type':'application/json'},body:'{}'});
      assert.equal(ranked.status,403);
      const removed=await fetch(base+connectionPath,{method:'DELETE',headers:{Origin:origin,cookie:existing}});
      assert.equal(removed.status,200);
      assert.equal((await withBearer(connectedToken)).status,401);
      assert.equal((await toolPost(claimPath,{claimSecret})).status,401);
      const expired=await newPair();
      await postgres.query("UPDATE ai_connections SET expires_at=clock_timestamp()-interval '1 second' WHERE pair_digest=$1",
        [createHash('sha256').update(expired).digest('hex')]);
      assert.equal((await toolPost(requestPath,{...ask,code:expired})).status,401);
    }

    const credentials={username:'arena-pilot',password:'initial-password'};
    const postAccount=(path,body,cookie)=>fetch(base+path,{method:'POST',redirect:'manual',body:JSON.stringify(body),
      headers:{Origin:origin,'X-Real-IP':'192.0.2.55','Content-Type':'application/json',...(cookie?{cookie}:{})}});
    const registered=sessionCookie(await postAccount('/api/auth/register',credentials));
    const pilot=await account(registered);
    assert.equal(pilot.nickname,'arena-pi');
    const rename=await fetch(base+'/api/account/nickname',{method:'PATCH',headers:{Origin:origin,Cookie:registered,'Content-Type':'application/json'},body:JSON.stringify({nickname:'王牌'})});
    assert.equal(rename.status,200);
    const pilotTank=randomUUID();
    await postgres.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,$3)',[pilotTank,pilot.id,'注册坦克']);
    async function linkGoogle(subject,expected,override=registered,cancel=false){
      const start=await postAccount('/api/account/google',{},registered);
      assert.equal(start.status,200);
      const url=new URL(authorize((await start.json()).url,subject));
      if(cancel){url.searchParams.delete('code');url.searchParams.set('error','access_denied');}
      const callback=await fetch(base+url.pathname+url.search,{redirect:'manual',
        headers:{cookie:override+'; '+start.headers.get('set-cookie').split(';')[0]}});
      assert.equal(callback.headers.get('location'),'/account?google='+expected);
    }
    await linkGoogle('legacy','conflict');
    await linkGoogle('free','expired',existing);
    await linkGoogle('free','cancelled',registered,true);
    await linkGoogle('pilot-google','linked');
    const googlePilot=await google('pilot-google');
    assert.equal((await account(googlePilot)).id,pilot.id);
    assert.equal((await account(googlePilot)).nickname,'王牌');
    assert.equal((await (await fetch(base+'/api/tanks',{headers:{cookie:googlePilot}})).json()).tanks[0].id,pilotTank);
    assert.equal((await postAccount('/api/account/password',credentials,existing)).status,409);
    const otherCred={username:'other-player',password:'starting-password'};
    assert.equal((await postAccount('/api/account/password',otherCred,existing)).status,200);
    const viaPassword=sessionCookie(await postAccount('/api/auth/password',otherCred));
    assert.equal((await account(viaPassword)).id,legacyId);
    assert.equal((await account(viaPassword)).nickname,'老玩家');
    const change=(currentPassword)=>postAccount('/api/account/change-password',{currentPassword,password:'updated-password'},viaPassword);
    assert.equal((await change('wrong-password')).status,403);
    assert.equal((await change(otherCred.password)).status,200);
    assert.equal((await postAccount('/api/auth/password',otherCred)).status,401);
    assert.equal((await account(sessionCookie(await postAccount('/api/auth/password',{...otherCred,password:'updated-password'})))).id,legacyId);
    assert.equal((await account(await google('legacy'))).id,legacyId);
    if(process.env.ARENA_BROWSER_TEST==='1') {
      const {testLoginBrowser}=await import('./login-browser.mjs');
      await testLoginBrowser({base,origin,invite:await invite(),authorize:url=>authorize(url,'browser-google')});
    }
    await postgres.query('DELETE FROM limits WHERE bucket=$1',['auth:'+createHash('sha256').update('192.0.2.13').digest('hex')]);
    await new Promise(resolve=>provider.close(resolve));
    const direct=value=>post('/api/auth/invite',{invite:value});
    async function denied(value) {
      const result=await direct(value);
      assert.equal(result.status,403);
      assert.ok((await result.json()).error);
      assert.equal(result.headers.getSetCookie().length,0);
    }
    async function enter(value) {
      const result=await direct(value);
      assert.equal(result.status,200);
      return sessionCookie(result);
    }
    await denied(randomBytes(32).toString('base64url'));
    await denied(await invite({expired:true}));
    await denied(oldInvite);
    const hash=value=>createHash('sha256').update(value).digest('hex');
    await postgres.query("UPDATE invites SET expires_at=now()-interval '1 second' WHERE digest=$1",[hash(oldInvite)]);
    assert.equal((await training(googleTool)).status,200);

    const minted=await promisify(execFile)(process.execPath,['src/invite.mjs'],{
      env:{...process.env,DATABASE_URL:postgres.options.connectionString}});
    const valid=minted.stdout.trim();
    const inviteHash=hash(valid);
    const expiry=async()=>(await postgres.query('SELECT expires_at FROM invites WHERE digest=$1',[inviteHash])).rows[0].expires_at;
    const validUntil=await expiry();
    assert.ok(Math.abs(validUntil.getTime()-Date.now()-7*86400000)<60000);
    const [first,second]=await Promise.all([enter(valid),enter(valid)]);
    assert.notEqual(first,second);
    const invited=await account(first);
    const survivingFiles=await verifyStarterFiles(first);
    assert.ok(invited.id && invited.nickname);
    assert.notEqual(invited.id,newGoogle.id);
    assert.notEqual(invited.id,legacyId);
    assert.deepEqual(await account(second),invited);
    assert.deepEqual(await expiry(),validUntil);
    assert.notEqual((await account(await enter(await invite()))).id,invited.id);
    const original=await issue(first);
    assert.equal(Date.parse((await keyStatus(first)).expiresAt),validUntil.getTime());

    assert.equal((await post('/api/auth/logout',{},first)).status,200);
    assert.equal(await account(first),null);
    const relogged=await enter(valid);
    assert.deepEqual(await account(relogged),invited);
    const afterLogin=await (await fetch(base+'/api/collection/files',{headers:{cookie:relogged}})).json();
    assert.deepEqual(afterLogin.files.map(f=>f.id).sort(),survivingFiles);
    assert.ok((await (await post('/api/personal-keys/'+original.id+'/copy',{},relogged)).json()).token===original.token);
    await postgres.query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE digest=$1",[hash(second.split('=')[1])]);
    assert.equal(await account(second),null);
    // A code near expiry still issues its normal independent session.
    await postgres.query("UPDATE invites SET expires_at=now()+interval '3 seconds' WHERE digest=$1",[inviteHash]);
    const nearExpiry=await expiry();
    const lastSession=await enter(valid);
    assert.deepEqual(await expiry(),nearExpiry);
    const {rows:[stored]}=await postgres.query(
      'SELECT extract(epoch FROM expires_at-now())::integer AS seconds FROM sessions WHERE digest=$1',
      [hash(lastSession.split('=')[1])]);
    assert.ok(Math.abs(stored.seconds-43200)<60);
    const invitedTool=original.token;
    assert.equal(Date.parse((await keyStatus(lastSession)).expiresAt),nearExpiry.getTime());
    assert.equal((await training(invitedTool)).status,200);
    const upload=()=>fetch(base+'/api/v1/strategy-drafts',{method:'POST',
      headers:{Authorization:'Bearer '+invitedTool,'Content-Type':'application/json'},body:JSON.stringify({source:JSON.stringify(EXAMPLE),modelVersion:'Test v1'})});
    assert.equal((await upload()).status,201);
    await delay(Math.max(0,nearExpiry.getTime()-Date.now()+25));
    await denied(valid);
    assert.deepEqual(await account(lastSession),invited);
    assert.equal((await training(invitedTool)).status,401);
    assert.equal((await upload()).status,401);
    assert.equal((await fetch(base+'/api/history',{headers:{cookie:lastSession}})).status,200);
    assert.equal((await post('/api/personal-keys',{name:'过期'},lastSession)).status,403);
    assert.equal((await post('/api/personal-keys/'+original.id+'/copy',{},lastSession)).status,403);
    assert.equal((await keyStatus(lastSession)).canIssue,false);
    const revoked=await fetch(base+'/api/personal-keys/'+original.id,{method:'DELETE',headers:{Origin:origin,cookie:lastSession}});
    assert.equal(revoked.status,200);
    assert.deepEqual((await keyStatus(lastSession)).keys,[]);
  } finally {
    if (web && web.exitCode===null && web.signalCode===null) {web.kill('SIGTERM');await once(web,'exit');}
    if (provider.listening) await new Promise(resolve=>provider.close(resolve));
  }
}
