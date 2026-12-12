function localSupport(view){
  return Boolean(view.clip && AbortSignal.any && window.Worker && window.OffscreenCanvas && window.VideoEncoder && window.AudioEncoder &&
    window.VideoFrame && window.AudioData && document.createElement('video').canPlayType('video/mp4; codecs="avc1.42001f,mp4a.40.2"'));
}

async function localFile(view,signal,status){
  const worker=new Worker('/video-local.mjs',{type:'module'});
  const timeout=new AbortController();
  const timer=setTimeout(()=>timeout.abort(),view.polar?180000:45000);
  const stop=AbortSignal.any([signal,timeout.signal]);
  try{
    const {clip,round,viewer,polar}=view;
    // Only the selected round needs its full frame history. Prior results
    // are enough to reproduce the scoreboard for the other rounds.
    const rounds=clip.rounds.map((row,i)=>i===round-1?row:{winner:row.winner,places:row.places,scores:row.scores,scoringVersion:row.scoringVersion});
    return await new Promise((resolve,reject)=>{
      const fail=()=>reject(new Error('本机编码未能完成。'));
      stop.addEventListener('abort',fail,{once:true});
      worker.onerror=fail;
      worker.onmessageerror=fail;
      worker.onmessage=({data})=>{
        if(data.failed)return fail();
        if(!data.file){status('正在本机导出 MP4 · '+data.percent+'%');return;}
        const preview=document.createElement('video'),url=URL.createObjectURL(data.file);
        function release(){
          stop.removeEventListener('abort',release);
          preview.onerror=null;preview.onloadeddata=null;
          preview.removeAttribute('src');preview.load();URL.revokeObjectURL(url);
        }
        stop.addEventListener('abort',release,{once:true});
        preview.onerror=()=>{release();fail();};
        preview.onloadeddata=()=>{
          const valid=preview.videoWidth===data.width && preview.videoHeight===data.height &&
            Math.abs(preview.duration-data.duration)<.15;
          release();
          if(valid)resolve(data.file);else fail();
        };
        preview.muted=true;preview.src=url;
      };
      worker.postMessage({clip:{rounds,players:clip.players,colors:clip.colors},number:round,viewer:viewer??0,polar});
    });
  }finally{clearTimeout(timer);worker.terminate();}
}

