import {trioResult,viewerOrder,displayScore} from './trio-score.mjs';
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
export function polarParticipantLabel(p){
  return p.role==='system'?p.name+' · 人机'+(p.difficulty?' · '+p.difficulty:''):p.name;
}
export function polarEliminationTime(tick){
  const centiseconds=Math.floor(tick*100/60);
  return Math.floor(centiseconds/6000)+':'+String(Math.floor(centiseconds/100)%60).padStart(2,'0')+'.'+String(centiseconds%100).padStart(2,'0');
}
function roundLine(round,index,players) {
  const reason=round.scoringVersion && round.outcome==='timeout'?'超时 · 按存活与荣誉点结算':outcomes[round.outcome];
  if (round.places) return '第 '+(index+1)+' 局 · '+(reason ?? '结束')+'　'+
    players.map((name,slot)=>name+' 第 '+round.places[slot]+' 名（'+displayScore(round.scores[slot])+'）').join('、');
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
export function rankedReward(match) {
  if(match?.ranked_coins==null)return '';
  return '获得 '+match.ranked_coins+' 金币'+(match.xp==null?'':'、'+match.xp+' 经验');
}
export function rankingChange(match) {
  if (match.kind==='practice') return '不计排位';
  if (match.status!=='completed') return '—';
  if (match.ranking_mode==='trio') return viewerOrder(3,match.slot).map(slot=>{
    const p=match.participants?.find(entry=>entry.slot===slot);
    if(!p)return '';
    return pointsLine(slot===match.slot?'我方':p.name,p.pointsBefore,p.pointsAfter,p.rankBefore,p.rankAfter);
  }).filter(Boolean).concat(match.ranked_coins!=null?['本场'+rankedReward(match)]:[]).join('\n');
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
  return date.getFullYear()+'-'+two(date.getMonth()+1)+'-'+two(date.getDate())+' '+two(date.getHours())+':'+two(date.getMinutes());
}
function placeLabel(participant,participants){
  if(!participant?.place)return '—';
  return (participants.filter(p=>p.place===participant.place).length>1?'并列第 ':'第 ')+participant.place+' 名';
}
function outcome(winner,slot){
  return winner==null?'draw':winner===slot?'win':'loss';
}
const outcomeText={win:'胜',draw:'平局',loss:'负'};
function recordStanding(item){
  if(item.status!=='completed')return {label:item.status==='invalid'?'已作废':'待结算'};
  const own=item.participants?.find(p=>p.slot===item.slot);
  if(item.kind!=='frontline' && own)return {label:placeLabel(own,item.participants),place:own.place};
  const result=outcome(item.winner_slot,item.slot);
  return {label:outcomeText[result],result};
}
function standingMark({label,place,result},compact=false){
  const mark=node(compact?'b':'strong',compact && place?place:label,compact?'place-badge':'report-place');
  if(place)mark.dataset.place=String(place);
  if(result)mark.dataset.outcome=result;
  return mark;
}
export function recordButton(item,select){
  const button=node('button',null,'record-choice'),standing=recordStanding(item);
  button.type='button';button.dataset.matchId=item.id;
  const time=item.completed_at??item.queued_at;
  const badge=standingMark(standing,true);
  const info=node('span',null,'record-who');
  info.append(node('strong',item.tank_name+(standing.label.startsWith('并列')?' · 并列':'')),node('time',time?recordTime(time):'时间未知'));
  const type=item.kind==='frontline'?'极地战线':item.kind==='polar'?'大乱斗':item.kind==='practice'?'练习':'排位';
  button.setAttribute('aria-label',[item.tank_name,standing.label,type,time?recordTime(time):''].join(' '));
  button.append(badge,info,node('small',type,'type-tag'));
  button.onclick=()=>select(item.id,true);
  return button;
}

export function recordReport(item,{when,result,change,play,review}){
  const body=node('div',null,'record-detail'),header=node('header',null,'report-hero');
  const type=item.kind==='frontline'?'极地战线':item.kind==='polar'?'大乱斗':item.kind==='practice'?'练习':rankedLabel(item);
  const top=node('div',null,'report-stamp');
  const time=item.completed_at??item.queued_at;
  top.append(node('span',type,'record-type'),node('time',time?when(time):'时间未知'));
  const foe=item.kind==='frontline'?item.participants?.find(p=>p.slot!==item.slot):null;
  const label=foe?.id?.startsWith('system-')?[foe.name,'人机',foe.difficulty].filter(Boolean).join(' · '):item.opponent;
  header.append(top,standingMark(recordStanding(item)),node('h2',item.tank_name+' 对 '+(label??'待定')));
  if(['polar','frontline'].includes(item.kind))header.append(node('p',item.ranked_role==='active'?'主动参赛':'离线参赛'));
  body.append(header,node('h3','整场结算'));
  if(item.kind==='frontline'){
    const teams=item.participants,rounds=item.rounds??[];
    const score=teams.map(t=>rounds.filter(r=>r.winnerTeamId===t.id).length);
    body.append(node('p',score.join(' : ')+' · 本场获得 '+item.ranked_coins+' 金币、'+item.xp+' 经验'));
    const list=node('ol',null,'report-rounds');
    for(const r of rounds){
      const cell=node('li'),winner=teams.find(t=>t.id===r.winnerTeamId),attack=teams.find(t=>t.id===r.attackerId);
      const watch=node('button','观看第 '+r.number+' 局','watch-record');watch.type='button';watch.onclick=()=>play({...item,selectedRound:r.number});
      const verdict=node('small',(winner?.name??'胜方')+'获胜'+(r.reason==='overtime-limit'?' · 决战时间耗尽，防守成功':''));
      if(winner)verdict.dataset.outcome=outcome(winner.slot,item.slot);
      cell.append(node('strong','第 '+r.number+' 局'),node('span',(attack?.name??'红方')+'进攻'),verdict,watch);list.append(cell);
    }
    body.append(node('h3','逐局结果'),list);
    if(review)body.append(review);
    for(const team of teams){
      const table=node('table',null,'report-table'),head=table.createTHead().insertRow(),rows=table.createTBody();
      for(const name of ['坦克','击毁','复活','目标内时间'])head.append(node('th',name));
      for(const t of team.tanks??[]){
        const stats=rounds.flatMap(r=>(r.stats??[]).filter(s=>s.teamId===team.id && s.slot===t.slot));
        const total=key=>stats.reduce((v,s)=>v+s[key],0);
        const row=rows.insertRow();
        for(const v of [t.name,total('kills'),total('revives'),total('objectiveSeconds').toFixed(1)+' 秒'])row.append(node('td',v));
      }
      if(rows.rows.length)body.append(node('h3',team.name),table);
    }
    return body;
  }
  const practice=item.kind==='practice';
  if(item.kind==='polar'){
    const table=node('table',null,'report-table'),head=table.createTHead().insertRow(),rows=table.createTBody();
    for(const label of ['参赛坦克','名次','剩余命数','血量','出局时间','击杀数'])head.append(node('th',label));
    for(const p of [...item.participants].sort((a,b)=>a.place-b.place)){
      const row=rows.insertRow();
      for(const value of [polarParticipantLabel(p)+(p.slot===item.slot?' · 我':''),placeLabel(p,item.participants),p.lives??'—',p.hp??'—',p.eliminatedTick==null?'未出局':polarEliminationTime(p.eliminatedTick),p.kills??'—'])row.append(node('td',value));
      if(p.place)row.cells[1].dataset.place=String(p.place);
    }
    body.append(table,node('p','本场获得 '+Number(item.ranked_coins).toLocaleString('zh-CN')+' 金币、'+Number(item.xp).toLocaleString('zh-CN')+' 经验'));
  }else if(item.participants?.length){
    const table=node('table',null,'report-table'),head=table.createTHead().insertRow();
    for(const label of ['参赛坦克','名次','得分'])head.append(node('th',label));
    const rows=table.createTBody();
    for(const slot of viewerOrder(item.participants.length,item.slot)){
      const p=item.participants.find(entry=>entry.slot===slot);
      const row=rows.insertRow();
      const values=[p.name+(p.slot===item.slot?' · 我':''),placeLabel(p,item.participants),displayScore(p.score)];
      for(const value of values)row.append(node('td',value));
      if(p.place)row.cells[1].dataset.place=String(p.place);
    }
    body.append(table);
    if(practice)body.append(node('p','不计排位','hint'));
    else if(item.ranked_coins!=null)body.append(node('p','本场'+rankedReward(item)));
  }else{
    const summary=node('div',null,'record-score');
    summary.append(node('strong',result.score),node('span',result.result));
    body.append(summary,node('p',change,'hint rating-change'));
  }
  const rounds=item.rounds??[];
  if(rounds.length){
    body.append(node('h3','逐局结果'));
    const list=node('ol',null,'report-rounds');
    rounds.forEach((r,i)=>{
      const cell=node('li'),mine=r.places?.[item.slot];
      const reason=r.scoringVersion && r.outcome==='timeout'?'超时荣誉判定':outcomes[r.outcome];
      const result=outcome(r.winner,item.slot);
      const verdict=node('strong',mine?(r.places.filter(p=>p===mine).length>1?'并列第 ':'第 ')+mine+' 名':outcomeText[result]);
      if(mine)verdict.dataset.place=String(mine);
      else verdict.dataset.outcome=result;
      cell.append(node('small','第 '+(i+1)+' 局'),verdict);
      if(r.scores)cell.append(node('span',displayScore(r.scores[item.slot])+(r.scoringVersion?' 比赛分':' 净分')));
      cell.append(node('small',reason??'已结束'));
      for(const death of roundDeaths(r)){
        const name=slot=>item.participants?.find(p=>p.slot===slot)?.name??(slot===item.slot?item.tank_name:item.opponent);
        const victim=name(death.victim),killer=name(death.killer);
        if(victim)cell.append(node('small',clockTime(death.tick)+' · '+(killer && killer!==victim?killer+' 击毁 '+victim:victim+' 阵亡')));
      }
      list.append(cell);
    });
    body.append(list);
  }
  if(item.status==='completed' && item.has_replay){
    const button=node('button','观看回放','watch-record');button.type='button';button.onclick=()=>play(item);body.append(button);
  }else if(item.status==='completed')body.append(node('p','暂无回放','hint'));
  return body;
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
const recordedDeaths=new WeakMap();
export function roundDeaths(round){
  if(recordedDeaths.has(round))return recordedDeaths.get(round);
  const deaths=[...(round.evidence?.deaths??[])];
  for(const e of round.events??[]){
    if((e.type==='kill'||e.type==='selfDestruct') && !deaths.some(d=>d.victim===e.victim && d.tick===e.tick))deaths.push(e);
  }
  deaths.sort((a,b)=>a.tick-b.tick);recordedDeaths.set(round,deaths);return deaths;
}
function deathStatus(round,slot,tick){
  const death=roundDeaths(round).find(e=>e.victim===slot && e.tick<=tick);
  return death?clockTime(death.tick)+' 阵亡':'已出局';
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
  }
  function frame(clip,roundIndex,position,first=0,finished=position===clip.rounds[roundIndex].frames.length-1,snapshot=clip.rounds[roundIndex].frames[position]) {
    const round=clip.rounds[roundIndex];
    const count=roundIndex+Number(finished),order=viewerOrder(clip.players.length,first);
    if (clip!==previousClip || count!==completedCount) {
      previousClip=clip;
      completedCount=count;
      const done=clip.rounds.slice(0,count);
      showTeams(clip.players,first,clip.colors);
      if (clip.players.length===3) {
        const {scores}=trioResult(done);
        order.forEach((slot,i)=>set('points'+i,displayScore(scores[slot])));
        set('drawCount',round.scoringVersion?'累计比赛分':'累计净分');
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
      set('status'+order.indexOf(id),alive?equipment+(shield>0?' · 护盾中':''):deathStatus(round,id,snapshot.tick));
    }
    const goal=round.objective,progress=snapshot.capture;
    const active=Boolean(goal && snapshot.tick>=goal.activationTick && Array.isArray(progress));
    $('captureStatus').hidden=!active;
    if (active) {
      const inside=snapshot.tanks.filter(([,x,y,,alive])=>alive && Math.hypot(x-goal.x,y-goal.y)<=goal.radius)
        .map(([slot])=>clip.players[slot]);
      set('captureStatus',inside.length?inside.join('、')+(inside.length===1?' 正在占点':' 正在争夺资源点'):'资源点无人占领');
    }
  }
  return {clear,frame};
}
