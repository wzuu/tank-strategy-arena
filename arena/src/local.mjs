import {randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import {stopLocalDatabase} from './stop-local-database.mjs';
import {migrate} from './migrate.mjs';
import pg from 'pg';

if (process.env.NODE_ENV==='production') throw new Error('The local demo is for loopback only');
const dir=await mkdtemp(join(tmpdir(),'tank-arena-local-'));
const reservation=createServer().listen(0,'127.0.0.1');
await once(reservation,'listening');
const dbPort=reservation.address().port;
await new Promise(resolve=>reservation.close(resolve));
const port=process.env.PORT || '4173';
const password=randomBytes(24).toString('hex');
const url=role=>`postgres://${role}:${password}@127.0.0.1:${dbPort}/postgres`;
// The parent owns the entire temporary tree. On Windows, handles may outlive postgres briefly.
const database=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port:dbPort,user:'postgres',password,persistent:true,
  postgresFlags:['-h','127.0.0.1'],onLog:()=>{},onError:()=>{}});
let started=false;
let admin;
let terminal;
const processes=[];
try {
  await database.initialise();
  await database.start();
  started=true;
  admin=new pg.Pool({connectionString:url('postgres')});
  await migrate(admin);
  for (const role of ['api','worker']) {
    await admin.query(`CREATE ROLE arena_${role} NOLOGIN; CREATE ROLE demo_${role} LOGIN PASSWORD '${password}' IN ROLE arena_${role}`);
  }
  await admin.query(await readFile(new URL('./roles.sql',import.meta.url),'utf8'));
  for (const [file,role] of [['server','api'],['worker','worker'],['video-worker','worker']]) {
    processes.push(spawn(process.execPath,[fileURLToPath(new URL(`./${file}.mjs`,import.meta.url))],
      {stdio:'inherit',env:{...process.env,ARENA_DEV:'1',PUBLIC_ORIGIN:'http://127.0.0.1:'+port,PORT:port,DATABASE_URL:url('demo_'+role)}}));
  }
  console.log(`Local arena: http://127.0.0.1:${port}/`);
  const stopEvents=[
    ...processes.map(child=>once(child,'exit')),
    once(process,'SIGTERM'),
    once(process,'SIGINT')
  ];
  if (process.stdin.isTTY) {
    // Shut down the services before the terminal or npm can terminate their process tree.
    terminal=createInterface({input:process.stdin,terminal:false});
    console.log('Press Enter to stop the arena and remove the temporary database.');
    stopEvents.push(once(terminal,'line'));
  }
  await Promise.race(stopEvents);
} finally {
  terminal?.close();
  await Promise.all(processes.map(async child=>{
    if (child.exitCode!==null || child.signalCode!==null) return;
    const stopped=once(child,'exit');
    child.kill('SIGTERM');
    await stopped;
  }));
  await admin?.end();
  if (started) await stopLocalDatabase(database);
  await rm(dir,{recursive:true,force:true,maxRetries:12,retryDelay:150});
}
