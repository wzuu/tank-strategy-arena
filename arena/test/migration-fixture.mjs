import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';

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
      await db.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$2)',[user,'legacy-'+slot]);
      await db.query("INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,'prior tank')",[tank,user]);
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
    assert.deepEqual((await db.query('SELECT version FROM arena_migrations ORDER BY version')).rows.map(row=>row.version),[1,2,3,4,5,6,7,8,9,10]);
    assert.equal((await db.query('SELECT 1 FROM queue')).rowCount,0);
    assert.deepEqual((await db.query('SELECT id,status,kind FROM matches')).rows,[{id:match,status:'queued',kind:'legacy'}]);
    const unknown={rank_before:null,rank_after:null,rating_before:null,rating_after:null,decision_review:null,points_before:null,points_after:null};
    assert.deepEqual((await db.query('SELECT * FROM entries ORDER BY slot')).rows,entries.rows.map(entry=>({...entry,...unknown})));
    // Upgrade an actual v3 schema with both an in-flight and a completed placement.
    await db.query('CREATE SCHEMA upgrade_v3');
    const v3=new pg.Pool({connectionString,options:'-c search_path=upgrade_v3'});
    try {
      for(const file of ['001.sql','002.sql','003.sql']) {
        await v3.query(await readFile(new URL('../src/'+file,import.meta.url),'utf8'));
      }
      await v3.query('CREATE TABLE arena_migrations(version integer PRIMARY KEY); INSERT INTO arena_migrations VALUES (1),(2),(3)');
      await v3.query('INSERT INTO profiles SELECT * FROM public.profiles');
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
  } finally {
    await db.end();
  }
}
