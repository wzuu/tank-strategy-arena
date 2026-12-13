import {paintVehicle,paintIcePickup} from './replay-render.mjs';
import {projectilePositions} from './frontline-projectiles.mjs';
import {skinColors} from './skins.mjs';
import {battleSpeeds} from './live-battle.mjs';
import {el,button,equipment,frontlineClock as clock,rapidFireText,shotgunRange} from './frontline-garage.mjs';

const colors={red:'#b63e34',blue:'#216398'};
const terrain={
  salt:['#edf2e9','#b3bcae','#596967'],forge:['#ded3bf','#b5a691','#604f45'],
  harbor:['#dce9eb','#a1b9bd','#415962'],mine:['#e1e3d4','#adb29c','#59604d']
};
const gear={
  shield:'随车消耗 5 次拦截，盾消失后冷却 10 秒。',machinegun:'最多反弹 6 次。',
  shotgun:'每发 5 颗弹丸，各最多反弹 3 次。',laser:'瞬发光束，最多反射 2 次，同一目标最多受击一次。',
  homing:'追踪可见敌车，3 秒后销毁。',small:'恢复 1 格生命，10 秒刷新。',large:'恢复 2 格生命，20 秒刷新。'
};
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
  if(map.approaches){
    ctx.save();ctx.lineJoin='round';ctx.lineCap='round';
    for(const road of Object.values(map.approaches)){
      ctx.beginPath();road.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
      ctx.strokeStyle='#998763';ctx.lineWidth=3.65;ctx.stroke();
      ctx.strokeStyle='#d5cbb4';ctx.lineWidth=3.35;ctx.stroke();
      const end=road.at(-1),before=road.at(-2);
      ctx.save();ctx.translate(end.x,end.y);ctx.rotate(Math.atan2(end.y-before.y,end.x-before.x));
      ctx.beginPath();ctx.moveTo(-.7,-.7);ctx.lineTo(.2,0);ctx.lineTo(-.7,.7);
      ctx.strokeStyle='#796b51';ctx.lineWidth=.32;ctx.stroke();ctx.restore();
    }
    ctx.restore();
  }
  for(const [side,base] of Object.entries(map.spawns)){
    ctx.fillStyle=colors[side]+'24';ctx.fillRect(base.x,base.y,base.w,base.h);ctx.lineWidth=.16;ctx.strokeStyle=colors[side];ctx.strokeRect(base.x,base.y,base.w,base.h);
  }
  if(map.route?.length){
    ctx.save();ctx.beginPath();
    map.route.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    if(['frontline-map-v3','frontline-map-v5','frontline-map-v6'].includes(map.version)){
      ctx.lineJoin='round';ctx.lineCap='round';ctx.strokeStyle='#a79a71';ctx.lineWidth=1.9;ctx.stroke();
      ctx.strokeStyle='#e2d9bf';ctx.lineWidth=1.55;ctx.stroke();
    }
    ctx.strokeStyle='#786c50';ctx.lineWidth=.35;ctx.setLineDash([1,.65]);ctx.stroke();ctx.restore();
  }
  ctx.lineWidth=.25;circle(ctx,map.target.x,map.target.y,map.target.r,'#d8bc4b40','#916d19');
  for(const w of map.walls){ctx.fillStyle=wall;ctx.fillRect(w.x,w.y,w.w,w.h);ctx.fillStyle='#ffffff30';ctx.fillRect(w.x,w.y,w.w,Math.min(.18,w.h));}
  return cache;
}
const backgrounds=new WeakMap();
const lerp=(a,b,f)=>a+(b-a)*f;
const turn=(a,b,f)=>a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*f;
const vehicleLayers=new WeakMap();
const vehicleScale=.109,layerSize=44;
function vehicleLayer(size){
  const layer=document.createElement('canvas');
  layer.width=layer.height=size;
  const ctx=layer.getContext('2d');
  ctx.translate(size/2,size/2);ctx.scale(size/layerSize,size/layerSize);
  return ctx;
}
function drawVehicle(ctx,slot,tank,side,size){
  let layers=vehicleLayers.get(slot);
  if(!layers || layers.side!==side || layers.size!==size || layers.weapon!==tank.weapon){
    const color=colors[side],skin=skinColors(slot.skinId);
    const body=vehicleLayer(size),turret=vehicleLayer(size);
    paintVehicle(body,color,skin?.tank??color,slot.skinId,0,tank.weapon,tank.slot-1,skin?.style,turret);
    layers={body:body.canvas,turret:turret.canvas,side,size,weapon:tank.weapon};
    vehicleLayers.set(slot,layers);
  }
  const width=layerSize*vehicleScale;
  ctx.save();ctx.translate(tank.x,tank.y);ctx.rotate(tank.angle);
  ctx.drawImage(layers.body,-width/2,-width/2,width,width);
  ctx.rotate((tank.turret??tank.angle)-tank.angle);
  ctx.drawImage(layers.turret,-width/2,-width/2,width,width);
  ctx.restore();
}

