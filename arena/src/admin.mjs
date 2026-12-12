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
  } else if(operation==='resume-frontline'){
    // Compare against the reviewed checkpoint number. Repeating an old
    // command cannot requeue an already resumed or later paused segment.
    const [id,segment]=process.argv.slice(3);
    if(!id || !/^[1-9]\d*$/.test(segment))throw Error('Expected match UUID and paused segment number');
    const {rowCount}=await pool.query(`UPDATE frontline_matches
      SET status='running',available_at=clock_timestamp(),progress=progress-'reason'
      WHERE id=$1 AND status='paused' AND segment=$2 AND checkpoint IS NOT NULL AND lease_token IS NULL`,[id,segment]);
    if(rowCount!==1)throw Error('No matching paused checkpoint');
  } else if (operation==='preflight' || operation==='storage'){
    const {checkRelease,trialStorage}=await import('./release-check.mjs');
    console.log(JSON.stringify(await (operation==='preflight'?checkRelease:trialStorage)(pool),null,2));
  } else if (operation!=='status') {
    throw new Error('Use status, pause, resume, resume-frontline, preflight or storage');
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
