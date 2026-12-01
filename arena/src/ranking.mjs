import {randomUUID, randomInt} from 'node:crypto';
import {ENGINE_VERSION, SEASON} from '../public/generated/release.mjs';
import {RULE_VERSION} from './strategy-spec.mjs';
import {transaction} from './db.mjs';
import {HttpError} from './validation.mjs';

export async function joinQueue(db, user, tank, version) {
  return transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    if (!(await client.query('SELECT ranked_enabled FROM settings WHERE id=true')).rows[0].ranked_enabled) {
      throw new HttpError(503, '排位已暂停。');
    }
    const owned = await client.query(`
      SELECT 1 FROM strategies s JOIN tanks t ON t.id=s.tank_id
      WHERE s.id=$1 AND t.id=$2 AND t.owner_id=$3 AND s.rule_version=$4`, [version,tank,user,RULE_VERSION]);
    if (!owned.rowCount) throw new HttpError(404, '找不到适用于当前规则的策略。');
    const pending = await client.query(`
      SELECT 1 FROM entries e JOIN matches m ON m.id=e.match_id
      WHERE e.user_id=$1 AND m.status IN ('queued','running') LIMIT 1`, [user]);
    if (pending.rowCount) throw new HttpError(409, '本账号已有一场待结算的对战。');
    const daily = await client.query(`
      SELECT count(*)::int AS count FROM entries e JOIN matches m ON m.id=e.match_id
      WHERE e.user_id=$1 AND m.queued_at >= now()-interval '24 hours' AND m.status!='invalid'`, [user]);
    if (daily.rows[0].count >= 20) throw new HttpError(429, '已达到 24 小时内 20 场的排位上限。');
    await client.query('DELETE FROM queue WHERE user_id=$1 AND season!=$2', [user,SEASON]);
    const existing = (await client.query('SELECT tank_id,strategy_id FROM queue WHERE user_id=$1', [user])).rows[0];
    if (existing) {
      if (existing.tank_id === tank && existing.strategy_id === version) return;
      throw new HttpError(409, '请先取消当前排队。');
    }
    await client.query('INSERT INTO queue(user_id,tank_id,strategy_id,season) VALUES($1,$2,$3,$4)', [user,tank,version,SEASON]);
    await client.query('UPDATE profiles SET ranked_tank_id=$1 WHERE id=$2', [tank,user]);
  });
}

export async function matchWaiting(db) {
  return transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(812036)');
    if (!(await client.query('SELECT ranked_enabled FROM settings WHERE id=true')).rows[0].ranked_enabled) return null;
    await client.query("DELETE FROM queue WHERE queued_at < now()-interval '24 hours'");
    // Pair against all current candidates, so an unmatched oldest entry cannot block the queue.
    const {rows:[pair]} = await client.query(`
      WITH candidates AS (
        SELECT q.*,COALESCE(r.value,1000) AS rating
        FROM queue q LEFT JOIN ratings r ON r.season=q.season AND r.user_id=q.user_id
        WHERE q.season=$1 ORDER BY q.queued_at,q.user_id LIMIT 250
      )
      SELECT a.user_id AS first,b.user_id AS second
      FROM candidates a JOIN candidates b ON (a.queued_at,a.user_id) < (b.queued_at,b.user_id)
      WHERE (a.queued_at < now()-interval '3 minutes' OR
        abs(a.rating-b.rating) <= 100+floor(extract(epoch FROM now()-a.queued_at)/30)*50)
      AND (SELECT count(*) FROM entries x JOIN entries y ON y.match_id=x.match_id
        JOIN matches m ON m.id=x.match_id
        WHERE x.user_id=a.user_id AND y.user_id=b.user_id
          AND m.queued_at >= now()-interval '24 hours' AND m.status!='invalid') < 3
      ORDER BY a.queued_at,abs(a.rating-b.rating),b.queued_at,a.user_id,b.user_id LIMIT 1`, [SEASON]);
    if (!pair) return null;
    const users = [pair.first,pair.second];
    const {rows} = await client.query(`
      SELECT q.user_id,q.tank_id,q.strategy_id,t.name FROM queue q JOIN tanks t ON t.id=q.tank_id
      WHERE q.user_id=ANY($1::uuid[])`, [users]);
    if (rows.length !== 2) return null;
    const id = randomUUID();
    await client.query(
      'INSERT INTO matches(id,season,engine_version,rule_version,seed) VALUES($1,$2,$3,$4,$5)',
      [id,SEASON,ENGINE_VERSION,RULE_VERSION,randomInt(1,2**32)]);
    for (const [slot,user] of users.entries()) {
      const row = rows.find(entry => entry.user_id === user);
      await client.query('INSERT INTO entries VALUES($1,$2,$3,$4,$5,$6)', [id,slot,user,row.tank_id,row.strategy_id,row.name]);
    }
    await client.query('DELETE FROM queue WHERE user_id=ANY($1::uuid[])', [users]);
    return id;
  });
}

