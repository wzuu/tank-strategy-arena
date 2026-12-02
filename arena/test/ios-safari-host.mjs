import {readFile} from 'node:fs/promises';
import {server} from '../src/server.mjs';
import {pool} from '../src/db.mjs';

// Safari connects to the application's own Node HTTP parser, request stream and database.
// Test-only routes collect results. The ordinary app module loads the check after startup.
const clientOrigin=process.env.PUBLIC_ORIGIN;
if (clientOrigin!=='http://127.0.0.1:4174' || process.env.ARENA_DEV!=='1') throw new Error('Expected loopback iOS test configuration');
const script=await readFile(new URL('./ios-safari-browser.mjs',import.meta.url));
const audioProbe=await readFile(new URL('./replay-audio-probe.mjs',import.meta.url));
const [arenaRequest]=server.listeners('request');
server.removeListener('request',arenaRequest);
let done=false;
let nativeFile=null,nativePlayback=false;
function end(code,reason) {
  if (done) return;
  done=true;
  clearTimeout(deadline);
  console.log(reason);
  process.exitCode=code;
  server.close(()=>void pool.end());
  server.closeAllConnections();
}
function apiTag(url) {
  const path=url.split('?')[0];
  if (/^\/api\/videos(?:\/(?:quota|[a-f0-9-]+)(\/file)?)?$/.test(path)) {
    return path.replace(/[a-f0-9-]{36}/,'job');
  }
  return ['/api/me','/api/dev-session','/api/loadout','/api/strategies','/api/challenges'].includes(path)?path:null;
}
server.on('clientError',(error,socket)=>{
  console.error('http_rejected',error.code ?? 'unknown');
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  else socket.destroy();
});
server.on('request',(req,res)=>{
  const tag=apiTag(req.url);
  if (tag) {
    console.log('http_request',req.method,tag,'length',req.headers['content-length'] ?? 'none',
      'chunked',req.headers['transfer-encoding']==='chunked','hostMatches',req.headers.host==='127.0.0.1:4174');
    res.once('finish',()=>console.log('http_response',req.method,tag,res.statusCode,res.getHeader('content-type') ?? 'none'));
  }
  if (!req.url.startsWith('/__ios/')) {
    if (req.url==='/app.mjs' && req.method==='GET') {
      const end=res.end;
      res.end=function(chunk,encoding,callback) {
        if (res.statusCode===200) {
          if (chunk!=null) res.write(chunk,encoding);
          return end.call(res,"\nwindow.iosRankedOnly="+(process.env.IOS_RANKED_ONLY==='true')+";void import('/__ios/check.mjs');\n",callback);
        }
        return end.call(res,chunk,encoding,callback);
      };
    }
    return arenaRequest(req,res);
  }
  if (req.headers.host!==new URL(clientOrigin).host || !req.url.startsWith('/') || /^\/[\\/]/.test(req.url) || req.url.includes('\\')) {
    res.writeHead(400);return res.end();
  }
  const target=new URL(req.url,clientOrigin);
  if (target.origin!==clientOrigin) {res.writeHead(400);return res.end();}
  const path=target.pathname;
  if (path==='/__ios/ready') return res.end('ready');
  if (path==='/__ios/native') {
    if (req.method==='POST') {
      if (req.headers.origin!==clientOrigin) {res.writeHead(403);return res.end();}
      if (!nativePlayback || req.headers['x-saved-sha256']!==nativeFile?.sha256 ||
          Number(req.headers['x-saved-bytes'])!==nativeFile?.savedBytes || !(Number(req.headers['x-aac-peak'])>.0001)) {res.writeHead(409);return res.end();}
      return res.end('confirmed',()=>end(0,'MobileSafari passed: verified playback and native Downloads bytes'));
    }
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    return res.end(JSON.stringify({enabled:Boolean(process.env.IOS_DEVICE),file:nativeFile}));
  }
  if (path==='/__ios/check.mjs') {
    res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'});
    return res.end(script);
  }
  if (path==='/__ios/audio-probe.mjs') {
    res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'});
    return res.end(audioProbe);
  }
  if (path==='/__ios/event' && req.method==='POST') {
    if (req.headers.origin!==clientOrigin) {res.writeHead(403);return res.end();}
    let body='';
    req.on('data',part=>{if (body.length<8000) body+=part;});
    return req.on('end',()=>{
      let data;
      try { data=JSON.parse(body); } catch { res.writeHead(400); return res.end(); }
      if (data.status==='native-ready' && /^arena-[a-f0-9-]+-round-\d+\.mp4$/.test(data.detail?.name)
          && /^[a-f0-9]{64}$/.test(data.detail?.sha256) && Number.isSafeInteger(data.detail.savedBytes)
          && data.detail.savedBytes>1024) nativeFile=data.detail;
      if (data.status==='verified' && data.stage==='save-and-decode-history-mp4' && nativeFile) {
        const {savedBytes,video,duration,playedTo,canShare}=data.detail;
        nativePlayback=savedBytes===nativeFile.savedBytes && video?.[0]===640 && video[1]===464 &&
          duration>0 && playedTo>0 && canShare===true && data.detail.audioPeak>.0001 && data.detail.nativeAudio===true && data.detail.nativeMedia?.muted===false;
      }
      console.log(JSON.stringify(data));
      res.end('ok',()=>{
        if (data.status==='ranked-passed' && process.env.IOS_RANKED_ONLY==='true' && data.detail?.second && data.detail.first!==data.detail.second) end(0,'MobileSafari ranked replay and rematch passed');
        else if (data.status==='passed' && !process.env.IOS_DEVICE) end(0,'MobileSafari passed');
        else if (data.status==='failed') end(1,'MobileSafari failed');
      });
    });
  }
  res.writeHead(404);res.end();
});
const deadline=setTimeout(()=>end(1,'Timed out waiting for MobileSafari; see the last completed stage and screenshot.'),420000);
await pool.query('SELECT 1 FROM settings LIMIT 1');
server.listen(4174,'127.0.0.1',()=>console.log('Waiting for MobileSafari at '+clientOrigin));
