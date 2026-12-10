export function watchAnnouncement(crown){
  async function refresh(){
    if(document.hidden)return;
    try{
      const response=await fetch('/api/announcement',{cache:'no-store'});
      if(!response.ok)return;
      const {open,announcement}=await response.json();
      if(typeof open!=='boolean')return;
      for(const root of [document,crown]){
        if(!root)continue;
        for(const banner of root.querySelectorAll('[data-arena-announcement]')){
          banner.hidden=open&&!announcement;
          const message=(open?'公告　':'暂停开赛　')+(announcement||'比赛维护中。');
          if(banner.textContent!==message)banner.textContent=message;
        }
      }
    }catch{}
  }
  void refresh();setInterval(refresh,15000);
  document.addEventListener('visibilitychange',refresh);
}
