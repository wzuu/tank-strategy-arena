import {HttpError, uuid} from './validation.mjs';
import {hasReplay,historySource,historyView} from './personal-history.mjs';
import {sendReplayEnvelope} from './replay-response.mjs';

const FORMAT_VERSION = 1;
const utcFormat = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';
const metadataColumns = `h.decision_review->'summary' AS rule_analysis,
  h.strategy_id,h.version_name,h.file_revision,(SELECT r.file_id FROM file_revisions r WHERE r.id=h.file_revision) AS file_id,h.id,h.type,h.season,h.kind,h.system_opponent,h.rule_version,h.engine_version,h.participants,
  to_char(h.queued_at AT TIME ZONE 'UTC','${utcFormat}') AS queued_at,
  to_char(h.completed_at AT TIME ZONE 'UTC','${utcFormat}') AS completed_at,
  h.rounds,h.winner_slot,h.slot,h.tank_name,h.opponent,h.rank_before,h.rank_after,h.rating_before,h.rating_after,
  h.ranking_mode,h.points_before,h.points_after,h.opponent_points_before,h.opponent_points_after,h.opponent_rank_before,h.opponent_rank_after`;

function metadata(row) {
  return {...matchMetadata(row),strategyRef:{fileId:row.file_id,revisionId:row.file_revision,...(row.version_name?{versionName:row.version_name}:{}),tankVersionId:row.strategy_id}};
}
function matchMetadata(row) {
  if (row.ranking_mode==='trio') {
    const mine=row.participants[row.slot];
    return {formatVersion:2,ruleAnalysis:row.rule_analysis??null,id:row.id,type:row.type,season:row.season,kind:row.kind,rankingMode:'trio',scoringVersion:row.rounds?.[0]?.scoringVersion??'trio-net-v1',
      ruleVersion:row.rule_version,engineVersion:row.engine_version,queuedAt:row.queued_at,completedAt:row.completed_at,
      players:row.participants.map(p=>p.name),participants:row.participants,viewerSlot:row.slot,rounds:row.rounds,
      score:row.participants.map(p=>p.score),places:row.participants.map(p=>p.place),winnerSlot:row.winner_slot,
      result:mine.place===1?(row.winner_slot===null?'draw':'win'):'loss',rankBefore:mine.rankBefore ?? null,rankAfter:mine.rankAfter ?? null,
      ...(row.type==='practice'?{ratingBefore:null,ratingAfter:null}:{}),
      pointsBefore:mine.pointsBefore,pointsAfter:mine.pointsAfter};
  }
  const score = [0,0];
  for (const {winner} of row.rounds ?? []) {
    if (winner===0 || winner===1) score[winner]++;
  }
  const {system_opponent,opponent} = historyView(row);
  return {
    id:row.id, type:row.type, season:row.season, kind:row.kind, systemOpponent:system_opponent,
    ruleVersion:row.rule_version, engineVersion:row.engine_version,
    queuedAt:row.queued_at, completedAt:row.completed_at,
    players:row.slot===0 ? [row.tank_name,opponent] : [opponent,row.tank_name],
    viewerSlot:row.slot, score, winnerSlot:row.winner_slot,
    result:row.winner_slot===null ? 'draw' : row.slot===row.winner_slot ? 'win' : 'loss',
    rankBefore:row.rank_before, rankAfter:row.rank_after, ratingBefore:row.rating_before, ratingAfter:row.rating_after,
    ...(row.ranking_mode==='points' ? {rankingMode:'points',rounds:row.rounds,pointsBefore:row.points_before,pointsAfter:row.points_after,
      opponentPointsBefore:row.opponent_points_before,opponentPointsAfter:row.opponent_points_after,
      opponentRankBefore:row.opponent_rank_before,opponentRankAfter:row.opponent_rank_after} : {}),
    ...(row.type==='practice' ? {rounds:row.rounds} : {})
  };
}

