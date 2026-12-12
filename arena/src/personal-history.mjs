import {HttpError,uuid} from './validation.mjs';
import {systemOpponentInfo} from './system-opponents.mjs';
import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {sendReplay} from './replay-response.mjs';

// One row per viewer, including matches with two other participants.
export const participantTables=`
  FROM entries e JOIN matches m ON m.id=e.match_id
  JOIN strategies s ON s.id=e.strategy_id LEFT JOIN file_revisions fr ON fr.id=e.file_revision
  LEFT JOIN entries other ON m.ranking_mode<>'trio' AND other.match_id=m.id AND other.slot<>e.slot
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('slot',p.slot,'name',p.tank_name,'type',
      CASE WHEN p.bot_key IS NULL THEN 'player' ELSE 'system' END,'systemId',p.bot_version,
      'place',p.match_place,'score',COALESCE(p.match_score_sixths / 6.0,p.match_score),'scoreSixths',p.match_score_sixths,'pointsBefore',p.points_before,'pointsAfter',p.points_after,
      'rankBefore',p.rank_before,'rankAfter',p.rank_after) ORDER BY p.slot) AS participants
    FROM entries p WHERE p.match_id=m.id AND m.ranking_mode='trio'
  ) lineup ON true
  WHERE e.user_id=$1`;

// Both branches filter ownership before pagination. A practice opponent does not receive a history entry.
export const rankedRewards=`e.ranked_coins,e.ranked_xp_units::float8/120 AS xp,CASE WHEN e.ranked_coins IS NOT NULL THEN CASE WHEN e.user_id=m.initiator_id THEN 'active' ELSE 'passive' END END AS ranked_role`;
const ranked = `
  SELECT 'ranked'::text AS type,m.id,m.kind,m.season,m.engine_version,m.rule_version,m.status,
    m.queued_at,m.completed_at,m.rounds,m.winner_slot,m.replay,COALESCE(other.bot_version,m.system_opponent) AS system_opponent,
    e.slot,e.tank_id,e.strategy_id,e.file_revision,fr.name AS version_name,s.digest AS strategy_digest,e.decision_review,e.tank_name,other.tank_name AS opponent,${rankedRewards},
    e.rank_before,e.rank_after,e.rating_before,e.rating_after,m.ranking_mode,m.round_count,e.points_before,e.points_after,
    other.points_before AS opponent_points_before,other.points_after AS opponent_points_after,
    other.rank_before AS opponent_rank_before,other.rank_after AS opponent_rank_after,lineup.participants
  ${participantTables}`;
const practice = `
  SELECT 'practice'::text AS type,p.id,'practice'::text AS kind,p.season,p.engine_version,p.rule_version,'completed'::text AS status,
    p.queued_at,p.completed_at,p.rounds,p.winner_slot,p.replay,
    COALESCE(p.opponent_bot_version,CASE WHEN p.opponent_strategy_id IS NULL THEN 'builtin-example-v1' END) AS system_opponent,
    0 AS slot,p.tank_id,p.strategy_id,p.file_revision,fr.name AS version_name,s.digest AS strategy_digest,NULL::jsonb AS decision_review,p.tank_name,p.opponent_name AS opponent,
    NULL::smallint AS ranked_coins,NULL::float8 AS xp,NULL::text AS ranked_role,NULL::integer AS rank_before,NULL::integer AS rank_after,NULL::integer AS rating_before,NULL::integer AS rating_after,
    CASE WHEN p.participants IS NOT NULL THEN 'trio' END AS ranking_mode,10 AS round_count,NULL::integer AS points_before,NULL::integer AS points_after,
    NULL::integer AS opponent_points_before,NULL::integer AS opponent_points_after,NULL::integer AS opponent_rank_before,NULL::integer AS opponent_rank_after,p.participants
  FROM practice_batches p JOIN strategies s ON s.id=p.strategy_id LEFT JOIN file_revisions fr ON fr.id=p.file_revision WHERE p.user_id=$1`;

export function historySource(type) {
  if (type==='ranked') return '('+ranked+') h';
  if (type==='practice') return '('+practice+') h';
  if (type==='all') return '('+ranked+' UNION ALL '+practice+') h';
  throw new HttpError(422,'type 应为 ranked、practice 或 all。');
}

export function historyView(row) {
  if (row.participants) return {...row,opponent:row.participants.filter(p=>p.slot!==row.slot).map(p=>p.name).join('、')};
  const system=systemOpponentInfo(row.kind,row.system_opponent);
  if (system) return {...row,system_opponent:system.id,opponent:system.name};
  return row;
}

