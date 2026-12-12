// The renderer and both MP4 encoders share the replay clock in physics ticks.
// Only the current interval is cached. A seek can start at any recorded frame.
const mix=(a,b,f)=>a+(b-a)*f;
function turn(a,b,f){
  const d=b-a;
  return a+Math.atan2(Math.sin(d),Math.cos(d))*f;
}
function after(list,tick,time){
  let lo=0,hi=list.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(time(list[mid])<=tick)lo=mid+1;else hi=mid;
  }
  return lo;
}

function tracksBetween(a,b,changes){
  if(!changes)return null; // Old archives have no reliable projectile identity.
  const tracks=new Map();
  for(const shot of a.bullets)tracks.set(shot[5],{shot,points:[[a.tick,shot[0],shot[1]]]});
  for(let i=after(changes,a.tick,c=>c[0]);i<changes.length && changes[i][0]<=b.tick;i++){
    const change=changes[i], [at,id,x,y]=change;
    if(change.length===7){
      // The projectile is integrated during this tick but only becomes
      // visible once the recorded firing tick has actually been reached.
      tracks.set(id,{shot:[x,y,change[4],change[5],change[6],id],start:at,points:[[at-1,x,y]]});
    }else{
      const track=tracks.get(id);
      if(!track)continue;
      if(change.length===4)track.end=at;
      track.points.push([at-1+(change[4]??1),x,y]);
    }
  }
  for(const [x,y,,,,id] of b.bullets)tracks.get(id)?.points.push([b.tick,x,y]);
  return [...tracks.values()];
}

function positions(tracks,tick){
  const bullets=[],trails=[];
  for(const {shot,points,start=-Infinity,end=Infinity} of tracks){
    if(tick<start || tick>=end)continue;
    let n=1;
    while(n<points.length && points[n][0]<tick)n++;
    const from=points[n-1],to=points[n];
    const f=to && to[0]>from[0]?(tick-from[0])/(to[0]-from[0]):0;
    const x=to?mix(from[1],to[1],f):from[1],y=to?mix(from[2],to[2],f):from[2];
    bullets.push([x,y,shot[2],shot[3],shot[4],shot[5]]);
    trails.push([from[1],from[2]]);
  }
  return {bullets,trails};
}

function moveTank(tank,next,from,to,tick,events){
  if(!next)return tank;
  if(!tank[4]){
    const respawn=tank[10];
    return next[4] && respawn>from && tick>=respawn?next:tank;
  }
  if(!next[4]){
    const at=events.find(e=>e.victim===tank[0] && (e.type==='kill'||e.type==='selfDestruct'))?.tick;
    // Never tween across death or a respawn. Old archives can have no events.
    if(at!=null && tick>=at)return next;
    next=tank; // Still apply earlier hits in the same interval.
  }
  const f=(tick-from)/(to-from);
  const t=tank.slice();
  t[1]=mix(tank[1],next[1],f);t[2]=mix(tank[2],next[2],f);
  t[3]=turn(tank[3],next[3],f);
  if(Number.isFinite(tank[7]) && Number.isFinite(next[7]))t[7]=turn(tank[7],next[7],f);
  for(const e of events){
    if(e.type==='hit' && e.slot===t[0] && e.tick<=tick && Number.isFinite(e.hp))t[8]=e.hp;
  }
  return t;
}

export function createReplayMotion(round){
  const events=round.events??[],hits=events.filter(e=>e.type==='hit');
  let base,tracks,pairs,recent,between,moving;
  function sample(index,at){
    const a=round.frames[index],b=round.frames[index+1];
    if(!b || at<=a.tick)return a;
    if(at>=b.tick)return b;
    if(a!==base){
      base=a;
      tracks=tracksBetween(a,b,round.shotChanges);
      pairs=a.tanks.map(t=>b.tanks.find(u=>u[0]===t[0]));
      between=events.slice(after(events,a.tick,e=>e.tick),after(events,b.tick,e=>e.tick));
      moving=tracks?.length || between.length || a.lasers?.length || a.tanks.some((t,i)=>{
        const u=pairs[i];
        return u && (t[4]!==u[4] || (t[4] && (t[1]!==u[1] || t[2]!==u[2] || t[3]!==u[3] || t[7]!==u[7])));
      });
    }
    if(!moving && !recentHits(at).length)return a;
    const tanks=a.tanks.map((t,i)=>moveTank(t,pairs[i],a.tick,b.tick,at,between));
    return {...a,tick:at,tanks,sourceIndex:index,...(tracks?positions(tracks,at):{})};
  }
  function recentHits(tick){
    if(!hits.length)return [];
    const from=after(hits,tick-18,e=>e.tick),to=after(hits,tick,e=>e.tick);
    if(recent?.from!==from || recent.to!==to)recent={from,to,hits:hits.slice(from,to)};
    return recent.hits;
  }
  return {sample,recentHits};
}
