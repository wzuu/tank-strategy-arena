import {randomUUID} from 'node:crypto';
import {finished} from 'node:stream/promises';
import {transaction} from './db.mjs';
import {historySource,hasReplay} from './personal-history.mjs';
import {HttpError,uuid} from './validation.mjs';

const today="(clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date";
const hold="clock_timestamp()+interval '10 minutes'";
const ticketLife="clock_timestamp()+interval '30 minutes'";
const rowspec=`id,request_id,match_id,round,status,reserved_until>clock_timestamp() AS reserved,charged_day IS NOT NULL AS paid,
  ticket,ticket_until,octet_length(file) AS bytes,digest`;
const missing=()=>new HttpError(404,'找不到本人的视频导出。');

async function lock(client,user) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1),18)',[user]);
}
export async function videoQuota(db,user) {
  const {rows:[quota]}=await db.query(`SELECT count(*) FILTER(WHERE charged_day=${today})::int AS completed,
    count(*) FILTER(WHERE charged_day IS NULL AND (reserved_until>clock_timestamp() OR EXISTS (
      SELECT 1 FROM video_deliveries d WHERE d.job_id=v.id AND d.expires_at>clock_timestamp())))::int AS pending,
    (${today})::text AS day FROM video_exports v WHERE user_id=$1`,[user]);
  return {...quota,remaining:Math.max(0,3-quota.completed-quota.pending)};
}
async function requireSlot(client,user,row) {
  if (row?.paid || row?.reserved) return;
  // A second range of the same transfer shares its existing reservation.
  if (row && (await client.query('SELECT 1 FROM video_deliveries WHERE job_id=$1 AND expires_at>clock_timestamp() LIMIT 1',[row.id])).rowCount) return;
  if (!(await videoQuota(client,user)).remaining) throw new HttpError(429,'今天的三个视频下载名额均已使用或预留。');
}
function info(row) {
  return {id:row.id,matchId:row.match_id,round:row.round,status:row.status,completed:row.paid,
    bytes:row.bytes ?? 0,etag:row.digest ?? null,
    file:row.status==='ready' && row.bytes?'/api/videos/'+row.id+'/file?ticket='+row.ticket:null};
}
export async function videoInfo(db,user,id) {
  if (!uuid(id)) throw missing();
  const {rows:[row]}=await db.query('SELECT '+rowspec+' FROM video_exports WHERE id=$1 AND user_id=$2',[id,user]);
  if (!row) throw missing();
  return {video:info(row),quota:await videoQuota(db,user)};
}
export async function reserveVideo(db,user,{matchId,round,requestId}) {
  if (!uuid(requestId) || !Number.isInteger(round) || round<1 || round>10) throw new HttpError(422,'需要有效的请求 UUID 和局序号。');
  if (!uuid(matchId)) throw missing();
  return transaction(db,async client=>{
    await lock(client,user);
    const {rows:[previous]}=await client.query('SELECT '+rowspec+' FROM video_exports WHERE request_id=$1 AND user_id=$2',[requestId,user]);
    if (previous && (previous.match_id!==matchId.toLowerCase() || previous.round!==round)) throw new HttpError(409,'请求编号已用于另一局。');
    const {rows:[match]}=await client.query(`SELECT h.type FROM ${historySource('all')} WHERE h.id=$2 AND ${hasReplay}
      AND jsonb_array_length(h.rounds)>=$3`,[user,matchId,round]);
    if (!match) throw new HttpError(404,'找不到本人的该局历史回放。');
    await requireSlot(client,user,previous);
    const id=previous?.id ?? randomUUID();
    if (previous) {
      await client.query(`UPDATE video_exports SET status=CASE WHEN file IS NOT NULL THEN 'ready'
        WHEN status='encoding' AND reserved_until>clock_timestamp() THEN 'encoding' ELSE 'queued' END,
        reserved_until=CASE WHEN charged_day IS NULL OR file IS NULL THEN ${hold} END,
        ticket=CASE WHEN ticket_until>clock_timestamp() THEN ticket ELSE $2 END,ticket_until=${ticketLife} WHERE id=$1`,[id,randomUUID()]);
    } else {
      await client.query(`INSERT INTO video_exports(id,user_id,request_id,match_id,kind,round,reserved_until,ticket,ticket_until)
        VALUES($1,$2,$3,$4,$5,$6,${hold},$7,${ticketLife})`,[id,user,requestId,matchId,match.type,round,randomUUID()]);
    }
    return videoInfo(client,user,id);
  });
}
export async function cancelVideo(db,user,id) {
  if (!uuid(id)) throw missing();
  return transaction(db,async client=>{
    await lock(client,user);
    const result=await client.query(`UPDATE video_exports SET status=CASE WHEN charged_day IS NULL THEN 'cancelled' ELSE status END,
      reserved_until=NULL WHERE id=$1 AND user_id=$2`,[id,user]);
    if (!result.rowCount) throw missing();
    return videoInfo(client,user,id);
  });
}

