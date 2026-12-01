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
    assert.deepEqual((await db.query('SELECT version FROM arena_migrations ORDER BY version')).rows,[{version:1},{version:2},{version:3}]);
    assert.equal((await db.query('SELECT 1 FROM queue')).rowCount,0);
    assert.deepEqual((await db.query('SELECT id,status,kind FROM matches')).rows,[{id:match,status:'queued',kind:'legacy'}]);
    assert.deepEqual((await db.query('SELECT * FROM entries ORDER BY slot')).rows,entries.rows);
  } finally {
    await db.end();
  }
}
