import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gunzipSync} from 'node:zlib';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import {migrate} from '../src/migrate.mjs';
import {stopLocalDatabase} from '../src/stop-local-database.mjs';
import {createPracticeBatch,resumePractice} from '../src/practice-batches.mjs';
import {acquirePractice,commitPracticeRound,recoverPractice,releasePractice} from '../src/practice-jobs.mjs';
import {historyStats} from '../src/history-stats.mjs';
import {trimHistory} from '../src/garage.mjs';
import {EXAMPLE,RULE_VERSION} from '../src/strategy-spec.mjs';
import {simulate} from '../src/simulation.mjs';
import {checkRelease,trialStorage} from '../src/release-check.mjs';

test('practice commits before streaming, retries pinned rounds and recovers an expired runner',{timeout:120000},async()=>{
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const dir=await mkdtemp(join(tmpdir(),'practice-')),password=randomUUID();
  const server=new EmbeddedPostgres({databaseDir:join(dir,'pg'),user:'postgres',password,port,persistent:true,
    postgresFlags:['-h','127.0.0.1'],onLog:()=>{},onError:()=>{}});
  // A publisher must be able to use the sole API connection between rounds.
  const connect=user=>new pg.Pool({user,password,port,database:'postgres',host:'127.0.0.1',max:1,connectionTimeoutMillis:3000});
  let admin,api,started;
  try{
    await server.initialise();await server.start();started=true;admin=connect('postgres');
    await migrate(admin);
    await admin.query(`CREATE ROLE arena_api LOGIN PASSWORD '${password}';CREATE ROLE arena_worker NOLOGIN`);
    await admin.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
    api=connect('arena_api');
    const user=randomUUID(),tank=randomUUID(),version=randomUUID(),requestId=randomUUID();
    const request={tank,version,requestId};
    await admin.query("INSERT INTO profiles(id,nickname,subject) VALUES($1,'owner','owner')",[user]);
    await admin.query("INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,'first')",[tank,user]);
    await admin.query("INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,$3,'original',$4)",[version,tank,RULE_VERSION,EXAMPLE]);
    const first=[];
    await assert.rejects(createPracticeBatch(api,user,request,async({index,round})=>{
      const {rows:[row]}=await api.query('SELECT done FROM practice_jobs');
      assert.equal(row.done,index+1);
      assert.equal('decisions' in round,false);
      first.push(round);
      if(index===1)throw Error('simulated interruption');
    }),/simulated interruption/);
    const {rows:[pending]}=await admin.query('SELECT * FROM practice_jobs');
    assert.equal(pending.done,2);
    const preflight=await admin.connect();
    try{
      await preflight.query('BEGIN');
      await preflight.query('UPDATE settings SET ranked_enabled=false');
      assert.equal((await checkRelease(preflight)).practice,0);
      await preflight.query("UPDATE practice_jobs SET engine_version='obsolete'");
      await assert.rejects(checkRelease(preflight),/Incompatible pending jobs/);
      await preflight.query('UPDATE practice_jobs SET engine_version=$1',[pending.engine_version]);
      await preflight.query(`INSERT INTO polar_matches(id,owner_id,request_id,request_body,mode,rule_version,seed)
        VALUES($1,$2,$3,'{}','polar','obsolete',1)`,[randomUUID(),user,randomUUID()]);
      await assert.rejects(checkRelease(preflight),/"polar":1/);
      assert.deepEqual((await trialStorage(preflight)).days,[]);
    }finally{await preflight.query('ROLLBACK');preflight.release();}
    const {strategies,plan,bots}=pending.input_snapshot;
    assert.equal(plan.length,10);
    assert.equal(bots.filter(Boolean).length,2);
    assert.ok(plan.every((p,i)=>p.seed>0 && p.spawnOrder[0]===i%3));
    const history=async()=>(await historyStats(api,user,new URLSearchParams({type:'practice'}))).totals.games;
    assert.equal(await history(),0);
    await assert.rejects(createPracticeBatch(api,user,{...request,version:randomUUID()}),{status:409});
    await admin.query(`INSERT INTO strategies(id,tank_id,rule_version,digest,strategy)
      SELECT gen_random_uuid(),$1,$2,'later-'||i,$3 FROM generate_series(1,8) i`,[tank,RULE_VERSION,EXAMPLE]);
    await trimHistory(api,tank);
    assert.equal((await admin.query('SELECT FROM strategies WHERE id=$1',[version])).rowCount,1);
    assert.equal((await admin.query('SELECT FROM strategies WHERE tank_id=$1',[tank])).rowCount,7);
    await admin.query("UPDATE tanks SET name='changed' WHERE id=$1",[tank]);
    await admin.query("UPDATE profiles SET tank_color='#654321' WHERE id=$1",[user]);
    const expire=()=>admin.query("UPDATE practice_jobs SET lease_until=now()-interval '1 second'");
    const {job}=await acquirePractice(api,user,requestId,tank,version);
    assert.equal(await resumePractice(api),false);
    await expire();
    const replacement=await recoverPractice(api);
    await assert.rejects(commitPracticeRound(api,job,2,Buffer.from('stale')),{status:503});
    await releasePractice(api,replacement);
    const streamed=[];
    // Interrupt once more after the final checkpoint, before the history insert.
    await assert.rejects(createPracticeBatch(api,user,request,({index,round})=>{
      streamed.push(round);
      if(index===9)throw Error('before finalize');
    }),/before finalize/);
    assert.equal(await history(),0);
    assert.equal((await api.query('SELECT FROM practice_rounds')).rowCount,10);
    await expire();
    assert.equal(await resumePractice(api),true);
    const batch=await createPracticeBatch(api,user,request);
    const replay=JSON.parse(gunzipSync(batch.replayGzip));
    assert.equal(batch.id,pending.id);
    assert.deepEqual(replay.players,pending.input_snapshot.players);
    assert.deepEqual(replay.colors,pending.input_snapshot.colors);
    assert.deepEqual(streamed.slice(0,2),first);
    assert.deepEqual(streamed,replay.rounds);
    assert.equal(replay.rounds.length,10);
    assert.equal(replay.review.rounds.length,10);
    assert.equal(JSON.stringify(replay).includes('"strategies"'),false);
    for(const i of [0,3]){
      const isolated=await simulate(new URL('../src/practice-round.mjs',import.meta.url),{strategies,...plan[i]});
      assert.deepEqual(replay.review.rounds[i].events,isolated.decisions[0]);
      delete isolated.decisions;
      assert.deepEqual(replay.rounds[i],JSON.parse(JSON.stringify(isolated)));
    }
    assert.deepEqual((await createPracticeBatch(api,user,request)).replayGzip,batch.replayGzip);
    assert.equal(await history(),1);
    assert.equal((await admin.query('SELECT FROM practice_rounds')).rowCount,0);
    assert.deepEqual((await admin.query('SELECT input_snapshot FROM practice_batches')).rows[0].input_snapshot,pending.input_snapshot);

    assert.equal((await api.query('SELECT FROM practice_jobs')).rowCount,0);
    // Pin both human opponents even after they fall out of the leaderboard.
    const match=randomUUID(),others=[randomUUID(),randomUUID()];
    await admin.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,status,winner_slot,completed_at,kind,ranking_mode)
      VALUES($1,$2,$3,$4,42,'completed',0,now(),'challenge','trio')`,[match,pending.season,pending.engine_version,RULE_VERSION]);
    for(const [slot,id] of others.entries()){
      const name='former-'+slot;
      await admin.query('INSERT INTO profiles(id,nickname,subject) VALUES($1,$2,$2)',[id,name]);
      await admin.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$1,$2)',[id,name]);
      await admin.query("INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$1,$2,'old',$3)",[id,RULE_VERSION,EXAMPLE]);
      await admin.query('INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name) VALUES($1,$2,$3,$3,$3,$4)',[match,slot,id,name]);
      await admin.query('INSERT INTO season_points(season,user_id,points,games,wins) VALUES($1,$2,$3,1,0)',[pending.season,id,2000-slot]);
    }
    const {job:pinned}=await acquirePractice(api,user,randomUUID(),tank,version);
    assert.deepEqual([pinned.opponent_strategy_id,pinned.second_opponent_strategy_id],others);
    await admin.query('DELETE FROM entries WHERE match_id=$1',[match]);
    for(const id of others){
      await admin.query(`INSERT INTO strategies(id,tank_id,rule_version,digest,strategy)
        SELECT gen_random_uuid(),$1,$2,'other-'||i,$3 FROM generate_series(1,8) i`,[id,RULE_VERSION,EXAMPLE]);
      await trimHistory(api,id);
      assert.equal((await admin.query('SELECT FROM strategies WHERE id=$1',[id])).rowCount,1);
      assert.equal((await admin.query('SELECT FROM strategies WHERE tank_id=$1',[id])).rowCount,7);
    }
    for(let i=0;i<2;i++){await expire();assert.ok(await recoverPractice(api));}
    await expire();
    assert.equal(await resumePractice(api),false);
  }finally{
    await Promise.all([api?.end(),admin?.end()]);
    if(started)await stopLocalDatabase(server);
    await rm(dir,{recursive:true,force:true,maxRetries:4});
  }
});
