import {openReplaySettings,chooseRecord} from './record-browser.mjs';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {get} from 'node:http';
import {gzipSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {processVideo} from '../src/video-worker.mjs';
import {encoderPath} from '../src/video-encoder.mjs';
import {digest} from '../src/validation.mjs';
import {RULE_VERSION,EXAMPLE} from '../src/strategy-spec.mjs';

async function generateWithOneConnection(workerPool) {
  const pool=new pg.Pool({...workerPool.options,max:1,connectionTimeoutMillis:4000});
  const getClient=pool.connect.bind(pool);
  const recovered=Promise.withResolvers();
  let checks=0;
  // Hold the replay result until we have observed a failed lease check and its retry.
  // The actual Postgres session stays idle between these three commands.
  const timer=new AbortController();
  const limit=delay(12000,null,{signal:timer.signal}).then(()=>{throw new Error('Video lease check did not recover');});
  try {
    await processVideo({query:(...args)=>pool.query(...args),connect:async()=>{
      const client=await getClient();
      return {release:discard=>client.release(discard),query:async(sql,params)=>{
        if (sql.startsWith('SELECT 1 FROM video_exports')) {
          if (++checks===1) return client.query('SELECT 1 / 0');
          const result=await client.query(sql,params);
          recovered.resolve();
          return result;
        }
        const result=await client.query(sql,params);
        if (sql.startsWith('SELECT m.replay,e.slot')) await Promise.race([recovered.promise,limit]);
        return result;
      }};
    }});
    assert.ok(checks>=2,'encoding should continue after a transient lease check failure');
  } finally {
    timer.abort();
    await limit.catch(()=>{});
    await pool.end();
  }
}

export async function testVideos({postgres,workerPool,origin}) {
  async function account(name) {
    const id=randomUUID(),secret=randomBytes(32).toString('base64url');
    await postgres.query("INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)",[id,'video-'+id,name]);
    await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret),id]);
    return {id,secret};
  }
  const owner=await account('视频玩家'),other=await account('视频对手'),match=randomUUID(),tank=randomUUID(),version=randomUUID();
  const frame={tick:0,tanks:[[0,15,20,0,true,0,null],[1,80,60,0,true,0,null]],bullets:[[50,30,4,'normal',0]],powerups:[],lasers:[]};
  const sample={width:100,height:80,winner:0,durationTicks:60,walls:[],frames:[frame,{...frame,tick:60}],
    sounds:[{type:'explosion',tick:60}],events:[{type:'kill',tick:60,killer:0,victim:1,x:80,y:60,weapon:'normal'}]};
  const rounds=[sample,sample,sample],colors=[{tank:'#1166cc',bullet:'#ec437a'},null];
  const replay=gzipSync(JSON.stringify({version:1,players:['视频玩家','Video B'],colors,rounds}));
  const summaries=JSON.stringify(rounds.map(({winner,durationTicks})=>({winner,durationTicks})));
  await postgres.query("INSERT INTO tanks(id,owner_id,name) VALUES($1,$2,'视频玩家')",[tank,owner.id]);
  await postgres.query('INSERT INTO strategies(id,tank_id,rule_version,digest,strategy) VALUES($1,$2,$3,$4,$5)',[version,tank,RULE_VERSION,digest('video'),EXAMPLE]);
  await postgres.query(`INSERT INTO matches(id,season,engine_version,rule_version,seed,status,completed_at,rounds,replay,winner_slot)
    VALUES($1,'archive-video','archive',$2,1,'completed',now(),$3,$4,0)`,[match,RULE_VERSION,summaries,replay]);
  await postgres.query("INSERT INTO entries(match_id,slot,user_id,tank_id,strategy_id,tank_name) VALUES($1,0,$2,$3,$4,'视频玩家')",[match,owner.id,tank,version]);
  function web(path,{method='GET',body,who=owner,headers={}}={}) {
    return fetch(origin+path,{method,headers:{...(who?{Cookie:'arena_session='+who.secret}:{}),...headers,
      ...(body?{'Content-Type':'application/json'}:{}),...(!['GET','HEAD'].includes(method)?{Origin:origin}:{})},
    body:body?JSON.stringify(body):undefined});
  }
  const reserve=(requestId,round=1,who=owner)=>web('/api/videos',{method:'POST',who,body:{matchId:match,round,requestId}});
  const quota=async()=>(await web('/api/videos/quota')).json();
  const state=async job=>(await (await web('/api/videos/'+job.id)).json()).video;
  const cancel=job=>web('/api/videos/'+job.id,{method:'DELETE'});
  async function expect(reply,status) {
    const response=await reply;
    if(response.status!==status) assert.fail('Expected '+status+' but got '+response.status+' '+(await response.text()).slice(0,150));
    return response;
  }
  async function generate(job,end='ready') {
    for(let i=0;i<20;i++) {
      await processVideo(workerPool);
      const current=await state(job);
      if(current.status===end)return current;
      await delay(90);
    }
    throw new Error('Video job did not reach '+end);
  }
  assert.equal((await web('/api/videos/quota',{who:null})).status,401);
  assert.equal((await reserve(randomUUID(),1,other)).status,404);
  assert.equal((await reserve(randomUUID(),4)).status,404);
  const polarId=randomUUID();
  await postgres.query("INSERT INTO polar_matches(id,owner_id,request_id,request_body,mode,rule_version,seed,status,replay) VALUES($1,$2,$3,'{}','polar','polar-v3',1,'completed',$4)",
    [polarId,other.id,randomUUID(),gzipSync(JSON.stringify({...sample,map:{width:100,height:80,walls:[]}}))]);
  for(let slot=0;slot<6;slot++)await postgres.query('INSERT INTO polar_entries(match_id,slot,user_id,role,snapshot) VALUES($1,$2,$3,$4,$5)',
    [polarId,slot,slot===0?other.id:null,slot===0?'active':'system',JSON.stringify({name:'冰原'+slot,skinId:'frost'})]);
  const polarJob=(who,round)=>web('/api/videos',{method:'POST',who,body:{requestId:randomUUID(),matchId:polarId,round}});
  await expect(polarJob(owner,1),404);await expect(polarJob(other,2),404);
  const polarVideo=(await (await expect(polarJob(other,1),202)).json()).video;
  await processVideo(workerPool);
  const polarReady=(await (await expect(web('/api/videos/'+polarVideo.id,{who:other}),200)).json()).video;
  const polarMp4=Buffer.from(await (await expect(web(polarReady.file,{who:other}),200)).arrayBuffer());
  assert.equal(polarMp4.toString('ascii',4,8),'ftyp');
  const buy=requestId=>web('/api/shop/downloads',{method:'POST',body:{requestId}});
  const balances=async()=>{const q=await quota();return [q.freeRemaining,q.purchasedRemaining,q.remaining];};
  assert.deepEqual(await balances(),[1,0,1]);
  const localId=randomUUID();
  const localRequest={matchId:match,round:1,requestId:localId,local:true};
  const local=async body=>(await (await expect(web('/api/videos',{method:'POST',body}),202)).json()).video;
  const building=await local(localRequest);
  assert.ok(building.localReceipt);assert.equal(building.file,null);
  assert.equal((await quota()).pending,1);
  assert.equal(await processVideo(workerPool),false);
  const confirm={...localRequest,localReceipt:building.localReceipt};
  await expect(web('/api/videos',{method:'POST',who:other,body:confirm}),404);
  await cancel(building);
  await expect(web('/api/videos',{method:'POST',body:confirm}),409);
  assert.deepEqual(await balances(),[1,0,1]);
  const retried=await local(localRequest);
  assert.equal(retried.id,building.id);
  const handoff={...localRequest,localReceipt:retried.localReceipt};
  const receipts=await Promise.all([local(handoff),local(handoff)]);
  assert.ok(receipts.every(video=>video.completed));
  assert.equal((await quota()).completed,1);
  await postgres.query("UPDATE video_exports SET charged_day=charged_day-1 WHERE id=$1",[building.id]);
  const fallback=await local({...localRequest,local:false});
  assert.equal(fallback.id,building.id);assert.equal(fallback.status,'queued');
  await cancel(fallback);
  assert.deepEqual(await balances(),[1,0,1]);
  await expect(buy(randomUUID()),409);
  const onlyFree=await Promise.all([reserve(randomUUID()),reserve(randomUUID())]);
  assert.deepEqual(onlyFree.map(r=>r.status).sort(),[202,429]);
  await cancel((await onlyFree.find(r=>r.status===202).json()).video);
  await postgres.query(`INSERT INTO polar_accounts(user_id,coin_units) VALUES($1,$2)
    ON CONFLICT(user_id) DO UPDATE SET coin_units=excluded.coin_units`,[owner.id,3*648*120]);
  const purchaseKey=randomUUID();
  const double=await Promise.all([buy(purchaseKey),buy(purchaseKey)]);
  assert.deepEqual(double.map(r=>r.status),[200,200]);
  assert.equal((await double[1].json()).coins,2*648);
  await expect(buy(randomUUID()),200);
  assert.deepEqual(await balances(),[1,2,3]);
  const ids=Array.from({length:4},()=>randomUUID());
  const reservations=await Promise.all(ids.map(id=>reserve(id)));
  assert.deepEqual(reservations.map(r=>r.status).sort(),[202,202,202,429]);
  const jobList=[];
  for (const [i,response] of reservations.entries()) if(response.status===202) jobList.push({id:ids[i],job:(await response.json()).video});
  let [{id,job:jobOne},second,third]=jobList;
  await postgres.query("UPDATE video_exports SET created_at=now()-interval '1 day' WHERE id=$1",[jobOne.id]);
  await expect(reserve(id),202);await expect(reserve(id,2),409);
  assert.deepEqual([(await quota()).remaining,(await quota()).pending],[0,3]);
  await cancel(second.job);await cancel(third.job);
  // Model a pre-migration request. Retrying it must keep the same quiet track layout.
  await postgres.query('UPDATE video_exports SET render_version=1 WHERE id=$1',[second.job.id]);
  assert.equal((await quota()).remaining,2);
  await generateWithOneConnection(workerPool);
  jobOne=await state(jobOne);
  assert.equal(jobOne.status,'ready');
  await expect(web(jobOne.file,{who:other}),404);
  await expect(web('/api/videos/'+jobOne.id,{who:other}),404);
  await expect(web(jobOne.file,{method:'HEAD'}),200);
  await expect(web(jobOne.file,{headers:{Range:'bytes=999999999-'}}),416);
  assert.equal((await quota()).completed,0);
  const part=async (a,b)=>(await expect(web(jobOne.file,{headers:{Range:'bytes='+a+'-'+b}}),206)).arrayBuffer();
  const half=Math.floor(jobOne.bytes/2);
  const a=await part(0,half-1);
  await part(0,half-1);
  assert.equal((await quota()).completed,0);
  await cancel(jobOne);
  assert.equal((await quota()).pending,0);
  jobOne=(await (await reserve(id)).json()).video;
  const b=await part(half,jobOne.bytes-1);
  for(let i=0;i<20 && !(await state(jobOne)).completed;i++) await delay(40);
  const mp4=Buffer.concat([Buffer.from(a),Buffer.from(b)]);
  assert.equal(mp4.subarray(4,8).toString(),'ftyp');assert.ok(mp4.includes(Buffer.from('avc1')));
  assert.ok(mp4.includes(Buffer.from('mp4a')));
  const pixels=spawnSync(encoderPath(),['-v','error','-i','pipe:0','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],
    {input:mp4,maxBuffer:2*1024*1024,windowsHide:true});
  assert.equal(pixels.status,0);
  // The painter insets the arena by 2% of the shorter side so rounded corners never clip.
  const inset=Math.round(408*0.02);
  for (const [x,y,expected] of [[96+inset,158+inset,[17,102,204]],[320+inset,209+inset,[236,67,122]]]) {
    const offset=3*(y*640+x),rgb=[...pixels.stdout.subarray(offset,offset+3)];
    assert.equal(rgb.length,3);
    assert.ok(rgb.every((channel,i)=>Math.abs(channel-expected[i])<18),'encoded slot color: '+rgb);
  }
  assert.ok(!mp4.includes(Buffer.from(owner.secret)));
  assert.ok(!mp4.includes(Buffer.from('fallback')));
  assert.equal((await quota()).completed,1);
  assert.deepEqual(await balances(),[0,2,2]);
  const response=await expect(web(jobOne.file),200);assert.equal(response.headers.get('content-type'),'video/mp4');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),mp4);
  const fill=async key=>{
    let {video}=await (await expect(reserve(key),202)).json();
    video=await generate(video);
    await (await expect(web(video.file),200)).arrayBuffer();
    for(let i=0;i<20 && !(await state(video)).completed;i++) await delay(40);
    return video;
  };
  const oldJob=await fill(second.id);
  assert.deepEqual(await balances(),[0,1,1]);
  const oldMp4=Buffer.from(await (await expect(web(oldJob.file),200)).arrayBuffer());
  assert.ok(!oldMp4.includes(Buffer.from('mp4a')));
  await postgres.query('UPDATE video_exports SET file=NULL WHERE id=$1',[oldJob.id]);
  const oldRetry=await fill(second.id);
  assert.deepEqual(Buffer.from(await (await expect(web(oldRetry.file),200)).arrayBuffer()),oldMp4);
  await fill(third.id);
  assert.deepEqual([(await quota()).remaining,(await quota()).completed],[0,3]);
  await expect(reserve(randomUUID()),429);
  await (await expect(web('/api/matches/'+match+'/replay'),200)).arrayBuffer();
  const day=(await quota()).day;
  assert.equal(day,(await postgres.query("SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date::text AS day")).rows[0].day);
  await expect(buy(randomUUID()),200);
  assert.deepEqual(await balances(),[0,1,1]);
  // No date/season archive resets an unused purchased credit.
  await postgres.query("UPDATE matches SET season='next-test-season' WHERE id=$1",[match]);
  await postgres.query('UPDATE video_exports SET charged_day=charged_day-365 WHERE user_id=$1',[owner.id]);
  assert.deepEqual(await balances(),[1,1,2]);
  await (await expect(web(jobOne.file),200)).arrayBuffer();
  assert.equal((await quota()).completed,0);
  await postgres.query("UPDATE video_exports SET file=NULL,digest='former-encoder',covered='{[0,100)}' WHERE id=$1",[jobOne.id]);
  jobOne=(await (await reserve(id)).json()).video;
  jobOne=await generate(jobOne);
  assert.equal(jobOne.completed,true);
  assert.equal((await postgres.query('SELECT isempty(covered) AS empty FROM video_exports WHERE id=$1',[jobOne.id])).rows[0].empty,true);
  await postgres.query("UPDATE video_exports SET ticket_until=now()-interval '1 minute' WHERE id=$1",[jobOne.id]);
  await expect(web(jobOne.file),410);
  jobOne=(await (await reserve(id)).json()).video;
  const failId=randomUUID(),broken=(await (await reserve(failId)).json()).video;
  await postgres.query("UPDATE matches SET replay='broken'::bytea WHERE id=$1",[match]);
  await generate(broken,'failed');assert.equal((await quota()).pending,0);
  await postgres.query('UPDATE matches SET replay=$2 WHERE id=$1',[match,replay]);
  await fill(failId);
  // A disconnect before response completion has no charge and releases the hold.
  const cutKey=randomUUID(),cut=(await (await reserve(cutKey)).json()).video;
  await postgres.query("UPDATE video_exports SET status='ready',file=$2,digest=$3 WHERE id=$1",[cut.id,Buffer.alloc(20*1024*1024),digest('large')]);
  const before=(await quota()).completed;
  const url=origin+(await state(cut)).file;
  await new Promise((resolve,reject)=>{
    const request=get(url,{agent:false,headers:{Cookie:'arena_session='+owner.secret}},response=>{
      if(response.statusCode!==200){
        response.resume();
        reject(Error('Unexpected video status '+response.statusCode));
        return;
      }
      response.once('error',reject);
      response.once('data',()=>{response.destroy();resolve();});
      response.once('end',()=>reject(Error('Video ended before the disconnect')));
    });
    request.once('error',reject);
    request.setTimeout(5000,()=>request.destroy(Error('Video did not begin streaming')));
  });
  const deadline=Date.now()+5000;
  while(Date.now()<deadline && (await quota()).pending)await delay(50);
  assert.deepEqual([(await quota()).completed,(await quota()).pending],[before,0]);
  assert.deepEqual(await balances(),[0,1,1]);
  await fill(cutKey);
  assert.deepEqual(await balances(),[0,0,0]);
  await postgres.query('UPDATE video_exports SET charged_day=charged_day-2 WHERE id=(SELECT id FROM video_exports WHERE user_id=$1 AND request_id=$2)',[owner.id,failId]);
  assert.deepEqual(await balances(),[1,0,1]);
  if(process.env.ARENA_BROWSER_TEST==='1') {
    // Start the browser scenario with an independent one-minute request window.
    await postgres.query('DELETE FROM limits WHERE bucket=$1',['video-reserve:'+owner.id]);
    const {chromium}=await import('playwright');
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
    const context=await browser.newContext({acceptDownloads:true,viewport:{width:1280,height:900}});
    try {
      await context.addCookies([{name:'arena_session',value:owner.secret,url:origin}]);
      const page=await context.newPage();
      await page.goto(origin+'/history');
      await chooseRecord(page);
      await page.locator('.watch-record').click();
      await openReplaySettings(page);
      await page.locator('#round').selectOption('1');
      await page.locator('#battleMute').click();
      await page.locator('#videoEntry').click();
      await page.getByRole('heading',{name:'下载第 2 小局回放'}).waitFor();
      const created=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/videos' && r.request().method()==='POST');
      await page.locator('#videoStart').click();
      const requested=(await (await created).json()).video;
      if(requested.local){
        // A Chromium build may expose WebCodecs yet lack the platform AAC
        // encoder. This fixture drives the fallback worker manually.
        for(let i=0;i<120 && !await page.locator('#videoSave').isVisible();i++){
          if((await state(requested)).status==='queued'){requested.local=false;break;}
          await delay(100);
        }
      }
      if(!requested.local)await generate(requested);
      await page.locator('#videoSave').waitFor();
      if(requested.local){
        assert.equal((await state(requested)).completed,false);
        await page.route('**/api/videos',async route=>{
          if(!route.request().postDataJSON()?.localReceipt)return route.continue();
          const reply=await route.fetch();
          assert.equal(reply.status(),202);
          await route.abort();
        },{times:1});
        await page.locator('#videoSave').evaluate(a=>a.addEventListener('click',e=>e.preventDefault(),{once:true}));
        await page.locator('#videoSave').click();
        await delay(80);assert.equal((await state(requested)).completed,false);
      }
      const download=page.waitForEvent('download');await page.locator('#videoSave').click();
      const file=await download;
      for(let i=0;i<30 && !(await state(requested)).completed;i++)await delay(100);
      assert.equal((await state(requested)).completed,true);
      if(requested.local)await page.locator('#videoStatus').getByText(/已交给浏览器保存/).waitFor();
      assert.equal(await file.failure(),null);
      assert.ok(file.suggestedFilename().endsWith('round-2.mp4'));
      const decoded=await page.evaluate(async base64=>{
        const video=document.createElement('video');video.muted=true;video.src=document.getElementById('videoSave').href;
        await new Promise((resolve,reject)=>{video.onloadeddata=resolve;video.onerror=()=>reject(Error('MP4 decode failed'));});
        await video.play();video.pause();
        const audio=new AudioContext();
        try {
          const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
          const decoded=await audio.decodeAudioData(bytes.buffer);
          return [video.videoWidth,video.videoHeight,video.duration,decoded.getChannelData(0).some(sample=>Math.abs(sample)>.001)];
        } finally {await audio.close();}
      },(await readFile(await file.path())).toString('base64'));
      assert.deepEqual(decoded.slice(0,2),[640,464]);assert.ok(decoded[2]>1);assert.equal(decoded[3],true);

      const href=await page.locator('#videoSave').getAttribute('href');
      await page.locator('#videoTools [aria-label="关闭"]').click();
      await page.locator('#videoEntry').click();
      assert.ok(await page.locator('#videoSave').isVisible());
      assert.equal(await page.locator('#videoSave').getAttribute('href'),href);
      await page.locator('#videoTools [aria-label="关闭"]').click();
      await page.locator('#round').selectOption('0');
      await page.locator('#videoEntry').click();
      await page.locator('#videoShop').waitFor();
      await postgres.query('UPDATE polar_accounts SET coin_units=648*120 WHERE user_id=$1',[owner.id]);
      await page.locator('#videoShop').click();
      const product=page.locator('[data-product="download-credit"]');
      await product.getByRole('button',{name:/购买/}).click();
      await page.getByRole('button',{name:'确认购买',exact:true}).click();
      await product.getByText('持有 1 次永久额度',{exact:true}).waitFor();
      await product.getByRole('button',{name:'返回回放'}).click();
      await page.locator('#videoEntry').click();
      await page.getByRole('heading',{name:'下载第 1 小局回放'}).waitFor();
      await page.locator('#videoQuota').getByText('今日免费 0 / 1 次 · 已购可用 1 次').waitFor();
      // Force a real worker boot failure. Reuse the original request and
      // verify that only the server delivery consumes the purchased credit.
      if(requested.local){
        await page.evaluate(()=>{
          const NativeWorker=window.Worker;
          window.Worker=class extends NativeWorker{
            constructor(url,options){
              if(url==='/video-local.mjs')throw new Error('test worker unavailable');
              super(url,options);
            }
          };
        });
        const submissions=[];
        page.on('request',request=>{
          if(new URL(request.url()).pathname==='/api/videos' && request.method()==='POST')submissions.push(request.postDataJSON());
        });
        const serverJob=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/videos' &&
          r.request().method()==='POST' && r.request().postDataJSON().local===false);
        await page.locator('#videoStart').click();
        const response=await serverJob;
        assert.equal(response.status(),202,await response.text());
        const queued=(await response.json()).video;
        assert.equal(queued.status,'queued');
        assert.deepEqual(submissions.map(s=>s.local),[true,false]);
        assert.equal(submissions[0].requestId,submissions[1].requestId);
        await generate(queued);
        await page.locator('#videoSave').waitFor();
        assert.deepEqual(await balances(),[0,0,0]);
      }
    } finally {await browser.close();}
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const postgres=new pg.Pool({connectionString:process.env.TEST_ADMIN_URL});
  const workerPool=new pg.Pool({connectionString:process.env.TEST_WORKER_URL});
  const {pool}=await import('../src/db.mjs');
  const {server}=await import('../src/server.mjs');
  const {migrate}=await import('../src/migrate.mjs');
  try {
    await migrate(postgres);
    await postgres.query(await readFile(new URL('../src/roles.sql',import.meta.url),'utf8'));
    const origin=new URL(process.env.PUBLIC_ORIGIN);
    server.listen(Number(origin.port),'127.0.0.1');
    await once(server,'listening');
    await testVideos({postgres,workerPool,origin:origin.origin});
  } finally {
    if (server.listening) await new Promise(resolve=>server.close(resolve));
    await Promise.all([postgres.end(),workerPool.end(),pool.end()]);
  }
}
