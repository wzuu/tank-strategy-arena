import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {drawFrontlineBot} from '../src/frontline-bots.mjs';
import crypto from 'node:crypto';
import {syncBuiltinESMExports} from 'node:module';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {gzipSync,gunzipSync} from 'node:zlib';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import {migrate} from '../src/migrate.mjs';
import {stopLocalDatabase} from '../src/stop-local-database.mjs';
import {frontlineApi,frontlineScope} from '../src/frontline-api.mjs';
import {createFrontlineMatch,advanceFrontlineMatch} from '../src/frontline-engine.mjs';
import {frontlineSettings,frontlineVersions} from '../src/frontline-versions.mjs';
import {simulate} from '../src/simulation.mjs';
import {HZ} from '../src/frontline-engine-combat.mjs';
import {frontlineExample,frontlineCommandExample} from '../src/frontline-rules.mjs';
import {parseStrategy} from '../src/validation.mjs';
import {getFrontlineState,saveFrontlineTeam,createFrontlineMatchJob,renameFrontlineTank} from '../src/frontline-store.mjs';
import {getFrontlineMatch,finishFrontlineSlice,frontlineAwards} from '../src/frontline-store-queue.mjs';
import {listPersonalHistory} from '../src/personal-history.mjs';
import {historyStats} from '../src/history-stats.mjs';