export const hasReplay = "h.status='completed' AND h.completed_at IS NOT NULL AND octet_length(h.replay)>0";

const decompress=promisify(gunzip);
const legacyPolarKills=new Map();

async function fillLegacyPolarKills(db,match){
  let totals=legacyPolarKills.get(match.id);
  if(!totals){
    const {rows:[row]}=await db.query('SELECT replay FROM polar_matches WHERE id=$1',[match.id]);
    if(!row?.replay)return;
    const {events}=JSON.parse(await decompress(row.replay));
    if(!Array.isArray(events))return;
    totals=Array(match.participants.length).fill(0);
    for(const {type,killer,victim} of events){
      if(type==='kill' && killer!==victim && Number.isInteger(killer) && killer>=0 && killer<totals.length)totals[killer]++;
    }
    // Completed replays are immutable. Cache only the small per-slot summary.
    if(legacyPolarKills.size>=256)legacyPolarKills.delete(legacyPolarKills.keys().next().value);
    legacyPolarKills.set(match.id,totals);
  }
  for(const p of match.participants)p.kills??=totals[p.slot];
}

// Archive views are single-mode. The training export and replay lookup still
// use historySource('all') internally to locate ranked and practice records.
export function archiveMode(params){
  const type=params.get('type')??'ranked';
  if(!['ranked','practice','polar','frontline'].includes(type) || params.getAll('type').length>1)
    throw new HttpError(422,'请选择一个战绩模式。');
  return type;
}
export async function listPersonalHistory(db,userId,params) {
  const type=archiveMode(params);
  const requested=params.get('limit');
  const size=requested===null?25:Number(requested);
  if(requested!==null && (String(size)!==requested || !Number.isInteger(size) || size<1 || size>25 || params.getAll('limit').length!==1)){
    throw new HttpError(422,'每页可读取 1 至 25 场战绩。');
  }
  const before=params.get('before');
  const time=params.get('beforeTime');
  if ((before!==null || time!==null) &&
      (!uuid(before) || !time || !Number.isFinite(Date.parse(time)))) throw new HttpError(422,'记录游标无效。');
  const role=params.get('role')??'all';
  if(!['all','active','passive'].includes(role))throw new HttpError(422,'参赛身份无效。');
  let source;
  if(type==='ranked' || type==='practice')source=`    SELECT h.id,h.type,h.kind,h.season,h.status,h.queued_at,COALESCE(h.completed_at,h.queued_at)::text AS cursor_time,h.completed_at,
      h.strategy_digest,h.version_name,h.rule_version,h.ranking_mode,h.round_count,h.points_before,h.points_after,h.participants,h.ranked_coins,h.ranked_role,h.xp,
      h.opponent_points_before,h.opponent_points_after,h.opponent_rank_before,h.opponent_rank_after,
      h.decision_review->'summary' AS rule_analysis,h.rounds,h.winner_slot,COALESCE(octet_length(h.replay),0)>0 AS has_replay,h.slot,h.tank_id,h.strategy_id,h.tank_name,h.system_opponent,h.opponent,
      h.rank_before,h.rank_after,h.rating_before,h.rating_after
    FROM ${historySource(type)}`;
  else if(type==='polar')source=`
    SELECT m.id,'polar' AS type,m.mode AS kind,NULL AS season,m.status,m.created_at AS queued_at,m.completed_at::text AS cursor_time,m.completed_at,
      NULL AS strategy_digest,NULL AS version_name,m.rule_version,NULL AS ranking_mode,1 AS round_count,NULL AS points_before,NULL AS points_after,
      (SELECT jsonb_agg(jsonb_build_object('slot',p.slot,'name',p.snapshot->>'name','role',p.role,
        'botId',CASE WHEN p.role='system' THEN p.snapshot->>'botId' END,
        'difficulty',CASE WHEN p.role='system' THEN p.snapshot->>'difficulty' END,
        'place',r->'place','lives',r->'lives','hp',r->'hp','eliminatedTick',r->'eliminatedTick','kills',r->'kills') ORDER BY p.slot)
        FROM polar_entries p LEFT JOIN LATERAL jsonb_array_elements(m.standings) r ON (r->>'slot')::int=p.slot WHERE p.match_id=m.id) AS participants,
      e.coin_units::float8/120 AS ranked_coins,e.role AS ranked_role,e.xp_units::float8/120 AS xp,NULL AS opponent_points_before,NULL AS opponent_points_after,
      NULL AS opponent_rank_before,NULL AS opponent_rank_after,NULL::jsonb AS rule_analysis,NULL::jsonb AS rounds,NULL::smallint AS winner_slot,
      m.replay IS NOT NULL AS has_replay,e.slot,NULL::uuid AS tank_id,NULL::uuid AS strategy_id,e.snapshot->>'name' AS tank_name,
      NULL AS system_opponent,NULL AS opponent,NULL AS rank_before,NULL AS rank_after,NULL AS rating_before,NULL AS rating_after
    FROM polar_entries e JOIN polar_matches m ON m.id=e.match_id WHERE e.user_id=$1 AND m.mode='polar' AND m.status='completed'
      AND ($5::text='all' OR e.role=$5)`;
  else source=`
    SELECT m.id,'frontline' AS type,m.mode AS kind,NULL AS season,m.status,m.created_at AS queued_at,m.completed_at::text AS cursor_time,m.completed_at,
      NULL AS strategy_digest,NULL AS version_name,m.rule_version,NULL AS ranking_mode,jsonb_array_length(m.summary->'rounds') AS round_count,
      NULL AS points_before,NULL AS points_after,
      (SELECT jsonb_agg(jsonb_build_object('slot',i-1,'id',t->>'id','name',t->>'name','difficulty',t->>'difficulty','botVersion',t->>'botVersion',
        'tanks',(SELECT jsonb_agg(jsonb_build_object('slot',s->'slot','name',s->'name') ORDER BY (s->>'slot')::int) FROM jsonb_array_elements(t->'slots') s)) ORDER BY i) FROM jsonb_array_elements(m.teams) WITH ORDINALITY AS roster(t,i)) AS participants,
      e.coins AS ranked_coins,CASE WHEN e.slot=0 THEN 'active' ELSE 'passive' END AS ranked_role,e.xp::float8 AS xp,
      NULL AS opponent_points_before,NULL AS opponent_points_after,NULL AS opponent_rank_before,NULL AS opponent_rank_after,
      NULL::jsonb AS rule_analysis,m.summary->'rounds' AS rounds,CASE WHEN m.teams->0->>'id'=m.summary->>'winnerTeamId' THEN 0 ELSE 1 END AS winner_slot,
      TRUE AS has_replay,e.slot,NULL::uuid AS tank_id,NULL::uuid AS strategy_id,m.teams->(e.slot::int)->>'name' AS tank_name,
      NULL AS system_opponent,m.teams->(1-e.slot)->>'name' AS opponent,NULL AS rank_before,NULL AS rank_after,NULL AS rating_before,NULL AS rating_after
    FROM frontline_matches m JOIN frontline_entries e ON e.match_id=m.id WHERE e.user_id=$1 AND m.mode='frontline' AND m.status='completed'
      AND ($5::text='all' OR CASE WHEN e.slot=0 THEN 'active' ELSE 'passive' END=$5)`;
  const args=[userId,time,before,requested===null?size:size+1];
  if(type==='polar'||type==='frontline')args.push(role);
  const start=params.get('startingAt');
  let anchor='';
  if(start!==null){
    if(!['polar','frontline'].includes(type) || !uuid(start))throw new HttpError(422,'无效的战绩位置。');
    args.push(start);
    if(type==='frontline')anchor=' AND (completed_at,id)<=(SELECT m.completed_at,m.id FROM frontline_matches m JOIN frontline_entries e ON m.id=e.match_id WHERE m.id=$'+args.length+' AND e.user_id=$1)';
    else anchor=' AND (completed_at,id)<=(SELECT m.completed_at,m.id FROM polar_matches m JOIN polar_entries e ON m.id=e.match_id WHERE m.id=$'+args.length+' AND e.user_id=$1)';
  }
  const {rows}=await db.query(`SELECT * FROM (${source}) list
    WHERE ($2::timestamptz IS NULL OR (COALESCE(completed_at,queued_at),id)<($2,$3::uuid))${anchor}
    ORDER BY COALESCE(completed_at,queued_at) DESC,id DESC LIMIT $4`,args);
  const matches=rows.slice(0,size).map(historyView);
  for(const match of matches){
    if(match.type==='polar' && match.has_replay && match.participants.some(p=>p.kills==null))await fillLegacyPolarKills(db,match);
  }
  return requested===null?{matches}:{matches,hasMore:rows.length>size};
}

export async function sendPersonalReplay(db,userId,id,res) {
  if (!uuid(id)) throw new HttpError(404,'找不到回放。');
  const {rows:[row]}=await db.query(`SELECT h.replay,h.decision_review FROM ${historySource('all')}
    WHERE h.id=$2 AND h.status='completed' AND octet_length(h.replay)>0`,[userId,id]);
  if (!row) throw new HttpError(404,'找不到回放。');
  return sendReplay(res,row.replay,row.decision_review);
}