function byteRange(value,length) {
  if (value===undefined) return [0,length-1];
  const match=/^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const from=match[1]?Number(match[1]):Math.max(0,length-Number(match[2]));
  const to=match[1] && match[2]?Math.min(length-1,Number(match[2])):length-1;
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from<=to && from<length ? [from,to] : null;
}

export async function deliverVideo(db,user,id,ticket,req,res) {
  if (!uuid(id) || !uuid(ticket)) throw missing();
  const token=randomUUID();
  const transfer=await transaction(db,async client=>{
    await lock(client,user);
    const {rows:[row]}=await client.query('SELECT '+rowspec+',ticket_until>clock_timestamp() AS valid FROM video_exports WHERE id=$1 AND user_id=$2 AND ticket=$3',[id,user,ticket]);
    if (!row) throw missing();
    if (!row.valid) throw new HttpError(410,'交付地址已到期，请使用原请求恢复下载。');
    if (row.status!=='ready' || !row.bytes) throw new HttpError(409,'该视频尚未就绪，请恢复原导出。');
    const etag='"'+row.digest+'"';
    const rangeHeader=!req.headers['if-range'] || req.headers['if-range']===etag?req.headers.range:undefined;
    const range=byteRange(rangeHeader,row.bytes);
    const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'private, no-store',ETag:etag,
      'Content-Disposition':'attachment; filename="arena-'+row.match_id+'-round-'+row.round+'.mp4"'};
    if (!range) return {status:416,headers:{...headers,'Content-Range':'bytes */'+row.bytes,'Content-Length':0}};
    const [from,to]=range;
    headers['Content-Length']=to-from+1;
    if (rangeHeader) headers['Content-Range']='bytes '+from+'-'+to+'/'+row.bytes;
    if (req.method!=='HEAD') {
      await requireSlot(client,user,row);
      const {rows:[active]}=await client.query('SELECT count(*)::int AS n FROM video_deliveries WHERE job_id=$1 AND expires_at>clock_timestamp()',[id]);
      if (active.n>=4) throw new HttpError(429,'该视频已有四个传输连接，请稍后续传。');
      await client.query("INSERT INTO video_deliveries VALUES($1,$2,clock_timestamp()+interval '2 minutes')",[token,id]);
      if (!row.paid) await client.query('UPDATE video_exports SET reserved_until='+hold+' WHERE id=$1',[id]);
    }
    return {range,bytes:row.bytes,status:rangeHeader?206:200,headers};
  });
  if (req.method==='HEAD' || !transfer.range) {res.writeHead(transfer.status,transfer.headers);return res.end();}
  const [from,to]=transfer.range;
  let success=false,written=from,deliveredAt;
  const timer=setTimeout(()=>res.destroy(),90000);
  try {
    res.writeHead(transfer.status,transfer.headers);
    const sent=finished(res,{cleanup:true});
    sent.catch(()=>{});
    while (written<=to) {
      if (res.destroyed) throw new Error('Video connection closed');
      const {rows:[chunk]}=await db.query(`SELECT substring(file FROM $3::int FOR $4::int) AS bytes FROM video_exports
        WHERE id=$1 AND user_id=$2 AND status='ready' AND file IS NOT NULL`,[id,user,written+1,Math.min(256*1024,to-written+1)]);
      if (!chunk?.bytes.length) throw new Error('Video delivery interrupted');
      if (res.destroyed) throw new Error('Video connection closed');
      await new Promise((resolve,reject)=>{
        const closed=()=>reject(new Error('Video connection closed'));
        res.once('close',closed);
        res.write(chunk.bytes,error=>{
          res.off('close',closed);
          if (error) reject(error);else resolve();
        });
      });
      written+=chunk.bytes.length;
    }
    res.end();
    await sent;
    success=true;
    deliveredAt=new Date();
  } finally {
    clearTimeout(timer);
    await transaction(db,async client=>{
      await lock(client,user);
      // Keep acknowledged prefixes for a native range resume. An interrupted HTTP response
      // cannot confirm its final byte or trigger a charge by itself.
      const end=success?to+1:Math.min(written,to);
      if (end>from) {
        await client.query(`UPDATE video_exports SET covered=covered+int8multirange(int8range($2,$3,'[)')),
          charged_day=CASE WHEN $5::timestamptz IS NOT NULL AND (covered+int8multirange(int8range($2,$3,'[)'))) @> int8range(0,$4,'[)')
            THEN COALESCE(charged_day,($5::timestamptz AT TIME ZONE 'Asia/Shanghai')::date) ELSE charged_day END
          WHERE id=$1`,[id,from,end,transfer.bytes,deliveredAt]);
      }
      await client.query('DELETE FROM video_deliveries WHERE token=$1',[token]);
      await client.query(`UPDATE video_exports SET reserved_until=CASE WHEN charged_day IS NOT NULL OR status='cancelled' OR NOT $2
        THEN NULL ELSE ${hold} END WHERE id=$1`,[id,success]);
    });
  }
}
