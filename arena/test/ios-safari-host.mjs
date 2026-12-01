import {createServer,request} from 'node:http';
import {readFile} from 'node:fs/promises';

// Loopback test proxy: preserve the real page, CSP, assets, cookies, API and worker.
// Only the HTML served to this simulator gets an extra same-origin test module.
const clientOrigin='http://127.0.0.1:4174';
const upstream='http://127.0.0.1:4173';
const script=await readFile(new URL('./ios-safari-browser.mjs',import.meta.url));
let done=false;
let nativeFile=null,nativeSaved=false;
function end(code,reason) {
  if (done) return;
  done=true;
  clearTimeout(deadline);
  console.log(reason);
  process.exitCode=code;
  server.close();
  server.closeAllConnections();
}
const server=createServer((req,res)=>{
  if (req.headers.host!==new URL(clientOrigin).host || !req.url.startsWith('/') || /^\/[\\/]/.test(req.url) || req.url.includes('\\')) {
    res.writeHead(400);return res.end();
  }
  const target=new URL(req.url,clientOrigin);
  if (target.origin!==clientOrigin) {res.writeHead(400);return res.end();}
  const path=target.pathname;
  if (path==='/__ios/ready') return res.end('ready');
  if (path==='/__ios/native') {
    if (req.method==='POST') {
      if (req.headers.origin!==clientOrigin || !nativeFile) {res.writeHead(403);return res.end();}
      nativeSaved=true;
    }
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    return res.end(JSON.stringify({enabled:Boolean(process.env.IOS_DEVICE),file:nativeFile,saved:nativeSaved}));
  }
  if (path==='/__ios/check.mjs') {
    res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'});
    return res.end(script);
  }
  if (path==='/__ios/event' && req.method==='POST') {
    if (req.headers.origin!==clientOrigin) {res.writeHead(403);return res.end();}
    let body='';
    req.on('data',part=>{if (body.length<8000) body+=part;});
    return req.on('end',()=>{
      let data;
      try { data=JSON.parse(body); } catch { res.writeHead(400); return res.end(); }
      if (data.status==='native-ready' && /^arena-[a-f0-9-]+-round-\d+\.mp4$/.test(data.detail?.name)
          && /^[a-f0-9]{64}$/.test(data.detail?.sha256)) nativeFile=data.detail;
      console.log(JSON.stringify(data));
      res.end('ok',()=>{
        if (data.status==='passed') end(0,'MobileSafari passed');
        else if (data.status==='failed') end(1,'MobileSafari failed');
      });
    });
  }
  const headers={...req.headers,host:'127.0.0.1:4173'};
  if (headers.origin===clientOrigin) headers.origin=upstream;
  const forwarded=request(upstream,{path:target.pathname+target.search,method:req.method,headers},reply=>{
    if (req.method==='POST' && ['/api/strategies','/api/challenges'].includes(path)) console.log(req.method,path,reply.statusCode);
    const html=req.method==='GET' && reply.headers['content-type']?.startsWith('text/html');
    if (!html) { res.writeHead(reply.statusCode,reply.headers); return reply.pipe(res); }
    let source='';
    reply.setEncoding('utf8');
    reply.on('data',chunk=>{source+=chunk;});
    reply.on('end',()=>{
      const headers={...reply.headers,'cache-control':'no-store'};
      delete headers['content-length'];
      res.writeHead(reply.statusCode,headers);
      res.end(source.replace('</body>','<script type="module" src="/__ios/check.mjs"></script></body>'));
    });
  });
  forwarded.on('error',()=>{if (!res.headersSent) res.writeHead(502);res.end();});
  req.pipe(forwarded);
});
const deadline=setTimeout(()=>end(1,'Timed out waiting for MobileSafari; see the last completed stage and screenshot.'),420000);
server.listen(4174,'127.0.0.1',()=>console.log('Waiting for MobileSafari at '+clientOrigin));
