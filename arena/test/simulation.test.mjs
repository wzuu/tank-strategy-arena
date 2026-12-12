import {test} from 'node:test';
import assert from 'node:assert/strict';

import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
import {stopLocalDatabase} from '../src/stop-local-database.mjs';
import pg from 'pg';
import {ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION,SEASON} from '../public/generated/release.mjs';
import {ACTIVE_SEASON} from '../src/ranking-mode.mjs';
import {simulateRound as simulateDuel} from '../public/generated/engine-duel-v2.mjs';
import {simulateRound} from '../public/generated/engine.mjs';
import doubao from '../src/doubao2.1.json' with {type:'json'};
import {EXAMPLE,LEGACY_EXAMPLE,RULE_VERSION} from '../src/strategy-spec.mjs';
import {digest,strategyData} from '../src/validation.mjs';
import {processSimulationRound,runSimulationQueue} from '../src/simulation-queue.mjs';
import {verifyMobilityApi} from './mobility-api-fixture.mjs';

async function freePort() {
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  return port;
}

test('private background trials pin opponents, seeds, spawns and candidate-only reviews', {timeout:process.env.ARENA_WORLD_BENCH?1200000:120000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'tank-trial-'));
  const httpSocket=createServer().listen(0,'127.0.0.1');
  await once(httpSocket,'listening');
  const port=await freePort();
  const origin='http://127.0.0.1:'+httpSocket.address().port;
  const password=randomBytes(15).toString('hex');
  const url=role=>'postgres://'+role+':'+password+'@127.0.0.1:'+port+'/postgres';
  const pgServer=new EmbeddedPostgres({databaseDir:join(directory,'pg'),port,user:'postgres',password,persistent:true,
    postgresFlags:['-h','127.0.0.1'],onLog:()=>{},onError:()=>{}});
  let admin,worker,apiPool,http,started=false;
  try {
    await pgServer.initialise();
    await pgServer.start();
    started=true;
    admin=new pg.Pool({connectionString:url('postgres')});
    Object.assign(process.env,{RANKED_MODE:'elo',ARENA_DEV:'1',PUBLIC_ORIGIN:origin,DATABASE_URL:url('arena_api_test')});
    const {migrate}=await import('../src/migrate.mjs');
    await migrate(admin);
    for (const role of ['api','worker']) {
      await admin.query('CREATE ROLE arena_'+role+' NOLOGIN; CREATE ROLE arena_'+role+'_test LOGIN PASSWORD '+
        "'"+password+"' IN ROLE arena_"+role);
    }
    await admin.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
    worker=new pg.Pool({connectionString:url('arena_worker_test')});
    ({pool:apiPool}=await import('../src/db.mjs'));
    ({server:http}=await import('../src/server.mjs'));
    http.listen(httpSocket);
    await once(http,'listening');
    const path='/api/v1/simulations';
    const {personalKeys}=await import('../src/history-key.mjs');
    async function account() {
      const id=randomUUID();
      await admin.query('INSERT INTO profiles(id,subject,nickname,tool_mode) VALUES($1,$2,$3,false)',[id,'trial-'+id,id.slice(0,8)]);
      const key=await personalKeys(apiPool,id,'POST',null,{name:'模拟测试'});
      const {token}=await personalKeys(apiPool,id,'POST',key.id);
      return {id,token};
    }
    const a=await account(),b=await account();
    async function call(token,suffix='',body) {
      return fetch(origin+path+suffix,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,
        ...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    }
    async function expect(response,status) {
      const result=await response;
      if (result.status!==status) assert.fail('Expected '+status+' but received '+result.status+': '+(await result.text()).slice(0,130));
      return result.json();
    }
    async function countState() {
      return (await admin.query(`SELECT (SELECT COUNT(*) FROM tanks) AS tanks,(SELECT COUNT(*) FROM strategies) AS versions,
        (SELECT COUNT(*) FROM matches) AS ranked,(SELECT COUNT(*) FROM ratings) AS ratings,(SELECT COUNT(*) FROM entries) AS entries,
        (SELECT COUNT(*) FROM practice_batches) AS practice,(SELECT COUNT(*) FROM strategy_drafts) AS drafts,
        (SELECT ranked_tank_id FROM profiles WHERE id=$1) AS tank`,[a.id])).rows[0];
    }
    const prompt=await (await fetch(origin+'/strategy-prompt')).text();
    assert.match(prompt,/两次各占 0.9 秒总计 0 点/);
    const rules=await (await fetch(origin+'/api/rules')).json();
    assert.ok(rules.example.rules.some(rule=>rule.do.move==='capture'));
    const source=JSON.stringify(rules.example),initial=await countState();
    if(process.env.ARENA_WORLD_BENCH==='1'){
      const {worldStateBenchmark}=await import('./world-state-benchmark.mjs');
      await worldStateBenchmark(body=>expect(call(a.token,'',body),202),id=>expect(call(a.token,'/'+id),200),
        ()=>processSimulationRound(worker));
      return;
    }
    await t.test('strategy rule cap agrees across documentation, validation and background trials',async()=>{
      const {token}=await account();
      const guide=await (await fetch(origin+'/training-api')).text();
      for (const text of [rules.text,rules.prompt,prompt,guide]) assert.match(text,/48 条规则/);
      const check=source=>fetch(origin+'/api/v1/strategies/validate',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({source})});
      const candidate=(count,example)=>JSON.stringify({...example,rules:Array(count).fill(example.rules[0])});
      for (const [schema,example] of [[rules.schema.then,LEGACY_EXAMPLE],[rules.schema.else,EXAMPLE]]) {
        assert.equal(schema.properties.rules.maxItems,48);
        for (const count of [24,25,48]) assert.equal((await expect(check(candidate(count,example)),200)).valid,true);
        const over=candidate(49,example);
        assert.match((await expect(check(over),422)).error,/rules.*48 条/);
        assert.match((await expect(call(token,'',{source:over}),422)).error,/rules.*48 条/);
      }
      const invalidRules={...EXAMPLE,rules:[{...EXAMPLE.rules[0],when:Array(5).fill(EXAMPLE.rules[0].when[0])}]};
      await expect(check(JSON.stringify(invalidRules)),422);
      await expect(check(source.padEnd(32769)),413);
      const full=candidate(48,EXAMPLE);
      const {digest}=await expect(check(full),200);
      const trial=await expect(call(token,'',{source:full,seeds:[27]}),202);
      assert.equal(trial.candidateDigest,digest);
      assert.equal(await processSimulationRound(worker),true);
      assert.equal((await expect(call(token,'/'+trial.id),200)).status,'completed');
    });
    for (const [table,prefix] of [['strategy_upload_keys','tsa_upload_'],['history_api_keys','tsa_hist_']]) {
      const old=prefix+randomBytes(32).toString('base64url');
      await admin.query('INSERT INTO '+table+' (user_id,digest) VALUES($1,$2)',[a.id,digest(old)]);
      await expect(call(old,'/versions'),401);
      await expect(call(old,'',{source}),401);
    }
    await expect(call(a.token,'',{source:'{}'}),422);
    await expect(call(a.token,'',{source,rounds:21}),422);
    for(const spawnOrder of [[['0',1,2]],[[0,0,2]],[[0,1]],[[0,1,3]]]) {
      await expect(call(a.token,'',{source,rounds:1,spawnOrder}),422);
    }
    await expect(call(a.token,'',{source,swapSpawns:true}),422);
    const botLeader=await expect(call(b.token,'',{source,seeds:[12],opponent:{type:'leader'}}),202);
    assert.equal(botLeader.opponent.players[0].systemId,'deepseek4.1flash-v1');
    await processSimulationRound(worker);
    await expect(call(a.token,'',{source,opponent:{type:'self'}}),404);
    assert.deepEqual(await expect(call(a.token,'/versions'),200),{currentVersionId:null,versions:[]});
    const body={source,seeds:[45,45],spawnOrder:[[0,1,2],[1,2,0]],requestId:randomUUID()};
    await admin.query("UPDATE profiles SET tank_color='#226688',bullet_color='#ff11bb' WHERE id=$1",[a.id]);
    const [first,retry]=await Promise.all([expect(call(a.token,'',body),202),expect(call(a.token,'',body),202)]);
    assert.equal(retry.id,first.id);
    await admin.query("UPDATE profiles SET tank_color='#123456',bullet_color='#abcdef' WHERE id=$1",[a.id]);
    assert.equal(first.opponent.type,'system');
    assert.deepEqual(first.opponent.players.map(p=>p.systemId),['doubao2.1-v1','muse1.3-v1']);
    await expect(call(a.token,'',{...body,spawnOrder:[[2,1,0],[1,2,0]]}),409);
    await expect(call(a.token,'',{source}),429);
    await expect(call(a.token,'/'+first.id+'/replay'),409);
    await expect(call(b.token,'/'+first.id),404);
    await expect(call(b.token,'/'+first.id+'/replay'),404);
    await expect(call(b.token,'',{source,compareTo:first.id}),404);
    const pending=randomUUID();
    await admin.query('INSERT INTO matches(id,season,engine_version,rule_version,seed) VALUES($1,$2,$3,$4,1)',
      [pending,SEASON,ENGINE_VERSION,RULE_VERSION]);
    assert.equal(await processSimulationRound(worker),false);
    await admin.query('DELETE FROM matches WHERE id=$1',[pending]);
    const startedRounds=await Promise.all([processSimulationRound(worker),processSimulationRound(worker)]);
    assert.equal(startedRounds.filter(Boolean).length,1);
    const halfway=await expect(call(a.token,'/'+first.id),200);
    assert.deepEqual([halfway.status,halfway.rounds.length],['running',1]);
    assert.equal(await processSimulationRound(worker),true);
    const complete=await expect(call(a.token,'/'+first.id),200);
    assert.equal(complete.status,'completed');
    assert.equal(complete.stats.places.reduce((sum,n)=>sum+n,0),2);
    const full=await expect(call(a.token,'/'+first.id+'/replay'),200);
    const single=await expect(call(a.token,'/'+first.id+'/replay?round=2'),200);
    assert.deepEqual(full.replay.colors,[{tank:'#226688',bullet:'#ff11bb'},null,null]);
    for(const round of full.replay.rounds){
      assert.deepEqual([round.objective.activationTick,round.objective.honorTarget],[1800,15]);
      for(const frame of round.frames)assert.deepEqual(frame.honor,frame.capture.map(ticks=>Math.floor(ticks/60)));
    }
    assert.deepEqual(single.replay.colors,full.replay.colors);
    assert.deepEqual(single.replay.rounds,[full.replay.rounds[1]]);
    assert.deepEqual(single.replay.review.rounds,[full.replay.review.rounds[1]]);
    assert.equal(single.replay.review.slot,0);
    assert.equal(single.replay.review.strategyId,null);
    assert.equal(single.replay.review.digest,strategyData(source).hash);
    assert.equal(single.replay.review.rounds[0].round,2);
    assert.ok(single.replay.review.rounds[0].events.length);
    const {findSystemOpponent}=await import('../src/system-opponents.mjs');
    const expected=simulateRound([EXAMPLE,doubao,findSystemOpponent('muse1.3-v1').strategy].map((strategy,slot)=>({slot,strategy})),45,[1,2,0]);
    assert.deepEqual(single.replay.review.rounds[0].events,expected.decisions[0]);
    assert.notDeepEqual(single.replay.review.rounds[0].events,expected.decisions[1]);
    assert.ok(complete.rounds.every(r=>['honor','elimination','timeout','mutual'].includes(r.outcome)));
    assert.doesNotMatch(JSON.stringify(full),/"(?:decisions|candidate|opponent_strategy|fallback|rules|strategy)"\s*:/);
    await expect(call(a.token,'/'+first.id+'/replay?round=3'),422);
    // Diff equal inputs all the way down to frames and candidate decisions.
    await admin.query("DELETE FROM limits WHERE bucket LIKE 'simulation-submit:%'");
    const again=await expect(call(a.token,'',{source,compareTo:first.id}),202);
    for (const _ of again.plan) assert.equal(await processSimulationRound(worker),true);
    assert.deepEqual((await expect(call(a.token,'/'+again.id+'/replay'),200)).replay,full.replay);
    // Every archived trio runner accepted by the queue must also support compareTo.
    for(const engine of [PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION]) {
      await admin.query("DELETE FROM limits WHERE bucket LIKE 'simulation-submit:%'");
      const archived=await expect(call(a.token,'',{source,seeds:[33]}),202);
      await admin.query('UPDATE simulations SET engine_version=$2 WHERE id=$1',[archived.id,engine]);
      await processSimulationRound(worker);
      const paired=await expect(call(a.token,'',{source,compareTo:archived.id}),202);
      assert.equal(paired.engineVersion,engine);
      await processSimulationRound(worker);
      if(engine===PRE_WORLD_ENGINE){
        const unsupported={...EXAMPLE,fallback:{move:'toCell',cell:4,shoot:'never'}};
        const failure=await expect(call(a.token,'',{source:JSON.stringify(unsupported),compareTo:archived.id}),409);
        assert.match(JSON.stringify(failure),/当前引擎建立对照基线/);
      }
      assert.deepEqual((await expect(call(a.token,'/'+paired.id+'/replay'),200)).replay,
        (await expect(call(a.token,'/'+archived.id+'/replay'),200)).replay);
    }
    // A trial queued before the mobility upgrade finishes with its locked physics.
    const stationary={...EXAMPLE,rules:[],fallback:{move:'hold',shoot:'never'}};
    const oldSource=JSON.stringify(stationary);
    const oldTrial=await expect(call(a.token,'',{source:oldSource,seeds:[1729]}),202);
    await admin.query(`UPDATE simulations SET engine_version=$2,opponent_strategy=$3,opponent='{"type":"system","name":"legacy"}',plan='[{"seed":1729,"swapSpawns":false}]' WHERE id=$1`,
      [oldTrial.id,PREVIOUS_V2_ENGINE_VERSION,stationary]);
    assert.equal(await processSimulationRound(worker),true);
    const oldReplay=await expect(call(a.token,'/'+oldTrial.id+'/replay'),200);
    const previousRound=simulateDuel([0,1].map(slot=>({slot,strategy:stationary})),1729,false,{previousV2:true});
    assert.deepEqual(oldReplay.replay.rounds[0].frames,previousRound.frames);
    const oldCompare=await expect(call(a.token,'',{source:oldSource,compareTo:oldTrial.id}),202);
    assert.equal(oldCompare.engineVersion,PREVIOUS_V2_ENGINE_VERSION);
    assert.equal(await processSimulationRound(worker),true);
    assert.deepEqual((await expect(call(a.token,'/'+oldCompare.id+'/replay'),200)).replay,oldReplay.replay);
    await admin.query("DELETE FROM limits WHERE bucket LIKE 'simulation-submit:%'");
    await expect(call(a.token,'',{source:JSON.stringify({...stationary,mobility:{forward:115,reverse:90,turn:95}}),
      compareTo:oldTrial.id}),409);
    await expect(call(a.token,'',{source:JSON.stringify({...stationary,fallback:{...stationary.fallback,aimTarget:'other1'}}),
      compareTo:oldTrial.id}),409);
    const previousDuel=await expect(call(a.token,'',{source:oldSource,seeds:[1729]}),202);
    await admin.query(`UPDATE simulations SET engine_version=$2,opponent_strategy=$3,opponent='{"type":"system","name":"legacy"}',plan='[{"seed":1729,"swapSpawns":false}]' WHERE id=$1`,
      [previousDuel.id,PREVIOUS_DUEL_ENGINE_VERSION,stationary]);
    assert.equal(await processSimulationRound(worker),true);
    const pinned=await expect(call(a.token,'/'+previousDuel.id+'/replay'),200);
    assert.deepEqual(pinned.replay.rounds[0].frames,simulateDuel([0,1].map(slot=>({slot,strategy:stationary})),1729,false).frames);
    await admin.query("DELETE FROM limits WHERE bucket LIKE 'simulation-submit:%'");
    await admin.query("UPDATE simulations SET engine_version='retired' WHERE id=$1",[again.id]);
    await expect(call(a.token,'',{source,compareTo:again.id}),409);
    assert.deepEqual(await countState(),initial);
    await assert.rejects(apiPool.query("UPDATE simulations SET status='completed'"),{code:'42501'});
    await assert.rejects(worker.query("UPDATE simulations SET candidate='{}'"),{code:'42501'});

    const {submitStrategy}=await import('../src/garage.mjs');
    const old=await submitStrategy(apiPool,b.id,{source});
    const quiet=JSON.stringify({...EXAMPLE,rules:[],fallback:{move:'hold',shoot:'never'}});
    const current=await submitStrategy(apiPool,b.id,{source:quiet});
    await admin.query("UPDATE strategies SET rule_version='tank-ranked-v1' WHERE id=$1",[old.version.id]);
    const versions=await expect(call(b.token,'/versions'),200);
    assert.equal(versions.currentVersionId,current.version.id);
    assert.equal(versions.versions.length,2);
    await expect(call(a.token,'',{source,opponent:{type:'self',versionId:old.version.id}}),404);
    const self=await expect(call(b.token,'',{source,seeds:[1],opponent:{type:'self'}}),202);
    assert.equal(self.opponent.players[0].versionId,current.version.id);
    await processSimulationRound(worker);
    const oldSelf=await expect(call(b.token,'',{source,seeds:[1],opponent:{type:'self',versionId:old.version.id}}),202);
    assert.equal(oldSelf.opponent.players[0].versionId,old.version.id);
    await processSimulationRound(worker);
    const match=randomUUID();
    await admin.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,status,completed_at,winner_slot,ranking_mode,kind,mixed_points)
      VALUES($1,$2,$3,$4,1,'completed',now(),0,'trio','qualification',false)`,[match,ACTIVE_SEASON,ENGINE_VERSION,RULE_VERSION]);
    await admin.query('INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name) VALUES($1,0,$2,$3,$4,$5)',
      [match,b.id,old.tank.id,old.version.id,old.tank.name]);
    await admin.query('INSERT INTO season_points(season,user_id,points,games,wins) VALUES($1,$2,200,1,1)',[ACTIVE_SEASON,b.id]);
    await admin.query(`INSERT INTO entries(match_id,slot,bot_key,bot_version,tank_name)
      SELECT $1,row_number() OVER(ORDER BY bot_key),bot_key,version_id,name FROM
      (SELECT * FROM season_bots WHERE season=$2 ORDER BY bot_key LIMIT 2) bots`,[match,ACTIVE_SEASON]);
    const leader=await expect(call(a.token,'',{source,seeds:[1],opponent:{type:'leader'}}),202);
    assert.deepEqual([leader.opponent.type,leader.opponent.players[0].name],['leader',old.tank.name]);
    assert.match(leader.opponent.players[0].versionRef,/^[a-f0-9]{64}$/);
    assert.notEqual(leader.opponent.players[0].versionRef,old.version.digest);
    await admin.query('UPDATE entries SET strategy_id=$2 WHERE match_id=$1 AND slot=0',[match,current.version.id]);
    await processSimulationRound(worker);
    const compare=await expect(call(a.token,'',{source,compareTo:leader.id}),202);
    assert.deepEqual(compare.opponent,leader.opponent);
    await processSimulationRound(worker);
    const fromLeader=id=>expect(call(a.token,'/'+id+'/replay'),200);
    assert.deepEqual((await fromLeader(leader.id)).replay,(await fromLeader(compare.id)).replay);
    const ids=[leader.id,compare.id];
    const {rows:stored}=await admin.query(`SELECT d.simulation_id,d.frame_digest,r.replay
      FROM simulation_round_data d JOIN simulation_rounds r USING(simulation_id,round)
      WHERE d.simulation_id=ANY($1::uuid[])`,[ids]);
    assert.equal(stored.length,2);
    assert.equal(stored[0].frame_digest.length,32);
    assert.deepEqual(stored[0].frame_digest,stored[1].frame_digest);
    const {trialStorage}=await import('../src/release-check.mjs');
    const {days,totals}=await trialStorage(admin);
    assert.ok(days.length && Number(totals.new_payload_bytes)>0);
    assert.ok(days.reduce((sum,r)=>sum+r.rounds,0)>Number(totals.distinct_payloads));
    // Older jobs retain their own inline payload. Mixing the two formats
    // must not change the replay or use the other job's review.
    await admin.query('UPDATE simulation_round_data SET replay=$2,frame_digest=NULL WHERE simulation_id=$1',[leader.id,stored[0].replay]);
    assert.deepEqual((await fromLeader(leader.id)).replay,(await fromLeader(compare.id)).replay);
    await expect(call(b.token,'/'+leader.id+'/replay'),404);
    // Rolling workers may serve different engines. Keep an old batch while its worker is present.
    const obsolete=await expect(call(a.token,'',{source,rounds:1}),202);
    await admin.query("UPDATE simulations SET engine_version='obsolete',activity_at=now()-interval '20 minutes' WHERE id=$1",[obsolete.id]);
    const olderWorker=await admin.connect();
    try {
      await olderWorker.query("SELECT set_config('application_name','arena-trial:obsolete',false)");
      await processSimulationRound(worker);
      assert.equal((await expect(call(a.token,'/'+obsolete.id),200)).status,'queued');
    } finally { olderWorker.release(true); }
    await processSimulationRound(worker);
    assert.equal((await expect(call(a.token,'/'+obsolete.id),200)).status,'failed');
    // A crashed attempt is resumed from storage; failure releases the account without publishing anything.
    const before=await countState();
    const failed=await expect(call(a.token,'',{source,rounds:1}),202);
    await admin.query('UPDATE simulations SET attempts=3 WHERE id=$1',[failed.id]);
    let stop=false;
    const background=runSimulationQueue(worker,()=>stop);
    try {
      let status;
      for (let i=0;i<40 && status!=='failed';i++) {
        await delay(150);
        status=(await expect(call(a.token,'/'+failed.id),200)).status;
      }
      assert.equal(status,'failed');
      const next=await expect(call(a.token,'',{source,seeds:[5]}),202);
      for (let i=0;i<120 && status!=='completed';i++) {
        await delay(300);
        status=(await expect(call(a.token,'/'+next.id),200)).status;
      }
      assert.equal(status,'completed');
    } finally {
      stop=true;
      await background;
    }
    assert.deepEqual(await countState(),before);
    await t.test('named baselines, private diagnostics, single tick debug and concurrent candidate sweep',async()=>{
      await admin.query("DELETE FROM limits WHERE bucket LIKE 'simulation-submit:%'");
      const user=await account(),catalog=await (await fetch(origin+'/api/v1/benchmarks')).json();
      assert.equal(catalog.opponents.length,4);
      const systemIds=catalog.opponents.slice(-2).map(o=>o.id),order=[1,2,0],seed=216;
      const config={opponent:{type:'system',systemIds},seeds:[seed],spawnOrder:[order]};
      const observed={...EXAMPLE,rules:[{when:[{field:'physicsTick',op:'lte',value:20},{field:'cellWallLeft',cell:0,op:'eq',value:true}],
        do:{move:'toCell',cell:10,shoot:'never'}},...EXAMPLE.rules]};
      const source=JSON.stringify(observed);
      const spec={...config,candidates:['one','two','three'].map(id=>({id,source})),requestId:randomUUID()};
      const dryBody={...config,source,requestId:randomUUID()};
      const dry=await expect(call(user.token,'/dry-run',dryBody),200);
      assert.equal(dry.round.frames.length,dry.round.durationTicks+1);
      assert.equal(dry.round.frames.at(-1).tick,dry.round.durationTicks);
      assert.ok(dry.analysis.inputs.length && dry.analysis.risks.length);
      assert.equal(dry.round.trainingReports,undefined);
      assert.deepEqual(await expect(call(user.token,'/dry-run',dryBody),200),dry);
      await expect(call(user.token,'/dry-run',{source,opponent:{type:'system',systemIds:[systemIds[0],systemIds[0]]}}),422);
      assert.deepEqual(dry.analysis.inputs[0].conditionValues[0],[1,true]);
      const local=simulateRound([observed,...systemIds.map(id=>findSystemOpponent(id).strategy)].map((strategy,slot)=>({slot,strategy})),seed,order);
      assert.deepEqual([dry.round.places,dry.round.durationTicks,dry.round.events],[local.places,local.durationTicks,local.events]);
      const group=await expect(call(user.token,'/sweep',spec),202);
      assert.equal((await expect(call(user.token,'/sweep',spec),202)).id,group.id);
      await expect(call(user.token,'/dry-run',{...dryBody,requestId:randomUUID()}),429);
      await expect(call(b.token,'/'+group.id),404);
      await processSimulationRound(worker);await processSimulationRound(worker);
      const done=await expect(call(user.token,'/'+group.id),200);
      assert.equal(done.status,'completed');assert.deepEqual(done.groups.map(g=>g.candidateId),['one','two','three']);
      const times=done.groups.map(g=>g.rounds[0].execution).sort((a,b)=>a.startedAt-b.startedAt);
      assert.ok(times[1].startedAt<times[0].finishedAt && times[2].startedAt>=Math.min(times[0].finishedAt,times[1].finishedAt));
      for(const g of done.groups){
        const r=g.rounds[0];assert.deepEqual(r.evidence,dry.round.evidence);
        assert.deepEqual([r.places,r.scores,r.durationTicks],[local.places,dry.round.scores,local.durationTicks]);
        const attachment=await expect(call(user.token,'/'+g.id+'/replay'),200);
        assert.deepEqual(attachment.replay.review.rounds[0].analysis.hits,dry.analysis.hits);
        assert.deepEqual(attachment.replay.review.rounds[0].analysis.blocked,dry.analysis.blocked);
      }
    });
    await t.test('published schema, anonymous validation, trial and submission agree on mobility and sensors',()=>
      verifyMobilityApi({origin,account,admin,
        work:()=>processSimulationRound(worker)}));
  } finally {
    if (http) await new Promise(resolve=>http.close(resolve));
    await new Promise(resolve=>httpSocket.close(resolve));
    await Promise.all([worker?.end(),admin?.end(),apiPool?.end()]);
    if (started) await stopLocalDatabase(pgServer);
    await rm(directory,{recursive:true,force:true,maxRetries:20,retryDelay:200});
  }
});