const labelOffsets=[[0,-3],[0,2.7],[-2.9,-1.9],[2.9,-1.9],[-2.9,1.8],[2.9,1.8],[0,-5],[0,4.8]];
function paintCallsigns(ctx,units,map){
  const labels=[];
  for(const {tank:t,side} of units){
    const w=2.75,h=1.8;
    let label,least=Infinity;
    for(const [dx,dy] of labelOffsets){
      const x=Math.max(w/2,Math.min(map.width-w/2,t.x+dx));
      const y=Math.max(h/2,Math.min(map.height-h/2,t.y+dy));
      let overlap=0;
      for(const l of labels)if(Math.abs(x-l.x)<w+.1 && Math.abs(y-l.y)<h+.12)overlap++;
      for(const u of units)if(Math.abs(x-u.tank.x)<w/2+1 && Math.abs(y-u.tank.y)<h/2+1)overlap++;
      if(overlap<least){least=overlap;label={x,y,t,side};}
      if(!overlap)break;
    }
    labels.push(label);
  }
  for(const {x,y,t,side} of labels){
    const edge=Math.min(1,1.35/Math.max(.01,Math.hypot(x-t.x,y-t.y)));
    ctx.strokeStyle=colors[side];ctx.lineWidth=.13;ctx.beginPath();ctx.moveTo(lerp(t.x,x,edge),lerp(t.y,y,edge));ctx.lineTo(x,y);ctx.stroke();
  }
  for(const {x,y,t,side} of labels){
    ctx.save();ctx.translate(x,y);ctx.fillStyle=side==='red'?'#9d3325':'#155383';
    ctx.strokeStyle='#f5f5dc';ctx.lineWidth=.12;ctx.beginPath();
    if(side==='red'){
      ctx.moveTo(-1.32,-.82);ctx.lineTo(.88,-.82);ctx.lineTo(1.36,0);ctx.lineTo(.88,.82);ctx.lineTo(-1.32,.82);ctx.closePath();
    }else ctx.roundRect(-1.32,-.82,2.64,1.64,.45);
    ctx.fill();ctx.stroke();
    ctx.font='bold 1.42px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#fff';ctx.fillText(String(t.slot),-.18,-.15);
    for(let i=0;i<3;i++){ctx.fillStyle=i<t.hp?'#fff2c9':'#17262b';ctx.fillRect(-.97+i*.62,.46,.50,.21);}
    ctx.restore();
  }
}

