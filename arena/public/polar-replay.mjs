import {paintBattle,paintIcePickup,paintVehicle,slotAccents} from './replay-render.mjs';
import {skinColors,skinNames} from './skins.mjs';
import {POLAR_SKINS,TALENTS} from './polar-rules.mjs';

const styles=[
  {detail:'stripe',trim:'#ef9b54',nose:11},{detail:'arc',trim:'#94dfda',nose:12},
  {detail:'prow',trim:'#d7a178',nose:17},{detail:'drill',trim:'#52565a',nose:17},
  {detail:'facet',trim:'#93d6ef',nose:15,shot:'diamond'},{detail:'lamp',trim:'#f6e9c6',dome:true},
  {detail:'float',trim:'#ff9858',dome:true,shot:'ring'},{detail:'wing',trim:'#bdcddd',nose:16},
  {detail:'rivets',trim:'#d3b18a',nose:11},{detail:'orbit',trim:'#cbb174',dome:true,shot:'star'}
];
const slotColors=['#b85d3b','#7154a2','#287a64','#4185b6','#b3843c','#be6188'];
const skinPaint=(id,slot)=>{
  const i=POLAR_SKINS.findIndex(s=>s.id===id),skin=POLAR_SKINS[i];
  return skin?{tank:skin.tank,bullet:skin.bullet,skin:id,trail:skin.bullet+'88',style:styles[i]}:
    skinColors(id)??{tank:slotColors[slot],bullet:slotColors[slot]};
};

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
  const guide=el('aside');guide.className='ice-guide';guide.hidden=true;
  guide.setAttribute('aria-label','冰原道具图鉴');
  const items=el('ul');
  for(const [type,name,description] of [
    ['shotgun','散弹','扇形射出 5 枚弹丸，同一发对每辆车最多造成 1 格伤害。'],
    ['laser','激光','光束瞬间命中沿线坦克，遇墙可反射一次，每辆命中的坦克扣 1 格血。'],
    ['missile','导弹','发射一枚导弹，命中扣 2 格血，满血坦克中弹后剩 1 格。'],
    ['gatling','加特林','快速连射 7 发，弹道略有散布，适合压制路口。']
  ]){
    const row=el('li'),art=el('canvas'),descriptionBox=el('div');
    art.width=art.height=64;art.setAttribute('aria-hidden','true');
    const ctx=art.getContext('2d');ctx.scale(2,2);paintIcePickup(ctx,16,16,type);
    descriptionBox.append(el('strong',name),el('p',description));row.append(art,descriptionBox);items.append(row);
  }
  guide.append(items,el('p','普通炮是坦克的默认武器。'));return guide;
}

