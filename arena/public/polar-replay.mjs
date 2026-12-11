import {formatPolarAmount} from './account-progress.mjs';
import {paintBattle,paintIcePickup,paintVehicle,slotAccents} from './replay-render.mjs';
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

function itemGuide(){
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
    const row=el('li'),art=el('canvas'),tip=el('span',description);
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
  hero.append(el('small','全场结束'),rank,el('p',match.participants[match.slot].name));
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
    const status=row.eliminatedTick!=null?time(row.eliminatedTick)+' 出局':row.lives==null?'':row.lives+' 命 · '+row.hp+'/3 血';
    line.append(el('b',placeText(row)),el('strong',match.participants[row.slot].name+(own?' · 我':'')),el('small',status));list.append(line);
  }
  ledger.append(el('h3','最终排名'),list,actions);result.append(hero,ledger);return result;
}

export function showPolarReplay(host,match,{historyView,actions,atResult=false}){
  const {frames,map,participants,standings}=match;
  const round={...map,frames,mode:'polar'},names=participants.map(p=>p.name),colors=participants.map((p,i)=>skinPaint(p.skinId,i));
  const canvas=el('canvas');canvas.width=map.width;canvas.height=map.height;canvas.className='ice-map';canvas.setAttribute('aria-label','六车冰原战场');
  const bar=el('header'),title=el('h2',match.mode==='polar-training'?'大乱斗练习':'极地大乱斗');
  const timeLabel=el('span','游戏时间'),clock=el('output'),speed=el('button','1×'),settings=el('details'),summary=el('summary','观战设置');
  const play=el('button','暂停'),seek=el('input'),controls=el('div');
  speed.setAttribute('aria-label','切换对战倍速');seek.type='range';seek.min=0;seek.max=frames.length-1;seek.setAttribute('aria-label','回放进度');
  controls.append(play);if(historyView)controls.append(seek);
  controls.className='ice-settings';settings.append(summary,controls);timeLabel.append(clock);bar.className='ice-hud';bar.append(title,timeLabel,speed,settings);
  const stage=el('div'),sidebar=el('aside'),roster=el('ol'),layout=el('div');
  layout.className='ice-battle';stage.className='ice-stage';roster.className='ice-roster';sidebar.className='ice-sidebar';
  const chips=participants.map((p,i)=>{
    const chip=el('li'),value=el('small'),rank=el('span',i+1);chip.style.setProperty('--accent',slotAccents[i]);
    chip.append(rank,el('b',p.name+(i===match.slot?' · 我':'')),value);roster.append(chip);return {chip,value,rank};
  });
  sidebar.append(el('h3','即时排名'),roster,itemGuide());
  const deaths=match.deaths??[],log=el('section'),lines=el('ol');
  log.className='ice-combat-log';log.append(el('h3','战况'),lines);log.hidden=true;sidebar.append(log);
  let logged=0;
  function showDeaths(tick){
    while(logged && deaths[logged-1].tick>tick){lines.firstChild.remove();logged--;}
    while(logged<deaths.length && deaths[logged].tick<=tick){
      const {tick:at,killer,victim}=deaths[logged++];
      const line=el('li');line.append(el('time',time(at)),killer===victim?names[victim]+' 被自己的炮弹击毁':
        (names[killer]??'战场炮火')+' 击毁 '+names[victim]);lines.prepend(line);
    }
    log.hidden=!logged;
  }
  const result=battleResult(match,actions),outTicks=[];
  for(const row of standings)outTicks[row.slot]=row.eliminatedTick??0;
  stage.append(canvas);layout.append(stage,sidebar);host.replaceChildren(bar,layout,result);
  let index=0,anim=0,prior=0,tick=0,rate=1;
  function draw(i){
    index=i;const frame=frames[i];seek.value=String(i);clock.textContent=time(frame.tick);
    paintBattle(canvas.getContext('2d'),canvas.width,canvas.height,round,frame,names,null,colors,1.35);
    showDeaths(frame.tick);
    const order=[...frame.tanks].sort((a,b)=>(b[11]??0)-(a[11]??0) || b[8]-a[8] ||
      (a[11]===0 && b[11]===0?outTicks[b[0]]-outTicks[a[0]]:0) || a[0]-b[0]);
    order.forEach(([slot,,,,alive,,,,hp,,respawn,lives],position)=>{
      const {chip,value,rank}=chips[slot];
      if(roster.children[position]!==chip)roster.insertBefore(chip,roster.children[position]);
      const number=String(position+1);
      if(rank.textContent!==number)rank.textContent=number;
      const status=lives===0?time(outTicks[slot])+' 出局':(lives==null?'':lives+' 命 · ')+(alive?hp+'/3 血':respawn?'等待复活':'已出局');
      if(value.textContent!==status)value.textContent=status;
    });
    layout.hidden=i===frames.length-1;result.hidden=!layout.hidden;
  }
  function stop(){cancelAnimationFrame(anim);anim=0;play.textContent='播放';}
  function step(now){
    tick+=(now-prior)*.06*rate;prior=now;let next=index;
    while(next+1<frames.length && frames[next+1].tick<=tick)next++;
    if(next!==index)draw(next);
    if(next===frames.length-1)stop();else anim=requestAnimationFrame(step);
  }
  function start(){if(index===frames.length-1)draw(0);tick=frames[index].tick;prior=performance.now();play.textContent='暂停';anim=requestAnimationFrame(step);}
  play.onclick=()=>anim?stop():start();
  speed.onclick=()=>{rate=rate===8?1:rate*2;speed.textContent=rate+'×';};
  seek.oninput=()=>{draw(Number(seek.value));tick=frames[index].tick;prior=performance.now();};
  if(atResult){draw(frames.length-1);stop();}else{draw(0);start();}
  return stop;
}