function cartPose(route,position){
  let closest=Infinity,pose;
  for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i],dx=b.x-a.x,dy=b.y-a.y;
    const f=Math.max(0,Math.min(1,((position.x-a.x)*dx+(position.y-a.y)*dy)/(dx*dx+dy*dy)));
    const distance=(a.x+f*dx-position.x)**2+(a.y+f*dy-position.y)**2;
    if(distance<=closest){closest=distance;pose={segment:i,angle:Math.atan2(dy,dx)};}
  }
  return pose;
}
function paintCart(ctx,map,from,to,f){
  let pos={x:lerp(from.x,to.x,f),y:lerp(from.y,to.y,f)};
  let pose=cartPose(map.route,from);
  const end=cartPose(map.route,to);
  if(pose.segment!==end.segment){
    const bend=map.route[Math.min(pose.segment,end.segment)];
    const first=Math.hypot(from.x-bend.x,from.y-bend.y),last=Math.hypot(to.x-bend.x,to.y-bend.y);
    const travel=(first+last)*f;
    if(travel<first){pos={x:lerp(from.x,bend.x,travel/first),y:lerp(from.y,bend.y,travel/first)};}
    else{const g=last?(travel-first)/last:1;pos={x:lerp(bend.x,to.x,g),y:lerp(bend.y,to.y,g)};pose=end;}
  }
  ctx.lineWidth=.18;circle(ctx,pos.x,pos.y,map.cartRadius,'#febc3b1a','#9a782e');
  ctx.save();ctx.translate(pos.x,pos.y);ctx.rotate(pose.angle);ctx.scale(map.cartBodyRadius,map.cartBodyRadius);
  // A tracked polar cargo tug: four separate bogies, a strapped crate and a glazed cab.
  for(const y of [-.68,.35])for(const x of [-.85,.20]){
    ctx.fillStyle='#253436';ctx.fillRect(x,y,.65,.33);
    ctx.fillStyle='#849795';for(let i=1;i<=3;i++)ctx.fillRect(x+i*.15,y+.045,.06,.24);
  }
  ctx.beginPath();ctx.moveTo(-.88,-.42);ctx.lineTo(.62,-.42);ctx.lineTo(.99,-.22);
  ctx.lineTo(.99,.22);ctx.lineTo(.62,.42);ctx.lineTo(-.88,.42);ctx.closePath();
  ctx.fillStyle='#ecab45';ctx.fill();ctx.strokeStyle='#353d3a';ctx.lineWidth=.09;ctx.stroke();
  ctx.fillStyle='#315566';ctx.fillRect(.32,-.34,.32,.68);
  ctx.fillStyle='#b7e0e5';ctx.fillRect(.52,-.30,.09,.60);
  ctx.fillStyle='#51646a';ctx.fillRect(-.77,-.34,.88,.68);
  ctx.fillStyle='#dae0d2';ctx.fillRect(-.70,-.27,.74,.54);
  ctx.fillStyle='#ad6827';for(const x of [-.58,-.14])ctx.fillRect(x,-.34,.10,.68);
  ctx.fillStyle='#fff6bf';for(const y of [-.32,.22])ctx.fillRect(.72,y,.12,.10);
  ctx.restore();
}
export function paintFrontline(canvas,replay,round,frame,effects=[],next=frame,f=0,selected=null){
  const map=replay.map,ctx=canvas.getContext('2d');ctx.save();
  ctx.scale(canvas.width/map.width,canvas.height/map.height);
  if(!backgrounds.has(map))backgrounds.set(map,terrainLayer(map));
  ctx.drawImage(backgrounds.get(map),0,0,map.width,map.height);
  const o=frame.objective;
  if(o.mode==='escort'){
    paintCart(ctx,map,o.pos,next.objective.pos,f);
  }
  for(const p of frame.packs){
    if(!p.available)continue;
    const r=p.heal===2?.79:.57;ctx.fillStyle='#f6f9ef';ctx.fillRect(p.x-r,p.y-r,2*r,2*r);
    ctx.strokeStyle='#378365';ctx.lineWidth=.15;ctx.strokeRect(p.x-r,p.y-r,2*r,2*r);ctx.strokeStyle='#287c56';ctx.lineWidth=.27;
    ctx.beginPath();ctx.moveTo(p.x-r*.6,p.y);ctx.lineTo(p.x+r*.6,p.y);ctx.moveTo(p.x,p.y-r*.6);ctx.lineTo(p.x,p.y+r*.6);ctx.stroke();
  }
  const units=[];
  const spriteSize=Math.max(layerSize,Math.ceil(layerSize*vehicleScale*canvas.width/map.width));
  for(const [i,source] of frame.tanks.entries()){
    const dest=next.tanks[i];let t=source;
    if(f && source.hp && dest?.hp && dest.id===source.id){
      t={...source,x:lerp(source.x,dest.x,f),y:lerp(source.y,dest.y,f),
        angle:turn(source.angle,dest.angle,f),turret:turn(source.turret??source.angle,dest.turret??dest.angle,f)};
    }
    if(!t.hp)continue;const team=replay.teams.find(v=>v.id===t.teamId),slot=team.slots.find(v=>v.slot===t.slot);
    const side=t.teamId===round.attackerId?'red':'blue',color=colors[side];
    if(t.shield>0){ctx.lineWidth=.15;circle(ctx,t.x,t.y,2.7,color+'28',color);}
    drawVehicle(ctx,slot,t,side,spriteSize);
    units.push({tank:t,side});
  }
  ctx.beginPath();
  for(const p of projectilePositions(map,frame,next,f)){
    const r=p.kind==='homing'?.35:.23;
    ctx.moveTo(p.x+r,p.y);ctx.arc(p.x,p.y,r,0,Math.PI*2);
  }
  ctx.fillStyle='#503b2c';ctx.fill();
  for(const e of effects){
    if(e.type==='laser'){
      ctx.strokeStyle='#fff3aa';ctx.lineWidth=.35;ctx.beginPath();
      for(const [i,p] of (e.points??[]).entries()){if(i)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);}
      ctx.stroke();
    }else if(e.type==='talent' && Number.isFinite(e.x)&&Number.isFinite(e.y)){
      ctx.lineWidth=.3;
      circle(ctx,e.x,e.y,2.5,null,({survive:'#cf681e',aid:'#007750',retarget:'#7251c0',reload:'#7251c0'})[e.effect]);
    }else if(['kill','hit'].includes(e.type) && Number.isFinite(e.x)&&Number.isFinite(e.y)){
      ctx.lineWidth=.30;circle(ctx,e.x,e.y,e.type==='kill'?1.8:1.1,'#ffce5c58','#ff7b32');
    }
  }
  const marked=selected && units.find(u=>u.tank.id===selected)?.tank;
  if(marked){
    ctx.lineWidth=.58;circle(ctx,marked.x,marked.y,2.16,null,'#403322');
    ctx.lineWidth=.30;circle(ctx,marked.x,marked.y,2.16,null,'#ffdf6e');
  }
  paintCallsigns(ctx,units,map);ctx.restore();
}
function objectiveText(o,rules){
  const label=o.mode==='escort'?'护送 '+Math.round(o.progress*100)+'%':'占点 '+o.progress.toFixed(1)+' / '+(rules?.captureSeconds??10)+' 秒';
  const status={advance:'推进',reverse:o.mode==='escort'?'倒退':'衰减',contested:'争夺冻结',idle:'无人推进',blocked:o.progress>=1?'终点待清场':'车道受阻'};
  return label+' · '+(status[o.direction]??'');
}
function guide(tuning,policy){
  const section=el('section'),weapons=el('div',null,'frontline-guide'),health=el('div',null,'frontline-guide');
  const icons={machinegun:'gatling',shotgun:'shotgun',laser:'laser',homing:'missile',small:'smallHealth',large:'largeHealth'};
  for(const [key,description] of Object.entries(gear)){
    const chip=el('button'),title=equipment[key]??(key==='small'?'小血包':'大血包');chip.type='button';chip.setAttribute('aria-label',title);
    const art=el('canvas');art.width=art.height=32;art.setAttribute('aria-hidden','true');
    const ctx=art.getContext('2d');
    if(key==='shield'){ctx.lineWidth=2;circle(ctx,16,16,11,'#7ad0cc33','#b5ece4');}
    else paintIcePickup(ctx,16,16,icons[key]);
    chip.append(art,el('b',title));
    const gun=tuning?.machinegun;
    const timing=key==='machinegun'?' 每匣 '+(gun?.capacity??gun?.size??10)+' 发，间隔 '+(gun?.interval??.5)+' 秒，基础装填 '+(gun?.reload??5)+' 秒。':
      key==='shotgun' && tuning?.shotgun?' 基础射击间隔 '+tuning.shotgun.interval+' 秒，基础装填 '+tuning.shotgun.reload+' 秒。'+shotgunRange(tuning.shotgun):'';
    const finale=equipment[key]?rapidFireText(policy,key==='shield'):'';
    const help=el('span',description+timing+finale);help.id='frontline-guide-'+key;help.setAttribute('role','tooltip');chip.setAttribute('aria-describedby',help.id);chip.append(help);(equipment[key]?weapons:health).append(chip);
  }
  section.append(el('h3','可选装备'),weapons,el('h3','地图血包'),health);return section;
}
function reasonText(round){
  const map={capture:'占领目标',captured:'占领目标',escort:'护送抵达终点',delivered:'护送抵达终点',time:'常规时间结束','overtime-clear':'加时结束','overtime-limit':'决战时间耗尽，防守成功'};
  return map[round.reason]??(round.winnerTeamId===round.defenderId?'守住目标':'取得目标');
}
function scoreAt(replay,rounds){
  return replay.teams.map(t=>rounds.filter(r=>r.winnerTeamId===t.id).length).join(' : ');
}
const audioTypes={kill:'explosion',hit:'impact',fire:'fire',laser:'fire',heal:'pickup',rapidFire:'rapidFire'};
function soundFor(event){
  const weapon=event.type==='laser'?'laser':event.weapon==='machinegun'?'gatling':event.weapon==='homing'?'missile':event.weapon;
  return {tick:event.t*60,type:audioTypes[event.type],weapon};
}
export function showFrontlineReplay(host,match,{round:startRound,training,archive,home,back,again,audio,director,jumpRound,seek}){
  const replay=match.result,teams=replay.teams,rounds=replay.rounds;
  const teamName=id=>teams.find(t=>t.id===id)?.name??'';
  const layout=el('section',null,'frontline-battle'),field=el('div',null,'frontline-field'),sidebar=el('aside',null,'frontline-sidebar');
  const heading=el('header',null,'frontline-score'),left=el('b'),right=el('b'),score=el('strong');
  heading.append(left,score,right);
  const canvas=el('canvas');canvas.width=replay.map.width*10;canvas.height=replay.map.height*10;canvas.setAttribute('aria-label',replay.map.name+' · 十车战场');
  const frameBox=el('div',null,'frontline-canvas'),transition=el('div',null,'frontline-transition');transition.setAttribute('role','status');transition.hidden=true;frameBox.append(canvas,transition);
  const respawn=el('div',null,'frontline-respawn');
  respawn.hidden=true;respawn.setAttribute('role','timer');frameBox.append(respawn);
  const bar=document.getElementById('battleTools').cloneNode(true),time=bar.querySelector('#battleTime'),objective=bar.querySelector('#battleResource'),
    speed=bar.querySelector('#battleSpeed'),mute=bar.querySelector('#battleMute'),settings=bar.querySelector('#openBattleSettings');
  for(const child of [bar,...bar.querySelectorAll('[id]')])child.removeAttribute('id');
  bar.hidden=false;bar.classList.add('frontline-tools');objective.parentNode.firstChild.textContent='';
  const policy=replay.overtimePolicy,phase=el('span',null,'frontline-phase'),label=el('b'),remaining=el('strong');
  phase.hidden=true;phase.setAttribute('role','timer');phase.append(label,remaining);
  if(policy?.rapidFireSeconds){
    phase.title=rapidFireText(policy)+'到 '+clock(policy.limitSeconds)+' 仍未完成目标，防守方获胜。';
    time.parentNode.after(phase);
  }
  if(archive)bar.prepend(button('本场详情',back,'frontline-details'));
  const roundLabel=el('strong',null,'frontline-round-label');bar.prepend(roundLabel);
  const jump=button('跳至本局最后一分钟',()=>seek(roundIndex+1),'frontline-details');
  jump.hidden=true;roundLabel.after(jump);
  const recovery=button('跳至加时续算',()=>seek(roundIndex+1,replay.recovery.afterSegment),'primary');
  recovery.hidden=true;sidebar.append(recovery);
  const notice=el('small',null,'frontline-timing');notice.hidden=true;sidebar.append(notice);
  const rows=new Map(),teamHeaders=[];let selected=null;
  for(const team of teams){
    const panel=el('section'),title=el('h3'),list=el('ol',null,'frontline-roster');teamHeaders.push(title);
    for(const slot of team.slots){
      const row=el('li'),value=el('small');
      const name=button(slot.name,()=>{
        selected=selected===slot.id?null:slot.id;
        for(const [id,entry] of rows)entry.name.setAttribute('aria-pressed',String(id===selected));
      },'frontline-identify');
      name.title='在战场中标记 '+slot.name;name.setAttribute('aria-pressed','false');
      row.append(el('span',slot.slot),name,value);list.append(row);rows.set(slot.id,{row,value,name,weapon:slot.weapon});
    }
    panel.append(title,list);sidebar.append(panel);
  }
  sidebar.append(guide(replay.equipment,policy));
  if(replay.objectives){
    const goal=replay.map.mode==='capture'?'独占 '+replay.objectives.captureSeconds+' 秒':'单车全程 '+replay.objectives.cartTravelSeconds+' 秒';
    sidebar.append(el('small',goal+' · 复活 '+replay.respawnSeconds+' 秒','frontline-timing'));
  }
  field.append(heading,bar,frameBox);layout.append(field,sidebar);host.replaceChildren(layout);
  const resize=new ResizeObserver(([entry])=>{
    const {width,height}=entry.contentRect;
    const scale=Math.min(width/replay.map.width,height/replay.map.height)*Math.min(devicePixelRatio,2);
    if(scale>0){
      canvas.width=Math.round(replay.map.width*scale);canvas.height=Math.round(replay.map.height*scale);
      if(frameIndex>=0){const round=rounds[roundIndex];paintFrontline(canvas,replay,round,round.frames[frameIndex],recent);}
    }
  });
  resize.observe(canvas);
  const saved=document.getElementById('saveBattleSettings');
  let roundIndex=Math.min(rounds.length,Math.max(1,Math.floor(startRound)))-1,elapsed=0,frameIndex=-1,eventIndex=0,anim=0,prior=0,delay=0,rate=1,stopped=false,recent=[];
  let buffering=false;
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
  function showJump(){
    jump.hidden=!seek||!rounds[roundIndex].canSeekEnd||jumpRound===roundIndex+1;
    recovery.hidden=jump.hidden||replay.recovery?.round!==roundIndex+1;
  }
  function drawRound(){
    // Playback is forward only. Keep completed round statistics for the
    // score and final report, but release all consumed frame data.
    if(roundIndex>0){rounds[roundIndex-1].frames=[];rounds[roundIndex-1].events=[];}
    const round=rounds[roundIndex];recent=[];eventIndex=0;frameIndex=-1;elapsed=round.frames[0].t;
    notice.hidden=true;showJump();
    for(const entry of rows.values()){entry.trigger=null;entry.row.removeAttribute('title');}
    teamHeaders.forEach((h,i)=>{h.textContent=teams[i].name+' · '+(teams[i].id===round.attackerId?'进攻':'防守');h.className=teams[i].id===round.attackerId?'red':'blue';});
    left.textContent=teamHeaders[0].textContent;right.textContent=teamHeaders[1].textContent;
    left.className=teamHeaders[0].className;right.className=teamHeaders[1].className;score.textContent=scoreAt(replay,rounds.slice(0,roundIndex));
    roundLabel.textContent='第 '+round.number+' 局 · '+replay.map.name;
    audio.setRound(null);
    drawFrame(0);paintFrontline(canvas,replay,round,round.frames[0],recent);
  }
  // A wiped team may spend several seconds waiting while the defenders
  // hold still. Show the first real respawn on the simulation clock only.
  let respawns=[];
  function showRespawns(){
    const message=respawns.map(({side,at})=>{
      const tenths=Math.max(1,Math.ceil((at-elapsed)*10-1e-6));
      return side+'首车复活 '+(tenths/10).toFixed(1)+' 秒';
    }).join('　');
    if(respawn.textContent!==message)respawn.textContent=message;
    const hidden=message.length===0;
    if(respawn.hidden!==hidden)respawn.hidden=hidden;
  }
  function drawFrame(index){
    const round=rounds[roundIndex],frame=round.frames[index];frameIndex=index;
    // The last frame remains on screen while the next segment loads. The
    // countdown and the phase both follow that frame, never real time.
    if(policy?.rapidFireSeconds){
      phase.hidden=!frame.objective.overtime;
      const rapid=frame.t>policy.rapidFireSeconds;
      field.classList.toggle('frontline-rapid',rapid);
      time.parentNode.firstChild.textContent=phase.hidden?'游戏时间 ':'';
      if(!phase.hidden){
        label.textContent=rapid?'无限火力 · 剩余':'距无限火力';
        remaining.textContent=clock(Math.max(0,Math.ceil((rapid?policy.limitSeconds:policy.rapidFireSeconds)-frame.t)));
      }
    }
    respawns=[];
    for(const team of teams){
      const members=frame.tanks.filter(t=>t.teamId===team.id);
      if(members.length===5 && members.every(t=>!t.hp && t.respawnIn>0)){
        respawns.push({side:team.id===round.attackerId?'进攻方':'防守方',at:frame.t+Math.min(...members.map(t=>t.respawnIn))});
      }
    }
    showRespawns();
    time.textContent=(frame.objective.overtime?'加时 ':'')+clock(frame.t);
    objective.textContent=objectiveText(frame.objective,replay.objectives);
    for(const tank of frame.tanks){
      const entry=rows.get(tank.id);
      const label=entry.trigger?.until>elapsed?entry.trigger.label:
        equipment[entry.weapon]+' · '+(tank.hp?tank.hp+'/3':'复活 '+Math.ceil(tank.respawnIn)+' 秒');
      if(entry.value.textContent!==label)entry.value.textContent=label;
      entry.row.classList.toggle('dead',tank.hp===0);
    }
  }
  function resultView(){
    rounds[roundIndex].frames=[];rounds[roundIndex].events=[];recent=[];frameIndex=-1;
    resize.disconnect();audio.silence();const result=el('section',null,'frontline-result');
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
      if(now>=delay){
        delay=0;roundIndex++;transition.hidden=true;transition.classList.remove('between-rounds');drawRound();
      }
    }else{
      elapsed=Math.min(round.frames.at(-1).t,elapsed+Math.max(0,(now-prior)/1000)*rate);
      let next=frameIndex;
      while(next+1<round.frames.length && round.frames[next+1].t<=elapsed)next++;
      const frame=round.frames[next],following=round.frames[next+1]??frame;
      const f=following.t>frame.t?(elapsed-frame.t)/(following.t-frame.t):0;
      const sounds=[];
      while(eventIndex<round.events.length && round.events[eventIndex].t<=elapsed){
        const event=round.events[eventIndex++];
        if(event.type==='overtimeReview'||event.type==='overtimeRecovery'||event.type==='overtimeResume'){
          notice.textContent=event.type==='overtimeReview'?
            '加时复查 '+event.number+' · '+(event.rerouted?event.rerouted+' 辆车重新寻路':'继续争夺'):
            '已从存档接续加时';
          notice.hidden=false;
        }
        if(event.type==='talent' && rows.has(event.tankId)){
          const entry=rows.get(event.tankId),target=rows.get(event.targetId);
          const label=({aid:'援护 +1',survive:'断尾保命',retarget:'转火整备',reload:'加速装填'})[event.effect];
          if(label){
            entry.trigger={until:event.t+1.6,label:label+' ×'+event.count};
            entry.row.title=entry.name.textContent+' · '+label+' · 第 '+event.count+' 次'+
              (target&&target!==entry?' · '+target.name.textContent:'')+
              (event.readySaved?' · 提前 '+event.readySaved+' 秒就绪':'')+
              (event.reloadSaved?' · 缩短 '+event.reloadSaved+' 秒':'');
          }
        }
        if(event.t>=elapsed-.36)recent.push(event);
        if(audioTypes[event.type] && event.t>=elapsed-.5)sounds.push(soundFor(event));
      }
      if(next!==frameIndex)drawFrame(next);
      else if(respawns.length)showRespawns();
      while(recent.length && recent[0].t<elapsed-.36)recent.shift();
      paintFrontline(canvas,replay,round,frame,recent,following,f,selected);
      audio.advance(elapsed*60,sounds);
      // Forward-only playback retains the current frame for interpolation.
      // Apply the same limit to live and archived overtime.
      if(frameIndex>=120){
        round.frames.splice(0,frameIndex);frameIndex=0;
        round.events.splice(0,eventIndex);eventIndex=0;
      }
      if(frameIndex===round.frames.length-1){
        const nextRound=rounds[roundIndex+1];
        if(match.status==='completed' && !nextRound){resultView();return;}
        if(!nextRound&&(match.status==='stalled'||match.status==='paused')){
          audio.silence();respawn.hidden=true;jump.hidden=recovery.hidden=true;
          transition.replaceChildren(el('strong',match.status==='stalled'?'僵局无结果':'技术暂停，进度已保存'),
            el('p','本场未结算，不计战绩和奖励。'),button('返回大厅',home));
          transition.hidden=false;
          return;
        }
        if(!round.winnerTeamId || !nextRound?.frames.length){
          buffering=true;respawn.hidden=true;audio.silence();
          transition.textContent=archive?'正在读取后续战况…':'正在等待后续战况…';transition.hidden=false;
          return;
        }
        jump.hidden=recovery.hidden=true;
        transition.textContent=teamName(round.winnerTeamId)+'赢得第 '+round.number+' 局 · '+scoreAt(replay,rounds.slice(0,roundIndex+1))+'　下一局 '+teamName(nextRound.attackerId)+'进攻，'+teamName(nextRound.defenderId)+'防守';
        respawn.hidden=true;transition.classList.add('between-rounds');
        transition.hidden=false;delay=now+2100;audio.silence();
      }
    }
    prior=now;anim=requestAnimationFrame(step);
  }
  drawRound();prior=performance.now();anim=requestAnimationFrame(step);
  return {
    bufferedSeconds(){
      return (rounds.slice(roundIndex).reduce((sum,r)=>sum+(r.frames.at(-1)?.t??0),0)-elapsed)/rate;
    },
    resume(){
      if(!stopped&&!delay)showJump();
      if(!buffering || stopped)return;
      buffering=false;transition.hidden=true;prior=performance.now();anim=requestAnimationFrame(step);
    },
    stop(){
      stopped=true;cancelAnimationFrame(anim);resize.disconnect();saved.removeEventListener('click',defaults);audio.setRound(null);audio.restore();
    }
  };
}
