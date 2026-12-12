import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import {migrate} from '../src/migrate.mjs';
import {editPolarCollection} from '../src/polar-garage.mjs';
import {drawPolarBots} from '../src/polar-bots.mjs';
import {seedAndUpgradePolarGarage} from './polar-upgrade-fixture.mjs';
import {stopLocalDatabase} from '../src/stop-local-database.mjs';
import {EXAMPLE,LEGACY_EXAMPLE} from '../src/strategy-spec.mjs';
import {createPolarMatch,failPolarMatch,getPolarAccount,getPolarHistory,getPolarMatch,leasePolarMatch,polarAwards,purchasePolarItem,
  readPolarOffline,savePolarConfig,savePolarPage,settlePolarMatch} from '../src/polar-store.mjs';

test('six-way awards keep partial coins and XP, and Elo uses the frozen five-opponent expectation',()=>{
  const participants=Array.from({length:6},(_,slot)=>({slot,elo:1000,role:slot===0?'active':'passive'}));
  const standings=[1,1,3,4,5,6].map((place,slot)=>({place,slot,score:0}));
  const awards=polarAwards(participants,standings,7200);
  assert.deepEqual([awards[0].coinUnits,awards[1].coinUnits,awards[0].xpUnits,awards[1].xpUnits],[95*120,47.5*120,96*120,48*120]);
  assert.equal(awards[0].soloWin,false);
  assert.ok(Math.abs(awards.reduce((sum,p)=>sum+p.eloDelta,0))<1e-10);
  standings[1].place=2;
  assert.equal(polarAwards(participants,standings,599)[0].coinUnits,92*120);
  assert.equal(polarAwards(participants,standings,7200)[0].coinUnits,104*120);
  participants[0].role='passive';
  assert.equal(polarAwards(participants,standings,14400)[0].coinUnits,52*120);
});

