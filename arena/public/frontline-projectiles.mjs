import {nearestWall,rayCircle} from './frontline-rays.mjs';

function recordedTracks(frame,next){
  const tracks=new Map(frame.projectiles.map(p=>[p.id,{kind:p.kind,points:[{...p,t:frame.t}]}]));
  for(const change of next.shotChanges){
    if(change.type==='start')tracks.set(change.id,{kind:change.kind,points:[]});
    const track=tracks.get(change.id);
    if(!track)continue;
    track.points.push(change);
    if(change.type==='end')track.end=change.t;
  }
  for(const p of next.projectiles)tracks.get(p.id)?.points.push({...p,t:next.t});
  return [...tracks.values()];
}

// Historical frames store headings rounded to .001 rad and no contact times.
// Accept an endpoint only on the matching reflected ray and within the
// distance the weapon could travel in this interval, including talents.
function archivedCandidates(map,frame,next,shot){
  const dt=next.t-frame.t,speed={machinegun:32,shotgun:31,homing:18}[shot.kind];
  const possible=next.projectiles.filter(p=>p.kind===shot.kind && (shot.id==null || p.id===shot.id));
  if(!speed || !possible.length)return [];
  const paths=[],vertices=[{x:shot.x,y:shot.y,length:0}];
  let origin=shot,d={x:Math.cos(shot.angle),y:Math.sin(shot.angle)},length=0;
  const limit=speed*dt*1.25+.02;
  const maxBounces=shot.bounces??({shotgun:3,machinegun:6,homing:0}[shot.kind]);
  for(let bounce=0;bounce<=maxBounces && length<limit;bounce++){
    let hit=nearestWall(map,origin,d,limit-length);
    if(frame.objective?.mode==='escort'){
      const cart=rayCircle(origin,d,frame.objective.pos,map.cartBodyRadius,hit?.t??limit-length);
      if(cart && (!hit || cart.t<hit.t))hit=cart;
    }
    for(const dest of possible){
      if(shot.bounces!=null && shot.bounces-dest.bounces!==bounce)continue;
      const dx=dest.x-origin.x,dy=dest.y-origin.y,along=dx*d.x+dy*d.y;
      const homing=shot.kind==='homing',total=length+Math.hypot(dx,dy);
      if(along<-.01 || total<speed*dt*(homing?.88:.995) || total>limit)continue;
      if(homing){
        const dir={x:dx/total,y:dy/total};
        if(nearestWall(map,origin,dir,total-.01) || Math.abs(dx*d.y-dy*d.x)>total*.65+.015)continue;
      }else if(Math.abs(dx*d.y-dy*d.x)>.025 || along>(hit?.t??limit-length)+.01 ||
        d.x*Math.cos(dest.angle)+d.y*Math.sin(dest.angle)<.9999)continue;
      const points=vertices.map(p=>({x:p.x,y:p.y,t:frame.t+dt*p.length/total}));
      points.push({...dest,t:next.t});paths.push({dest,points});
    }
    if(!hit)break;
    length+=hit.t;
    const x=origin.x+d.x*hit.t,y=origin.y+d.y*hit.t;
    vertices.push({x,y,length});
    const dot=d.x*hit.nx+d.y*hit.ny;
    d={x:d.x-2*dot*hit.nx,y:d.y-2*dot*hit.ny};
    origin={x:x+d.x*.001,y:y+d.y*.001};length+=.001;
  }
  return paths;
}

function archivedTracks(map,frame,next){
  const claims=new Map();
  const tracks=frame.projectiles.map(shot=>{
    const candidates=archivedCandidates(map,frame,next,shot);
    for(const {dest} of candidates)claims.set(dest,(claims.get(dest)??0)+1);
    return {shot,candidates};
  });
  return tracks.map(({shot,candidates})=>{
    const match=candidates.length===1 && claims.get(candidates[0].dest)===1?candidates[0]:null;
    return {kind:shot.kind,points:match?.points??[{...shot,t:frame.t}]};
  });
}

const intervals=new WeakMap();
export function projectilePositions(map,frame,next,fraction){
  if(frame===next || fraction>=1)return next.projectiles;
  let interval=intervals.get(map);
  if(interval?.frame!==frame || interval.next!==next){
    const tracks=next.shotChanges?recordedTracks(frame,next):archivedTracks(map,frame,next);
    interval={frame,next,tracks};intervals.set(map,interval);
  }
  const t=frame.t+(next.t-frame.t)*fraction,result=[];
  for(const {kind,points,end} of interval.tracks){
    if(t<points[0].t || (end!=null && t>=end))continue;
    let a=points[0],x=a.x,y=a.y;
    for(let i=1;i<points.length;i++){
      const b=points[i];
      if(t<b.t){
        const f=(t-a.t)/(b.t-a.t);x=a.x+(b.x-a.x)*f;y=a.y+(b.y-a.y)*f;break;
      }
      a=b;x=b.x;y=b.y;
    }
    result.push({kind,x,y});
  }
  return result;
}
