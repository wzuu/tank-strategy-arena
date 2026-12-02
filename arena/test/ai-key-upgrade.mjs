import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {config} from '../src/config.mjs';
import {digest} from '../src/validation.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';

const run=promisify(execFile);
const bearer=prefix=>prefix+randomBytes(32).toString('base64url');

export async function testAiKeyUpgrade({postgres,request,origin}) {
  const user=randomUUID();
  await postgres.query("INSERT INTO profiles(id,subject,nickname,tool_mode) VALUES($1,$2,'密钥迁移',false)",[user,'key-upgrade-'+user]);
  async function session() {
    const cookie=bearer('');
    await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(cookie),user]);
    return 'arena_session='+cookie;
  }
  const cookie=await session(),secondSession=await session();
  const oldReader=bearer('tsa_hist_'),oldWriter=bearer('tsa_upload_');
  await postgres.query('INSERT INTO history_api_keys(user_id,digest) VALUES($1,$2)',[user,digest(oldReader)]);
  await postgres.query('INSERT INTO strategy_upload_keys(user_id,digest) VALUES($1,$2)',[user,digest(oldWriter)]);
  const manage=(action,login=cookie)=>request('/api/ai-key'+(action?'/'+action:''),{
    cookie:login,...(action?{method:'POST',body:{}}:{})
  });
  const read=token=>fetch(origin+'/api/v1/training/matches',{headers:{Authorization:'Bearer '+token}});
  const upload=token=>fetch(origin+'/api/v1/strategy-drafts',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({source:JSON.stringify(EXAMPLE)})
  });
  const revoke=()=>request('/api/ai-key',{cookie,method:'DELETE'});
  const status=async()=>(await manage('')).json();
  async function tokenFrom(response) {
    assert.equal(response.status,200);
    assert.match(response.headers.get('cache-control'),/no-store/);
    return (await response.json()).token;
  }
  assert.deepEqual(await status(),{key:null,canIssue:true,accessExpiresAt:null,hasLegacy:true});
  for (const path of ['/api/history-key','/api/upload-key']) {
    assert.equal((await request(path,{cookie,method:'POST',body:{}})).status,410);
  }
  assert.equal((await request('/api/ai-key/prepare',{method:'POST',body:{}})).status,401);
  assert.equal((await request('/api/ai-key/prepare',{cookie,method:'POST',body:{},source:'https://invalid.example'})).status,403);

  const prepared=await Promise.all([cookie,secondSession,cookie,secondSession].map(login=>manage('prepare',login).then(tokenFrom)));
  const token=prepared[0];
  assert.equal((await read(token)).status,401);
  // Simulate the same master being in circulation before the migration.
  await postgres.query('UPDATE ai_api_keys SET legacy_business=true WHERE user_id=$1',[user]);
  assert.equal(new Set(prepared).size,1);
  assert.match(token,/^tsa_ai_[a-zA-Z0-9_-]{43}$/);
  assert.equal((await status()).hasLegacy,true);
  assert.ok(!JSON.stringify(await status()).includes(token));
  const {rows:[saved]}=await postgres.query('SELECT * FROM ai_api_keys WHERE user_id=$1',[user]);
  assert.equal(saved.digest,digest(token));
  assert.equal(saved.nonce.length,32);
  assert.ok(!JSON.stringify(saved).includes(token));
  assert.equal((await read(oldReader)).status,200);
  assert.equal((await upload(oldReader)).status,401);
  assert.equal((await upload(oldWriter)).status,201);
  assert.equal((await read(oldWriter)).status,401);
  assert.equal((await read(token)).status,200);
  assert.equal((await upload(token)).status,201);

  // A fresh web process with the backed-up master secret must recover the same token.
  // With another secret it must reject the token and leave the original credential intact.
  const childEnv={
    ...process.env,ARENA_DEV:'0',NODE_ENV:'production',PUBLIC_ORIGIN:'https://arena.example',
    OIDC_ISSUER:'https://identity.example',OIDC_CLIENT_ID:'test',OIDC_CLIENT_SECRET:'fixture',
    TEST_AI_USER:user,TEST_AI_TOKEN:token,AI_KEY_SECRET:config.aiKeySecret.toString('base64url')
  };
  const script=`
    import assert from 'node:assert/strict';
    import {pool} from ${JSON.stringify(new URL('../src/db.mjs',import.meta.url).href)};
    import {manageAiKey,identifyKey} from ${JSON.stringify(new URL('../src/history-key.mjs',import.meta.url).href)};
    try {
      const user=process.env.TEST_AI_USER, token=process.env.TEST_AI_TOKEN;
      const identifying=await identifyKey(pool,'Bearer '+token);
      const preparing=manageAiKey(pool,user,'prepare');
      if (process.env.TEST_WRONG_SECRET==='1') {
        assert.equal(identifying,null);
        await assert.rejects(preparing,{status:503});
      } else {
        assert.equal(identifying,user);
        assert.ok((await preparing).token===token);
      }
    } finally {await pool.end();}
  `;
  const args=['--input-type=module','-e',script];
  await run(process.execPath,args,{env:childEnv});
  await run(process.execPath,args,{env:{...childEnv,TEST_WRONG_SECRET:'1',AI_KEY_SECRET:bearer('')}});
  await assert.rejects(run(process.execPath,['--input-type=module','-e',
    'import '+JSON.stringify(new URL('../src/config.mjs',import.meta.url).href)],{
    env:{...childEnv,AI_KEY_SECRET:'invalid'}
  }),error=>error.stderr.includes('AI_KEY_SECRET') && !error.stderr.includes(token));
  assert.equal(await tokenFrom(await manage('prepare')),token);

  const [rotated,overlap]=await Promise.all([manage('rotate').then(tokenFrom),manage('prepare').then(tokenFrom)]);
  assert.notEqual(rotated,token);
  assert.ok(overlap===token || overlap===rotated);
  assert.equal(await tokenFrom(await manage('prepare',secondSession)),rotated);
  assert.equal((await status()).hasLegacy,false);
  assert.equal((await read(oldReader)).status,401);
  assert.equal((await upload(oldWriter)).status,401);
  assert.equal((await read(token)).status,401);
  assert.equal((await upload(token)).status,401);
  const [removed,copied]=await Promise.all([revoke(),manage('prepare').then(tokenFrom)]);
  assert.equal(removed.status,200);
  assert.equal((await read(rotated)).status,401);
  assert.equal((await upload(rotated)).status,401);
  const remaining=(await status()).key;
  if (remaining) {
    assert.notEqual(copied,rotated);
    assert.equal((await read(copied)).status,401);
  } else {
    assert.equal(copied,rotated);
  }
  assert.equal((await revoke()).status,200);

  // A legacy-only account can revoke both scopes without preparing a unified key first.
  await postgres.query('INSERT INTO history_api_keys(user_id,digest) VALUES($1,$2)',[user,digest(oldReader)]);
  await postgres.query('INSERT INTO strategy_upload_keys(user_id,digest) VALUES($1,$2)',[user,digest(oldWriter)]);
  assert.equal((await revoke()).status,200);
  assert.deepEqual(await status(),{key:null,canIssue:true,accessExpiresAt:null,hasLegacy:false});
  assert.equal((await read(oldReader)).status,401);
  assert.equal((await upload(oldWriter)).status,401);
}
