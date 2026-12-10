export function watchAnnouncement(crown){
  const dialog=document.getElementById('pauseMessage'),message=document.getElementById('pauseMessageText');
  let state={open:true},timer,request=0;
  document.addEventListener('click',event=>{
    if(state.open)return;
    const button=event.composedPath().find(el=>el instanceof Element && el.hasAttribute('data-battle-start'));
    if(!button||button.closest('[data-rank-retry]'))return;
    event.preventDefault();event.stopImmediatePropagation();
    message.textContent=pauseText(state);
    if(!dialog.open)dialog.showModal();
  },true);
  function pauseText(s){
    return [s.pauseReason||'暂时无法开始新比赛。',s.resumeAt?'预计恢复时间 '+new Date(s.resumeAt).toLocaleString('zh-CN'):''].filter(Boolean).join('　');
  }
  async function refresh(){
    clearTimeout(timer);
    if(document.hidden)return;
    const id=++request;
    let delay=10000;
    try{
      const response=await fetch('/api/announcement',{cache:'no-store',signal:AbortSignal.timeout(5000)});
      if(!response.ok)return;
      const data=await response.json();
      if(id!==request||typeof data.open!=='boolean')return;
      state=data;
      for(const element of [document.documentElement,crown?.host,document.getElementById('polarApp')]){
        element?.toggleAttribute('data-battle-paused',!state.open);
      }
      if(dialog.open){if(state.open)dialog.close();else message.textContent=pauseText(state);}
      for(const root of [document,crown]){
        for(const banner of root?.querySelectorAll('[data-arena-announcement]')??[]){
          banner.hidden=!state.announcement;
          const text=state.announcement?'公告　'+state.announcement:'';
          if(banner.textContent!==text)banner.textContent=text;
        }
      }
      if(data.nextChange)delay=Math.min(delay,Math.max(200,Date.parse(data.nextChange)-Date.now()+50));
    }catch{}finally{if(id===request)timer=setTimeout(refresh,delay);}
  }
  void refresh();document.addEventListener('visibilitychange',refresh);
}
