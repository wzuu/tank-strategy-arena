import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGunzip} from 'node:zlib';

// Only the compressed replay is held in memory. Slow or disconnected clients backpressure the pipeline.
export async function sendReplayEnvelope(res,fields,replay,headers={}) {
  const prefix = JSON.stringify(fields).slice(0,-1)+',"replay":';
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store',...headers});
  await pipeline(Readable.from([replay]),createGunzip(),async function* (chunks) {
    yield prefix;
    yield* chunks;
    yield '}';
  },res);
}
