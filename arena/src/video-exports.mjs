import {randomUUID} from 'node:crypto';
import {finished} from 'node:stream/promises';
import {transaction} from './db.mjs';
import {historySource,hasReplay} from './personal-history.mjs';
import {HttpError,uuid} from './validation.mjs';

const today="(statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::date";
const hold="clock_timestamp()+interval '10 minutes'";
const ticketLife="clock_timestamp()+interval '30 minutes'";
const rowspec=`id,request_id,match_id,round,status,reserved_until>clock_timestamp() AS reserved,charged_day IS NOT NULL AS paid,
  quota_source,ticket,ticket_until,render_version,octet_length(file) AS bytes,digest`;
const missing=()=>new HttpError(404,'找不到本人的视频导出。');

async function lock(client,user) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1),18)',[user]);
}
export async function videoQuota(db,user) {
  const {rows:[q]}=await db.query(`WITH jobs AS (
    SELECT v.charged_day,v.quota_source,v.charged_day IS NULL AND v.quota_source IS NOT NULL AND
      (v.reserved_until>clock_timestamp() OR EXISTS(SELECT FROM video_deliveries d WHERE d.job_id=v.id AND d.expires_at>clock_timestamp())) AS held
    FROM video_exports v WHERE v.user_id=$1 AND (v.charged_day=${today} OR v.charged_day IS NULL)
  ) SELECT count(*) FILTER(WHERE charged_day=${today})::int AS completed,
    count(*) FILTER(WHERE charged_day=${today} AND quota_source IN ('free','legacy'))::int AS free_used,
    count(*) FILTER(WHERE held AND quota_source='free')::int AS free_held,
    count(*) FILTER(WHERE held AND quota_source='purchased')::int AS purchased_held,
    COALESCE((SELECT download_credits FROM polar_accounts WHERE user_id=$1),0) AS credits,
    (SELECT price FROM shop_products WHERE id='download-credit' AND listed) AS download_price,
    COALESCE((SELECT coin_units FROM polar_accounts WHERE user_id=$1),0) AS coin_units,(${today})::text AS day FROM jobs`,[user]);
  const freeRemaining=Math.max(0,1-q.free_used-q.free_held),purchasedRemaining=Math.max(0,q.credits-q.purchased_held);
  return {day:q.day,freeRemaining,purchasedRemaining,remaining:freeRemaining+purchasedRemaining,
    completed:q.completed,pending:q.free_held+q.purchased_held,coins:Number(q.coin_units)/120,downloadPrice:q.download_price};
}
async function requireSlot(client,user,row) {
  if(row?.paid)return row.quota_source;
  if(row?.quota_source && (row.reserved || (await client.query(
    'SELECT FROM video_deliveries WHERE job_id=$1 AND expires_at>clock_timestamp() LIMIT 1',[row.id])).rowCount))return row.quota_source;
  const quota=await videoQuota(client,user);
  if(quota.freeRemaining)return 'free';
  if(quota.purchasedRemaining)return 'purchased';
  throw new HttpError(429,'今日免费次数和已购下载次数已用完或已预留。',{code:'download_quota',quota});
}
function info(row) {
  // Local builds reserve the same job without a server file. Their ticket
  // acknowledges handoff to the browser for this user and this request.
  const local=row.status==='ready' && !row.bytes && row.reserved && !row.paid;
  return {id:row.id,matchId:row.match_id,round:row.round,status:row.status,completed:row.paid,
    ...(local?{localReceipt:row.ticket}:{}),
    bytes:row.bytes ?? 0,etag:row.digest ?? null,
    file:row.status==='ready' && row.bytes?'/api/videos/'+row.id+'/file?ticket='+row.ticket:null};
}
export async function videoInfo(db,user,id) {
  if (!uuid(id)) throw missing();
  const {rows:[row]}=await db.query('SELECT '+rowspec+' FROM video_exports WHERE id=$1 AND user_id=$2',[id,user]);
  if (!row) throw missing();
  return {video:info(row),quota:await videoQuota(db,user)};
}
async function chargeVideo(client,user,job) {
  const quota=await videoQuota(client,user);
  // A reservation can cross midnight. Consume an available free slot first.
  const source=job.quota_source==='purchased' && quota.freeRemaining?'free':job.quota_source;
  if(source==='purchased'){
    const spent=await client.query('UPDATE polar_accounts SET download_credits=download_credits-1 WHERE user_id=$1 AND download_credits>0',[user]);
    if(!spent.rowCount)throw new Error('Missing reserved download credit');
  }
  await client.query('UPDATE video_exports SET quota_source=$2,charged_day=$3,reserved_until=NULL WHERE id=$1',[job.id,source,quota.day]);
}

