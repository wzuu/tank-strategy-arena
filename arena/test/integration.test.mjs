import {chooseRecord} from './record-browser.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {PREVIOUS_DUEL_ENGINE_VERSION} from '../public/generated/release.mjs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
import {stopLocalDatabase} from '../src/stop-local-database.mjs';
import pg from 'pg';
import {navigateTo,signIn} from './arena-navigation-browser.mjs';
import {EXAMPLE,LEGACY_EXAMPLE} from '../src/strategy-spec.mjs';

async function availablePort() {
  const instance=createServer();
  instance.listen(0,'127.0.0.1');
  await once(instance,'listening');
  const port=instance.address().port;
  await new Promise(resolve=>instance.close(resolve));
  return port;
}

test('PostgreSQL permissions and online match workflow', {timeout:process.env.ARENA_BROWSER_TEST==='1'?720_000:360_000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tank-arena-'));
  const httpSocket=createServer().listen(0,'127.0.0.1');
  await once(httpSocket,'listening');
  const port=await availablePort();
  const origin='http://127.0.0.1:'+httpSocket.address().port;
  const password=randomBytes(18).toString('hex');
  const pgUrl=(role,database='postgres')=>`postgres://${role}:${password}@127.0.0.1:${port}/${database}`;
  const pgServer=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:true,
    postgresFlags:['-h','127.0.0.1'],onLog:()=>{},onError:()=>{}});
  let postgres,worker,http,apiPool,workerPool,workerOutput='';
  try {
    await pgServer.initialise();
    await pgServer.start();
    postgres=new pg.Pool({connectionString:pgUrl('postgres')});
    process.env.ARENA_DEV='1';
    process.env.RANKED_MODE='elo';
    process.env.PUBLIC_ORIGIN=origin;
    process.env.DATABASE_URL=pgUrl('arena_api_test');
    const {migrate}=await import('../src/migrate.mjs');
    await migrate(postgres);
    await migrate(postgres);
    await t.test('upgrade preserves legacy matches and clears unpaired entries',async()=>{
      const {testLegacyUpgrade}=await import('./migration-fixture.mjs');
      await testLegacyUpgrade(postgres,pgUrl('postgres','upgrade_test'),migrate);
    });
    for(const role of ['api','worker']) {
      await postgres.query(`CREATE ROLE arena_${role} NOLOGIN; CREATE ROLE arena_${role}_test LOGIN PASSWORD '${password}' IN ROLE arena_${role}`);
    }
    await postgres.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
    await t.test('four Elo system opponents pin published strategies, names and replays',async t=>{
      const {testEloSystemRoster}=await import('./elo-system-roster.mjs');
      await testEloSystemRoster(t,postgres,pgUrl);
    });
    await t.test('three-player matching, rotated rounds, legacy settlement and seasonal limits',async()=>{
      await postgres.query('CREATE DATABASE points_acceptance');
      const env={...process.env,DATABASE_URL:pgUrl('arena_api_test','points_acceptance'),
        TEST_ADMIN_URL:pgUrl('postgres','points_acceptance'),TEST_WORKER_URL:pgUrl('arena_worker_test','points_acceptance')};
      delete env.RANKED_MODE;
      await promisify(execFile)(process.execPath,['test/points-fixture.mjs'],{env});
    });
    ({server:http}=await import('../src/server.mjs'));
    ({pool:apiPool}=await import('../src/db.mjs'));
    workerPool=new pg.Pool({connectionString:pgUrl('arena_worker_test')});
    function startWorker() {
      worker=spawn(process.execPath,['src/worker.mjs'],{env:{...process.env,DATABASE_URL:pgUrl('arena_worker_test')},stdio:['ignore','pipe','pipe']});
      worker.stdout.on('data',data=>{workerOutput+=data;});
      worker.stderr.on('data',data=>{workerOutput+=data;});
    }
    http.listen(httpSocket);
    await once(http,'listening');
    async function request(path,{method='GET',body,cookie,source=origin,headers={}}={}) {
      return fetch(origin+path,{method,headers:{...headers,...(cookie?{cookie}:{}),...(method==='GET'?{}:{Origin:source}),
        ...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    }
    async function login(choice) {
      const result=await request('/api/dev-session',{method:'POST',body:{choice}});
      assert.equal(result.status,200);
      const cookie=result.headers.get('set-cookie');
      assert.match(cookie,/HttpOnly; SameSite=Lax/);
      return cookie.split(';')[0];
    }
    let a=await login('a');
    const b=await login('b'),c=await login('c');
    await t.test('public modules negotiate compressed bodies and conditional reads',async()=>{
      const path='/generated/validate-schema.mjs';
      const text=await request(path,{headers:{'Accept-Encoding':'gzip;q=0'}});
      assert.equal(text.headers.get('content-encoding'),null);
      const zip=await request(path,{headers:{'Accept-Encoding':'gzip'}});
      assert.equal(zip.headers.get('content-encoding'),'gzip');
      assert.equal(zip.headers.get('vary'),'Accept-Encoding');
      assert.ok(Number(zip.headers.get('content-length'))<Number(text.headers.get('content-length')));
      assert.equal(await zip.text(),await text.text());
      const tag=zip.headers.get('etag');
      assert.ok(tag);
      const same=await request(path,{headers:{'If-None-Match':tag}});
      assert.equal(same.status,304);
      assert.equal(await same.text(),'');
      const privateRead=await request('/api/me',{cookie:a,headers:{'If-None-Match':'*'}});
      assert.equal(privateRead.status,200);
      assert.equal(privateRead.headers.get('cache-control'),'private, no-store');
    });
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
    for(const cookie of [a,b,c]){
      assert.equal((await request('/api/account/redeem',{cookie,method:'POST',body:{code:'ARENA-DEV-COINS-2'}})).status,200);
      assert.equal((await request('/api/shop/rename-cards',{cookie,method:'POST',body:{requestId:randomUUID()}})).status,200);
    }
    const nick=(cookie,nickname)=>request('/api/account/nickname',{cookie,method:'PATCH',body:{nickname}});
    for(const value of ['', '九'.repeat(9)])assert.equal((await nick(c,value)).status,422);
    assert.equal((await nick(c,'𠮷'.repeat(8))).status,200);
    assert.deepEqual((await Promise.all([nick(a,'飞'),nick(b,'飞')])).map(r=>r.status).sort(),[200,409]);
    assert.equal((await nick(a,'测试玩家 A')).status,200);
    assert.equal((await nick(b,'测试玩家 B')).status,200);
    assert.equal((await nick(c,'测试玩家 C')).status,200);
    for(const name of ['ＤＯＵＢＡＯ２．１','系统示例','muse1.3']){
      assert.equal((await request('/api/tanks',{cookie:b,method:'POST',body:{name}})).status,409);
    }
    const at=await createTank(a,'甲 <script>'),bt=await createTank(b,'豆包挑战者');
    assert.equal((await request('/api/collection/tanks/'+bt,{cookie:b,method:'PATCH',body:{name:'甲 <SCRIPT>'}})).status,409);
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
    const quiet=await addVersion(at,a,{...EXAMPLE,rules:[],fallback:{move:'hold',shoot:'never'}});
    const enroll=(cookie,tank,version,path='/api/challenges')=>request(path,{method:'POST',cookie,body:{tank,version}});
    async function challenge(cookie,tank,version,kind,path) {
      const response=await enroll(cookie,tank,version,path);
      assert.equal(response.status,202,await response.clone().text());
      const {ok,match}=await response.json();
      assert.equal(ok,true);
      assert.equal(match.status,'queued');
      assert.equal(match.kind,kind);
      return match.id;
    }
    // Recover matches accepted by the previous release. Only the fixture can insert a duel.
    async function archivedMatch(kind,defender,owned) {
      const id=randomUUID();
      await postgres.query(`INSERT INTO matches(id,kind,season,engine_version,rule_version,seed,system_opponent)
        VALUES($1,$2,'archived-elo',$3,'tank-ranked-v2',1,$4)`,[id,kind,PREVIOUS_DUEL_ENGINE_VERSION,defender]);
      for (const [slot,[tank,version]] of owned.entries()) {
        await postgres.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name)
          SELECT $1,$2,owner_id,id,$4,name FROM tanks WHERE id=$3`,[id,slot,tank,version]);
        await postgres.query('UPDATE profiles SET ranked_tank_id=$1 WHERE id=(SELECT owner_id FROM tanks WHERE id=$1)',[tank]);
      }
      return id;
    }
    async function completed(id,cookie) {
      for(let i=0;i<100;i++) {
        const response=await request('/api/challenges/'+id,{cookie});
        assert.equal(response.status,200);
        const {match}=await response.json();
        if(match.status==='completed') return match;
        assert.ok(['queued','running'].includes(match.status));
        await delay(150);
      }
      assert.fail('Worker did not complete challenge: '+workerOutput);
    }
    assert.equal((await enroll(c,at,av)).status,404);
    assert.equal((await request('/api/matches/result',{method:'POST',cookie:a,body:{winner:0}})).status,404);

    await postgres.query('UPDATE settings SET ranked_enabled=false');
    assert.equal((await enroll(a,at,av)).status,503);
    await postgres.query('UPDATE settings SET ranked_enabled=true');
    const systemMatch=await archivedMatch('system','doubao2.1-v1',[[at,quiet]]);
    assert.equal((await enroll(a,at,quiet)).status,409);
    const {rows:realEntries}=await postgres.query('SELECT slot,tank_id,strategy_id FROM entries WHERE match_id=$1',[systemMatch]);
    assert.deepEqual(realEntries,[{slot:0,tank_id:at,strategy_id:quiet}]);
    const pending=(await (await request('/api/challenges',{cookie:a})).json()).match;
    assert.deepEqual([pending.id,pending.system_opponent],[systemMatch,'doubao2.1-v1']);
    assert.equal((await request('/api/challenges/'+systemMatch,{cookie:c})).status,404);
    // Fixed seeds exercise a loss to doubao and a win against muse.
    await postgres.query('UPDATE matches SET seed=3 WHERE id=$1',[systemMatch]);
    const {leaseMatch,settle}=await import('../src/ranking.mjs');
    const {runMatch}=await import('../src/run-match.mjs');
    const {strategyData}=await import('../src/validation.mjs');
    const firstJob=await leaseMatch(workerPool);
    assert.equal(firstJob.id,systemMatch);
    assert.equal(firstJob.entries[1].tank_name,'doubao2.1');
    assert.equal(strategyData(JSON.stringify(firstJob.entries[1].strategy)).hash,'9e866a797efc93df01f77e92cc414cb93e8d33d102880a87722be6bc13a87b67');
    assert.equal(await settle(workerPool,firstJob,runMatch(firstJob)),true);
    const firstSystem=await completed(systemMatch,a);
    assert.deepEqual([firstSystem.kind,firstSystem.opponent,firstSystem.system_opponent,firstSystem.winner_slot],
      ['system','doubao2.1','doubao2.1-v1',1]);
    assert.equal(firstSystem.rounds.length,3);
    const systemReplay=await (await request('/api/matches/'+systemMatch+'/replay',{cookie:a})).json();
    assert.deepEqual(systemReplay.players,['甲 <script>','doubao2.1']);
    assert.equal(systemReplay.rounds.length,3);
    const board=async()=>(await (await request('/api/leaderboard?by=wins&season=archived-elo')).json()).rows;
    assert.deepEqual((await board()).map(({tank_name,wins,games})=>[tank_name,wins,games]),[['甲 <script>',0,1]]);
    const repeat=await archivedMatch('system','muse1.3-v1',[[at,quiet]]);
    await postgres.query('UPDATE matches SET seed=68 WHERE id=$1',[repeat]);
    const museJob=await leaseMatch(workerPool);
    assert.deepEqual([museJob.id,museJob.system_opponent,museJob.entries[1].tank_name],[repeat,'muse1.3-v1','muse1.3']);
    const muse=museJob.entries[1].strategy;
    assert.deepEqual([muse.version,muse.rules.length,muse.mobility],['tank-ranked-v2',21,{forward:115,reverse:90,turn:95}]);
    assert.equal(strategyData(JSON.stringify(muse)).hash,'f5331cd1ac651387536f12e101ef04b5615937b1588299fe7761c837c6573a37');
    const expectedMuse=runMatch(museJob).summary;
    await postgres.query("UPDATE matches SET lease_until=now()-interval '1 second' WHERE id=$1",[repeat]);
    startWorker();
    const won=await completed(repeat,a);
    assert.deepEqual([won.kind,won.opponent,won.system_opponent,won.rounds],['system','muse1.3','muse1.3-v1',expectedMuse]);
    assert.equal((await postgres.query('SELECT attempts FROM matches WHERE id=$1',[repeat])).rows[0].attempts,2);
    const museReplay=await (await request('/api/matches/'+repeat+'/replay',{cookie:a})).json();
    assert.deepEqual(museReplay.players,['甲 <script>','muse1.3']);
    assert.deepEqual(museReplay.rounds.map(r=>r.winner),expectedMuse.map(r=>r.winner));
    assert.equal(won.winner_slot,0);
    assert.deepEqual((await board()).map(({tank_name,wins,games})=>[tank_name,wins,games]),[['甲 <script>',1,2]]);
    assert.equal((await postgres.query('SELECT * FROM ratings')).rowCount,0);

    await addVersion(at,a,{...EXAMPLE,rules:[]});
    assert.equal((await request('/api/auth/logout',{method:'POST',cookie:a,body:{}})).status,200);
    assert.equal((await (await request('/api/me',{cookie:a})).json()).user,null);
    const challengeId=await archivedMatch('challenge',null,[[bt,bv],[at,quiet]]);
    const match=await completed(challengeId,b);
    assert.equal(match.opponent,'甲 <script>');
    assert.equal(match.rounds.length,3);
    const {rows:entries}=await postgres.query('SELECT slot,tank_id,strategy_id FROM entries WHERE match_id=$1 ORDER BY slot',[match.id]);
    assert.deepEqual(entries,[{slot:0,tank_id:bt,strategy_id:bv},{slot:1,tank_id:at,strategy_id:quiet}]);
    a=await login('a');
    const history=await (await request('/api/history',{cookie:a})).json();
    assert.deepEqual(history.matches.map(({id,kind,slot,opponent,system_opponent})=>[id,kind,slot,opponent,system_opponent]),
      [[match.id,'challenge',1,'豆包挑战者',null],[repeat,'system',0,'muse1.3','muse1.3-v1'],[systemMatch,'system',0,'doubao2.1','doubao2.1-v1']]);
    const replay='/api/matches/'+match.id+'/replay';
    assert.equal((await request(replay)).status,401);
    assert.equal((await request(replay,{cookie:c})).status,404);
    const response=await request(replay,{cookie:b});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-encoding'),'gzip');
    const rankedReplay=await response.json();
    assert.equal(rankedReplay.rounds.length,3);
    const defenseReplay=await (await request(replay,{cookie:a})).json();
    assert.deepEqual([rankedReplay.review.slot,rankedReplay.review.strategyId],[0,bv]);
    assert.deepEqual([defenseReplay.review.slot,defenseReplay.review.strategyId],[1,quiet]);
    assert.ok(!JSON.stringify(rankedReplay).includes(quiet));
    assert.ok(!JSON.stringify(defenseReplay).includes(bv));
    assert.ok(rankedReplay.review.rounds.every(r=>r.events.some(e=>e.fireReason && Object.hasOwn(e,'rule'))));
    assert.deepEqual(rankedReplay.rounds,defenseReplay.rounds);
    assert.doesNotMatch(JSON.stringify(rankedReplay),/enemyDistancePx|tank-ranked-v1|"(?:strategy|source|rules|fallback)"/);
    const scores=await board();
    for (const [slot,name,games,priorWins] of [[0,'豆包挑战者',1,0],[1,'甲 <script>',3,1]]) {
      const row=scores.find(row=>row.tank_name===name);
      assert.equal(row.games,games);
      assert.equal(row.wins,priorWins+Number(match.winner_slot===slot));
    }
    const {rows:rating}=await postgres.query('SELECT e.slot,r.value FROM entries e JOIN matches m ON m.id=e.match_id JOIN ratings r ON r.user_id=e.user_id AND r.season=m.season WHERE m.id=$1 ORDER BY e.slot',[match.id]);
    const delta=match.winner_slot===null?0:match.winner_slot===0?12:-12;
    assert.deepEqual(rating.map(row=>row.value),[1000+delta,1000-delta]);
    assert.equal((await (await request('/api/leaderboard?by=rate&season=archived-elo')).json()).rows.length,0);
    await assert.rejects(apiPool.query('UPDATE matches SET winner_slot=0'),{code:'42501'});
    await assert.rejects(apiPool.query("UPDATE strategies SET strategy='{}'"),{code:'42501'});
    const settled=await settle(workerPool,{id:match.id,lease_token:randomUUIDForTest()},{winner:0,summary:[],replay:new Uint8Array()});
    assert.equal(settled,false);
    const {rows:[dbResult]}=await postgres.query('SELECT count(*)::int AS count FROM matches');
    assert.equal(dbResult.count,3);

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
      const {playSample,testNextPractice}=await import('./next-practice-browser.mjs');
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
          const [name,value]=a.split('=');
          await delayed.context().addCookies([{name,value,url:origin}]);
          await delayed.goto(origin+'/simulation',{waitUntil:'domcontentloaded'});
          const sampleResponse=delayed.waitForResponse(r=>new URL(r.url()).pathname==='/api/practice');
          await playSample(delayed);
          const sample=await sampleResponse;
          assert.equal(sample.request().method(),'POST');
          assert.deepEqual(JSON.parse(sample.request().postDataJSON().source),EXAMPLE);
          const {replay:sampleReplay}=await sample.json();
          await delayed.locator('#battleLedger').waitFor();
          assert.equal(await delayed.locator('#play').isVisible(),false);
          assert.equal(await delayed.locator('#battleRows li').count(),1);
          const {rows:[leader]}=await (await request('/api/leaderboard?by=wins')).json();
          assert.ok(sampleReplay.players.includes(leader.tank_name));
          const response=delayed.waitForResponse(r=>new URL(r.url()).pathname==='/api/rules');
          resumeRules();
          assert.ok((await response).ok());
          assert.equal(await delayed.locator('#battleLedger').isVisible(),true);
        } finally {
          resumeRules();
          await delayed.close();
        }
        const page=await browser.newPage({viewport:{width:1280,height:800}});
        const pageErrors=[];
        page.on('pageerror',error=>pageErrors.push(error.message));
        await page.goto(origin+'/workbench');
        await page.getByRole('button',{name:'测试账号 A',exact:true}).click();
        await page.getByRole('button',{name:'账号设置 · 测试玩家 A',exact:true}).waitFor();
        await page.reload();
        await page.getByRole('button',{name:'账号设置 · 测试玩家 A',exact:true}).waitFor();
        const {testAiPromptBrowser}=await import('./ai-prompt-browser.mjs');
        await testAiPromptBrowser(page,origin);
        await page.locator('#filesTab').click();
        await page.getByRole('button',{name:'新建策略'}).click();
        const editor=page.locator('#appShell .collection-editor:visible'),source=JSON.stringify({...EXAMPLE,rules:[]},null,2);
        await editor.locator('input[type=file]').setInputFiles({name:'strategy.json',mimeType:'application/json',buffer:Buffer.from(source)});
        await page.waitForFunction(expected=>document.querySelector('#appShell .collection-editor textarea').value===expected,source);
        await editor.getByRole('button',{name:'保存'}).click();await page.locator('#fileLibrary .collection-feedback').getByText('已保存。').waitFor();
        await navigateTo(page,'/history');
        {
          await chooseRecord(page);
          await page.locator('.watch-record').click();
        }
        await page.waitForFunction(()=>document.querySelectorAll('#round option').length===3);
        assert.equal(await page.locator('#board script').count(),0);
        await navigateTo(page,'/workbench');
        await page.getByRole('button',{name:'新建策略'}).click();
        await editor.locator('textarea').fill('bad json');
        await editor.getByRole('button',{name:'保存'}).click();
        await editor.getByRole('alert').filter({hasText:/./}).waitFor();
        await page.keyboard.press('Escape');
        const second=await browser.newPage();
        await second.goto(origin+'/workbench');await signIn(second,'b');
        await second.getByRole('button',{name:'新建策略'}).click();
        await second.locator('#appShell .collection-editor').getByRole('button',{name:'保存'}).click();
        await second.locator('#fileLibrary').getByRole('button',{name:/【均衡型】策略/}).first().waitFor();
        await second.close();
        await page.locator('[data-nav="history"]').click();
        await page.getByRole('button',{name:'放弃修改并离开'}).click();
        await page.waitForURL('**/history');
        {
          await chooseRecord(page);
          await page.locator('.watch-record').click();
        }
        await page.waitForFunction(()=>document.querySelectorAll('#round option').length===3);
        await page.locator('#battleSpeed').click();
        assert.equal(await page.locator('#battleSpeed').textContent(),'1.5×');
        await page.screenshot({path:join(tmpdir(),'tank-arena-desktop.png'),fullPage:true});
        await testNextPractice(page);
        assert.deepEqual(pageErrors,[]);
        const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
        await mobile.goto(origin+'/workbench');
        await signIn(mobile,'b');
        assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth===window.innerWidth),true);
        await mobile.locator('#accessTab').click();
        await mobile.locator('#createPersonalKey').waitFor();
        assert.equal(await mobile.locator('#fileLibrary').isVisible(),false);
        await mobile.screenshot({path:join(tmpdir(),'tank-arena-mobile.png'),fullPage:true});
      } finally {await browser.close();}
    });
    await t.test('expired lease can be retried without a second settlement',async()=>{
      const stopped=once(worker,'exit');
      worker.kill('SIGTERM');
      await stopped;
      const extended={...EXAMPLE,rules:[
        ...Array(47).fill({when:[{field:'enemyDistancePx',op:'lte',value:0}],do:{move:'hold',shoot:'never'}}),
        {when:[{field:'enemyDistancePx',op:'gte',value:0}],do:{move:'pursue',shoot:'safe'}}
      ]};
      const extendedVersion=await addVersion(at,a,extended);
      const id=await challenge(a,at,extendedVersion,'qualification','/api/queue');
      assert.equal((await request('/api/queue',{method:'DELETE',cookie:a})).status,200);
      const compat=await (await request('/api/queue',{cookie:a})).json();
      assert.equal(compat.queue,null);
      assert.equal(compat.match.id,id);
      const old=await leaseMatch(workerPool);
      assert.equal(old.id,id);
      await postgres.query("UPDATE matches SET lease_until=now()-interval '1 second' WHERE id=$1",[id]);
      const next=await leaseMatch(workerPool);
      assert.equal(next.id,id);
      assert.equal(next.seed,old.seed);
      assert.equal(next.attempts,2);
      assert.notEqual(next.lease_token,old.lease_token);
      let opening;
      const result=runMatch(next,bytes=>{opening=bytes;});
      assert.ok(opening?.length);
      await workerPool.query('UPDATE matches SET opening_round=$2 WHERE id=$1',[id,opening]);
      const path='/api/challenges/'+id+'/opening';
      const preview=await (await request(path,{cookie:a})).json();
      assert.equal(preview.rounds.length,1);
      assert.equal(preview.rounds[0].decisions,undefined);
      assert.equal((await request(path)).status,401);
      assert.equal(await (await request(path,{cookie:c})).json(),null);
      assert.equal(await settle(workerPool,old,result),false);
      assert.equal(await settle(workerPool,next,result),true);
      assert.equal(await (await request(path,{cookie:a})).json(),null);
      const replay=await (await request('/api/matches/'+id+'/replay',{cookie:a})).json();
      assert.equal(replay.review.strategyId,extendedVersion);
      assert.ok(replay.review.rounds[0].events.some(event=>event.rule===47));
      assert.deepEqual(replay.rounds[0],preview.rounds[0]);
      assert.equal(await settle(workerPool,next,result),false);
    });
    const placement=randomUUID();
    await t.test('legacy placements retry against the original system example',async()=>{
      await postgres.query(`INSERT INTO matches(id,season,kind,engine_version,rule_version,seed,status,attempts,lease_until)
        SELECT $1,'archived-placement','placement',engine_version,rule_version,1,'running',1,now()-interval '1 second'
        FROM matches WHERE id=$2`,[placement,systemMatch]);
      await postgres.query(`INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name)
        SELECT $1,slot,user_id,tank_id,strategy_id,tank_name FROM entries WHERE match_id=$2`,[placement,systemMatch]);
      const retry=await leaseMatch(workerPool);
      assert.equal(retry.id,placement);
      assert.equal(retry.attempts,2);
      assert.equal(retry.entries[1].tank_name,'系统示例');
      assert.deepEqual(retry.entries[1].strategy,LEGACY_EXAMPLE);
      assert.equal(await settle(workerPool,retry,runMatch(retry)),true);
      const legacy=await completed(placement,a);
      assert.deepEqual([legacy.kind,legacy.system_opponent,legacy.opponent],['placement','builtin-example-v1','系统示例']);
      assert.equal((await postgres.query("SELECT 1 FROM ratings WHERE season='archived-placement'")).rowCount,0);
    });
    await t.test('practice follows the current points leader without publishing strategies or changing ranked results',async()=>{
      const {testPractice}=await import('./practice-fixture.mjs');
      await testPractice({postgres,request,createTank,addVersion,cookies:[a,b]});
    });
    // Three-player candidate combinations and pair limits are exercised in the isolated points database.
    await t.test('personal training history, replay downloads and AI keys',async()=>{
      const {testTraining}=await import('./training-fixture.mjs');
      await testTraining({postgres,request,origin,a,b,c,at,bt,av,bv,placement,systemMatch,museMatch:repeat,challengeId});
    });
    await t.test('retired credentials and connection routes are inaccessible',async()=>{
      const {testAiKeyUpgrade}=await import('./ai-key-upgrade.mjs');
      await testAiKeyUpgrade({postgres,request,origin});
    });
    await t.test('AI strategy imports, ten-round practice and ranked history',async()=>{
      const {testPlayerWorkflow}=await import('./player-workflow-fixture.mjs');
      await testPlayerWorkflow({postgres,workerPool,request,origin});
    });
    await t.test('official strategy publishing and pinned loadouts',async()=>{
      const {testSubmission}=await import('./strategy-submission-fixture.mjs');
      await testSubmission({postgres,request,origin});
    });
    await t.test('named files, personal key access, shared bindings and ranked skin snapshots',async()=>{
      const {testCollection}=await import('./collection-fixture.mjs');
      await testCollection({postgres,request,origin});
    });
    await t.test('private replay MP4, quota, ranges and retries',async()=>{
      await postgres.query('CREATE DATABASE video_acceptance');
      const env={...process.env,DATABASE_URL:pgUrl('arena_api_test','video_acceptance'),
        PUBLIC_ORIGIN:'http://127.0.0.1:'+await availablePort(),
        TEST_ADMIN_URL:pgUrl('postgres','video_acceptance'),TEST_WORKER_URL:pgUrl('arena_worker_test','video_acceptance')};
      await promisify(execFile)(process.execPath,['test/video-fixture.mjs'],{env});
    });
    if(process.env.ARENA_BROWSER_TEST==='1') await t.test('ranked arena and strategy workbench in Chromium',async browserTest=>{
      const {chromium}=await import('playwright');
      const {testPlayerGuide}=await import('./player-guide-browser.mjs');
      const {testArenaNavigation}=await import('./arena-navigation-browser.mjs');
      startWorker();
      const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
      try {
        await browserTest.test('first tank setup, starter practice and AI upload in desktop and mobile Chromium',async()=>{
          await (await import('./setup-browser.mjs')).testSetupBrowser(browser,origin,postgres);
        });
        await (await import('./live-battle-browser.mjs')).testLiveBattle(browser,origin);
        await (await import('./crown-browser.mjs')).testCrown(browser,origin);
        await browserTest.test('frontline team garage, matches, round replays and mobile guard',async()=>{
          await (await import('./frontline-browser.mjs')).testFrontlineAccount(browser,origin,postgres);
        });
        await browserTest.test('desktop polar talent tree, shop previews and mobile guard',async()=>{
          await (await import('./polar-browser.mjs')).testPolarDesktop(browser,origin,a);
        });
        await browserTest.test('desktop polar vehicle and strategy libraries stay isolated from ranked',async()=>{
          await (await import('./polar-collection-browser.mjs')).testPolarCollectionBrowser(browser,origin,postgres);
        });
        await (await import('./replay-effects-browser.mjs')).testReplayEffectsBrowser(browser,origin);
        await (await import('./replay-audio-browser.mjs')).testReplayAudioBrowser(browser,origin);
        await (await import('./ranked-read-recovery-browser.mjs')).testRankedReadRecovery(browser,origin,a);
        await (await import('./ranked-throttle-browser.mjs')).testRankedThrottle(browser,origin);
        await (await import('./rank-wait-browser.mjs')).testRankWaitBrowser(browser,origin);
        await (await import('./points-display-browser.mjs')).testPointsDisplay(browser,origin);
        await testArenaNavigation(browser,origin);
        await testPlayerGuide(browser,origin);
      } finally {await browser.close();}
    });
    await t.test('ranked submissions recover the original match after disconnection and settlement',async()=>{
      if(!worker || worker.exitCode!==null || worker.signalCode!==null) startWorker();
      const {testChallengeRequests}=await import('./challenge-request-fixture.mjs');
      await testChallengeRequests({postgres,origin,createTank,addVersion,completed,request});
    });
    await t.test('operator login, announcements, maintenance, restrictions and purchased inventory',async()=>{
      const {testOperator}=await import('./operator-fixture.mjs');await testOperator({postgres,request,origin});
    });
    await t.test('CDK redemption, shared rename inventory and talent page names',async()=>{
      const {testAccountItems}=await import('./account-items-fixture.mjs');
      await testAccountItems(postgres,request);
    });
    await t.test('desktop polar matches, AI training isolation and server settlement',async()=>{
      const {testPolarHttp}=await import('./polar-http-fixture.mjs');
      await testPolarHttp({postgres,request,origin});
    });
    await t.test('personal colors, replay snapshots, five versions and full history statistics',async()=>{
      const {testPersonalization}=await import('./personalization-fixture.mjs');
      await testPersonalization({postgres,request,origin});
    });
    await t.test('logout remains available after repeated authentication requests',async()=>{
      for(let index=0;index<20;index++) {
        assert.equal((await request('/api/auth/logout',{method:'POST',body:{}})).status,200);
      }
    });
  } finally {
    if (worker && worker.exitCode===null && worker.signalCode===null) {worker.kill('SIGTERM');await once(worker,'exit');}
    if (http?.listening) await new Promise(resolve=>http.close(resolve));
    await new Promise(resolve=>httpSocket.close(resolve));
    await Promise.all([apiPool?.end(),workerPool?.end(),postgres?.end()]);
    if (postgres) await stopLocalDatabase(pgServer);
    await rm(dir,{recursive:true,force:true,maxRetries:12,retryDelay:150});
  }
});
function randomUUIDForTest() { return '00000000-0000-4000-8000-000000000001'; }
