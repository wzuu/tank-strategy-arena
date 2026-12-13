import {ENGINE_VERSION} from '../public/generated/release.mjs';
import {polarRunnerVersions} from '../public/polar-rules.mjs';
import {frontlineVersions} from './frontline-versions.mjs';
import {RULE_VERSION} from './strategy-spec.mjs';

// Run with the incoming image while intake is paused. Never discard a queue
// entry to get past a version boundary. Compatible overtime can continue.
export async function checkRelease(db){
  const {rows:[row]}=await db.query(`
    SELECT NOT ranked_enabled AS paused,
      (SELECT count(*)::int FROM polar_matches WHERE status IN ('queued','running') AND rule_version<>ALL($1::text[])) AS polar,
      (SELECT count(*)::int FROM frontline_matches WHERE status IN ('queued','running') AND rule_version<>ALL($2::text[])) AS frontline,
      (SELECT count(*)::int FROM practice_jobs WHERE engine_version<>$3 OR rule_version<>$4) AS practice
    FROM settings WHERE id`,[polarRunnerVersions,Object.keys(frontlineVersions),ENGINE_VERSION,RULE_VERSION]);
  if(!row?.paused)throw Error('Pause intake before checking the incoming runners.');
  if(row.polar || row.frontline || row.practice)throw Error('Incompatible pending jobs. Keep the old workers running: '+JSON.stringify(row));
  return row;
}

export async function trialStorage(db){
  // Arrival day in Beijing, including repeated references to the same payload.
  // Keep inline records and references separate without decompressing either.
  const {rows}=await db.query(`
    SELECT (s.queued_at AT TIME ZONE 'Asia/Shanghai')::date::text AS day,
      count(*)::int AS rounds,
      count(d.replay)::int AS legacy,
      sum(coalesce(octet_length(d.replay),octet_length(f.payload))) AS logical_bytes,
      sum(coalesce(octet_length(d.replay),0)) AS legacy_bytes,
      count(distinct d.frame_digest)::int AS distinct_new_frames
    FROM simulations s JOIN simulation_round_data d ON s.id=d.simulation_id
    LEFT JOIN simulation_frames f ON f.digest=d.frame_digest
    WHERE s.queued_at>=now()-interval '30 days' GROUP BY 1 ORDER BY 1 DESC`);
  const {rows:[totals]}=await db.query(`
    SELECT count(*) AS distinct_payloads,coalesce(sum(octet_length(payload)),0) AS new_payload_bytes,
      pg_total_relation_size('simulation_frames') AS frame_table_bytes,
      pg_total_relation_size('simulation_round_data') AS round_table_bytes FROM simulation_frames`);
  return {totals,days:rows};
}
