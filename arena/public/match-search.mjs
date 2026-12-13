import {paintBattle} from './replay-render.mjs';

const opponents=['星际争霸职业选手','天梯常客','网吧擂主','周末挑战者','卫冕冠军'];
const lockedName='旗鼓相当的对手';
const accelerationTime=.35,startSpeed=2,topSpeed=9;
const lockedMs=350;

// Distance is measured in reel rows. Integrating speed keeps the reel continuous
// when the server supplies an opponent halfway through a revolution.
function distance(seconds){
  const ramp=Math.min(seconds,accelerationTime);
  return startSpeed*ramp+(topSpeed-startSpeed)*ramp*ramp/(2*accelerationTime)+topSpeed*(seconds-ramp);
}

export function matchSearch(since,home,{archive=false,paintPreview,minimumMs=0,introMs=1500}={}){
  const element=document.createElement('div');
  element.style.setProperty('--intro-duration',introMs+'ms');
  element.className='match-search';element.dataset.phase='search';
  element.innerHTML='<div class="search-wheel" aria-hidden="true"><div class="search-scope"><i></i></div><div class="search-bezel"><div class="search-window"><div class="search-reel"><b></b><b></b><b></b><b></b></div></div></div></div><strong class="search-contact" role="status"></strong><span class="search-time"></span><button type="button" hidden>返回首页</button>';
  const rotor=element.querySelector('.search-scope i'),reel=element.querySelector('.search-reel'),rows=[...reel.children];
  const contact=element.querySelector('.search-contact'),clock=element.querySelector('.search-time'),leave=element.querySelector('button');
  const reduced=matchMedia('(prefers-reduced-motion:reduce)').matches;
  const start=performance.now(),offset=Math.floor(Math.random()*opponents.length);
  let stopAt=Infinity,brakeAt=Infinity,brakeFrom=0,brakeDuration=0,lockedAt=0,introAt=0;
  let field,frame=0,lastRow=-1,lastSecond=-1,roster,countdown,resolveReady,entered;
  leave.onclick=home;
  contact.textContent=archive?'正在载入战场':'正在匹配对手';
  function updateClock(){
    const seconds=Math.max(0,Math.floor((Date.now()-since)/1000));
    if(seconds===lastSecond)return;
    lastSecond=seconds;clock.textContent='已等待 '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    leave.hidden=seconds<30;
  }
  function drawReel(position){
    const row=Math.floor(position);
    if(lastRow!==row){
      rows.forEach((item,i)=>{
        const number=row+i-1;
        item.textContent=number===stopAt?lockedName:opponents[(number+offset+opponents.length)%opponents.length];
      });
      lastRow=row;
    }
    reel.style.transform='translateY('+(-25*(position-row))+'%)';
    rotor.style.transform='rotate('+(position*46)+'deg)';
  }
  function animate(now){
    const elapsed=Math.max(0,(now-start)/1000);
    if(element.dataset.phase==='intro'){
      const remaining=Math.ceil((introMs-(now-introAt))/1000);
      if(remaining<=0){resolveReady(true);return;}
      if(countdown.textContent!==String(remaining))countdown.textContent=String(remaining);
    }else if(lockedAt){
      if(roster && now-lockedAt>=lockedMs && now-start>=minimumMs-introMs){
        introAt=now;element.dataset.phase='intro';contact.textContent='本场对阵';
        element.prepend(field);element.insertBefore(roster,clock);countdown.textContent=String(Math.ceil(introMs/1000));
      }
    }else{
      let position=distance(elapsed);
      if(elapsed>=brakeAt){
        const progress=Math.min(1,(elapsed-brakeAt)/brakeDuration);
        position=stopAt-(stopAt-brakeFrom)*(1-progress)**2;
        if(progress>=1){
          lockedAt=now;element.dataset.phase='locked';contact.textContent=lockedName;
        }
      }
      if(!archive && (!reduced || lockedAt))drawReel(position);
    }
    frame=requestAnimationFrame(animate);
  }
  updateClock();
  if(!archive)drawReel(0);
  if(archive)element.dataset.phase='archive';
  const timer=setInterval(updateClock,200);
  if(!archive)frame=requestAnimationFrame(animate);
  // Once a match is accepted, finish the reel while the opening loads.
  function lock(){
    if(archive || Number.isFinite(brakeAt))return;
    // Reserve time for the real lineup. Spend the rest of a fast match
    // spinning, rather than leaving a static locked reel on screen.
    const earliestBrake=(minimumMs-introMs-lockedMs)/1000-2/topSpeed;
    brakeAt=Math.max(accelerationTime,earliestBrake,(performance.now()-start)/1000);
    brakeFrom=distance(brakeAt);stopAt=Math.ceil(brakeFrom+1);
    brakeDuration=2*(stopAt-brakeFrom)/topSpeed;
  }
  function ready(players,viewer,round,colors){
    if(entered)return entered;
    field=document.createElement('canvas');field.className='search-field';field.setAttribute('aria-hidden','true');
    field.width=round.width;field.height=round.height;
    if(paintPreview)paintPreview(field,round);
    else paintBattle(field.getContext('2d'),field.width,field.height,round,round.frames[0],null,null,colors);
    roster=document.createElement('div');roster.className='search-lineup';
    const list=document.createElement('ul');
    for(const [slot,name] of players.entries()){
      const item=document.createElement('li');
      item.textContent=name;
      if(slot===viewer){item.className='own';const self=document.createElement('small');self.textContent='我';item.append(self);}
      list.append(item);
    }
    countdown=document.createElement('output');countdown.setAttribute('aria-label','距离开战秒数');
    roster.append(list,countdown);
    lock();
    entered=new Promise(resolve=>{resolveReady=resolve;});
    return entered;
  }
  return {element,lock,ready,stop(){clearInterval(timer);cancelAnimationFrame(frame);resolveReady?.(false);}};
}
