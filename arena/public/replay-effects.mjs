const tickMs=1000/60;
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));

// All times here are screen milliseconds at the player's 1× setting. Seek bars and
// scoreboard clocks remain on the original physics ticks, including during the hold.
export function createReplayTimeline(round) {
  const end=round.frames?.at(-1)?.tick ?? round.durationTicks ?? 0;
  const valid=(round.events ?? []).filter(e=>Number.isInteger(e.tick) && e.tick>=0 && e.tick<=end);
  const windows=[];
  for(const event of valid.filter(e=>e.type==='kill').sort((a,b)=>a.tick-b.tick)) {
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
  const terminal=valid.filter(e=>e.type==='kill' && e.tick===end);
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
    return segment.from+(t-segment.begin)*segment.rate/tickMs;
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
    return {type:event.type,event,impact:event.type==='kill' && tick>=event.tick-.00001};
  }
  return {durationMs:elapsed,tickAt,timeAt,effectAt};
}

// The caller has already mapped the canvas context to round.width × round.height.
export function paintReplayEffect(ctx,round,frame,effect) {
  if(!effect) return;
  const {event}=effect,dodge=effect.type==='dodge';
  const x=event.x,y=event.y;
  if(!Number.isFinite(x) || !Number.isFinite(y)) return;
  ctx.save();
  const color=dodge?'#0d7490':'#be3437';
  const radius=dodge?22:effect.impact?27:18;
  ctx.strokeStyle=color;
  ctx.lineWidth=effect.impact?4:2;
  ctx.setLineDash(dodge || !effect.impact?[6,5]:[]);
  ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.stroke();
  if(effect.impact) {
    ctx.fillStyle='rgba(251,146,60,0.3)';
    ctx.fill();
  }
  const label=dodge?'极限闪避':effect.impact?'击毁':'击杀慢放';
  ctx.font='bold 15px sans-serif';
  ctx.textAlign='center';ctx.textBaseline='middle';
  const width=ctx.measureText(label).width+18;
  const left=clamp(x-width/2,4,round.width-width-4);
  const top=clamp(y-radius-26,4,round.height-26);
  ctx.fillStyle='rgba(255,255,255,.93)';ctx.fillRect(left,top,width,22);
  ctx.fillStyle=color;ctx.fillText(label,left+width/2,top+11);
  ctx.restore();
}
