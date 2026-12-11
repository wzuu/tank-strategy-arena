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
// All rewards accumulate in 1/120 units. Use a reduced fraction when a
// repeating decimal would make the displayed ledger impossible to add exactly.
export function formatPolarAmount(value){
  const units=Math.round(Number(value)*120),remainder=units%120;
  if(remainder%3===0)return (units/120).toLocaleString('zh-CN',{maximumFractionDigits:3});
  let a=120,b=remainder;
  while(b){[a,b]=[b,a%b];}
  const whole=Math.floor(units/120),fraction=(remainder/a)+'/'+(120/a);
  return whole?whole.toLocaleString('zh-CN')+' 又 '+fraction:fraction;
}
const time=t=>Math.floor(t/3600)+':'+String(Math.floor(t/60)%60).padStart(2,'0');

function itemGuide(){
  const guide=el('section');guide.className='ice-guide';guide.hidden=true;
  guide.setAttribute('aria-label','冰原道具图鉴');
  const items=el('ul');
  for(const [type,name,description] of [
    ['shotgun','散弹','扇形射出 5 枚弹丸，每枚命中扣 1 格血。'],
    ['laser','激光','光束瞬间命中沿线坦克，遇墙可反射一次，每辆命中的坦克扣 2 格血。'],
    ['missile','导弹','发射一枚导弹，命中扣 2 格血，满血坦克中弹后剩 1 格。'],
    ['gatling','加特林','快速连射 7 发，弹道略有散布，每发扣 1 格血。'],
    ['smallHealth','小血包','恢复 1 格血。'],['largeHealth','大血包','恢复 2 格血，最多恢复至 3 格。']
  ]){
    const row=el('li'),art=el('canvas'),descriptionBox=el('div');
    art.width=art.height=64;art.setAttribute('aria-hidden','true');
    const ctx=art.getContext('2d');ctx.scale(2,2);paintIcePickup(ctx,16,16,type);
    descriptionBox.append(el('strong',name),el('p',description));row.append(art,descriptionBox);items.append(row);
  }
  guide.append(items,el('p','普通炮是坦克的默认武器。'));return guide;
}

export function showPolarReplay(host,match,{historyView,actions}){
  const {frames,map,participants,standings}=match;
  const round={...map,frames,mode:'polar'},names=participants.map(p=>p.name),colors=participants.map((p,i)=>skinPaint(p.skinId,i));
  const canvas=el('canvas');canvas.width=map.width;canvas.height=map.height;canvas.className='ice-map';canvas.setAttribute('aria-label','六车冰原战场');
  const bar=el('header'),title=el('h2',historyView?'大乱斗回放':match.mode==='polar-training'?'六人试跑':'极地大乱斗');
  const timeLabel=el('span','游戏时间'),clock=el('output'),speed=el('button','1×'),settings=el('details'),summary=el('summary','观战设置');
  const play=el('button','暂停'),seek=el('input'),controls=el('div');
  speed.setAttribute('aria-label','切换对战倍速');seek.type='range';seek.min=0;seek.max=frames.length-1;seek.setAttribute('aria-label','回放进度');
  controls.append(play);if(historyView)controls.append(seek);
  controls.className='ice-settings';settings.append(summary,controls);timeLabel.append(clock);bar.className='ice-hud';bar.append(title,timeLabel,speed,settings);
  const stage=el('div'),sidebar=el('aside'),roster=el('div'),layout=el('div'),guide=itemGuide(),toggle=el('button','道具图鉴');
  layout.className='ice-battle';stage.className='ice-stage';roster.className='ice-roster';sidebar.className='ice-sidebar';
  const chips=participants.map((p,i)=>{
    const chip=el('div'),value=el('small');chip.style.setProperty('--accent',slotAccents[i]);
    chip.append(el('b',p.name+(i===match.slot?' · 我':'')),value);roster.append(chip);return value;
  });
  toggle.setAttribute('aria-expanded','false');toggle.onclick=()=>{guide.hidden=!guide.hidden;toggle.setAttribute('aria-expanded',String(!guide.hidden));};
  sidebar.append(el('h3','参赛坦克'),roster,toggle,guide);
  const result=el('section'),mine=standings.find(r=>r.slot===match.slot);
  result.className='ice-result';result.hidden=true;
  const tied=standings.filter(r=>r.place===mine?.place).length>1;
  result.append(el('small','全场结束'),el('h2',(tied?'并列第 ':'第 ')+(mine?.place??'—')+' 名'),
    el('p',match.mode==='polar-training'?'训练试跑':formatPolarAmount(match.coins)+' 金币　'+formatPolarAmount(match.xp)+' 经验'));
  result.append(actions);stage.append(canvas,result);layout.append(stage,sidebar);host.replaceChildren(bar,layout);
  let index=0,anim=0,prior=0,tick=0,rate=1;
  function draw(i){
    index=i;const frame=frames[i];seek.value=String(i);clock.textContent=time(frame.tick);
    paintBattle(canvas.getContext('2d'),canvas.width,canvas.height,round,frame,names,null,colors,1.35);
    for(const [slot,,,,alive,,,,hp,,respawn,lives] of frame.tanks){
      const standing=i===frames.length-1?standings.find(r=>r.slot===slot):null;
      const status=lives===0?'已出局':(lives==null?'':lives+' 命 · ')+(alive?hp+'/3 血':respawn?'等待复活':'已出局');
      const value=standing?'第 '+standing.place+' 名 · '+(standing.eliminatedTick!=null?time(standing.eliminatedTick)+' 出局':status):status;
      if(chips[slot].textContent!==value)chips[slot].textContent=value;
    }
    result.hidden=i!==frames.length-1;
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
  draw(0);start();return stop;
}
