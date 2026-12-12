import {promisify} from 'node:util';
import {gunzip} from 'node:zlib';
import {HttpError} from './validation.mjs';

const unzip=promisify(gunzip);
const unavailable=()=>new HttpError(503,'回放片段暂时不可用。');

// A slice boundary can carry the closing frame of one round and the
// opening frame of the next. The first response starts at the latter.
// Round lengths are multiples of 50 ms. Round to milliseconds separately
// to avoid moving an exact boundary into the following segment.
export async function readFrontlineArchive(db,id,rounds,count,number,after,tail=false){
  if(!rounds[number-1])throw new HttpError(422,'本场没有所选小局。');
  const load=async segment=>{
    const {rows:[row]}=await db.query('SELECT replay FROM frontline_segments WHERE match_id=$1 AND segment=$2',[id,segment]);
    if(!row)throw unavailable();
    const sections=JSON.parse(await unzip(row.replay));
    if(!sections.length||sections.some(s=>!s.frames?.length))throw unavailable();
    return sections;
  };
  if(after){
    const sections=await load(after+1);
    if(sections[0].number<number)throw new HttpError(422,'回放位置早于所选小局。');
    return {cursor:after+1,sections};
  }
  // A long overtime may span thousands of segments. Seek the last minute
  // of THIS round, retaining subsequent rounds and the recorded clock.
  const target=tail?Math.max(0,Math.floor((rounds[number-1].duration-60)*4)/4):0;
  const prior=rounds.slice(0,number-1).reduce((ms,r)=>ms+Math.round(r.duration*1000),0)+target*1000;
  // Current recordings have a 12 s opener and 60 s continuations. Earlier
  // recordings use 60 s throughout. Verify the first sample before serving
  // it and seek by round number if the storage cadence differs.
  let low=1,high=count,cursor=Math.min(count,1+Math.ceil(Math.max(0,prior-12000)/60000));
  while(low<=high){
    const sections=await load(cursor);
    const index=sections.findIndex(s=>s.number===number&&s.frames[0].t<=target&&s.frames.at(-1).t>=target);
    if(index>=0){
      const selected=sections.slice(index),first=selected[0];
      if(target>0){
        first.frames=first.frames.filter(f=>f.t>=target);
        first.events=first.events.filter(e=>e.t>=target);
      }
      return {cursor,sections:selected};
    }
    const last=sections.at(-1);
    if(last.number<number || last.number===number&&last.frames.at(-1).t<target)low=cursor+1;
    else high=cursor-1;
    cursor=Math.floor((low+high)/2);
  }
  throw unavailable();
}
