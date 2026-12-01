import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGunzip,createGzip} from 'node:zlib';

async function* replayJson(replay,review) {
  let first=true;
  for await (const bytes of Readable.from([replay]).pipe(createGunzip())) {
    if (first && review) {
      // Our stored replay starts with an object. Insert just the viewer's review
      // while streaming, without materializing the frame arrays.
      if (bytes[0]!==123) throw new Error('Invalid stored replay');
      yield '{"review":'+JSON.stringify(review)+',';
      yield bytes.subarray(1);
    } else yield bytes;
    first=false;
  }
}

export async function sendReplay(res,replay,review) {
  const headers={'Content-Type':'application/json','Content-Encoding':'gzip','Cache-Control':'private, no-store'};
  if (!review) {
    res.writeHead(200,{...headers,'Content-Length':replay.length});
    return res.end(replay);
  }
  res.writeHead(200,headers);
  await pipeline(replayJson(replay,review),createGzip(),res);
}

// Only the compressed replay is held in memory. Slow or disconnected clients backpressure the pipeline.
export async function sendReplayEnvelope(res,fields,replay,headers={},review=null) {
  const prefix = JSON.stringify(fields).slice(0,-1)+',"replay":';
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store',...headers});
  await pipeline(replayJson(replay,review),async function* (chunks) {
    yield prefix;
    yield* chunks;
    yield '}';
  },res);
}
