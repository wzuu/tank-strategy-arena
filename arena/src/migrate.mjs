import {readFile} from 'node:fs/promises';
import {pool, transaction} from './db.mjs';

export async function migrate(db) {
  await transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(812035)');
    await client.query('CREATE TABLE IF NOT EXISTS arena_migrations(version integer PRIMARY KEY)');
    if ((await client.query('SELECT 1 FROM arena_migrations WHERE version=1')).rowCount) return;
    await client.query(await readFile(new URL('./001.sql', import.meta.url), 'utf8'));
    await client.query('INSERT INTO arena_migrations VALUES(1)');
  });
}
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  try {
    await migrate(pool);
    if (process.argv.includes('--roles')) await pool.query(await readFile(new URL('./roles.sql', import.meta.url), 'utf8'));
    console.log('Database migration applied');
  } finally {
    await pool.end();
  }
}
