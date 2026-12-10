export function watchAnnouncement(crown){
  const dialog=document.getElementById('pauseMessage'),message=document.getElementById('pauseMessageText');
  let state={open:true},timer,request=0,checking=false,approved;
  const schedule=document.getElementById('pauseScheduleInfo'),time=document.getElementById('pauseResumeTime');
  function inform(title,body,resumeAt){
    document.getElementById('pauseHeading').textContent=title;message.textContent=body;
    schedule.hidden=!resumeAt;
    if(resumeAt){
      const date=new Date(resumeAt);
      time.dateTime=resumeAt;
      time.firstElementChild.textContent=date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',...(date.getSeconds()?{second:'2-digit'}:{}),hourCycle:'h23'});
      time.lastElementChild.textContent=date.toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric'});
    }
    if(!dialog.open)dialog.showModal();
  }
  document.addEventListener('click',async event=>{
    const button=event.composedPath().find(el=>el instanceof Element && el.hasAttribute('data-battle-start'));
    if(!button||button===approved||button.closest('[data-rank-retry]'))return;
    if(state.open&&!button.hasAttribute('data-check-intake'))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(checking)return;
    const url=location.href;
    checking=true;
    try{
      const latest=await refresh(true);
      if(!button.isConnected||location.href!==url||button.disabled||!button.getClientRects().length)return;
      if(!latest){inform('无法确认开赛状态','请稍后重试。');return;}
      if(!latest.open){showPause(latest);return;}
      approved=button;button.click();
    }finally{approved=null;checking=false;}
  },true);
  function showPause(s){
    inform('比赛已暂停',s.pauseReason||'暂时无法开始新比赛。',s.resumeAt);
  }
  async function refresh(force=false){
    clearTimeout(timer);
    if(document.hidden&&!force)return;
    const id=++request;
    let delay=10000;
    try{
      const response=await fetch('/api/announcement',{cache:'no-store',signal:AbortSignal.timeout(5000)});
      if(!response.ok)return;
      const data=await response.json();
      if(typeof data.open!=='boolean')return;
      if(id!==request)return data;
      state=data;
      for(const element of [document.documentElement,crown?.host,document.getElementById('polarApp')]){
        element?.toggleAttribute('data-battle-paused',!state.open);
      }
      if(dialog.open){if(state.open)dialog.close();else showPause(state);}
      for(const root of [document,crown]){
        for(const banner of root?.querySelectorAll('[data-arena-announcement]')??[]){
          banner.hidden=!state.announcement;
          const text=state.announcement?'公告　'+state.announcement:'';
          if(banner.textContent!==text)banner.textContent=text;
        }
      }
      if(data.nextChange)delay=Math.min(delay,Math.max(200,Date.parse(data.nextChange)-Date.now()+50));
      return data;
    }catch{}finally{if(id===request)timer=setTimeout(refresh,delay);}
  }
  void refresh();document.addEventListener('visibilitychange',()=>{void refresh();});
}