export function showPolarReplay(host,match){
  const {frames,map,participants,standings}=match;
  if(!frames?.length || !map){host.textContent='等待服务器生成回放。';return ()=>{};}
  const round={...map,frames,mode:'polar'};
  const names=participants.map(p=>p.role==='system'?p.name+'（系统）':p.name),colors=participants.map((p,i)=>skinPaint(p.skinId,i));
  const canvas=el('canvas');canvas.width=map.width;canvas.height=map.height;canvas.setAttribute('aria-label','六车冰原战场');
  const control=el('div'),play=el('button','播放'),speed=el('select'),seek=el('input'),clock=el('output');
  control.className='replay-controls';seek.type='range';seek.min='0';seek.max=frames.length-1;seek.value='0';
  seek.setAttribute('aria-label','回放进度');speed.setAttribute('aria-label','播放速度');
  for(const n of [1,2,4,8])speed.add(new Option(n+'×',n));control.append(play,seek,clock,speed);
  const score=el('div');score.className='replay-score';const chips=participants.map((p,i)=>{
    const chip=el('div'),label=el('b',(i+1)+' · '+names[i]),value=el('small');
    chip.style.borderColor=slotAccents[i];chip.append(label,value);score.append(chip);return value;
  });
  const table=el('table'),head=el('tr');for(const h of ['名次','坦克','资源分','身份'])head.append(el('th',h));table.append(head);
  for(const row of [...standings].sort((a,b)=>a.place-b.place)){
    const entry=participants[row.slot],tr=el('tr');
    for(const v of [row.place,entry.name,row.score,{active:'主动',passive:'被动',system:'系统'}[entry.role]??'试跑'])tr.append(el('td',v));
    table.append(tr);
  }
  const heading=el('div',undefined);heading.className='replay-header';
  const resultNames={capture:'资源点胜利',elimination:'最后存活',mutual:'同时淘汰',timeout:'时间截止'};
  heading.append(el('h3',match.mode==='polar-training'?'训练试跑':'正式大乱斗'),el('small',(resultNames[match.outcome]??'已结算')+' · 种子 '+match.seed+' · '+match.ruleVersion));
  const ledger=el('p',match.mode==='polar-training'?'本次试跑无金币和经验收益。':'本场获得 '+formatPolarAmount(match.coins)+' 金币、'+formatPolarAmount(match.xp)+' 经验。');
  const guide=itemGuide(),toggle=el('button','道具图鉴'),viewer=el('div');
  viewer.className='ice-viewer';canvas.className='ice-map';toggle.type='button';
  guide.id='ice-guide-'+match.id;toggle.setAttribute('aria-controls',guide.id);toggle.setAttribute('aria-expanded','false');
  toggle.onclick=()=>{guide.hidden=!guide.hidden;toggle.setAttribute('aria-expanded',String(!guide.hidden));};
  heading.append(toggle);viewer.append(canvas,control,guide);
  host.replaceChildren(heading,viewer,score,el('h3','最终名次'),table,ledger);
  if(match.loadout){
    const l=match.loadout,details=el('details'),fields=el('dl');
    const skin=POLAR_SKINS.find(s=>s.id===l.skinId)?.name??skinNames[l.skinId]??'经典外观';
    const allocations=TALENTS.filter(n=>l.talents?.[n.id]>0).map(n=>n.name+' '+l.talents[n.id]+'/'+n.max);
    const entries=[['坦克',l.name],['策略版本',l.strategyVersion],['等级',l.level],
      ['天赋页','第 '+l.pageId+' 页 · 版本 '+l.pageVersion],['配点',allocations.join('、')||'尚未配点'],['外观',skin]];
    for(const [key,value] of entries)fields.append(el('dt',key),el('dd',value));
    details.append(el('summary','本人开局配置'),fields);host.append(details);
  }
  const highlights=(match.events??[]).filter(e=>['countdown','activate','kill','selfDestruct','escape','switch','respawn'].includes(e.type));
  if(highlights.length){
    const events=el('select');events.setAttribute('aria-label','跳到关键事件');
    events.add(new Option('跳到关键事件',''));
    const labels={countdown:'资源点倒计时',activate:'资源点激活',kill:'击毁',selfDestruct:'跳弹自毁',escape:'断尾求生',switch:'切换道具',respawn:'复活'};
    for(const e of highlights){
      const subject=names[e.slot??e.killer]??'';
      const target=e.type==='kill'?(' '+(names[e.victim]??'')):'';
      events.add(new Option(time(e.tick)+'　'+subject+' '+labels[e.type]+target,e.tick));
    }
    events.onchange=()=>{if(events.value==='')return;stop();const frame=frames.findIndex(f=>f.tick>=Number(events.value));draw(frame<0?frames.length-1:frame);};
    control.append(events);
  }
  if(match.decisions?.length){
    const details=el('details'),summary=el('summary','本人决策记录（'+match.decisions.length+' 条）');
    const select=el('select'),report=el('p'),pre=el('pre'),raw=el('details');
    select.setAttribute('aria-label','查看某刻的决策');raw.append(el('summary','决策原始字段'),pre);
    const moves={pursue:'追击',retreat:'撤退',evade:'闪避',collect:'拾取道具',hold:'守位',capture:'占点',
      flank:'绕侧',cover:'寻找掩体',seekBounce:'寻找反弹射线',junction:'控制路口',guard:'防守据点',contest:'争夺据点',toCell:'移动到指定格'};
    const weaponNames={normal:'普通弹',shotgun:'散弹',laser:'激光',gatling:'加特林',missile:'导弹',none:'无'};
    for(const [i,d] of match.decisions.entries())select.add(new Option(time(d.tick)+' · '+(moves[d.move]??d.move),i));
    function describe(){
      const d=match.decisions[Number(select.value)];
      report.textContent=(d.rule==null?'默认动作':'规则 '+(d.rule+1))+' · '+(moves[d.move]??d.move)+
        ' · 瞄准 '+(names[d.aimTarget]??'无')+' · 当前 '+(weaponNames[d.weapon]??d.weapon)+' × '+d.ammo+
        ' · 备用 '+(weaponNames[d.reserveWeapon]??'无')+' × '+(d.reserveAmmo??0)+(d.switchReason==='reserve-weapon'?' · 已切换备用道具':'');
      pre.textContent=JSON.stringify(d,null,2);
    }
    select.onchange=()=>{stop();const d=match.decisions[Number(select.value)],i=frames.findIndex(f=>f.tick>=d.tick);draw(i<0?frames.length-1:i);describe();};
    details.ontoggle=()=>{if(details.open)describe();};
    details.append(summary,select,report,raw);host.append(details);
  }
  let index=0,anim=0,prior=0,tick=0;
  function draw(i){index=i;const f=frames[i];seek.value=String(i);clock.textContent=time(f.tick)+' / '+time(frames.at(-1).tick);
    paintBattle(canvas.getContext('2d'),canvas.width,canvas.height,round,f,names,null,colors,1.35);
    for(const [slot,,,,alive,,,,hp,,respawn] of f.tanks){chips[slot].textContent=(alive?hp+' 格血':respawn?'等待复活':'已淘汰')+' · '+(f.honor?.[slot]??0)+' 分';}
  }
  function stop(){cancelAnimationFrame(anim);anim=0;play.textContent='播放';}
  function step(now){
    tick+=(now-prior)*.06*Number(speed.value);prior=now;let next=index;
    while(next+1<frames.length && frames[next+1].tick<=tick)next++;
    if(next!==index)draw(next);
    if(next===frames.length-1)stop();else anim=requestAnimationFrame(step);
  }
  play.onclick=()=>{if(anim){stop();return;}if(index===frames.length-1)draw(0);tick=frames[index].tick;prior=performance.now();play.textContent='暂停';anim=requestAnimationFrame(step);};
  seek.oninput=()=>{draw(Number(seek.value));tick=frames[index].tick;prior=performance.now();};
  draw(0);return stop;
}