// Preserve all six PostgreSQL fractional digits when applying the UTC offset.
function utcTimestamp(value) {
  const parts = typeof value==='string' && /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,6}))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (parts) {
    const [,date,time,fraction='',zone] = parts;
    const day = new Date(date+'T00:00:00Z');
    const instant = new Date(date+'T'+time+zone);
    if (Number.isFinite(day.getTime()) && day.toISOString().slice(0,10)===date &&
        !date.startsWith('0000') && instant.getUTCFullYear()>=1 && instant.getUTCFullYear()<=9999) {
      return instant.toISOString().slice(0,19)+'.'+fraction.padEnd(6,'0')+'Z';
    }
  }
  throw new HttpError(422,'时间须为包含秒和时区的 RFC 3339 时间戳，小数最多六位。');
}

function decodeCursor(value) {
  let fields;
  if (value.length<=512 && /^[A-Za-z0-9_-]+$/.test(value)) {
    try {
      const bytes = Buffer.from(value,'base64url');
      if (bytes.toString('base64url')===value) fields = JSON.parse(bytes.toString('utf8'));
    } catch { /* Invalid cursor data. */ }
  }
  if (!Array.isArray(fields) || ![5,6].includes(fields.length) || fields[0]!==FORMAT_VERSION || !uuid(fields[4])) {
    throw new HttpError(422,'训练记录游标无效。');
  }
  // Cursors issued before practice exports refer to ranked matches only.
  const [,from,to,time,id,type='ranked'] = fields;
  return {
    from:from===null ? null : utcTimestamp(from), to:to===null ? null : utcTimestamp(to),
    time:utcTimestamp(time), id, type
  };
}

export async function listTrainingMatches(db,userId,params) {
  const allowed = new Set(['from','to','limit','cursor','type']);
  for (const key of params.keys()) {
    if (!allowed.delete(key)) throw new HttpError(422,'查询参数无效或重复。');
  }
  const limitText = params.get('limit') ?? '50';
  if (!/^[1-9]\d{0,2}$/.test(limitText) || Number(limitText)>100) throw new HttpError(422,'limit 应在 1 至 100 之间。');
  const limit = Number(limitText);
  const cursor = params.has('cursor') ? decodeCursor(params.get('cursor')) : null;
  const type = params.get('type') ?? cursor?.type ?? 'ranked';
  const from = params.has('from') ? utcTimestamp(params.get('from')) : cursor?.from ?? null;
  const to = params.has('to') ? utcTimestamp(params.get('to')) : cursor?.to ?? null;
  if ((from && to && from>=to) || (cursor && (type!==cursor.type || from!==cursor.from || to!==cursor.to ||
      (from && cursor.time<from) || (to && cursor.time>=to)))) {
    throw new HttpError(422,'时间范围无效或与游标不符。');
  }
  const {rows} = await db.query(`SELECT ${metadataColumns} FROM ${historySource(type)} WHERE ${hasReplay}
    AND ($2::timestamptz IS NULL OR h.completed_at>=$2)
    AND ($3::timestamptz IS NULL OR h.completed_at<$3)
    AND ($4::timestamptz IS NULL OR (h.completed_at,h.id)>($4,$5::uuid))
    ORDER BY h.completed_at,h.id LIMIT $6`,[userId,from,to,cursor?.time,cursor?.id,limit+1]);
  const matches = rows.slice(0,limit).map(metadata);
  let nextCursor = null;
  if (rows.length>limit) {
    const last = matches.at(-1);
    nextCursor = Buffer.from(JSON.stringify([FORMAT_VERSION,from,to,last.completedAt,last.id,type])).toString('base64url');
  }
  return {formatVersion:FORMAT_VERSION,matches,nextCursor};
}

export async function downloadTrainingReplay(db,userId,matchId,res) {
  if (!uuid(matchId)) throw new HttpError(404,'找不到回放。');
  const {rows:[row]} = await db.query(`SELECT ${metadataColumns},h.replay,h.decision_review FROM ${historySource('all')}
    WHERE ${hasReplay} AND h.id=$2`,[userId,matchId]);
  if (!row) throw new HttpError(404,'找不到回放。');
  const match=metadata(row);
  return sendReplayEnvelope(res,{formatVersion:match.formatVersion ?? FORMAT_VERSION,match},row.replay,{
    'Content-Disposition':`attachment; filename="tank-arena-${row.id}.json"`
  },row.decision_review);
}
