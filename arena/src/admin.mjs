import {pool,transaction} from './db.mjs';
try {
  const operation=process.argv[2] || 'status';
  if (operation==='pause' || operation==='resume') {
    await transaction(pool,async client=>{
      // Wait for in-flight challenge creation before reporting that intake is paused.
      await client.query('SELECT pg_advisory_xact_lock(812036)');
      await client.query('SELECT pg_advisory_xact_lock(812039)');
      await client.query('UPDATE settings SET ranked_enabled=$1 WHERE id=true',[operation==='resume']);
    });
  } else if (operation==='preflight' || operation==='storage'){
    const {checkRelease,trialStorage}=await import('./release-check.mjs');
    console.log(JSON.stringify(await (operation==='preflight'?checkRelease:trialStorage)(pool),null,2));
  } else if (operation!=='status') {
    throw new Error('Use status, pause, resume, preflight or storage');
  }
  const {rows:[status]}=await pool.query(`
    SELECT ranked_enabled,(SELECT count(*) FROM queue) AS waiting,
      (SELECT max(extract(epoch FROM now()-queued_at))::int FROM queue) AS oldest_wait_seconds,
      (SELECT count(*) FROM matches WHERE status='running') AS running,
      (SELECT count(*) FROM matches WHERE status='queued') AS pending,
      (SELECT count(*) FROM matches WHERE status='invalid') AS invalid,
      (SELECT COALESCE(sum(octet_length(replay)),0) FROM matches) AS replay_bytes
    FROM settings WHERE id=true`);
  console.log(JSON.stringify(status,null,2));
} finally { await pool.end(); }
