import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {ENGINE_VERSION,PREVIOUS_ENGINE_VERSIONS,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION} from '../public/generated/release.mjs';
import {pool} from './db.mjs';
import {digest} from './validation.mjs';
import {encodeVideo} from './video-encoder.mjs';

// Share the low-priority CPU slot with AI trials; ranked jobs have their own process.
export async function processVideo(db,shutdown) {
  const client=await db.connect();
  let locked=false,discard=false;
  try {
    ({rows:[{locked}]}=await client.query('SELECT pg_try_advisory_lock(812038) AS locked'));
    if (!locked) return false;
    const {rows:[job]}=await client.query(`UPDATE video_exports SET status='encoding' WHERE id=(
      SELECT id FROM video_exports WHERE status IN ('queued','encoding') AND reserved_until>clock_timestamp()
      AND NOT EXISTS(SELECT 1 FROM matches WHERE status IN ('queued','running') AND engine_version=ANY($1))
      ORDER BY created_at,id LIMIT 1) RETURNING id,user_id,match_id,kind,round,render_version`,[[ENGINE_VERSION,PRE_EVADE_ENGINE,PRE_WORLD_ENGINE,LAST_NET_ENGINE,PRE_HONOR_ENGINE_VERSION,CONNECTED_STREET_ENGINE_VERSION,PREVIOUS_TRIO_ENGINE_VERSION,PREVIOUS_DUEL_ENGINE_VERSION,PREVIOUS_V2_ENGINE_VERSION,...PREVIOUS_ENGINE_VERSIONS]]);
    if (!job) return false;
    const ctrl=new AbortController();
    const deadline=AbortSignal.timeout(job.kind==='polar'?480000:150000);
    const signal=AbortSignal.any(shutdown?[ctrl.signal,shutdown,deadline]:[ctrl.signal,deadline]);
    let checking;
    const monitor=setInterval(()=>{
      if (checking) return;
      // This session already holds the worker lock. A transient database error
      // is not a cancellation; the deadline and the guarded result write still apply.
      checking=client.query("SELECT 1 FROM video_exports WHERE id=$1 AND status='encoding' AND reserved_until>clock_timestamp()",[job.id])
        .then(current=>{if (!current.rowCount) ctrl.abort();})
        .catch(()=>{}).finally(()=>{checking=null;});
    },1000);
    async function stopMonitor() {
      clearInterval(monitor);
      if (checking) await checking;
    }
    try {
      const source=job.kind==='polar'?`SELECT m.replay,e.slot,(SELECT jsonb_agg(jsonb_build_object('name',p.snapshot->>'name','skinId',p.snapshot->>'skinId') ORDER BY p.slot)
          FROM polar_entries p WHERE p.match_id=m.id) AS lineup FROM polar_matches m JOIN polar_entries e ON e.match_id=m.id
          WHERE m.id=$1 AND e.user_id=$2 AND m.mode='polar' AND m.status='completed'`:job.kind==='practice'?'SELECT replay,0 AS slot FROM practice_batches WHERE id=$1 AND user_id=$2':
        "SELECT m.replay,e.slot FROM matches m JOIN entries e ON e.match_id=m.id WHERE m.id=$1 AND e.user_id=$2 AND m.status='completed'";
      const {rows:[record]}=await client.query(source,[job.match_id,job.user_id]);
      if (!record?.replay) throw new Error('Unavailable personal replay');
      const file=await encodeVideo(record.replay,job.round,signal,record.slot,job.render_version,record.lineup);
      await stopMonitor();
      signal.throwIfAborted();
      await client.query(`UPDATE video_exports SET status='ready',file=$2,file_at=clock_timestamp(),digest=$3,
        covered=CASE WHEN digest=$3 THEN covered ELSE '{}'::int8multirange END
        WHERE id=$1 AND status='encoding' AND reserved_until>clock_timestamp()`,[job.id,file,digest(file)]);
    } catch(error) {
      // Record only bounded diagnostic values; FFmpeg and SQL errors may include private data.
      const known=['FFMPEG_EXIT','FFMPEG_UNAVAILABLE','VIDEO_SIZE','ENOENT','EACCES','EPIPE','ENOSPC','ERR_STREAM_PREMATURE_CLOSE'];
      const failure=known.includes(error?.code)?error.code:'other';
      const stopReason=shutdown?.aborted?'shutdown':ctrl.signal.aborted?'reservation':signal.aborted?'deadline':null;
      console.error(JSON.stringify({event:'video_export_failed',failure,exitCode:Number.isInteger(error?.exitCode)?error.exitCode:null,
        timedOut:signal.reason?.name==='TimeoutError',aborted:signal.aborted,stopReason}));
      await client.query("UPDATE video_exports SET status='failed',reserved_until=NULL WHERE id=$1 AND status='encoding'",[job.id]);
    } finally {await stopMonitor();}
    return true;
  } finally {
    try { if (locked) await client.query('SELECT pg_advisory_unlock(812038)'); } catch {discard=true;}
    client.release(discard);
  }
}

async function run() {
  const stop=new AbortController();
  for (const name of ['SIGINT','SIGTERM']) process.once(name,()=>stop.abort());
  let cleaned=0;
  while (!stop.signal.aborted) {
    try {
      if (Date.now()-cleaned>600000) {
        await pool.query('DELETE FROM video_deliveries WHERE expires_at<=clock_timestamp()');
        await pool.query(`UPDATE video_exports v SET file=NULL WHERE file_at<clock_timestamp()-interval '7 days' AND file IS NOT NULL
          AND (reserved_until IS NULL OR reserved_until<=clock_timestamp())
          AND NOT EXISTS(SELECT 1 FROM video_deliveries d WHERE d.job_id=v.id AND d.expires_at>clock_timestamp())`);
        await pool.query("UPDATE video_exports SET status='failed',reserved_until=NULL WHERE status IN ('queued','encoding') AND reserved_until<=clock_timestamp()");
        cleaned=Date.now();
      }
      if (await processVideo(pool,stop.signal)) continue;
    } catch {console.error('video_worker_unavailable');}
    await delay(900);
  }
  await pool.end();
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await run();
