import {paintVehicle,paintIcePickup} from './replay-render.mjs';
import {skinColors} from './skins.mjs';
import {battleSpeeds} from './live-battle.mjs';
import {el,button,equipment} from './frontline-garage.mjs';

const colors={red:'#b63e34',blue:'#216398'};
const terrain={
  salt:['#edf2e9','#b3bcae','#596967'],forge:['#ded3bf','#b5a691','#604f45'],
  harbor:['#dce9eb','#a1b9bd','#415962'],mine:['#e1e3d4','#adb29c','#59604d']
};
const gear={
  shield:'随车消耗 5 次拦截，盾消失后冷却 10 秒。',machinegun:'10 发弹匣，每 0.5 秒一发，最多反弹 6 次。',
  shotgun:'每发 5 颗弹丸，各最多反弹 3 次。',laser:'瞬发光束，最多反射 2 次，同一目标最多受击一次。',
  homing:'追踪可见敌车，3 秒后销毁。',small:'恢复 1 格生命，10 秒刷新。',large:'恢复 2 格生命，20 秒刷新。'
};
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
function circle(ctx,x,y,r,fill,stroke){
  ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
  if(fill){ctx.fillStyle=fill;ctx.fill();}
  if(stroke){ctx.strokeStyle=stroke;ctx.stroke();}
}
function terrainLayer(map){
  const cache=document.createElement('canvas');cache.width=map.width*10;cache.height=map.height*10;
  const ctx=cache.getContext('2d');ctx.scale(10,10);
  const [ground,grid,wall]=terrain[map.palette]??terrain.salt;
  ctx.fillStyle=ground;ctx.fillRect(0,0,map.width,map.height);ctx.lineWidth=.055;ctx.strokeStyle=grid;ctx.beginPath();
  for(let x=0;x<=map.width;x+=2){ctx.moveTo(x,0);ctx.lineTo(x,map.height);}
  for(let y=0;y<=map.height;y+=2){ctx.moveTo(0,y);ctx.lineTo(map.width,y);}
  ctx.stroke();
  for(const [side,base] of Object.entries(map.spawns)){
    ctx.fillStyle=colors[side]+'24';ctx.fillRect(base.x,base.y,base.w,base.h);ctx.lineWidth=.16;ctx.strokeStyle=colors[side];ctx.strokeRect(base.x,base.y,base.w,base.h);
  }
  if(map.route?.length){ctx.strokeStyle='#7b7864';ctx.lineWidth=.5;ctx.setLineDash([1,.45]);ctx.beginPath();
    map.route.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke();ctx.setLineDash([]);}
  ctx.lineWidth=.25;circle(ctx,map.target.x,map.target.y,map.target.r,'#d8bc4b40','#916d19');
  for(const w of map.walls){ctx.fillStyle=wall;ctx.fillRect(w.x,w.y,w.w,w.h);ctx.fillStyle='#ffffff30';ctx.fillRect(w.x,w.y,w.w,Math.min(.18,w.h));}
  return cache;
}
const backgrounds=new WeakMap();
export function paintFrontline(canvas,replay,round,frame,effects=[]){
  const map=replay.map,ctx=canvas.getContext('2d');ctx.save();
  ctx.scale(canvas.width/map.width,canvas.height/map.height);
  if(!backgrounds.has(map))backgrounds.set(map,terrainLayer(map));
  ctx.drawImage(backgrounds.get(map),0,0,map.width,map.height);
  const o=frame.objective;
  if(o.mode==='escort'){
    ctx.lineWidth=.22;circle(ctx,o.pos.x,o.pos.y,map.cartRadius,'#febc3b22','#9a782e');
    circle(ctx,o.pos.x,o.pos.y,map.cartBodyRadius,'#756752','#393a36');
  }
  for(const p of frame.packs){
    if(!p.available)continue;
    const r=p.heal===2?.79:.57;ctx.fillStyle='#f6f9ef';ctx.fillRect(p.x-r,p.y-r,2*r,2*r);
    ctx.strokeStyle='#378365';ctx.lineWidth=.15;ctx.strokeRect(p.x-r,p.y-r,2*r,2*r);ctx.strokeStyle='#287c56';ctx.lineWidth=.27;
    ctx.beginPath();ctx.moveTo(p.x-r*.6,p.y);ctx.lineTo(p.x+r*.6,p.y);ctx.moveTo(p.x,p.y-r*.6);ctx.lineTo(p.x,p.y+r*.6);ctx.stroke();
  }
  for(const t of frame.tanks){
    if(!t.hp)continue;const team=replay.teams.find(v=>v.id===t.teamId),slot=team.slots.find(v=>v.slot===t.slot);
    const side=t.teamId===round.attackerId?'red':'blue',color=colors[side],skin=skinColors(slot.skinId);
    if(t.shield>0){ctx.lineWidth=.15;circle(ctx,t.x,t.y,2.7,color+'28',color);}
    ctx.save();ctx.translate(t.x,t.y);ctx.rotate(t.angle);ctx.scale(.065,.065);
    paintVehicle(ctx,skin?.tank??color,color,slot.skinId,(t.turret??t.angle)-t.angle,t.weapon,t.slot-1,skin?.style);ctx.restore();
    ctx.lineWidth=.13;circle(ctx,t.x,t.y,1.16,null,color);
    for(let i=0;i<3;i++){ctx.fillStyle='#17242a';ctx.fillRect(t.x-1.18+i*.8,t.y-1.85,.79,.44);
      if(i<t.hp){ctx.fillStyle=color;ctx.fillRect(t.x-1.10+i*.8,t.y-1.79,.63,.30);}}
    ctx.fillStyle=color;ctx.font='bold 1px sans-serif';ctx.textAlign='center';ctx.fillText(String(t.slot),t.x,t.y-2);
  }
  for(const p of frame.projectiles){circle(ctx,p.x,p.y,p.kind==='homing'?.35:.23,'#503b2c');}
  for(const e of effects){
    if(e.type==='laser'){
      ctx.strokeStyle='#fff3aa';ctx.lineWidth=.35;ctx.beginPath();
      for(const [i,p] of (e.points??[]).entries()){if(i)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);}
      ctx.stroke();
    }else if(['kill','hit'].includes(e.type) && Number.isFinite(e.x)&&Number.isFinite(e.y)){
      ctx.lineWidth=.30;circle(ctx,e.x,e.y,e.type==='kill'?1.8:1.1,'#ffce5c58','#ff7b32');
    }
  }
  ctx.restore();
}
function objectiveText(o){
  const label=o.mode==='escort'?'护送 '+Math.round(o.progress*100)+'%':'占点 '+o.progress.toFixed(1)+' / 10 秒';
  const status={advance:'推进',reverse:o.mode==='escort'?'倒退':'衰减',contested:'争夺冻结',idle:'无人推进',blocked:o.progress>=1?'终点待清场':'车道受阻'};
  return label+' · '+(status[o.direction]??'');
}
function guide(){
  const section=el('section'),weapons=el('div',null,'frontline-guide'),health=el('div',null,'frontline-guide');
  const icons={machinegun:'gatling',shotgun:'shotgun',laser:'laser',homing:'missile',small:'smallHealth',large:'largeHealth'};
  for(const [key,description] of Object.entries(gear)){
    const chip=el('button'),title=equipment[key]??(key==='small'?'小血包':'大血包');chip.type='button';chip.setAttribute('aria-label',title);
    const art=el('canvas');art.width=art.height=32;art.setAttribute('aria-hidden','true');
    const ctx=art.getContext('2d');
    if(key==='shield'){ctx.lineWidth=2;circle(ctx,16,16,11,'#7ad0cc33','#b5ece4');}
    else paintIcePickup(ctx,16,16,icons[key]);
    chip.append(art,el('b',title));
    const help=el('span',description);help.id='frontline-guide-'+key;help.setAttribute('role','tooltip');chip.setAttribute('aria-describedby',help.id);chip.append(help);(equipment[key]?weapons:health).append(chip);
  }
  section.append(el('h3','可选装备'),weapons,el('h3','地图血包'),health);return section;
}
function reasonText(round){
  const map={capture:'占领目标',captured:'占领目标',escort:'护送抵达终点',delivered:'护送抵达终点',time:'常规时间结束','overtime-clear':'加时结束'};
  return map[round.reason]??(round.winnerTeamId===round.defenderId?'守住目标':'取得目标');
}
function scoreAt(replay,rounds){
  return replay.teams.map(t=>rounds.filter(r=>r.winnerTeamId===t.id).length).join(' : ');
}
export function showFrontlineReplay(host,match,{round:startRound,training,archive,home,back,again,audio,director}){
  const replay=match.result,teams=replay.teams,rounds=replay.rounds;
  const teamName=id=>teams.find(t=>t.id===id)?.name??'';
  const layout=el('section',null,'frontline-battle'),field=el('div',null,'frontline-field'),sidebar=el('aside',null,'frontline-sidebar');
  const heading=el('header',null,'frontline-score'),left=el('b'),right=el('b'),score=el('strong');
  heading.append(left,score,right);
  const canvas=el('canvas');canvas.width=replay.map.width*10;canvas.height=replay.map.height*10;canvas.setAttribute('aria-label',replay.map.name+' · 十车战场');
  const frameBox=el('div',null,'frontline-canvas'),transition=el('div',null,'frontline-transition');transition.setAttribute('role','status');transition.hidden=true;frameBox.append(canvas,transition);
  const bar=document.getElementById('battleTools').cloneNode(true),time=bar.querySelector('#battleTime'),objective=bar.querySelector('#battleResource'),
    speed=bar.querySelector('#battleSpeed'),mute=bar.querySelector('#battleMute'),settings=bar.querySelector('#openBattleSettings');
  for(const child of [bar,...bar.querySelectorAll('[id]')])child.removeAttribute('id');
  bar.hidden=false;bar.classList.add('frontline-tools');objective.parentNode.firstChild.textContent='';
  if(archive)bar.prepend(button('本场详情',back));
  const roundLabel=el('strong',null,'frontline-round-label');bar.prepend(roundLabel);
  const rows=new Map(),teamHeaders=[];
  for(const team of teams){
    const panel=el('section'),title=el('h3'),list=el('ol',null,'frontline-roster');teamHeaders.push(title);
    for(const slot of team.slots){
      const row=el('li'),value=el('small');row.append(el('span',slot.slot),el('b',slot.name),value);list.append(row);rows.set(slot.id,{row,value,weapon:slot.weapon});
    }
    panel.append(title,list);sidebar.append(panel);
  }
  sidebar.append(guide());
  field.append(heading,bar,frameBox);layout.append(field,sidebar);host.replaceChildren(layout);
  const saved=document.getElementById('saveBattleSettings');
  let roundIndex=Math.min(rounds.length,Math.max(1,Math.floor(startRound)))-1,elapsed=0,frameIndex=-1,eventIndex=0,anim=0,prior=0,delay=0,rate=1,stopped=false,recent=[];
  function controls(){
    speed.textContent=rate+'×';const muted=audio.preferences.muted;
    mute.setAttribute('aria-pressed',String(muted));mute.setAttribute('aria-label',muted?'开启音效':'静音');
    mute.querySelector('use').setAttribute('href',muted?'#battle-silent':'#battle-sound');
  }
  function defaults(evt){rate=director.defaults.speed;audio.configure(director.defaults,evt);controls();}
  defaults();saved.addEventListener('click',defaults);
  speed.onclick=()=>{rate=battleSpeeds[(battleSpeeds.indexOf(rate)+1)%battleSpeeds.length];controls();};
  mute.onclick=e=>{audio.configure({...audio.preferences,muted:!audio.preferences.muted},e);controls();};
  settings.onclick=()=>director.openSettings();
  function drawRound(){
    const round=rounds[roundIndex];recent=[];eventIndex=0;frameIndex=-1;elapsed=0;
    teamHeaders.forEach((h,i)=>{h.textContent=teams[i].name+' · '+(teams[i].id===round.attackerId?'进攻':'防守');h.className=teams[i].id===round.attackerId?'red':'blue';});
    left.textContent=teamHeaders[0].textContent;right.textContent=teamHeaders[1].textContent;
    left.className=teamHeaders[0].className;right.className=teamHeaders[1].className;score.textContent=scoreAt(replay,rounds.slice(0,roundIndex));
    roundLabel.textContent='第 '+round.number+' 局 · '+replay.map.name;
    const audioTypes={kill:'explosion',hit:'impact',fire:'fire',laser:'fire',heal:'pickup'};
    audio.setRound({sounds:round.events.filter(e=>audioTypes[e.type]).map(e=>({tick:e.t*60,type:audioTypes[e.type],weapon:e.type==='laser'?'laser':e.weapon==='machinegun'?'gatling':e.weapon==='homing'?'missile':e.weapon}))});
    drawFrame(0);
  }
  function drawFrame(index){
    const round=rounds[roundIndex],frame=round.frames[index];frameIndex=index;
    while(eventIndex<round.events.length && round.events[eventIndex].t<=frame.t)recent.push(round.events[eventIndex++]);
    recent=recent.filter(e=>e.t>=frame.t-.36);
    paintFrontline(canvas,replay,round,frame,recent);
    time.textContent=(frame.objective.overtime?'加时 ':'')+clock(frame.t);
    objective.textContent=objectiveText(frame.objective);
    for(const tank of frame.tanks){
      const entry=rows.get(tank.id);
      entry.value.textContent=equipment[entry.weapon]+' · '+(tank.hp?tank.hp+'/3':'复活 '+Math.ceil(tank.respawnIn)+' 秒');
      entry.row.classList.toggle('dead',tank.hp===0);
    }
    audio.advance(frame.t*60);
  }
  function resultView(){
    audio.silence();const result=el('section',null,'frontline-result');
    const winner=el('header',null,'rank-result-hero');winner.append(el('span','全场结束'),el('strong',replay.winnerTeamId===match.userTeamId?'胜利':'落败'),
      el('p',teams[0].name+'　'+scoreAt(replay,rounds)+'　'+teams[1].name),
      el('small',training?'固定种子试跑 · 无收益':'本场到账 '+(match.coins??0)+' 金币、'+(match.xp??0)+' 经验'+(match.maxLevel?' · 已满级':'')));
    const ledger=el('div',null,'frontline-ledger'),summary=el('ol',null,'frontline-rounds');
    for(const r of rounds)summary.append(el('li','第 '+r.number+' 局 · '+teamName(r.winnerTeamId)+'胜 · '+reasonText(r)));
    const contributions=el('div',null,'frontline-contributions');
    for(const team of teams){
      const panel=el('section'),table=el('table',null,'report-table'),head=table.createTHead().insertRow(),body=table.createTBody();
      for(const title of ['坦克','击毁','目标内时间'])head.append(el('th',title));
      for(const t of team.slots){
        const entries=rounds.flatMap(r=>r.stats.filter(s=>s.teamId===team.id && s.slot===t.slot));
        const row=body.insertRow();for(const v of [t.name,entries.reduce((v,s)=>v+s.kills,0),entries.reduce((v,s)=>v+s.objectiveSeconds,0).toFixed(1)+' 秒'])row.append(el('td',v));
      }
      panel.append(el('h3',team.name),table);contributions.append(panel);
    }
    const actions=el('div',null,'battle-end-actions');actions.append(button('返回首页',home),button('再来一局',again,'primary'));
    ledger.append(el('h2','逐局结果'),summary,contributions);result.append(winner,ledger,actions);host.replaceChildren(result);
    if(document.getElementById('battleSettings').open)document.getElementById('battleSettings').close();
  }
  function step(now){
    if(stopped)return;const round=rounds[roundIndex];
    if(delay){
      if(now>=delay){delay=0;roundIndex++;transition.hidden=true;drawRound();}
    }else{
      elapsed+=Math.max(0,(now-prior)/1000)*rate;
      let next=frameIndex;
      while(next+1<round.frames.length && round.frames[next+1].t<=elapsed)next++;
      if(next!==frameIndex)drawFrame(next);
      if(next===round.frames.length-1){
        if(roundIndex===rounds.length-1){resultView();return;}
        const nextRound=rounds[roundIndex+1];
        transition.textContent=teamName(round.winnerTeamId)+'赢得第 '+round.number+' 局 · '+scoreAt(replay,rounds.slice(0,roundIndex+1))+'　下一局 '+teamName(nextRound.attackerId)+'进攻，'+teamName(nextRound.defenderId)+'防守';
        transition.hidden=false;delay=now+2100;audio.silence();
      }
    }
    prior=now;anim=requestAnimationFrame(step);
  }
  drawRound();prior=performance.now();anim=requestAnimationFrame(step);
  return ()=>{stopped=true;cancelAnimationFrame(anim);saved.removeEventListener('click',defaults);audio.setRound(null);audio.restore();};
}
