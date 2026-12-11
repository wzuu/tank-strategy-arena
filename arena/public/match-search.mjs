const callsigns=['绕墙侦察兵','雪地巡逻队','炮塔维修班','履带漂移手','前线补给员','迷路的侦察车'];

export function matchSearch(since,home,{archive=false}={}){
  const element=document.createElement('div');element.className='match-search';
  element.innerHTML='<div class="search-scope" aria-hidden="true"><i></i></div><strong class="search-contact"></strong><span class="search-time"></span><button type="button" hidden>返回首页</button>';
  const contact=element.querySelector('strong'),clock=element.querySelector('.search-time'),leave=element.querySelector('button');
  leave.onclick=home;
  let previous=-1,index=Math.floor(Math.random()*callsigns.length);
  function update(){
    const elapsed=Math.max(0,Math.floor((Date.now()-since)/1000));
    if(elapsed===previous)return;
    previous=elapsed;
    index=(index+1+Math.floor(Math.random()*(callsigns.length-1)))%callsigns.length;
    contact.textContent=archive?'正在载入战场':callsigns[index];
    clock.textContent='已等待 '+Math.floor(elapsed/60)+':'+String(elapsed%60).padStart(2,'0');
    leave.hidden=elapsed<30;
  }
  update();const timer=setInterval(update,200);
  return {element,stop(){clearInterval(timer);},async ready(){
    clearInterval(timer);element.classList.add('found');contact.textContent=archive?'战场已就绪':'旗鼓相当的对手';
    await new Promise(resolve=>setTimeout(resolve,matchMedia('(prefers-reduced-motion:reduce)').matches?100:480));
  }};
}
