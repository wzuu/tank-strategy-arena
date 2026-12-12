const tickMs=1000/60;
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));

// Older ranked replays recorded reflected self-hits only in the death evidence.
function replayEliminations(round,events,end) {
  const eliminations=events.filter(e=>e.type==='kill' || e.type==='selfDestruct');
  for(const death of round.evidence?.deaths ?? []) {
    const {tick,killer,victim,weapon,reflected}=death;
    if(reflected!==true || killer!==victim || !Number.isInteger(victim) || victim<0 ||
      !Number.isInteger(tick) || tick<0 || tick>end || eliminations.some(e=>e.tick===tick && e.victim===victim)) continue;
    const tank=round.frames?.find(f=>f.tick>=tick)?.tanks?.find(t=>t[0]===victim);
    if(tank) eliminations.push({type:'selfDestruct',tick,killer,victim,weapon,reflected,x:tank[1],y:tank[2]});
  }
  return eliminations.sort((a,b)=>a.tick-b.tick);
}

export function replayEffectLabel(effect,players) {
  const {event}=effect;
  if(effect.type==='dodge')return (players?.[event.slot]??'坦克')+' 闪避炮火';
  const attacker=players?.[event.killer]??'战场炮火',victim=players?.[event.victim]??'坦克';
  if(!effect.impact)return effect.type==='selfDestruct'?victim+' 遭遇反弹炮弹':attacker+' 正在攻击 '+victim;
  const seconds=Math.floor(event.tick/60),at=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  return at+' '+(effect.type==='selfDestruct'?victim+' 被自己的炮弹击毁':attacker+' 击毁 '+victim);
}

// All times here are screen milliseconds at the player's 1× setting. Seek bars and
// scoreboard clocks remain on the original physics ticks, including during the hold.
export function createReplayTimeline(round) {
  const end=round.frames?.at(-1)?.tick ?? round.durationTicks ?? 0;
  const valid=(round.events ?? []).filter(e=>Number.isInteger(e.tick) && e.tick>=0 && e.tick<=end);
  const eliminations=replayEliminations(round,valid,end);
  const windows=[];
  for(const event of eliminations) {
    const start=Math.max(0,event.tick-21),stop=Math.min(end,event.tick+9);
    const previous=windows.at(-1);
    if(previous && start<=previous.stop) {
      previous.stop=Math.max(previous.stop,stop);
      previous.events.push(event);
    } else windows.push({start,stop,events:[event]});
  }
  for(const event of valid.filter(e=>e.type==='dodge').sort((a,b)=>a.tick-b.tick)) {
    const start=Math.max(0,event.tick-15),stop=Math.min(end,event.tick+15);
    if(!windows.some(w=>start<=w.stop && stop>=w.start)) windows.push({start,stop,events:[event]});
  }
  windows.sort((a,b)=>a.start-b.start);
  let from=0,elapsed=0;
  const segments=[];
  function append(to,rate,events=null) {
    if(to<=from) return;
    const length=(to-from)*tickMs/rate;
    segments.push({from,to,begin:elapsed,until:elapsed+length,rate,events});
    from=to;
    elapsed+=length;
  }
  for(const window of windows) {
    append(window.start,1);
    append(window.stop,.5,window.events);
  }
  append(end,1);
  const terminal=eliminations.filter(e=>e.tick===end);
  if(terminal.length) {
    segments.push({from:end,to:end,begin:elapsed,until:elapsed+300,rate:0,events:terminal});
    elapsed+=300;
  }
  function at(ms) {
    return segments.find(s=>ms<s.until) ?? segments.at(-1);
  }
  function tickAt(ms) {
    const t=clamp(ms,0,elapsed),segment=at(t);
    if(!segment || t===elapsed) return end;
    const tick=segment.from+(t-segment.begin)*segment.rate/tickMs;
    // A director hold maps the exact kill time back to a physics tick. Avoid
    // freezing one floating-point fraction before the recorded state change.
    const nearest=Math.round(tick);
    return Math.abs(tick-nearest)<1e-8?nearest:tick;
  }
  function timeAt(value) {
    const tick=clamp(value,0,end),segment=segments.find(s=>s.rate && tick<=s.to);
    return segment?segment.begin+(tick-segment.from)*tickMs/segment.rate:0;
  }
  function effectAt(value) {
    if(value<0 || value>=elapsed) return null;
    const segment=at(value);
    if(!segment?.events) return null;
    const tick=tickAt(value);
    const event=segment.events.filter(e=>e.tick<=tick+.00001).at(-1) ?? segment.events[0];
    return {type:event.type,event,impact:event.type!=='dodge' && tick>=event.tick-.00001,
      simultaneous:segment.events.filter(e=>e!==event && e.tick===event.tick)};
  }
  return {eliminations,durationMs:elapsed,tickAt,timeAt,effectAt};
}

// The caller has already mapped the canvas context to round.width × round.height.
export function paintReplayEffect(ctx,round,frame,effect,players) {
  if(!effect) return;
  for(const event of effect.simultaneous ?? []) paintReplayEffect(ctx,round,frame,{event,type:event.type,impact:effect.impact},players);
  const {event}=effect,dodge=effect.type==='dodge';
  const x=event.x,y=event.y;
  if(!Number.isFinite(x) || !Number.isFinite(y)) return;
  ctx.save();
  const color=dodge?'#0d7490':effect.type==='selfDestruct'?'#d58b29':'#be3437';
  const radius=dodge?22:effect.impact?27:18;
  ctx.strokeStyle=color;
  ctx.lineWidth=effect.impact?4:2;
  ctx.setLineDash(dodge || !effect.impact?[6,5]:[]);
  ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.stroke();
  if(effect.impact) {
    const flare=ctx.createRadialGradient(x,y,1,x,y,radius);
    flare.addColorStop(0,'#fff6bb');flare.addColorStop(.24,'#ffb85acc');flare.addColorStop(.64,'#e85e2680');flare.addColorStop(1,'#ae382500');
    ctx.fillStyle=flare;ctx.fill();
    const attacker=frame.tanks.find(t=>t[0]===event.killer);
    if(attacker && event.killer!==event.victim){
      ctx.save();ctx.setLineDash([4,6]);ctx.strokeStyle='#ffca6699';ctx.lineWidth=1.4;
      ctx.beginPath();ctx.moveTo(attacker[1],attacker[2]);ctx.lineTo(x,y);ctx.stroke();ctx.restore();
    }
    ctx.lineWidth=2;
    for(let i=0;i<9;i++){
      const a=i*2.4+event.tick,r=12+(i%3)*3;
      ctx.strokeStyle=i%2?'#ffd992':'#ff9859';
      ctx.beginPath();ctx.moveTo(x+Math.cos(a)*r,y+Math.sin(a)*r);
      ctx.lineTo(x+Math.cos(a)*(r+6),y+Math.sin(a)*(r+6));ctx.stroke();
    }
  }
  const label=dodge && round.mode==='polar'?(players?.[event.slot]??'坦克')+' 极限闪避':replayEffectLabel(effect,players);
  ctx.font='bold 15px sans-serif';
  ctx.textAlign='center';ctx.textBaseline='middle';
  const width=ctx.measureText(label).width+18;
  const left=clamp(x-width/2,4,round.width-width-4);
  const top=clamp(y-radius-26,4,round.height-26);
  ctx.fillStyle='#122b34ed';ctx.fillRect(left,top,width,22);
  ctx.fillStyle=dodge?'#9ce9ec':'#ffd08f';ctx.fillText(label,left+width/2,top+11);
  ctx.restore();
}
