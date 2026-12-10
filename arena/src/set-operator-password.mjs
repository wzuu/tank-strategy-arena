import {randomBytes,scryptSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pool,transaction} from './db.mjs';

// Run with the migration role. The web role only has SELECT on operator_login.
try{
  const input=readFileSync(0,'utf8').replace(/\r?\n$/,'');
  let salt,verifier;
  if(process.argv[2]==='--bootstrap-verifier'){
    ({salt,verifier}=JSON.parse(input));
    if(!/^[a-f0-9]{32}$/.test(salt)||!/^[a-f0-9]{128}$/.test(verifier))throw Error('Invalid operator verifier');
  }else{
    if(input.length<8||input.length>256)throw Error('Operator password must be 8 to 256 characters');
    salt=randomBytes(16).toString('hex');verifier=scryptSync(input,salt,64).toString('hex');
  }
  await transaction(pool,async c=>{
    if(process.argv[2]==='--bootstrap-verifier'){
      await c.query("INSERT INTO operator_login VALUES('superadmin',$1,$2) ON CONFLICT DO NOTHING",[salt,verifier]);
    }else{
      await c.query("INSERT INTO operator_login VALUES('superadmin',$1,$2) ON CONFLICT(username) DO UPDATE SET salt=excluded.salt,verifier=excluded.verifier",[salt,verifier]);
      await c.query('DELETE FROM operator_sessions');
    }
  });
  console.log('Operator credential configured');
}finally{await pool.end();}
