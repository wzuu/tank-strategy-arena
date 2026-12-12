// Non-fragmented MP4 for the two constant-rate WebCodecs tracks. AVC baseline
// has no reordered frames. Interleave by timestamp so streaming readers
// can decode either track without buffering an entire round first.
const text=s=>new TextEncoder().encode(s);
const short=n=>Uint8Array.of(n>>>8,n);
const word=n=>Uint8Array.of(n>>>24,n>>>16,n>>>8,n);
const zeros=n=>new Uint8Array(n);
const matrix=[word(65536),zeros(12),word(65536),zeros(12),word(0x40000000)];

function join(parts){
  const bytes=new Uint8Array(parts.reduce((length,part)=>length+part.length,0));
  let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  return bytes;
}
function box(type,...fields){
  const bytes=join(fields);
  return join([word(8+bytes.length),text(type),bytes]);
}
const full=(type,...parts)=>box(type,word(0),...parts);

function sampleEntry(track){
  if(track.video){
    return box('avc1',zeros(6),short(1),zeros(16),short(track.width),short(track.height),
      word(72*65536),word(72*65536),word(0),short(1),zeros(32),short(24),short(65535),
      box('avcC',track.description));
  }
  const descriptor=(tag,...parts)=>{
    const data=join(parts);
    if(data.length>127)throw Error('Unexpected AAC configuration');
    return join([Uint8Array.of(tag,data.length),data]);
  };
  const config=descriptor(4,Uint8Array.of(0x40,0x15),zeros(3),word(track.bitrate),word(track.bitrate),
    descriptor(5,track.description));
  const stream=descriptor(3,short(2),zeros(1),config,descriptor(6,Uint8Array.of(2)));
  return box('mp4a',zeros(6),short(1),zeros(8),short(1),short(16),word(0),word(track.rate*65536),full('esds',stream));
}

function trackBox(track,start){
  const {video,samples,rate,step}=track;
  const count=samples.length,duration=count*step;
  const header=box('tkhd',word(3),zeros(8),word(video?1:2),word(0),word(Math.ceil(duration*1000/rate)),
    zeros(12),short(video?0:256),short(0),...matrix,word(video?track.width*65536:0),word(video?track.height*65536:0));
  const mediaHeader=full('mdhd',zeros(8),word(rate),word(duration),short(0x55c4),short(0));
  const handler=full('hdlr',word(0),text(video?'vide':'soun'),zeros(13));
  const dataInfo=box('dinf',full('dref',word(1),box('url ',word(1))));
  const tables=box('stbl',
    full('stsd',word(1),sampleEntry(track)),
    full('stts',word(1),word(count),word(step)),
    full('stsc',word(1),word(1),word(1),word(1)),
    full('stsz',word(0),word(count),join(samples.map(sample=>word(sample.length)))),
    full('stco',word(count),join(track.offsets.map(offset=>word(start+offset)))),
    ...(video?[full('stss',word(track.keys.length),join(track.keys.map(word)))]:[]));
  const mediaInfo=box('minf',video?box('vmhd',word(1),zeros(8)):full('smhd',word(0)),dataInfo,tables);
  return box('trak',header,box('mdia',mediaHeader,handler,mediaInfo));
}

export function muxVideo(video,audio){
  const type=box('ftyp',text('isom'),word(512),text('isomiso2avc1mp41'));
  const duration=Math.max(...[video,audio].map(track=>Math.ceil(track.samples.length*track.step*1000/track.rate)));
  const header=full('mvhd',zeros(8),word(1000),word(duration),word(65536),short(256),zeros(10),...matrix,zeros(24),word(3));
  const chunks=[];
  let offset=0;
  video.offsets=[];audio.offsets=[];
  while(video.offsets.length<video.samples.length || audio.offsets.length<audio.samples.length){
    const videoTime=video.offsets.length*video.step/video.rate;
    const audioTime=audio.offsets.length*audio.step/audio.rate;
    const track=audio.offsets.length===audio.samples.length ||
      (video.offsets.length<video.samples.length && videoTime<=audioTime)?video:audio;
    const sample=track.samples[track.offsets.length];
    track.offsets.push(offset);chunks.push(sample);offset+=sample.length;
  }
  const movie=start=>box('moov',header,trackBox(video,start),trackBox(audio,start));
  const index=movie(type.length+movie(0).length+8);
  return new Blob([type,index,word(8+offset),text('mdat'),...chunks],{type:'video/mp4'});
}
