import {compareSurvival} from './polar-rules.mjs';
import {formatPolarAmount} from './account-progress.mjs';
import {paintBattle,paintIcePickup,paintVehicle,slotAccents} from './replay-render.mjs';
import {createReplayMotion} from './replay-motion.mjs';
import {createReplayTimeline} from './replay-effects.mjs';
import {polarEliminationTime,polarParticipantLabel} from './match-view.mjs';
import {battleSpeeds} from './live-battle.mjs';
import {skinColors} from './skins.mjs';

const slotColors=['#b85d3b','#7154a2','#287a64','#4185b6','#b3843c','#be6188'];
const skinPaint=(id,slot)=>skinColors(id)??{tank:slotColors[slot],bullet:slotColors[slot]};

export function paintPolarPreview(canvas,id){
  const ctx=canvas.getContext('2d'),paint=skinPaint(id,0);
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.save();ctx.translate(66,43);ctx.rotate(-.25);ctx.scale(2.45,2.45);
  paintVehicle(ctx,paint.tank,'#3e5764',id,0,null,0,paint.style);ctx.restore();
  ctx.save();ctx.translate(153,30);ctx.rotate(-.25);
  const tail=ctx.createLinearGradient(-32,0,2,0);tail.addColorStop(0,'transparent');tail.addColorStop(1,paint.bullet);
  ctx.fillStyle=tail;ctx.fillRect(-32,-2,32,4);ctx.fillStyle=paint.bullet;ctx.beginPath();
  if(paint.style?.shot==='diamond'){ctx.moveTo(8,0);ctx.lineTo(0,4);ctx.lineTo(-8,0);ctx.lineTo(0,-4);ctx.closePath();}
  else ctx.arc(0,0,4,0,2*Math.PI);
  ctx.fill();if(paint.style?.shot==='ring'){ctx.strokeStyle=paint.bullet;ctx.beginPath();ctx.arc(0,0,7,0,2*Math.PI);ctx.stroke();}
  if(paint.style?.shot==='star'){ctx.fillRect(-9,-1,18,2);ctx.fillRect(-1,-7,2,14);}ctx.restore();
}

function el(tag,label){const n=document.createElement(tag);if(label!==undefined)n.textContent=label;return n;}
const time=t=>Math.floor(t/3600)+':'+String(Math.floor(t/60)%60).padStart(2,'0');

function itemGuide(version){
  const guide=el('section');guide.className='ice-guide';
  guide.setAttribute('aria-label','冰原道具图鉴');
  const items=el('ul');
  for(const [type,name,description] of [
    ['shotgun','散弹','扇形射出 5 枚弹丸，每枚命中扣 1 格血。'],
    ['laser','激光','光束瞬间命中沿线坦克，遇墙可反射一次，每辆命中的坦克扣 2 格血。'],
    ['missile','导弹','发射一枚导弹，命中扣 2 格血，满血坦克中弹后剩 1 格。'],
    ['gatling','加特林','快速连射 7 发，弹道略有散布，每发扣 1 格血。'],
    ['smallHealth','小血包','恢复 1 格血。'],['largeHealth','大血包','恢复 2 格血，最多恢复至 3 格。']
  ]){
    const stock=version==='polar-v5' && !type.endsWith('Health')?' 战地储备每场首次拾取攻击道具时，备用槽获得同款一份。':'';
    const row=el('li'),art=el('canvas'),tip=el('span',description+stock);
    row.tabIndex=0;tip.id='ice-tip-'+type;tip.setAttribute('role','tooltip');
    row.setAttribute('aria-describedby',tip.id);
    art.width=art.height=64;art.setAttribute('aria-hidden','true');
    const ctx=art.getContext('2d');ctx.scale(2,2);paintIcePickup(ctx,16,16,type);
    row.append(art,el('strong',name),tip);items.append(row);
  }
  guide.append(el('h3','道具图鉴'),items);return guide;
}

