import {randomBytes} from 'node:crypto';
import {pool} from './db.mjs';
import {digest} from './validation.mjs';
try {
  const code=randomBytes(32).toString('base64url');
  await pool.query("INSERT INTO invites(digest,expires_at) VALUES($1,now()+interval '7 days')",[digest(code)]);
  console.log(code);
} finally { await pool.end(); }