export async function leaseMatch(db) {
  return transaction(db, async client => {
    await client.query(`
      UPDATE matches SET status='invalid',completed_at=now(),lease_token=NULL,lease_until=NULL
      WHERE engine_version=$1 AND status='running' AND lease_until < now() AND attempts>=3`, [ENGINE_VERSION]);
    const {rows:[job]} = await client.query(`
      WITH pending AS (
        SELECT id FROM matches WHERE engine_version=$1 AND attempts<3 AND
          (status='queued' OR (status='running' AND lease_until < now()))
        ORDER BY queued_at LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE matches m SET status='running',attempts=m.attempts+1,lease_token=$2,
        lease_until=now()+interval '60 seconds'
      FROM pending WHERE m.id=pending.id RETURNING m.id,m.seed,m.season,m.lease_token,m.attempts`,
    [ENGINE_VERSION,randomUUID()]);
    if (!job) return null;
    const {rows} = await client.query(`
      SELECT e.slot,e.user_id,e.tank_name,s.strategy
      FROM entries e JOIN strategies s ON s.id=e.strategy_id
      WHERE e.match_id=$1 ORDER BY e.slot`, [job.id]);
    return {...job,entries:rows};
  });
}

export async function settle(db, job, result) {
  return transaction(db, async client => {
    const changed = await client.query(`
      UPDATE matches SET status='completed',winner_slot=$3,rounds=$4::jsonb,replay=$5,
        completed_at=now(),lease_token=NULL,lease_until=NULL
      WHERE id=$1 AND lease_token=$2 AND status='running' AND lease_until >= now()`,
    [job.id,job.lease_token,result.winner,JSON.stringify(result.summary),Buffer.from(result.replay)]);
    if (!changed.rowCount) return false;
    const users = job.entries.map(entry => entry.user_id);
    for (const user of [...users].sort()) {
      await client.query('INSERT INTO ratings VALUES($1,$2,1000) ON CONFLICT DO NOTHING', [job.season,user]);
    }
    const {rows} = await client.query(`
      SELECT user_id,value FROM ratings WHERE season=$1 AND user_id=ANY($2::uuid[]) ORDER BY user_id FOR UPDATE`, [job.season,users]);
    const [a,b] = users.map(user => rows.find(row => row.user_id === user).value);
    const expected = 1/(1+10**((b-a)/400));
    const delta = Math.round(24*((result.winner === null ? 0.5 : result.winner === 0 ? 1 : 0)-expected));
    await client.query('UPDATE ratings SET value=value+$3 WHERE season=$1 AND user_id=$2', [job.season,users[0],delta]);
    await client.query('UPDATE ratings SET value=value-$3 WHERE season=$1 AND user_id=$2', [job.season,users[1],delta]);
    return true;
  });
}

export async function failMatch(db, job) {
  const status = job.attempts >= 3 ? 'invalid' : 'queued';
  await db.query(`UPDATE matches SET status=$3,lease_token=NULL,lease_until=NULL,
    completed_at=CASE WHEN $3='invalid' THEN now() END WHERE id=$1 AND lease_token=$2 AND status='running'`,
  [job.id,job.lease_token,status]);
}

function standingsQuery(by, columns) {
  const score = by === 'rate' ? 'wins::numeric/games' : 'wins';
  return `
    WITH totals AS (
      SELECT p.nickname,t.name AS tank_name,p.id,t.id AS tank_id,count(*)::int AS games,
        count(*) FILTER(WHERE m.winner_slot=e.slot)::int AS wins
      FROM profiles p JOIN tanks t ON p.ranked_tank_id=t.id
      JOIN entries e ON e.tank_id=t.id JOIN matches m ON m.id=e.match_id
      WHERE m.season=$1 AND m.status='completed'
      GROUP BY p.id,t.id
    )
    SELECT ${columns},rank() OVER(ORDER BY ${score} DESC)::int AS rank
    FROM totals WHERE games >= ${by === 'rate' ? 10 : 1} ORDER BY ${score} DESC,wins DESC,games DESC,id`;
}

export async function leaderboard(db, by) {
  const {rows} = await db.query(standingsQuery(by,'nickname,tank_name,games,wins')+' LIMIT 100',[SEASON]);
  return rows;
}

export async function practiceOpponent(db) {
  // Use one snapshot for both the leader and the version they last played.
  const {rows:[opponent]} = await db.query(`
    WITH leader AS (${standingsQuery('wins','tank_id,tank_name')} LIMIT 1)
    SELECT leader.tank_name,s.strategy FROM leader
    JOIN entries e ON e.tank_id=leader.tank_id JOIN matches m ON m.id=e.match_id
    JOIN strategies s ON s.id=e.strategy_id
    WHERE m.season=$1 AND m.status='completed'
    ORDER BY m.completed_at DESC NULLS LAST,m.id DESC LIMIT 1`,[SEASON]);
  return opponent;
}
