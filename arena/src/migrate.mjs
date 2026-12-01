import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {pool, transaction} from './db.mjs';

export async function migrate(db) {
  await transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(812035)');
    await client.query('CREATE TABLE IF NOT EXISTS arena_migrations(version integer PRIMARY KEY)');
    const {rows}=await client.query('SELECT version FROM arena_migrations');
    const applied=new Set(rows.map(row=>row.version));
    for (const [version,...files] of [[1,'001.sql'],[2,'002.sql'],[3,'003.sql'],[4,'004.sql'],[5,'005.sql','005-practice.sql'],[6,'006.sql'],[7,'007.sql'],[8,'008.sql'],[9,'009.sql'],[10,'010.sql'],[11,'011.sql']]) {
      if (applied.has(version)) continue;
      for (const file of files) await client.query(await readFile(new URL(file,import.meta.url),'utf8'));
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
