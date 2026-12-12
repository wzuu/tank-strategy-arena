import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {pool, transaction} from './db.mjs';
import {rankedSystemOpponents} from './system-opponents.mjs';
import {INITIAL_POINTS,POINTS_SEASON} from './ranking-mode.mjs';

export async function migrate(db) {
  await transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(812035)');
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    await client.query('CREATE TABLE IF NOT EXISTS arena_migrations(version integer PRIMARY KEY)');
    const {rows}=await client.query('SELECT version FROM arena_migrations');
    const applied=new Set(rows.map(row=>row.version));
    for (const [version,...files] of [[1,'001.sql'],[2,'002.sql'],[3,'003.sql'],[4,'004.sql'],[5,'005.sql','005-practice.sql'],[6,'006.sql'],[7,'007.sql'],[8,'008.sql'],[9,'009.sql'],[10,'010.sql'],[11,'011.sql'],[12,'012.sql'],[13,'013.sql','013-bot-schedule.sql'],[14,'014.sql'],[15,'015.sql'],[16,'016.sql'],[17,'017.sql'],[18,'018.sql'],[19,'019.sql'],[20,'020.sql'],[21,'021.sql'],[22,'022.sql'],[23,'023.sql'],[24,'024.sql'],[25,'025.sql'],[26,'026.sql'],[27,'027.sql'],[28,'028.sql'],[29,'029.sql'],[31,'031.sql'],[32,'032.sql'],[33,'033.sql']]) {
      if (applied.has(version)) continue;
      for (const file of files) await client.query(await readFile(new URL(file,import.meta.url),'utf8'));
      await client.query('INSERT INTO arena_migrations VALUES($1)',[version]);
    }
    for (const bot of rankedSystemOpponents) {
      await client.query(`INSERT INTO season_bots(season,bot_key,version_id,name,points) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(season,bot_key) DO UPDATE SET version_id=excluded.version_id,name=excluded.name`,
      [POINTS_SEASON,bot.key,bot.id,bot.name,INITIAL_POINTS]);
    }
    if(!applied.has(30)){
      await client.query(await readFile(new URL('030.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO arena_migrations VALUES(30)');
    }
    if(!applied.has(34)){
      await client.query(await readFile(new URL('034.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO arena_migrations VALUES(34)');
    }
    for(const version of [35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51]){
      if(applied.has(version))continue;
      await client.query(await readFile(new URL('0'+version+'.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO arena_migrations VALUES($1)',[version]);
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await migrate(pool);
    if (process.argv.includes('--roles')) await pool.query(await readFile(new URL('./roles.sql', import.meta.url), 'utf8'));
    console.log('Database migration applied');
  } finally {
    await pool.end();
  }
}
