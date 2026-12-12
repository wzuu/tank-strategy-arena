import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {testSeasonArchives} from './season-archive-fixture.mjs';
import {prepareStrategyReceiptUpgrade} from './strategy-receipt-upgrade.mjs';

export async function testLegacyUpgrade(admin,connectionString,migrate) {
  await admin.query('CREATE DATABASE upgrade_test');
  const db=new pg.Pool({connectionString});
  try {
    await db.query(await readFile(new URL('../src/001.sql',import.meta.url),'utf8'));
    await db.query('CREATE TABLE arena_migrations(version integer PRIMARY KEY); INSERT INTO arena_migrations VALUES(1)');
    const match=randomUUID();
    await db.query("INSERT INTO matches(id,season,engine_version,rule_version,seed) VALUES($1,'old','old','old',1)",[match]);
    for (const slot of [0,1,2]) {
      const user=randomUUID(),tank=randomUUID(),version=randomUUID();
      await db.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[user,'legacy-'+slot,'相同且超过八个字符的旧昵称']);
      await db.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,$3)',[tank,user,slot===2?'doubao2.1':'prior tank']);
      await db.query("INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,'old','hash','{}')",[version,tank]);
      if (slot<2) {
        await db.query("INSERT INTO entries VALUES($1,$2,$3,$4,$5,'prior tank')",[match,slot,user,tank,version]);
      } else {
        await db.query("INSERT INTO queue(user_id,tank_id,strategy_id,season) VALUES($1,$2,$3,'old')",[user,tank,version]);
      }
    }
    const entries=await db.query('SELECT * FROM entries ORDER BY slot');
    await migrate(db);
    await migrate(db);
    assert.deepEqual((await db.query('SELECT version FROM arena_migrations ORDER BY version')).rows.map(row=>row.version),[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46]);
    assert.deepEqual((await db.query("SELECT DISTINCT name FROM strategy_files")).rows,[{name:"策略1"}]);
    assert.equal((await db.query('SELECT 1 FROM queue')).rowCount,0);
    assert.deepEqual((await db.query('SELECT id,status,kind FROM matches')).rows,[{id:match,status:'queued',kind:'legacy'}]);
    const unknown={ranked_coins:null,ranked_xp_units:null,tank_color:null,bullet_color:null,match_place:null,match_score:null,match_score_sixths:null,bot_key:null,bot_version:null,rank_before:null,rank_after:null,rating_before:null,rating_after:null,decision_review:null,points_before:null,points_after:null};
    assert.deepEqual((await db.query('SELECT * FROM entries ORDER BY slot')).rows,entries.rows.map(entry=>({...entry,...unknown,skin:null,file_revision:entry.strategy_id})));
    assert.equal((await db.query('SELECT DISTINCT arena_name_key(nickname) FROM profiles WHERE length(nickname)<=8')).rowCount,3);
    assert.equal((await db.query('SELECT DISTINCT arena_name_key(name) FROM tanks WHERE NOT reserved_tank_name(name)')).rowCount,3);
    const insert=(mode,kind,system)=>db.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,ranking_mode,kind,system_opponent)
      VALUES($1,'fixture','test','test',1,$2,$3,$4)`,[randomUUID(),mode,kind,system]);
    for(const opponent of ['doubao2.1-v1','muse1.3-v1','grok4.7-v1','deepseek4.1flash-v1']) await insert('elo','system',opponent);
    await insert('points','qualification','doubao2.1-v1');
    for(const [mode,kind,opponent] of [['elo','system',null],['elo','system','muse1.3-v2'],
      ['points','qualification',null],['points','qualification','muse1.3-v1'],['elo','challenge','muse1.3-v1'],
      ['points','qualification','grok4.7-v1'],['points','qualification','deepseek4.1flash-v1'],
      ['points','system','muse1.3-v1']]) await assert.rejects(insert(mode,kind,opponent),{code:'23514'});
    // Upgrade an actual v3 schema with both an in-flight and a completed placement.
    await db.query('CREATE SCHEMA upgrade_v3');
    const v3=new pg.Pool({connectionString,options:'-c search_path=upgrade_v3'});
    try {
      for(const file of ['001.sql','002.sql','003.sql']) {
        await v3.query(await readFile(new URL('../src/'+file,import.meta.url),'utf8'));
      }
      await v3.query('CREATE TABLE arena_migrations(version integer PRIMARY KEY); INSERT INTO arena_migrations VALUES (1),(2),(3)');
      await v3.query('INSERT INTO profiles SELECT id,subject,nickname,ranked_tank_id FROM public.profiles');
      await v3.query('INSERT INTO tanks SELECT id,owner_id,name,created_at FROM public.tanks');
      await v3.query('INSERT INTO strategies SELECT * FROM public.strategies');
      const ids=[randomUUID(),randomUUID()];
      await v3.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,kind,status,attempts,lease_until,replay)
        VALUES($1,'old','old','old',37,'placement','running',1,now(),NULL),
              ($2,'old','old','old',38,'placement','completed',1,NULL,$3)`,[...ids,Buffer.from('old replay')]);
      await v3.query(`INSERT INTO entries SELECT p.id,e.slot,e.user_id,e.tank_id,e.strategy_id,e.tank_name
        FROM matches p CROSS JOIN public.entries e WHERE e.slot=0`);
      const snapshot='SELECT id,kind,status,seed,attempts,lease_until,replay FROM matches ORDER BY id';
      const before=(await v3.query(snapshot)).rows;
      await migrate(v3);
      assert.deepEqual((await v3.query(snapshot)).rows,before);
      assert.equal((await v3.query('SELECT 1 FROM matches WHERE system_opponent IS NOT NULL')).rowCount,0);
      assert.equal((await v3.query('SELECT 1 FROM entries')).rowCount,2);
      await assert.rejects(v3.query("UPDATE matches SET kind='system' WHERE id=$1",[ids[0]]),{code:'23514'});
    } finally {await v3.end();}
    await db.query('CREATE SCHEMA upgrade_v10');
    const v10=new pg.Pool({connectionString,options:'-c search_path=upgrade_v10'});
    try {
      for(const file of ['001','002','003','004','005','005-practice','006','007','008','009','010']) {
        await v10.query(await readFile(new URL('../src/'+file+'.sql',import.meta.url),'utf8'));
      }
      await v10.query('CREATE TABLE arena_migrations(version integer PRIMARY KEY); INSERT INTO arena_migrations SELECT generate_series(1,10)');
      await v10.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,ranking_mode,kind,system_opponent,status,replay)
        VALUES($1,'old','old','old',1,'elo','system','doubao2.1-v1','running',NULL),
              ($2,'old','old','old',2,'points','qualification','doubao2.1-v1','completed',$3)`,
      [randomUUID(),randomUUID(),Buffer.from('prior data')]);
      const verifyReceipts=await prepareStrategyReceiptUpgrade(v10);
      const owner=randomUUID();
      await v10.query("INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,'策略迁移')",[owner,'old:'+owner]);
      for(const n of [1,2]){
        const tank=randomUUID();
        await v10.query('INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,$3)',[tank,owner,'坦克'+n]);
        await v10.query("INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES(gen_random_uuid(),$1,'old','same','{}')",[tank]);
      }
      await v10.query("INSERT INTO strategy_drafts SELECT gen_random_uuid(),$1,'old',n::text,'{}'::jsonb,'2020-01-01'::date+n FROM generate_series(1,100) n",[owner]);
      const before=await v10.query('SELECT * FROM matches ORDER BY id');
      await migrate(v10);
      assert.deepEqual((await v10.query('SELECT * FROM matches ORDER BY id')).rows,before.rows.map(row=>({...row,mixed_points:false,opening_round:null,initiator_id:null})));
      await verifyReceipts();
      await migrate(v10);
      const imported=await v10.query('SELECT digest FROM legacy_strategy_imports WHERE owner_id=$1 AND file_id IS NOT NULL ORDER BY digest::int',[owner]);
      assert.deepEqual(imported.rows.map(x=>Number(x.digest)),Array.from({length:48},(_,i)=>53+i));
      const renamed=await v10.query('SELECT name FROM strategy_files WHERE owner_id=$1',[owner]);
      assert.deepEqual(new Set(renamed.rows.map(f=>f.name)),new Set(Array.from({length:50},(_,i)=>'策略'+(i+1))));
      assert.equal((await v10.query('SELECT id FROM legacy_strategy_imports WHERE owner_id=$1 AND file_id IS NULL',[owner])).rowCount,52);
    } finally {await v10.end();}
    await testSeasonArchives(db,migrate);
  } finally {
    await db.end();
  }
}