export async function reserveVideo(db,user,{matchId,round,requestId,local,localReceipt}) {
  if (!uuid(requestId) || !Number.isInteger(round) || round<1 || round>10) throw new HttpError(422,'需要有效的请求 UUID 和局序号。');
  if (!uuid(matchId)) throw missing();
  return transaction(db,async client=>{
    await lock(client,user);
    const {rows:[previous]}=await client.query('SELECT '+rowspec+' FROM video_exports WHERE request_id=$1 AND user_id=$2',[requestId,user]);
    if (previous && (previous.match_id!==matchId.toLowerCase() || previous.round!==round)) throw new HttpError(409,'请求编号已用于另一局。');
    if(localReceipt!==undefined){
      if(!previous || !uuid(localReceipt) || previous.ticket!==localReceipt)throw missing();
      if(!previous.paid){
        if(previous.status!=='ready' || previous.bytes || !previous.reserved)throw new HttpError(409,'本地导出预留已失效，请重试本次下载。');
        await chargeVideo(client,user,previous);
      }
      return videoInfo(client,user,previous.id);
    }
    const {rows:[match]}=await client.query(`SELECT h.type FROM ${historySource('all')} WHERE h.id=$2 AND ${hasReplay}
      AND jsonb_array_length(h.rounds)>=$3
      UNION ALL SELECT 'polar' FROM polar_matches m JOIN polar_entries e ON e.match_id=m.id
      WHERE m.id=$2 AND e.user_id=$1 AND m.mode='polar' AND m.status='completed' AND m.replay IS NOT NULL AND $3=1`,[user,matchId,round]);
    if (!match) throw new HttpError(404,'找不到本人的该局历史回放。');
    const source=await requireSlot(client,user,previous);
    const id=previous?.id ?? randomUUID();
    if (previous) {
      await client.query(`UPDATE video_exports SET status=CASE WHEN file IS NOT NULL THEN 'ready'
        WHEN status='encoding' AND reserved_until>clock_timestamp() THEN 'encoding' ELSE 'queued' END,
        quota_source=$3,reserved_until=CASE WHEN charged_day IS NULL OR file IS NULL THEN ${hold} END,
        ticket=CASE WHEN ticket_until>clock_timestamp() THEN ticket ELSE $2 END,ticket_until=${ticketLife} WHERE id=$1`,[id,randomUUID(),source]);
    } else {
      await client.query(`INSERT INTO video_exports(id,user_id,request_id,match_id,kind,round,reserved_until,ticket,ticket_until,quota_source)
        VALUES($1,$2,$3,$4,$5,$6,${hold},$7,${ticketLife},$8)`,[id,user,requestId,matchId,match.type,round,randomUUID(),source]);
    }
    if(local===true && (!previous || (previous.render_version===2 && !previous.bytes && previous.status!=='encoding'))){
      // This transaction has not published a queue entry to the worker.
      await client.query("UPDATE video_exports SET status='ready' WHERE id=$1",[id]);
      const result=await videoInfo(client,user,id);
      result.video.local=true;
      return result;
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
      const source=await requireSlot(client,user,row);
      const {rows:[active]}=await client.query('SELECT count(*)::int AS n FROM video_deliveries WHERE job_id=$1 AND expires_at>clock_timestamp()',[id]);
      if (active.n>=4) throw new HttpError(429,'该视频已有四个传输连接，请稍后续传。');
      await client.query("INSERT INTO video_deliveries VALUES($1,$2,clock_timestamp()+interval '2 minutes')",[token,id]);
      if (!row.paid) await client.query('UPDATE video_exports SET reserved_until='+hold+',quota_source=$2 WHERE id=$1',[id,source]);
    }
    return {range,bytes:row.bytes,status:rangeHeader?206:200,headers};
  });
  if (req.method==='HEAD' || !transfer.range) {res.writeHead(transfer.status,transfer.headers);return res.end();}
  const [from,to]=transfer.range;
  let success=false,written=from;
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

  } finally {
    clearTimeout(timer);
    await transaction(db,async client=>{
      await lock(client,user);
      // Keep acknowledged prefixes for a native range resume. An interrupted HTTP response
      // cannot confirm its final byte or trigger a charge by itself.
      const end=success?to+1:Math.min(written,to);
      if (end>from) {
        const {rows:[job]}=await client.query(`UPDATE video_exports SET covered=covered+int8multirange(int8range($2,$3,'[)'))
          WHERE id=$1 RETURNING charged_day IS NULL AND covered @> int8range(0,$4,'[)') AS due,quota_source`,[id,from,end,transfer.bytes]);
        if(success && job.due)await chargeVideo(client,user,{id,quota_source:job.quota_source});
      }
      await client.query('DELETE FROM video_deliveries WHERE token=$1',[token]);
      await client.query(`UPDATE video_exports SET reserved_until=CASE WHEN charged_day IS NOT NULL OR status='cancelled' OR NOT $2
        THEN NULL ELSE ${hold} END WHERE id=$1`,[id,success]);
    });
  }
}