function battleResult(match,actions){
  const result=el('section'),hero=el('header'),rank=el('h2'),ledger=el('div'),list=el('ol');
  result.className='ice-result';hero.className='result-hero';ledger.className='result-ledger';
  result.hidden=true;result.setAttribute('aria-label','大乱斗结算');
  const ordered=[...match.standings].sort((a,b)=>a.place-b.place||a.slot-b.slot);
  const mine=ordered.find(row=>row.slot===match.slot);
  const placeText=row=>(ordered.some(other=>other!==row && other.place===row.place)?'并列第 ':'第 ')+row.place+' 名';
  rank.textContent=mine?placeText(mine):'已结束';
  const reasons={elimination:'仅剩一辆坦克',mutual:'最后的坦克同时出局',capture:'独占累计达到 30 分'};
  const reason=match.outcome==='timeout'
    ? (!match.map.objective?'时间到 · 按生存排名':match.map.objective.tactical?'时间到 · 按剩余命数、血量排名':'时间到 · 按资源分结算')
    : reasons[match.outcome];
  hero.append(el('small',reason??'全场结束'),rank,el('p',match.participants[match.slot].name));
  if(match.mode==='polar-training')hero.append(el('span','试跑不计收益'));
  else{
    const rewards=el('dl');
    for(const [label,value] of [['金币',match.coins],['经验',match.xp]]){
      const metric=el('div');metric.append(el('dt',label),el('dd','+'+formatPolarAmount(value)));rewards.append(metric);
    }
    hero.append(rewards);
  }
  for(const row of ordered){
    const line=el('li'),own=row.slot===match.slot;
    line.classList.toggle('own',own);line.dataset.place=row.place;
    // Older standings predate kill totals, but their replay still records each death.
    const kills=row.kills??match.deaths?.filter(e=>e.killer===row.slot && e.victim!==row.slot).length;
    const tick=row.eliminatedTick;
    const status=tick!=null
      ? polarEliminationTime(tick)+' 出局'
      : row.lives!=null?'剩 '+row.lives+' 命':'未出局';
    line.append(el('b',placeText(row)),el('strong',polarParticipantLabel(match.participants[row.slot])+(own?' · 我':'')),
      el('span',status),el('span',(kills??'—')+' 击杀'));
    list.append(line);
  }
  ledger.append(el('h3','最终排名'),list,actions);result.append(hero,ledger);return result;
}

export function polarField(match){
  return {round:{...match.map,frames:match.frames,shotChanges:match.shotChanges,events:match.effects,mode:'polar'},names:match.participants.map(p=>p.name),
    colors:match.participants.map((p,i)=>skinPaint(p.skinId,i))};
}