test('polar wallets, offline matching, versioned snapshots, six-seat privacy and filtered lifetime records', {timeout:150000},async()=>{
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const dir=await mkdtemp(join(tmpdir(),'polar-store-')),password=randomUUID();
  const postgres=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:true,
    postgresFlags:['-h','127.0.0.1'],onLog:()=>{},onError:()=>{}});
  const connect=user=>new pg.Pool({host:'127.0.0.1',port,user,password,database:'postgres'});
  let admin,api,worker,started=false;
  try{
    await postgres.initialise();
    await postgres.start();started=true;
    admin=connect('postgres');
    await seedAndUpgradePolarGarage(admin,migrate);await migrate(admin);
    await admin.query(`CREATE ROLE arena_api LOGIN PASSWORD '${password}'; CREATE ROLE arena_worker LOGIN PASSWORD '${password}'`);
    await admin.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
    api=connect('arena_api');worker=connect('arena_worker');
    async function newPlayer(label){
      const user=randomUUID();
      await admin.query('INSERT INTO profiles(id,nickname,subject) VALUES($1,$2,$3)',[user,label,user]);
      const file=await editPolarCollection(api,user,'files',null,'POST',{name:label,source:JSON.stringify(EXAMPLE)});
      const tank=await editPolarCollection(api,user,'tanks',null,'POST',{name:label,fileId:file.id});
      return {user,tankId:tank.id,strategyId:file.id,pageId:1};
    }
    const a=await newPlayer('甲'),b=await newPlayer('乙');
    const account=(await Promise.all([getPolarAccount(api,a.user),getPolarAccount(api,a.user)]))[0];
    assert.deepEqual([account.level,account.xp,account.coins,account.pages.length,account.config.passive],[1,0,0,3,false]);
    await assert.rejects(savePolarPage(api,a.user,2,{nodes:{fire1:2},version:1}),{status:422});
    const writes=await Promise.allSettled([1,2].map(()=>savePolarPage(api,a.user,2,{name:'方案',nodes:{fire1:1},version:1})));
    assert.equal(writes.filter(s=>s.status==='fulfilled').length,1);
    assert.equal(writes.find(s=>s.status==='rejected').reason.status,409);
    assert.equal((await savePolarConfig(api,a.user,{...a,pageId:2})).passive,true);
    await savePolarConfig(api,b.user,b);
    const firstId=randomUUID(),secondId=randomUUID();
    const [first,other]=await Promise.all([createPolarMatch(api,a.user,{requestId:firstId}),createPolarMatch(api,b.user,{requestId:secondId})]);
    assert.equal(first.id,other.id);
    await admin.query('UPDATE polar_accounts SET rename_cards=1 WHERE user_id=$1',[a.user]);
    await editPolarCollection(api,a.user,'tanks',a.tankId,'PATCH',{name:'甲升级'});
    const newer=await editPolarCollection(api,a.user,'files',a.strategyId,'PATCH',{source:JSON.stringify(EXAMPLE),versionName:'改版一'});
    const job=await leasePolarMatch(worker);
    assert.equal(job.participants.length,6);
    const originals=job.participants.filter(p=>p.role==='system');
    assert.equal(originals.length,4);
    const drawn=drawPolarBots(job.seed,4);
    originals.forEach((p,i)=>{
      assert.ok(['新手','入门','一般'].includes(p.difficulty));
      for(const key of ['botId','difficulty','strategyVersion','strategy','talents'])assert.deepEqual(p[key],drawn[i][key]);
    });
    assert.ok(originals.every(p=>p.level===30 && p.botId && p.strategy.version==='polar-v1' &&
      Object.values(p.talents).reduce((a,b)=>a+b,0)===30));
    assert.ok(job.participants.filter(p=>p.userId).every(p=>p.level===1));
    assert.equal(new Set(job.participants.map(p=>p.name)).size,6);
    const aSlot=job.participants.findIndex(p=>p.userId===a.user), bSlot=job.participants.findIndex(p=>p.userId===b.user);
    assert.equal(job.participants[aSlot].talents.fire1,1);
    assert.equal(job.participants[aSlot].name,'甲');
    assert.notEqual(job.participants[aSlot].strategyVersion,newer.revision);
    await savePolarPage(api,a.user,2,{version:2,nodes:{body1:1}});
    const result={durationTicks:7200,standings:job.participants.map(({slot})=>({slot,score:0,place:slot<2?1:slot+1})),
      frames:[{tick:60}],events:[],decisions:job.participants.map(p=>[{privateFor:p.slot}])};
    assert.equal(await settlePolarMatch(worker,job,result),true);
    assert.equal(await settlePolarMatch(worker,job,result),false);
    const active=job.participants[0].userId,passive=job.participants[1].userId;
    assert.equal((await getPolarAccount(api,active)).coins,95);
    assert.equal((await getPolarAccount(api,passive)).coins,47.5);
    assert.deepEqual(await readPolarOffline(api,passive),{games:1,coins:47.5,xp:48});
    assert.equal((await readPolarOffline(api,passive)).games,0);
    assert.equal((await createPolarMatch(api,b.user,{requestId:secondId})).status,'completed');
    const record=await getPolarMatch(api,b.user,first.id);
    assert.deepEqual(record.decisions,[{privateFor:bSlot}]);
    assert.equal(record.loadout.strategyVersion,job.participants[bSlot].strategyVersion);
    assert.equal((await getPolarMatch(api,a.user,first.id)).loadout.talents.fire1,1);
    assert.ok(record.participants.every(p=>!('strategy' in p)&&!('elo' in p)));
    await assert.rejects(getPolarMatch(api,randomUUID(),first.id),{status:404});
    await assert.rejects(getPolarMatch(api,a.user,first.id,'polar-training'),{status:404});
    const history=(await getPolarHistory(api,a.user)).matches[0];
    assert.deepEqual(history.systemTanks,originals.map(p=>p.name));
    assert.deepEqual(history.systemOpponents,originals.map(({slot,name,botId,difficulty})=>({slot,name,botId,difficulty})));
    const recordedBots=record.participants.filter(p=>p.role==='system');
    assert.deepEqual(recordedBots.map(p=>[p.botId,p.name,p.level]),originals.map(p=>[p.botId,p.name,30]));
    assert.deepEqual(recordedBots.map(p=>p.difficulty),originals.map(p=>p.difficulty));
    assert.ok(record.participants.filter(p=>p.role!=='system').every(p=>p.difficulty===null));
    const {rows:[ledger]}=await admin.query("SELECT count(*)::int AS total, coalesce(sum(coin_units),0)::int AS coins,coalesce(sum(xp_units),0)::int AS xp FROM polar_entries WHERE match_id=$1 AND role='system'",[first.id]);
    assert.deepEqual(ledger,{total:4,coins:0,xp:0});
    // A historical match may predate this roster. Trials must reuse precisely
    // the stored system version, level, talents and strategy from that match.
    const legacy={...originals[0],name:'系统示例',level:1,talents:{},strategy:LEGACY_EXAMPLE,strategyVersion:'builtin-example-v1'};
    delete legacy.botId;delete legacy.difficulty;
    // An archived opponent can also carry a current identity but predate difficulty tiers.
    delete originals[1].difficulty;
    await admin.query('UPDATE polar_entries SET snapshot=$3 WHERE match_id=$1 AND slot=$2',[first.id,originals[1].slot,originals[1]]);
    await admin.query('UPDATE polar_entries SET snapshot=$3 WHERE match_id=$1 AND slot=$2',[first.id,legacy.slot,legacy]);
    const old=(await getPolarMatch(api,a.user,first.id)).participants[legacy.slot];
    assert.equal(old.name,'系统示例');assert.equal(old.role,'system');assert.equal(old.botId,null);
    assert.equal(old.difficulty,null);
    assert.equal((await getPolarMatch(api,a.user,first.id)).participants[originals[1].slot].difficulty,null);
    assert.equal((await getPolarHistory(api,a.user)).matches[0].systemOpponents[1].difficulty,null);
    const training=await createPolarMatch(api,a.user,{requestId:randomUUID(),referenceId:first.id},{training:true});
    let trial=await leasePolarMatch(worker);
    assert.equal(training.seed,first.seed);
    assert.equal(trial.participants[aSlot].talents.body1,1);
    assert.deepEqual(trial.participants[bSlot].strategy,job.participants[bSlot].strategy);
    assert.deepEqual(trial.participants[legacy.slot],legacy);
    for(const p of originals.slice(1))assert.deepEqual(trial.participants[p.slot],p);
    await failPolarMatch(worker,trial);
    const retry=await leasePolarMatch(worker);
    assert.notEqual(retry.leaseToken,trial.leaseToken);
    assert.equal(await settlePolarMatch(worker,trial,result),false);
    const wallets=() => admin.query('SELECT user_id,coin_units,xp_units,elo FROM polar_accounts ORDER BY user_id').then(r=>r.rows);
    const before=await wallets();
    assert.equal(await settlePolarMatch(worker,retry,result),true);
    assert.deepEqual(await wallets(),before);
    await assert.rejects(getPolarMatch(api,b.user,training.id),{status:404});
    assert.equal((await getPolarHistory(api,a.user)).stats.polar.games,1);
    const current=new URLSearchParams({sameLoadout:'true',limit:'30'});
    assert.equal((await getPolarHistory(api,a.user,current)).matches.length,0);
    assert.equal((await getPolarHistory(api,b.user,current)).matches.length,1);
    await savePolarConfig(api,b.user,{...b,passive:false});
    const solo=await createPolarMatch(api,a.user,{requestId:randomUUID()});
    const single=await leasePolarMatch(worker);
    assert.equal(single.id,solo.id);
    assert.equal(single.participants.filter(p=>p.role==='system').length,5);
    assert.equal(new Set(single.participants.map(p=>p.name)).size,6);
    assert.ok(single.participants.every(p=>p.elo===single.participants[0].elo));
    assert.ok(single.participants.slice(1).every(p=>p.level===30));
    // Simulate a process dying during its third attempt. Release the formal slot.
    await admin.query("UPDATE polar_matches SET attempts=3,lease_until=now()-interval '1 minute' WHERE id=$1",[single.id]);
    assert.equal(await leasePolarMatch(worker),null);
    assert.equal((await getPolarMatch(api,a.user,single.id)).status,'invalid');
    await assert.rejects(purchasePolarItem(api,a.user,{kind:'page',requestId:randomUUID()}),{status:409});
    await admin.query('UPDATE polar_accounts SET coin_units=100000*120 WHERE user_id=$1',[a.user]);
    const purchase={kind:'skin',skinId:'aurora',requestId:randomUUID()};
    const buys=await Promise.all([purchasePolarItem(api,a.user,purchase),purchasePolarItem(api,a.user,purchase)]);
    assert.equal(buys[1].coins,93700);
    await editPolarCollection(api,a.user,'tanks',a.tankId,'PATCH',{skin:'aurora'});
    const tank2=await editPolarCollection(api,a.user,'tanks',null,'POST',{name:'丙',fileId:a.strategyId});
    await savePolarConfig(api,a.user,{tankId:tank2.id,pageId:1});
    assert.equal((await savePolarConfig(api,a.user,a)).skinId,'aurora');
    const duplicate=await Promise.all([1,2].map(()=>purchasePolarItem(api,a.user,{kind:'page',pageId:4,requestId:randomUUID()})));
    assert.ok(duplicate.every(p=>p.pages.length===4&&p.coins===93700-8888));
    for(let i=5;i<=10;i++)assert.equal((await purchasePolarItem(api,a.user,{kind:'page',pageId:i,requestId:randomUUID()})).pages.length,i);
    await assert.rejects(purchasePolarItem(api,a.user,{kind:'page',requestId:randomUUID()}),{status:409});
    await admin.query(`WITH more AS (INSERT INTO polar_matches(id,owner_id,request_id,request_body,mode,rule_version,seed,status,completed_at)
      SELECT gen_random_uuid(),$1,gen_random_uuid(),'{}','polar','polar-v1',n,'completed',now()+n*interval '1 second' FROM generate_series(1,210) n
      RETURNING id,seed) INSERT INTO polar_entries(match_id,slot,role,snapshot,user_id,place,solo_win,score,coin_units,xp_units)
      SELECT id,0,CASE WHEN seed>200 THEN 'active' ELSE 'passive' END,'{}',$1,1,seed<=10,12,0,0 FROM more`,[a.user]);
    const all=await getPolarHistory(api,a.user,new URLSearchParams({page:20}));
    assert.equal(all.total,200);assert.equal(all.matches.length,10);assert.deepEqual(all.stats.polar,{wins:10,games:211});
    const activeOnly=await getPolarHistory(api,a.user,new URLSearchParams({filter:'active'}));
    assert.equal(activeOnly.total,10+(active===a.user?1:0));assert.equal(all.stats.ranked.games,0);
    // Six equally eligible humans compete for five slots. Within a band, a recently
    // encountered opponent loses to distinct new ones, regardless of the random seed.
    await admin.query("UPDATE polar_accounts SET elo=1000,xp_units=0 WHERE user_id=ANY($1)",[[a.user,b.user]]);
    await savePolarConfig(api,b.user,{...b,passive:true});
    const fresh=[];
    for(const label of ['丁','戊','己','庚','辛']){
      const human=await newPlayer(label);
      await savePolarConfig(api,human.user,human);fresh.push(human.user);
    }
    // Exercise the four-human boundary with exactly the same eligible people
    // before and after changing only the initiator's Elo and account level.
    await admin.query('UPDATE polar_accounts SET passive=false WHERE user_id=ANY($1)',[fresh.slice(2)]);
    async function drawFour(){
      const trial=await createPolarMatch(api,a.user,{requestId:randomUUID(),seed:4163},{training:true});
      const {rows}=await admin.query('SELECT snapshot FROM polar_entries WHERE match_id=$1 ORDER BY slot',[trial.id]);
      await admin.query("UPDATE polar_matches SET status='invalid' WHERE id=$1",[trial.id]);
      return rows.map(r=>r.snapshot);
    }
    const four=await drawFour();
    assert.equal(four.filter(p=>p.userId).length,4);
    assert.equal(four.filter(p=>p.botId).length,2);
    await admin.query('UPDATE polar_accounts SET elo=1150,xp_units=3880*120 WHERE user_id=$1',[a.user]);
    const changed=await drawFour();
    assert.notEqual(changed[0].level,four[0].level);
    assert.notEqual(changed[0].elo,four[0].elo);
    assert.deepEqual(changed.filter(p=>p.botId).map(p=>p.botId),four.filter(p=>p.botId).map(p=>p.botId));
    await admin.query('UPDATE polar_accounts SET elo=1000,xp_units=0 WHERE user_id=$1',[a.user]);
    await admin.query('UPDATE polar_accounts SET passive=true WHERE user_id=ANY($1)',[fresh.slice(2)]);
    // Record the repeated opponent among the last three real games.
    await admin.query("UPDATE polar_matches SET completed_at=now()+interval '1 hour' WHERE id=$1",[first.id]);
    await createPolarMatch(api,a.user,{requestId:randomUUID()});
    const draw=await leasePolarMatch(worker);
    assert.deepEqual(draw.participants.slice(1).map(p=>p.userId).sort(),fresh.sort());
    assert.equal(draw.participants.filter(p=>p.role==='system').length,0);
    await admin.query("UPDATE polar_matches SET status='invalid' WHERE id=$1",[draw.id]);
    // Beyond 400 Elo no candidate is eligible, even when there are open seats.
    await admin.query("UPDATE polar_accounts SET elo=1401 WHERE user_id=ANY($1)",[fresh]);
    await createPolarMatch(api,a.user,{requestId:randomUUID()});
    const wide=await leasePolarMatch(worker);
    assert.equal(wide.participants.filter(p=>p.userId).length,2);
    assert.equal(wide.participants[1].userId,b.user);
    await admin.query("UPDATE polar_matches SET status='invalid' WHERE id=$1",[wide.id]);
    await admin.query('UPDATE polar_files SET deleted=true WHERE id=$1',[a.strategyId]);
    assert.equal((await getPolarAccount(api,a.user)).config.valid,false);
    await assert.rejects(createPolarMatch(api,a.user,{requestId:randomUUID()}),{status:409});
    assert.deepEqual((await getPolarMatch(api,a.user,first.id)).decisions,[{privateFor:aSlot}]);
  }finally{
    await Promise.all([api?.end(),worker?.end(),admin?.end()]);
    if(started)await stopLocalDatabase(postgres);
    await rm(dir,{recursive:true,force:true,maxRetries:4});
  }
});
