export function initVideoDownload(api) {
  const el=id=>document.getElementById(id);
  let view=null;
  function displayQuota(q) {
    el('videoQuota').textContent='北京时间今日剩余 '+q.remaining+' / 3 次，进行中 '+q.pending+' 次。';
  }
  async function quota(v) {
    try {const q=await api('/api/videos/quota');if (view===v) displayQuota(q);} catch {}
  }
  function buttons(v) {
    if (view!==v) return;
    el('videoStart').hidden=Boolean(v.file);
    el('videoStart').disabled=Boolean(v.controller);
    el('videoStart').textContent=v.retry?'重试本次下载':'下载本局视频';
    el('videoCancel').hidden=!v.controller;
    el('videoSave').hidden=!v.file;
    el('videoShare').hidden=!v.file || !navigator.canShare?.({files:[v.file]});
    el('videoNew').hidden=!v.file;
    el('videoNew').disabled=Boolean(v.controller);
  }
  function forgetFile(v) {
    if (v?.url) URL.revokeObjectURL(v.url);
    if (v) {v.file=null;v.url=null;}
    el('videoSave').removeAttribute('href');
  }
  async function cancel(v) {
    v.controller?.abort();
    if (v.id && !v.file) {
      try {await api('/api/videos/'+v.id,'DELETE');} catch {}
    }
    if (view===v) {
      el('videoStatus').textContent='已取消。可重试同一次下载。';
      await quota(v);
    }
  }
  function select(choice) {
    const key=choice?'arena-video:'+choice.user+':'+choice.matchId+':'+choice.round:null;
    if ((view?.key ?? null)===key) return;
    const old=view;
    view=null;
    if (old?.controller) void cancel(old);
    forgetFile(old);
    el('videoTools').hidden=!choice;
    if (!choice) return;
    let requestId;
    try {requestId=sessionStorage.getItem(key);} catch {}
    view={...choice,key,requestId,retry:Boolean(requestId),chunks:[],offset:0};
    el('videoStatus').textContent='';
    el('videoQuota').textContent='';
    buttons(view);
    void quota(view);
  }
  async function download(v,fresh=false) {
    if (!v || v.controller) return;
    const requestId=fresh?(v.nextRequestId??=crypto.randomUUID()):(v.requestId??=crypto.randomUUID());
    if (!fresh) try {sessionStorage.setItem(v.key,requestId);} catch {}
    const controller=new AbortController(),{signal}=controller;
    v.controller=controller;
    buttons(v);
    const status=t=>{if(view===v) el('videoStatus').textContent=t;};
    try {
      const created=await api('/api/videos','POST',{matchId:v.matchId,round:v.round,requestId});
      if (signal.aborted || view!==v) {await api('/api/videos/'+created.video.id,'DELETE');return;}
      if (fresh) {
        forgetFile(v);v.requestId=requestId;v.nextRequestId=null;v.chunks=[];v.offset=0;
        try {sessionStorage.setItem(v.key,requestId);} catch {}
      }
      v.id=created.video.id;
      if (view===v) displayQuota(created.quota);
      let video=created.video;
      status('正在准备 MP4…');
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
      const name='arena-'+v.matchId+'-round-'+v.round+'.mp4';
      v.file=new File(v.chunks,name,{type:'video/mp4'});v.chunks=[];
      v.url=URL.createObjectURL(v.file);
      el('videoSave').href=v.url;el('videoSave').download=name;
      status('视频已交付下载，可保存到设备或反复分享。');
    } catch(error) {
      if (!signal.aborted) {
        status(error.message || '视频下载未完成，可重试。');
        if (v.id && !v.file) try {await api('/api/videos/'+v.id,'DELETE');} catch {}
      }
    } finally {
      v.retry=true;v.controller=null;buttons(v);
      if (view===v) await quota(v);
    }
  }
  el('videoStart').addEventListener('click',()=>void download(view));
  el('videoNew').addEventListener('click',()=>void download(view,true));
  el('videoCancel').addEventListener('click',()=>{if(view)void cancel(view);});
  el('videoShare').addEventListener('click',async()=>{
    const v=view;
    if (!v?.file) return;
    try {await navigator.share({files:[v.file]});}
    catch(error){if(error.name!=='AbortError' && view===v) el('videoStatus').textContent='系统分享未完成，可保存 MP4 后分享。';}
  });
  return {select};
}
