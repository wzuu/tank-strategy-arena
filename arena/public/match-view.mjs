import {trioResult,viewerOrder} from './trio-score.mjs';
const $=id=>document.getElementById(id);
const weapons={normal:'普通炮',shotgun:'散弹',laser:'激光',missile:'导弹',gatling:'加特林'};
const outcomes={elimination:'击毁获胜',capture:'占领获胜',honor:'荣誉点获胜',timeout:'超时平局',mutual:'同时出局'};
const node=(tag,value,style)=>{
  const el=document.createElement(tag);
  if (value!=null) el.textContent=value;
  if (style) el.className=style;
  return el;
};
function set(id,value) { if ($(id).textContent!==value) $(id).textContent=value; }
export function clockTime(ticks) {
  const tenths=Math.floor(ticks/6);
  return Math.floor(tenths/600)+':'+String(Math.floor(tenths/10)%60).padStart(2,'0')+'.'+tenths%10;
}
function roundLine(round,index,players) {
  const reason=outcomes[round.outcome];
  if (round.places) return '第 '+(index+1)+' 局 · '+(reason ?? '结束')+'　'+
    players.map((name,slot)=>name+' 第 '+round.places[slot]+' 名（'+round.scores[slot]+'）').join('、');
  const result=round.winner==null?(reason || '平局'):(players[round.winner] ?? '胜方')+' · '+(reason || '胜');
  return '第 '+(index+1)+' 局　'+result+(Number.isFinite(round.durationTicks)?'　'+clockTime(round.durationTicks):'');
}
export function roundLines(rounds,players) {
  return rounds.map((round,index)=>node('li',roundLine(round,index,players)));
}
export function rankedLabel(match) {
  if (match.ranking_mode==='trio') return match.kind==='qualification'?'三人积分定级赛':'三人积分排位';
  if (match.kind==='qualification') return '积分定级赛';
  if (match.kind==='placement') return 'Elo 定级赛';
  if (match.kind==='system') return 'Elo 系统排位';
  if (match.ranking_mode==='points' && match.system_opponent) return match.slot===1?'积分排位 · 防守系统人机':'积分排位 · 挑战系统人机';
  return match.ranking_mode==='points'?'积分排位':'Elo 排位';
}
const rankName=value=>value==null?'未上榜':'第 '+value+' 名';
function pointsLine(who,before,after,oldRank,newRank) {
  if (before==null || after==null) return who+'积分变化未记录';
  const delta=after-before,display=delta>0?'+'+delta:String(delta);
  return who+'积分 '+before+' → '+after+'（'+display+'），排名 '+rankName(oldRank)+' → '+rankName(newRank);
}
export function rankingChange(match) {
  if (match.kind==='practice') return '不计排位';
  if (match.status!=='completed') return '—';
  if (match.ranking_mode==='trio') return viewerOrder(3,match.slot).map(slot=>{
    const p=match.participants?.find(entry=>entry.slot===slot);
    if(!p)return '';
    return pointsLine(slot===match.slot?'我方':p.name,p.pointsBefore,p.pointsAfter,p.rankBefore,p.rankAfter);
  }).filter(Boolean).join('\n');
  if (match.ranking_mode==='points' || match.kind==='qualification') {
    const lines=[pointsLine('我方',match.points_before,match.points_after,match.rank_before,match.rank_after)];
    if (match.kind!=='qualification' || match.opponent_points_after!=null) lines.push(pointsLine('对方',match.opponent_points_before,match.opponent_points_after,
      match.opponent_rank_before,match.opponent_rank_after));
    return lines.join('\n');
  }
  if (match.rating_before==null) return '该场未记录变化';
  return 'Elo '+match.rating_before+' → '+match.rating_after+'，胜场榜 '+rankName(match.rank_before)+' → '+rankName(match.rank_after);
}
function recordTime(value){
  const date=new Date(value);
  const two=n=>String(n).padStart(2,'0');
  return two(date.getMonth()+1)+'-'+two(date.getDate())+' '+two(date.getHours())+':'+two(date.getMinutes());
}
export function makeMatchCard(item,{when,result,change,play}) {
  const card=node('article',null,'match-record');
  const header=node('header'),matchType=item.kind==='practice'?'练习':rankedLabel(item);
  header.append(node('span',matchType,'record-type'),node('time',item.completed_at?when(item.completed_at):'尚未结算'));
  const layout=node('details'),line=node('summary',null,'record-row'),body=node('div',null,'record-detail');
  card.dataset.matchId=item.id;
  const time=item.completed_at ?? item.queued_at;
  const stamp=node('time',time?recordTime(time):'时间未知');
  if(time){stamp.dateTime=time;stamp.title=when(time);}
  const place=item.participants?.find(p=>p.slot===item.slot)?.place;
  let standing=result.result;
  if(item.status==='completed'){
    if(Number.isInteger(place)){
      const tied=item.participants.filter(p=>p.place===place).length>1;
      standing=(tied?'并列第 ':'第 ')+place+' 名';
    }else if(item.winner_slot==null)standing=item.winner_slot===null && item.ranking_mode!=='trio'?'平局':'暂无名次';
    else standing=item.winner_slot===item.slot?'胜':'负';
  }
  line.append(stamp,node('strong',standing),node('span',item.kind==='practice'?'练习':'排位'));
  layout.append(line,body);card.append(layout);
  body.append(header,node('h2',item.tank_name+' 对 '+item.opponent));
  if(item.version_name)body.append(node('div','参赛策略 · '+item.version_name));
  const summary=node('div',null,'record-score');
  summary.append(node('strong',result.score),node('span',result.result));
  body.append(summary,node('p',change,'hint rating-change'));
  const rounds=item.rounds ?? [];
  if (rounds.length) {
    const players=item.participants?.map(p=>p.name) ?? (item.slot===1?[item.opponent,item.tank_name]:[item.tank_name,item.opponent]);
    const list=node('ol');
    list.append(...roundLines(rounds,players));
    body.append(list);
  }
  if (item.status==='completed' && item.has_replay) {
    const button=node('button','回放');
    button.type='button';
    button.addEventListener('click',()=>play(item));
    body.append(button);
  } else if (item.status==='completed') body.append(node('span','暂无回放','hint'));
  return card;
}
export function lockedVersion(item) {

  $('lockedStrategy').hidden=!item?.strategy_id;
  if (!item?.strategy_id) return;
  set('lockedDigest',item.version_name??'本场参赛策略');
  set('lockedId',item.strategy_id);
  set('lockedHash',item.strategy_digest??'');
}
export function paintObjective(ctx,round,frame) {
  const goal=round.objective;
  if (!goal || frame.tick<goal.activationTick) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(goal.x,goal.y,goal.radius,0,2*Math.PI);
  ctx.fillStyle='#dab96780';
  ctx.fill();
  ctx.setLineDash([6,4]);
  ctx.lineWidth=2;
  ctx.strokeStyle='#555';
  ctx.stroke();
  if(goal.honorTarget){
    const occupants=frame.tanks.filter(([,x,y,,alive])=>alive && Math.hypot(x-goal.x,y-goal.y)<=goal.radius);
    const label=occupants.length>1?'争夺中':occupants.length?'独占中':'资源点';
    const y=Math.max(15,goal.y-goal.radius-3);
    ctx.font='bold 13px sans-serif';ctx.textAlign='center';ctx.setLineDash([]);
    ctx.strokeStyle='#122b33';ctx.lineWidth=3;ctx.strokeText(label,goal.x,y);
    ctx.fillStyle='#fff1bd';ctx.fillText(label,goal.x,y);
  }
  ctx.restore();
}
export function initScoreboard() {
  let previousClip=null,completedCount=-1;
  function showTeams(names,viewer,colors=null) {
    const teams=$('team0').closest('.teams'),trio=names.length===3;
    teams.classList.toggle('trio',trio);
    for (const el of teams.querySelectorAll('.third-score,.third-team')) el.hidden=!trio;
    teams.closest('.scoreboard').dataset.first=viewer;
    viewerOrder(names.length,viewer).forEach((slot,i)=>{
      set('team'+i,names[slot]);
      $('team'+i).title=names[slot];
      $('team'+i).closest('.team').style.borderColor=colors?.[slot]?.tank ?? '';
    });
  }
  function clear(own,opponent,participants=null) {
    previousClip=null;
    completedCount=-1;
    showTeams(participants?.map(p=>p.name) ?? [own || '我方坦克',opponent || '等待对手'],0);
    set('points2','—');set('status2','');
    set('points0','—');set('points1','—');set('drawCount','');
    set('status0','');set('status1','');
    $('captureStatus').hidden=true;
    $('roundEvents').hidden=true;
    $('clipEvents').replaceChildren();
    lockedVersion(null);
  }
  function frame(clip,roundIndex,position,first=0,finished=position===clip.rounds[roundIndex].frames.length-1) {
    const round=clip.rounds[roundIndex],snapshot=round.frames[position];
    const count=roundIndex+Number(finished),order=viewerOrder(clip.players.length,first);
    if (clip!==previousClip || count!==completedCount) {
      previousClip=clip;
      completedCount=count;
      const done=clip.rounds.slice(0,count);
      showTeams(clip.players,first,clip.colors);
      if (clip.players.length===3) {
        const {scores}=trioResult(done);
        order.forEach((slot,i)=>set('points'+i,String(scores[slot])));
        set('drawCount','累计净分');
      } else {
        const wins=[0,0];
        for (const round of done) if (round.winner===0 || round.winner===1) wins[round.winner]++;
        order.forEach((slot,i)=>set('points'+i,String(wins[slot])));
        set('drawCount',(count-wins[0]-wins[1])+' 平');
      }
      $('clipEvents').replaceChildren(...roundLines(done,clip.players));
      if (count) set('latestRoundResult',roundLine(done.at(-1),count-1,clip.players));
      $('roundEvents').hidden=!done.length;
    }
    for (const [id,,,,alive,shield,weapon] of snapshot.tanks) {
      const equipment=weapons[weapon || 'normal'] ?? weapon;
      set('status'+order.indexOf(id),alive?equipment+(shield>0?' · 护盾中':' · 无护盾'):'已出局');
    }
    const goal=round.objective,progress=snapshot.capture;
    const active=Boolean(goal && snapshot.tick>=goal.activationTick && Array.isArray(progress));
    $('captureStatus').hidden=!active;
    if (active) {
      const secs=ticks=>(ticks/60).toFixed(1);
      if(goal.honorTarget) set('captureStatus','荣誉点　'+order.map(slot=>clip.players[slot]+' '+snapshot.honor[slot]+'/'+goal.honorTarget).join(' · '));
      else set('captureStatus','据点占领　'+order.map(slot=>clip.players[slot]+' '+secs(progress[slot])+' 秒').join(' · ')+' / '+secs(goal.requiredTicks)+' 秒');
    }
  }
  return {clear,frame};
}
