import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGunzip} from 'node:zlib';
import {HttpError, uuid} from './validation.mjs';
import {systemOpponentInfo} from './ranking.mjs';

const FORMAT_VERSION = 1;
const utcFormat = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';
const metadataColumns = `
  m.id,m.season,m.kind,m.system_opponent,m.rule_version,m.engine_version,
  to_char(m.queued_at AT TIME ZONE 'UTC','${utcFormat}') AS queued_at,
  to_char(m.completed_at AT TIME ZONE 'UTC','${utcFormat}') AS completed_at,
  m.rounds,m.winner_slot,e.slot,e.tank_name,other.tank_name AS opponent`;
const participantMatches = `
  FROM entries e JOIN matches m ON m.id=e.match_id
  LEFT JOIN entries other ON other.match_id=m.id AND other.slot<>e.slot
  WHERE e.user_id=$1 AND m.status='completed' AND m.completed_at IS NOT NULL
    AND octet_length(m.replay)>0`;

function metadata(row) {
  const score = [0,0];
  for (const {winner} of row.rounds ?? []) {
    if (winner===0 || winner===1) score[winner]++;
  }
  const system = systemOpponentInfo(row.kind,row.system_opponent);
  const opponent = system?.name ?? row.opponent;
  return {
    id:row.id, season:row.season, kind:row.kind, systemOpponent:system?.id ?? null,
    ruleVersion:row.rule_version, engineVersion:row.engine_version,
    queuedAt:row.queued_at, completedAt:row.completed_at,
    players:row.slot===0 ? [row.tank_name,opponent] : [opponent,row.tank_name],
    viewerSlot:row.slot, score, winnerSlot:row.winner_slot,
    result:row.winner_slot===null ? 'draw' : row.slot===row.winner_slot ? 'win' : 'loss'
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
  if (!Array.isArray(fields) || fields.length!==5 || fields[0]!==FORMAT_VERSION || !uuid(fields[4])) {
    throw new HttpError(422,'训练记录游标无效。');
  }
  const [,from,to,time,id] = fields;
  return {
    from:from===null ? null : utcTimestamp(from), to:to===null ? null : utcTimestamp(to),
    time:utcTimestamp(time), id
  };
}

export async function listTrainingMatches(db,userId,params) {
  const allowed = new Set(['from','to','limit','cursor']);
  for (const key of params.keys()) {
    if (!allowed.delete(key)) throw new HttpError(422,'查询参数无效或重复。');
  }
  const limitText = params.get('limit') ?? '50';
  if (!/^[1-9]\d{0,2}$/.test(limitText) || Number(limitText)>100) throw new HttpError(422,'limit 应在 1 至 100 之间。');
  const limit = Number(limitText);
  const cursor = params.has('cursor') ? decodeCursor(params.get('cursor')) : null;
  const from = params.has('from') ? utcTimestamp(params.get('from')) : cursor?.from ?? null;
  const to = params.has('to') ? utcTimestamp(params.get('to')) : cursor?.to ?? null;
  if ((from && to && from>=to) || (cursor && (from!==cursor.from || to!==cursor.to ||
      (from && cursor.time<from) || (to && cursor.time>=to)))) {
    throw new HttpError(422,'时间范围无效或与游标不符。');
  }
  const {rows} = await db.query(`SELECT ${metadataColumns} ${participantMatches}
    AND ($2::timestamptz IS NULL OR m.completed_at>=$2)
    AND ($3::timestamptz IS NULL OR m.completed_at<$3)
    AND ($4::timestamptz IS NULL OR (m.completed_at,m.id)>($4,$5::uuid))
    ORDER BY m.completed_at,m.id LIMIT $6`,[userId,from,to,cursor?.time,cursor?.id,limit+1]);
  const matches = rows.slice(0,limit).map(metadata);
  let nextCursor = null;
  if (rows.length>limit) {
    const last = matches.at(-1);
    nextCursor = Buffer.from(JSON.stringify([FORMAT_VERSION,from,to,last.completedAt,last.id])).toString('base64url');
  }
  return {formatVersion:FORMAT_VERSION,matches,nextCursor};
}

export async function downloadTrainingReplay(db,userId,matchId,res) {
  if (!uuid(matchId)) throw new HttpError(404,'找不到回放。');
  const {rows:[row]} = await db.query(`SELECT ${metadataColumns},m.replay ${participantMatches}
    AND m.id=$2`,[userId,matchId]);
  if (!row) throw new HttpError(404,'找不到回放。');
  const envelope = JSON.stringify({formatVersion:FORMAT_VERSION,match:metadata(row)});
  res.writeHead(200,{
    'Content-Type':'application/json; charset=utf-8',
    'Content-Disposition':`attachment; filename="tank-arena-${row.id}.json"`,
    'Cache-Control':'private, no-store'
  });
  // The stored replay is trusted engine output. Inflate into the response with backpressure.
  await pipeline(Readable.from([row.replay]),createGunzip(),async function* (replay) {
    yield envelope.slice(0,-1)+',"replay":';
    yield* replay;
    yield '}';
  },res);
}
