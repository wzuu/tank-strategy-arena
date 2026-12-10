import {randomBytes,scryptSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pool,transaction} from './db.mjs';

// Run with the migration role. The web role only has SELECT on operator_login.
try{
  const input=readFileSync(0,'utf8').replace(/\r?\n$/,'');
  const mode=process.argv[2];
  if(mode && !['--rename','--bootstrap-verifier'].includes(mode))throw Error('Unknown operator credential option');
  let salt,verifier;
  if(mode==='--bootstrap-verifier'){
    ({salt,verifier}=JSON.parse(input));
    if(!/^[a-f0-9]{32}$/.test(salt)||!/^[a-f0-9]{128}$/.test(verifier))throw Error('Invalid operator verifier');
  }else if(mode!=='--rename'){
    if(input.length<8||input.length>256)throw Error('Operator password must be 8 to 256 characters');
    salt=randomBytes(16).toString('hex');verifier=scryptSync(input,salt,64).toString('hex');
  }
  await transaction(pool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(812042)');
    const {rows:[existing]}=await c.query('SELECT username FROM operator_login');
    if(mode==='--bootstrap-verifier' && existing)return;
    const username=mode==='--rename'?input:(existing?.username??process.env.ARENA_OPERATOR_USERNAME);
    if(!username||username.trim()!==username||[...username].length>128)throw Error('A valid operator username is required');
    if(mode==='--rename'){
      if(!existing)throw Error('No operator configured');
      if(existing.username===username)return;
      await c.query('UPDATE operator_login SET username=$1',[username]);
    }else{
      await c.query('INSERT INTO operator_login VALUES($1,$2,$3) ON CONFLICT(username) DO UPDATE SET salt=excluded.salt,verifier=excluded.verifier',[username,salt,verifier]);
    }
    await c.query('DELETE FROM operator_sessions');
  });
  console.log('Operator credential configured');
}finally{await pool.end();}