test('frontline file, roster, snapshot, wallet, replay ownership and retry use restricted PostgreSQL roles',{timeout:120000},async()=>{
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const dir=await mkdtemp(join(tmpdir(),'frontline-')),password=randomUUID();
  const server=new EmbeddedPostgres({databaseDir:join(dir,'pg'),user:'postgres',password,port,persistent:true,
    postgresFlags:['-h','127.0.0.1'],onLog:()=>{},onError:()=>{}});
  const connect=user=>new pg.Pool({user,password,port,database:'postgres',host:'127.0.0.1'});
  let admin,api,worker,started;
  try{
    await server.initialise();await server.start();started=true;admin=connect('postgres');
    await migrate(admin);
    await admin.query(`CREATE ROLE arena_api LOGIN PASSWORD '${password}';CREATE ROLE arena_worker LOGIN PASSWORD '${password}'`);
    await admin.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
    api=connect('arena_api');worker=connect('arena_worker');
    const player=async name=>{
      const user=randomUUID();
      await admin.query('INSERT INTO profiles(id,nickname,subject) VALUES($1::uuid,$2,$1::uuid::text)',[user,name]);
      const req={method:'POST',headers:{}};
      const source={name:'进攻',source:JSON.stringify(frontlineExample),modelVersion:'test-1'};
      const call=(body,r=req)=>frontlineApi({db:api,user,tool:user,path:'collection/files',req:r,readBody:async()=>body,throttle:async()=>{}});
      await assert.rejects(call({...source,source:'{"version":"polar-v1"}'}),{status:422});
      await assert.rejects(call(source,{method:'POST',headers:{'user-agent':'iPhone'}}),{status:403});
      const tactic={version:'frontline-v1',rules:[{when:[{field:'hp',op:'eq',value:1}],do:{move:'health',target:'weakest'}}],
        fallback:{move:'objective',target:'slot5'}};
      const f=await call({...source,source:JSON.stringify(tactic)});
      const library=await call(null,{method:'GET',headers:{}});
      assert.match(library.files[0].description,/取血包、争夺目标/);
      assert.match(library.files[0].targeting,/低血量的可见敌车、可见的敌方 5 号车/);
      const tanks=Array.from({length:5},(_,i)=>({slot:i+1,weapon:'shield',name:name+(i+1),fileId:f.id,pageId:1}));
      const body={name,passive:true,tanks};
      await assert.rejects(saveFrontlineTeam(api,user,{...body,tanks:tanks.map((t,i)=>i===4?{...t,fileId:randomUUID()}:t)}),{status:422});
      assert.equal((await getFrontlineState(api,user)).team,null);
      const attempts=await Promise.allSettled([saveFrontlineTeam(api,user,body),saveFrontlineTeam(api,user,body)]);
      assert.deepEqual(attempts.map(r=>r.status).sort(),['fulfilled','rejected']);
      assert.equal(attempts.find(r=>r.status==='rejected').reason.status,409);
      const current=attempts.find(r=>r.status==='fulfilled').value;
      assert.equal(current.team.tanks.length,5);
      assert.ok(current.team.tanks.every(t=>t.skinId==='dawn'));
      assert.equal(current.team.version,1);
      assert.equal(current.team.commandFileId,null);
      return {user,id:current.team.id,body};
    };
    const a=await player('甲队'),b=await player('乙队');
    const file=(user,method,path='',body={})=>frontlineApi({db:api,user,tool:user,
      path:'collection/files'+path,req:{method,headers:{}},readBody:async()=>body,throttle:async()=>{}});
    const commandBody={name:'分路指挥',source:JSON.stringify(frontlineCommandExample),modelVersion:'test-1'};
    assert.throws(()=>parseStrategy(commandBody.source),{status:422});
    assert.throws(()=>parseStrategy(commandBody.source,{allowPolar:true}),{status:422});
    assert.equal(frontlineScope('/frontline/collection/files','POST'),'strategies');
    assert.equal(frontlineScope('/frontline/collection/files/abc/versions','GET'),'strategy_read');
    assert.equal(frontlineScope('/frontline/team','POST'),'tanks');
    await assert.rejects(file(b.user,'POST','',{...commandBody,fileType:'tank'}),{status:422});
    await assert.rejects(file(b.user,'POST','',{...commandBody,source:'{"version":"frontline-command-v1"}'}),{status:422});
    const command=await file(b.user,'POST','',commandBody);
    assert.equal(command.fileType,'command');
    const commandPath='/'+command.id;
    assert.equal((await file(b.user,'GET',commandPath)).fileType,'command');
    await assert.rejects(file(a.user,'GET',commandPath+'/versions'),{status:404});
    await assert.rejects(file(a.user,'PATCH',commandPath,commandBody),{status:404});
    const tankId=b.body.tanks[0].fileId;
    await assert.rejects(file(b.user,'PATCH','/'+tankId,commandBody),{status:422});
    await assert.rejects(file(b.user,'PATCH',commandPath,{...commandBody,source:JSON.stringify(frontlineExample)}),{status:422});
    await assert.rejects(saveFrontlineTeam(api,a.user,{...a.body,version:1,commandFileId:command.id}),{status:422});
    await assert.rejects(saveFrontlineTeam(api,b.user,{...b.body,version:1,commandFileId:tankId}),{status:422});
    await assert.rejects(saveFrontlineTeam(api,b.user,{...b.body,version:1,
      tanks:b.body.tanks.map(t=>t.slot===5?{...t,fileId:command.id}:t)}),{status:422});
    const bound=await saveFrontlineTeam(api,b.user,{...b.body,version:1,commandFileId:command.id});
    assert.equal(bound.team.commandFileId,command.id);
    assert.equal(bound.team.commandVersion,command.revision);
    assert.equal(bound.team.command,undefined);
    await assert.rejects(file(b.user,'DELETE',commandPath),{status:409});
    const retained=await saveFrontlineTeam(api,b.user,{...b.body,version:bound.team.version});
    assert.equal(retained.team.commandFileId,command.id);
    await assert.rejects(renameFrontlineTank(api,b.user,{slot:1,name:'甲队１',requestId:randomUUID()}),
      {code:'23505',constraint:'frontline_tank_names'});
    await assert.rejects(renameFrontlineTank(api,b.user,{slot:1,name:'系统示例',requestId:randomUUID()}),
      {code:'23505',constraint:'tanks_reserved_name'});
    await admin.query('UPDATE polar_accounts SET rename_cards=1 WHERE user_id=$1',[a.user]);
    const rename={slot:1,name:'新名称',requestId:randomUUID()};
    await renameFrontlineTank(api,a.user,rename);await renameFrontlineTank(api,a.user,rename);
    assert.equal((await getFrontlineState(api,a.user)).renameCards,0);
    const submit={requestId:randomUUID()};
    const first=await createFrontlineMatchJob(api,a.user,submit,false);
    assert.equal((await getFrontlineState(api,a.user)).activeMatch.id,first.id);
    const second=await createFrontlineMatchJob(api,a.user,submit,false);
    assert.equal(first.id,second.id);
    const token=randomUUID();
    const {rows:[job]}=await worker.query("UPDATE frontline_matches SET status='running',lease_token=$2 WHERE id=$1 RETURNING *",[first.id,token]);
    assert.deepEqual(job.teams.map(t=>t.id),[a.id,b.id]);
    assert.deepEqual(job.teams[1].command,frontlineCommandExample);
    assert.equal(job.teams[1].commandVersion,command.revision);
    const replacement=await file(b.user,'PATCH',commandPath,{...commandBody,fileType:'command',
      source:JSON.stringify({...frontlineCommandExample,rules:[]})});
    assert.notEqual(replacement.revision,command.revision);
    assert.equal((await file(b.user,'GET',commandPath+'/versions')).versions.length,2);
    assert.equal((await getFrontlineState(api,b.user)).team.commandVersion,replacement.revision);
    const disabled=await saveFrontlineTeam(api,b.user,{...b.body,version:retained.team.version,commandFileId:null});
    assert.equal(disabled.team.commandFileId,null);
    await file(b.user,'DELETE',commandPath);
    await assert.rejects(saveFrontlineTeam(api,b.user,{...b.body,version:disabled.team.version,commandFileId:command.id}),{status:422});
    const opponentRead=await getFrontlineMatch(api,a.user,first.id,'frontline',true);
    assert.equal(opponentRead.commandVersion,null);
    assert.ok(!JSON.stringify(opponentRead).includes(command.id));
    const fresh=await getFrontlineMatch(api,b.user,first.id,'frontline',true);
    assert.equal(fresh.commandVersion,command.revision);
    assert.equal(fresh.role,'passive');
    assert.ok(!JSON.stringify(fresh).includes('strategyVersion'));
    await assert.rejects(getFrontlineMatch(api,randomUUID(),first.id,'frontline'),{status:404});
    const summary={winnerTeamId:a.id,score:{[a.id]:2,[b.id]:0},rounds:[{number:1},{number:2}]};
    const teamReviews=[a,b].map((p,i)=>({teamId:p.id,t:1,slot:1,ruleIndex:0,move:i?'objective':'hold',route:'direct',hp:3,
      visibleEnemies:[{id:'hidden'}],...(i?{order:{task:'anchor',reason:'following',plan:0,priority:1,route:'direct',position:{x:1,y:2},region:null,destination:{x:3,y:4}}}:{})}));
    const output={summary,replay:gzipSync('{}'),chunk:{frames:gzipSync('[]'),reviews:teamReviews.map(v=>gzipSync(JSON.stringify([{number:1,decisions:[v]}])))}};
    const report=(user,query='round=1&slot=1',tool=null,headers={})=>frontlineApi({db:api,user,tool,path:'matches/'+first.id+'/review',
      params:new URLSearchParams(query),req:{method:'GET',headers}});
    await assert.rejects(report(a.user),{status:404});
    assert.deepEqual((await Promise.all([finishFrontlineSlice(worker,job,output),finishFrontlineSlice(worker,job,output)])).sort(),[false,true]);
    const [winner,loser]=await Promise.all([a,b].map(p=>getFrontlineState(api,p.user)));
    assert.deepEqual([winner.coins,winner.xp,winner.team.elo,loser.coins,loser.xp,loser.team.elo],[100,120,1012,25,36,988]);
    const review=await getFrontlineMatch(api,b.user,first.id,'frontline',true);
    assert.deepEqual(review.review,[{number:1,decisions:[teamReviews[1]]},{number:2,decisions:[]}]);
    await assert.rejects(report(randomUUID()),{status:404});
    await assert.rejects(report(b.user,undefined,b.user),{status:404});
    await assert.rejects(report(b.user,undefined,null,{'user-agent':'Android'}),{status:403});
    for(const query of ['round=3&slot=1','round=1&slot=6','round=1&slot=1&after=-1','round=1&slot=1&after=2'])
      await assert.rejects(report(b.user,query),{status:422});
    const privatePanel=await report(b.user);
    assert.equal(privatePanel.commanded,true);
    assert.equal(privatePanel.decisions.length,1);
    assert.deepEqual(privatePanel.decisions[0].order,teamReviews[1].order);
    assert.doesNotMatch(JSON.stringify(privatePanel),/visibleEnemies|hidden|teamId|strategy|commandFileId/);
    assert.deepEqual((await report(b.user,'round=1&slot=2')).decisions,[]);
    assert.deepEqual((await report(b.user,'round=2&slot=1')).decisions,[]);
    assert.equal((await report(a.user)).decisions[0].move,'hold');
    assert.equal((await report(a.user)).commanded,false);
    const removed=new URLSearchParams({type:'all',frontline:'true',polar:'true',limit:10});
    await assert.rejects(listPersonalHistory(api,b.user,removed),{status:422});
    await assert.rejects(historyStats(api,b.user,removed),{status:422});
    const params=new URLSearchParams({type:'frontline',limit:10});
    const list=await listPersonalHistory(api,b.user,params);
    assert.equal(list.matches[0].opponent,'甲队');
    assert.equal((await historyStats(api,b.user,params)).totals.losses,1);
    // Archive an identifiable map revision and tuning; a later reference run must use the stored values.
    await admin.query(`UPDATE frontline_matches SET map_snapshot=jsonb_set(map_snapshot,'{name}','"归档版本"'),
      rules_snapshot=jsonb_set(rules_snapshot,'{rounds,seconds}','112') WHERE id=$1`,[first.id]);
    const replayed=await createFrontlineMatchJob(api,b.user,{requestId:randomUUID(),referenceId:first.id},true);
    const stream=(after,user=b.user,path='training/'+replayed.id+'/stream',tool=null)=>
      frontlineApi({db:api,user,tool,path,params:new URLSearchParams({after}),req:{method:'GET',headers:{}}});
    const archive=(after,round='2',user=b.user,tool=null,headers={})=>
      frontlineApi({db:api,user,tool,path:'training/'+replayed.id+'/stream',
        params:new URLSearchParams({after,round}),req:{method:'GET',headers}});
    await assert.rejects(archive(0),{status:404});
    await assert.rejects(stream(-1),{status:422});
    await assert.rejects(stream(1),{status:422});
    await assert.rejects(stream(0,a.user),{status:404});
    await assert.rejects(stream(0,b.user,'matches/'+replayed.id+'/stream'),{status:404});
    await assert.rejects(stream(0,b.user,undefined,b.user),{status:404});
    const {rows:[training]}=await admin.query('SELECT * FROM frontline_matches WHERE id=$1',[replayed.id]);
    assert.equal(training.rule_version,'frontline-v8');
    assert.deepEqual(training.rules_snapshot.overtimePolicy,frontlineSettings('frontline-v8').overtimePolicy);
    assert.deepEqual(training.teams,job.teams);assert.equal(training.seed,job.seed);
    assert.equal(training.rules_snapshot.rounds.seconds,112);
    assert.equal(training.map_snapshot.name,'归档版本');
    // A fresh OS process claims each slice. State, drawings and traces must survive its exit.
    const hold={version:'frontline-v1',rules:[],fallback:{move:'hold',fire:false}};
    for(const t of training.teams)for(const tank of t.slots)tank.strategy=hold;
    await admin.query('UPDATE frontline_matches SET teams=$2 WHERE id=$1',[replayed.id,JSON.stringify(training.teams)]);
    const env={...process.env,DATABASE_URL:'postgres://arena_worker:'+password+'@127.0.0.1:'+port+'/postgres'};
    const script="import {pool} from './src/db.mjs';import {processFrontlineSlice} from './src/frontline-store-queue.mjs';await processFrontlineSlice(pool);await pool.end();";
    const step=()=>promisify(execFile)(process.execPath,['-e',script],{env});
    await step();
    let partial=(await admin.query('SELECT segment,checkpoint,status FROM frontline_matches WHERE id=$1',[replayed.id])).rows[0];
    assert.equal(partial.segment,1);
    assert.equal(partial.status,'running');
    const underway=await getFrontlineMatch(api,b.user,replayed.id,'training');
    assert.deepEqual(Object.keys(underway.progress).sort(),['overtime','round','score','seconds']);
    assert.ok(underway.progress.seconds>0);
    assert.equal(JSON.parse(gunzipSync(partial.checkpoint)).round.frames.length,0);
    const opening=await stream(0);
    assert.equal(opening.cursor,1);assert.equal(opening.more,false);
    assert.equal(opening.status,'running');assert.equal(opening.result.map.name,'归档版本');
    assert.equal(opening.userTeamId,b.id);
    assert.equal(opening.result.rounds[0].frames[0].t,0);
    assert.equal(opening.result.rounds[0].frames.at(-1).t,12);
    assert.equal(opening.result.rounds[0].winnerTeamId,null);
    assert.doesNotMatch(JSON.stringify(opening),/"(?:userId|strategy|rules|talents|effects|ruleIndex|checkpoint|memory|review|lastKnown|command|commandFileId|commandVersion)"/);
    const waiting=await stream(opening.cursor);
    assert.equal(waiting.cursor,1);assert.equal(waiting.result,null);
    await step();
    assert.equal((await admin.query('SELECT segment FROM frontline_matches WHERE id=$1',[replayed.id])).rows[0].segment,2);
    const {processFrontlineSlice}=await import('../src/frontline-store-queue.mjs');
    for(let i=0;i<64;i++){
      if(!await processFrontlineSlice(worker))break;
    }
    const finished=await getFrontlineMatch(api,b.user,replayed.id,'training');
    assert.equal(finished.status,'completed');
    assert.equal(finished.result.map.name,'归档版本');
    assert.ok(finished.result.rounds.every(r=>r.duration===112));
    assert.equal(finished.coins,0);assert.equal(finished.xp,0);
    assert.ok(finished.result.rounds.every(r=>r.frames.length>1 && r.events.length>0));
    assert.deepEqual((await getFrontlineState(api,b.user)).coins,25);
    const repeated=await stream(0);
    assert.equal(repeated.more,true);assert.equal(repeated.status,'running');
    assert.deepEqual(repeated.result,opening.result);
    const rounds=opening.result.rounds;
    let page=repeated;
    while(page.more){
      const next=await stream(page.cursor);
      assert.ok(next.cursor>page.cursor && next.cursor<=page.cursor+2);
      if(page.cursor===1)assert.equal(next.cursor,2);
      for(const part of next.result.rounds){
        const prior=rounds[part.number-1];
        if(!prior)rounds.push(part);
        else rounds[part.number-1]={...part,frames:prior.frames.concat(part.frames),events:prior.events.concat(part.events)};
      }
      if(next.more && rounds.length>1){
        assert.ok(rounds[0].winnerTeamId);
        assert.equal(rounds[0].attackerId,rounds[1].defenderId);
        assert.equal(rounds.at(-1).winnerTeamId,null);
        assert.equal(next.result.winnerTeamId,null);
      }
      page=next;
    }
    assert.equal(page.status,'completed');
    assert.deepEqual({...page.result,rounds},finished.result);
    assert.equal((await stream(page.cursor)).result,null);
    // The second round starts in segment 3, after 12+60+40 seconds.
    // No first-round frames, sounds or private data are needed for it.
    await assert.rejects(archive(0,'2',a.user),{status:404});
    await assert.rejects(archive(0,'2',b.user,b.user),{status:404});
    await assert.rejects(archive(0,'2',b.user,null,{'user-agent':'Android'}),{status:403});
    for(const n of ['','0','4','2.1','NaN'])await assert.rejects(archive(0,n),{status:422});
    await assert.rejects(archive(1),{status:422});
    const selected=await archive(0);
    assert.equal(selected.cursor,3);
    assert.deepEqual(selected.result.rounds[0],{...finished.result.rounds[0],frames:[],events:[]});
    assert.equal(selected.result.rounds[1].frames[0].t,0);
    assert.equal(selected.result.rounds[1].frames.at(-1).t,20);
    assert.equal(selected.result.rounds[1].winnerTeamId,null);
    assert.equal(selected.result.winnerTeamId,null);
    assert.deepEqual([selected.coins,selected.xp],[0,0]);
    assert.doesNotMatch(JSON.stringify(selected),/"(?:userId|strategy|command|review|decisions|checkpoint|memory|talents|ruleIndex)"/);
    const rest=finished.result.rounds.map(()=>({frames:[],events:[]}));
    let part=selected;
    while(true){
      for(const r of part.result.rounds){
        rest[r.number-1].frames.push(...r.frames);
        rest[r.number-1].events.push(...r.events);
      }
      if(!part.more)break;
      const next=await archive(part.cursor);
      assert.equal(next.cursor,part.cursor+1);
      part=next;
    }
    assert.deepEqual(part.result.rounds.map((r,i)=>({...r,...rest[i]})),
      finished.result.rounds.map((r,i)=>i?r:{...r,frames:[],events:[]}));
    assert.deepEqual(part.result.score,finished.result.score);
    assert.equal(part.result.winnerTeamId,finished.result.winnerTeamId);
    const tied=await createFrontlineMatchJob(api,b.user,{requestId:randomUUID(),referenceId:first.id,mapId:'salt-court'},true);
    const legacy=frontlineSettings('frontline-v4');
    const disputed=createFrontlineMatch({seed:7,mapId:'salt-court',teams:training.teams,rulesSnapshot:legacy});
    disputed.round.tick=120*HZ-1;
    for(const color of ['red','blue']){
      const t=disputed.round.tanks.find(t=>t.color===color);
      t.x=disputed.map.target.x+(color==='red'?-2:2);t.y=disputed.map.target.y;
    }
    await admin.query('UPDATE frontline_matches SET checkpoint=$2,rule_version=$3,rules_snapshot=$4 WHERE id=$1',
      [tied.id,gzipSync(JSON.stringify(disputed)),legacy.version,legacy]);
    await step();
    const extra=await getFrontlineMatch(api,b.user,tied.id,'training',true);
    assert.equal(extra.status,'running');assert.equal(extra.progress.overtime,true);
    assert.ok(extra.progress.seconds>120);
    assert.deepEqual(extra.result,null);assert.equal(extra.xp,0);
    const overtime=await stream(0,b.user,'training/'+tied.id+'/stream');
    assert.equal(overtime.status,'running');
    assert.equal(overtime.result.rounds[0].winnerTeamId,null);
    assert.equal(overtime.progress.overtime,true);
    assert.equal(overtime.progress.seconds,overtime.result.rounds[0].frames.at(-1).t);
    // A full minute of proven, permanent hold is terminal. It retains the
    // original checkpoint and the final frame but can never enter settlement.
    await step();
    const stopped=await stream(1,b.user,'training/'+tied.id+'/stream');
    assert.equal(stopped.status,'stalled');
    assert.equal(stopped.result.winnerTeamId,null);
    assert.equal(stopped.progress.reason,'permanent-hold');
    assert.equal(stopped.progress.seconds,180);
    await step();
    const frozen=await admin.query(`SELECT status,segment,lease_token,completed_at,summary,checkpoint IS NOT NULL AS saved
      FROM frontline_matches WHERE id=$1`,[tied.id]);
    assert.deepEqual(frozen.rows[0],{status:'stalled',segment:2,lease_token:null,completed_at:null,summary:null,saved:true});
    const peaceful=await createFrontlineMatchJob(api,a.user,{requestId:randomUUID()},false);
    const ledger=async()=>Promise.all([a,b].map(async p=>{
      const view=await getFrontlineState(api,p.user);
      return [view.coins,view.xp,view.team.elo];
    }));
    const balances=await ledger();
    await admin.query('UPDATE frontline_matches SET checkpoint=$2,map_id=$3,map_snapshot=$4,rule_version=$5,rules_snapshot=$6 WHERE id=$1',
      [peaceful.id,gzipSync(JSON.stringify(disputed)),disputed.map.id,disputed.map,legacy.version,legacy]);
    await step();await step();await step();
    const noResult=await getFrontlineMatch(api,a.user,peaceful.id,'frontline',true);
    assert.equal(noResult.status,'stalled');
    assert.equal(noResult.result,null);
    assert.deepEqual([noResult.coins,noResult.xp],[0,0]);
    assert.deepEqual(await ledger(),balances);
    await admin.query('UPDATE frontline_teams SET elo=2000 WHERE id=$1',[b.id]);
    // Force the final random bucket without changing production matchmaking.
    const originalInt=crypto.randomInt;
    let solo;
    try{
      crypto.randomInt=(...args)=>args.length===1?args[0]-1:originalInt(...args);
      syncBuiltinESMExports();
      solo=await createFrontlineMatchJob(api,a.user,{requestId:randomUUID()},false);
    }finally{crypto.randomInt=originalInt;syncBuiltinESMExports();}
    const {rows:[bot]}=await admin.query('SELECT teams FROM frontline_matches WHERE id=$1',[solo.id]);
    assert.deepEqual(bot.teams[1],drawFrontlineBot(5));
    const trial=await createFrontlineMatchJob(api,a.user,{seed:5,requestId:randomUUID()},true);
    const {rows:[sixth]}=await admin.query('SELECT teams FROM frontline_matches WHERE id=$1',[trial.id]);
    assert.deepEqual(sixth.teams[1],bot.teams[1]);
    assert.equal(bot.teams[1].userId,null);assert.equal(bot.teams[1].slots.length,5);
    assert.deepEqual(frontlineAwards(bot.teams,bot.teams[1].id),[{user:a.user,coins:50,xp:72,change:0}]);
    const c=await player('丙队');
    const pair=async (bElo,cElo)=>{
      await admin.query('UPDATE frontline_teams SET elo=CASE id WHEN $1 THEN $3::float8 WHEN $2 THEN $4::float8 ELSE elo END',
        [b.id,c.id,bElo,cElo]);
      const game=await createFrontlineMatchJob(api,a.user,{requestId:randomUUID()},false);
      return (await getFrontlineMatch(api,a.user,game.id,'frontline')).teams[1].id;
    };
    assert.equal(await pair(1112,1113),b.id);
    assert.equal(await pair(1212,1213),b.id);
    assert.equal(await pair(1413,1412),c.id);
    assert.ok(![b.id,c.id].includes(await pair(1413,1414)));
    assert.equal(frontlineScope('/frontline/matches','POST'),'frontline_match');

    async function finishGame(id,winner,roundCount){
      const {rows:[claimed]}=await worker.query("UPDATE frontline_matches SET status='running',lease_token=$2 WHERE id=$1 RETURNING *",[id,randomUUID()]);
      const score=Object.fromEntries(claimed.teams.map(t=>[t.id,t.id===winner?2:roundCount-2]));
      const rounds=Array.from({length:roundCount},(_,i)=>({number:i+1}));
      const out={summary:{winnerTeamId:winner,score,rounds},replay:gzipSync(JSON.stringify({rounds})),
        chunk:{frames:gzipSync('[]'),reviews:[null,null]}};
      assert.equal(await finishFrontlineSlice(worker,claimed,out),true);
      assert.equal(await finishFrontlineSlice(worker,claimed,out),false);
    }
    await admin.query('UPDATE frontline_teams SET elo=1000,passive=(id=$1) WHERE id IN ($1,$2,$3)',[b.id,a.id,c.id]);
    for(const count of [2,3]){
      const game=await createFrontlineMatchJob(api,a.user,{requestId:randomUUID()},false);
      const before=await Promise.all([a,b].map(p=>getFrontlineState(api,p.user)));
      await finishGame(game.id,b.id,count);
      const after=await Promise.all([a,b].map(p=>getFrontlineState(api,p.user)));
      assert.deepEqual(after.map((t,i)=>[t.coins-before[i].coins,t.xp-before[i].xp]),[[50,72],[50,60]]);
    }
    assert.ok(bot.teams[1].slots.every(t=>t.level===30 && Object.values(t.talents).reduce((s,n)=>s+n,0)===30));
    const beforeBot=await getFrontlineState(api,a.user);
    await finishGame(solo.id,a.id,3);
    const afterBot=await getFrontlineState(api,a.user);
    assert.deepEqual([afterBot.coins-beforeBot.coins,afterBot.xp-beforeBot.xp,afterBot.team.elo-beforeBot.team.elo],[100,120,0]);
    assert.equal((await worker.query('SELECT FROM frontline_entries WHERE match_id=$1',[solo.id])).rowCount,1);

    // Produce a real tied score, then carry a permanent contest through the
    // deadline in a new worker. A duplicate delivery must not credit twice.
    const final=await createFrontlineMatchJob(api,a.user,{requestId:randomUUID()},false);
    const {rows:[claim]}=await worker.query("UPDATE frontline_matches SET status='running',lease_token=$2 WHERE id=$1 RETURNING *",[final.id,randomUUID()]);
    assert.equal(claim.rule_version,'frontline-v8');
    assert.deepEqual(claim.teams.map(t=>t.id),[a.id,b.id]);
    const game=createFrontlineMatch({teams:training.teams,firstAttack:a.id,seed:7,mapId:'salt-court',rulesSnapshot:claim.rules_snapshot});
    advanceFrontlineMatch(game,240*HZ);
    assert.equal(game.round.number,3);
    for(const t of game.round.tanks.filter(t=>t.slot===1)){
      t.x=game.map.target.x+(t.color==='red'?-2:2);t.y=game.map.target.y;
    }
    advanceFrontlineMatch(game,300*HZ);
    assert.equal(game.round.rapidFire,true);
    const out=await simulate(frontlineVersions[claim.rule_version].runner,{teams:game.teams,checkpoint:gzipSync(JSON.stringify(game))});
    assert.equal(out.summary.rounds[2].reason,'overtime-limit');
    assert.equal(out.summary.winnerTeamId,b.id);
    const beforeFinal=await ledger();
    assert.equal(await finishFrontlineSlice(worker,claim,out),true);
    assert.equal(await finishFrontlineSlice(worker,claim,out),false);
    const afterFinal=await ledger();
    assert.deepEqual(afterFinal.map(([coins,xp],i)=>[coins-beforeFinal[i][0],xp-beforeFinal[i][1]]),[[50,72],[50,60]]);
    const details=await getFrontlineMatch(api,a.user,final.id,'frontline');
    assert.equal(details.result.overtimePolicy.limitSeconds,330);
    assert.deepEqual(details.result.score,{[a.id]:1,[b.id]:2});

    // The new garage may replace our team on an archived reference. Recompute
    // only our bonuses using the archived table, keeping the other side intact.
    await admin.query(`UPDATE frontline_matches SET rule_version='frontline-v5',rules_snapshot=$2 WHERE id=$1`,
      [final.id,frontlineSettings('frontline-v5')]);
    const archivedTrial=await createFrontlineMatchJob(api,a.user,{requestId:randomUUID(),referenceId:final.id,useCurrentTeam:true},true);
    const {rows:[saved]}=await admin.query('SELECT teams,rules_snapshot FROM frontline_matches WHERE id=$1',[archivedTrial.id]);
    assert.equal(saved.rules_snapshot.equipment.shotgun.range,12);
    assert.deepEqual(saved.teams[1],claim.teams[1]);
    for(const slot of saved.teams[0].slots){
      assert.equal(slot.effectVersion,'frontline-talents-v2');
      assert.equal(slot.effects.turretTurn,undefined);
    }
  }finally{
    if(started)await stopLocalDatabase(server,api,worker,admin);
    await rm(dir,{recursive:true,force:true,maxRetries:4});
  }
});