export function initVideoDownload(api) {
  const el=id=>document.getElementById(id);
  let view=null;
  const pending=new Map();
  // Closing a round and immediately reopening it can reuse the request ID.
  // Its next reservation must wait for the old reservation's cancellation.
  async function inOrder(v,operation){
    const previous=pending.get(v.key)??Promise.resolve();
    const current=previous.catch(()=>{}).then(operation);
    pending.set(v.key,current);
    try{return await current;}finally{if(pending.get(v.key)===current)pending.delete(v.key);}
  }
  function release(v){
    const id=v.id;
    return inOrder(v,()=>api('/api/videos/'+id,'DELETE')).catch(()=>{});
  }
  function displayQuota(q) {
    view.quota=q;
    el('videoQuota').textContent='今日免费 '+q.freeRemaining+' / 1 次 · 已购可用 '+q.purchasedRemaining+' 次';
    if(!q.remaining&&q.downloadPrice===null)el('videoQuota').textContent+=' · 回放下载次数商品已下架';
    el('videoShop').textContent='去商城购买下载次数'+(q.downloadPrice?' · '+q.downloadPrice.toLocaleString('zh-CN')+' 金币':'');
    buttons(view);
  }
  async function quota(v) {
    try {const q=await api('/api/videos/quota');if (view===v) displayQuota(q);} catch {}
  }
  function buttons(v) {
    if (view!==v) return;
    el('videoStart').hidden=Boolean(v.file);
    const exhausted=v.quota?.remaining===0 && !v.requestId;
    el('videoStart').disabled=Boolean(v.controller) || exhausted;
    el('videoShop').hidden=v.quota?.remaining!==0 || v.quota?.downloadPrice===null || Boolean(v.file || v.controller);
    el('videoStart').textContent=v.controller?'正在导出…':v.retry?'重试本次下载':'导出 MP4';
    el('videoCancel').hidden=!v.controller && (!v.localReceipt || v.handed);
    el('videoSave').hidden=!v.file;

  }
  function forgetFile(v) {
    clearTimeout(v?.expiry);
    if (v?.url) URL.revokeObjectURL(v.url);
    if (v) {v.file=null;v.url=null;}
    el('videoSave').removeAttribute('href');
  }
  async function cancel(v,reason='已取消。可重试同一次下载。') {
    v.controller?.abort();
    if(v.localReceipt && !v.handed){
      v.localReceipt=null;
      if(view===v){forgetFile(v);buttons(v);}
    }
    if (v.id && !v.handed) {
      await release(v);
    }
    if (view===v) {
      el('videoStatus').textContent=reason;
      await quota(v);
    }
  }
  function select(choice) {
    const key=choice?'arena-video:'+choice.user+':'+choice.matchId+':'+choice.round:null;
    if ((view?.key ?? null)===key) return;
    const old=view;
    view=null;
    if (old?.controller || (old?.localReceipt && !old.handed)) void cancel(old);
    forgetFile(old);
    el('videoTools').close();
    el('videoEntry').hidden=!choice;
    if (!choice) return;
    let requestId;
    try {requestId=sessionStorage.getItem(key);} catch {}
    view={...choice,key,requestId,retry:Boolean(requestId),chunks:[],offset:0};
    el('videoStatus').textContent='';
    el('videoQuota').textContent='';
    buttons(view);
    void quota(view);
  }
  function request(v){
    return {matchId:v.matchId,round:v.round,requestId:v.requestId};
  }
  function reserve(v,signal,local){
    return inOrder(v,async()=>{
      signal.throwIfAborted();
      // The server holds quota for ten minutes. Leave a minute for the
      // download handoff, including throttled background-tab timers.
      v.saveUntil=Date.now()+9*60*1000;
      const created=await api('/api/videos','POST',{...request(v),local});
      if(signal.aborted || view!==v){
        await api('/api/videos/'+created.video.id,'DELETE');
        throw new Error('已取消导出');
      }
      v.id=created.video.id;
      return created;
    });
  }
  function expire(v){
    if(view===v && v.localReceipt && !v.handed)void cancel(v,'保存时限已到，请重试本次下载。');
  }
  function provide(v,blob){
    const name='arena-'+v.matchId+'-round-'+v.round+'.mp4';
    v.file=new File([blob],name,{type:'video/mp4'});
    v.url=URL.createObjectURL(v.file);
    if(v.localReceipt)v.expiry=setTimeout(()=>expire(v),Math.max(0,v.saveUntil-Date.now()));
    el('videoSave').href=v.url;el('videoSave').download=name;
    el('videoStatus').textContent='视频已就绪，可保存到设备。';
  }
  async function acknowledge(v){
    if(v.confirming || !v.localReceipt)return;
    v.confirming=true;
    try{
      for(let attempt=0;attempt<3;attempt++){
        try{
          // A lost response may already have spent the reservation.
          let result=attempt?await api('/api/videos/'+v.id):null;
          if(!result?.video.completed){
            result=await api('/api/videos','POST',{...request(v),localReceipt:v.localReceipt});
          }
          if(result.video.completed){
            v.localReceipt=null;
            if(view===v){
              displayQuota(result.quota);
              el('videoStatus').textContent='已交给浏览器保存，可再次保存本次视频。';
            }
            return;
          }
        }catch{await new Promise(resolve=>setTimeout(resolve,500));}
      }
      if(view===v)el('videoStatus').textContent='交付确认暂未完成，可再次保存本次视频以重试。';
    }finally{v.confirming=false;}
  }
  async function download(v) {
    if (!v || v.controller) return;
    const requestId=v.requestId??=crypto.randomUUID();
    v.id=null;
    try {sessionStorage.setItem(v.key,requestId);} catch {}
    const controller=new AbortController(),{signal}=controller;
    v.controller=controller;
    buttons(v);
    const status=t=>{if(view===v) el('videoStatus').textContent=t;};
    try {
      const created=await reserve(v,signal,localSupport(v));
      signal.throwIfAborted();
      if (view===v) displayQuota(created.quota);
      let video=created.video;
      if(video.local){
        status('正在本机准备 MP4…');
        try{
          const file=await localFile(v,signal,status);
          signal.throwIfAborted();
          v.localReceipt=video.localReceipt;
          provide(v,file);
          return;
        }catch{
          signal.throwIfAborted();
          status('本机导出不可用，正在改用服务器…');
          v.localReceipt=null;
          ({video}=await reserve(v,signal,false));
          signal.throwIfAborted();
        }
      }else status('正在准备 MP4…');
      const path='/api/videos/'+v.id;
      while (video.status==='queued' || video.status==='encoding') {
        await new Promise(resolve=>setTimeout(resolve,800));
        signal.throwIfAborted();
        ({video}=await api(path,'GET',undefined,signal));
      }
      if (video.status!=='ready') throw new Error('视频未能完成，可重试本次下载。');
      if (v.etag!==video.etag) {v.chunks=[];v.offset=0;v.etag=video.etag;}
      while (v.offset<video.bytes) {
        const end=Math.min(v.offset+512*1024,video.bytes)-1;
        const response=await fetch(video.file,{headers:{Range:'bytes='+v.offset+'-'+end,'If-Range':'"'+video.etag+'"'},signal});
        if (response.status!==206) throw new Error('视频传输中断，可继续本次下载。');
        const bytes=await response.arrayBuffer();
        if (bytes.byteLength!==end-v.offset+1) throw new Error('视频片段不完整，可继续下载。');
        v.chunks.push(bytes);v.offset=end+1;
        status('已接收 '+Math.floor(v.offset/video.bytes*100)+'%。');
      }
      // Wait for the server to record the union of successful ranges before offering local actions.
      for (let i=0;i<30 && !video.completed;i++) {
        await new Promise(resolve=>setTimeout(resolve,150));
        ({video}=await api(path,'GET',undefined,signal));
      }
      if (!video.completed) {
        v.chunks=[];v.offset=0;
        throw new Error('等待交付确认，请重试本次下载。');
      }
      signal.throwIfAborted();
      provide(v,new Blob(v.chunks));v.chunks=[];
    } catch(error) {
      if (!signal.aborted) {
        status(error.message || '视频下载未完成，可重试。');
        if (v.id && !v.file)await release(v);
      }
    } finally {
      v.retry=true;v.controller=null;buttons(v);
      if (view===v) await quota(v);
    }
  }
  el('videoStart').addEventListener('click',()=>void download(view));
  el('videoSave').addEventListener('click',event=>{
    const v=view;
    if(!v?.localReceipt || !v.file)return;
    if(!v.handed && Date.now()>=v.saveUntil){event.preventDefault();expire(v);return;}
    // Wait for the browser's download action, including any cancellation by
    // another listener. The platform does not report filesystem completion.
    setTimeout(()=>{
      if(event.defaultPrevented || !v.localReceipt || !v.file)return;
      v.handed=true;clearTimeout(v.expiry);buttons(v);
      void inOrder(v,()=>acknowledge(v));
    },0);
  });
  document.body.append(el('videoTools'));
  function open(){
    if(!view)return;
    el('videoTitle').textContent=view.polar?'下载大乱斗整场回放':'下载第 '+view.round+' 小局回放';
    el('videoShop').href='/shop?item=download-credit&returnTo='+encodeURIComponent(location.pathname+location.search);
    el('videoTools').showModal();void quota(view);
  }
  el('videoEntry').addEventListener('click',open);
  el('videoCancel').addEventListener('click',()=>{if(view)void cancel(view);});

  return {select,open};
}
