import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import {EXAMPLE} from '../src/strategy-spec.mjs';

async function availablePort() {
  const instance=createServer();
  instance.listen(0,'127.0.0.1');
  await once(instance,'listening');
  const port=instance.address().port;
  await new Promise(resolve=>instance.close(resolve));
  return port;
}

test('PostgreSQL permissions and online match workflow', {timeout:120_000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tank-arena-'));
  const port=await availablePort();
  const httpPort=await availablePort();
  const origin='http://127.0.0.1:'+httpPort;
  const password=randomBytes(18).toString('hex');
  const pgUrl=(role,database='postgres')=>`postgres://${role}:${password}@127.0.0.1:${port}/${database}`;
  const pgServer=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:false,
    postgresFlags:['-h','127.0.0.1'],onLog:()=>{},onError:()=>{}});
  let postgres,worker,http,apiPool,workerPool,workerOutput='';
  try {
    await pgServer.initialise();
    await pgServer.start();
    postgres=new pg.Pool({connectionString:pgUrl('postgres')});
    process.env.ARENA_DEV='1';
    process.env.PUBLIC_ORIGIN=origin;
    process.env.DATABASE_URL=pgUrl('arena_api_test');
    const {migrate}=await import('../src/migrate.mjs');
    await migrate(postgres);
    await migrate(postgres);
    for(const role of ['api','worker']) {
      await postgres.query(`CREATE ROLE arena_${role} NOLOGIN; CREATE ROLE arena_${role}_test LOGIN PASSWORD '${password}' IN ROLE arena_${role}`);
    }
    await postgres.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
    ({server:http}=await import('../src/server.mjs'));
    ({pool:apiPool}=await import('../src/db.mjs'));
    workerPool=new pg.Pool({connectionString:pgUrl('arena_worker_test')});
    http.listen(httpPort,'127.0.0.1');
    await once(http,'listening');
    worker=spawn(process.execPath,['src/worker.mjs'],{env:{...process.env,DATABASE_URL:pgUrl('arena_worker_test')},stdio:['ignore','pipe','pipe']});
    worker.stdout.on('data',data=>{workerOutput+=data;});
    worker.stderr.on('data',data=>{workerOutput+=data;});
    async function request(path,{method='GET',body,cookie,source=origin}={}) {
      return fetch(origin+path,{method,headers:{...(cookie?{cookie}:{}),...(method==='GET'?{}:{Origin:source}),
        ...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    }
    async function login(choice) {
      const result=await request('/api/dev-session',{method:'POST',body:{choice}});
      assert.equal(result.status,200);
      const cookie=result.headers.get('set-cookie');
      assert.match(cookie,/HttpOnly; SameSite=Lax/);
      return cookie.split(';')[0];
    }
    const a=await login('a'),b=await login('b'),c=await login('c');
    assert.equal((await request('/api/history')).status,401);
    assert.equal((await request('/api/auth/start',{method:'POST',source:'https://other.invalid',body:{}})).status,403);
    const rule=await (await request('/api/rules')).json();
    assert.ok(rule.prompt.includes(rule.version));
    assert.ok((await request('/')).headers.get('content-security-policy').includes("script-src 'self'"));
    assert.equal((await request('/tank-ai-2.js',{cookie:a})).status,404);
    async function createTank(cookie,name) {
      const response=await request('/api/tanks',{method:'POST',cookie,body:{name}});
      assert.equal(response.status,201);
      return (await response.json()).tank.id;
    }
    const at=await createTank(a,'甲 <script>'),bt=await createTank(b,'乙');
    const strategyPath='/api/tanks/'+at+'/strategies';
    assert.equal((await request(strategyPath,{cookie:b})).status,404);
    assert.equal((await request(strategyPath,{method:'POST',cookie:a,body:{source:'{"script":"console.log(1)"}'}})).status,422);
    assert.equal((await request(strategyPath,{method:'POST',cookie:a,body:{source:' '.repeat(33000)}})).status,413);
    async function addVersion(tank,cookie,strategy=EXAMPLE) {
      const response=await request('/api/tanks/'+tank+'/strategies',{method:'POST',cookie,body:{source:JSON.stringify(strategy)}});
      assert.equal(response.status,201);
      return (await response.json()).version.id;
    }
    const av=await addVersion(at,a),bv=await addVersion(bt,b);
    assert.equal(await addVersion(at,a),av);
    assert.equal((await request('/api/queue',{method:'POST',cookie:c,body:{tank:at,version:av}})).status,404);
    assert.equal((await request('/api/matches/result',{method:'POST',cookie:a,body:{winner:0}})).status,404);

    await postgres.query('UPDATE settings SET ranked_enabled=false');
    assert.equal((await request('/api/queue',{method:'POST',cookie:a,body:{tank:at,version:av}})).status,503);
    await postgres.query('UPDATE settings SET ranked_enabled=true');
    await Promise.all([[a,at,av],[b,bt,bv]].map(async([cookie,tank,version])=>{
      assert.equal((await request('/api/queue',{method:'POST',cookie,body:{tank,version}})).status,202);
    }));
    let match;
    for(let i=0;i<80;i++) {
      const {matches}=await (await request('/api/history',{cookie:a})).json();
      match=matches.find(entry=>entry.status==='completed');
      if(match) break;
      await delay(150);
    }
    assert.ok(match,workerOutput);
    assert.equal(match.rounds.length,3);
    const replay='/api/matches/'+match.id+'/replay';
    assert.equal((await request(replay)).status,401);
    assert.equal((await request(replay,{cookie:c})).status,404);
    const response=await request(replay,{cookie:b});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-encoding'),'gzip');
    assert.equal((await response.json()).rounds.length,3);
    assert.equal((await (await request('/api/leaderboard?by=wins')).json()).rows.length,2);
    assert.equal((await (await request('/api/leaderboard?by=rate')).json()).rows.length,0);
    await assert.rejects(apiPool.query('UPDATE matches SET winner_slot=0'),{code:'42501'});
    await assert.rejects(apiPool.query("UPDATE strategies SET strategy='{}'"),{code:'42501'});
    const {settle}=await import('../src/ranking.mjs');
    const settled=await settle(workerPool,{id:match.id,lease_token:randomUUIDForTest()},{winner:0,summary:[],replay:new Uint8Array()});
    assert.equal(settled,false);
    const {rows:[dbResult]}=await postgres.query('SELECT count(*)::int AS count FROM matches');
    assert.equal(dbResult.count,1);

    if (process.env.ARENA_OIDC_TEST==='1') await t.test('production OIDC, invite and cookie policy',async()=>{
      const {testOidc}=await import('./oidc-fixture.mjs');
      await testOidc({dir,databaseUrl:pgUrl('arena_api_test'),postgres,port:await availablePort()});
    });

    if (process.env.PG_TOOLS) await t.test('database dump and restore',async()=>{
      const exec=promisify(execFile);
      const dump=join(dir,'arena.dump');
      await exec(join(process.env.PG_TOOLS,'pg_dump'),['-Fc','-f',dump,pgUrl('postgres')]);
      await postgres.query('CREATE DATABASE restored');
      await exec(join(process.env.PG_TOOLS,'pg_restore'),['--no-owner','--no-acl','--exit-on-error','-d',pgUrl('postgres','restored'),dump]);
      const restored=new pg.Pool({connectionString:pgUrl('postgres','restored')});
      try {
        const {rows:[snapshot]}=await restored.query("SELECT status,octet_length(replay) AS bytes FROM matches WHERE id=$1",[match.id]);
        assert.equal(snapshot.status,'completed');
        assert.ok(snapshot.bytes>0);
      } finally {await restored.end();}
    });

    if (process.env.ARENA_BROWSER_TEST==='1') await t.test('Chromium desktop and mobile',async()=>{
      const {chromium}=await import('playwright');
      const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
      try {
        const delayed=await browser.newPage();
        let resumeRules;
        const blockedRules=new Promise(resolve=>{resumeRules=resolve;});
        await delayed.route('**/api/rules',async route=>{
          await blockedRules;
          await route.continue();
        });
        try {
          await delayed.goto(origin,{waitUntil:'commit'});
          const sampleResponse=delayed.waitForResponse(r=>new URL(r.url()).pathname==='/api/practice');
          await delayed.getByRole('button',{name:'用示例开战',exact:true}).click();
          const sample=await sampleResponse;
          assert.equal(sample.request().method(),'POST');
          assert.deepEqual(JSON.parse(sample.request().postDataJSON().source),EXAMPLE);
          const {replay:sampleReplay}=await sample.json();
          await delayed.locator('#replayControls').waitFor();
          assert.equal(await delayed.locator('#battleStatus').textContent(),'');
          assert.equal(await delayed.locator('#round option').count(),1);
          const {rows:[leader]}=await (await request('/api/leaderboard?by=wins')).json();
          assert.equal(await delayed.locator('#battleNames strong').nth(1).textContent(),leader.tank_name);
          await delayed.route('**/api/practice',route=>route.fulfill({status:503,json:{error:'练习服务忙，请重试。'}}),{times:1});
          await delayed.locator('#repeatSample').click();
          await delayed.getByText('练习服务忙，请重试。',{exact:true}).waitFor();
          const sampleRound=sampleReplay.rounds[0];
          await delayed.route('**/api/practice',route=>route.fulfill({json:{fallback:true,replay:{
            ...sampleReplay,players:['我的策略','示例对手'],rounds:[{...sampleRound,frames:sampleRound.frames.slice(0,1)}]
          }}}),{times:1});
          await delayed.locator('#repeatSample').click();
          await delayed.getByText('暂无榜首，当前对战示例策略',{exact:true}).waitFor();
          assert.equal(await delayed.locator('#battleNames strong').nth(1).textContent(),'示例对手');
          await delayed.locator('#sessionLink').click();
          await delayed.getByRole('button',{name:'测试账号 A',exact:true}).waitFor();
          await delayed.locator('#close-account').click();
          const response=delayed.waitForResponse(r=>new URL(r.url()).pathname==='/api/rules');
          resumeRules();
          assert.ok((await response).ok());
          assert.equal(await delayed.locator('#replayControls').isVisible(),true);
        } finally {
          resumeRules();
          await delayed.close();
        }
        const page=await browser.newPage({viewport:{width:1280,height:800}});
        const pageErrors=[];
        page.on('pageerror',error=>pageErrors.push(error.message));
        await page.goto(origin);
        await page.locator('#sessionLink').click();
        await page.getByText('测试账号 A',{exact:true}).click();
        await page.getByRole('button',{name:'测试玩家 A',exact:true}).waitFor();
        await page.reload();
        await page.getByRole('button',{name:'测试玩家 A',exact:true}).waitFor();
        await page.locator('#showStrategy').click();
        const editorSource=JSON.stringify({...EXAMPLE,rules:[]},null,2);
        await page.locator('#upload').setInputFiles({name:'strategy.json',mimeType:'application/json',
          buffer:Buffer.from(editorSource)});
        await page.waitForFunction(()=>document.querySelector('#strategyStatus').textContent==='文件已导入。');
        const editorRequest=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/practice');
        await page.getByText('用这份策略练习',{exact:true}).click();
        assert.deepEqual((await editorRequest).postDataJSON(),{source:editorSource});
        await page.locator('#replayControls').waitFor();
        assert.equal(await page.locator('#round option').count(),1);
        await page.locator('#showHistory').click();
        await page.getByRole('button',{name:'回放',exact:true}).click();
        await page.waitForFunction(()=>document.querySelectorAll('#round option').length===3);
        assert.equal(await page.locator('#board script').count(),0);
        await page.locator('#showStrategy').click();
        await page.locator('#strategy').fill('bad json');
        await page.getByText('用这份策略练习',{exact:true}).click();
        assert.equal(await page.locator('#strategy').getAttribute('aria-invalid'),'true');
        await page.keyboard.press('Escape');
        await page.locator('#speed').click();
        assert.equal(await page.locator('#speed span').textContent(),'1.5x');
        await page.screenshot({path:join(tmpdir(),'tank-arena-desktop.png'),fullPage:true});
        assert.deepEqual(pageErrors,[]);
        const second=await browser.newPage();
        await second.goto(origin);
        await second.locator('#sessionLink').click();
        await second.getByText('测试账号 B',{exact:true}).click();
        await second.locator('#showGarage').click();
        await second.locator('#tankName').waitFor();
        await second.locator('#tankName').fill('浏览器对手');
        await second.getByRole('button',{name:'创建坦克',exact:true}).click();
        await second.locator('#close-account').click();
        await second.locator('#showStrategy').click();
        await second.locator('#saveVersion:enabled').waitFor();
        await second.locator('#fillExample').click();
        await second.locator('#saveVersion').click();
        await second.waitForFunction(()=>document.querySelector('#strategyStatus').textContent.includes('已保存策略版本'));
        await second.locator('#close-workbench').click();
        await second.locator('#showGarage').click();
        await second.locator('#queue:enabled').waitFor();
        await page.locator('#showGarage').click();
        await page.locator('#queue:enabled').waitFor();
        await page.locator('#queue').click();
        await second.locator('#queue').click();
        await page.locator('#close-account').click();
        await page.locator('#showHistory').click();
        await page.waitForFunction(()=>[...document.querySelectorAll('#history tr')].filter(row=>row.querySelector('button')).length===2);
        await second.waitForFunction(()=>document.querySelector('#history tr')?.textContent.includes('浏览器对手') &&
          document.querySelector('#history tr button'));
        await second.close();
        const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
        await mobile.goto(origin);
        assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth===window.innerWidth),true);
        assert.equal(await mobile.evaluate(()=>document.querySelector('.side').getBoundingClientRect().top>
          document.querySelector('.arena').getBoundingClientRect().top),true);
        await mobile.locator('#showRules').click();
        await mobile.locator('#rules[open] #prompt').waitFor();
        await mobile.locator('#close-rules').click();
        await mobile.screenshot({path:join(tmpdir(),'tank-arena-mobile.png'),fullPage:true});
      } finally {await browser.close();}
    });
    await t.test('expired lease can be retried without a second settlement',async()=>{
      const stopped=once(worker,'exit');
      worker.kill('SIGTERM');
      await stopped;
      const {matchWaiting,leaseMatch}=await import('../src/ranking.mjs');
      const {runMatch}=await import('../src/run-match.mjs');
      for(const [cookie,tank,version] of [[a,at,av],[b,bt,bv]]) {
        assert.equal((await request('/api/queue',{method:'POST',cookie,body:{tank,version}})).status,202);
      }
      const id=await matchWaiting(workerPool);
      const old=await leaseMatch(workerPool);
      assert.equal(old.id,id);
      await postgres.query("UPDATE matches SET lease_until=now()-interval '1 second' WHERE id=$1",[id]);
      const next=await leaseMatch(workerPool);
      assert.equal(next.id,id);
      assert.equal(next.seed,old.seed);
      assert.equal(next.attempts,2);
      assert.notEqual(next.lease_token,old.lease_token);
      const result=runMatch(next);
      assert.equal(await settle(workerPool,old,result),false);
      assert.equal(await settle(workerPool,next,result),true);
      assert.equal(await settle(workerPool,next,result),false);
    });
    await t.test('practice follows the current wins leader without publishing strategies or changing ranked results',async()=>{
      const {testPractice}=await import('./practice-fixture.mjs');
      await testPractice({postgres,request,createTank,addVersion,cookies:[a,b]});
    });
  } finally {
    if (worker && worker.exitCode===null && worker.signalCode===null) {worker.kill('SIGTERM');await once(worker,'exit');}
    if (http?.listening) await new Promise(resolve=>http.close(resolve));
    await Promise.all([apiPool?.end(),workerPool?.end(),postgres?.end()]);
    if (postgres) await pgServer.stop();
    await rm(dir,{recursive:true,force:true});
  }
});
function randomUUIDForTest() { return '00000000-0000-4000-8000-000000000001'; }