export function showPolarReplay(host,match,{actions,atResult=false,audio,director,archiveNav}){
  const {frames,map,participants,standings}=match;
  const {round,names,colors}=polarField(match);
  const canvas=el('canvas');canvas.width=map.width;canvas.height=map.height;canvas.className='ice-map';canvas.setAttribute('aria-label','六车冰原战场');
  const bar=document.getElementById('battleTools').cloneNode(true);
  const clock=bar.querySelector('#battleTime'),resource=bar.querySelector('#battleResource');
  if(!map.objective)resource.parentElement.remove();
  const speed=bar.querySelector('#battleSpeed'),mute=bar.querySelector('#battleMute'),settings=bar.querySelector('#openBattleSettings');
  for(const element of [bar,...bar.querySelectorAll('[id]')])element.removeAttribute('id');
  const archiveButtons=archiveNav?Array.from(archiveNav.children):[];
  if(archiveButtons.length){
    bar.prepend(archiveButtons[0]);
    bar.append(...archiveButtons.slice(1));
    archiveNav.hidden=true;
  }
  bar.classList.add('ice-hud');bar.hidden=false;
  settings.removeAttribute('aria-controls');settings.removeAttribute('aria-expanded');
  settings.onclick=()=>director.openSettings();
  const timeline=createReplayTimeline(round),motion=createReplayMotion(round);
  let painted,lastEffect;
  const stage=el('div'),sidebar=el('aside'),roster=el('ol'),layout=el('div');
  layout.className='ice-battle';stage.className='ice-stage';roster.className='ice-roster';sidebar.className='ice-sidebar';
  const chips=participants.map((p,i)=>{
    const chip=el('li'),value=el('small'),rank=el('span',i+1);chip.style.setProperty('--accent',slotAccents[i]);
    chip.append(rank,el('b',p.name+(i===match.slot?' · 我':'')),value);roster.append(chip);return {chip,value,rank};
  });
  const ranking=el('section');ranking.append(el('h3','即时排名'),roster);sidebar.append(ranking,itemGuide(match.ruleVersion));
  const deaths=match.deaths??[],log=el('section'),lines=el('ol');
  log.className='ice-combat-log';log.append(el('h3','战况'),lines);log.hidden=true;sidebar.append(log);
  const kills=participants.map(()=>0);
  let logged=0;
  function showDeaths(tick){
    while(logged<deaths.length && deaths[logged].tick<=tick){
      const {tick:at,killer,victim}=deaths[logged++];
      if(killer!==victim && kills[killer]!==undefined)kills[killer]++;
      const line=el('li');line.append(el('time',time(at)),killer===victim?names[victim]+' 被自己的炮弹击毁':
        (names[killer]??'战场炮火')+' 击毁 '+names[victim]);lines.prepend(line);
    }
    log.hidden=!logged;
  }
  const result=battleResult(match,actions),outTicks=[];
  for(const row of standings)outTicks[row.slot]=row.eliminatedTick??0;
  const field=el('div'),column=el('div');
  field.className='ice-field';column.className='ice-column';field.append(canvas);
  stage.append(field);column.append(bar,stage);layout.append(column,sidebar);host.replaceChildren(layout,result);
  let index=0,anim=0,prior=0,elapsed=0,rate=1;
  const saved=document.getElementById('saveBattleSettings');
  function controls(){
    speed.textContent=rate+'×';
    const muted=audio.preferences.muted,symbol=document.getElementById(muted?'battle-silent':'battle-sound');
    mute.setAttribute('aria-pressed',String(muted));mute.setAttribute('aria-label',muted?'开启音效':'静音');
    const icon=mute.querySelector('svg');icon.setAttribute('viewBox',symbol.getAttribute('viewBox'));
    icon.replaceChildren(...Array.from(symbol.children,node=>node.cloneNode(true)));
  }
  function applyDefaults(event){
    const defaults=director.defaults;rate=defaults.speed;audio.configure(defaults,event);controls();
  }
  applyDefaults();audio.setRound(round);saved.addEventListener('click',applyDefaults);
  function draw(i,finished=false,tick=timeline.tickAt(elapsed)){
    const frame=motion.sample(i,tick),effect=timeline.effectAt(elapsed);
    if(painted!==frame || lastEffect?.event!==effect?.event || lastEffect?.impact!==effect?.impact){
      paintBattle(canvas.getContext('2d'),canvas.width,canvas.height,round,frame,names,effect,colors,1.35,false,motion.recentHits(tick));
    }
    const refresh=!painted || finished || i!==index || frame.tanks.some((t,n)=>
      t[4]!==painted.tanks[n][4] || t[8]!==painted.tanks[n][8]);
    painted=frame;lastEffect=effect;
    if(!refresh)return;
    index=i;clock.textContent=time(frame.tick);
    if(map.objective){
      const remaining=Math.ceil((map.objective.activationTick-frame.tick)/60);
      resource.textContent=remaining>0?remaining+' 秒后出现':'已开放';
    }
    showDeaths(frame.tick);
    const survival=t=>({lives:t[11],hp:t[8],kills:kills[t[0]],eliminatedTick:outTicks[t[0]]});
    const order=[...frame.tanks].sort((a,b)=>{
      if(!map.objective)return compareSurvival(survival(a),survival(b)) || a[0]-b[0];
      return (b[11]??0)-(a[11]??0) || b[8]-a[8] ||
        (a[11]===0 && b[11]===0?outTicks[b[0]]-outTicks[a[0]]:0) || a[0]-b[0];
    });
    order.forEach(([slot,,,,alive,,,,hp,,respawn,lives],position)=>{
      const {chip,value,rank}=chips[slot];
      if(roster.children[position]!==chip)roster.insertBefore(chip,roster.children[position]);
      const number=String(position+1);
      if(rank.textContent!==number)rank.textContent=number;
      const status=lives===0?time(outTicks[slot])+' 出局':(lives==null?'':lives+' 命 · ')+(alive?hp+'/3 血':respawn?'等待复活':'已出局');
      if(value.textContent!==status)value.textContent=status;
    });
    layout.hidden=finished;result.hidden=!finished;
    if(finished && archiveNav){archiveNav.append(...archiveButtons);archiveNav.hidden=false;}
    if(finished && document.getElementById('battleSettings').open)document.getElementById('battleSettings').close();
  }
  function pause(){cancelAnimationFrame(anim);anim=0;audio.silence();}
  function step(now){
    elapsed=Math.min(timeline.durationMs,elapsed+(now-prior)*rate);prior=now;
    const tick=timeline.tickAt(elapsed);let next=index;
    while(next+1<frames.length && frames[next+1].tick<=tick+1e-5)next++;
    const finished=elapsed>=timeline.durationMs;
    draw(next,finished,tick);
    audio.advance(tick);
    if(finished)pause();else anim=requestAnimationFrame(step);
  }
  speed.onclick=()=>{rate=battleSpeeds[(battleSpeeds.indexOf(rate)+1)%battleSpeeds.length];controls();};
  mute.onclick=event=>{audio.configure({...audio.preferences,muted:!audio.preferences.muted},event);controls();};
  if(atResult){elapsed=timeline.durationMs;draw(frames.length-1,true);}
  else{draw(0);prior=performance.now();anim=requestAnimationFrame(step);}
  return ()=>{pause();saved.removeEventListener('click',applyDefaults);audio.setRound(null);audio.restore();};
}
