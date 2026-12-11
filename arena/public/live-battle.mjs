import {clockTime,roundDeaths} from './match-view.mjs';
import {roundScores,trioResult} from './trio-score.mjs';
import {paintWeaponIcon} from './replay-render.mjs';

const $=id=>document.getElementById(id);
export const battleSpeeds=[1,1.5,2,3];

function points(round,count){
  if(round.places)return roundScores(round.places,round.scoringVersion);
  return Array.from({length:count},(_,slot)=>Number(round.winner===slot));
}
function winners(scores){
  return scores.map((value,slot)=>value===Math.max(...scores)?slot:-1).filter(slot=>slot>=0);
}
export function liveBattle({audio,next,leave,finished}){
  for(const icon of $('weaponGuide').querySelectorAll('canvas')){
    paintWeaponIcon(icon.getContext('2d'),icon.width/2,icon.height/2,icon.dataset.weapon,icon.width);
  }
  let clip,total,viewer,done,current,committed,detail,timer,deadline,eliminations,eliminationIndex,holdUntil;
  let defaults={speed:1,...audio.preferences},speed=1;
  try{
    const saved=JSON.parse(localStorage.getItem('tsa.battle.defaults'));
    if(saved && battleSpeeds.includes(saved.speed) && typeof saved.muted==='boolean' &&
      Number.isInteger(saved.volume) && saved.volume>=0 && saved.volume<=100)defaults=saved;
  }catch{}
  function controls(){
    $('battleSpeed').textContent=speed+'×';
    const mute=audio.preferences.muted;
    $('battleMute').setAttribute('aria-pressed',String(mute));
    $('battleMute').setAttribute('aria-label',mute?'开启音效':'静音');
    $('battleMute').querySelector('use').setAttribute('href',mute?'#battle-silent':'#battle-sound');
  }
  function settings(inAccount=false){
    const form=$('saveBattleSettings').parentElement;
    (inAccount?$('accountBattle'):$('battleSettings')).append(form);
    $('defaultSpeed').value=defaults.speed;$('defaultVolume').value=defaults.volume;
    $('defaultPercent').textContent=defaults.volume+'%';$('defaultMute').checked=defaults.muted;
    if(!inAccount)$('battleSettings').showModal();
  }
  $('openBattleSettings').onclick=()=>{
    if($('practice').dataset.historyLayout==='battle')$('replayMore').click();
    else settings();
  };
  $('defaultVolume').oninput=e=>{$('defaultPercent').textContent=e.target.value+'%';};
  $('saveBattleSettings').onclick=e=>{
    defaults={speed:Number($('defaultSpeed').value),volume:Number($('defaultVolume').value),muted:$('defaultMute').checked};
    try{localStorage.setItem('tsa.battle.defaults',JSON.stringify(defaults));}catch{}
    if(clip){speed=defaults.speed;audio.configure(defaults,e);controls();}
    if($('battleSettings').open)$('battleSettings').close();
    else $('sessionFeedback').textContent='对战设置已保存。';
  };
  $('battleSpeed').onclick=()=>{speed=battleSpeeds[(battleSpeeds.indexOf(speed)+1)%battleSpeeds.length];controls();};
  $('battleMute').onclick=e=>{
    if($('practice').dataset.historyLayout)audio.toggleMute(e);
    else audio.configure({...audio.preferences,muted:!audio.preferences.muted},e);
    controls();
  };
  $('battleLeave').onclick=leave;
  function reset(){
    clearTimeout(timer);deadline=0;
    if(clip)audio.restore();
    clip=null;delete document.body.dataset.liveBattle;
    for(const id of ['battleLedger','battleTools','battleCall','battleEnd'])$(id).hidden=true;
  }
  function ledger(record=clip,count=total,index=current,completed=done,pending=deadline){
    const rows=Array.from({length:count},(_,i)=>{
      const li=document.createElement('li'),n=document.createElement('strong'),result=document.createElement('span');
      n.textContent='第 '+(i+1)+' 局';li.append(n,result);
      if(i>=completed){
        const active=i===index && !pending;
        result.textContent=active?'对战中':'未开始';if(active)li.setAttribute('aria-current','step');
      }else{
        const scores=points(record.rounds[i],record.players.length),top=winners(scores);
        result.textContent=top.length===1?record.players[top[0]]+(record.rounds[i].outcome==='honor'?' 荣誉点获胜':' 获胜'):'并列第一 · '+top.map(s=>record.players[s]).join('、');
        const summary=document.createElement('small'),round=record.rounds[i];
        const deaths=roundDeaths(round);
        summary.textContent=deaths.length?deaths.map(e=>clockTime(e.tick)+' '+record.players[e.victim]+' 阵亡').join('　'):'本局结束';li.append(summary);
      }
      return li;
    });
    $('battleRows').replaceChildren(...rows);
    $('battleCount').textContent=completed+' / '+count;
    const list=$('battleRows'),row=rows[index];
    if(row && list.scrollHeight>list.clientHeight){
      const excess=row.getBoundingClientRect().bottom-list.getBoundingClientRect().bottom;
      if(excess>0)list.scrollTop+=excess;
    }
  }
  function call(message){
    $('battleCall').hidden=!message;$('battleCall').textContent=message;
  }
  function advance(){
    clearTimeout(timer);
    if(!clip || !deadline)return;
    const seconds=Math.ceil((deadline-performance.now())/1000);
    if(done<total && seconds>0){
      call('下一局将在 '+seconds+' 秒后开始');timer=setTimeout(advance,Math.min(1000,Math.max(1,deadline-performance.now())));return;
    }
    if(done<total && clip.rounds[done]){deadline=0;next(done);return;}
    if(done===total && committed){
      deadline=0;call('');
      const final=clip.rounds[0].places?trioResult(clip.rounds):null;
      const sums=final?.scores??Array(clip.players.length).fill(0);
      if(!final)for(const r of clip.rounds)points(r,sums.length).forEach((v,s)=>sums[s]+=v);
      const top=final?final.places.flatMap((p,i)=>p===1?[i]:[]):winners(sums),victory=top.includes(viewer);
      const label=victory?(top.length===1?'胜利':'平局'):'落败';
      $('battleEnd').dataset.outcome=label;
      $('battlePlayer').textContent=clip.players[viewer];
      const places=final?.places??sums.map(value=>1+sums.filter(score=>score>value).length);
      const rankLabel=place=>(places.filter(n=>n===place).length>1?'并列第 ':'第 ')+place+' 名';
      $('battleVerdict').textContent=rankLabel(places[viewer]);
      const ordered=clip.players.map((name,slot)=>({name,slot,place:places[slot]})).sort((a,b)=>a.place-b.place || a.slot-b.slot);
      $('battleTotals').replaceChildren(...ordered.map(({name,slot,place})=>{
        const row=document.createElement('li'),rank=document.createElement('b'),tank=document.createElement('strong');
        rank.textContent=rankLabel(place);
        tank.textContent=name+(slot===viewer?' · 我':'');
        row.classList.toggle('own',slot===viewer);row.append(rank,tank);return row;
      }));
      $('battleChange').textContent=detail || '';
      $('battleEnd').hidden=false;finished();return;
    }
    call(done<total?'正在准备下一局…':'正在确认本场结果…');
  }
  return {reset,get active(){return Boolean(clip);},get speed(){return speed;},
    begin(value,count,slot,ready,change){
      reset();$('battleAgainStatus').textContent='';$('battleAgain').disabled=false;
      clip=value;total=count;viewer=slot;done=0;current=0;committed=ready;detail=change;
      document.body.dataset.liveBattle='';$('battleLedger').hidden=false;$('battleTools').hidden=false;
      speed=defaults.speed;audio.configure(defaults);controls();
    },
    clock(tick,activationTick){
      const seconds=Math.floor(tick/60);
      const elapsed=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
      const remaining=Math.ceil((activationTick-tick)/60);
      const resource=!Number.isFinite(activationTick)?'本局无资源点':remaining>0?remaining+' 秒后出现':'已开放';
      if($('battleTime').textContent!==elapsed)$('battleTime').textContent=elapsed;
      if($('battleResource').textContent!==resource)$('battleResource').textContent=resource;
    },
    round(i){
      $('battleEnd').hidden=true;current=i;done=i;eliminationIndex=0;holdUntil=0;deadline=0;clearTimeout(timer);
      call('');ledger();
    },
    frame(now,time,candidate){
      if(holdUntil && now<holdUntil)return time;
      if(holdUntil){holdUntil=0;call('');}
      const event=eliminations[eliminationIndex];
      if(!event || event.ms>candidate)return candidate;
      const lines=[];
      while(eliminationIndex<eliminations.length && eliminations[eliminationIndex].tick===event.tick){
        const {type,killer,victim}=eliminations[eliminationIndex++];
        lines.push(clockTime(event.tick)+' · '+(type==='selfDestruct'?clip.players[victim]+' 被自己的反弹炮弹击毁':
          (clip.players[killer]??'战场炮火')+' 击毁 '+(clip.players[victim]??'坦克')));
      }
      call(lines.join('　·　'));holdUntil=now+1500;
      return event.ms;
    },
    timing(timeline,offset){
      eliminations=timeline.eliminations.map(e=>({...e,ms:timeline.timeAt(e.tick)}));
      eliminationIndex=eliminations.findIndex(e=>e.ms>=offset);
      if(eliminationIndex<0)eliminationIndex=eliminations.length;
    },
    historyRound(record,index,ended){ledger(record,record.rounds.length,index,index+Number(ended),0);},
    historyControls(){speed=defaults.speed;controls();},
    accountSettings(){settings(true);},
    openSettings(){settings();},get defaults(){return {...defaults};},
    get holding(){return Boolean(holdUntil);},
    endRound(){done=current+1;deadline=performance.now()+3000;ledger();advance();},
    update(ready,change){committed=ready;if(change)detail=change;advance();}
  };
}

export async function receivePractice(request,signal,onRound){
  const response=await fetch('/api/practice/batches',{method:'POST',signal,headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify(request)});
  if(!response.ok || !response.headers.get('content-type')?.includes('application/x-ndjson')){
    const result=await response.json();
    if(!response.ok)throw new Error(result.error??'练习请求失败。');
    return result;
  }
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending='',count=0,total=0,completed=false;
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    pending+=value;
    let end;
    while((end=pending.indexOf('\n'))>=0){
      const record=JSON.parse(pending.slice(0,end));pending=pending.slice(end+1);
      if(record.error)throw new Error(record.error);
      if(record.complete){completed=true;continue;}
      if(completed || record.index!==count++ || !record.round?.frames?.length)throw new Error('局次数据不完整，请重试。');
      total=record.total;onRound(record);
    }
  }
  if(!completed || !total || count!==total)throw new Error('对战连接中断，请重试。');
  return {complete:true};
}
