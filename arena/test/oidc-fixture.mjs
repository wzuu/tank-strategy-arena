import {createServer} from 'node:https';
import {generateKeyPairSync,sign,createHash,randomBytes} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';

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
    web=spawn(process.execPath,['src/server.mjs'],{env:{...process.env,ARENA_DEV:'0',NODE_ENV:'production',
      HOST:'127.0.0.1',PORT:String(port),PUBLIC_ORIGIN:origin,DATABASE_URL:databaseUrl,
      NODE_EXTRA_CA_CERTS:cert,OIDC_ISSUER:issuer,OIDC_CLIENT_ID:clientId,OIDC_CLIENT_SECRET:'fixture-secret'},stdio:'ignore'});
    let ready=false;
    for(let i=0;i<60;i++){
      try {ready=(await fetch(base+'/health')).ok;} catch { /* wait for sandbox listener */ }
      if(ready)break;
      await delay(80);
    }
    assert.ok(ready);
    assert.equal((await fetch(base+'/api/dev-session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{"choice":"a"}'})).status,404);
    const invite=randomBytes(32).toString('base64url');
    await postgres.query("INSERT INTO invites(digest,expires_at) VALUES($1,now()+interval '1 hour')",
      [createHash('sha256').update(invite).digest('hex')]);
    async function login(subject,codeInvite,tryBadState=false) {
      const start=await fetch(base+'/api/auth/start',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
        body:JSON.stringify({invite:codeInvite})});
      assert.equal(start.status,200);
      const auth=new URL((await start.json()).url);
      const cookie=start.headers.get('set-cookie');
      assert.match(cookie,/HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
      assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
      const code=randomBytes(24).toString('base64url');
      codes.set(code,{subject,challenge:auth.searchParams.get('code_challenge'),nonce:auth.searchParams.get('nonce')});
      const callback=state=>fetch(base+'/api/auth/callback?'+new URLSearchParams({code,state}),{
        redirect:'manual',headers:{cookie:cookie.split(';')[0]}
      });
      if(tryBadState) assert.equal((await callback('invalid')).headers.get('location'),'/?login=failed');
      return callback(auth.searchParams.get('state'));
    }
    const good=await login('first',invite,true);
    assert.equal(good.headers.get('location'),'/');
    const session=good.headers.getSetCookie().find(value=>value.startsWith('__Host-arena='));
    assert.match(session,/HttpOnly; SameSite=Lax; Max-Age=43200; Secure/);
    const account=await fetch(base+'/api/me',{headers:{cookie:session.split(';')[0]}});
    assert.equal((await account.json()).user.nickname,'OIDC 玩家');
    assert.equal((await login('second',invite)).headers.get('location'),'/?login=invite');
    assert.equal((await login('first','')).headers.get('location'),'/');
  } finally {
    if (web && web.exitCode===null && web.signalCode===null) {web.kill('SIGTERM');await once(web,'exit');}
    if (provider.listening) await new Promise(resolve=>provider.close(resolve));
  }
}
